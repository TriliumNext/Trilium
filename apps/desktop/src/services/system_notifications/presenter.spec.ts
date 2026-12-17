import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (...args: unknown[]) => void;

const h = vi.hoisted(() => ({
    instances: [] as {
        options: unknown;
        show: ReturnType<typeof vi.fn>;
        close: ReturnType<typeof vi.fn>;
        emit(event: string, ...args: unknown[]): void;
    }[],
    isConstructorThrowing: false,
    isShowThrowing: false,
    /** Events that `show()` emits before it returns, as on Linux. */
    eventsAtShow: [] as string[]
}));

vi.mock("electron", () => {
    class FakeNotification {

        private readonly listeners = new Map<string, Listener[]>();
        readonly close = vi.fn();
        readonly show = vi.fn(() => {
            for (const event of h.eventsAtShow) {
                this.emit(event);
            }
            if (h.isShowThrowing) {
                throw new Error("show");
            }
        });

        constructor(readonly options: unknown) {
            if (h.isConstructorThrowing) {
                throw new Error("not ready");
            }
            h.instances.push(this);
        }

        on(event: string, listener: Listener) {
            this.listeners.set(event, [ ...this.listeners.get(event) ?? [], listener ]);
            return this;
        }

        emit(event: string, ...args: unknown[]) {
            for (const listener of this.listeners.get(event) ?? []) {
                listener(...args);
            }
        }

    }
    return { default: { Notification: FakeNotification } };
});

import {
    FAILED_GRACE_MS, IN_FLIGHT_HOLD_MS, NativeNotification, type NativeNotificationEvents,
    SHOW_DEADLINE_MS
} from "./presenter.js";

function create(events: Partial<NativeNotificationEvents> = {}) {
    const calls: string[] = [];
    const notification = new NativeNotification({ id: "n.1", title: "T" }, {
        onShown: vi.fn(() => calls.push("shown")),
        onFailed: vi.fn((failure) => calls.push(`failed:${failure}`)),
        onClick: vi.fn(() => calls.push("click")),
        onAction: vi.fn((position) => calls.push(`action:${position}`)),
        onClose: vi.fn((isByUser) => calls.push(`close:${isByUser}`)),
        ...events
    });
    return { notification, calls };
}

function native() {
    const instance = h.instances.at(-1);
    if (!instance) {
        throw new Error("No electron.Notification was created");
    }
    return instance;
}

