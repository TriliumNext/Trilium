import type {
    NotificationRenderRequest, NotificationRendition, TriliumNotification
} from "@triliumnext/commons";
import {
    NOTIFICATION_RENDER_FIXTURES
} from "@triliumnext/commons/src/lib/notification_render_fixtures.js";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const log = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));

vi.mock("electron", () => ({ default: {} }));

vi.mock("@triliumnext/core", async (importOriginal) => ({
    ...await importOriginal<typeof import("@triliumnext/core")>(),
    getLog: () => log
}));

import {
    NotificationRenditions, RENDER_REQUEST_CHANNEL, RENDITION_WAIT_MS
} from "./renditions.js";

const BASE: NotificationRendition = { title: "Pay the invoice", icon: "bx bx-alarm" };
const NOTIFICATION = {
    id: "a", notificationId: "a:1", raisedAt: "2026-12-24 10:00:00.000Z", revision: "r1",
    title: "Pay the invoice"
} as TriliumNotification;
const PLAIN_NOTE = { icon: "bx bx-star", isProtected: false };

interface FakeWindow {
    isVisible(): boolean;
    isMinimized(): boolean;
    webContents: { id: number; send: ReturnType<typeof vi.fn> };
}

function fakeWindow(id: number, { isVisible = true, isMinimized = false } = {}): FakeWindow {
    return {
        isVisible: () => isVisible,
        isMinimized: () => isMinimized,
        webContents: { id, send: vi.fn() }
    };
}

/** The renditions over windows whose hooks select every notification, the last focused first. */
function createRenditions(windows: FakeWindow[]) {
    return new NotificationRenditions({
        getRenderWindows: () => windows as unknown as BrowserWindow[]
    });
}

/** The last request that a window got. */
function requestOf(window: FakeWindow) {
    const call = window.webContents.send.mock.lastCall;
    if (!call) {
        throw new Error("The window got no request");
    }
    expect(call[0]).toBe(RENDER_REQUEST_CHANNEL);
    return call[1] as NotificationRenderRequest;
}

