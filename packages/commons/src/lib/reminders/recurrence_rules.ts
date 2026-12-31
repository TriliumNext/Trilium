/**
 * @module
 *
 * The rules of recurrence that the calendar's editor writes (design 4.5): one `RRULE:` line with a
 * frequency of a day, a week, a month or a year, an interval, the days of a weekly rule, and
 * `COUNT` or `UNTIL`. Occurrences are local times, in minutes, all at the time of day of the start,
 * as `rrule` gives them: a date that does not exist is skipped, and a start that the rule does not
 * match is no occurrence, except where `withCountedStart()` makes it one. Each question about a
 * rule takes constant time, except the end of a rule with `COUNT`, which `getLastOccurrence()`
 * steps to once.
 */

import {
    getDateParts,
    getDayNumber,
    getDaysInMonth,
    getWeekday,
    MINUTES_PER_DAY,
    parseExistingDate
} from "./local_time.js";

/** Weekday codes as RRULE spells them, Monday first. */
export const WEEKDAY_CODES = [ "MO", "TU", "WE", "TH", "FR", "SA", "SU" ] as const;
export type WeekdayCode = (typeof WEEKDAY_CODES)[number];

export const FREQUENCIES = [ "DAILY", "WEEKLY", "MONTHLY", "YEARLY" ] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const RULE_MAX_INTERVAL = 1000;
export const RULE_MAX_COUNT = 10_000;

const UNTIL_MIN_YEAR = 1900;
const UNTIL_MAX_YEAR = 9999;
/** The first local time after the year 9999, where a series without an end stops counting. */
export const SERIES_END_BOUND = getDayNumber(UNTIL_MAX_YEAR + 1, 1, 1) * MINUTES_PER_DAY;
const UNTIL_SHAPE = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z?)?$/;
const DIGITS = /^\d+$/;

/** A rule that the calendar's editor can write. */
export interface SimpleRule {
    frequency: Frequency;
    /** Every how many days, weeks, months or years; `1` for every one. */
    interval: number;
    /** Weekly only: the days of the rule, as written. Empty means the weekday of the start. */
    weekdays: WeekdayCode[];
    /** The last local time of the series, in minutes, or `null`. A `Z` is read as local time. */
    until: number | null;
    count: number | null;
    /**
     * The days, as day numbers, whose occurrence the series skips: the `#recurrenceException`
     * labels of a calendar entry (see `withExceptions()`). A skipped occurrence still counts
     * towards `count`, as an `EXDATE` does in iCalendar.
     */
    exceptions?: ReadonlySet<number>;
    /**
     * Whether the start is the first occurrence also where the rule does not match it. It then
     * takes one of `count`, and `until` ends the later occurrences alone.
     */
    countsStart?: boolean;
}

/**
 * Reads a rule that the structured fields of the editor can hold. Returns `null` for any other
 * text: a rule set, another parameter, a number out of its bounds, an `UNTIL` that does not exist.
 */
export function parseSimpleRule(value: string): SimpleRule | null {
    const text = value.trim();
    // More than one line is a rule set (EXDATE, RDATE, a second RRULE).
    if (text.includes("\n") || !/^RRULE:/i.test(text)) {
        return null;
    }

    const params = new Map<string, string>();
    for (const part of text.substring("RRULE:".length).split(";")) {
        const separator = part.indexOf("=");
        const key = part.substring(0, separator).toUpperCase();
        if (separator <= 0 || params.has(key)) {
            return null;
        }
        params.set(key, part.substring(separator + 1));
    }

    const frequencyText = params.get("FREQ")?.toUpperCase();
    const frequency = FREQUENCIES.find((candidate) => candidate === frequencyText);
    const interval = params.has("INTERVAL")
        ? parseBoundedInt(params.get("INTERVAL"), RULE_MAX_INTERVAL)
        : 1;
    if (!frequency || interval === null) {
        return null;
    }

    const byDay = params.get("BYDAY");
    const weekdays = byDay === undefined ? [] : parseWeekdays(byDay, frequency);
    const untilText = params.get("UNTIL");
    const until = untilText === undefined ? null : parseUntil(untilText);
    const count = params.has("COUNT") ? parseBoundedInt(params.get("COUNT"), RULE_MAX_COUNT) : null;
    if (weekdays === null
        || (params.has("UNTIL") && (until === null || params.has("COUNT")))
        || (params.has("COUNT") && count === null)) {
        return null;
    }

    // Whatever remains, such as WKST, BYMONTHDAY or BYSETPOS, the fields cannot hold.
    for (const key of [ "FREQ", "INTERVAL", "BYDAY", "UNTIL", "COUNT" ]) {
        params.delete(key);
    }
    if (params.size > 0) {
        return null;
    }

    return { frequency, interval, weekdays, until, count };
}

