/**
 * @module
 *
 * The dates of a calendar entry: how the calendar and the reminder service read them from labels,
 * the calendar's rules for the end, and how a new date is written (design 5.2, F15). The names of
 * `EVENT_LABELS` are also the roles of the dates of every reminder class, which names a label of
 * its own for each.
 */

import { DEFAULT_REMINDER_CLASS, type ReminderClass } from "./classes.js";
import {
    formatLocalDate,
    formatLocalDateTime,
    MINUTES_PER_DAY,
    parseExistingDate,
    parseLocalDate,
    parseLocalTime
} from "./local_time.js";

/** The labels of an event, each of which a note can rename with a `#calendar:` label. */
export const EVENT_LABELS = [
    "startDate", "endDate", "startTime", "endTime", "recurrence"
] as const;
export type EventLabelName = typeof EVENT_LABELS[number];

/**
 * The label of a skipped occurrence of an event's recurrence, one per date. Not one of the
 * `EVENT_LABELS`: it can hold several values, and no `#calendar:` label renames it.
 */
export const RECURRENCE_EXCEPTION_LABEL = "recurrenceException";

/** The labels that a new date is written to. */
export const EVENT_DATE_LABELS = [ "startDate", "endDate", "startTime", "endTime" ] as const;
export type EventDateLabelName = typeof EVENT_DATE_LABELS[number];

/** Reads a label: the value of the first label of the name, or `null`. */
export type LabelReader = (name: string) => string | null;

/** The dates of an event as written. */
export interface EventDates {
    startDate: string;
    endDate: string | null;
    startTime: string | null;
    endTime: string | null;
}

/** The start and the end of an event by the rules of the calendar. */
export interface NormalizedEventDates {
    /** `YYYY-MM-DD` for a whole day, else `YYYY-MM-DDTHH:mm`. */
    start: string;
    /** In the same forms, or `null`. A whole day ends at the start of the day after it. */
    end: string | null;
    isAllDay: boolean;
}

/** The start and the end of an event as a reminder reads them: local times, in minutes. */
export interface EventTimes {
    start: number;
    end: number | null;
    isAllDay: boolean;
}

/** Why a reminder cannot read the dates of an event. */
export type EventDatesFault = "invalid-date" | "invalid-time" | "end-before-start";

/** How a writer reads the labels of a note. */
export interface EventLabelReaders {
    /** A label of the note: its own, or else one that reaches it. */
    read: LabelReader;
    /** A label that reaches the note from another note: an ancestor or a template. */
    readInherited: LabelReader;
}

/** One write of a label. `null` removes the label that the note owns. */
export interface EventLabelWrite {
    name: string;
    value: string | null;
}

/** The dates of an event as parsed, before the rules of the end. */
interface ParsedDates {
    startDay: number;
    startTime: number | null;
    endDay: number | null;
    endTime: number | null;
}

/**
 * The labels of an event, each read under the name that `#calendar:` gives it, or those that
 * another class of reminders names in their place. A role without a label in the class is `null`.
 */
export function readEventLabels(
    read: LabelReader, reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): Record<EventLabelName, string | null> {
    return {
        startDate: readEventLabel(read, "startDate", reminderClass),
        endDate: readEventLabel(read, "endDate", reminderClass),
        startTime: readEventLabel(read, "startTime", reminderClass),
        endTime: readEventLabel(read, "endTime", reminderClass),
        recurrence: readEventLabel(read, "recurrence", reminderClass)
    };
}

/**
 * The start and the end that the calendar draws. Returns `null` when the start date or the start
 * time has no valid shape. An end with a part of no valid shape counts as no end.
 */
export function normalizeEventDates(dates: EventDates): NormalizedEventDates | null {
    const startDay = parseLocalDate(dates.startDate);
    const startTime = dates.startTime ? parseLocalTime(dates.startTime) : null;
    if (startDay === null || (dates.startTime && startTime === null)) {
        return null;
    }

    let endDay = dates.endDate ? parseLocalDate(dates.endDate) : null;
    let endTime = dates.endTime ? parseLocalTime(dates.endTime) : null;
    if ((dates.endDate && endDay === null) || (dates.endTime && endTime === null)) {
        endDay = null;
        endTime = null;
    }

    const times = applyEndRules({ startDay, startTime, endDay, endTime });
    return {
        start: formatLocalDateTime(times.start, !times.isAllDay),
        end: times.end === null ? null : formatLocalDateTime(times.end, endTime !== null),
        isAllDay: times.isAllDay
    };
}

