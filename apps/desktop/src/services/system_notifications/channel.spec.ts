import type {
    AlertPresentation, NotificationAlert, NotificationFeed, NotificationFeedChange,
    TriliumNotification
} from "@triliumnext/commons";
import type {
    BackendNotificationPort
} from "@triliumnext/core/src/services/notifications/core_channels.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (...args: unknown[]) => void;

interface FakeNative {
    options: { id: string; title?: string; body?: string; silent?: boolean };
    show: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    emit(event: string, ...args: unknown[]): void;
}

interface FakeWindow {
    isDestroyed(): boolean;
    isVisible(): boolean;
    isMinimized(): boolean;
    webContents: { getURL(): string };
}

const h = vi.hoisted(() => ({
    natives: [] as FakeNative[],
    isConstructorThrowing: false,
    isSupported: vi.fn(() => true),
    windows: [] as FakeWindow[],
    options: {} as Record<string, string>,
    log: { info: vi.fn(), error: vi.fn() },
    ipcOn: new Map<string, Listener>(),
    ipcHandle: new Map<string, Listener>(),
    appOn: new Map<string, Listener>(),
    entityListeners: [] as Listener[],
    registered: [] as unknown[],
    isRegisterThrowing: false,
    fromWebContents: vi.fn(),
    isInstalled: true
}));

