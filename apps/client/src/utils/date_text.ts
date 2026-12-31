import { getDateTextSource } from "./formatters";

/** The first and the last day that a date field accepts when no limit is given. */
export const FIRST_DAY = "1000-01-01";
export const LAST_DAY = "9999-12-31";

const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

/** Marks a month name found in the text. Typed text with this character is not a date. */
const MONTH_MARK = "\u{E000}";
/** Mark AM and PM found in the text. Typed text with one of them is not a date. */
const PERIOD_MARKS = [ "\u{E001}", "\u{E002}" ];
const ANY_MARK = /[\u{E000}-\u{E002}]/u;
const BIDI_MARKS = /[\u{200E}\u{200F}\u{061C}]/gu;
const COMMAS = /[,\u{060C}]/gu;
/** A comma next to another separator: `12,,26`, `12/,26`. A period after a letter ends a name. */
const STACKED_COMMA = /[,\u{060C}]\s*[,\u{060C}./-]|[/-]\s*[,\u{060C}]|\d\.\s*[,\u{060C}]/u;
/** The form that `datetime-local` writes, the only one where `T` joins the time to the date. */
const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}t\d{2}:\d{2}$/;
/** A date with the marks of Chinese, Japanese or Korean: `2026年12月17日`, `2026년 12월 17일`. */
const CJK_DATE = /^(\d{4}) ?[年년] ?(\d{1,2}) ?[月월] ?(\d{1,2}) ?[日일]?$/u;
/**
 * A value: `YYYY-MM-DD`, or with a time, which can have seconds that the field drops, and `Z` or an
 * offset such as `+02:00`.
 */
const VALUE = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(:\d{2}(?:\.\d{1,3})?)?(?:(Z)|([+-]\d{2}):?(\d{2}))?)?$/;
/** The value of a time field: `HH:mm`, which can have seconds that the field drops. */
const TIME_VALUE = /^(\d{2}:\d{2})(?::\d{2}(?:\.\d{1,3})?)?$/;

/** The format built from each object that `getDateTextSource()` returns. */
const dateTextFormatCache = new WeakMap<DateTextSource, DateTextFormat>();

/** A part of a numeric date. */
export type DatePartType = "day" | "month" | "year";

/** What the parser knows about the formatting locale. Built by `createDateTextFormat()`. */
export interface DateTextFormat {
    /** The day, the month and the year in the order of the locale. */
    order: DatePartType[];
    /** Whether the locale writes the time before the date. */
    isTimeFirst: boolean;
    /** The character between the hours and the minutes. */
    timeSeparator: string;
    /** The hours, and the minutes after `:` or `timeSeparator`. */
    timePattern: RegExp;
    /** AM (0) or PM (1) for each name that the text can use. */
    dayPeriods: Map<string, number>;
    /** The month, from 0 for January, for each name that the text can use. */
    monthNames: Map<string, number>;
    periodPattern: RegExp | null;
    monthPattern: RegExp | null;
    dateWordPattern: RegExp | null;
}

/** What `Intl` formats in the formatting locale, from which `createDateTextFormat()` builds. */
export interface DateTextSource {
    /** The parts of a numeric date, as `formatToParts()` gives them. */
    dateParts: Intl.DateTimeFormatPart[];
    /** The parts of a numeric date with a time. */
    dateTimeParts: Intl.DateTimeFormatPart[];
    /** The names of AM and PM. */
    dayPeriodNames: string[];
    /** The names of each month from January, alone and inside a date. */
    monthNames: string[][];
    /** The words that long dates have between their parts, such as `de` in Spanish. */
    dateWords: string[];
}

/** A date read from text: `date` as `YYYY-MM-DD`, and `time` as `HH:mm` if the text has one. */
export interface DateReading {
    date: string;
    time: string | undefined;
}

/** Why text that is close to a date is not one. */
export interface DateTextProblem {
    problem: "two-digit-year";
}

/** A date and a time on the clock of the user, as a calendar shows them for a date field. */
export interface DateInputDraft {
    /** `YYYY-MM-DD`, or `undefined` while the field has no date. */
    date: string | undefined;
    /** `HH:mm`, or `undefined` without a time. */
    time: string | undefined;
}

/** The first and the last value that a field accepts, both included, in either form of a value. */
export interface DateValueLimits {
    min: string;
    max: string;
}

