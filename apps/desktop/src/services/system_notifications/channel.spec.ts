import type {
    AlertPresentation, NotificationAlert, NotificationFeed, NotificationFeedChange,
    NotificationRenderRequest, SystemNotificationUnavailableReason, TransientNotification,
    TriliumNotification
} from "@triliumnext/commons";
import { summarizeFeed } from "@triliumnext/commons";
import {
    NOTIFICATION_RENDER_FIXTURES
} from "@triliumnext/commons/src/lib/notification_render_fixtures.js";
import {
    DUE_REMINDER_HANDLER, REMINDER_HANDLERS
} from "@triliumnext/commons/src/lib/notifications.js";
import type {
    BackendNotificationPort
} from "@triliumnext/core/src/services/notifications/core_channels.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Listener = (...args: unknown[]) => void;

interface FakeNative {
    options: {
        id: string; title?: string; body?: string; silent?: boolean; actions?: unknown[];
        toastXml?: string; icon?: unknown;
    };
    show: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    emit(event: string, ...args: unknown[]): void;
}

interface FakeWindow {
    isDestroyed(): boolean;
    isVisible(): boolean;
    isMinimized(): boolean;
    setProgressBar: ReturnType<typeof vi.fn>;
    webContents: { getURL(): string };
}

/** A note of becca, as the channel reads it. */
interface FakeNote {
    title: string;
    isProtected: boolean;
    getIcon(): string;
    getLabelValue(name: string): string | null;
}

const h = vi.hoisted(() => ({
    natives: [] as FakeNative[],
    isConstructorThrowing: false,
    isSupported: vi.fn(() => true),
    handleActivation: vi.fn(),
    windows: [] as FakeWindow[],
    /** The windows that the relay of presses knows. */
    relayWindows: [] as unknown[],
    options: {} as Record<string, string>,
    notes: new Map<string, FakeNote>(),
    log: { info: vi.fn(), error: vi.fn() },
    ipcOn: new Map<string, Listener>(),
    ipcHandle: new Map<string, Listener>(),
    appOn: new Map<string, Listener>(),
    getPath: vi.fn((_name: string) => "C:/profile"),
    entityListeners: [] as Listener[],
    registered: [] as unknown[],
    isRegisterThrowing: false,
    fromWebContents: vi.fn(),
    isInstalled: true
}));

vi.mock("electron", () => {
    class FakeNotification {

        static isSupported = () => h.isSupported();
        static handleActivation = (callback: unknown) => h.handleActivation(callback);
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
                whenReady: () => Promise.resolve(),
                getPath: (name: string) => h.getPath(name)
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
        becca: { getNote: (noteId: string) => h.notes.get(noteId) ?? null },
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
        getAllWindows: () => h.relayWindows,
        getMainWindow: () => null,
        showAndFocusWindow: vi.fn(),
        createMainWindow: vi.fn(async () => {})
    }
}));

vi.mock("./presentation.js", async (importOriginal) => {
    const actual = await importOriginal<typeof import("./presentation.js")>();
    return { ...actual, presentNotification: vi.fn(actual.presentNotification) };
});

import { NEUTRAL_ICON_COLOR } from "@triliumnext/commons/src/lib/notes.js";
import type { ActivationArguments, BrowserWindow, NativeImage } from "electron";

import {
    DesktopNotificationChannel, getStaticUnavailableReason, PAUSE_MS, RATE_LIMIT, RATE_WINDOW_MS,
    RECORD_LIMIT, setupSystemNotifications, THROTTLE_MS
} from "./channel.js";
import { type NotificationPicture, NotificationIcons } from "./icons.js";
import {
    ATTENTION_ICON_COLOR, getButtons, getButtonsDigest, getCategoryIcons, isSamePresentation,
    type Presentation, type PresentedIcon, presentNotification
} from "./presentation.js";
import { FAILED_GRACE_MS, SHOW_DEADLINE_MS } from "./presenter.js";
import { CLICK_HOLD_MS, PressRelay, REPEAT_MS } from "./press_relay.js";
import { NotificationRenditions, RENDITION_WAIT_MS } from "./renditions.js";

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

/** A notification of Trilium itself, whose built-in handler runs for it: by default a reminder. */
function card(overrides: Partial<TriliumNotification> = {}, producer = "trilium:reminders") {
    return notification({
        id: `${producer}:r${sequence + 1}`, producer, handler: producer, category: "reminder",
        actions: [ { id: "snooze", caption: "Snooze" }, { id: "dismiss", caption: "Dismiss" } ],
        ...overrides
    });
}

function presentation(overrides: Partial<Presentation>): Presentation {
    return { title: "Changed", body: "Body", isPersistent: false, buttons: [], ...overrides };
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

/** A progress card of a running operation. */
function transient(progress: number): TransientNotification {
    sequence++;
    return {
        id: `t${sequence}`, type: "transient", producer: "trilium:import", title: "Importing",
        createdAt: RAISED_AT, progress
    };
}

function toFeed(
    notifications: TriliumNotification[],
    transients: TransientNotification[] = []
): NotificationFeed {
    return {
        notifications, transients, ...summarizeFeed({ notifications, transients }),
        isComplete: true, limits: { isFull: false, dailyBudgetReached: [] }, isSilent: false
    };
}

/** A port over a feed that the spec sets, which tells its listeners at each change. */
function fakePort(notifications: TriliumNotification[] = []) {
    let feed = toFeed(notifications);
    const listeners = new Set<(change: NotificationFeedChange) => void>();
    const spies = {
        getFeed: vi.fn(() => feed),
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
        /** Changes the feed before the listeners hear of it. */
        store(next: TriliumNotification[]) {
            feed = toFeed(next);
        },
        setFeed(
            next: TriliumNotification[],
            cause: NotificationFeedChange["cause"] = "live",
            transients: TransientNotification[] = []
        ) {
            feed = toFeed(next, transients);
            for (const listener of [ ...listeners ]) {
                listener({
                    feed, cause, isViewWake: true, notifications: [], transients: [],
                    areHandlersChanged: false
                });
            }
        }
    };
}

/** A relay whose presses are a spy, and whose handler names the spec sets. */
function fakeRelay() {
    let names = new Set<string>();
    let isCompanionReady = false;
    const listeners = new Set<(changed: Set<string>) => void>();
    const relay = {
        relay: vi.fn(),
        hasCompanion: () => isCompanionReady,
        hasHandler: (name: string) => names.has(name),
        onHandlersChanged: (listener: (changed: Set<string>) => void) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        }
    };
    return {
        relay,
        /** Sets the handler names that windows report, and tells the listeners what changed. */
        setHandlers(next: string[]) {
            const before = names;
            names = new Set(next);
            isCompanionReady = true;
            const changed = new Set([ ...before, ...names ]
                .filter((name) => before.has(name) !== names.has(name)));
            for (const listener of listeners) {
                listener(changed);
            }
        }
    };
}

/** The pictures of icons: the spec puts them in the cache, and can hold the loads. */
function fakeIcons() {
    const pictures = new Map<string, NotificationPicture>();
    const held: (() => void)[] = [];
    let isHeld = false;
    const keyOf = ({ iconClass, color }: PresentedIcon) => `${iconClass}|${color}`;
    const icons = {
        get: vi.fn((icon: PresentedIcon) => pictures.get(keyOf(icon)) ?? null),
        load: vi.fn((_icon: PresentedIcon) => (isHeld
            ? new Promise<void>((resolve) => held.push(resolve))
            : Promise.resolve()))
    };
    return {
        icons,
        /** Puts the picture of an icon in the cache. */
        put(icon: PresentedIcon) {
            const picture: NotificationPicture = {
                image: { icon } as unknown as NativeImage,
                fileUrl: `file:///icons/${pictures.size}.png`
            };
            pictures.set(keyOf(icon), picture);
            return picture;
        },
        /** Holds each new load until {@link release}, or holds no more. */
        hold(isHolding = true) {
            isHeld = isHolding;
        },
        /** Ends the loads that wait, and gives their number. */
        release() {
            const loads = held.splice(0);
            for (const resolve of loads) {
                resolve();
            }
            return loads.length;
        }
    };
}

/**
 * A window whose render hooks select the notifications with the tag `hooked`. The spec answers
 * its requests.
 */
function fakeHooks() {
    const send = vi.fn((_channel: string, _request: NotificationRenderRequest) => {});
    const window = {
        isVisible: () => true, isMinimized: () => false, webContents: { id: 9, send }
    } as unknown as BrowserWindow;
    let isRegistered = true;
    const renditions = new NotificationRenditions({
        getRenderWindows: ({ tag }) => (isRegistered && tag === "hooked" ? [ window ] : [])
    });
    const requests = () => send.mock.calls.map(([ , request ]) => request);
    return {
        renditions,
        /** The requests that the window got. */
        requests,
        /** Removes the hooks, as when the window closes. */
        remove() {
            isRegistered = false;
        },
        /** Answers a request, by default the last one, and runs the steps that wait for it. */
        async answer(patch: unknown, index = -1) {
            renditions.receive(9, requests().at(index)?.requestId, patch);
            await flush();
        }
    };
}

/** Adds a note to becca. */
function addNote(noteId: string, { color = "#2f855a", isProtected = false } = {}) {
    const note: FakeNote = {
        title: "Title of the note",
        isProtected,
        getIcon: () => "tn-icon bx bx-star",
        getLabelValue: (name) => (name === "color" ? color : null)
    };
    h.notes.set(noteId, note);
    return note;
}

/** A channel over parts that ask no window, except for the parts that the spec gives. */
function createChannel(
    unavailableReason?: SystemNotificationUnavailableReason,
    {
        relay = fakeRelay().relay, icons = fakeIcons().icons, renditions = fakeHooks().renditions
    } = {}
) {
    return new DesktopNotificationChannel(unavailableReason, relay, icons, renditions);
}

function connect(notifications: TriliumNotification[] = [], value = "on") {
    h.options.systemNotifications = value;
    const { relay, setHandlers } = fakeRelay();
    const icons = fakeIcons();
    const hooks = fakeHooks();
    const channel = createChannel(undefined,
        { relay, icons: icons.icons, renditions: hooks.renditions });
    const fake = fakePort(notifications);
    const remove = channel.connect(fake.port);
    return { channel, relay, setHandlers, remove, icons, hooks, ...fake };
}