vi.mock("electron", () => {
    class FakeNotification {

        static isSupported = () => h.isSupported();
        private readonly listeners = new Map<string, Listener[]>();
        readonly show = vi.fn();
        readonly close = vi.fn();

        constructor(readonly options: FakeNative["options"]) {
            if (h.isConstructorThrowing) {
                throw new Error("not ready");
            }
            h.natives.push(this);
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
    return {
        default: {
            Notification: FakeNotification,
            BrowserWindow: {
                getAllWindows: () => h.windows,
                fromWebContents: (webContents: unknown) => h.fromWebContents(webContents)
            },
            ipcMain: {
                on: (channel: string, listener: Listener) => h.ipcOn.set(channel, listener),
                handle: (channel: string, listener: Listener) => h.ipcHandle.set(channel, listener)
            },
            app: {
                on: (event: string, listener: Listener) => h.appOn.set(event, listener),
                whenReady: () => Promise.resolve()
            }
        }
    };
});

vi.mock("fs", async (importOriginal) => {
    const actual = await importOriginal<typeof import("fs")>();
    return { default: { ...actual, existsSync: () => h.isInstalled } };
});

vi.mock("@triliumnext/core", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@triliumnext/core")>();
    return {
        ...actual,
        getLog: () => h.log,
        options: {
            ...actual.options,
            getOptionOrNull: (name: string) => h.options[name] ?? null
        },
        events: {
            ...actual.events,
            subscribe: (_names: unknown, listener: Listener) => h.entityListeners.push(listener)
        },
        sql_init: { ...actual.sql_init, dbReady: Promise.resolve() },
        notifications: {
            ...actual.notifications,
            registerCoreChannel: (channel: unknown) => {
                if (h.isRegisterThrowing) {
                    throw new Error("not ready");
                }
                h.registered.push(channel);
                return () => {};
            }
        }
    };
});

vi.mock("../window.js", () => ({
    default: {
        getAllWindows: () => [],
        getMainWindow: () => null,
        showAndFocusWindow: vi.fn(),
        createMainWindow: vi.fn(async () => {})
    }
}));

vi.mock("./presentation.js", async (importOriginal) => {
    const actual = await importOriginal<typeof import("./presentation.js")>();
    return { ...actual, presentNotification: vi.fn(actual.presentNotification) };
});

import {
    DesktopNotificationChannel, getStaticUnavailableReason, PAUSE_MS, RATE_LIMIT, RATE_WINDOW_MS,
    RECORD_LIMIT, setupSystemNotifications, THROTTLE_MS
} from "./channel.js";
import { presentNotification } from "./presentation.js";
import { FAILED_GRACE_MS, SHOW_DEADLINE_MS } from "./presenter.js";
import { PressRelay } from "./press_relay.js";

const APP_URL = "trilium-app://app/";
const RAISED_AT = "2026-12-10 10:00:00.000Z";
const realPlatform = process.platform;
let sequence = 0;

function notification(overrides: Partial<TriliumNotification> = {}): TriliumNotification {
    sequence++;
    const id = overrides.id ?? `n${sequence}`;
    return {
        id, notificationId: `${id}:1`, raisedAt: RAISED_AT, revision: "r1", producer: "client",
        type: "standard", category: "general", attentionLevel: "medium", state: "pending",
        title: "Title of the notification",
        ...overrides
    } as TriliumNotification;
}

function alertOf(shown: TriliumNotification, overrides: Partial<NotificationAlert> = {}) {
    return {
        kind: "notification", notification: shown, key: shown.notificationId,
        isSilent: false, isSoundOn: true, ...overrides
    } as NotificationAlert;
}

function summaryAlert(key: string, count = 2): NotificationAlert {
    return { kind: "summary", category: "reminder", count, key, isSilent: false, isSoundOn: true };
}

function toFeed(notifications: TriliumNotification[]): NotificationFeed {
    return {
        notifications, transients: [], pendingCount: 0, unreadCount: 0, progress: -1,
        hasIndeterminateProgress: false, isComplete: true,
        limits: { isFull: false, dailyBudgetReached: [] }, isSilent: false
    };
}

/** A port over a feed that the spec sets, which tells its listeners at each change. */
function fakePort(notifications: TriliumNotification[] = []) {
    let feed = toFeed(notifications);
    const listeners = new Set<(change: NotificationFeedChange) => void>();
    const spies = {
        getFeed: () => feed,
        find: vi.fn((id: string) => feed.notifications.find((shown) => shown.id === id) ?? null),
        subscribe: vi.fn((listener: (change: NotificationFeedChange) => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        }),
        confirmAlert: vi.fn(() => true),
        releaseAlert: vi.fn(() => true),
        setState: vi.fn()
    };
    return {
        port: spies as unknown as BackendNotificationPort,
        spies,
        listeners,
        setFeed(next: TriliumNotification[], cause: NotificationFeedChange["cause"] = "live") {
            feed = toFeed(next);
            for (const listener of [ ...listeners ]) {
                listener({
                    feed, cause, isViewWake: true, notifications: [], transients: [],
                    areHandlersChanged: false
                });
            }
        }
    };
}

function connect(notifications: TriliumNotification[] = [], value = "on") {
    h.options.systemNotifications = value;
    const relay = { relay: vi.fn() };
    const channel = new DesktopNotificationChannel(undefined, relay);
    const fake = fakePort(notifications);
    const remove = channel.connect(fake.port);
    return { channel, relay, remove, ...fake };
}

/** Offers an alert to the channel in one turn, and gives what it claimed. */
function offer(
    channel: DesktopNotificationChannel,
    alert: NotificationAlert,
    { earlier = {}, settlesInMs = 10_000, isTurnOver = false } = {}
) {
    let claimed: AlertPresentation | null = null;
    channel.presentAlert(alert, {
        earlier,
        signal: new AbortController().signal,
        settlesAtMs: performance.now() + settlesInMs,
        claim: (presentation) => {
            if (isTurnOver) {
                return false;
            }
            claimed = presentation;
            return true;
        }
    });
    return claimed;
}

/** Runs the displays that the turns queued. */
const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

function native(index = -1) {
    const instance = h.natives.at(index);
    if (!instance) {
        throw new Error("No system notification was created");
    }
    return instance;
}

/** Emits `show`, then lets the grace for a `failed` event pass. */
function showNative(instance = native()) {
    instance.emit("show");
    vi.advanceTimersByTime(FAILED_GRACE_MS);
}

function appWindow(state: Partial<Omit<FakeWindow, "webContents">> & { url?: string } = {}) {
    return {
        isDestroyed: () => false, isVisible: () => true, isMinimized: () => false,
        ...state,
        webContents: { getURL: () => state.url ?? APP_URL }
    };
}

describe("DesktopNotificationChannel", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.advanceTimersByTime(1000);
        Object.defineProperty(process, "platform", { value: "linux", configurable: true });
        h.natives = [];
        h.isConstructorThrowing = false;
        h.isSupported.mockClear();
        h.isSupported.mockReturnValue(true);
        h.windows = [ appWindow() ];
        h.options = {};
        h.log.info.mockClear();
        h.log.error.mockClear();
        vi.mocked(presentNotification).mockReset();
    });

    afterEach(() => {
        Object.defineProperty(process, "platform", { value: realPlatform, configurable: true });
        vi.useRealTimers();
    });

    describe("claims", () => {
        it("claims nothing while the option is off, and asks Electron nothing then", () => {
            for (const value of [ "default", "off" ]) {
                const { channel } = connect([], value);
                expect(offer(channel, alertOf(notification()))).toBeNull();
            }
            const unavailable = new DesktopNotificationChannel("platform", { relay: vi.fn() });
            h.options.systemNotifications = "on";
            unavailable.connect(fakePort().port);
            expect(offer(unavailable, alertOf(notification()))).toBeNull();
            expect(h.isSupported).not.toHaveBeenCalled();
        });

        it("claims nothing where the system has no notifications, and asks Electron once", () => {
            h.isSupported.mockReturnValue(false);
            const { channel } = connect();
            expect(offer(channel, alertOf(notification()))).toBeNull();
            expect(offer(channel, alertOf(notification()))).toBeNull();
            expect(channel.getStatus().unavailableReason).toBe("unsupported");
            expect(h.isSupported).toHaveBeenCalledTimes(1);
        });

        it("claims nothing for a silent device, or after an earlier claim of the display", () => {
            const { channel } = connect();
            expect(offer(channel, alertOf(notification(), { isSilent: true }))).toBeNull();
            expect(offer(channel, alertOf(notification()), { earlier: { isShown: true } }))
                .toBeNull();
        });

        it("claims the sound only while no window of the application is on screen", async () => {
            const [ first, ...others ] = Array.from({ length: 5 }, () => notification());
            const { channel } = connect([ first, ...others ]);
            expect(offer(channel, alertOf(first))).toEqual({ isShown: true, isSounded: false });
            await flush();
            expect(native().options.silent).toBe(true);

            const offScreen = [ [], [ appWindow({ isVisible: () => false }) ],
                [ appWindow({ isMinimized: () => true }) ],
                [ appWindow({ isDestroyed: () => true }),
                    appWindow({ url: "file:///trilium/capture.html" }) ] ];
            for (const [ index, windows ] of offScreen.entries()) {
                h.windows = windows;
                expect(offer(channel, alertOf(others[index])))
                    .toEqual({ isShown: true, isSounded: true });
            }
            await flush();
            expect(native().options.silent).toBe(false);
        });

        it("claims no sound with sound alerts off", async () => {
            h.windows = [];
            const shown = notification();
            const { channel } = connect([ shown ]);
            expect(offer(channel, alertOf(shown, { isSoundOn: false })))
                .toEqual({ isShown: true, isSounded: false });
            await flush();
            expect(native().options.silent).toBe(true);
        });

        it("claims five alerts in ten seconds, and shows nothing after its turn", async () => {
            const late = notification();
            const { channel } = connect([ late ]);
            const alerts = Array.from({ length: RATE_LIMIT + 1 }, () => notification());
            const claims = alerts.map((shown) => offer(channel, alertOf(shown)));
            expect(claims.filter(Boolean)).toHaveLength(RATE_LIMIT);
            expect(claims.at(-1)).toBeNull();
            vi.advanceTimersByTime(RATE_WINDOW_MS);
            expect(offer(channel, alertOf(late), { isTurnOver: true })).toBeNull();
            await flush();
            expect(h.natives).toHaveLength(0);
            expect(offer(channel, alertOf(late))).not.toBeNull();
        });
    });

    describe("display", () => {
        it("shows a claimed alert after its turn, and confirms it after the grace", async () => {
            const shown = notification();
            const { channel, spies } = connect([ shown ]);
            offer(channel, alertOf(shown));
            expect(h.natives).toHaveLength(0);
            await flush();
            expect(native().options).toEqual({
                id: `${shown.notificationId}.1`, title: "Notification",
                body: "Open Trilium to see the details.", silent: true
            });
            expect(native().show).toHaveBeenCalledTimes(1);

            native().emit("show");
            vi.advanceTimersByTime(FAILED_GRACE_MS - 1);
            expect(spies.confirmAlert).not.toHaveBeenCalled();
            vi.advanceTimersByTime(1);
            expect(spies.confirmAlert).toHaveBeenCalledExactlyOnceWith(shown.notificationId);
            expect(spies.releaseAlert).not.toHaveBeenCalled();
            expect(channel.getStatus()).toEqual({
                unavailableReason: undefined, isOnByDefault: false, failure: undefined
            });
        });

        it("withdraws an alert whose notification left before the display, without a pause",
            async () => {
                const read = notification({ state: "read" });
                const replaced = notification();
                const { channel, spies } = connect([ read, { ...replaced, notificationId: "x" } ]);
                offer(channel, alertOf(read));
                offer(channel, alertOf(replaced));
                offer(channel, alertOf(notification()));
                await flush();
                expect(h.natives).toHaveLength(0);
                expect(spies.releaseAlert.mock.calls).toEqual([
                    [ read.notificationId ], [ replaced.notificationId ], [ expect.any(String) ]
                ]);

                const next = Array.from({ length: RATE_LIMIT }, () => notification());
                expect(next.map((shown) => offer(channel, alertOf(shown))).every(Boolean))
                    .toBe(true);
            });

        it("shows nothing once the host counts the claim as released", async () => {
            const shown = notification();
            const { channel, spies } = connect([ shown ]);
            offer(channel, alertOf(shown), { settlesInMs: 0 });
            await flush();
            expect(h.natives).toHaveLength(0);
            expect(spies.releaseAlert).not.toHaveBeenCalled();
        });

        it("shows nothing once the channel is removed", async () => {
            const shown = notification();
            const { channel, remove } = connect([ shown ]);
            offer(channel, alertOf(shown));
            remove();
            await flush();
            expect(h.natives).toHaveLength(0);
        });

        it("releases a failed display and pauses for ten minutes", async () => {
            const [ first, second, third ] = [ notification(), notification(), notification() ];
            const { channel, spies } = connect([ first, second, third ]);
            offer(channel, alertOf(first));
            await flush();
            native().emit("show");
            native().emit("failed", {}, "Settings prevent the notification from being delivered");
            expect(spies.releaseAlert).toHaveBeenCalledExactlyOnceWith(first.notificationId);
            expect(spies.confirmAlert).not.toHaveBeenCalled();
            expect(channel.getStatus().failure).toBe("refused");
            expect(h.log.info).toHaveBeenCalledWith(
                "System notifications: the system did not show a notification: refused.");

            expect(offer(channel, alertOf(second))).toBeNull();
            vi.advanceTimersByTime(PAUSE_MS);
            expect(offer(channel, alertOf(second))).not.toBeNull();
            await flush();
            showNative();
            expect(channel.getStatus().failure).toBeUndefined();
        });

        it("releases a display without an answer, and closes it when it shows later", async () => {
            const shown = notification();
            const { channel, spies } = connect([ shown ]);
            offer(channel, alertOf(shown));
            await flush();
            vi.advanceTimersByTime(SHOW_DEADLINE_MS);
            expect(spies.releaseAlert).toHaveBeenCalledExactlyOnceWith(shown.notificationId);
            expect(channel.getStatus().failure).toBe("no-answer");
            native().emit("show");
            expect(native().close).toHaveBeenCalledTimes(1);
        });

        it("releases a display that Electron refuses with an error", async () => {
            const shown = notification();
            const { channel, spies } = connect([ shown ]);
            h.isConstructorThrowing = true;
            offer(channel, alertOf(shown));
            await flush();
            expect(spies.releaseAlert).toHaveBeenCalledExactlyOnceWith(shown.notificationId);
            expect(channel.getStatus().failure).toBe("error");
        });

        it("closes a notification whose claim ended before it showed", async () => {
            const shown = notification();
            const { channel, spies, setFeed } = connect([ shown ]);
            spies.confirmAlert.mockReturnValue(false);
            offer(channel, alertOf(shown));
            await flush();
            showNative();
            expect(native().close).toHaveBeenCalledTimes(1);
            setFeed([ { ...shown, state: "read" } ]);
            expect(native().close).toHaveBeenCalledTimes(1);
            expect(spies.releaseAlert).not.toHaveBeenCalled();
        });
    });

    describe("feed", () => {
        it("closes a notification once it is read, removed or replaced", async () => {
            const [ read, removed, replaced ] = [ notification(), notification(), notification() ];
            const { channel, spies, setFeed, listeners } = connect([ read, removed, replaced ]);
            for (const shown of [ read, removed, replaced ]) {
                offer(channel, alertOf(shown));
            }
            await flush();
            for (const instance of h.natives) {
                showNative(instance);
            }
            expect(spies.subscribe).toHaveBeenCalledTimes(1);

            setFeed([], "failed");
            setFeed([ { ...read, state: "seen" }, removed, replaced ]);
            expect(h.natives.map(({ close }) => close.mock.calls.length)).toEqual([ 0, 0, 0 ]);
            setFeed([ { ...read, state: "read" }, { ...replaced, raisedAt: "x" } ]);
            expect(h.natives.map(({ close }) => close.mock.calls.length)).toEqual([ 1, 1, 1 ]);
            expect(listeners.size).toBe(0);
            expect(spies.releaseAlert).not.toHaveBeenCalled();
        });

        it("closes a notification in flight at its show event, and withdraws its claim",
            async () => {
                const shown = notification();
                const { channel, spies, setFeed } = connect([ shown ]);
                offer(channel, alertOf(shown));
                await flush();
                setFeed([]);
                expect(native().close).not.toHaveBeenCalled();
                expect(spies.releaseAlert).toHaveBeenCalledExactlyOnceWith(shown.notificationId);
                native().emit("show");
                expect(native().close).toHaveBeenCalledTimes(1);
                expect(channel.getStatus().failure).toBeUndefined();
                expect(Array.from({ length: RATE_LIMIT }, () => offer(channel,
                    alertOf(notification()))).every(Boolean)).toBe(true);
            });

        it("shows a changed presentation again under the throttle, with a new native ID",
            async () => {
                h.windows = [];
                const shown = notification();
                const { channel, spies, setFeed } = connect([ shown ]);
                offer(channel, alertOf(shown));
                await flush();
                const first = native();
                expect(first.options.silent).toBe(false);
                setFeed([ shown ]);
                // Only the deadline of the display waits.
                expect(vi.getTimerCount()).toBe(1);

                vi.mocked(presentNotification).mockReturnValue(
                    { title: "Changed", body: "Body", isPersistent: false });
                vi.advanceTimersByTime(SHOW_DEADLINE_MS - 500);
                first.emit("show");
                setFeed([ shown ]);
                setFeed([ shown ]);
                // At the end of the throttle the first display has not ended: the refresh waits.
                vi.advanceTimersByTime(500);
                expect(h.natives).toHaveLength(1);
                vi.advanceTimersByTime(FAILED_GRACE_MS - 500);
                expect(spies.confirmAlert).toHaveBeenCalledTimes(1);
                spies.find.mockClear();
                vi.advanceTimersByTime(THROTTLE_MS - 500);
                expect(spies.find).toHaveBeenCalledExactlyOnceWith(shown.id);
                expect(native().options).toMatchObject({ id: `${shown.notificationId}.2`,
                    title: "Changed", silent: true });
                expect(first.close).not.toHaveBeenCalled();
                showNative();
                expect(first.close).toHaveBeenCalledTimes(1);
                expect(spies.confirmAlert).toHaveBeenCalledTimes(1);

                vi.mocked(presentNotification).mockReturnValue(
                    { title: "Again", body: "Body", isPersistent: false });
                setFeed([ shown ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                native().emit("failed");
                expect(native(1).close).not.toHaveBeenCalled();
                expect(channel.getStatus().failure).toBe("refused");

                vi.mocked(presentNotification).mockReturnValue(
                    { title: "Changed", body: "Body", isPersistent: false });
                setFeed([ shown ]);
                expect(vi.getTimerCount()).toBe(0);
                vi.mocked(presentNotification).mockReturnValue(
                    { title: "Last", body: "Body", isPersistent: false });
                setFeed([ shown ]);
                spies.find.mockReturnValueOnce({ ...shown, state: "read" });
                vi.advanceTimersByTime(THROTTLE_MS);
                expect(native(1).close).toHaveBeenCalledTimes(1);
            });

        it("drops a refresh whose presentation is the one shown again", async () => {
            const shown = notification();
            const { channel, setFeed } = connect([ shown ]);
            offer(channel, alertOf(shown));
            await flush();
            showNative();
            const original = presentNotification(shown);
            vi.mocked(presentNotification).mockReturnValueOnce({ ...original, title: "Other" });
            setFeed([ shown ]);
            vi.advanceTimersByTime(THROTTLE_MS);
            expect(h.natives).toHaveLength(1);
        });

        it("closes the summary once no reminder waits, and a newer summary replaces it",
            async () => {
                const reminder = notification({ category: "reminder" });
                const { channel, relay, setFeed, spies } = connect([ reminder ]);
                offer(channel, summaryAlert("summary-1"));
                await flush();
                expect(native().options).toMatchObject({
                    id: "summary-1.1", title: "Reminder", body: "2 reminders are waiting"
                });
                offer(channel, summaryAlert("summary-2", 1));
                await flush();
                expect(native(0).close).not.toHaveBeenCalled();
                expect(spies.releaseAlert).toHaveBeenCalledExactlyOnceWith("summary-1");
                showNative();

                setFeed([ reminder, notification({ category: "reminder", state: "seen" }) ]);
                expect(native().close).not.toHaveBeenCalled();
                setFeed([ { ...reminder, attentionLevel: "low" } ]);
                expect(native().close).toHaveBeenCalledTimes(1);

                setFeed([ reminder ]);
                offer(channel, summaryAlert("summary-3"));
                await flush();
                showNative();
                native().emit("click");
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith(
                    { target: null, handler: undefined });
            });

        it("withdraws a summary when no reminder waits at its display", async () => {
            const { channel, spies } = connect([ notification({ category: "reminder",
                state: "read" }) ]);
            offer(channel, summaryAlert("summary-1"));
            await flush();
            expect(h.natives).toHaveLength(0);
            expect(spies.releaseAlert).toHaveBeenCalledExactlyOnceWith("summary-1");
        });

        it("keeps at most twenty system notifications, and closes the oldest", async () => {
            const all = Array.from({ length: RECORD_LIMIT + 1 }, () => notification());
            const { channel } = connect(all);
            for (const shown of all) {
                vi.advanceTimersByTime(RATE_WINDOW_MS);
                offer(channel, alertOf(shown));
                await flush();
                showNative();
            }
            expect(native(0).close).toHaveBeenCalledTimes(1);
            expect(native(1).close).not.toHaveBeenCalled();
        });
    });

    describe("presses and marks", () => {
        it("passes a click to a window with the handler that a window can run", async () => {
            const scripted = notification({ handler: "my-handler" });
            const builtIn = notification({ handler: "trilium:reminders" });
            const { channel, relay, setFeed } = connect([ scripted, builtIn ]);
            offer(channel, alertOf(scripted));
            offer(channel, alertOf(builtIn));
            await flush();
            native(0).emit("show");
            native(0).emit("click");
            showNative(native(1));
            native(1).emit("click");
            expect(relay.relay.mock.calls).toEqual([
                [ { target: { id: scripted.id, raisedAt: RAISED_AT }, handler: "my-handler" } ],
                [ { target: { id: builtIn.id, raisedAt: RAISED_AT }, handler: undefined } ]
            ]);
            setFeed([]);
            expect(native(0).close).not.toHaveBeenCalled();
        });

        it("marks a notification seen when the user closed it, and keeps one that timed out",
            async () => {
                const [ timedOut, closed ] = [ notification(), notification() ];
                const { channel, spies, setFeed } = connect([ timedOut, closed ]);
                offer(channel, alertOf(timedOut));
                offer(channel, alertOf(closed));
                offer(channel, summaryAlert("summary-1"));
                setFeed([ timedOut, closed, notification({ category: "reminder" }) ]);
                await flush();
                for (const instance of h.natives) {
                    showNative(instance);
                }
                native(0).emit("close", { reason: "timedOut" });
                native(1).emit("close", { reason: "userCanceled" });
                native(2).emit("close", { reason: "userCanceled" });
                expect(spies.setState).toHaveBeenCalledExactlyOnceWith(
                    [ { id: closed.id, raisedAt: RAISED_AT } ], "seen");

                setFeed([ { ...timedOut, state: "read" } ]);
                expect(native(0).close).toHaveBeenCalledTimes(1);
            });

        it("logs a step that throws, by its name and a code", async () => {
            const shown = notification();
            const { channel, spies } = connect([ shown ]);
            spies.setState.mockImplementation(() => {
                throw new Error("refused");
            });
            offer(channel, alertOf(shown));
            await flush();
            showNative();
            native().emit("close", { reason: "userCanceled" });
            expect(h.log.error).toHaveBeenCalledWith(
                "System notifications: the step close failed: internal.");
        });
    });

    describe("option, status and test", () => {
        it("closes every system notification when the option turns off", async () => {
            const [ shown, inFlight ] = [ notification(), notification() ];
            const { channel, spies } = connect([ shown, inFlight ], "default");
            expect(h.isSupported).not.toHaveBeenCalled();
            h.options.systemNotifications = "on";
            channel.onOptionChanged();
            expect(h.isSupported).toHaveBeenCalledTimes(1);

            offer(channel, alertOf(shown));
            offer(channel, alertOf(inFlight));
            await flush();
            showNative(native(0));
            h.options.systemNotifications = "off";
            channel.onOptionChanged();
            expect(native(0).close).toHaveBeenCalledTimes(1);
            expect(spies.releaseAlert).toHaveBeenCalledExactlyOnceWith(inFlight.notificationId);
        });

        it("closes every system notification and the test at the end", async () => {
            const shown = notification();
            const { channel } = connect([ shown ]);
            channel.end();
            offer(channel, alertOf(shown));
            await flush();
            showNative();
            void channel.runTest();
            showNative();
            channel.end();
            expect(native(0).close).toHaveBeenCalledTimes(1);
            expect(native(1).close).toHaveBeenCalledTimes(1);
        });

        it("tells the settings why the surface is unavailable", () => {
            expect(new DesktopNotificationChannel("portable", { relay: vi.fn() }).getStatus())
                .toEqual({ unavailableReason: "portable", isOnByDefault: false,
                    failure: undefined });
            const { channel } = connect([], "default");
            expect(channel.getStatus().unavailableReason).toBeUndefined();
            expect(h.isSupported).not.toHaveBeenCalled();
        });

        it("shows a test notification, one at a time, and records its failure", async () => {
            const { channel } = connect([], "off");
            const first = channel.runTest();
            await expect(channel.runTest()).resolves.toBe("busy");
            expect(native().options).toMatchObject({
                id: "test.1", title: "Test notification", silent: true
            });
            showNative();
            await expect(first).resolves.toBe("shown");
            native().emit("close", { reason: "userCanceled" });
            native().emit("click");

            const second = channel.runTest();
            expect(native(0).close).not.toHaveBeenCalled();
            native().emit("failed");
            await expect(second).resolves.toBe("refused");
            expect(channel.getStatus().failure).toBe("refused");

            const unavailable = new DesktopNotificationChannel("flatpak", { relay: vi.fn() });
            await expect(unavailable.runTest()).resolves.toBe("unavailable");
        });

        it("closes the previous test notification at the next test", async () => {
            const { channel } = connect([], "off");
            const first = channel.runTest();
            showNative();
            await first;
            void channel.runTest();
            expect(native(0).close).toHaveBeenCalledTimes(1);
        });
    });
});

