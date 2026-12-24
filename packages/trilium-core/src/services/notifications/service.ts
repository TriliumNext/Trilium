/**
 * @module
 *
 * The notification service: raises, updates, marks and dismissals, the private text of sensitive
 * notifications, budgets and the limit on what an instance admits, alerts, housekeeping, the timer
 * of rows dated ahead, the listeners for notes and synced rows, and the subscriptions to changes of
 * the view. It reaches the database through its store alone.
 */
import {
    type AlertBody,
    type AlertPresentation,
    ETAPI_NOTIFICATION_PRODUCER,
    getEtapiTokenIdOfProducer,
    isBuiltInNotificationProducer,
    NOTIFICATION_DISMISS_REASONS,
    NOTIFICATION_LIVE_LIMIT,
    NOTIFICATION_LIVE_LIMIT_FOR_OTHERS,
    NOTIFICATION_PAGE_SIZE,
    type NotificationCategory,
    type NotificationClearResult,
    type NotificationContent,
    type NotificationCounts,
    type NotificationDismissResponse,
    type NotificationFilter,
    type NotificationListResponse,
    type NotificationMarkRow,
    type NotificationPatch,
    type NotificationPrivateContent,
    type NotificationPrivateTextUpdate,
    type NotificationReach,
    type NotificationRow,
    type NoteRow,
    type TriliumNotification,
    type WebSocketMessage
} from "@triliumnext/commons";
import {
    compactContent,
    isNoteId,
    isReservedName,
    isToken,
    makeTextPrivate,
    matchesNotificationFilter,
    type PrivateText
} from "@triliumnext/commons/src/lib/notification_rules.js";
import { t } from "i18next";

import type BNotification from "../../becca/entities/bnotification.js";
import * as cls from "../context.js";
import events from "../events.js";
import { getLog } from "../log.js";
import { isProtectedSessionAvailable } from "../protected_session.js";
import { randomString } from "../utils/index.js";
import type { AlertSettlement, BackendNotificationHost } from "./core_channels.js";
import {
    AHEAD_TOLERANCE_MS,
    checkContentSize,
    checkFilter,
    checkInput,
    checkPatch,
    checkPlainPrivateTextSize,
    checkRefs,
    type CheckedRef,
    describeRow,
    formatUtcDateTime,
    getLinkNoteId,
    getNotificationErrorCode,
    getNotificationId,
    getReferencedNoteId,
    getTimeOfNotificationId,
    isNotificationId,
    isShownRow,
    NotificationError,
    parseContent,
    parseUtcDateTime,
    type RaiseOutcome,
    resolveView,
    type ViewContext,
    type ViewEntry
} from "./model.js";
import {
    getNotificationKeys,
    type NotificationKeys,
    openPrivateText,
    PRIVATE_TEXT_FIELDS,
    sealField
} from "./protected_text.js";
import {
    getActingRecipientId,
    getReader,
    isForPrimaryAdmin,
    isReadableBy,
    type Reader,
    type RecipientId,
    toRecipientId
} from "./recipients.js";
import type * as storeModule from "./store.js";
import TransientNotifications from "./transients.js";

export type NotificationStore = typeof storeModule;

/**
 * Who raises: a built-in feature by its name, a backend script by its note, a client by its
 * session, with the note of the frontend script that sends the request, or an ETAPI request by its
 * token. An ETAPI request without a token comes only from a server without authentication.
 */
export type NotificationProducer =
    | { kind: "built-in"; name: string }
    | { kind: "script"; noteId: string }
    | { kind: "client"; sessionId?: string; scriptNoteId?: string }
    | { kind: "etapi"; tokenId?: string };

export interface NotificationTransport {
    /** Sends a message to the clients of a recipient, or to every client without one. */
    send(message: WebSocketMessage, recipientId?: RecipientId): void;
    /**
     * Sends each client the message that `getMessage()` builds in a scope of the client's user. When
     * absent, every client gets the message of the current scope.
     */
    sendToEach?(getMessage: () => WebSocketMessage): void;
    /** The clients of a recipient that are connected, or all of them. One when absent. */
    getClientCount?(recipientId?: RecipientId): number;
}

export interface NotificationSettings {
    isCategoryOff(category: NotificationCategory, recipientId: RecipientId): boolean;
}

/**
 * The outcome of a raise. A built-in producer over its budget gets `queued`, or `overBudget` for a
 * call that passes `whenOverBudget: "refuse"`.
 */
export interface CreateResult {
    outcome: RaiseOutcome | "queued" | "overBudget";
    /** The new or the stored generation, `null` for the other outcomes. */
    notification: TriliumNotification | null;
}

export interface ViewOptions {
    /** Leaves the private text closed, also while a protected session is open. */
    isPublicOnly?: boolean;
    /** Leaves `etapiTokenName` out, without reading the token. */
    isTokenNameOmitted?: boolean;
    /**
     * The moment at which the current generation of an ID is found. The calls of one request pass
     * the same moment, so that each finds the generation that the others found.
     */
    nowMs?: number;
}

export interface CreateOptions extends ViewOptions {
    /**
     * The user that the notification is for, `null` for the admins. Without it, one of a built-in
     * producer is for the admins, and any other for the user of the current scope.
     */
    recipientId?: RecipientId;
    /**
     * What a raise does when its generation is stored already. `complete`, the default, checks and
     * counts it as a raise and, for the producer of the stored row, fills the private text that the
     * generation lacks. `return` returns the stored generation before the category, the budgets and
     * the limit are checked, draws from no budget and writes nothing.
     */
    whenStored?: "complete" | "return";
    /**
     * What a built-in producer over its budget gets. `queue`, the default, keeps the input and
     * writes it later. `refuse` stores nothing and returns the outcome `overBudget`.
     */
    whenOverBudget?: "queue" | "refuse";
}

/** What a built-in producer registers for its generations. All answer from memory. */
export interface ProducerGate {
    /** Whether the alert and the channel sends of a generation wait. */
    isHeld(notification: BNotification): boolean;
    /** Whether this instance announced the generation already. Such a one gets no alert. */
    isAnnounced?(notification: BNotification): boolean;
    /**
     * Called after the alert of a generation went to at least one client, or after a core channel
     * of the backend showed it.
     */
    onAlerted?(notification: BNotification): void;
    /**
     * Called when a core channel of the backend claims to show the alert of a generation. Its end
     * calls `onAlerted()` or `onAlertDropped()`.
     */
    onAlertPending?(notification: BNotification): void;
    /** Called when the core channels of the backend did not show an alert that they claimed. */
    onAlertDropped?(notification: BNotification): void;
}

/** The host of the core channels of the backend, to which the service offers each alert first. */
export type AlertHost = Pick<BackendNotificationHost, "offerAlert" | "hasAlertPresenter">;

/**
 * What a reader that keeps a view compares, to learn whether it is still the view: it is while
 * `seq` is the one that `getViewStamp()` returns and the clock is within the span.
 */
export interface ViewStamp {
    /** Grows with each committed change that `subscribeToChanges()` reports. */
    seq: number;
    /** The moment of the stamp. A clock set back behind it can show another view. */
    validFromMs: number;
    /**
     * The first moment after `validFromMs` at which a generation or an erasure dated ahead comes
     * within the hour, or `null` when none is ahead.
     */
    validUntilMs: number | null;
}

export interface NotificationServiceDependencies {
    store: NotificationStore;
    transport: NotificationTransport;
    settings: NotificationSettings;
    /** When this instance last applied a batch of sync, in milliseconds. */
    getLastSyncedBatchTime(): number;
    /** Called after `releaseHeld()`, so that the forwarder goes on with what it held. */
    onReleased?(): void;
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** An alert is sent for a notification raised within this time. */
const ALERT_WINDOW_MS = 10 * MINUTE;
/** The instance has settled once no synced batch was applied for this time. */
const SETTLE_MS = 10 * SECOND;
/** Alerts for synced rows wait for the instance to settle at most this long. */
const SETTLE_LIMIT_MS = 2 * MINUTE;
/** The longest wait of the timer of rows dated ahead. */
const DUE_TIMER_MAX_MS = DAY;
/** The timer of rows dated ahead fires at most once in this time. */
const DUE_TIMER_MIN_INTERVAL_MS = MINUTE;
/** A log line and a toast about refused raises are repeated at most once in this time. */
const REPORT_INTERVAL_MS = MINUTE;

const PRODUCER_MINUTE_BUDGET = 30;
const SHARED_MINUTE_BUDGET = 120;
const DAILY_BUDGET = 500;
const GENERATED_ID_LENGTH = 16;
/** The entity changes that one look reads at most. More grow `seq` unread. */
const LOOK_LIMIT = 1000;
/** The tables whose rows the view reads. */
const VIEW_ENTITY_NAMES = new Set([
    "notifications", "notification_marks", "notification_private_texts"
]);

export default class NotificationService {

