import {
    type EntityChange,
    type EntityChangeRecord,
    REMINDER_HANDLER,
    REMINDER_PRODUCER_NAME
} from "@triliumnext/commons";
import { parseLocalDateTime } from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import ReminderInstances from "../../test/reminder_instances.js";
import type { SyncInstance } from "../../test/sync_instances.js";
import entityChangesService from "../entity_changes.js";
import getInstanceId from "../instance_id.js";
import notes from "../notes.js";
import { getNotificationService } from "../notifications/index.js";
import { formatUtcDateTime, parseContent } from "../notifications/model.js";
import * as store from "../notifications/store.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import { RECORD_LABEL } from "./activation.js";
import {
    type AnswerContext,
    type CardRef,
    dismissCard,
    snoozeCard,
    toCardRef
} from "./answers.js";
import { createReminder, removeReminder } from "./api.js";
import reminderHooks, { NO_REMINDER_RULES, type ReminderHooks } from "./hooks.js";
import { MARK_LABEL, parseReminderMark } from "./marks.js";
import { buildLiveCard, REMINDER_PRODUCER } from "./payload.js";
import { FIRST_SYNC_WAIT_MS } from "./service.js";
import { parseReminderState, STATE_LABEL } from "./state.js";

const ZONE = "Europe/Bucharest";
const HONOLULU = "Pacific/Honolulu";
const KIRITIMATI = "Pacific/Kiritimati";
/** From this instant on, the zone data of `withOtherZoneData()` keep summer time in the zone. */
const OTHER_ZONE_DATA_FROM = Date.UTC(2026, 11, 1);
/** 06:00 in the zone. */
const START = Date.UTC(2026, 11, 14, 4, 0, 0);
/** 09:00 on 14 December in the zone. */
const DUE = Date.UTC(2026, 11, 14, 7, 0, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The tables of a card: its generations, their marks and their private texts. */
const CARD_TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];

let instances: ReminderInstances;
let server: SyncInstance;
/** The instances that run as a version before reminders: the rules of `hooks.ts` do nothing. */
let olderVersions: Set<SyncInstance>;

beforeEach(() => {
    instances = new ReminderInstances(START);
    server = instances.server;
    olderVersions = new Set();
    const run = instances.run.bind(instances);
    instances.run = <T>(instance: SyncInstance, fn: () => T) => run(instance, () =>
        olderVersions.has(instance) ? withRules(NO_REMINDER_RULES, fn) : fn());
    instances.run(server, () => optionService.setOption("reminderTimeZone", ZONE));
});

afterEach(() => {
    instances.dispose();
    vi.restoreAllMocks();
});

describe("instances that raise by themselves", () => {
    it("raise one generation on a server and a desktop that both run, alerted once on each (1)",
        () => {
            const desktop = instances.create("desktop");
            const noteId = createNote(server, "Dentist", "2026-12-14 09:00");
            instances.converge(desktop);
            instances.startServices(server);
            instances.startServices(desktop);
            endFirstSyncWait([ server, desktop ]);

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
        endFirstSyncWait([ server, desktop ]);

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

describe("a recurrence exception", () => {
    it("withdraws the card of the occurrence it skips, and raises none for a skipped date", () => {
        const noteId = instances.run(server, () => {
            const entry = createChild("root", "Standup");
            entry.setLabel("startDate", "2026-12-14");
            entry.setLabel("startTime", "09:00");
            entry.setLabel("recurrence", "RRULE:FREQ=DAILY");
            entry.addLabel("reminder", "");
            entry.addLabel("recurrenceException", "2026-12-15");
            return entry.noteId;
        });
        instances.startServices(server);
        moveTo(DUE, [ server ]);
        const occurrences = () => cardsOf(server, noteId)
            .map(({ tag, form }) => `${form} ${parseReminderTag(tag ?? "")?.occurrence}`);
        expect(occurrences()).toEqual([ "due 2026-12-14T09:00" ]);

        instances.run(server, () =>
            becca.getNoteOrThrow(noteId).addLabel("recurrenceException", "2026-12-14"));
        instances.tick(server);
        // The entry takes the row of the card it withdraws.
        expect(occurrences()).toEqual([ "withdrawn 2026-12-14T09:00" ]);

        moveTo(DUE + DAY, [ server ]);
        expect(liveCardsOf(server, noteId)).toEqual([]);
        moveTo(DUE + 2 * DAY, [ server ]);
        expect(occurrences().at(-1)).toBe("due 2026-12-16T09:00");

        // The snooze of a skipped occurrence ends too.
        const [ card ] = liveCardsOf(server, noteId);
        answerOn(server, (context) => snoozeCard(refOf(card), { duration: "3h" }, context));
        instances.run(server, () =>
            becca.getNoteOrThrow(noteId).addLabel("recurrenceException", "2026-12-16"));
        for (let hours = 0; hours < 24; hours++) {
            moveTo(DUE + 2 * DAY + hours * HOUR, [ server ]);
            expect(liveCardsOf(server, noteId), `${hours} h`).toEqual([]);
        }
        moveTo(DUE + 3 * DAY, [ server ]);
        expect(occurrences().at(-1)).toBe("due 2026-12-17T09:00");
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

describe("an answer that sync brings in parts", () => {
    it("sends nothing when there is nothing to send, or the selection takes none of it", () => {
        const desktop = instances.create("desktop");
        startWith([ desktop ]);
        expect(instances.pushSelected(desktop, () => true)).toBe(0);

        const desktopNoteId = createNote(desktop, "Optician", "2026-12-15 10:00");
        const serverNoteId = createNote(server, "Barber", "2026-12-16 11:00");
        expect(instances.pushSelected(desktop, () => false)).toBe(0);
        expect(instances.pullSelected(desktop, () => false)).toBe(0);
        expect(instances.run(server, () => becca.getNote(desktopNoteId))).toBeNull();
        expect(instances.run(desktop, () => becca.getNote(serverNoteId))).toBeNull();
    });

    it("lets the receiver demote its own card with the answer's generation, the label first (5)",
        () => {
            const desktop = instances.create("desktop");
            const noteId = startWith([ desktop ]);
            const card = answerAfterDue(desktop, noteId, (context, ref) =>
                snoozeCard(ref, { duration: "10m" }, context));
            const demoted = cardsOf(desktop, noteId);
            expect(demoted.map(({ form }) => form)).toEqual([ "snoozed" ]);
            expect(cardsOf(server, noteId)).toEqual([ card ]);

            expect(instances.pushSelected(desktop, isStateRecord)).toBe(1);
            instances.tick(server);
            expect(cardsOf(server, noteId)).toEqual(demoted);

            instances.converge(desktop);
            settle([ server, desktop ]);
            for (const instance of [ server, desktop ]) {
                expect(cardsOf(instance, noteId), instance.name).toEqual(demoted);
                expect(statesOf(instance, noteId), instance.name)
                    .toEqual(statesOf(desktop, noteId));
            }
        });

    it("reads a snooze from its demoted card that comes first, writes nothing, and raises its "
        + "return from the tag alone (6)", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        answerAfterDue(desktop, noteId, (context, ref) =>
            snoozeCard(ref, { duration: "2h" }, context));
        const untilMs = untilOf(desktop, noteId);
        const lastChangeId = getLastChangeId(server);

        instances.pushSelected(desktop, isCardRecord);
        settle([ server ]);
        expect(cardsOf(server, noteId)).toEqual(cardsOf(desktop, noteId));
        expect(statesOf(server, noteId)).toEqual([]);
        // The snooze keeps the slot of its reminder.
        expect(instances.getServices(server).reminders.getSlotCount()).toBe(1);
        expect(countOwnChanges(server, lastChangeId)).toBe(0);

        moveTo(untilMs, [ server ]);
        expect(cardsOf(server, noteId).at(-1)).toMatchObject({ form: "return",
            raisedAt: formatUtcDateTime(untilMs) });
        expect(statesOf(server, noteId)).toEqual([]);
    });

    it("raises nothing where only the erasure of the answered card has arrived, and takes the "
        + "demoted card and the label after it (7)", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        answerAfterDue(desktop, noteId, (context, ref) =>
            snoozeCard(ref, { duration: "10m" }, context));
        const lastChangeId = getLastChangeId(server);

        expect(instances.pushSelected(desktop, ({ entityChange }) =>
            entityChange.entityName === "notifications" && !!entityChange.isErased)).toBe(1);
        settle([ server ]);
        expect(cardsOf(server, noteId)).toEqual([]);
        expect(countOwnChanges(server, lastChangeId)).toBe(0);

        instances.converge(desktop);
        settle([ server, desktop ]);
        expect(cardsOf(server, noteId)).toEqual(cardsOf(desktop, noteId));
        expect(statesOf(server, noteId)).toEqual(statesOf(desktop, noteId));
        expect(countOwnChanges(server, lastChangeId)).toBe(0);
    });

    it("reads until when from the newest demoted card, when the rows of two snoozes come "
        + "before the label (8)", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        answerAfterDue(desktop, noteId, (context, ref) =>
            snoozeCard(ref, { duration: "10m" }, context));
        const firstUntil = untilOf(desktop, noteId);
        settle([ desktop ]);
        moveTo(firstUntil, [ desktop ]);
        const back = cardsOf(desktop, noteId).at(-1);
        expect(back?.form).toBe("return");
        moveTo(firstUntil + MINUTE, [ desktop ]);
        answerOn(desktop, (context) => snoozeCard(refOf(back), { duration: "2h" }, context));
        const untilMs = untilOf(desktop, noteId);
        settle([ desktop ]);
        const lastChangeId = getLastChangeId(server);

        instances.pushSelected(desktop, isCardRecord);
        settle([ server ]);
        const newest = cardsOf(server, noteId).at(-1);
        expect(newest).toEqual(cardsOf(desktop, noteId).at(-1));
        expect(parseReminderTag(newest?.tag ?? "")).toMatchObject({ form: "snoozed", untilMs });
        expect(statesOf(server, noteId)).toEqual([]);
        expect(countOwnChanges(server, lastChangeId)).toBe(0);

        moveTo(untilMs, [ server ]);
        expect(cardsOf(server, noteId).at(-1)).toMatchObject({ form: "return",
            raisedAt: formatUtcDateTime(untilMs) });
    });
});

describe("a snooze that ends", () => {
    it("raises its return on every instance, live with its buttons, and alerts each (9)", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        answerAfterDue(desktop, noteId, (context, ref) =>
            snoozeCard(ref, { duration: "10m" }, context));
        const untilMs = untilOf(desktop, noteId);
        instances.converge(desktop);
        settle([ server, desktop ]);

        moveTo(untilMs, [ server, desktop ]);
        const back = cardsOf(desktop, noteId).at(-1);
        expect(back).toMatchObject({ form: "return", raisedAt: formatUtcDateTime(untilMs) });
        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, noteId).at(-1), instance.name).toEqual(back);
            expect(rowOf(instance, back), instance.name).toMatchObject({ type: "persistent",
                attentionLevel: "medium", handler: REMINDER_HANDLER,
                actions: [ "snooze", "dismiss" ] });
            expect(isHeldOn(instance, noteId), instance.name).toBe(false);
            expect(alertsOf(instance), instance.name).toContain(back?.notificationId);
        }
    });

    it.each([ "the label", "the rows" ])("shows the later of two returns of one card on both "
        + "devices, live, with %s delivered first (10)", (first) => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        answerAfterDue(desktop, noteId, (context, ref) =>
            snoozeCard(ref, { duration: "9m" }, context));
        const laterUntil = untilOf(desktop, noteId);
        moveTo(DUE + 2 * MINUTE, [ server, desktop ]);
        const [ serverCard ] = cardsOf(server, noteId);
        answerOn(server, (context) => snoozeCard(refOf(serverCard), { duration: "3m" },
            context));
        const earlierUntil = untilOf(server, noteId);
        const winner = statesOf(server, noteId);
        moveTo(earlierUntil, [ server, desktop ]);
        moveTo(laterUntil, [ server, desktop ]);
        const later = cardsOf(desktop, noteId).at(-1);
        expect(later).toMatchObject({ form: "return", raisedAt: formatUtcDateTime(laterUntil) });
        expect(cardsOf(server, noteId).at(-1)).toMatchObject({ form: "return",
            raisedAt: formatUtcDateTime(earlierUntil) });
        const changeIds = [ getLastChangeId(server), getLastChangeId(desktop) ];

        instances.pushSelected(desktop, first === "the label" ? isStateRecord : isCardRecord);
        settle([ server ]);
        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const [ index, instance ] of [ server, desktop ].entries()) {
            expect(cardsOf(instance, noteId).at(-1), instance.name).toEqual(later);
            expect(isHeldOn(instance, noteId), instance.name).toBe(false);
            expect(countOwnCardWrites(instance, changeIds[index]), instance.name).toBe(0);
            // The later answer stays: the server's Snooze, whose return came first.
            expect(statesOf(instance, noteId), instance.name).toEqual(winner);
        }
    });
});

