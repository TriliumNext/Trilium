/**
 * @module
 *
 * The rules of notifications that a backend and a window apply alike: the checks of the fields that
 * a caller passes, the text that a sensitive notification keeps private, the check, the scope and
 * the view of a transient notification, and the setters of its handle.
 */
import {
    BUILT_IN_NOTIFICATION_PREFIX,
    type NotificationAction,
    type NotificationContent,
    type NotificationErrorCode,
    type NotificationFilter,
    TRANSIENT_NOTIFICATION_MAX_BYTES,
    TRANSIENT_NOTIFICATION_SCOPES,
    type TransientNotification,
    type TransientNotificationInput,
    type TransientNotificationScope,
    type TriliumNotification
} from "./notifications.js";
import { isPlainObject, isValidEntityId } from "./utils.js";

export const MAX_ACTIONS = 5;
/** The digits of a time in a `notificationId` and in the tag of a reminder's card. */
export const TIME_KEY_LENGTH = 9;

/** IDs, tags, producers, handlers and action IDs. */
const TOKEN = /^[A-Za-z0-9_.:-]{1,100}$/;
/** The charset of class names. */
const ICON = /^[A-Za-z0-9 _-]{1,100}$/;
const LINE_TEXT = /^[^\u{0}-\u{1F}\u{7F}-\u{9F}]*$/u;
/** Text with line feeds, and no other control character. */
const TEXT = /^[^\u{0}-\u{9}\u{B}-\u{1F}\u{7F}-\u{9F}]*$/u;

/** The title and the description that a write moves to the private text, or `""` to clear one. */
export interface PrivateText {
    title?: string;
    description?: string;
}

/** A transient notification as `checkTransientInput()` returns it. */
export interface CheckedTransientInput {
    noteId: string | null;
    /** The public fields as the caller gave them, the root text included. */
    content: NotificationContent;
    /** The private text that the caller passed, or `null`. */
    privateText: PrivateText | null;
    /** Whether the caller names it sensitive, by `sensitive: true` or by passing private text. */
    isNamedSensitive: boolean;
}

/** What a backend or a window keeps of a transient notification, and makes its view from. */
export interface HeldTransientNotification {
    id: string;
    /** The `producer` of `TransientNotification`. */
    producer: string;
    /** When it was created, in UTC. */
    createdAt: string;
    noteId: string | null;
    content: NotificationContent;
    privateText: PrivateText;
    isSensitive: boolean;
}

/** Checks the value of one field that a caller passes. */
export type FieldCheck = (value: unknown) => boolean;

/** The check of each field that a caller passes for a transient notification. */
export const TRANSIENT_NOTIFICATION_CHECKS: Record<keyof TransientNotificationInput, FieldCheck> = {
    title: isLineText,
    description: isText,
    protectedTitle: isLineText,
    protectedDescription: isText,
    icon: isIcon,
    noteId: isNoteId,
    progress: isProgress,
    progressLabel: isLineText,
    actions: isActionList,
    handler: isToken,
    sensitive: isBoolean
};

/**
 * Checks what a caller passes for a transient notification: the fields of a raise that it takes,
 * at most 2 KiB as JSON. An empty text counts as absent.
 *
 * @param isBuiltIn whether the producer is built in: only such a producer uses reserved names.
 * @returns the checked input, or the code of the first check that fails.
 */
export function checkTransientInput(
    input: unknown,
    isBuiltIn: boolean
): CheckedTransientInput | NotificationErrorCode {
    if (!isPlainObject(input) || !hasValidFields(input, TRANSIENT_NOTIFICATION_CHECKS)) {
        return "invalid-input";
    }

    const { title, description, protectedTitle, protectedDescription, icon, noteId } =
        input as TransientNotificationInput;
    const { progress, progressLabel, actions, handler, sensitive } =
        input as TransientNotificationInput;
    if (!isBuiltIn && isReservedName(handler)) {
        return "reserved-name";
    }

    const privateText = toPrivateText(protectedTitle, protectedDescription);
    const isNamedSensitive = sensitive === true || privateText !== null;
    if (!title && noteId === undefined && !isNamedSensitive) {
        return "invalid-input";
    }

    const content = compactContent({
        v: 1, title, description, icon, progress, progressLabel, handler,
        actions: actions?.map(copyAction)
    });
    const written = JSON.stringify({ content, noteId, privateText });
    if (new TextEncoder().encode(written).byteLength > TRANSIENT_NOTIFICATION_MAX_BYTES) {
        return "too-large";
    }
    return { noteId: noteId ?? null, content, privateText, isNamedSensitive };
}

/**
 * The content and the private text to keep of a checked input. The root text of a sensitive one
 * that comes without private text is not trusted as public, and becomes its private text.
 */
export function splitTransientText(
    checked: CheckedTransientInput,
    isSensitive: boolean
): Pick<HeldTransientNotification, "content" | "privateText"> {
    const made = isSensitive && !checked.privateText
        ? makeTextPrivate(checked.content)
        : { content: checked.content, text: {} };
    return { content: made.content, privateText: checked.privateText ?? made.text };
}

/** A transient notification as a window shows it, its private text in a protected session. */
export function toTransientView(
    held: HeldTransientNotification,
    isSessionOpen: boolean
): TransientNotification {
    const { v: _version, ...fields } = compactContent(held.content);
    const view: TransientNotification = {
        id: held.id,
        type: "transient",
        producer: held.producer,
        createdAt: held.createdAt,
        ...fields
    };
    if (held.noteId !== null) {
        view.noteId = held.noteId;
    }
    if (held.isSensitive) {
        view.sensitive = true;
        if (isSessionOpen && held.privateText.title) {
            view.protectedTitle = held.privateText.title;
        }
        if (isSessionOpen && held.privateText.description) {
            view.protectedDescription = held.privateText.description;
        }
    }
    return view;
}

