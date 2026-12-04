import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import becca from "../../becca/becca.js";
import ReminderInstances from "../../test/reminder_instances.js";
import type { SyncInstance } from "../../test/sync_instances.js";
import getInstanceId from "../instance_id.js";
import notes from "../notes.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import { RECORD_LABEL } from "./activation.js";
import { FIRST_SYNC_WAIT_MS } from "./service.js";
import { parseReminderTag } from "./tags.js";

const ZONE = "Europe/Bucharest";
/** 06:00 in the zone. */
const START = Date.UTC(2026, 11, 14, 4, 0, 0);
/** 09:00 on 14 December in the zone. */
const DUE = Date.UTC(2026, 11, 14, 7, 0, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

let instances: ReminderInstances;
let server: SyncInstance;

beforeEach(() => {
    instances = new ReminderInstances(START);
    server = instances.server;
    instances.run(server, () => optionService.setOption("reminderTimeZone", ZONE));
});

afterEach(() => {
    instances.dispose();
});

describe("instances that raise by themselves", () => {
    it("raise one generation on a server and a desktop that both run, alerted once on each (1)",
        () => {
            const desktop = instances.create("desktop");
            const noteId = createNote(server, "Dentist", "2026-12-14 09:00");
            instances.converge(desktop);
            instances.startServices(server);
            instances.startServices(desktop);

            moveTo(DUE, [ server, desktop ]);
            const raised = cardsOf(server, noteId);
            expect(raised.map(({ form }) => form)).toEqual([ "due" ]);
            expect(cardsOf(desktop, noteId)).toEqual(raised);

            instances.converge(desktop);
            settle([ server, desktop ]);
            for (const instance of [ server, desktop ]) {
                expect(cardsOf(instance, noteId), instance.name).toEqual(raised);
                expect(alertsOf(instance), instance.name).toEqual([ raised[0].notificationId ]);
            }
        });

    it("let a desktop offline at the due time raise alone, the server's generation (2)", () => {
        const desktop = instances.create("desktop");
        const noteId = createNote(server, "Dentist", "2026-12-14 09:00");
        instances.converge(desktop);
        instances.startServices(server);
        instances.startServices(desktop);

        moveTo(DUE, [ server, desktop ]);
        const raised = cardsOf(desktop, noteId);
        expect(alertsOf(desktop)).toEqual([ raised[0].notificationId ]);

        moveTo(DUE + HOUR, [ server, desktop ]);
        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, noteId), instance.name).toEqual(raised);
            expect(alertsOf(instance), instance.name).toHaveLength(1);
        }
    });

    it("raise nothing on two new instances until a client sets the zone (40)", () => {
        instances.run(server, () => optionService.setOption("reminderTimeZone", ""));
        const a = instances.create("a");
        const b = instances.create("b");
        const noteId = createNote(server, "Dentist", "2026-12-14 09:00");
        instances.converge(a);
        instances.converge(b);
        instances.startServices(a);
        instances.startServices(b);

        moveTo(DUE + MINUTE, [ a, b ]);
        expect(cardsOf(a, noteId)).toEqual([]);
        expect(cardsOf(b, noteId)).toEqual([]);

        instances.run(a, () => optionService.setOption("reminderTimeZone", ZONE));
        instances.tick(a);
        instances.converge(a);
        instances.converge(b);
        instances.tick(b);
        const raised = cardsOf(a, noteId);
        expect(raised.map(({ form }) => form)).toEqual([ "due" ]);
        expect(cardsOf(b, noteId)).toEqual(raised);
    });
});

