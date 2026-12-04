/**
 * Imports a Samsung Notes file (`.sdocx`), one note per file, as a text note under the target note.
 *
 * An `.sdocx` file is a zip whose `note.note` entry holds the title, the body text with its
 * formatting and the timestamps; the importer converts that body, with its tables and images (whose
 * files are in `media/`) and the text boxes of the pages (`*.page`) as asides placed beside the
 * paragraphs they were next to. A note with drawings on its pages becomes a handwriting note.
 *
 * The shared file-import dispatcher routes every `.sdocx` upload here and reports progress,
 * completion and failure through its `TaskContext`.
 */

import { HANDWRITING_MIME } from "@triliumnext/commons";
import { t } from "i18next";

import type BNote from "../../../becca/entities/bnote.js";
import imageService from "../../image.js";
import { getLog } from "../../log.js";
import noteService from "../../notes.js";
import protectedSessionService from "../../protected_session.js";
import { sanitizeHtml } from "../../sanitizer.js";
import type TaskContext from "../../task_context.js";
import dateUtils from "../../utils/date.js";
import { getZipProvider, type ZipSource } from "../../zip_provider.js";
import { convertRichText, convertTextBox, type PlacedAside } from "./converter.js";
import { type EmbeddedObject, parseMediaInfo, parseNoteFile, parsePageFile, parsePageIds, type RichText, type SamsungNote, type SamsungPage } from "./format.js";
import { convertHandwriting, hasDrawings } from "./handwriting.js";
import { estimateParagraphTops } from "./layout.js";

async function importSdocx(taskContext: TaskContext<"importNotes">, source: ZipSource, parentNote: BNote, fileName: string): Promise<BNote> {
    const entries = await readEntries(source);
    const noteEntry = entries.get("note.note");
    if (!noteEntry) {
        throw new Error(t("samsung_notes_import.not-a-note"));
    }
    const parsed = parseNoteFile(noteEntry);
    const pages = readPages(entries);
    const title = parsed.title.trim() || titleFromFileName(fileName);
    const isDrawing = hasDrawings(pages);

    // The protected-session branch requires importing into a protected note with an active
    // protected session, which the import specs don't exercise.
    /* v8 ignore next */
    const isProtected = parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable();
    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title,
        isProtected,
        ...(isDrawing ? convertDrawingNote(parsed, pages, title) : { content: "", type: "text", mime: "text/html" })
    });
    if (!isDrawing) {
        // The images are attachments of the note, so its content follows them.
        const images = await readImages(source, parsed.body, entries);
        const shrinkImages = !!taskContext.data?.shrinkImages;
        note.setContent(convertTextNote(parsed, pages, (object) => saveImage(note, object, images, shrinkImages)));
    }
    const color = noteColor(pages);
    if (color) {
        note.addLabel("color", color);
    }

    // After the content is saved, which stamps the modification date with the current time.
    const created = usecToUtc(parsed.createdUsec);
    const modified = usecToUtc(parsed.modifiedUsec);
    if (created || modified) {
        note.setDateCreatedAndModified(created ?? modified, modified ?? created);
    }

    taskContext.increaseProgressCount();
    return note;
}

/**
 * The note's color for its `#color` label: the background of its first page that has one. A white
 * or transparent background is the default page, not a color.
 */
export function noteColor(pages: Pick<SamsungPage, "backgroundColor">[]): string | undefined {
    const argb = pages.find((page) => page.backgroundColor !== undefined)?.backgroundColor;
    if (argb === undefined || argb >>> 24 === 0 || (argb & 0xffffff) === 0xffffff) {
        return undefined;
    }
    return `#${(argb & 0xffffff).toString(16).padStart(6, "0")}`;
}

/** A note with a stroke, a shape or a line on a page becomes a handwriting note. */
function convertDrawingNote(parsed: SamsungNote, pages: SamsungPage[], title: string) {
    const { content, skipped } = convertHandwriting(parsed, pages);
    const kinds = Object.entries(skipped).map(([ kind, count ]) => `${count} ${kind}`);
    if (kinds.length) {
        getLog().info(`Imported '${title}' from Samsung Notes without: ${kinds.join(", ")}`);
    }
    return { content, type: "code" as const, mime: HANDWRITING_MIME };
}

/** A note with only text becomes a text note, with its text boxes as asides beside their paragraph. */
function convertTextNote(parsed: SamsungNote, pages: SamsungPage[], objectHtml: (object: EmbeddedObject) => string | undefined): string {
    const pageWidth = parsed.pageWidth ?? pages[0]?.width;
    return sanitizeHtml(convertRichText(parsed.body, {
        paragraphTops: pageWidth ? estimateParagraphTops(parsed.body, pageWidth) : [],
        asides: convertTextBoxes(pages),
        objectHtml
    }));
}

