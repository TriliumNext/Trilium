/**
 * @module
 *
 * One system notification: the `electron.Notification` object that shows a presentation, the wait
 * for its `show` event, and the rules of an object in flight. No other module creates an
 * `electron.Notification`.
 */
import type { SystemNotificationFailure } from "@triliumnext/commons";
import electron, { type NotificationConstructorOptions } from "electron";

/** What a system notification reports to its owner. Nothing is reported after `close()`. */
export interface NativeNotificationEvents {
    /** The system showed it, and no `failed` event came within {@link FAILED_GRACE_MS}. */
    onShown(): void;
    /** The system did not show it. */
    onFailed(failure: SystemNotificationFailure): void;
    onClick(): void;
    /** A button was pressed. `position` is its place among the buttons of the notification. */
    onAction(position: number): void;
    /** The system closed it. `isByUser` is true only where the system says so: on Windows. */
    onClose(isByUser: boolean): void;
}

/** The longest wait for the `show` or the `failed` event after `show()`. */
export const SHOW_DEADLINE_MS = 3000;
/** Windows emits `failed` a few milliseconds after `show` for a toast that its settings refuse. */
export const FAILED_GRACE_MS = 1000;
/** A notification closed in flight waits this long at most for its `show` or `failed` event. */
export const IN_FLIGHT_HOLD_MS = 10 * 60 * 1000;

/** The notifications closed in flight, until their event: Electron holds its objects weakly. */
const heldInFlight = new Set<NativeNotification>();

/**
 * `in-flight`: `show()` was called, and neither `show` nor `failed` came. `revoked`: closed in
 * flight. `grace`: `show` came, and a `failed` event can still follow.
 */
type State = "new" | "in-flight" | "revoked" | "grace" | "shown" | "closed";

export class NativeNotification {

    private state: State = "new";
    private notification: electron.Notification | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;

    constructor(
        private readonly options: NotificationConstructorOptions,
        private readonly events: NativeNotificationEvents
    ) {}

    /** The ID of the system notification: the tag of a toast on Windows. */
    get nativeId() {
        return String(this.options.id);
    }

    /**
     * Shows the notification. An error of Electron, a `failed` event, or no event within
     * {@link SHOW_DEADLINE_MS} fails it. Events can come before `show()` returns.
     */
    show() {
        if (this.state !== "new") {
            return;
        }

        this.state = "in-flight";
        this.timer = setTimeout(() => this.onDeadline(), SHOW_DEADLINE_MS);
        try {
            const notification = new electron.Notification(this.options);
            this.notification = notification;
            notification.on("show", () => this.onShow());
            notification.on("failed", () => this.onFailed());
            notification.on("click", () => this.onClick());
            notification.on("action", ({ actionIndex }) => this.onAction(actionIndex));
            notification.on("close", ({ reason }) => this.onClose(reason === "userCanceled"));
            notification.show();
        } catch {
            if (this.state === "in-flight") {
                this.fail("error");
            }
        }
    }

    /**
     * Closes the notification. One in flight is revoked instead: it closes at its `show` event,
     * because a close before that event can leave it on screen.
     */
    close() {
        if (this.state === "in-flight") {
            this.revoke();
        } else if (this.state === "grace" || this.state === "shown") {
            this.notification?.close();
            this.end();
        } else if (this.state === "new") {
            this.end();
        }
    }

    private onShow() {
        if (this.state === "revoked") {
            this.notification?.close();
            this.end();
        } else if (this.state === "in-flight") {
            this.state = "grace";
            clearTimeout(this.timer);
            this.timer = setTimeout(() => this.markShown(), FAILED_GRACE_MS);
        }
    }

    private onFailed() {
        if (this.state === "revoked") {
            this.end();
        } else if (this.state === "in-flight" || this.state === "grace") {
            this.fail("refused");
        }
    }

    private onClick() {
        if (this.markShown()) {
            // Electron destroys a notification once it is clicked.
            this.end();
            this.events.onClick();
        }
    }

    /** The system closes a notification once a button is pressed. A repeated event does nothing. */
    private onAction(position: number) {
        if (this.markShown()) {
            this.end();
            this.events.onAction(position);
        }
    }

    private onClose(isByUser: boolean) {
        if (this.markShown()) {
            this.events.onClose(isByUser);
        }
    }

    /** At the end of the deadline, the notification counts as failed, and is revoked. */
    private onDeadline() {
        this.revoke();
        this.events.onFailed("no-answer");
    }

    /**
     * Ends the wait of a notification that the system showed, which a click or a close also
     * proves.
     *
     * @returns whether the notification is shown, and its owner did not close it meanwhile.
     */
    private markShown() {
        if (this.state === "in-flight" || this.state === "grace") {
            clearTimeout(this.timer);
            this.state = "shown";
            this.events.onShown();
        }
        return this.state === "shown";
    }

    private revoke() {
        clearTimeout(this.timer);
        this.state = "revoked";
        heldInFlight.add(this);
        this.timer = setTimeout(() => {
            this.notification?.close();
            this.end();
        }, IN_FLIGHT_HOLD_MS);
    }

    private fail(failure: SystemNotificationFailure) {
        this.end();
        this.events.onFailed(failure);
    }

    private end() {
        clearTimeout(this.timer);
        this.state = "closed";
        heldInFlight.delete(this);
    }

}
