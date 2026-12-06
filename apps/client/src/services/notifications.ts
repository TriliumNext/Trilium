/**
 * @module
 *
 * The notifications of this backend, as the bell and the panel show them: a signal store that loads
 * the view of `GET /api/notifications` in pages and follows the entity changes that
 * `froca_updater.ts` passes to it. It implements `NotificationApi` for frontend code, and has the
 * transient notifications of the `window` scope, which exist only in this window.
 */
import { computed, signal } from "@preact/signals";
import type {
    NotificationAction, NotificationActionHandler, NotificationApi, NotificationCounts,
    NotificationCreateResponse, NotificationDismissReason, NotificationErrorCode,
    NotificationInput, NotificationListResponse, NotificationMarkKind, NotificationMarkRow,
    NotificationMarkState, NotificationPatch, NotificationPrivateTextUpdate, NotificationRef,
    NotificationState, TransientNotification, TransientNotificationHandle,
    TransientNotificationInput, TransientNotificationOptions, TransientNotificationPutRequest,
    TriliumNotification, WebSocketMessage
} from "@triliumnext/commons";
import {
    checkTransientInput, type HeldTransientNotification, isNoteId, readTransientScope,
    splitTransientText, toTransientView
} from "@triliumnext/commons/src/lib/notification_rules.js";
import {
    getEtapiTokenIdOfProducer, NOTIFICATION_ERROR_CODES, NOTIFICATION_PAGE_SIZE,
    NOTIFICATION_SCRIPT_HEADER, TRANSIENT_NOTIFICATION_REFRESH_MS,
    WINDOW_TRANSIENT_NOTIFICATION_LIMIT
} from "@triliumnext/commons/src/lib/notifications.js";

import type { EntityChange } from "../server_types.js";
import froca from "./froca.js";
import protectedSessionHolder from "./protected_session_holder.js";
import server from "./server.js";
import { randomSecret, randomString } from "./utils.js";
import ws, { logError, subscribeToMessages, subscribeToReconnect } from "./ws.js";

/** Seen and read marks wait this long, so that the marks of one look go in one request. */
const STATE_FLUSH_DELAY_MS = 500;
const STATE_RANK: Record<NotificationState, number> = { pending: 0, seen: 1, read: 2 };
/** The transient messages held while their list loads, at most; a gap loads the list again. */
const MAX_HELD_TRANSIENT_MESSAGES = 100;
/** A transient notification of this client sends at most four requests a second. */
const TRANSIENT_SEND_INTERVAL_MS = 250;
const TRANSIENT_ID_LENGTH = 16;
const TRANSIENT_TOKEN_LENGTH = 32;
/** The options of a request whose refusals the caller reads as codes, without an error toast. */
export const SILENT_REFUSALS = {
    silentBadRequest: true, silentNotFound: true, silentConflict: true
};

type TransientNotificationsMessage = Extract<WebSocketMessage, { type: "transient-notifications" }>;
type ForwardMessage = Extract<WebSocketMessage, { type: "notification-forward" }>;

/** A refusal of a notification route, by its code. */
export class NotificationRequestError extends Error {

    constructor(readonly code: NotificationErrorCode) {
        super(code);
        this.name = "NotificationRequestError";
    }

}

export class NotificationStore implements NotificationApi {

    /** The notifications of the view, newest first. */
    readonly notifications = signal<readonly TriliumNotification[]>([]);
    /** The counts of the whole view, from the first page of the last load. */
    readonly counts = signal<NotificationCounts | null>(null);
    /** Whether a load has finished, after which the store has the whole view. */
    readonly isLoaded = signal(false);
    /** The pending notifications: from the counts of the first page until the load finishes. */
    readonly pendingCount = computed(() => (this.isLoaded.value
        ? this.countNotifications((state) => state === "pending")
        : this.counts.value?.pending ?? 0));
    /** The pending and the seen notifications, counted as {@link pendingCount} is. */
    readonly unreadCount = computed(() => (this.isLoaded.value
        ? this.countNotifications((state) => state !== "read")
        : this.counts.value?.unread ?? 0));
    /** The transient notifications of the backend and of this window, oldest first. */
    readonly transients = signal<readonly TransientNotification[]>([]);
    /**
     * The highest progress of the notifications and the transient ones, or -1 when none has a
     * progress from 0 to 1.
     */
    readonly progress = computed(() => Math.max(-1,
        ...this.getProgresses().filter((progress) => progress >= 0)));
    /** Whether a notification or a transient one has an indeterminate (negative) progress. */
    readonly hasIndeterminateProgress = computed(() =>
        this.getProgresses().some((progress) => progress < 0));
    /** The handlers of actions by their names, which a component reads to show its buttons. */
    readonly actionHandlers = signal<ReadonlyMap<string, NotificationActionHandler>>(new Map());
    /** Counts the shakes of the bell in this tab. The bell icon shakes each time it grows. */
    readonly bellShakes = signal(0);

