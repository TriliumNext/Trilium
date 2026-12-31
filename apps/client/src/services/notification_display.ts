/**
 * @module
 *
 * The rules that a card of the panel, a toast and the other surfaces of a window share: which text,
 * icon, progress and button captions a notification shows, what the render hooks change of it, and
 * `describeNotification()`, which a port's `describe()` gives.
 */
import type {
    ActionRef, CoreChannelTextScope, NotificationAction, NotificationCategory,
    NotificationRenderFailure, NotificationRenderHook, NotificationRenderSurface,
    NotificationRendition, NotificationText, ShownNotification
} from "@triliumnext/commons";
import {
    readNotificationText
} from "@triliumnext/commons/src/lib/notification_core_channels.js";
import {
    applyRenderHooks
} from "@triliumnext/commons/src/lib/notification_render_hooks.js";
import { getCategoryIcon } from "@triliumnext/commons/src/lib/notifications.js";

import froca from "./froca.js";
import { t } from "./i18n.js";
import { parseNavigationStateFromUrl } from "./navigation_state.js";
import notificationStore from "./notifications.js";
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
    /** The render hooks to apply, those of this window by default. */
    hooks?: readonly NotificationRenderHook[];
}

/** What `getBaseRendition()` needs besides the notification. */
export interface BaseRenditionContext {
    scope: CoreChannelTextScope;
    /** The title of the note that the notification refers to, from froca. */
    noteTitle?: string;
    /** The icon of that note. */
    noteIcon?: string;
    /** `false` for a note known to be plain. `public` shows the title of no other note. */
    isNoteProtected?: boolean;
}

/** The surface that shows a notification, and the render hooks that it applies. */
export interface RenderContext extends NotificationRenderSurface {
    /** The hooks of this window by default. */
    hooks?: readonly NotificationRenderHook[];
}

/** The bidirectional formatting characters, which a card and a toast show as code points. */
const BIDI_CONTROLS = /[\u{61C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
/** The render hooks whose first failure of each kind is in the console. */
const loggedFailures: Record<NotificationRenderFailure, WeakSet<NotificationRenderHook>> = {
    threw: new WeakSet(), invalid: new WeakSet()
};

/** The note that a notification refers to: its `noteId`, or the note of its link. */
export function getReferencedNoteId(notification: ShownNotification) {
    if (notification.noteId) {
        return notification.noteId;
    }
    const link = getLink(notification);
    return link ? parseNavigationStateFromUrl(link).noteId ?? null : null;
}

/**
 * What a surface shows of a notification without a render hook. In the scope `session`, a
 * sensitive notification shows its private text while its backend has a protected session open, and
 * its public text otherwise. The icon is its own, the one of its note or the one of its category.
 *
 * @returns the base, and whether the private text is hidden, for which a surface adds a hint.
 */
export function getBaseRendition(
    notification: ShownNotification,
    { scope, noteTitle, noteIcon, isNoteProtected }: BaseRenditionContext
): { base: NotificationRendition; isPrivateTextHidden?: boolean } {
    const { icon, progress, progressLabel } = notification;
    const category = notification.type === "transient" ? "general" : notification.category;
    const { title, description, isPrivateTextHidden } = readNotificationText(notification, {
        scope,
        noteTitle,
        isNoteProtected,
        isSessionOpen: protectedSessionHolder.isProtectedSessionAvailable(),
        categoryTitle: getCategoryTitle(category)
    });
    const base: NotificationRendition = {
        title,
        description,
        icon: icon ?? noteIcon ?? getCategoryIcon(category),
        progress,
        // No surface shows a label without a progress.
        progressLabel: progress === undefined ? undefined : progressLabel
    };
    return { base, isPrivateTextHidden };
}

/** What a surface of this window shows of a notification: its base after the render hooks. */
export function renderNotification(
    notification: ShownNotification,
    base: NotificationRendition,
    { hooks = notificationStore.renderHooks.value, ...surface }: RenderContext
) {
    return applyRenderHooks(hooks, notification, base, surface, logRenderFailure);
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
 * The text that the context menu of a card copies: the title, a blank line and the description, as
 * they are without a render hook, with bidi formatting characters marked as the card shows them.
 *
 * @param noteTitle the title of the note that the notification refers to, from froca.
 */
export function getNotificationMessage(
    notification: ShownNotification,
    noteTitle: string | undefined
) {
    const { title, description } =
        getBaseRendition(notification, { scope: "session", noteTitle }).base;
    return markBidiControls(description ? `${title}\n\n${description}` : title);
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
 * the icon of its note, which froca loads, after the render hooks that are not live only, the
 * buttons with their refs and captions, and whether a click does something. The text has no hint: a
 * surface adds its own where `isPrivateTextHidden` is set.
 */
export async function describeNotification(
    notification: ShownNotification,
    { scope, actions, isClickable, hooks }: DescribeContext
): Promise<NotificationDescription> {
    const noteId = getReferencedNoteId(notification);
    const note = noteId ? await froca.getNote(noteId, true).catch(() => null) : null;
    const { base, isPrivateTextHidden } = getBaseRendition(notification, {
        scope,
        noteTitle: note?.title,
        noteIcon: note?.getIcon(),
        isNoteProtected: note?.isProtected
    });
    const { title, description, icon } = renderNotification(notification, base,
        { scope, isLive: false, nowMs: Date.now(), hooks });
    const revision = notification.type === "transient" ? undefined : notification.revision;
    return {
        title,
        description,
        isPrivateTextHidden,
        icon,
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

/** Logs the first failure of each kind of a hook to the console, as the errors of a handler are. */
function logRenderFailure(
    hook: NotificationRenderHook,
    kind: NotificationRenderFailure,
    error: unknown
) {
    const logged = loggedFailures[kind];
    if (logged.has(hook)) {
        return;
    }

    logged.add(hook);
    if (kind === "threw") {
        console.error(`The notification render hook ${hook.name} threw.`, error);
    } else {
        console.error(`The notification render hook ${hook.name} returned an invalid patch.`);
    }
}

function getCategoryTitle(category: NotificationCategory) {
    switch (category) {
        case "reminder":
            return t("notifications.category-title.reminder");
        case "security":
            return t("notifications.category-title.security");
        default:
            return t("notifications.category-title.general");
    }
}

function getLink(notification: ShownNotification) {
    return notification.type === "transient" ? undefined : notification.link;
}
