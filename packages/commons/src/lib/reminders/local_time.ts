/**
 * @module
 *
 * Dates and times without a zone, as the labels of an event write them: `YYYY-MM-DD` and `HH:mm`.
 * A local time is a number of minutes since 1970-01-01 00:00 on the wall clock, and a day is a
 * number of days since that date, so both compare and subtract as numbers. `getWallClockNow()`
 * reads the local time from the clock of a zone.
 */

export const MINUTES_PER_DAY = 24 * 60;

const MS_PER_DAY = MINUTES_PER_DAY * 60_000;
const DATE_SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_SHAPE = /^(\d{1,2}):(\d{2})$/;
const DATE_TIME_SHAPE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/;

/**
 * The day of a text in the shape `YYYY-MM-DD`, or `null` for another shape. A day past the end of
 * its month runs into the next month, as `Date` reads it: `2026-02-30` is 2 March.
 */
export function parseLocalDate(text: string): number | null {
    const match = DATE_SHAPE.exec(text);
    if (!match) {
        return null;
    }
    return getDayNumber(Number(match[1]), Number(match[2]), Number(match[3]));
}

/** The day of a date `YYYY-MM-DD` that exists, or `null`. */
export function parseExistingDate(text: string): number | null {
    const match = DATE_SHAPE.exec(text);
    if (!match) {
        return null;
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const dayOfMonth = Number(match[3]);
    if (month < 1 || month > 12 || dayOfMonth < 1 || dayOfMonth > getDaysInMonth(year, month)) {
        return null;
    }
    return getDayNumber(year, month, dayOfMonth);
}

/** The number of days of a month, from 1 to 12, in the proleptic Gregorian calendar of `Date`. */
export function getDaysInMonth(year: number, month: number): number {
    if (month === 2) {
        const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
        return isLeapYear ? 29 : 28;
    }
    return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

/** The minutes after midnight of a time `H:mm` or `HH:mm`, or `null`. */
export function parseLocalTime(text: string): number | null {
    const match = TIME_SHAPE.exec(text);
    if (!match) {
        return null;
    }

    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) {
        return null;
    }
    return hours * 60 + minutes;
}

/** A local time written as `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, with a date that exists. */
export function parseLocalDateTime(text: string): number | null {
    const match = DATE_TIME_SHAPE.exec(text);
    const day = parseExistingDate(match ? match[1] : text);
    const time = match ? parseLocalTime(match[2]) : 0;
    if (day === null || time === null) {
        return null;
    }
    return day * MINUTES_PER_DAY + time;
}

export function formatLocalDate(day: number): string {
    const { year, month, day: dayOfMonth } = getDateParts(day);
    return `${pad(year, 4)}-${pad(month, 2)}-${pad(dayOfMonth, 2)}`;
}

/** Writes a local time as `YYYY-MM-DDTHH:mm`, or as `YYYY-MM-DD` without its time. */
export function formatLocalDateTime(localTime: number, hasTime: boolean): string {
    const day = Math.floor(localTime / MINUTES_PER_DAY);
    if (!hasTime) {
        return formatLocalDate(day);
    }

    const minutes = localTime - day * MINUTES_PER_DAY;
    return `${formatLocalDate(day)}T${pad(Math.floor(minutes / 60), 2)}:${pad(minutes % 60, 2)}`;
}

/** The day of the week, from 0 for Monday to 6 for Sunday. */
export function getWeekday(day: number): number {
    // 1 January 1970 was a Thursday.
    return (((day + 3) % 7) + 7) % 7;
}

/** The year, the month from 1 and the day of the month of a day. */
export function getDateParts(day: number) {
    const date = new Date(day * MS_PER_DAY);
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** The day of a year, a month from 1 and a day of the month, which run over as in `Date`. */
export function getDayNumber(year: number, month: number, dayOfMonth: number): number {
    if (year >= 100) {
        return Date.UTC(year, month - 1, dayOfMonth) / MS_PER_DAY;
    }
    // `setUTCFullYear()` reads a year below 100 as written, where `Date.UTC()` adds 1900.
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, dayOfMonth);
    return date.getTime() / MS_PER_DAY;
}

/** The same day of the month `months` months after `day`, or the last day of a shorter month. */
export function addMonths(day: number, months: number): number {
    const { year, month, day: dayOfMonth } = getDateParts(day);
    const target = getDateParts(getDayNumber(year, month + months, 1));
    const lastDay = getDaysInMonth(target.year, target.month);
    return getDayNumber(target.year, target.month, Math.min(dayOfMonth, lastDay));
}

/**
 * The wall clock of `zone` at `nowMs` as a local time, the runtime's own for an empty or unknown
 * zone.
 */
export function getWallClockNow(zone: string, nowMs = Date.now()): number {
    let format: Intl.DateTimeFormat;
    try {
        format = createWallClockFormat(zone || undefined);
    } catch {
        format = createWallClockFormat(undefined);
    }
    const parts: Record<string, number> = {};
    for (const part of format.formatToParts(nowMs)) {
        parts[part.type] = Number(part.value);
    }
    return getDayNumber(parts.year, parts.month, parts.day) * MINUTES_PER_DAY
        + parts.hour * 60 + parts.minute;
}

function createWallClockFormat(timeZone: string | undefined) {
    return new Intl.DateTimeFormat("en-US", {
        timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
        hour: "numeric", minute: "numeric"
    });
}

function pad(value: number, length: number) {
    return String(value).padStart(length, "0");
}
