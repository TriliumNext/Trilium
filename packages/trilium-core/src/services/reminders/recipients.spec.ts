import { NOTIFICATION_LIVE_LIMIT } from "@triliumnext/commons";
import type { ReminderListPage } from "@triliumnext/commons/src/lib/reminders/api.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";
import { CoreApiTester } from "../../test/api_tester.js";
import {
    clearTables, deleteReminderNotes, fillNotificationStore
} from "../../test/notification_fixtures.js";
import {
    type Connection, CONNECTIONS, UserConnections
} from "../../test/user_connections.js";
import * as cls from "../context.js";
import noteService from "../notes.js";
import { getNotificationService } from "../notifications/index.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import { getReminderService, setReminderService, startReminders } from "./index.js";
import { getReminderIndex, setReminderIndex } from "./reminder_index.js";
import { readState } from "./state.js";

/** Standalone has no users, so every card is for its one client. */
const isBrowserRuntime = typeof self !== "undefined";

const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];
/** 08:00 in UTC, when the reminders are written. */
const WRITTEN = Date.UTC(2026, 11, 14, 8);
const DUE = Date.UTC(2026, 11, 14, 9);

const users = new UserConnections();
const { userIds } = users;
const as = users.as.bind(users);

describe.skipIf(isBrowserRuntime)("the recipients of reminders", () => {
    let api: CoreApiTester;
    let noteIds: string[] = [];

    beforeAll(() => {
        users.open("reminder");
        api = CoreApiTester.build();
    });

    beforeEach(() => {
        vi.useFakeTimers({ now: WRITTEN, toFake: [ "Date", "setTimeout", "clearTimeout" ] });
        users.connected = [ ...CONNECTIONS ];
        cls.initAsSystem(() => getSql().transactional(() => {
            deleteReminderNotes();
            clearTables(TABLES);
            optionService.setOption("reminderTimeZone", "Etc/UTC");
            optionService.setOption("notificationDisabledCategories", "[]");
        }));
        becca.notifications = {};
        becca.notificationMarks = {};
        becca.notificationPrivateTexts = {};
        cls.initAsSystem(() => startReminders());
        users.forgetMessages();
    });

    afterEach(() => {
        getReminderService()?.stop();
        setReminderService(null);
        setReminderIndex(null);
        getNotificationService().stop();
        cls.initAsSystem(() => {
            for (const noteId of noteIds) {
                becca.allNotes[noteId]?.deleteNote();
            }
        });
        noteIds = [];
        vi.useRealTimers();
    });

    afterAll(() => users.close());

    /** A note of the user with a reminder at `DUE`, at the top of their tree. */
    function createNote(name: Connection, title: string): BNote {
        const note = as(name, () => getSql().transactional(() => {
            const { note: created } = noteService.createNewNote({
                parentNoteId: "root", title, content: "", type: "text"
            });
            created.setLabel("reminder", "2026-12-14 09:00");
            return created;
        }));
        noteIds.push(note.noteId);
        return note;
    }

    /** Runs the service, as its timer does, at a second past `DUE` unless a time is given. */
    function runDue(nowMs = DUE + 1000) {
        vi.setSystemTime(nowMs);
        cls.initAsSystem(() => {
            getReminderService()?.runDue();
            getNotificationService().notifyChanged();
        });
    }

    const cardsOf = (name: Connection) => as(name, () => getNotificationService().list());
    const titlesOf = (name: Connection) => cardsOf(name)
        .map(({ noteId }) => becca.allNotes[noteId ?? ""]?.title);
    const readAnswer = (note: BNote, tag: string | undefined) =>
        cls.initAsSystem(() => readState(note.noteId, tag?.split(":")[2] ?? ""));
    const sessionOf = (name: Connection) => ({ session: { userId: userIds[name] } });

    it("raises a card for the owner of the note alone", () => {
        createNote("alice", "Of Alice");
        createNote("bob", "Of Bob");
        createNote("primary", "Of the primary admin");
        runDue();

        expect(titlesOf("alice")).toEqual([ "Of Alice" ]);
        expect(titlesOf("bob")).toEqual([ "Of Bob" ]);
        expect(titlesOf("primary")).toEqual([ "Of the primary admin" ]);
        expect(titlesOf("admin")).toEqual([]);
    });

    it("holds back the reminders of a user whose store is full, and of nobody else", () => {
        fillNotificationStore(NOTIFICATION_LIVE_LIMIT, WRITTEN, userIds.alice);
        const ofAlice = createNote("alice", "Of Alice");
        createNote("bob", "Of Bob");
        runDue();
        const hasCard = () => cardsOf("alice").some(({ noteId }) => noteId === ofAlice.noteId);
        expect(hasCard()).toBe(false);
        expect(titlesOf("bob")).toEqual([ "Of Bob" ]);

        as("alice", () => getNotificationService().dismissById("filler0"));
        cls.initAsSystem(() => getNotificationService().notifyChanged());
        runDue(DUE + 10_000);
        expect(hasCard()).toBe(true);
    });

    it("lets only the owner answer, and keeps the entry of the answer theirs", async () => {
        const note = createNote("alice", "Of Alice");
        runDue();
        const [ card ] = cardsOf("alice");
        const body = { id: card.id, raisedAt: card.raisedAt };

        for (const name of [ "bob", "admin", "primary" ] as const) {
            await api.post("/api/reminders/dismiss", { body, ...sessionOf(name) });
            await api.post("/api/reminders/snooze",
                { body: { ...body, duration: "15m" }, ...sessionOf(name) });
            const prompt = await api.get(`/api/reminders/notification/${card.id}`, sessionOf(name));
            expect(prompt.body, name).not.toHaveProperty("start");
        }
        // The window of the desktop app has no user, and acts for the primary admin.
        await api.post("/api/reminders/dismiss", { body });
        expect(readAnswer(note, card.tag)).toBeNull();

        const prompt = await api.get(`/api/reminders/notification/${card.id}`, sessionOf("alice"));
        expect(prompt.body).toHaveProperty("start", "2026-12-14 09:00");
        const answer = await api.post("/api/reminders/dismiss", { body, ...sessionOf("alice") });
        expect(answer.status).toBe(204);
        expect(readAnswer(note, card.tag)?.kind).toBe("dismissed");
        expect(cardsOf("alice")).toMatchObject([ { noteId: note.noteId, state: "read" } ]);
        expect(titlesOf("primary")).toEqual([]);
    });

    it("lists a card that waits only to its owner", async () => {
        createNote("alice", "Of Alice");
        runDue();
        const [ card ] = cardsOf("alice");
        cls.initAsSystem(() => getReminderIndex());

        const listFor = async (name: Connection) => {
            const pending = api.post("/api/reminders/list",
                { body: { direction: "backward" }, ...sessionOf(name) });
            await vi.advanceTimersByTimeAsync(1000);
            return ((await pending).body as ReminderListPage).entries;
        };
        expect((await listFor("alice"))[0]?.card).toEqual({ id: card.id, raisedAt: card.raisedAt });
        const [ ofPrimary ] = await listFor("primary");
        expect(ofPrimary?.status).toBe("overdue");
        expect(ofPrimary).not.toHaveProperty("card");
        expect(await listFor("bob")).toEqual([]);
    });

    it("sends each user a summary of their own cards, and the notes whose status changed", () => {
        users.connected = [];
        const ofAlice = createNote("alice", "Of Alice");
        const ofBob = [ createNote("bob", "Of Bob"), createNote("bob", "Also of Bob") ]
            .map(({ noteId }) => noteId);
        users.connected = [ "alice", "primary", "window" ];
        runDue();
        // The cards came while Bob was away.
        users.forgetMessages();
        users.connected = [ ...CONNECTIONS ];
        cls.initAsSystem(() => getReminderService()?.requestSummary());

        expect(users.messages("bob", "reminder-summary")).toMatchObject([ { count: 2 } ]);
        for (const name of [ "alice", "admin", "primary", "window" ] as const) {
            expect(users.messages(name, "reminder-summary"), name).toEqual([]);
        }

        vi.setSystemTime(WRITTEN + 1000);
        const later = createNote("alice", "Later of Alice");
        runDue();
        const changedFor = (name: Connection) =>
            users.messages(name, "reminder-status-changed").flatMap(({ noteIds: ids }) => ids);
        expect(changedFor("alice")).toContain(later.noteId);
        expect(changedFor("primary")).toContain(later.noteId);
        for (const noteId of [ ofAlice.noteId, later.noteId ]) {
            expect(changedFor("bob")).not.toContain(noteId);
        }
        expect(ofBob).toHaveLength(2);
    });

    it("tells the owner of a note of a reminder that cannot be read", () => {
        const note = createNote("alice", "Faulty");
        as("alice", () => getSql().transactional(() => note.setLabel("reminder", "not a date")));
        runDue(WRITTEN + 5000);

        expect(cardsOf("alice").map(({ noteId }) => noteId)).toEqual([ note.noteId ]);
        expect(titlesOf("primary")).toEqual([]);
    });
});
