import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import type {
    ReminderDismissResponse,
    ReminderErrorBody
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca";
import type BNote from "../../becca/entities/bnote";
import config from "../../services/config";
import { getContext } from "../../services/context";
import { getLog } from "../../services/log";
import { getNotificationService } from "../../services/notifications/index";
import notes from "../../services/notes";
import optionService from "../../services/options";
import { commitReminder } from "../../services/reminders/commit";
import { readNoteReminders } from "../../services/reminders/definitions";
import { setReminderService } from "../../services/reminders/index";
import type ReminderService from "../../services/reminders/service";
import { readState } from "../../services/reminders/state";
import { parseReminderTag } from "../../services/reminders/tags";
import { getReminderZone } from "../../services/reminders/zone";
import { getSql } from "../../services/sql/index";
import sqlInit from "../../services/sql_init";
import { CoreApiTester } from "../../test/api_tester";

const ZONE = "Europe/Bucharest";
const MARKER = "Recognizable-5d1c";
/** 06:00 on 14 December in the zone, when the reminders are written. */
const WRITTEN = Date.UTC(2026, 11, 14, 4, 0, 0);
/** 09:00 on 14 December in the zone. */
const DUE = Date.UTC(2026, 11, 14, 7, 0, 0);
const NOW = DUE + 20 * 60_000;
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];

let api: CoreApiTester;

beforeAll(() => {
    api = CoreApiTester.build();
});

