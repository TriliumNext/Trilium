/**
 * @module
 *
 * Notes with reminders and the cards that the commit raises for them, written to the test
 * database, for the specs of the answers in core and of the reminder routes of ETAPI. The entities
 * in memory of the unit specs are in `reminder_fixtures.ts`.
 */
import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import type { ReminderClassName } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { vi } from "vitest";

import becca from "../becca/becca.js";
import type BNote from "../becca/entities/bnote.js";
import { getContext } from "../services/context.js";
import { getNotificationService } from "../services/notifications/index.js";
import notes from "../services/notes.js";
import { commitReminder } from "../services/reminders/commit.js";
import { readNoteReminders } from "../services/reminders/definitions.js";
import { getReminderZone } from "../services/reminders/zone.js";

/** Where and when a note with a reminder is written. */
export interface ReminderNoteOptions {
    writtenAtMs: number;
    parentNoteId?: string;
    title?: string;
    /** The class of the reminder, which names its label. */
    reminderClass?: ReminderClassName;
}

/**
 * A note with a shorthand label, `#reminder` or that of a class, written at `writtenAtMs`. The
 * clock goes back after.
 */
export function createReminderNote(
    reminder: string,
    { writtenAtMs, parentNoteId = "root", title = "Answers", reminderClass = "reminder" }:
        ReminderNoteOptions
): BNote {
    const nowMs = Date.now();
    vi.setSystemTime(writtenAtMs);
    const note = getContext().init(() => {
        const { note: created } = notes.createNewNote({
            parentNoteId, title, content: "", type: "text"
        });
        created.setLabel(reminderClass, reminder);
        return created;
    });
    vi.setSystemTime(nowMs);
    return note;
}

/**
 * Raises the current occurrence of each reminder of a note as the commit does, at `nowMs`, where
 * the clock stays. Returns the generations of the producer about the note.
 */
export function raiseReminderCards(note: BNote, { zone, nowMs }: { zone: string; nowMs: number }) {
    vi.setSystemTime(nowMs);
    for (const definition of readReminderDefinitions(note, zone)) {
        getContext().init(() => commitReminder({
            noteId: note.noteId, id: definition.notificationId, key: definition.key, definition,
            wasFound: true, removedBy: null
        }, {
            nowMs,
            notifications: getNotificationService(),
            settings: {
                zone: getReminderZone(zone), allDayTime: 540, text: { locale: "en", zone }
            },
            capacity: { isCategoryOff: false, hasFreeSlot: true, isStoreFull: false,
                isParkedAtStore: false, paceLeft: 20 },
            holdsSlot: false,
            isNoteWaiting: false,
            isFirstSyncPending: false,
            heldSinceMs: null,
            canEndUnresolved: false,
            erasedUpToMs: null
        }));
    }
    return getReminderGenerations(note);
}

/** The reminders of a note in the zone, with the all-day time at 09:00. */
export function readReminderDefinitions(note: BNote, zone: string) {
    return readNoteReminders(note.noteId, { zone, allDayTime: "09:00" }).reminders;
}

/** The generations of the reminder producer about a note, oldest first. */
export function getReminderGenerations(note: BNote) {
    return Object.values(becca.notifications)
        .filter(({ noteId, producer }) => noteId === note.noteId
            && producer === REMINDER_PRODUCER_NAME)
        .sort((a, b) => a.notificationId.localeCompare(b.notificationId));
}
