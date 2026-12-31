/**
 * @module
 *
 * The bell, the panel, the card, the toasts and the sound of this window, as the core channel
 * `trilium:panel`. The module registers the channel when it loads, which the hooks of the bell
 * cause at the first render. It keeps the feed of its port in a signal, and one computed signal for
 * each value of the bell, so that the bell draws again only when its value changes.
 */
import { computed, signal } from "@preact/signals";
import type { ActionOutcome, NotificationFeed } from "@triliumnext/commons";

import { t } from "../../services/i18n";
import {
    type FrontendNotificationChannel, type FrontendNotificationPort, registerCoreChannel
} from "../../services/notification_core_channels";
import protectedSessionHolder from "../../services/protected_session_holder";
import toastService from "../../services/toast";

export const PANEL_CHANNEL_ID = "trilium:panel";

const EMPTY_FEED: NotificationFeed = Object.freeze({
    notifications: Object.freeze([]),
    transients: Object.freeze([]),
    pendingCount: 0,
    unreadCount: 0,
    progress: -1,
    hasIndeterminateProgress: false,
    isComplete: false,
    limits: Object.freeze({ isFull: false, dailyBudgetReached: Object.freeze([]) }),
    isSilent: false
});

/** The feed of the port, which the bell and the panel read. */
export const panelFeed = signal<NotificationFeed>(EMPTY_FEED);
/** Grows each time a handler is registered, so that a card shows its buttons again. */
export const handlersVersion = signal(0);
/** Whether a protected session was open when the feed came, on which the text of a card depends. */
export const isSessionOpen = signal(false);
/** Counts the shakes of the bell in this tab. The bell icon shakes each time it grows. */
export const bellShakes = signal(0);
export const pendingCount = computed(() => panelFeed.value.pendingCount);
export const unreadCount = computed(() => panelFeed.value.unreadCount);
export const progress = computed(() => panelFeed.value.progress);
export const hasIndeterminateProgress = computed(() => panelFeed.value.hasIndeterminateProgress);
export const isSilent = computed(() => panelFeed.value.isSilent);

let port: FrontendNotificationPort | null = null;
/** The module of the toasts once it loaded. It follows the feed to update and close toasts. */
let alerts: typeof import("../../services/notification_alerts") | null = null;

const panelChannel: FrontendNotificationChannel = {
    id: PANEL_CHANNEL_ID,
    actor: "user",
    text: "session",
    alertRank: 0,
    connect(givenPort) {
        port = givenPort;
        takeFeed(givenPort.getFeed());
        return givenPort.subscribe((change) => {
            takeFeed(change.feed);
            if (change.areHandlersChanged) {
                handlersVersion.value++;
            }
            alerts?.followFeed(change);
        });
    },
    presentAlert(alert, offer) {
        // The toast and the ring are for what no earlier channel claimed. On a silent device the
        // ring plays no sound, but it still shakes the bell.
        const isShown = !alert.isSilent && !offer.earlier.isShown;
        const isRung = alert.isSoundOn && !offer.earlier.isSounded;
        if (!offer.claim({ isShown, isSounded: isRung && !alert.isSilent })) {
            return;
        }
        return loadAlerts().then((module) => module.presentPanelAlert(alert, { isShown, isRung }));
    }
};

registerCoreChannel(panelChannel);

/** The port of the panel. */
export function getPanelPort(): FrontendNotificationPort {
    if (!port) {
        throw new Error("The notification panel has no port.");
    }
    return port;
}

/**
 * Runs a press of a card or a toast through the port, with the arguments of `invoke()`, and shows
 * an error toast when it failed.
 *
 * @returns the outcome of the press.
 */
export async function pressNotification(
    ...press: Parameters<FrontendNotificationPort["invoke"]>
): Promise<ActionOutcome> {
    const outcome = await getPanelPort().invoke(...press);
    if (outcome.outcome === "failed") {
        toastService.showError(t("notifications.handler-failed"));
    }
    return outcome;
}

/** Shakes the bell icon of this tab once. */
export function shakeBell() {
    bellShakes.value++;
}

function takeFeed(feed: NotificationFeed) {
    panelFeed.value = feed;
    isSessionOpen.value = protectedSessionHolder.isProtectedSessionAvailable();
}

async function loadAlerts() {
    alerts ??= await import("../../services/notification_alerts");
    return alerts;
}
