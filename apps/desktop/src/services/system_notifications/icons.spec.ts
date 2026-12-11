import fs from "fs";
import os from "os";
import path from "path";
import { pathToFileURL } from "url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ log: { info: vi.fn(), error: vi.fn() } }));

vi.mock("electron", () => ({
    default: {
        nativeImage: {
            createFromBuffer: (bytes: Buffer) => ({
                isEmpty: () => bytes.includes("broken"),
                toPNG: () => Buffer.concat([ Buffer.from("encoded:"), bytes ])
            })
        }
    }
}));

vi.mock("@triliumnext/core", async (importOriginal) => ({
    ...await importOriginal<typeof import("@triliumnext/core")>(),
    getLog: () => h.log
}));

import type { BrowserWindow } from "electron";

import {
    ICON_CACHE_LIMIT, ICON_REQUEST_CHANNEL, ICON_SIZE, ICON_WAIT_MS, MAX_ICON_URL_LENGTH,
    NotificationIcons, readPicture
} from "./icons.js";

const STAR = { iconClass: "tn-icon bx bx-star", color: "#2f855a" };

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

/** The icons over windows whose companions listen, the last focused first. */
function createIcons(windows: FakeWindow[], folder: string | null = null) {
    return new NotificationIcons(
        { getCompanionWindows: () => windows as unknown as BrowserWindow[] }, folder);
}

/** A PNG of `size` by `size` pixels as far as its header goes, as a `data:` URL. */
function pngUrl(size = ICON_SIZE, pixels = "pixels", header: Partial<PngHeader> = {}) {
    const { width = size, height = size, chunk = "IHDR", signature = PNG_SIGNATURE } = header;
    const bytes = Buffer.alloc(24);
    Buffer.from(signature).copy(bytes);
    bytes.writeUInt32BE(13, 8);
    bytes.write(chunk, 12, "latin1");
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    return `data:image/png;base64,${Buffer.concat([ bytes, Buffer.from(pixels) ])
        .toString("base64")}`;
}

interface PngHeader {
    width: number;
    height: number;
    chunk: string;
    signature: number[];
}

const PNG_SIGNATURE = [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ];

/** The request that the icons sent to a window. */
function requestOf(window: FakeWindow, index = -1) {
    const call = window.webContents.send.mock.calls.at(index);
    if (!call) {
        throw new Error("The window got no request");
    }
    expect(call[0]).toBe(ICON_REQUEST_CHANNEL);
    return call[1] as { requestId: string; iconClass: string; color: string; size: number };
}