describe("two answers to one card before a sync", () => {
    it.each([ [ "a later Dismiss", MINUTE ], [ "a Dismiss with the same at", 0 ] ])(
        "keep the answer that wins in the label on both, and rewrite no card, with %s (12)",
        (_name, gapMs) => {
            const desktop = instances.create("desktop");
            const noteId = startWith([ desktop ]);
            answerAfterDue(desktop, noteId, (context, ref) =>
                snoozeCard(ref, { duration: "10m" }, context));
            const untilMs = untilOf(desktop, noteId);
            instances.advance(gapMs);
            const [ serverCard ] = cardsOf(server, noteId);
            answerOn(server, (context) => dismissCard(refOf(serverCard), {}, context));
            const changeIds = [ getLastChangeId(server), getLastChangeId(desktop) ];

            instances.converge(desktop);
            settle([ server, desktop ]);
            const winner = gapMs > 0 ? "dismissed" : "snoozed";
            for (const [ index, instance ] of [ server, desktop ].entries()) {
                expect(statesOf(instance, noteId).map(parseState).map(({ kind }) => kind),
                    instance.name).toEqual([ winner ]);
                expect(cardsOf(instance, noteId), instance.name).toEqual(cardsOf(server, noteId));
                expect(countOwnCardWrites(instance, changeIds[index]), instance.name).toBe(0);
            }

            // Sync keeps either demoted row, and only a Snooze that won comes back at its end.
            moveTo(untilMs, [ server, desktop ]);
            for (const instance of [ server, desktop ]) {
                expect(liveCardsOf(instance, noteId).map(({ raisedAt }) => raisedAt),
                    instance.name).toEqual(gapMs > 0 ? [] : [ formatUtcDateTime(untilMs) ]);
            }
        });

    it("keep a Snooze's return live where a Dismiss with the same at has not met the Snooze's "
        + "state yet, and send no erasure upstream (13)", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        answerAfterDue(desktop, noteId, (context, ref) =>
            snoozeCard(ref, { duration: "10m" }, context));
        const [ serverCard ] = cardsOf(server, noteId);
        answerOn(server, (context) => dismissCard(refOf(serverCard), {}, context));
        const untilMs = untilOf(desktop, noteId);
        settle([ server, desktop ]);
        moveTo(untilMs, [ desktop ]);
        const back = cardsOf(desktop, noteId).at(-1);
        expect(back?.form).toBe("return");
        const lastChangeId = getLastChangeId(server);

        instances.pushSelected(desktop, isCardRecord);
        settle([ server ]);
        expect(cardsOf(server, noteId).at(-1)).toEqual(back);
        expect(statesOf(server, noteId).map(parseState).map(({ kind }) => kind))
            .toEqual([ "dismissed" ]);
        expect(countOwnCardWrites(server, lastChangeId)).toBe(0);

        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, noteId).at(-1), instance.name).toEqual(back);
            expect(isHeldOn(instance, noteId), instance.name).toBe(false);
            expect(statesOf(instance, noteId).map(parseState).map(({ kind }) => kind),
                instance.name).toEqual([ "snoozed" ]);
        }
        expect(countOwnCardWrites(server, lastChangeId)).toBe(0);
    });
});