/** The first and the last time that can be picked, in minutes from midnight. */
export interface TimeLimits {
    min: number;
    max: number;
}

/** Every time of a day. */
export const WHOLE_DAY: TimeLimits = { min: 0, max: MINUTES_PER_DAY - 1 };

interface ReadOptions {
    hasTime: boolean;
    /** Reads a year of two digits, only to tell that the text needs four. */
    isTwoDigitYearAllowed?: boolean;
}

/**
 * Reads typed text as a date, and with `hasTime` as a date with an optional time. Returns the
 * reading, the problem of text that is close to a date, or `null`. Text that has two possible
 * readings is not a date.
 */
export function parseDateText(
    text: string, format: DateTextFormat, { hasTime = false }: { hasTime?: boolean } = {}
): DateReading | DateTextProblem | null {
    const reading = readText(text, format, { hasTime });
    if (reading) return reading;
    if (readText(text, format, { hasTime, isTwoDigitYearAllowed: true })) {
        return { problem: "two-digit-year" };
    }
    return null;
}

/**
 * Reads typed text as a time of the day, with AM or PM before or after it, and returns it as
 * `HH:mm`, or `null`. Without AM or PM, the hour is on the 24-hour clock.
 */
export function parseTimeText(text: string, format: DateTextFormat): string | null {
    if (ANY_MARK.test(text)) return null;
    const chunks = markPeriods(collapseSpaces(normalizeText(text)), format).split(" ");
    const periodIndex = chunks.findIndex((chunk) => PERIOD_MARKS.includes(chunk));
    let minutes: number | null = null;
    if (chunks.length === 1) {
        minutes = readTime(chunks[0], undefined, format);
    } else if (chunks.length === 2 && periodIndex >= 0) {
        const period = PERIOD_MARKS.indexOf(chunks[periodIndex]);
        minutes = readTime(chunks[1 - periodIndex], period, format);
    }
    return minutes === null ? null : formatTime(minutes);
}

/**
 * What the parser of typed dates needs from the formatting locale. The month names also come
 * from the UI language and from English.
 */
export function getDateTextFormat(): DateTextFormat {
    const source = getDateTextSource();
    let format = dateTextFormatCache.get(source);
    if (!format) {
        format = createDateTextFormat(source);
        dateTextFormatCache.set(source, format);
    }
    return format;
}

/** Builds what the parser needs from what `Intl` formats in the formatting locale. */
export function createDateTextFormat(source: DateTextSource): DateTextFormat {
    const order = source.dateParts.map((part) => part.type).filter(isDatePartType);
    const types = source.dateTimeParts.map((part) => part.type);
    const hourIndex = types.indexOf("hour");
    const timeSeparator = normalizeName(source.dateTimeParts[hourIndex + 1]?.value ?? "") || ":";
    const separators = [ ...new Set([ ":", timeSeparator ]) ].map(escapeRegExp).join("|");

    const dayPeriods = new Map([ [ "am", 0 ], [ "pm", 1 ], [ "a.m.", 0 ], [ "p.m.", 1 ] ]);
    for (const [ period, name ] of source.dayPeriodNames.entries()) {
        const normalized = normalizeName(name);
        if (normalized) dayPeriods.set(normalized, period);
    }

    // A name of digits alone, as the month of `2026年12月17日`, is a number.
    const monthNames = new Map<string, number>();
    const conflicts = new Set<string>();
    for (const [ month, names ] of source.monthNames.entries()) {
        for (const text of names) {
            const name = normalizeName(text).replace(/\.$/, "");
            if (!name || /^\d+$/.test(name)) continue;
            if (monthNames.has(name) && monthNames.get(name) !== month) conflicts.add(name);
            monthNames.set(name, month);
        }
    }
    for (const name of conflicts) monthNames.delete(name);

    return {
        order,
        isTimeFirst: hourIndex < types.indexOf("day"),
        timeSeparator,
        timePattern: new RegExp(`^(\\d{1,2})(?:(?:${separators})(\\d{2}))?$`),
        dayPeriods,
        monthNames,
        // A digit can touch AM or PM, as in `2:05pm` or `下午2:05`.
        periodPattern: createNamePattern(dayPeriods.keys(), "\\p{L}"),
        monthPattern: createNamePattern(monthNames.keys(), "[\\p{L}\\p{N}]"),
        dateWordPattern: createNamePattern(source.dateWords.map(normalizeName), "[\\p{L}\\p{N}]")
    };
}

