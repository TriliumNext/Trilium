/**
 * @module
 *
 * The host of core notification channels in this window. It keeps the channels, gives each one a
 * port bound to its text scope, builds the feed of each scope from the notification store, offers
 * each alert to the channels one turn at a time, after what the core channels of the backend
 * claimed, and runs a press. The run of a press, `describe()` and `render()` load on first use.
 */
import type {
    ActionOutcome, ActionRef, AlertBody, AlertOffer, AlertPresentation, CoreChannelTextScope,
    CoreDismissReason, CoreNotificationChannel, CoreNotificationPort, InvokeOptions,
    NotificationAction, NotificationActionHandler, NotificationAlert, NotificationClearResult,
    NotificationDismissResponse, NotificationFeed, NotificationFeedChange, NotificationFeedDiff,
    NotificationFeedLimits, NotificationFilter, NotificationMarkState, NotificationReach,
    NotificationRef, NotificationRenderFilter, NotificationRenderHook, NotificationRendition,
    ShownNotification, WebSocketMessage
} from "@triliumnext/commons";
import {
    canRunHandler, diffNotificationFeeds, isSameNotification, isShownNotification,
    summarizeFeed, toPublicNotification
} from "@triliumnext/commons/src/lib/notification_core_channels.js";
import {
    getRenderFilters
} from "@triliumnext/commons/src/lib/notification_render_hooks.js";
import { NOTIFICATION_LIVE_LIMIT } from "@triliumnext/commons/src/lib/notifications.js";

import type { NotificationDescription } from "./notification_display.js";
import notificationStore, {
    getErrorCode, type NotificationStore, type StorePublication
} from "./notifications.js";
import options from "./options.js";
import { isElectron } from "./utils.js";
import { logError, subscribeToMessages } from "./ws.js";

/** What a listener of a port in a window gets at each wake of the host. */
export interface FrontendFeedChange extends NotificationFeedChange {
    /** Whether a render hook was registered, replaced or removed. */
    areRenderHooksChanged: boolean;
}

/** The port of a channel in a window: the port of the contract, with promises and more. */
export interface FrontendNotificationPort extends CoreNotificationPort {
    subscribe(listener: (change: FrontendFeedChange) => void): () => void;
    setState(refs: Iterable<NotificationRef>, state: NotificationMarkState): Promise<void>;
    dismiss(
        refs: Iterable<NotificationRef>,
        reason: CoreDismissReason
    ): Promise<NotificationDismissResponse>;
    markMatching(
        filter: NotificationFilter,
        state: NotificationMarkState,
        reach?: NotificationReach
    ): Promise<number>;
    dismissMatching(
        filter: NotificationFilter,
        reach?: NotificationReach
    ): Promise<NotificationClearResult>;
    invoke(
        target: ShownNotification | NotificationRef,
        action: ActionRef | null,
        options?: FrontendInvokeOptions
    ): Promise<ActionOutcome>;
    /**
     * Resolves once a load finished, and starts one if none has. After a failed load the feed is
     * still partial.
     */
    whenComplete(): Promise<void>;
    /** What a surface shows of a notification, in the text scope of the channel. */
    describe(notification: ShownNotification): Promise<NotificationDescription>;
    /** Whether a click on the notification does something. */
    hasDefaultAction(notification: ShownNotification): boolean;
    /** Whether a handler of this window runs the presses of the notification. */
    hasHandler(notification: ShownNotification): boolean;
    /** Saves the Silent switch of this device. A refused save is logged and changes nothing. */
    setSilent(isSilent: boolean): Promise<void>;
    /** The names of the handlers that this window has registered. */
    getHandlerNames(): string[];
    /**
     * What the render hooks of this window make of a base, in the text scope of the channel, for a
     * surface that does not draw the notification again as time passes.
     */
    render(
        notification: ShownNotification,
        base: NotificationRendition
    ): Promise<NotificationRendition>;
    /** The distinct filters of the render hooks that `render()` applies. */
    getRenderHookFilters(): NotificationRenderFilter[];
}