describe("a client of an older version", () => {
    it("cannot bring back a Snooze over a Dismiss that stored no demoted card, also after "
        + "restarts (16)", () => {
        const desktop = instances.create("desktop");
        const older = instances.create("older");
        olderVersions.add(older);
        const noteId = createNote(server, "Dentist", "2026-12-14 09:00");
        for (const client of [ desktop, older ]) {
            instances.converge(client);
        }
        instances.startServices(server);
        instances.startServices(desktop);
        answerAfterDue(desktop, noteId, (context, ref) =>
            snoozeCard(ref, { duration: "10m" }, context));
        const untilMs = untilOf(desktop, noteId);
        for (const client of [ desktop, older ]) {
            instances.converge(client);
        }
        settle([ server, desktop ]);
        moveTo(untilMs, [ server, desktop ]);
        const back = cardsOf(desktop, noteId).at(-1);
        expect(back?.form).toBe("return");

        // The budget is used up, so the Dismiss erases the card instead of demoting it.
        moveTo(untilMs + MINUTE, [ server, desktop ]);
        vi.spyOn(instances.getServices(desktop).notifications, "create")
            .mockReturnValueOnce({ outcome: "overBudget", notification: null });
        answerOn(desktop, (context) => dismissCard(refOf(back), {}, context));
        vi.restoreAllMocks();
        expect(cardsOf(desktop, noteId)).toEqual([]);
        instances.advance(MINUTE);
        saveStateAgain(older, noteId);

        for (const client of [ older, desktop, older ]) {
            instances.converge(client);
        }
        settle([ server, desktop ]);
        for (const instance of [ server, desktop, older ]) {
            expect(statesOf(instance, noteId).map(parseState).map(({ kind }) => kind),
                instance.name).toEqual([ "dismissed" ]);
        }
        for (const instance of [ server, desktop ]) {
            instances.restartServices(instance);
        }
        moveTo(DUE + 2 * HOUR, [ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(liveCardsOf(instance, noteId), instance.name).toEqual([]);
            expect(statesOf(instance, noteId).map(parseState).map(({ kind }) => kind),
                instance.name).toEqual([ "dismissed" ]);
        }
    });

    it("puts a card away on every instance by erasing it, and the next occurrence comes as "
        + "usual (46)", () => {
        const older = instances.create("older");
        olderVersions.add(older);
        const noteId = createNote(server, "Stand-up", "2026-12-14 09:00 RRULE:FREQ=DAILY");
        instances.startServices(server);
        moveTo(DUE, [ server ]);
        const [ card ] = cardsOf(server, noteId);
        instances.converge(older);
        instances.run(older, () => getNotificationService().dismiss([ refOf(card) ], "force"));
        const lastChangeId = getLastChangeId(server);

        instances.converge(older);
        settle([ server ]);
        expect(cardsOf(server, noteId)).toEqual([]);
        expect(statesOf(server, noteId)).toEqual([]);
        expect(countOwnChanges(server, lastChangeId)).toBe(0);

        moveTo(DUE + DAY, [ server ]);
        expect(cardsOf(server, noteId).map(({ raisedAt, form }) => [ raisedAt, form ]))
            .toEqual([ [ formatUtcDateTime(DUE + DAY), "due" ] ]);
    });

    it("leaves a reminder coming back when it saves the state again or deletes it (47)", () => {
        const desktop = instances.create("desktop");
        const older = instances.create("older");
        olderVersions.add(older);
        const saved = createNote(server, "Saved", "2026-12-14 09:00");
        const deleted = createNote(server, "Deleted", "2026-12-14 09:00");
        for (const client of [ desktop, older ]) {
            instances.converge(client);
        }
        instances.startServices(server);
        instances.startServices(desktop);
        moveTo(DUE, [ server, desktop ]);
        moveTo(DUE + MINUTE, [ server, desktop ]);
        for (const noteId of [ saved, deleted ]) {
            const [ card ] = cardsOf(desktop, noteId);
            answerOn(desktop, (context) => snoozeCard(refOf(card), { duration: "10m" },
                context));
        }
        const state = statesOf(desktop, saved);
        const untilMs = untilOf(desktop, saved);
        expect(untilOf(desktop, deleted)).toBe(untilMs);
        for (const client of [ desktop, older ]) {
            instances.converge(client);
        }

        instances.advance(MINUTE);
        saveStateAgain(older, saved);
        instances.run(older, () => {
            for (const label of becca.getNoteOrThrow(deleted).getOwnedLabels(STATE_LABEL)) {
                label.markAsDeleted();
            }
        });
        for (const client of [ older, desktop ]) {
            instances.converge(client);
        }
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(statesOf(instance, saved), instance.name).toEqual(state);
            expect(statesOf(instance, deleted), instance.name).toEqual([]);
        }

        // The demoted card still says until when.
        moveTo(untilMs, [ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            for (const noteId of [ saved, deleted ]) {
                expect(cardsOf(instance, noteId).at(-1), instance.name).toMatchObject({
                    form: "return", raisedAt: formatUtcDateTime(untilMs) });
            }
        }
    });
});

describe("a definition that sync brings in parts", () => {
    it("keeps a description edited on one device and a Snooze given on another, and the "
        + "return shows the new text (17)", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ], "2026-12-14 09:00 | Call");
        moveTo(DUE, [ server, desktop ]);
        moveTo(DUE + MINUTE, [ server, desktop ]);
        instances.run(desktop, () => setReminder(noteId, "2026-12-14 09:00 | Call the clinic"));
        instances.tick(desktop);
        const [ serverCard ] = cardsOf(server, noteId);
        answerOn(server, (context) => snoozeCard(refOf(serverCard), { duration: "10m" },
            context));
        const untilMs = untilOf(server, noteId);

        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(instances.run(instance, () => becca.getNoteOrThrow(noteId)
                .getOwnedLabelValue("reminder")), instance.name)
                .toBe("2026-12-14 09:00 | Call the clinic");
            expect(statesOf(instance, noteId).map(parseState).map(({ kind }) => kind),
                instance.name).toEqual([ "snoozed" ]);
        }
        moveTo(untilMs, [ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            const back = cardsOf(instance, noteId).at(-1);
            expect(back?.form, instance.name).toBe("return");
            expect(rowOf(instance, back)?.description, instance.name).toBe("Call the clinic");
        }
    });

    it("holds the cards of a reminder whose label comes last, writes and alerts nothing, and "
        + "reads them when the label comes (18)", () => {
        const desktop = instances.create("desktop");
        instances.converge(desktop);
        instances.startServices(server);
        instances.startServices(desktop);
        const noteId = createNote(desktop, "Dentist", "2026-12-14 09:00 | Call");
        answerAfterDue(desktop, noteId, (context, ref) =>
            snoozeCard(ref, { duration: "10m" }, context));
        const untilMs = untilOf(desktop, noteId);
        settle([ desktop ]);
        moveTo(untilMs, [ server, desktop ]);
        const back = cardsOf(desktop, noteId).at(-1);
        expect(back?.form).toBe("return");
        moveTo(untilMs + MINUTE, [ server, desktop ]);
        instances.run(desktop, () => setReminder(noteId, "2026-12-14 09:00 | Call the clinic"));
        instances.tick(desktop);
        const lastChangeId = getLastChangeId(server);

        instances.pushSelected(desktop, (record) => !isReminderRecord(record));
        settle([ server ]);
        // Longer than the grace time of a channel, with the timers of the server run.
        moveTo(DUE + 30 * MINUTE, [ server ]);
        settle([ server ]);
        expect(cardsOf(server, noteId).at(-1)).toEqual(back);
        expect(isHeldOn(server, noteId)).toBe(true);
        expect(statesOf(server, noteId)).toEqual(statesOf(desktop, noteId));
        expect(countOwnChanges(server, lastChangeId)).toBe(0);
        expect(alertsOf(server)).toEqual([]);

        instances.converge(desktop);
        settle([ server ]);
        expect(cardsOf(server, noteId).at(-1)).toEqual(back);
        expect(isHeldOn(server, noteId)).toBe(false);
        expect(statesOf(server, noteId)).toEqual(statesOf(desktop, noteId));
        expect(countOwnChanges(server, lastChangeId)).toBe(0);
        expect(alertsOf(server)).toEqual([]);
    });

    it("holds a card that comes before the option of its zone, and withdraws nothing (19)", () => {
        instances.run(server, () => optionService.setOption("reminderTimeZone", ""));
        const desktop = instances.create("desktop");
        const noteId = createNote(server, "Dentist", "2026-12-14 09:00");
        instances.converge(desktop);
        instances.startServices(server);
        instances.startServices(desktop);
        instances.run(desktop, () => optionService.setOption("reminderTimeZone", ZONE));
        moveTo(DUE, [ server, desktop ]);
        const [ card ] = cardsOf(desktop, noteId);
        expect(cardsOf(server, noteId)).toEqual([]);
        const lastChangeId = getLastChangeId(server);

        instances.pushSelected(desktop, isCardRecord);
        settle([ server ]);
        expect(cardsOf(server, noteId)).toEqual([ card ]);
        expect(isHeldOn(server, noteId)).toBe(true);
        expect(countOwnChanges(server, lastChangeId)).toBe(0);

        instances.converge(desktop);
        settle([ server ]);
        expect(cardsOf(server, noteId)).toEqual([ card ]);
        expect(isHeldOn(server, noteId)).toBe(false);
        expect(countOwnChanges(server, lastChangeId)).toBe(0);
    });

    it("holds a card between two batches of a save that moves its reminder to another label, "
        + "and keeps one generation and one alert (20)", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        moveTo(DUE, [ server, desktop ]);
        const [ card ] = cardsOf(server, noteId);
        expect(alertsOf(server)).toEqual([ card.notificationId ]);
        moveTo(DUE + MINUTE, [ server, desktop ]);
        instances.run(desktop, () => getSql().transactional(() => {
            removeLabels(noteId, "reminder", "2026-12-14 09:00");
            becca.getNoteOrThrow(noteId).addLabel("reminder", "2026-12-14 09:00");
        }));
        instances.tick(desktop);
        expect(cardsOf(desktop, noteId)).toEqual([ card ]);

        // The removal of the old label in one batch, the new label in the next.
        expect(instances.pushSelected(desktop, (record) => isReminderRecord(record)
            && !!(record.entity as { isDeleted?: number } | undefined)?.isDeleted)).toBe(1);
        settle([ server ]);
        expect(cardsOf(server, noteId)).toEqual([ card ]);
        expect(isHeldOn(server, noteId)).toBe(true);

        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, noteId), instance.name).toEqual([ card ]);
            expect(isHeldOn(instance, noteId), instance.name).toBe(false);
        }
        expect(alertsOf(server)).toEqual([ card.notificationId ]);
    });
});

describe("a start or a zone set back", () => {
    it("brings a withdrawn card back with its mark on a device that received only the "
        + "withdrawal and the erasure of the card (22)", () => {
        const desktop = instances.create("desktop");
        const seen = createNote(server, "Seen", "2026-12-14 09:00");
        const unseen = createNote(server, "Unseen", "2026-12-14 09:00");
        instances.converge(desktop);
        instances.startServices(server);
        instances.startServices(desktop);
        moveTo(DUE, [ server, desktop ]);
        const [ seenCard ] = cardsOf(desktop, seen);
        instances.run(desktop, () => instances.getServices(desktop).notifications
            .setState([ refOf(seenCard) ], "seen"));
        moveTo(DUE + MINUTE, [ server, desktop ]);
        instances.run(desktop, () => {
            setReminder(seen, "2026-12-15 09:00");
            setReminder(unseen, "2026-12-15 09:00");
        });
        instances.tick(desktop);
        expect(countForms(desktop, [ seen, unseen ])).toEqual({ withdrawn: 2 });

        instances.pushSelected(desktop, isCardRecord);
        settle([ server ]);
        const broughtBack = [ cardsOf(server, seen).at(-1), cardsOf(server, unseen).at(-1) ];
        expect(broughtBack.map((card) => [ card?.form, card?.raisedAt ])).toEqual([
            [ "back", formatUtcDateTime(DUE + 2) ], [ "back", formatUtcDateTime(DUE + 2) ] ]);
        expect(broughtBack.map((card) => markOf(server, card))).toEqual([ "seen", null ]);

        instances.run(desktop, () => {
            setReminder(seen, "2026-12-14 09:00");
            setReminder(unseen, "2026-12-14 09:00");
        });
        instances.tick(desktop);
        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            const cards = [ cardsOf(instance, seen).at(-1), cardsOf(instance, unseen).at(-1) ];
            expect(cards, instance.name).toEqual(broughtBack);
            expect(cards.map((card) => markOf(instance, card)), instance.name)
                .toEqual([ "seen", null ]);
        }
    });

    it.each([
        [ "zone", "reminderTimeZone", "Asia/Tokyo", ZONE, "2026-12-14 09:00" ],
        [ "all-day time", "reminderAllDayTime", "10:00", "09:00", "2026-12-14" ]
    ] as const)("answers a card that came back after the %s was set back by its exact time, also "
        + "where the label comes before the rows, and keeps an answered occurrence answered (22)",
    (_name, option, other, original, reminder) => {
        const desktop = instances.create("desktop");
        const pending = createNote(server, "Pending", reminder);
        const answered = createNote(server, "Answered", reminder);
        instances.converge(desktop);
        instances.startServices(server);
        instances.startServices(desktop);
        answerAfterDue(desktop, answered, (context, ref) => dismissCard(ref, {}, context));
        instances.converge(desktop);
        settle([ server, desktop ]);

        for (const value of [ other, original ]) {
            instances.run(desktop, () => optionService.setOption(option, value));
            instances.tick(desktop);
        }
        instances.converge(desktop);
        settle([ server, desktop ]);
        const back = cardsOf(desktop, pending).at(-1);
        expect(back).toMatchObject({ form: "back", raisedAt: formatUtcDateTime(DUE + 2) });
        expect(cardsOf(server, pending).at(-1)).toEqual(back);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, answered).at(-1)?.form, instance.name).toBe("dismissed");
        }

        answerOn(desktop, (context) => dismissCard(refOf(back), {}, context));
        const demoted = cardsOf(desktop, pending).at(-1);
        expect(demoted).toMatchObject({ form: "dismissed",
            raisedAt: formatUtcDateTime(DUE + 3) });
        expect(instances.pushSelected(desktop, isStateRecord)).toBe(1);
        instances.tick(server);
        expect(cardsOf(server, pending).at(-1)).toEqual(demoted);
        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, pending).at(-1), instance.name).toEqual(demoted);
            expect(parseState(statesOf(instance, pending)[0]), instance.name)
                .toMatchObject({ kind: "dismissed", answeredMs: DUE + 2 });
            expect(liveCardsOf(instance, answered), instance.name).toEqual([]);
        }
    });
});

