/**
 * @module
 *
 * Shortcuts to notes on the desktop of the system. A window sends the name and the pictures of the
 * icon. The main process validates the request, asks the user to confirm it, finishes the file as a
 * draft in the Electron profile, and then puts it on the desktop.
 */
import {
    buildNoteAppLink, isPlainObject, isValidEntityId, type NoteShortcutResult
} from "@triliumnext/commons";
import { becca, binary_utils, events, getLog, sanitize } from "@triliumnext/core";
import {
    writeFileAtomically
} from "@triliumnext/server/src/services/notifications/delivery_record_file.js";
import type { ExecFileException } from "child_process";
import { createHash } from "crypto";
import electron, { type BrowserWindow } from "electron";
import fs from "fs";
import { t } from "i18next";
import path from "path";

import { getAppLinkScheme } from "../app_links.js";
import { readPicture } from "../system_notifications/icons.js";
import type { IcoPicture } from "./ico.js";
import { linuxFormat } from "./linux.js";
import { macosFormat } from "./macos.js";
import { windowsFormat } from "./windows.js";

/** The data of a shortcut. */
export interface NoteShortcut {
    /** The name to show, which is also valid as a file name. */
    name: string;
    /** The app link to the note. Its characters need no escaping in any of the formats. */
    link: string;
    /** The path of the icon file, or `null` for a default icon. */
    icon: string | null;
}

/** The kind of shortcut file that one system uses. */
export interface ShortcutFormat {
    extension: string;
    /** The sizes of the pictures that the icon needs, in pixels. */
    iconSizes: readonly number[];
    iconExtension: string;
    encodeIcon(pictures: IcoPicture[]): Buffer;
    /** Whether the file contains the name, so that each number needs a new draft. */
    isNameInFile: boolean;
    /** Whether shortcuts work on this desktop and with this package of Trilium. */
    isAvailable(): boolean;
    /** Writes a shortcut that can be started to a draft, or replaces the draft. */
    write(draft: string, shortcut: NoteShortcut): Promise<void>;
    /** Sets attributes of the draft, such as its icon. The shortcut works without them. */
    complete?(draft: string, shortcut: NoteShortcut): Promise<void>;
}

const FORMATS: Partial<Record<NodeJS.Platform, ShortcutFormat>> = {
    win32: windowsFormat, darwin: macosFormat, linux: linuxFormat
};
/** The folder of the icons and the drafts, in the Electron profile. */
const FOLDER = "note-shortcuts";
/** Leaves room for a number, the extension and, on Windows, the path of the desktop. */
const MAX_NAME_BYTES = 150;
/** The highest number that a taken name gets. */
const MAX_NUMBER = 99;

/** The request that is running. Only one runs at a time, so a script cannot stack dialogs. */
let running: AbortController | null = null;

export function setupNoteShortcuts() {
    electron.ipcMain.on("note-shortcut-icon-sizes", (event) => {
        event.returnValue = getFormat()?.iconSizes ?? [];
    });
    electron.ipcMain.handle("note-shortcut-create", async (
        event, request: unknown
    ): Promise<NoteShortcutResult> => {
        if (running) {
            return "canceled";
        }
        running = new AbortController();
        try {
            return await createOnDesktop(
                request, electron.BrowserWindow.fromWebContents(event.sender), running.signal);
        } catch (e) {
            getLog().error(`Note shortcuts: not created: ${getCause(e)}`);
            return "failed";
        } finally {
            running = null;
        }
    });
    // The dialog can show the title of a protected note, and reloading the window leaves it open.
    events.subscribe(events.LEAVE_PROTECTED_SESSION, () => running?.abort());
}

/** The format of this system, or `null` where this copy of Trilium cannot create shortcuts. */
function getFormat() {
    const format = FORMATS[process.platform];
    // The portable copy finds its data through environment variables, which a shortcut cannot set.
    const isPortable = electron.app.isPackaged && !!process.env.TRILIUM_ELECTRON_DATA_DIR;
    try {
        return !isPortable && format?.isAvailable() ? format : null;
    } catch {
        // `app.getPath()` throws without a desktop folder. Uncaught, it ends the main process.
        return null;
    }
}

/** Creates a shortcut on the desktop, once the user has approved it. */
async function createOnDesktop(
    request: unknown, window: BrowserWindow | null, signal: AbortSignal
): Promise<NoteShortcutResult> {
    const format = getFormat();
    if (!format) {
        throw new Error("this copy cannot create shortcuts");
    }

    const { name, link, pictures: urls, isTitleLocked } = readRequest(request);
    if (isTitleLocked || !window || !await isApproved(name, window, signal)) {
        return "canceled";
    }

    const root = path.join(electron.app.getPath("userData"), FOLDER);
    await fs.promises.mkdir(root, { recursive: true });
    const pictures = readPictures(urls, format.iconSizes);
    const icon = pictures && await writeIcon(pictures, format, root);
    const folder = await fs.promises.mkdtemp(path.join(root, "draft-"));
    try {
        await publish(format, { name, link, icon }, path.join(folder, `draft${format.extension}`));
        return "created";
    } finally {
        // The outcome is already known, so a failed cleanup is only logged.
        await fs.promises.rm(folder, { recursive: true, force: true })
            .catch((e) => getLog().info(`Note shortcuts: draft not removed: ${getCause(e)}`));
    }
}

/**
 * Puts a shortcut on the desktop as `Name`, or as `Name (2)` and so on if that name is taken. The
 * file system decides whether two names are the same, which can depend on their case.
 */
