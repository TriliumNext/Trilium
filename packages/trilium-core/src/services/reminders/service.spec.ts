import {
    type AlertPresentation,
    type NotificationAlert,
    REMINDER_PRODUCER_NAME,
    type WebSocketMessage
} from "@triliumnext/commons";
import {
    formatReminderTag,
    parseReminderTag
} from "@triliumnext/commons/src/lib/reminders/tags.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";
import BNotification from "../../becca/entities/bnotification.js";
import {
    clearTables,
    deleteReminderNotes,
    fillNotificationStore
} from "../../test/notification_fixtures.js";
import { getReminderGenerations } from "../../test/reminder_cards.js";
import cloning from "../cloning.js";
import { getContext } from "../context.js";
import hiddenSubtreeService from "../hidden_subtree.js";
import { getLog } from "../log.js";
import {
    BackendNotificationHost, type BackendNotificationPort
} from "../notifications/core_channels.js";
import {
    formatUtcDateTime,
    getNotificationId,
    NotificationError
} from "../notifications/model.js";
import NotificationService from "../notifications/service.js";
import * as store from "../notifications/store.js";
import notes from "../notes.js";
import optionService from "../options.js";
import protectedSessionService from "../protected_session.js";
import { getSql } from "../sql/index.js";
import { createTaskStateNote } from "../task_states.js";
import { encodeUtf8 } from "../utils/binary.js";
import { dismissCard, snoozeCard, toCardRef } from "./answers.js";
import { readNoteReminders } from "./definitions.js";
import reminderHooks from "./hooks.js";
import { setReminderService } from "./index.js";
import { ReminderLimits } from "./limits.js";
import { readMarks, writeMark } from "./marks.js";
import { CAP_NOTICE_ID, getFaultNoticeId, REMINDER_PRODUCER } from "./payload.js";
import ReminderService, {
    CHECK_INTERVAL_MS,
    FIRST_SYNC_WAIT_MS,
    MARK_QUIET_MS,
    REFILL_LEAD_MS,
    SLICE_MS,
    TICK_MAX_MS
} from "./service.js";
import { readState, writeState } from "./state.js";
import type { SyncWait, SyncWaitEvent, TouchedChange } from "./sync_wait.js";

const ZONE = "Europe/Bucharest";
/** 06:00 in UTC, 08:00 in the zone. */
const NOW = Date.UTC(2026, 11, 14, 6, 0, 0);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** When the reminders of a spec are written, unless it says otherwise. */
const WRITTEN = NOW - 2 * 60 * MINUTE;
/** The due time of a reminder at 09:00 on 14 December in the zone. */
const DUE = Date.UTC(2026, 11, 14, 7, 0, 0);
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];
const PROTECTED_KEY = encodeUtf8("0123456789abcdef");

let notificationService: NotificationService;
let service: ReminderService;
let sent: WebSocketMessage[];
let wait: FakeWait;
let heldSince: Map<string, number>;
let announced: Set<string>;
let isRecordFailing: boolean;
let isHeldSinceFailing: boolean;
let clients: number;
let hasSyncServer: boolean;
let isCategoryOff: boolean;

beforeEach(() => {
    // `runSlice()` times slices by `performance.now()`; a real one splits them by machine speed.
    vi.useFakeTimers({ now: NOW, toFake: [ "Date", "setTimeout", "clearTimeout", "performance" ] });
    getContext().init(() => getSql().transactional(() => {
        // The reminders of the tests before.
        deleteReminderNotes();
        clearTables(TABLES);
        optionService.setOption("reminderTimeZone", ZONE);
        optionService.setOption("reminderAllDayTime", "09:00");
        optionService.setOption("notificationDisabledCategories", "[]");
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    sent = [];
    wait = new FakeWait();
    heldSince = new Map();
    announced = new Set();
    isRecordFailing = false;
    isHeldSinceFailing = false;
    clients = 1;
    hasSyncServer = false;
    isCategoryOff = false;
    notificationService = new NotificationService({
        store,
        transport: { send: (message) => sent.push(message), getClientCount: () => clients },
        settings: { isCategoryOff: (category) => isCategoryOff && category === "reminder" },
        getLastSyncedBatchTime: () => 0
    });
    service = makeService();
    notificationService.registerProducerGate(REMINDER_PRODUCER_NAME, service.getGate());
    setReminderService(service);
    // A host runs this hook at once, inside the call that commits.
    const { params } = getSql() as unknown as { params: { onTransactionCommit(): void } };
    vi.spyOn(params, "onTransactionCommit")
        .mockImplementation(() => notificationService.notifyChanged());
});

afterEach(() => {
    setReminderService(null);
    service.stop();
    notificationService.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("a reminder that comes due", () => {
    it("is raised at its due time as a live card, vouched for, and alerts", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        expect(cardsOf(note)).toEqual([]);
        expect(service.getCandidateCount()).toBe(1);

        moveTo(DUE);
        const [ card ] = cardsOf(note);
        expect(card).toMatchObject({ raisedAt: formatUtcDateTime(DUE), type: "persistent",
            attentionLevel: "medium", category: "reminder", noteId: note.noteId });
        expect(parseReminderTag(card.tag ?? "")?.form).toBe("due");
        expect(service.isHeld(card)).toBe(false);
        vi.advanceTimersByTime(0);
        expect(alerts()).toEqual([ card.notificationId ]);
        expect(service.getSlotCount()).toBe(1);
    });

    it("waits for its zone, and is raised once the zone is set", () => {
        setOption("reminderTimeZone", "");
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        moveTo(DUE + MINUTE);
        expect(cardsOf(note)).toEqual([]);

        setOption("reminderTimeZone", "Not/AZone");
        settle();
        expect(cardsOf(note)).toEqual([]);
        setOption("reminderTimeZone", ZONE);
        settle();
        expect(cardsOf(note).map(({ raisedAt }) => raisedAt)).toEqual([ formatUtcDateTime(DUE) ]);
    });

    it("lets an overdue reminder wait for the first sync, a minute at most", () => {
        hasSyncServer = true;
        const overdue = createNote("Overdue", "2026-12-14 07:00");
        const dueNow = createNote("Now", "2026-12-14 08:00");
        start();
        expect(cardsOf(overdue)).toEqual([]);
        expect(cardsOf(dueNow)).toHaveLength(1);

        moveTo(NOW + FIRST_SYNC_WAIT_MS);
        expect(cardsOf(overdue)).toHaveLength(1);
    });

    it("raises at once when a sync converges before the minute", () => {
        hasSyncServer = true;
        const overdue = createNote("Overdue", "2026-12-14 07:00");
        start();
        getContext().init(() => service.onSyncConverged());
        settle();
        expect(cardsOf(overdue)).toHaveLength(1);
    });
});

describe("the message of a changed status", () => {
    it("names the notes whose cards a read wrote, and whose reminders came due", () => {
        const dueNow = createNote("Now", "2026-12-14 08:00");
        const later = createNote("Dentist", "2026-12-14 09:00");
        start();
        expect(statusChanges()).toEqual([ [ dueNow.noteId ] ]);

        moveTo(DUE);
        expect(cardsOf(later)).toHaveLength(1);
        expect(statusChanges()).toEqual([ [ dueNow.noteId ], [ later.noteId ] ]);
    });

    it("names a note whose snooze ended, and none at the read after the answer", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);
        getContext().init(() => getSql().transactional(() => snoozeCard(
            toCardRef(card.id, card.raisedAt), { duration: "10m" },
            { nowMs: DUE, source: "user", notifications: notificationService })));
        sent.length = 0;
        settle();
        expect(statusChanges()).toEqual([]);

        moveTo(DUE + 10 * MINUTE);
        expect(statusChanges()).toEqual([ [ note.noteId ] ]);
    });

    it("names a note whose reminder came due while the category is off, which raises nothing",
        () => {
            isCategoryOff = true;
            const note = createNote("Dentist", "2026-12-14 09:00");
            start();
            moveTo(DUE);
            expect(cardsOf(note)).toEqual([]);
            expect(statusChanges()).toEqual([ [ note.noteId ] ]);
        });

    it("names the notes that came due at the horizon, which the limit dropped", () => {
        isCategoryOff = true;
        const tied = [ 0, 1, 2 ].map((index) => createNote(`Tied ${index}`, "2026-12-14 09:00"));
        restart(2);
        expect(service.getCandidateCount()).toBe(0);

        moveTo(DUE - REFILL_LEAD_MS);
        expect(statusChanges()).toEqual([]);
        moveTo(DUE);
        expect(statusChanges().map((noteIds) => [ ...noteIds ].sort()))
            .toEqual([ tied.map(({ noteId }) => noteId).sort() ]);
        moveTo(DUE + CHECK_INTERVAL_MS);
        expect(statusChanges()).toHaveLength(1);
    });
});

describe("the read at a start", () => {
    it("finds the notes that take a #reminder through an inherited relation or the hidden root",
        () => {
            start();
            const [ template, folder, clone ] = [ "Template", "Folder", "Clone" ]
                .map((title) => createPlainNote(title, "root"));
            const child = createPlainNote("Child", folder.noteId);
            const relation = getContext().init(() => {
                template.setLabel("reminder", "");
                folder.addRelation("inherit", template.noteId, true);
                for (const note of [ child, clone ]) {
                    note.setLabel("startDate", "2026-12-14");
                    note.setLabel("startTime", "09:00");
                }
                expect(cloning.cloneNoteToParentNote(clone.noteId, "_hidden").success).toBe(true);
                const hidden = becca.getNoteOrThrow("_hidden");
                return hidden.addRelation("inherit", template.noteId, true);
            });
            try {
                settle();
                restart();
                moveTo(DUE);
                expect(cardsOf(child).map(({ raisedAt }) => raisedAt))
                    .toEqual([ formatUtcDateTime(DUE) ]);
                expect(cardsOf(clone).map(({ raisedAt }) => raisedAt))
                    .toEqual([ formatUtcDateTime(DUE) ]);
            } finally {
                getContext().init(() => relation.markAsDeleted());
            }
        });
});

describe("an answer", () => {
    it("that could store no demoted card brings the snooze back after a restart, from the state",
        () => {
            const note = createNote("Old", "2025-12-12 09:00", NOW - 400 * 24 * 60 * MINUTE);
            start();
            const [ card ] = cardsOf(note);
            expect(card.raisedAt).toBe(formatUtcDateTime(Date.UTC(2025, 11, 12, 7, 0, 0)));

            // The budget is used up, so the snoozed card is erased and only the state stays.
            vi.spyOn(notificationService, "create")
                .mockReturnValueOnce({ outcome: "overBudget", notification: null });
            getContext().init(() => getSql().transactional(() => snoozeCard(
                toCardRef(card.id, card.raisedAt), { duration: "10m" },
                { nowMs: NOW, source: "user", notifications: notificationService })));
            vi.restoreAllMocks();
            expect(cardsOf(note)).toEqual([]);

            service.stop();
            service = makeService();
            start();
            moveTo(NOW + 10 * MINUTE);
            const [ back ] = cardsOf(note);
            expect(back).toMatchObject({ raisedAt: formatUtcDateTime(NOW + 10 * MINUTE),
                type: "persistent", attentionLevel: "medium" });
            expect(parseReminderTag(back.tag ?? "")).toMatchObject({ form: "return", atMs: NOW });
            expect(service.isHeld(back)).toBe(false);
        });
});

describe("the vouching", () => {
    it("holds a card of the producer until the service has read it", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        moveTo(DUE);
        start();
        const [ card ] = cardsOf(note);
        service.stop();
        const restarted = makeService();
        expect(restarted.isHeld(card)).toBe(true);
        restarted.start();
        restarted.runDue();
        expect(restarted.isHeld(card)).toBe(false);
        restarted.stop();
    });

    it("is taken from a note's cards by the event that marks it, before the read", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);
        expect(service.isHeld(card)).toBe(false);

        getContext().init(() => note.setLabel("reminder:description", "Bring the card"));
        expect(service.isHeld(card)).toBe(true);
        vi.advanceTimersByTime(MARK_QUIET_MS);
        expect(service.isHeld(card)).toBe(false);
        expect(cardsOf(note)).toEqual([ card ]);
    });

    it("holds the cards of a note that a sync changes, and of one that comes to wait", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);

        wait.waiting.add(note.noteId);
        wait.emit({ kind: "grew" });
        expect(service.isHeld(card)).toBe(true);
        settle();
        expect(service.isHeld(card)).toBe(true);

        wait.waiting.clear();
        wait.emit({ kind: "released" });
        settle();
        expect(service.isHeld(card)).toBe(false);
    });
});

