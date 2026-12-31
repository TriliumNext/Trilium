/**
 * @module
 *
 * `note.isEditedOn(<dates>)`: the notes that were created, last modified or saved as a revision in
 * a range of local dates. For one day, these are the notes that `getEditedNotesOnDate()` lists on
 * a day note.
 */

import { formatLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";

import { getSql } from "../../sql/index.js";
import NoteSet from "../note_set.js";
import type { DateRange } from "../services/date_range.js";
import Expression from "./expression.js";

class EditedOnExp extends Expression {

    /** The bounds as text, which compares with the local dates of notes and revisions. */
    private readonly from: string;
    private readonly until: string;
    /** The notes with a revision in the range, read for the first note that needs them. */
    private revisedNoteIds: Set<string> | null = null;

    constructor(range: DateRange) {
        super();
        this.from = toDateText(range.from);
        // `~` sorts after every character of a date, so the whole last minute is in the range.
        this.until = `${toDateText(range.to)}~`;
    }

    execute(inputNoteSet: NoteSet) {
        const result = new NoteSet();
        for (const note of inputNoteSet.notes) {
            if (this.isInRange(note.dateCreated) || this.isInRange(note.dateModified)
                || this.getRevisedNoteIds().has(note.noteId)) {
                result.add(note);
            }
        }
        return result;
    }

    private isInRange(date: string | null | undefined) {
        return !!date && date >= this.from && date < this.until;
    }

    private getRevisedNoteIds() {
        this.revisedNoteIds ??= new Set(getSql().getColumn<string>(
            "SELECT DISTINCT noteId FROM revisions WHERE dateCreated >= ? AND dateCreated < ?",
            [ this.from, this.until ]));
        return this.revisedNoteIds;
    }

}

/** A local time in the form that a local date of the database starts with: `2026-12-22 09:30`. */
function toDateText(localTime: number) {
    return formatLocalDateTime(localTime, true).replace("T", " ");
}

export default EditedOnExp;
