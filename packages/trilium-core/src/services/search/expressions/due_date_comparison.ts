/**
 * @module
 *
 * `note.isDueOn(<dates>)`: the notes with a due date in the range, whether it notifies or not and
 * whatever the state of the task. The dates are those that the class of reminders reads
 * (`readNoteDates()`), each date of a rule among them, and a lead time does not count.
 */

import type { ReminderClass } from "@triliumnext/commons/src/lib/reminders/classes.js";

import { collectLabelNotes } from "../../reminders/candidates.js";
import { readNoteDates, walkReminderNote } from "../../reminders/definitions.js";
import { findOccurrenceInRange } from "../../reminders/schedule.js";
import NoteSet from "../note_set.js";
import type { DateRange } from "../services/date_range.js";
import Expression from "./expression.js";
import type { ReminderQueryState } from "./reminder_comparison.js";

class DueDateComparisonExp extends Expression {

    private readonly range: DateRange;
    private readonly state: ReminderQueryState;
    private readonly reminderClass: ReminderClass;
    private candidates: Set<string> | null = null;
    /** Whether a note matches, by note ID, kept for a second pass and for several relations. */
    private readonly answers = new Map<string, boolean>();

    constructor(range: DateRange, state: ReminderQueryState, reminderClass: ReminderClass) {
        super();
        this.range = range;
        this.state = state;
        this.reminderClass = reminderClass;
    }

    execute(inputNoteSet: NoteSet) {
        const { name, dates } = this.reminderClass;
        this.candidates ??= collectLabelNotes([ dates.startDate, name ]);
        const result = new NoteSet();
        for (const note of inputNoteSet.notes) {
            if (this.candidates.has(note.noteId) && this.matches(note.noteId)) {
                result.add(note);
            }
        }
        return result;
    }

    private matches(noteId: string) {
        let answer = this.answers.get(noteId);
        if (answer === undefined) {
            const list = walkReminderNote(noteId, this.state.getPass());
            const allDayTime = this.state.getAllDayTime();
            answer = typeof list !== "string"
                && readNoteDates(noteId, list, this.reminderClass).some((schedule) =>
                    findOccurrenceInRange(schedule, allDayTime, this.range,
                        { byAdvanceTime: false, cutoff: null }) !== null);
            this.answers.set(noteId, answer);
        }
        return answer;
    }

}

export default DueDateComparisonExp;