/** What a surface of this window adds to a press. */
export interface FrontendInvokeOptions extends InvokeOptions {
    /** The pressed button, which the handler receives as `actionButton`. */
    actionButton?: HTMLElement;
}

export type FrontendNotificationChannel = CoreNotificationChannel<FrontendNotificationPort>;

/** How long an alert waits for its notification to reach the store. */
const ALERT_WAIT_MS = 5000;
/** The longest turn of a channel at an alert. */
const ALERT_TURN_MS = 1000;
/** A key of an offered alert is kept as long as the backend alerts for a generation. */
const OFFERED_KEY_MEMORY_MS = 10 * 60 * 1000;
const NO_LIMITS: NotificationFeedLimits = Object.freeze({
    isFull: false, dailyBudgetReached: Object.freeze([])
});

/** What woke the host: a publication of the store, or a change of Silent. */
interface Wake {
    cause: NotificationFeedChange["cause"];
    isViewWake: boolean;
    error?: unknown;
}

/** A listener of a port, with the channel that it belongs to. */
interface Subscription {
    channelId: string;
    listener: (change: FrontendFeedChange) => void;
}

/** The feed of a text scope and the listeners of the ports of that scope. */
interface ScopeState {
    feed: NotificationFeed;
    subscriptions: Set<Subscription>;
}

/** The fields of an alert message about the claims of the core channels of the backend. */
type BackendClaims = Pick<Extract<WebSocketMessage, { type: "notification-alert" }>,
    "claimed" | "isReoffer">;

export class CoreChannelHost {

    private readonly channels: FrontendNotificationChannel[] = [];
    private readonly scopes = new Map<CoreChannelTextScope, ScopeState>();
    /** The public copy of each notification of the store, kept for as long as the object lives. */
    private readonly publicCopies = new WeakMap<ShownNotification, ShownNotification>();
    private readonly explained = new Set<string>();
    private lastHandlers: ReadonlyMap<string, NotificationActionHandler>;
    private lastRenderHooks: readonly NotificationRenderHook[];
    private isDelivering = false;
    private readonly queuedWakes: Wake[] = [];
    private isStarted = false;
    /** The keys of the alerts that this window offered, with the time of their last offer. */
    private readonly offeredKeys = new Map<string, number>();

    constructor(private readonly store: NotificationStore) {
        this.lastHandlers = store.actionHandlers.value;
        this.lastRenderHooks = store.renderHooks.value;
        store.subscribe((publication) => this.onPublication(publication));
        options.subscribe((key) => {
            if (key === "notificationsSilent") {
                this.wake({ cause: "live", isViewWake: false });
            }
        });
    }

    /** Offers the alerts and the summaries of the backend to the channels. */
    start() {
        if (this.isStarted) {
            return;
        }

        this.isStarted = true;
        subscribeToMessages((message) => {
            if (message.type !== "notification-alert" && message.type !== "reminder-summary") {
                return;
            }
            const key = message.type === "notification-alert" ? message.notificationId : message.id;
            const earlier = this.startOffer(key, message);
            if (!earlier) {
                return;
            }
            if (message.type === "notification-alert") {
                void this.offerNotificationAlert(message.notificationId, earlier);
            } else {
                void this.offerAlert(message.id, earlier,
                    () => ({ kind: "summary", category: "reminder", count: message.count }));
            }
        });
    }

    /**
     * Connects a channel at once.
     *
     * @returns the function that removes the channel.
     * @throws Error for an `id` that a registered channel has.
     */
    register(channel: FrontendNotificationChannel): () => void {
        if (this.channels.some(({ id }) => id === channel.id)) {
            throw new Error(`The core notification channel ${channel.id} is registered already.`);
        }

        this.channels.push(channel);
        this.getScope(channel.text);
        let disconnect: (() => void) | undefined;
        try {
            const connected = channel.connect(this.createPort(channel));
            disconnect = typeof connected === "function" ? connected : undefined;
        } catch (e) {
            this.report(channel.id, "connect", e);
        }
        return () => {
            const index = this.channels.indexOf(channel);
            if (index === -1) {
                return;
            }
            this.channels.splice(index, 1);
            for (const { subscriptions } of this.scopes.values()) {
                for (const subscription of [ ...subscriptions ]) {
                    if (subscription.channelId === channel.id) {
                        subscriptions.delete(subscription);
                    }
                }
            }
            disconnect?.();
        };
    }

