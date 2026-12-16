/**
 * @module
 *
 * Splits a recurring calendar event in two at one of its occurrences: the series note keeps the
 * occurrences before it, and a duplicate placed after it in the same parent takes that occurrence
 * and the ones after it.
 */

import {
    type EventDates,
    moveEventDates,
    planEventDateWrites,
    readEventLabels,
    RECURRENCE_EXCEPTION_LABEL
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import {
    byPositionAndId,
    createLabelReader
} from "@triliumnext/commons/src/lib/reminders/label_order.js";
import {
    formatLocalDate,
    MINUTES_PER_DAY,
    parseExistingDate,
    parseLocalDate,
    parseLocalTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    getLastOccurrence,
    getOccurrenceAfter,
    getOccurrenceAtOrBefore,
    parseSimpleRule
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";

import becca from "../becca/becca.js";
import type BNote from "../becca/entities/bnote.js";
import { ValidationError } from "../errors.js";
import noteService from "./notes.js";
import { walkNoteAttributes } from "./reminders/label_walk.js";

/**
 * Splits the series of `noteId` at `occurrence` (`YYYY-MM-DD`) in one transaction, and returns
 * the note of the second part, which is placed after the series note under `parentNoteId`.
 *
 * The duplicate keeps the content, the attachments and the attributes of the series note, except
 * the labels of the reminder service. It starts at `occurrence` and repeats by the same rule,
 * with a `COUNT` reduced by the occurrences before it; the series note ends the day before. The
 * owned `#recurrenceException` labels on or after `occurrence` move to the duplicate. Children,
 * such as moved occurrences, stay with the series note.
 */
export function splitSeries(noteId: string, occurrence: string, parentNoteId: string) {
    const source = becca.getNoteOrThrow(noteId);
    if (!source.getParentNotes().some(({ noteId: id }) => id === parentNoteId)) {
        throw new ValidationError(`Note '${parentNoteId}' is not a parent of '${noteId}'.`);
    }

    const { read } = readersOf(source);
    const recurrenceName = read("calendar:recurrence") || "recurrence";
    const { startDate, startTime, endDate, endTime, recurrence } = readEventLabels(read);
    if (!startDate) {
        throw new ValidationError(`Note '${noteId}' has no start date.`);
    }
    const plan = planSeriesSplit(
        { startDate, startTime, endDate, endTime }, recurrence, occurrence);
    if ("fault" in plan) {
        throw new ValidationError(
            `The series of '${noteId}' cannot be split at ${occurrence}: ${plan.fault}.`);
    }

    const { note } = noteService.duplicateSubtree(noteId, parentNoteId, { withChildren: false });
    note.title = source.title;
    note.save();

    writeLabels(source, [ { name: recurrenceName, value: plan.before } ]);
    writeLabels(note, [
        ...planEventDateWrites(readersOf(note), plan.dates, { skipsUnchanged: true }),
        { name: recurrenceName, value: plan.after }
    ]);
    for (const label of source.getOwnedLabels(RECURRENCE_EXCEPTION_LABEL)) {
        if (label.value.trim() >= occurrence) {
            label.markAsDeleted();
        }
    }
    for (const label of note.getOwnedLabels(RECURRENCE_EXCEPTION_LABEL)) {
        if (label.value.trim() < occurrence) {
            label.markAsDeleted();
        }
    }

    return { note };
}

/** Why a series cannot be split at a date. */
export type SeriesSplitFault = "no-rule" | "first-occurrence" | "not-an-occurrence";

/** The rules of the two parts of a split series, and the dates of the second part. */
export interface SeriesSplit {
    before: string;
    after: string;
    dates: EventDates;
}

/**
 * Plans the split of a series at `occurrence`: only a rule that `parseSimpleRule()` reads can be
 * split, at an occurrence after the first one. Skipped occurrences count towards `COUNT`, as they
 * do for the reminders.
 */
export function planSeriesSplit(
    dates: EventDates, recurrence: string | null, occurrence: string
): SeriesSplit | { fault: SeriesSplitFault } {
    const rule = recurrence ? parseSimpleRule(recurrence) : null;
    const startDay = parseLocalDate(dates.startDate);
    const timeOfDay = dates.startTime ? parseLocalTime(dates.startTime) : 0;
    const day = parseExistingDate(occurrence);
    if (!recurrence || !rule || startDay === null || timeOfDay === null) {
        return { fault: "no-rule" };
    }
    if (day === null) {
        return { fault: "not-an-occurrence" };
    }

    const start = startDay * MINUTES_PER_DAY + timeOfDay;
    const time = day * MINUTES_PER_DAY + timeOfDay;
    if (getOccurrenceAtOrBefore(rule, start, time) !== time
        || time > getLastOccurrence(rule, start)) {
        return { fault: "not-an-occurrence" };
    }
    if (getOccurrenceAtOrBefore(rule, start, time - 1) === null) {
        return { fault: "first-occurrence" };
    }

    let after: string;
    if (rule.count === null) {
        after = recurrence;
    } else {
        let before = 0;
        for (let current = getOccurrenceAfter(rule, start, start - 1); current < time;
            current = getOccurrenceAfter(rule, start, current)) {
            before++;
        }
        after = withRuleEnd(recurrence, `COUNT=${rule.count - before}`);
    }

    const moved = moveEventDates(dates, { startDate: occurrence, startTime: dates.startTime });
    /* v8 ignore next 3 -- the start date and time were read above */
    if (!moved) {
        return { fault: "no-rule" };
    }
    // The end of the day before, in local time as the calendar's editor writes it.
    const until = `UNTIL=${formatLocalDate(day - 1).replaceAll("-", "")}T235959`;
    return { before: withRuleEnd(recurrence, until), after, dates: moved };
}

/** `rule` with its `UNTIL` or `COUNT` replaced by `end`, its other parts as written. */
function withRuleEnd(rule: string, end: string) {
    const text = rule.trim();
    const parts = text.substring("RRULE:".length).split(";")
        .filter((part) => !/^(UNTIL|COUNT)=/i.test(part));
    return `${text.substring(0, "RRULE:".length)}${[ ...parts, end ].join(";")}`;
}

/** The readers of a note's labels in the order of the walk, or Becca's for a note it skips. */
function readersOf(note: BNote) {
    const walked = walkNoteAttributes(note.noteId);
    /* v8 ignore next 2 -- the walk skips only a group of templates past its limits */
    const list = walked
        ? walked.map(({ attribute }) => attribute) : note.getAttributes();
    return {
        read: createLabelReader(list),
        readInherited: createLabelReader(list.filter(({ noteId }) => noteId !== note.noteId))
    };
}

/** Writes labels into the first owned label of each name in the walk's order. */
function writeLabels(note: BNote, writes: { name: string; value: string | null }[]) {
    for (const { name, value } of writes) {
        const owned = note.getOwnedLabels(name).sort(byPositionAndId);
        /* v8 ignore next 5 -- `moveEventDates()` keeps every date part that the series has */
        if (value === null) {
            for (const label of owned) {
                label.markAsDeleted();
            }
        } else if (owned.length > 0) {
            owned[0].value = value;
            owned[0].save();
        } else {
            note.addLabel(name, value);
        }
    }
}
