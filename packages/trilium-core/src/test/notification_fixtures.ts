/**
 * @module
 *
 * Helpers of the notification and reminder specs: they empty the tables between tests, fill the
 * store, read the code that a call throws and make a call fail.
 */
import { REMINDER_CLASSES } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { vi } from "vitest";

import becca from "../becca/becca.js";
import BNotification from "../becca/entities/bnotification.js";
import { getContext } from "../services/context.js";
import {
    formatUtcDateTime,
    getNotificationId,
    NotificationError
} from "../services/notifications/model.js";
import { getSql } from "../services/sql/index.js";

const HOUR_MS = 60 * 60 * 1000;

/** Empties the tables and drops their entity changes, in the context of the caller. */
export function clearTables(tables: readonly string[]) {
    for (const table of tables) {
        getSql().execute(`DELETE FROM ${table}`);
        getSql().execute("DELETE FROM entity_changes WHERE entityName = ?", [ table ]);
    }
}

/** Deletes every note that owns the flag of a class of reminders, in the context of the caller. */
export function deleteReminderNotes() {
    for (const { name } of REMINDER_CLASSES) {
        for (const label of becca.findAttributes("label", name)) {
            becca.notes[label.noteId]?.deleteNote();
        }
    }
}

/** The code of the `NotificationError` that `run` throws, or `null` when it throws nothing. */
export function codeOf(run: () => unknown) {
    try {
        run();
        return null;
    } catch (e) {
        return e instanceof NotificationError ? e.code : `thrown: ${e}`;
    }
}

/**
 * Stores persistent notifications of a script, raised an hour before `nowMs`, which the history
 * never trims.
 */
export function fillNotificationStore(count: number, nowMs: number) {
    getContext().init(() => getSql().transactional(() => {
        for (let index = 0; index < count; index++) {
            const timeMs = nowMs - HOUR_MS - index;
            const raisedAt = formatUtcDateTime(timeMs);
            new BNotification({
                notificationId: getNotificationId(`filler${index}`, timeMs), id: `filler${index}`,
                raisedAt, tag: null, noteId: null, category: "general", type: "persistent",
                attentionLevel: "low", isSensitive: false, producer: "script:filler",
                content: JSON.stringify({ v: 1, title: "Filler" }), utcDateCreated: raisedAt,
                utcDateModified: raisedAt
            }).save();
        }
    }));
}

/** Makes the call number `count` of a method throw, and passes the other calls through. */
export function failOnCall<T extends object>(target: T, method: keyof T & string, count: number) {
    const original = target[method] as (...args: unknown[]) => unknown;
    let calls = 0;
    vi.spyOn(target, method as never).mockImplementation(function (this: unknown,
        ...args: unknown[]) {
        calls++;
        if (calls === count) {
            throw new Error("injected");
        }
        return original.apply(this, args);
    } as never);
}