/**
 * Returns `rule` with the days of `exceptions` skipped, or `rule` itself when none of them
 * reads as an existing `YYYY-MM-DD` date. Values that do not read are ignored.
 */
export function withExceptions(rule: SimpleRule, exceptions: readonly string[]): SimpleRule {
    const days = new Set<number>();
    for (const value of exceptions) {
        const day = parseExistingDate(value.trim());
        if (day !== null) {
            days.add(day);
        }
    }
    return days.size > 0 ? { ...rule, exceptions: days } : rule;
}

/** Returns `rule` with its start counted: the due date of a task, whatever its rule says. */
export function withCountedStart(rule: SimpleRule): SimpleRule {
    return { ...rule, countsStart: true };
}

/** The latest occurrence at or before a local time, without the end of the rule, or `null`. */
export function getOccurrenceAtOrBefore(rule: SimpleRule, start: number, time: number) {
    const series = getSeries(rule, start);
    const lastDay = Math.floor((time - series.timeOfDay) / MINUTES_PER_DAY);
    let day = lastDay < series.startDay ? null : getLatestDay(series, lastDay);
    while (day !== null && rule.exceptions?.has(day)) {
        day = day - 1 < series.startDay ? null : getLatestDay(series, day - 1);
    }
    if (day === null) {
        return time >= start && isStartCounted(series) ? start : null;
    }
    return day * MINUTES_PER_DAY + series.timeOfDay;
}

/** The latest occurrence before a local time, without the end of the rule, or `null`. */
export function getOccurrenceBefore(rule: SimpleRule, start: number, time: number) {
    return getOccurrenceAtOrBefore(rule, start, time - 1);
}

/** The earliest occurrence after a local time, without the end of the rule. */
export function getOccurrenceAfter(rule: SimpleRule, start: number, time: number) {
    const series = getSeries(rule, start);
    if (time < start && isStartCounted(series)) {
        return start;
    }
    let day = getUnskippedOccurrenceAfter(series, time);
    while (rule.exceptions?.has(day)) {
        day = getEarliestDay(series, day + 1);
    }
    return day * MINUTES_PER_DAY + series.timeOfDay;
}

/**
 * The last occurrence of a series: `Infinity` for a rule without an end or with an end after the
 * year 9999, and `-Infinity` for one that ends before its first occurrence or whose occurrences
 * are all skipped. A rule with `COUNT` is stepped through, so a caller keeps the answer while the
 * rule and the start stay the same.
 */
export function getLastOccurrence(rule: SimpleRule, start: number): number {
    if (rule.until !== null) {
        return getOccurrenceAtOrBefore(rule, start, rule.until)
            ?? (isStartCounted(getSeries(rule, start)) ? start : -Infinity);
    }
    if (rule.count === null) {
        return Infinity;
    }

    // Stop at the bound: past the year 275,760, `Date.UTC()` returns NaN. Skipped occurrences
    // count, so the steps ignore `exceptions`.
    const series = getSeries(rule, start);
    const toTime = (day: number) => day * MINUTES_PER_DAY + series.timeOfDay;
    let occurrence = rule.countsStart
        ? start
        : toTime(getUnskippedOccurrenceAfter(series, start - 1));
    for (let index = 1; index < rule.count && occurrence < SERIES_END_BOUND; index++) {
        occurrence = toTime(getUnskippedOccurrenceAfter(series, occurrence));
    }
    if (occurrence >= SERIES_END_BOUND) {
        return Infinity;
    }
    return getOccurrenceAtOrBefore(rule, start, occurrence) ?? -Infinity;
}

/**
 * Whether an occurrence is surely one of the first `COUNT` of its rule, without stepping: each
 * period of the rule has at most one occurrence, and a week of a weekly rule at most its days.
 * `false` means that only `getLastOccurrence()` can tell.
 */
