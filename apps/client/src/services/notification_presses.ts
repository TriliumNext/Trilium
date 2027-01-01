/**
 * @module
 *
 * The run of a press in this window: a click on a notification, which opens its link or its note,
 * or a button, which runs the window handler that the notification names. The result of a handler
 * applies to the generation that the handler was given, and `pickItemForAction()` shows the item
 * picker of a handler. Loads at the first press, or with the notification panel.
 */
import type {
    ActionOutcome, ActionRef, NotificationActionResult, NotificationPatch, NotificationRef,
    ShownNotification, TransientNotification
} from "@triliumnext/commons";
import { checkPress } from "@triliumnext/commons/src/lib/notification_core_channels.js";
import { REMINDER_HANDLERS } from "@triliumnext/commons/src/lib/notifications.js";

import appContext from "../components/app_context.js";
import type { ItemPickerOptions, PickerItem } from "../widgets/dialogs/item_picker.js";
import dialog from "./dialog.js";
import { parseNavigationStateFromUrl, type ViewScope } from "./navigation_state.js";
import { getRunnableHandler } from "./notification_core_channels.js";
import {
    type ClientTransientHandle, NotificationRequestError, type NotificationStore
} from "./notifications.js";
import { isMobile } from "./utils.js";

/** Shows an item picker beside its button, and resolves to the item picked or `null`. */
export type ItemPickerHost = (options: ItemPickerOptions) => Promise<PickerItem | null>;

/** The buttons of this window that show the item pickers of their handlers beside themselves. */
const itemPickerHosts = new WeakMap<HTMLElement, ItemPickerHost>();

/**
 * Runs a press, checked against what the feed shows of its ID. A handler of this window gets the
 * notification, the action and the pressed button, and its result applies to that generation.
 * Without a handler, a click opens the link or the note, as does a click on the card of a reminder.
 *
 * @param store the store of the host, which has the handlers and takes the results.
 * @param current what the feed shows of the ID of the target.
 */
export async function runPress(
    store: NotificationStore,
    current: ShownNotification | undefined,
    target: ShownNotification | NotificationRef,
    actionRef: ActionRef | null,
    actionButton?: HTMLElement
): Promise<ActionOutcome> {
    const checked = checkPress(current, target, actionRef);
    if ("outcome" in checked) {
        return checked;
    }

    const { notification, action } = checked;
    const handler = getRunnableHandler(store, notification);
    const isReminder = REMINDER_HANDLERS.some((name) => name === notification.handler);
    if (!handler || (action === null && isReminder)) {
        if (action === null && await openNotification(store, notification)) {
            return { outcome: "opened" };
        }
        return { outcome: "no-handler" };
    }

    let result: NotificationActionResult;
    try {
        result = await handler({ action, notification, actionButton });
    } catch (e) {
        // A handler is a script, whose errors go to the console as any script's do.
        console.error(e);
        return { outcome: "failed", code: "internal" };
    }

    try {
        await applyResult(store, notification, result);
    } catch (e) {
        const code = e instanceof NotificationRequestError ? e.code : "internal";
        console.warn(`The result of a notification action handler was refused: ${code}`);
        return { outcome: "failed", code };
    }
    return { outcome: "handled", result };
}

/**
 * The default action of a notification: opens its link, or its note, in a tab that already shows
 * the note or else in a new one, and marks a stored notification read.
 *
 * @returns whether the notification had a place to open.
 */
export async function openNotification(store: NotificationStore, notification: ShownNotification) {
    const link = notification.type === "transient" ? undefined : notification.link;
    const { notePath, noteId, viewScope } = link
        ? parseNavigationStateFromUrl(link)
        : { notePath: notification.noteId, noteId: notification.noteId, viewScope: undefined };
    if (!notePath || !noteId) {
        return false;
    }

    if (notification.type !== "transient") {
        store.setState([ notification ], "read");
    }
    const shown = await openNoteTab(noteId, notePath, viewScope);
    // Sets the note again for a link with parameters, such as a block, to show its place.
    if (link?.includes("?")) {
        await shown?.setNote(notePath, { viewScope });
    }
    return true;
}