describe("a change that takes a reminder away", () => {
    it("withdraws the card where it was made, with its mark, and brings it back after", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);
        getContext().init(() =>
            notificationService.setState([ { id: card.id, raisedAt: card.raisedAt } ], "seen"));
        const label = ownedLabel(note, "reminder");

        getContext().init(() => {
            label.value = "2026-12-15 09:00";
            label.save();
        });
        settle();
        const [ withdrawn ] = cardsOf(note).filter(({ id }) => id === card.id);
        expect(withdrawn.raisedAt).toBe(formatUtcDateTime(DUE + 1));
        expect(parseReminderTag(withdrawn.tag ?? "")).toMatchObject({ form: "withdrawn",
            lineMs: DUE, mark: "seen" });
        expect(readMarks(note.noteId, parseReminderTag(card.tag ?? "")?.key ?? ""))
            .toEqual([ expect.objectContaining({ lineMs: DUE, mark: "seen" }) ]);

        getContext().init(() => {
            label.value = "2026-12-14 09:00";
            label.save();
        });
        settle();
        const [ back ] = cardsOf(note).filter(({ id }) => id === card.id);
        expect(back.raisedAt).toBe(formatUtcDateTime(DUE + 2));
        expect(parseReminderTag(back.tag ?? "")).toMatchObject({ form: "back", lineMs: DUE });
        expect(store.hasMark(back.notificationId, "seen")).toBe(true);
        expect(service.isHeld(back)).toBe(false);
    });

    it("withdraws on a local rename of #startDate in place", () => {
        const note = createNote("Entry", "");
        getContext().init(() => {
            note.setLabel("startDate", "2026-12-14");
            note.setLabel("startTime", "09:00");
        });
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);

        const startDate = ownedLabel(note, "startDate");
        getContext().init(() => {
            startDate.name = "dueDate";
            startDate.save();
        });
        settle();
        expect(parseReminderTag(cardsOf(note).find(({ id }) => id === card.id)?.tag ?? "")?.form)
            .toBe("withdrawn");
    });

    it("removes the state of a reminder whose card is gone", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        const [ { key } ] = readNoteReminders(note.noteId, { zone: ZONE, allDayTime: "09:00" })
            .reminders;
        start();
        getContext().init(() => {
            writeState(note.noteId, { key, occurrence: "2026-12-14T09:00", kind: "dismissed",
                answeredMs: NOW, untilMs: null, atMs: NOW });
            note.setLabel("reminder:description", "Bring the card");
        });
        settle();
        expect(readState(note.noteId, key)).not.toBeNull();

        getContext().init(() => {
            const label = ownedLabel(note, "reminder");
            label.value = "2026-12-15 09:00";
            label.save();
        });
        settle();
        expect(readState(note.noteId, key)).toBeNull();
        expect(cardsOf(note)).toEqual([]);
    });

    it("keeps the state of a reminder that is over", () => {
        const note = createNote("Last week", "2026-12-07 09:00", Date.UTC(2026, 11, 1));
        const [ { key } ] = readNoteReminders(note.noteId, { zone: ZONE, allDayTime: "09:00" })
            .reminders;
        const answeredMs = Date.UTC(2026, 11, 7, 7, 0, 0);
        getContext().init(() => writeState(note.noteId, { key, occurrence: "2026-12-07T09:00",
            kind: "dismissed", answeredMs, untilMs: null, atMs: answeredMs + MINUTE }));
        start();
        expect(cardsOf(note)).toEqual([]);

        getContext().init(() => {
            const label = ownedLabel(note, "reminder");
            label.value = "2026-12-21 09:00";
            label.save();
        });
        settle();
        expect(readState(note.noteId, key)).not.toBeNull();
    });

    it("holds the card and writes nothing when sync brought the change", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);
        const label = ownedLabel(note, "reminder");
        const before = label.getPojo();

        // Sync applies the row as it does: through SQL, then the wait hands both rows over.
        getContext().init(() => {
            label.value = "2026-12-15 09:00";
            getSql().execute("UPDATE attributes SET value = ? WHERE attributeId = ?",
                [ label.value, label.attributeId ]);
            wait.emit({ kind: "applied", changes: [ {
                entityName: "attributes", before, after: label.getPojo()
            } as TouchedChange ] });
        });
        settle();
        expect(cardsOf(note).find(({ id }) => id === card.id)).toEqual(card);
        expect(service.isHeld(card)).toBe(true);
        expect(heldSince.get(card.id)).toBe(Date.now());
    });
});

describe("faults of the labels", () => {
    it("raises a notice for a label written in the last ten minutes, and erases it after", () => {
        const fresh = createNote("Fresh", "tomorrow at nine", NOW);
        start();
        const noticeId = getFaultNoticeId(fresh.noteId);
        expect(store.getGenerations(noticeId)).toHaveLength(1);

        const label = ownedLabel(fresh, "reminder");
        getContext().init(() => label.markAsDeleted());
        settle();
        expect(store.getGenerations(noticeId)).toHaveLength(0);
    });

    it("raises none for an older label", () => {
        const old = createNote("Old", "tomorrow at nine", NOW);
        vi.setSystemTime(NOW + 11 * MINUTE);
        start();
        expect(store.getGenerations(getFaultNoticeId(old.noteId))).toHaveLength(0);
    });
});

describe("the check of six hours", () => {
    it("finds a definition saved without its event, and logs one difference", () => {
        const note = createNote("Plain", "");
        start();
        const info = vi.spyOn(getLog(), "info");
        const takeWrite = vi.spyOn(reminderHooks, "takeAttributeWrite")
            .mockImplementation(() => {});
        getContext().init(() => note.setLabel("reminder", "2026-12-15 09:00"));
        takeWrite.mockRestore();
        settle();
        expect(service.getCandidateCount()).toBe(0);

        moveTo(NOW + CHECK_INTERVAL_MS);
        expect(service.getCandidateCount()).toBe(1);
        expect(info).toHaveBeenCalledWith(expect.stringMatching(/1 differences: checked\.$/u));
    });
});

