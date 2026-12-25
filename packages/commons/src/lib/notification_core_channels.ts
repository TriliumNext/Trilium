/**
 * @module
 *
 * The contract of core notification channels: surfaces that have the notifications of an instance
 * as they are now, and act on them. A window and a backend each have a host that channels register
 * with, and both hosts use the types and the rules of this module.
 */
import {
    BUILT_IN_NOTIFICATION_PREFIX,
    isBuiltInNotificationProducer,
    type NotificationAction,
    type NotificationCategory,
    type NotificationClearResult,
    type NotificationDismissResponse,
    type NotificationFilter,
    type NotificationMarkState,
    type NotificationReach,
    type NotificationRef,
    type TransientNotification,
    type TriliumNotification
} from "./notifications.js";

/** A frontend host returns a promise, a backend host the value. */
export type MaybePromise<T> = T | Promise<T>;

/** What a surface shows: a stored notification or a transient one. */
export type ShownNotification = TriliumNotification | TransientNotification;

/** Who presses through a channel: a person at a surface, or a program. */
export type CoreChannelActor = "user" | "program";

/**
 * The text that a channel gets. `public` has no private text and no title of a protected note.
 * `session` exists on a frontend host only.
 */
export type CoreChannelTextScope = "public" | "session";

/** Why a core channel dismisses: `user` is "Remove", `force` is "Dismiss anyway". */
export type CoreDismissReason = "user" | "force";

/** A surface that has the notifications of an instance as they are now, and acts on them. */
export interface CoreNotificationChannel<P extends CoreNotificationPort = CoreNotificationPort> {
    /** A token. A built-in channel is named `trilium:<surface>`. */
    readonly id: string;
    readonly actor: CoreChannelActor;
    readonly text: CoreChannelTextScope;
    /** A channel with a higher rank is offered an alert earlier. The panel has 0. */
    readonly alertRank?: number;
    /** Called once, at the registration. Returns nothing, or the function that ends the channel. */
    connect(port: P): void | (() => void);
    /** Offered each alert in its turn, after the channels of a higher rank. */
    presentAlert?(alert: NotificationAlert, offer: AlertOffer): void | Promise<void>;
}

/** What a host gives a core channel: the feed, and the calls that act on notifications. */
export interface CoreNotificationPort {
    /** The feed as the host has it now. */
    getFeed(): NotificationFeed;
    /** Calls the listener at each wake of the host. Returns the function that unsubscribes. */
    subscribe(listener: (change: NotificationFeedChange) => void): () => void;
    /** Marks the generations seen or read. A mark is never taken back. */
    setState(refs: Iterable<NotificationRef>, state: NotificationMarkState): MaybePromise<void>;
    /** Dismisses the generations. With `user` persistent ones stay, and `refused` counts them. */
    dismiss(
        refs: Iterable<NotificationRef>,
        reason: CoreDismissReason
    ): MaybePromise<NotificationDismissResponse>;
    /** Marks every notification that the filter selects and the reach takes, and counts them. */
    markMatching(
        filter: NotificationFilter,
        state: NotificationMarkState,
        reach?: NotificationReach
    ): MaybePromise<number>;
    /** Dismisses the standard notifications that the filter selects and the reach takes. */
    dismissMatching(
        filter: NotificationFilter,
        reach?: NotificationReach
    ): MaybePromise<NotificationClearResult>;
    /**
     * The notification's own actions, when a handler of this host runs them. The handler can still
     * refuse one, as the backend handler of reminders refuses `mark`, which only a window plans.
     */
    getActions(notification: ShownNotification): NotificationAction[];
    /** Runs the button that `action` names, or the default action for `null`. */
    invoke(
        target: ShownNotification | NotificationRef,
        action: ActionRef | null,
        options?: InvokeOptions
    ): MaybePromise<ActionOutcome>;
}

/** The notifications of an instance as a host has them now. It is frozen, with its objects. */
export interface NotificationFeed {
    /** The view, newest first. */
    readonly notifications: readonly TriliumNotification[];
    /** The transient notifications, oldest first. */
    readonly transients: readonly TransientNotification[];
    /** The notifications that nobody has seen: the number on the bell. */
    readonly pendingCount: number;
    /** The pending and the seen ones. Above zero, unread ones remain: the dot on the bell. */
    readonly unreadCount: number;
    /** The highest progress from 0 to 1 of all of them, or -1 when none has one. */
    readonly progress: number;
    /** Whether one of them has an indeterminate progress. */
    readonly hasIndeterminateProgress: boolean;
    /** Whether the host has the whole view. Until then the lists can be partial. */
    readonly isComplete: boolean;
    readonly limits: NotificationFeedLimits;
    /** The Silent switch of the instance. */
    readonly isSilent: boolean;
}

