/**
 * @module
 *
 * The part of the system notifications of the desktop application that runs in this window, as
 * the core channel `trilium:desktop-companion`. It tells the main process which handlers this
 * window has, and runs the presses that the main process passes to this window, as a press on the
 * card in the panel runs. Loaded at the start of a window of the desktop application.
 */
import type {
    ActionOutcome, ActionRef, ElectronNotificationsApi, NotificationRef, RelayedPress
} from "@triliumnext/commons";

import { t } from "./i18n.js";
import {
    type FrontendNotificationPort, registerCoreChannel
} from "./notification_core_channels.js";
import toastService from "./toast.js";

export const COMPANION_CHANNEL_ID = "trilium:desktop-companion";
/** A button whose handler is not registered waits this long for it, and then runs once more. */
export const HANDLER_WAIT_MS = 10_000;
/** The main process takes at most this many handler names from a window. */
const MAX_HANDLER_NAMES = 50;

/** Registers the companion of this window, in the desktop application only. */
export function startDesktopNotifications() {
    const api = window.electronApi?.notifications;
    if (!api) {
        return;
    }

    registerCoreChannel({
        id: COMPANION_CHANNEL_ID,
        actor: "user",
        text: "public",
        connect(port) {
            const removePressListener = api.onPress((press) => void runPress(api, port, press));
            const unsubscribe = port.subscribe(({ areHandlersChanged }) => {
                if (areHandlersChanged) {
                    reportState(api, port);
                }
            });
            reportState(api, port);
            return () => {
                removePressListener();
                unsubscribe();
            };
        }
    });
}

function reportState(api: ElectronNotificationsApi, port: FrontendNotificationPort) {
    api.reportState({ handlers: port.getHandlerNames().slice(0, MAX_HANDLER_NAMES) });
}

/**
 * Runs a press that the main process passed to this window, and reports its outcome. A button
 * whose handler is missing, as after a cold start, waits for the handler and runs once more.
 */
async function runPress(
    api: ElectronNotificationsApi,
    port: FrontendNotificationPort,
    { pressId, id, raisedAt, action }: RelayedPress
) {
    const ref = { id, raisedAt };
    let outcome = await invoke(port, ref, action);
    if (outcome.outcome === "no-handler" && action && await waitForHandler(port, id)) {
        outcome = await invoke(port, ref, action);
    }
    if (outcome.outcome === "failed") {
        toastService.showError(t("notifications.handler-failed"));
    }
    api.reportPressResult(pressId, outcome.outcome);
}

async function invoke(
    port: FrontendNotificationPort,
    ref: NotificationRef,
    action: ActionRef | null
): Promise<ActionOutcome> {
    try {
        return await port.invoke(ref, action);
    } catch (e) {
        console.error("A press of a system notification failed.", e);
        return { outcome: "failed", code: "internal" };
    }
}

/**
 * Resolves to true once a handler of this window runs the presses of the notification, and to
 * false after {@link HANDLER_WAIT_MS}.
 */
function waitForHandler(port: FrontendNotificationPort, id: string) {
    const hasHandler = () => {
        const notification = port.getFeed().notifications.find((shown) => shown.id === id);
        return !!notification && port.hasHandler(notification);
    };
    return new Promise<boolean>((resolve) => {
        const unsubscribe = port.subscribe(() => {
            if (hasHandler()) {
                end(true);
            }
        });
        const timer = setTimeout(() => end(false), HANDLER_WAIT_MS);
        const end = (isRegistered: boolean) => {
            clearTimeout(timer);
            unsubscribe();
            resolve(isRegistered);
        };
        if (hasHandler()) {
            end(true);
        }
    });
}