describe("the limit of the candidates", () => {
    it("keeps the earliest wakes, and reads every note again before the horizon", () => {
        const info = vi.spyOn(getLog(), "info");
        const entries = [ 0, 1, 2, 3 ].map((hour) => createNote(`Entry ${hour}`,
            `2026-12-14 ${String(9 + hour).padStart(2, "0")}:00`));
        restart(2);
        expect(service.getCandidateCount()).toBe(1);

        // Four at 09:00, 10:00, 11:00 and 12:00 keep the first; the horizon is 10:00.
        moveTo(DUE + HOUR - REFILL_LEAD_MS - 2000);
        expect(buildReasons(info)).toEqual([ "start" ]);
        moveTo(DUE + HOUR - REFILL_LEAD_MS);
        moveTo(DUE + 2 * HOUR - REFILL_LEAD_MS);
        moveTo(DUE + 3 * HOUR);
        expect(buildReasons(info)).toEqual([ "start", "refill", "refill" ]);
        expect(entries.map((note) => cardsOf(note).map(({ raisedAt }) => raisedAt)))
            .toEqual([ 0, 1, 2, 3 ].map((hour) => [ formatUtcDateTime(DUE + hour * HOUR) ]));

        // A refill is a check of six hours, so the next check comes six hours after the last one.
        moveTo(NOW + CHECK_INTERVAL_MS);
        expect(buildReasons(info)).toHaveLength(3);
        moveTo(DUE + 2 * HOUR - REFILL_LEAD_MS + CHECK_INTERVAL_MS);
        expect(buildReasons(info).at(-1)).toBe("check");
    });

    it("refills ten minutes after the last read at the earliest, and at the horizon itself", () => {
        const info = vi.spyOn(getLog(), "info");
        const entries = [ 0, 5, 10, 20 ].map((minutes) => createNote(`Entry ${minutes}`,
            `2026-12-14 09:${String(minutes).padStart(2, "0")}`));
        const startMs = DUE - 13 * MINUTE;
        vi.setSystemTime(startMs);
        restart(2);

        // The horizon is 09:05: its refill would come at 08:55, ten minutes before it.
        moveTo(startMs + REFILL_LEAD_MS - 2000);
        expect(buildReasons(info)).toEqual([ "start" ]);
        moveTo(startMs + REFILL_LEAD_MS);
        expect(buildReasons(info)).toEqual([ "start", "refill" ]);
        moveTo(DUE + 5 * MINUTE - 2000);
        expect(buildReasons(info)).toHaveLength(2);
        moveTo(DUE + 5 * MINUTE);
        expect(buildReasons(info)).toEqual([ "start", "refill", "refill" ]);
        expect(cardsOf(entries[1]).map(({ raisedAt }) => raisedAt))
            .toEqual([ formatUtcDateTime(DUE + 5 * MINUTE) ]);
    });

    it("finds no difference at the check where the candidates passed their limit", () => {
        for (const day of [ 15, 16, 17, 18 ]) {
            createNote(`Day ${day}`, `2026-12-${day} 09:00`);
        }
        restart(2);
        const info = vi.spyOn(getLog(), "info");
        moveTo(NOW + CHECK_INTERVAL_MS);
        expect(info).toHaveBeenCalledWith(expect.stringMatching(/; 0 differences: checked\.$/u));
        expect(service.getCandidateCount()).toBe(1);
    });
});

