import "./handwriting_drawing.css";

import { HANDWRITING_FORMAT_VERSION } from "@triliumnext/commons/src/lib/handwriting.js";
import {
    getHandwritingDrawingId, HANDWRITING_DRAWING_TITLE, HANDWRITING_METADATA_ID
} from "@triliumnext/commons/src/lib/notes.js";

import appContext from "../../../components/app_context";
import type FNote from "../../../entities/fnote";
import { disposeInteractiveContent, mountInteractiveWidget } from "../../../services/content_renderer";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import server from "../../../services/server";
import toast from "../../../services/toast";
import { randomString } from "../../../services/utils";
import { isDarkColor } from "../../../utils/css-var";
import Handwriting from "./Handwriting";
import { renderHandwritingExport } from "./handwriting_export";
import type { ThemedInk } from "./handwriting_print";
import { createDefaultDrawing, type Drawing } from "./drawing_defaults";
import { parseInkDocument } from "./ink_document";

/** The ink that follows the theme, in the themes that Trilium comes with. */
const THEMED_INK: ThemedInk = { light: "#000000", dark: "#e6e6e6" };

/** A drawing read from the image that shows it. */
interface SavedDrawing extends Drawing {
    /** Whether the image is from before images followed the theme, so that it is drawn again. */
    isOutdated?: boolean;
}

interface DrawingOptions {
    /** The component whose changes the uploads are. */
    componentId?: string;
    /** Whether the text editor still shows the note, which the image of the drawing goes into. */
    isNoteShown(): boolean;
}

/**
 * Opens a handwriting drawing of the text note `noteId` over the window: the one that the image at
 * `src` shows, or an empty one for `null`. Resolves once the user closes it: with the URL of its new
 * image, with `null` when nothing is drawn, or with `undefined` when it did not change.
 *
 * Each change is saved as a new attachment, so that Undo in the note brings the image before it
 * back. The save of the note schedules the attachments that it no longer shows for erasure.
 */
export async function editHandwritingDrawing(
    noteId: string, src: string | null, options: DrawingOptions
): Promise<string | null | undefined> {
    const note = await froca.getNote(noteId);
    if (!note) return undefined;
    let saved: SavedDrawing = createDefaultDrawing();
    if (src) {
        try {
            saved = await loadDrawing(src);
        } catch (e) {
            console.error(`Could not open the handwriting drawing of '${src}'`, e);
            toast.showError(t("handwriting.drawing_open_failed"));
            return undefined;
        }
        if (parseInkDocument(saved.content).version > HANDWRITING_FORMAT_VERSION) {
            toast.showError(t("handwriting.newer_version"));
            return undefined;
        }
    }
    return await showDrawing(note, saved, options);
}

/** Shows `saved` until it is closed and, if it changed, saved. */
function showDrawing(note: FNote, saved: SavedDrawing, { componentId, isNoteShown }: DrawingOptions) {
    return new Promise<string | null | undefined>((resolve, reject) => {
        const overlay = document.createElement("div");
        overlay.className = "handwriting-drawing-overlay";
        const host = document.createElement("div");
        overlay.append(host);
        document.body.append(overlay);
        let isChanged = false;
        let isSaving = false;

        // Nothing saves the drawing before it closes, so the page asks before it goes with it.
        const isSaved = () => !isChanged;
        appContext.addBeforeUnloadListener(isSaved);
        const close = () => {
            appContext.removeBeforeUnloadListener(isSaved);
            disposeInteractiveContent($(overlay));
            overlay.remove();
        };

        async function onClose(drawn: Drawing) {
            if (isSaving) return;
            if (!isChanged && !saved.isOutdated) {
                close();
                resolve(undefined);
                return;
            }
            isSaving = true;
            // The drawing takes no strokes while the picture of `drawn` uploads, which would be lost.
            host.inert = true;
            overlay.classList.add("saving");
            try {
                if (!isNoteShown()) throw new Error("The note of the drawing is no longer open.");
                const url = await saveDrawing(note.noteId, drawn, getThemedInk(overlay), componentId);
                close();
                resolve(url);
            } catch (e) {
                console.error(`Could not save a handwriting drawing of the note '${note.noteId}'`, e);
                toast.showError(t("handwriting.drawing_save_failed"));
            } finally {
                isSaving = false;
                host.inert = false;
                overlay.classList.remove("saving");
            }
        }

        const drawing = {
            id: `drawing-${randomString(12)}`,
            ...saved,
            onChange: () => {
                isChanged = true;
            },
            onClose: (content: string, lightPaper: boolean) => void onClose({ content, lightPaper })
        };
        mountInteractiveWidget(
            <Handwriting note={note} noteContext={undefined} drawing={drawing} />, host
        ).catch((e: unknown) => {
            close();
            reject(e);
        });
    });
}