export interface NotificationFeedLimits {
    /** Whether the instance takes no new notification. */
    readonly isFull: boolean;
    /** The producers whose raises the instance drops for the day, by their `producer` value. */
    readonly dailyBudgetReached: readonly string[];
}

/** What a listener of a port gets at each wake of its host. */
export interface NotificationFeedChange {
    /** The feed after the change; after a failed read, the last one that the host had. */
    feed: NotificationFeed;
    /** `load`: the host read the view. `live`: it woke. `failed`: its read of the view threw. */
    cause: "load" | "live" | "failed";
    /**
     * Whether the stored view woke the host: a change of it, a moment of it, or a read of it.
     * False when only the transient notifications, a budget, Silent or the handlers did.
     */
    isViewWake: boolean;
    notifications: NotificationEntryChange<TriliumNotification>[];
    transients: NotificationEntryChange<TransientNotification>[];
    /** Whether a handler was registered, so that `getActions()` can answer differently. */
    areHandlersChanged: boolean;
    /** What a failed read threw, for the listener to report as its surface does. */
    error?: unknown;
}

/**
 * A change of the entry of an `id`. `replaced` is a new generation, which a transient notification
 * never has; `updated` is another field of the same one; `removed` leaves no generation shown.
 */
export type NotificationEntryChange<T> =
    | { kind: "added"; current: T }
    | { kind: "replaced"; current: T; previous: T }
    | { kind: "updated"; current: T; previous: T }
    | { kind: "removed"; previous: T };

/** The alert of a notification or of the summary of reminders, in the text scope of a channel. */
export type NotificationAlert = NotificationAlertCommon & AlertBody;

/** What an alert shows: a notification, or the summary of reminders. A host reads it per turn. */
export type AlertBody =
    | { kind: "notification"; notification: TriliumNotification }
    | { kind: "summary"; category: NotificationCategory; count: number };

export interface NotificationAlertCommon {
    /** Names the alert in every window of a device, so that the device shows it once. */
    key: string;
    /** The instance is silent: show nothing that interrupts, and make no sound. */
    isSilent: boolean;
    /** Sound alerts are on. */
    isSoundOn: boolean;
}

/** What a channel does with an alert. */
export interface AlertPresentation {
    /** It shows the alert where the user sees it now: a toast, a system notification. */
    isShown?: boolean;
    /** It makes the sound of the alert, or lets the system make one. */
    isSounded?: boolean;
}

/** One channel's turn at an alert. */
export interface AlertOffer {
    /** What the channels before this one claimed, merged. */
    readonly earlier: AlertPresentation;
    /**
     * Claims what the channel does. True during the turn: the channel then does what it claimed.
     * False after it: the channel then does nothing.
     */
    claim(presentation: AlertPresentation): boolean;
    /** Aborts when the turn ends. */
    readonly signal: AbortSignal;
}

/** A button of a generation: its place among the actions, and its ID as a check. */
export interface ActionRef {
    index: number;
    id: string;
    /** The `revision` of the notification that showed the button. A press by a ref needs it. */
    revision?: string;
}

export interface InvokeOptions {
    /** Values that the surface collected for the action, such as the duration of a snooze. */
    input?: Record<string, unknown>;
}

export type ActionOutcome =
    /** The default action opened the link or the note. */
    | { outcome: "opened" }
    /** A handler ran, and the host applied its result. */
    | { outcome: "handled"; result?: unknown }
    /** No handler of this host runs the press. */
    | { outcome: "no-handler" }
    /** The view shows no generation of the ID. */
    | { outcome: "not-found" }
    /** The view shows another generation than the one pressed, or the button left its place. */
    | { outcome: "stale" }
    /** The handler threw, or its result was refused. */
    | { outcome: "failed"; code: string };

/** The two lists of a feed, which `diffNotificationFeeds()` compares. */
export type NotificationFeedLists = Pick<NotificationFeed, "notifications" | "transients">;

/** The changes between two feeds, entry by entry. */
export type NotificationFeedDiff = Pick<NotificationFeedChange, "notifications" | "transients">;

