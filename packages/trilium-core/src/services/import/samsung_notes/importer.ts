/**
 * Imports a Samsung Notes file (`.sdocx`), one note per file, as a text note under the target note.
 *
 * An `.sdocx` file is a zip whose `note.note` entry holds the title, the body text with its
 * formatting and the timestamps; the importer converts that body, then the text boxes of the pages
 * (`*.page`) as asides. The rest of the pages (handwriting, images) and the `media/` folder are
 * not read yet.
 *
 * The shared file-import dispatcher routes every `.sdocx` upload here and reports progress,
 * completion and failure through its `TaskContext`.
 */

import { t } from "i18next";

import type BNote from "../../../becca/entities/bnote.js";
import noteService from "../../notes.js";
import protectedSessionService from "../../protected_session.js";
import { sanitizeHtml } from "../../sanitizer.js";
import type TaskContext from "../../task_context.js";
import dateUtils from "../../utils/date.js";
import { getZipProvider, type ZipSource } from "../../zip_provider.js";
import { convertRichText, convertTextBox } from "./converter.js";
import { parseNoteFile, parsePageFile, parsePageIds } from "./format.js";

async function importSdocx(taskContext: TaskContext<"importNotes">, source: ZipSource, parentNote: BNote, fileName: string): Promise<BNote> {
    const entries = await readEntries(source);
    const noteEntry = entries.get("note.note");
    if (!noteEntry) {
        throw new Error(t("samsung_notes_import.not-a-note"));
    }
    const parsed = parseNoteFile(noteEntry);

    // The protected-session branch requires importing into a protected note with an active
    // protected session, which the import specs don't exercise.
    /* v8 ignore next */
    const isProtected = parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable();
    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title: parsed.title.trim() || titleFromFileName(fileName),
        content: sanitizeHtml(convertRichText(parsed.body) + convertTextBoxes(entries)),
        type: "text",
        mime: "text/html",
        isProtected
    });

    // After the content is saved, which stamps the modification date with the current time.
    const created = usecToUtc(parsed.createdUsec);
    const modified = usecToUtc(parsed.modifiedUsec);
    if (created || modified) {
        note.setDateCreatedAndModified(created ?? modified, modified ?? created);
    }

    taskContext.increaseProgressCount();
    return note;
}

/** Reads the entries the importer converts: `note.note`, `pageIdInfo.dat` and the pages. */
async function readEntries(source: ZipSource): Promise<Map<string, Uint8Array>> {
    const entries = new Map<string, Uint8Array>();
    await getZipProvider().readZipFile(source, async (entry, readContent) => {
        const name = entry.fileName;
        if (name === "note.note" || name === "pageIdInfo.dat" || (name.endsWith(".page") && !name.includes("/"))) {
            entries.set(name, await readContent());
        }
    });
    return entries;
}

/**
 * The text boxes of every page as asides, after the body: a page stores where a box sits on it,
 * but not where the body's lines fall, so a box cannot be placed next to the paragraph beside it.
 * Pages follow `pageIdInfo.dat`, boxes go from top to bottom.
 */
function convertTextBoxes(entries: Map<string, Uint8Array>): string {
    const pageIds = entries.get("pageIdInfo.dat");
    let html = "";
    for (const pageId of pageIds ? parsePageIds(pageIds) : []) {
        const pageEntry = entries.get(`${pageId}.page`);
        if (!pageEntry) {
            continue;
        }
        const page = parsePageFile(pageEntry);
        const boxes = [ ...page.textBoxes ].sort((a, b) => a.top - b.top || a.left - b.left);
        for (const box of boxes) {
            html += convertTextBox(box, page.width);
        }
    }
    return html;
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
