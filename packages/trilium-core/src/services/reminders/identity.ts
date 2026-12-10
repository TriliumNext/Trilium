/**
 * @module
 *
 * The identity of a reminder (design 4.6, 6.2): its key inside its note, the ID of its
 * notification, and the computed attribute IDs of the labels of the service. Each is a hash of the
 * JSON text of an array, so no value can run into the next one.
 */

import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import {
    formatReminderDuration,
    type ReminderDuration
} from "@triliumnext/commons/src/lib/reminders/durations.js";

import { formatTimeKey } from "../notifications/model.js";
import { hashedBlobId } from "../utils/index.js";

const KEY_LENGTH = 12;

/**
 * What an activation record kept off (design 6.1). `start` and `end` are the longhand
 * notifications of one edge, kept off by an `off` notice label.
 */
export type ActivationKind = "longhand" | "all" | "self" | "start" | "end";

/** The mark of a withdrawn card that a mark label keeps (design 6.6). */
export type ReminderMarkKind = "seen" | "read";

export interface ReminderKeyInput {
    anchorId: string | null;
    /** `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, as `normalizeEventDates()` writes it. */
    start: string;
    /** The rule line as written, or `null`. */
    recurrence: string | null;
    leadTime: ReminderDuration;
    /**
     * The anchor of a notification about the end, `null` for one about the start:
     * `YYYY-MM-DDTHH:mm`, or the last day `YYYY-MM-DD` for a start without a time.
     */
    end: string | null;
}

export interface ReminderNotificationIdInput {
    noteId: string;
    key: string;
    /** The value of `reminderTimeZone` as stored. */
    zone: string;
    /** The value of `reminderAllDayTime` for a start without a time, `null` for one with a time. */
    allDayTime: string | null;
}

/**
 * The key of a reminder: what decides when it notifies. 12 letters and digits. A notification
 * about the end also hashes its anchor, so its array is longer than that of any start.
 */
export function getReminderKey(
    { anchorId, start, recurrence, leadTime, end }: ReminderKeyInput
): string {
    const rule = recurrence?.trim().toUpperCase() ?? "";
    const values = [ "v1", anchorId ?? "", start, rule, formatReminderDuration(leadTime) ];
    if (end !== null) {
        values.push("end", end);
    }
    return hash(values).substring(0, KEY_LENGTH);
}

/** The ID of the notification of a reminder: `trilium:reminders:` and 20 letters and digits. */
export function getReminderNotificationId(
    { noteId, key, zone, allDayTime }: ReminderNotificationIdInput
): string {
    return `${REMINDER_PRODUCER_NAME}:${hash([ "v1", noteId, key, zone, allDayTime ?? "" ])}`;
}

/** The attribute ID of the state label of a reminder (design 4.7). */
export function getStateAttributeId(noteId: string, key: string): string {
    return hash([ "v1", "reminder:state", noteId, key ]);
}

/** The attribute ID of an activation record (design 6.1). */
export function getActivationAttributeId(
    noteId: string, kind: ActivationKind, isInheritable: boolean
): string {
    return hash([ "v1", "reminder:activated", noteId, kind, isInheritable ]);
}

/**
 * The attribute ID of a mark label (design 6.6).
 *
 * @param occurrence `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`.
 * @param lineMs the time at which the first card of the line was raised.
 */
export function getMarkAttributeId(
    noteId: string, key: string, occurrence: string, lineMs: number, mark: ReminderMarkKind
): string {
    return hash([ "v1", "reminder:mark", noteId, key, occurrence, formatTimeKey(lineMs), mark ]);
}

function hash(values: (string | boolean)[]) {
    return hashedBlobId(JSON.stringify(values));
}