    private view = new NotificationView();
    private load: ActiveLoad | null = null;
    private loadPromise: Promise<void> | null = null;
    private isStarted = false;
    private readonly queuedStates = new Map<NotificationMarkState, Map<string, NotificationRef>>([
        [ "seen", new Map() ],
        [ "read", new Map() ]
    ]);
    private flushTimer: ReturnType<typeof setTimeout> | null = null;
    /**
     * The seen and read marks that the view shows before their entity changes are in, by
     * `notificationId`. `mergePage()` applies them to every page, which can predate them.
     */
    private readonly shownMarks = new Map<string, NotificationMarkState>();
    private readonly waiters = new Map<string, Set<(notification: TriliumNotification) => void>>();
    /** The transient notifications of the backend, by their IDs. */
    private transientById = new Map<string, TransientNotification>();
    /** The transient notifications of the `window` scope, by their IDs. No backend has them. */
    private readonly windowTransients = new Map<string, HeldTransientNotification>();
    /** The counter of the last transient message applied, `null` until a list is taken. */
    private transientSeq: number | null = null;
    /** Transient messages that wait for a list to be taken. */
    private readonly heldTransientMessages: TransientNotificationsMessage[] = [];
    private isFetchingTransients = false;
    /** Counts the reconnects, so that the answer to a list request from before one is dropped. */
    private transientGeneration = 0;
    /** The transient notifications that this client created, by their IDs. */
    private readonly ownTransients = new Map<string, ClientTransientHandle>();

    /**
     * Subscribes to the messages of the backend and loads the view. After that load and after the
     * load of each reconnect, asks for the summary of the reminders that wait.
     */
    start() {
        if (this.isStarted) {
            return;
        }

        this.isStarted = true;
        subscribeToMessages((message) => {
            if (message.type === "notification-alert") {
                this.showInAlerts(({ showAlert }) => showAlert(message.notificationId));
            } else if (message.type === "reminder-summary") {
                this.showInAlerts(({ showSummary }) => showSummary(message.id, message.count));
            } else if (message.type === "notification-forward") {
                runForwardedDelivery(message);
            } else if (message.type === "transient-notifications") {
                this.onTransientMessage(message);
            } else if (message.type === "notifications-due") {
                void this.reload();
            } else if (message.type === "protectedSessionLogin") {
                // The notifications of the `window` scope show their private text from now on.
                this.publishTransients();
                void this.reload();
            }
        });
        subscribeToReconnect(() => {
            // A backend that restarted counts its transient messages from zero again.
            this.transientSeq = null;
            this.heldTransientMessages.length = 0;
            this.isFetchingTransients = false;
            this.transientGeneration++;
            void this.reload().then(() => this.requestReminderSummary());
        });
        void this.reload().then(() => this.requestReminderSummary());
    }

    /** Applies the changes of the four tables of notifications that a `frontend-update` brought. */
    applyEntityChanges(changes: EntityChange[]) {
        if (!this.isStarted || changes.length === 0) {
            return;
        }

        for (const change of changes) {
            this.view.applyChange(change);
            if (this.load) {
                if (this.load.next !== this.view) {
                    this.load.next.applyChange(change);
                }
                this.load.changes.push(change);
            }
        }
        this.publish();
    }

    /**
     * Loads the view again when a notification or a transient one comes from a changed ETAPI
     * token, so that its card shows the current `etapiTokenName`.
     */
    applyEtapiTokenChanges(etapiTokenIds: string[]) {
        if (!this.isStarted || etapiTokenIds.length === 0) {
            return;
        }

        const changedIds = new Set(etapiTokenIds);
        const isShown = [ ...this.notifications.value, ...this.transients.value ]
            .some(({ producer }) => changedIds.has(getEtapiTokenIdOfProducer(producer) ?? ""));
        if (isShown) {
            void this.reload();
        }
    }

    /** Loads the view again, in pages. The view shown so far stays until the last page is in. */
    reload() {
        const promise = this.runLoad().finally(() => {
            if (this.loadPromise === promise) {
                this.loadPromise = null;
            }
        });
        this.loadPromise = promise;
        return promise;
    }

    /** Resolves once the store has the whole view, and starts a load if none has finished. */
    async whenLoaded() {
        if (!this.isLoaded.value && !this.loadPromise) {
            void this.reload();
        }
        while (this.loadPromise) {
            await this.loadPromise;
        }
    }

    /** Resolves to the notification once the store has it, or to `null` after `timeoutMs`. */
    waitFor(notificationId: string, timeoutMs: number): Promise<TriliumNotification | null> {
        const held = this.view.get(notificationId);
        if (held) {
            return Promise.resolve(held);
        }

        return new Promise((resolve) => {
            const waiters = this.waiters.get(notificationId) ?? new Set();
            const waiter = (notification: TriliumNotification | null) => {
                clearTimeout(timer);
                waiters.delete(waiter);
                if (waiters.size === 0) {
                    this.waiters.delete(notificationId);
                }
                resolve(notification);
            };
            const timer = setTimeout(() => waiter(null), timeoutMs);
            waiters.add(waiter);
            this.waiters.set(notificationId, waiters);
        });
    }

    /** Shakes the bell icon of this tab once. */
    shakeBell() {
        this.bellShakes.value++;
    }

