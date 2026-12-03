/**
 * Imports a Samsung Notes file (`.sdocx`), one note per file, as a text note under the target note.
 *
 * An `.sdocx` file is a zip whose `note.note` entry holds the title, the body text with its
 * formatting and the timestamps; the importer converts that body. The pages (`*.page`: handwriting,
 * text boxes, images) and the `media/` folder are not read yet.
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
import { convertRichText } from "./converter.js";
import { parseNoteFile } from "./format.js";

async function importSdocx(taskContext: TaskContext<"importNotes">, source: ZipSource, parentNote: BNote, fileName: string): Promise<BNote> {
    const parsed = parseNoteFile(await readNoteEntry(source));

    // The protected-session branch requires importing into a protected note with an active
    // protected session, which the import specs don't exercise.
    /* v8 ignore next */
    const isProtected = parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable();
    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title: parsed.title.trim() || titleFromFileName(fileName),
        content: sanitizeHtml(convertRichText(parsed.body)),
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

async function readNoteEntry(source: ZipSource): Promise<Uint8Array> {
    let noteEntry: Uint8Array | undefined;
    await getZipProvider().readZipFile(source, async (entry, readContent) => {
        if (entry.fileName === "note.note") {
            noteEntry = await readContent();
        }
    });
    if (!noteEntry) {
        throw new Error(t("samsung_notes_import.not-a-note"));
    }
    return noteEntry;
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
