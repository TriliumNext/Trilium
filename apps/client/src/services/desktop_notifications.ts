/**
 * @module
 *
 * The part of the system notifications of the desktop application that runs in this window, as
 * the core channel `trilium:desktop-companion`. It tells the main process which handlers this
 * window has, and runs the presses that the main process passes to this window, as a press on the
 * card in the panel runs. Loaded at the start of a window of the desktop application.
 */
import type { ActionOutcome, ElectronNotificationsApi, RelayedPress } from "@triliumnext/commons";

import { t } from "./i18n.js";
import {
    type FrontendNotificationPort, registerCoreChannel
} from "./notification_core_channels.js";
import toastService from "./toast.js";

export const COMPANION_CHANNEL_ID = "trilium:desktop-companion";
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

/** Runs a press that the main process passed to this window, and reports its outcome. */
async function runPress(
    api: ElectronNotificationsApi,
    port: FrontendNotificationPort,
    { pressId, id, raisedAt, action }: RelayedPress
) {
    let outcome: ActionOutcome;
    try {
        outcome = await port.invoke({ id, raisedAt }, action);
    } catch (e) {
        console.error("A press of a system notification failed.", e);
        outcome = { outcome: "failed", code: "internal" };
    }
    if (outcome.outcome === "failed") {
        toastService.showError(t("notifications.handler-failed"));
    }
    api.reportPressResult(pressId, outcome.outcome);
}