    markSeen(notifications: Iterable<TriliumNotification>) {
        this.queueState(notifications, "seen");
    }

    markRead(notifications: Iterable<TriliumNotification>) {
        this.queueState(notifications, "read");
    }

    /** Marks every notification of the store as read, once the store has the whole view. */
    async markAllAsRead() {
        await this.whenLoaded();
        this.markRead(this.notifications.value);
        await this.flushStates();
    }

    /**
     * Dismisses every standard notification of the store, once the store has the whole view.
     * Persistent ones stay: only their handler or "Dismiss anyway" closes them.
     */
    async clearAll() {
        await this.whenLoaded();
        const cleared = this.notifications.value.filter(({ type }) => type === "standard");
        if (cleared.length === 0) {
            return;
        }

        for (const { notificationId } of cleared) {
            this.view.delete(notificationId);
            this.load?.next.delete(notificationId);
        }
        this.publish();
        try {
            await this.sendDismissal(cleared.map(toRef), "user");
        } catch (e) {
            reportFailure("dismiss", e);
        }
        // Loads the counts of the first page again: the number of live notifications changed.
        await this.reload();
    }

    /** Raises a notification. A script passes its note, which the raise records as its producer. */
    async create(input: NotificationInput, scriptNoteId?: string) {
        const request = () => server.postWithSilentErrors<NotificationCreateResponse>(
            "notifications", input, undefined, getScriptHeaders(scriptNoteId));
        const response = await this.send(request, [ "category-off" ]);
        return response?.notification ?? null;
    }

    async update(target: string | TriliumNotification, patch: NotificationPatch) {
        const id = typeof target === "string" ? target : target.id;
        const expected = typeof target === "string" ? undefined : target.revision;
        const request = () => server.patch<NotificationCreateResponse>(
            `notifications/${encodeURIComponent(id)}`, { patch, expected }, undefined,
            { silentBadRequest: true, silentNotFound: true, silentConflict: true });
        const response = await this.send(request, [ "stale-revision", "not-found" ]);
        return response?.notification ?? null;
    }

    async dismiss(target: string | NotificationRef) {
        let ref: NotificationRef | undefined;
        if (typeof target === "string") {
            await this.whenLoaded();
            const current = this.view.getCurrent(target);
            ref = current && toRef(current);
        } else {
            ref = target;
        }

        if (ref) {
            const refs = [ ref ];
            await this.send(() => this.sendDismissal(refs, "handler"));
        }
    }

    async getById(id: string) {
        await this.whenLoaded();
        return this.view.getCurrent(id) ?? null;
    }

    async getByTag(tag: string) {
        await this.whenLoaded();
        return this.notifications.value.filter((notification) => notification.tag === tag);
    }

    /**
     * Shows a transient notification of this client, and returns its handle at once. In the
     * `shared` scope, the backend gets it and every window shows it. In the `window` scope, only
     * this window has it, and no request is sent. A script passes its note, which the notification
     * records as its producer.
     *
     * @throws NotificationRequestError `invalid-input` for options without a valid scope.
     */
    createTransientNotification(
        input: TransientNotificationInput,
        options?: TransientNotificationOptions,
        scriptNoteId?: string
    ): TransientNotificationHandle {
        const scope = readTransientScope(options);
        if (scope === null) {
            throw new NotificationRequestError("invalid-input");
        }

        const onEnd = (id: string) => this.ownTransients.delete(id);
        let handle: ClientTransientHandle;
        if (scope === "window") {
            handle = new WindowTransientHandle(input, onEnd, {
                producer: scriptNoteId === undefined ? "client" : `script:${scriptNoteId}`,
                show: (shown) => this.showWindowTransient(shown),
                hide: (id) => this.hideWindowTransient(id)
            });
        } else {
            handle = new SharedTransientHandle(input, onEnd, scriptNoteId);
        }
        this.ownTransients.set(handle.id, handle);
        return handle;
    }

    /** The handle of a transient notification that this client created and has not dismissed. */
    getOwnTransient(id: string): ClientTransientHandle | undefined {
        return this.ownTransients.get(id);
    }

    /** Registers the handler of the notifications that name it. */
    registerActionHandler(name: string, handler: NotificationActionHandler) {
        const handlers = new Map(this.actionHandlers.value);
        handlers.set(name, handler);
        this.actionHandlers.value = handlers;
    }

    getActionHandler(name: string) {
        return this.actionHandlers.value.get(name);
    }

    /** Dismisses a standard notification for the user: "Remove" on its card. */
    remove(notification: TriliumNotification) {
        return this.dismissShown([ notification ], "user");
    }

    /** Dismisses a persistent notification without its handler: "Dismiss anyway". */
    dismissAnyway(notification: TriliumNotification) {
        return this.dismissShown([ notification ], "force");
    }

    /** Sends the queued seen and read marks now. */
    async flushStates() {
        if (this.flushTimer !== null) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }

