/**
 * Imports a Samsung Notes file (`.sdocx`), one note per file, as a text note under the target note.
 *
 * An `.sdocx` file is a zip whose `note.note` entry holds the title, the body text with its
 * formatting and the timestamps; the importer converts that body, with its tables, images and voice
 * recordings (whose files are in `media/`) and the text boxes of the pages (`*.page`) as asides
 * placed beside the paragraphs they were next to. A note with drawings or PDF files on its pages
 * becomes a handwriting note, which keeps its recordings as attachments.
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
import mimeService from "../mime.js";
import { convertRichText, convertTextBox, type PlacedAside } from "./converter.js";
import { type EmbeddedObject, parseMediaInfo, parseNoteFile, parsePageFile, parsePageIds, type RichText, type SamsungNote, type SamsungPage } from "./format.js";
import { type ConvertedHandwriting, convertHandwriting, isHandwritingNote } from "./handwriting.js";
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
    const isDrawing = isHandwritingNote(pages);
    // The media and the sticky memos are read before the note is created, so that a file that
    // cannot be read leaves no note behind.
    const objects = embeddedObjects(parsed.body);
    const pdfIds = isDrawing ? [ ...new Set(pages.flatMap((page) => page.pdfPages.map((pdf) => pdf.mediaId))) ] : [];
    const memoIds = pages.flatMap((page) => page.memos.map((memo) => memo.mediaId));
    const media = await readMedia(source, [
        ...objects.flatMap((object) => object.image?.mediaId ?? object.voice?.mediaId ?? []), ...pdfIds, ...memoIds
    ], entries);
    await addMemoTextBoxes(pages, media);

    // The protected-session branch requires importing into a protected note with an active
    // protected session, which the import specs don't exercise.
    /* v8 ignore next */
    const isProtected = parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable();
    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title,
        isProtected,
        content: "",
        ...(isDrawing ? { type: "code", mime: HANDWRITING_MIME } : { type: "text", mime: "text/html" })
    });
    // The images, recordings and PDFs are attachments of the note, so its content follows them. A
    // handwriting note keeps its recordings as attachments and writes on its PDFs.
    const shrinkImages = !!taskContext.data?.shrinkImages;
    if (isDrawing) {
        for (const object of objects) {
            saveVoice(note, object, media);
        }
        const imageHtml = (object: EmbeddedObject) => object.image ? saveObject(note, object, media, shrinkImages) : undefined;
        const imageUrl = (object: EmbeddedObject) => saveImage(note, object, media, shrinkImages);
        const pdfUrls = savePdfs(note, pdfIds, media, title);
        const { content, alwaysLight } = convertDrawingNote(
            parsed, pages, title, pdfUrls, imageHtml, imageUrl
        );
        note.setContent(content);
        if (alwaysLight) {
            note.addLabel("alwaysLight");
        }
    } else {
        note.setContent(convertTextNote(parsed, pages, (object) => saveObject(note, object, media, shrinkImages)));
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
 * The note's color for its `#color` label: the background of its first page that has one. A
 * transparent background, or one of `DEFAULT_PAGE_COLORS`, is the default page, not a color.
 */
export function noteColor(pages: Pick<SamsungPage, "backgroundColor">[]): string | undefined {
    const argb = pages.find((page) => page.backgroundColor !== undefined)?.backgroundColor;
    if (argb === undefined || argb >>> 24 === 0 || DEFAULT_PAGE_COLORS.has(argb & 0xffffff)) {
        return undefined;
    }
    return `#${(argb & 0xffffff).toString(16).padStart(6, "0")}`;
}

/** The page color of a new note (`base_background_color_white` in the app), and plain white. */
const DEFAULT_PAGE_COLORS = new Set([ 0xfcfcfc, 0xffffff ]);

/**
 * A note that `isHandwritingNote()` accepts becomes a handwriting note, whose text boxes hold the
 * tables and images of its text.
 */
function convertDrawingNote(
    parsed: SamsungNote, pages: SamsungPage[], title: string, pdfUrls: Map<number, string>,
    objectHtml: (object: EmbeddedObject) => string | undefined, imageUrl: (object: EmbeddedObject) => string | undefined
): ConvertedHandwriting {
    const converted = convertHandwriting(parsed, pages, pdfUrls, objectHtml, imageUrl);
    const { skipped } = converted;
    const kinds = Object.entries(skipped).map(([ kind, count ]) => `${count} ${kind}`);
    if (kinds.length) {
        getLog().info(`Imported '${title}' from Samsung Notes without: ${kinds.join(", ")}`);
    }
    return converted;
}

/**
 * Saves the PDF files a handwriting note writes on as attachments, titled after the note (with a
 * number from the second on), and returns their URLs by media ID.
 */
function savePdfs(note: BNote, mediaIds: number[], media: Map<number, MediaFile>, title: string): Map<number, string> {
    const urls = new Map<number, string>();
    for (const mediaId of mediaIds) {
        const file = media.get(mediaId);
        if (!file) {
            continue;
        }
        const { attachmentId } = note.saveAttachment({
            role: "file",
            mime: "application/pdf",
            title: urls.size ? `${title} ${urls.size + 1}.pdf` : `${title}.pdf`,
            content: file.bytes
        });
        urls.set(mediaId, `api/attachments/${attachmentId}/open`);
    }
    return urls;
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

/**
 * Adds the sticky memos of the pages to their text boxes, each with the body of its own note, its
 * color and the rectangle of its icon, so that a text note shows it as an aside and a handwriting
 * note as a text box.
 */
async function addMemoTextBoxes(pages: SamsungPage[], media: Map<number, MediaFile>) {
    for (const page of pages) {
        for (const memo of page.memos) {
            const file = media.get(memo.mediaId);
            const memoEntries = file && await readEntries(file.bytes);
            const memoNote = memoEntries?.get("note.note");
            if (!memoNote) {
                continue;
            }
            const { left, top, right, bottom, backgroundColor } = memo;
            page.textBoxes.push({ text: parseNoteFile(memoNote).body, left, top, right, bottom, backgroundColor });
        }
    }
}

/** Reads the files of `media/` with the IDs given. */
async function readMedia(source: ZipSource, mediaIds: number[], entries: Map<string, Uint8Array>): Promise<Map<number, MediaFile>> {
    const mediaInfo = entries.get(MEDIA_INFO);
    const fileNames = mediaInfo ? parseMediaInfo(mediaInfo) : new Map<number, string>();
    const wanted = new Map<string, number>();
    for (const mediaId of mediaIds) {
        const fileName = fileNames.get(mediaId);
        if (fileName) {
            wanted.set(`media/${fileName}`, mediaId);
        }
    }

    const media = new Map<number, MediaFile>();
    if (wanted.size) {
        await getZipProvider().readZipFile(source, async (entry, readContent) => {
            const mediaId = wanted.get(entry.fileName);
            if (mediaId !== undefined) {
                media.set(mediaId, { name: entry.fileName.replace(/^media\/\d+@/, ""), bytes: await readContent() });
            }
        });
    }
    return media;
}

/** The objects placed in the text, those in table cells included. */
function embeddedObjects(text: RichText): EmbeddedObject[] {
    return (text.objects ?? []).flatMap((object) => [
        object,
        ...(object.table?.rows ?? []).flat().flatMap((cell) => embeddedObjects(cell.text))
    ]);
}

/**
 * Saves an image or a recording placed in the text as an attachment of the note and returns its
 * block: an image, or an audio player, Compact being the size that shows its controls.
 */
function saveObject(note: BNote, object: EmbeddedObject, media: Map<number, MediaFile>, shrinkImages: boolean): string | undefined {
    if (object.voice) {
        const attachmentId = saveVoice(note, object, media);
        return attachmentId
            ? `<figure class="include-note" data-attachment-id="${attachmentId}" data-box-size="compact"></figure>`
            : undefined;
    }
    const url = saveImage(note, object, media, shrinkImages);
    return url ? `<figure class="image"><img src="${url}"></figure>` : undefined;
}

/** Saves an image placed in the text as an attachment of the note and returns its URL. */
function saveImage(note: BNote, object: EmbeddedObject, media: Map<number, MediaFile>, shrinkImages: boolean): string | undefined {
    const file = object.image && media.get(object.image.mediaId);
    if (!file) {
        return undefined;
    }
    const { attachmentId, title } = imageService.saveImageToAttachment(note.noteId, file.bytes, file.name, shrinkImages);
    /* v8 ignore next -- a new image attachment always has an ID; the type allows none */
    return attachmentId ? `api/attachments/${attachmentId}/image/${encodeURIComponent(title)}` : undefined;
}

/** Saves a recording as an audio attachment, titled after its name with the extension of its file. */
function saveVoice(note: BNote, object: EmbeddedObject, media: Map<number, MediaFile>): string | undefined {
    const file = object.voice && media.get(object.voice.mediaId);
    if (!object.voice || !file) {
        return undefined;
    }
    const extension = file.name.match(/\.[^.]+$/)?.[0] ?? "";
    const title = object.voice.name.trim() ? `${object.voice.name.trim()}${extension}` : file.name;
    return note.saveAttachment({
        role: "file",
        mime: mimeService.getMime(title) || "application/octet-stream",
        title,
        content: file.bytes
    }).attachmentId;
}

/**
 * Reads the pages in the order of `pageIdInfo.dat`, or of `orderPageIds()` when it is missing or
 * cannot be read. A page that is missing or cannot be read becomes a blank page as large as the
 * page before it (or the first readable one), so the pages after it keep their place, and counts as
 * skipped.
 */
function readPages(entries: Map<string, Uint8Array>): SamsungPage[] {
    const pages = readPageIds(entries).map((pageId) => {
        const pageEntry = entries.get(`${pageId}.page`);
        if (!pageEntry) {
            getLog().info(`Samsung Notes: skipped page ${pageId}, which is missing`);
            return undefined;
        }
        try {
            return parsePageFile(pageEntry);
        } catch (e) {
            getLog().info(`Samsung Notes: skipped page ${pageId}, which cannot be read: ${e}`);
            return undefined;
        }
    });
    const firstReadable = pages.find((page) => page !== undefined);
    let previous = firstReadable;
    return pages.map((page) => {
        if (page) {
            previous = page;
            return page;
        }
        return {
            width: previous?.width ?? 0,
            height: previous?.height ?? 0,
            pdfPages: [],
            textBoxes: [],
            memos: [],
            strokes: [],
            skipped: { "unreadable pages": 1 }
        };
    });
}

function readPageIds(entries: Map<string, Uint8Array>): string[] {
    const pageIds = entries.get("pageIdInfo.dat");
    if (pageIds) {
        try {
            return parsePageIds(pageIds);
        } catch (e) {
            getLog().info(`Samsung Notes: pageIdInfo.dat cannot be read, so the pages are ordered by their IDs: ${e}`);
        }
    }
    return orderPageIds([ ...entries.keys() ].filter((name) => name.endsWith(".page")).map((name) => name.slice(0, -".page".length)));
}

/**
 * Orders page IDs by the time they were made, which is the order Samsung Notes adds pages in unless
 * they were moved. A page ID is a version 1 UUID, whose time is split into fields stored low part
 * first, so sorting by name does not sort by time. IDs of another shape sort by name, after those.
 */
export function orderPageIds(ids: string[]): string[] {
    const time = (id: string) => {
        const match = /^([0-9a-f]{8})-([0-9a-f]{4})-1([0-9a-f]{3})-/i.exec(id);
        return match ? BigInt(`0x${match[3]}${match[2]}${match[1]}`) : undefined;
    };
    return [ ...ids ].sort((a, b) => {
        const timeA = time(a);
        const timeB = time(b);
        if (timeA !== undefined && timeB !== undefined && timeA !== timeB) {
            return timeA < timeB ? -1 : 1;
        }
        if ((timeA === undefined) !== (timeB === undefined)) {
            return timeA === undefined ? 1 : -1;
        }
        return a < b ? -1 : a > b ? 1 : 0;
    });
}

/**
 * The text boxes of the pages as asides, each at the height of its center: the body flows down the
 * pages, so a box on a later page is below the heights of the pages before it.
 */
export function convertTextBoxes(pages: SamsungPage[]): PlacedAside[] {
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