describe("an instance that starts", () => {
    it("holds a stored card whose definition it lacks from its start, and alerts nothing (34)",
        () => {
            const desktop = instances.create("desktop");
            const noteId = createNote(server, "Dentist", "off");
            instances.converge(desktop);
            instances.run(server, () => setReminder(noteId, "2026-12-14 09:00", "off"));
            instances.startServices(server);
            moveTo(DUE, [ server ]);
            const [ card ] = cardsOf(server, noteId);
            expect(instances.pullSelected(desktop, isCardRecord)).toBeGreaterThan(0);
            expect(cardsOf(desktop, noteId)).toEqual([ card ]);
            const lastChangeId = getLastChangeId(desktop);

            instances.startServices(desktop);
            settle([ desktop ]);
            expect(isHeldOn(desktop, noteId)).toBe(true);
            expect(alertsOf(desktop)).toEqual([]);
            expect(countOwnChanges(desktop, lastChangeId)).toBe(0);
        });
});

describe("a laptop that sleeps", () => {
    it("wakes, waits for its sync, takes the Dismiss given meanwhile, and raises nothing (3)",
        () => {
            const laptop = instances.create("laptop");
            const phone = instances.create("phone");
            const noteId = startWith([ laptop, phone ]);
            endFirstSyncWait([ server, laptop, phone ]);
            answerAfterDue(phone, noteId, (context, ref) => dismissCard(ref, {}, context));
            instances.converge(phone);
            const lastChangeId = getLastChangeId(laptop);

            moveTo(DUE + HOUR, [ server ]);
            instances.wakeUp(laptop);
            expect(cardsOf(laptop, noteId)).toEqual([]);

            instances.converge(laptop);
            settle([ laptop ]);
            expect(cardsOf(laptop, noteId)).toEqual(cardsOf(phone, noteId));
            expect(liveCardsOf(laptop, noteId)).toEqual([]);
            expect(countOwnCardWrites(laptop, lastChangeId)).toBe(0);
            expect([ ...alertsOf(laptop), ...summariesOf(laptop) ]).toEqual([]);
        });

    it("raises a minute after waking without a network, and demotes its card when the Dismiss "
        + "arrives (4)", () => {
        const laptop = instances.create("laptop");
        const phone = instances.create("phone");
        const noteId = startWith([ laptop, phone ]);
        endFirstSyncWait([ server, laptop, phone ]);
        const card = answerAfterDue(phone, noteId, (context, ref) => dismissCard(ref, {}, context));
        instances.converge(phone);

        moveTo(DUE + HOUR, [ server ]);
        instances.wakeUp(laptop);
        expect(cardsOf(laptop, noteId)).toEqual([]);
        endFirstSyncWait([ laptop ]);
        expect(cardsOf(laptop, noteId)).toEqual([ card ]);
        expect(isHeldOn(laptop, noteId)).toBe(false);
        // An hour late, the card has no alert, and the summary of the wake announces it.
        expect(alertsOf(laptop)).toEqual([]);
        expect(summariesOf(laptop)).toEqual([ 1 ]);

        expect(instances.pullSelected(laptop, isStateRecord)).toBe(1);
        settle([ laptop ]);
        const dismissed = cardsOf(phone, noteId);
        expect(cardsOf(laptop, noteId)).toEqual(dismissed);
        instances.converge(laptop);
        settle([ server, laptop ]);
        for (const instance of [ server, laptop ]) {
            expect(cardsOf(instance, noteId), instance.name).toEqual(dismissed);
            expect(statesOf(instance, noteId), instance.name).toEqual(statesOf(phone, noteId));
        }
    });
});

describe("a series while a device is offline", () => {
    it("is raised by the offline device with the generations of the others, and an answer "
        + "about the later occurrence covers the earlier card where it still shows (11)", () => {
        const desktop = instances.create("desktop");
        const laptop = instances.create("laptop");
        const noteId = startWith([ desktop, laptop ], "2026-12-14 09:00 RRULE:FREQ=DAILY");
        moveTo(DUE, [ server, desktop, laptop ]);
        const first = cardsOf(server, noteId);
        expect(cardsOf(desktop, noteId)).toEqual(first);
        expect(cardsOf(laptop, noteId)).toEqual(first);
        // The laptop is closed before the next occurrence.
        instances.stopServices(laptop);

        moveTo(DUE + DAY, [ server, desktop ]);
        const second = cardsOf(server, noteId);
        expect(second).toMatchObject([
            { id: first[0].id, raisedAt: formatUtcDateTime(DUE + DAY), form: "due" } ]);
        expect(cardsOf(desktop, noteId)).toEqual(second);
        moveTo(DUE + DAY + MINUTE, [ server, desktop ]);
        answerOn(desktop, (context) => dismissCard(refOf(second[0]), {}, context));
        const dismissed = cardsOf(desktop, noteId);
        instances.converge(desktop);
        settle([ server, desktop ]);
        expect(cardsOf(server, noteId)).toEqual(dismissed);

        // The laptop opens, and the answer reaches it before the rows of the cards.
        expect(instances.pullSelected(laptop, isStateRecord)).toBe(1);
        instances.restart(laptop);
        instances.startServices(laptop);
        settle([ laptop ]);
        expect(cardsOf(laptop, noteId).map(({ form }) => form)).toEqual([ "dismissed" ]);

        instances.converge(laptop);
        settle([ server, desktop, laptop ]);
        for (const instance of [ server, desktop, laptop ]) {
            expect(liveCardsOf(instance, noteId), instance.name).toEqual([]);
            expect(cardsOf(instance, noteId).at(-1), instance.name).toEqual(dismissed.at(-1));
            expect(statesOf(instance, noteId), instance.name).toEqual(statesOf(desktop, noteId));
        }
    });
});

describe("a demoted card ahead of its label", () => {
    it("counts the later answer of its tag where the receiver holds an older one, and the "
        + "receiver writes nothing (14)", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        moveTo(DUE, [ server, desktop ]);
        const [ card ] = cardsOf(server, noteId);
        moveTo(DUE + MINUTE, [ server, desktop ]);
        answerOn(server, (context) => snoozeCard(refOf(card), { duration: "30m" }, context));
        const untilMs = untilOf(server, noteId);
        moveTo(DUE + 2 * MINUTE, [ server, desktop ]);
        answerOn(desktop, (context) => dismissCard(refOf(card), {}, context));
        const dismissed = cardsOf(desktop, noteId);
        const lastChangeId = getLastChangeId(server);

        expect(instances.pushSelected(desktop, isCardRecord)).toBeGreaterThan(0);
        settle([ server ]);
        expect(cardsOf(server, noteId)).toEqual(dismissed);
        expect(statesOf(server, noteId).map(parseState).map(({ kind }) => kind))
            .toEqual([ "snoozed" ]);
        moveTo(untilMs + MINUTE, [ server ]);
        expect(liveCardsOf(server, noteId)).toEqual([]);
        expect(countOwnChanges(server, lastChangeId)).toBe(0);

        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, noteId), instance.name).toEqual(dismissed);
            expect(statesOf(instance, noteId).map(parseState).map(({ kind }) => kind),
                instance.name).toEqual([ "dismissed" ]);
        }
        expect(countOwnChanges(server, lastChangeId)).toBe(0);
    });
});

describe("a card that came back from a newer Snooze", () => {
    it("stays live with its buttons where an older Dismiss holds, before the Snooze's state "
        + "arrives, and the receiver sends no demotion and no erasure upstream (15)", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        moveTo(DUE, [ server, desktop ]);
        const [ card ] = cardsOf(server, noteId);
        moveTo(DUE + MINUTE, [ server, desktop ]);
        answerOn(server, (context) => dismissCard(refOf(card), {}, context));
        moveTo(DUE + 2 * MINUTE, [ server, desktop ]);
        answerOn(desktop, (context) => snoozeCard(refOf(card), { duration: "10m" }, context));
        const untilMs = untilOf(desktop, noteId);
        const snoozeAtMs = parseState(statesOf(desktop, noteId)[0]).atMs;
        settle([ desktop ]);
        moveTo(untilMs, [ desktop ]);
        expect(cardsOfId(desktop, noteId, card.id).at(-1)?.form).toBe("return");
        // A change of the zone withdraws the return, and setting it back brings the card back.
        setZone(desktop, "Asia/Tokyo");
        setZone(desktop, ZONE);
        const back = cardsOfId(desktop, noteId, card.id).at(-1);
        expect(back).toMatchObject({ form: "back", raisedAt: formatUtcDateTime(untilMs + 2) });
        expect(parseReminderTag(back?.tag ?? "")).toMatchObject({ atMs: snoozeAtMs,
            lineMs: untilMs });
        const lastChangeId = getLastChangeId(server);

        instances.pushSelected(desktop, isCardRecord);
        settle([ server ]);
        expect(cardsOfId(server, noteId, card.id).at(-1)).toEqual(back);
        expect(instances.getServices(server).reminders.isHeld(cardOrThrow(back))).toBe(false);
        expect(rowOf(server, back)).toMatchObject({ type: "persistent", attentionLevel: "medium",
            handler: REMINDER_HANDLER, actions: [ "snooze", "dismiss" ] });
        expect(statesOf(server, noteId).map(parseState).map(({ kind }) => kind))
            .toEqual([ "dismissed" ]);
        expect(countOwnCardWrites(server, lastChangeId)).toBe(0);

        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOfId(instance, noteId, card.id).at(-1), instance.name).toEqual(back);
            expect(statesOf(instance, noteId).map(parseState).map(({ kind }) => kind),
                instance.name).toEqual([ "snoozed" ]);
        }
        expect(countOwnCardWrites(server, lastChangeId)).toBe(0);
    });
});

