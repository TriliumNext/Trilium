/**
 * @module
 *
 * The state of a reminder (design 4.7): what the user answered about one occurrence, kept in one
 * label of the note under an attribute ID computed from the note and the key.
 *
 * ```
 * value       = key " " occurrence " dismissed " answered " " at
 *             | key " " occurrence " snoozed " answered " " until " " at
 * occurrence  = YYYY-MM-DD | YYYY-MM-DD "T" HH:mm
 * answered,
 * at          = YYYY-MM-DD "T" HH:mm:ss.SSS "Z"
 * until       = YYYY-MM-DD "T" HH:mm:ss "Z"
 * ```
 *
 * A value counts by itself alone: its check reads no option and no clock, so that every instance
 * reads one value alike and sync can merge two values by their order (plan 3.4).
 */

import { compareText } from "@triliumnext/commons";
import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import type { ReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";

import becca from "../../becca/becca.js";
import BAttribute, { REMINDER_WRITE } from "../../becca/entities/battribute.js";
import dateUtils from "../utils/date.js";
import { getStateAttributeId } from "./identity.js";

export const STATE_LABEL = "reminder:state";

/** An answer: the value of a state label, or what the tag of a card repeats of one. */
export interface ReminderAnswer {
    key: string;
    /** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, as the start is written. */
    occurrence: string;
    kind: "dismissed" | "snoozed";
    /** The `raisedAt` of the card that was answered, `null` where a return cannot tell it. */
    answeredMs: number | null;
    /** When a snooze comes back, a whole second; `null` for a dismissal. */
    untilMs: number | null;
    /** When the answer was given. */
    atMs: number;
}

/** The value of a state label, which always names the card that was answered. */
export type ReminderState = ReminderAnswer & { answeredMs: number };

/** A stored generation of a card, as the commit reads it. */
export interface CardOfAnswer {
    tag: ReminderTag;
    raisedAtMs: number;
}

const SECOND = 1000;
/** The latest `until` after `at`: 366 calendar days and a zone that sets its clock back. */
const MAX_UNTIL_AFTER_AT_MS = 368 * 24 * 60 * 60 * SECOND;

const KEY = /^[A-Za-z0-9]{12}$/;
const EXACT_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const WHOLE_SECOND = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const LIVE_FORMS = new Set<ReminderTag["form"]>([ "due", "return", "back" ]);

/** Reads a value of a state label, or `null` for one that does not count. */
export function parseReminderState(value: string): ReminderState | null {
    const [ key, occurrence, kind, answered, ...times ] = value.split(" ");
    if (!KEY.test(key) || parseLocalDateTime(occurrence) === null) {
        return null;
    }

    const answeredMs = parseExactTime(answered);
    const atMs = parseExactTime(times.at(-1));
    if (answeredMs === null || atMs === null) {
        return null;
    }

    if (kind === "dismissed" && times.length === 1) {
        return { key, occurrence, kind, answeredMs, untilMs: null, atMs };
    }
    const untilMs = kind === "snoozed" && times.length === 2 ? parseWholeSecond(times[0]) : null;
    if (untilMs === null) {
        return null;
    }
    const state: ReminderState = { key, occurrence, kind: "snoozed", answeredMs, untilMs, atMs };
    return isWithinBounds(state) ? state : null;
}

/** Whether the text of a state label names a snooze. A value that does can still not count. */
export function isSnoozeText(value: string) {
    return value.includes(" snoozed ");
}

export function formatReminderState(state: ReminderState): string {
    const until = state.untilMs === null ? "" : `${formatWholeSecond(state.untilMs)} `;
    const answered = new Date(state.answeredMs).toISOString();
    return `${state.key} ${state.occurrence} ${state.kind} ${answered} ${until}`
        + new Date(state.atMs).toISOString();
}

/**
 * The order of answers (design 4.7): the later occurrence first, then the later `at`, then the
 * greater value as text. Positive when `a` wins. `null` when the order turns on an `answered` that
 * the tag of a return cannot give, so that it is not settled.
 */
export function compareAnswers(a: ReminderAnswer, b: ReminderAnswer): number | null {
    if (a.answeredMs === null || b.answeredMs === null) {
        return compareOrderKeys(a, b) || null;
    }
    return compareStates(a as ReminderState, b as ReminderState);
}

/** The order of answers for two values of a state label, which it always settles. */
export function compareStates(a: ReminderState, b: ReminderState): number {
    return compareOrderKeys(a, b)
        || compareText(formatReminderState(a), formatReminderState(b));
}

/**
 * The answer that the tag of a card stands for: the one that a demoted card repeats, whose
 * `answered` is one millisecond before the card, or the snooze of a card that came back from it,
 * whose `until` is the line of the card. `null` for a card that stands for no answer, and for one
 * whose times are not within the bounds of a state.
 */
export function getAnswerOfTag(tag: ReminderTag, raisedAtMs: number): ReminderAnswer | null {
    const card = { key: tag.key, occurrence: tag.occurrence };
    switch (tag.form) {
        case "dismissed":
            return { ...card, kind: "dismissed", answeredMs: raisedAtMs - 1, untilMs: null,
                atMs: tag.atMs };
        case "snoozed":
            return checkSnooze({ ...card, kind: "snoozed", answeredMs: raisedAtMs - 1,
                untilMs: tag.untilMs, atMs: tag.atMs });
        case "return":
            return checkSnooze({ ...card, kind: "snoozed", answeredMs: null,
                untilMs: raisedAtMs, atMs: tag.atMs });
        case "back":
        case "withdrawn":
            return tag.atMs === null ? null : checkSnooze({ ...card, kind: "snoozed",
                answeredMs: null, untilMs: tag.lineMs, atMs: tag.atMs });
        default:
            return null;
    }
}

/**
 * Whether an answer covers a live card of its reminder (design 4.7): a card of an earlier
 * occurrence, or of the same one when dismissed, or when snoozed and raised before `until`. A card
 * that came back from a snooze is covered only by an answer that wins over that snooze, since a
 * demotion erases it for good.
 */
export function isCardCovered(answer: ReminderAnswer, card: CardOfAnswer): boolean {
    const { tag } = card;
    if (tag.key !== answer.key || !LIVE_FORMS.has(tag.form)) {
        return false;
    }

    const byOccurrence = compareText(tag.occurrence, answer.occurrence);
    const isBeforeUntil = answer.untilMs === null || card.raisedAtMs < answer.untilMs;
    if (byOccurrence > 0 || (byOccurrence === 0 && !isBeforeUntil)) {
        return false;
    }

    const isReturn = tag.form === "return" || (tag.form === "back" && tag.atMs !== null);
    if (!isReturn) {
        return true;
    }
    const snooze = getAnswerOfTag(tag, card.raisedAtMs);
    return !!snooze && (compareAnswers(answer, snooze) ?? 0) > 0;
}

/** The state of a reminder: the label of the note under its computed ID, if it counts. */
export function readState(noteId: string, key: string): ReminderState | null {
    // A note that owns no state label needs no hash of the label's ID.
    if (!becca.getNote(noteId)?.ownedAttributes.some(isStateLabel)) {
        return null;
    }
    const label = becca.attributes[getStateAttributeId(noteId, key)];
    if (!label || label.noteId !== noteId || label.type !== "label" || label.name !== STATE_LABEL) {
        return null;
    }
    const state = parseReminderState(label.value);
    return state?.key === key ? state : null;
}

/** Saves a state when it wins over the stored one, and says whether it did. */
export function writeState(noteId: string, state: ReminderState): boolean {
    const stored = readState(noteId, state.key);
    if (stored && compareStates(state, stored) <= 0) {
        return false;
    }

    saveServiceLabel({
        attributeId: getStateAttributeId(noteId, state.key),
        noteId,
        name: STATE_LABEL,
        value: formatReminderState(state),
        isInheritable: false
    });
    return true;
}

/**
 * Saves a label of the reminder service under its computed ID, as a write of the reminder code,
 * at position 0 so that the save reads nothing of the note. A row of that ID that another path
 * wrote, on another note or under another name or reach, is deleted first.
 */
export function saveServiceLabel(label: {
    attributeId: string;
    noteId: string;
    name: string;
    value: string;
    isInheritable: boolean;
}) {
    let attribute: BAttribute | undefined = becca.attributes[label.attributeId];
    if (attribute && (attribute.noteId !== label.noteId || attribute.type !== "label"
        || attribute.name !== label.name || attribute.isInheritable !== label.isInheritable)) {
        attribute.markAsDeleted();
        attribute = undefined;
    }

    if (attribute) {
        attribute.value = label.value;
    } else {
        attribute = new BAttribute({ ...label, type: "label", position: 0 });
    }
    attribute.save({ writer: REMINDER_WRITE });
}

/**
 * What the order of answers reads before the text of a value: the occurrence, `at`, and the fields
 * of the text that come before `answered`.
 */
function compareOrderKeys(a: ReminderAnswer, b: ReminderAnswer) {
    return compareText(a.occurrence, b.occurrence)
        || Math.sign(a.atMs - b.atMs)
        || compareText(a.key, b.key)
        || compareText(a.kind, b.kind);
}

function isStateLabel(attribute: BAttribute) {
    return attribute.type === "label" && attribute.name === STATE_LABEL;
}

/** A snooze within the bounds of a state, or `null`. */
function checkSnooze(answer: ReminderAnswer) {
    return isWithinBounds(answer) ? answer : null;
}

/**
 * `until` is a whole second, at least a second after `answered` where that is known, and at most
 * 368 days after `at`.
 */
function isWithinBounds({ answeredMs, untilMs, atMs }: ReminderAnswer) {
    return untilMs !== null
        && untilMs % SECOND === 0
        && (answeredMs === null || untilMs >= answeredMs + SECOND)
        && untilMs <= atMs + MAX_UNTIL_AFTER_AT_MS;
}

function parseExactTime(text: string | undefined) {
    if (text === undefined) {
        return null;
    }
    return dateUtils.parseFixedUtcDateTime(text, "T")
        ?? (EXACT_TIME.test(text) ? parseIsoTime(text, text) : null);
}

function parseWholeSecond(text: string | undefined) {
    return text !== undefined && WHOLE_SECOND.test(text)
        ? parseIsoTime(text, text.replace("Z", ".000Z"))
        : null;
}

/** The milliseconds of a time, `null` for one that does not exist, such as 30 February. */
function parseIsoTime(text: string, iso: string) {
    const ms = Date.parse(text);
    return Number.isNaN(ms) || new Date(ms).toISOString() !== iso ? null : ms;
}

function formatWholeSecond(ms: number) {
    return new Date(ms).toISOString().replace(".000Z", "Z");
}