describe("the limits", () => {
    it("raises 20 a minute up to 100 slots, parks the rest with a notice, and wakes it", () => {
        const due = Array.from({ length: 101 }, (_, index) =>
            createNote(`Due ${index}`, "2026-12-14 09:00"));
        start();
        moveTo(DUE);
        expect(countLive()).toBe(20);
        // Within the minute the pace has no raise left.
        settle();
        expect(countLive()).toBe(20);
        for (let minute = 1; minute <= 5; minute++) {
            const readsBefore = wait.reads;
            moveTo(DUE + minute * MINUTE);
            // The pace wakes only the reminders that it can raise.
            expect(wait.reads - readsBefore).toBeLessThanOrEqual(20);
        }
        expect(countLive()).toBe(100);
        expect(service.getSlotCount()).toBe(100);
        expect(store.getGenerations(CAP_NOTICE_ID)).toHaveLength(1);

        // A dismissal frees a slot: the parked reminder is raised, and the notice goes.
        const answered = due.find((note) => cardsOf(note).length === 1) ?? due[0];
        const [ card ] = cardsOf(answered);
        getContext().init(() => writeState(answered.noteId, {
            key: parseReminderTag(card.tag ?? "")?.key ?? "", occurrence: "2026-12-14T09:00",
            kind: "dismissed", answeredMs: DUE, untilMs: null, atMs: Date.now()
        }));
        moveTo(Date.now() + MINUTE);
        expect(countLive()).toBe(100);
        expect(due.every((note) => cardsOf(note).length === 1)).toBe(true);
        expect(store.getGenerations(CAP_NOTICE_ID)).toHaveLength(0);
    });

    it("raises what waited longest first, reads nothing at a full cap, and wakes one per slot", () => {
        const first = Array.from({ length: 90 }, (_, index) =>
            createNote(`First ${index}`, "2026-12-14 09:00"));
        const later = Array.from({ length: 40 }, (_, index) =>
            createNote(`Later ${index}`, "2026-12-14 09:02"));
        start();
        moveTo(DUE);
        // The 70 that wait for the pace fit into the free slots.
        expect(countLive()).toBe(20);
        expect(store.getGenerations(CAP_NOTICE_ID)).toEqual([]);

        for (let minute = 1; minute <= 5; minute++) {
            moveTo(DUE + minute * MINUTE);
        }
        expect(countLive()).toBe(100);
        expect(first.every((note) => cardsOf(note).length === 1)).toBe(true);
        expect(store.getGenerations(CAP_NOTICE_ID)).toHaveLength(1);
        const readsAtCap = wait.reads;
        moveTo(DUE + 6 * MINUTE);
        moveTo(DUE + 7 * MINUTE);
        expect(wait.reads).toBe(readsAtCap);

        getContext().init(() => {
            for (const note of first.slice(0, 2)) {
                const [ card ] = cardsOf(note);
                writeState(note.noteId, { key: parseReminderTag(card.tag ?? "")?.key ?? "",
                    occurrence: "2026-12-14T09:00", kind: "dismissed", answeredMs: DUE,
                    untilMs: null, atMs: Date.now() });
            }
        });
        const readsBefore = wait.reads;
        moveTo(DUE + 8 * MINUTE);
        // The two answered notes, and one waiting reminder for each slot that they freed.
        expect(wait.reads - readsBefore).toBe(4);
        expect(countLive()).toBe(100);
        expect(later.filter((note) => cardsOf(note).length === 1)).toHaveLength(12);
        expect(store.getGenerations(CAP_NOTICE_ID)).toHaveLength(1);
    });

    it("starts no raise that the producer's budget refuses, while answers draw from it", () => {
        for (let index = 0; index < 160; index++) {
            createNote(`Due ${index}`, "2026-12-14 09:00");
        }
        start();
        for (let minute = 0; minute <= 5; minute++) {
            moveTo(DUE + minute * MINUTE);
        }
        expect(countLive()).toBe(100);

        // Each Dismiss stores an entry and frees a slot, and 30 raises a minute fit the budget.
        const create = vi.spyOn(notificationService, "create");
        vi.setSystemTime(DUE + 7 * MINUTE);
        for (let answers = 0; answers < 40; answers++) {
            const [ card ] = liveCards();
            getContext().init(() => dismissCard(toCardRef(card.id, card.raisedAt), {},
                { source: "user", notifications: notificationService }));
            settle();
            expect(store.getGenerations(CAP_NOTICE_ID)).toHaveLength(1);
        }
        const refused = create.mock.calls.filter(([ input ], index) =>
            (input as { type?: string }).type === "persistent"
            && create.mock.results[index].value.outcome === "overBudget");
        expect(refused).toEqual([]);

        // The raises go on once the budget allows them.
        for (let minute = 9; minute <= 11; minute++) {
            moveTo(DUE + minute * MINUTE);
        }
        expect(countLive()).toBe(100);
    });

    it("waits while the category is off, and raises once it is on again", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        isCategoryOff = true;
        start();
        moveTo(DUE);
        expect(cardsOf(note)).toEqual([]);

        isCategoryOff = false;
        getContext().init(() => optionService.setOption("notificationDisabledCategories", "[]"));
        settle();
        expect(cardsOf(note)).toHaveLength(1);
    });

    it("shows the notice while reminders wait for a row of the store, and not once they have one",
        () => {
            const due = [ "First", "Second" ].map((title) =>
                createNote(title, "2026-12-14 09:00"));
            fillNotificationStore(999, NOW);
            start();
            moveTo(DUE);
            expect(countLive()).toBe(1);
            expect(store.getGenerations(CAP_NOTICE_ID)).toHaveLength(1);

            getContext().init(() => notificationService.dismissById("filler0"));
            getContext().init(() => notificationService.dismissById("filler1"));
            settle();
            expect(due.every((note) => cardsOf(note).length === 1)).toBe(true);
            expect(store.getGenerations(CAP_NOTICE_ID)).toEqual([]);
        });

    describe("with one slot", () => {
        const UNTIL = DUE + 2 * HOUR;

        beforeEach(() => {
            vi.spyOn(ReminderLimits.prototype, "getFreeSlots")
                .mockImplementation(function (this: ReminderLimits) {
                    return Math.max(0, 1 - this.getSlotCount());
                });
            vi.spyOn(ReminderLimits.prototype, "hasFreeSlot")
                .mockImplementation(function (this: ReminderLimits) {
                    return this.getSlotCount() < 1;
                });
        });

        /**
         * A note whose card of 09:00 is snoozed for two hours, and one that is due at 10:00, which
         * the read of a start comes to first.
         */
        function snoozeFirst() {
            const second = createNote("Second", "2026-12-14 10:00");
            const first = createNote("First", "2026-12-14 09:00");
            start();
            moveTo(DUE);
            const [ card ] = cardsOf(first);
            getContext().init(() => snoozeCard(toCardRef(card.id, card.raisedAt),
                { duration: "2h" }, { source: "user", notifications: notificationService }));
            settle();
            expect(service.getSlotCount()).toBe(1);
            return { first, second, id: card.id };
        }

        function setState(note: BNote, state: string) {
            getContext().init(() => note.setLabel("taskState", state));
            settle();
        }

        function dismissAt(note: BNote, timeMs: number) {
            const card = cardsOf(note).at(-1);
            vi.setSystemTime(timeMs);
            getContext().init(() => dismissCard(toCardRef(card?.id ?? "", card?.raisedAt ?? ""),
                {}, { source: "user", notifications: notificationService }));
            settle();
        }

        it("keeps the slot of a snooze, which returns while another card waits for one", () => {
            const { first, second, id } = snoozeFirst();
            moveTo(DUE + HOUR);
            expect(cardsOf(second)).toEqual([]);
            moveTo(UNTIL);
            expect(formOf(first, id)).toBe("return");
            expect(cardsOf(second)).toEqual([]);
            dismissAt(first, UNTIL + MINUTE);
            expect(cardsOf(second)).toHaveLength(1);
        });

        it("brings a snooze back above the cap, whose slot another card took while its task was "
            + "closed", () => {
            const { first, second, id } = snoozeFirst();
            vi.setSystemTime(DUE + 30 * MINUTE);
            setState(first, "done");
            expect(service.getSlotCount()).toBe(0);
            moveTo(DUE + HOUR);
            expect(cardsOf(second)).toHaveLength(1);
            setState(first, "none");
            expect(service.getSlotCount()).toBe(2);

            moveTo(UNTIL);
            expect(formOf(first, id)).toBe("return");
            // Answered a second after the due time.
            expect(cardsOf(first).at(-1)?.raisedAt)
                .toBe(formatUtcDateTime(UNTIL + MARK_QUIET_MS));
        });

        it("counts the stored cards before a start reads its notes", () => {
            // The read comes to the older note first, whose reminder is due later.
            const waiting = createNote("Waiting", "2026-12-14 10:00");
            const shown = createNote("Shown", "2026-12-14 09:00");
            start();
            moveTo(DUE);
            moveTo(DUE + HOUR);
            expect(cardsOf(waiting)).toEqual([]);

            restart();
            moveTo(DUE + HOUR + 2 * MINUTE);
            expect(cardsOf(waiting)).toEqual([]);
            expect(cardsOf(shown)).toHaveLength(1);
            expect(service.getSlotCount()).toBe(1);
        });

        it("counts the snoozes too, so that each one returns after a start", () => {
            const { first, second, id } = snoozeFirst();
            moveTo(DUE + HOUR);
            restart();
            expect(cardsOf(second)).toEqual([]);
            expect(service.getSlotCount()).toBe(1);
            moveTo(UNTIL);
            expect(formOf(first, id)).toBe("return");
            expect(cardsOf(second)).toEqual([]);
        });

        it("counts a snooze that ended while the service was stopped", () => {
            const { first, second, id } = snoozeFirst();
            vi.setSystemTime(UNTIL + MINUTE);
            restart();
            expect(formOf(first, id)).toBe("return");
            expect(cardsOf(second)).toEqual([]);
            expect(service.getSlotCount()).toBe(1);
        });

        it("leaves the notice at the cap as it is while a start reads, and until its first sync",
            () => {
                for (const title of [ "First", "Second", "Third", "Fourth" ]) {
                    createNote(title, "2026-12-14 09:00");
                }
                start();
                moveTo(DUE);
                const stored = store.getGenerations(CAP_NOTICE_ID);
                expect(stored).toHaveLength(1);
                const dismiss = vi.spyOn(notificationService, "dismissById");

                // Each slice reads one note.
                let clockMs = 0;
                vi.spyOn(performance, "now").mockImplementation(() => {
                    clockMs += SLICE_MS;
                    return clockMs;
                });
                replaceService();
                getContext().init(() => service.start());
                for (let tick = 0; tick < 10; tick++) {
                    vi.advanceTimersByTime(1);
                }
                expect(countLive()).toBe(1);
                expect(dismiss).not.toHaveBeenCalled();

                // An overdue reminder waits for the first sync, not for a slot.
                vi.setSystemTime(DUE + 5 * MINUTE);
                hasSyncServer = true;
                restart();
                vi.advanceTimersByTime(FIRST_SYNC_WAIT_MS / 2);
                expect(dismiss).not.toHaveBeenCalled();
                getContext().init(() => service.onSyncConverged());
                for (let tick = 0; tick < 10; tick++) {
                    vi.advanceTimersByTime(1);
                }
                expect(dismiss).not.toHaveBeenCalled();
                expect(store.getGenerations(CAP_NOTICE_ID)).toEqual(stored);
            });

        it("raises the notice at the store's limit, and reports no refusal to the windows", () => {
            const toasts = () => sent.filter(({ type }) => type === "toast");
            for (const title of [ "First", "Second" ]) {
                createNote(title, "2026-12-14 09:00");
            }
            fillNotificationStore(999, NOW);
            start();
            moveTo(DUE);
            expect(store.getStoredNotifications()).toHaveLength(1001);
            expect(store.getGenerations(CAP_NOTICE_ID)).toHaveLength(1);

            // Rows that sync brought leave no room for the notice either.
            getContext().init(() => notificationService.dismissById(CAP_NOTICE_ID));
            fillNotificationStore(1019, NOW);
            for (let minute = 1; minute <= 3; minute++) {
                moveTo(DUE + minute * MINUTE);
            }
            expect(store.getGenerations(CAP_NOTICE_ID)).toEqual([]);
            expect(toasts()).toEqual([]);
        });

        it("keeps it for a snooze that ends while the category is off", () => {
            const { first, second, id } = snoozeFirst();
            isCategoryOff = true;
            moveTo(UNTIL + MINUTE);
            expect(formOf(first, id)).toBe("snoozed");
            expect(service.getSlotCount()).toBe(1);
            isCategoryOff = false;
            getContext().init(() =>
                optionService.setOption("notificationDisabledCategories", "[]"));
            settle();
            expect(formOf(first, id)).toBe("return");
            expect(cardsOf(second)).toEqual([]);
        });

        it("gives the slot of a raise that the store refused to another", () => {
            const first = createNote("First", "2026-12-14 09:00");
            const second = createNote("Second", "2026-12-14 10:00");
            start();
            const create = vi.spyOn(notificationService, "create")
                .mockImplementationOnce(() => {
                    throw new NotificationError("invalid-content");
                });
            moveTo(DUE);
            expect(create).toHaveBeenCalled();
            expect(cardsOf(first)).toEqual([]);
            expect(service.getSlotCount()).toBe(0);
            moveTo(DUE + HOUR);
            expect(cardsOf(second)).toHaveLength(1);
        });
    });

    it("erases a card held past its hour at the store's limit, and raises what was parked (37)",
        () => {
            // The due reminder is read first, and parks at the limit.
            const due = createNote("Due", "2026-12-14 09:00");
            const plain = createNote("Plain", "");
            vi.setSystemTime(DUE);
            const card = raiseCard(plain, NOW);
            heldSince.set(card.id, NOW - 2 * 60 * MINUTE);
            fillNotificationStore(999, NOW);
            start();
            expect(cardsOf(plain)).toEqual([]);
            expect(cardsOf(due)).toHaveLength(1);
            expect(heldSince.has(card.id)).toBe(false);
        });
});