    /** The registered channels, in the order of their registration. */
    getChannels(): readonly FrontendNotificationChannel[] {
        return [ ...this.channels ];
    }

    /** The actions of a notification that a handler of this window runs: its own objects. */
    getActions(notification: ShownNotification): NotificationAction[] {
        const { actions, handler } = notification;
        if (!actions?.length) {
            return [];
        }
        if (getRunnableHandler(this.store, notification)) {
            return actions;
        }

        if (!handler) {
            this.explainOnce(notification, "Notification actions are available only when the "
                + "\"handler\" property is specified");
        } else if (canRunHandler(notification)) {
            this.explainOnce(notification, `Notification action handler ${handler} not registered`);
        }
        return [];
    }

    /** Whether a click on the notification runs its handler, or opens its link or its note. */
    hasDefaultAction(notification: ShownNotification) {
        const link = notification.type === "transient" ? undefined : notification.link;
        return !!getRunnableHandler(this.store, notification) || !!link || !!notification.noteId;
    }

    private createPort(channel: FrontendNotificationChannel): FrontendNotificationPort {
        const scope = channel.text;
        const { store } = this;
        return {
            getFeed: () => this.getScope(scope).feed,
            subscribe: (listener) => this.subscribe(scope, channel.id, listener),
            setState: async (refs, state) => store.setState([ ...refs ], state),
            dismiss: (refs, reason) => store.dismissRefs([ ...refs ], reason),
            markMatching: (filter, state, reach) => store.markSelection(filter, state, reach),
            dismissMatching: (filter, reach) => store.dismissSelection(filter, reach),
            getActions: (notification) => this.getActions(notification),
            invoke: (target, action, options) =>
                this.invoke(scope, target, action, options?.actionButton),
            whenComplete: () => store.whenLoaded(),
            describe: (notification) => this.describe(scope, notification),
            hasDefaultAction: (notification) => this.hasDefaultAction(notification),
            hasHandler: (notification) => !!getRunnableHandler(store, notification),
            // A refused save puts the option back, which wakes the feed again.
            setSilent: (isSilent) => options
                .save("notificationsSilent", isSilent ? "true" : "false")
                .catch((e: unknown) => {
                    logError(`A notification request failed: silent, ${getErrorCode(e)}.`);
                }),
            getHandlerNames: () => [ ...store.actionHandlers.value.keys() ],
            render: (notification, base) => this.render(scope, notification, base),
            getRenderHookFilters: () => getRenderFilters(store.renderHooks.value)
        };
    }

    private subscribe(
        scope: CoreChannelTextScope,
        channelId: string,
        listener: (change: FrontendFeedChange) => void
    ) {
        const subscription: Subscription = { channelId, listener };
        const { subscriptions } = this.getScope(scope);
        subscriptions.add(subscription);
        return () => {
            subscriptions.delete(subscription);
        };
    }

    /** The state of a scope, whose feed is built at its first use. */
    private getScope(scope: CoreChannelTextScope): ScopeState {
        let state = this.scopes.get(scope);
        if (!state) {
            state = { feed: this.buildFeed(scope, undefined), subscriptions: new Set() };
            this.scopes.set(scope, state);
        }
        return state;
    }

    private onPublication(publication: StorePublication) {
        this.wake({
            cause: publication.cause, isViewWake: publication.isView, error: publication.error
        });
    }

    /**
     * Builds the feed of each scope again and tells its listeners. A wake during a delivery, such
     * as one that a listener's call of the port causes, waits until every listener has the change.
     */
    private wake(wake: Wake) {
        if (this.isDelivering) {
            this.queuedWakes.push(wake);
            return;
        }

        this.isDelivering = true;
        try {
            let next: Wake | undefined = wake;
            while (next) {
                this.deliver(next);
                next = this.queuedWakes.shift();
            }
        } finally {
            this.isDelivering = false;
        }
    }