/**
 * The ink that follows the theme: the text color of the current theme, which the ink in `overlay` is
 * drawn in, and for the other color scheme, that of Trilium's own themes.
 */
function getThemedInk(overlay: HTMLElement): ThemedInk {
    const surface = overlay.querySelector(".handwriting-surface:not(.light-paper)");
    if (!surface) return THEMED_INK;
    const { color, backgroundColor } = getComputedStyle(surface);
    return { ...THEMED_INK, [isDarkColor(backgroundColor) ? "dark" : "light"]: color };
}

/** Attaches the picture of `drawing` to the note and returns its URL, or `null` for an empty one. */
async function saveDrawing(noteId: string, drawing: Drawing, themedInk: ThemedInk, componentId?: string) {
    const picture = await renderHandwritingExport(
        drawing.content, drawing.lightPaper ? undefined : { themedInk });
    if (!picture) return null;

    const file = new File([ embedDrawing(picture, drawing) ], HANDWRITING_DRAWING_TITLE, { type: "image/svg+xml" });
    // With `link=true`, the server stores the picture as it is.
    const response = await server.upload(
        `notes/${noteId}/attachments/upload?link=true`, file, componentId, "POST") as { url?: string };
    const attachmentId = response?.url?.match(/attachmentId=([A-Za-z0-9_]+)/)?.[1];
    if (!attachmentId) throw new Error("The upload of the drawing was refused.");
    return `api/attachments/${attachmentId}/image/${HANDWRITING_DRAWING_TITLE}`;
}

/** Reads the drawing that the image at `src` carries, from the attachment as it was saved. */
async function loadDrawing(src: string) {
    const blob = await server.get<{ content?: string }>(`attachments/${getHandwritingDrawingId(src)}/blob`);
    const drawing = extractDrawing(blob.content ?? "");
    if (!drawing) throw new Error("The image carries no drawing.");
    return drawing;
}

/** Puts the drawing that the SVG `picture` shows into its `<metadata>`. */
export function embedDrawing(picture: string, { content, lightPaper }: Drawing) {
    const metadata = `<metadata id="${HANDWRITING_METADATA_ID}" data-paper="${lightPaper ? "light" : "theme"}">`
        + `${escapeXml(content)}</metadata>`;
    // A `>` in an attribute is escaped, so the first one ends the tag of the root.
    const rootEnd = picture.indexOf(">") + 1;
    return picture.slice(0, rootEnd) + metadata + picture.slice(rootEnd);
}

/**
 * Escapes the text of an XML element, and no other character: the server finds the addresses of the
 * images in the drawing by their `/`, which `escapeHtml()` would escape too.
 */
function escapeXml(text: string) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The drawing in the `<metadata>` of the SVG `picture`, as {@link embedDrawing} put it there. */
export function extractDrawing(picture: string): SavedDrawing | undefined {
    const svg = new DOMParser().parseFromString(picture, "image/svg+xml");
    const metadata = svg.querySelector(`metadata[id="${HANDWRITING_METADATA_ID}"]`);
    if (!metadata?.textContent) return undefined;
    const paper = metadata.getAttribute("data-paper");
    return { content: metadata.textContent, lightPaper: paper === "light", isOutdated: !paper };
}
