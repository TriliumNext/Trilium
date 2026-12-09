import type { AnnotatePdfResponse, ConvertToHandwritingResponse } from "@triliumnext/commons";
import { NOTE_TYPE_IMAGE_ATTACHMENTS } from "@triliumnext/commons/src/lib/notes.js";

import appContext from "../../../components/app_context";
import type FAttachment from "../../../entities/fattachment";
import type FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import server from "../../../services/server";
import toast from "../../../services/toast";
import ws from "../../../services/ws";
import { type DragData, TREE_CLIPBOARD_TYPE } from "../../react/hooks/drag";
import { MAX_SHEETS } from "./ink_document";
import { openPdf } from "./ink_pdf";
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

/**
 * Converts the canvas note `noteId` into a handwriting note once the user confirms the warning of
 * what it loses, and says how many elements it left out. The server saves a revision first.
 */
export async function convertToHandwriting(noteId: string) {
    const { default: dialog } = await import("../../../services/dialog");
    const warning = document.createElement("p");
    warning.className = "pre-wrap-text";
    warning.textContent = t("note_actions.convert_to_handwriting_warning");
    if (!(await dialog.confirm(warning))) {
        return;
    }

    const { skippedElements } = await server.post<ConvertToHandwritingResponse>(
        `notes/${noteId}/convert-to-handwriting`);
    await ws.waitForMaxKnownEntityChangeId();
    toast.showMessage(t("note_actions.convert_to_handwriting_successful"));
    if (skippedElements) {
        const skipped = t("note_actions.convert_to_handwriting_skipped", { count: skippedElements });
        toast.showMessage(skipped);
    }
}

/**
 * Opens the handwriting note that annotates `source`, a PDF note or a PDF attachment, which the
 * server makes on the first call with a copy of the PDF under its pages. The sizes of the pages
 * are read here, as the server has no PDF reader. The note is a child of the note that holds the
 * PDF, with the `annotates` relation to it and, for an attachment, the `annotatedAttachment` label.
 */
export async function annotatePdf(source: FNote | FAttachment) {
    const isAttachment = "attachmentId" in source;
    const path = isAttachment ? `attachments/${source.attachmentId}` : `notes/${source.noteId}`;
    const owner = isAttachment ? await froca.getNote(source.ownerId) : source;
    const attachmentId = isAttachment ? source.attachmentId : null;

    const children = await owner?.getChildNotes() ?? [];
    let noteId = children.find((child) => child.isHandwriting()
        && child.getRelationValue("annotates") === owner?.noteId
        && child.getLabelValue("annotatedAttachment") === attachmentId)?.noteId;
    if (!noteId) {
        const pdf = await openPdf(`api/${path}/open`);
        if (!pdf) {
            toast.showError(t("handwriting.annotate_failed", { title: source.title }));
            return;
        }
        const sheets = pdf.sizes.slice(0, MAX_SHEETS).map(({ width, height }) => [ width, height ]);
        pdf.destroy();
        ({ noteId } = await server.post<AnnotatePdfResponse>(`${path}/annotate-pdf`, { sheets }));
        await ws.waitForMaxKnownEntityChangeId();
    }
    await appContext.tabManager.getActiveContext()?.setNote(noteId);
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
