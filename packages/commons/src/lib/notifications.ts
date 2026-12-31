/**
 * @module
 *
 * The categories, types, levels, states and stored shapes of notifications, shared by the backend
 * and the client.
 */

/** The categories of a notification. The settings page turns each one on or off. */
export const NOTIFICATION_CATEGORIES = [ "general", "reminder", "security" ] as const;
export type NotificationCategory = typeof NOTIFICATION_CATEGORIES[number];

/** The icon of each category, for a notification without an icon of its own or of its note. */
const CATEGORY_ICONS: Record<NotificationCategory, string> = {
    general: "bx bx-bell",
    reminder: "bx bx-alarm",
    security: "bx bx-shield-quarter"
};

/** A persistent notification is dismissed only by its handler, or by "Dismiss anyway". */
export const NOTIFICATION_TYPES = [ "standard", "persistent" ] as const;
export type NotificationType = typeof NOTIFICATION_TYPES[number];

export const NOTIFICATION_ATTENTION_LEVELS = [ "low", "medium", "high" ] as const;
export type NotificationAttentionLevel = typeof NOTIFICATION_ATTENTION_LEVELS[number];

export const NOTIFICATION_STATES = [ "pending", "seen", "read" ] as const;
export type NotificationState = typeof NOTIFICATION_STATES[number];

/** The states that a client can write. `pending` is the state without a mark. */
export type NotificationMarkState = Exclude<NotificationState, "pending">;

/** The kinds of mark, each a fact about a generation. A mark is written once, never changed. */
export const NOTIFICATION_MARK_KINDS = [ "seen", "read", "sensitive" ] as const;
export type NotificationMarkKind = typeof NOTIFICATION_MARK_KINDS[number];

/** The kinds of the records that describe a channel. */
export const NOTIFICATION_CHANNEL_RECORD_KINDS = [
    "channel", "activation", "revocation", "settings", "status"
] as const;
export type NotificationChannelRecordKind = typeof NOTIFICATION_CHANNEL_RECORD_KINDS[number];

export interface NotificationAction {
    id: string;
    caption: string;
    icon?: string;
}

/** The `content` column of a notification. Each field is optional, and a reader ignores others. */
export interface NotificationContent {
    v: 1;
    title?: string;
    description?: string;
    icon?: string;
    /** A link hash: `#`, a note path and the parameters that `calculateHash()` writes. */
    link?: string;
    /** From 0 to 1. A negative value shows an indeterminate bar. */
    progress?: number;
    progressLabel?: string;
    actions?: NotificationAction[];
    handler?: string;
}

/** The `content` column of a private text. Each field is sealed and written in base64. */
export interface NotificationPrivateContent {
    v: 1;
    title?: string;
    description?: string;
}

/** What a caller passes to `create()`. */
export interface NotificationInput {
    /** Identifies the notification. Stored in plain text: never note content. */
    id?: string;
    /** The public text. `title` is required unless `noteId`, `link` or private text is set. */
    title?: string;
    description?: string;
    /**
     * The private text of a sensitive notification. It is stored encrypted, in a row of its own,
     * where a protected session is open, and read back only while one is open.
     */
    protectedTitle?: string;
    protectedDescription?: string;
    icon?: string;
    noteId?: string;
    /** A link hash: `#`, a note path and the parameters that `calculateHash()` writes. */
    link?: string;
    /** Groups notifications for `getByTag()`. Stored in plain text, like the ID. */
    tag?: string;
    category?: NotificationCategory;
    type?: NotificationType;
    attentionLevel?: NotificationAttentionLevel;
    /** From 0 to 1. A negative value shows an indeterminate bar. */
    progress?: number;
    progressLabel?: string;
    actions?: NotificationAction[];
    handler?: string;
    /** When the event happened, in UTC. Instances that raise the same event pass the same value. */
    raisedAt?: string;
    /** Names the notification as sensitive. Only `true` means something: no write takes it back. */
    sensitive?: boolean;
}

/** A notification as the backend's view gives it to a reader. */
export interface TriliumNotification extends NotificationInput {
    /** The key of the generation, which entity changes and alerts name. */
    notificationId: string;
    id: string;
    raisedAt: string;
    updatedAt: string;
    /** Opaque. Changes whenever the stored row or its private text changes, never with a mark. */
    revision: string;
    category: NotificationCategory;
    type: NotificationType;
    attentionLevel: NotificationAttentionLevel;
    state: NotificationState;
    /**
     * The name of a built-in producer, `script:<noteId>`, `etapi:<etapiTokenId>`, `etapi` for an
     * ETAPI request without a token, or `client`.
     */
    producer: string;
    /** The current name of the ETAPI token of an `etapi:<etapiTokenId>` producer, if known. */
    etapiTokenName?: string;
}