        let isFailed = false;
        const stored: [ string, NotificationMarkState ][] = [];
        for (const [ state, queued ] of this.queuedStates) {
            const marks = [ ...queued ];
            queued.clear();
            for (let start = 0; start < marks.length; start += NOTIFICATION_PAGE_SIZE) {
                const page = marks.slice(start, start + NOTIFICATION_PAGE_SIZE);
                const sent = page.map(([ notificationId ]): [ string, NotificationMarkState ] =>
                    [ notificationId, state ]);
                try {
                    await server.postWithSilentErrors("notifications/state",
                        { refs: page.map(([ , ref ]) => ref), state });
                    stored.push(...sent);
                } catch (e) {
                    reportFailure("state", e);
                    isFailed = true;
                    this.releaseMarks(sent);
                }
            }
        }
        if (stored.length > 0) {
            void ws.waitForMaxKnownEntityChangeId().then(() => this.releaseMarks(stored));
        }
        // The view shows the marks before the backend stores them, so a failure loads it again.
        if (isFailed) {
            await this.reload();
        }
    }

    private async runLoad() {
        const load: ActiveLoad = { next: new NotificationView(), changes: [] };
        this.load = load;
        // The first load shows each page as it comes; a later one swaps the view when it is done.
        const isProgressive = !this.isLoaded.value;
        let counts: NotificationCounts | null = null;
        let after: string | undefined;
        try {
            do {
                const page = await server.getWithSilentErrors<NotificationListResponse>(
                    after ? `notifications?after=${encodeURIComponent(after)}` : "notifications");
                if (this.load !== load) {
                    return;
                }

                mergePage(load, page, this.shownMarks);
                if (!after) {
                    this.takeTransients(page);
                }
                counts ??= page.counts ?? null;
                if (isProgressive) {
                    this.view = load.next;
                    this.counts.value = counts;
                    this.publish();
                }
                after = page.next;
            } while (after);

            this.view = load.next;
            this.counts.value = counts;
            this.isLoaded.value = true;
            this.publish();
        } catch (e) {
            if (this.load === load) {
                reportFailure("load", e);
            }
        } finally {
            if (this.load === load) {
                this.load = null;
            }
        }
    }

    private queueState(notifications: Iterable<TriliumNotification>, state: NotificationMarkState) {
        let isQueued = false;
        for (const notification of notifications) {
            if (STATE_RANK[notification.state] >= STATE_RANK[state]) {
                continue;
            }

            // The view shows the mark at once, and its entity change confirms it later.
            this.view.applyMark(notification.notificationId, state);
            this.load?.next.applyMark(notification.notificationId, state);
            this.shownMarks.set(notification.notificationId, state);
            this.queuedStates.get(state)?.set(notification.notificationId, toRef(notification));
            if (state === "read") {
                this.queuedStates.get("seen")?.delete(notification.notificationId);
            }
            isQueued = true;
        }

        if (isQueued) {
            this.publish();
            this.flushTimer ??= setTimeout(() => void this.flushStates(), STATE_FLUSH_DELAY_MS);
        }
    }

    /** Lets go of marks that the backend stored or refused, unless a later mark replaced them. */
    private releaseMarks(marks: [ string, NotificationMarkState ][]) {
        for (const [ notificationId, state ] of marks) {
            if (this.shownMarks.get(notificationId) === state) {
                this.shownMarks.delete(notificationId);
            }
        }
    }

    /** Takes the notifications out of the view, and loads it again when the backend refuses. */
    private async dismissShown(
        notifications: TriliumNotification[],
        reason: NotificationDismissReason
    ) {
        for (const { notificationId } of notifications) {
            this.view.delete(notificationId);
            this.load?.next.delete(notificationId);
        }
        this.publish();
        try {
            await this.sendDismissal(notifications.map(toRef), reason);
        } catch (e) {
            reportFailure("dismiss", e);
            await this.reload();
        }
    }

    private onTransientMessage(message: TransientNotificationsMessage) {
        if (this.transientSeq === null || this.isFetchingTransients) {
            this.holdTransientMessage(message);
        } else {
            this.applyTransientMessage(message);
        }
    }

    private holdTransientMessage(message: TransientNotificationsMessage) {
        this.heldTransientMessages.push(message);
        if (this.heldTransientMessages.length > MAX_HELD_TRANSIENT_MESSAGES) {
            this.heldTransientMessages.shift();
        }
    }

    private applyTransientMessage(message: TransientNotificationsMessage) {
        const seq = this.transientSeq;
        if (seq === null || message.seq <= seq) {
            return;
        }
        if (message.seq > seq + 1) {
            // A message was missed: the list loads again, and the newer messages wait for it.
            this.holdTransientMessage(message);
            void this.fetchTransients();
            return;
        }

        for (const id of message.removed) {
            this.transientById.delete(id);
        }
        for (const transient of message.changed) {
            this.transientById.set(transient.id, freezeNotification(transient));
        }
        this.transientSeq = message.seq;
        this.publishTransients();
    }

    /** Takes the list of a first page, unless this client has applied newer messages. */
    private takeTransients(page: NotificationListResponse) {
        const { transients, transientSeq } = page;
        if (!transients || transientSeq === undefined
            || (this.transientSeq !== null && transientSeq < this.transientSeq)) {
            return;
        }

        this.transientById = new Map(transients.map((transient) =>
            [ transient.id, freezeNotification(transient) ]));
        this.transientSeq = transientSeq;
        this.publishTransients();
        const held = this.heldTransientMessages.splice(0).sort((a, b) => a.seq - b.seq);
        for (const message of held) {
            this.applyTransientMessage(message);
        }
    }

    /** Loads the transient notifications from the first page of the view. */
    private async fetchTransients() {
        if (this.isFetchingTransients) {
            return;
        }

        this.isFetchingTransients = true;
        const generation = this.transientGeneration;
        try {
            const page = await server.getWithSilentErrors<NotificationListResponse>(
                "notifications");
            if (generation === this.transientGeneration) {
                this.isFetchingTransients = false;
                this.takeTransients(page);
            }
        } catch (e) {
            if (generation === this.transientGeneration) {
                this.isFetchingTransients = false;
            }
            reportFailure("transients", e);
        }
    }

    private publishTransients() {
        const isSessionOpen = protectedSessionHolder.isProtectedSessionAvailable();
        const ofWindow = [ ...this.windowTransients.values() ].map((held) =>
            freezeNotification(toTransientView(held, isSessionOpen)));
        this.transients.value = [ ...this.transientById.values(), ...ofWindow ].sort((a, b) =>
            compareText(a.createdAt, b.createdAt) || compareText(a.id, b.id));
    }

    /**
     * Shows a notification of the `window` scope, or replaces it.
     *
     * @returns `false` for a new one when this window already has its limit of them.
     */
    private showWindowTransient(shown: ShownWindowTransient) {
        const existing = this.windowTransients.get(shown.id);
        if (!existing && this.windowTransients.size >= WINDOW_TRANSIENT_NOTIFICATION_LIMIT) {
            return false;
        }

        const createdAt = existing?.createdAt ?? new Date().toISOString().replace("T", " ");
        this.windowTransients.set(shown.id, { ...shown, createdAt });
        this.publishTransients();
        return true;
    }

    private hideWindowTransient(id: string) {
        if (this.windowTransients.delete(id)) {
            this.publishTransients();
        }
    }

    private async sendDismissal(refs: NotificationRef[], reason: NotificationDismissReason) {
        for (let start = 0; start < refs.length; start += NOTIFICATION_PAGE_SIZE) {
            await server.postWithSilentErrors("notifications/dismiss", {
                refs: refs.slice(start, start + NOTIFICATION_PAGE_SIZE), reason
            });
        }
    }

    /**
     * Sends a request and waits until its entity changes have reached the store. A refusal throws a
     * {@link NotificationRequestError}, or returns `null` for one of `nullCodes`.
     */
    private async send<T>(
        request: () => Promise<T>,
        nullCodes: NotificationErrorCode[] = []
    ): Promise<T | null> {
        try {
            const result = await request();
            await ws.waitForMaxKnownEntityChangeId();
            return result;
        } catch (e) {
            const code = getErrorCode(e);
            if (nullCodes.includes(code)) {
                return null;
            }
            throw new NotificationRequestError(code);
        }
    }

    /** Runs `show` with the alerts module, which loads at the first alert or summary. */
    private showInAlerts(
        show: (alerts: typeof import("./notification_alerts.js")) => Promise<void>
    ) {
        import("./notification_alerts.js")
            .then(show)
            .catch((e: unknown) => reportFailure("alert", e));
    }

    /**
     * Asks the backend for the summary of the reminders that wait unannounced, which it sends to
     * every window as a `reminder-summary` message.
     */
    private async requestReminderSummary() {
        try {
            await server.postWithSilentErrors("reminders/summary");
        } catch (e) {
            reportFailure("summary", e);
        }
    }

    private publish() {
        this.notifications.value = this.view.toArray();
        for (const [ notificationId, waiters ] of this.waiters) {
            const notification = this.view.get(notificationId);
            if (notification) {
                for (const waiter of [ ...waiters ]) {
                    waiter(notification);
                }
            }
        }
    }

    private countNotifications(isCounted: (state: NotificationState) => boolean) {
        return this.notifications.value.filter(({ state }) => isCounted(state)).length;
    }

    /** The progress of each notification and transient notification that has one. */
    private getProgresses() {
        return [ ...this.notifications.value, ...this.transients.value ]
            .map(({ progress }) => progress)
            .filter((progress) => progress !== undefined);
    }

}