describe("a change of a reminder", () => {
    it("is withdrawn where it was made, and the withdrawal applied without a write elsewhere (21)",
        () => {
            const desktop = instances.create("desktop");
            const noteId = createNote(server, "Dentist", "2026-12-14 09:00");
            instances.converge(desktop);
            instances.startServices(server);
            instances.startServices(desktop);
            moveTo(DUE, [ server, desktop ]);

            instances.run(desktop, () => setReminder(noteId, "2026-12-15 09:00"));
            instances.tick(desktop);
            const withdrawn = cardsOf(desktop, noteId).at(-1);
            expect(withdrawn?.form).toBe("withdrawn");

            const lastChangeId = getLastChangeId(server);
            instances.converge(desktop);
            instances.tick(server);
            expect(cardsOf(server, noteId).at(-1)).toEqual(withdrawn);
            expect(countOwnChanges(server, lastChangeId)).toBe(0);
        });

    it("holds a card raised offline for the old start, on the client and the server, without a "
        + "slot, and the server withdraws it when the hour ends (21)", () => {
        const desktop = instances.create("desktop");
        const laptop = instances.create("laptop");
        const noteId = createNote(server, "Dentist", "2026-12-14 09:00");
        instances.converge(desktop);
        instances.converge(laptop);
        instances.startServices(server);
        instances.startServices(laptop);

        instances.advance(DUE - 30 * MINUTE - START);
        instances.run(desktop, () => setReminder(noteId, "2026-12-15 09:00"));
        instances.converge(desktop);
        moveTo(DUE, [ server, laptop ]);
        const [ card ] = cardsOf(laptop, noteId);
        expect(card.form).toBe("due");
        expect(cardsOf(server, noteId)).toEqual([]);

        instances.converge(laptop);
        settle([ laptop, server ]);
        for (const instance of [ server, laptop ]) {
            const { reminders } = instances.getServices(instance);
            expect(cardsOf(instance, noteId), instance.name).toEqual([ card ]);
            expect(reminders.isHeld(card), instance.name).toBe(true);
            expect(reminders.getSlotCount(), instance.name).toBe(0);
        }

        moveTo(DUE + HOUR + MINUTE, [ server ]);
        const withdrawn = cardsOf(server, noteId).at(-1);
        expect(withdrawn?.form).toBe("withdrawn");
        instances.converge(laptop);
        instances.tick(laptop);
        expect(cardsOf(laptop, noteId).at(-1)).toEqual(withdrawn);
    });

    it("raises nothing for an event that ended while its opt-out held, after a restart, on a "
        + "device that was closed, and after a change of the zone (23)", () => {
        const desktop = instances.create("desktop");
        const laptop = instances.create("laptop");
        const { entry } = createCalendarEntry(server, "off");
        instances.converge(desktop);
        instances.converge(laptop);
        instances.startServices(server);
        instances.startServices(desktop);
        moveTo(DUE + HOUR, [ server, desktop ]);

        instances.run(desktop, () => removeLabels(entry, "reminder", "off"));
        instances.tick(desktop);
        instances.converge(desktop);
        instances.tick(server);
        instances.restartServices(desktop);
        instances.converge(laptop);
        instances.startServices(laptop);
        // 09:00 in Tokyo is 00:00 UTC, before the removal.
        instances.run(server, () => optionService.setOption("reminderTimeZone", "Asia/Tokyo"));
        instances.tick(server);
        for (const client of [ desktop, laptop ]) {
            instances.converge(client);
            instances.tick(client);
        }
        for (const instance of [ server, desktop, laptop ]) {
            expect(cardsOf(instance, entry), instance.name).toEqual([]);
            expect(recordsOf(instance, entry), instance.name).toHaveLength(1);
        }
    });

    it("raises the shorthand that an opt-out was edited into, not the ended event (24)", () => {
        const desktop = instances.create("desktop");
        const { entry } = createCalendarEntry(server, "off");
        instances.converge(desktop);
        instances.startServices(server);
        instances.startServices(desktop);
        moveTo(DUE + HOUR, [ server, desktop ]);

        instances.run(desktop, () => setReminder(entry, "2026-12-15 10:00", "off"));
        instances.tick(desktop);
        instances.converge(desktop);
        instances.tick(server);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, entry), instance.name).toEqual([]);
            expect(recordsOf(instance, entry), instance.name).toHaveLength(1);
        }

        moveTo(Date.UTC(2026, 11, 15, 8, 0, 0), [ server, desktop ]);
        const raised = cardsOf(server, entry);
        expect(raised.map(({ raisedAt }) => raisedAt)).toEqual([ "2026-12-15 08:00:00.000Z" ]);
        expect(cardsOf(desktop, entry)).toEqual(raised);
    });
});

