/**
 * @module
 *
 * The pictures of the icons of system notifications. A window draws a picture when the main process
 * asks for it. The main process checks the picture, decodes it, keeps it in memory and, on Windows,
 * writes it to a file for the XML of a toast. A notification whose picture is missing shows the
 * icon of the application.
 */
import type { NotificationIconRequest } from "@triliumnext/commons";
import { getLog } from "@triliumnext/core";
import { getNotificationErrorCode } from "@triliumnext/core/src/services/notifications/model.js";
import { createHash } from "crypto";
import electron, { type BrowserWindow, type NativeImage, type WebContents } from "electron";
import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";

import type { PresentedIcon } from "./presentation.js";

/** The width and the height of a picture, in pixels. */
export const ICON_SIZE = 128;
/** A window has this long to answer a request for a picture. */
export const ICON_WAIT_MS = 400;
/** The longest `data:` URL that a window can answer with. */
export const MAX_ICON_URL_LENGTH = 64 * 1024;
/** The cache keeps at most this many pictures, and drops the oldest beyond them. */
export const ICON_CACHE_LIMIT = 100;
export const ICON_REQUEST_CHANNEL = "notification-icon-request";
const DATA_URL_PREFIX = "data:image/png;base64,";
const PNG_SIGNATURE = Buffer.from([ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ]);
const FILE_NAME_LENGTH = 16;

/** The picture of an icon, decoded in the main process. */
export interface NotificationPicture {
    image: NativeImage;
    /** On Windows, the `file:///` URL of the PNG file, for the XML of a toast. */
    fileUrl?: string;
}

/** Why the main process refused the answer of a window. */
export type PictureRefusal = "type" | "too-large" | "dimensions" | "not-decoded";

/** What the cache needs of the relay of presses. */
export interface IconWindows {
    /** The windows whose companion listens, the last focused first. */
    getCompanionWindows(): BrowserWindow[];
}

/** The answer of a window, or `null` when none came in time. */
type Answer = { dataUrl: unknown } | null;

interface PendingRequest {
    requestId: string;
    webContentsId: number;
    resolve: (answer: Answer) => void;
    timer?: ReturnType<typeof setTimeout>;
}

export class NotificationIcons {

    /** The pictures by the key of their icon, the oldest first. */
    private readonly pictures = new Map<string, NotificationPicture>();
    /** The loads that run, by the key of their icon. */
    private readonly loads = new Map<string, Promise<void>>();
    private readonly requests = new Map<string, PendingRequest>();
    private requestCount = 0;
    /** Empties the folder of the files once per start, before the first file. */
    private folderReady: Promise<void> | null = null;

    /** @param folder the folder of the PNG files on Windows, `null` elsewhere. */
    constructor(
        private readonly windows: IconWindows,
        private readonly folder: string | null
    ) {}

    /** The picture of an icon, when the cache has it. */
    get(icon: PresentedIcon) {
        return this.pictures.get(getKey(icon)) ?? null;
    }

    /**
     * Asks a window for the picture of an icon that the cache lacks. Resolves once the picture is
     * in the cache or the load ended without one: after {@link ICON_WAIT_MS} at most when the
     * window does not answer. Never rejects.
     */
    load(icon: PresentedIcon): Promise<void> {
        const key = getKey(icon);
        if (this.pictures.has(key)) {
            return Promise.resolve();
        }

        let load = this.loads.get(key);
        if (!load) {
            load = this.request(key, icon)
                .catch((e) => logFailure(e))
                .finally(() => this.loads.delete(key));
            this.loads.set(key, load);
        }
        return load;
    }

    /** Takes the answer to a request, from the window that was asked only. */
    receive(webContentsId: number, requestId: unknown, dataUrl: unknown) {
        const pending = typeof requestId === "string" ? this.requests.get(requestId) : undefined;
        if (pending?.webContentsId === webContentsId) {
            this.settle(pending, { dataUrl });
        }
    }

    /** Ends the requests that wait, as if their window drew nothing. */
    dispose() {
        for (const pending of [ ...this.requests.values() ]) {
            this.settle(pending, { dataUrl: null });
        }
    }

    /** Asks a window for a picture, checks the answer and keeps the picture. */
    private async request(key: string, icon: PresentedIcon) {
        const webContents = this.pickWebContents();
        if (!webContents) {
            return;
        }

        const answer = await this.ask(webContents, icon);
        if (!answer) {
            logMissing("no-answer");
            return;
        }
        // The window could not draw the icon.
        if (answer.dataUrl === null) {
            return;
        }
        const decoded = readPicture(answer.dataUrl, ICON_SIZE);
        if (typeof decoded === "string") {
            logMissing(decoded);
            return;
        }

        const picture: NotificationPicture = { image: decoded.image };
        if (this.folder !== null) {
            picture.fileUrl = await this.writeFile(this.folder, key, decoded.png);
        }
        this.keep(key, picture);
    }