/**
 * The notifications that a client shows, by the rules of the backend's view: of each ID the newest
 * generation, which the entity changes replace, mark and erase. Every change makes a new object, so
 * a component can compare a notification by reference. Each object is frozen with its actions, so
 * a handler or a script that holds one cannot change it.
 */
export class NotificationView {

    private readonly byNotificationId = new Map<string, TriliumNotification>();
    /** The `notificationId` of the generation shown for each ID. */
    private readonly currentById = new Map<string, string>();

    get(notificationId: string) {
        return this.byNotificationId.get(notificationId);
    }

    /** The generation shown for an ID. */
    getCurrent(id: string) {
        const notificationId = this.currentById.get(id);
        return notificationId === undefined ? undefined : this.byNotificationId.get(notificationId);
    }

    /** Adds or replaces a generation, unless the view has a newer one of its ID. */
    put(notification: TriliumNotification) {
        const currentId = this.currentById.get(notification.id);
        const current = currentId === undefined ? undefined : this.byNotificationId.get(currentId);
        if (current && current.notificationId !== notification.notificationId) {
            if (isNewerGeneration(current, notification)) {
                return;
            }
            this.byNotificationId.delete(current.notificationId);
        }

        this.keep(notification);
        this.currentById.set(notification.id, notification.notificationId);
    }