    private readonly store: NotificationStore;
    private readonly transport: NotificationTransport;
    private readonly settings: NotificationSettings;
    private readonly getLastSyncedBatchTime: () => number;
    private readonly onReleased: (() => void) | undefined;
    private readonly budgets = new RaiseBudgets();
    private readonly transients: TransientNotifications;
    /** The gates of built-in producers, by producer name. A stop keeps them. */
    private readonly gates = new Map<string, ProducerGate>();
    /** The host of the core channels of the backend. A stop keeps it. */
    private alertHost: AlertHost | null = null;
    /** Raises of built-in producers over their budget, oldest first. */
    private readonly queuedRaises: {
        input: unknown; producer: NotificationProducer; recipientId: RecipientId;
    }[] = [];
    /** The generations that this backend alerted for, with their times. */
    private readonly alerted = new Map<string, number>();
    private readonly pendingAlerts = new Set<string>();
    /** The generations that sync brought since the instance last settled. */
    private readonly syncedArrivals = new Set<string>();
    private readonly lastReports = new Map<string, number>();
    private isStarted = false;
    private isSubscribed = false;
    /** Whether sync brought notifications or deleted notes since the instance last settled. */
    private hasSyncedChanges = false;
    private settleTimer: ReturnType<typeof setTimeout> | null = null;
    private settleWaitStartMs = 0;
    private queueTimer: ReturnType<typeof setTimeout> | null = null;
    private alertTimer: ReturnType<typeof setTimeout> | null = null;
    private housekeepingTimer: ReturnType<typeof setInterval> | null = null;
    private dueTimer: ReturnType<typeof setTimeout> | null = null;
    private dueAtMs: number | null = null;
    private lastDueFireMs = -Infinity;
    private lastDueCheckMs = 0;
    private readonly changeListeners = new Set<() => void>();
    private readonly transientListeners = new Set<() => void>();
    /** Grows with each change of what the view depends on: see `getViewStamp()`. */
    private seq = 0;
    /** The `seq` of the last call of the change listeners. */
    private notifiedSeq = 0;
    /** The newest entity change that the last look found. */
    private lookedChangeId = 0;
    /** `validUntilMs` of the stamp, computed at `computedAtMs` for `seq`. */
    private viewBound: { seq: number; computedAtMs: number; validUntilMs: number | null } | null =
        null;

    constructor(dependencies: NotificationServiceDependencies) {
        this.store = dependencies.store;
        this.transport = dependencies.transport;
        this.settings = dependencies.settings;
        this.getLastSyncedBatchTime = dependencies.getLastSyncedBatchTime;
        this.onReleased = dependencies.onReleased;
        this.transients = new TransientNotifications({
            transport: this.transport,
            isNoteSensitive: (noteId) => this.isNoteSensitive(noteId),
            isProtectedSessionOpen: () => isProtectedSessionAvailable(),
            getEtapiTokenName: (producer) => this.getEtapiTokenName(producer),
            onBroadcast: () => this.notifyTransientListeners()
        });
    }

    /**
     * Raises a notification by the rules of a raise. A built-in producer over its budget is
     * queued, and its raise is written once the budget allows, unless the call passes
     * `whenOverBudget: "refuse"`. A raise of a stored generation writes only for the producer of
     * the stored row.
     *
     * @returns the outcome, with the notification for `new` and `stored`.
     * @throws NotificationError for input that fails a check, a budget or the limit. Each check
     *         runs before the first write.
     */
    create(
        input: unknown,
        producer: NotificationProducer,
        options: CreateOptions = {}
    ): CreateResult {
        const nowMs = options.nowMs ?? Date.now();
        const isBuiltIn = producer.kind === "built-in";
        const checked = checkInput(input, isBuiltIn, nowMs);
        const recipientId = getRecipientId(producer, options);
        if (options.whenStored === "return" && checked.id !== undefined
            && checked.raisedAtMs !== undefined) {
            const stored = this.store.getNotification(
                getNotificationId(checked.id, checked.raisedAtMs, recipientId));
            if (stored) {
                return { outcome: "stored", notification: this.toView(stored, nowMs, options) };
            }
        }
        if (this.settings.isCategoryOff(checked.category, recipientId)) {
            return { outcome: "categoryOff", notification: null };
        }

        const budget = getBudget(producer, recipientId);
        const budgetCode = this.budgets.check(budget, nowMs);
        if (budgetCode && isBuiltIn) {
            if (options.whenOverBudget === "refuse") {
                return { outcome: "overBudget", notification: null };
            }
            this.queueRaise(input, producer, recipientId);
            return { outcome: "queued", notification: null };
        }
        if (budgetCode) {
            this.report(`dropped:${budget.producer}`, budgetCode,
                `Dropped notifications of ${budget.producer} over its budget.`,
                "notifications.budget-toast", recipientId);
            throw new NotificationError(budgetCode);
        }

        // Refusals come before the transaction: a nested one that throws runs the rollback hook.
        const id = checked.id ?? randomString(GENERATED_ID_LENGTH);
        const raisedAtMs = checked.raisedAtMs
            ?? toTimeMs(this.store.getDefaultRaisedAt(id, nowMs, recipientId));
        const outcome = this.store.classify(id, raisedAtMs, nowMs, recipientId);
        if (outcome === "erased" || outcome === "late") {
            return { outcome, notification: null };
        }
        if (outcome === "new") {
            this.checkAdmission(producer, recipientId);
        }

        const notificationId = getNotificationId(id, raisedAtMs, recipientId);
        const stored = outcome === "stored" ? this.store.getNotification(notificationId) : null;
        if (stored && stored.producer !== getProducerName(producer)) {
            this.budgets.draw(budget, nowMs);
            return { outcome, notification: this.toView(stored, nowMs, options) };
        }

        const linkNoteId = checked.content.link === undefined
            ? null : getLinkNoteId(checked.content.link);
        // A stored generation keeps the sensitivity of its row, whatever a second raise passes.
        const isSensitive = stored
            ? describeRow(stored, this.store.getViewContext(nowMs)).isSensitive
            : checked.isNamedSensitive || this.store.hasMark(notificationId, "sensitive")
                || this.isNoteSensitive(checked.noteId ?? linkNoteId);
        // Root text that comes without private text is not trusted for a sensitive one.
        const made = isSensitive && !checked.privateText
            ? makeTextPrivate(checked.content)
            : { content: checked.content, text: {} };
        const keys = isSensitive ? getNotificationKeys() : null;
        const privateContent = keys
            ? this.buildPrivateText(notificationId, keys,
                { fill: checked.privateText ?? made.text })
            : null;
        this.budgets.draw(budget, nowMs);

        return this.store.transactional(() => {
            const notification = stored ?? this.store.raise({
                id,
                raisedAt: formatUtcDateTime(raisedAtMs),
                tag: checked.tag,
                noteId: checked.noteId,
                category: checked.category,
                type: checked.type,
                attentionLevel: checked.attentionLevel,
                isSensitive,
                producer: getProducerName(producer),
                content: JSON.stringify(made.content),
                userId: recipientId
            }, { nowMs }).notification;
            if (!notification) {
                throw new NotificationError("internal");
            }

            if (isSensitive) {
                this.store.writeMark(notificationId, "sensitive", nowMs);
                this.enforceSensitivity(notification, nowMs);
            }
            if (privateContent !== null) {
                this.store.writePrivateText(notificationId, privateContent, nowMs);
            }
            if (outcome === "new") {
                this.queueAlert(notificationId);
            }
            return { outcome, notification: this.toView(notification, nowMs, options) };
        });
    }