describe("a card held without its reminder", () => {
    it("is withdrawn once held an hour, where no sync server is set", () => {
        const plain = createNote("Plain", "");
        start();
        const card = raiseCard(plain, NOW);
        settle();
        expect(service.isHeld(card)).toBe(true);
        expect(heldSince.get(card.id)).toBeDefined();

        moveTo(NOW + 59 * MINUTE);
        expect(cardsOf(plain)).toEqual([ card ]);
        moveTo(NOW + 61 * MINUTE);
        expect(parseReminderTag(cardsOf(plain)[0].tag ?? "")?.form).toBe("withdrawn");
        expect(heldSince.has(card.id)).toBe(false);
    });

    it("logs a record of holds that cannot be written, and writes it at the next tick", () => {
        const logError = vi.spyOn(getLog(), "error");
        const plain = createNote("Plain", "");
        start();
        isHeldSinceFailing = true;
        const card = raiseCard(plain, NOW);
        settle();
        expect(logError)
            .toHaveBeenCalledWith("Reminders: the record of holds could not be written: internal.");
        expect(heldSince.has(card.id)).toBe(false);

        isHeldSinceFailing = false;
        vi.advanceTimersByTime(TICK_MAX_MS);
        expect(heldSince.get(card.id)).toBeDefined();
    });

    it("is withdrawn at a converged sync after the hour, and not before", () => {
        hasSyncServer = true;
        const plain = createNote("Plain", "");
        start();
        const card = raiseCard(plain, NOW);
        settle();
        getContext().init(() => service.onSyncConverged());
        settle();
        expect(cardsOf(plain)).toEqual([ card ]);

        moveTo(NOW + 61 * MINUTE);
        // A read for another reason, without a converged sync, withdraws nothing.
        getContext().init(() => plain.setLabel("reminder:description", "Read again"));
        settle();
        expect(cardsOf(plain)).toEqual([ card ]);
        getContext().init(() => service.onSyncConverged());
        settle();
        expect(parseReminderTag(cardsOf(plain)[0].tag ?? "")?.form).toBe("withdrawn");
    });

    it("keeps the converged sync for a withdrawal that waits for the pace", () => {
        hasSyncServer = true;
        const plain = createNote("Plain", "");
        for (let index = 0; index < 20; index++) {
            createNote(`Due ${index}`, "2026-12-14 09:00");
        }
        start();
        const card = raiseCard(plain, NOW);
        settle();
        moveTo(DUE);

        vi.setSystemTime(DUE + 30_000);
        getContext().init(() => service.onSyncConverged());
        settle();
        expect(cardsOf(plain)).toEqual([ card ]);
        moveTo(DUE + 2 * MINUTE);
        expect(parseReminderTag(cardsOf(plain).at(-1)?.tag ?? "")?.form).toBe("withdrawn");
    });

    it("waits past its hour for the pace, then for a retry, without reading its note before them",
        () => {
            const logError = vi.spyOn(getLog(), "error");
            const plain = createNote("Plain", "");
            for (let index = 0; index < 20; index++) {
                createNote(`Due ${index}`, "2026-12-14 09:00");
            }
            start();
            const card = raiseCard(plain, NOW);
            settle();

            // At the due time, 20 raises use up the pace for a minute, and the hold ends.
            moveTo(DUE);
            expect(formOf(plain, card.id)).toBe("due");
            expect(readsDuring(1000)).toBe(0);
            expect(readsDuring(MINUTE - 3000)).toBe(0);

            // The pace allows the withdrawal, whose write fails; the retry comes a minute later.
            const create = vi.spyOn(notificationService, "create").mockImplementation(() => {
                throw new Error("The disk is full.");
            });
            expect(readsDuring(2000)).toBe(1);
            expect(logError.mock.calls)
                .toEqual([ [ `Reminders: a commit of note ${plain.noteId} failed: internal.` ] ]);
            expect(readsDuring(1000)).toBe(0);
            expect(readsDuring(MINUTE - 3000)).toBe(0);

            create.mockRestore();
            expect(readsDuring(2000)).toBe(1);
            expect(formOf(plain, card.id)).toBe("withdrawn");
            expect(heldSince.has(card.id)).toBe(false);
        });

    it("is released and vouched for once sync brings its reminder", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);
        // Another instance raised the same card: the index takes it, and the read vouches.
        getContext().init(() => service.onSyncedEntityChange("notes", { noteId: note.noteId }));
        expect(service.isHeld(card)).toBe(true);
        const release = vi.spyOn(notificationService, "releaseHeld");
        settle();
        expect(cardsOf(note)).toEqual([ card ]);
        expect(release).toHaveBeenCalledWith([ card.notificationId ]);
    });
});

describe("a reminder that waits", () => {
    it("is not raised when it is removed before its wait ends", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        wait.waiting.add(note.noteId);
        start();
        moveTo(DUE);
        expect(cardsOf(note)).toEqual([]);

        getContext().init(() => ownedLabel(note, "reminder").markAsDeleted());
        settle();
        wait.waiting.clear();
        wait.emit({ kind: "released" });
        settle();
        expect(cardsOf(note)).toEqual([]);
    });

    it("holds the cards of a state that a local change and then sync closed", () => {
        getContext().init(() => hiddenSubtreeService.checkHiddenSubtree());
        const definition = getContext().init(() => createTaskStateNote({ name: "holding",
            title: "Holding", markdownSymbol: "", isCompleted: false, color: "",
            icon: "bx bx-check" }));
        const note = createNote("Dentist", "2026-12-14 09:00");
        getContext().init(() => note.setLabel("taskState", "holding"));
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);
        const label = ownedLabel(definition, "isCompleted");
        const before = label.getPojo();
        // The record of the closing would mark the note by itself.
        const records = vi.spyOn(reminderHooks, "recordStateChange").mockImplementation(() => {});
        getContext().init(() => {
            label.value = "true";
            label.save();
            wait.emit({ kind: "applied", changes: [ {
                entityName: "attributes", before, after: label.getPojo()
            } as TouchedChange ] });
        });
        records.mockRestore();
        settle();
        expect(cardsOf(note)).toEqual([ card ]);
        expect(service.isHeld(card)).toBe(true);
    });

    it("holds after a local and a synced change of one note, and withdraws nothing", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);
        const label = ownedLabel(note, "reminder");
        getContext().init(() => {
            label.value = "2026-12-15 09:00";
            label.save();
            service.onSyncedEntityChange("notes", { noteId: note.noteId });
        });
        settle();
        expect(cardsOf(note).find(({ id }) => id === card.id)).toEqual(card);
    });
});

describe("the check of six hours, for the cards", () => {
    it("gives a live card the mark of a label that came without its event", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);
        const takeWrite = vi.spyOn(reminderHooks, "takeAttributeWrite")
            .mockImplementation(() => {});
        getContext().init(() => writeMark(note.noteId, { key: parseReminderTag(card.tag ?? "")
            ?.key ?? "", occurrence: "2026-12-14T09:00", lineMs: DUE, mark: "read" }));
        takeWrite.mockRestore();
        settle();
        expect(store.hasMark(card.notificationId, "read")).toBe(false);

        moveTo(NOW + CHECK_INTERVAL_MS);
        expect(store.hasMark(card.notificationId, "read")).toBe(true);
    });

    it("leaves a card whose description changed without its event, until the next one", () => {
        const note = createNote("Daily", "2026-12-14 09:00 RRULE:FREQ=DAILY | Old text");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);
        const label = ownedLabel(note, "reminder");
        const takeWrite = vi.spyOn(reminderHooks, "takeAttributeWrite")
            .mockImplementation(() => {});
        getContext().init(() => {
            label.value = "2026-12-14 09:00 RRULE:FREQ=DAILY | New text";
            label.save();
        });
        takeWrite.mockRestore();
        moveTo(NOW + CHECK_INTERVAL_MS);
        expect(cardsOf(note)).toEqual([ card ]);

        moveTo(DUE + 24 * 60 * MINUTE);
        expect(cardsOf(note)[0].content).toContain("New text");
    });
});

describe("the timer", () => {
    it("raises a series at each due time, and runs the build in slices", () => {
        const note = createNote("Daily", "2026-12-14 09:00 RRULE:FREQ=DAILY;COUNT=3");
        getContext().init(() => service.start());
        vi.advanceTimersByTime(0);
        expect(service.getCandidateCount()).toBe(1);

        const raised: string[] = [];
        for (let day = 0; day < 4; day++) {
            vi.advanceTimersByTime(Math.max(0, DUE + day * 24 * 60 * MINUTE - Date.now()));
            raised.push(...cardsOf(note).map(({ raisedAt }) => raisedAt));
        }
        expect([ ...new Set(raised) ]).toEqual([ 0, 1, 2 ].map((day) =>
            formatUtcDateTime(DUE + day * 24 * 60 * MINUTE)));
        expect(service.getCandidateCount()).toBe(0);
    });

    it("reads every note again at a wake, and logs a group of templates past its limits", () => {
        const info = vi.spyOn(getLog(), "info");
        const ring = Array.from({ length: 51 }, (_, index) => createNote(`Ring ${index}`, ""));
        getContext().init(() => {
            for (const [ index, note ] of ring.entries()) {
                note.setRelation("template", ring[(index + 1) % ring.length].noteId);
            }
        });
        start();
        expect(info).toHaveBeenCalledWith(expect.stringContaining("groupTooLarge"));

        hasSyncServer = true;
        const overdue = createNote("Overdue", "2026-12-14 07:00");
        getContext().init(() => service.wake());
        settle();
        expect(cardsOf(overdue)).toEqual([]);
        expect(info).toHaveBeenCalledWith(expect.stringMatching(/ at wake in /u));
    });

    it("takes a timer that fires an hour late for a wake, and raises what came due after a sync",
        () => {
            const info = vi.spyOn(getLog(), "info");
            hasSyncServer = true;
            const first = createNote("First", "2026-12-14 09:00");
            const second = createNote("Second", "2026-12-14 09:30");
            start();
            getContext().init(() => service.onSyncConverged());
            vi.advanceTimersByTime(5 * MINUTE);
            expect(info).not.toHaveBeenCalledWith(expect.stringContaining("found the clock"));

            // A sleep: the clock moves on, and the timer of 30 seconds fires once after it.
            vi.setSystemTime(DUE + 40 * MINUTE);
            vi.advanceTimersByTime(TICK_MAX_MS);
            expect(info).toHaveBeenCalledWith(expect.stringContaining("found the clock"));
            expect([ ...cardsOf(first), ...cardsOf(second) ]).toEqual([]);

            getContext().init(() => service.onSyncConverged());
            vi.advanceTimersByTime(0);
            expect([ ...cardsOf(first), ...cardsOf(second) ].map(({ raisedAt }) => raisedAt))
                .toEqual([ DUE, DUE + 30 * MINUTE ].map((timeMs) => formatUtcDateTime(timeMs)));
        });

    it("lets a wake stand for the check of six hours, which a long sleep left due", () => {
        const info = vi.spyOn(getLog(), "info");
        start();
        vi.setSystemTime(NOW + 24 * 60 * MINUTE);
        vi.advanceTimersByTime(TICK_MAX_MS);
        expect(info).toHaveBeenCalledWith(expect.stringMatching(/ at wake in /u));
        expect(info).not.toHaveBeenCalledWith(expect.stringMatching(/ at check in /u));
    });

    it("takes a clock set back by an hour for a wake", () => {
        const info = vi.spyOn(getLog(), "info");
        start();
        vi.setSystemTime(NOW - 60 * MINUTE);
        vi.advanceTimersByTime(TICK_MAX_MS);
        expect(info).toHaveBeenCalledWith(expect.stringContaining("found the clock"));
        expect(info).toHaveBeenCalledWith(expect.stringMatching(/ at wake in /u));
    });
});

