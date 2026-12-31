import {
    DEFAULT_REMINDER_CLASS, type ReminderClass
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import {
    EVENT_LABELS,
    type EventLabelReaders,
    readEventLabels
} from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import {
    createLabelReader,
    createWalkPass,
    walkAttributes,
    type WalkPass
} from "@triliumnext/commons/src/lib/reminders/label_order.js";
import { parseExistingDate } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { CalendarApi, DateSelectInfo, EventApi } from "fullcalendar";

import type FAttribute from "../../../entities/fattribute";
import FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import froca from "../../../services/froca";
import { AttributeRow, BranchRow } from "../../../services/load_results";
import { getEndLeadLimit, toWalkNote } from "../reminder_model";

/** The dates of an event, as its date labels hold them. */
export interface EventDates {
    startDate: string;
    endDate?: string | null;
    startTime?: string | null;
    endTime?: string | null;
}

export function parseStartEndDateFromEvent(e: DateSelectInfo | EventApi) {
    const startDate = formatDateToLocalISO(e.start);
    if (!startDate) {
        return { startDate: null, endDate: null };
    }
    let endDate;
    if (e.allDay) {
        endDate = formatDateToLocalISO(offsetDate(e.end, -1));
    } else {
        endDate = formatDateToLocalISO(e.end);
    }
    return { startDate, endDate };
}

export function parseStartEndTimeFromEvent(e: DateSelectInfo | EventApi) {
    let startTime: string | undefined | null = null;
    let endTime: string | undefined | null = null;
    if (!e.allDay) {
        startTime = formatTimeToLocalISO(e.start);
        endTime = formatTimeToLocalISO(e.end);
    }

    return { startTime, endTime };
}

export function formatDateToLocalISO(date: Date | null | undefined) {
    if (!date) {
        return undefined;
    }

    const offset = date.getTimezoneOffset();
    const localDate = new Date(date.getTime() - offset * 60 * 1000);
    return localDate.toISOString().split("T")[0];
}

export function offsetDate(date: Date | string | null | undefined, offset: number) {
    if (!date) {
        return undefined;
    }

    const newDate = new Date(date);
    newDate.setDate(newDate.getDate() + offset);
    return newDate;
}

export function formatTimeToLocalISO(date: Date | null | undefined) {
    if (!date) {
        return undefined;
    }

    const offset = date.getTimezoneOffset();
    const localDate = new Date(date.getTime() - offset * 60 * 1000);
    return localDate.toISOString()
        .split("T")[1]
        .substring(0, 5);
}

/**
 * Whether an attribute change reaches any of the notes the calendar draws, and so asks for the
 * events to be built again.
 *
 * A label written on the note itself is the plain case, and the only one this used to answer. But
 * everything the event builder reads — the colour, the icon, the dates, the promoted attributes —
 * it reads through inheritance (`getLabelValue`), so the same value can just as well come from an
 * inheritable label on an ancestor or from a template, neither of which is one of the drawn notes.
 * A `#color` moved onto the collection note itself changed every chip's colouring and refreshed
 * nothing.
 *
 * Rows naming a drawn note outright are answered by a set lookup, and only the rest are put to
 * {@link attributes.isAffecting}, which walks the very inheritance the builder reads through.
 */
export function isAttributeChangeAffecting(attributeRows: AttributeRow[], noteIds: Iterable<string>) {
    const drawnNoteIds = new Set(noteIds);

    return attributeRows.some((row) => {
        if (row.noteId && drawnNoteIds.has(row.noteId)) {
            return true;
        }

        for (const noteId of drawnNoteIds) {
            if (attributes.isAffecting(row, froca.getNoteFromCache(noteId))) {
                return true;
            }
        }

        return false;
    });
}

/**
 * Whether a note has been filed somewhere a calendar root draws from, and so asks for the events to
 * be built again — a day note made by a click on an empty day, a note dropped under one afterwards,
 * or either of them taken away.
 *
 * Asked of the branches rather than of the ids because a root builds its events from the calendar
 * note and the range it is showing, not from a list: the day note just made is in no list yet, and
 * the list the collection keeps is a refresh behind at this point anyway. Anywhere within the
 * journal counts, a day note being reachable only through the year and month notes above it —
 * whichever of the three the reload happens to name, the branch of the outermost new one hangs off
 * something already known.
 */
export function isBranchChangeAffecting(branchRows: BranchRow[], rootNoteId: string, noteIds: Iterable<string>) {
    const drawnNoteIds = new Set(noteIds);

    return branchRows.some(({ parentNoteId }) =>
        parentNoteId === rootNoteId || (!!parentNoteId && drawnNoteIds.has(parentNoteId)));
}

/**
 * Gives the events of the notes in `noteIds` their note's current title.
 *
 * Reads the events through `getEvents()`, not `getEventById()`: for a recurring event the latter
 * returns an `EventApi` without an instance, on which `setProp()` changes nothing. Setting the
 * title of one occurrence changes the event definition that all occurrences share.
 */
export function updateEventTitles(calendar: CalendarApi, noteIds: Set<string>) {
    const updatedNoteIds = new Set<string>();
    for (const event of calendar.getEvents()) {
        const noteId = event.id;
        if (!noteIds.has(noteId) || updatedNoteIds.has(noteId)) continue;
        updatedNoteIds.add(noteId);

        // `setProp()` fires `eventChange`, which saves the event's dates again, so an unchanged
        // title is left alone.
        const note = froca.getNoteFromCache(noteId);
        if (note && event.title !== note.title) {
            event.setProp("title", note.title);
        }
    }
}

/**
 * The label names the calendar draws events by: the stock ones, and the custom names `note` sets
 * through `#calendar:startDate` and its siblings.
 */
export function drawnEventLabels(note: FNote): string[] {
    const customNames = EVENT_LABELS
        .map((name) => note.getLabelValue(`calendar:${name}`))
        .filter((name): name is string => !!name);
    return [ ...EVENT_LABELS, ...customNames ];
}

/**
 * The dates whose occurrence the note's recurrence skips, from its own and inherited
 * `#recurrenceException` labels: sorted, without repeats, and without values that are not an
 * existing `YYYY-MM-DD` date, which `withExceptions()` of commons ignores too. None for a class of
 * reminders whose rule skips no date.
 */
export function readRecurrenceExceptions(
    note: FNote, { exceptionLabel }: ReminderClass = DEFAULT_REMINDER_CLASS
): string[] {
    if (exceptionLabel === null) {
        return [];
    }
    const dates = note.getLabels(exceptionLabel)
        .map(({ value }) => value.trim())
        .filter((value) => parseExistingDate(value) !== null);
    return [ ...new Set(dates) ].sort();
}

/**
 * The readers of the date labels of a note, in the order that the reminder service reads them
 * (`walkAttributes()` of commons). For a note that the walk does not read, they read Froca.
 *
 * @param pass shared by the notes of one build of the events, so that each note is read once.
 */
export function getEventLabelReaders(
    note: FNote, pass: WalkPass<FAttribute> = createWalkPass()
): EventLabelReaders {
    const attributes = walkAttributes(toWalkNote(note), pass);
    if (!attributes) {
        return {
            read: (name) => note.getLabel(name)?.value ?? null,
            readInherited: (name) => note.getAttributes("label", name)
                .find((label) => label.noteId !== note.noteId)?.value ?? null
        };
    }

    const inherited = attributes.filter((attribute) => attribute.noteId !== note.noteId);
    return { read: createLabelReader(attributes), readInherited: createLabelReader(inherited) };
}

/**
 * The longest lead time of a notification about the end of `note`, in minutes. `null` for an
 * event without an end.
 *
 * @param reminderClass the class of reminders whose dates count.
 */
export function readEndLeadLimit(
    note: FNote, reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): number | null {
    return getEndLeadLimit(readEventLabels(getEventLabelReaders(note).read, reminderClass));
}

// Bounds for a FullCalendar slot duration / label interval, in seconds.
const MIN_DURATION_SECONDS = 60; // 1 minute
const MAX_DURATION_SECONDS = 24 * 60 * 60; // 24 hours

/**
 * How long a `HH:MM:SS` duration lasts, in seconds, or `null` for anything not written that way.
 * Says nothing about whether the length is one a calendar will take (see {@link isValidDuration});
 * a caller that has already asked that can read the answer here.
 */
export function parseDurationSeconds(str: string | null | undefined): number | null {
    const match = str?.match(/^(\d{2}):([0-5]\d):([0-5]\d)$/);
    if (!match) return null;

    const [, hours, minutes, seconds] = match;
    return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

/** Whether a duration is written as `HH:MM:SS` and lasts a length a calendar will take. Answers
 *  as a narrowing, a duration that passes being a string a caller can go on to use. */
export function isValidDuration(str: string | null | undefined): str is string {
    // The regex already constrains minutes/seconds to 00–59, so only the total needs bounding.
    const totalSeconds = parseDurationSeconds(str);
    if (totalSeconds === null) return false;

    return totalSeconds >= MIN_DURATION_SECONDS && totalSeconds <= MAX_DURATION_SECONDS;
}

/**
 * How long a timed event lasts in minutes, in wall-clock time, or `null` for an all-day event or
 * one missing its end time. An end before the start runs into the next day, as `buildEvent()`
 * draws it.
 */
export function getTimedDurationMinutes(
    { startDate, endDate, startTime, endTime }: EventDates
): number | null {
    if (!startTime || !endTime) return null;

    const days = endDate && endDate > startDate ? daysBetween(startDate, endDate) : 0;
    const minutes = days * 24 * 60 + minuteOfDay(endTime) - minuteOfDay(startTime);
    return minutes < 0 ? minutes + 24 * 60 : minutes;
}

/** The calendar days from one ISO date to another. */
export function daysBetween(from: string, to: string) {
    return dayNumber(to) - dayNumber(from);
}

function dayNumber(isoDate: string) {
    const [ year, month, day ] = isoDate.split("-").map(Number);
    return Date.UTC(year, month - 1, day) / (24 * 60 * 60 * 1000);
}

/** A time (`HH:mm`) in minutes from midnight. */
export function minuteOfDay(time: string) {
    const [ hours, minutes ] = time.split(":").map(Number);
    return hours * 60 + minutes;
}

// Source: https://stackoverflow.com/a/30465299/4898894
export function getMonthsInDateRange(startDate: string, endDate: string) {
    const start = startDate.split("-");
    const end = endDate.split("-");
    const startYear = parseInt(start[0]);
    const endYear = parseInt(end[0]);
    const dates: string[] = [];

    for (let i = startYear; i <= endYear; i++) {
        const endMonth = i != endYear ? 11 : parseInt(end[1]) - 1;
        const startMon = i === startYear ? parseInt(start[1]) - 1 : 0;

        for (let j = startMon; j <= endMonth; j = j > 12 ? j % 12 || 11 : j + 1) {
            const month = j + 1;
            const displayMonth = month < 10 ? "0" + month : month;
            dates.push([i, displayMonth].join("-"));
        }
    }
    return dates;
}