export function isSurelyWithinCount(rule: SimpleRule, start: number, occurrence: number) {
    if (rule.count === null) {
        return true;
    }
    const series = getSeries(rule, start);
    const day = Math.floor(occurrence / MINUTES_PER_DAY);
    switch (rule.frequency) {
        case "DAILY":
            return (day - series.startDay) / rule.interval < rule.count;
        case "WEEKLY": {
            const firstMonday = series.startDay - getWeekday(series.startDay);
            const week = Math.floor((day - firstMonday) / 7 / rule.interval);
            // A counted start can lie on none of the days of the rule, and takes one of the count.
            const count = rule.countsStart ? rule.count - 1 : rule.count;
            return (week + 1) * getWeekdays(series).length <= count;
        }
        default: {
            const { firstMonth, step } = getMonthlySteps(series);
            return Math.floor((getMonthIndex(day) - firstMonth) / step) < rule.count;
        }
    }
}

/** What the questions about one series need, all in days. */
interface Series {
    rule: SimpleRule;
    startDay: number;
    timeOfDay: number;
}

function getSeries(rule: SimpleRule, start: number): Series {
    const startDay = Math.floor(start / MINUTES_PER_DAY);
    return { rule, startDay, timeOfDay: start - startDay * MINUTES_PER_DAY };
}

/** Whether the start is an occurrence whatever the rule says. An exception on its day wins. */
function isStartCounted({ rule, startDay }: Series) {
    return rule.countsStart === true && !rule.exceptions?.has(startDay);
}

/** The day of the earliest occurrence after a local time, counting skipped days. */
function getUnskippedOccurrenceAfter(series: Series, time: number) {
    const firstDay = Math.floor((time - series.timeOfDay) / MINUTES_PER_DAY) + 1;
    return getEarliestDay(series, Math.max(firstDay, series.startDay));
}

/**
 * The latest day of the series at or before `day`, which is not before the start. Only a weekly
 * rule whose start is on none of its days can have none.
 */
function getLatestDay(series: Series, day: number): number | null {
    const { rule, startDay } = series;
    switch (rule.frequency) {
        case "DAILY":
            return day - ((day - startDay) % rule.interval);
        case "WEEKLY":
            return getLatestWeeklyDay(series, day);
        default:
            return getLatestMonthlyDay(series, day);
    }
}

/** The earliest day of the series at or after `day`, which is not before the start. */
function getEarliestDay(series: Series, day: number): number {
    const { rule, startDay } = series;
    switch (rule.frequency) {
        case "DAILY":
            return day + ((rule.interval - ((day - startDay) % rule.interval)) % rule.interval);
        case "WEEKLY":
            return getEarliestWeeklyDay(series, day);
        default:
            return getEarliestMonthlyDay(series, day);
    }
}

/**
 * Weeks start on Monday, as `rrule` counts them without `WKST`, and the series runs in the week of
 * its start and every `interval` weeks after it.
 */
function getLatestWeeklyDay(series: Series, day: number): number | null {
    const { rule, startDay } = series;
    const weekdays = getWeekdays(series);
    const firstMonday = startDay - getWeekday(startDay);
    const week = Math.floor((day - firstMonday) / 7);
    const activeWeek = week - (week % rule.interval);
    // The last day of the rule in the latest week of the series up to `day`.
    let candidate = firstMonday + activeWeek * 7 + weekdays[weekdays.length - 1];

    if (activeWeek === week) {
        const weekday = day - firstMonday - week * 7;
        const earlier = weekdays.filter((weekdayOfRule) => weekdayOfRule <= weekday);
        candidate = earlier.length > 0
            ? firstMonday + week * 7 + earlier[earlier.length - 1]
            : candidate - rule.interval * 7;
    }
    // Days of the first week before the start are no occurrences.
    return candidate >= startDay ? candidate : null;
}

function getEarliestWeeklyDay(series: Series, day: number): number {
    const { rule, startDay } = series;
    const weekdays = getWeekdays(series);
    const firstMonday = startDay - getWeekday(startDay);
    const week = Math.floor((day - firstMonday) / 7);

    if (week % rule.interval === 0) {
        const weekday = day - firstMonday - week * 7;
        const later = weekdays.find((candidate) => candidate >= weekday);
        if (later !== undefined) {
            return firstMonday + week * 7 + later;
        }
    }
    const nextWeek = week + rule.interval - (week % rule.interval);
    return firstMonday + nextWeek * 7 + weekdays[0];
}