    /** The window to ask: one on screen first, since a hidden window can leave it unanswered. */
    private pickWebContents() {
        const windows = this.windows.getCompanionWindows();
        const window = windows.find((shown) => shown.isVisible() && !shown.isMinimized())
            ?? windows.at(0);
        return window?.webContents ?? null;
    }

    private ask(webContents: WebContents, { iconClass, color, isNoteColor }: PresentedIcon) {
        this.requestCount++;
        const requestId = `icon-${this.requestCount}`;
        const request: NotificationIconRequest = {
            requestId, iconClass, color, ...isNoteColor ? { isNoteColor } : {}, size: ICON_SIZE
        };
        return new Promise<Answer>((resolve) => {
            const pending: PendingRequest = { requestId, webContentsId: webContents.id, resolve };
            pending.timer = setTimeout(() => this.settle(pending, null), ICON_WAIT_MS);
            this.requests.set(requestId, pending);
            webContents.send(ICON_REQUEST_CHANNEL, request);
        });
    }

    private settle(pending: PendingRequest, answer: Answer) {
        clearTimeout(pending.timer);
        this.requests.delete(pending.requestId);
        pending.resolve(answer);
    }

    /** Writes the PNG of a picture into the folder, and gives its URL. */
    private async writeFile(folder: string, key: string, png: Buffer) {
        this.folderReady ??= emptyFolder(folder);
        await this.folderReady;
        const file = path.join(folder, `${hashKey(key)}.png`);
        await fs.promises.writeFile(file, png);
        return pathToFileURL(file).href;
    }

    private keep(key: string, picture: NotificationPicture) {
        const [ oldest ] = this.pictures.keys();
        if (oldest !== undefined && this.pictures.size >= ICON_CACHE_LIMIT) {
            this.pictures.delete(oldest);
        }
        this.pictures.set(key, picture);
    }

}

/**
 * Checks the answer of a window, and decodes its picture: a PNG of `size` by `size` pixels in a
 * `data:` URL of at most {@link MAX_ICON_URL_LENGTH} characters.
 *
 * @returns the picture with its PNG encoded again, or why it was refused.
 */
export function readPicture(
    dataUrl: unknown,
    size: number
): { image: NativeImage; png: Buffer } | PictureRefusal {
    if (typeof dataUrl !== "string" || !dataUrl.startsWith(DATA_URL_PREFIX)) {
        return "type";
    }
    if (dataUrl.length > MAX_ICON_URL_LENGTH) {
        return "too-large";
    }
    const bytes = Buffer.from(dataUrl.substring(DATA_URL_PREFIX.length), "base64");
    // The size is read from the header, so a picture of another size is never decoded.
    if (!isPngOfSize(bytes, size)) {
        return "dimensions";
    }
    const image = electron.nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) {
        return "not-decoded";
    }
    return { image, png: image.toPNG() };
}

/** Whether the bytes start with the signature of a PNG and a header of `size` by `size` pixels. */
function isPngOfSize(bytes: Buffer, size: number) {
    return bytes.length >= 24 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)
        && bytes.toString("latin1", 12, 16) === "IHDR"
        && bytes.readUInt32BE(16) === size && bytes.readUInt32BE(20) === size;
}

/** Removes the files of an earlier start. A file that the system still reads can stay. */
async function emptyFolder(folder: string) {
    try {
        await fs.promises.rm(folder, { recursive: true, force: true });
    } catch (e) {
        logFailure(e);
    }
    await fs.promises.mkdir(folder, { recursive: true });
}

/** The key of an icon in the cache. */
function getKey({ iconClass, color, isNoteColor }: PresentedIcon) {
    return JSON.stringify([ iconClass, color, isNoteColor === true ]);
}

function hashKey(key: string) {
    return createHash("sha256").update(key).digest("hex").substring(0, FILE_NAME_LENGTH);
}

function logMissing(code: PictureRefusal | "no-answer") {
    getLog().info(`System notifications: no picture of an icon: ${code}.`);
}

function logFailure(error: unknown) {
    getLog().error("System notifications: the step icon failed: "
        + `${getNotificationErrorCode(error)}.`);
}