/** The counts and the progress of a feed. */
export type NotificationFeedSummary = Pick<NotificationFeed,
    "pendingCount" | "unreadCount" | "progress" | "hasIndeterminateProgress">;

/** What a press that `checkPress()` passes runs: the object and its action, `null` for a click. */
export interface CheckedPress {
    notification: ShownNotification;
    action: NotificationAction | null;
}

/** The title and the description that a surface shows of a notification. */
export interface NotificationText {
    title: string;
    description?: string;
    /** Whether the notification is sensitive and its private text is not in this text. */
    isPrivateTextHidden?: boolean;
}

/** What `readNotificationText()` needs besides the notification. */
export interface NotificationTextContext {
    scope: CoreChannelTextScope;
    /** The title of the note that the notification refers to, when the surface has the note. */
    noteTitle?: string;
    /** `false` for a note known to be plain. `public` shows the title of no other note. */
    isNoteProtected?: boolean;
    /** Whether a protected session is open. Only `session` reads it. */
    isSessionOpen?: boolean;
    /** The title of the notification's category, the last fallback of the title. */
    categoryTitle: string;
}

/**
 * The changes from one feed to the next, keyed by `id`. A pair of objects with the same fields is
 * no change, so a host that makes new objects with the same fields reports nothing.
 */
export function diffNotificationFeeds(
    previous: NotificationFeedLists,
    next: NotificationFeedLists
): NotificationFeedDiff {
    return {
        notifications: diffEntries(previous.notifications, next.notifications,
            (before, current) => before.notificationId !== current.notificationId),
        transients: diffEntries(previous.transients, next.transients, () => false)
    };
}

/** The counts of the notifications, and the progress of them and of the transient ones. */
export function summarizeFeed(
    { notifications, transients }: NotificationFeedLists
): NotificationFeedSummary {
    let pendingCount = 0;
    let unreadCount = 0;
    for (const { state } of notifications) {
        if (state === "pending") {
            pendingCount++;
        }
        if (state !== "read") {
            unreadCount++;
        }
    }

    let progress = -1;
    let hasIndeterminateProgress = false;
    for (const shown of [ ...notifications, ...transients ]) {
        if (shown.progress === undefined) {
            continue;
        }
        if (shown.progress < 0) {
            hasIndeterminateProgress = true;
        } else {
            progress = Math.max(progress, shown.progress);
        }
    }
    return { pendingCount, unreadCount, progress, hasIndeterminateProgress };
}

/**
 * A notification without its private text, frozen. A notification that has none is returned as it
 * is, so that its object stays the same.
 */
export function toPublicNotification<T extends ShownNotification>(notification: T): T {
    if (notification.protectedTitle === undefined
        && notification.protectedDescription === undefined) {
        return notification;
    }

    const { protectedTitle: _title, protectedDescription: _description, ...rest } = notification;
    return freezeNotification(rest as T);
}

/**
 * The text that a surface shows. `session` shows the private text while it is there, and the title
 * of the note while a protected session is open. `public` shows neither: a sensitive notification
 * gives its public text with `isPrivateTextHidden`, and only the title of a plain note is used.
 */
export function readNotificationText(
    notification: Pick<ShownNotification, "title" | "description" | "protectedTitle"
        | "protectedDescription" | "sensitive">,
    context: NotificationTextContext
): NotificationText {
    const { title, description, protectedTitle, protectedDescription } = notification;
    const { noteTitle, categoryTitle } = context;
    if (context.scope === "public") {
        if (notification.sensitive) {
            return { title: title || categoryTitle, description, isPrivateTextHidden: true };
        }
        const plainNoteTitle = context.isNoteProtected === false ? noteTitle : undefined;
        return { title: title || plainNoteTitle || categoryTitle, description };
    }

    if (!notification.sensitive) {
        return { title: title || noteTitle || categoryTitle, description };
    }
    if (protectedTitle !== undefined || protectedDescription !== undefined) {
        return {
            title: protectedTitle || noteTitle || title || categoryTitle,
            description: protectedDescription
        };
    }
    if (context.isSessionOpen) {
        return { title: noteTitle || title || categoryTitle, description };
    }
    return { title: title || categoryTitle, description, isPrivateTextHidden: true };
}

/**
 * Whether the handler that a notification names can run for it. A built-in handler runs only for a
 * notification of Trilium itself.
 */
export function canRunHandler(
    notification: Pick<ShownNotification, "id" | "handler" | "producer">
) {
    const { handler } = notification;
    if (!handler) {
        return false;
    }
    return !handler.startsWith(BUILT_IN_NOTIFICATION_PREFIX) || isFromTrilium(notification);
}

