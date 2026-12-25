import type {
    ElectronApi, ElectronNotificationsApi, NotificationIconRequest, NotificationRenderHook,
    NotificationRenderRequest, RelayedPress, TriliumNotification
} from "@triliumnext/commons";
import {
    NOTIFICATION_RENDER_FIXTURES
} from "@triliumnext/commons/src/lib/notification_render_fixtures.js";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

const toast = vi.hoisted(() => ({ showError: vi.fn() }));

vi.mock("./notification_core_channels.js", () => import("../test/fake_notification_host.js"));
vi.mock("./toast.js", () => ({ default: toast }));
vi.mock("./i18n.js", () => ({ t: (key: string) => key }));

import { fakeHost, fakePort, getCoreChannels } from "../test/fake_notification_host.js";
import {
    COMPANION_CHANNEL_ID, GENERATION_WAIT_MS, HANDLER_WAIT_MS, startDesktopNotifications
} from "./desktop_notifications.js";
import notificationStore from "./notifications.js";

const PRESS: RelayedPress = {
    pressId: "press-1", id: "a", raisedAt: "2026-12-10 10:00:00.000Z", action: null
};
const BUTTON: RelayedPress = { ...PRESS, action: { index: 0, id: "go", revision: "r1" } };
const SCRIPTED = {
    id: "a", notificationId: "a1", raisedAt: PRESS.raisedAt, revision: "r1",
    producer: "script:note1", type: "standard", category: "general", attentionLevel: "medium",
    state: "pending", handler: "late-handler", actions: [ { id: "go", caption: "Go" } ]
} as TriliumNotification;

/** The API of the main process, whose presses and requests for icons the spec sends. */
function fakeApi() {
    const listeners = new Set<(press: RelayedPress) => void>();
    const iconListeners = new Set<(request: NotificationIconRequest) => void>();
    const renderListeners = new Set<(request: NotificationRenderRequest) => void>();
    const api = {
        reportState: vi.fn(),
        onPress: vi.fn((callback: (press: RelayedPress) => void) => {
            listeners.add(callback);
            return () => {
                listeners.delete(callback);
            };
        }),
        reportPressStarted: vi.fn(),
        reportPressResult: vi.fn(),
        onIconRequest: vi.fn((callback: (request: NotificationIconRequest) => void) => {
            iconListeners.add(callback);
            return () => {
                iconListeners.delete(callback);
            };
        }),
        sendIcon: vi.fn(),
        onRenderRequest: vi.fn((callback: (request: NotificationRenderRequest) => void) => {
            renderListeners.add(callback);
            return () => {
                renderListeners.delete(callback);
            };
        }),
        sendRenderPatch: vi.fn(),
        getStatus: vi.fn(),
        sendTest: vi.fn()
    } satisfies ElectronNotificationsApi;
    window.electronApi = { notifications: api } as unknown as ElectronApi;
    return {
        api,
        listeners,
        iconListeners,
        renderListeners,
        press(press: RelayedPress) {
            for (const listener of listeners) {
                listener(press);
            }
        },
        requestIcon(request: NotificationIconRequest) {
            for (const listener of iconListeners) {
                listener(request);
            }
        },
        requestRender(request: NotificationRenderRequest) {
            for (const listener of renderListeners) {
                listener(request);
            }
        }
    };
}

/** What the stylesheet makes of each icon class, read back off the probe of `icon_glyphs.ts`. */
function answerWithStyles(styles: Record<string, Partial<CSSStyleDeclaration>>) {
    vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
        const iconClass = (element as HTMLElement).className.replace("icon-glyph-probe", "").trim();
        return (pseudo === "::before" ? styles[iconClass] ?? {} : {}) as CSSStyleDeclaration;
    });
}