/** Selects notifications of the view. A notification matches each field that is given. */
export interface NotificationFilter {
    tag?: string;
    category?: NotificationCategory;
    state?: NotificationState;
}

/** Narrows what `markMatching()` and `dismissMatching()` act on. */
export interface NotificationReach {
    /** Only the notifications that this producer raised. */
    producer?: string;
    /** Leaves the notifications with a reserved ID or of a built-in producer as they are. */
    isBuiltInKept?: boolean;
}

/** What `dismissMatching()` erased, and what it left of the selection. */
export interface NotificationClearResult {
    dismissed: number;
    /** The persistent notifications and, where the reach keeps them, the built-in ones. */
    kept: number;
}

/** Names one generation: what a user or a handler was looking at. */
export interface NotificationRef {
    id: string;
    raisedAt: string;
}

/**
 * What `update()` changes. `sensitive: true` names the notification as sensitive, and so does
 * private text. An empty string clears a text field.
 */
export type NotificationPatch = Partial<Pick<NotificationInput,
    "title" | "description" | "protectedTitle" | "protectedDescription" | "icon" | "progress"
    | "progressLabel" | "actions" | "sensitive">>;

/** A notification of an ongoing operation. Its backend or its window keeps it in memory only. */
export type TransientNotificationInput = Pick<NotificationInput,
    "title" | "description" | "protectedTitle" | "protectedDescription" | "icon" | "noteId"
    | "progress" | "progressLabel" | "actions" | "handler" | "sensitive">;

/**
 * Where a transient notification shows. `shared`: the backend keeps it, and all its windows show
 * it. `window`: the window that created it keeps it, and no other window shows it.
 */
export const TRANSIENT_NOTIFICATION_SCOPES = [ "shared", "window" ] as const;
export type TransientNotificationScope = typeof TRANSIENT_NOTIFICATION_SCOPES[number];

/** What a frontend caller passes after the input of a transient notification. */
export interface TransientNotificationOptions {
    /** `shared` by default. */
    scope?: TransientNotificationScope;
}

/** A transient notification as a window shows it. */
export interface TransientNotification extends TransientNotificationInput {
    id: string;
    /** Tells a transient notification apart from a stored one, whose type is never this. */
    type: "transient";
    /**
     * The name of a built-in producer, `script:<noteId>`, `etapi:<etapiTokenId>`, `etapi` for an
     * ETAPI request without a token, or `client`.
     */
    producer: string;
    /** The current name of the ETAPI token of an `etapi:<etapiTokenId>` producer, if known. */
    etapiTokenName?: string;
    /** When it was created, in UTC. */
    createdAt: string;
}

/** Changes a transient notification. Each setter replaces its field; an empty text clears it. */
export interface TransientNotificationHandle {
    readonly id: string;
    setTitle(title: string): void;
    setDescription(description: string): void;
    setProtectedTitle(title: string): void;
    setProtectedDescription(description: string): void;
    setIcon(icon: string): void;
    setProgress(progress: number): void;
    setProgressLabel(label: string): void;
    setActions(actions: NotificationAction[]): void;
    dismiss(): void;
}

/** Implemented by the client service and by the core service. */
export interface NotificationApi {
    /** Raises a notification. Resolves to `null` when none is stored. */
    create(input: NotificationInput): Promise<TriliumNotification | null>;
    /**
     * With an ID, changes the current generation. With a notification, changes it only if its
     * `revision` is still the stored one, and resolves to `null` otherwise.
     */
    update(
        target: string | TriliumNotification, patch: NotificationPatch
    ): Promise<TriliumNotification | null>;
    /** With an ID, dismisses the current generation; with a ref, that generation only. */
    dismiss(target: string | NotificationRef): Promise<void>;
    getById(id: string): Promise<TriliumNotification | null>;
    /** Every notification with the tag, newest first. */
    getByTag(tag: string): Promise<TriliumNotification[]>;
    createTransientNotification(input: TransientNotificationInput): TransientNotificationHandle;
}

