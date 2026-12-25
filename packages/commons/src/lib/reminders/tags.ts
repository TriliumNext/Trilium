/**
 * @module
 *
 * The tags of the cards of reminders (design 6.2). A tag names the key and the occurrence of its
 * card, and for some cards more, so that an instance can read a card without its definition:
 *
 * ```
 * card          = "trilium:reminders:" key ":" occurrence
 * live, due     = card
 * live, return  = card ":" at
 * live, back    = ( card | card ":" at ) ":back:" line
 * dismissed     = card ":dismissed:" at
 * snoozed       = card ":snoozed:" until ":" at
 * withdrawn     = ( card | card ":" at ) ":withdrawn:" line [ ":seen" | ":read" ]
 * ```
 *
 * An occurrence is written `YYYYMMDD` or `YYYYMMDDTHHmm`, and a time as the nine base-36 digits of
 * its milliseconds that notification IDs use.
 */

import { formatTimeKey } from "../notification_rules.js";
import { REMINDER_PRODUCER_NAME } from "../notifications.js";
import { parseLocalDateTime } from "./local_time.js";

/** The mark of a withdrawn card that its tag and a mark label keep (design 6.6). */
export type ReminderMarkKind = "seen" | "read";

/** The card of a reminder. `occurrence` is written `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
interface CardTag {
    key: string;
    occurrence: string;
}

/** A tag as `parseReminderTag()` reads it. Times are milliseconds. */
export type ReminderTag = CardTag & (
    | { form: "due" }
    | { form: "return"; atMs: number }
    | { form: "back"; atMs: number | null; lineMs: number }
    | { form: "dismissed"; atMs: number }
    | { form: "snoozed"; untilMs: number; atMs: number }
    | { form: "withdrawn"; atMs: number | null; lineMs: number; mark: ReminderMarkKind | null }
);

type TagForm = ReminderTag["form"];

const PREFIX = `${REMINDER_PRODUCER_NAME}:`;
const KEY = /^[A-Za-z0-9]{12}$/;
const TIME = /^[0-9a-z]{9}$/;
const OCCURRENCE = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?$/;

/**
 * The parts of each form after the occurrence: a word as written, or the name of a field. A tag
 * is read by the first form that it fits.
 */
const FORMS: [ TagForm, string[] ][] = [
    [ "due", [] ],
    [ "return", [ "at" ] ],
    [ "back", [ "=back", "line" ] ],
    [ "back", [ "at", "=back", "line" ] ],
    [ "dismissed", [ "=dismissed", "at" ] ],
    [ "snoozed", [ "=snoozed", "until", "at" ] ],
    [ "withdrawn", [ "=withdrawn", "line" ] ],
    [ "withdrawn", [ "=withdrawn", "line", "mark" ] ],
    [ "withdrawn", [ "at", "=withdrawn", "line" ] ],
    [ "withdrawn", [ "at", "=withdrawn", "line", "mark" ] ]
];

export function formatReminderTag(tag: ReminderTag): string {
    const card = `${PREFIX}${tag.key}:${tag.occurrence.replace(/[-:]/g, "")}`;
    switch (tag.form) {
        case "due":
            return card;
        case "return":
            return `${card}:${formatTimeKey(tag.atMs)}`;
        case "back":
            return `${withAt(card, tag.atMs)}:back:${formatTimeKey(tag.lineMs)}`;
        case "dismissed":
            return `${card}:dismissed:${formatTimeKey(tag.atMs)}`;
        case "snoozed":
            return `${card}:snoozed:${formatTimeKey(tag.untilMs)}:${formatTimeKey(tag.atMs)}`;
        case "withdrawn":
            return `${withAt(card, tag.atMs)}:withdrawn:${formatTimeKey(tag.lineMs)}`
                + (tag.mark ? `:${tag.mark}` : "");
    }
}

/** Reads a tag of a card of a reminder, or `null` for any other text. */
export function parseReminderTag(text: string): ReminderTag | null {
    if (!text.startsWith(PREFIX)) {
        return null;
    }

    const [ key, occurrenceText, ...rest ] = text.substring(PREFIX.length).split(":");
    const occurrence = readOccurrence(occurrenceText ?? "");
    if (!KEY.test(key) || occurrence === null) {
        return null;
    }

    for (const [ form, parts ] of FORMS) {
        const fields = matchParts(parts, rest);
        if (fields) {
            return buildTag(form, { key, occurrence }, fields);
        }
    }
    return null;
}

function withAt(card: string, atMs: number | null) {
    return atMs === null ? card : `${card}:${formatTimeKey(atMs)}`;
}

/** The occurrence of a tag as `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, if it exists. */
function readOccurrence(text: string): string | null {
    const match = OCCURRENCE.exec(text);
    if (!match) {
        return null;
    }
    const [ , year, month, day, hours, minutes ] = match;
    const date = `${year}-${month}-${day}`;
    const occurrence = hours ? `${date}T${hours}:${minutes}` : date;
    return parseLocalDateTime(occurrence) === null ? null : occurrence;
}

/** The fields of a tag that fits the parts of a form, or `null`. */
function matchParts(parts: string[], values: string[]): Record<string, string> | null {
    if (parts.length !== values.length) {
        return null;
    }

    const fields: Record<string, string> = {};
    for (const [ index, part ] of parts.entries()) {
        if (!isPartFit(part, values[index])) {
            return null;
        }
        fields[part] = values[index];
    }
    return fields;
}

function isPartFit(part: string, value: string) {
    if (part.startsWith("=")) {
        return value === part.substring(1);
    }
    return part === "mark" ? readMark(value) !== null : TIME.test(value);
}

function readMark(value: string | undefined): ReminderMarkKind | null {
    return value === "seen" || value === "read" ? value : null;
}

function buildTag(form: TagForm, card: CardTag, fields: Record<string, string>): ReminderTag {
    const time = (name: string) => parseInt(fields[name], 36);
    const atMs = "at" in fields ? time("at") : null;
    switch (form) {
        case "due":
            return { form, ...card };
        case "return":
            return { form, ...card, atMs: time("at") };
        case "back":
            return { form, ...card, atMs, lineMs: time("line") };
        case "dismissed":
            return { form, ...card, atMs: time("at") };
        case "snoozed":
            return { form, ...card, untilMs: time("until"), atMs: time("at") };
        case "withdrawn":
            return { form, ...card, atMs, lineMs: time("line"), mark: readMark(fields.mark) };
    }
}