/**
 * Activates a tab that already shows a note, or else opens the note in a new one.
 *
 * @returns the context of the tab that already showed the note.
 */
export async function openNoteTab(noteId: string, notePath = noteId, viewScope?: ViewScope) {
    const { tabManager } = appContext;
    const shown = tabManager.getNoteContexts().find((context) => context.note?.noteId === noteId);
    if (shown) {
        await tabManager.activateNoteContext(shown.ntxId);
    } else {
        await tabManager.openTabWithNoteWithHoisting(notePath, { activate: true, viewScope });
    }
    return shown;
}

/**
 * Asks for one of the items of `options` for the action that `actionButton` ran. On a desktop
 * layout, a button of a card in the notification panel shows the picker beside itself. Any other
 * press, or a call after its panel closed, gets the item picker dialog.
 *
 * @returns the item picked, or `null` when the picker was closed.
 */
export function pickItemForAction(
    actionButton: HTMLElement | undefined,
    options: ItemPickerOptions
): Promise<PickerItem | null> {
    const host = actionButton && !isMobile() ? itemPickerHosts.get(actionButton) : undefined;
    return host ? host(options) : dialog.pickSingleItem(options);
}

/**
 * Lets `button` show the item pickers of its handler beside itself, until the returned function
 * runs.
 */
export function hostItemPickers(button: HTMLElement, host: ItemPickerHost) {
    itemPickerHosts.set(button, host);
    return () => {
        itemPickerHosts.delete(button);
    };
}

/**
 * Applies what a handler asked for. Nothing marks a standard notification read; a dismissal and an
 * update name the generation that the handler was given, so a dismissal does nothing once the
 * notification was raised again, and an update is dropped once its content or private text changed.
 */
async function applyResult(
    store: NotificationStore,
    notification: ShownNotification,
    result: NotificationActionResult
) {
    const isDismissal = isResultObject(result) && "dismiss" in result && result.dismiss === true;
    const patch = isResultObject(result) && "update" in result && !isDismissal
        ? result.update
        : undefined;

    if (notification.type === "transient") {
        if (isDismissal || patch) {
            applyTransientResult(store, notification, patch);
        }
    } else if (isDismissal) {
        await store.dismiss({ id: notification.id, raisedAt: notification.raisedAt });
    } else if (patch) {
        if (!await store.update(notification, patch)) {
            console.warn("The result of a notification action handler was dropped: "
                + "the notification changed while the handler ran");
        }
    } else if (notification.type === "standard") {
        store.setState([ notification ], "read");
    }
}

/**
 * A handler changes a transient notification through the handle of the client that owns it: it
 * applies `patch`, or dismisses the notification when there is none.
 */
function applyTransientResult(
    store: NotificationStore,
    notification: TransientNotification,
    patch: NotificationPatch | undefined
) {
    const handle = store.getOwnTransient(notification.id);
    if (!handle) {
        console.warn("The result of a notification action handler was dropped: "
            + "the transient notification belongs to another client");
    } else if (patch) {
        applyPatchToHandle(handle, patch);
    } else {
        handle.dismiss();
    }
}

function applyPatchToHandle(handle: ClientTransientHandle, patch: NotificationPatch) {
    const { title, description, protectedTitle, protectedDescription, icon, progress } = patch;
    const { progressLabel, actions, sensitive } = patch;
    if (sensitive === true) {
        handle.makeSensitive();
    }
    if (title !== undefined) {
        handle.setTitle(title);
    }
    if (description !== undefined) {
        handle.setDescription(description);
    }
    if (protectedTitle !== undefined) {
        handle.setProtectedTitle(protectedTitle);
    }
    if (protectedDescription !== undefined) {
        handle.setProtectedDescription(protectedDescription);
    }
    if (icon !== undefined) {
        handle.setIcon(icon);
    }
    if (progress !== undefined) {
        handle.setProgress(progress);
    }
    if (progressLabel !== undefined) {
        handle.setProgressLabel(progressLabel);
    }
    if (actions !== undefined) {
        handle.setActions(actions);
    }
}

function isResultObject(result: unknown): result is Exclude<NotificationActionResult, void> {
    return typeof result === "object" && result !== null;
}
