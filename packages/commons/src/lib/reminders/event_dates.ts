/**
 * @module
 *
 * The dates of a calendar entry: how the calendar and the reminder service read them from labels,
 * the calendar's rules for the end, and how a new date is written (design 5.2, F15).
 */

import {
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

/** The labels of an event, each read under the name that `#calendar:` gives it. */
export function readEventLabels(read: LabelReader): Record<EventLabelName, string | null> {
    return {
        startDate: readEventLabel(read, "startDate"),
        endDate: readEventLabel(read, "endDate"),
        startTime: readEventLabel(read, "startTime"),
        endTime: readEventLabel(read, "endTime"),
        recurrence: readEventLabel(read, "recurrence")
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
 * The label writes that turn the dates of a note into `draft`, for the names that `draft` has. A
 * date is written under the name that `#calendar:` gives it. A cleared date clears the renamed and
 * the stock label: `null` removes a label that only the note has, and an empty value is written
 * over a label that reaches the note from another note, which the note cannot remove.
 */
export function planEventDateWrites(
    labels: EventLabelReaders,
    draft: Partial<Record<EventDateLabelName, string | null>>,
    options: { skipsUnchanged?: boolean } = {}
): EventLabelWrite[] {
    const writes: EventLabelWrite[] = [];

    for (const name of EVENT_DATE_LABELS) {
        if (!(name in draft)) {
            continue;
        }

        const value = draft[name] || null;
        if (options.skipsUnchanged && readEventLabel(labels.read, name) === value) {
            continue;
        }

        const customName = labels.read(`calendar:${name}`) || null;
        if (value) {
            writes.push({ name: customName ?? name, value });
            continue;
        }

        for (const label of customName ? [ customName, name ] : [ name ]) {
            writes.push({ name: label, value: labels.readInherited(label) === null ? null : "" });
        }
    }

    return writes;
}

/** A label of an event: the label that `#calendar:<name>` names, or else the stock one. */
function readEventLabel(read: LabelReader, name: EventLabelName) {
    const customName = read(`calendar:${name}`);
    const customValue = customName ? read(customName) : null;
    return customValue || read(name) || null;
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
