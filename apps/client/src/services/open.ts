import Component from "../components/component.js";
import FNote from "../entities/fnote.js";
import { canOpenUrl } from "../utils/url.js";
import { watchOpenedFile } from "./file_watcher.js";
import { t } from "./i18n.js";
import options from "./options.js";
import server from "./server.js";
import toast from "./toast.js";
import utils from "./utils.js";


interface TmpResponse {
    tmpFilePath: string;
}

export function checkType(type: string) {
    if (type !== "notes" && type !== "attachments") {
        throw new Error(`Unrecognized type '${type}', should be 'notes' or 'attachments'`);
    }
}

function getFileUrl(type: string, noteId?: string) {
    checkType(type);

    return getUrlForDownload(`api/${type}/${noteId}/download`);
}

function getOpenFileUrl(type: string, noteId: string) {
    checkType(type);

    return getUrlForDownload(`api/${type}/${noteId}/open`);
}

function download(url: string) {
    if (window.electronApi) {
        window.electronApi.shell.downloadURL(url);
    } else if (window.standaloneApi?.save) {
        void saveToDevice(url);
    } else {
        window.location.href = url;
    }
}

export function downloadFileNote(note: FNote, parentComponent: Component | null, ntxId: string | null | undefined) {
    if (parentComponent && (
        (note.type === "file" && note.mime === "application/pdf")
        || note.noteId === "_backendLog"
    )) {
        // Special handling, manages its own downloading process.
        parentComponent.triggerEvent("customDownload", { ntxId });
        return;
    }

    const url = `${getFileUrl("notes", note.noteId)}?${Date.now()}`; // don't use cache
    download(url);
}

function downloadAttachment(attachmentId: string) {
    const url = `${getFileUrl("attachments", attachmentId)}?${Date.now()}`; // don't use cache

    download(url);
}

async function openCustom(type: string, entityId: string) {
    checkType(type);
    if (!window.electronApi) {
        return;
    }

    const resp = await server.post<TmpResponse>(`${type}/${entityId}/save-to-tmp-dir`);
    watchOpenedFile(resp.tmpFilePath);
    if (!await window.electronApi.shell.openCustom(resp.tmpFilePath)) {
        toast.showError(t("open.custom_failed"));
    }
}

const openNoteCustom = async (noteId: string) => await openCustom("notes", noteId);
const openAttachmentCustom = async (attachmentId: string) => await openCustom("attachments", attachmentId);

function downloadRevision(noteId: string, revisionId: string) {
    const url = getUrlForDownload(`api/revisions/${revisionId}/download`);

    download(url);
}

/**
 * @param url - should be without initial slash!!!
 */
export function getUrlForDownload(url: string) {
    if (utils.isElectron()) {
        // electron needs absolute URL, so we extract current host, port, protocol
        return `${getHost()}/${url}`;
    }
    // web server can be deployed on subdomain, so we need to use a relative path
    return url;

}

function canOpenInBrowser(mime: string) {
    return mime === "application/pdf" || mime.startsWith("image") || mime.startsWith("audio") || mime.startsWith("video");
}

async function openExternally(type: string, entityId: string, mime: string) {
    checkType(type);

    if (utils.isElectron()) {
        const resp = await server.post<TmpResponse>(`${type}/${entityId}/save-to-tmp-dir`);
        watchOpenedFile(resp.tmpFilePath);

        const res = await window.electronApi?.shell.openPath(resp.tmpFilePath);

        if (res) {
            // fallback in case there's no default application for this file
            window.open(getFileUrl(type, entityId));
        }
    } else {
        // allow browser to handle opening common file
        if (canOpenInBrowser(mime)) {
            window.open(getOpenFileUrl(type, entityId));
        } else {
            // What cannot be previewed is downloaded, which on mobile means the share sheet:
            // navigating to the attachment response would be dropped there (see download()).
            download(getFileUrl(type, entityId));
        }
    }
}

export const openNoteExternally = async (noteId: string, mime: string) => await openExternally("notes", noteId, mime);
const openAttachmentExternally = async (attachmentId: string, mime: string) => await openExternally("attachments", attachmentId, mime);

/**
 * Opens `url` outside Trilium, with the browser or the app that handles it, such as the YouTube app
 * on Android, where the WebView hands the new window to the system. An address that
 * `canOpenUrl()` refuses is ignored, so a caller can pass one that a note holds.
 */
export function openUrlExternally(url: string | null | undefined) {
    if (!canOpenUrl(url)) return;

    if (window.electronApi) {
        window.electronApi.shell.openExternal(url);
    } else {
        window.open(url, "_blank", "noopener,noreferrer");
    }
}

function getHost() {
    const url = new URL(window.location.href);
    return `${url.protocol}//${url.hostname}:${url.port}`;
}

async function openNoteOnServer(noteId: string) {
    // Get the sync server host from options
    const syncServerHost = options.get("syncServerHost");

    if (!syncServerHost) {
        console.error("No sync server host configured");
        return;
    }

    const url = new URL(`#root/${noteId}`, syncServerHost).toString();

    // Use window.open to ensure link opens in external browser in Electron
    window.open(url, '_blank', 'noopener,noreferrer');
}

async function openDirectory(directory: string) {
    if (!utils.isElectron()) {
        console.error("Not running in an Electron environment.");
        return;
    }

    try {
        // Resolves to an empty string once the file manager is up, or to the reason it is not.
        const failure = await window.electronApi?.shell.openPath(directory);
        if (failure) {
            reportDirectoryFailure(directory, failure);
        }
    } catch (e) {
        // File system errors, e.g. the path no longer exists or is inaccessible.
        reportDirectoryFailure(directory, e instanceof Error ? e.message : String(e));
    }
}

/**
 * Shows a file in the file manager, selected, rather than opening it — which is what to do with a
 * file the user has no reader for. The database is the one such file Trilium points at.
 *
 * Nothing comes back, so nothing can be reported: the OS is asked to bring a window forward, and
 * whether it did is not something Electron answers.
 */
function revealFile(filePath: string) {
    if (!utils.isElectron()) {
        console.error("Not running in an Electron environment.");
        return;
    }

    window.electronApi?.shell.showItemInFolder(filePath);
}

/** Reported to the user, not only the console: a silent failure reads as the link doing nothing at all. */
function reportDirectoryFailure(directory: string, reason: string) {
    console.error("Failed to open directory:", directory, reason);
    toast.showError(t("open.directory_failed", { directory, reason }));
}

/**
 * Saves a download through the mobile app's share sheet, which is how a file leaves the Capacitor
 * WebView: it has no download manager, so `window.location.href` would resolve to an `attachment`
 * response that nothing ever writes.
 *
 * The sheet is the confirmation, so only a failure is worth a message; dismissing it is a choice,
 * not an error.
 */
async function saveToDevice(url: string) {
    const result = await window.standaloneApi?.save?.saveUrl(url);

    if (result?.status === "failed") {
        console.error("Failed to save the download:", url, result.message);
        toast.showError(t("open.download_failed", { reason: result.message ?? "" }));
    }
}

export default {
    download,
    downloadFileNote,
    downloadRevision,
    downloadAttachment,
    getUrlForDownload,
    openNoteExternally,
    openAttachmentExternally,
    openUrlExternally,
    openNoteCustom,
    openAttachmentCustom,
    openNoteOnServer,
    openDirectory,
    revealFile
};
