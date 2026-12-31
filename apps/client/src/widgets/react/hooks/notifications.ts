/**
 * @module
 *
 * Hooks over the channel `trilium:panel`. A component that calls one renders again when the feed
 * of the channel changes, since it reads the channel's signals while it renders.
 */
import {
    bellShakes, getPanelPort, handlersVersion, hasIndeterminateProgress, isSessionOpen, isSilent,
    panelFeed, pendingCount, progress, unreadCount
} from "../../notifications/panel_channel";

/**
 * The notifications of the view, newest first, the limits of the instance, and whether the feed
 * has the whole view.
 */
export function useNotifications() {
    const feed = panelFeed.value;
    return { notifications: feed.notifications, limits: feed.limits, isLoaded: feed.isComplete };
}

/** What the bell shows: the number of pending notifications, and of unread ones. */
export function useNotificationCount() {
    return { pending: pendingCount.value, unread: unreadCount.value };
}

/**
 * What the bell passes to its icon: the highest progress of the notifications, or -1 when none
 * has one, and whether one has an indeterminate progress.
 */
export function useNotificationProgress() {
    return { progress: progress.value, hasIndeterminateProgress: hasIndeterminateProgress.value };
}

/** Counts the shakes of the bell in this tab. The bell icon shakes each time the count grows. */
export function useBellShakes() {
    return bellShakes.value;
}

/** The transient notifications of the backend and of this window, oldest first. */
export function useTransientNotifications() {
    return panelFeed.value.transients;
}

/** The Silent switch of this device, and its setter. */
export function useNotificationSilent(): [ boolean, (isSilent: boolean) => void ] {
    return [ isSilent.value, (value) => getPanelPort().setSilent(value) ];
}

/**
 * The port of the panel. A component that calls it renders again when a handler is registered or a
 * protected session opens, so that its buttons and its text follow them.
 */
export function useNotificationPort() {
    void handlersVersion.value;
    void isSessionOpen.value;
    return getPanelPort();
}