describe("a card withdrawn on two instances", () => {
    it.each([ [ "with", true ], [ "without", false ] ])("comes back read on both when the zone "
        + "is set back, the entry %s the mark arriving first (38)", (_name, isMarkFirst) => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        moveTo(DUE, [ server, desktop ]);
        const [ card ] = cardsOf(desktop, noteId);
        setMark(desktop, card, "read");
        moveTo(DUE + MINUTE, [ server, desktop ]);
        // The zone changes on the server, and reaches the desktop before any card row.
        setZone(server, "Asia/Tokyo");
        expect(instances.pullSelected(desktop, isOptionRecord)).toBeGreaterThan(0);
        instances.tick(desktop);
        const entryOf = (instance: SyncInstance) => cardsOfId(instance, noteId, card.id).at(-1);
        expect([ server, desktop ].map((instance) => parseReminderTag(entryOf(instance)?.tag
            ?? ""))).toMatchObject([ { form: "withdrawn", mark: null },
            { form: "withdrawn", mark: "read" } ]);

        if (isMarkFirst) {
            instances.pushSelected(desktop, isCardRecord);
        } else {
            instances.pullSelected(desktop, isCardRecord);
        }
        settle([ server, desktop ]);
        // Sync keeps either entry: the one that arrived last.
        expect(entryOf(server)).toEqual(entryOf(desktop));

        setZone(server, ZONE);
        const back = cardsOfId(server, noteId, card.id).at(-1);
        expect(back).toMatchObject({ form: "back", raisedAt: formatUtcDateTime(DUE + 2) });
        // Without the desktop's entry or label, the card comes back pending first.
        expect(markOf(server, back)).toBe(isMarkFirst ? "read" : null);

        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOfId(instance, noteId, card.id).at(-1), instance.name).toEqual(back);
            expect(markOf(instance, back), instance.name).toBe("read");
            expect(markLabelsOf(instance, noteId), instance.name).toHaveLength(1);
        }
    });
});

describe("a card withdrawn and brought back often", () => {
    it("keeps its line when its time passes into the next second, and the mark of that line "
        + "(22)", () => {
        const noteId = createNote(server, "Dentist", "2026-12-14 09:00");
        instances.startServices(server);
        moveTo(DUE, [ server ]);
        const [ card ] = cardsOf(server, noteId);
        const key = parseReminderTag(card.tag ?? "")?.key ?? "";
        // The card as 499 withdrawals and returns leave it, two milliseconds a cycle.
        instances.run(server, () => {
            const { notifications } = instances.getServices(server);
            notifications.create(buildLiveCard({
                id: card.id, raisedAtMs: DUE + 998, noteId, reminderClass: "reminder",
                isLonghand: false, description: null, group: null,
                tag: { form: "back", key, occurrence: "2026-12-14T09:00", atMs: null, lineMs: DUE },
                note: { isProtected: false, title: "Dentist" },
                occurrence: parseLocalDateTime("2026-12-14T09:00") ?? 0, durationMinutes: null,
                isAllDay: false, edge: "start", hasEndNotification: false, priority: "medium"
            }, { locale: "en", zone: ZONE }), REMINDER_PRODUCER);
            notifications.setState([ { id: card.id, raisedAt: formatUtcDateTime(DUE + 998) } ],
                "seen");
        });
        settle([ server ]);

        for (const zone of [ "Asia/Tokyo", ZONE, "Asia/Tokyo", ZONE ]) {
            setZone(server, zone);
        }
        const back = cardsOfId(server, noteId, card.id).at(-1);
        expect(back).toMatchObject({ form: "back", raisedAt: formatUtcDateTime(DUE + 1002) });
        expect(parseReminderTag(back?.tag ?? "")).toMatchObject({ lineMs: DUE });
        expect(markOf(server, back)).toBe("seen");
        expect(markLabelsOf(server, noteId).map(parseReminderMark)).toMatchObject([
            { lineMs: DUE, mark: "seen" } ]);
    });
});

describe("a card withdrawn on a device that is offline", () => {
    it.each([
        [ "nobody answers", false ], [ "the server answers the card that came back", true ]
    ])("loses its entry to the erasures of withdrawals elsewhere and keeps its mark, when %s "
        + "(39)", (_name, isAnswered) => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        moveTo(DUE, [ server, desktop ]);
        const [ card ] = cardsOf(desktop, noteId);
        setMark(desktop, card, "seen");
        moveTo(DUE + MINUTE, [ server, desktop ]);
        setZone(desktop, "Asia/Tokyo");
        const entry = cardsOfId(desktop, noteId, card.id).at(-1);
        expect(parseReminderTag(entry?.tag ?? "")).toMatchObject({ form: "withdrawn",
            mark: "seen" });

        // The server withdraws the card and brings it back twice, its zone written last.
        for (const zone of [ "Asia/Tokyo", ZONE, "Asia/Tokyo", ZONE ]) {
            setZone(server, zone);
        }
        const back = cardsOfId(server, noteId, card.id).at(-1);
        expect(back).toMatchObject({ form: "back", raisedAt: formatUtcDateTime(DUE + 4) });
        if (isAnswered) {
            answerOn(server, (context) => snoozeCard(refOf(back), { duration: "10m" },
                context));
        }
        const newest = cardsOfId(server, noteId, card.id).at(-1);

        instances.converge(desktop);
        settle([ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            const cards = cardsOfId(instance, noteId, card.id);
            expect(cards.map(({ notificationId }) => notificationId), instance.name)
                .not.toContain(entry?.notificationId);
            expect(cards.at(-1), instance.name).toEqual(newest);
            expect(markLabelsOf(instance, noteId), instance.name).toHaveLength(1);
            // A demoted entry is read; the card that came back takes the label's mark.
            expect(markOf(instance, newest), instance.name).toBe(isAnswered ? "read" : "seen");
            expect(statesOf(instance, noteId), instance.name).toEqual(statesOf(server, noteId));
        }
    });
});

describe("one instant that is two occurrences", () => {
    it("keeps the mark of each occurrence in a label of its own, and each card that comes back "
        + "reads only its own (41)", () => {
        instances.run(server, () => optionService.setOption("reminderTimeZone", HONOLULU));
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ], "2026-12-14 09:00 RRULE:FREQ=DAILY");
        // 09:00 on the 14th in Honolulu, and on the 15th in Kiritimati.
        const dueMs = Date.UTC(2026, 11, 14, 19, 0, 0);
        moveTo(dueMs, [ server ]);
        const [ honolulu ] = cardsOf(server, noteId);
        setMark(server, honolulu, "seen");
        setZone(server, KIRITIMATI);
        const kiritimati = liveCardsOf(server, noteId).find(({ id }) => id !== honolulu.id);
        expect(kiritimati).toMatchObject({ raisedAt: formatUtcDateTime(dueMs) });
        setMark(server, kiritimati, "read");

        setZone(server, HONOLULU);
        const honoluluBack = cardsOfId(server, noteId, honolulu.id).at(-1);
        expect(honoluluBack?.form).toBe("back");
        expect(markOf(server, honoluluBack)).toBe("seen");
        setZone(server, KIRITIMATI);
        const kiritimatiBack = cardsOfId(server, noteId, kiritimati?.id ?? "").at(-1);
        expect(kiritimatiBack?.form).toBe("back");
        expect(markOf(server, kiritimatiBack)).toBe("read");
        expect(markLabelsOf(server, noteId).map(parseReminderMark)).toMatchObject([
            { occurrence: "2026-12-14T09:00", lineMs: dueMs, mark: "seen" },
            { occurrence: "2026-12-15T09:00", lineMs: dueMs, mark: "read" } ]);

        instances.converge(desktop);
        settle([ desktop ]);
        expect(markLabelsOf(desktop, noteId)).toEqual(markLabelsOf(server, noteId));
        expect(liveCardsOf(desktop, noteId)).toEqual([ kiritimatiBack ]);
        expect(markOf(desktop, kiritimatiBack)).toBe("read");
    });
});

describe("two zones set apart", () => {
    it("lets the instance whose zone lost withdraw its cards, held elsewhere until then, and "
        + "keeps answers under the zone that stayed (42)", () => {
        instances.run(server, () => optionService.setOption("reminderTimeZone", ""));
        const a = instances.create("a");
        const b = instances.create("b");
        const answered = createNote(server, "Answered", "2026-12-14 09:00");
        const pending = createNote(server, "Pending", "2026-12-14 09:00");
        for (const client of [ a, b ]) {
            instances.converge(client);
            instances.startServices(client);
        }
        instances.run(a, () => optionService.setOption("reminderTimeZone", ZONE));
        instances.advance(MINUTE);
        instances.run(b, () => optionService.setOption("reminderTimeZone", "Europe/London"));

        // 09:00 in Bucharest, then in London: each raises under its own IDs.
        moveTo(DUE, [ a, b ]);
        const [ aAnswered ] = cardsOf(a, answered);
        const [ aPending ] = cardsOf(a, pending);
        moveTo(DUE + MINUTE, [ a, b ]);
        answerOn(a, (context) => dismissCard(refOf(aAnswered), {}, context));
        moveTo(DUE + 2 * HOUR, [ a, b ]);
        const [ bPending ] = cardsOf(b, pending);
        expect([ cardsOf(b, answered)[0], bPending ].map((card) => card.raisedAt))
            .toEqual([ formatUtcDateTime(DUE + 2 * HOUR), formatUtcDateTime(DUE + 2 * HOUR) ]);
        expect(bPending.id).not.toBe(aPending.id);

        // London, set later, stays.
        instances.converge(a);
        instances.converge(b);
        settle([ a, b ]);
        expect(instances.getServices(b).reminders.isHeld(aPending)).toBe(true);
        instances.converge(a);
        settle([ a ]);
        // The withdrawals of a reach b by the next sync of each.
        instances.converge(a);
        instances.converge(b);
        settle([ a, b ]);
        for (const instance of [ a, b ]) {
            expect(cardsOfId(instance, pending, aPending.id).at(-1)?.form, instance.name)
                .toBe("withdrawn");
            expect(cardsOfId(instance, pending, bPending.id), instance.name)
                .toEqual([ bPending ]);
            expect(liveCardsOf(instance, answered), instance.name).toEqual([]);
            expect(statesOf(instance, answered).map(parseState).map(({ kind }) => kind),
                instance.name).toEqual([ "dismissed" ]);
        }
    });
});