    /** The budget that a raise of the producer exceeds now, as `create()` checks it, or `null`. */
    checkBudget(
        producer: NotificationProducer,
        { nowMs = Date.now(), recipientId = getRecipientId(producer) }:
            Pick<CreateOptions, "nowMs" | "recipientId"> = {}
    ) {
        return this.budgets.check(getBudget(producer, recipientId), nowMs);
    }

    /**
     * Changes the current generation of an ID, dated now or one millisecond after its stored date.
     *
     * @param expected the revision that the caller read; another stored revision is refused.
     * @throws NotificationError for a patch that fails a check, an ID without a current
     *         generation, a stale revision or a budget.
     */
    update(
        id: unknown,
        patch: unknown,
        producer: NotificationProducer,
        expected?: unknown,
        options: ViewOptions = {}
    ): TriliumNotification {
        const nowMs = options.nowMs ?? Date.now();
        const isBuiltIn = producer.kind === "built-in";
        if (!isToken(id) || (expected !== undefined && typeof expected !== "string")) {
            throw new NotificationError("invalid-input");
        }
        if (!isBuiltIn && isReservedName(id)) {
            throw new NotificationError("reserved-name");
        }
        const checked = checkPatch(patch);

        const context = this.store.getViewContext(nowMs);
        const notification = this.getCurrent(id, context);
        if (!notification) {
            throw new NotificationError("not-found");
        }
        if (expected !== undefined && expected !== this.store.getRevision(notification)) {
            throw new NotificationError("stale-revision");
        }

        const budget = getBudget(producer, getRecipientId(producer));
        const budgetCode = this.budgets.check(budget, nowMs);
        if (budgetCode && !isBuiltIn) {
            throw new NotificationError(budgetCode);
        }

        const hasPrivateText = checked.protectedTitle !== undefined
            || checked.protectedDescription !== undefined;
        const isSensitive = describeRow(notification, context).isSensitive
            || checked.sensitive === true || hasPrivateText;
        const stored = parseContent(notification.content) ?? { v: 1 };
        // The text of a version without the flag is not public once the notification is.
        const base = isSensitive && !notification.isSensitive
            ? makeTextPrivate(stored)
            : { content: stored, text: {} };
        const patched = patchContent(base.content, checked, isSensitive && !hasPrivateText);
        checkContentSize(patched.content);
        const set: PrivateText = { ...patched.text };
        if (checked.protectedTitle !== undefined) {
            set.title = checked.protectedTitle;
        }
        if (checked.protectedDescription !== undefined) {
            set.description = checked.protectedDescription;
        }
        const keys = isSensitive ? getNotificationKeys() : null;
        const privateContent = keys
            ? this.buildPrivateText(notification.notificationId, keys, { set, fill: base.text })
            : null;
        this.budgets.draw(budget, nowMs);

        return this.store.transactional(() => {
            this.store.rewrite(notification,
                { content: JSON.stringify(patched.content), isSensitive }, nowMs);
            if (isSensitive) {
                this.store.writeMark(notification.notificationId, "sensitive", nowMs);
            }
            if (privateContent !== null) {
                this.store.writePrivateText(notification.notificationId, privateContent, nowMs);
            }
            return this.toView(notification, nowMs, options);
        });
    }

    /** Writes the mark of the state for each stored generation of the refs. */
    setState(refs: unknown, state: unknown) {
        const checkedRefs = checkRefs(refs);
        if (state !== "seen" && state !== "read") {
            throw new NotificationError("invalid-input");
        }

        const nowMs = Date.now();
        this.store.transactional(() => {
            for (const ref of checkedRefs) {
                const notification = this.findReadable(ref);
                if (notification) {
                    this.store.writeMark(notification.notificationId, state, nowMs);
                }
            }
        });
    }

    /** Erases the stored generations of the refs, but no persistent one that the user dismisses. */
    dismiss(refs: unknown, reason: unknown): NotificationDismissResponse {
        const checkedRefs = checkRefs(refs);
        if (!(NOTIFICATION_DISMISS_REASONS as readonly unknown[]).includes(reason)) {
            throw new NotificationError("invalid-input");
        }

        const nowMs = Date.now();
        return this.store.transactional(() => {
            const erased: string[] = [];
            let refused = 0;
            for (const ref of checkedRefs) {
                const notification = this.findReadable(ref);
                if (!notification) {
                    continue;
                }
                if (reason === "user" && notification.type === "persistent") {
                    refused++;
                    continue;
                }
                erased.push(notification.notificationId);
            }
            this.store.eraseNotifications(erased, nowMs);
            return { refused };
        });
    }

    /** Erases the current generation of an ID. */
    dismissById(id: unknown, options: ViewOptions = {}) {
        if (!isToken(id)) {
            throw new NotificationError("invalid-input");
        }

        const nowMs = options.nowMs ?? Date.now();
        this.store.transactional(() => {
            const notification = this.getCurrent(id, this.store.getViewContext(nowMs));
            if (notification) {
                this.store.eraseNotifications([ notification.notificationId ], nowMs);
            }
        });
    }

    /**
     * Creates a transient notification, or replaces one with its owner token. One of a client or
     * of ETAPI ends a minute after its last change, and one of backend code with the process.
     *
     * @returns the owner token.
     * @throws NotificationError for input that fails a check, a missing or wrong token for an ID
     *         that exists, and a create beyond the limits.
     */
    putTransient(id: unknown, input: unknown, producer: NotificationProducer, token?: unknown) {
        return this.transients.put(id, input, {
            name: getProducerName(producer),
            key: getBudgetKey(producer),
            recipientId: getRecipientId(producer),
            isBuiltIn: producer.kind === "built-in",
            expires: producer.kind !== "built-in" && producer.kind !== "script"
        }, token);
    }

    /** Ends a transient notification. @throws NotificationError for a missing or wrong token. */
    dismissTransient(id: unknown, token: unknown) {
        this.transients.dismiss(id, token);
    }

    getById(id: unknown, options: ViewOptions = {}): TriliumNotification | null {
        if (!isToken(id)) {
            throw new NotificationError("invalid-input");
        }

        const nowMs = options.nowMs ?? Date.now();
        const notification = this.getCurrent(id, this.store.getViewContext(nowMs));
        return notification ? this.toView(notification, nowMs, options) : null;
    }

    /** Every shown notification with the tag, newest first. */
    getByTag(tag: unknown): TriliumNotification[] {
        if (!isToken(tag)) {
            throw new NotificationError("invalid-input");
        }
        return this.list({ tag });
    }

    /**
     * The view, newest first, of the notifications that match the filter.
     *
     * @throws NotificationError `invalid-input` for a filter that fails a check.
     */
    list(filter?: unknown, options: ViewOptions = {}): TriliumNotification[] {
        const checked = checkFilter(filter);
        const nowMs = options.nowMs ?? Date.now();
        const keys = this.getKeys(options);
        return this.selectEntries(checked, {}, nowMs)
            .map((entry) => this.entryToView(entry, keys, options.isTokenNameOmitted));
    }

    /**
     * The stored generations, which the limits of admission count, whatever the view shows. A reader
     * with notifications of two recipients, as an admin has, gets the higher count.
     */
    getStoredCount() {
        const reader = getReader();
        if (!reader) {
            return this.store.getStoredNotifications().length;
        }
        const ofUser = this.store.countStoredFor(reader.userId);
        return reader.isAdmin ? Math.max(ofUser, this.store.countStoredFor(null)) : ofUser;
    }

    /** The transient notifications as the clients get them, oldest first. */
    listTransients() {
        return this.transients.list();
    }

    /**
     * Calls the listener beside each `transient-notifications` message: after a change, a
     * dismissal or an expiry.
     *
     * @returns a function that ends the subscription.
     */
    subscribeToTransientChanges(listener: () => void): () => void {
        const entry = () => listener();
        this.transientListeners.add(entry);
        return () => {
            this.transientListeners.delete(entry);
        };
    }

    /**
     * The producers that have raised their daily budget, and the moment at which the first of them
     * gets a raise back, `null` for none.
     */
    getDailyBudgets({ nowMs = Date.now() }: { nowMs?: number } = {}) {
        const reader = getReader();
        return {
            reached: this.budgets.getDailyBudgetReached(nowMs, reader),
            nextChangeMs: this.budgets.getDailyBudgetChangeMs(nowMs)
        };
    }

