/**
 * @module
 *
 * Hooks over the notification store. A component that calls one renders again when the store
 * changes, since it reads the store's signals while it renders.
 */
import notificationStore from "../../../services/notifications";

/** The notifications of the view, newest first, with the counts of the last load. */
export function useNotifications() {
    return {
        notifications: notificationStore.notifications.value,
        counts: notificationStore.counts.value,
        isLoaded: notificationStore.isLoaded.value
    };
}

/** What the bell shows: the number of pending notifications, and of unread ones. */
export function useNotificationCount() {
    return {
        pending: notificationStore.pendingCount.value,
        unread: notificationStore.unreadCount.value
    };
}

/**
 * What the bell passes to its icon: the highest progress of the notifications, or -1 when none
 * has one, and whether one has an indeterminate progress.
 */
export function useNotificationProgress() {
    return {
        progress: notificationStore.progress.value,
        hasIndeterminateProgress: notificationStore.hasIndeterminateProgress.value
    };
}

/** Counts the shakes of the bell in this tab. The bell icon shakes each time the count grows. */
export function useBellShakes() {
    return notificationStore.bellShakes.value;
}

/** The transient notifications of the backend and of this window, oldest first. */
export function useTransientNotifications() {
    return notificationStore.transients.value;
}

/** The handler registered under a name, which a startup script can register at any time. */
export function useNotificationActionHandler(name: string | undefined) {
    const handlers = notificationStore.actionHandlers.value;
    return name === undefined ? undefined : handlers.get(name);
}