    delete(notificationId: string) {
        const notification = this.byNotificationId.get(notificationId);
        if (!notification) {
            return;
        }

        this.byNotificationId.delete(notificationId);
        this.currentById.delete(notification.id);
    }

    /** Raises the state of a generation, or makes it sensitive, which drops its public text. */
    applyMark(notificationId: string, kind: NotificationMarkKind) {
        const notification = this.byNotificationId.get(notificationId);
        if (!notification) {
            return;
        }

        if (kind === "sensitive") {
            if (!notification.sensitive) {
                this.keep(withoutPublicText(notification));
            }
        } else if (STATE_RANK[kind] > STATE_RANK[notification.state]) {
            this.keep({ ...notification, state: kind });
        }
    }

    applyPrivateText(update: NotificationPrivateTextUpdate) {
        const notification = this.byNotificationId.get(update.notificationId);
        if (!notification) {
            return;
        }

        const { protectedTitle: _title, protectedDescription: _text, ...rest } = notification;
        const updated: TriliumNotification = { ...rest, revision: update.revision };
        if (update.protectedTitle !== undefined) {
            updated.protectedTitle = update.protectedTitle;
        }
        if (update.protectedDescription !== undefined) {
            updated.protectedDescription = update.protectedDescription;
        }
        this.keep(updated);
    }

    /**
     * Applies a change of the four tables. A change of a notification without its row is one that
     * the backend's view does not show, or an erasure.
     */
    applyChange(change: EntityChange) {
        if (change.entityName === "notifications") {
            if (change.isErased || !change.entity) {
                this.delete(change.entityId);
            } else {
                this.put(change.entity as unknown as TriliumNotification);
            }
        } else if (change.entityName === "notification_marks" && change.entity) {
            const mark = change.entity as unknown as NotificationMarkRow;
            this.applyMark(mark.notificationId, mark.kind);
        } else if (change.entityName === "notification_private_texts" && change.entity) {
            this.applyPrivateText(change.entity as unknown as NotificationPrivateTextUpdate);
        }
    }

    /** The notifications, newest first. */
    toArray() {
        return [ ...this.byNotificationId.values() ].sort(compareNewestFirst);
    }

    private keep(notification: TriliumNotification) {
        this.byNotificationId.set(notification.notificationId, freezeNotification(notification));
    }

}

/**
 * The handle of a transient notification that this client created. It merges the changes of its
 * setters into one input, and a subclass shows that input in its scope.
 */
export abstract class ClientTransientHandle implements TransientNotificationHandle {

    readonly id = randomString(TRANSIENT_ID_LENGTH);
    protected input: TransientNotificationInput;
    protected isDismissed = false;

    constructor(input: TransientNotificationInput, private readonly onEnd: (id: string) => void) {
        this.input = { ...input };
    }

    setTitle(title: string) {
        this.change({ title });
    }

    setDescription(description: string) {
        this.change({ description });
    }

    setProtectedTitle(protectedTitle: string) {
        this.change({ protectedTitle });
    }

    setProtectedDescription(protectedDescription: string) {
        this.change({ protectedDescription });
    }

    setIcon(icon: string) {
        this.change({ icon });
    }

    setProgress(progress: number) {
        this.change({ progress });
    }

    setProgressLabel(progressLabel: string) {
        this.change({ progressLabel });
    }

    setActions(actions: NotificationAction[]) {
        this.change({ actions });
    }

    /** Makes the notification sensitive for good, for a handler result with `sensitive: true`. */
    makeSensitive() {
        this.change({ sensitive: true });
    }

    /** Ends the notification at once. A setter does nothing after it. */
    dismiss() {
        if (this.isDismissed) {
            return;
        }

        this.isDismissed = true;
        this.onEnd(this.id);
        this.end();
    }

    /** Shows the input after a change. Several changes of one task are shown as one. */
    protected abstract publish(): void;

    /** Removes the notification from where `publish()` showed it. */
    protected abstract end(): void;

    private change(patch: TransientNotificationInput) {
        if (this.isDismissed) {
            return;
        }

        this.input = { ...this.input, ...patch };
        this.publish();
    }

}

/**
 * The handle of a transient notification of the `shared` scope. It sends the changes in order, at
 * most four requests a second, and sends itself again every 20 seconds, since the backend ends it
 * a minute after its last change. A request that fails is logged by its code, and the next change
 * tries again. Each request includes the handle's own owner token, so the next change also works
 * after a creation whose answer was lost.
 */
class SharedTransientHandle extends ClientTransientHandle {

