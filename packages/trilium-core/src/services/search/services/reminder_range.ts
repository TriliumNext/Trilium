/**
 * @module
 *
 * The operand of `note.reminder`: a date, a time, a month, a year or a relative date, or a range of
 * two joined by an arrow, read as two local times of the wall clock. Also the reading of the tokens
 * that the parser needs for it: the operand joined back from its tokens, and whether a query
 * compares the property anywhere.
 */

import {
    getDateParts,
    getDayNumber,
    getDaysInMonth,
    MINUTES_PER_DAY,
    parseExistingDate,
    parseLocalTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import {
    readSearchPath,
    SEARCH_OPERATORS,
    type SearchPathEnd
} from "@triliumnext/commons/src/lib/search_syntax.js";

import type { TokenData, TokenStructure } from "./types.js";

/** Two local times, both inclusive, in minutes. */
export interface ReminderRange {
    from: number;
    to: number;
}

export type ReminderRangeFault = "unreadable" | "end-before-start";

/** The clock of the process that runs the search, read once per query. */
export interface ProcessClock {
    nowMs: number;
    /** The local time of an instant on this clock, in minutes since 1970. */
    toLocalMinutes(instantMs: number): number;
}

/** A side as written: a period of local minutes, or a time of day alone. */
type Side = ReminderRange | { timeOfDay: number };

const ARROW = /->|→/;
const KEYWORD = /^(NOW|TODAY|MONTH|YEAR)(?:\s*([+-])\s*(\d{1,9}))?$/;
const DATE_AND_TIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;
const YEAR = /^\d{4}$/;
/** The first and the last day that a side can name: those of the years 0000 to 9999. */
const FIRST_DAY = getDayNumber(0, 1, 1);
const LAST_DAY = getDayNumber(9999, 12, 31);
/** The words that end the operand of a comparison, as `getExpression()` reads a clause. */
const OPERAND_END = new Set([ "and", "or", "not", "orderby", "limit", "note" ]);
const OPERATORS: ReadonlySet<string> = new Set(SEARCH_OPERATORS);
/** The top level's sort keys and limit, which `parseOrderByAndLimit()` reads. */
const SORT_START = new Set([ "orderby", "limit" ]);
/** The keywords that `resolveConstantOperand()` reads with an offset. */
const DATE_KEYWORDS = new Set([ "now", "today", "month", "year" ]);
/** The properties whose value `parseNoteProperty()` takes as written, without an offset. */
const TEXT_PROPERTIES = new Set([ "content", "rawcontent", "text" ]);

/**
 * Reads the operand of `note.reminder`: one side, or two joined by `->` or `→`. A time alone is
 * today, and as the end it is on the date of the start, or on the day after when it comes before
 * the start. "Today" and "now" are those of `clock`.
 */
export function parseReminderRange(
    text: string, clock: ProcessClock
): { range: ReminderRange } | { fault: ReminderRangeFault } {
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

/**
 * The operand that starts at `from`, joined back from its tokens: those whose indices touch go
 * together, the others with one space. It ends before a keyword, `note`, an attribute or a group,
 * and at the end of the level. `last` is the index of its last token, `from - 1` for none.
 */
export function joinOperandTokens(tokens: TokenStructure, from: number) {
    let text = "";
    let last = from - 1;
    let previous: TokenData | null = null;

    for (let index = from; index < tokens.length; index++) {
        const token = tokens[index];
        if (Array.isArray(token) || endsOperand(token)) {
            break;
        }
        const touches = previous !== null && !previous.inQuotes && !token.inQuotes
            && previous.endIndex !== undefined && token.startIndex === previous.endIndex + 1;
        text += (previous === null || touches ? "" : " ") + token.token;
        previous = token;
        last = index;
    }
    return { text: text.toUpperCase(), last };
}

/**
 * Whether the tokens of a query's expression part hold a comparison of `reminder`, read as
 * `getExpression()` reads clauses: a path or a label takes its segments, its operator and its
 * value with it, and the top level's sort keys hold no clause.
 */
export function usesReminderProperty(tokens: TokenData[]) {
    let depth = 0;
    // The last token of the clause being read, whose tokens start no clause.
    let clauseEnd = -1;
    for (const [ index, { token } ] of tokens.entries()) {
        // As `handleParens()`: a `(` opens a group, and a `)` closes one only while one is open.
        if (token === "(") {
            depth++;
        } else if (token === ")" && depth > 0) {
            depth--;
        }
        if (index <= clauseEnd) {
            continue;
        }
        if (depth === 0 && SORT_START.has(token)) {
            return false;
        }
        if (isPathStart(token)) {
            const segments = readPath(tokens, index);
            const end = readSearchPath(segments);
            if (isReminderPath(end)) {
                return true;
            }
            const pathEnd = index + 2 * (segments.length - 1);
            const takesOffset = end.kind === "label" || !TEXT_PROPERTIES.has(end.name);
            // A relation takes no operator, so one after it starts no value.
            clauseEnd = end.kind === "relation"
                ? pathEnd
                : readValueEnd(tokens, pathEnd, takesOffset);
        } else if (token.startsWith("#") && token.length > 1) {
            clauseEnd = readValueEnd(tokens, index, true);
        }
    }
    return false;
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

    const day = parseExistingDate(text);
    if (day !== null) {
        return getDays(day, day);
    }
    const month = MONTH.exec(text);
    if (month) {
        return getMonth(Number(month[1]), Number(month[2]));
    }
    if (YEAR.test(text)) {
        return getYear(Number(text));
    }
    const time = parseLocalTime(text);
    return time === null ? null : { timeOfDay: time };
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
function toPeriod(side: Side, today: number): ReminderRange {
    if ("timeOfDay" in side) {
        const time = today * MINUTES_PER_DAY + side.timeOfDay;
        return { from: time, to: time };
    }
    return side;
}

function endsOperand({ token, inQuotes }: TokenData) {
    return !inQuotes
        && (OPERAND_END.has(token) || token.startsWith("#") || token.startsWith("~"));
}

/** The segments of the path that starts at `from`, as the lexer split them. */
function readPath(tokens: TokenData[], from: number) {
    const segments = [ tokens[from].token ];
    for (let at = from + 1; tokens[at]?.token === "." && tokens[at + 1] !== undefined; at += 2) {
        segments.push(tokens[at + 1].token);
    }
    return segments;
}

/**
 * The last token of the comparison whose left side ends at `last`: its operator and its value,
 * with the offset of a date keyword as `resolveConstantOperand()` reads it, or `last` without an
 * operator. An offset that starts a path is left to be read as a clause.
 */
function readValueEnd(tokens: TokenData[], last: number, takesOffset: boolean) {
    const value = tokens[last + 2];
    if (!value || !OPERATORS.has(tokens[last + 1].token)) {
        return last;
    }
    const sign = tokens[last + 3]?.token;
    const offset = tokens[last + 4];
    const hasOffset = takesOffset && !value.inQuotes && DATE_KEYWORDS.has(value.token)
        && (sign === "+" || sign === "-") && offset !== undefined && !isPathStart(offset.token);
    return hasOffset ? last + 4 : last + 2;
}

function isPathStart(token: string) {
    return token === "note" || token.startsWith("~");
}

function isReminderPath(end: SearchPathEnd) {
    // `reminder→...` is the arrow written in place of the operator.
    return end.kind === "property" && (end.name === "reminder" || end.name.startsWith("reminder→"));
}