    private deliver(wake: Wake) {
        const handlers = this.store.actionHandlers.value;
        const areHandlersChanged = handlers !== this.lastHandlers;
        this.lastHandlers = handlers;
        const renderHooks = this.store.renderHooks.value;
        const areRenderHooksChanged = renderHooks !== this.lastRenderHooks;
        this.lastRenderHooks = renderHooks;
        for (const [ scope, state ] of this.scopes) {
            const previous = state.feed;
            const isFailed = wake.cause === "failed";
            state.feed = isFailed ? previous : this.buildFeed(scope, previous);
            const diff: NotificationFeedDiff = isFailed
                ? { notifications: [], transients: [] }
                : diffNotificationFeeds(previous, state.feed);
            const change: FrontendFeedChange = {
                feed: state.feed, cause: wake.cause, isViewWake: wake.isViewWake, ...diff,
                areHandlersChanged, areRenderHooksChanged
            };
            if (isFailed) {
                change.error = wake.error;
            }
            for (const subscription of [ ...state.subscriptions ]) {
                try {
                    subscription.listener(change);
                } catch (e) {
                    this.report(subscription.channelId, "listener", e);
                }
            }
        }
    }

    /**
     * The feed of a scope as the store has it now. An object whose fields did not change keeps its
     * object of the previous feed, and so does a list in which no object changed.
     */
    private buildFeed(scope: CoreChannelTextScope, previous: NotificationFeed | undefined) {
        const { store } = this;
        const notifications = keepObjects(this.toScope(store.notifications.value, scope),
            previous?.notifications, ({ notificationId }) => notificationId);
        const transients = keepObjects(this.toScope(store.transients.value, scope),
            previous?.transients, ({ id }) => id);
        const summary = summarizeFeed({ notifications, transients });
        const isComplete = store.isLoaded.value;
        const counts = store.counts.value;
        const feed: NotificationFeed = {
            notifications,
            transients,
            ...summary,
            // Until the view is whole, the bell shows the counts of the first page.
            pendingCount: isComplete ? summary.pendingCount : counts?.pending ?? 0,
            unreadCount: isComplete ? summary.unreadCount : counts?.unread ?? 0,
            isComplete,
            limits: keepLimits(counts === null ? NO_LIMITS : {
                isFull: counts.live >= NOTIFICATION_LIVE_LIMIT,
                dailyBudgetReached: counts.dailyBudgetReached
            }, previous?.limits),
            isSilent: options.get("notificationsSilent") === "true"
        };
        return Object.freeze(feed);
    }

    /** The objects of a scope: the store's own in `session`, copies without private text else. */
    private toScope<T extends ShownNotification>(
        list: readonly T[],
        scope: CoreChannelTextScope
    ): readonly T[] {
        if (scope === "session") {
            return list;
        }
        return list.map((notification) => {
            let copy = this.publicCopies.get(notification);
            if (!copy) {
                copy = toPublicNotification(notification);
                this.publicCopies.set(notification, copy);
            }
            return copy as T;
        });
    }

    /**
     * Runs a press. A ref is looked up once the store finished a load, so that a generation on a
     * page that still loads is found.
     */
    private async invoke(
        scope: CoreChannelTextScope,
        target: ShownNotification | NotificationRef,
        action: ActionRef | null,
        actionButton: HTMLElement | undefined
    ): Promise<ActionOutcome> {
        if (!isShownNotification(target)) {
            await this.store.whenLoaded();
        }
        const { runPress } = await import("./notification_presses.js");
        const { feed } = this.getScope(scope);
        const current = isShownNotification(target) && target.type === "transient"
            ? feed.transients.find(({ id }) => id === target.id)
            : feed.notifications.find(({ id }) => id === target.id);
        return runPress(this.store, current, target, action, actionButton);
    }

    private async describe(scope: CoreChannelTextScope, notification: ShownNotification) {
        const { describeNotification } = await import("./notification_display.js");
        return describeNotification(notification, {
            scope,
            actions: this.getActions(notification),
            isClickable: this.hasDefaultAction(notification),
            hooks: this.store.renderHooks.value
        });
    }