/**
 * The date and the time of `value`, or neither when `value` is empty or not a value. Seconds are
 * dropped, and a value with `Z` or an offset is converted to the local zone.
 */
export function splitDateValue(value: string | null | undefined): DateInputDraft {
    const match = VALUE.exec(value ?? "");
    const date = match?.[1];
    const time: string | undefined = match?.[2];
    if (!date || !isDateValue(date) || (time !== undefined && !isTimeValue(time))) {
        return { date: undefined, time: undefined };
    }
    if (!match?.[4] && !match?.[5]) return { date, time };

    const timestamp = getDateValueTimestamp(value);
    if (timestamp === undefined) return { date: undefined, time: undefined };
    const local = new Date(timestamp);
    return {
        date: toDateValue(local.getFullYear(), local.getMonth() + 1, local.getDate()) ?? undefined,
        time: formatTime(local.getHours() * MINUTES_PER_HOUR + local.getMinutes())
    };
}

/**
 * The moment of `value` in milliseconds, or `undefined` when it is empty or not a value. A value
 * without `Z` or an offset is in the local zone, and one without a time is the start of its day.
 */
export function getDateValueTimestamp(value: string | null | undefined): number | undefined {
    const [ , date, time = "00:00", seconds = "", utc = "", hours, minutes ] = VALUE.exec(value ?? "") ?? [];
    if (!date || !isDateValue(date)) return undefined;
    const offset = hours ? `${hours}:${minutes}` : utc;
    const timestamp = Date.parse(`${date}T${time}${seconds}${offset}`);
    return Number.isNaN(timestamp) ? undefined : timestamp;
}

/** The value of `draft`, or `undefined` without a date. */
export function joinDateValue({ date, time }: DateInputDraft): string | undefined {
    if (!date) return undefined;
    return time ? `${date}T${time}` : date;
}

/** `draft` with `time`. A time picked without a date gets today. */
export function withTime(
    { date }: Partial<DateInputDraft>, time: string | undefined
): DateInputDraft {
    return { date: date ?? (time ? getToday() : undefined), time };
}

/** Whether `date` is a day that exists, as `YYYY-MM-DD` in the years 1000 to 9999. */
export function isDateValue(date: string) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    return !!match && toDateValue(Number(match[1]), Number(match[2]), Number(match[3])) !== null;
}

/** Whether `time` is a time of the day as `HH:mm`. */
export function isTimeValue(time: string) {
    const match = /^(\d{2}):(\d{2})$/.exec(time);
    return !!match && Number(match[1]) < 24 && Number(match[2]) < MINUTES_PER_HOUR;
}

/**
 * The time of `value`, the value of a time field, as `HH:mm`, or `undefined` when `value` is empty
 * or not a time. Seconds are dropped.
 */
export function readTimeValue(value: string | null | undefined) {
    const time = TIME_VALUE.exec(value ?? "")?.[1];
    return time && isTimeValue(time) ? time : undefined;
}

/**
 * The limits of `minTime` and `maxTime`, two values of a time field, in minutes from midnight. A
 * limit that is missing or not a time takes in the whole day.
 */
export function getTimeValueLimits(minTime?: string, maxTime?: string): TimeLimits {
    const min = readTimeValue(minTime);
    const max = readTimeValue(maxTime);
    return {
        min: min ? parseTime(min) : WHOLE_DAY.min,
        max: max ? parseTime(max) : WHOLE_DAY.max
    };
}

