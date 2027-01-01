/**
 * @module
 *
 * The handlers of actions on a backend, which built-in code registers, and the run of a press
 * through a backend port. A handler runs in its own runtime: a press on a backend reaches backend
 * handlers alone.
 */
import type {
    ActionOutcome,
    ActionRef,
    CoreChannelActor,
    NotificationAction,
    NotificationRef,
    ShownNotification,
    TriliumNotification
} from "@triliumnext/commons";
import {
    canRunHandler,
    checkPress
} from "@triliumnext/commons/src/lib/notification_core_channels.js";

export interface BackendActionRequest {
    /** The generation that was pressed, with its public text. */
    notification: TriliumNotification;
    /** The button that was pressed, and its place among the actions. */
    action: NotificationAction;
    index: number;
    input: Record<string, unknown>;
    actor: CoreChannelActor;
    /** The core channel that the press came through. */
    channelId: string;
    nowMs: number;
}

/** Synchronous, as every write of core is. It throws its own refusals. */
export type BackendActionHandler = (request: BackendActionRequest) =>
    Extract<ActionOutcome, { outcome: "handled" | "stale" | "not-found" }>;

/** What a press needs besides its target and its button. */
export interface PressContext {
    input: Record<string, unknown>;
    actor: CoreChannelActor;
    channelId: string;
    nowMs: number;
    /** The generation that the view shows of an ID at `nowMs`, or `null`. */
    find(id: string): TriliumNotification | null;
}

const handlers = new Map<string, BackendActionHandler>();

/** Registers the backend handler of the notifications that name it, in place of an earlier one. */
export function registerActionHandler(name: string, handler: BackendActionHandler) {
    handlers.set(name, handler);
}

/**
 * The actions of a notification with a backend handler, none without one. The handler can still
 * refuse one, as that of reminders refuses `mark`.
 */
export function getBackendActions(notification: ShownNotification): NotificationAction[] {
    return findHandler(notification) ? notification.actions ?? [] : [];
}

/**
 * Runs a press through a backend port. A click opens nothing on a backend. A button needs the
 * generation that the view shows and the action at its place, then the handler that the
 * notification names runs, and what it throws reaches the caller.
 */
export function invokeBackendAction(
    target: ShownNotification | NotificationRef,
    action: ActionRef | null,
    context: PressContext
): ActionOutcome {
    if (action === null) {
        return { outcome: "no-handler" };
    }
    const pressed = checkPress(context.find(target.id) ?? undefined, target, action);
    if ("outcome" in pressed) {
        return pressed;
    }

    const { notification, action: pressedAction } = pressed;
    const handler = findHandler(notification);
    if (!handler || pressedAction === null || notification.type === "transient") {
        return { outcome: "no-handler" };
    }
    return handler({
        notification,
        action: pressedAction,
        index: action.index,
        input: context.input,
        actor: context.actor,
        channelId: context.channelId,
        nowMs: context.nowMs
    });
}

/** The backend handler that the notification names, where the `trilium:` rule lets it run. */
function findHandler(notification: ShownNotification) {
    const { handler } = notification;
    return handler && canRunHandler(notification) ? handlers.get(handler) : undefined;
}