/**
 * What an action handler asks for: nothing, the dismissal of the generation that it was given, or
 * an update of it, which is dropped when its content or its private text changed in between.
 */
export type NotificationActionResult = void | { dismiss: true } | { update: NotificationPatch };

export interface NotificationActionContext {
    /** The pressed action, or `null` for the default action: a click on the card or the toast. */
    action: NotificationAction | null;
    notification: TriliumNotification | TransientNotification;
    /** The pressed button, when a card of the notification panel ran the action. */
    actionButton?: HTMLElement;
}

/** Runs in the frontend when an action of a notification that names it is pressed. */
export type NotificationActionHandler = (
    context: NotificationActionContext
) => NotificationActionResult | Promise<NotificationActionResult>;

/** `api.notifications` of frontend scripts: the API, the scopes and the handlers of actions. */
export interface FrontendNotificationApi extends NotificationApi {
    createTransientNotification(
        input: TransientNotificationInput, options?: TransientNotificationOptions
    ): TransientNotificationHandle;
    registerActionHandler(name: string, handler: NotificationActionHandler): void;
    getActionHandler(name: string): NotificationActionHandler | undefined;
}

/** The prefix of the IDs, handlers, tags and producers that only built-in producers use. */
export const BUILT_IN_NOTIFICATION_PREFIX = "trilium:";
/** The built-in producer of the cards of reminders. Their IDs and tags start with it and `:`. */
export const REMINDER_PRODUCER_NAME = "trilium:reminders";
/** The handler of the actions of a card of a reminder of the class `reminder`. */
export const REMINDER_HANDLER = "trilium:reminders";
/** The handler of the actions of a card of a due date, a reminder of the class `due`. */
export const DUE_REMINDER_HANDLER = "trilium:reminders:due";
/** The handlers of the cards of reminders, one per class. */
export const REMINDER_HANDLERS: readonly string[] = [ REMINDER_HANDLER, DUE_REMINDER_HANDLER ];
/** The actions of a card of a reminder. Only the card of a task's own due date has `mark`. */
export const REMINDER_ACTIONS = [ "snooze", "dismiss", "mark" ] as const;
export type ReminderActionId = typeof REMINDER_ACTIONS[number];
/** The producer, the ID and the handler of the transient notice of a newer release. */
export const SOFTWARE_UPDATE_NOTIFICATION = "trilium:software-update";
/** The prefix of the action that skips a release, followed by its version: `skip:0.105.0`. */
export const SOFTWARE_UPDATE_SKIP_ACTION_PREFIX = "skip:";
/** The producer of an ETAPI request without a token, and the prefix of a token's producer. */
export const ETAPI_NOTIFICATION_PRODUCER = "etapi";
/** The request header that names the note of the frontend script that sends the request. */
export const NOTIFICATION_SCRIPT_HEADER = "trilium-script-note-id";
/** The number of notifications in a page of `GET /api/notifications`. */
export const NOTIFICATION_PAGE_SIZE = 200;
/** The most refs that one request of the state or dismiss route takes. */
export const NOTIFICATION_MAX_REFS = 500;
/** An instance admits no new notification but its own notices while it stores this many. */
export const NOTIFICATION_LIVE_LIMIT = 1000;
/** The rows past `NOTIFICATION_LIVE_LIMIT` that stay free for the notices of Trilium itself. */
export const NOTIFICATION_NOTICE_ROWS = 20;
/** A script or a client raises nothing new while the instance stores this many. */
export const NOTIFICATION_LIVE_LIMIT_FOR_OTHERS = 800;
/** The transient notifications that a backend holds at most. */
export const TRANSIENT_NOTIFICATION_LIMIT = 20;
/** The transient notifications of all producers that are not built in, at most. */
export const TRANSIENT_NOTIFICATION_LIMIT_FOR_OTHERS = 15;
/** The transient notifications of one producer that a backend holds at most. */
export const TRANSIENT_NOTIFICATION_PRODUCER_LIMIT = 10;
/** The limit of transient notifications of the `window` scope in one window. */
export const WINDOW_TRANSIENT_NOTIFICATION_LIMIT = 10;
/** The size of a transient notification, written out as JSON, at most. */
export const TRANSIENT_NOTIFICATION_MAX_BYTES = 2 * 1024;
/** A transient notification of a client or of ETAPI ends this long after its last update. */
export const TRANSIENT_NOTIFICATION_EXPIRY_MS = 60_000;
/** A client sends its transient notification again this often, so that it does not expire. */
export const TRANSIENT_NOTIFICATION_REFRESH_MS = 20_000;
/** The hidden note that holds the files of built-in features, such as the custom sound. */
export const RESOURCES_NOTE_ID = "_resources";
/** The file note of the custom sound, which the first upload creates under `_resources`. */
export const NOTIFICATION_SOUND_NOTE_ID = "_notificationSound";
/** The size of a custom sound, at most. */
export const NOTIFICATION_SOUND_MAX_BYTES = 1024 * 1024;