describe("NotificationRenditions", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        log.info.mockClear();
        log.error.mockClear();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("wants a notification that a window's hooks select, and no sensitive one", () => {
        const getRenderWindows = vi.fn((shown: TriliumNotification) =>
            (shown.id === "a" ? [ fakeWindow(1) as unknown as BrowserWindow ] : []));
        const renditions = new NotificationRenditions({ getRenderWindows });
        expect(renditions.isWanted(NOTIFICATION, null)).toBe(true);
        expect(renditions.isWanted(NOTIFICATION, PLAIN_NOTE)).toBe(true);
        expect(renditions.isWanted({ ...NOTIFICATION, id: "b" }, null)).toBe(false);

        getRenderWindows.mockClear();
        expect(renditions.isWanted({ ...NOTIFICATION, sensitive: true }, null)).toBe(false);
        expect(renditions.isWanted(NOTIFICATION, { ...PLAIN_NOTE, isProtected: true })).toBe(false);
        expect(getRenderWindows).not.toHaveBeenCalled();
    });

    it("asks one window, on screen first, about the revision and the base", async () => {
        const [ hidden, minimized, shown, other ] = [
            fakeWindow(1, { isVisible: false }), fakeWindow(2, { isMinimized: true }),
            fakeWindow(3), fakeWindow(4)
        ];
        const renditions = createRenditions([ hidden, minimized, shown, other ]);
        const load = renditions.load(NOTIFICATION, BASE);
        const request = requestOf(shown);
        expect(request).toEqual({
            requestId: expect.any(String), id: "a", raisedAt: "2026-12-24 10:00:00.000Z",
            revision: "r1", base: BASE
        });
        for (const { webContents } of [ hidden, minimized, other ]) {
            expect(webContents.send).not.toHaveBeenCalled();
        }

        // Another window, or an ID that names no request, answers nothing.
        renditions.receive(4, request.requestId, { title: "Foreign" });
        renditions.receive(3, "unknown", { title: "Unknown" });
        renditions.receive(3, 1, { title: "Unknown" });
        renditions.receive(3, request.requestId, { title: "Pay today" });
        renditions.receive(3, request.requestId, { title: "Twice" });
        expect(await load).toEqual({
            notificationId: "a:1", revision: "r1", base: BASE,
            rendition: { ...BASE, title: "Pay today" }
        });
        expect(vi.getTimerCount()).toBe(0);
        expect(log.info).not.toHaveBeenCalled();

        const byHidden = createRenditions([ hidden ]).load(NOTIFICATION, BASE);
        expect(requestOf(hidden).id).toBe("a");
        void byHidden;
    });

    it("gives the base after 400 ms without an answer, and drops a late one", async () => {
        const window = fakeWindow(3);
        const renditions = createRenditions([ window ]);
        const loaded = vi.fn();
        void renditions.load(NOTIFICATION, BASE).then(loaded);
        await vi.advanceTimersByTimeAsync(RENDITION_WAIT_MS - 1);
        expect(loaded).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        const answer = { notificationId: "a:1", revision: "r1", base: BASE, rendition: BASE };
        expect(loaded).toHaveBeenCalledExactlyOnceWith(answer);
        expect(log.info).toHaveBeenCalledExactlyOnceWith(
            "System notifications: no rendition of a notification: no-answer.");
        renditions.receive(3, requestOf(window).requestId, { title: "Late" });
        await vi.advanceTimersByTimeAsync(0);
        expect(loaded).toHaveBeenCalledTimes(1);
    });

    it.each(NOTIFICATION_RENDER_FIXTURES)("applies the answer of a window: $name", async (
        { base, answer, rendition }
    ) => {
        const window = fakeWindow(3);
        const renditions = createRenditions([ window ]);
        const load = renditions.load(NOTIFICATION, base);
        renditions.receive(3, requestOf(window).requestId, structuredClone(answer));
        expect((await load).rendition).toStrictEqual(rendition);
        expect(log.info).not.toHaveBeenCalled();
    });

    it("refuses an answer that fails a check, takes too much or refers to itself", async () => {
        const window = fakeWindow(3);
        const renditions = createRenditions([ window ]);
        const large = { ...BASE, description: "d".repeat(9000) };
        const cyclic: Record<string, unknown> = { title: "Pay today" };
        cyclic.self = cyclic;
        const answers: [ unknown, NotificationRendition ][] = [
            ...[
                undefined, "Pay today", { title: "" }, { title: "Pay today", actions: [] },
                { icon: "bx\"" }, { title: "Pay today", state: "read" }, cyclic, 10n,
                { description: "d".repeat(9000) }
            ].map((answer): [ unknown, NotificationRendition ] => [ answer, BASE ]),
            [ { description: "e".repeat(9001) }, large ]
        ];
        for (const [ index, [ answer, base ] ] of answers.entries()) {
            const load = renditions.load(NOTIFICATION, base);
            renditions.receive(3, requestOf(window).requestId, answer);
            expect((await load).rendition, String(index)).toBe(base);
            expect(log.info).toHaveBeenCalledTimes(index + 1);
        }
        expect(log.info).toHaveBeenLastCalledWith(
            "System notifications: no rendition of a notification: invalid.");
    });

    it("gives the base when no window is left or the request does not go out", async () => {
        expect((await createRenditions([]).load(NOTIFICATION, BASE)).rendition).toBe(BASE);
        expect(log.error).not.toHaveBeenCalled();

        const broken = fakeWindow(3);
        broken.webContents.send.mockImplementation(() => {
            throw new Error("Object has been destroyed");
        });
        expect((await createRenditions([ broken ]).load(NOTIFICATION, BASE)).rendition).toBe(BASE);
        expect(log.error).toHaveBeenCalledExactlyOnceWith(
            "System notifications: the step rendition failed: internal.");
        expect(log.info).not.toHaveBeenCalled();
    });

    it("ends the requests that wait at its end, with the base and without a log", async () => {
        const window = fakeWindow(3);
        const renditions = createRenditions([ window ]);
        const loads = [ renditions.load(NOTIFICATION, BASE), renditions.load(NOTIFICATION, BASE) ];
        renditions.dispose();
        for (const { rendition } of await Promise.all(loads)) {
            expect(rendition).toBe(BASE);
        }
        expect(vi.getTimerCount()).toBe(0);
        expect(log.info).not.toHaveBeenCalled();
    });
});