    /**
     * Writes the mark of the state for every notification that matches and that the reach takes.
     *
     * @returns their number, the notifications that were marked already included.
     */
    markMatching(filter: unknown, state: unknown, reach: NotificationReach = {}): number {
        const checked = checkFilter(filter);
        if (state !== "seen" && state !== "read") {
            throw new NotificationError("invalid-input");
        }

        const nowMs = Date.now();
        return this.store.transactional(() => {
            const entries = this.selectEntries(checked, reach, nowMs)
                .filter(({ row }) => !reach.isBuiltInKept || !isBuiltInRow(row));
            for (const { row } of entries) {
                this.store.writeMark(row.notificationId, state, nowMs);
            }
            return entries.length;
        });
    }

    /**
     * Erases the standard notifications that match and that the reach takes, and counts what it
     * left of them: the persistent ones and, where the reach keeps them, the built-in ones.
     */
    dismissMatching(filter: unknown, reach: NotificationReach = {}): NotificationClearResult {
        const checked = checkFilter(filter);
        const nowMs = Date.now();
        return this.store.transactional(() => {
            const erased: string[] = [];
            let kept = 0;
            for (const { row } of this.selectEntries(checked, reach, nowMs)) {
                if (row.type === "persistent" || (reach.isBuiltInKept && isBuiltInRow(row))) {
                    kept++;
                } else {
                    erased.push(row.notificationId);
                }
            }
            this.store.eraseNotifications(erased, nowMs);
            return { dismissed: erased.length, kept };
        });
    }

    /**
     * One page of the view, newest first, after the generation that `after` names. The first page
     * also has the counts of the whole view.
     */
    getPage(after?: unknown): NotificationListResponse {
        if (after !== undefined && !isNotificationId(after)) {
            throw new NotificationError("invalid-input");
        }

        const nowMs = Date.now();
        const view = resolveView(this.getReadable(), this.store.getViewContext(nowMs));
        const start = after === undefined ? 0 : findPageStart(view, after);
        const page = view.slice(start, start + NOTIFICATION_PAGE_SIZE);
        const keys = getNotificationKeys();
        const response: NotificationListResponse = {
            notifications: page.map((entry) => this.entryToView(entry, keys)),
            changeId: this.store.getMaxEntityChangeId()
        };

        const last = page.at(-1);
        if (last && start + page.length < view.length) {
            response.next = last.row.notificationId;
        }
        if (after === undefined) {
            response.counts = this.getCounts(view, nowMs);
            response.transients = this.transients.list();
            response.transientSeq = this.transients.getSeq();
        }
        return response;
    }

    /**
     * What a `frontend-update` attaches to a change of the four tables: a generation as the view
     * gives it while it counts for the view, a mark as its row, a private text with the revision of
     * its notification and, while a protected session is open, its text. A channel record gets
     * nothing.
     */
    getClientEntity(entityName: string, entityId: string): object | null {
        const nowMs = Date.now();
        if (entityName === "notification_marks") {
            return this.store.getMark(entityId)?.getPojo() ?? null;
        }

        const notification = this.store.getNotification(entityId);
        if (!notification) {
            return null;
        }
        if (entityName === "notifications") {
            const context = this.store.getViewContext(nowMs);
            return isShownRow(notification, context)
                ? this.entryToView(describeRow(notification, context), getNotificationKeys())
                : null;
        }
        if (entityName !== "notification_private_texts") {
            return null;
        }
        const update: NotificationPrivateTextUpdate = {
            notificationId: entityId,
            revision: this.store.getRevision(notification),
            ...this.openPrivateFields(entityId, getNotificationKeys())
        };
        return update;
    }

    /**
     * Calls the listener after each committed change of a notification, a mark or a private text,
     * or of a note that a stored notification refers to. The view also changes by time alone, at
     * `validUntilMs` of its stamp, which a listener that keeps a view watches for itself.
     *
     * @returns a function that ends the subscription.
     */
    subscribeToChanges(listener: () => void): () => void {
        if (this.changeListeners.size === 0) {
            this.look();
            this.notifiedSeq = this.seq;
        }

        const entry = () => listener();
        this.changeListeners.add(entry);
        return () => {
            this.changeListeners.delete(entry);
        };
    }

    /** Calls the change listeners when `seq` grew since their last call. `ws` calls it. */
    notifyChanged() {
        if (this.changeListeners.size === 0) {
            return;
        }

        this.look();
        if (this.seq === this.notifiedSeq) {
            return;
        }
        this.notifiedSeq = this.seq;
        for (const listener of [ ...this.changeListeners ]) {
            try {
                listener();
            } catch {
                getLog().error("A listener of notification changes failed: internal.");
            }
        }
    }

    /** The stamp of the view at `nowMs`, by the entity changes up to now. */
    getViewStamp(options: { nowMs?: number } = {}): ViewStamp {
        const nowMs = options.nowMs ?? Date.now();
        this.look();
        let bound = this.viewBound;
        if (!bound || bound.seq !== this.seq || nowMs < bound.computedAtMs
            || (bound.validUntilMs !== null && nowMs >= bound.validUntilMs)) {
            const earliestMs = this.store.getEarliestTimeAhead(nowMs);
            bound = {
                seq: this.seq,
                computedAtMs: nowMs,
                validUntilMs: earliestMs === null ? null : earliestMs - AHEAD_TOLERANCE_MS
            };
            this.viewBound = bound;
        }
        return { seq: this.seq, validFromMs: nowMs, validUntilMs: bound.validUntilMs };
    }

    /**
     * Makes the text of the notifications about a note private, as `protectNote()` protects it in a
     * protected session: the title and the description move to the private text.
     */
    protectNotificationsAbout(noteId: string) {
        this.transients.protectAbout(noteId);
        const nowMs = Date.now();
        const keys = getNotificationKeys();
        for (const notification of this.store.getNotificationsAbout(noteId)) {
            const { notificationId } = notification;
            if (!notification.isSensitive) {
                const made = makeTextPrivate(parseContent(notification.content) ?? { v: 1 });
                const privateContent = keys
                    ? this.buildPrivateText(notificationId, keys, { set: made.text })
                    : null;
                this.store.rewrite(notification,
                    { content: JSON.stringify(made.content), isSensitive: true }, nowMs);
                if (privateContent !== null) {
                    this.store.writePrivateText(notificationId, privateContent, nowMs);
                }
            }
            this.store.writeMark(notificationId, "sensitive", nowMs);
        }
    }

    /** Erases the notifications about a note that was deleted. */
    eraseNotificationsAbout(noteId: string) {
        const notificationIds = this.store.getNotificationsAbout(noteId)
            .map(({ notificationId }) => notificationId);
        this.store.eraseNotifications(notificationIds);
    }

    /**
     * Erases what newer and erased generations cover and the notifications of deleted notes, trims
     * the history, and rewrites the versions that meet the fact that they are sensitive.
     */
    runHousekeeping() {
        const nowMs = Date.now();
        this.store.transactional(() => {
            this.store.runHousekeeping(nowMs);
            for (const notification of this.store.getStoredNotifications()) {
                this.enforceSensitivity(notification, nowMs);
            }
        });
    }

    /** Registers the gate of a built-in producer, in place of an earlier one. */
    registerProducerGate(producerName: string, gate: ProducerGate) {
        this.gates.set(producerName, gate);
    }

    /** Whether the gate of the generation's producer holds it. `false` without a gate. */
    isHeld(notification: BNotification): boolean {
        return this.gates.get(notification.producer)?.isHeld(notification) ?? false;
    }

    /**
     * Queues the alerts of generations that their gate released, and wakes the forwarder.
     * `isAlertDue()` still decides each alert.
     */
    releaseHeld(notificationIds: string[]) {
        for (const notificationId of notificationIds) {
            this.queueAlert(notificationId);
        }
        this.onReleased?.();
    }

    /** Sets the host of the core channels of the backend, to which each alert is offered first. */
    setAlertHost(host: AlertHost) {
        this.alertHost = host;
    }

    /**
     * Offers an alert to the core channels of the backend that present alerts, as
     * `BackendNotificationHost.offerAlert()` does.
     *
     * @returns what the channels claimed, merged; `{}` without a host.
     */
    offerAlert(
        key: string,
        read: () => AlertBody | null,
        onSettled: (settlement: AlertSettlement) => void
    ): AlertPresentation {
        return this.alertHost?.offerAlert(key, read, onSettled) ?? {};
    }

