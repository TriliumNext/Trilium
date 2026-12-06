/**
 * @module
 *
 * `note.reminder = <range>`: the notes with a reminder that has an occurrence in the range, by its
 * span or by an advance time. The reminders are those that the reminder service reads, through
 * `collectReminderNotes()` and `readNoteReminders()`, without the answers and `effectiveSince`.
 */

import optionService from "../../options.js";
import { collectReminderNotes } from "../../reminders/candidates.js";
import {
    type DefinitionSettings,
    readAllDayTime,
    readNoteReminders,
    type ReminderDefinition
} from "../../reminders/definitions.js";
import { createLabelWalkPass, type LabelWalkPass } from "../../reminders/label_walk.js";
import { matchesRange } from "../../reminders/schedule.js";
import NoteSet from "../note_set.js";
import {
    type ProcessClock,
    readProcessClock,
    type ReminderRange
} from "../services/reminder_range.js";
import Expression from "./expression.js";

/** What the reminders of notes are read with: the two options and one pass of the walk. */
interface ReminderReader {
    settings: DefinitionSettings;
    allDayTime: number;
    pass: LabelWalkPass;
}

/**
 * What the comparisons of one query share: the clock, the candidates, the options and the reminders
 * read so far. `parse()` makes one for each query, and each part is read at its first use.
 */
export class ReminderQueryState {

    private clock: ProcessClock | null = null;
    private candidates: Set<string> | null = null;
    private reader: ReminderReader | null = null;
    private readonly reminders = new Map<string, ReminderDefinition[]>();

    /** The process clock, read at the parse of the first comparison of the query. */
    getClock() {
        this.clock ??= readProcessClock();
        return this.clock;
    }

    /** Whether a `#reminder` label can reach the note. */
    isCandidate(noteId: string) {
        this.candidates ??= collectReminderNotes();
        return this.candidates.has(noteId);
    }

    getAllDayTime() {
        return this.getReader().allDayTime;
    }

    getReminders(noteId: string) {
        let reminders = this.reminders.get(noteId);
        if (reminders === undefined) {
            const { settings, pass } = this.getReader();
            reminders = readNoteReminders(noteId, settings, pass).reminders;
            this.reminders.set(noteId, reminders);
        }
        return reminders;
    }

    private getReader() {
        this.reader ??= createReader();
        return this.reader;
    }

}

class ReminderComparisonExp extends Expression {

    private readonly range: ReminderRange;
    private readonly state: ReminderQueryState;
    /** Whether a note matches, by note ID, kept for a second pass and for several relations. */
    private readonly answers = new Map<string, boolean>();

    constructor(range: ReminderRange, state: ReminderQueryState) {
        super();
        this.range = range;
        this.state = state;
    }

    execute(inputNoteSet: NoteSet) {
        const result = new NoteSet();
        for (const note of inputNoteSet.notes) {
            if (this.state.isCandidate(note.noteId) && this.matches(note.noteId)) {
                result.add(note);
            }
        }
        return result;
    }

    private matches(noteId: string) {
        let answer = this.answers.get(noteId);
        if (answer === undefined) {
            const allDayTime = this.state.getAllDayTime();
            answer = this.state.getReminders(noteId)
                .some(({ schedule }) => matchesRange(schedule, allDayTime, this.range));
            this.answers.set(noteId, answer);
        }
        return answer;
    }

}

/** Reads the options as `ReminderService` reads them. */
function createReader(): ReminderReader {
    const read = (name: "reminderTimeZone" | "reminderAllDayTime") =>
        optionService.getOptionOrNull(name) ?? "";
    const settings = { zone: read("reminderTimeZone"), allDayTime: read("reminderAllDayTime") };
    return {
        settings, allDayTime: readAllDayTime(settings.allDayTime), pass: createLabelWalkPass()
    };
}

export default ReminderComparisonExp;