/** Why a generation is dismissed. A persistent notification is refused for `user`. */
export const NOTIFICATION_DISMISS_REASONS = [ "user", "handler", "force" ] as const;
export type NotificationDismissReason = typeof NOTIFICATION_DISMISS_REASONS[number];

/**
 * The errors of notification code. A message is never built from input or from a row: the code
 * is the whole message, and the client makes the sentence from it.
 */
export const NOTIFICATION_ERROR_CODES = [
    /** A field of a request has the wrong type, value, length or charset. */
    "invalid-input",
    /** An ID, handler or tag starts with `trilium:`, and the producer is not built in. */
    "reserved-name",
    /** `raisedAt` lies more than an hour ahead. */
    "raised-ahead",
    /**
     * The content, or the private text written out as plain JSON, is over 8 KiB, or a custom
     * sound is over 1 MiB.
     */
    "too-large",
    /** An uploaded sound is not an MP3, OGG or WAV file. */
    "unsupported-format",
    /** The producer raised 30 in a minute, or the producers that are not built in 120. */
    "budget",
    /** A producer that is not built in raised 500 in a day. */
    "daily-budget",
    /** The instance stores its limit of live notifications. */
    "full",
    /** The category of the notification is turned off, so nothing is stored. */
    "category-off",
    /** The stored revision is not the expected one. */
    "stale-revision",
    /** The ID has no current generation. */
    "not-found",
    /** The backend has 20 transient notifications, the producer 10, or a window 10 of its own. */
    "transient-limit",
    /** The owner token of a transient notification is missing or wrong. */
    "not-owner",
    /** The database has not opened yet. */
    "not-initialized",
    /** A stored or synced row has the wrong type, value, length or charset, or other columns. */
    "invalid-row",
    /** The key of a row is not the one computed from its columns or named by its change. */
    "invalid-key",
    "invalid-content",
    /** A synced change of a row arrived without the row. */
    "missing-row",
    /** An erasure of a mark or a private text, which are deleted with their notification. */
    "erasure-refused",
    /**
     * An instance took ten enablings or ten changes of the settings of the channel in the last
     * hour, or five test sends in the last minute.
     */
    "rate-limit",
    /** The address of a webhook is entered on the forwarding instance only. */
    "not-forwarding",
    /**
     * A change of a webhook's address without a URL carries a body template other than the one
     * that its credentials were entered for.
     */
    "address-required",
    /** The route asks for the password, and none is set. */
    "password-not-set",
    /** The keyring of this instance is locked, so no secret can be read or changed. */
    "keyring-locked",
    /** This platform has no keyring. */
    "keyring-unavailable",
    /** The type of channel does not run on this runtime. */
    "type-unavailable",
    /** The server runs in safe mode, which runs no code of a channel. */
    "safe-mode",
    /** A note of the channel's bundle has content that is not available. */
    "not-runnable",
    /** A body template that is not JSON, or with a placeholder outside a string. */
    "invalid-template",
    /** An error that is not one of the above, such as a failed write. */
    "internal"
] as const;
export type NotificationErrorCode = typeof NOTIFICATION_ERROR_CODES[number];

/** The body of every refusal of a notification route. */
export interface NotificationErrorBody {
    code: NotificationErrorCode;
}

/** The counts of the whole view, on the first page of `GET /api/notifications`. */
export interface NotificationCounts {
    total: number;
    pending: number;
    /** Pending and seen. */
    unread: number;
    /** The stored generations, which the limits of admission count. */
    live: number;
    /** The producers that have raised 500 in the last day, by their `producer` value. */
    dailyBudgetReached: string[];
}

