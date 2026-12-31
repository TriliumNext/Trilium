/**
 * @module
 *
 * The dates that a search function takes, as `note.isEditedOn(TODAY)`: a date, a time, a month, a
 * year or a relative date, or a range of two joined by an arrow, read as two local times of the
 * wall clock.
 */

import {
    getDateParts,
    getDayNumber,
    getDaysInMonth,
    MINUTES_PER_DAY,
    parseExistingDate,
    parseLocalTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";

/** Two local times, both inclusive, in minutes. */
export interface DateRange {
    from: number;
    to: number;
}

export type DateRangeFault = "unreadable" | "end-before-start";

/** The clock of the process that runs the search, read once per query. */
export interface ProcessClock {
    nowMs: number;
    /** The local time of an instant on this clock, in minutes since 1970. */
    toLocalMinutes(instantMs: number): number;
}

/** A side as written: a period of local minutes, or a time of day alone. */
type Side = DateRange | { timeOfDay: number };

const ARROW = /->|→/;
const KEYWORD = /^(NOW|TODAY|MONTH|YEAR)(?:\s*([+-])\s*(\d{1,9}))?$/;
const DATE_AND_TIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;
const YEAR = /^\d{4}$/;
/** The first and the last day that a side can name: those of the years 0000 to 9999. */
const FIRST_DAY = getDayNumber(0, 1, 1);
const LAST_DAY = getDayNumber(9999, 12, 31);

/**
 * Reads a date or a range of dates: one side, or two joined by `->` or `→`. A time alone is
 * today, and as the end it is on the date of the start, or on the day after when it comes before
 * the start. "Today" and "now" are those of `clock`.
 */
export function parseDateRange(
    text: string, clock: ProcessClock
): { range: DateRange } | { fault: DateRangeFault } {
    const parts = text.replace(/\s+/g, " ").toUpperCase().split(ARROW)
        .map((part) => part.trim());
    const today = Math.floor(clock.toLocalMinutes(clock.nowMs) / MINUTES_PER_DAY);
    const sides = parts.map((part) => readSide(part, clock, today));
    const [ start, end ] = sides;
    if (sides.length > 2 || !start || sides.includes(null)) {
        return { fault: "unreadable" };
    }

    const startPeriod = toPeriod(start, today);
    if (!end) {
        return { range: startPeriod };
    }
    const { from } = startPeriod;
    let to: number;
    if ("timeOfDay" in end) {
        to = Math.floor(from / MINUTES_PER_DAY) * MINUTES_PER_DAY + end.timeOfDay;
        if (to < from) {
            to += MINUTES_PER_DAY;
        }
        if (!isInBounds(from, to)) {
            return { fault: "unreadable" };
        }
    } else {
        to = end.to;
    }
    return to < from ? { fault: "end-before-start" } : { range: { from, to } };
}

/** The period of a day, a month or a year, `YYYY-MM-DD`, `YYYY-MM` or `YYYY`, or `null`. */
export function parseDatePeriod(text: string): DateRange | null {
    const day = parseExistingDate(text);
    if (day !== null) {
        return getDays(day, day);
    }
    const month = MONTH.exec(text);
    if (month) {
        return getMonth(Number(month[1]), Number(month[2]));
    }
    return YEAR.test(text) ? getYear(Number(text)) : null;
}

/** The clock of the process: `Date.now()`, read through the local fields of `Date`. */
export function readProcessClock(): ProcessClock {
    return {
        nowMs: Date.now(),
        toLocalMinutes: (instantMs) => {
            const date = new Date(instantMs);
            const day = getDayNumber(date.getFullYear(), date.getMonth() + 1, date.getDate());
            return day * MINUTES_PER_DAY + date.getHours() * 60 + date.getMinutes();
        }
    };
}

function readSide(text: string, clock: ProcessClock, today: number): Side | null {
    const keyword = KEYWORD.exec(text);
    if (keyword) {
        const amount = Number(keyword[3] ?? 0);
        return readKeyword(keyword[1], keyword[2] === "-" ? -amount : amount, clock, today);
    }

    const dateAndTime = DATE_AND_TIME.exec(text);
    if (dateAndTime) {
        const day = parseExistingDate(dateAndTime[1]);
        const time = parseLocalTime(dateAndTime[2]);
        if (day === null || time === null) {
            return null;
        }
        return { from: day * MINUTES_PER_DAY + time, to: day * MINUTES_PER_DAY + time };
    }

    const time = parseLocalTime(text);
    return time === null ? parseDatePeriod(text) : { timeOfDay: time };
}

/** `NOW` adds seconds to the instant; `TODAY`, `MONTH` and `YEAR` count on the calendar. */
function readKeyword(keyword: string, offset: number, clock: ProcessClock, today: number) {
    if (keyword === "NOW") {
        const time = clock.toLocalMinutes(clock.nowMs + offset * 1000);
        return isInBounds(time, time) ? { from: time, to: time } : null;
    }
    if (keyword === "TODAY") {
        return getDays(today + offset, today + offset);
    }
    const { year, month } = getDateParts(today);
    if (keyword === "MONTH") {
        // Whole months from the first day, so no day of a month is clamped.
        const index = year * 12 + month - 1 + offset;
        const targetYear = Math.floor(index / 12);
        return getMonth(targetYear, index - targetYear * 12 + 1);
    }
    return getYear(year + offset);
}

function getMonth(year: number, month: number) {
    if (month < 1 || month > 12 || year < 0 || year > 9999) {
        return null;
    }
    const lastDay = getDayNumber(year, month, getDaysInMonth(year, month));
    return getDays(getDayNumber(year, month, 1), lastDay);
}

function getYear(year: number) {
    if (year < 0 || year > 9999) {
        return null;
    }
    return getDays(getDayNumber(year, 1, 1), getDayNumber(year, 12, 31));
}

/** The minutes from the start of `first` to the end of `last`, or `null` out of the years. */
function getDays(first: number, last: number) {
    const from = first * MINUTES_PER_DAY;
    const to = last * MINUTES_PER_DAY + MINUTES_PER_DAY - 1;
    return isInBounds(from, to) ? { from, to } : null;
}

function isInBounds(from: number, to: number) {
    return from >= FIRST_DAY * MINUTES_PER_DAY && to < (LAST_DAY + 1) * MINUTES_PER_DAY;
}

/** A side as its period, a time alone being that minute of today. */
function toPeriod(side: Side, today: number): DateRange {
    if ("timeOfDay" in side) {
        const time = today * MINUTES_PER_DAY + side.timeOfDay;
        return { from: time, to: time };
    }
    return side;
}
