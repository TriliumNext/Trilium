/**
 * @module
 *
 * The toasts and the sound of the channel `trilium:panel`: the toast of a notification, the toast
 * of the summary of the reminders that wait, and the ring of the bell. While sound alerts are on,
 * the one tab of this browser profile that claims the alert rings the bell: it plays the sound,
 * unless the device is silent, and shakes the bell icon. Loaded at the first alert, or with the
 * notification panel.
 */
import type {
    NotificationAlert, NotificationFeedChange, TriliumNotification
} from "@triliumnext/commons";
import { getCategoryIcon } from "@triliumnext/commons/src/lib/notifications.js";

import {
    getPanelPort, pressNotification, shakeBell
} from "../widgets/notifications/panel_channel.js";
import { t } from "./i18n.js";
import {
    markBidiControls, type NotificationDescription, withPrivateTextHint
} from "./notification_display.js";
import { defaultSoundUrl, getAlertSoundUrl } from "./notification_sound.js";
import options from "./options.js";
import toastService from "./toast.js";

/** How long a tab waits before it claims an alert, by its state: a focused tab claims first. */
const CLAIM_WAIT_MS: Record<TabState, number> = { focused: 0, visible: 150, hidden: 300 };
/** A random part of the wait, so that two tabs in the same state rarely claim at once. */
const CLAIM_JITTER_MS = 40;
/** A claim is kept as long as the backend alerts for a generation. */
const CLAIM_MEMORY_MS = 10 * 60 * 1000;
const MEDIUM_TOAST_TIMEOUT_MS = 10_000;
/** The toasts of notifications shown at once; a new one closes the oldest. */
const TOAST_LIMIT = 3;
/** The bell rings at most once in this time, for alerts that come together. */
const RING_INTERVAL_MS = 2000;
/** The toast of the reminder summary, which a later summary replaces. */
const SUMMARY_TOAST_ID = "reminder-summary";

export type TabState = "focused" | "visible" | "hidden";

/** What the claims need of a `BroadcastChannel`. */
export interface ClaimChannel {
    postMessage(message: unknown): void;
    addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
}

/** What the panel does with an alert, as it claimed it. */
export interface PanelPresentation {
    /** Whether the panel shows the toast. */
    isShown: boolean;
    /** Whether the panel rings the bell: the sound, unless the device is silent, and the shake. */
    isRung: boolean;
}

/** Shows the toast of an alert and rings the bell, as the panel claimed. */
export async function presentPanelAlert(
    alert: NotificationAlert,
    { isShown, isRung }: PanelPresentation
) {
    if (isShown) {
        if (alert.kind === "notification") {
            await showToast(alert.notification);
        } else {
            toastService.showPersistent({
                id: SUMMARY_TOAST_ID,
                icon: getCategoryIcon("reminder"),
                message: t("notifications.reminder-summary", { count: alert.count })
            });
        }
    }
    if (isRung) {
        await ring(alert.key);
    }
}

/** Draws a toast again when its notification changed, and closes it once it is read or gone. */
export function followFeed(change: NotificationFeedChange) {
    for (const entry of change.notifications) {
        if (entry.kind === "added" || !shownToasts.has(entry.previous.notificationId)) {
            continue;
        }
        if (entry.kind === "updated" && entry.current.state !== "read") {
            void redrawToast(entry.current);
        } else {
            toastService.closePersistent(toastIdOf(entry.previous.notificationId));
        }
    }
}

/**
 * Shares out the alerts among the tabs of a browser profile. Each tab waits by its state, then
 * claims the alert unless another tab has claimed it. The claim is a best effort: two tabs that
 * claim at the same moment both play the sound.
 */
export class AlertClaims {

    private readonly claimed = new Map<string, number>();

    constructor(
        private readonly channel: ClaimChannel | null,
        private readonly getState: () => TabState = getTabState
    ) {
        channel?.addEventListener("message", ({ data }) => {
            if (isClaimMessage(data)) {
                this.claimed.set(data.notificationId, Date.now());
            }
        });
    }

    /** Resolves to whether this tab claimed the alert of the notification. */
    async claim(notificationId: string) {
        const state = this.getState();
        const jitterMs = state === "focused" ? 0 : Math.random() * CLAIM_JITTER_MS;
        await new Promise((resolve) => setTimeout(resolve, CLAIM_WAIT_MS[state] + jitterMs));

        const nowMs = Date.now();
        for (const [ claimedId, timeMs ] of this.claimed) {
            if (nowMs - timeMs > CLAIM_MEMORY_MS) {
                this.claimed.delete(claimedId);
            }
        }
        if (this.claimed.has(notificationId)) {
            return false;
        }

        this.claimed.set(notificationId, nowMs);
        this.channel?.postMessage({ type: "claim", notificationId });
        return true;
    }

}

let claims: AlertClaims | null = null;
/** The object of each notification that its toast shows, by `notificationId`, oldest first. */
const shownToasts = new Map<string, TriliumNotification>();
let audio: HTMLAudioElement | null = null;
/** The URL that `audio` plays, as it was set: `src` reads back as an absolute URL. */
let audioUrl = defaultSoundUrl;
let lastRingMs = -Infinity;

unlockSoundOnFirstGesture();

/**
 * Shows the toast of a notification. `describe()` loads the note of the notification, so the
 * generation is read from the feed again before the toast shows, and nothing shows once the
 * generation left the feed or is no longer pending.
 */
