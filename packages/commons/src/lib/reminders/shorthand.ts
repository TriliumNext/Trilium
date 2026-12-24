/**
 * @module
 *
 * The shorthand of a reminder (design 5.3), the value of `#reminder`:
 * `<start> [-> <end>] [<item> ...] [| <description>]`. A token is known by its shape. The parser
 * reads the value in one pass, splits it at spaces by index, and never throws: it gives the
 * reminder with the position of each token, or a fault with its position. The builder writes a
 * value from the fields of a reminder.
 *
 * Every class of reminders has this shorthand, in the label that is its name. An item of a
 * parameter that the class lacks is an unknown word, and a class without an end takes no arrow.
 */

import { NOTIFICATION_ATTENTION_LEVELS, type NotificationAttentionLevel } from "../notifications.js";
import {
    DEFAULT_REMINDER_CLASS,
    REMINDER_CLASSES,
    type ReminderClass,
    type ReminderParameter
} from "./classes.js";
import {
    formatReminderDuration,
    parseReminderDuration,
    parseReminderNotice,
    type ReminderDuration,
    type ReminderNotice
} from "./durations.js";
import { checkEventDates, type EventDates } from "./event_dates.js";
import { parseExistingDate, parseLocalTime } from "./local_time.js";
import { parseSimpleRule, type SimpleRule, withCountedStart } from "./recurrence_rules.js";

/** The longest value of a shorthand, in characters. */
export const SHORTHAND_MAX_LENGTH = 1000;

/** The priority of a reminder: the attention level of its notifications. */
export type ReminderPriority = NotificationAttentionLevel;

export type ShorthandTokenKind =
    | "start-date" | "start-time" | "arrow" | "end-date" | "end-time"
    | "rule" | "property" | "flag";

export interface ShorthandToken {
    /** `start-date` covers the time too when a `T` joins them. */
    kind: ShorthandTokenKind;
    /** The index of the first character, and the index after the last. */
    from: number;
    to: number;
}

export interface ShorthandReminder {
    /** The dates as written. A start joined by a `T` is split into its date and its time. */
    dates: EventDates;
    /** The rule line as written, or `null`. */
    recurrence: string | null;
    rule: SimpleRule | null;
    /** A lead time of zero without the item. */
    notifyBeforeStart: ReminderNotice;
    /** `off` without the item. */
    notifyBeforeEnd: ReminderNotice;
    /** `medium` without the item. */
    priority: ReminderPriority;
    snooze: ReminderDuration | null;
    anchorId: string | null;
    asksForReschedule: boolean;
    tracksOngoingProgress: boolean;
    /** Everything after the first bar, trimmed, or `null`. */
    description: string | null;
    tokens: ShorthandToken[];
}

/**
 * Why a value is no reminder. `unsupported-rule` is a rule that is not supported yet; every other
 * fault means that the value could not be read.
 */
export type ShorthandFault =
    | "too-long" | "no-start" | "invalid-date" | "invalid-time" | "invalid-end"
    | "end-before-start" | "misplaced" | "duplicate" | "invalid-duration" | "invalid-anchor"
    | "invalid-priority" | "unsupported-rule";

export interface ShorthandFaultResult {
    fault: ShorthandFault;
    /** The index of the token at fault. */
    position: number;
}

export type ShorthandResult = { reminder: ShorthandReminder } | ShorthandFaultResult;

/** The fields that `formatReminderShorthand()` writes. */
export type ShorthandFields = Pick<ShorthandReminder, "dates" | "recurrence" | "notifyBeforeStart"
    | "notifyBeforeEnd" | "priority" | "snooze" | "asksForReschedule" | "tracksOngoingProgress"
    | "description"> & Partial<Pick<ShorthandReminder, "anchorId">>;

/** A token of the value: its text and where it lies. */
interface Span {
    text: string;
    from: number;
    to: number;
}

const ARROWS = new Set([ "->", "→" ]);
const DATE_TOKENS = new Set<ShorthandTokenKind>([
    "start-date", "start-time", "arrow", "end-date", "end-time"
]);
const RULE_NAMES = new Set([ "RRULE", "EXDATE", "RDATE", "EXRULE" ]);

