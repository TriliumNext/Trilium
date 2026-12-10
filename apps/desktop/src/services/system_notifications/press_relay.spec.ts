import type { BrowserWindow, WebContents } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const log = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));

vi.mock("@triliumnext/core", async (importOriginal) => ({
    ...await importOriginal<typeof import("@triliumnext/core")>(),
    getLog: () => log
}));

import { PRESS_CHANNEL, PRESS_TIMEOUT_MS, PressRelay, type RelayWindows } from "./press_relay.js";

type Listener = (...args: unknown[]) => void;

interface FakeWindow {
    window: BrowserWindow;
    webContents: WebContents;
    send: ReturnType<typeof vi.fn>;
    emit(event: string, ...args: unknown[]): void;
    destroy(): void;
    listenerCount(event: string): number;
}

let nextId = 1;

function fakeWindow(): FakeWindow {
    const listeners = new Map<string, Listener[]>();
    let isDestroyed = false;
    const send = vi.fn();
    const add = (event: string, listener: Listener) => {
        listeners.set(event, [ ...listeners.get(event) ?? [], listener ]);
    };
    const webContents = {
        id: nextId++,
        send,
        isDestroyed: () => isDestroyed,
        on: add,
        once: add
    } as unknown as WebContents;
    const window = { webContents, isDestroyed: () => isDestroyed } as unknown as BrowserWindow;
    return {
        window, webContents, send,
        emit: (event, ...args) => {
            for (const listener of listeners.get(event) ?? []) {
                listener(...args);
            }
        },
        destroy() {
            isDestroyed = true;
            this.emit("destroyed");
        },
        listenerCount: (event) => listeners.get(event)?.length ?? 0
    };
}

function fakeWindows() {
    const state = {
        focused: [] as FakeWindow[],
        main: null as FakeWindow | null,
        onCreate: () => {}
    };
    const windows: RelayWindows = {
        getAllWindows: () => state.focused.map(({ window }) => window),
        getMainWindow: () => state.main?.window ?? null,
        showAndFocusWindow: vi.fn(),
        createMainWindow: vi.fn(async () => state.onCreate())
    };
    return { state, windows };
}

const PRESS = { target: { id: "a", raisedAt: "2026-12-10 10:00:00.000Z" } };
const MESSAGE = { id: "a", raisedAt: "2026-12-10 10:00:00.000Z", action: null };

