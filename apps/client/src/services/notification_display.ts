/**
 * @module
 *
 * The rules that a card of the panel, a toast and the other surfaces of a window share: which text,
 * icon and button captions a notification shows, and `describeNotification()`, which a port's
 * `describe()` gives.
 */
import type {
    ActionRef, CoreChannelTextScope, NotificationAction, NotificationCategory, NotificationText,
    ShownNotification
} from "@triliumnext/commons";
import {
    readNotificationText
} from "@triliumnext/commons/src/lib/notification_core_channels.js";

import froca from "./froca.js";
import { t } from "./i18n.js";
import { parseNavigationStateFromUrl } from "./navigation_state.js";
import protectedSessionHolder from "./protected_session_holder.js";

/** What a surface shows of a notification, as a port's `describe()` gives it. */
export interface NotificationDescription extends NotificationText {
    icon: string;
    /** The buttons that a press runs in this window, each with its ref and its caption. */
    actions: DescribedAction[];
    /** Whether a click on the notification does something. */
    isClickable: boolean;
}

export interface DescribedAction {
    ref: ActionRef;
    caption: string;
    icon?: string;
}

/** What `describeNotification()` needs of the port. */
export interface DescribeContext {
    scope: CoreChannelTextScope;
    /** The actions that a press through the port runs: the notification's own objects. */
    actions: NotificationAction[];
    isClickable: boolean;
}

const CATEGORY_ICONS: Record<NotificationCategory, string> = {
    general: "bx bx-bell",
    reminder: "bx bx-alarm",
    security: "bx bx-shield-quarter",
    softwareUpdate: "bx bx-download"
};
/** The bidirectional formatting characters, which a card and a toast show as code points. */
const BIDI_CONTROLS = /[\u{61C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;

/** The note that a notification refers to: its `noteId`, or the note of its link. */
export function getReferencedNoteId(notification: ShownNotification) {
    if (notification.noteId) {
        return notification.noteId;
    }
    const link = getLink(notification);
    return link ? parseNavigationStateFromUrl(link).noteId ?? null : null;
}

/**
 * The title and the description that a card or a toast shows. A sensitive notification shows its
 * private text while its backend has a protected session open, and its public text otherwise.
 *
 * @param noteTitle the title of the note that the notification refers to, from froca.
 */
export function getNotificationText(
    notification: ShownNotification,
    noteTitle: string | undefined
): { title: string; description?: string } {
    const { title, description, isPrivateTextHidden } = readText(notification, noteTitle);
    return { title, description: withPrivateTextHint(description, isPrivateTextHidden) };
}

/**
 * The description that a surface of this window shows: for a sensitive notification without its
 * private text, the hint to open a protected session in place of an empty one.
 */
export function withPrivateTextHint(
    description: string | undefined,
    isPrivateTextHidden?: boolean
) {
    return isPrivateTextHidden
        ? description || t("notifications.enter-protected-session")
        : description;
}

/**
 * The text that the context menu of a card copies: the title, a blank line and the description,
 * with bidi formatting characters marked as the card shows them.
 *
 * @param noteTitle the title of the note that the notification refers to, from froca.
 */
export function getNotificationMessage(
    notification: ShownNotification,
    noteTitle: string | undefined
) {
    const { title, description } = readText(notification, noteTitle);
    return markBidiControls(description ? `${title}\n\n${description}` : title);
}

/**
 * The icon of a notification: its own, the icon of the note that it refers to, or the icon of its
 * category.
 *
 * @param noteIcon the icon of the note that the notification refers to, from froca.
 */
export function getNotificationIcon(
    notification: ShownNotification,
    noteIcon: string | undefined
) {
    return notification.icon ?? noteIcon ?? getCategoryIcon(getCategory(notification));
}

/** The icon of a category, or the general one for a category that this client does not know. */
export function getCategoryIcon(category: NotificationCategory) {
    return CATEGORY_ICONS[category] ?? CATEGORY_ICONS.general;
}

/** Replaces each bidi formatting character with its code point, which removes its effect. */
export function markBidiControls(text: string) {
    return text.replace(BIDI_CONTROLS, (control) =>
        `[U+${control.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")}]`);
}

/** The caption of an action button. A sensitive notification keeps no caption in public text. */
export function getActionCaption(action: NotificationAction, index: number) {
    return action.caption || t("notifications.action-generic", { number: index + 1 });
}

/**
 * What a surface shows of a notification in a text scope: the text and the icon, with the title and
 * the icon of its note, which froca loads, the buttons with their refs and captions, and whether a
 * click does something. The text has no hint: a surface adds its own where `isPrivateTextHidden` is
 * set.
 */
export async function describeNotification(
    notification: ShownNotification,
    { scope, actions, isClickable }: DescribeContext
): Promise<NotificationDescription> {
    const noteId = getReferencedNoteId(notification);
    const note = noteId ? await froca.getNote(noteId, true).catch(() => null) : null;
    const text = readNotificationText(notification, {
        scope,
        noteTitle: note?.title,
        isNoteProtected: note?.isProtected,
        isSessionOpen: protectedSessionHolder.isProtectedSessionAvailable(),
        categoryTitle: getCategoryTitle(getCategory(notification))
    });
    const revision = notification.type === "transient" ? undefined : notification.revision;
    return {
        ...text,
        icon: getNotificationIcon(notification, note?.getIcon()),
        actions: actions.map((action, index) => ({
            ref: revision === undefined
                ? { index, id: action.id }
                : { index, id: action.id, revision },
            caption: getActionCaption(action, index),
            icon: action.icon
        })),
        isClickable
    };
}

/**
 * The title and the description of a notification as the panel shows them, without a hint.
 * `isPrivateTextHidden` is true for a sensitive notification without its private text while no
 * protected session is open.
 */
function readText(
    notification: ShownNotification,
    noteTitle: string | undefined
): NotificationText {
    return readNotificationText(notification, {
        scope: "session",
        noteTitle,
        isSessionOpen: protectedSessionHolder.isProtectedSessionAvailable(),
        categoryTitle: getCategoryTitle(getCategory(notification))
    });
}

function getCategoryTitle(category: NotificationCategory) {
    switch (category) {
        case "reminder":
            return t("notifications.category-title.reminder");
        case "security":
            return t("notifications.category-title.security");
        case "softwareUpdate":
            return t("notifications.category-title.softwareUpdate");
        default:
            return t("notifications.category-title.general");
    }
}

function getLink(notification: ShownNotification) {
    return notification.type === "transient" ? undefined : notification.link;
}

function getCategory(notification: ShownNotification): NotificationCategory {
    return notification.type === "transient" ? "general" : notification.category;
}