/** What an item sets: a parameter of the class, or the anchor, which every class has. */
type ItemName = ReminderParameter | "anchorId";

/** The parameters that an item writes as `<name>=<value>`, and as a bare word. */
const PROPERTIES: readonly ReminderParameter[] = [
    "notifyBeforeStart", "notifyBeforeEnd", "priority", "snooze"
];
const FLAGS: readonly ReminderParameter[] = [
    "notifyBeforeStart", "notifyBeforeEnd", "askForReschedule", "trackOngoingProgress"
];
/** The items of each class by their names in lower case, the old names of a property included. */
const CLASS_ITEMS = new Map(REMINDER_CLASSES.map((reminderClass) => [
    reminderClass.name, {
        properties: new Map<string, ItemName>([
            [ "anchorid", "anchorId" ],
            ...listItems(reminderClass, PROPERTIES),
            ...PROPERTIES.flatMap((name) => (reminderClass.aliases[name] ?? [])
                .map((alias): [ string, ItemName ] => [ alias.toLowerCase(), name ]))
        ]),
        flags: new Map<string, ItemName>(listItems(reminderClass, FLAGS))
    }
]));

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_SHAPE = /^\d{1,2}:\d{2}$/;
const JOINED_SHAPE = /^\d{4}-\d{2}-\d{2}T\d{1,2}:\d{2}$/;
const ANCHOR_ID = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * What a value of `#reminder`, or of the flag of another class, defines (design 5.1): an empty
 * value the longhand, `off` in any case the opt-out of the longhand, and anything else a shorthand.
 */
export function getReminderMode(value: string): "longhand" | "off" | "shorthand" {
    const text = value.trim();
    if (text === "") {
        return "longhand";
    }
    return text.toLowerCase() === "off" ? "off" : "shorthand";
}

/** Reads a shorthand value of a class. */
export function parseReminderShorthand(
    value: string, reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): ShorthandResult {
    if (value.length > SHORTHAND_MAX_LENGTH) {
        return fault("too-long", SHORTHAND_MAX_LENGTH);
    }

    const bar = value.indexOf("|");
    const scheduleEnd = bar < 0 ? value.length : bar;
    const spans = splitAtSpaces(value, scheduleEnd);
    const tokens: ShorthandToken[] = [];
    const dates: EventDates = { startDate: "", endDate: null, startTime: null, endTime: null };
    const reminder: ShorthandReminder = {
        dates,
        recurrence: null,
        rule: null,
        notifyBeforeStart: { days: 0, minutes: 0 },
        notifyBeforeEnd: "off",
        priority: "medium",
        snooze: null,
        anchorId: null,
        asksForReschedule: false,
        tracksOngoingProgress: false,
        description: bar < 0 ? null : value.substring(bar + 1).trim() || null,
        tokens
    };
    // The start: a date and a time, apart or joined by a `T`.
    const start = peek(spans, 0);
    if (!start || !(DATE_SHAPE.test(start.text) || JOINED_SHAPE.test(start.text))) {
        return fault("no-start", start ? start.from : 0);
    }
    tokens.push({ kind: "start-date", from: start.from, to: start.to });
    dates.startDate = start.text.substring(0, 10);
    dates.startTime = start.text.length > 10 ? start.text.substring(11) : null;
    let index = 1;

    const startTime = peek(spans, index);
    if (!dates.startTime && startTime && TIME_SHAPE.test(startTime.text)) {
        tokens.push({ kind: "start-time", from: startTime.from, to: startTime.to });
        dates.startTime = startTime.text;
        index++;
    }

    // The end: a date, a time, or both, after an arrow.
    const arrow = peek(spans, index);
    let endFrom = scheduleEnd;
    if (arrow && ARROWS.has(arrow.text)) {
        if (reminderClass.dates.endDate === null) {
            return fault("misplaced", arrow.from);
        }
        tokens.push({ kind: "arrow", from: arrow.from, to: arrow.to });
        const next = readEnd(spans, index + 1, scheduleEnd, reminder);
        if (typeof next !== "number") {
            return next;
        }
        endFrom = spans[index + 1].from;
        index = next;
    }

    // The dates are read once; `locateDateFault()` runs only for a fault.
    if ("fault" in checkEventDates(dates)) {
        return locateDateFault(value, tokens, endFrom);
    }

    // The items, in any order.
    const names = new Set<ItemName>();
    for (const span of spans.slice(index)) {
        const itemFault = readItem(span, reminder, reminderClass, names);
        if (itemFault) {
            return fault(itemFault, span.from);
        }
    }
    return { reminder };
}

