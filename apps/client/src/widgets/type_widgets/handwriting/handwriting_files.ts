import { NOTE_TYPE_IMAGE_ATTACHMENTS } from "@triliumnext/commons/src/lib/notes.js";

import server from "../../../services/server";
import { type DragData, TREE_CLIPBOARD_TYPE } from "../../react/hooks/drag";
import type InkSurface from "./ink_surface";

/** The image files of a paste or a drop. */
export function getImageFiles(data: DataTransfer | null | undefined) {
    return [ ...(data?.files ?? []) ].filter((file) => file.type.startsWith("image/"));
}

/** The IDs of the notes that a drag from the note tree carries, as JSON under the `text` type. */
export function getDroppedNoteIds(data: DataTransfer | null | undefined) {
    if (!data?.types.includes(TREE_CLIPBOARD_TYPE)) return [];
    let dragged: unknown;
    try {
        dragged = JSON.parse(data.getData("text"));
    } catch {
        return [];
    }
    const noteIds: string[] = [];
    for (const entry of Array.isArray(dragged) ? dragged as Partial<DragData>[] : []) {
        if (typeof entry?.noteId === "string") noteIds.push(entry.noteId);
    }
    return noteIds;
}

/** Uploads `file` as an image attachment of the note and returns the URL that serves it. */
export async function uploadImage(noteId: string, file: File) {
    try {
        const result = await server.upload(`notes/${noteId}/attachments/upload`, file, undefined, "POST") as
            { uploaded?: boolean, url?: string };
        return result?.uploaded ? result.url : undefined;
    } catch (e) {
        console.error(`Could not upload an image to the handwriting note '${noteId}'`, e);
        return undefined;
    }
}

export function isPdf(file: File) {
    return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

/**
 * Uploads `file` as a file attachment of the note and returns the URL that serves it, which
 * matches `PDF_URL_PATTERN`.
 */
export async function uploadPdf(noteId: string, file: File) {
    if (!isPdf(file)) return undefined;
    try {
        const result = await server.upload(`notes/${noteId}/attachments/upload`, file, undefined, "POST") as
            { uploaded?: boolean, url?: string };
        // The server answers with a link to the attachment, `#root/{noteId}?...&attachmentId={id}`.
        const attachmentId = result?.uploaded ? result.url?.match(/attachmentId=([a-zA-Z0-9_]+)/)?.[1] : undefined;
        return attachmentId && `api/attachments/${attachmentId}/open`;
    } catch (e) {
        console.error(`Could not upload a PDF to the handwriting note '${noteId}'`, e);
        return undefined;
    }
}

/** The pictures loaded in this session, by URL. The URL of an attachment always serves the same picture. */
const pictures = new Map<string, Promise<HTMLImageElement | undefined>>();

/** Loads the picture at `url`, or returns `undefined` when the browser cannot show it. */
export function loadPicture(url: string): Promise<HTMLImageElement | undefined> {
    let picture = pictures.get(url);
    if (!picture) {
        picture = new Promise((resolve) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => {
                pictures.delete(url);
                resolve(undefined);
            };
            image.src = url;
        });
        pictures.set(url, picture);
    }
    return picture;
}

/** The thumbnail of `surface`, or `undefined` when the saved one is current or it cannot be drawn. */
export async function exportThumbnail(surface: InkSurface) {
    try {
        return await surface.exportThumbnail();
    } catch (e) {
        console.error("Could not draw the thumbnail of a handwriting note", e);
        return undefined;
    }
}

export function getThumbnailRow(svg: string) {
    return { role: "image", mime: "image/svg+xml", title: NOTE_TYPE_IMAGE_ATTACHMENTS.handwriting, content: svg, position: 0 };
}