describe("setupSystemNotifications", () => {
    beforeEach(() => {
        h.ipcOn.clear();
        h.ipcHandle.clear();
        h.appOn.clear();
        h.entityListeners = [];
        h.registered = [];
        h.isRegisterThrowing = false;
        h.fromWebContents.mockReset();
        h.log.error.mockClear();
        h.options = { systemNotifications: "on" };
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    function ipc(channel: string) {
        const listener = h.ipcOn.get(channel);
        if (!listener) {
            throw new Error(`No handler for ${channel}`);
        }
        return listener;
    }

    it("registers the channel once Electron and the database are ready", async () => {
        setupSystemNotifications();
        await vi.waitFor(() => expect(h.registered).toHaveLength(1));
        expect(h.registered[0]).toBeInstanceOf(DesktopNotificationChannel);

        h.isRegisterThrowing = true;
        setupSystemNotifications();
        await vi.waitFor(() => expect(h.log.error).toHaveBeenCalledWith(
            "System notifications: the channel did not start."));
    });

    it("passes on the reports of windows that have the expected form", () => {
        const report = vi.spyOn(PressRelay.prototype, "report").mockImplementation(() => {});
        setupSystemNotifications();
        const sender = { id: 7 };
        const window = {};
        h.fromWebContents.mockReturnValue(window);
        ipc("notification-surface-state")({ sender }, { handlers: [ "trilium:reminders" ] });
        expect(report).toHaveBeenCalledExactlyOnceWith(sender, window, [ "trilium:reminders" ]);

        for (const state of [ null, "x", {}, { handlers: "x" }, { handlers: [ "a b" ] },
            { handlers: Array.from({ length: 51 }, (_, index) => `h${index}`) } ]) {
            ipc("notification-surface-state")({ sender }, state);
        }
        h.fromWebContents.mockReturnValue(null);
        ipc("notification-surface-state")({ sender }, { handlers: [] });
        expect(report).toHaveBeenCalledTimes(1);

        h.fromWebContents.mockImplementation(() => {
            throw new Error("destroyed");
        });
        ipc("notification-surface-state")({ sender }, { handlers: [] });
        expect(h.log.error).toHaveBeenCalledWith(
            "System notifications: notification-surface-state failed: internal.");
    });

    it("passes on the results of presses that have the expected form", () => {
        const settle = vi.spyOn(PressRelay.prototype, "settle").mockImplementation(() => {});
        setupSystemNotifications();
        ipc("notification-press-result")({ sender: { id: 7 } }, "press-1", "handled");
        expect(settle).toHaveBeenCalledExactlyOnceWith(7, "press-1", "handled");
        ipc("notification-press-result")({ sender: { id: 7 } }, 1, "handled");
        ipc("notification-press-result")({ sender: { id: 7 } }, "press-1", "done");
        ipc("notification-press-result")({ sender: { id: 7 } }, "press-1", 1);
        expect(settle).toHaveBeenCalledTimes(1);

        settle.mockImplementation(() => {
            throw new Error("gone");
        });
        ipc("notification-press-result")({ sender: { id: 7 } }, "press-1", "failed");
        expect(h.log.error).toHaveBeenCalledWith(
            "System notifications: notification-press-result failed: internal.");
    });

    it("answers the status and the test, follows the option and ends at quit", async () => {
        const end = vi.spyOn(DesktopNotificationChannel.prototype, "end");
        const dispose = vi.spyOn(PressRelay.prototype, "dispose");
        const changed = vi.spyOn(DesktopNotificationChannel.prototype, "onOptionChanged");
        vi.spyOn(DesktopNotificationChannel.prototype, "runTest").mockResolvedValue("busy");
        setupSystemNotifications();

        expect(h.ipcHandle.get("notification-surface-status")?.()).toMatchObject(
            { isOnByDefault: false });
        await expect(h.ipcHandle.get("notification-surface-test")?.()).resolves.toBe("busy");

        h.appOn.get("before-quit")?.();
        expect(end).toHaveBeenCalledTimes(1);
        expect(dispose).toHaveBeenCalledTimes(1);

        const [ listener ] = h.entityListeners;
        listener({ entityName: "options", entity: { name: "theme" } });
        listener({ entityName: "notes", entity: {} });
        expect(changed).not.toHaveBeenCalled();
        listener({ entityName: "options", entity: { name: "systemNotifications" } });
        expect(changed).toHaveBeenCalledTimes(1);
        changed.mockImplementation(() => {
            throw new Error("broken");
        });
        listener({ entityName: "options", entity: { name: "systemNotifications" } });
        expect(h.log.error).toHaveBeenCalledWith("System notifications: option failed: internal.");
    });
});

describe("getStaticUnavailableReason", () => {
    afterEach(() => {
        h.isInstalled = true;
    });

    it("keeps macOS and the Flatpak build out, and Windows builds that left no installer", () => {
        expect(getStaticUnavailableReason({}, "darwin")).toBe("platform");
        expect(getStaticUnavailableReason({ FLATPAK_ID: "org.triliumnotes.Trilium" }, "linux"))
            .toBe("flatpak");
        expect(getStaticUnavailableReason({}, "linux")).toBeUndefined();
        expect(getStaticUnavailableReason({ TRILIUM_ELECTRON_DATA_DIR: "x" }, "linux"))
            .toBeUndefined();
        expect(getStaticUnavailableReason({ TRILIUM_ELECTRON_DATA_DIR: "x" }, "win32"))
            .toBe("portable");
        expect(getStaticUnavailableReason({}, "win32")).toBeUndefined();
        h.isInstalled = false;
        expect(getStaticUnavailableReason({}, "win32")).toBe("not-installed");
        expect(getStaticUnavailableReason({ TRILIUM_SYSTEM_NOTIFICATIONS: "1" }, "win32"))
            .toBeUndefined();
        expect(getStaticUnavailableReason()).toBe(process.platform === "darwin"
            ? "platform" : getStaticUnavailableReason(process.env, process.platform));
    });
});