/**
 * Writes a shorthand value from its fields, in one order and with one space between its parts:
 * the start, the end after an arrow, the rule, `notifyBeforeStart=`, `notifyBeforeEnd=`,
 * `priority=`, `snooze=`, `anchorId=`, the two flags and the description after a bar. A default
 * writes no item, and neither does a part that the class lacks. The fields are written as given,
 * so the caller checks them first.
 */
export function formatReminderShorthand(
    fields: ShorthandFields, reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): string {
    const { dates, notifyBeforeStart, notifyBeforeEnd, priority, snooze } = fields;
    const { labels } = reminderClass;
    const parts = [ dates.startDate ];
    if (dates.startTime) {
        parts.push(dates.startTime);
    }
    const end = reminderClass.dates.endDate === null ? "" : formatReminderEnd(dates);
    if (end) {
        parts.push("->", end);
    }
    if (fields.recurrence) {
        parts.push(fields.recurrence);
    }
    if (notifyBeforeStart === "off" || !isZero(notifyBeforeStart)) {
        parts.push(`notifyBeforeStart=${formatNotice(notifyBeforeStart)}`);
    }
    if (labels.notifyBeforeEnd && notifyBeforeEnd !== "off") {
        parts.push(`notifyBeforeEnd=${formatNotice(notifyBeforeEnd)}`);
    }
    if (priority !== "medium") {
        parts.push(`priority=${priority}`);
    }
    if (snooze) {
        parts.push(`snooze=${formatReminderDuration(snooze)}`);
    }
    if (fields.anchorId) {
        parts.push(`anchorId=${fields.anchorId}`);
    }
    if (fields.asksForReschedule) {
        parts.push("askForReschedule");
    }
    if (labels.trackOngoingProgress && fields.tracksOngoingProgress) {
        parts.push("trackOngoingProgress");
    }
    if (fields.description) {
        parts.push("|", fields.description);
    }
    return parts.join(" ");
}

/** Reads the rule of a class of reminders, whose start can count whatever the rule says. */
export function parseReminderRule(
    text: string, reminderClass: ReminderClass = DEFAULT_REMINDER_CLASS
): SimpleRule | null {
    const rule = parseSimpleRule(text);
    return rule && reminderClass.countsStart ? withCountedStart(rule) : rule;
}

/** Reads a priority: `low`, `medium` or `high`, in any case and trimmed. `null` for other text. */
export function parseReminderPriority(text: string): ReminderPriority | null {
    const value = text.trim().toLowerCase();
    return NOTIFICATION_ATTENTION_LEVELS.find((level) => level === value) ?? null;
}

/**
 * Reads a start alone, as a new date of a reminder takes it: a date, with a time after a space or
 * a `T`. Returns `null` for any other text. The hour of the time is written with two digits.
 */
export function parseReminderStart(
    text: string
): Pick<EventDates, "startDate" | "startTime"> | null {
    const result = text.includes("|") ? null : parseReminderShorthand(text.trim());
    if (!result || "fault" in result) {
        return null;
    }
    const { dates, tokens } = result.reminder;
    if (tokens.some(({ kind }) => kind !== "start-date" && kind !== "start-time")) {
        return null;
    }
    return { startDate: dates.startDate, startTime: padHour(dates.startTime) };
}

/**
 * Reads new dates of a reminder: a start as `parseReminderStart()` reads it, and an end as a
 * shorthand writes it after its arrow, or `null` for no end. Returns `null` for any other text,
 * and for an end before the start. The hour of each time is written with two digits.
 */