/**
 * The scope given in the options of a transient notification, `shared` when none is given.
 *
 * @returns `null` for options that are not an object, and for a value that is not a scope.
 */
export function readTransientScope(options: unknown): TransientNotificationScope | null {
    if (options === undefined) {
        return "shared";
    }
    if (!isPlainObject(options)) {
        return null;
    }

    const { scope = "shared" } = options;
    return (TRANSIENT_NOTIFICATION_SCOPES as readonly unknown[]).includes(scope)
        ? scope as TransientNotificationScope
        : null;
}

/**
 * The setters of a `TransientNotificationHandle`: each one calls `change()` with its field. The
 * handles of a window and of a backend script extend this class.
 */
export abstract class TransientNotificationSetters {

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

    /** Applies the change of one field. */
    protected abstract change(patch: TransientNotificationInput): void;

}

/**
 * Takes the text out of a content: the title and the description, which a write can move to the
 * private text, the progress label and the captions of the actions. A link keeps its note path,
 * since its parameters can contain text that the user wrote.
 */
export function makeTextPrivate(
    content: NotificationContent
): { content: NotificationContent; text: PrivateText } {
    const { link, actions } = content;
    const publicContent = compactContent({
        v: 1,
        icon: content.icon,
        progress: content.progress,
        handler: content.handler,
        link: link === undefined ? undefined : getLinkPath(link),
        actions: actions === undefined ? undefined : withoutCaptions(actions)
    });
    const text = toPrivateText(content.title, content.description) ?? {};
    return { content: publicContent, text };
}

/** Whether a name is one of those that only built-in producers use. */
export function isReservedName(name: string | undefined | null) {
    return typeof name === "string" && name.startsWith(BUILT_IN_NOTIFICATION_PREFIX);
}

/** Drops the fields of a content that are absent or empty text. */
export function compactContent(content: NotificationContent): NotificationContent {
    const compact: Record<string, unknown> = {};
    for (const [ key, value ] of Object.entries(content)) {
        if (value !== undefined && value !== "") {
            compact[key] = value;
        }
    }
    return compact as unknown as NotificationContent;
}

/** The non-empty text of the two fields, or `null` when both are empty. */
export function toPrivateText(title: string | undefined, description: string | undefined) {
    if (!title && !description) {
        return null;
    }

    const text: PrivateText = {};
    if (title) {
        text.title = title;
    }
    if (description) {
        text.description = description;
    }
    return text;
}

export function copyAction({ id, caption, icon }: NotificationAction): NotificationAction {
    return icon === undefined ? { id, caption } : { id, caption, icon };
}

/** Copies the actions with empty captions, for a sensitive notification. */
export function withoutCaptions(actions: NotificationAction[]): NotificationAction[] {
    return actions.map(({ id, icon }) => copyAction({ id, caption: "", icon }));
}

/** Whether a value has the charset and length of an ID, a tag, a handler or a producer. */
export function isToken(value: unknown): value is string {
    return typeof value === "string" && TOKEN.test(value);
}

/**
 * Whether a value is an ID that a raise takes: a token that a client sends unchanged in a URL path.
 * A client resolves `.` and `..` as steps of the path before it sends a request.
 */
export function isPathSafeId(value: unknown): value is string {
    return isToken(value) && value !== "." && value !== "..";
}

/** A time in milliseconds as nine digits of base 36, which sort as the times do. */
export function formatTimeKey(timeMs: number) {
    return timeMs.toString(36).padStart(TIME_KEY_LENGTH, "0");
}

/** Whether a notification matches each field that the filter gives. */
export function matchesNotificationFilter(
    notification: Pick<TriliumNotification, "tag" | "category" | "state">,
    filter: NotificationFilter
) {
    return (filter.tag === undefined || notification.tag === filter.tag)
        && (filter.category === undefined || notification.category === filter.category)
        && (filter.state === undefined || notification.state === filter.state);
}

export function isNoteId(value: unknown): value is string {
    return typeof value === "string" && isValidEntityId(value);
}

export function isIcon(value: unknown): value is string {
    return typeof value === "string" && ICON.test(value);
}

export function isLineText(value: unknown): value is string {
    return typeof value === "string" && LINE_TEXT.test(value);
}

export function isText(value: unknown): value is string {
    return typeof value === "string" && TEXT.test(value);
}

export function isProgress(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value <= 1;
}

export function isActionList(value: unknown): value is NotificationAction[] {
    return Array.isArray(value) && value.length <= MAX_ACTIONS && value.every(isAction);
}

/** Whether each field of the table that the object gives passes the check of the table. */
export function hasValidFields(
    object: Record<string, unknown>,
    checks: Record<string, FieldCheck>
) {
    return Object.entries(checks).every(([ field, check ]) =>
        object[field] === undefined || check(object[field]));
}

function isAction(value: unknown): value is NotificationAction {
    return isPlainObject(value) && isToken(value.id) && isLineText(value.caption)
        && isOptional(value.icon, isIcon);
}

/** A link hash without its parameters: `#` and the note path. */
export function getLinkPath(link: string) {
    const end = link.indexOf("?");
    return end === -1 ? link : link.substring(0, end);
}

export function isOptional<T>(
    value: unknown,
    check: (value: unknown) => value is T
): value is T | undefined {
    return value === undefined || check(value);
}

export function isBoolean(value: unknown): value is boolean {
    return typeof value === "boolean";
}