/** Today on the clock of the user, as `YYYY-MM-DD`. */
export function getToday() {
    const now = new Date();
    return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * The limits of `minDate` and `maxDate`. A limit that is missing or not a value counts as
 * 1000-01-01 or 9999-12-31.
 */
export function getDateValueLimits(minDate?: string, maxDate?: string): DateValueLimits {
    return {
        min: joinDateValue(splitDateValue(minDate)) ?? FIRST_DAY,
        max: joinDateValue(splitDateValue(maxDate)) ?? LAST_DAY
    };
}

/**
 * `limits` narrowed by `other`, such as the other end of a range: the later of the two minimums
 * and the earlier of the two maximums. A limit without a time takes in its whole day, and one
 * that is not a value is ignored.
 */
export function narrowLimits(
    limits: DateValueLimits, other: { min?: string | null; max?: string | null }
): DateValueLimits {
    const min = joinDateValue(splitDateValue(other.min));
    const max = joinDateValue(splitDateValue(other.max));
    return {
        min: min && toLimitKey(min, "00:00") > toLimitKey(limits.min, "00:00") ? min : limits.min,
        max: max && toLimitKey(max, "23:59") < toLimitKey(limits.max, "23:59") ? max : limits.max
    };
}

/**
 * Which limit `date` and `time` pass: `before_min`, `after_max`, or `undefined` when they are
 * inside. A limit with a time applies only to a value with a time.
 */
export function getLimitProblem(
    date: string, time: string | undefined, limits: DateValueLimits
): "before_min" | "after_max" | undefined {
    const min = splitDateValue(limits.min);
    const max = splitDateValue(limits.max);
    if (min.date && (date < min.date || (date === min.date && isTimeBefore(time, min.time)))) {
        return "before_min";
    }
    if (max.date && (date > max.date || (date === max.date && isTimeBefore(max.time, time)))) {
        return "after_max";
    }
    return undefined;
}

/**
 * The times that `limits` allow on `date`, or `null` when they allow no time of that day. A limit
 * without a time takes in its whole day.
 */
export function getTimeLimitsOfDay(date: string, limits: DateValueLimits): TimeLimits | null {
    const min = splitDateValue(limits.min);
    const max = splitDateValue(limits.max);
    if (!min.date || !max.date || date < min.date || date > max.date) return null;
    const first = date === min.date && min.time ? parseTime(min.time) : WHOLE_DAY.min;
    const last = date === max.date && max.time ? parseTime(max.time) : WHOLE_DAY.max;
    return first <= last ? { min: first, max: last } : null;
}

/**
 * `time` on `date`, or the nearest minute that `limits` allow on that day. A day that the limits
 * leave out keeps `time`.
 */
export function limitTime(date: string, time: string, limits: DateValueLimits) {
    const dayLimits = getTimeLimitsOfDay(date, limits);
    return dayLimits ? formatTime(clampTime(parseTime(time), dayLimits)) : time;
}

/** `time` in minutes from midnight, or midnight when it is missing or not a valid `HH:mm`. */
export function parseTime(time: string | undefined) {
    if (!time || !isTimeValue(time)) return 0;
    return Number(time.slice(0, 2)) * MINUTES_PER_HOUR + Number(time.slice(3));
}

/** `time`, in minutes from midnight, as `HH:mm`. */
export function formatTime(time: number) {
    return `${pad(Math.floor(time / MINUTES_PER_HOUR))}:${pad(time % MINUTES_PER_HOUR)}`;
}

/** `time`, or the time within `limits` nearest to it. */
export function clampTime(time: number, { min, max }: TimeLimits) {
    return Math.min(Math.max(time, min), max);
}

function readText(rawText: string, format: DateTextFormat, options: ReadOptions) {
    if (ANY_MARK.test(rawText)) return null;
    const normalized = normalizeText(rawText);
    if (STACKED_COMMA.test(normalized)) return null;
    const text = collapseSpaces(normalized);
    if (!text) return null;
    if (!options.hasTime) {
        const date = readDate(text, format, options);
        return date ? { date, time: undefined } : null;
    }
    return readDateTime(text, format, options);
}

/** Reads a date and a time at either end of it, or a date alone. */
function readDateTime(
    text: string, format: DateTextFormat, options: ReadOptions
): DateReading | null {
    const isIsoForm = ISO_DATE_TIME.test(text);
    const marked = markPeriods(isIsoForm ? text.replace("t", " ") : text, format);
    const chunks = marked.split(" ");
    const periodIndex = chunks.findIndex((chunk) => PERIOD_MARKS.includes(chunk));
    const readings = new Map<string, DateReading>();

    function tryTime(timeIndex: number, periodIndex?: number) {
        const period = periodIndex === undefined
            ? undefined
            : PERIOD_MARKS.indexOf(chunks[periodIndex]);
        const minutes = readTime(chunks[timeIndex], period, format);
        if (minutes === null) return;
        const used = [ timeIndex, periodIndex ?? timeIndex ].sort((a, b) => a - b);
        const isAtStart = used[0] === 0;
        const isAtEnd = used[1] === chunks.length - 1;
        if (!isAtStart && !isAtEnd) return;
        const rest = chunks.filter((_, index) => index < used[0] || index > used[1]);
        const date = readDate(rest.join(" "), format, options);
        if (date) readings.set(`${date} ${minutes}`, { date, time: formatTime(minutes) });
    }

    if (periodIndex >= 0) {
        tryTime(periodIndex - 1, periodIndex);
        tryTime(periodIndex + 1, periodIndex);
    } else {
        const colonIndex = chunks.findIndex((chunk) => chunk.includes(":"));
        if (colonIndex >= 0) {
            tryTime(colonIndex);
        } else {
            // No time, or a time with the separator of the locale, as `14.05` in Danish.
            const date = readDate(marked, format, options);
            if (date) readings.set(date, { date, time: undefined });
            if (format.timeSeparator !== ":" && chunks.length > 1) {
                // The end where the locale writes the time first, then the other end.
                const last = chunks.length - 1;
                const ends = format.isTimeFirst ? [ 0, last ] : [ last, 0 ];
                tryTime(ends[0]);
                if (!readings.size) tryTime(ends[1]);
            }
        }
    }

    return readings.size === 1 ? [ ...readings.values() ][0] : null;
}

/**
 * `text` with each whole name of AM or PM replaced by its mark, as a part of its own, so `p. m.`
 * in Spanish stays one name.
 */
function markPeriods(text: string, format: DateTextFormat) {
    if (!format.periodPattern) return text;
    return collapseSpaces(text.replace(format.periodPattern,
        (name) => ` ${PERIOD_MARKS[format.dayPeriods.get(name) ?? 0]} `));
}

/**
 * Minutes from midnight of `chunk`, a time, with AM (0) or PM (1) beside it if `period` is set.
 * Without AM or PM, the hour is on the 24-hour clock.
 */
function readTime(chunk: string | undefined, period: number | undefined, format: DateTextFormat) {
    const match = chunk === undefined ? null : format.timePattern.exec(chunk);
    if (!match || (match[2] === undefined && period === undefined)) return null;
    let hour = Number(match[1]);
    const minute = Number(match[2] ?? 0);
    if (minute >= MINUTES_PER_HOUR) return null;
    if (period !== undefined) {
        if (hour < 1 || hour > 12) return null;
        hour = hour % 12 + 12 * period;
    } else if (hour > 23) {
        return null;
    }
    return hour * MINUTES_PER_HOUR + minute;
}

/** The date of `text` as `YYYY-MM-DD`, or `null`. */
function readDate(text: string, format: DateTextFormat, options: ReadOptions) {
    const cjk = CJK_DATE.exec(text);
    if (cjk) return toDateValue(Number(cjk[1]), Number(cjk[2]), Number(cjk[3]));

    // A month name is found whole before the text is split, so a name of two words is one part.
    const names = format.monthPattern ? [ ...text.matchAll(format.monthPattern) ] : [];
    if (names.length > 1) return null;
    let month: number | undefined;
    let withMark = text;
    if (names.length) {
        const [ name ] = names;
        month = (format.monthNames.get(name[0]) ?? 0) + 1;
        const end = name.index + name[0].length;
        withMark = `${text.slice(0, name.index)}${MONTH_MARK}${text.slice(end)}`;
    }
    if (format.dateWordPattern) {
        withMark = collapseSpaces(withMark.replace(format.dateWordPattern, " "));
    }
    const parts = splitDateParts(withMark);
    if (!parts) return null;
    return month === undefined
        ? readNumericDate(parts, format, options)
        : readNamedDate(parts, month);
}

/** A month name, a day and a year of four digits, in any order. */
function readNamedDate(parts: string[], month: number) {
    const numbers = parts.filter((part) => part !== MONTH_MARK);
    if (parts.length !== 3 || numbers.length !== 2 || !numbers.every(isNumber)) return null;
    const year = numbers.find((part) => part.length === 4);
    const day = numbers.find((part) => part.length <= 2);
    if (!year || !day) return null;
    return toDateValue(Number(year), month, Number(day));
}

/** Three numbers, one of them a year of four digits at the start or at the end. */
function readNumericDate(parts: string[], format: DateTextFormat, options: ReadOptions) {
    if (parts.length !== 3 || !parts.every(isNumber)) return null;
    const lengths = parts.map((part) => part.length);
    const [ first, second, third ] = parts.map(Number);
    if (lengths[0] === 4 && lengths[1] <= 2 && lengths[2] <= 2) {
        return toDateValue(first, second, third);
    }
    if (lengths[2] === 4 && lengths[0] <= 2 && lengths[1] <= 2) {
        return readDayAndMonth(third, first, second, format);
    }
    if (options.isTwoDigitYearAllowed && lengths.every((length) => length <= 2)) {
        // Only in the order of the locale, and in the century that two digits most likely name.
        const numbers = [ first, second, third ];
        const [ year, month, day ] = [ "year", "month", "day" ]
            .map((type) => format.order.indexOf(type as DatePartType));
        if (lengths[year] !== 2) return null;
        return toDateValue(2000 + numbers[year], numbers[month], numbers[day]);
    }
    return null;
}

/**
 * The day and the month of `first` and `second` in the order of the locale, or in the other order
 * if only that one is a real date. In a locale that writes the year first, the form is foreign,
 * so only one of the two orders can be a real date.
 */
function readDayAndMonth(year: number, first: number, second: number, format: DateTextFormat) {
    const isDayFirst = format.order.indexOf("day") < format.order.indexOf("month");
    const [ day, month ] = isDayFirst ? [ first, second ] : [ second, first ];
    if (format.order[0] === "year") {
        const readings = new Set([ toDateValue(year, month, day), toDateValue(year, day, month) ]);
        readings.delete(null);
        return readings.size === 1 ? [ ...readings ][0] : null;
    }
    return toDateValue(year, month, day) ?? toDateValue(year, day, month);
}

/** The parts of a date, or `null` when two separators are in a row, as in `12//26`. */
function splitDateParts(text: string) {
    const pieces = text.split(/( ?[./-] ?| )/);
    // A period can follow the last part, as in Korean.
    if (pieces.length > 2 && pieces.at(-1) === "" && pieces.at(-2)?.trim() === ".") {
        pieces.splice(-2);
    }
    const parts = pieces.filter((_, index) => index % 2 === 0);
    return parts.every(Boolean) ? parts : null;
}

/** `YYYY-MM-DD` of a day that exists in the years 1000 to 9999, checked in UTC, or `null`. */
function toDateValue(year: number, month: number, day: number) {
    if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1) return null;
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return `${year}-${pad(month)}-${pad(day)}`;
}