    /** Whether a core channel of the backend presents alerts. */
    hasAlertPresenter() {
        return this.alertHost?.hasAlertPresenter() ?? false;
    }

    /**
     * Subscribes the listeners, runs housekeeping, and arms the hourly housekeeping and the timer
     * of rows dated ahead.
     */
    start() {
        if (this.isStarted) {
            return;
        }

        this.isStarted = true;
        this.subscribe();
        this.lastDueCheckMs = Date.now();
        this.runTimed("housekeeping", () => this.runHousekeeping());
        this.housekeepingTimer = setInterval(
            () => this.runTimed("housekeeping", () => this.runHousekeeping()), HOUR);
        this.armDueTimer();
    }

    /**
     * Stops the timers and the listeners, and forgets the budgets, the queue, the alerts and the
     * transient notifications.
     */
    stop() {
        this.isStarted = false;
        for (const timer of [ this.settleTimer, this.queueTimer, this.alertTimer, this.dueTimer ]) {
            if (timer !== null) {
                clearTimeout(timer);
            }
        }
        if (this.housekeepingTimer !== null) {
            clearInterval(this.housekeepingTimer);
        }
        this.settleTimer = this.queueTimer = this.alertTimer = this.dueTimer = null;
        this.housekeepingTimer = null;
        this.dueAtMs = null;
        this.lastDueFireMs = -Infinity;
        this.hasSyncedChanges = false;
        this.syncedArrivals.clear();
        this.pendingAlerts.clear();
        this.alerted.clear();
        this.queuedRaises.length = 0;
        this.budgets.clear();
        this.lastReports.clear();
        this.transients.stop();
    }

    private subscribe() {
        if (this.isSubscribed) {
            return;
        }

        this.isSubscribed = true;
        events.subscribe(events.ENTITY_CHANGE_SYNCED, ({ entityName, entityRow }) =>
            this.onSyncedChange(entityName, entityRow));
        events.subscribe(events.ENTITY_DELETE_SYNCED, ({ entityName, entityId }) =>
            this.onSyncedDeletion(entityName, entityId));
        events.subscribe(events.ENTITY_DELETED, ({ entityName, entityId }) => {
            if (this.isStarted && entityName === "notes") {
                this.runListener(entityName, entityId,
                    () => this.eraseNotificationsAbout(entityId));
            }
        });
    }

    /** Calls the listeners of transient changes, beside the message to the clients. */
    private notifyTransientListeners() {
        for (const listener of [ ...this.transientListeners ]) {
            try {
                listener();
            } catch {
                getLog().error("A listener of transient notification changes failed: internal.");
            }
        }
    }

    /** Rewrites a synced version that meets the fact, and keeps a synced generation to alert. */
    private onSyncedChange(entityName: string, entityRow: unknown) {
        if (!this.isStarted) {
            return;
        }

        if (entityName === "notifications") {
            const { notificationId } = entityRow as NotificationRow;
            this.runListener(entityName, notificationId, () => {
                const notification = this.store.getNotification(notificationId);
                /* v8 ignore else -- becca's loader stores a synced row before this listener runs */
                if (notification) {
                    this.enforceSensitivity(notification, Date.now());
                    this.syncedArrivals.add(notificationId);
                }
            });
            this.hasSyncedChanges = true;
        } else if (entityName === "notification_marks") {
            const { notificationId, kind } = entityRow as NotificationMarkRow;
            this.runListener(entityName, notificationId, () => {
                const notification = this.store.getNotification(notificationId);
                if (notification && kind === "sensitive") {
                    this.enforceSensitivity(notification, Date.now());
                }
            });
            this.hasSyncedChanges = true;
        } else if (entityName === "notification_private_texts") {
            this.hasSyncedChanges = true;
        } else if (entityName === "notes" && (entityRow as NoteRow).isProtected) {
            const { noteId } = entityRow as NoteRow;
            this.runListener(entityName, noteId, () => {
                this.transients.protectAbout(noteId);
                for (const notification of this.store.getNotificationsAbout(noteId)) {
                    this.enforceSensitivity(notification, Date.now());
                }
            });
        }
        this.waitForSettling();
    }

    private onSyncedDeletion(entityName: string, entityId: string) {
        if (!this.isStarted) {
            return;
        }

        if (entityName === "notifications" || entityName === "notes") {
            this.hasSyncedChanges = true;
        }
        this.waitForSettling();
    }

    private waitForSettling() {
        if (this.settleTimer !== null) {
            return;
        }

        this.settleWaitStartMs = Date.now();
        this.settleTimer = setTimeout(() => this.checkSettled(), SETTLE_MS);
    }

    private checkSettled() {
        this.settleTimer = null;
        const nowMs = Date.now();
        const quietMs = nowMs - this.getLastSyncedBatchTime();
        const waitedMs = nowMs - this.settleWaitStartMs;
        if (quietMs < SETTLE_MS && waitedMs < SETTLE_LIMIT_MS) {
            const delayMs = Math.min(SETTLE_MS - quietMs, SETTLE_LIMIT_MS - waitedMs);
            this.settleTimer = setTimeout(() => this.checkSettled(), delayMs);
            return;
        }

        if (this.hasSyncedChanges) {
            this.hasSyncedChanges = false;
            this.runTimed("housekeeping", () => this.runHousekeeping());
        }
        for (const notificationId of this.syncedArrivals) {
            this.queueAlert(notificationId);
        }
        this.syncedArrivals.clear();
        this.armDueTimer();
    }

    /** Arms the timer for the earliest moment at which a row dated ahead comes within the hour. */
    private armDueTimer() {
        if (this.dueTimer !== null) {
            clearTimeout(this.dueTimer);
            this.dueTimer = null;
        }

        const nowMs = Date.now();
        const earliestMs = this.runTimed("due-timer", () => this.store.getEarliestTimeAhead(nowMs));
        if (earliestMs === null || earliestMs === undefined) {
            this.dueAtMs = null;
            return;
        }

        this.dueAtMs = earliestMs - AHEAD_TOLERANCE_MS;
        const fireAtMs = Math.max(Math.min(this.dueAtMs, nowMs + DUE_TIMER_MAX_MS),
            this.lastDueFireMs + DUE_TIMER_MIN_INTERVAL_MS);
        this.dueTimer = setTimeout(() => this.onDueTimer(), Math.max(0, fireAtMs - nowMs));
    }

    private onDueTimer() {
        this.dueTimer = null;
        const nowMs = Date.now();
        this.lastDueFireMs = nowMs;
        if (this.dueAtMs !== null && nowMs >= this.dueAtMs) {
            this.runTimed("housekeeping", () => this.runHousekeeping());
            // The generations that came within the hour since the last check alert as synced ones.
            for (const notification of this.store.getStoredNotifications()) {
                const timeMs = getTimeOfNotificationId(notification.notificationId);
                if (timeMs > this.lastDueCheckMs + AHEAD_TOLERANCE_MS
                    && timeMs <= nowMs + AHEAD_TOLERANCE_MS) {
                    this.queueAlert(notification.notificationId);
                }
            }
            this.lastDueCheckMs = nowMs;
            this.transport.send({ type: "notifications-due" });
        }
        this.armDueTimer();
    }

    /** Sends the alert once the transaction that wrote the generation has ended. */
    private queueAlert(notificationId: string) {
        this.pendingAlerts.add(notificationId);
        if (this.alertTimer === null) {
            this.alertTimer = setTimeout(() => this.flushAlerts(), 0);
        }
    }

    private flushAlerts() {
        this.alertTimer = null;
        const nowMs = Date.now();
        for (const [ notificationId, timeMs ] of this.alerted) {
            if (nowMs - timeMs > ALERT_WINDOW_MS) {
                this.alerted.delete(notificationId);
            }
        }

        const notificationIds = [ ...this.pendingAlerts ];
        this.pendingAlerts.clear();
        for (const notificationId of notificationIds) {
            const notification = this.store.getNotification(notificationId);
            if (!notification
                || !this.runTimed("alert", () => this.isAlertDue(notification, nowMs))) {
                continue;
            }
            this.alerted.set(notificationId, getTimeOfNotificationId(notificationId));
            this.sendAlert(notification);
        }
    }