describe("NotificationIcons", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        h.log.info.mockClear();
        h.log.error.mockClear();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("asks a window on screen for a missing picture, once, and keeps the answer", async () => {
        const hidden = fakeWindow(1, { isVisible: false });
        const minimized = fakeWindow(2, { isMinimized: true });
        const shown = fakeWindow(3);
        const icons = createIcons([ hidden, minimized, shown ]);
        const first = icons.load(STAR);
        const second = icons.load({ ...STAR });
        expect(icons.load({ ...STAR, color: "red" })).not.toBe(first);
        expect(icons.load({ ...STAR, isNoteColor: true })).not.toBe(first);
        expect(second).toBe(first);
        expect(hidden.webContents.send).not.toHaveBeenCalled();
        expect(minimized.webContents.send).not.toHaveBeenCalled();
        expect(shown.webContents.send).toHaveBeenCalledTimes(3);
        const request = requestOf(shown, 0);
        expect(request).toStrictEqual({
            requestId: expect.any(String), ...STAR, size: ICON_SIZE
        });
        expect(requestOf(shown, 2)).toEqual({
            requestId: expect.any(String), ...STAR, isNoteColor: true, size: ICON_SIZE
        });

        icons.receive(3, request.requestId, pngUrl());
        await first;
        const picture = icons.get({ ...STAR });
        expect(picture?.image.isEmpty()).toBe(false);
        expect(picture?.fileUrl).toBeUndefined();
        expect(icons.get({ ...STAR, iconClass: "bx bx-cog" })).toBeNull();
        expect(icons.get({ ...STAR, isNoteColor: true })).toBeNull();

        await icons.load(STAR);
        expect(shown.webContents.send).toHaveBeenCalledTimes(3);
        expect(h.log.info).not.toHaveBeenCalled();
    });

    it("asks a hidden window when none is on screen, and nothing without a window", async () => {
        const hidden = fakeWindow(1, { isVisible: false });
        await createIcons([]).load(STAR);
        void createIcons([ hidden ]).load(STAR);
        expect(hidden.webContents.send).toHaveBeenCalledTimes(1);
        expect(h.log.error).not.toHaveBeenCalled();
    });

    it("waits 400 ms for the window that it asked, and takes no other answer", async () => {
        const window = fakeWindow(3);
        const icons = createIcons([ window ]);
        let isLoaded = false;
        const load = icons.load(STAR).then(() => {
            isLoaded = true;
        });
        const { requestId } = requestOf(window);
        icons.receive(4, requestId, pngUrl());
        icons.receive(3, "icon-0", pngUrl());
        icons.receive(3, 1, pngUrl());
        await vi.advanceTimersByTimeAsync(ICON_WAIT_MS - 1);
        expect(isLoaded).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await load;
        expect(icons.get(STAR)).toBeNull();
        expect(h.log.info).toHaveBeenCalledExactlyOnceWith(
            "System notifications: no picture of an icon: no-answer.");

        // A late answer finds no request, and the next load asks again.
        icons.receive(3, requestId, pngUrl());
        await Promise.resolve();
        expect(icons.get(STAR)).toBeNull();
        void icons.load(STAR);
        expect(window.webContents.send).toHaveBeenCalledTimes(2);
    });

    it("keeps nothing when the window could not draw the icon, and logs nothing", async () => {
        const window = fakeWindow(3);
        const icons = createIcons([ window ]);
        const load = icons.load(STAR);
        icons.receive(3, requestOf(window).requestId, null);
        await load;
        expect(icons.get(STAR)).toBeNull();
        expect(h.log.info).not.toHaveBeenCalled();
    });

    it("refuses an answer that is no PNG of the size it asked for, by a code", async () => {
        const window = fakeWindow(3);
        const icons = createIcons([ window ]);
        const answers = [ "data:image/jpeg;base64,AAAA", pngUrl(ICON_SIZE * 2), 42 ];
        for (const [ index, answer ] of answers.entries()) {
            const load = icons.load({ ...STAR, color: `#00000${index}` });
            icons.receive(3, requestOf(window).requestId, answer);
            await load;
        }
        expect(h.log.info.mock.calls).toEqual([
            [ "System notifications: no picture of an icon: type." ],
            [ "System notifications: no picture of an icon: dimensions." ],
            [ "System notifications: no picture of an icon: type." ]
        ]);
    });

    it("ends the requests that wait at its end, without a picture or a log", async () => {
        const window = fakeWindow(3);
        const icons = createIcons([ window ]);
        const load = icons.load(STAR);
        icons.dispose();
        await load;
        expect(icons.get(STAR)).toBeNull();
        expect(vi.getTimerCount()).toBe(0);
        expect(h.log.info).not.toHaveBeenCalled();
    });

    it("keeps a hundred pictures, and lets the oldest go", async () => {
        const window = fakeWindow(3);
        const icons = createIcons([ window ]);
        for (let index = 0; index <= ICON_CACHE_LIMIT; index++) {
            const load = icons.load({ ...STAR, color: `#${index}` });
            icons.receive(3, requestOf(window).requestId, pngUrl());
            await load;
        }
        expect(icons.get({ ...STAR, color: "#0" })).toBeNull();
        expect(icons.get({ ...STAR, color: "#1" })).not.toBeNull();
        expect(icons.get({ ...STAR, color: `#${ICON_CACHE_LIMIT}` })).not.toBeNull();
    });

    describe("on Windows", () => {
        let root = "";

        beforeEach(() => {
            vi.useRealTimers();
            root = fs.mkdtempSync(path.join(os.tmpdir(), "trilium-icons-"));
        });

        afterEach(() => {
            fs.rmSync(root, { recursive: true, force: true });
        });

        it("writes each picture as encoded again, once the files of an earlier start are gone",
            async () => {
                const folder = path.join(root, "notification-icons");
                fs.mkdirSync(folder);
                fs.writeFileSync(path.join(folder, "earlier.png"), "earlier");
                const window = fakeWindow(3);
                const icons = createIcons([ window ], folder);
                const answer = pngUrl();

                for (const icon of [ STAR, { ...STAR, color: "red" } ]) {
                    const load = icons.load(icon);
                    icons.receive(3, requestOf(window).requestId, answer);
                    await load;
                }
                const files = fs.readdirSync(folder);
                expect(files).toHaveLength(2);
                expect(files.every((file) => /^[0-9a-f]{16}\.png$/.test(file))).toBe(true);
                const fileUrl = icons.get(STAR)?.fileUrl;
                expect(fileUrl).toMatch(/^file:\/\/\//);
                const file = files.find((name) => fileUrl === pathToFileURL(
                    path.join(folder, name)).href);
                expect(file).toBeDefined();
                const bytes = Buffer.from(answer.substring("data:image/png;base64,".length),
                    "base64");
                expect(fs.readFileSync(path.join(folder, file ?? ""))).toEqual(
                    Buffer.concat([ Buffer.from("encoded:"), bytes ]));
            });

        it("writes the picture also when a file of an earlier start is still in use", async () => {
            const rm = vi.spyOn(fs.promises, "rm").mockRejectedValueOnce(new Error("EBUSY"));
            const window = fakeWindow(3);
            const icons = createIcons([ window ], path.join(root, "notification-icons"));
            const load = icons.load(STAR);
            icons.receive(3, requestOf(window).requestId, pngUrl());
            await load;
            expect(rm).toHaveBeenCalledTimes(1);
            expect(icons.get(STAR)?.fileUrl).toMatch(/^file:\/\/\//);
            expect(h.log.error).toHaveBeenCalledExactlyOnceWith(
                "System notifications: the step icon failed: internal.");
            rm.mockRestore();
        });

        it("logs a file that it cannot write by a code, and keeps no picture", async () => {
            const blocker = path.join(root, "blocker");
            fs.writeFileSync(blocker, "a file where the folder goes");
            const window = fakeWindow(3);
            const icons = createIcons([ window ], path.join(blocker, "notification-icons"));
            const load = icons.load(STAR);
            icons.receive(3, requestOf(window).requestId, pngUrl());
            await load;
            expect(icons.get(STAR)).toBeNull();
            expect(h.log.error).toHaveBeenCalledWith(
                "System notifications: the step icon failed: internal.");
        });
    });
});

describe("readPicture", () => {
    it("decodes a PNG of the size asked for, and gives it encoded again", () => {
        const picture = readPicture(pngUrl(8), 8);
        if (typeof picture === "string") {
            throw new Error(`Refused: ${picture}`);
        }
        expect(picture.image.isEmpty()).toBe(false);
        expect(picture.png.subarray(0, 8).toString()).toBe("encoded:");
    });

    it("refuses another type, a URL that is too long, another size and what does not decode",
        () => {
            const header = pngUrl(8, "");
            const long = header + "A".repeat(MAX_ICON_URL_LENGTH - header.length + 1);
            const [ prefix, data ] = pngUrl(8).split(",");
            const truncated = `${prefix},${Buffer.from(data, "base64").subarray(0, 20)
                .toString("base64")}`;
            const notPng = `${prefix},${Buffer.from("GIF89a and more bytes than a header")
                .toString("base64")}`;
            expect(readPicture(undefined, 8)).toBe("type");
            expect(readPicture("data:image/svg+xml;base64,AAAA", 8)).toBe("type");
            expect(readPicture(long, 8)).toBe("too-large");
            expect(readPicture(header + "A".repeat(MAX_ICON_URL_LENGTH - header.length), 8))
                .not.toBe("too-large");
            expect(readPicture(pngUrl(16), 8)).toBe("dimensions");
            expect(readPicture(pngUrl(8, "pixels", { width: 16 }), 8)).toBe("dimensions");
            expect(readPicture(pngUrl(8, "pixels", { height: 16 }), 8)).toBe("dimensions");
            expect(readPicture(pngUrl(8, "pixels", { chunk: "IDAT" }), 8)).toBe("dimensions");
            expect(readPicture(pngUrl(8, "pixels", {
                signature: [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x00 ]
            }), 8)).toBe("dimensions");
            expect(readPicture(truncated, 8)).toBe("dimensions");
            expect(readPicture(notPng, 8)).toBe("dimensions");
            expect(readPicture(pngUrl(8, "broken"), 8)).toBe("not-decoded");
        });
});