describe("the summary alert", () => {
    it("is sent once the read after a start ends, in place of the alerts that it covers",
        () => {
            const overdue = createNote("Overdue", "2026-12-14 07:00");
            const dueNow = createNote("Due now", "2026-12-14 08:00");
            const later = createNote("Later", "2026-12-14 09:00");
            start();
            expect(summaries().map(({ count }) => count)).toEqual([ 2 ]);
            expect(announced).toEqual(new Set([ ...cardsOf(overdue), ...cardsOf(dueNow) ]
                .map(({ notificationId }) => notificationId)));
            vi.advanceTimersByTime(0);
            expect(alerts()).toEqual([]);

            // A request and the alert of a later card repeat nothing, after its ten minutes too.
            getContext().init(() => service.requestSummary());
            moveTo(DUE);
            vi.advanceTimersByTime(0);
            expect(alerts()).toEqual(cardsOf(later).map(({ notificationId }) => notificationId));
            moveTo(DUE + 15 * MINUTE);
            getContext().init(() => service.requestSummary());
            expect(summaries()).toHaveLength(1);
        });

    it("waits for the first sync after a start, and a request meanwhile sends nothing", () => {
        // A card raised before a restart, while no client was connected.
        clients = 0;
        const stored = createNote("Stored", "2026-12-14 07:00");
        start();
        const overdue = createNote("Overdue", "2026-12-14 07:30");
        hasSyncServer = true;
        clients = 1;
        restart();
        getContext().init(() => service.requestSummary());
        expect(cardsOf(stored)).toHaveLength(1);
        expect(summaries()).toEqual([]);

        getContext().init(() => service.onSyncConverged());
        vi.advanceTimersByTime(0);
        expect(cardsOf(overdue)).toHaveLength(1);
        expect(summaries().map(({ count }) => count)).toEqual([ 2 ]);
    });

    it("waits for a client, whose first request sends it", () => {
        clients = 0;
        createNote("Overdue", "2026-12-14 07:00");
        start();
        expect(summaries()).toEqual([]);
        // A request that reaches the backend before the socket of its window announces nothing.
        getContext().init(() => service.requestSummary());
        expect(summaries()).toEqual([]);
        expect(announced.size).toBe(0);

        clients = 1;
        getContext().init(() => service.requestSummary());
        expect(summaries().map(({ count }) => count)).toEqual([ 1 ]);
    });

    it("is sent after a wake, for what came due while the computer slept", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        vi.setSystemTime(DUE + 40 * MINUTE);
        vi.advanceTimersByTime(TICK_MAX_MS);
        expect(cardsOf(note)).toHaveLength(1);
        expect(summaries().map(({ count }) => count)).toEqual([ 1 ]);
    });

    it("counts a held card past its ten minutes only once it is released", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        clients = 0;
        moveTo(DUE);
        // The alert goes out while no client is connected, so it announces nothing.
        vi.advanceTimersByTime(0);
        const [ card ] = cardsOf(note);
        wait.waiting.add(note.noteId);
        wait.emit({ kind: "grew" });
        moveTo(DUE + 15 * MINUTE);
        clients = 1;
        getContext().init(() => service.requestSummary());
        expect(summaries()).toEqual([]);

        wait.waiting.clear();
        wait.emit({ kind: "released" });
        settle();
        expect(service.isHeld(card)).toBe(false);
        getContext().init(() => service.requestSummary());
        expect(summaries().map(({ count }) => count)).toEqual([ 1 ]);
    });

    it("logs a summary whose record cannot be written, and sends it at the next request", () => {
        const logError = vi.spyOn(getLog(), "error");
        clients = 0;
        createNote("Overdue", "2026-12-14 07:00");
        start();
        clients = 1;
        isRecordFailing = true;
        getContext().init(() => service.requestSummary());
        expect(logError)
            .toHaveBeenCalledWith("Reminders: the summary could not be sent: internal.");
        expect(summaries()).toEqual([]);

        isRecordFailing = false;
        getContext().init(() => service.requestSummary());
        expect(summaries().map(({ count }) => count)).toEqual([ 1 ]);
    });

    it("plays once for two reconnects with the same cards and a restart between them", () => {
        createNote("Overdue", "2026-12-14 07:00");
        start();
        getContext().init(() => service.requestSummary());
        restart();
        getContext().init(() => service.requestSummary());
        expect(summaries().map(({ count }) => count)).toEqual([ 1 ]);
    });

    it("is offered to a core channel of the backend without a client, and recorded once shown",
        () => {
            clients = 0;
            const device = presentAlerts({});
            const first = createNote("First", "2026-12-14 07:00");
            start();
            // Nothing claims it, and no client is connected: nothing is sent or recorded.
            expect(device.offered)
                .toEqual([ expect.objectContaining({ kind: "summary", count: 1 }) ]);
            expect(summaries()).toEqual([]);

            device.claim = { isShown: true };
            getContext().init(() => service.requestSummary());
            const [ summary ] = summaries();
            expect(summary)
                .toMatchObject({ count: 1, claimed: { isShown: true, isSounded: false } });
            expect(announced.size).toBe(0);
            expect(device.port.confirmAlert(summary.id)).toBe(true);
            expect(announced).toEqual(new Set(cardsOf(first).map(({ notificationId }) =>
                notificationId)));
        });

    it("leaves out a card while a core channel of the backend shows its alert, and counts it "
        + "once the channel gives it back", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        const device = presentAlerts({ isShown: true });
        moveTo(DUE);
        vi.advanceTimersByTime(0);
        const [ card ] = cardsOf(note);
        expect(service.isAnnounced(card)).toBe(true);
        getContext().init(() => service.requestSummary());
        expect(summaries()).toEqual([]);

        expect(device.port.releaseAlert(card.notificationId)).toBe(true);
        expect(service.isAnnounced(card)).toBe(false);
        device.claim = {};
        getContext().init(() => service.requestSummary());
        expect(summaries().map(({ count }) => count)).toEqual([ 1 ]);
        expect(announced).toEqual(new Set([ card.notificationId ]));
    });
});

describe("the options", () => {
    it("withdraw the cards of an old all-day time, and raise at the new one", () => {
        const note = createNote("Birthday", "2026-12-14");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);

        setOption("reminderAllDayTime", "10:00");
        settle();
        expect(parseReminderTag(cardsOf(note).find(({ id }) => id === card.id)?.tag ?? "")?.form)
            .toBe("withdrawn");
        moveTo(DUE + 60 * MINUTE);
        expect(cardsOf(note).filter(({ id }) => id !== card.id)).toHaveLength(1);
    });

    it("withdraw on a change of the zone, also when cards of the note change in that second",
        () => {
            const note = createNote("Dentist", "2026-12-14 09:00");
            start();
            moveTo(DUE);
            const [ card ] = cardsOf(note);

            setOption("reminderTimeZone", "Europe/London");
            // Another card of the note, as sync brings one with the zone.
            raiseCard(note, DUE);
            settle();
            expect(formOf(note, card.id)).toBe("withdrawn");
        });
});

describe("a change made here", () => {
    it("withdraws also when an answer changed the cards of the note in that second", () => {
        const note = createNote("Dentist", "2026-12-14 08:30");
        getContext().init(() => note.addLabel("reminder", "2026-12-14 09:00"));
        start();
        moveTo(DUE);
        const first = cardAt(note, DUE - 30 * MINUTE).id;
        const second = cardAt(note, DUE).id;

        getContext().init(() => getSql().transactional(() => snoozeCard(
            { id: first, raisedAtMs: DUE - 30 * MINUTE }, { duration: "10m" },
            { nowMs: Date.now(), source: "user", notifications: notificationService })));
        getContext().init(() => notificationService.notifyChanged());
        getContext().init(() => {
            for (const label of note.getOwnedLabels("reminder")) {
                if (label.value === "2026-12-14 09:00") {
                    label.markAsDeleted();
                }
            }
        });
        settle();
        expect(formOf(note, first)).toBe("snoozed");
        expect(formOf(note, second)).toBe("withdrawn");
    });
});