/**
 * Reads the entries the importer converts: `note.note`, `pageIdInfo.dat`, the pages and the media
 * table. The media files are read on their own, once the note says which it uses.
 */
async function readEntries(source: ZipSource): Promise<Map<string, Uint8Array>> {
    const entries = new Map<string, Uint8Array>();
    await getZipProvider().readZipFile(source, async (entry, readContent) => {
        const name = entry.fileName;
        if (name === "note.note" || name === "pageIdInfo.dat" || name === MEDIA_INFO
            || (name.endsWith(".page") && !name.includes("/"))) {
            entries.set(name, await readContent());
        }
    });
    return entries;
}

const MEDIA_INFO = "media/mediaInfo.dat";

interface MediaFile {
    /** The file name without the `<media ID>@` prefix Samsung Notes gives it. */
    name: string;
    bytes: Uint8Array;
}

/** Reads the files of the images placed in the text, table cells included, by media ID. */
async function readImages(source: ZipSource, body: RichText, entries: Map<string, Uint8Array>): Promise<Map<number, MediaFile>> {
    const mediaInfo = entries.get(MEDIA_INFO);
    const fileNames = mediaInfo ? parseMediaInfo(mediaInfo) : new Map<number, string>();
    const wanted = new Map<string, number>();
    for (const mediaId of imageMediaIds(body)) {
        const fileName = fileNames.get(mediaId);
        if (fileName) {
            wanted.set(`media/${fileName}`, mediaId);
        }
    }

    const images = new Map<number, MediaFile>();
    if (wanted.size) {
        await getZipProvider().readZipFile(source, async (entry, readContent) => {
            const mediaId = wanted.get(entry.fileName);
            if (mediaId !== undefined) {
                images.set(mediaId, { name: entry.fileName.replace(/^media\/\d+@/, ""), bytes: await readContent() });
            }
        });
    }
    return images;
}

function imageMediaIds(text: RichText): number[] {
    return (text.objects ?? []).flatMap((object) => [
        ...object.image ? [ object.image.mediaId ] : [],
        ...(object.table?.rows ?? []).flat().flatMap((cell) => imageMediaIds(cell.text))
    ]);
}

/** Saves an image placed in the text as an attachment of the note and returns its block. */
function saveImage(note: BNote, object: EmbeddedObject, images: Map<number, MediaFile>, shrinkImages: boolean): string | undefined {
    const file = object.image && images.get(object.image.mediaId);
    if (!file) {
        return undefined;
    }
    const { attachmentId, title } = imageService.saveImageToAttachment(note.noteId, file.bytes, file.name, shrinkImages);
    return attachmentId
        ? `<figure class="image"><img src="api/attachments/${attachmentId}/image/${encodeURIComponent(title)}"></figure>`
        : undefined;
}

/** The pages in the order `pageIdInfo.dat` lists them. */
function readPages(entries: Map<string, Uint8Array>): SamsungPage[] {
    const pageIds = entries.get("pageIdInfo.dat");
    const pages: SamsungPage[] = [];
    for (const pageId of pageIds ? parsePageIds(pageIds) : []) {
        const pageEntry = entries.get(`${pageId}.page`);
        if (pageEntry) {
            pages.push(parsePageFile(pageEntry));
        }
    }
    return pages;
}

/**
 * The text boxes of the pages as asides, each at the height of its center: the body flows down the
 * pages, so a box on a later page is below the heights of the pages before it.
 */
function convertTextBoxes(pages: SamsungPage[]): PlacedAside[] {
    const asides: PlacedAside[] = [];
    let pageTop = 0;
    for (const page of pages) {
        const boxes = [ ...page.textBoxes ].sort((a, b) => a.top - b.top || a.left - b.left);
        for (const box of boxes) {
            const html = convertTextBox(box, page.width);
            if (html) {
                asides.push({ top: pageTop + (box.top + box.bottom) / 2, html });
            }
        }
        pageTop += page.height;
    }
    return asides;
}

function usecToUtc(usec: bigint): string | undefined {
    if (usec <= 0n) {
        return undefined;
    }
    const date = new Date(Number(usec / 1000n));
    return Number.isNaN(date.getTime()) ? undefined : dateUtils.utcDateTimeStr(date);
}

/**
 * The title of an untitled note. Samsung Notes names an exported file after the note's title, or
 * its first words, followed by the export time: `Shopping_261203_230809.sdocx`.
 */
export function titleFromFileName(fileName: string): string {
    const base = fileName.replace(/^.*[\\/]/, "").replace(/\.sdocx$/i, "");
    return base.replace(/_\d{6}_\d{6}$/, "") || base;
}

export default { importSdocx };
