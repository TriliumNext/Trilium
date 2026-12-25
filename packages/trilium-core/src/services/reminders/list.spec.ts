import type { WebSocketMessage } from "@triliumnext/commons";
import type {
    ReminderListEntry, ReminderListPage, ReminderListRequest
} from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    formatLocalDateTime,
    parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { getReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";
import { clearTables, deleteReminderNotes } from "../../test/notification_fixtures.js";
import { raiseReminderCards } from "../../test/reminder_cards.js";
import cloningService from "../cloning.js";
import { getContext } from "../context.js";
import { getNotificationService } from "../notifications/index.js";
import notes from "../notes.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import { dismissCard, snoozeCard, toCardRef } from "./answers.js";
import { ReminderApiError } from "./api.js";
import { isListEntryId, parseListTime, queryReminderList, readListQuery } from "./list.js";
import { type IndexTurn, ReminderIndex, setReminderIndex } from "./reminder_index.js";
import { getSyncWait } from "./sync_wait.js";

const ZONE = "Europe/Bucharest";
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];

let index: ReminderIndex;
let messages: WebSocketMessage[];
let folder: BNote;

beforeEach(() => {
    vi.useFakeTimers({ now: at("2027-03-01T10:00"), toFake: [ "Date" ] });
    getContext().init(() => getSql().transactional(() => {
        deleteReminderNotes();
        for (const note of Object.values(becca.notes)) {
            if (note.title === "List folder") {
                note.deleteNote();
            }
        }
        clearTables(TABLES);
        setOptions({ reminderTimeZone: ZONE, reminderAllDayTime: "09:00",
            notificationDisabledCategories: "[]", formattingLocale: "" });
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    folder = createNote("List folder");
    messages = [];
    index = new ReminderIndex({
        notifications: getNotificationService(),
        getSyncWait,
        sendToClients: (message) => messages.push(message),
        runTask: async (task) => getContext().init(task),
        yieldTask: async () => {}
    });
    setReminderIndex(index);
});

afterEach(() => {
    index.stop();
    setReminderIndex(null);
    getNotificationService().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("queryReminderList", () => {
    it("lists both notifications of a meeting, each naming the other (A.1)", async () => {
        const meeting = createNote("Planning", {
            reminder: "2027-03-16 10:00 -> 11:30 notifyBeforeStart=10m notifyBeforeEnd=on | Talk"
        });
        const page = await list({}, "2027-03-16T09:00");
        expect(page.entries.map(describeEntry)).toEqual([
            "upcoming 2027-03-16T09:50 2027-03-16T10:00 start both",
            "upcoming 2027-03-16T11:30 2027-03-16T10:00 end both"
        ]);
        const [ start, end ] = page.entries;
        expect(start).toMatchObject({ noteId: meeting.noteId, attributeId: expect.any(String),
            otherEdge: { id: end.id, time: end.time, status: "upcoming" } });
        expect(end.otherEdge).toEqual({ id: start.id, time: start.time, status: "upcoming" });
        expect(start.reminder).toMatchObject({ startDate: "2027-03-16", startTime: "10:00",
            endTime: "11:30", description: "Talk", notifyBeforeStartMinutes: 10,
            notifyBeforeEndMinutes: 0, notifyBefore: "start" });
        expect(start.reminder.endDate).toBeUndefined();
        expect(page).toMatchObject({ hasMore: false, zone: ZONE, isCategoryOff: false,
            counts: { upcoming: 2, overdue: 0, dismissed: 0, off: 0 },
            validUntil: utc("2027-03-16T09:50"), evaluatedAt: utc("2027-03-16T09:00"),
            anchor: utc("2027-03-16T09:00") });
    });

    it("gives the edge badge and the other end to the longhand of a calendar entry", async () => {
        createNote("Calendar meeting", { labels: [ [ "startDate", "2027-03-16" ],
            [ "startTime", "10:00" ], [ "endDate", "2027-03-16" ], [ "endTime", "11:30" ],
            [ "reminder", "" ], [ "reminder:notifyBeforeStart", "10m" ],
            [ "reminder:notifyBeforeEnd", "on" ] ] });
        const page = await list({}, "2027-03-16T09:00");
        expect(page.entries.map(describeEntry)).toEqual([
            "upcoming 2027-03-16T09:50 2027-03-16T10:00 start both",
            "upcoming 2027-03-16T11:30 2027-03-16T10:00 end both"
        ]);
        expect(page.entries[0].otherEdge?.id).toBe(page.entries[1].id);
        expect(page.entries[0].attributeId).toBeUndefined();

        // A notification about the end alone has no badge and no other end.
        const endOnly = createNote("End only",
            { reminder: "2027-03-20 10:00 -> 11:00 notifyBeforeStart=off notifyBeforeEnd=on" });
        const ends = await list({ ancestorNoteId: endOnly.noteId }, "2027-03-16T09:00");
        expect(ends.entries.map(describeEntry)).toEqual([
            "upcoming 2027-03-20T11:00 2027-03-20T10:00 end"
        ]);
    });

    it("gives each class its own entries, whatever one note has beside them", async () => {
        const task = createNote("Task with everything", { labels: [
            [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ], [ "endDate", "2027-03-16" ],
            [ "endTime", "11:30" ], [ "dueDate", "2027-03-16" ], [ "dueTime", "10:00" ],
            [ "reminder", "" ], [ "reminder:notifyBeforeEnd", "on" ], [ "due", "" ],
            [ "due", "2027-03-17 12:00 | Second stage" ], [ "due:notifyBeforeStart", "off" ],
            [ "due:priority", "high" ]
        ] });
        const query = { ancestorNoteId: task.noteId };
        const read = async () => (await list({ ...query, statuses: [ "upcoming", "off" ] },
            "2027-03-16T09:00")).entries;
        const describeClass = (entry: ReminderListEntry) =>
            `${entry.reminder.class ?? "reminder"} ${describeEntry(entry)}`;
        expect((await read()).map(describeClass)).toEqual([
            "due off 2027-03-16T10:00 2027-03-16T10:00",
            "reminder upcoming 2027-03-16T10:00 2027-03-16T10:00 start both",
            "reminder upcoming 2027-03-16T11:30 2027-03-16T10:00 end both",
            "due upcoming 2027-03-17T12:00 2027-03-17T12:00"
        ]);

        // The longhand of `due` has no end, so it is no other edge of the end of the entry.
        getContext().init(() => {
            task.getOwnedLabels("due:notifyBeforeStart")[0].markAsDeleted();
            task.setLabel("reminder:notifyBeforeStart", "off");
        });
        const [ due, end, second ] = await read();
        expect([ due, end, second ].map(describeClass)).toEqual([
            "due upcoming 2027-03-16T10:00 2027-03-16T10:00",
            "reminder upcoming 2027-03-16T11:30 2027-03-16T10:00 end",
            "due upcoming 2027-03-17T12:00 2027-03-17T12:00"
        ]);
        for (const entry of [ due, end, second ]) {
            expect(entry.otherEdge).toBeUndefined();
        }
        expect(due).toMatchObject({ reminder: { class: "due", priority: "high",
            definition: `due:${task.noteId}`, startDate: "2027-03-16", startTime: "10:00" } });
        expect(due.attributeId).toBeUndefined();
        expect(second.attributeId).toBe(task.getOwnedLabels("due")[1].attributeId);

        getContext().init(() => {
            task.getOwnedLabels("reminder:notifyBeforeStart")[0].markAsDeleted();
            task.setLabel("dueTime", "09:30");
        });
        const [ earlier, start, itsEnd ] = await read();
        expect(earlier).toMatchObject({ reminder: { class: "due" } });
        expect(earlier.otherEdge).toBeUndefined();
        expect([ start.otherEdge?.id, itsEnd.otherEdge?.id ]).toEqual([ itsEnd.id, start.id ]);
    });

    it("leaves out the entries of a task while it is done, but not its next date", async () => {
        const once = createNote("Once", { labels: [ [ "dueDate", "2027-03-16" ], [ "due", "" ],
            [ "reminder", "2027-03-18" ] ] });
        const weekly = createNote("Weekly", { labels: [ [ "dueDate", "2027-03-16" ], [ "due", "" ],
            [ "taskRecurrence", "RRULE:FREQ=WEEKLY" ] ] });
        const read = async (now: string) => {
            const { entries, counts } = await list({}, now);
            return { entries: entries.map((entry) => `${entry.noteId === once.noteId ? "once"
                : "weekly"} ${describeEntry(entry)}`), total: counts.upcoming + counts.overdue };
        };
        const open = { entries: [ "once upcoming 2027-03-16T09:00 2027-03-16",
            "weekly upcoming 2027-03-16T09:00 2027-03-16",
            "once upcoming 2027-03-18T09:00 2027-03-18" ].sort(), total: 3 };
        const sorted = async (now: string) => {
            const { entries, total } = await read(now);
            return { entries: entries.sort(), total };
        };
        expect(await sorted("2027-03-15T10:00")).toEqual(open);

        getContext().init(() => {
            once.setLabel("taskState", "done");
            weekly.setLabel("taskState", "done");
        });
        expect(await sorted("2027-03-15T10:01")).toEqual({
            entries: [ "weekly upcoming 2027-03-23T09:00 2027-03-23" ], total: 1 });
        getContext().init(() => {
            once.setLabel("taskState", "none");
            weekly.setLabel("taskState", "none");
        });
        expect(await sorted("2027-03-15T10:02")).toEqual(open);
    });

    it("names the other end across two occurrences of a daily reminder (A.2)", async () => {
        // Written that morning, so the end of 15 March ended before it applied.
        const note = createNote("Daily", {
            reminder: "2027-03-01 09:00 -> 10:00 RRULE:FREQ=DAILY notifyBeforeEnd=on",
            writtenAt: "2027-03-16T08:00"
        });
        const [ card ] = raiseReminderCards(note, { zone: ZONE, nowMs: at("2027-03-16T09:00") });
        expect(card.raisedAt).toBe(utc("2027-03-16T09:00"));
        answer(() => dismissCard(toCardRef(card.id, card.raisedAt), {},
            { source: "user", nowMs: at("2027-03-16T09:05") }));
        const page = await list({}, "2027-03-16T09:30");
        expect(page.entries.map(describeEntry)).toEqual([
            "upcoming 2027-03-16T10:00 2027-03-16T09:00 end both",
            "upcoming 2027-03-17T09:00 2027-03-17T09:00 start both"
        ]);
        expect(page.entries[0].otherEdge?.time).toBe(utc("2027-03-17T09:00"));
        expect(page.entries[1].otherEdge?.time).toBe(utc("2027-03-16T10:00"));
    });

    it("lists the reminders whose notifications are off once per value, under All alone",
        async () => {
            const note = createNote("Rent", { labels: [
                [ "reminder", "2027-03-20 notifyBeforeStart=off | Pay the rent" ],
                [ "reminder", "2027-03-20 notifyBeforeStart=off | Pay the rent" ] ] });
            createNote("Off longhand", { labels: [ [ "startDate", "2027-03-25" ],
                [ "reminder", "" ], [ "reminder:notifyBeforeStart", "off" ] ] });
            const all = await list({ limit: 1 }, "2027-03-16T09:00");
            expect(all.counts).toEqual({ upcoming: 0, overdue: 0, dismissed: 0, off: 2 });
            expect(all.entries.map(describeEntry)).toEqual([ "off 2027-03-20T09:00 2027-03-20" ]);
            const [ rent ] = all.entries;
            expect(rent.id).toBe(`off:reminder:${note.noteId}@2027-03-20 notifyBeforeStart=off | `
                + "Pay the rent");
            expect(rent.reminder).toMatchObject({ notifyBeforeStartMinutes: false,
                notifyBefore: "start", description: "Pay the rent" });
            expect(all.hasMore).toBe(true);

            const next = await list({ limit: 1, cursor: { time: rent.time, id: rent.id } });
            expect(next.entries.map(describeEntry)).toEqual([ "off 2027-03-25T09:00 2027-03-25" ]);
            expect(next.entries[0].id).toMatch(/^off:reminder:[^@]+$/);
            expect((await list({ statuses: [ "upcoming", "overdue", "dismissed" ] })).entries)
                .toEqual([]);
        });

    it("counts every status whatever the filter, and lists nothing for no status", async () => {
        const note = createNote("Mixed", { labels: [ [ "reminder", "2027-03-10 09:00 | Past" ],
            [ "reminder", "2027-03-20 09:00 | Ahead" ],
            [ "reminder", "2027-03-14 09:00 | Dismissed" ] ], writtenAt: "2027-03-01T10:00" });
        const cards = raiseReminderCards(note, { zone: ZONE, nowMs: at("2027-03-14T09:00") });
        const dismissed = cards.find((card) => card.raisedAt === utc("2027-03-14T09:00"));
        answer(() => dismissCard(toCardRef(dismissed?.id ?? "", dismissed?.raisedAt ?? ""), {},
            { source: "user", nowMs: at("2027-03-14T09:10") }));
        const none = await list({ statuses: [] }, "2027-03-15T10:00");
        expect(none.entries).toEqual([]);
        expect(none.counts).toEqual({ upcoming: 1, overdue: 1, dismissed: 1, off: 0 });
        expect((await list({ statuses: [ "overdue" ], direction: "backward" })).entries
            .map(describeEntry)).toEqual([ "overdue 2027-03-10T09:00 2027-03-10T09:00" ]);
        expect((await list({ statuses: [ "dismissed" ], direction: "backward" })).entries
            .map(describeEntry)).toEqual([ "dismissed 2027-03-14T09:00 2027-03-14T09:00" ]);
    });

    it("searches the title and the description, words in either, without case or diacritics",
        async () => {
            const note = createNote("Zahnarzt",
                { reminder: "2027-03-16 09:00 | Call the dentist" });
            const found = async (search: string) =>
                (await list({ search }, "2027-03-01T10:00")).entries.length;
            expect(await found("zahnarzt")).toBe(1);
            expect(await found("call dentist")).toBe(1);
            expect(await found("zahnarzt call")).toBe(1);
            expect(await found("Câll CALL")).toBe(1);
            expect(await found("zahnarzt plumber")).toBe(0);

            // Without a protected session, the title of a protected note is not read.
            note.isProtected = true;
            expect(await found("dentist")).toBe(1);
            expect(await found("zahnarzt")).toBe(0);
            note.isProtected = false;
            await expect(list({ search: "a b c d e f g h i j k" }))
                .rejects.toMatchObject({ code: "invalid-input" });
            expect(await found("cafe café a b c d e f g h")).toBe(0);
        });

    it("reads the subtree of the ancestor, the hoisted note, or every note", async () => {
        const health = createNote("Health");
        const dentist = createNote("Dentist", { parent: health,
            reminder: "2027-03-16 09:00 | Call" });
        createNote("Work", { reminder: "2027-03-17 09:00 | Report" });
        const other = createNote("Other");
        getContext().init(() => cloningService.cloneNoteToParentNote(dentist.noteId,
            other.noteId));
        const ids = async (body: ReminderListRequest, hoisted = "root") =>
            (await list(body, "2027-03-01T10:00", hoisted)).entries.map(({ noteId }) => noteId);

        expect(await ids({ ancestorNoteId: health.noteId })).toEqual([ dentist.noteId ]);
        expect(await ids({ ancestorNoteId: other.noteId })).toEqual([ dentist.noteId ]);
        expect(await ids({ ancestorNoteId: dentist.noteId })).toEqual([ dentist.noteId ]);
        expect(await ids({}, health.noteId)).toEqual([ dentist.noteId ]);
        expect((await ids({ ignoreHoistedNote: true }, health.noteId)).length).toBe(2);
        await expect(list({ ancestorNoteId: "missingNote1" }))
            .rejects.toMatchObject({ code: "note-not-found" });
    });

    it("pages forward and backward from one anchor, and from a cursor", async () => {
        const note = createNote("Many");
        getContext().init(() => {
            for (let day = 10; day <= 20; day++) {
                note.addLabel("reminder", `2027-03-${day} 09:00 | Day ${day}`);
            }
        });
        const forward = await list({ limit: 3 }, "2027-03-15T10:00");
        expect(forward.entries.map(({ time }) => time)).toEqual([ utc("2027-03-16T09:00"),
            utc("2027-03-17T09:00"), utc("2027-03-18T09:00") ]);
        expect(forward.hasMore).toBe(true);
        const backward = await list({ limit: 3, direction: "backward", anchor: forward.anchor },
            "2027-03-15T10:01");
        expect(backward.entries.map(({ time }) => time)).toEqual([ utc("2027-03-13T09:00"),
            utc("2027-03-14T09:00"), utc("2027-03-15T09:00") ]);
        expect(backward.anchor).toBe(forward.anchor);
        expect(backward.evaluatedAt).toBe(utc("2027-03-15T10:01"));

        const last = forward.entries[2];
        const more = await list({ limit: 3, cursor: { time: last.time, id: last.id } });
        expect(more.entries.map(({ time }) => time)).toEqual([ utc("2027-03-19T09:00"),
            utc("2027-03-20T09:00") ]);
        expect(more.hasMore).toBe(false);
        expect((await list({ limit: 2, cursor: { time: last.time, id: last.id } })).hasMore)
            .toBe(false);
        const earlier = await list({ limit: 2, direction: "backward",
            cursor: { time: last.time, id: last.id } });
        expect(earlier.entries.map(({ time }) => time)).toEqual([ utc("2027-03-16T09:00"),
            utc("2027-03-17T09:00") ]);

        // A cursor is a place: the page after an entry that went away begins at its place.
        getContext().init(() => note.getOwnedLabels("reminder")
            .find(({ value }) => value.includes("Day 18"))?.markAsDeleted());
        const after = await list({ limit: 1, cursor: { time: last.time, id: last.id } });
        expect(after.entries.map(({ time }) => time)).toEqual([ utc("2027-03-19T09:00") ]);
    });

    it("keeps an entry at the anchor of its ID in the forward page however many share its time",
        async () => {
            // Two keys per note, due at one instant by their lead times.
            for (let noteIndex = 0; noteIndex < 51; noteIndex++) {
                createNote(`Tied ${noteIndex}`, { labels: [ [ "reminder", "2027-03-16 09:00" ],
                    [ "reminder", "2027-03-16 09:05 notifyBeforeStart=5m" ] ] });
            }
            const all = await list({ limit: 500 }, "2027-03-01T10:00");
            expect(all.entries.length).toBe(102);
            const target = all.entries[100];
            const place = { anchor: target.time, anchorId: target.id, limit: 100 };
            const forward = await list(place);
            expect(forward.entries.map(({ id }) => id))
                .toEqual(all.entries.slice(100).map(({ id }) => id));
            const backward = await list({ ...place, direction: "backward" });
            expect(backward.entries.map(({ id }) => id))
                .toEqual(all.entries.slice(0, 100).map(({ id }) => id));

            // By its time alone, the anchor comes before every entry at that time.
            const byTime = await list({ anchor: target.time, limit: 100 });
            expect(byTime.entries.map(({ id }) => id)).not.toContain(target.id);
            expect(byTime.hasMore).toBe(true);
        });

    it("lists and counts the entries of a period, and begins at the start of one", async () => {
        // The clock of Bucharest is 2 hours ahead of UTC in January and 3 in April.
        createNote("Periods", { labels: [ "2027-03-31 23:59 | March", "2027-04-01 00:00 | First",
            "2027-04-30 23:59 | Last", "2027-05-01 00:00 | May", "2028-01-01 00:00 | 2028" ]
            .map((value): [ string, string ] => [ "reminder", value ]) });
        const read = async (body: ReminderListRequest) => {
            const page = await list(body, "2027-03-01T10:00");
            return { page, found: page.entries.map(({ reminder }) => reminder.description) };
        };

        const month = await read({ period: "2027-04" });
        expect(month.found).toEqual([ "First", "Last" ]);
        expect(month.page.counts).toEqual({ upcoming: 2, overdue: 0, dismissed: 0, off: 0 });
        // An entry outside the period can move into it.
        expect(month.page.validUntil).toBe(utc("2027-03-31T23:59"));
        expect((await read({ period: "2027-04-01" })).found).toEqual([ "First" ]);
        expect((await read({ period: "2027" })).found)
            .toEqual([ "March", "First", "Last", "May" ]);
        expect((await read({ period: "2027-04-02" })).found).toEqual([]);
        expect((await read({ period: "2028", statuses: [] })).page.counts.upcoming).toBe(1);

        const forward = await read({ anchor: "2027-04" });
        expect(forward.found).toEqual([ "First", "Last", "May", "2028" ]);
        expect(forward.page.anchor).toBe(utc("2027-04-01T00:00"));
        expect(forward.page.counts.upcoming).toBe(5);
        expect((await read({ anchor: "2027-04", direction: "backward" })).found)
            .toEqual([ "March" ]);
        expect((await read({ anchor: "2028" })).found).toEqual([ "2028" ]);
        expect((await read({ anchor: "2027-05-01" })).found).toEqual([ "May", "2028" ]);
    });

    it("gives the validity of a page without entries and of a silent entry", async () => {
        createNote("Ahead", { reminder: "2027-03-16 09:00", writtenAt: "2027-03-16T09:02" });
        const page = await list({}, "2027-03-16T07:30");
        expect(page.entries).toEqual([]);
        expect(page.validUntil).toBe(utc("2027-03-16T09:00"));

        const empty = await list({ search: "nothing matches" });
        expect(empty.validUntil).toBeUndefined();
    });

    it("lists nothing without a zone, and says when the category is off", async () => {
        createNote("Visit", { reminder: "2027-03-16 09:00 | Visit" });
        getContext().init(() => setOptions({ reminderTimeZone: "",
            notificationDisabledCategories: "[\"reminder\"]" }));
        const page = await list({}, "2027-03-01T10:00");
        expect(page.entries).toEqual([]);
        expect(page.zone).toBeUndefined();
        expect(page.isCategoryOff).toBe(true);
        expect(await list({ period: "2027", anchor: "2027" }))
            .toMatchObject({ entries: [], anchor: utc("2027-03-01T10:00") });
    });

    it("reads again a note whose source changed without an event, before it answers", async () => {
        const note = createNote("Two labels", { labels: [
            [ "reminder", "2027-03-16 09:00 | First" ], [ "reminder", "2027-03-17 09:00 | B" ] ] });
        const before = await list({ limit: 1 }, "2027-03-01T10:00");
        expect(before.entries.map(({ reminder }) => reminder.description)).toEqual([ "First" ]);

        // The first label changes in Becca alone: no mark reaches the index.
        const first = note.getOwnedLabels("reminder").find(({ value }) => value.endsWith("First"));
        if (!first) {
            throw new Error("The first label is missing.");
        }
        first.value = "2027-03-18 09:00 | Moved";
        const page = await list({ limit: 1 });
        expect(page.entries.map(({ reminder }) => reminder.description)).toEqual([ "B" ]);
        expect(page.counts.upcoming).toBe(2);
        expect(page.hasMore).toBe(true);
    });

    it("gives an entry its snooze and its group", async () => {
        const note = createNote("Snoozed", { labels: [ [ "reminder", "2027-03-16 09:00 | Call" ],
            [ "notificationGroup", "Work" ] ] });
        const [ card ] = raiseReminderCards(note, { zone: ZONE, nowMs: at("2027-03-16T09:00") });
        answer(() => snoozeCard(toCardRef(card.id, card.raisedAt), { duration: "1h" },
            { source: "user", nowMs: at("2027-03-16T09:05") }));
        const [ entry ] = (await list({}, "2027-03-16T09:10")).entries;
        expect(entry).toMatchObject({ status: "upcoming", snoozedUntil: utc("2027-03-16T10:05"),
            group: "Work" });
    });

    it("leaves out a note that the walk no longer reads, before it answers", async () => {
        const hidden = createNote("Hidden", { reminder: "2027-03-16 09:00 | Hidden" });
        createNote("Shown", { reminder: "2027-03-17 09:00 | Shown" });
        expect((await list({}, "2027-03-01T10:00")).entries).toHaveLength(2);
        vi.spyOn(hidden, "isHiddenCompletely").mockReturnValue(true);
        const page = await list({});
        expect(page.entries.map(({ reminder }) => reminder.description)).toEqual([ "Shown" ]);
    });

    it("reads a note again for a definition that its source lacks, and gives up after repairs",
        async () => {
            createNote("Visit", { reminder: "2027-03-16 09:00 | Visit" });
            expect((await list({}, "2027-03-01T10:00")).entries).toHaveLength(1);
            const turns = index as unknown as { makeTurn(nowMs: number): IndexTurn };
            const makeTurn = turns.makeTurn.bind(index);
            let drops = 1;
            vi.spyOn(turns, "makeTurn").mockImplementation((nowMs) => {
                const turn = makeTurn(nowMs);
                return { ...turn, readDefinitions: (noteId, walked, entries) => {
                    const found = turn.readDefinitions(noteId, walked, entries);
                    return drops-- > 0 ? new Map() : found;
                } };
            });
            expect((await list({})).entries).toHaveLength(1);
            expect(drops).toBe(-1);

            drops = Infinity;
            await expect(list({})).rejects.toThrow("The page of the list differs from its notes.");
        });

    it("takes a far-future time as the next cursor", async () => {
        createNote("Far", { labels: [ [ "reminder", "9999-12-30 09:00 | Last" ],
            [ "reminder", "9999-12-31 09:00 | After" ] ] });
        const page = await list({ limit: 1 }, "2027-03-01T10:00");
        const [ entry ] = page.entries;
        expect(entry.time).toBe("9999-12-30 07:00:00.000Z");
        const next = await list({ limit: 1, cursor: { time: entry.time, id: entry.id } });
        expect(next.entries.map(({ reminder }) => reminder.description)).toEqual([ "After" ]);
    });
});

describe("readListQuery", () => {
    it("refuses each field of another form", () => {
        const refused = (body: unknown) => {
            try {
                readListQuery(body, "root");
                return null;
            } catch (e) {
                return e instanceof ReminderApiError ? e.code : "thrown";
            }
        };
        for (const body of [ "text", { statuses: [ "snoozed" ] }, { statuses: "upcoming" },
            { search: 5 }, { search: "x".repeat(1001) }, { ancestorNoteId: 5 },
            { ignoreHoistedNote: "yes" }, { direction: "up" }, { cursor: { time: "now", id: "x" } },
            { cursor: "x" },
            { anchor: "2027-03-16T09:00:00.000Z" },
            { anchorId: "x", anchor: utc("2027-03-16T09:00") },
            { anchorId: "trilium:reminders:aaaaaaaaaaaaaaaaaaaa" }, { limit: 0 }, { limit: 501 },
            { limit: 1.5 }, { period: 2027 }, { period: "TODAY" }, { period: "2027-02-30" },
            { period: "2027 -> 2028" }, { anchor: "2027-13" },
            { anchor: "2027-03", anchorId: "trilium:reminders:aaaaaaaaaaaaaaaaaaaa" } ]) {
            expect(refused(body), JSON.stringify(body)).toBe("invalid-input");
        }
        expect(readListQuery({ search: `${"x".repeat(1000)}  ` }, "root").words).toHaveLength(1);
        expect(readListQuery(undefined, "hoisted")).toMatchObject({ ancestorNoteId: "hoisted",
            limit: 100, isBackward: false, statuses: null, words: [] });
        expect(readListQuery({ ignoreHoistedNote: true }, "hoisted").ancestorNoteId).toBe("root");
    });

    it("reads the times that a page writes, any year, and the IDs of entries", () => {
        expect(parseListTime("2027-03-16 07:00:00.000Z")).toBe(Date.UTC(2027, 2, 16, 7));
        expect(parseListTime("+010000-01-01 00:00:00.000Z")).not.toBeNull();
        expect(parseListTime("2027-02-30 07:00:00.000Z")).toBeNull();
        expect(parseListTime("2027-03-16T07:00:00.000Z")).toBeNull();
        expect(parseListTime(5)).toBeNull();
        expect(isListEntryId("trilium:reminders:aaaaaaaaaaaaaaaaaaaa")).toBe(true);
        expect(isListEntryId("off:reminder:note1")).toBe(true);
        expect(isListEntryId("off:something")).toBe(false);
        expect(isListEntryId(5)).toBe(false);
    });
});

interface NoteOptions {
    parent?: BNote;
    reminder?: string;
    labels?: [ string, string ][];
    writtenAt?: string;
}

/** A note under the folder of the test, with labels written at a time; the clock goes back. */
function createNote(title: string, options: NoteOptions = {}) {
    const nowMs = Date.now();
    vi.setSystemTime(at(options.writtenAt ?? "2027-03-01T10:00"));
    const parentNoteId = options.parent?.noteId ?? (title === "List folder" ? "root"
        : folder.noteId);
    const note = getContext().init(() => {
        const { note: created } = notes.createNewNote({ parentNoteId, title, content: "",
            type: "text" });
        if (options.reminder) {
            created.addLabel("reminder", options.reminder);
        }
        for (const [ name, value ] of options.labels ?? []) {
            created.addLabel(name, value);
        }
        return created;
    });
    vi.setSystemTime(nowMs);
    return note;
}

/** A page of the list as the route reads it, at a time on the wall clock when given. */
async function list(body: ReminderListRequest = {}, now?: string, hoistedNoteId = "root") {
    if (now) {
        vi.setSystemTime(at(now));
    }
    return await getContext().init(async (): Promise<ReminderListPage> => {
        getContext().set("hoistedNoteId", hoistedNoteId);
        return await queryReminderList(body);
    });
}

/** The status, the time and the occurrence of an entry on the wall clock, and its edge. */
function describeEntry(entry: ReminderListEntry) {
    const time = formatLocalDateTime(zone().toLocalMinutes(Date.parse(entry.time.replace(" ",
        "T"))), true);
    const edge = entry.hasBothNotifications || entry.reminder.notifyBefore === "end"
        ? ` ${entry.reminder.notifyBefore}`
        : "";
    return `${entry.status} ${time} ${entry.occurrence}${edge}`
        + (entry.hasBothNotifications ? " both" : "");
}

function setOptions(values: Record<string, string>) {
    for (const [ name, value ] of Object.entries(values)) {
        optionService.setOption(name as "reminderTimeZone", value);
    }
}

function answer<T>(run: () => T): T {
    return getContext().init(() => getSql().transactional(run));
}

/** An instant on the wall clock of the zone: `YYYY-MM-DDTHH:mm`. */
function at(text: string) {
    const local = parseLocalDateTime(text);
    if (local === null) {
        throw new Error(`Not a local time: ${text}`);
    }
    return zone().toInstant(local);
}

/** An instant on the wall clock of the zone, as a page writes it. */
function utc(text: string) {
    return new Date(at(text)).toISOString().replace("T", " ");
}

function zone() {
    const found = getReminderZone(ZONE);
    if (!found) {
        throw new Error(`Unknown zone: ${ZONE}`);
    }
    return found;
}