describe("a zone that moves due times", () => {
    it.each([
        [ "earlier", "Asia/Tokyo", Date.UTC(2026, 11, 15, 0, 0, 0),
            Date.UTC(2026, 11, 15, 0, 0, 0) ],
        [ "later", "America/New_York", Date.UTC(2026, 11, 14, 14, 0, 0),
            Date.UTC(2026, 11, 15, 14, 0, 0) ]
    ])("raises under new IDs, and keeps an answered occurrence answered, with due times %s (43)",
        (_name, zone, pendingDueMs, answeredDueMs) => {
            const answered = createNote(server, "Answered", "2026-12-14 09:00 RRULE:FREQ=DAILY");
            const pending = createNote(server, "Pending", "2026-12-14 09:00 RRULE:FREQ=DAILY");
            instances.startServices(server);
            // 09:00 on the 15th in Bucharest.
            moveTo(DUE + DAY, [ server ]);
            const [ answeredCard ] = cardsOf(server, answered);
            const [ pendingCard ] = cardsOf(server, pending);
            answerOn(server, (context) => dismissCard(refOf(answeredCard), {}, context));

            // The current occurrence under the new zone comes before the old generation.
            setZone(server, zone);
            expect(cardsOfId(server, pending, pendingCard.id).at(-1)?.form).toBe("withdrawn");
            expect(cardsOf(server, pending).filter(({ id }) => id !== pendingCard.id)
                .map(({ raisedAt, form }) => [ raisedAt, form ]))
                .toEqual([ [ formatUtcDateTime(pendingDueMs), "due" ] ]);

            moveTo(answeredDueMs + MINUTE, [ server ]);
            expect(liveCardsOf(server, answered)).toEqual([]);
            moveTo(answeredDueMs + DAY, [ server ]);
            expect(liveCardsOf(server, answered).map(({ id, raisedAt }) =>
                [ id === answeredCard.id, raisedAt ]))
                .toEqual([ [ false, formatUtcDateTime(answeredDueMs + DAY) ] ]);
        });
});

describe("a device whose clock runs ahead", () => {
    it("raises early with the right raisedAt, which the others show at once and do not raise "
        + "again (44)", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        endFirstSyncWait([ server, desktop ]);
        desktop.clockOffsetMs = 20 * MINUTE;

        // 08:40 by the server's clock and 09:00 by the desktop's, in the zone.
        instances.advance(DUE - 20 * MINUTE + 30_000 - getServerTime());
        instances.tick(desktop);
        const raised = cardsOf(desktop, noteId);
        expect(raised.map(({ raisedAt, form }) => [ raisedAt, form ]))
            .toEqual([ [ formatUtcDateTime(DUE), "due" ] ]);
        expect(cardsOf(server, noteId)).toEqual([]);

        instances.converge(desktop);
        settle([ server ]);
        const lastChangeId = getLastChangeId(server);
        expect(instances.run(server, () => instances.getServices(server).notifications
            .getById(raised[0].id)?.notificationId)).toBe(raised[0].notificationId);
        expect(isHeldOn(server, noteId)).toBe(false);

        instances.advance(DUE + MINUTE - getServerTime());
        settle([ server, desktop ]);
        expect(cardsOf(server, noteId)).toEqual(raised);
        expect(countOwnCardWrites(server, lastChangeId)).toBe(0);
    });
});

describe("a new device", () => {
    it("raises after its first sync what no device answered, with the generations that the "
        + "others hold (45)", () => {
        const desktop = instances.create("desktop");
        const answered = createNote(server, "Answered", "2026-12-14 09:00");
        const pending = createNote(server, "Pending", "2026-12-14 09:00");
        const later = createNote(server, "Later", "2026-12-14 09:30");
        instances.converge(desktop);
        instances.startServices(desktop);
        endFirstSyncWait([ desktop ]);
        moveTo(DUE, [ desktop ]);
        moveTo(DUE + MINUTE, [ desktop ]);
        answerOn(desktop, (context) => dismissCard(refOf(cardsOf(desktop, answered)[0]), {},
            context));
        instances.converge(desktop);
        // The desktop is closed before the later reminder comes due.
        instances.stopServices(desktop);

        moveTo(DUE + HOUR, []);
        const fresh = instances.create("fresh");
        instances.converge(fresh);
        const lastChangeId = getLastChangeId(fresh);
        instances.startServices(fresh);
        instances.tick(fresh);
        // Overdue, it waits for a sync that converges after the start.
        expect(cardsOf(fresh, later)).toEqual([]);
        instances.converge(fresh);
        settle([ fresh ]);
        for (const noteId of [ answered, pending ]) {
            expect(cardsOf(fresh, noteId)).toEqual(cardsOf(desktop, noteId));
        }
        expect(isHeldOn(fresh, pending)).toBe(false);
        const raised = cardsOf(fresh, later);
        expect(raised.map(({ raisedAt, form }) => [ raisedAt, form ]))
            .toEqual([ [ formatUtcDateTime(DUE + 30 * MINUTE), "due" ] ]);
        expect(countOwnCardWrites(fresh, lastChangeId)).toBe(1);
        instances.converge(fresh);

        // The desktop opens and takes that generation instead of raising its own.
        const desktopChangeId = getLastChangeId(desktop);
        instances.restart(desktop);
        instances.startServices(desktop);
        instances.converge(desktop);
        settle([ desktop ]);
        expect(cardsOf(desktop, later)).toEqual(raised);
        expect(countOwnCardWrites(desktop, desktopChangeId)).toBe(0);
    });
});

describe("time zone data that differ", () => {
    it("give one ID two generations at most, the later replacing the earlier, and an answer "
        + "covers the occurrence on both (48)", () => {
        const desktop = instances.create("desktop");
        const run = instances.run.bind(instances);
        instances.run = <T>(instance: SyncInstance, fn: () => T) =>
            run(instance, () => (instance === desktop ? withOtherZoneData(fn) : fn()));
        const answered = createNote(server, "Answered", "2026-12-14 09:00");
        const pending = createNote(server, "Pending", "2026-12-14 09:00");
        instances.converge(desktop);
        instances.startServices(server);
        instances.startServices(desktop);
        endFirstSyncWait([ server, desktop ]);

        // 09:00 by the desktop's zone data is 08:00 by the server's.
        moveTo(DUE - HOUR, [ server, desktop ]);
        const early = [ cardsOf(desktop, answered)[0], cardsOf(desktop, pending)[0] ];
        expect(early.map((card) => card.raisedAt))
            .toEqual([ formatUtcDateTime(DUE - HOUR), formatUtcDateTime(DUE - HOUR) ]);
        expect(cardsOf(server, pending)).toEqual([]);
        moveTo(DUE - HOUR + MINUTE, [ server, desktop ]);
        answerOn(desktop, (context) => dismissCard(refOf(early[0]), {}, context));
        moveTo(DUE, [ server, desktop ]);
        const late = [ cardsOf(server, answered)[0], cardsOf(server, pending)[0] ];
        expect(late.map(({ id, raisedAt }) => [ id, raisedAt ])).toEqual(early.map(({ id }) =>
            [ id, formatUtcDateTime(DUE) ]));

        instances.converge(desktop);
        settle([ server, desktop ]);
        // The housekeeping after a sync erases the generation that a later one covers.
        moveTo(DUE + MINUTE, [ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, pending), instance.name).toEqual([ late[1] ]);
            expect(liveCardsOf(instance, answered), instance.name).toEqual([]);
            expect(cardsOf(instance, answered).at(-1), instance.name).toMatchObject({
                raisedAt: formatUtcDateTime(DUE + 1), form: "dismissed" });
        }
    });
});

describe("the answer of a program", () => {
    it("moves a reminder on one instance, and the other raises it once, at its new date", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ], "2026-12-14 09:00 askForReschedule");
        const card = answerAfterDue(desktop, noteId, (context, ref) =>
            dismissCard(ref, { start: "2026-12-14 15:00" }, { ...context, source: "program" }));
        instances.converge(desktop);
        settle([ server, desktop ]);

        expect(cardsOfId(server, noteId, card.id).map(({ form }) => form))
            .toEqual([ "dismissed" ]);
        expect(statesOf(server, noteId)).toEqual([]);
        expect(instances.run(server, () => getSql().getColumn(/*sql*/`SELECT isDeleted
            FROM attributes WHERE noteId = ? AND name = ?`, [ noteId, STATE_LABEL ])))
            .toEqual([ 1 ]);

        const movedMs = DUE + 6 * HOUR;
        moveTo(movedMs, [ server, desktop ]);
        moveTo(movedMs + DAY, [ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, noteId).filter(({ id }) => id !== card.id)
                .map(({ raisedAt, form }) => [ raisedAt, form ]), instance.name)
                .toEqual([ [ formatUtcDateTime(movedMs), "due" ] ]);
            expect(cardsOfId(instance, noteId, card.id).map(({ form }) => form), instance.name)
                .toEqual([ "dismissed" ]);
        }
    });

    it("finds the card answered where the answer's state came before its entry", () => {
        const desktop = instances.create("desktop");
        const noteId = startWith([ desktop ]);
        const card = answerAfterDue(desktop, noteId, (context, ref) =>
            snoozeCard(ref, { duration: "10m" }, context));
        const untilMs = untilOf(desktop, noteId);
        expect(instances.pushSelected(desktop, isStateRecord)).toBe(1);
        const lastChangeId = getLastChangeId(server);
        expect(answerOn(server, (context) =>
            dismissCard(refOf(card), {}, { ...context, source: "program" })))
            .toEqual({ outcome: "not-waiting" });
        expect(countOwnChanges(server, lastChangeId)).toBe(0);

        instances.converge(desktop);
        settle([ server, desktop ]);
        expect(cardsOf(server, noteId)).toEqual(cardsOf(desktop, noteId));
        expect(statesOf(server, noteId)).toEqual(statesOf(desktop, noteId));
        moveTo(untilMs, [ server, desktop ]);
        for (const instance of [ server, desktop ]) {
            expect(cardsOf(instance, noteId).at(-1), instance.name)
                .toMatchObject({ form: "return", raisedAt: formatUtcDateTime(untilMs) });
        }
    });
});