/** The weekdays of a weekly rule, from 0 for Monday, sorted and without repeats. */
function getWeekdays({ rule, startDay }: Series): number[] {
    if (rule.weekdays.length === 0) {
        return [ getWeekday(startDay) ];
    }
    return [ ...new Set(rule.weekdays.map((code) => WEEKDAY_CODES.indexOf(code))) ]
        .sort((a, b) => a - b);
}

/**
 * A monthly rule runs on the day of the month of its start, every `interval` months, and a yearly
 * rule every twelve times `interval` months. A month without that day is skipped.
 */
function getLatestMonthlyDay(series: Series, day: number): number {
    const { firstMonth, step, dayOfMonth } = getMonthlySteps(series);
    // The start is on its own day of the month, so the search stops at the start at the latest.
    for (let index = Math.floor((getMonthIndex(day) - firstMonth) / step); ; index--) {
        const candidate = getDayInMonth(firstMonth + index * step, dayOfMonth);
        if (candidate !== null && candidate <= day) {
            return candidate;
        }
    }
}

function getEarliestMonthlyDay(series: Series, day: number): number {
    const { firstMonth, step, dayOfMonth } = getMonthlySteps(series);
    // The months of the series come back to the month of the start, so the search ends.
    for (let index = Math.ceil((getMonthIndex(day) - firstMonth) / step); ; index++) {
        const candidate = getDayInMonth(firstMonth + index * step, dayOfMonth);
        if (candidate !== null && candidate >= day) {
            return candidate;
        }
    }
}

function getMonthlySteps({ rule, startDay }: Series) {
    return {
        firstMonth: getMonthIndex(startDay),
        step: rule.frequency === "YEARLY" ? rule.interval * 12 : rule.interval,
        dayOfMonth: getDateParts(startDay).day
    };
}

/** The months since January of the year 0. */
function getMonthIndex(day: number) {
    const { year, month } = getDateParts(day);
    return year * 12 + month - 1;
}

/** The day of a month that has `dayOfMonth`, or `null` for a month that is too short. */
function getDayInMonth(monthIndex: number, dayOfMonth: number): number | null {
    const year = Math.floor(monthIndex / 12);
    const month = monthIndex - year * 12 + 1;
    return dayOfMonth > getDaysInMonth(year, month) ? null : getDayNumber(year, month, dayOfMonth);
}

/** The weekdays of `BYDAY`, which only a weekly rule takes, and only without a position. */
function parseWeekdays(value: string, frequency: Frequency): WeekdayCode[] | null {
    if (frequency !== "WEEKLY") {
        return null;
    }

    const weekdays: WeekdayCode[] = [];
    for (const day of value.toUpperCase().split(",")) {
        const code = WEEKDAY_CODES.find((candidate) => candidate === day);
        if (!code) {
            return null;
        }
        weekdays.push(code);
    }
    return weekdays;
}

/** `UNTIL` as a local time in minutes: a date, or a date and a time, that exist. */
function parseUntil(value: string): number | null {
    const match = UNTIL_SHAPE.exec(value);
    if (!match) {
        return null;
    }

    const year = Number(match[1]);
    const day = parseExistingDate(`${match[1]}-${match[2]}-${match[3]}`);
    // A date alone is midnight, as `rrule` reads it.
    const [ hours, minutes, seconds ] = [ match[4], match[5], match[6] ]
        .map((part) => Number(part ?? 0));
    if (day === null || year < UNTIL_MIN_YEAR || year > UNTIL_MAX_YEAR
        || hours > 23 || minutes > 59 || seconds > 59) {
        return null;
    }
    // Occurrences fall on whole minutes, so the seconds of `UNTIL` change none of them.
    return day * MINUTES_PER_DAY + hours * 60 + minutes;
}

/** A whole number from 1 to `max`, or `null`. */
function parseBoundedInt(value: string | undefined, max: number): number | null {
    if (!value || !DIGITS.test(value)) {
        return null;
    }
    const parsed = Number(value);
    return parsed >= 1 && parsed <= max ? parsed : null;
}