describe("PressRelay", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        log.info.mockClear();
        log.error.mockClear();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("sends a press to the last focused window whose companion listens", () => {
        const { state, windows } = fakeWindows();
        const [ first, second, third ] = [ fakeWindow(), fakeWindow(), fakeWindow() ];
        state.focused = [ first, second, third ];
        const relay = new PressRelay(windows);
        relay.report(first.webContents, first.window, []);
        relay.report(second.webContents, second.window, []);

        relay.relay(PRESS);
        expect(windows.showAndFocusWindow).toHaveBeenCalledExactlyOnceWith(second.window);
        expect(second.send).toHaveBeenCalledExactlyOnceWith(PRESS_CHANNEL,
            { pressId: "press-1", ...MESSAGE });
        expect(first.send).not.toHaveBeenCalled();
        expect(third.send).not.toHaveBeenCalled();
    });

    it("prefers a window that reported the handler of the notification", () => {
        const { state, windows } = fakeWindows();
        const [ withHandler, focused ] = [ fakeWindow(), fakeWindow() ];
        state.focused = [ withHandler, focused ];
        const relay = new PressRelay(windows);
        relay.report(withHandler.webContents, withHandler.window, [ "my-handler" ]);
        relay.report(focused.webContents, focused.window, [ "other" ]);

        relay.relay({ ...PRESS, handler: "my-handler" });
        expect(withHandler.send).toHaveBeenCalledTimes(1);
        relay.relay({ ...PRESS, handler: "unknown" });
        expect(focused.send).toHaveBeenCalledTimes(1);
    });

    it("focuses a window without a companion, and sends the press once one listens", () => {
        const { state, windows } = fakeWindows();
        const loading = fakeWindow();
        state.focused = [ loading ];
        const relay = new PressRelay(windows);

        relay.relay(PRESS);
        expect(windows.showAndFocusWindow).toHaveBeenCalledWith(loading.window);
        expect(loading.send).not.toHaveBeenCalled();
        relay.report(loading.webContents, loading.window, []);
        expect(loading.send).toHaveBeenCalledExactlyOnceWith(PRESS_CHANNEL,
            { pressId: "press-1", ...MESSAGE });
        relay.report(loading.webContents, loading.window, [ "my-handler" ]);
        expect(loading.send).toHaveBeenCalledTimes(1);
        expect(loading.listenerCount("did-start-navigation")).toBe(1);
    });

    it("finds the main window and the windows of companions that never had the focus", () => {
        const { state, windows } = fakeWindows();
        const main = fakeWindow();
        state.main = main;
        const relay = new PressRelay(windows);
        relay.relay(PRESS);
        expect(windows.showAndFocusWindow).toHaveBeenCalledWith(main.window);

        const other = fakeWindow();
        relay.report(other.webContents, other.window, []);
        expect(other.send).toHaveBeenCalledTimes(1);
        expect(main.send).not.toHaveBeenCalled();
    });

    it("opens one main window for the presses that find no window", async () => {
        const { state, windows } = fakeWindows();
        const relay = new PressRelay(windows);
        relay.relay(PRESS);
        relay.relay(PRESS);
        expect(windows.createMainWindow).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(0);

        const main = fakeWindow();
        state.main = main;
        relay.report(main.webContents, main.window, []);
        expect(main.send.mock.calls.map(([ , message ]) => message.pressId))
            .toEqual([ "press-1", "press-2" ]);

        state.main = null;
        relay.relay({ target: null });
        expect(windows.createMainWindow).toHaveBeenCalledTimes(1);
        relay.report(main.webContents, main.window, []);
        main.destroy();
        relay.relay({ target: null });
        expect(windows.createMainWindow).toHaveBeenCalledTimes(2);
    });

    it("logs a main window that does not open, and tries again at the next press", async () => {
        const { state, windows } = fakeWindows();
        state.onCreate = () => {
            throw new Error("no window");
        };
        const relay = new PressRelay(windows);
        relay.relay(PRESS);
        await vi.advanceTimersByTimeAsync(0);
        expect(log.error).toHaveBeenCalledWith(
            "System notifications: no window opened for a press.");
        relay.relay(PRESS);
        expect(windows.createMainWindow).toHaveBeenCalledTimes(2);
    });

    it("only focuses a window for a notification without a press", () => {
        const { state, windows } = fakeWindows();
        const window = fakeWindow();
        state.focused = [ window ];
        const relay = new PressRelay(windows);
        relay.report(window.webContents, window.window, []);
        relay.relay({ target: null });
        expect(windows.showAndFocusWindow).toHaveBeenCalledExactlyOnceWith(window.window);
        expect(window.send).not.toHaveBeenCalled();
    });

    it("ends a press when its window reports, and logs a failure", () => {
        const { state, windows } = fakeWindows();
        const [ first, second ] = [ fakeWindow(), fakeWindow() ];
        state.focused = [ first, second ];
        const relay = new PressRelay(windows);
        relay.report(first.webContents, first.window, []);
        relay.report(second.webContents, second.window, []);
        relay.relay(PRESS);
        relay.relay(PRESS);

        // A window that did not get the press cannot end it.
        relay.settle(first.webContents.id, "press-1", "handled");
        relay.settle(second.webContents.id, "press-2", "failed");
        relay.settle(second.webContents.id, "press-9", "failed");
        expect(log.info).toHaveBeenCalledExactlyOnceWith(
            "System notifications: a press failed in its window.");

        second.destroy();
        expect(first.send).toHaveBeenCalledExactlyOnceWith(PRESS_CHANNEL,
            { pressId: "press-1", ...MESSAGE });
        relay.settle(first.webContents.id, "press-1", "handled");
        vi.advanceTimersByTime(PRESS_TIMEOUT_MS);
        expect(log.info).toHaveBeenCalledTimes(1);
    });

    it("opens the main window for a notification without a press when no window exists", () => {
        const { windows } = fakeWindows();
        new PressRelay(windows).relay({ target: null });
        expect(windows.createMainWindow).toHaveBeenCalledTimes(1);
        expect(windows.showAndFocusWindow).not.toHaveBeenCalled();
    });

    it("passes a press on when its window closes, reloads or crashes first", () => {
        const { state, windows } = fakeWindows();
        const [ first, second ] = [ fakeWindow(), fakeWindow() ];
        state.focused = [ first, second ];
        const relay = new PressRelay(windows);
        relay.report(first.webContents, first.window, []);
        relay.report(second.webContents, second.window, []);
        relay.relay(PRESS);
        expect(second.send).toHaveBeenCalledTimes(1);
        first.emit("render-process-gone", {}, { reason: "crashed" });
        expect(second.send).toHaveBeenCalledTimes(1);
        relay.report(first.webContents, first.window, []);

        second.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
        second.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
        expect(first.send).not.toHaveBeenCalled();
        second.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
        expect(first.send).toHaveBeenCalledTimes(1);

        relay.report(second.webContents, second.window, []);
        first.emit("render-process-gone", {}, { reason: "crashed" });
        expect(second.send).toHaveBeenCalledTimes(2);

        state.focused = [ first ];
        relay.report(first.webContents, first.window, []);
        second.destroy();
        expect(first.send).toHaveBeenCalledTimes(2);
        relay.settle(first.webContents.id, "press-1", "opened");
        expect(log.info).not.toHaveBeenCalled();
    });

    it("drops a press that no window reported within the time limit", () => {
        const { state, windows } = fakeWindows();
        const window = fakeWindow();
        state.focused = [ window ];
        const relay = new PressRelay(windows);
        relay.relay(PRESS);
        vi.advanceTimersByTime(PRESS_TIMEOUT_MS);
        expect(log.info).toHaveBeenCalledExactlyOnceWith(
            "System notifications: a press ended without a window: timeout.");
        relay.report(window.webContents, window.window, []);
        expect(window.send).not.toHaveBeenCalled();
    });

    it("skips windows whose contents ended, and drops every press at the end", () => {
        const { state, windows } = fakeWindows();
        const [ ending, alive ] = [ fakeWindow(), fakeWindow() ];
        state.focused = [ alive, ending ];
        const relay = new PressRelay(windows);
        relay.report(ending.webContents, ending.window, []);
        relay.report(alive.webContents, alive.window, []);
        vi.spyOn(ending.webContents, "isDestroyed").mockReturnValue(true);
        relay.relay(PRESS);
        expect(alive.send).toHaveBeenCalledTimes(1);

        relay.dispose();
        vi.advanceTimersByTime(PRESS_TIMEOUT_MS);
        expect(log.info).not.toHaveBeenCalled();
    });
});
