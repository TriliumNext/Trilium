/**
 * @module
 *
 * `note.hasReminderFor(<dates>)`: the notes with a reminder that has an occurrence in the range, by
 * its span or by an advance time. The reminders are those of the class `reminder` that the
 * reminder service reads, through `collectReminderNotes()` and `readNoteReminders()`, without the
 * answers, `effectiveSince` and the state of a task.
 * A query of reminders runs the same comparison with its own options, and keeps the occurrence
 * that it found for each reminder.
 */

import type { ReminderClassName } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { getReminderZone, type ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";

import { collectReminderNotes } from "../../reminders/candidates.js";
import {
    type DefinitionSettings,
    readAllDayTime,
    readDefinitionSettings,
    readNoteReminders,
    type ReminderDefinition
} from "../../reminders/definitions.js";
import { createLabelWalkPass, type LabelWalkPass } from "../../reminders/label_walk.js";
import {
    findOccurrenceInRange, isRetired, matchesRange, type ScheduleDefinition, type SeriesContext
} from "../../reminders/schedule.js";
import { readState } from "../../reminders/state.js";
import NoteSet from "../note_set.js";
import { type DateRange, type ProcessClock, readProcessClock } from "../services/date_range.js";
import Expression from "./expression.js";

/** What the reminders of notes are read with: the two options and one pass of the walk. */
interface ReminderReader {
    settings: DefinitionSettings;
    zone: ReminderZone | null;
    allDayTime: number;
    pass: LabelWalkPass;
}

/** What a comparison takes: the reminders of one class, and the options of a query. */
export interface ReminderComparisonOptions {
    /** `null` for the reminders of every class. */
    reminderClass: ReminderClassName | null;
    /** Without them, the comparison is that of the search, which takes every occurrence. */
    query?: ReminderQueryOptions;
}

/** The options of a query of reminders beyond the range and the class. */
export interface ReminderQueryOptions {
    includeDismissed: boolean;
    includeAdvanceNotification: boolean;
    /** Only an occurrence that starts after this local time counts, or every one with `null`. */
    startsAfter: number | null;
}

/** A reminder that a query found, with its earliest occurrence that counts. */
export interface QueriedReminder {
    definition: ReminderDefinition;
    occurrence: number;
    /** Whether the last answer of the reminder covers the occurrence. */
    isDismissed: boolean;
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

    /** The zone in which the closings of tasks are read, `null` while none is set. */
    getZone() {
        return this.getReader().zone;
    }

    /** The walk pass of the query. */
    getPass() {
        return this.getReader().pass;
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

    private readonly range: DateRange;
    private readonly state: ReminderQueryState;
    private readonly options: ReminderComparisonOptions;
    /** Whether a note matches, by note ID, kept for a second pass and for several relations. */
    private readonly answers = new Map<string, boolean>();
    /** The reminders that a query found, by note ID, for the notes that match. */
    private readonly found = new Map<string, QueriedReminder[]>();

    constructor(
        range: DateRange, state: ReminderQueryState, options: ReminderComparisonOptions
    ) {
        super();
        this.range = range;
        this.state = state;
        this.options = options;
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

    /** The reminders of a note that a query found, in the order of `readNoteReminders()`. */
    getFound(noteId: string): QueriedReminder[] {
        return this.found.get(noteId) ?? [];
    }

    private matches(noteId: string) {
        let answer = this.answers.get(noteId);
        if (answer === undefined) {
            const allDayTime = this.state.getAllDayTime();
            const { reminderClass, query } = this.options;
            const reminders = this.state.getReminders(noteId).filter((definition) =>
                reminderClass === null || definition.reminderClass === reminderClass);
            if (query) {
                const zone = this.state.getZone();
                const { nowMs } = this.state.getClock();
                const found = queryReminders(reminders,
                    { zone, allDayTime, nowMs }, this.range, query);
                if (found.length > 0) {
                    this.found.set(noteId, found);
                }
                answer = found.length > 0;
            } else {
                answer = reminders
                    .some(({ schedule }) => matchesRange(schedule, allDayTime, this.range));
            }
            this.answers.set(noteId, answer);
        }
        return answer;
    }

}

/**
 * The earliest occurrence of each reminder that counts for a query. Without `includeDismissed`, an
 * occurrence that the last answer covers does not count: the dismissed occurrence and those before
 * it, or those before a snoozed one.
 */
function queryReminders(
    reminders: ReminderDefinition[], context: QueryContext, range: DateRange,
    { includeDismissed, includeAdvanceNotification, startsAfter }: ReminderQueryOptions
): QueriedReminder[] {
    const { allDayTime } = context;
    const found: QueriedReminder[] = [];
    for (const definition of reminders) {
        const firstOpen = readFirstOpen(definition, context);
        let cutoff = startsAfter === null ? null : startsAfter + 1;
        if (!includeDismissed && firstOpen !== null) {
            cutoff = Math.max(cutoff ?? firstOpen, firstOpen);
        }
        const occurrence = findOccurrenceInRange(definition.schedule, allDayTime, range,
            { byAdvanceTime: includeAdvanceNotification, cutoff });
        if (occurrence !== null) {
            found.push({
                definition, occurrence, isDismissed: firstOpen !== null && occurrence < firstOpen
            });
        }
    }
    return found;
}

/** The clock and the zone that the answers of a query are read by. */
type QueryContext = Omit<SeriesContext, "zone"> & { zone: ReminderZone | null; nowMs: number };

/**
 * The first occurrence that the last answer of a reminder leaves open: the one after a dismissed
 * occurrence, or a snoozed one. A snooze that came back while the task was closed, and so did not
 * notify, counts as a dismissal. `null` without a state that counts.
 */
function readFirstOpen({ noteId, key, schedule }: ReminderDefinition, context: QueryContext) {
    const state = readState(noteId, key);
    const occurrence = state ? parseLocalDateTime(state.occurrence) : null;
    if (!state || occurrence === null) {
        return null;
    }
    const isDismissed = state.untilMs === null
        || isSnoozeLost(schedule, { occurrence, untilMs: state.untilMs }, context);
    return isDismissed ? occurrence + 1 : occurrence;
}

/**
 * Whether a snooze will not return, or did not. While the task is closed, a snooze that has not
 * ended is not lost: it returns if the task is opened again before.
 */
function isSnoozeLost(
    schedule: ScheduleDefinition, snooze: { occurrence: number; untilMs: number },
    { zone, allDayTime, nowMs }: QueryContext
) {
    const pauses = schedule.pauses?.filter(({ untilMs }) =>
        untilMs !== null || snooze.untilMs <= nowMs);
    return !!zone && isRetired({ ...schedule, pauses }, snooze, { zone, allDayTime });
}

/** Reads the options as `ReminderService` reads them. */
function createReader(): ReminderReader {
    const settings = readDefinitionSettings();
    return {
        settings, zone: getReminderZone(settings.zone),
        allDayTime: readAllDayTime(settings.allDayTime), pass: createLabelWalkPass()
    };
}

export default ReminderComparisonExp;