async function publish(format: ShortcutFormat, shortcut: NoteShortcut, draft: string) {
    const desktop = electron.app.getPath("desktop");
    for (let number = 1; number <= MAX_NUMBER; number++) {
        const name = number === 1 ? shortcut.name : `${shortcut.name} (${number})`;
        if (number === 1 || format.isNameInFile) {
            await format.write(draft, { ...shortcut, name });
            await format.complete?.(draft, shortcut)
                .catch((e) => getLog().info(`Note shortcuts: not completed: ${getCause(e)}`));
        }
        const file = path.join(desktop, `${name}${format.extension}`);
        try {
            await putInPlace(draft, file);
            return;
        } catch (e) {
            if (!await isTaken(file, e)) {
                throw e;
            }
        }
    }
    throw new Error("every number of the name is taken");
}

/**
 * Puts the finished draft on the desktop, and fails if the name is taken. No other step writes to
 * the desktop, because another program can replace the file at any time.
 */
async function putInPlace(draft: string, file: string) {
    if (process.platform === "win32") {
        // Windows locks the file during the copy, and removes what a failed copy leaves behind.
        // A hard link keeps the permissions of the profile folder instead.
        return await fs.promises.copyFile(draft, file, fs.constants.COPYFILE_EXCL);
    }

    try {
        return await fs.promises.link(draft, file);
    } catch (e) {
        if (getCause(e) === "EEXIST") {
            throw e;
        }
    }

    // The desktop is on another disk, or on one without hard links. `copyFile()` cleans up a failed
    // copy by its path, which can belong to another file by then, so this writes to the open file.
    const [ content, { mode } ] = await Promise.all([
        fs.promises.readFile(draft), fs.promises.stat(draft)
    ]);
    const handle = await fs.promises.open(file, "wx");
    try {
        await handle.chmod(mode);
        await handle.writeFile(content);
    } finally {
        await handle.close();
    }
}

/** Whether `putInPlace()` failed because the name is taken. */
async function isTaken(file: string, e: unknown) {
    const cause = getCause(e);
    if (cause !== "EPERM" || process.platform !== "win32") {
        return cause === "EEXIST";
    }
    // Windows gives the same code for a folder with this name and for a refused write.
    const stats = await fs.promises.stat(file).catch(() => null);
    return stats?.isDirectory() ?? false;
}

/**
 * Asks the user in a native dialog, which a script in the window cannot answer. The default is
 * Cancel, as the dialog can open while the user types.
 */
async function isApproved(name: string, window: BrowserWindow, signal: AbortSignal) {
    const { response } = await electron.dialog.showMessageBox(window, {
        type: "question",
        buttons: [ t("note_shortcuts.approve_cancel"), t("note_shortcuts.approve_create") ],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        title: t("note_shortcuts.approve_title"),
        message: t("note_shortcuts.approve_message", { name }),
        detail: t("note_shortcuts.approve_detail"),
        signal
    });
    return response === 1 && !signal.aborted;
}

/**
 * Validates a request, which any script in the window can send. The pictures are validated once the
 * user has approved it.
 */
function readRequest(request: unknown) {
    const { notePath, name, isTitleKnown, pictures } = isPlainObject(request) ? request : {};
    const noteIds = typeof notePath === "string" ? notePath.split("/") : [];
    const note = noteIds.every(isValidEntityId) && becca.getNote(noteIds.at(-1) ?? "");
    if (!note || typeof name !== "string") {
        throw new Error("the request is not valid");
    }
    return {
        name: getShortcutName(name),
        link: buildNoteAppLink(noteIds.join("/"), getAppLinkScheme()),
        pictures,
        // The note was locked after the window suggested its title, so the name can be that title.
        isTitleLocked: isTitleKnown !== false && !note.isContentAvailable()
    };
}

/** Decodes the pictures of an icon. Returns `null` if one is missing or not valid. */
function readPictures(urls: unknown, sizes: readonly number[]) {
    if (!Array.isArray(urls) || urls.length !== sizes.length) {
        return null;
    }
    const pictures: IcoPicture[] = [];
    for (const [ index, size ] of sizes.entries()) {
        const picture = readPicture(urls[index], size);
        if (typeof picture === "string") {
            getLog().info(`Note shortcuts: no picture of an icon: ${picture}`);
            return null;
        }
        pictures.push({ size, png: picture.png });
    }
    return pictures;
}

/** Turns a name into a file name that is valid on every system, without the extension. */
export function getShortcutName(name: string) {
    const safe = sanitize.sanitizeFileName(name.replace(/\s+/g, " "))
        // A dot at the start hides a file on macOS and Linux.
        .replace(/^[. ]+/, "");
    // Both cuts can leave a name that Windows reserves, or a dot at the end, so sanitize again.
    return sanitize.sanitizeFileName(binary_utils.truncateUtf8Bytes(safe, MAX_NAME_BYTES))
        || t("note_shortcuts.untitled");
}

/**
 * Writes the icon file and returns its path. The file name is a hash of the content, so equal icons
 * share a file, and a path that the system has cached always has the same picture.
 */
async function writeIcon(pictures: IcoPicture[], format: ShortcutFormat, folder: string) {
    const icon = format.encodeIcon(pictures);
    const hash = createHash("sha256").update(icon).digest("hex").substring(0, 16);
    const file = path.join(folder, `${hash}${format.iconExtension}`);
    if (!fs.existsSync(file)) {
        await writeFileAtomically(file, icon);
    }
    return file;
}

/** The cause of an error, for the log. The message comes last, as it can contain a path. */
function getCause(e: unknown) {
    const { code, signal, message } = e as ExecFileException;
    return code ?? signal ?? message;
}