describe("a change that takes away more cards than the pace allows", () => {
    let shown: { note: BNote; id: string }[];

    /** 30 all-day reminders whose cards wait, with the whole pace free. */
    beforeEach(() => {
        const created = Array.from({ length: 30 }, (_, index) =>
            createNote(`Day ${index}`, "2026-12-14"));
        start();
        moveTo(DUE);
        moveTo(DUE + 2 * MINUTE);
        shown = created.map((note) => ({ note, id: cardAt(note, DUE).id }));
        vi.setSystemTime(DUE + 4 * MINUTE);
    });

    function removeAll() {
        getContext().init(() => {
            for (const { note } of shown) {
                ownedLabel(note, "reminder").markAsDeleted();
            }
        });
        settle();
    }

    function countWithdrawn() {
        return shown.filter(({ note, id }) => formOf(note, id) === "withdrawn").length;
    }

    it("withdraws the rest once the pace allows it, also after another change of the cards", () => {
        removeAll();
        expect(countWithdrawn()).toBe(20);
        // A card of another device on a note whose withdrawal waits.
        const [ waiting ] = shown.filter(({ note, id }) => formOf(note, id) === "due");
        const other = raiseCard(waiting.note, DUE);
        settle();

        moveTo(DUE + 6 * MINUTE);
        expect(countWithdrawn()).toBe(30);
        expect(heldSince).toEqual(new Map([ [ other.id, expect.any(Number) ] ]));
    });

    it("withdraws a card after a write that failed", () => {
        shown = shown.slice(0, 1);
        const create = vi.spyOn(notificationService, "create").mockImplementation(() => {
            throw new Error("The disk is full.");
        });
        removeAll();
        expect(countWithdrawn()).toBe(0);
        create.mockRestore();
        moveTo(DUE + 6 * MINUTE);
        expect(countWithdrawn()).toBe(1);
    });

    it("holds a card whose note a sync changes while its withdrawal waits", () => {
        removeAll();
        getContext().init(() => {
            for (const { note } of shown) {
                service.onSyncedEntityChange("notes", { noteId: note.noteId });
            }
        });
        settle();
        moveTo(DUE + 6 * MINUTE);
        expect(countWithdrawn()).toBe(20);
        expect(heldSince.size).toBe(10);
    });

    it("replaces every card at a new all-day time, and leaves none of the old one", () => {
        const old = new Set(liveCards().map(({ id }) => id));
        setOption("reminderAllDayTime", "08:30");
        settle();
        for (let minute = 5; minute <= 9; minute++) {
            moveTo(DUE + minute * MINUTE);
        }
        expect(liveCards().filter(({ id }) => old.has(id))).toEqual([]);
        expect(countLive()).toBe(30);
        expect(heldSince.size).toBe(0);
    });
});

describe("a protected session", () => {
    afterEach(() => {
        protectedSessionService.resetDataKey();
    });

    it("gives the cards of protected notes their private text when it opens", () => {
        const secret = createNote("Dentist", "2026-12-14 09:00 | Bring the X-rays");
        const plain = createNote("Plain", "2026-12-14 09:00");
        secret.isProtected = true;
        try {
            start();
            moveTo(DUE);
            const [ card ] = cardsOf(secret);
            expect(store.getPrivateText(card.notificationId)).toBeFalsy();

            protectedSessionService.setDataKey(PROTECTED_KEY);
            const create = vi.spyOn(notificationService, "create");
            getContext().init(() => service.onProtectedSessionOpened());
            vi.advanceTimersByTime(0);
            expect(store.getPrivateText(card.notificationId)).toBeTruthy();
            expect(notificationService.getById(card.id))
                .toMatchObject({ protectedDescription: "Bring the X-rays" });
            // Only the protected note is read, and its card is raised again once.
            expect(create).toHaveBeenCalledTimes(1);
            expect(cardsOf(plain)).toHaveLength(1);
        } finally {
            secret.isProtected = false;
        }
    });
});

describe("the edges of the service", () => {
    it("answers for a row without a tag, starts once, and hears nothing before it starts", () => {
        expect(service.isHeld({ notificationId: "abcdefghijkl000000001", tag: null }))
            .toBe(false);
        getContext().init(() => {
            service.onProtectedSessionOpened();
            service.onSyncConverged();
            service.onLocalEntityChange("notes", {});
            service.onSyncedEntityChange("branches", {});
            service.onSyncedEntityChange("notes", {});
        });
        heldSince.set(`${REMINDER_PRODUCER_NAME}:goneCard000000000001`, NOW);
        start();
        getContext().init(() => {
            service.start();
            service.onSyncedEntityChange("options", { name: "reminderTimeZone" });
        });
        expect(service.getCandidateCount()).toBe(0);
        expect(heldSince.size).toBe(0);
    });

    it("forgets a card that someone erased, and wakes what waited for a row", () => {
        const plain = createNote("Plain", "");
        start();
        const card = raiseCard(plain, NOW);
        settle();
        expect(heldSince.has(card.id)).toBe(true);

        getContext().init(() => notificationService.dismiss(
            [ { id: card.id, raisedAt: card.raisedAt } ], "handler"));
        settle();
        expect(heldSince.has(card.id)).toBe(false);
        // A converged sync after it finds no card for a time that it had kept.
        heldSince.set(card.id, NOW);
        getContext().init(() => service.onSyncConverged());
        settle();
    });

    it("keeps an option change over a later local one, and reads nothing for other options", () => {
        const note = createNote("Birthday", "2026-12-14");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);
        getContext().init(() => {
            optionService.setOption("locale", "en");
            optionService.setOption("reminderAllDayTime", "10:00");
            note.setLabel("reminder:description", "Cake");
        });
        settle();
        expect(parseReminderTag(cardsOf(note).find(({ id }) => id === card.id)?.tag ?? "")
            ?.form).toBe("withdrawn");
    });

    it("reads a waiting note again when the hold of its server ends", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        wait.waiting.add(note.noteId);
        wait.nextEndMs = DUE + 30 * MINUTE;
        start();
        moveTo(DUE);
        expect(cardsOf(note)).toEqual([]);

        wait.waiting.clear();
        moveTo(DUE + 31 * MINUTE);
        expect(cardsOf(note)).toHaveLength(1);
        // A card of a note that does not wait keeps its vouching when another note waits.
        wait.waiting.add("anotherNote1");
        wait.emit({ kind: "grew" });
        expect(service.isHeld(cardsOf(note)[0])).toBe(false);
    });

    it("leaves an occurrence that someone erased, without asking the store again", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        moveTo(DUE);
        const [ card ] = cardsOf(note);
        const create = vi.spyOn(notificationService, "create");
        getContext().init(() => notificationService.dismiss(
            [ { id: card.id, raisedAt: card.raisedAt } ], "handler"));
        // The read after the erasure asks once, and the store answers `erased`.
        settle();
        getContext().init(() => note.setLabel("reminder:description", "Again"));
        settle();
        getContext().init(() => note.setLabel("reminder:description", "And again"));
        settle();
        expect(create).toHaveBeenCalledTimes(1);
        expect(cardsOf(note)).toEqual([]);
    });

    it("parks, waits for the category or retries after a refusal that it did not foresee", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        start();
        const create = vi.spyOn(notificationService, "create");
        create.mockReturnValueOnce({ outcome: "overBudget", notification: null });
        moveTo(DUE);
        expect(cardsOf(note)).toEqual([]);
        moveTo(DUE + 30_000);
        expect(cardsOf(note)).toEqual([]);
        moveTo(DUE + 61_000);
        expect(cardsOf(note)).toHaveLength(1);

        const other = createNote("Other", "2026-12-14 09:00 | Other");
        create.mockReturnValueOnce({ outcome: "categoryOff", notification: null });
        settle();
        expect(cardsOf(other)).toEqual([]);
        getContext().init(() => optionService.setOption("notificationDisabledCategories", "[]"));
        settle();
        expect(cardsOf(other)).toHaveLength(1);

        // The store refuses a row after all: the reminder waits until the store loses one.
        const third = createNote("Third", "2026-12-14 09:00 | Third");
        create.mockImplementationOnce(() => {
            throw new NotificationError("full");
        });
        settle();
        expect(cardsOf(third)).toEqual([]);
        const [ card ] = cardsOf(other);
        getContext().init(() => notificationService.dismiss(
            [ { id: card.id, raisedAt: card.raisedAt } ], "handler"));
        settle();
        expect(cardsOf(third)).toHaveLength(1);
    });

    it("logs a notice that it cannot raise", () => {
        const error = vi.spyOn(getLog(), "error");
        vi.spyOn(notificationService, "create").mockImplementation(() => {
            throw new Error("boom");
        });
        createNote("Fresh", "tomorrow at nine", NOW);
        start();
        expect(error).toHaveBeenCalledWith("Reminders: a notice could not be raised: internal.");
    });

    it("runs a long build in slices, and indexes the newest of two stored generations", () => {
        const notesDue = Array.from({ length: 4 }, (_, index) =>
            createNote(`Due ${index}`, "2026-12-14 09:00"));
        vi.setSystemTime(DUE);
        let clockMs = 0;
        vi.spyOn(performance, "now").mockImplementation(() => {
            clockMs += 10;
            return clockMs;
        });
        const info = vi.spyOn(getLog(), "info");
        getContext().init(() => {
            service.start();
            // A mark during the build keeps the build going.
            notesDue[3].setLabel("reminder:description", "Marked");
        });
        // A timer that a timer arms for now runs a millisecond later on the fake clock.
        for (let tick = 0; tick < 20; tick++) {
            vi.advanceTimersByTime(1);
        }
        const built = info.mock.calls.map(([ line ]) => String(line))
            .find((line) => line.includes(" at start in "));
        expect(Number(/, (\d+) slices,/u.exec(built ?? "")?.[1])).toBeGreaterThan(1);
        expect(notesDue.every((note) => cardsOf(note).length === 1)).toBe(true);

        const [ card ] = cardsOf(notesDue[0]);
        const olderMs = DUE - 1000;
        getContext().init(() => getSql().transactional(() => {
            new BNotification({
                notificationId: getNotificationId(card.id, olderMs), id: card.id,
                raisedAt: formatUtcDateTime(olderMs), tag: card.tag, noteId: card.noteId,
                category: "reminder", type: "persistent", attentionLevel: "high",
                isSensitive: false, producer: REMINDER_PRODUCER_NAME, content: card.content,
                utcDateCreated: formatUtcDateTime(olderMs),
                utcDateModified: formatUtcDateTime(olderMs)
            }).save();
        }));
        settle();
        expect(service.isHeld(card)).toBe(false);
    });

    it("formats in the language of the instance when no formatting locale is set", () => {
        const note = createNote("Dentist", "2026-12-14 09:00");
        const formatting = becca.options["formattingLocale"];
        delete becca.options["formattingLocale"];
        try {
            start();
            moveTo(DUE);
        } finally {
            becca.options["formattingLocale"] = formatting;
        }
        expect(cardsOf(note)[0].content).toContain("2026");
    });
});