describe("a sync that is not complete", () => {
    it("lets a note of a stopped pull wait, and raises nothing for it after the run (25)", () => {
        const { entry } = createCalendarEntry(server, "off");
        instances.advance(DUE + HOUR - START);
        instances.run(server, () => setReminder(entry, "2026-12-15 10:00", "off"));
        const fresh = instances.create("fresh");
        instances.startServices(fresh);
        instances.advance(FIRST_SYNC_WAIT_MS);
        instances.tick(fresh);

        instances.pull(fresh, {
            batchSize: countChangesBeforeEdit(server, fresh.lastSyncedPull, entry), maxBatches: 1
        });
        expect(readEntry(fresh, entry)).toEqual({ startDate: "2026-12-14", own: [], records: [] });
        instances.tick(fresh);
        expect(cardsOf(fresh, entry)).toEqual([]);
        expect(instances.getWait(fresh).isNoteWaiting(entry, Date.now())).toBe(true);

        instances.converge(fresh);
        instances.tick(fresh);
        expect(cardsOf(fresh, entry)).toEqual([]);
        expect(instances.getWait(fresh).isNoteWaiting(entry, Date.now())).toBe(false);
    });

    it("holds half a push on the server and on a client that pulls it (26)", () => {
        const a = instances.create("a");
        const b = instances.create("b");
        instances.startServices(server);
        instances.startServices(b);
        const { entry } = createCalendarEntry(a, "off");
        instances.advance(DUE + HOUR - START);
        instances.run(a, () => setReminder(entry, "2026-12-15 10:00", "off"));

        instances.push(a, {
            batchSize: countChangesBeforeEdit(a, a.lastSyncedPush, entry), maxBatches: 1
        });
        expect(readEntry(server, entry)).toEqual({ startDate: "2026-12-14", own: [], records: [] });
        instances.tick(server);
        instances.converge(b);
        instances.tick(b);
        for (const instance of [ server, b ]) {
            expect(cardsOf(instance, entry), instance.name).toEqual([]);
            expect(instances.getWait(instance).isNoteWaiting(entry, Date.now()), instance.name)
                .toBe(true);
        }

        instances.converge(a);
        instances.tick(server);
        instances.converge(b);
        instances.tick(b);
        for (const instance of [ server, b ]) {
            expect(cardsOf(instance, entry), instance.name).toEqual([]);
            expect(instances.getWait(instance).isNoteWaiting(entry, Date.now()), instance.name)
                .toBe(false);
        }
    });
});

describe("opt-outs and shorthands", () => {
    it("raises the overdue shorthand of an entry, not its longhand, when the opt-out goes at "
        + "noon, on the entry or on a parent (32)", () => {
        const { calendar, entry } = createCalendarEntry(server, "off");
        const nested = instances.run(server, () => {
            becca.getNoteOrThrow(entry).addLabel("reminder", "2026-12-14 09:30");
            const folder = createChild(calendar, "Folder");
            folder.addLabel("reminder", "off", true);
            return { folder: folder.noteId, entry: createEntry(folder.noteId, "2026-12-14 09:30") };
        });
        instances.advance(Date.UTC(2026, 11, 14, 10, 0, 0) - START);
        instances.run(server, () => {
            removeLabels(entry, "reminder", "off");
            removeLabels(nested.folder, "reminder", "off");
        });

        instances.startServices(server);
        instances.tick(server);
        for (const noteId of [ entry, nested.entry ]) {
            expect(cardsOf(server, noteId).map(({ raisedAt, form }) => [ raisedAt, form ]))
                .toEqual([ [ "2026-12-14 07:30:00.000Z", "due" ] ]);
        }
    });

    it("keeps the longhand off with an empty flag and an off in either order (33)", () => {
        const desktop = instances.create("desktop");
        const offFirst = createNote(server, "Off first", "off");
        const offLast = createNote(server, "Off last", "");
        instances.run(server, () => {
            for (const [ noteId, value ] of [ [ offFirst, "" ], [ offLast, "off" ] ]) {
                const note = becca.getNoteOrThrow(noteId);
                note.addLabel("reminder", value);
                note.setLabel("startDate", "2026-12-14");
                note.setLabel("startTime", "09:00");
            }
        });
        instances.converge(desktop);
        instances.startServices(server);
        instances.startServices(desktop);
        moveTo(DUE + HOUR, [ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, offFirst), instance.name).toEqual([]);
            expect(cardsOf(instance, offLast), instance.name).toEqual([]);
        }

        instances.run(desktop, () => {
            removeLabels(offFirst, "reminder", "off");
            removeLabels(offLast, "reminder", "");
        });
        instances.tick(desktop);
        instances.converge(desktop);
        instances.tick(server);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, offFirst), instance.name).toEqual([]);
            expect(recordsOf(instance, offFirst), instance.name).toHaveLength(1);
            expect(cardsOf(instance, offLast), instance.name).toEqual([]);
            expect(recordsOf(instance, offLast), instance.name).toEqual([]);
        }
    });
});

