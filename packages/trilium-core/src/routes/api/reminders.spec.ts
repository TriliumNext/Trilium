import { REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import type {
    ReminderApiErrorBody,
    ReminderErrorBody,
    ReminderInfo,
    ReminderListPage,
    ReminderMarkResponse,
    ReminderNoteAnswer,
    ReminderPromptInfo,
    ReminderStatuses
} from "@triliumnext/commons/src/lib/reminders/api.js";
import type { ReminderClassName } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { getReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca";
import BAttribute from "../../becca/entities/battribute";
import type BNote from "../../becca/entities/bnote";
import config from "../../services/config";
import { getContext } from "../../services/context";
import { getLog } from "../../services/log";
import { getNotificationService } from "../../services/notifications/index";
import notes from "../../services/notes";
import optionService from "../../services/options";
import { findReminders, listReminders } from "../../services/reminders/api";
import { commitReminder } from "../../services/reminders/commit";
import { readNoteReminders, walkReminderNote } from "../../services/reminders/definitions";
import { setReminderService } from "../../services/reminders/index";
import { toPlanLabels } from "../../services/reminders/mark_request";
import { ReminderIndex, setReminderIndex } from "../../services/reminders/reminder_index";
import type ReminderService from "../../services/reminders/service";
import { readState } from "../../services/reminders/state";
import { getSyncWait } from "../../services/reminders/sync_wait";
import { getSql } from "../../services/sql/index";
import sqlInit from "../../services/sql_init";
import { CoreApiTester } from "../../test/api_tester";
import { clearTables, deleteReminderNotes, failOnCall } from "../../test/notification_fixtures";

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
        deleteReminderNotes();
        clearTables(TABLES);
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
    it("answer what the prompts need, Snooze, and Dismiss with new dates or without", async () => {
        const note = createNote("2026-12-14 09:00 askForReschedule snooze=5m");
        const card = raise(note);
        const prompt = await api.get(`/api/reminders/notification/${card.id}`);
        expect(prompt).toMatchObject({ status: 200, body: { snooze: "5m", asksForReschedule: true,
            isEntryDate: false, start: "2026-12-14 09:00" } });
        expect((await api.post("/api/reminders/dismiss",
            { body: { ...refOf(card), start: "2026-12-20 10:00" } })).status).toBe(204);
        expect(note.getOwnedLabelValue("reminder"))
            .toBe("2026-12-20 10:00 askForReschedule snooze=5m");

        // The prompt of a reminder with an end has the end, and a Dismiss takes a new one.
        const meeting = createNote("2026-12-14 09:00 -> 10:00 askForReschedule");
        const meetingCard = raise(meeting);
        expect((await api.get(`/api/reminders/notification/${meetingCard.id}`)).body)
            .toMatchObject({ start: "2026-12-14 09:00", end: "10:00" });
        expect((await api.post("/api/reminders/dismiss", { body: {
            ...refOf(meetingCard), start: "2026-12-20 09:00", end: "12:00" } })).status).toBe(204);
        expect(meeting.getOwnedLabelValue("reminder"))
            .toBe("2026-12-20 09:00 -> 12:00 askForReschedule");

        const other = createNote("2026-12-14 09:00");
        const otherCard = raise(other);
        expect((await api.post("/api/reminders/snooze",
            { body: { ...refOf(otherCard), duration: "15m" } })).status).toBe(204);
        expect(readState(other.noteId, keyOf(otherCard))?.untilMs).toBe(NOW + 15 * 60_000);

        const plainNote = createNote("2026-12-14 09:00 | Plain");
        const plain = raise(plainNote);
        expect((await api.post("/api/reminders/dismiss", { body: refOf(plain) })).status)
            .toBe(204);
        expect(readState(plainNote.noteId, keyOf(plain))?.kind).toBe("dismissed");
    });

    it("refuse a body of another form, a start that passed and a card that no longer waits",
        async () => {
            const note = createNote("2026-12-14 09:00 askForReschedule");
            const card = raise(note);
            const ref = refOf(card);
            for (const response of [
                await api.get("/api/reminders/notification/x"),
                await api.post("/api/reminders/snooze", { body: { ...ref, duration: "0m" } }),
                await api.post("/api/reminders/snooze", { body: ref }),
                await api.post("/api/reminders/snooze", { body: { ...ref, duration: 5 } }),
                await api.post("/api/reminders/snooze",
                    { body: { ...ref, raisedAt: "yesterday", duration: "5m" } }),
                await api.post("/api/reminders/snooze",
                    { body: { ...ref, id: "trilium:reminders:short", duration: "5m" } }),
                await api.post("/api/reminders/dismiss"),
                await api.post("/api/reminders/dismiss", { body: { id: card.id } }),
                await api.post("/api/reminders/dismiss", { body: { ...ref, start: 5 } }),
                await api.post("/api/reminders/dismiss", { body: { ...ref, start: "tomorrow" } }),
                await api.post("/api/reminders/dismiss", { body: { ...ref, end: "2027-01-01" } }),
                await api.post("/api/reminders/dismiss",
                    { body: { ...ref, start: "2027-01-01", end: 5 } }),
                await api.post("/api/reminders/dismiss",
                    { body: { ...ref, start: "2027-01-01", end: null } }),
                await api.post("/api/reminders/dismiss",
                    { body: { ...ref, start: "2027-01-01", end: "soon" } })
            ]) {
                expect(response).toMatchObject({ status: 400, body: { code: "invalid-input" } });
            }
            expect(await api.post("/api/reminders/dismiss",
                { body: { ...ref, start: "2026-12-14 08:00" } }))
                .toMatchObject({ status: 400, body: { code: "date-passed" } });
            expect(parseReminderTag(becca.notifications[card.notificationId]?.tag ?? "")?.form)
                .toBe("due");

            // New dates for a card that was answered, or that the list no longer shows.
            expect((await api.post("/api/reminders/dismiss", { body: ref })).status).toBe(204);
            for (const body of [ { ...ref, start: "2027-01-01" },
                { ...ref, id: `${REMINDER_PRODUCER_NAME}:unknownReminder00001`,
                    start: "2027-01-01" } ]) {
                expect(await api.post("/api/reminders/dismiss", { body }), body.id)
                    .toMatchObject({ status: 409, body: { code: "stale" } });
            }
            expect(note.getOwnedLabelValue("reminder")).toBe("2026-12-14 09:00 askForReschedule");
            expect((await api.post("/api/reminders/dismiss", { body: ref })).status).toBe(204);
        });

    it("answer the defaults for an ID without a card, and refuse a date that cannot be written",
        async () => {
            const unknown = await api.get(
                `/api/reminders/notification/${REMINDER_PRODUCER_NAME}:unknownReminder00001`);
            expect(unknown).toMatchObject({ status: 200,
                body: {
                    class: null, snooze: "10m", asksForReschedule: false, isEntryDate: false
                } });
            expect(Object.keys(unknown.body as object)).toHaveLength(4);

            const note = createNote("2026-12-14 09:00 -> 2026-12-15 10:00 askForReschedule");
            const card = raise(note);
            expect(await api.post("/api/reminders/dismiss",
                { body: { ...refOf(card), start: "9999-12-31 09:00" } }))
                .toMatchObject({ status: 400, body: { code: "date-unwritable" } });
            expect(note.getOwnedLabelValue("reminder"))
                .toBe("2026-12-14 09:00 -> 2026-12-15 10:00 askForReschedule");
            expect(readState(note.noteId, keyOf(card))).toBeNull();
        });

    it("refuse every route on a database that has not opened, and on one set read-only",
        async () => {
            const card = raise(createNote("2026-12-14 09:00"));
            const send = () => Promise.all([
                api.get(`/api/reminders/notification/${card.id}`),
                api.post("/api/reminders/snooze", { body: { ...refOf(card), duration: "5m" } }),
                api.post("/api/reminders/dismiss", { body: refOf(card) }),
                api.post("/api/reminders/mark"),
                api.post("/api/reminders/mark/undo")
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

describe("the routes of the methods of scripts", () => {
    it("create, list, search and remove a reminder", async () => {
        const note = createNote("2026-12-20 | Existing");
        const created = await api.post<ReminderInfo>("/api/reminders/create", { body: {
            noteId: note.noteId, reminder: { startDate: "2026-12-21", startTime: "9:30" } } });
        const definition = `reminder:${note.noteId}@2026-12-21 09:30`;
        expect(created).toMatchObject({ status: 200, body: { noteId: note.noteId, definition,
            startDate: "2026-12-21", startTime: "09:30" } });

        const listed = await api.get<ReminderInfo[]>(`/api/reminders/note/${note.noteId}`);
        expect(listed.body.map((reminder) => reminder.definition))
            .toEqual([ `reminder:${note.noteId}@2026-12-20 | Existing`, definition ]);
        // A frontend script gets the objects of a backend script.
        expect(listed.body).toEqual(listReminders(note.noteId));
        expect(created.body).toEqual(listReminders(note.noteId)[1]);
        const found = await api.post<ReminderInfo[]>("/api/reminders/search",
            { body: { range: "2026-12-21", params: { includeDismissed: true } } });
        expect(found.body).toEqual(findReminders("2026-12-21", { includeDismissed: true }));
        expect(found.body.filter(({ noteId }) => noteId === note.noteId)
            .map(({ occurrence }) => occurrence)).toEqual([ { date: "2026-12-21", time: "09:30",
            notifyDate: "2026-12-21", notifyTime: "09:30", isDismissed: false } ]);
        expect((await api.post<ReminderInfo[]>("/api/reminders/search",
            { body: { range: "2026-12-21" } })).status).toBe(200);

        for (const isRemoved of [ true, false ]) {
            expect(await api.post("/api/reminders/remove", { body: { definition } }))
                .toMatchObject({ status: 200, body: { isRemoved } });
        }
    });

    it("remove a longhand that gives no reminder only with isUnscheduledIncluded", async () => {
        const entry = createNote("");
        getContext().init(() => {
            entry.setLabel("startDate", "2026-12-24");
            entry.setLabel("reminder:notifyBeforeStart", "off");
        });
        const definition = `reminder:${entry.noteId}`;
        expect(await api.post("/api/reminders/remove", { body: { definition } }))
            .toMatchObject({ status: 200, body: { isRemoved: false } });
        expect(await api.post("/api/reminders/remove",
            { body: { definition, isUnscheduledIncluded: true, expectedLabels: [] } }))
            .toMatchObject({ status: 200, body: { isRemoved: false } });
        expect(await api.post("/api/reminders/remove",
            { body: { definition, isUnscheduledIncluded: true } }))
            .toMatchObject({ status: 200, body: { isRemoved: true } });
        expect(entry.getOwnedLabels("reminder")).toEqual([]);
        expect(entry.getLabelValue("startDate")).toBe("2026-12-24");
    });

    it("answer each refusal with its status", async () => {
        const note = createNote("2026-12-20");
        const cases: [ string, unknown, number, string ][] = [
            [ "create", { noteId: note.noteId, reminder: { startDate: "2026-12-32" } }, 400,
                "invalid-date" ],
            [ "create", { noteId: note.noteId }, 400, "invalid-input" ],
            [ "create", { noteId: note.noteId, reminder: { startDate: "2026-12-20",
                notifyBeforeEndMinutes: 0 } }, 400, "no-end" ],
            [ "create", { noteId: note.noteId, reminder: { startDate: "2026-12-20",
                notifyBeforeStartMinutes: false } }, 400, "no-notification" ],
            [ "create", undefined, 400, "invalid-input" ],
            [ "create", { noteId: "unknownNote1", reminder: { startDate: "2026-12-20" } }, 404,
                "note-not-found" ],
            [ "search", { range: "someday" }, 400, "invalid-range" ],
            [ "search", { range: "2026-12-21 -> 2026-12-20" }, 400, "end-before-start" ],
            [ "search", undefined, 400, "invalid-input" ],
            [ "remove", { definition: "x" }, 400, "invalid-input" ],
            [ "remove", { definition: `reminder:${note.noteId}`, isUnscheduledIncluded: "yes" },
                400, "invalid-input" ],
            [ "remove", undefined, 400, "invalid-input" ]
        ];
        for (const [ route, body, status, code ] of cases) {
            expect(await api.post(`/api/reminders/${route}`, { body }), JSON.stringify(body))
                .toMatchObject({ status, body: { code } });
        }

        const taker = createNote("2026-12-25");
        getContext().init(() => taker.setRelation("inherit", note.noteId));
        expect(await api.post("/api/reminders/create",
            { body: { noteId: note.noteId, reminder: { startDate: "2026-12-26" } } }))
            .toMatchObject({ status: 409, body: { code: "shared-labels" } });
        const entry = createNote("2026-12-20");
        getContext().init(() => {
            entry.setLabel("calendar:startDate", "reminder");
            entry.setLabel("startDate", "2026-12-24");
        });
        expect(await api.post("/api/reminders/remove",
            { body: { definition: `reminder:${entry.noteId}@2026-12-20` } }))
            .toMatchObject({ status: 409, body: { code: "calendar-labels" } });
    });

    it("refuse every route before the database opens, and the writes on a read-only one",
        async () => {
            const note = createNote("2026-12-20");
            const definition = `reminder:${note.noteId}@2026-12-20`;
            const send = () => Promise.all([
                api.post("/api/reminders/create",
                    { body: { noteId: note.noteId, reminder: { startDate: "2026-12-20" } } }),
                api.post("/api/reminders/remove", { body: { definition } }),
                api.post("/api/reminders/search", { body: { range: "2026-12-20" } }),
                api.get(`/api/reminders/note/${note.noteId}`)
            ]);

            const isInitialized = vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);
            for (const response of await send()) {
                expect(response).toMatchObject({ status: 409, body: { code: "not-initialized" } });
            }
            isInitialized.mockRestore();

            config.General.readOnly = true;
            try {
                const [ create, remove, search, list ] = await send();
                for (const response of [ create, remove ]) {
                    expect(response).toMatchObject({ status: 409, body: { code: "read-only" } });
                }
                expect(search.status).toBe(200);
                expect(list).toMatchObject({ status: 200, body: [ { definition } ] });
            } finally {
                config.General.readOnly = false;
            }
        });

    it("answer a failed write without its message, and log it", async () => {
        const note = createNote("2026-12-20");
        const logError = vi.spyOn(getLog(), "error");
        vi.spyOn(BAttribute.prototype, "save").mockImplementation(() => {
            throw new TypeError(`Unexpected ${MARKER}`);
        });

        const response = await api.post<ReminderApiErrorBody>("/api/reminders/create",
            { body: { noteId: note.noteId, reminder: { startDate: "2026-12-21" } } });
        expect(response.status).toBe(500);
        expect(JSON.stringify(response.body)).not.toContain(MARKER);
        expect(logError).toHaveBeenCalledWith(expect.stringContaining("failed: internal."));
        vi.restoreAllMocks();
        expect(becca.getNoteOrThrow(note.noteId).getOwnedLabelValues("reminder"))
            .toEqual([ "2026-12-20" ]);
    });
});

describe("the route of the statuses", () => {
    it("answers the status of each note with its times in UTC, and refuses another body",
        async () => {
            const ahead = createNote("2026-12-20 10:00");
            const waiting = createNote("2026-12-14 09:00");
            raise(waiting);
            const snoozed = createNote("2026-12-14 09:00 | Call");
            await api.post("/api/reminders/snooze",
                { body: { ...refOf(raise(snoozed)), duration: "15m" } });
            const off = createNote("off");
            const noteIds = [ ahead, waiting, snoozed, off ].map(({ noteId }) => noteId);

            const response = await api.post<ReminderStatuses>("/api/reminders/status",
                { body: { noteIds: [ ...noteIds, "unknownNote1" ] } });
            expect(response.status).toBe(200);
            expect(response.body).toEqual({
                [ahead.noteId]: { status: "scheduled", time: "2026-12-20 08:00:00.000Z" },
                [waiting.noteId]: { status: "due", time: "2026-12-14 07:00:00.000Z" },
                [snoozed.noteId]: { status: "snoozed", time: "2026-12-14 07:00:00.000Z",
                    until: "2026-12-14 07:35:00.000Z" }
            });

            for (const body of [ undefined, { noteIds: ahead.noteId }, { noteIds: [ 1 ] } ]) {
                expect(await api.post("/api/reminders/status", { body }), JSON.stringify(body))
                    .toMatchObject({ status: 400, body: { code: "invalid-input" } });
            }
            vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);
            expect(await api.post("/api/reminders/status", { body: { noteIds: [] } }))
                .toMatchObject({ status: 409, body: { code: "not-initialized" } });
        });
});

describe("the route of a note's answers", () => {
    it("answers a snooze with its label, and refuses before the database opens", async () => {
        const note = createNote("2026-12-14 09:00 | Call");
        const card = raise(note);
        await api.post("/api/reminders/snooze", { body: { ...refOf(card), duration: "15m" } });

        const url = `/api/reminders/note/${note.noteId}/answers`;
        expect(await api.get<ReminderNoteAnswer[]>(url)).toMatchObject({ status: 200, body: [ {
            attributeId: note.getOwnedLabels("reminder")[0].attributeId, notifyBefore: "start",
            answer: "snoozed", occurrence: "2026-12-14T09:00", until: "2026-12-14 07:35:00.000Z"
        } ] });
        vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);
        expect(await api.get(url))
            .toMatchObject({ status: 409, body: { code: "not-initialized" } });
    });
});

describe("the routes of the state of a task", () => {
    /** A task due at 09:00 on 14 December whose card waits, with a request that closes it. */
    function createMark() {
        const task = createNote("", "due");
        vi.setSystemTime(WRITTEN);
        getContext().init(() => task.setLabel("dueDate", "2026-12-14"));
        vi.setSystemTime(NOW);
        const card = raise(task);
        const list = walkReminderNote(task.noteId);
        const request = {
            ...refOf(card), otherCards: [],
            from: { id: "_taskStateNone", name: "none", isCompleted: false },
            to: { id: "_taskStateDone", name: "done", isCompleted: true },
            labels: typeof list === "string" ? [] : toPlanLabels(task.noteId, list),
            changes: [ { name: "taskState", value: "done" } ]
        };
        return { task, card, request };
    }

    it("offer a state for the pressed generation, set it and take the labels back", async () => {
        const { task, card, request } = createMark();
        const url = `/api/reminders/notification/${card.id}`;
        expect((await api.get(url)).body).not.toHaveProperty("mark");
        const prompt = await api.get<ReminderPromptInfo>(url,
            { query: { raisedAt: card.raisedAt } });
        expect(prompt).toMatchObject({ status: 200,
            body: { class: "due", mark: { day: "2026-12-14", otherCards: [] } } });

        const marked = await api.post<ReminderMarkResponse>("/api/reminders/mark",
            { body: request });
        expect(marked).toMatchObject({ status: 200, body: { undo: { noteId: task.noteId,
            restore: [], added: [ expect.any(String) ] } } });
        expect(task.getOwnedLabelValue("taskState")).toBe("done");
        expect(readState(task.noteId, keyOf(card))?.kind).toBe("dismissed");
        const { undo } = marked.body;
        expect((await api.post("/api/reminders/mark/undo", { body: undo })).status).toBe(204);
        expect(task.hasOwnedLabel("taskState")).toBe(false);

        // The card was answered, and the labels are no longer those after the answer.
        expect(await api.post("/api/reminders/mark", { body: request }))
            .toMatchObject({ status: 409, body: { code: "stale" } });
        expect(await api.post("/api/reminders/mark/undo", { body: undo }))
            .toMatchObject({ status: 409, body: { code: "stale" } });
    });

    it("refuse a body of another form, and write nothing", async () => {
        const { task, card, request } = createMark();
        for (const body of [ undefined, {}, { ...request, raisedAt: "yesterday" },
            { ...request, changes: [ { name: "color", value: "red" } ] } ]) {
            expect(await api.post("/api/reminders/mark", { body }), JSON.stringify(body))
                .toMatchObject({ status: 400, body: { code: "invalid-input" } });
        }
        for (const body of [ undefined, {}, { noteId: task.noteId } ]) {
            expect(await api.post("/api/reminders/mark/undo", { body }), JSON.stringify(body))
                .toMatchObject({ status: 400, body: { code: "invalid-input" } });
        }
        expect(await api.get(`/api/reminders/notification/${card.id}`,
            { query: { raisedAt: "yesterday" } }))
            .toMatchObject({ status: 400, body: { code: "invalid-input" } });
        expect(readState(task.noteId, keyOf(card))).toBeNull();
    });

    it("answer a failed write without its message, and leave the task as it was", async () => {
        const { task, card, request } = createMark();
        const logError = vi.spyOn(getLog(), "error");
        failOnCall(BAttribute.prototype, "save", 2);
        const response = await api.post("/api/reminders/mark", { body: request });
        expect(response.status).toBe(500);
        expect(JSON.stringify(response.body)).not.toContain("injected");
        expect(JSON.stringify(logError.mock.calls)).not.toContain("injected");
        // Becca was loaded again, so the notes are new objects.
        expect(becca.getNoteOrThrow(task.noteId).hasOwnedLabel("taskState")).toBe(false);
        expect(readState(task.noteId, keyOf(card))).toBeNull();
        vi.restoreAllMocks();
        expect((await api.post("/api/reminders/mark", { body: request })).status).toBe(200);
    });
});

describe("the routes for the due date of a task", () => {
    /** A card that waits, of a due date that asks for a new date at a Dismiss. */
    function raiseDueDate() {
        const note = createNote("2026-12-14 09:00 askForReschedule snooze=5m", "due");
        const card = raise(note);
        const setState = (state: string) =>
            getContext().init(() => note.setLabel("taskState", state));
        return { note, card, setState, url: `/api/reminders/notification/${card.id}` };
    }

    it("answer its card with the class, and take a snooze and a new date", async () => {
        const { note, card, url } = raiseDueDate();
        expect(await api.get(url)).toMatchObject({ status: 200, body: { class: "due",
            snooze: "5m", asksForReschedule: true, isEntryDate: false,
            start: "2026-12-14 09:00" } });
        expect((await api.post("/api/reminders/snooze",
            { body: { ...refOf(card), duration: "3d" } })).status).toBe(204);
        expect(readState(note.noteId, keyOf(card))).toMatchObject({ kind: "snoozed",
            untilMs: NOW + 3 * 24 * 60 * 60_000 });

        const moved = raiseDueDate();
        expect((await api.post("/api/reminders/dismiss",
            { body: { ...refOf(moved.card), start: "2026-12-20 10:00" } })).status).toBe(204);
        expect(moved.note.getOwnedLabelValue("due"))
            .toBe("2026-12-20 10:00 askForReschedule snooze=5m");
    });

    it("refuse a snooze and a new date once the task is done, until it is opened", async () => {
        const { note, card, setState, url } = raiseDueDate();
        const body = refOf(card);
        const snooze = () => api.post("/api/reminders/snooze",
            { body: { ...body, duration: "5m" } });
        for (const state of [ "done", "cancelled" ]) {
            setState(state);
            const prompt = await api.get(url);
            expect(prompt, state).toMatchObject({ status: 200, body: { class: "due",
                asksForReschedule: false } });
            expect(await snooze(), state)
                .toMatchObject({ status: 409, body: { code: "stale" } });
            expect(await api.post("/api/reminders/dismiss",
                { body: { ...body, start: "2026-12-20 10:00" } }), state)
                .toMatchObject({ status: 409, body: { code: "stale" } });
            expect(readState(note.noteId, keyOf(card)), state).toBeNull();
            expect(note.getOwnedLabelValue("due"), state)
                .toBe("2026-12-14 09:00 askForReschedule snooze=5m");
        }

        setState("doing");
        expect((await api.get(url)).body).toMatchObject({ asksForReschedule: true });
        expect((await snooze()).status).toBe(204);
        expect(readState(note.noteId, keyOf(card))?.kind).toBe("snoozed");
        // The card was answered: a snooze of its earlier generation changes nothing.
        setState("done");
        expect((await snooze()).status).toBe(204);
        const gone = { ...body, id: `${REMINDER_PRODUCER_NAME}:unknownReminder00001` };
        expect((await api.post("/api/reminders/snooze",
            { body: { ...gone, duration: "5m" } })).status).toBe(204);

        // Dismiss without a date closes the card of a task that is done.
        const other = raiseDueDate();
        other.setState("done");
        expect((await api.post("/api/reminders/dismiss", { body: refOf(other.card) })).status)
            .toBe(204);
        expect(readState(other.note.noteId, keyOf(other.card))?.kind).toBe("dismissed");
        expect(formOf(other.card)).toBe("dismissed");
    });

    it("create, find and remove it by its class, beside a reminder of the same date", async () => {
        const note = createNote("2026-12-21");
        const create = (reminder: object) => api.post<ReminderInfo>("/api/reminders/create",
            { body: { noteId: note.noteId, reminder } });
        const definition = `due:${note.noteId}@2026-12-21`;
        const created = await create({ class: "due", startDate: "2026-12-21" });
        expect(created).toMatchObject({ status: 200, body: { class: "due", definition } });
        expect(created.body).not.toHaveProperty("isSuppressed");
        for (const reminder of [ { class: "task", startDate: "2026-12-21" },
            { class: "due", startDate: "2026-12-21", endDate: "2026-12-22" },
            { class: "due", startDate: "2026-12-21", notifyBeforeEndMinutes: 5 } ]) {
            expect(await create(reminder), JSON.stringify(reminder))
                .toMatchObject({ status: 400, body: { code: "invalid-input" } });
        }

        getContext().init(() => note.setLabel("taskState", "done"));
        const find = async (params: object) => (await api.post<ReminderInfo[]>(
            "/api/reminders/search", { body: { range: "2026-12-21", params } })).body
            .filter(({ noteId }) => noteId === note.noteId)
            .map((found) => [ found.class ?? "reminder", found.isSuppressed ?? false ]);
        expect(await find({})).toEqual([ [ "due", true ], [ "reminder", true ] ]);
        expect(await find({ class: "due" })).toEqual([ [ "due", true ] ]);
        expect(await find({ class: "reminder" })).toEqual([ [ "reminder", true ] ]);
        expect(await api.post("/api/reminders/search",
            { body: { range: "2026-12-21", params: { class: "task" } } }))
            .toMatchObject({ status: 400, body: { code: "invalid-input" } });
        expect((await api.get<ReminderInfo[]>(`/api/reminders/note/${note.noteId}`)).body)
            .toEqual(listReminders(note.noteId));

        expect(await api.post("/api/reminders/remove", { body: { definition } }))
            .toMatchObject({ status: 200, body: { isRemoved: true } });
        expect(note.getOwnedLabelValues("due")).toEqual([]);
        expect(note.getOwnedLabelValues("reminder")).toEqual([ "2026-12-21" ]);
    });

    it("give its status and its answers with the class, and none while the task is done",
        async () => {
            const { note, card, setState } = raiseDueDate();
            const statusOf = async () => (await api.post<ReminderStatuses>(
                "/api/reminders/status", { body: { noteIds: [ note.noteId ] } })).body[note.noteId];
            const answersOf = async () => (await api.get<ReminderNoteAnswer[]>(
                `/api/reminders/note/${note.noteId}/answers`)).body;
            const [ { attributeId } ] = note.getOwnedLabels("due");
            expect(await statusOf())
                .toEqual({ class: "due", status: "due", time: "2026-12-14 07:00:00.000Z" });
            expect(await answersOf()).toEqual([]);

            await api.post("/api/reminders/snooze", { body: { ...refOf(card), duration: "1d" } });
            const snoozed = { class: "due", attributeId, notifyBefore: "start",
                answer: "snoozed", occurrence: "2026-12-14T09:00",
                until: "2026-12-15 07:20:00.000Z" };
            expect(await statusOf()).toEqual({ class: "due", status: "snoozed",
                time: "2026-12-14 07:00:00.000Z", until: "2026-12-15 07:20:00.000Z" });
            expect(await answersOf()).toEqual([ snoozed ]);

            setState("done");
            expect(await statusOf()).toBeUndefined();
            expect(await answersOf()).toEqual([ { class: "due", attributeId,
                notifyBefore: "start", answer: "suppressed" } ]);
            // The snooze is still ahead, so it counts again.
            setState("none");
            expect(await statusOf()).toMatchObject({ status: "snoozed" });
            expect(await answersOf()).toEqual([ snoozed ]);
        });
});

describe("the route of the list", () => {
    let index: ReminderIndex;

    beforeEach(() => {
        index = new ReminderIndex({
            notifications: getNotificationService(),
            getSyncWait,
            sendToClients: () => {},
            runTask: async (task) => getContext().init(task),
            yieldTask: async () => {}
        });
        setReminderIndex(index);
    });

    afterEach(() => {
        index.stop();
        setReminderIndex(null);
    });

    it("answers a page, and refuses a body of another form", async () => {
        const note = createNote("2026-12-14 09:00 | Visit");
        const page = await api.post<ReminderListPage>("/api/reminders/list",
            { body: { ancestorNoteId: note.noteId, direction: "backward" } });
        expect(page).toMatchObject({ status: 200, body: { entries: [ {
            noteId: note.noteId, status: "overdue", time: "2026-12-14 07:00:00.000Z"
        } ], counts: { overdue: 1 }, evaluatedAt: "2026-12-14 07:20:00.000Z" } });

        const task = createNote("2026-12-14 09:00", "due");
        const listTask = async () => (await api.post<ReminderListPage>("/api/reminders/list",
            { body: { ancestorNoteId: task.noteId, direction: "backward" } })).body;
        expect(await listTask()).toMatchObject({ entries: [ { status: "overdue",
            reminder: { class: "due", definition: `due:${task.noteId}@2026-12-14 09:00` },
            attributeId: task.getOwnedLabels("due")[0].attributeId } ], counts: { overdue: 1 } });
        expect(page.body.entries[0].reminder).not.toHaveProperty("class");
        getContext().init(() => task.setLabel("taskState", "done"));
        expect(await listTask()).toMatchObject({ entries: [], counts: { overdue: 0 } });

        for (const body of [ { statuses: [ "snoozed" ] }, { search: "a b c d e f g h i j k" },
            { search: "x".repeat(1001) }, { ancestorNoteId: 5 }, { ignoreHoistedNote: 1 },
            { direction: "sideways" }, { cursor: { time: "x", id: "y" } }, { anchor: "now" },
            { limit: 501 } ]) {
            expect(await api.post<ReminderApiErrorBody>("/api/reminders/list", { body }),
                JSON.stringify(body)).toMatchObject({ status: 400,
                body: { code: "invalid-input" } });
        }
    });

    it("refuses an ancestor that went away while the query waited for its turn", async () => {
        const ancestor = createNote("2026-12-14 09:00");
        const runTask = async <T>(task: () => T) => {
            getContext().init(() => ancestor.deleteNote());
            return getContext().init(task);
        };
        index.stop();
        index = new ReminderIndex({ notifications: getNotificationService(), getSyncWait,
            sendToClients: () => {}, runTask, yieldTask: async () => {} });
        setReminderIndex(index);
        expect(await api.post("/api/reminders/list",
            { body: { ancestorNoteId: ancestor.noteId } }))
            .toMatchObject({ status: 404, body: { code: "note-not-found" } });
    });

    it("answers an error that is no refusal without its message, and an unopened database",
        async () => {
            const logError = vi.spyOn(getLog(), "error");
            vi.spyOn(index, "query").mockRejectedValue(new TypeError(`Unexpected ${MARKER}`));
            const response = await api.post("/api/reminders/list", { body: {} });
            expect(response.status).toBe(500);
            expect(JSON.stringify(response.body)).not.toContain(MARKER);
            expect(logError).toHaveBeenCalledWith(expect.stringContaining("failed: internal."));
            expect(JSON.stringify(logError.mock.calls)).not.toContain(MARKER);

            vi.spyOn(sqlInit, "isDbInitialized").mockReturnValue(false);
            expect(await api.post("/api/reminders/list", { body: {} }))
                .toMatchObject({ status: 409, body: { code: "not-initialized" } });
        });
});

/**
 * A note with a `#reminder`, or the label of another class, written before the due time. The clock
 * moves on to `NOW` after.
 */
function createNote(reminder: string, reminderClass: ReminderClassName = "reminder"): BNote {
    vi.setSystemTime(WRITTEN);
    const note = getContext().init(() => {
        const { note: created } = notes.createNewNote({
            parentNoteId: "root", title: "Routes", content: "", type: "text"
        });
        created.setLabel(reminderClass, reminder);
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
        holdsSlot: false,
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

/** The form of the newest generation of a card. */
function formOf({ id }: { id: string }) {
    const newest = Object.values(becca.notifications).filter((card) => card.id === id)
        .sort((a, b) => a.raisedAt.localeCompare(b.raisedAt)).at(-1);
    return parseReminderTag(newest?.tag ?? "")?.form;
}

function keyOf(card: { tag: string | null }) {
    return parseReminderTag(card.tag ?? "")?.key ?? "";
}