/** The callback that the channel gave `Notification.handleActivation()`. */
function activation() {
    const callback = h.handleActivation.mock.lastCall?.[0] as
        ((details: ActivationArguments) => void) | undefined;
    if (!callback) {
        throw new Error("The channel does not handle activations");
    }
    return (args: string) => callback({ type: "action", arguments: args });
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

/** Runs the displays that the turns queued, with the waits of their steps that end at once. */
async function flush() {
    for (let turn = 0; turn < 12; turn++) {
        await new Promise<void>((resolve) => queueMicrotask(resolve));
    }
}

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

function appWindow(
    state: Partial<Omit<FakeWindow, "webContents" | "setProgressBar">> & { url?: string } = {}
): FakeWindow {
    return {
        isDestroyed: () => false, isVisible: () => true, isMinimized: () => false,
        ...state,
        setProgressBar: vi.fn(),
        webContents: { getURL: () => state.url ?? APP_URL }
    };
}

/** The values that the channel gave the progress bar of a window. */
function progressOf(window: FakeWindow) {
    return window.setProgressBar.mock.calls.map(([ value ]) => value as number);
}

describe("DesktopNotificationChannel", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.advanceTimersByTime(1000);
        Object.defineProperty(process, "platform", { value: "linux", configurable: true });
        h.natives = [];
        h.isConstructorThrowing = false;
        h.isSupported.mockClear();
        h.handleActivation.mockReset();
        h.isSupported.mockReturnValue(true);
        h.windows = [ appWindow() ];
        h.options = {};
        h.notes.clear();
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
            const { channel } = connect([], "off");
            expect(offer(channel, alertOf(notification()))).toBeNull();
            const unavailable = createChannel("platform");
            h.options.systemNotifications = "on";
            unavailable.connect(fakePort().port);
            expect(offer(unavailable, alertOf(notification()))).toBeNull();
            expect(h.isSupported).not.toHaveBeenCalled();

            const byDefault = connect([], "default");
            expect(offer(byDefault.channel, alertOf(notification())))
                .toEqual({ isShown: true, isSounded: false });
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
                id: `${shown.notificationId}.1`, title: "Title of the notification", body: "",
                silent: true
            });
            expect(native().show).toHaveBeenCalledTimes(1);

            native().emit("show");
            vi.advanceTimersByTime(FAILED_GRACE_MS - 1);
            expect(spies.confirmAlert).not.toHaveBeenCalled();
            vi.advanceTimersByTime(1);
            expect(spies.confirmAlert).toHaveBeenCalledExactlyOnceWith(shown.notificationId);
            expect(spies.releaseAlert).not.toHaveBeenCalled();
            expect(channel.getStatus()).toEqual({
                unavailableReason: undefined, isOnByDefault: true, failure: undefined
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
            const { channel, spies, setFeed } = connect([ read, removed, replaced ]);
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
            expect(spies.releaseAlert).not.toHaveBeenCalled();
        });

        it("follows the feed from its connection to its end, whatever the option", () => {
            const on = connect();
            h.options.systemNotifications = "off";
            on.channel.onOptionChanged();
            expect(on.listeners.size).toBe(1);
            on.channel.end();
            expect(on.listeners.size).toBe(0);

            h.isSupported.mockReturnValue(false);
            for (const following of [ connect([], "default"), connect() ]) {
                expect(following.spies.subscribe).toHaveBeenCalledTimes(1);
                expect(following.listeners.size).toBe(1);
                if (typeof following.remove === "function") {
                    following.remove();
                }
                expect(following.listeners.size).toBe(0);
            }
        });

        it("withdraws an alert claimed just before the option turned off", async () => {
            const shown = notification();
            const { channel, spies } = connect([ shown ]);
            offer(channel, alertOf(shown));
            h.options.systemNotifications = "off";
            channel.onOptionChanged();
            await flush();
            expect(h.natives).toHaveLength(0);
            expect(spies.releaseAlert).toHaveBeenCalledExactlyOnceWith(shown.notificationId);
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
                    presentation({ title: "Changed" }));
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
                    presentation({ title: "Again" }));
                setFeed([ shown ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                native().emit("failed");
                expect(native(1).close).not.toHaveBeenCalled();
                expect(channel.getStatus().failure).toBe("refused");

                vi.mocked(presentNotification).mockReturnValue(
                    presentation({ title: "Changed" }));
                setFeed([ shown ]);
                expect(vi.getTimerCount()).toBe(0);
                vi.mocked(presentNotification).mockReturnValue(
                    presentation({ title: "Last" }));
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
            const original = presentNotification(shown, () => false, null);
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
                    { target: null });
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

    describe("icons", () => {
        const STAR = { iconClass: "tn-icon bx bx-star", color: "#2f855a", isNoteColor: true };
        const BELL = { iconClass: "bx bx-bell", color: NEUTRAL_ICON_COLOR };

        /** A shown notification about a note whose icon is in the cache, with the bell. */
        async function showAboutNote(settlesInMs = 10_000) {
            const note = addNote("note1");
            const shown = notification({ noteId: "note1" });
            const connected = connect([ shown ]);
            connected.icons.put(STAR);
            const bell = connected.icons.put(BELL);
            offer(connected.channel, alertOf(shown), { settlesInMs });
            await flush();
            return { ...connected, note, shown, bell };
        }

        it("shows the icon of the note in its color, once a window drew it", async () => {
            addNote("note1", { color: " #2f855a " });
            const shown = notification({ noteId: "note1" });
            const { channel, icons } = connect([ shown ]);
            icons.hold();
            offer(channel, alertOf(shown));
            await flush();
            expect(h.natives).toHaveLength(0);
            expect(icons.icons.load).toHaveBeenCalledExactlyOnceWith(STAR);
            const star = icons.put(STAR);
            icons.release();
            await flush();
            expect(native().options.icon).toBe(star.image);

            Object.defineProperty(process, "platform", { value: "win32", configurable: true });
            const linked = notification({ link: "#root/note1" });
            const windows = connect([ linked ]);
            const picture = windows.icons.put(STAR);
            offer(windows.channel, alertOf(linked));
            await flush();
            expect(windows.icons.icons.load).not.toHaveBeenCalled();
            expect(native().options.toastXml).toContain(`src="${picture.fileUrl}"`);
        });

        it("shows the icon of the application when no window drew the icon in time", async () => {
            addNote("note1");
            const shown = notification({ noteId: "note1" });
            const { channel, icons } = connect([ shown ]);
            icons.hold();
            offer(channel, alertOf(shown));
            await flush();
            icons.release();
            await flush();
            expect(native().options).not.toHaveProperty("icon");
            expect(icons.icons.load).toHaveBeenCalledTimes(1);
        });

        it("takes its own icon, or the icon of its category without a note's color", async () => {
            addNote("plain", { color: "" });
            const [ own, gone, plain, summary ] = [
                notification({ icon: "bx bx-cog", attentionLevel: "high" }),
                notification({ noteId: "gone" }),
                notification({ noteId: "plain", category: "security" }),
                notification({ category: "reminder" })
            ];
            const { channel, icons } = connect([ own, gone, plain, summary ]);
            const pictures = [ { iconClass: "bx bx-cog", color: ATTENTION_ICON_COLOR }, BELL,
                { iconClass: "tn-icon bx bx-star", color: NEUTRAL_ICON_COLOR },
                { iconClass: "bx bx-alarm", color: NEUTRAL_ICON_COLOR } ].map(icons.put);
            for (const shown of [ own, gone, plain ]) {
                offer(channel, alertOf(shown));
            }
            offer(channel, summaryAlert("summary-1"));
            await flush();
            expect(icons.icons.load).not.toHaveBeenCalled();
            expect(h.natives.map(({ options }) => options.icon))
                .toEqual(pictures.map(({ image }) => image));
        });

        it("shows the icon of the category for an update that makes the notification sensitive "
            + "during the wait", async () => {
            addNote("note1");
            const shown = notification({ noteId: "note1" });
            const { channel, icons, setFeed } = connect([ shown ]);
            const bell = icons.put(BELL);
            icons.hold();
            offer(channel, alertOf(shown));
            await flush();
            setFeed([ { ...shown, sensitive: true, revision: "r2" } ]);
            icons.put(STAR);
            icons.release();
            await flush();
            expect(native().options.icon).toBe(bell.image);
        });

        it("shows the icon of the application for an icon that changed during the wait",
            async () => {
                addNote("note1");
                const shown = notification({ noteId: "note1" });
                const { channel, icons, setFeed } = connect([ shown ]);
                icons.hold();
                offer(channel, alertOf(shown));
                await flush();
                setFeed([ { ...shown, icon: "bx bx-cog" } ]);
                icons.put(STAR);
                icons.release();
                await flush();
                expect(native().options).not.toHaveProperty("icon");
                expect(icons.icons.load).toHaveBeenCalledTimes(1);
            });

        it("claims five alerts of one flush while their icons load, and none after", async () => {
            const alerts = Array.from({ length: RATE_LIMIT + 1 }, () => notification());
            const { channel, icons } = connect(alerts);
            icons.hold();
            const claims = alerts.map((shown) => offer(channel, alertOf(shown)));
            expect(claims.filter(Boolean)).toHaveLength(RATE_LIMIT);
            expect(claims.at(-1)).toBeNull();
            await flush();
            expect(h.natives).toHaveLength(0);
            icons.release();
            await flush();
            expect(h.natives).toHaveLength(RATE_LIMIT);
        });

        it("closes a shown notification at once when it becomes sensitive, and shows the icon "
            + "of its category after the throttle", async () => {
            const { note, shown, bell, setFeed, spies } = await showAboutNote();
            showNative();
            note.isProtected = true;
            setFeed([ { ...shown, revision: "r2" } ]);
            expect(native(0).close).toHaveBeenCalledTimes(1);
            vi.advanceTimersByTime(THROTTLE_MS - FAILED_GRACE_MS - 1);
            expect(h.natives).toHaveLength(1);
            vi.advanceTimersByTime(1);
            expect(native(1).options).toMatchObject({
                id: `${shown.notificationId}.2`, icon: bell.image, silent: true
            });
            showNative(native(1));
            expect(native(0).close).toHaveBeenCalledTimes(1);
            expect(spies.confirmAlert).toHaveBeenCalledTimes(1);
            expect(spies.releaseAlert).not.toHaveBeenCalled();
        });

        it("closes a shown notification at once when it becomes sensitive and loses the title "
            + "of its note", async () => {
            addNote("note1", { color: "" });
            const shown = notification({ noteId: "note1", title: undefined, icon: "bx bx-bell" });
            const { channel, icons, setFeed } = connect([ shown ]);
            icons.put(BELL);
            offer(channel, alertOf(shown));
            await flush();
            expect(native().options.title).toBe("Title of the note");
            showNative();
            setFeed([ { ...shown, sensitive: true, revision: "r2" } ]);
            expect(native(0).close).toHaveBeenCalledTimes(1);
            vi.advanceTimersByTime(THROTTLE_MS);
            expect(native(1).options).toMatchObject({
                title: "Notification", body: "Open Trilium to see the details."
            });
        });

        it("closes a notification at once when it becomes sensitive with the same title and "
            + "icon, and after the throttle when its public text changes", async () => {
            const shown = card({ description: "Private details" });
            const { channel, setFeed } = connect([ shown ]);
            offer(channel, alertOf(shown));
            await flush();
            expect(native().options.body).toBe("Private details");
            showNative();
            // Protecting the note moves the description and the captions to the private text.
            setFeed([ { ...shown, sensitive: true, revision: "r2", description: undefined,
                actions: [ { id: "snooze", caption: "" }, { id: "dismiss", caption: "" } ] } ]);
            expect(native(0).close).toHaveBeenCalledTimes(1);
            vi.advanceTimersByTime(THROTTLE_MS);
            await flush();
            expect(native(1).options).toMatchObject({
                title: native(0).options.title, body: "Open Trilium to see the details."
            });
            expect(native(1).options.actions).toBeUndefined();
            showNative(native(1));

            setFeed([ { ...shown, sensitive: true, revision: "r3", description: undefined,
                title: "Other", actions: [] } ]);
            expect(native(1).close).not.toHaveBeenCalled();
            vi.advanceTimersByTime(THROTTLE_MS);
            await flush();
            expect(native(2).options.title).toBe("Other");
        });

        it("shows a notification whose icon changes again under the throttle", async () => {
            const { note, shown, setFeed, icons } = await showAboutNote();
            showNative();
            const red = icons.put({ ...STAR, color: "red" });
            note.getLabelValue = () => "red";
            setFeed([ { ...shown, revision: "r2" } ]);
            expect(native(0).close).not.toHaveBeenCalled();
            vi.advanceTimersByTime(THROTTLE_MS);
            expect(native(1).options.icon).toBe(red.image);
            showNative(native(1));
            expect(native(0).close).toHaveBeenCalledTimes(1);
        });

        it("draws a changed icon that the cache lacks before it shows the notification again, "
            + "and shows nothing once the user closed it", async () => {
            const { note, shown, setFeed, icons } = await showAboutNote();
            showNative();
            icons.hold();
            note.getLabelValue = () => "red";
            setFeed([ { ...shown, revision: "r2" } ]);
            vi.advanceTimersByTime(THROTTLE_MS);
            expect(icons.icons.load).toHaveBeenLastCalledWith({ ...STAR, color: "red" });
            expect(h.natives).toHaveLength(1);
            const red = icons.put({ ...STAR, color: "red" });
            icons.release();
            await flush();
            expect(native(1).options.icon).toBe(red.image);

            showNative(native(1));
            note.getLabelValue = () => "blue";
            setFeed([ { ...shown, revision: "r3" } ]);
            vi.advanceTimersByTime(THROTTLE_MS);
            native(1).emit("close", { reason: "userCanceled" });
            icons.release();
            await flush();
            expect(icons.icons.load).toHaveBeenLastCalledWith({ ...STAR, color: "blue" });
            expect(h.natives).toHaveLength(2);
        });

        it("shows the icon of the note again when the note is plain again in the throttle",
            async () => {
                const { note, shown, setFeed } = await showAboutNote();
                showNative();
                note.isProtected = true;
                setFeed([ { ...shown, revision: "r2" } ]);
                expect(native(0).close).toHaveBeenCalledTimes(1);
                note.isProtected = false;
                vi.advanceTimersByTime(THROTTLE_MS);
                expect(h.natives).toHaveLength(2);
                expect(native(1).options.icon).toBe(native(0).options.icon);
            });

        it("revokes a notification in flight that becomes sensitive, and its replacement "
            + "takes over the claim", async () => {
            h.windows = [];
            const { shown, bell, setFeed, spies, channel } = await showAboutNote();
            const first = native();
            setFeed([ { ...shown, sensitive: true, revision: "r2" } ]);
            expect(first.close).not.toHaveBeenCalled();
            // The deadline of the revoked object ends nothing, and the throttle ends with it.
            vi.advanceTimersByTime(SHOW_DEADLINE_MS);
            expect(spies.releaseAlert).not.toHaveBeenCalled();
            expect(channel.getStatus().failure).toBeUndefined();
            expect(native(1).options).toMatchObject({ icon: bell.image, silent: false });
            first.emit("show");
            expect(first.close).toHaveBeenCalledTimes(1);
            showNative(native(1));
            expect(spies.confirmAlert).toHaveBeenCalledExactlyOnceWith(shown.notificationId);
            expect(spies.releaseAlert).not.toHaveBeenCalled();
            expect(native(1).close).not.toHaveBeenCalled();
        });

        it("releases the claim once when the replacement of a revoked object does not show",
            async () => {
                const { shown, setFeed, spies, channel } = await showAboutNote();
                setFeed([ { ...shown, sensitive: true, revision: "r2" } ]);
                vi.advanceTimersByTime(THROTTLE_MS + SHOW_DEADLINE_MS);
                expect(spies.releaseAlert).toHaveBeenCalledExactlyOnceWith(shown.notificationId);
                expect(channel.getStatus().failure).toBe("no-answer");
                for (const instance of h.natives) {
                    instance.emit("show");
                    expect(instance.close).toHaveBeenCalledTimes(1);
                }
                setFeed([ { ...shown, sensitive: true, revision: "r3", title: "Other" } ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                expect(h.natives).toHaveLength(2);
                expect(spies.confirmAlert).not.toHaveBeenCalled();
            });

        it("shows no replacement after the end of the claim, and closes one that shows late",
            async () => {
                const late = await showAboutNote(THROTTLE_MS);
                late.setFeed([ { ...late.shown, sensitive: true, revision: "r2" } ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                expect(h.natives).toHaveLength(1);
                native(0).emit("show");
                expect(native(0).close).toHaveBeenCalledTimes(1);
                late.setFeed([ { ...late.shown, sensitive: true, revision: "r3" } ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                expect(h.natives).toHaveLength(1);

                const ended = await showAboutNote(THROTTLE_MS + 1);
                ended.setFeed([ { ...ended.shown, sensitive: true, revision: "r2" } ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                expect(h.natives).toHaveLength(3);
                ended.spies.confirmAlert.mockReturnValue(false);
                showNative();
                expect(native().close).toHaveBeenCalledTimes(1);
                expect([ late, ended ].map(({ spies }) => spies.releaseAlert.mock.calls.length))
                    .toEqual([ 0, 0 ]);
            });

        it("asks a window for the icons of the categories while the surface is on", () => {
            const { channel, icons } = connect([], "off");
            channel.prefetchIcons();
            expect(icons.icons.load).not.toHaveBeenCalled();
            h.options.systemNotifications = "on";
            channel.onOptionChanged();
            expect(icons.icons.load.mock.calls.map(([ icon ]) => icon))
                .toEqual(getCategoryIcons());

            const unavailable = fakeIcons();
            createChannel("platform", { icons: unavailable.icons }).prefetchIcons();
            expect(unavailable.icons.load).not.toHaveBeenCalled();
        });
    });

    describe("progress", () => {
        afterEach(() => {
            vi.unstubAllEnvs();
        });

        it("shows the progress of a stored notification, as a bar on Windows", async () => {
            const shown = notification({ progress: 0.45 });
            const linux = connect([ shown ]);
            offer(linux.channel, alertOf(shown));
            await flush();
            expect(native().options.body).toBe("45% complete");

            Object.defineProperty(process, "platform", { value: "win32", configurable: true });
            const windows = connect([ shown ]);
            offer(windows.channel, alertOf(shown));
            await flush();
            expect(native().options.toastXml)
                .toContain("<progress value=\"0.45\" status=\"In progress\"/>");
        });

        it("keeps the first progress where the banner comes back, with its buttons current",
            async () => {
                vi.stubEnv("XDG_CURRENT_DESKTOP", "ubuntu:GNOME");
                const [ window ] = h.windows;
                const shown = card({ progress: 0.2 });
                const { channel, relay, spies, setFeed } = connect([ shown ]);
                offer(channel, alertOf(shown));
                await flush();
                showNative();
                expect(native().options.body).toContain("20% complete");

                spies.find.mockClear();
                setFeed([ { ...shown, progress: 0.6, revision: "r2" } ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                expect(h.natives).toHaveLength(1);
                expect(spies.find).not.toHaveBeenCalled();
                expect(progressOf(window)).toEqual([ 0.2, 0.6 ]);
                native().emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                    target: { id: shown.id, raisedAt: RAISED_AT }, handler: "trilium:reminders",
                    action: { index: 0, id: "snooze", revision: "r2" }
                });
            });

        it("shows nothing again for a refresh that reads a newer progress than the feed",
            async () => {
                vi.stubEnv("XDG_CURRENT_DESKTOP", "KDE");
                const shown = card({ progress: 0.2 });
                const { channel, relay, spies, setFeed } = connect([ shown ]);
                offer(channel, alertOf(shown));
                await flush();
                showNative();
                setFeed([ { ...shown, attentionLevel: "high" } ]);
                spies.find.mockReturnValueOnce({ ...shown, progress: 0.9, revision: "r3" });
                vi.advanceTimersByTime(THROTTLE_MS);
                expect(h.natives).toHaveLength(1);
                native().emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                    target: { id: shown.id, raisedAt: RAISED_AT }, handler: "trilium:reminders",
                    action: { index: 0, id: "snooze", revision: "r3" }
                });
            });

        it("shows the current progress on Windows when another part changes", async () => {
            Object.defineProperty(process, "platform", { value: "win32", configurable: true });
            vi.stubEnv("XDG_CURRENT_DESKTOP", "XFCE");
            const shown = notification({ progress: 0.2 });
            const { channel, setFeed } = connect([ shown ]);
            offer(channel, alertOf(shown));
            await flush();
            showNative();
            setFeed([ { ...shown, progress: -1 } ]);
            vi.advanceTimersByTime(THROTTLE_MS);
            await flush();
            expect(h.natives).toHaveLength(1);

            setFeed([ { ...shown, progress: 0.7, attentionLevel: "high" } ]);
            vi.advanceTimersByTime(THROTTLE_MS);
            await flush();
            expect(h.natives).toHaveLength(2);
            expect(native().options.toastXml).toContain("<progress value=\"0.7\"");
        });

        it("follows each change of the progress on other systems, under the throttle",
            async () => {
                vi.stubEnv("XDG_CURRENT_DESKTOP", "XFCE");
                const shown = notification({ progress: 0.2 });
                const { channel, setFeed } = connect([ shown ]);
                offer(channel, alertOf(shown));
                await flush();
                showNative();
                setFeed([ { ...shown, progress: 0.204 } ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                await flush();
                expect(h.natives).toHaveLength(1);

                setFeed([ { ...shown, progress: -1 } ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                await flush();
                expect(h.natives).toHaveLength(2);
                expect(native().options).toMatchObject({ body: "In progress", silent: true });
            });

        it("shows the progress of the feed on the taskbar of each window of the application",
            () => {
                const [ app, capture, closed ] = [ appWindow(),
                    appWindow({ url: "file:///trilium/capture.html" }),
                    appWindow({ isDestroyed: () => true }) ];
                h.windows = [ app, capture, closed ];
                const { setFeed } = connect([ notification({ progress: 0.3 }) ]);
                setFeed([], "live", [ transient(-1) ]);
                setFeed([ notification({ progress: 0.6 }) ], "live", [ transient(-1) ]);
                setFeed([ notification({ progress: 0.6 }) ], "live", [ transient(0.2) ]);
                setFeed([], "live", [ transient(0.333) ]);
                setFeed([], "live", [ transient(0.334) ]);
                setFeed([], "live", [ transient(0.004) ]);
                setFeed([], "failed", [ transient(0.5) ]);
                expect(progressOf(app)).toEqual([ 0.3, 2, 0.6, 0.33, -1 ]);
                expect(progressOf(capture)).toEqual([]);
                expect(progressOf(closed)).toEqual([]);
                // A progress card never alerts, so it shows no system notification.
                expect(h.natives).toHaveLength(0);
            });

        it("shows the progress whatever the option, and sets it on a window that shows", () => {
            const [ app ] = h.windows;
            const { channel, setFeed } = connect([ notification({ progress: 0.3 }) ], "default");
            const showOn = (window: FakeWindow) =>
                channel.showProgressOn(window as unknown as BrowserWindow);
            h.options.systemNotifications = "off";
            channel.onOptionChanged();
            setFeed([ notification({ progress: 0.5 }) ]);
            const [ shown, closed ] = [ appWindow(), appWindow({ isDestroyed: () => true }) ];
            showOn(shown);
            showOn(closed);
            expect(progressOf(app)).toEqual([ 0.3, 0.5 ]);
            expect(progressOf(shown)).toEqual([ 0.5 ]);
            expect(progressOf(closed)).toEqual([]);
            channel.end();
            expect(progressOf(app)).toEqual([ 0.3, 0.5, -1 ]);

            // The Dock of macOS shows it too, where system notifications are unavailable.
            const unavailable = createChannel("platform");
            const remove = unavailable.connect(fakePort([ notification({ progress: 0.7 }) ]).port);
            expect(progressOf(app).at(-1)).toBe(0.7);
            if (typeof remove === "function") {
                remove();
            }
            expect(progressOf(app).at(-1)).toBe(-1);
        });

        it("removes the progress of the last window of the application as it closes", () => {
            const [ first, second ] = [ appWindow(), appWindow() ];
            const capture = appWindow({ url: "file:///trilium/capture.html" });
            h.windows = [ first, second, capture ];
            const { channel } = connect([ notification({ progress: 0.3 }) ]);
            const close = (window: FakeWindow) =>
                channel.removeProgressOnClose(window as unknown as BrowserWindow);
            close(first);
            h.windows = [ second, capture ];
            close(second);
            expect(progressOf(first)).toEqual([ 0.3 ]);
            expect(progressOf(second)).toEqual([ 0.3, -1 ]);
            expect(progressOf(capture)).toEqual([]);
        });

        it("logs a read of the feed that throws, and still follows the feed", () => {
            h.options.systemNotifications = "on";
            const channel = createChannel();
            const fake = fakePort();
            fake.spies.getFeed.mockImplementationOnce(() => {
                throw new Error("broken");
            });
            expect(() => channel.connect(fake.port)).not.toThrow();
            expect(h.log.error).toHaveBeenCalledWith(
                "System notifications: the step progress failed: internal.");
            fake.setFeed([ notification({ progress: 0.4 }) ]);
            expect(progressOf(h.windows[0])).toEqual([ 0.4 ]);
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

    describe("buttons", () => {
        const target = (shown: TriliumNotification) => ({ id: shown.id, raisedAt: RAISED_AT });

        it.each(REMINDER_HANDLERS)("shows the buttons of a card of %s before a window reports, and "
            + "passes a press of one once", async (handler) => {
            const shown = card({ handler });
            const { channel, relay } = connect([ shown ]);
            offer(channel, alertOf(shown));
            await flush();
            expect(native().options.actions).toEqual([
                { type: "button", text: "Snooze" }, { type: "button", text: "Dismiss" }
            ]);
            showNative();
            native().emit("action", { actionIndex: 1 }, 1);
            native().emit("action", { actionIndex: 1 }, 1);
            expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                target: target(shown), handler,
                action: { index: 1, id: "dismiss", revision: "r1" }
            });
        });

        it("shows the third button of a task's due date, and passes a press of it", async () => {
            const shown = card({ handler: DUE_REMINDER_HANDLER, actions: [
                { id: "snooze", caption: "Snooze" }, { id: "dismiss", caption: "Dismiss" },
                { id: "mark", caption: "Mark as..." }
            ] });
            const { channel, relay } = connect([ shown ]);
            offer(channel, alertOf(shown));
            await flush();
            expect(native().options.actions).toEqual([ "Snooze", "Dismiss", "Mark as..." ]
                .map((text) => ({ type: "button", text })));
            showNative();
            native().emit("action", { actionIndex: 2 }, 2);
            expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                target: target(shown), handler: DUE_REMINDER_HANDLER,
                action: { index: 2, id: "mark", revision: "r1" }
            });
        });

        it("shows the buttons of a script whose handler a window runs, and passes a press of one",
            async () => {
                const scripted = notification({ handler: "my-handler",
                    actions: [ { id: "go", caption: "Go" } ] });
                const { channel, relay, setHandlers } = connect([ scripted ]);
                setHandlers([ "my-handler" ]);
                offer(channel, alertOf(scripted));
                await flush();
                expect(native().options.actions).toEqual([ { type: "button", text: "Go" } ]);
                showNative();
                native().emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                    target: target(scripted), handler: "my-handler",
                    action: { index: 0, id: "go", revision: "r1" }
                });
            });

        it("adds and removes the buttons as windows report the handler, with no change of the feed",
            async () => {
                const shown = card({}, "trilium:other");
                const unrelated = card({}, "trilium:third");
                const { channel, setHandlers, spies } = connect([ shown, unrelated ]);
                offer(channel, alertOf(shown));
                offer(channel, alertOf(unrelated));
                await flush();
                showNative(native(0));
                showNative(native(1));
                expect(native(0).options.actions).toBeUndefined();

                setHandlers([ "trilium:other" ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                await flush();
                expect(h.natives).toHaveLength(3);
                expect(native().options).toMatchObject({ id: `${shown.notificationId}.2`,
                    silent: true });
                expect(native().options.actions).toHaveLength(2);
                showNative();
                expect(native(0).close).toHaveBeenCalledTimes(1);

                // A reload that reports the handler again within its grace changes no name.
                spies.find.mockClear();
                setHandlers([ "trilium:other" ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                await flush();
                expect(h.natives).toHaveLength(3);
                expect(spies.find).not.toHaveBeenCalled();

                setHandlers([]);
                vi.advanceTimersByTime(THROTTLE_MS);
                await flush();
                expect(h.natives).toHaveLength(4);
                expect(native().options.actions).toBeUndefined();
            });

        it("keeps the buttons working when only the revision changes", async () => {
            const [ shown, inFlight ] = [ card(), card() ];
            const { channel, relay, setFeed } = connect([ shown, inFlight ]);
            offer(channel, alertOf(shown));
            offer(channel, alertOf(inFlight));
            await flush();
            showNative(native(0));
            setFeed([ { ...shown, revision: "r2" }, { ...inFlight, revision: "r2" } ]);
            showNative(native(1));
            vi.advanceTimersByTime(THROTTLE_MS);
            expect(h.natives).toHaveLength(2);

            native(0).emit("action", { actionIndex: 0 }, 0);
            native(1).emit("action", { actionIndex: 0 }, 0);
            const snooze = { index: 0, id: "snooze", revision: "r2" };
            expect(relay.relay.mock.calls).toEqual([
                [ { target: target(shown), handler: "trilium:reminders", action: snooze } ],
                [ { target: target(inFlight), handler: "trilium:reminders", action: snooze } ]
            ]);
        });

        it("takes the revision that a refresh reads, when it shows the same", async () => {
            const shown = card();
            const { channel, relay, spies, setFeed } = connect([ shown ]);
            offer(channel, alertOf(shown));
            await flush();
            showNative();
            setFeed([ { ...shown, attentionLevel: "high" } ]);
            spies.find.mockReturnValueOnce({ ...shown, revision: "r3" });
            vi.advanceTimersByTime(THROTTLE_MS);
            expect(h.natives).toHaveLength(1);
            native().emit("action", { actionIndex: 0 }, 0);
            expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                target: target(shown), handler: "trilium:reminders",
                action: { index: 0, id: "snooze", revision: "r3" }
            });
        });

        it("keeps the old revision on the buttons of a toast whose replacement waits", async () => {
            const shown = card();
            const { channel, relay, setFeed } = connect([ shown ]);
            offer(channel, alertOf(shown));
            await flush();
            showNative();
            setFeed([ { ...shown, revision: "r2", attentionLevel: "high" } ]);
            vi.advanceTimersByTime(THROTTLE_MS);
            await flush();
            expect(h.natives).toHaveLength(2);
            setFeed([ { ...shown, revision: "r3", attentionLevel: "high" } ]);
            native(0).emit("action", { actionIndex: 0 }, 0);
            expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                target: target(shown), handler: "trilium:reminders",
                action: { index: 0, id: "snooze", revision: "r1" }
            });
        });

        it("shows a notification again when an action changes under the same caption",
            async () => {
                const [ shown, replaced ] = [ card(), card() ];
                const { channel, relay, setFeed } = connect([ shown, replaced ]);
                offer(channel, alertOf(shown));
                offer(channel, alertOf(replaced));
                await flush();
                showNative(native(0));
                showNative(native(1));
                const later = { revision: "r2",
                    actions: [ { id: "later", caption: "Snooze" }, { id: "x", caption: "X" } ] };
                setFeed([ { ...shown, ...later }, { ...replaced, ...later } ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                await flush();
                expect(h.natives).toHaveLength(4);

                // The old notification of the first is pressed before its replacement shows.
                native(0).emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                    target: target(shown), handler: "trilium:reminders",
                    action: { index: 0, id: "snooze", revision: "r1" }
                });
                expect(native(2).close).not.toHaveBeenCalled();
                native(2).emit("show");
                expect(native(2).close).toHaveBeenCalledTimes(1);

                // A late press of the old notification of the second presses nothing.
                showNative(native(3));
                expect(native(1).close).toHaveBeenCalledTimes(1);
                native(1).emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledTimes(1);
            });

        it("passes the place of a button that the presentation lacks as a focus", async () => {
            const shown = card();
            const { channel, relay } = connect([ shown ]);
            offer(channel, alertOf(shown));
            await flush();
            showNative();
            native().emit("action", { actionIndex: 2 }, 2);
            expect(relay.relay).toHaveBeenCalledExactlyOnceWith({ target: null });
        });
    });

    describe("activations", () => {
        const target = (shown: TriliumNotification) => ({ id: shown.id, raisedAt: RAISED_AT });

        beforeEach(() => {
            Object.defineProperty(process, "platform", { value: "win32", configurable: true });
        });

        /** The arguments of a button of a toast, with the digest of a notification's buttons. */
        function buttonArgs(nativeId: string, position: number, shown: TriliumNotification) {
            return `type=action&action=${position}&tag=${nativeId}`
                + `&buttons=${getButtonsDigest(getButtons(shown))}`;
        }

        it("handles activations once a companion listens, on Windows only", () => {
            const { channel, setHandlers } = connect([], "off");
            setHandlers([ "trilium:reminders" ]);
            expect(h.handleActivation).not.toHaveBeenCalled();
            h.options.systemNotifications = "on";
            channel.onOptionChanged();
            expect(h.handleActivation).toHaveBeenCalledTimes(1);

            const enabled = connect();
            expect(h.handleActivation).toHaveBeenCalledTimes(1);
            enabled.setHandlers([ "trilium:reminders" ]);
            enabled.setHandlers([ "trilium:reminders", "x" ]);
            expect(h.handleActivation).toHaveBeenCalledTimes(2);

            const ready = connect();
            ready.setHandlers([]);
            h.isSupported.mockReturnValue(false);
            connect().setHandlers([]);
            h.isSupported.mockReturnValue(true);
            Object.defineProperty(process, "platform", { value: "linux", configurable: true });
            connect().setHandlers([]);
            expect(h.handleActivation).toHaveBeenCalledTimes(3);

            Object.defineProperty(process, "platform", { value: "win32", configurable: true });
            h.handleActivation.mockImplementationOnce(() => {
                throw new Error("no presenter");
            });
            connect().setHandlers([]);
            expect(h.log.error).toHaveBeenCalledWith(
                "System notifications: activation failed: internal.");
        });

        it("runs a press of a shown toast once, whether as an activation or as its event",
            async () => {
                const shown = card();
                const { channel, relay, setHandlers, setFeed } = connect([ shown ]);
                setHandlers([ "trilium:reminders" ]);
                offer(channel, alertOf(shown));
                await flush();
                expect(native().options.toastXml).toContain(
                    `${shown.notificationId}.1&amp;buttons=`);
                showNative();
                const activate = activation();
                activate(buttonArgs(`${shown.notificationId}.1`, 1, shown));
                activate(buttonArgs(`${shown.notificationId}.1`, 1, shown));
                native().emit("action", { actionIndex: 1 }, 1);
                native().emit("action", { actionIndex: 1 }, 1);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                    target: target(shown), handler: "trilium:reminders",
                    action: { index: 1, id: "dismiss", revision: "r1" }
                });
                setFeed([]);
                expect(native().close).not.toHaveBeenCalled();
            });

        it("relays a late activation of a replaced toast only while it names the same buttons",
            async () => {
                const shown = card();
                const { channel, relay, setHandlers, setFeed } = connect([ shown ]);
                setHandlers([ "trilium:reminders" ]);
                offer(channel, alertOf(shown));
                await flush();
                showNative();
                setFeed([ { ...shown, revision: "r2", attentionLevel: "high" } ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                await flush();
                showNative();
                expect(native(0).close).toHaveBeenCalledTimes(1);

                const old = `${shown.notificationId}.1`;
                activation()(buttonArgs(old, 0, shown));
                expect(relay.relay).toHaveBeenLastCalledWith({
                    target: target(shown), handler: "trilium:reminders",
                    action: { index: 0, id: "snooze", revision: "r2" }
                });
                vi.advanceTimersByTime(REPEAT_MS);
                activation()(buttonArgs(old, 0, card({ actions: [
                    { id: "snooze", caption: "Later" } ] })));
                expect(relay.relay).toHaveBeenLastCalledWith({ target: null });
            });

        it("relays a press on a toast that an ended process left, once", () => {
            const shown = card();
            const foreign = notification({ handler: "trilium:reminders" });
            const { relay, setHandlers } = connect([ shown, foreign ]);
            setHandlers([ "trilium:reminders" ]);
            const activate = activation();
            activate(`type=click&tag=${foreign.notificationId}.1`);
            vi.advanceTimersByTime(CLICK_HOLD_MS);
            expect(relay.relay).toHaveBeenCalledExactlyOnceWith(
                { target: target(foreign), handler: undefined });
            relay.relay.mockClear();

            activate(`type=click&tag=${shown.notificationId}.3`);
            activate(buttonArgs(`${shown.notificationId}.3`, 0, shown));
            activate(buttonArgs(`${shown.notificationId}.3`, 0, shown));
            vi.advanceTimersByTime(CLICK_HOLD_MS);
            expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                target: target(shown), handler: "trilium:reminders",
                action: { index: 0, id: "snooze", revision: "r1" }
            });

            activate(`type=click&tag=${shown.notificationId}.4`);
            expect(relay.relay).toHaveBeenCalledTimes(1);
            vi.advanceTimersByTime(CLICK_HOLD_MS);
            expect(relay.relay).toHaveBeenLastCalledWith(
                { target: target(shown), handler: "trilium:reminders" });
        });

        it("checks an activation against the toast on screen while its replacement waits",
            async () => {
                const shown = card();
                const { channel, relay, setHandlers, setFeed } = connect([ shown ]);
                setHandlers([ "trilium:reminders" ]);
                offer(channel, alertOf(shown));
                await flush();
                showNative();
                setFeed([ { ...shown, revision: "r2",
                    actions: [ { id: "later", caption: "Later" } ] } ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                await flush();
                expect(h.natives).toHaveLength(2);
                activation()(buttonArgs(`${shown.notificationId}.1`, 0, shown));
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                    target: target(shown), handler: "trilium:reminders",
                    action: { index: 0, id: "snooze", revision: "r1" }
                });
            });

        it("checks an activation of a toast closed as it became sensitive against its buttons",
            async () => {
                addNote("note1");
                const shown = card({ noteId: "note1" });
                const { channel, relay, setHandlers, setFeed } = connect([ shown ]);
                setHandlers([ "trilium:reminders" ]);
                offer(channel, alertOf(shown));
                await flush();
                showNative();
                setFeed([ { ...shown, sensitive: true, revision: "r2" } ]);
                expect(native(0).close).toHaveBeenCalledTimes(1);
                expect(h.natives).toHaveLength(1);
                activation()(buttonArgs(`${shown.notificationId}.1`, 0, shown));
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                    target: target(shown), handler: "trilium:reminders",
                    action: { index: 0, id: "snooze", revision: "r1" }
                });
            });

        it("checks an activation of a replacement against its own buttons before its grace ends",
            async () => {
                const shown = card();
                const { channel, relay, setHandlers, setFeed } = connect([ shown ]);
                setHandlers([ "trilium:reminders" ]);
                offer(channel, alertOf(shown));
                await flush();
                showNative();
                const changed = { ...shown, revision: "r2",
                    actions: [ { id: "later", caption: "Later" } ] };
                setFeed([ changed ]);
                vi.advanceTimersByTime(THROTTLE_MS);
                await flush();
                native().emit("show");
                activation()(buttonArgs(`${shown.notificationId}.2`, 0, changed));
                native().emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith({
                    target: target(shown), handler: "trilium:reminders",
                    action: { index: 0, id: "later", revision: "r2" }
                });
            });

        it("only focuses a window for an activation that names nothing it can run", async () => {
            const shown = card();
            const { channel, relay, setHandlers } = connect([ shown ]);
            setHandlers([ "trilium:reminders" ]);
            const activate = activation();
            const other = card({ actions: [ { id: "snooze", caption: "Later" } ] });
            activate(buttonArgs(`${shown.notificationId}.5`, 0, other));
            activate(buttonArgs("aaaaaaaaaaaa000000001.1", 0, shown));
            activate("type=click&tag=a b.1");
            activate("");
            offer(channel, summaryAlert("summary-1"));
            await flush();
            activate("type=click&tag=summary-1.1");
            vi.advanceTimersByTime(CLICK_HOLD_MS);
            expect(relay.relay.mock.calls).toEqual(
                Array.from({ length: 5 }, () => [ { target: null } ]));
        });

        it("relays a click of an activation without a feed after the channel ends", () => {
            const shown = card();
            const { relay, setHandlers, remove } = connect([ shown ]);
            setHandlers([ "trilium:reminders" ]);
            if (typeof remove === "function") {
                remove();
            }
            activation()(`type=click&tag=${shown.notificationId}.1`);
            vi.advanceTimersByTime(CLICK_HOLD_MS);
            expect(relay.relay).toHaveBeenCalledExactlyOnceWith({ target: null });
        });

        it("drops the clicks that wait at the end", () => {
            const shown = card();
            const { channel, relay, setHandlers } = connect([ shown ]);
            setHandlers([ "trilium:reminders" ]);
            activation()(`type=click&tag=${shown.notificationId}.1`);
            channel.end();
            vi.advanceTimersByTime(CLICK_HOLD_MS);
            expect(relay.relay).not.toHaveBeenCalled();
        });
    });

    describe("render hooks", () => {
        const HINT = "Open Trilium to see the details.";

        /** The titles of the system notifications so far. */
        const titles = () => h.natives.map(({ options }) => options.title);

        /** Lets `ms` pass, and runs the steps that follow. */
        async function pass(ms: number) {
            vi.advanceTimersByTime(ms);
            await flush();
        }

        /** Runs the refresh that waits for the end of the throttle. */
        async function runRefresh() {
            vi.advanceTimersToNextTimer();
            await flush();
        }

        /** A reminder that the system shows with the title of a hook, "A!" in place of "A". */
        async function showHooked(overrides: Partial<TriliumNotification> = {}) {
            const shown = card({ tag: "hooked", title: "A", ...overrides });
            const connected = connect([ shown ]);
            offer(connected.channel, alertOf(shown));
            await flush();
            await connected.hooks.answer({ title: "A!" });
            showNative();
            return {
                ...connected,
                shown,
                /** The reminder with another title and revision. */
                change: (
                    title: string, revision: string, more: Partial<TriliumNotification> = {}
                ) => ({ ...shown, title, revision, ...more })
            };
        }

        /** The press that the relay gets for the first action of a reminder. */
        function pressOf(shown: TriliumNotification, revision: string, id = "snooze") {
            return {
                target: { id: shown.id, raisedAt: RAISED_AT }, handler: "trilium:reminders",
                action: { index: 0, id, revision }
            };
        }

        it("asks a window before the picture of the icon, and shows what the window made",
            async () => {
                const shown = notification({ tag: "hooked", description: "Files of June" });
                const { channel, icons, hooks } = connect([ shown ]);
                icons.hold();
                offer(channel, alertOf(shown));
                await flush();
                expect(hooks.requests()).toEqual([ {
                    requestId: expect.any(String), id: shown.id, raisedAt: RAISED_AT,
                    revision: "r1",
                    base: { title: shown.title, description: "Files of June", icon: "bx bx-bell" }
                } ]);
                expect(icons.icons.load).not.toHaveBeenCalled();

                const star = { iconClass: "bx bx-star", color: NEUTRAL_ICON_COLOR };
                await hooks.answer({ title: "Copied", icon: star.iconClass });
                expect(icons.icons.load).toHaveBeenCalledExactlyOnceWith(star);
                expect(h.natives).toHaveLength(0);
                const picture = icons.put(star);
                icons.release();
                await flush();
                expect(native().options).toEqual({
                    id: `${shown.notificationId}.1`, title: "Copied", body: "Files of June",
                    icon: picture.image, silent: true
                });
                expect(hooks.requests()).toHaveLength(1);
            });

        it("shows the base without an answer in time, and asks about no other notification",
            async () => {
                const hooked = notification({ tag: "hooked" });
                const other = notification({ category: "reminder" });
                const { channel, hooks } = connect([ hooked, other ]);
                offer(channel, alertOf(other));
                offer(channel, summaryAlert("summary-1"));
                await flush();
                expect(h.natives).toHaveLength(2);
                expect(hooks.requests()).toHaveLength(0);

                offer(channel, alertOf(hooked));
                await flush();
                await pass(RENDITION_WAIT_MS - 1);
                expect(h.natives).toHaveLength(2);
                await pass(1);
                expect(native().options.title).toBe(hooked.title);
                expect(hooks.requests()).toHaveLength(1);
            });

        it("asks again only when the base looks different, and shows only another result",
            async () => {
                const { shown, change, setFeed, hooks, icons, relay } = await showHooked();
                setFeed([ shown, notification() ]);
                setFeed([ change("A", "r2"), notification() ]);
                expect(vi.getTimerCount()).toBe(0);
                expect(hooks.requests()).toHaveLength(1);

                setFeed([ change("B", "r3") ]);
                await runRefresh();
                expect(hooks.requests().at(-1)).toMatchObject({
                    revision: "r3", base: { title: "B" }
                });
                await hooks.answer({ title: "A!" });
                expect(titles()).toEqual([ "A!" ]);
                expect(icons.icons.load).toHaveBeenCalledTimes(1);
                // The one on screen has the base of B now.
                setFeed([ change("B", "r4") ]);
                expect(vi.getTimerCount()).toBe(0);

                setFeed([ change("C", "r5") ]);
                await runRefresh();
                await hooks.answer({ title: "C!" });
                expect(hooks.requests()).toHaveLength(3);
                expect(native().options).toMatchObject({
                    id: `${shown.notificationId}.2`, title: "C!", silent: true
                });
                showNative();
                expect(native(0).close).toHaveBeenCalledTimes(1);
                setFeed([ change("C", "r6") ]);
                native().emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith(pressOf(shown, "r6"));
                expect(titles()).toEqual([ "A!", "C!" ]);
            });

        it("runs the stored actions of a toast that shows the title of a hook, also once it closed "
            + "and after a restart", async () => {
            Object.defineProperty(process, "platform", { value: "win32", configurable: true });
            const { shown, change, relay, setFeed, setHandlers } = await showHooked();
            const args = `type=action&action=0&tag=${shown.notificationId}.1`
                + `&buttons=${getButtonsDigest(getButtons(shown))}`;
            expect(native().options.toastXml).toContain("<text>A!</text>");
            expect(native().options.toastXml).toContain(args.replaceAll("&", "&amp;"));
            setHandlers([ "trilium:reminders" ]);
            setFeed([ change("A", "r2") ]);
            setFeed([ change("A", "r3", { sensitive: true }) ]);
            expect(native().close).toHaveBeenCalledTimes(1);
            activation()(args);
            expect(relay.relay).toHaveBeenCalledExactlyOnceWith(pressOf(shown, "r2"));

            const restarted = connect([ shown ]);
            restarted.setHandlers([ "trilium:reminders" ]);
            activation()(args);
            expect(restarted.relay.relay).toHaveBeenCalledExactlyOnceWith(pressOf(shown, "r1"));
            expect(restarted.hooks.requests()).toHaveLength(0);
        });

        describe.each([ "with an update", "with its note" ])("of a notification that becomes "
            + "sensitive %s", (cause) => {
            /** A plain notification, and a change to a sensitive one that looks the same. */
            function plainNotification() {
                const note = addNote("note1", { color: "" });
                const plain = notification({
                    tag: "hooked", noteId: "note1", icon: "bx bx-bell",
                    ...cause === "with an update" ? { description: HINT } : {}
                });
                const before = presentNotification(plain, () => false,
                    { icon: "bx bx-bell", isProtected: false });
                return {
                    plain,
                    /** Its body before and after the change. */
                    body: before.body,
                    makeSensitive() {
                        note.isProtected = true;
                        const sensitive: TriliumNotification = cause === "with its note"
                            ? plain
                            : { ...plain, description: undefined, sensitive: true, revision: "r2" };
                        expect(isSamePresentation(before, presentNotification(sensitive,
                            () => false, { icon: "bx bx-bell", isProtected: true }), true))
                            .toBe(true);
                        return [ sensitive ];
                    }
                };
            }

            it.each([ "on screen", "in flight" ])("closes the title of a hook %s at once, and "
                + "shows the public text", async (place) => {
                const { plain, body, makeSensitive } = plainNotification();
                const { channel, hooks, setFeed } = connect([ plain ]);
                offer(channel, alertOf(plain));
                await flush();
                await hooks.answer({ title: "Secret" });
                expect(native().options).toMatchObject({ title: "Secret", body });
                if (place === "on screen") {
                    showNative();
                }
                setFeed(makeSensitive());
                if (place === "in flight") {
                    expect(native(0).close).not.toHaveBeenCalled();
                    native(0).emit("show");
                }
                expect(native(0).close).toHaveBeenCalledTimes(1);

                await pass(THROTTLE_MS);
                expect(native(1).options).toEqual({
                    id: `${plain.notificationId}.2`, title: plain.title, body, silent: true
                });
                expect(h.natives).toHaveLength(2);
                expect(hooks.requests()).toHaveLength(1);
            });

            it("closes the title of a hook at a refresh that reads the change before its wake",
                async () => {
                    const { plain, body, makeSensitive } = plainNotification();
                    const { channel, hooks, setFeed, store } = connect([ plain ]);
                    offer(channel, alertOf(plain));
                    await flush();
                    await hooks.answer({ title: "Secret" });
                    showNative();
                    setFeed([ { ...plain, title: "Other", revision: "r3" } ]);
                    store(makeSensitive());
                    await runRefresh();
                    expect(native(0).close).toHaveBeenCalledTimes(1);
                    expect(h.natives).toHaveLength(2);
                    expect(native(1).options).toMatchObject({ title: plain.title, body });
                    expect(hooks.requests()).toHaveLength(1);
                });

            it.each([ "answer", "picture" ])("shows the public text after a wait for the %s, and "
                + "asks nothing again", async (wait) => {
                const { plain, makeSensitive } = plainNotification();
                const { channel, hooks, icons, setFeed } = connect([ plain ]);
                icons.hold();
                offer(channel, alertOf(plain));
                await flush();
                const answer = { title: "Secret", icon: "bx bx-star" };
                if (wait === "picture") {
                    await hooks.answer(answer);
                }
                setFeed(makeSensitive());
                if (wait === "answer") {
                    await hooks.answer(answer);
                } else {
                    icons.release();
                    await flush();
                }
                const bell = { iconClass: "bx bx-bell", color: NEUTRAL_ICON_COLOR };
                expect(icons.icons.load).toHaveBeenLastCalledWith(bell);
                expect(h.natives).toHaveLength(0);
                const picture = icons.put(bell);
                icons.release();
                await flush();
                expect(titles()).toEqual([ plain.title ]);
                expect(native().options.icon).toBe(picture.image);
                expect(hooks.requests()).toHaveLength(1);
            });
        });

        describe("of a notification that changes during a wait", () => {
            it.each([
                [ "answer", "its first display" ], [ "picture", "its first display" ],
                [ "answer", "a refresh" ], [ "picture", "a refresh" ]
            ])("asks again after the wait for the %s of %s, and shows the newest revision", async (
                wait, step
            ) => {
                // Windows compares no progress of two presentations.
                Object.defineProperty(process, "platform", { value: "win32", configurable: true });
                const shown = card({ tag: "hooked", title: "A", progress: 0.1 });
                const { channel, hooks, icons, relay, setFeed, store } = connect([ shown ]);
                const [ first, ...later ]: TriliumNotification[] = [
                    { ...shown, title: "B", progress: 0.2, revision: "r2" },
                    { ...shown, title: "B", progress: 0.3, revision: "r3" },
                    { ...shown, title: "B", progress: 0.3, revision: "r4" }
                ];
                if (step === "a refresh") {
                    offer(channel, alertOf(shown));
                    await flush();
                    await hooks.answer({ title: "A!" });
                    showNative();
                    setFeed([ first ]);
                    await runRefresh();
                } else {
                    store([ first ]);
                    offer(channel, alertOf(shown));
                    await flush();
                }
                const count = h.natives.length;

                for (const next of later) {
                    const revision = hooks.requests().at(-1)?.revision;
                    if (wait === "picture") {
                        icons.hold();
                        await hooks.answer({ title: `Of ${revision}`, icon: `bx ${revision}` });
                        store([ next ]);
                        icons.release();
                        await flush();
                    } else {
                        store([ next ]);
                        await hooks.answer({ title: `Of ${revision}` });
                    }
                }
                expect(hooks.requests().map(({ revision }) => revision).slice(-3))
                    .toEqual([ "r2", "r3", "r4" ]);
                expect(h.natives).toHaveLength(count);
                await hooks.answer({ title: "Of r4" });
                icons.release();
                await flush();
                expect(h.natives).toHaveLength(count + 1);
                expect(native().options.toastXml).toContain("<text>Of r4</text>");
                expect(native().options.toastXml).toContain("<progress value=\"0.3\"");
                showNative();
                native().emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith(pressOf(shown, "r4"));
            });

            it("asks again when its note gets another title, without a new revision", async () => {
                const note = addNote("note1");
                const shown = notification({ tag: "hooked", noteId: "note1", title: undefined });
                const { channel, hooks } = connect([ shown ]);
                offer(channel, alertOf(shown));
                await flush();
                note.title = "Renamed";
                await hooks.answer({ title: "Title of the note, late" });
                expect(h.natives).toHaveLength(0);
                expect(hooks.requests().map(({ base }) => base.title))
                    .toEqual([ "Title of the note", "Renamed" ]);
                await hooks.answer({ title: "Renamed, late" });
                expect(titles()).toEqual([ "Renamed, late" ]);
            });

            /** Changes the notification every 350 ms: no request has its answer in time then. */
            async function changeFor(
                ms: number,
                shown: TriliumNotification,
                setFeed: (next: TriliumNotification[]) => void
            ) {
                for (let passed = 350; passed <= ms; passed += 350) {
                    await vi.advanceTimersByTimeAsync(350);
                    setFeed([ { ...shown, title: `At ${passed}`, revision: `r${passed}` } ]);
                }
            }

            it("asks until the claim of its first display ends, and then shows nothing",
                async () => {
                    const shown = notification({ tag: "hooked" });
                    const { channel, hooks, setFeed, spies } = connect([ shown ]);
                    offer(channel, alertOf(shown));
                    await flush();
                    await changeFor(12_000, shown, setFeed);
                    expect(hooks.requests()).toHaveLength(10_000 / RENDITION_WAIT_MS);
                    await hooks.answer({ title: "Late" });
                    expect(h.natives).toHaveLength(0);
                    expect(spies.releaseAlert).not.toHaveBeenCalled();
                    expect(vi.getTimerCount()).toBe(0);
                });

            it("asks until the claim of a closed first display ends, and then forgets it",
                async () => {
                    const shown = notification({ tag: "hooked" });
                    const { channel, hooks, setFeed, spies } = connect([ shown ]);
                    offer(channel, alertOf(shown));
                    await flush();
                    await hooks.answer({ title: "Secret" });
                    setFeed([ { ...shown, sensitive: true, revision: "r2" } ]);
                    native().emit("show");
                    expect(native().close).toHaveBeenCalledTimes(1);

                    await changeFor(9800, shown, setFeed);
                    expect(hooks.requests().length).toBeGreaterThan(10);
                    await vi.advanceTimersByTimeAsync(RENDITION_WAIT_MS);
                    const asked = hooks.requests().length;
                    await changeFor(5000, shown, setFeed);
                    await hooks.answer({ title: "Late" });
                    expect(hooks.requests()).toHaveLength(asked);
                    expect(h.natives).toHaveLength(1);
                    expect(spies.releaseAlert).not.toHaveBeenCalled();
                    expect(vi.getTimerCount()).toBe(0);
                });

            it("goes on after ten seconds for one that the system showed", async () => {
                const { shown, hooks, setFeed } = await showHooked();
                await changeFor(20_000, shown, setFeed);
                await vi.advanceTimersByTimeAsync(0);
                expect(titles()).toEqual([ "A!" ]);
                expect(native().close).not.toHaveBeenCalled();
                await hooks.answer({ title: "Last" });
                expect(titles()).toEqual([ "A!", "Last" ]);
            });
        });

        describe("in refreshes that overlap", () => {
            type Prepared = Awaited<ReturnType<typeof prepareB>>;

            /** A shown A, with a refresh for B that waits for its answer or for its picture. */
            async function prepareB(wait = "answer") {
                const connected = await showHooked();
                const { change, hooks, icons, setFeed } = connected;
                setFeed([ change("B", "r2") ]);
                await runRefresh();
                if (wait === "picture") {
                    icons.hold();
                    await hooks.answer({ title: "B!", icon: "bx bx-star" });
                    icons.hold(false);
                }
                return {
                    ...connected,
                    async endWait() {
                        if (wait === "picture") {
                            icons.release();
                            await flush();
                        } else {
                            await hooks.answer({ title: "B!" }, 1);
                        }
                    }
                };
            }

            /** Checks that C alone replaced A, with the answer to the only request about it. */
            async function expectOnlyC({ shown, hooks, relay }: Prepared) {
                expect(hooks.requests().map(({ revision }) => revision))
                    .toEqual([ "r1", "r2", "r3" ]);
                expect(titles()).toEqual([ "A!", "C!" ]);
                showNative();
                await pass(THROTTLE_MS);
                expect(titles()).toEqual([ "A!", "C!" ]);
                expect(vi.getTimerCount()).toBe(0);
                native().emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith(pressOf(shown, "r3"));
            }

            it.each([
                [ "answer", "before" ], [ "answer", "after" ], [ "picture", "before" ],
                [ "picture", "after" ]
            ])("shows the newest content alone, when the %s of the older one comes %s its answer",
                async (wait, order) => {
                    const prepared = await prepareB(wait);
                    prepared.setFeed([ prepared.change("C", "r3") ]);
                    await pass(0);
                    if (order === "before") {
                        await prepared.endWait();
                        expect(titles()).toEqual([ "A!" ]);
                    }
                    await prepared.hooks.answer({ title: "C!" }, 2);
                    if (order === "after") {
                        await prepared.endWait();
                    }
                    await expectOnlyC(prepared);
                });

            it.each([ "answer", "picture" ])("asks once about content that comes just before the "
                + "end of the wait for the %s", async (wait) => {
                const stored = await prepareB(wait);
                stored.store([ stored.change("C", "r3") ]);
                await stored.endWait();
                // The wake comes after the step that read C.
                stored.setFeed([ stored.change("C", "r3") ]);
                await pass(0);
                await stored.hooks.answer({ title: "C!" });
                await expectOnlyC(stored);

                h.natives = [];
                const planned = await prepareB(wait);
                planned.setFeed([ planned.change("C", "r3") ]);
                // The step reads C before the refresh that the wake planned.
                await planned.endWait();
                expect(vi.getTimerCount()).toBe(1);
                await pass(0);
                await planned.hooks.answer({ title: "C!" });
                await expectOnlyC(planned);
            });

            it("asks nothing at the wakes of other notifications, and shows the base without an "
                + "answer", async () => {
                const { change, hooks, setFeed } = await prepareB();
                for (let wake = 0; wake < 5; wake++) {
                    setFeed([ change("B", "r2"), notification() ]);
                    await pass(20);
                }
                await pass(RENDITION_WAIT_MS);
                expect(titles()).toEqual([ "A!", "B" ]);
                expect(hooks.requests()).toHaveLength(2);
            });

            it("shows newer content at once when no window is left to ask, and drops the older one",
                async () => {
                    const { change, hooks, icons, setFeed } = await prepareB();
                    icons.put({ iconClass: "bx bx-alarm", color: NEUTRAL_ICON_COLOR });
                    hooks.remove();
                    setFeed([ change("C", "r3") ]);
                    await pass(0);
                    expect(titles()).toEqual([ "A!", "C" ]);
                    await hooks.answer({ title: "B!" });
                    // Only the deadline of the display waits.
                    expect(vi.getTimerCount()).toBe(1);
                    expect(titles()).toEqual([ "A!", "C" ]);
                });

            it.each([
                [ "answer", "before" ], [ "answer", "after" ], [ "picture", "before" ],
                [ "picture", "after" ]
            ])("keeps what shows when its content returns during the wait for the %s that ends %s "
                + "the wake", async (wait, order) => {
                const { shown, change, hooks, relay, setFeed, store, endWait } =
                    await prepareB(wait);
                store([ change("A", "r3") ]);
                if (order === "before") {
                    await endWait();
                }
                setFeed([ change("A", "r3") ]);
                if (order === "after") {
                    await endWait();
                }
                await pass(THROTTLE_MS);
                expect(titles()).toEqual([ "A!" ]);
                expect(hooks.requests()).toHaveLength(2);
                expect(vi.getTimerCount()).toBe(0);
                native().emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith(pressOf(shown, "r3"));
            });

            it("asks at once about content that comes back after another one took its place",
                async () => {
                    const { change, hooks, setFeed } = await prepareB();
                    setFeed([ change("A", "r3") ]);
                    setFeed([ change("B", "r4") ]);
                    await pass(0);
                    expect(hooks.requests().map(({ revision }) => revision))
                        .toEqual([ "r1", "r2", "r4" ]);
                    await hooks.answer({ title: "B of r2" }, 1);
                    expect(titles()).toEqual([ "A!" ]);
                    await hooks.answer({ title: "B of r4" });
                    expect(titles()).toEqual([ "A!", "B of r4" ]);
                });

            it.each([ "", "Go" ])("adds the button of a handler that a window registers during the "
                + "wait, with the caption \"%s\"", async (caption) => {
                const shown = card({
                    tag: "hooked", title: "A", actions: [ { id: "go", caption } ]
                }, "trilium:other");
                const { channel, hooks, setFeed, setHandlers } = connect([ shown ]);
                offer(channel, alertOf(shown));
                await flush();
                await hooks.answer({ title: "A!" });
                showNative();
                setFeed([ { ...shown, title: "B", revision: "r2" } ]);
                await runRefresh();
                setHandlers([ "trilium:other" ]);
                await pass(0);
                await hooks.answer({ title: "B!" });
                expect(hooks.requests()).toHaveLength(2);
                expect(titles()).toEqual([ "A!", "B!" ]);
                expect(native().options.actions)
                    .toEqual(caption ? [ { type: "button", text: "Go" } ] : undefined);
            });

            it("ends a preparation whose step throws, and prepares again at the next wake",
                async () => {
                    const { change, hooks, setFeed } = await prepareB();
                    vi.mocked(presentNotification).mockImplementationOnce(() => {
                        throw new Error("broken");
                    });
                    await hooks.answer({ title: "B!" });
                    expect(h.log.error).toHaveBeenCalledExactlyOnceWith(
                        "System notifications: the step refresh failed: internal.");
                    expect(titles()).toEqual([ "A!" ]);

                    setFeed([ change("B", "r2") ]);
                    await pass(0);
                    await hooks.answer({ title: "B!" });
                    expect(titles()).toEqual([ "A!", "B!" ]);
                    expect(hooks.requests()).toHaveLength(3);
                });
        });

        describe("in a replacement", () => {
            /** A shown A, and its replacement B in flight, whose first action has another ID. */
            async function replace() {
                const connected = await showHooked();
                const { change, hooks, setFeed } = connected;
                const b = change("B", "r2", { actions: [ { id: "later", caption: "Snooze" } ] });
                setFeed([ b ]);
                await runRefresh();
                await hooks.answer({ title: "B!" });
                expect(titles()).toEqual([ "A!", "B!" ]);
                return { ...connected, b };
            }

            it.each([ "before its show event", "in the grace after it" ])("keeps the older one "
                + "when it fails %s, and tries once more", async (moment) => {
                const { b, hooks, setFeed } = await replace();
                if (moment === "in the grace after it") {
                    native(1).emit("show");
                }
                setFeed([ b, notification() ]);
                native(1).emit("failed");
                expect(native(0).close).not.toHaveBeenCalled();

                setFeed([ b, notification() ]);
                setFeed([ b, notification() ]);
                await pass(THROTTLE_MS - 1);
                expect(hooks.requests()).toHaveLength(2);
                await pass(1);
                await hooks.answer({ title: "B!" });
                expect(titles()).toEqual([ "A!", "B!", "B!" ]);
                showNative();
                expect(native(0).close).toHaveBeenCalledTimes(1);
                setFeed([ b, notification() ]);
                await pass(THROTTLE_MS);
                expect(hooks.requests()).toHaveLength(3);
                expect(h.natives).toHaveLength(3);
            });

            it("tries again after an error of Electron, which fails it at once", async () => {
                const { change, hooks, setFeed, channel } = await showHooked();
                setFeed([ change("B", "r2") ]);
                await runRefresh();
                h.isConstructorThrowing = true;
                await hooks.answer({ title: "B!" });
                expect(channel.getStatus().failure).toBe("error");
                expect(titles()).toEqual([ "A!" ]);
                h.isConstructorThrowing = false;
                expect(vi.getTimerCount()).toBe(0);

                setFeed([ change("B", "r2"), notification() ]);
                await runRefresh();
                await hooks.answer({ title: "B!" });
                expect(titles()).toEqual([ "A!", "B!" ]);
                expect(hooks.requests()).toHaveLength(3);
            });

            it.each([ "in flight", "in its grace", "failed" ])("runs the action of the older one "
                + "while the newer one is %s", async (state) => {
                const { b, shown, relay, setFeed } = await replace();
                if (state !== "in flight") {
                    native(1).emit(state === "failed" ? "failed" : "show");
                }
                setFeed([ b, notification() ]);
                native(0).emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith(pressOf(shown, "r1"));
            });

            it("takes a newer revision while it is in flight", async () => {
                const { b, shown, relay, setFeed } = await replace();
                setFeed([ { ...b, revision: "r3" } ]);
                showNative();
                expect(vi.getTimerCount()).toBe(0);
                native().emit("action", { actionIndex: 0 }, 0);
                expect(relay.relay).toHaveBeenCalledExactlyOnceWith(
                    pressOf(shown, "r3", "later"));
            });
        });

        describe("on a system that follows the progress", () => {
            beforeEach(() => {
                vi.stubEnv("XDG_CURRENT_DESKTOP", "XFCE");
            });

            afterEach(() => {
                vi.unstubAllEnvs();
            });

            it.each([
                [ null, "" ],
                [ { progress: 0.5, progressLabel: "Half" }, "Half\n50% complete" ]
            ])("ignores a stored label without a progress, with the answer %j", async (
                patch, body
            ) => {
                const shown = notification({ tag: "hooked", progressLabel: "File 1" });
                const { channel, hooks, setFeed } = connect([ shown ]);
                offer(channel, alertOf(shown));
                await flush();
                expect(hooks.requests()[0].base.progressLabel).toBeUndefined();
                await hooks.answer(patch);
                showNative();
                expect(native().options.body).toBe(body);
                setFeed([ { ...shown, progressLabel: "File 2", revision: "r2" } ]);
                await pass(THROTTLE_MS);
                expect(hooks.requests()).toHaveLength(1);
                expect(h.natives).toHaveLength(1);
            });

            it("gives a hook the progress in whole percent, and asks again when that changes",
                async () => {
                    const shown = notification({ tag: "hooked", progress: 0.201 });
                    const { channel, hooks, setFeed } = connect([ shown ]);
                    offer(channel, alertOf(shown));
                    await flush();
                    expect(hooks.requests()[0].base.progress).toBe(0.2);
                    await hooks.answer({ progress: 0.4 });
                    showNative();
                    setFeed([ { ...shown, progress: 0.204, revision: "r2" } ]);
                    await pass(THROTTLE_MS);
                    expect(hooks.requests()).toHaveLength(1);

                    setFeed([ { ...shown, progress: 0.21, revision: "r3" } ]);
                    await runRefresh();
                    expect(hooks.requests()[1].base.progress).toBe(0.21);
                    await hooks.answer({ progress: 0.42 });
                    expect(h.natives.map(({ options }) => options.body))
                        .toEqual([ "40% complete", "42% complete" ]);
                });
        });
    });

    describe("option, status and test", () => {
        it("closes every system notification when the option turns off", async () => {
            const [ shown, inFlight ] = [ notification(), notification() ];
            const { channel, spies } = connect([ shown, inFlight ], "off");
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

        it("closes every system notification and the test at the end, and claims no more",
            async () => {
                const shown = notification();
                const { channel } = connect([ shown ]);
                offer(channel, alertOf(shown));
                await flush();
                showNative();
                void channel.runTest();
                showNative();
                channel.end();
                expect(native(0).close).toHaveBeenCalledTimes(1);
                expect(native(1).close).toHaveBeenCalledTimes(1);
                expect(offer(channel, alertOf(notification()))).toBeNull();
            });

        it("tells the settings why the surface is unavailable", () => {
            expect(createChannel("portable").getStatus())
                .toEqual({ unavailableReason: "portable", isOnByDefault: true,
                    failure: undefined });
            const { channel } = connect([], "off");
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

            const unavailable = createChannel("flatpak");
            await expect(unavailable.runTest()).resolves.toBe("unavailable");
        });

        it("closes the previous test notification at the next test", async () => {
            const { channel, relay } = connect([], "off");
            const first = channel.runTest();
            showNative();
            await first;
            void channel.runTest();
            expect(native(0).close).toHaveBeenCalledTimes(1);
            native().emit("action", { actionIndex: 0 }, 0);
            expect(relay.relay).not.toHaveBeenCalled();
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
        h.log.info.mockClear();
        h.log.error.mockClear();
        h.options = { systemNotifications: "on" };
    });

    afterEach(() => {
        vi.restoreAllMocks();
        Object.defineProperty(process, "platform", { value: realPlatform, configurable: true });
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
        const renderFilters = [ { tag: "backup" }, { tagPrefix: "trilium:import-" } ];
        ipc("notification-surface-state")({ sender },
            { handlers: [ "trilium:reminders" ], renderFilters });
        expect(report).toHaveBeenCalledExactlyOnceWith(sender, window, [ "trilium:reminders" ],
            renderFilters);

        const most = Array.from({ length: 50 }, (_, index) => ({ handler: `h${index}` }));
        ipc("notification-surface-state")({ sender }, { handlers: [], renderFilters: most });
        expect(report).toHaveBeenLastCalledWith(sender, window, [], most);
        expect(h.log.info).not.toHaveBeenCalled();

        // A list of filters of another form counts as none, and the handlers still count.
        for (const invalid of [ undefined, "x", [ {} ], [ { tag: "a b" } ], [ { tag: "a", x: 1 } ],
            Array.from({ length: 51 }, (_, index) => ({ tag: `t${index}` })) ]) {
            report.mockClear();
            ipc("notification-surface-state")({ sender },
                { handlers: [ "trilium:reminders" ], renderFilters: invalid });
            expect(report).toHaveBeenCalledExactlyOnceWith(sender, window,
                [ "trilium:reminders" ], []);
        }
        expect(h.log.info).toHaveBeenCalledTimes(6);
        expect(h.log.info).toHaveBeenLastCalledWith(
            "System notifications: no filters of the render hooks of a window: invalid.");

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

    it("passes the answers of windows to the icons, and asks for icons at each report", () => {
        vi.spyOn(PressRelay.prototype, "report").mockImplementation(() => {});
        const prefetch = vi.spyOn(DesktopNotificationChannel.prototype, "prefetchIcons")
            .mockImplementation(() => {});
        const receive = vi.spyOn(NotificationIcons.prototype, "receive");
        const dispose = vi.spyOn(NotificationIcons.prototype, "dispose");
        setupSystemNotifications();
        h.fromWebContents.mockReturnValue({});
        ipc("notification-surface-state")({ sender: { id: 7 } }, { handlers: [] });
        ipc("notification-surface-state")({ sender: { id: 7 } }, { handlers: "x" });
        expect(prefetch).toHaveBeenCalledTimes(1);

        ipc("notification-icon-result")({ sender: { id: 7 } }, "icon-1", "data:image/png");
        expect(receive).toHaveBeenCalledExactlyOnceWith(7, "icon-1", "data:image/png");
        receive.mockImplementation(() => {
            throw new Error("broken");
        });
        ipc("notification-icon-result")({ sender: { id: 7 } }, "icon-2", null);
        expect(h.log.error).toHaveBeenCalledWith(
            "System notifications: notification-icon-result failed: internal.");

        h.appOn.get("before-quit")?.();
        expect(dispose).toHaveBeenCalledTimes(1);
    });

    it("passes the answers of windows to the renditions, and ends them at quit", () => {
        const receive = vi.spyOn(NotificationRenditions.prototype, "receive");
        const dispose = vi.spyOn(NotificationRenditions.prototype, "dispose");
        setupSystemNotifications();
        const patch = { title: "Pay today" };
        ipc("notification-render-result")({ sender: { id: 7 } }, "render-1", patch);
        expect(receive).toHaveBeenCalledExactlyOnceWith(7, "render-1", patch);
        receive.mockImplementation(() => {
            throw new Error("broken");
        });
        ipc("notification-render-result")({ sender: { id: 7 } }, "render-2", null);
        expect(h.log.error).toHaveBeenCalledWith(
            "System notifications: notification-render-result failed: internal.");

        h.appOn.get("before-quit")?.();
        expect(dispose).toHaveBeenCalledTimes(1);
    });

    describe("with the answer of a window to a request about a notification", () => {
        beforeEach(() => {
            vi.useFakeTimers();
            h.natives = [];
            h.windows = [];
        });

        afterEach(() => {
            h.relayWindows = [];
            vi.useRealTimers();
        });

        /** Shows a notification with the hooks of a window that gives one answer, or none. */
        async function show(shown: TriliumNotification, answer?: unknown) {
            h.natives = [];
            h.registered = [];
            setupSystemNotifications();
            await flush();
            const sender = { id: 7, isDestroyed: () => false, on: vi.fn(), once: vi.fn(),
                send: vi.fn((channel: string, { requestId }: { requestId: string }) => {
                    const isRequest = channel === "notification-render-request";
                    ipc(isRequest ? "notification-render-result" : "notification-icon-result")(
                        { sender }, requestId, isRequest ? structuredClone(answer) : null);
                }) };
            const window = { isDestroyed: () => false, isVisible: () => true,
                isMinimized: () => false, webContents: sender };
            h.relayWindows = [ window ];
            h.fromWebContents.mockReturnValue(window);
            const [ channel ] = h.registered as DesktopNotificationChannel[];
            channel.connect(fakePort([ shown ]).port);
            ipc("notification-surface-state")({ sender }, {
                handlers: [], renderFilters: answer === undefined ? [] : [ { tag: "hooked" } ]
            });
            offer(channel, alertOf(shown));
            await flush();
            channel.end();
            return {
                options: native().options,
                requests: sender.send.mock.calls
                    .filter(([ name ]) => name === "notification-render-request")
                    .map(([ , request ]) => request as unknown as NotificationRenderRequest)
            };
        }

        it.each(NOTIFICATION_RENDER_FIXTURES)("shows on each system: $name", async (
            { base, answer, rendition }
        ) => {
            const { title, description, progress, progressLabel } = rendition;
            const shown = notification({ tag: "hooked", ...base });

            Object.defineProperty(process, "platform", { value: "linux", configurable: true });
            const linux = await show(shown, answer);
            expect(linux.requests).toHaveLength(1);
            expect(linux.requests[0].base).toEqual(base);
            expect(linux.options.title).toBe(title);
            const line = progress === undefined ? undefined
                : progress < 0 ? "In progress" : `${Math.round(progress * 100)}% complete`;
            expect(linux.options.body)
                .toBe([ description, progressLabel, line ].filter(Boolean).join("\n"));

            Object.defineProperty(process, "platform", { value: "win32", configurable: true });
            const { toastXml = "" } = (await show(shown, answer)).options;
            expect([ ...toastXml.matchAll(/<text>([^<]*)<\/text>/g) ].map(([ , text ]) => text))
                .toEqual([ title, description ].filter((text) => text !== undefined));
            expect(/<progress value="([^"]*)" status="([^"]*)"/.exec(toastXml)?.slice(1))
                .toEqual(progress === undefined ? undefined
                    : [ progress < 0 ? "indeterminate" : String(progress), progressLabel ]);
        });

        it("shows a base over the limit without a hook, and asks no window", async () => {
            Object.defineProperty(process, "platform", { value: "linux", configurable: true });
            const shown = notification({ tag: "hooked", title: "t".repeat(16_500) });
            const { options, requests } = await show(shown);
            expect(options.title).toBe(shown.title);
            expect(requests).toHaveLength(0);
        });
    });

    it("keeps the files of the icons in the Electron profile, on Windows only", () => {
        for (const platform of [ "linux", "win32" ]) {
            Object.defineProperty(process, "platform", { value: platform, configurable: true });
            h.getPath.mockClear();
            setupSystemNotifications();
            expect(h.getPath.mock.calls).toEqual(platform === "win32" ? [ [ "userData" ] ] : []);
        }
    });

    it("passes on the starts and the results of presses that have the expected form", () => {
        const start = vi.spyOn(PressRelay.prototype, "start").mockImplementation(() => {});
        const settle = vi.spyOn(PressRelay.prototype, "settle").mockImplementation(() => {});
        setupSystemNotifications();
        ipc("notification-press-start")({ sender: { id: 7 } }, "press-1");
        ipc("notification-press-start")({ sender: { id: 7 } }, 1);
        expect(start).toHaveBeenCalledExactlyOnceWith(7, "press-1");
        start.mockImplementation(() => {
            throw new Error("gone");
        });
        ipc("notification-press-start")({ sender: { id: 7 } }, "press-1");
        expect(h.log.error).toHaveBeenCalledWith(
            "System notifications: notification-press-start failed: internal.");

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
            { isOnByDefault: true });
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

    it("sets the progress as a window shows and as the last one closes, and keeps it when the "
        + "close is canceled", async () => {
        const show = vi.spyOn(DesktopNotificationChannel.prototype, "showProgressOn")
            .mockImplementation(() => {});
        const close = vi.spyOn(DesktopNotificationChannel.prototype, "removeProgressOnClose")
            .mockImplementation(() => {
                throw new Error("destroyed");
            });
        setupSystemNotifications();
        const listeners = new Map<string, Listener>();
        const on = (event: string, listener: Listener) => listeners.set(event, listener);
        const window = { on, webContents: { on } };
        h.appOn.get("browser-window-created")?.({}, window);
        listeners.get("show")?.();
        expect(show).toHaveBeenCalledExactlyOnceWith(window);
        expect(h.log.error).not.toHaveBeenCalled();

        // A later `close` listener hides the window in the tray.
        const hidden = { defaultPrevented: false };
        listeners.get("close")?.(hidden);
        hidden.defaultPrevented = true;
        // The page's `beforeunload` handler cancels the close, unless a listener ignores it.
        listeners.get("will-prevent-unload")?.({ defaultPrevented: false });
        listeners.get("will-prevent-unload")?.({ defaultPrevented: true });
        await Promise.resolve();
        expect(close).not.toHaveBeenCalled();
        expect(show).toHaveBeenCalledTimes(2);

        listeners.get("close")?.({ defaultPrevented: false });
        expect(close).not.toHaveBeenCalled();
        await Promise.resolve();
        expect(close).toHaveBeenCalledExactlyOnceWith(window);
        expect(h.log.error).toHaveBeenCalledWith(
            "System notifications: progress failed: internal.");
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