describe("the methods of scripts", () => {
    it("raise a created reminder as a label saved by hand, and withdraw a removed one", () => {
        instances.startServices(server);
        endFirstSyncWait([ server ]);
        const byHand = createNote(server, "By hand", "2026-12-14 09:00");
        const [ created, snoozed ] = [ "By a script", "Snoozed" ].map((title) =>
            instances.run(server, () => {
                const note = createChild("root", title);
                createReminder(note.noteId, { startDate: "2026-12-14", startTime: "09:00" });
                return note.noteId;
            }));
        moveTo(DUE, [ server ]);
        for (const noteId of [ byHand, created, snoozed ]) {
            expect(cardsOf(server, noteId).map(({ raisedAt, form }) => [ raisedAt, form ]))
                .toEqual([ [ formatUtcDateTime(DUE), "due" ] ]);
        }
        answerOn(server, (context) =>
            snoozeCard(refOf(cardsOf(server, snoozed)[0]), { duration: "1h" }, context));
        expect(statesOf(server, snoozed)).toHaveLength(1);

        // Nothing else defines the key: the card that waits is withdrawn, and the state goes.
        for (const noteId of [ created, snoozed ]) {
            const definition = `reminder:${noteId}@2026-12-14 09:00`;
            expect(instances.run(server, () => removeReminder(definition))).toBe(true);
        }
        moveTo(DUE + MINUTE, [ server ]);
        settle([ server ]);
        expect(cardsOf(server, created).at(-1)?.form).toBe("withdrawn");
        expect(statesOf(server, snoozed)).toEqual([]);
    });

    it("withdraw the card of a longhand that a shorthand past the limit repeats", () => {
        instances.startServices(server);
        endFirstSyncWait([ server ]);
        const entry = instances.run(server, () => {
            const note = becca.getNoteOrThrow(createEntry("root", ""));
            for (let day = 1; day <= 50; day++) {
                note.addLabel("reminder", `2027-01-${String(day % 28 + 1).padStart(2, "0")}`
                    + ` ${String(day % 24).padStart(2, "0")}:00`);
            }
            note.addLabel("reminder", "2026-12-14 09:00 | Past the limit");
            return note.noteId;
        });
        moveTo(DUE, [ server ]);
        expect(cardsOf(server, entry).map(({ form }) => form)).toEqual([ "due" ]);

        expect(instances.run(server, () => removeReminder(`reminder:${entry}`))).toBe(true);
        moveTo(DUE + MINUTE, [ server ]);
        settle([ server ]);
        expect(cardsOf(server, entry).at(-1)?.form).toBe("withdrawn");
    });

    it("keep the card and its snooze where another label of the note defines the key", () => {
        instances.startServices(server);
        endFirstSyncWait([ server ]);
        const [ waiting, snoozed ] = [ "Waiting", "Snoozed" ].map((title) =>
            instances.run(server, () => {
                const note = createChild("root", title);
                note.addLabel("reminder", "2026-12-14 09:00 | First");
                note.addLabel("reminder", "2026-12-14 09:00 | Second");
                return note.noteId;
            }));
        moveTo(DUE, [ server ]);
        answerOn(server, (context) =>
            snoozeCard(refOf(cardsOf(server, snoozed)[0]), { duration: "1h" }, context));
        const untilMs = untilOf(server, snoozed);

        for (const noteId of [ waiting, snoozed ]) {
            expect(instances.run(server, () =>
                removeReminder(`reminder:${noteId}@2026-12-14 09:00 | First`))).toBe(true);
        }
        moveTo(DUE + MINUTE, [ server ]);
        settle([ server ]);
        expect(cardsOf(server, waiting).map(({ form }) => form)).toEqual([ "due" ]);
        expect(statesOf(server, snoozed)).toHaveLength(1);

        moveTo(untilMs, [ server ]);
        const returned = cardsOf(server, snoozed).at(-1);
        expect(returned).toMatchObject({ form: "return", raisedAt: formatUtcDateTime(untilMs) });
        expect(rowOf(server, returned)?.description).toBe("Second");
    });
});

describe("a reminder that notifies about the start and about the end", () => {
    const START_DUE = "2026-12-14 07:00:00.000Z";
    const END_DUE = "2026-12-14 08:00:00.000Z";
    /** Noon on 17 December in the zone, the day after an event of 14 to 16 December. */
    const NEXT_NOON = Date.UTC(2026, 11, 17, 10, 0, 0);

    it("raises the same two generations on two instances, and an answer to one leaves the other",
        () => {
            const desktop = instances.create("desktop");
            const noteId = startWith([ desktop ], "2026-12-14 09:00 -> 10:00 notifyBeforeEnd=on");
            endFirstSyncWait([ server, desktop ]);

            moveTo(DUE + HOUR, [ server, desktop ]);
            const raised = cardsOf(server, noteId);
            expect(raised.map(({ raisedAt }) => raisedAt).sort()).toEqual([ START_DUE, END_DUE ]);
            expect(new Set(raised.map(({ id }) => id)).size).toBe(2);
            expect(cardsOf(desktop, noteId)).toEqual(raised);

            const end = raised.find(({ raisedAt }) => raisedAt === END_DUE);
            answerOn(desktop, (context) => dismissCard(refOf(end), {}, context));
            instances.converge(desktop);
            settle([ server, desktop ]);
            for (const instance of [ server, desktop ]) {
                expect(liveCardsOf(instance, noteId).map(({ raisedAt }) => raisedAt), instance.name)
                    .toEqual([ START_DUE ]);
            }
        });

    it.each([
        [ "its own off of the end", "end", [ START_DUE ] ],
        [ "its own off of the start", "start", [ END_DUE ] ],
        [ "an inheritable off of the end of its calendar", "calendar", [ START_DUE ] ],
        [ "a template that carries an off of the end", "template", [ START_DUE ] ]
    ])("raises the waiting card of the other edge alone, when %s goes after the event", (
        _case, removed, expected
    ) => {
        const entry = instances.run(server, () => {
            const calendar = createChild("root", "Calendar");
            calendar.addLabel("reminder", "", true);
            const note = createChild(calendar.noteId, "Meeting");
            note.setLabel("startDate", "2026-12-14");
            note.setLabel("startTime", "09:00");
            note.setLabel("endTime", "10:00");
            if (removed === "start") {
                note.addLabel("reminder:notifyBeforeStart", "off");
            } else if (removed === "calendar") {
                calendar.addLabel("reminder:notifyBeforeEnd", "off", true);
            } else if (removed === "template") {
                const template = createChild("root", "Template");
                template.addLabel("reminder:notifyBeforeEnd", "off");
                note.addRelation("template", template.noteId);
            }
            note.addLabel("reminder:notifyBeforeEnd", removed === "end" ? "off" : "on");
            if (removed === "end") {
                calendar.addLabel("reminder:notifyBeforeEnd", "on", true);
            }
            return note.noteId;
        });

        // Trilium is closed while the event runs, and the opt-out goes at noon.
        instances.advance(DUE + 3 * HOUR - START);
        instances.run(server, () => {
            const note = becca.getNoteOrThrow(entry);
            const calendarId = note.getParentNotes()[0].noteId;
            const label = {
                end: () => note.getOwnedLabels("reminder:notifyBeforeEnd")[0],
                start: () => note.getOwnedLabels("reminder:notifyBeforeStart")[0],
                calendar: () => becca.getNoteOrThrow(calendarId)
                    .getOwnedLabels("reminder:notifyBeforeEnd")[0],
                template: () => note.getOwnedRelations("template")[0]
            }[removed]();
            label.markAsDeleted();
        });
        instances.startServices(server);
        endFirstSyncWait([ server ]);

        expect(cardsOf(server, entry).map(({ raisedAt }) => raisedAt)).toEqual(expected);
    });

    it("keeps the dismissal of the end over a new end time, and raises a new end date", () => {
        const value = "notifyBeforeStart=off notifyBeforeEnd=on";
        const noteId = startWith([], `2026-12-14 -> 2026-12-16 ${value}`);
        endFirstSyncWait([ server ]);
        const endDue = Date.UTC(2026, 11, 16, 7, 0, 0);
        moveTo(endDue, [ server ]);
        const [ card ] = cardsOf(server, noteId);
        expect(card).toMatchObject({ form: "due", raisedAt: "2026-12-16 07:00:00.000Z" });
        moveTo(endDue + MINUTE, [ server ]);
        answerOn(server, (context) => dismissCard(refOf(card), {}, context));

        instances.run(server, () => setReminder(noteId, `2026-12-14 -> 2026-12-16 17:00 ${value}`));
        moveTo(endDue + HOUR, [ server ]);
        expect(liveCardsOf(server, noteId)).toEqual([]);

        instances.run(server, () => setReminder(noteId, `2026-12-14 -> 2026-12-17 ${value}`));
        moveTo(Date.UTC(2026, 11, 17, 7, 0, 0), [ server ]);
        expect(liveCardsOf(server, noteId).map(({ raisedAt }) => raisedAt))
            .toEqual([ "2026-12-17 07:00:00.000Z" ]);
    });

    it.each([ "", " 17:00" ])(
        "raises nothing for an event of whole days ending '-> 2026-12-16%s', enabled the day after",
        (endTime) => {
            const entry = instances.run(server, () => {
                const calendar = createChild("root", "Calendar");
                calendar.addLabel("reminder", "", true);
                calendar.addLabel("reminder:notifyBeforeEnd", "on", true);
                const note = createChild(calendar.noteId, "Trip");
                note.setLabel("startDate", "2026-12-14");
                note.setLabel("endDate", "2026-12-16");
                if (endTime) {
                    note.setLabel("endTime", endTime.trim());
                }
                note.addLabel("reminder:notifyBeforeStart", "off");
                note.addLabel("reminder:notifyBeforeEnd", "off");
                return note.noteId;
            });
            instances.startServices(server);
            endFirstSyncWait([ server ]);

            moveTo(NEXT_NOON, [ server ]);
            const dates = `2026-12-14 -> 2026-12-16${endTime}`;
            const added = createNote(server, "Added", `${dates} notifyBeforeStart=off notifyBeforeEnd`);
            const start = createNote(server, "Start", dates);
            instances.run(server, () => removeLabels(entry, "reminder:notifyBeforeEnd", "off"));
            settle([ server ]);

            for (const noteId of [ entry, added, start ]) {
                expect(cardsOf(server, noteId)).toEqual([]);
            }
        });
});