export function parseReminderDates(start: string, end: string | null): EventDates | null {
    const parsedStart = parseReminderStart(start);
    if (!parsedStart || end === null) {
        return parsedStart && { ...parsedStart, endDate: null, endTime: null };
    }
    const result = end.includes("|")
        ? null
        : parseReminderShorthand(`${start.trim()} -> ${end.trim()}`);
    if (!result || "fault" in result
        || result.reminder.tokens.some(({ kind }) => !DATE_TOKENS.has(kind))) {
        return null;
    }
    const { endDate, endTime } = result.reminder.dates;
    return { ...parsedStart, endDate, endTime: padHour(endTime) };
}

/** The end of `dates` as a shorthand writes it after its arrow; empty without an end. */
export function formatReminderEnd({ endDate, endTime }: Pick<EventDates, "endDate" | "endTime">) {
    return [ endDate, endTime ].filter((part) => part).join(" ");
}

/**
 * Writes new dates into a shorthand value: its start tokens get the start of `dates`, and its end
 * tokens get the end, after a new arrow where the value has no end. Every other character stays
 * as it was. A start joined by a `T` stays joined. An end that `dates` lacks goes with its arrow.
 */
export function replaceShorthandDates(
    value: string, reminder: ShorthandReminder, dates: EventDates
): string {
    const [ start, second ] = reminder.tokens;
    const startTo = (second?.kind === "start-time" ? second : start).to;
    const separator = value.substring(start.from, start.to).includes("T") ? "T" : " ";
    const startText = dates.startTime
        ? `${dates.startDate}${separator}${dates.startTime}`
        : dates.startDate;
    const end = reminder.tokens.filter((token) =>
        token.kind === "end-date" || token.kind === "end-time");
    const endText = formatReminderEnd(dates);

    let result = value;
    if (end.length > 0) {
        const endTo = end[end.length - 1].to;
        result = endText
            ? replaceRange(result, end[0].from, endTo, endText)
            : replaceRange(result, startTo, endTo, "");
    } else if (endText) {
        result = replaceRange(result, startTo, startTo, ` -> ${endText}`);
    }
    return replaceRange(result, start.from, startTo, startText);
}

/** Reads the end that starts at `index`. Returns the index after it, or the fault. */
function readEnd(
    spans: Span[], index: number, scheduleEnd: number, { tokens, dates }: ShorthandReminder
): number | ShorthandFaultResult {
    const first = peek(spans, index);
    if (!first || !(DATE_SHAPE.test(first.text) || TIME_SHAPE.test(first.text))) {
        return fault("invalid-end", first ? first.from : scheduleEnd);
    }

    if (DATE_SHAPE.test(first.text)) {
        tokens.push({ kind: "end-date", from: first.from, to: first.to });
        dates.endDate = first.text;
        index++;
    }

    const time = peek(spans, index);
    if (time && TIME_SHAPE.test(time.text)) {
        tokens.push({ kind: "end-time", from: time.from, to: time.to });
        dates.endTime = time.text;
        index++;
    }
    return index;
}

/**
 * The fault of dates that `checkEventDates()` refused: the first date or time token, in reading
 * order, that cannot be read, or else the end, which comes before the start.
 */
function locateDateFault(
    value: string, tokens: ShorthandToken[], endFrom: number
): ShorthandFaultResult {
    for (const token of tokens) {
        const text = value.substring(token.from, token.to);
        if (token.kind === "start-date" || token.kind === "end-date") {
            if (parseExistingDate(text.substring(0, 10)) === null) {
                return fault("invalid-date", token.from);
            }
            // A start joined by a `T` has its time after the date.
            if (text.length > 10 && parseLocalTime(text.substring(11)) === null) {
                return fault("invalid-time", token.from);
            }
        } else if (token.kind === "start-time" || token.kind === "end-time") {
            if (parseLocalTime(text) === null) {
                return fault("invalid-time", token.from);
            }
        }
    }
    return fault("end-before-start", endFrom);
}