/**
 * Checks the dates as a reminder reads them: the dates exist, the times are `H:mm` or `HH:mm`,
 * and the end does not come before the start. A timed event whose end has no time ends at the end
 * of its end date. Returns the times, or the fault.
 */
export function checkEventDates(
    dates: EventDates
): { times: EventTimes } | { fault: EventDatesFault } {
    const startDay = parseExistingDate(dates.startDate);
    const endDay = dates.endDate ? parseExistingDate(dates.endDate) : null;
    if (startDay === null || (dates.endDate && endDay === null)) {
        return { fault: "invalid-date" };
    }

    const startTime = dates.startTime ? parseLocalTime(dates.startTime) : null;
    const endTime = dates.endTime ? parseLocalTime(dates.endTime) : null;
    if ((dates.startTime && startTime === null) || (dates.endTime && endTime === null)) {
        return { fault: "invalid-time" };
    }

    const { start, end, isAllDay } = applyEndRules({ startDay, startTime, endDay, endTime });
    const readEnd = end !== null && !isAllDay && endTime === null ? end + MINUTES_PER_DAY : end;
    // The end of a whole day is exclusive, so an end at its start is the day before it.
    if (readEnd !== null && (isAllDay ? readEnd <= start : readEnd < start)) {
        return { fault: "end-before-start" };
    }
    return { times: { start, end: readEnd, isAllDay } };
}

/**
 * The local minutes from the anchor of the start to that of the end: the length of a timed event,
 * or the days from the first to the last day of an event without a time. `null` for an event
 * without an end: its end does not come after its start, or it has no time and lasts one day.
 */
export function getAnchorDistance({ start, end, isAllDay }: EventTimes): number | null {
    if (end === null || end <= start) {
        return null;
    }
    if (!isAllDay) {
        return end - start;
    }
    const lastDay = Math.floor(end / MINUTES_PER_DAY) - 1;
    const distance = lastDay * MINUTES_PER_DAY - start;
    return distance > 0 ? distance : null;
}

/**
 * The label writes that turn the dates of a note into `draft`, for the names that `draft` has. A
 * date is written under the name that `#calendar:` gives it. A cleared date clears the renamed and
 * the stock label: `null` removes a label that only the note has, and an empty value is written
 * over a label that reaches the note from another note, which the note cannot remove. A date
 * without a label in the class is not written.
 */
export function planEventDateWrites(
    labels: EventLabelReaders,
    draft: Partial<Record<EventDateLabelName, string | null>>,
    options: { skipsUnchanged?: boolean, reminderClass?: ReminderClass } = {}
): EventLabelWrite[] {
    const { skipsUnchanged, reminderClass = DEFAULT_REMINDER_CLASS } = options;
    const writes: EventLabelWrite[] = [];

    for (const name of EVENT_DATE_LABELS) {
        const stockName = reminderClass.dates[name];
        if (!(name in draft) || stockName === null) {
            continue;
        }

        const value = draft[name] || null;
        if (skipsUnchanged && readEventLabel(labels.read, name, reminderClass) === value) {
            continue;
        }

        const customName = readCustomName(labels.read, name, reminderClass);
        if (value) {
            writes.push({ name: customName ?? stockName, value });
            continue;
        }

        for (const label of customName ? [ customName, stockName ] : [ stockName ]) {
            writes.push({ name: label, value: labels.readInherited(label) === null ? null : "" });
        }
    }

    return writes;
}

/**
 * The names that `planEventDateWrites()` can write for a note: each date label under its stock
 * name, and under the name that `#calendar:` gives it.
 */
export function listEventDateWriteNames(
    read: LabelReader, reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): string[] {
    const names = new Set<string>();
    for (const name of EVENT_DATE_LABELS) {
        const custom = readCustomName(read, name, reminderClass);
        for (const label of [ reminderClass.dates[name], custom ]) {
            if (label !== null) {
                names.add(label);
            }
        }
    }
    return [ ...names ];
}