async function showToast(notification: TriliumNotification) {
    let current = findPending(notification.notificationId);
    while (current) {
        const description = await getPanelPort().describe(current);
        const again = findPending(notification.notificationId);
        if (again === current) {
            renderToast(current, description);
            const excess = Math.max(0, shownToasts.size - TOAST_LIMIT);
            for (const oldest of [ ...shownToasts.keys() ].slice(0, excess)) {
                toastService.closePersistent(toastIdOf(oldest));
            }
            return;
        }
        current = again;
    }
}

/** Draws a shown toast again, unless the notification changed once more or the toast closed. */
async function redrawToast(notification: TriliumNotification) {
    const description = await getPanelPort().describe(notification);
    const current = getPanelPort().getFeed().notifications
        .find(({ notificationId }) => notificationId === notification.notificationId);
    if (current === notification && shownToasts.has(notification.notificationId)) {
        renderToast(notification, description);
    }
}

/** Shows the toast of a notification, or updates the one shown. */
function renderToast(notification: TriliumNotification, description: NotificationDescription) {
    const { notificationId } = notification;
    const text = withPrivateTextHint(description.description, description.isPrivateTextHidden);

    shownToasts.set(notificationId, notification);
    toastService.showPersistent({
        id: toastIdOf(notificationId),
        icon: description.icon,
        title: text ? markBidiControls(description.title) : undefined,
        message: markBidiControls(text ?? description.title),
        timeout: notification.attentionLevel === "high" ? undefined : MEDIUM_TOAST_TIMEOUT_MS,
        onClick: description.isClickable ? ({ dismissToast }) => {
            dismissToast();
            void pressNotification(notification, null);
        } : undefined,
        buttons: description.actions.length > 0
            ? description.actions.map(({ ref, caption }) => ({
                text: markBidiControls(caption),
                onClick: ({ dismissToast }) => {
                    dismissToast();
                    void pressNotification(notification, ref);
                }
            }))
            : undefined,
        onDismiss: () => void getPanelPort().setState([ notification ], "seen"),
        onRemove: () => shownToasts.delete(notificationId)
    });
}

/** The pending generation that the feed of the panel shows under this key. */
function findPending(notificationId: string) {
    return getPanelPort().getFeed().notifications.find((notification) =>
        notification.notificationId === notificationId && notification.state === "pending");
}

/** Rings the bell while sound alerts are on, in the one tab that claims `key`. */
async function ring(key: string) {
    if (!options.is("notificationSoundEnabled")) {
        return;
    }
    claims ??= new AlertClaims(openClaimChannel());
    if (await claims.claim(key)) {
        await ringBell();
    }
}

/** Plays the sound unless the device is silent now, and shakes the bell as the sound starts. */
async function ringBell() {
    const nowMs = Date.now();
    if (nowMs - lastRingMs < RING_INTERVAL_MS) {
        return;
    }

    lastRingMs = nowMs;
    if (!getPanelPort().getFeed().isSilent) {
        await playSound();
    }
    shakeBell();
}

/** Plays the custom sound, or the default one where the custom one is not set or does not play. */
export async function playSound() {
    const url = await getAlertSoundUrl().catch(() => defaultSoundUrl);
    try {
        await play(url);
    } catch (e) {
        // A browser refuses to play before the first pointer or key event of the tab, whatever
        // the sound.
        if (url !== defaultSoundUrl && (e as Error | null)?.name !== "NotAllowedError") {
            await play(defaultSoundUrl).catch(() => {});
        }
    }
}

/** Plays `url` from its start on the one audio element, which keeps a sound once it has loaded. */
function play(url: string) {
    const sound = getAudio();
    if (audioUrl !== url) {
        audioUrl = url;
        sound.src = url;
    }
    sound.currentTime = 0;
    return sound.play();
}

function getAudio() {
    audio ??= new Audio(audioUrl);
    return audio;
}

/**
 * Calls `load()` in the first pointer or key event: Safari plays a sound only after one. `load()`
 * stops a sound that plays, and such a sound needs no unlock.
 */
function unlockSoundOnFirstGesture() {
    const unlock = () => {
        document.removeEventListener("pointerdown", unlock, true);
        document.removeEventListener("keydown", unlock, true);
        const sound = getAudio();
        if (sound.paused) {
            sound.load();
        }
    };
    document.addEventListener("pointerdown", unlock, true);
    document.addEventListener("keydown", unlock, true);
}

/** The channel of the tabs of this database. Two databases behind one origin get two channels. */
function openClaimChannel(): ClaimChannel | null {
    const { documentIdHash } = window.glob;
    if (typeof BroadcastChannel !== "function" || !documentIdHash) {
        return null;
    }
    return new BroadcastChannel(`trilium-notification-alerts-${documentIdHash}`);
}

function getTabState(): TabState {
    if (document.hasFocus()) {
        return "focused";
    }
    return document.visibilityState === "visible" ? "visible" : "hidden";
}

function isClaimMessage(data: unknown): data is { type: "claim"; notificationId: string } {
    const message = data as { type?: unknown; notificationId?: unknown } | null;
    return message?.type === "claim" && typeof message.notificationId === "string";
}

function toastIdOf(notificationId: string) {
    return `notification-${notificationId}`;
}