    /**
     * Offers the alert of a generation to the core channels of the backend, then sends it to the
     * clients with what the channels claimed. While a claim of `isShown` runs, the gate keeps the
     * alert pending.
     */
    private sendAlert(notification: BNotification) {
        const { notificationId, userId } = notification;
        const isSeen = this.runTimed("alert",
            () => (this.transport.getClientCount?.(userId) ?? 1) > 0);
        const claimed = this.runTimed("alert-offer", () => isForPrimaryAdmin(userId)
            ? this.offerAlert(notificationId, () => this.readAlert(notification),
                (settlement) => this.onAlertSettled(notification, settlement))
            : {}) ?? {};
        this.runTimed("alert", () => this.transport.send(
            withClaims({ type: "notification-alert", notificationId }, claimed), userId));

        const gate = this.gates.get(notification.producer);
        if (claimed.isShown) {
            this.runTimed("alert", () => gate?.onAlertPending?.(notification));
        } else if (isSeen) {
            this.runTimed("alert", () => gate?.onAlerted?.(notification));
        }
    }

    /** The alert of a generation in the public view, while it is current and pending. */
    private readAlert(alerted: BNotification): AlertBody | null {
        const nowMs = Date.now();
        if (!this.isCurrent(alerted, this.store.getViewContext(nowMs))) {
            return null;
        }
        const notification = this.toView(alerted, nowMs, { isPublicOnly: true });
        return notification.state === "pending" ? { kind: "notification", notification } : null;
    }

    /**
     * Ends an alert that a core channel claimed: the gate records a display, and after a release
     * the clients get the alert again.
     */
    private onAlertSettled(notification: BNotification, settlement: AlertSettlement) {
        const gate = this.gates.get(notification.producer);
        if (settlement.outcome === "shown") {
            this.runTimed("alert", () => gate?.onAlerted?.(notification));
            return;
        }

        this.runTimed("alert", () => gate?.onAlertDropped?.(notification));
        this.runTimed("alert", () => this.transport.send({
            type: "notification-alert", notificationId: notification.notificationId,
            claimed: settlement.claimed, isReoffer: true
        }, notification.userId));
    }

    /**
     * Whether a generation gets an alert: it is current and pending, of level `medium` or `high`,
     * raised within the last 10 minutes, not alerted before, and neither held nor announced by
     * the gate of its producer.
     */
    private isAlertDue(notification: BNotification, nowMs: number) {
        const { notificationId } = notification;
        if (this.alerted.has(notificationId) || notification.attentionLevel === "low"
            || nowMs - getTimeOfNotificationId(notificationId) > ALERT_WINDOW_MS
            || this.isHeld(notification)
            || this.gates.get(notification.producer)?.isAnnounced?.(notification)) {
            return false;
        }

        const context = this.store.getViewContext(nowMs);
        return this.isCurrent(notification, context)
            && describeRow(notification, context).state === "pending";
    }

    private queueRaise(
        input: unknown, producer: NotificationProducer, recipientId: RecipientId
    ) {
        this.queuedRaises.push({ input, producer, recipientId });
        this.armQueueTimer();
    }

    private armQueueTimer() {
        const first = this.queuedRaises[0];
        if (!first || this.queueTimer !== null) {
            return;
        }

        const { key } = getBudget(first.producer, first.recipientId);
        const delayMs = this.budgets.getWait(key, Date.now());
        this.queueTimer = setTimeout(() => this.flushQueue(), delayMs);
    }

    /** Writes the queued raises that the budgets of their producers allow, in their order. */
    private flushQueue() {
        this.queueTimer = null;
        while (this.queuedRaises.length > 0) {
            const { input, producer, recipientId } = this.queuedRaises[0];
            if (this.budgets.check(getBudget(producer, recipientId), Date.now())) {
                break;
            }
            this.queuedRaises.shift();
            this.runTimed("queued-raise", () => this.create(input, producer, { recipientId }));
        }
        this.armQueueTimer();
    }

    /** @throws NotificationError `full` while the recipient has the limit of the producer. */
    private checkAdmission(producer: NotificationProducer, recipientId: RecipientId) {
        const limit = producer.kind === "built-in"
            ? NOTIFICATION_LIVE_LIMIT
            : NOTIFICATION_LIVE_LIMIT_FOR_OTHERS;
        if (this.store.countStoredFor(recipientId) < limit) {
            return;
        }

        this.report("full", "full",
            "Refused a notification: this instance holds its limit of notifications.",
            "notifications.full-toast", recipientId);
        throw new NotificationError("full");
    }

    /** Logs a refusal and sends its toast, each at most once a minute per kind and recipient. */
    private report(
        kind: string, code: string, logLine: string, toastKey: string, recipientId: RecipientId
    ) {
        const nowMs = Date.now();
        const toast = `toast:${code}:${recipientId ?? ""}`;
        if (nowMs - (this.lastReports.get(`log:${kind}`) ?? -Infinity) >= REPORT_INTERVAL_MS) {
            this.lastReports.set(`log:${kind}`, nowMs);
            getLog().error(`${logLine} Code: ${code}.`);
        }
        if (nowMs - (this.lastReports.get(toast) ?? -Infinity) >= REPORT_INTERVAL_MS) {
            this.lastReports.set(toast, nowMs);
            this.transport.send({ type: "toast", message: t(toastKey) }, recipientId);
        }
    }

    /**
     * Where this instance has the mark, or has the note as protected, rewrites a version without
     * the flag: its text is dropped and the row is flagged. A flagged row gets the mark it lacks.
     */
    private enforceSensitivity(notification: BNotification, nowMs: number) {
        const { notificationId } = notification;
        const isMarked = this.store.hasMark(notificationId, "sensitive");
        if (!notification.isSensitive) {
            const noteId = getReferencedNoteId(notification.noteId, notification.content);
            const isNoteProtected = noteId !== null
                && this.store.getNoteProtection(noteId) === "protected";
            if (!isMarked && !isNoteProtected) {
                return;
            }

            const made = makeTextPrivate(parseContent(notification.content) ?? { v: 1 });
            this.store.rewrite(notification,
                { content: JSON.stringify(made.content), isSensitive: true }, nowMs);
        }
        if (!isMarked) {
            this.store.writeMark(notificationId, "sensitive", nowMs);
        }
    }

    /**
     * The sealed private text of a generation after a write. A field of `set` replaces the stored
     * one, and an empty one clears it; a field of `fill` is written only where no stored field
     * opens. Every other stored field is kept where it opens.
     *
     * @returns the content to write, or `null` when the write changes nothing.
     * @throws NotificationError `too-large` for a text over 8 KiB as plain JSON.
     */
    private buildPrivateText(
        notificationId: string,
        keys: NotificationKeys,
        changes: { set?: PrivateText; fill?: PrivateText }
    ): string | null {
        const stored = this.store.getPrivateText(notificationId);
        const opened = stored ? openPrivateText(keys, notificationId, stored.content) : {};
        const plain: PrivateText = {};
        const sealed: NotificationPrivateContent = { v: 1 };
        let isChanged = false;
        for (const field of PRIVATE_TEXT_FIELDS) {
            const kept = opened[field];
            const setText = changes.set?.[field];
            const fillText = changes.fill?.[field];
            if (setText !== undefined && setText !== kept?.text) {
                isChanged = true;
                if (setText) {
                    plain[field] = setText;
                    sealed[field] = sealField(keys, notificationId, field, setText);
                }
            } else if (kept) {
                plain[field] = kept.text;
                sealed[field] = kept.sealed;
            } else if (fillText) {
                isChanged = true;
                plain[field] = fillText;
                sealed[field] = sealField(keys, notificationId, field, fillText);
            }
        }

        if (!isChanged) {
            return null;
        }
        checkPlainPrivateTextSize(plain);
        return JSON.stringify(sealed);
    }

    /** The stored generations that the current scope reads. */
    private getReadable(): BNotification[] {
        const reader = getReader();
        const stored = this.store.getStoredNotifications();
        return reader ? stored.filter(({ userId }) => isReadableBy(reader, userId)) : stored;
    }

