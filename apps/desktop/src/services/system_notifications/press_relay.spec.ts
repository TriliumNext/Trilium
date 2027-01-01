import type { TriliumNotification } from "@triliumnext/commons";
import type { BrowserWindow, WebContents } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const log = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));

vi.mock("@triliumnext/core", async (importOriginal) => ({
    ...await importOriginal<typeof import("@triliumnext/core")>(),
    getLog: () => log
}));

import {
    CLICK_HOLD_MS, PRESS_CHANNEL, PRESS_TIMEOUT_MS, PressGate, PressRelay, RELOAD_GRACE_MS,
    type RelayWindows, REPEAT_MS
} from "./press_relay.js";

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
const SNOOZE = { index: 0, id: "snooze", revision: "r1" };
const BUTTON = { ...PRESS, handler: "trilium:reminders", action: SNOOZE };

const navigation = { isMainFrame: true, isSameDocument: false };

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

    it("gives the windows whose companion listens, the last focused first", () => {
        const { state, windows } = fakeWindows();
        const [ first, reloading, silent, last, closed ] =
            [ fakeWindow(), fakeWindow(), fakeWindow(), fakeWindow(), fakeWindow() ];
        state.focused = [ first, reloading, silent, last, closed ];
        const relay = new PressRelay(windows);
        for (const reported of [ first, reloading, last, closed ]) {
            relay.report(reported.webContents, reported.window, []);
        }
        reloading.emit("did-start-navigation", navigation);
        closed.destroy();
        expect(relay.getCompanionWindows()).toEqual([ last.window, first.window ]);
    });

    it("gives the windows whose render hooks select a notification, the last focused first", () => {
        const { state, windows } = fakeWindows();
        const [ first, other, second, unhooked, reloading, closed ] =
            [ fakeWindow(), fakeWindow(), fakeWindow(), fakeWindow(), fakeWindow(), fakeWindow() ];
        state.focused = [ first, other, second, unhooked, reloading, closed ];
        const relay = new PressRelay(windows);
        const byTag = [ { tag: "build" } ];
        const report = ({ webContents, window }: FakeWindow, filters = byTag) =>
            relay.report(webContents, window, [], filters);
        for (const window of [ first, second, reloading, closed ]) {
            report(window);
        }
        report(other, [ { tag: "deploy" } ]);
        relay.report(unhooked.webContents, unhooked.window, []);
        reloading.emit("did-start-navigation", navigation);
        closed.destroy();

        const tagged = { tag: "build" } as TriliumNotification;
        expect(relay.getRenderWindows(tagged)).toEqual([ second.window, first.window ]);
        expect(relay.getRenderWindows({ tag: "test" } as TriliumNotification)).toEqual([]);

        // Each report has every filter of its window, and a crash forgets them.
        report(second, [ { tag: "test" }, { tag: "deploy" } ]);
        report(reloading);
        expect(relay.getRenderWindows(tagged)).toEqual([ reloading.window, first.window ]);
        first.emit("render-process-gone", {}, { reason: "crashed" });
        expect(relay.getRenderWindows(tagged)).toEqual([ reloading.window ]);
    });

    it("tells no listener of the handlers about a change of the filters alone", () => {
        const { state, windows } = fakeWindows();
        const window = fakeWindow();
        state.focused = [ window ];
        const relay = new PressRelay(windows);
        relay.report(window.webContents, window.window, [ "a" ]);
        const listener = vi.fn();
        relay.onHandlersChanged(listener);
        relay.report(window.webContents, window.window, [ "a" ], [ { tag: "build" } ]);
        expect(listener).not.toHaveBeenCalled();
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

    it("drops a press that its window started when the window reloads or crashes", () => {
        const { state, windows } = fakeWindows();
        const [ first, second ] = [ fakeWindow(), fakeWindow() ];
        state.focused = [ first, second ];
        const relay = new PressRelay(windows);
        relay.report(first.webContents, first.window, []);
        relay.report(second.webContents, second.window, []);
        relay.relay(PRESS);
        relay.relay(PRESS);

        // Only the window that got a press can start it.
        relay.start(first.webContents.id, "press-1");
        relay.start(second.webContents.id, "press-1");
        relay.start(second.webContents.id, "press-9");
        second.emit("did-start-navigation", navigation);
        expect(first.send.mock.calls.map(([ , message ]) => message.pressId))
            .toEqual([ "press-2" ]);
        expect(log.info).toHaveBeenCalledExactlyOnceWith(
            "System notifications: a press ended with its window.");

        relay.start(first.webContents.id, "press-2");
        first.emit("render-process-gone", {}, { reason: "crashed" });
        vi.advanceTimersByTime(PRESS_TIMEOUT_MS);
        relay.report(second.webContents, second.window, []);
        expect(second.send).toHaveBeenCalledTimes(2);
        expect(log.info.mock.calls).toEqual([
            [ "System notifications: a press ended with its window." ],
            [ "System notifications: a press ended with its window." ]
        ]);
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

    describe("buttons", () => {
        it("runs a button once, in the window with the handler that had not the focus", () => {
            const { state, windows } = fakeWindows();
            const [ withHandler, focused ] = [ fakeWindow(), fakeWindow() ];
            state.focused = [ withHandler, focused ];
            const relay = new PressRelay(windows);
            relay.report(withHandler.webContents, withHandler.window, [ "trilium:reminders" ]);
            relay.report(focused.webContents, focused.window, []);

            relay.relay(BUTTON);
            expect(windows.showAndFocusWindow).toHaveBeenCalledExactlyOnceWith(withHandler.window);
            expect(withHandler.send).toHaveBeenCalledExactlyOnceWith(PRESS_CHANNEL,
                { pressId: "press-1", ...MESSAGE, action: SNOOZE });
            expect(focused.send).not.toHaveBeenCalled();
        });

        it("sends a button without a window of its handler to the last focused one", () => {
            const { state, windows } = fakeWindows();
            const [ ready, loading ] = [ fakeWindow(), fakeWindow() ];
            state.focused = [ ready, loading ];
            const relay = new PressRelay(windows);
            relay.report(ready.webContents, ready.window, []);

            relay.relay(BUTTON);
            expect(windows.showAndFocusWindow).toHaveBeenCalledExactlyOnceWith(loading.window);
            expect(ready.send).not.toHaveBeenCalled();
            relay.report(loading.webContents, loading.window, []);
            expect(loading.send).toHaveBeenCalledExactlyOnceWith(PRESS_CHANNEL,
                { pressId: "press-1", ...MESSAGE, action: SNOOZE });

            // A click goes to a window whose companion listens.
            relay.relay(PRESS);
            expect(loading.send).toHaveBeenCalledTimes(2);
        });

        it("keeps the handler names of a window that reloads for ten seconds", () => {
            const { state, windows } = fakeWindows();
            const [ reloading, other ] = [ fakeWindow(), fakeWindow() ];
            state.focused = [ reloading, other ];
            const relay = new PressRelay(windows);
            const changes: string[][] = [];
            const remove = relay.onHandlersChanged((changed) => changes.push([ ...changed ]));
            expect(relay.hasCompanion()).toBe(false);
            relay.report(reloading.webContents, reloading.window, [ "trilium:reminders", "x" ]);
            relay.report(other.webContents, other.window, [ "x" ]);
            expect(changes).toEqual([ [ "trilium:reminders", "x" ] ]);
            expect(relay.hasCompanion()).toBe(true);

            reloading.emit("did-start-navigation", navigation);
            reloading.emit("did-start-navigation", navigation);
            expect(relay.hasHandler("trilium:reminders")).toBe(true);
            expect(changes).toHaveLength(1);

            // A press that needs the handler waits for the window that reloads.
            relay.relay(BUTTON);
            expect(windows.showAndFocusWindow).toHaveBeenLastCalledWith(reloading.window);
            expect(reloading.send).not.toHaveBeenCalled();
            expect(other.send).not.toHaveBeenCalled();
            relay.report(reloading.webContents, reloading.window, [ "trilium:reminders", "x" ]);
            expect(reloading.send).toHaveBeenCalledTimes(1);
            vi.advanceTimersByTime(RELOAD_GRACE_MS);
            expect(changes).toHaveLength(1);

            reloading.emit("did-start-navigation", navigation);
            vi.advanceTimersByTime(RELOAD_GRACE_MS - 1);
            expect(changes).toHaveLength(1);
            vi.advanceTimersByTime(1);
            expect(changes).toEqual([ [ "trilium:reminders", "x" ], [ "trilium:reminders" ] ]);
            expect(relay.hasHandler("trilium:reminders")).toBe(false);
            expect(relay.hasHandler("x")).toBe(true);

            remove();
            other.destroy();
            expect(changes).toHaveLength(2);
            expect(relay.hasCompanion()).toBe(false);
        });

        it("forgets the handler names of a window that closes or crashes at once", () => {
            const { state, windows } = fakeWindows();
            const [ first, second ] = [ fakeWindow(), fakeWindow() ];
            state.focused = [ first, second ];
            const relay = new PressRelay(windows);
            const changes: string[][] = [];
            relay.onHandlersChanged((changed) => changes.push([ ...changed ]));
            relay.report(first.webContents, first.window, [ "a" ]);
            relay.report(second.webContents, second.window, [ "b" ]);
            first.emit("render-process-gone", {}, { reason: "crashed" });
            // A window that closes during its grace ends the grace.
            second.emit("did-start-navigation", navigation);
            second.destroy();
            expect(changes).toEqual([ [ "a" ], [ "b" ], [ "a" ], [ "b" ] ]);
            expect(vi.getTimerCount()).toBe(0);
        });

        it("ends the grace of a window at the end", () => {
            const { state, windows } = fakeWindows();
            const window = fakeWindow();
            state.focused = [ window ];
            const relay = new PressRelay(windows);
            const listener = vi.fn();
            relay.onHandlersChanged(listener);
            relay.report(window.webContents, window.window, [ "a" ]);
            window.emit("did-start-navigation", navigation);
            expect(relay.hasCompanion()).toBe(false);
            relay.dispose();
            vi.advanceTimersByTime(RELOAD_GRACE_MS);
            expect(listener).toHaveBeenCalledTimes(1);
        });
    });
});

describe("PressGate", () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("lets the first press of a notification through, and drops its copies", () => {
        const gate = new PressGate();
        const run = vi.fn();
        gate.accept("n.1", true, run);
        gate.accept("n.1", true, run);
        gate.accept("n.1", false, run);
        gate.accept("n.2", false, run);
        expect(run).toHaveBeenCalledTimes(2);

        vi.advanceTimersByTime(REPEAT_MS);
        gate.accept("n.1", false, run);
        expect(run).toHaveBeenCalledTimes(3);
    });

    it("holds the click of an activation, and runs a button of the same toast instead", () => {
        const gate = new PressGate();
        const click = vi.fn();
        const button = vi.fn();
        gate.accept("n.1", false, click, true);
        gate.accept("n.1", false, click, true);
        gate.accept("n.1", true, button);
        expect(vi.getTimerCount()).toBe(0);
        vi.advanceTimersByTime(CLICK_HOLD_MS);
        expect(click).not.toHaveBeenCalled();
        expect(button).toHaveBeenCalledTimes(1);

        // A copy of a click that waits does not start the wait again.
        gate.accept("n.4", false, click, true);
        vi.advanceTimersByTime(CLICK_HOLD_MS - 100);
        gate.accept("n.4", false, click, true);
        vi.advanceTimersByTime(100);
        expect(click).toHaveBeenCalledTimes(1);
        click.mockClear();

        gate.accept("n.2", false, click, true);
        vi.advanceTimersByTime(CLICK_HOLD_MS - 1);
        expect(click).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(click).toHaveBeenCalledTimes(1);
        gate.accept("n.2", true, button);
        expect(button).toHaveBeenCalledTimes(1);

        gate.accept("n.3", false, click, true);
        gate.dispose();
        vi.advanceTimersByTime(CLICK_HOLD_MS);
        expect(click).toHaveBeenCalledTimes(1);
    });
});