/** Moves the clock to a time and lets each instance run what came due. */
function moveTo(timeMs: number, running: SyncInstance[]) {
    instances.advance(Math.max(0, timeMs - Date.now()));
    for (const instance of running) {
        instances.tick(instance);
    }
}

/**
 * Lets the wait for the first sync after a start run out, as it does a minute after the start, so
 * that the summary of the start is sent before anything comes due.
 */
function endFirstSyncWait(running: SyncInstance[]) {
    moveTo(Date.now() + FIRST_SYNC_WAIT_MS, running);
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

type Card = ReturnType<typeof cardsOf>[number];

/** A note that reminds on the server, synced to the clients, with every service running. */
function startWith(clients: SyncInstance[], reminder = "2026-12-14 09:00") {
    const noteId = createNote(server, "Dentist", reminder);
    for (const client of clients) {
        instances.converge(client);
    }
    for (const instance of [ server, ...clients ]) {
        instances.startServices(instance);
    }
    return noteId;
}

/**
 * Lets the server and an instance raise the card of a note at its due time, and answers the card
 * on the instance a minute later. Returns the card.
 */
function answerAfterDue(
    instance: SyncInstance, noteId: string,
    answer: (context: AnswerContext, ref: CardRef) => unknown
) {
    moveTo(DUE, [ server, instance ]);
    const [ card ] = cardsOf(instance, noteId);
    moveTo(DUE + MINUTE, [ server, instance ]);
    answerOn(instance, (context) => answer(context, refOf(card)));
    return card;
}

/** Runs the user's answer on an instance as its route does: in one transaction, on its services. */
function answerOn<T>(instance: SyncInstance, answer: (context: AnswerContext) => T): T {
    return instances.run(instance, () => getSql().transactional(() =>
        answer({ source: "user", notifications: instances.getServices(instance).notifications })));
}

/** The generation of a card, in the form of an answer and of the notification service. */
function refOf(card: Card | undefined) {
    if (!card) {
        throw new Error("There is no card to answer.");
    }
    return { ...toCardRef(card.id, card.raisedAt), raisedAt: card.raisedAt };
}

/** When the snooze of the newest card of a note ends: the card is the demoted one. */
function untilOf(instance: SyncInstance, noteId: string) {
    const tag = parseReminderTag(cardsOf(instance, noteId).at(-1)?.tag ?? "");
    if (tag?.form !== "snoozed") {
        throw new Error("The newest card of the note is no snoozed one.");
    }
    return tag.untilMs;
}

/** The values of the state labels that a note owns. */
function statesOf(instance: SyncInstance, noteId: string) {
    return instances.run(instance, () => becca.getNoteOrThrow(noteId)
        .getOwnedLabels(STATE_LABEL).map(({ value }) => value));
}

function parseState(value: string | undefined) {
    const state = parseReminderState(value ?? "");
    if (!state) {
        throw new Error("The state does not read.");
    }
    return state;
}

/** The live generations of a note: due, back from a snooze or back after a withdrawal. */
function liveCardsOf(instance: SyncInstance, noteId: string) {
    return cardsOf(instance, noteId).filter(({ form }) =>
        form === "due" || form === "return" || form === "back");
}

/** What a stored generation shows: its type, its level, its handler, its buttons and its text. */
function rowOf(instance: SyncInstance, card: Card | undefined) {
    return instances.run(instance, () => {
        const row = card ? becca.notifications[card.notificationId] : undefined;
        const content = row ? parseContent(row.content) : null;
        return row && content ? {
            type: row.type,
            attentionLevel: row.attentionLevel,
            handler: content.handler,
            actions: content.actions?.map(({ id }) => id),
            description: content.description
        } : null;
    });
}

/** The strongest mark that a generation has. */
function markOf(instance: SyncInstance, card: Card | undefined) {
    return instances.run(instance, () => {
        if (!card) {
            return null;
        }
        if (store.hasMark(card.notificationId, "read")) {
            return "read";
        }
        return store.hasMark(card.notificationId, "seen") ? "seen" : null;
    });
}

function isStateRecord({ entityChange, entity }: EntityChangeRecord) {
    return entityChange.entityName === "attributes"
        && (entity as { name?: string } | undefined)?.name === STATE_LABEL;
}

function isReminderRecord({ entityChange, entity }: EntityChangeRecord) {
    return entityChange.entityName === "attributes"
        && (entity as { name?: string } | undefined)?.name === "reminder";
}

/** Whether a record is a generation, a mark or a private text. */
function isCardRecord({ entityChange }: EntityChangeRecord) {
    return CARD_TABLES.includes(entityChange.entityName);
}

/** The changes of generations, marks and private texts that an instance wrote after `afterId`. */
function countOwnCardWrites(instance: SyncInstance, afterId: number) {
    return instances.run(instance, () => getSql().getValue<number>(/*sql*/`SELECT COUNT(*)
        FROM entity_changes WHERE isSynced = 1 AND instanceId = ? AND id > ?
            AND entityName IN ('notifications', 'notification_marks',
                'notification_private_texts')`,
    [ getInstanceId(), afterId ]));
}

/**
 * Saves the state label of a note again with a new date, by SQL with its entity change, as a
 * client of an older version does when it saves the attributes of the note.
 */
function saveStateAgain(instance: SyncInstance, noteId: string) {
    instances.run(instance, () => {
        const [ label ] = becca.getNoteOrThrow(noteId).getOwnedLabels(STATE_LABEL);
        const date = new Date(Date.now()).toISOString().replace("T", " ");
        const change = getSql().getRow<EntityChange>(/*sql*/`SELECT * FROM entity_changes
            WHERE entityName = 'attributes' AND entityId = ?`, [ label.attributeId ]);
        getSql().execute("UPDATE attributes SET utcDateModified = ? WHERE attributeId = ?",
            [ date, label.attributeId ]);
        entityChangesService.putEntityChange({
            ...change, id: undefined, changeId: null, instanceId: null, utcDateChanged: date
        });
    });
}

/** Runs `fn` with the rules of the reminder code that sync and attributes call replaced. */
function withRules<T>(rules: ReminderHooks, fn: () => T): T {
    const saved = { ...reminderHooks };
    Object.assign(reminderHooks, rules);
    try {
        return fn();
    } finally {
        Object.assign(reminderHooks, saved);
    }
}

/**
 * Runs `fn` with zone data that differ from the runtime's about a date to come: from
 * `OTHER_ZONE_DATA_FROM` on, the zone keeps summer time, an hour ahead of the runtime's data.
 */
function withOtherZoneData<T>(fn: () => T): T {
    const getOffsetMs = ReminderZone.prototype.getOffsetMs;
    ReminderZone.prototype.getOffsetMs = function (this: ReminderZone, instantMs: number) {
        return this.name === ZONE && instantMs >= OTHER_ZONE_DATA_FROM
            ? 3 * HOUR
            : getOffsetMs.call(this, instantMs);
    };
    try {
        return fn();
    } finally {
        ReminderZone.prototype.getOffsetMs = getOffsetMs;
    }
}

/**
 * Sets the reminder zone on an instance, which reads every note again: two ticks, since changes of
 * notifications reported in the first can mark a note again.
 */
function setZone(instance: SyncInstance, zone: string) {
    instances.run(instance, () => optionService.setOption("reminderTimeZone", zone));
    settle([ instance ]);
}

/** Marks a generation on an instance, as a client of the instance does. */
function setMark(instance: SyncInstance, card: Card | undefined, mark: "seen" | "read") {
    instances.run(instance, () => instances.getServices(instance).notifications
        .setState([ refOf(card) ], mark));
}

/** The generations of one notification ID about a note, oldest first. */
function cardsOfId(instance: SyncInstance, noteId: string, id: string) {
    return cardsOf(instance, noteId).filter((card) => card.id === id);
}

function cardOrThrow(card: Card | undefined) {
    if (!card) {
        throw new Error("There is no such card.");
    }
    return card;
}

/** The values of the mark labels that a note owns, in the order of their text. */
function markLabelsOf(instance: SyncInstance, noteId: string) {
    return instances.run(instance, () => becca.getNoteOrThrow(noteId).getOwnedLabels(MARK_LABEL)
        .map(({ value }) => value).sort());
}

/** The counts of the summaries that the reminders of an instance sent its clients. */
function summariesOf(instance: SyncInstance) {
    return instances.getServices(instance).sent.flatMap((message) =>
        message.type === "reminder-summary" ? [ message.count ] : []);
}

/** The time of the harness, which an instance whose clock is right reads. */
function getServerTime() {
    return instances.run(server, () => Date.now());
}

function isOptionRecord({ entityChange }: EntityChangeRecord) {
    return entityChange.entityName === "options";
}