/** `GET /api/notifications`: one page of the view, newest first. */
export interface NotificationListResponse {
    notifications: TriliumNotification[];
    /** The cursor of the next page, `?after=`; absent on the last page. */
    next?: string;
    /** The newest entity change that the page reflects. */
    changeId: number;
    /** On the first page only. */
    counts?: NotificationCounts;
    /** The transient notifications of the backend, on the first page only. */
    transients?: TransientNotification[];
    /** The counter of the last `transient-notifications` message, on the first page only. */
    transientSeq?: number;
}

/**
 * `PUT /api/notifications/transient/:id`: creates, replaces or keeps alive a transient notification
 * of a client. Changing one that exists needs its owner token.
 */
export interface TransientNotificationPutRequest {
    notification: TransientNotificationInput;
    /**
     * The owner token, 32 letters and digits. A creation stores the one given, or makes one, so
     * that a client can repeat a creation whose answer it lost.
     */
    token?: string;
}

export interface TransientNotificationPutResponse {
    /** The owner token, which no broadcast carries. */
    token: string;
}

/** `DELETE /api/notifications/transient/:id`. */
export interface TransientNotificationDeleteRequest {
    token: string;
}

/**
 * What a `frontend-update` attaches to a change of a private text: the revision of its notification
 * and, while a protected session is open, its text.
 */
export interface NotificationPrivateTextUpdate {
    notificationId: string;
    revision: string;
    protectedTitle?: string;
    protectedDescription?: string;
}

/** `POST /api/notifications`. `null` when none is stored, for the reasons of a raise. */
export interface NotificationCreateResponse {
    notification: TriliumNotification | null;
}

/** `PATCH /api/notifications/:id`. */
export interface NotificationUpdateRequest {
    patch: NotificationPatch;
    /** The revision that the caller read. Another stored revision is refused with 409. */
    expected?: string;
}

/** `POST /api/notifications/state`. */
export interface NotificationStateRequest {
    refs: NotificationRef[];
    state: NotificationMarkState;
}

/** `POST /api/notifications/dismiss`. */
export interface NotificationDismissRequest {
    refs: NotificationRef[];
    reason: NotificationDismissReason;
}

export interface NotificationDismissResponse {
    /** The persistent notifications among the refs, which a dismissal by the user leaves. */
    refused: number;
}

/** Whether a `producer` value names a built-in producer. */
export function isBuiltInNotificationProducer(producer: string) {
    return producer.startsWith(BUILT_IN_NOTIFICATION_PREFIX);
}

/** Whether a `producer` value names an ETAPI token, or an ETAPI request without one. */
export function isEtapiNotificationProducer(producer: string) {
    return producer === ETAPI_NOTIFICATION_PRODUCER
        || producer.startsWith(`${ETAPI_NOTIFICATION_PRODUCER}:`);
}

/** The ID of the ETAPI token of an `etapi:<etapiTokenId>` producer, or `null` for another. */
export function getEtapiTokenIdOfProducer(producer: string) {
    const prefix = `${ETAPI_NOTIFICATION_PRODUCER}:`;
    return producer.startsWith(prefix) && producer.length > prefix.length
        ? producer.substring(prefix.length)
        : null;
}

/** A note as `getScriptSourceNoteId()` reads it. The notes of the client and of the backend fit. */
export interface ScriptSourceNote {
    noteId: string;
    type: string;
    getRelations(name: string): { value: string }[];
}

/**
 * The note that names a script as the producer of its notifications: the render note that runs the
 * script, or else the script's start note. A render note runs the script when one of its
 * `~renderNote` relations points to the start note.
 *
 * @param origin the note that the script runs for, such as the render note that shows it.
 */
export function getScriptSourceNoteId(startNoteId: string, origin: ScriptSourceNote | null) {
    if (origin?.type === "render"
        && origin.getRelations("renderNote").some(({ value }) => value === startNoteId)) {
        return origin.noteId;
    }
    return startNoteId;
}

/** The state of a generation from its marks: the higher of seen and read. */
export function getNotificationState(markKinds: Iterable<NotificationMarkKind>): NotificationState {
    let state: NotificationState = "pending";
    for (const kind of markKinds) {
        if (kind === "read") {
            return "read";
        }
        if (kind === "seen") {
            state = "seen";
        }
    }
    return state;
}

/** The icon of a category, or the general one for a category that this reader does not know. */
export function getCategoryIcon(category: NotificationCategory) {
    return CATEGORY_ICONS[category] ?? CATEGORY_ICONS.general;
}