/** `limit` as text that compares in order, with `missingTime` for a limit without a time. */
function toLimitKey(limit: string, missingTime: string) {
    const { date, time } = splitDateValue(limit);
    return `${date}T${time ?? missingTime}`;
}

/** Whether `time` comes before `other`. A missing time is never before or after another. */
function isTimeBefore(time: string | undefined, other: string | undefined) {
    return !!time && !!other && time < other;
}

/** Text in NFKC, without direction marks, with ASCII digits, in lowercase. */
function normalizeText(text: string) {
    return toAsciiDigits(text.normalize("NFKC").replace(BIDI_MARKS, "")).toLowerCase();
}

/** A name as the parser compares it with text. */
function normalizeName(text: string) {
    return collapseSpaces(normalizeText(text));
}

/** Commas and runs of white space as one space. */
function collapseSpaces(text: string) {
    return text.replace(COMMAS, " ").replace(/\s+/g, " ").trim();
}

/**
 * Replaces every decimal digit of Unicode with its ASCII digit. Each run of decimal digits in
 * Unicode is a multiple of ten long, so a digit's value is its distance from the start of its run.
 */
function toAsciiDigits(text: string) {
    return text.replace(/\p{Nd}/gu, (digit) => {
        const codePoint = digit.codePointAt(0) ?? 0;
        if (codePoint < 0x80) return digit;
        let start = codePoint;
        while (/\p{Nd}/u.test(String.fromCodePoint(start - 1))) start--;
        return String((codePoint - start) % 10);
    });
}

/** Finds any of `names` whole: not next to a character that `boundary` matches. */
function createNamePattern(names: Iterable<string>, boundary: string) {
    const alternatives = [ ...new Set(names) ]
        .filter(Boolean)
        .sort((a, b) => b.length - a.length)
        .map(escapeRegExp);
    if (!alternatives.length) return null;
    return new RegExp(`(?<!${boundary})(?:${alternatives.join("|")})(?!${boundary})`, "gu");
}

function escapeRegExp(text: string) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isDatePartType(type: string): type is DatePartType {
    return type === "day" || type === "month" || type === "year";
}

function isNumber(text: string) {
    return /^\d+$/.test(text);
}

function pad(value: number, length = 2) {
    return String(value).padStart(length, "0");
}