    private async render(
        scope: CoreChannelTextScope,
        notification: ShownNotification,
        base: NotificationRendition
    ) {
        const { renderNotification } = await import("./notification_display.js");
        return renderNotification(notification, base, {
            scope, isLive: false, nowMs: Date.now(), hooks: this.store.renderHooks.value
        });
    }

    /**
     * The claims that the first turn of an alert starts from: those of the backend in a window
     * that they bind, else none. A key is remembered for ten minutes after the window last
     * offered it.
     *
     * @returns `null` for a second offer of a key that this window offered before, in a window
     *          that the claims do not bind: the window presented the alert at the first offer.
     */
    private startOffer(key: string, { claimed, isReoffer }: BackendClaims) {
        const nowMs = Date.now();
        for (const [ offeredKey, timeMs ] of this.offeredKeys) {
            if (nowMs - timeMs > OFFERED_KEY_MEMORY_MS) {
                this.offeredKeys.delete(offeredKey);
            }
        }

        const isBound = isBoundByBackendClaims();
        if (isReoffer && !isBound && this.offeredKeys.has(key)) {
            return null;
        }
        this.offeredKeys.set(key, nowMs);
        return isBound && claimed
            ? { isShown: !!claimed.isShown, isSounded: !!claimed.isSounded }
            : {};
    }

    /**
     * Offers the alert of a generation once it reached the store, while it is pending. Each turn
     * reads the generation from the feed of the channel's scope. A key that reaches no channel is
     * forgotten, so that a second offer of the backend presents it.
     */
    private async offerNotificationAlert(notificationId: string, earlier: AlertPresentation) {
        const arrived = await this.store.waitFor(notificationId, ALERT_WAIT_MS);
        if (!arrived || arrived.state !== "pending") {
            this.offeredKeys.delete(notificationId);
            return;
        }

        await this.offerAlert(notificationId, earlier, (scope) => {
            const notification = this.getScope(scope).feed.notifications
                .find((shown) => shown.notificationId === notificationId);
            return notification?.state === "pending"
                ? { kind: "notification", notification }
                : null;
        });
    }

    /**
     * Gives the channels that present alerts one turn each, by rank, highest first. Each one is
     * told what the earlier ones claimed, starting from what the backend claimed for this window.
     * The offer ends when `read()` gives nothing.
     */
    private async offerAlert(
        key: string,
        fromBackend: AlertPresentation,
        read: (scope: CoreChannelTextScope) => AlertBody | null
    ) {
        const isSilent = options.get("notificationsSilent") === "true";
        const isSoundOn = options.get("notificationSoundEnabled") === "true";
        const order = this.channels.filter(({ presentAlert }) => presentAlert)
            .map((channel, index) => ({ channel, index }))
            .sort((a, b) => (b.channel.alertRank ?? 0) - (a.channel.alertRank ?? 0)
                || a.index - b.index);

        let earlier = fromBackend;
        for (const { channel } of order) {
            if (!this.channels.includes(channel)) {
                continue;
            }
            const body = read(channel.text);
            if (!body) {
                return;
            }
            const alert = { ...body, key, isSilent, isSoundOn } as NotificationAlert;
            const claimed = await this.runTurn(channel, alert, earlier);
            if (claimed) {
                earlier = {
                    isShown: !!earlier.isShown || !!claimed.isShown,
                    isSounded: !!earlier.isSounded || !!claimed.isSounded
                };
            }
        }
    }