describe("NativeNotification", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        h.instances = [];
        h.isConstructorThrowing = false;
        h.isShowThrowing = false;
        h.eventsAtShow = [];
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("reports a display once no failed event came within the grace", () => {
        const { notification, calls } = create();
        notification.show();
        expect(native().options).toEqual({ id: "n.1", title: "T" });
        expect(native().show).toHaveBeenCalledTimes(1);

        native().emit("show");
        vi.advanceTimersByTime(FAILED_GRACE_MS - 1);
        expect(calls).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(calls).toEqual([ "shown" ]);

        notification.show();
        native().emit("show");
        vi.advanceTimersByTime(FAILED_GRACE_MS);
        expect(h.instances).toHaveLength(1);
        expect(calls).toEqual([ "shown" ]);
    });

    it("fails at a failed event after show, as Windows refuses a toast", () => {
        const { notification, calls } = create();
        notification.show();
        native().emit("show");
        vi.advanceTimersByTime(5);
        native().emit("failed", {}, "Settings prevent the notification from being delivered");
        vi.advanceTimersByTime(FAILED_GRACE_MS);
        expect(calls).toEqual([ "failed:refused" ]);

        const second = create();
        second.notification.show();
        native().emit("failed", {}, "error");
        native().emit("show");
        vi.advanceTimersByTime(SHOW_DEADLINE_MS);
        expect(second.calls).toEqual([ "failed:refused" ]);
    });

    it("fails with an error when Electron throws", () => {
        h.isConstructorThrowing = true;
        const first = create();
        first.notification.show();
        expect(first.calls).toEqual([ "failed:error" ]);

        h.isConstructorThrowing = false;
        h.isShowThrowing = true;
        const second = create();
        second.notification.show();
        expect(second.calls).toEqual([ "failed:error" ]);
        vi.advanceTimersByTime(SHOW_DEADLINE_MS);
        expect(second.calls).toEqual([ "failed:error" ]);
    });

    it("takes the events that show() emits before it returns", () => {
        h.eventsAtShow = [ "show" ];
        const shown = create();
        shown.notification.show();
        vi.advanceTimersByTime(FAILED_GRACE_MS);
        expect(shown.calls).toEqual([ "shown" ]);

        h.eventsAtShow = [ "failed" ];
        const failed = create();
        failed.notification.show();
        expect(failed.calls).toEqual([ "failed:refused" ]);

        h.isShowThrowing = true;
        const thrown = create();
        thrown.notification.show();
        expect(thrown.calls).toEqual([ "failed:refused" ]);
    });

    it("fails without an answer, then closes a late show and drops a late failure", () => {
        const { notification, calls } = create();
        notification.show();
        vi.advanceTimersByTime(SHOW_DEADLINE_MS - 1);
        expect(calls).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(calls).toEqual([ "failed:no-answer" ]);

        native().emit("show");
        expect(native().close).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(IN_FLIGHT_HOLD_MS);
        expect(native().close).toHaveBeenCalledTimes(1);
        expect(calls).toEqual([ "failed:no-answer" ]);

        const second = create();
        second.notification.show();
        vi.advanceTimersByTime(SHOW_DEADLINE_MS);
        native().emit("failed");
        vi.advanceTimersByTime(IN_FLIGHT_HOLD_MS);
        expect(native().close).not.toHaveBeenCalled();
        expect(second.calls).toEqual([ "failed:no-answer" ]);
    });

    it("closes a notification in flight only at its show event, or after the hold", () => {
        const { notification, calls } = create();
        notification.show();
        notification.close();
        notification.close();
        expect(native().close).not.toHaveBeenCalled();
        vi.advanceTimersByTime(SHOW_DEADLINE_MS);
        native().emit("show");
        expect(native().close).toHaveBeenCalledTimes(1);
        native().emit("click");
        native().emit("close", { reason: "userCanceled" });
        vi.advanceTimersByTime(IN_FLIGHT_HOLD_MS);
        expect(calls).toEqual([]);

        const silent = create();
        silent.notification.show();
        silent.notification.close();
        vi.advanceTimersByTime(IN_FLIGHT_HOLD_MS - 1);
        expect(native().close).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(native().close).toHaveBeenCalledTimes(1);
        expect(silent.calls).toEqual([]);

        const failed = create();
        failed.notification.show();
        failed.notification.close();
        native().emit("failed");
        vi.advanceTimersByTime(IN_FLIGHT_HOLD_MS);
        expect(native().close).not.toHaveBeenCalled();
        expect(failed.calls).toEqual([]);
    });

    it("closes a shown notification at once, during the grace or after it", () => {
        const grace = create();
        grace.notification.show();
        native().emit("show");
        grace.notification.close();
        expect(native().close).toHaveBeenCalledTimes(1);
        vi.advanceTimersByTime(FAILED_GRACE_MS);
        native().emit("failed");
        expect(grace.calls).toEqual([]);

        const shown = create();
        shown.notification.show();
        native().emit("show");
        vi.advanceTimersByTime(FAILED_GRACE_MS);
        shown.notification.close();
        shown.notification.close();
        expect(native().close).toHaveBeenCalledTimes(1);
        expect(shown.calls).toEqual([ "shown" ]);

        const unshown = create();
        unshown.notification.close();
        unshown.notification.show();
        expect(h.instances).toHaveLength(2);
        expect(unshown.calls).toEqual([]);
    });

    it("reports a click, which also proves the display, and nothing after it", () => {
        const { notification, calls } = create();
        notification.show();
        native().emit("show");
        native().emit("click");
        expect(calls).toEqual([ "shown", "click" ]);
        notification.close();
        native().emit("close", { reason: "userCanceled" });
        expect(native().close).not.toHaveBeenCalled();
        expect(calls).toEqual([ "shown", "click" ]);

        const shown = create();
        shown.notification.show();
        native().emit("show");
        vi.advanceTimersByTime(FAILED_GRACE_MS);
        native().emit("click");
        expect(shown.calls).toEqual([ "shown", "click" ]);
    });

    it("reports the place of a pressed button once, which also proves the display", () => {
        const { notification, calls } = create();
        expect(notification.nativeId).toBe("n.1");
        notification.show();
        native().emit("action", { actionIndex: 1, selectionIndex: -1 }, 1);
        // Windows emits each press twice.
        native().emit("action", { actionIndex: 1, selectionIndex: -1 }, 1);
        native().emit("click");
        expect(calls).toEqual([ "shown", "action:1" ]);
        notification.close();
        expect(native().close).not.toHaveBeenCalled();
    });

    it("reports nothing more once the owner closes it as it shows", () => {
        let notification: NativeNotification | undefined;
        const onClick = vi.fn();
        const onAction = vi.fn();
        const onClose = vi.fn();
        const created = create({ onShown: () => notification?.close(), onClick, onAction,
            onClose });
        notification = created.notification;
        notification.show();
        native().emit("show");
        native().emit("click");
        expect(native().close).toHaveBeenCalledTimes(1);
        expect(onClick).not.toHaveBeenCalled();

        let pressed: NativeNotification | undefined;
        pressed = create({ onShown: () => pressed?.close(), onAction }).notification;
        pressed.show();
        native().emit("action", { actionIndex: 0 }, 0);
        expect(onAction).not.toHaveBeenCalled();

        let second: NativeNotification | undefined;
        second = create({ onShown: () => second?.close(), onClose }).notification;
        second.show();
        native().emit("show");
        native().emit("close", { reason: "timedOut" });
        expect(onClose).not.toHaveBeenCalled();
    });

    it("tells a close by the user from one by the system", () => {
        const { notification, calls } = create();
        notification.show();
        native().emit("show");
        native().emit("close", { reason: "timedOut" });
        native().emit("close", { reason: "userCanceled" });
        native().emit("close", {});
        expect(calls).toEqual([ "shown", "close:false", "close:true", "close:false" ]);

        notification.close();
        expect(native().close).toHaveBeenCalledTimes(1);
    });
});