    /** The stored generation of a ref that the current scope reads, its own before one for all. */
    private findReadable({ id, raisedAtMs }: CheckedRef): BNotification | null {
        const reader = getReader();
        const found = this.store.getGenerations(id).filter(({ notificationId, userId }) =>
            getTimeOfNotificationId(notificationId) === raisedAtMs
            && isReadableBy(reader, userId));
        return found.find(({ userId }) => userId !== null) ?? found[0] ?? null;
    }

    /** The newest generation of an ID that the view of the current scope shows. */
    private getCurrent(id: string, context: ViewContext): BNotification | null {
        const reader = getReader();
        return getNewestShown(this.store.getGenerations(id)
            .filter(({ userId }) => isReadableBy(reader, userId)), context);
    }

    /** Whether the view of its recipient shows the generation. */
    private isCurrent({ id, userId, notificationId }: BNotification, context: ViewContext) {
        return getNewestShown(this.store.getGenerationsFor(id, userId), context)?.notificationId
            === notificationId;
    }

    /** The entries of the view that match the filter and the producer of a reach, newest first. */
    private selectEntries(filter: NotificationFilter, reach: NotificationReach, nowMs: number) {
        return resolveView(this.getReadable(), this.store.getViewContext(nowMs))
            .filter(({ row, state }) =>
                matchesNotificationFilter(
                    { tag: row.tag ?? undefined, category: row.category, state }, filter)
                && (reach.producer === undefined || row.producer === reach.producer));
    }

    /**
     * Grows `seq` when an entity change since the last look changed what the view depends on, or
     * when the changes cannot be read: more than a look reads, or a history that went back.
     */
    private look() {
        const maxId = this.store.getMaxEntityChangeId();
        if (maxId === this.lookedChangeId) {
            return;
        }

        if (maxId < this.lookedChangeId || maxId - this.lookedChangeId > LOOK_LIMIT
            || this.isViewChange(this.store.getChangesSince(this.lookedChangeId, LOOK_LIMIT))) {
            this.seq++;
        }
        this.lookedChangeId = maxId;
    }

    /** Whether a change is of a table of the view, or of a note that a stored row refers to. */
    private isViewChange(changes: { entityName: string; entityId: string }[]) {
        const noteIds = new Set<string>();
        for (const { entityName, entityId } of changes) {
            if (VIEW_ENTITY_NAMES.has(entityName)) {
                return true;
            }
            if (entityName === "notes") {
                noteIds.add(entityId);
            }
        }

        if (noteIds.size === 0) {
            return false;
        }
        return this.store.getStoredNotifications().some(({ noteId, content }) => {
            const referencedNoteId = getReferencedNoteId(noteId, content);
            return referencedNoteId !== null && noteIds.has(referencedNoteId);
        });
    }

    private isNoteSensitive(noteId: string | null) {
        return noteId !== null && this.store.getNoteProtection(noteId) !== "plain";
    }

    /** The keys of the private text, or `null` for a reader of the public text alone. */
    private getKeys(options: ViewOptions) {
        return options.isPublicOnly ? null : getNotificationKeys();
    }

    private toView(
        notification: BNotification,
        nowMs: number,
        options: ViewOptions = {}
    ): TriliumNotification {
        const entry = describeRow(notification, this.store.getViewContext(nowMs));
        return this.entryToView(entry, this.getKeys(options));
    }

    /** The notification as a reader gets it, with its private text while a session is open. */
    private entryToView(
        entry: ViewEntry<BNotification>,
        keys: NotificationKeys | null,
        isTokenNameOmitted = false
    ): TriliumNotification {
        const { row, state, isSensitive, content } = entry;
        const view: TriliumNotification = {
            notificationId: row.notificationId,
            id: row.id,
            raisedAt: row.raisedAt,
            updatedAt: row.utcDateModified,
            revision: this.store.getRevision(row),
            category: row.category,
            type: row.type,
            attentionLevel: row.attentionLevel,
            state,
            producer: row.producer
        };
        if (row.tag !== null) {
            view.tag = row.tag;
        }
        if (row.noteId !== null) {
            view.noteId = row.noteId;
        }
        const etapiTokenName = isTokenNameOmitted ? null : this.getEtapiTokenName(row.producer);
        if (etapiTokenName !== null) {
            view.etapiTokenName = etapiTokenName;
        }
        copyContent(view, content);
        if (isSensitive) {
            view.sensitive = true;
        }
        return Object.assign(view, this.openPrivateFields(row.notificationId, keys));
    }

    /** The name of the ETAPI token of an `etapi:<etapiTokenId>` producer, or `null`. */
    private getEtapiTokenName(producer: string) {
        const etapiTokenId = getEtapiTokenIdOfProducer(producer);
        return etapiTokenId === null ? null : this.store.getEtapiTokenName(etapiTokenId);
    }

    /** The fields of a generation's private text that open under the keys. */
    private openPrivateFields(notificationId: string, keys: NotificationKeys | null) {
        const fields: Pick<TriliumNotification, "protectedTitle" | "protectedDescription"> = {};
        const privateText = keys ? this.store.getPrivateText(notificationId) : null;
        if (keys && privateText) {
            const opened = openPrivateText(keys, notificationId, privateText.content);
            if (opened.title) {
                fields.protectedTitle = opened.title.text;
            }
            if (opened.description) {
                fields.protectedDescription = opened.description.text;
            }
        }
        return fields;
    }

    private getCounts(view: ViewEntry<BNotification>[], nowMs: number): NotificationCounts {
        return {
            total: view.length,
            pending: view.filter(({ state }) => state === "pending").length,
            unread: view.filter(({ state }) => state !== "read").length,
            live: this.getStoredCount(),
            dailyBudgetReached: this.budgets.getDailyBudgetReached(nowMs, getReader())
        };
    }

    /** Runs a listener, which logs its error by entity, ID and code. */
    private runListener(entityName: string, entityId: string, fn: () => void) {
        try {
            fn();
        } catch (e) {
            const code = getNotificationErrorCode(e);
            getLog().error(`A notification listener failed for ${entityName} `
                + `${JSON.stringify(String(entityId).substring(0, 40))}: ${code}.`);
        }
    }

    /** Runs work of a timer in a CLS context, and logs its error by a code. */
    private runTimed<T>(task: string, fn: () => T): T | undefined {
        try {
            return cls.initAsSystem(fn);
        } catch (e) {
            const code = getNotificationErrorCode(e);
            getLog().error(`Notification task ${task} failed: ${code}.`);
            return undefined;
        }
    }

}

/** What a raise draws from. */
export interface Budget {
    /** Names the budget: a client has one per session, and a producer one per recipient. */
    key: string;
    /** The producer as `dailyBudgetReached` and the log give it. */
    producer: string;
    recipientId: RecipientId;
    isBuiltIn: boolean;
}

/**
 * Counts the raises of each producer in sliding windows: 30 a minute per producer, 120 a minute
 * for all producers of a recipient that are not built in, and 500 a day for each of those.
 */
export class RaiseBudgets {

    private readonly minuteDraws = new Map<string, number[]>();
    private readonly dayDraws = new Map<string, { budget: Budget; times: number[] }>();
    private readonly sharedDraws = new Map<RecipientId, number[]>();

    /** The code of the budget that a raise exceeds now, or `null`. */
    check(
        { key, isBuiltIn, recipientId }: Budget, nowMs: number
    ): "budget" | "daily-budget" | null {
        if (this.count(this.minuteDraws.get(key), nowMs - MINUTE) >= PRODUCER_MINUTE_BUDGET) {
            return "budget";
        }
        if (isBuiltIn) {
            return null;
        }
        if (this.count(this.sharedDraws.get(recipientId), nowMs - MINUTE) >= SHARED_MINUTE_BUDGET) {
            return "budget";
        }
        return this.count(this.dayDraws.get(key)?.times, nowMs - DAY) >= DAILY_BUDGET
            ? "daily-budget"
            : null;
    }

    draw(budget: Budget, nowMs: number) {
        const { key, isBuiltIn, recipientId } = budget;
        this.prune(nowMs);
        this.minuteDraws.set(key, [ ...this.minuteDraws.get(key) ?? [], nowMs ]);
        if (!isBuiltIn) {
            this.sharedDraws.set(recipientId,
                [ ...this.sharedDraws.get(recipientId) ?? [], nowMs ]);
            const day = this.dayDraws.get(key) ?? { budget, times: [] };
            day.times.push(nowMs);
            this.dayDraws.set(key, day);
        }
    }