    /**
     * One channel's turn at an alert. It ends at the claim, at the end of `presentAlert()` or after
     * a second, and resolves to what the channel claimed, or `null`.
     */
    private runTurn(
        channel: FrontendNotificationChannel,
        alert: NotificationAlert,
        earlier: AlertPresentation
    ): Promise<AlertPresentation | null> {
        return new Promise((resolve) => {
            const controller = new AbortController();
            let isOpen = true;
            const end = (claimed: AlertPresentation | null) => {
                if (isOpen) {
                    isOpen = false;
                    clearTimeout(timer);
                    controller.abort();
                    resolve(claimed);
                }
            };
            const timer = setTimeout(() => end(null), ALERT_TURN_MS);
            const offer: AlertOffer = {
                earlier: { ...earlier },
                signal: controller.signal,
                claim: (presentation) => {
                    if (!isOpen) {
                        return false;
                    }
                    end({ isShown: !!presentation.isShown, isSounded: !!presentation.isSounded });
                    return true;
                }
            };
            const fail = (e: unknown) => {
                this.report(channel.id, "alert", e);
                end(null);
            };

            try {
                const presented = channel.presentAlert?.(alert, offer);
                if (presented instanceof Promise) {
                    presented.then(() => end(null), fail);
                } else {
                    end(null);
                }
            } catch (e) {
                fail(e);
            }
        });
    }

    /** Logs once to the console why the actions of a notification are hidden. */
    private explainOnce(notification: ShownNotification, message: string) {
        const key = notification.type === "transient"
            ? `transient:${notification.id}`
            : notification.notificationId;
        if (!this.explained.has(key)) {
            this.explained.add(key);
            console.warn(message);
        }
    }

    /** Logs a failing channel by its ID and a code: no text of a notification reaches the log. */
    private report(channelId: string, task: string, error: unknown) {
        logError(`A core notification channel failed: ${channelId}, ${task}, `
            + `${getErrorCode(error)}.`);
    }

}

/**
 * Whether the claims of the core channels of the backend bind this window: whether the window runs
 * on the backend's device, as a window of the desktop application does.
 */
function isBoundByBackendClaims() {
    return isElectron();
}

/**
 * The handler that runs the actions of a notification in this window: the one registered under
 * the name that it gives, where `canRunHandler()` lets it run.
 */
export function getRunnableHandler(
    store: Pick<NotificationStore, "getActionHandler">,
    notification: ShownNotification
): NotificationActionHandler | undefined {
    const { handler } = notification;
    return handler && canRunHandler(notification) ? store.getActionHandler(handler) : undefined;
}

const coreChannelHost = new CoreChannelHost(notificationStore);

/** Registers a core channel with the host of this window. Returns the function that removes it. */
export function registerCoreChannel(channel: FrontendNotificationChannel) {
    return coreChannelHost.register(channel);
}

/** The core channels of this window, in the order of their registration. */
export function getCoreChannels() {
    return coreChannelHost.getChannels();
}

/** Starts to offer the alerts of the backend to the channels of this window. */
export function startCoreChannels() {
    coreChannelHost.start();
}

/**
 * The objects of the next list, with the object of the previous list wherever the fields are the
 * same. The previous list itself when no object differs.
 */
function keepObjects<T extends ShownNotification>(
    next: readonly T[],
    previous: readonly T[] | undefined,
    keyOf: (entry: T) => string
): readonly T[] {
    if (!previous) {
        return Object.freeze([ ...next ]);
    }

    const previousByKey = new Map(previous.map((entry) => [ keyOf(entry), entry ]));
    let isSameList = next.length === previous.length;
    const kept = next.map((entry, index) => {
        const before = previousByKey.get(keyOf(entry));
        const chosen = before && isSameNotification(before, entry) ? before : entry;
        if (chosen !== previous[index]) {
            isSameList = false;
        }
        return chosen;
    });
    return isSameList ? previous : Object.freeze(kept);
}

/** The limits, or the previous object when they are the same. */
function keepLimits(next: NotificationFeedLimits, previous: NotificationFeedLimits | undefined) {
    const isSame = previous !== undefined && previous.isFull === next.isFull
        && previous.dailyBudgetReached.length === next.dailyBudgetReached.length
        && previous.dailyBudgetReached.every((producer, index) =>
            producer === next.dailyBudgetReached[index]);
    if (isSame) {
        return previous;
    }
    return Object.freeze({
        isFull: next.isFull, dailyBudgetReached: Object.freeze([ ...next.dailyBudgetReached ])
    });
}

export default coreChannelHost;
