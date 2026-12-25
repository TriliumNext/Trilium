/**
 * @module
 *
 * The mark labels of withdrawn cards (design 6.6), one row per occurrence, line and mark, under an
 * attribute ID computed from them, so that every instance that withdraws a card writes the same
 * row with the same value and sync keeps the union:
 *
 * ```
 * value = key " " occurrence " " line " " ( "seen" | "read" )
 * ```
 *
 * The occurrence is written as the start is, and the line as the nine base-36 digits of a tag.
 */

import { formatTimeKey } from "@triliumnext/commons/src/lib/notification_rules.js";
import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";

import becca from "../../becca/becca.js";
import type BAttribute from "../../becca/entities/battribute.js";
import type { MarkFacts } from "./decide.js";
import { getMarkAttributeId, getStateAttributeId } from "./identity.js";
import { saveServiceLabel, STATE_LABEL } from "./state.js";

export const MARK_LABEL = "reminder:mark";

/** A mark label of a reminder. */
export interface ReminderMark extends MarkFacts {
    key: string;
}

const KEY = /^[A-Za-z0-9]{12}$/;
const LINE = /^[0-9a-z]{9}$/;

export function formatReminderMark({ key, occurrence, lineMs, mark }: ReminderMark): string {
    return `${key} ${occurrence} ${formatTimeKey(lineMs)} ${mark}`;
}

/** Reads the value of a mark label, or `null` for one that does not count. */
export function parseReminderMark(value: string): ReminderMark | null {
    const [ key, occurrence, line, mark, ...rest ] = value.split(" ");
    if (rest.length > 0 || !KEY.test(key) || parseLocalDateTime(occurrence ?? "") === null
        || !LINE.test(line ?? "") || (mark !== "seen" && mark !== "read")) {
        return null;
    }
    return { key, occurrence, lineMs: parseInt(line, 36), mark };
}

/** The mark labels of a key that the note owns under their computed IDs. */
export function readMarks(noteId: string, key: string): ReminderMark[] {
    return findMarkLabels(noteId, key).map(({ mark }) => mark);
}

/** Writes the mark label of a withdrawn card, unless the note holds it already. */
export function writeMark(noteId: string, mark: ReminderMark) {
    const attributeId = getAttributeId(noteId, mark);
    const value = formatReminderMark(mark);
    const stored = becca.attributes[attributeId];
    if (stored?.noteId === noteId && stored.name === MARK_LABEL && stored.value === value) {
        return;
    }
    saveServiceLabel({ attributeId, noteId, name: MARK_LABEL, value, isInheritable: false });
}

/**
 * Removes the state of a key and its mark labels, where a change made on this instance removed
 * the reminder of the key (design 4.7, 6.6).
 */
export function removeStateAndMarks(noteId: string, key: string) {
    const state = becca.attributes[getStateAttributeId(noteId, key)];
    if (state?.noteId === noteId && state.name === STATE_LABEL) {
        state.markAsDeleted();
    }
    for (const { label } of findMarkLabels(noteId, key)) {
        label.markAsDeleted();
    }
}

function findMarkLabels(noteId: string, key: string) {
    const found: { label: BAttribute; mark: ReminderMark }[] = [];
    for (const label of becca.notes[noteId]?.getOwnedAttributes("label", MARK_LABEL) ?? []) {
        const mark = parseReminderMark(label.value);
        if (mark?.key === key && label.attributeId === getAttributeId(noteId, mark)) {
            found.push({ label, mark });
        }
    }
    return found;
}

function getAttributeId(noteId: string, mark: ReminderMark) {
    return getMarkAttributeId(noteId, mark.key, mark.occurrence, mark.lineMs, mark.mark);
}