/** A canvas that records the color of the disc, and the color and the font of the glyph. */
function answerWithCanvas() {
    const drawn = { disc: "", glyph: "", font: "" };
    const context = {
        font: "", fillStyle: "", textAlign: "", textBaseline: "",
        scale: vi.fn(), beginPath: vi.fn(), arc: vi.fn(),
        fill: vi.fn(() => {
            drawn.disc = context.fillStyle;
        }),
        fillText: vi.fn(() => {
            drawn.glyph = context.fillStyle;
            drawn.font = context.font;
        })
    };
    const canvas = {
        width: 0, height: 0,
        getContext: () => context,
        toDataURL: () => "data:image/png;base64,DRAWN"
    };
    const createElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tagName: string, options?: unknown) =>
        (tagName === "canvas"
            ? canvas
            : createElement(tagName, options as ElementCreationOptions)) as HTMLElement);
    return { canvas, drawn };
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
            { handlers: [ "trilium:reminders" ], renderFilters: [] });
        expect(api.onPress.mock.invocationCallOrder[0])
            .toBeLessThan(api.reportState.mock.invocationCallOrder[0]);

        fakeHost.setFeed({});
        expect(api.reportState).toHaveBeenCalledTimes(1);
        fakeHost.registerHandler("my-handler");
        expect(api.reportState).toHaveBeenLastCalledWith(
            { handlers: [ "trilium:reminders", "my-handler" ], renderFilters: [] });

        for (let index = 0; index < 60; index++) {
            fakeHost.registerHandler(`handler-${index}`);
        }
        expect(api.reportState.mock.lastCall?.[0].handlers).toHaveLength(50);
    });

    it("reports the start of a press, runs it through its port, and reports the outcome",
        async () => {
            const { api, press } = fakeApi();
            startDesktopNotifications();
            fakePort.invoke.mockResolvedValueOnce({ outcome: "opened" });
            press(PRESS);
            expect(api.reportPressStarted).toHaveBeenCalledExactlyOnceWith("press-1");
            expect(api.reportPressStarted.mock.invocationCallOrder[0])
                .toBeLessThan(fakePort.invoke.mock.invocationCallOrder[0]);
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

    it("runs a click of a script's notification once, whatever its outcome", async () => {
        const { api, press } = fakeApi();
        startDesktopNotifications();
        fakePort.invoke.mockResolvedValueOnce({ outcome: "no-handler" });
        press(PRESS);
        await vi.waitFor(() => expect(api.reportPressResult).toHaveBeenCalled());
        expect(fakePort.invoke).toHaveBeenCalledTimes(1);
        expect(api.reportPressResult).toHaveBeenCalledExactlyOnceWith("press-1", "no-handler");
    });

    describe("a button whose handler is missing", () => {
        beforeEach(() => {
            vi.useFakeTimers();
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        /** Records the function that ends each subscription of the port, as a spy. */
        function spyOnUnsubscribes() {
            const subscribe = fakePort.subscribe.getMockImplementation();
            const unsubscribes: Mock<() => void>[] = [];
            fakePort.subscribe.mockImplementation((listener) => {
                const end = subscribe?.(listener);
                const unsubscribe = vi.fn<() => void>(() => end?.());
                unsubscribes.push(unsubscribe);
                return unsubscribe;
            });
            return unsubscribes;
        }

        it("waits for the handler to register, and runs once more", async () => {
            const { api, press } = fakeApi();
            const other = { ...SCRIPTED, id: "b", handler: "other" };
            fakeHost.setFeed({ notifications: [ other, SCRIPTED ] });
            startDesktopNotifications();
            const unsubscribes = spyOnUnsubscribes();
            fakePort.invoke.mockResolvedValueOnce({ outcome: "no-handler" })
                .mockResolvedValueOnce({ outcome: "handled" });
            press(BUTTON);
            await vi.advanceTimersByTimeAsync(0);
            // The handler of another notification changes nothing.
            fakeHost.registerHandler("other");
            await vi.advanceTimersByTimeAsync(HANDLER_WAIT_MS - 1);
            expect(fakePort.invoke).toHaveBeenCalledTimes(1);
            fakeHost.registerHandler("late-handler");
            await vi.advanceTimersByTimeAsync(0);
            expect(fakePort.invoke).toHaveBeenCalledTimes(2);
            expect(fakePort.invoke).toHaveBeenLastCalledWith(
                { id: "a", raisedAt: PRESS.raisedAt }, BUTTON.action);
            expect(api.reportPressResult).toHaveBeenCalledExactlyOnceWith("press-1", "handled");
            expect(unsubscribes).toHaveLength(1);
            expect(unsubscribes[0]).toHaveBeenCalledTimes(1);
            expect(vi.getTimerCount()).toBe(0);
        });

        it("runs once more when the notification reaches the feed with its handler", async () => {
            const { api, press } = fakeApi();
            startDesktopNotifications();
            fakeHost.registerHandler("late-handler");
            fakePort.invoke.mockResolvedValueOnce({ outcome: "no-handler" })
                .mockResolvedValueOnce({ outcome: "handled" });
            press(BUTTON);
            await vi.advanceTimersByTimeAsync(0);
            expect(fakePort.invoke).toHaveBeenCalledTimes(1);
            fakeHost.setFeed({ notifications: [ SCRIPTED ] });
            await vi.advanceTimersByTimeAsync(0);
            expect(api.reportPressResult).toHaveBeenCalledExactlyOnceWith("press-1", "handled");
        });

        it("runs at once when the handler registered before the wait", async () => {
            const { api, press } = fakeApi();
            fakeHost.setFeed({ notifications: [ SCRIPTED ] });
            startDesktopNotifications();
            fakeHost.registerHandler("late-handler");
            fakePort.invoke.mockResolvedValueOnce({ outcome: "no-handler" })
                .mockResolvedValueOnce({ outcome: "stale" });
            press(BUTTON);
            await vi.advanceTimersByTimeAsync(0);
            expect(fakePort.invoke).toHaveBeenCalledTimes(2);
            expect(api.reportPressResult).toHaveBeenCalledExactlyOnceWith("press-1", "stale");
        });

        it("runs nothing else when the handler never registers", async () => {
            const { api, press } = fakeApi();
            startDesktopNotifications();
            const unsubscribes = spyOnUnsubscribes();
            fakePort.invoke.mockResolvedValueOnce({ outcome: "no-handler" });
            press(BUTTON);
            await vi.advanceTimersByTimeAsync(0);
            fakeHost.setFeed({ notifications: [ SCRIPTED ] });
            fakeHost.registerHandler("other");
            await vi.advanceTimersByTimeAsync(HANDLER_WAIT_MS - 1);
            expect(api.reportPressResult).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
            expect(fakePort.invoke).toHaveBeenCalledTimes(1);
            expect(api.reportPressResult).toHaveBeenCalledExactlyOnceWith("press-1", "no-handler");
            expect(unsubscribes[0]).toHaveBeenCalledTimes(1);
            fakeHost.registerHandler("late-handler");
            await vi.advanceTimersByTimeAsync(0);
            expect(fakePort.invoke).toHaveBeenCalledTimes(1);
            expect(toast.showError).not.toHaveBeenCalled();
        });
    });

    describe("icons", () => {
        const GLYPH = "";

        const originalRatio = window.devicePixelRatio;

        beforeEach(() => {
            Object.defineProperty(document, "fonts", {
                configurable: true, value: { load: vi.fn(() => Promise.resolve([])) }
            });
            Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
        });

        afterEach(() => {
            Reflect.deleteProperty(document, "fonts");
            Object.defineProperty(window, "devicePixelRatio",
                { configurable: true, value: originalRatio });
        });

        it("draws the glyph on a disc of the color, in white or black for the contrast",
            async () => {
                const { api, requestIcon } = fakeApi();
                answerWithStyles({
                    "bx bx-bell": { content: `"${GLYPH}"`, fontFamily: "boxicons" },
                    "mdi mdi-cube": { content: `"${GLYPH}"`, fontFamily: "trilium-icon-pack-mdi" }
                });
                const { canvas, drawn } = answerWithCanvas();
                startDesktopNotifications();

                requestIcon({ requestId: "icon-1", iconClass: "bx bx-bell", color: "#006400",
                    size: 128 });
                await vi.waitFor(() => expect(api.sendIcon).toHaveBeenCalledTimes(1));
                expect(api.sendIcon).toHaveBeenLastCalledWith("icon-1",
                    "data:image/png;base64,DRAWN");
                expect([ canvas.width, canvas.height ]).toEqual([ 128, 128 ]);
                expect(drawn).toEqual(
                    { disc: "#006400", glyph: "#FFFFFF", font: "70.4px boxicons" });

                // A custom icon pack draws with its own font.
                requestIcon({ requestId: "icon-2", iconClass: "mdi mdi-cube", color: "Yellow",
                    size: 64 });
                await vi.waitFor(() => expect(api.sendIcon).toHaveBeenCalledTimes(2));
                expect(api.sendIcon).toHaveBeenLastCalledWith("icon-2",
                    "data:image/png;base64,DRAWN");
                expect(drawn).toEqual({
                    disc: "#FFFF00", glyph: "#000000", font: "35.2px trilium-icon-pack-mdi"
                });
                expect(document.fonts.load).toHaveBeenCalledWith(
                    "16px trilium-icon-pack-mdi", GLYPH);
            });

        it("draws a note's color as a note's icon in the light TriliumNext theme", async () => {
            const { api, requestIcon } = fakeApi();
            answerWithStyles({ "bx bx-star": { content: `"${GLYPH}"`, fontFamily: "boxicons" } });
            const { drawn } = answerWithCanvas();
            startDesktopNotifications();
            const drawnFor = async (color: string, isNoteColor?: boolean) => {
                const count = api.sendIcon.mock.calls.length + 1;
                requestIcon({ requestId: `icon-${count}`, iconClass: "bx bx-star", color,
                    ...isNoteColor === undefined ? {} : { isNoteColor }, size: 128 });
                await vi.waitFor(() => expect(api.sendIcon).toHaveBeenCalledTimes(count));
                return { disc: drawn.disc, glyph: drawn.glyph };
            };
            expect(await drawnFor("#2f855a", true)).toEqual({ disc: "#3D9F6E", glyph: "#D3FDE8" });
            expect(await drawnFor("red", true)).toEqual({ disc: "#9F3D3D", glyph: "#FDD3D3" });
            // A color without a hue gives the colors of an icon without a note's color.
            expect(await drawnFor("#808080", true)).toEqual({ disc: "#4F4F4F", glyph: "#FFFFFF" });
            expect(await drawnFor("#2f855a", false)).toEqual({ disc: "#2F855A", glyph: "#000000" });
        });

        it("answers null for a color that is no CSS color, a class without a glyph and a throw",
            async () => {
                const { api, requestIcon } = fakeApi();
                const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
                answerWithStyles({ "bx bx-none": { content: "none", fontFamily: "boxicons" } });
                answerWithCanvas();
                startDesktopNotifications();
                requestIcon({ requestId: "icon-1", iconClass: "bx bx-bell", color: "reddish",
                    size: 128 });
                requestIcon({ requestId: "icon-2", iconClass: "bx bx-none", color: "red",
                    size: 128 });
                await vi.waitFor(() => expect(api.sendIcon).toHaveBeenCalledTimes(2));
                expect(api.sendIcon.mock.calls).toEqual(
                    [ [ "icon-1", null ], [ "icon-2", null ] ]);
                expect(consoleError).not.toHaveBeenCalledWith(
                    "The icon of a system notification was not drawn.", expect.anything());

                vi.mocked(window.getComputedStyle).mockImplementation(() => {
                    throw new Error("no styles");
                });
                requestIcon({ requestId: "icon-3", iconClass: "bx bx-thrown", color: "red",
                    size: 128 });
                await vi.waitFor(() => expect(api.sendIcon).toHaveBeenCalledTimes(3));
                expect(api.sendIcon).toHaveBeenLastCalledWith("icon-3", null);
                expect(consoleError).toHaveBeenCalledWith(
                    "The icon of a system notification was not drawn.", expect.any(Error));
            });
    });

    describe("render hooks", () => {
        const REQUEST: NotificationRenderRequest = {
            requestId: "render-1", id: "a", raisedAt: PRESS.raisedAt, revision: "r1",
            base: { title: "Pay the invoice", icon: "bx bx-alarm" }
        };
        const removers: (() => void)[] = [];

        /** Registers a hook of `SCRIPTED`, until the end of the spec. */
        function register(
            render: NotificationRenderHook["render"],
            overrides: Partial<NotificationRenderHook> = {}
        ) {
            removers.push(notificationStore.registerRenderHook({
                name: `spec:hook-${removers.length}`, filter: { handler: "late-handler" }, render,
                ...overrides
            }));
        }

        beforeEach(() => {
            vi.useFakeTimers();
        });

        afterEach(() => {
            vi.useRealTimers();
            for (const remove of removers.splice(0)) {
                remove();
            }
        });

        it("reports the filters of the hooks that are not live only, with the handlers", () => {
            const { api } = fakeApi();
            for (let index = 0; index < 50; index++) {
                register(() => null, { filter: { tag: `tag-${index}` } });
            }
            startDesktopNotifications();
            expect(api.reportState.mock.lastCall?.[0].renderFilters).toHaveLength(50);
            for (const remove of removers.splice(0)) {
                remove();
            }

            register(() => null);
            register(() => null, { filter: { tag: "live" }, isLiveOnly: true });
            fakeHost.setFeed({});
            expect(api.reportState).toHaveBeenCalledTimes(1);
            fakeHost.setFeed({}, { areRenderHooksChanged: true });
            expect(api.reportState).toHaveBeenLastCalledWith(
                { handlers: [], renderFilters: [ { handler: "late-handler" } ] });
            fakeHost.registerHandler("late-handler");
            expect(api.reportState).toHaveBeenLastCalledWith({
                handlers: [ "late-handler" ], renderFilters: [ { handler: "late-handler" } ]
            });
            expect(api.reportState).toHaveBeenCalledTimes(3);
        });

        it.each(NOTIFICATION_RENDER_FIXTURES)("answers with the patch of its hooks: $name",
            async ({ base, patches, isLastRefused, answer }) => {
                const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
                const { api, requestRender } = fakeApi();
                fakeHost.setFeed({ notifications: [ SCRIPTED ] });
                startDesktopNotifications();
                for (const patch of patches) {
                    register(() => patch);
                }
                register(() => ({ title: "Lost" }), { isLiveOnly: true });
                requestRender({ ...REQUEST, base });
                await vi.advanceTimersByTimeAsync(0);
                expect(api.sendRenderPatch).toHaveBeenCalledExactlyOnceWith("render-1", answer);
                expect(consoleError).toHaveBeenCalledTimes(isLastRefused ? 1 : 0);
                expect(vi.getTimerCount()).toBe(0);
            });

        it("waits 300 ms for the revision to reach the feed, and then answers null", async () => {
            const { api, requestRender } = fakeApi();
            startDesktopNotifications();
            register(({ notification }) => ({ title: `Seen ${notification.title}` }));
            const newer = { ...SCRIPTED, revision: "r2", title: "later" };
            requestRender({ ...REQUEST, revision: "r2" });
            await vi.advanceTimersByTimeAsync(GENERATION_WAIT_MS - 1);
            fakeHost.setFeed({ notifications: [ SCRIPTED ] });
            await vi.advanceTimersByTimeAsync(0);
            expect(api.sendRenderPatch).not.toHaveBeenCalled();
            fakeHost.setFeed({ notifications: [ newer ] });
            await vi.advanceTimersByTimeAsync(0);
            expect(api.sendRenderPatch)
                .toHaveBeenCalledExactlyOnceWith("render-1", { title: "Seen later" });

            for (const [ index, missing ] of [
                { revision: "r1" }, { id: "b" }, { raisedAt: "2026-12-10 11:00:00.000Z" }
            ].entries()) {
                requestRender({ ...REQUEST, revision: "r2", ...missing, requestId: "render-2" });
                await vi.advanceTimersByTimeAsync(GENERATION_WAIT_MS - 1);
                expect(api.sendRenderPatch).toHaveBeenCalledTimes(index + 1);
                await vi.advanceTimersByTimeAsync(1);
                expect(api.sendRenderPatch).toHaveBeenLastCalledWith("render-2", null);
            }
            expect(vi.getTimerCount()).toBe(0);
        });

        it("answers null when the render fails, and logs the error to the console", async () => {
            const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
            const { api, requestRender } = fakeApi();
            fakeHost.setFeed({ notifications: [ SCRIPTED ] });
            startDesktopNotifications();
            const error = new Error("no module");
            fakePort.render.mockRejectedValueOnce(error);
            requestRender(REQUEST);
            await vi.advanceTimersByTimeAsync(0);
            expect(api.sendRenderPatch).toHaveBeenCalledExactlyOnceWith("render-1", null);
            expect(consoleError).toHaveBeenCalledExactlyOnceWith(
                "The render hooks were not applied to a system notification.", error);
        });
    });

    it("stops listening when the channel ends", () => {
        const { api, listeners, iconListeners, renderListeners } = fakeApi();
        startDesktopNotifications();
        const end = companion().connect(fakePort);
        const sizes = () => [ listeners.size, iconListeners.size, renderListeners.size ];
        expect(sizes()).toEqual([ 2, 2, 2 ]);
        if (typeof end === "function") {
            end();
        }
        expect(sizes()).toEqual([ 1, 1, 1 ]);
        api.reportState.mockClear();
        fakeHost.registerHandler("late");
        expect(api.reportState).toHaveBeenCalledTimes(1);
    });
});