    private readonly token = randomSecret(TRANSIENT_TOKEN_LENGTH);
    /** Whether a request was sent, so that a dismissal sends a `DELETE`. */
    private isSent = false;
    /** Whether a request succeeded, so that the refreshes keep the notification alive. */
    private isCreated = false;
    private hasChanges = true;
    private sending: Promise<void> | null = null;
    private sendTimer: ReturnType<typeof setTimeout> | null = null;
    private refreshTimer: ReturnType<typeof setTimeout> | null = null;
    private lastSendMs = -Infinity;

    /** @param scriptNoteId the note of the script that creates the notification. */
    constructor(
        input: TransientNotificationInput,
        onEnd: (id: string) => void,
        private readonly scriptNoteId?: string
    ) {
        super(input, onEnd);
        this.scheduleSend();
    }

    protected publish() {
        this.hasChanges = true;
        this.scheduleSend();
    }

    /** Drops the changes that wait, and ends the notification on the backend. */
    protected end() {
        for (const timer of [ this.sendTimer, this.refreshTimer ]) {
            if (timer !== null) {
                clearTimeout(timer);
            }
        }
        this.sendTimer = this.refreshTimer = null;
        void this.remove();
    }

    /** Sends the changes once the request in flight is done and a quarter second has passed. */
    private scheduleSend() {
        if (this.sendTimer !== null || this.sending !== null) {
            return;
        }

        const delayMs = Math.max(0, this.lastSendMs + TRANSIENT_SEND_INTERVAL_MS - Date.now());
        this.sendTimer = setTimeout(() => {
            this.sendTimer = null;
            void this.send();
        }, delayMs);
    }

    private async send() {
        if (this.refreshTimer !== null) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        this.hasChanges = false;
        this.lastSendMs = Date.now();
        this.isSent = true;
        const request: TransientNotificationPutRequest = {
            notification: this.input, token: this.token
        };

        this.sending = this.put(request);
        await this.sending;
        this.sending = null;
        if (this.isDismissed) {
            return;
        }
        if (this.hasChanges) {
            this.scheduleSend();
        } else if (this.isCreated) {
            this.refreshTimer = setTimeout(() => {
                this.refreshTimer = null;
                this.hasChanges = true;
                this.scheduleSend();
            }, TRANSIENT_NOTIFICATION_REFRESH_MS);
        }
    }

    private async put(request: TransientNotificationPutRequest) {
        try {
            await server.put(`notifications/transient/${encodeURIComponent(this.id)}`, request,
                undefined, { ...SILENT_REFUSALS, headers: getScriptHeaders(this.scriptNoteId) });
            this.isCreated = true;
        } catch (e) {
            reportFailure("transient", e);
        }
    }

    /** Ends the notification on the backend once the request in flight is done. */
    private async remove() {
        if (this.sending) {
            await this.sending;
        }
        if (!this.isSent) {
            return;
        }

        try {
            await server.remove(`notifications/transient/${encodeURIComponent(this.id)}`, undefined,
                { token: this.token }, SILENT_REFUSALS);
        } catch (e) {
            reportFailure("transient", e);
        }
    }

}

/** A notification of the `window` scope as its handle gives it. The store adds `createdAt`. */
type ShownWindowTransient = Omit<HeldTransientNotification, "createdAt">;

/** What a handle of the `window` scope gets from the store. */
interface WindowTransientHost {
    /** `script:<noteId>` for a script, or `client`. */
    producer: string;
    /** Shows or replaces the notification. Returns `false` when the window has its limit. */
    show(shown: ShownWindowTransient): boolean;
    hide(id: string): void;
}

/**
 * The handle of a transient notification of the `window` scope. It works as the handle of the
 * `shared` scope does, without a request: the changes of one task are merged, checked as a backend
 * checks them, and shown. An input that fails a check is logged by its code, and the notification
 * stays as it was until a change makes the input pass. A notification over the limit of the window
 * is logged too, and the next change tries again.
 */
class WindowTransientHandle extends ClientTransientHandle {

    /** Whether the notification is sensitive. No later change makes it plain again. */
    private isSensitive = false;
    /** Whether `checkNote()` has finished, after which the input can show. */
    private isNoteChecked = false;
    private isShowQueued = false;

    constructor(
        input: TransientNotificationInput,
        onEnd: (id: string) => void,
        private readonly host: WindowTransientHost
    ) {
        super(input, onEnd);
        void this.checkNote();
    }

    /** Shows the input in a microtask, which runs after the other changes of the task. */
    protected publish() {
        if (this.isShowQueued || !this.isNoteChecked) {
            return;
        }

        this.isShowQueued = true;
        queueMicrotask(() => {
            this.isShowQueued = false;
            this.show();
        });
    }

    protected end() {
        this.host.hide(this.id);
    }

    /**
     * Shows the first input once froca has loaded the note of the notification: a protected or a
     * missing note makes it sensitive, as on a backend.
     */
    private async checkNote() {
        const { noteId } = this.input;
        if (isNoteId(noteId)) {
            const isAboutSensitiveNote = await isSensitiveNote(noteId);
            this.isSensitive ||= isAboutSensitiveNote;
        }
        this.isNoteChecked = true;
        this.publish();
    }