    /** The milliseconds until a producer has a raise of its minute budget again. */
    getWait(key: string, nowMs: number) {
        const times = this.minuteDraws.get(key) ?? [];
        const oldest = times[times.length - PRODUCER_MINUTE_BUDGET];
        return oldest === undefined ? 0 : Math.max(0, oldest + MINUTE - nowMs);
    }

    /**
     * The producers that have raised their daily budget for a recipient that the reader reads, by
     * their `producer` value.
     */
    getDailyBudgetReached(nowMs: number, reader: Reader | null = null) {
        const producers = new Set<string>();
        for (const { budget, times } of this.dayDraws.values()) {
            if (isReadableBy(reader, budget.recipientId)
                && this.count(times, nowMs - DAY) >= DAILY_BUDGET) {
                producers.add(budget.producer);
            }
        }
        return [ ...producers ];
    }

    /**
     * The moment at which `getDailyBudgetReached()` next changes by time: the earliest moment at
     * which a producer at its daily budget gets a raise back. `null` for no producer at it.
     */
    getDailyBudgetChangeMs(nowMs: number): number | null {
        let earliestMs: number | null = null;
        for (const { times } of this.dayDraws.values()) {
            const counted = times.filter((timeMs) => timeMs > nowMs - DAY).sort((a, b) => a - b);
            if (counted.length >= DAILY_BUDGET) {
                // The count falls under the budget once this draw is a day old.
                const freedMs = counted[counted.length - DAILY_BUDGET] + DAY;
                earliestMs = Math.min(earliestMs ?? freedMs, freedMs);
            }
        }
        return earliestMs;
    }

    clear() {
        this.minuteDraws.clear();
        this.dayDraws.clear();
        this.sharedDraws.clear();
    }

    private count(times: number[] | undefined, sinceMs: number) {
        return times ? times.filter((timeMs) => timeMs > sinceMs).length : 0;
    }

    /** Drops the draws that no window counts any more. */
    private prune(nowMs: number) {
        for (const [ key, times ] of this.minuteDraws) {
            const kept = times.filter((timeMs) => timeMs > nowMs - MINUTE);
            if (kept.length === 0) {
                this.minuteDraws.delete(key);
            } else {
                this.minuteDraws.set(key, kept);
            }
        }
        for (const [ key, day ] of this.dayDraws) {
            day.times = day.times.filter((timeMs) => timeMs > nowMs - DAY);
            if (day.times.length === 0) {
                this.dayDraws.delete(key);
            }
        }
        for (const [ recipientId, times ] of this.sharedDraws) {
            const kept = times.filter((timeMs) => timeMs > nowMs - MINUTE);
            if (kept.length === 0) {
                this.sharedDraws.delete(recipientId);
            } else {
                this.sharedDraws.set(recipientId, kept);
            }
        }
    }

}

/**
 * The `producer` value of a row: a built-in name, `script:<noteId>` of a backend or a frontend
 * script, `client` for a request that names no script, or `etapi:<etapiTokenId>` of an ETAPI
 * token, `etapi` for an ETAPI request without one.
 */
export function getProducerName(producer: NotificationProducer) {
    switch (producer.kind) {
        case "built-in":
            return producer.name;
        case "script":
            return `script:${producer.noteId}`;
        case "client":
            return producer.scriptNoteId === undefined
                ? "client"
                : `script:${producer.scriptNoteId}`;
        case "etapi":
            return producer.tokenId === undefined
                ? ETAPI_NOTIFICATION_PRODUCER
                : `${ETAPI_NOTIFICATION_PRODUCER}:${producer.tokenId}`;
    }
}

/** Whether a value is a note ID short enough for its `script:<noteId>` to pass the row check. */
export function isScriptNoteId(value: unknown): value is string {
    return isNoteId(value) && isToken(getProducerName({ kind: "script", noteId: value }));
}

/** Whether a value is an ETAPI token ID whose `etapi:<etapiTokenId>` passes the row check. */
export function isEtapiTokenId(value: unknown): value is string {
    return typeof value === "string" && value !== ""
        && isToken(getProducerName({ kind: "etapi", tokenId: value }));
}

/**
 * The message of an alert with what the core channels of the backend claimed. Without a claim, the
 * message has no field `claimed`.
 */
export function withClaims<T extends WebSocketMessage>(message: T, claimed: AlertPresentation): T {
    return claimed.isShown || claimed.isSounded ? { ...message, claimed } : message;
}

/** Whether a generation has a reserved ID or a built-in producer. */
function isBuiltInRow(row: BNotification) {
    return isReservedName(row.id) || isBuiltInNotificationProducer(row.producer);
}

/** The key of a producer's budget. A client has one per session, whichever script it names. */
function getBudgetKey(producer: NotificationProducer) {
    if (producer.kind !== "client") {
        return getProducerName(producer);
    }
    return producer.sessionId ? `client:${producer.sessionId}` : "client";
}

function getBudget(producer: NotificationProducer, recipientId: RecipientId): Budget {
    const isBuiltIn = producer.kind === "built-in";
    const key = getBudgetKey(producer);
    return {
        key: isBuiltIn || recipientId === null ? key : `${key} ${recipientId}`,
        producer: producer.kind === "client" ? "client" : getProducerName(producer),
        recipientId,
        isBuiltIn
    };
}

/** The user that a raise of the producer is for: see `CreateOptions.recipientId`. */
function getRecipientId(
    producer: NotificationProducer, { recipientId }: Pick<CreateOptions, "recipientId"> = {}
): RecipientId {
    if (recipientId !== undefined) {
        return toRecipientId(recipientId);
    }
    return producer.kind === "built-in" ? null : getActingRecipientId();
}

/** The newest of the generations that the view shows. */
function getNewestShown(generations: BNotification[], context: ViewContext) {
    let newest: BNotification | null = null;
    let newestMs = -Infinity;
    for (const notification of generations) {
        const timeMs = getTimeOfNotificationId(notification.notificationId);
        if (timeMs > newestMs && isShownRow(notification, context)) {
            newest = notification;
            newestMs = timeMs;
        }
    }
    return newest;
}

/**
 * Applies a patch to a content. An empty text clears its field. Where the text is private, the
 * title and the description, empty or not, go to the private text and the public ones are kept;
 * the progress label is dropped and the captions of the actions are left empty.
 */
function patchContent(
    content: NotificationContent,
    patch: NotificationPatch,
    isTextPrivate: boolean
): { content: NotificationContent; text: PrivateText } {
    const patched: NotificationContent = { ...content };
    const text: PrivateText = {};
    for (const field of [ "title", "description" ] as const) {
        const value = patch[field];
        if (value !== undefined && isTextPrivate) {
            text[field] = value;
        } else if (value === "") {
            delete patched[field];
        } else if (value !== undefined) {
            patched[field] = value;
        }
    }

    if (patch.progressLabel === "") {
        delete patched.progressLabel;
    } else if (patch.progressLabel !== undefined && !isTextPrivate) {
        patched.progressLabel = patch.progressLabel;
    }
    if (patch.icon !== undefined) {
        patched.icon = patch.icon;
    }
    if (patch.progress !== undefined) {
        patched.progress = patch.progress;
    }
    if (patch.actions !== undefined) {
        patched.actions = isTextPrivate
            ? makeTextPrivate({ v: 1, actions: patch.actions }).content.actions
            : patch.actions;
    }
    return { content: compactContent(patched), text };
}

/** Copies the fields of a content onto a view. */
function copyContent(view: TriliumNotification, content: NotificationContent) {
    const { v: _version, ...fields } = compactContent(content);
    Object.assign(view, fields);
}

/** The index of the first entry of the view after the generation that the cursor names. */
function findPageStart(view: ViewEntry<BNotification>[], after: string) {
    const afterMs = getTimeOfNotificationId(after);
    const index = view.findIndex(({ row }) => {
        const timeMs = getTimeOfNotificationId(row.notificationId);
        return timeMs < afterMs || (timeMs === afterMs && row.notificationId < after);
    });
    return index === -1 ? view.length : index;
}

/** Parses a date that a store function formatted. */
function toTimeMs(utcDateTime: string) {
    const timeMs = parseUtcDateTime(utcDateTime);
    if (timeMs === null) {
        throw new NotificationError("internal");
    }
    return timeMs;
}