/**
 * The dates of an event moved to a new start, with its end moved by the same distance (design
 * 6.4): a timed end of a timed event by the minutes between the two starts, any other end by the
 * days between them. A start without a time takes no end time, and a timed end gets a date where
 * the move puts it on another day than the start. Returns `null` for dates that do not read.
 */
export function moveEventDates(
    dates: EventDates, start: Pick<EventDates, "startDate" | "startTime">
): EventDates | null {
    const from = parseDates(dates);
    const to = parseDates({ ...start, endDate: null, endTime: null });
    if (!from || !to) {
        return null;
    }

    const moved: EventDates = { ...start, endDate: null, endTime: null };
    if (from.endDay === null && from.endTime === null) {
        return moved;
    }
    if (from.startTime !== null && to.startTime !== null && from.endTime !== null) {
        const fromStart = from.startDay * MINUTES_PER_DAY + from.startTime;
        let end = (from.endDay ?? from.startDay) * MINUTES_PER_DAY + from.endTime;
        // A timed end before the start counts for the next day, as in `applyEndRules()`.
        if (end < fromStart) {
            end += MINUTES_PER_DAY;
        }
        const movedEnd = end + to.startDay * MINUTES_PER_DAY + to.startTime - fromStart;
        const endDay = Math.floor(movedEnd / MINUTES_PER_DAY);
        moved.endDate = from.endDay !== null || endDay !== to.startDay
            ? formatLocalDate(endDay)
            : null;
        moved.endTime = formatLocalDateTime(movedEnd, true).substring(11);
        return moved;
    }
    moved.endDate = from.endDay === null
        ? null
        : formatLocalDate(from.endDay + to.startDay - from.startDay);
    moved.endTime = to.startTime === null ? null : dates.endTime;
    return moved;
}

/** The name that `#calendar:<name>` gives a label, or `null`, as for a class without renames. */
function readCustomName(read: LabelReader, name: EventLabelName, reminderClass: ReminderClass) {
    return (reminderClass.hasCalendarNames && read(`calendar:${name}`)) || null;
}

/** A label of an event: the label that `#calendar:<name>` names, or else that of the class. */
function readEventLabel(read: LabelReader, name: EventLabelName, reminderClass: ReminderClass) {
    const customName = readCustomName(read, name, reminderClass);
    const customValue = customName ? read(customName) : null;
    const stockName = reminderClass.dates[name];
    return customValue || (stockName !== null && read(stockName)) || null;
}

/** The dates as numbers, or `null` when a date that does not exist or a time does not read. */
function parseDates(dates: EventDates): ParsedDates | null {
    const startDay = parseExistingDate(dates.startDate);
    const startTime = readPart(dates.startTime, parseLocalTime);
    const endDay = readPart(dates.endDate, parseExistingDate);
    const endTime = readPart(dates.endTime, parseLocalTime);
    if (startDay === null || startTime === undefined || endDay === undefined
        || endTime === undefined) {
        return null;
    }
    return { startDay, startTime, endDay, endTime };
}

/** A part of the dates that can be absent: `null` when it is, `undefined` when it does not read. */
function readPart(text: string | null, parse: (text: string) => number | null) {
    return text ? parse(text) ?? undefined : null;
}

/** The rules of `buildEvent()` for the end, in minutes. */
function applyEndRules({ startDay, startTime, endDay, endTime }: ParsedDates): EventTimes {
    const isAllDay = startTime === null;
    const start = startDay * MINUTES_PER_DAY + (startTime ?? 0);

    // An end time without an end date is on the day of the start.
    let lastDay = endDay ?? (endTime !== null ? startDay : null);
    // A whole day ends at the start of the day after its end date, or after its own date.
    if (isAllDay) {
        lastDay = (lastDay ?? startDay) + 1;
    }
    if (lastDay === null) {
        return { start, end: null, isAllDay };
    }

    let end = lastDay * MINUTES_PER_DAY + (endTime ?? 0);
    // A timed end before the start counts for the next day.
    if (endTime !== null && end < start) {
        end += MINUTES_PER_DAY;
    }
    return { start, end, isAllDay };
}