    private show() {
        if (this.isDismissed) {
            return;
        }

        const checked = checkTransientInput(this.input, false);
        if (typeof checked === "string") {
            reportRefusal(checked);
            return;
        }

        this.isSensitive ||= checked.isNamedSensitive;
        const isShown = this.host.show({
            id: this.id,
            producer: this.host.producer,
            noteId: checked.noteId,
            isSensitive: this.isSensitive,
            ...splitTransientText(checked, this.isSensitive)
        });
        if (!isShown) {
            reportRefusal("transient-limit");
        }
    }

}

/** What a load builds: the next view, and the changes that arrived since it started. */
interface ActiveLoad {
    readonly next: NotificationView;
    readonly changes: EntityChange[];
}

/**
 * Adds a page to the view that a load builds. The changes that arrived since the load started and
 * are newer than the page apply to its notifications first, then the marks that the view shows
 * before their changes are in, so a page that arrives late undoes neither.
 */
function mergePage(
    load: ActiveLoad,
    page: NotificationListResponse,
    shownMarks: ReadonlyMap<string, NotificationMarkState>
) {
    const pageView = new NotificationView();
    for (const notification of page.notifications) {
        pageView.put(notification);
    }
    for (const change of load.changes) {
        if ((change.id ?? Infinity) > page.changeId) {
            pageView.applyChange(change);
        }
    }
    for (const [ notificationId, state ] of shownMarks) {
        pageView.applyMark(notificationId, state);
    }
    for (const notification of pageView.toArray()) {
        load.next.put(notification);
    }
}

/**
 * Sorts newest first, as the backend's view does: by `raisedAt`, whose dates sort as their text
 * does, then by `notificationId`.
 */
function compareNewestFirst(a: TriliumNotification, b: TriliumNotification) {
    return compareText(b.raisedAt, a.raisedAt) || compareText(b.notificationId, a.notificationId);
}

/** Whether `a` was raised after `b`. */
function isNewerGeneration(a: TriliumNotification, b: TriliumNotification) {
    return compareNewestFirst(a, b) < 0;
}

/** A notification as the backend's view gives it once it is sensitive and its row unflagged. */
function withoutPublicText(notification: TriliumNotification): TriliumNotification {
    const { title: _title, description: _text, progressLabel: _label, ...rest } = notification;
    const hidden: TriliumNotification = { ...rest, sensitive: true };
    if (notification.link) {
        hidden.link = notification.link.split("?")[0];
    }
    if (notification.actions) {
        hidden.actions = notification.actions.map(({ id, icon }) =>
            (icon === undefined ? { id, caption: "" } : { id, caption: "", icon }));
    }
    return hidden;
}

/** Freezes a notification and its actions, so that a handler or a script cannot change them. */
function freezeNotification<T extends TriliumNotification | TransientNotification>(
    notification: T
): T {
    for (const action of notification.actions ?? []) {
        Object.freeze(action);
    }
    Object.freeze(notification.actions);
    Object.freeze(notification);
    return notification;
}

/** The header that names the note of the frontend script behind a request, when one sends it. */
function getScriptHeaders(scriptNoteId: string | undefined) {
    return scriptNoteId === undefined ? undefined : { [NOTIFICATION_SCRIPT_HEADER]: scriptNoteId };
}

function toRef({ id, raisedAt }: TriliumNotification): NotificationRef {
    return { id, raisedAt };
}

function compareText(a: string, b: string) {
    if (a === b) {
        return 0;
    }
    return a < b ? -1 : 1;
}

/** The code of a refused request: the body of every refusal of a notification route is its code. */
export function getErrorCode(error: unknown): NotificationErrorCode {
    let body: unknown = error;
    if (typeof error === "string") {
        try {
            body = JSON.parse(error);
        } catch {
            return "internal";
        }
    }

    const code = (body as { code?: unknown } | null)?.code;
    return (NOTIFICATION_ERROR_CODES as readonly unknown[]).includes(code)
        ? code as NotificationErrorCode
        : "internal";
}

/** Logs a failure by a fixed text and its code: nothing of a row reaches the log. */
function reportFailure(task: string, error: unknown) {
    logError(`A notification request failed: ${task}, ${getErrorCode(error)}.`);
}

/** Logs what the `window` scope refused, by a fixed text and the code. */
function reportRefusal(code: NotificationErrorCode) {
    logError(`A transient notification of the window scope was refused: ${code}.`);
}

/** Whether froca has the note as protected, or not at all: both make a notification sensitive. */
async function isSensitiveNote(noteId: string) {
    try {
        const note = await froca.getNote(noteId, true);
        return !note || note.isProtected;
    } catch {
        return true;
    }
}

/** Loads the runner of frontend channels on first use, and runs it for an announced delivery. */
function runForwardedDelivery(message: ForwardMessage) {
    import("./notification_channels.js")
        .then((channels) => channels.runForwardedDelivery(message))
        .catch((e: unknown) => reportFailure("forward", e));
}

const notificationStore = new NotificationStore();
export default notificationStore;