class FakeWait {
    readonly waiting = new Set<string>();
    nextEndMs: number | null = null;
    /** The service asks once for each note that it reads. */
    reads = 0;
    private readonly listeners = new Set<(event: SyncWaitEvent) => void>();

    isNoteWaiting(noteId: string) {
        this.reads++;
        return this.waiting.has(noteId);
    }

    getNextEndMs(nowMs: number) {
        return this.nextEndMs !== null && this.nextEndMs > nowMs ? this.nextEndMs : null;
    }

    subscribe(listener: (event: SyncWaitEvent) => void) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    emit(event: SyncWaitEvent) {
        for (const listener of this.listeners) {
            listener(event);
        }
    }
}

function makeService(candidateLimit?: number) {
    return new ReminderService({
        notifications: notificationService,
        getSyncWait: () => wait as unknown as SyncWait,
        hasSyncServer: () => hasSyncServer,
        isCategoryOff: () => isCategoryOff,
        readHeldSince: () => new Map(heldSince),
        writeHeldSince: (entries) => {
            if (isHeldSinceFailing) {
                throw new Error("The disk is full.");
            }
            heldSince = new Map(entries);
        },
        readAnnounced: () => new Set(announced),
        writeAnnounced: (notificationIds) => {
            if (isRecordFailing) {
                throw new Error("The disk is full.");
            }
            announced = new Set(notificationIds);
        },
        sendToClients: (message) => sent.push(message),
        getClientCount: () => clients
    }, candidateLimit);
}

function start() {
    getContext().init(() => {
        service.start();
        service.runDue();
    });
}

/**
 * Starts a new service with an empty memory and the records of the old one, as a restart does,
 * which keeps at most `candidateLimit` candidates.
 */
function restart(candidateLimit?: number) {
    replaceService(candidateLimit);
    start();
}

function replaceService(candidateLimit?: number) {
    service.stop();
    service = makeService(candidateLimit);
    notificationService.registerProducerGate(REMINDER_PRODUCER_NAME, service.getGate());
    setReminderService(service);
}

/** Moves the clock and runs what came due, as the timer does. */
function moveTo(timeMs: number) {
    vi.setSystemTime(timeMs);
    settle();
}

/** Runs the timer for `ms`, and returns how many notes the service read meanwhile. */
function readsDuring(ms: number) {
    const before = wait.reads;
    vi.advanceTimersByTime(ms);
    return wait.reads - before;
}

/** Runs the marks after their quiet second and everything that they bring. */
function settle() {
    getContext().init(() => {
        notificationService.notifyChanged();
        vi.advanceTimersByTime(MARK_QUIET_MS);
        service.runDue();
    });
}

/** A note with a `#reminder` written at `writtenAtMs`. The clock goes back to where it was. */
function createNote(title: string, reminder: string, writtenAtMs = WRITTEN): BNote {
    const nowMs = Date.now();
    vi.setSystemTime(writtenAtMs);
    const note = getContext().init(() => {
        const { note: created } = notes.createNewNote({
            parentNoteId: "root", title, content: "", type: "text"
        });
        created.setLabel("reminder", reminder);
        return created;
    });
    vi.setSystemTime(nowMs);
    return note;
}

/** A note without labels under a parent. */
function createPlainNote(title: string, parentNoteId: string): BNote {
    return getContext().init(() => notes.createNewNote({
        parentNoteId, title, content: "", type: "text"
    }).note);
}

/** A label that the note owns, which the spec wrote. */
function ownedLabel(note: BNote, name: string) {
    const label = note.getOwnedLabel(name);
    if (!label) {
        throw new Error(`The note has no label ${name}.`);
    }
    return label;
}

function setOption(name: "reminderTimeZone" | "reminderAllDayTime", value: string) {
    getContext().init(() => optionService.setOption(name, value));
}

function cardsOf(note: BNote) {
    return getReminderGenerations(note);
}

/** The form of the tag of the newest generation of an ID of the note. */
function formOf(note: BNote, id: string) {
    return parseReminderTag(cardsOf(note).filter((card) => card.id === id).at(-1)?.tag ?? "")
        ?.form;
}

/** The generation of the note raised at a time. */
function cardAt(note: BNote, raisedAtMs: number) {
    const card = cardsOf(note).find(({ raisedAt }) => raisedAt === formatUtcDateTime(raisedAtMs));
    if (!card) {
        throw new Error("The note has no card raised at that time.");
    }
    return card;
}

/** The live cards of the producer. */
function liveCards() {
    return Object.values(becca.notifications).filter(({ producer, tag }) =>
        producer === REMINDER_PRODUCER_NAME
        && [ "due", "return", "back" ].includes(parseReminderTag(tag ?? "")?.form ?? ""));
}

function countLive() {
    return liveCards().length;
}

/** A card for a key that no reminder of the note gives, as an offline device raised it. */
function raiseCard(note: BNote, raisedAtMs: number) {
    const id = `${REMINDER_PRODUCER_NAME}:heldCard000000000001`;
    getContext().init(() => notificationService.create({
        id, raisedAt: formatUtcDateTime(raisedAtMs), noteId: note.noteId,
        tag: formatReminderTag({ form: "due", key: "zzzzzzzzzzzz",
            occurrence: "2026-12-14T08:00" }),
        category: "reminder", type: "persistent", attentionLevel: "high"
    }, REMINDER_PRODUCER));
    return becca.notifications[getNotificationId(id, raisedAtMs)];
}

/** The reasons of the reads of every note that the log reports, in their order. */
function buildReasons(info: { mock: { calls: unknown[][] } }) {
    return info.mock.calls.flatMap(([ message ]) =>
        /^Reminders: read \d+ notes at (\w+) in /u.exec(String(message))?.[1] ?? []);
}

function alerts() {
    return sent.flatMap((message) =>
        message.type === "notification-alert" ? [ message.notificationId ] : []);
}

function summaries() {
    return sent.flatMap((message) => message.type === "reminder-summary" ? [ message ] : []);
}

/** The notes of each message of a changed status, in their order. */
function statusChanges() {
    return sent.flatMap((message) =>
        message.type === "reminder-status-changed" ? [ message.noteIds ] : []);
}

/**
 * Registers a core channel of the backend that claims `claim` of each alert, and gives the alerts
 * that it was offered. The test can change `claim`.
 */
function presentAlerts(claim: AlertPresentation) {
    const host = new BackendNotificationHost({
        getService: () => notificationService,
        isSilent: () => false,
        isSoundOn: () => true,
        getEtapiTokenName: () => null,
        subscribeToEntityEvents: () => {}
    });
    const ports: BackendNotificationPort[] = [];
    const offered: NotificationAlert[] = [];
    host.register({
        id: "spec:device", actor: "user", text: "public", alertRank: 100,
        connect: (port) => {
            ports.push(port);
        },
        presentAlert: (alert, offer) => {
            offered.push(alert);
            offer.claim(device.claim);
        }
    });
    notificationService.setAlertHost(host);
    const device = { claim, offered, port: ports[0] };
    return device;
}