describe("cards raised offline", () => {
    it("are held without slots, let a new reminder be raised, and are withdrawn at the first "
        + "converged sync after their hour (35)", () => {
        const { desktop, offline, fresh } = raiseOffline();
        moveTo(Date.UTC(2026, 11, 14, 8, 0, 0), [ desktop ]);
        expect(cardsOf(desktop, fresh).map(({ form }) => form)).toEqual([ "due" ]);

        moveTo(DUE + 2 * HOUR, [ desktop ]);
        expect(countForms(desktop, offline)).toEqual({ due: 100 });
        withdrawAtConvergedSync(desktop);
        expect(countForms(desktop, offline)).toEqual({ withdrawn: 100 });
    });

    it("keep the time since which they are held across restarts every ten minutes (36)", () => {
        const { desktop, offline } = raiseOffline();
        for (let restart = 0; restart < 6; restart++) {
            instances.advance(10 * MINUTE);
            instances.restartServices(desktop);
        }
        withdrawAtConvergedSync(desktop);
        expect(countForms(desktop, offline)).toEqual({ withdrawn: 100 });
    });
});

/** Moves the clock to a time and lets each instance run what came due. */
function moveTo(timeMs: number, running: SyncInstance[]) {
    instances.advance(Math.max(0, timeMs - Date.now()));
    for (const instance of running) {
        instances.tick(instance);
    }
}

/** Two ticks of each instance: the cards that sync brought are reported, then read. */
function settle(running: SyncInstance[]) {
    for (let round = 0; round < 2; round++) {
        for (const instance of running) {
            instances.tick(instance);
        }
    }
}

/**
 * A desktop that raised 100 cards offline at 09:00, for definitions that the server then moved
 * to another day, and a reminder at 10:00. The desktop has synced since, and holds the cards.
 */
function raiseOffline() {
    const desktop = instances.create("desktop");
    const offline = Array.from({ length: 100 }, (_, index) =>
        createNote(server, `Offline ${index}`, "2026-12-14 09:00"));
    const fresh = createNote(server, "Fresh", "2026-12-14 10:00");
    instances.converge(desktop);
    instances.startServices(desktop);
    // The pace raises 20 a minute.
    for (let minute = 0; minute <= 5; minute++) {
        moveTo(DUE + minute * MINUTE, [ desktop ]);
    }
    expect(countForms(desktop, offline)).toEqual({ due: 100 });

    instances.run(server, () => {
        for (const noteId of offline) {
            setReminder(noteId, "2026-12-20 09:00");
        }
    });
    instances.converge(desktop);
    instances.tick(desktop);
    const { reminders } = instances.getServices(desktop);
    expect(reminders.getSlotCount()).toBe(0);
    expect(offline.filter((noteId) => !isHeldOn(desktop, noteId))).toEqual([]);
    return { desktop, offline, fresh };
}

/** A converged sync of a client, then the minutes that the pace needs for 100 withdrawals. */
function withdrawAtConvergedSync(client: SyncInstance) {
    instances.converge(client);
    for (let minute = 0; minute <= 5; minute++) {
        instances.advance(MINUTE);
        instances.tick(client);
    }
}

/** A note under the root with a `#reminder`. */
function createNote(instance: SyncInstance, title: string, reminder: string) {
    return instances.run(instance, () => {
        const note = createChild("root", title);
        note.setLabel("reminder", reminder);
        return note.noteId;
    });
}

/** A calendar that reminds by an inheritable flag, and an entry in it. */
function createCalendarEntry(instance: SyncInstance, entryReminder: string) {
    return instances.run(instance, () => {
        const calendar = createChild("root", "Calendar");
        calendar.addLabel("reminder", "", true);
        return { calendar: calendar.noteId, entry: createEntry(calendar.noteId, entryReminder) };
    });
}

