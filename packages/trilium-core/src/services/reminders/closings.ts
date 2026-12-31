/**
 * @module
 *
 * The closings of a task: the times in which the callback of a class holds the reminders of a note
 * back. The label that closes the task gives the one that lasts. The write that ends a closing
 * leaves a record of it on the note, since nothing else tells later that an occurrence passed
 * while the task was closed (`state_change.ts`).
 *
 * ```
 * #reminder:activated = "closing-ended " began " " ended
 *                     | "closing-began " began
 * began, ended        = YYYY-MM-DD "T" HH:mm:ss.SSS "Z"
 * ```
 *
 * `closing-began` dates a closing whose label is older than it: a write that took away an open
 * state uncovered that label. It counts only while the task is closed.
 *
 * A record counts on the note that owns it alone. The attribute ID is computed from the note and
 * the whole value, so each closing has a row that no write changes, and sync has nothing to merge.
 */

import type { ReminderClassName } from "@triliumnext/commons/src/lib/reminders/classes.js";

import { getLog } from "../log.js";
import { RECORD_LABEL } from "./activation.js";
import { type NotifyCallback, REMINDER_CLASS_BEHAVIOR } from "./class_behavior.js";
import type { ReminderRow } from "./definitions.js";
import { getActivationAttributeId } from "./identity.js";
import type { LabelWalkPass } from "./label_walk.js";
import type { ReminderPause } from "./schedule.js";
import { saveServiceLabel } from "./state.js";

export interface ClosingRecord {
    beganMs: number;
    /** `null` for a record of the beginning alone. */
    endedMs: number | null;
}

/** The labels of a note, as `readLocatedReminders()` has them. */
export interface PausedNote {
    noteId: string;
    list: readonly ReminderRow[];
    /** The first label of a name. */
    getFirst(name: string): ReminderRow | undefined;
}

const TIME = String.raw`(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)`;
const RECORD = new RegExp(`^closing-(?:began ${TIME}|ended ${TIME} ${TIME})$`, "u");

export function formatClosingRecord({ beganMs, endedMs }: ClosingRecord): string {
    const began = new Date(beganMs).toISOString();
    return endedMs === null
        ? `closing-began ${began}`
        : `closing-ended ${began} ${new Date(endedMs).toISOString()}`;
}

/** Reads the value of a record, or `null` for one that does not count. */
export function parseClosingRecord(value: string): ClosingRecord | null {
    const match = RECORD.exec(value);
    if (!match) {
        return null;
    }
    const beganMs = Date.parse(match[1] ?? match[2]);
    const endedMs = match[3] === undefined ? null : Date.parse(match[3]);
    if (Number.isNaN(beganMs) || Number.isNaN(endedMs)
        || (endedMs !== null && endedMs <= beganMs)) {
        return null;
    }
    // Refuses a date that does not exist, which `Date.parse()` can read as another one.
    const record = { beganMs, endedMs };
    return formatClosingRecord(record) === value ? record : null;
}

/** Writes a record. A closing that lasted no time leaves none. */
export function writeClosingRecord(noteId: string, record: ClosingRecord) {
    const value = formatClosingRecord(record);
    if (parseClosingRecord(value)) {
        saveServiceLabel({
            attributeId: getActivationAttributeId(noteId, value, false),
            noteId, name: RECORD_LABEL, value, isInheritable: false
        });
    }
}

/**
 * The pauses that the callback of a class gives the reminders of a note: one for each closing
 * that ended, and one while the task is closed.
 */
export function readPauses(
    reminderClass: ReminderClassName, note: PausedNote, pass: LabelWalkPass
): ReminderPause[] {
    const { callback } = REMINDER_CLASS_BEHAVIOR[reminderClass];
    if (!callback) {
        return [];
    }

    const records = readClosingRecords(note);
    const pauses: ReminderPause[] = [];
    for (const { beganMs, endedMs } of records) {
        if (endedMs !== null) {
            pauses.push({ occurrences: callback.pauses, sinceMs: beganMs, untilMs: endedMs });
        }
    }
    const sinceMs = readClosedSince(reminderClass, note, pass, records);
    if (sinceMs !== null) {
        pauses.push({ occurrences: callback.pauses, sinceMs, untilMs: null });
    }
    return pauses;
}

/**
 * Since when the callback of a class holds the reminders of a note back, or `null` while they
 * notify. A callback that fails holds nothing back.
 */
export function readClosedSince(
    reminderClass: ReminderClassName, note: PausedNote, pass: LabelWalkPass,
    records = readClosingRecords(note)
): number | null {
    const { callback } = REMINDER_CLASS_BEHAVIOR[reminderClass];
    if (!callback) {
        return null;
    }

    let sinceMs: number | null;
    try {
        sinceMs = callback.getPausedSince({
            noteId: note.noteId,
            readLabel: (name) => {
                const row = callback.labels.includes(name) ? note.getFirst(name) : undefined;
                return row ? { value: row.attribute.value, sinceMs: row.sinceMs } : null;
            },
            shared: readShared(callback, pass)
        });
    } catch {
        getLog().error(`Reminders: the callback of class ${reminderClass} failed on note `
            + `${note.noteId}: internal.`);
        return null;
    }
    if (sinceMs === null) {
        return null;
    }
    const began = records.filter(({ endedMs }) => endedMs === null).map(({ beganMs }) => beganMs);
    return Math.max(sinceMs, ...began);
}

/** The records of the closings of a note that count: its own, each under its computed ID. */
function readClosingRecords({ noteId, list }: PausedNote): ClosingRecord[] {
    const records: ClosingRecord[] = [];
    for (const { attribute } of list) {
        const record = attribute.type === "label" && attribute.name === RECORD_LABEL
            ? parseClosingRecord(attribute.value)
            : null;
        // The ID names the note, so the record of another note does not count here.
        if (record && attribute.attributeId
            === getActivationAttributeId(noteId, attribute.value, false)) {
            records.push(record);
        }
    }
    return records;
}

/** What a callback reads for all notes, read once per pass. */
function readShared({ shared }: NotifyCallback, pass: LabelWalkPass): ReadonlySet<string> {
    let result = pass.shared.get(shared);
    if (!result) {
        result = shared.read(pass);
        pass.shared.set(shared, result);
    }
    return result;
}
