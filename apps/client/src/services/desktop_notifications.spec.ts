import type { ElectronApi, ElectronNotificationsApi, RelayedPress } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ showError: vi.fn() }));

vi.mock("./notification_core_channels.js", () => import("../test/fake_notification_host.js"));
vi.mock("./toast.js", () => ({ default: toast }));
vi.mock("./i18n.js", () => ({ t: (key: string) => key }));

import { fakeHost, fakePort, getCoreChannels } from "../test/fake_notification_host.js";
import { COMPANION_CHANNEL_ID, startDesktopNotifications } from "./desktop_notifications.js";

const PRESS: RelayedPress = {
    pressId: "press-1", id: "a", raisedAt: "2026-12-10 10:00:00.000Z", action: null
};

/** The API of the main process, whose presses the spec sends. */
function fakeApi() {
    const listeners = new Set<(press: RelayedPress) => void>();
    const api = {
        reportState: vi.fn(),
        onPress: vi.fn((callback: (press: RelayedPress) => void) => {
            listeners.add(callback);
            return () => {
                listeners.delete(callback);
            };
        }),
        reportPressResult: vi.fn(),
        getStatus: vi.fn(),
        sendTest: vi.fn()
    } satisfies ElectronNotificationsApi;
    window.electronApi = { notifications: api } as unknown as ElectronApi;
    return {
        api,
        listeners,
        press(press: RelayedPress) {
            for (const listener of listeners) {
                listener(press);
            }
        }
    };
}

function companion() {
    const channel = getCoreChannels().find(({ id }) => id === COMPANION_CHANNEL_ID);
    if (!channel) {
        throw new Error("The companion is not registered");
    }
    return channel;
}

describe("desktop_notifications", () => {
    beforeEach(() => {
        fakeHost.reset();
        toast.showError.mockClear();
    });

    afterEach(() => {
        delete window.electronApi;
        vi.restoreAllMocks();
    });

    it("registers nothing outside the desktop application", () => {
        startDesktopNotifications();
        expect(getCoreChannels().some(({ id }) => id === COMPANION_CHANNEL_ID)).toBe(false);
    });

    it("listens to presses, then reports the handlers of the window at each change", () => {
        const { api } = fakeApi();
        fakeHost.registerHandler("trilium:reminders");
        startDesktopNotifications();
        expect(companion()).toMatchObject({ actor: "user", text: "public" });
        expect(api.reportState).toHaveBeenCalledExactlyOnceWith(
            { handlers: [ "trilium:reminders" ] });
        expect(api.onPress.mock.invocationCallOrder[0])
            .toBeLessThan(api.reportState.mock.invocationCallOrder[0]);

        fakeHost.setFeed({});
        expect(api.reportState).toHaveBeenCalledTimes(1);
        fakeHost.registerHandler("my-handler");
        expect(api.reportState).toHaveBeenLastCalledWith(
            { handlers: [ "trilium:reminders", "my-handler" ] });

        for (let index = 0; index < 60; index++) {
            fakeHost.registerHandler(`handler-${index}`);
        }
        expect(api.reportState.mock.lastCall?.[0].handlers).toHaveLength(50);
    });

    it("runs a press through its port, and reports the outcome", async () => {
        const { api, press } = fakeApi();
        startDesktopNotifications();
        fakePort.invoke.mockResolvedValueOnce({ outcome: "opened" });
        press(PRESS);
        await vi.waitFor(() => expect(api.reportPressResult).toHaveBeenCalled());
        expect(fakePort.invoke).toHaveBeenCalledExactlyOnceWith(
            { id: "a", raisedAt: "2026-12-10 10:00:00.000Z" }, null);
        expect(api.reportPressResult).toHaveBeenCalledExactlyOnceWith("press-1", "opened");
        expect(toast.showError).not.toHaveBeenCalled();
    });

    it("shows the error of a failed action, also when the press throws", async () => {
        const { api, press } = fakeApi();
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
        startDesktopNotifications();
        fakePort.invoke.mockResolvedValueOnce({ outcome: "failed", code: "handler-threw" });
        press(PRESS);
        await vi.waitFor(() => expect(api.reportPressResult).toHaveBeenCalledTimes(1));
        expect(api.reportPressResult).toHaveBeenLastCalledWith("press-1", "failed");

        fakePort.invoke.mockRejectedValueOnce(new Error("offline"));
        press({ ...PRESS, pressId: "press-2" });
        await vi.waitFor(() => expect(api.reportPressResult).toHaveBeenCalledTimes(2));
        expect(api.reportPressResult).toHaveBeenLastCalledWith("press-2", "failed");
        expect(consoleError).toHaveBeenCalledOnce();
        expect(toast.showError.mock.calls).toEqual([
            [ "notifications.handler-failed" ], [ "notifications.handler-failed" ]
        ]);
    });

    it("stops listening when the channel ends", () => {
        const { api, listeners } = fakeApi();
        startDesktopNotifications();
        const end = companion().connect(fakePort);
        expect(listeners.size).toBe(2);
        if (typeof end === "function") {
            end();
        }
        expect(listeners.size).toBe(1);
        api.reportState.mockClear();
        fakeHost.registerHandler("late");
        expect(api.reportState).toHaveBeenCalledTimes(1);
    });
});