/** Whether a notification is of Trilium itself: a `trilium:` ID from a built-in producer. */
export function isFromTrilium({ id, producer }: Pick<ShownNotification, "id" | "producer">) {
    return id.startsWith(BUILT_IN_NOTIFICATION_PREFIX) && isBuiltInNotificationProducer(producer);
}

/**
 * Checks a press against what the feed shows of its ID. A shown object as the target gets its own
 * action at the index. A ref gets the generation of the feed, and a press of its button needs the
 * revision that showed the button.
 *
 * @param current the generation or the transient notification that the feed shows of the ID.
 * @returns what the press runs, or the outcome that refuses it.
 */
export function checkPress(
    current: ShownNotification | undefined,
    target: ShownNotification | NotificationRef,
    action: ActionRef | null
): CheckedPress | Extract<ActionOutcome, { outcome: "not-found" | "stale" }> {
    if (!current) {
        return { outcome: "not-found" };
    }

    const isShownTarget = isShownNotification(target);
    const isSameGeneration = current.type === "transient"
        ? isShownTarget && target.type === "transient"
        : "raisedAt" in target && target.raisedAt === current.raisedAt;
    if (!isSameGeneration) {
        return { outcome: "stale" };
    }

    const pressed = isShownTarget ? target : current;
    if (action === null) {
        return { notification: pressed, action: null };
    }
    if (!isShownTarget && (!("revision" in current) || current.revision !== action.revision)) {
        return { outcome: "stale" };
    }
    const pressedAction = pressed.actions?.[action.index];
    if (!pressedAction || pressedAction.id !== action.id) {
        return { outcome: "stale" };
    }
    return { notification: pressed, action: pressedAction };
}

/** Whether a press target is a notification that a surface shows, rather than a bare ref. */
export function isShownNotification(
    target: ShownNotification | NotificationRef
): target is ShownNotification {
    return "type" in target;
}

/** Whether two notifications have the same fields. A field set to `undefined` counts as absent. */
export function isSameNotification(a: ShownNotification, b: ShownNotification) {
    if (a === b) {
        return true;
    }

    const aFields = getDefinedFields(a);
    const bFields = getDefinedFields(b);
    if (aFields.length !== bFields.length) {
        return false;
    }
    const bValues = new Map(bFields);
    for (const [ key, value ] of aFields) {
        const other = bValues.get(key);
        const isSame = key === "actions"
            ? isSameActionList(value as NotificationAction[], other as NotificationAction[])
            : value === other;
        if (!isSame) {
            return false;
        }
    }
    return true;
}

/** Freezes a notification and its actions, so that a surface or a handler cannot change them. */
export function freezeNotification<T extends ShownNotification>(notification: T): T {
    for (const action of notification.actions ?? []) {
        Object.freeze(action);
    }
    Object.freeze(notification.actions);
    return Object.freeze(notification);
}

/**
 * The changes of one list, keyed by `id`. An object that the next list keeps is no change, and
 * neither is a new object with the same fields.
 */
function diffEntries<T extends ShownNotification>(
    previous: readonly T[],
    next: readonly T[],
    isReplaced: (before: T, current: T) => boolean
): NotificationEntryChange<T>[] {
    const previousById = new Map(previous.map((entry) => [ entry.id, entry ]));
    const nextIds = new Set<string>();
    const changes: NotificationEntryChange<T>[] = [];
    for (const current of next) {
        nextIds.add(current.id);
        const before = previousById.get(current.id);
        if (!before) {
            changes.push({ kind: "added", current });
        } else if (isReplaced(before, current)) {
            changes.push({ kind: "replaced", current, previous: before });
        } else if (!isSameNotification(before, current)) {
            changes.push({ kind: "updated", current, previous: before });
        }
    }
    for (const before of previous) {
        if (!nextIds.has(before.id)) {
            changes.push({ kind: "removed", previous: before });
        }
    }
    return changes;
}

function getDefinedFields(notification: ShownNotification) {
    return Object.entries(notification).filter(([ , value ]) => value !== undefined);
}

function isSameActionList(a: NotificationAction[], b: NotificationAction[] | undefined) {
    return b !== undefined && a.length === b.length && a.every((action, index) => {
        const other = b[index];
        return action.id === other.id && action.caption === other.caption
            && action.icon === other.icon;
    });
}