/** An entry today at 09:00 with its own `#reminder`. */
function createEntry(parentNoteId: string, reminder: string) {
    const entry = createChild(parentNoteId, "Entry");
    entry.setLabel("startDate", "2026-12-14");
    entry.setLabel("startTime", "09:00");
    entry.addLabel("reminder", reminder);
    return entry.noteId;
}

function createChild(parentNoteId: string, title: string) {
    return notes.createNewNote({ parentNoteId, title, content: "", type: "text" }).note;
}

/** Gives the `#reminder` of a note a new value, in place, as the attribute editor does. */
function setReminder(noteId: string, value: string, oldValue?: string) {
    const label = becca.getNoteOrThrow(noteId).getOwnedLabels("reminder")
        .find((candidate) => oldValue === undefined || candidate.value === oldValue);
    if (!label) {
        throw new Error("The note has no such reminder.");
    }
    label.value = value;
    label.save();
}

function removeLabels(noteId: string, name: string, value: string) {
    for (const label of becca.getNoteOrThrow(noteId).getOwnedLabels(name)) {
        if (label.value === value) {
            label.markAsDeleted();
        }
    }
}

/** The generations of the producer about a note, oldest first, with the form of their tags. */
function cardsOf(instance: SyncInstance, noteId: string) {
    return instances.run(instance, () => Object.values(becca.notifications)
        .filter((row) => row.noteId === noteId && row.producer === REMINDER_PRODUCER_NAME)
        .map(({ notificationId, id, raisedAt, tag }) =>
            ({ notificationId, id, raisedAt, tag, form: parseReminderTag(tag ?? "")?.form }))
        .sort((a, b) => a.notificationId.localeCompare(b.notificationId)));
}

/** How many of the notes have each form of tag on their newest generation. */
function countForms(instance: SyncInstance, noteIds: string[]) {
    const counts: Record<string, number> = {};
    for (const noteId of noteIds) {
        const form = cardsOf(instance, noteId).at(-1)?.form ?? "none";
        counts[form] = (counts[form] ?? 0) + 1;
    }
    return counts;
}

function isHeldOn(instance: SyncInstance, noteId: string) {
    const card = cardsOf(instance, noteId).at(-1);
    return card !== undefined && instances.getServices(instance).reminders.isHeld(card);
}

/** The generations that the notifications of an instance alerted its clients to. */
function alertsOf(instance: SyncInstance) {
    return instances.getServices(instance).sent.flatMap((message) =>
        message.type === "notification-alert" ? [ message.notificationId ] : []);
}

function recordsOf(instance: SyncInstance, noteId: string) {
    return instances.run(instance, () =>
        becca.getNoteOrThrow(noteId).getOwnedLabels(RECORD_LABEL).map(({ value }) => value));
}

/** The start date of an entry, its own `#reminder` values and its records. */
function readEntry(instance: SyncInstance, noteId: string) {
    return instances.run(instance, () => {
        const note = becca.getNoteOrThrow(noteId);
        return {
            startDate: note.getLabelValue("startDate"),
            own: note.getOwnedLabels("reminder").map(({ value }) => value),
            records: note.getOwnedLabels(RECORD_LABEL).map(({ value }) => value)
        };
    });
}

function getLastChangeId(instance: SyncInstance) {
    return instances.run(instance, () =>
        getSql().getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes"));
}

/** The synced changes that an instance wrote itself after the change `afterId`. */
function countOwnChanges(instance: SyncInstance, afterId: number) {
    return instances.run(instance, () => getSql().getValue<number>(/*sql*/`SELECT COUNT(*)
        FROM entity_changes WHERE isSynced = 1 AND instanceId = ? AND id > ?`,
    [ getInstanceId(), afterId ]));
}

/**
 * How many changes of an instance after a cursor come before the first change of a note's own
 * `#reminder` or of its records, so that a page can stop right before them.
 */
function countChangesBeforeEdit(source: SyncInstance, cursor: number, noteId: string) {
    return instances.run(source, () => getSql().getValue<number>(/*sql*/`SELECT COUNT(*)
        FROM entity_changes WHERE isSynced = 1 AND id > ? AND id < (
            SELECT MIN(changes.id) FROM entity_changes AS changes
            JOIN attributes ON attributes.attributeId = changes.entityId
            WHERE changes.entityName = 'attributes' AND attributes.noteId = ?
                AND attributes.name IN ('reminder', ?))`,
    [ cursor, noteId, RECORD_LABEL ]));
}