/** Reads one item into the reminder, and gives its fault if it has one. */
function readItem(
    span: Span, reminder: ShorthandReminder, reminderClass: ReminderClass, names: Set<ItemName>
): ShorthandFault | null {
    const { text } = span;
    const firstCode = text.charCodeAt(0);
    const isDateOrTime = firstCode >= 48 && firstCode <= 57
        && (DATE_SHAPE.test(text) || TIME_SHAPE.test(text) || JOINED_SHAPE.test(text));
    if (isDateOrTime || ARROWS.has(text)) {
        return "misplaced";
    }

    // A rule line is recognized by its name, since `RRULE:` contains `=` too.
    const ruleName = text.substring(0, Math.max(text.indexOf(":"), 0)).toUpperCase();
    if (RULE_NAMES.has(ruleName)) {
        reminder.tokens.push({ kind: "rule", from: span.from, to: span.to });
        const rule = ruleName === "RRULE" && reminder.rule === null
            ? parseReminderRule(text, reminderClass)
            : null;
        if (!rule) {
            return "unsupported-rule";
        }
        reminder.rule = rule;
        reminder.recurrence = text;
        return null;
    }

    const equals = text.indexOf("=");
    const written = (equals < 0 ? text : text.substring(0, equals)).toLowerCase();
    reminder.tokens.push({ kind: equals < 0 ? "flag" : "property", from: span.from, to: span.to });
    const items = CLASS_ITEMS.get(reminderClass.name);
    const name = (equals < 0 ? items?.flags : items?.properties)?.get(written);
    if (!name) {
        // Unknown names are kept for a later version.
        return null;
    }
    if (names.has(name)) {
        return "duplicate";
    }
    names.add(name);
    // A bare notice reads as `on`.
    return readKnownItem(name, equals < 0 ? "on" : text.substring(equals + 1), reminder);
}

function readKnownItem(
    name: ItemName, value: string, reminder: ShorthandReminder
): ShorthandFault | null {
    switch (name) {
        case "notifyBeforeStart":
        case "notifyBeforeEnd": {
            const notice = parseReminderNotice(value);
            if (!notice) {
                return "invalid-duration";
            }
            if (name === "notifyBeforeStart") {
                reminder.notifyBeforeStart = notice;
            } else {
                reminder.notifyBeforeEnd = notice;
            }
            return null;
        }
        case "priority": {
            const priority = parseReminderPriority(value);
            if (!priority) {
                return "invalid-priority";
            }
            reminder.priority = priority;
            return null;
        }
        case "snooze":
            reminder.snooze = parseReminderDuration(value, "snooze");
            return reminder.snooze ? null : "invalid-duration";
        case "anchorId":
            reminder.anchorId = value;
            return ANCHOR_ID.test(value) ? null : "invalid-anchor";
        case "askForReschedule":
            reminder.asksForReschedule = true;
            return null;
        default:
            reminder.tracksOngoingProgress = true;
            return null;
    }
}

/** The names of `parameters` that a class has, in lower case, each with its parameter. */
function listItems(
    { parameters }: ReminderClass, names: readonly ReminderParameter[]
): [ string, ItemName ][] {
    return names.filter((name) => parameters.includes(name))
        .map((name) => [ name.toLowerCase(), name ]);
}

/** The tokens of `value` before `end`, apart at spaces, tabs and line breaks. */
function splitAtSpaces(value: string, end: number): Span[] {
    const spans: Span[] = [];
    let from = -1;
    for (let index = 0; index <= end; index++) {
        const code = value.charCodeAt(index);
        const isSpace = index === end || code === 32 || code === 9 || code === 10 || code === 13;
        if (isSpace && from >= 0) {
            spans.push({ text: value.substring(from, index), from, to: index });
            from = -1;
        } else if (!isSpace && from < 0) {
            from = index;
        }
    }
    return spans;
}

function peek(spans: Span[], index: number): Span | null {
    return index < spans.length ? spans[index] : null;
}

function fault(code: ShorthandFault, position: number): ShorthandFaultResult {
    return { fault: code, position };
}

function replaceRange(text: string, from: number, to: number, replacement: string) {
    return text.substring(0, from) + replacement + text.substring(to);
}

/** A time with the hour in two digits, or `null`. */
function padHour(time: string | null) {
    return time?.padStart(5, "0") ?? null;
}

function isZero({ days, minutes }: ReminderDuration) {
    return days === 0 && minutes === 0;
}

/** A notice as an item writes it: `off`, `on` for a lead time of zero, or the lead time. */
function formatNotice(notice: ReminderNotice) {
    if (notice === "off") {
        return "off";
    }
    return isZero(notice) ? "on" : formatReminderDuration(notice);
}