beforeEach(() => {
    vi.useFakeTimers({ now: WRITTEN, toFake: [ "Date" ] });
    getContext().init(() => getSql().transactional(() => {
        for (const label of becca.findAttributes("label", "reminder")) {
            becca.notes[label.noteId]?.deleteNote();
        }
        for (const table of TABLES) {
            getSql().execute(`DELETE FROM ${table}`);
            getSql().execute("DELETE FROM entity_changes WHERE entityName = ?", [ table ]);
        }
        optionService.setOption("reminderTimeZone", ZONE);
        optionService.setOption("reminderAllDayTime", "09:00");
        optionService.setOption("notificationDisabledCategories", "[]");
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
});

afterEach(() => {
    getNotificationService().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("the reminder routes", () => {
    it("answer what the prompts need, Snooze, Dismiss and the reschedule", async () => {
        const note = createNote("2026-12-14 09:00 askForReschedule snooze=5m");
        const card = raise(note);
        const prompt = await api.get(`/api/reminders/notification/${card.id}`);
        expect(prompt).toMatchObject({ status: 200,
            body: { snooze: "5m", asksForReschedule: true, isEntryDate: false } });

        const dismissed = await api.post<ReminderDismissResponse>("/api/reminders/dismiss",
            { body: refOf(card) });
        expect(dismissed.status).toBe(200);
        const reference = dismissed.body.reschedule?.reference;
        expect(reference).toMatchObject({ ...refOf(card), noteId: note.noteId });
        expect((await api.post("/api/reminders/reschedule",
            { body: { reference, start: "2026-12-20 10:00" } })).status).toBe(204);
        expect(note.getOwnedLabelValue("reminder"))
            .toBe("2026-12-20 10:00 askForReschedule snooze=5m");

        const other = createNote("2026-12-14 09:00");
        const otherCard = raise(other);
        expect((await api.post("/api/reminders/snooze",
            { body: { ...refOf(otherCard), duration: "15m" } })).status).toBe(204);
        expect(readState(other.noteId, keyOf(otherCard))?.untilMs).toBe(NOW + 15 * 60_000);

        const plain = raise(createNote("2026-12-14 09:00 | Plain"));
        expect(await api.post("/api/reminders/dismiss", { body: refOf(plain) }))
            .toMatchObject({ status: 200, body: {} });
    });

    it("refuse a body of another form, a start that passed and a stale reference", async () => {
        const note = createNote("2026-12-14 09:00 askForReschedule");
        const card = raise(note);
        for (const response of [
            await api.get("/api/reminders/notification/x"),
            await api.post("/api/reminders/snooze", { body: { ...refOf(card), duration: "0m" } }),
            await api.post("/api/reminders/snooze", { body: refOf(card) }),
            await api.post("/api/reminders/snooze", { body: { ...refOf(card), duration: 5 } }),
            await api.post("/api/reminders/snooze",
                { body: { ...refOf(card), raisedAt: "yesterday", duration: "5m" } }),
            await api.post("/api/reminders/snooze",
                { body: { ...refOf(card), id: "trilium:reminders:short", duration: "5m" } }),
            await api.post("/api/reminders/dismiss", { body: { id: card.id } })
        ]) {
            expect(response).toMatchObject({ status: 400, body: { code: "invalid-input" } });
        }

        const dismissed = await api.post<ReminderDismissResponse>("/api/reminders/dismiss",
            { body: refOf(card) });
        const reference = dismissed.body.reschedule?.reference;
        expect(await api.post("/api/reminders/reschedule",
            { body: { reference, start: "2026-12-14 08:00" } }))
            .toMatchObject({ status: 400, body: { code: "date-passed" } });
        expect(await api.post("/api/reminders/reschedule",
            { body: { reference: { ...reference, revision: "other" }, start: "2026-12-20" } }))
            .toMatchObject({ status: 409, body: { code: "stale" } });
        for (const body of [ undefined, { reference: null, start: "2027-01-01" },
            { reference: { ...reference, revision: 5 }, start: "2027-01-01" },
            { reference: { ...reference, noteId: undefined }, start: "2027-01-01" },
            { reference, start: 5 }, { reference, start: "tomorrow" } ]) {
            expect(await api.post("/api/reminders/reschedule", { body }), JSON.stringify(body))
                .toMatchObject({ status: 400, body: { code: "invalid-input" } });
        }
    });

    it("answer the defaults for an ID without a card, and refuse a date that cannot be written",
        async () => {
            expect(await api.get(`/api/reminders/notification/${REMINDER_PRODUCER_NAME
            }:unknownReminder00001`)).toMatchObject({ status: 200,
                body: { snooze: "10m", asksForReschedule: false, isEntryDate: false } });

            const note = createNote("2026-12-14 09:00 -> 2026-12-15 10:00 askForReschedule");
            const card = raise(note);
            const dismissed = await api.post<ReminderDismissResponse>("/api/reminders/dismiss",
                { body: refOf(card) });
            const reference = dismissed.body.reschedule?.reference;
            expect(await api.post("/api/reminders/reschedule",
                { body: { reference, start: "9999-12-31 09:00" } }))
                .toMatchObject({ status: 400, body: { code: "date-unwritable" } });
            expect(note.getOwnedLabelValue("reminder"))
                .toBe("2026-12-14 09:00 -> 2026-12-15 10:00 askForReschedule");
        });

    it("refuse every route on a database that has not opened, and on one set read-only",
        async () => {
            const card = raise(createNote("2026-12-14 09:00"));
            const send = () => Promise.all([
                api.get(`/api/reminders/notification/${card.id}`),
                api.post("/api/reminders/snooze", { body: { ...refOf(card), duration: "5m" } }),
                api.post("/api/reminders/dismiss", { body: refOf(card) }),
                api.post("/api/reminders/reschedule", { body: {} })
            ]);

            const isInitialized = vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);
            for (const response of await send()) {
                expect(response).toMatchObject({ status: 409, body: { code: "not-initialized" } });
            }
            isInitialized.mockRestore();

            config.General.readOnly = true;
            try {
                for (const response of await send()) {
                    expect(response).toMatchObject({ status: 409, body: { code: "read-only" } });
                }
            } finally {
                config.General.readOnly = false;
            }
            expect(parseReminderTag(becca.notifications[card.notificationId]?.tag ?? "")?.form)
                .toBe("due");
        });

    it("ask the service that runs for the summary, and answer nothing, also without one",
        async () => {
            expect((await api.post("/api/reminders/summary")).status).toBe(204);
            const service = { requestSummary: vi.fn() };
            setReminderService(service as unknown as ReminderService);
            try {
                expect((await api.post("/api/reminders/summary")).status).toBe(204);
                expect(service.requestSummary).toHaveBeenCalledTimes(1);
            } finally {
                setReminderService(null);
            }
        });

    it("answer an error that is no refusal without its message, also in the log", async () => {
        const card = raise(createNote("2026-12-14 09:00"));
        const logError = vi.spyOn(getLog(), "error");
        vi.spyOn(getNotificationService(), "create").mockImplementation(() => {
            throw new TypeError(`Unexpected ${MARKER}`);
        });

        const response = await api.post<ReminderErrorBody>("/api/reminders/dismiss",
            { body: refOf(card) });
        expect(response.status).toBe(500);
        expect(JSON.stringify(response.body)).not.toContain(MARKER);
        expect(logError).toHaveBeenCalledWith(expect.stringContaining("failed: internal."));
        expect(JSON.stringify(logError.mock.calls)).not.toContain(MARKER);
        expect(getSql().getValue(/*sql*/`SELECT COUNT(*) FROM attributes
            WHERE noteId = ? AND name = 'reminder:state' AND isDeleted = 0`, [ card.noteId ]))
            .toBe(0);
    });
});

/** A note with a `#reminder` written before the due time. The clock moves on to `NOW` after. */
function createNote(reminder: string): BNote {
    vi.setSystemTime(WRITTEN);
    const note = getContext().init(() => {
        const { note: created } = notes.createNewNote({
            parentNoteId: "root", title: "Routes", content: "", type: "text"
        });
        created.setLabel("reminder", reminder);
        return created;
    });
    vi.setSystemTime(NOW);
    return note;
}

/** Raises the current occurrence of the note's reminder, as the commit does. */
function raise(note: BNote) {
    const [ definition ] = readNoteReminders(note.noteId,
        { zone: ZONE, allDayTime: "09:00" }).reminders;
    getContext().init(() => commitReminder({
        noteId: note.noteId, id: definition.notificationId, key: definition.key, definition,
        wasFound: true, removedBy: null
    }, {
        nowMs: NOW,
        notifications: getNotificationService(),
        settings: { zone: getReminderZone(ZONE), allDayTime: 540,
            text: { locale: "en", zone: ZONE } },
        capacity: { isCategoryOff: false, hasFreeSlot: true, isStoreFull: false,
            isParkedAtStore: false, paceLeft: 20 },
        isNoteWaiting: false,
        isFirstSyncPending: false,
        heldSinceMs: null,
        canEndUnresolved: false,
        erasedUpToMs: null
    }));
    const card = Object.values(becca.notifications).find(({ noteId, producer }) =>
        noteId === note.noteId && producer === REMINDER_PRODUCER_NAME);
    if (!card) {
        throw new Error("No card was raised.");
    }
    return card;
}

function refOf(card: { id: string; raisedAt: string }) {
    return { id: card.id, raisedAt: card.raisedAt };
}

function keyOf(card: { tag: string | null }) {
    return parseReminderTag(card.tag ?? "")?.key ?? "";
}
