import * as shorthand from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../../becca/becca.js";
import BAttribute from "../../../becca/entities/battribute.js";
import type BNote from "../../../becca/entities/bnote.js";
import type BNotification from "../../../becca/entities/bnotification.js";
import {
    clearTables,
    deleteReminderNotes,
    failOnCall
} from "../../../test/notification_fixtures.js";
import {
    createReminderNote,
    raiseReminderCards
} from "../../../test/reminder_cards.js";
import config from "../../config.js";
import { getContext } from "../../context.js";
import { getLog } from "../../log.js";
import { getNotificationService } from "../../notifications/index.js";
import notes from "../../notes.js";
import optionService from "../../options.js";
import {
    clearProgramAnswers,
    dismissCard,
    snoozeCard,
    toCardRef
} from "../../reminders/answers.js";
import { buildCapNotice, REMINDER_PRODUCER } from "../../reminders/payload.js";
import { readState } from "../../reminders/state.js";
import { getSql } from "../../sql/index.js";
import { toolKind } from "./index.js";
import { reminderTools } from "./reminder_tools.js";

/** A label to add: its name, its value and whether it is inheritable. */
type LabelSpec = readonly [ string, string ] | readonly [ string, string, boolean ];
/** What a tool returns, read field by field. */
type ToolResult = Record<string, any>;

const ZONE = "Europe/Bucharest";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** 06:00 on Monday 14 December in the zone, when the notes are written. */
const WRITTEN = Date.UTC(2026, 11, 14, 4, 0);
/** 09:00 on 14 December in the zone. */
const DUE = Date.UTC(2026, 11, 14, 7, 0);
/** 09:20 on 14 December in the zone. */
const NOW = DUE + 20 * MINUTE;
const TABLES = [ "notifications", "notification_marks", "notification_private_texts" ];
const WRITING_TOOLS = [ "create_reminder", "create_event_reminder", "delete_reminder",
    "snooze_reminder", "dismiss_reminder" ];
const READING_TOOLS = [ "get_reminder_settings", "search_reminders", "get_note_reminders",
    "get_pending_reminders" ];
const NOT_FOUND = { error: "Note not found", code: "note-not-found" };
const PROTECTED = { error: "Note is protected and cannot be modified", code: "note-protected" };
const CLOCK = "It is now Monday 2026-12-14 09:20 in Europe/Bucharest.";

const toolSet = reminderTools.toToolSet();
let containerId: string;

beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: [ "Date" ] });
    getContext().init(() => getSql().transactional(() => {
        deleteReminderNotes();
        clearTables(TABLES);
    }));
    setOptions({ reminderTimeZone: ZONE, reminderAllDayTime: "09:00",
        notificationDisabledCategories: "[]", formattingLocale: "" });
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    clearProgramAnswers();
    containerId = createNote([], { parentNoteId: "root", title: "Reminders" });
});

afterEach(() => {
    config.General.readOnly = false;
    getNotificationService().stop();
    vi.restoreAllMocks();
    getContext().init(() => getSql().transactional(() =>
        becca.notes[containerId]?.deleteNote()));
    vi.useRealTimers();
});

describe("get_reminder_settings", () => {
    it("gives the minute and the weekday in the zone, with the settings", () => {
        expect(call("get_reminder_settings")).toEqual({ date: "2026-12-14", time: "09:20",
            weekday: "Monday", timeZone: ZONE, isTimeZoneSet: true, allDayTime: "09:00",
            areRemindersOn: true });
        // 22:30 UTC is past midnight in the zone.
        vi.setSystemTime(Date.UTC(2026, 11, 14, 22, 30));
        expect(call("get_reminder_settings")).toMatchObject({ date: "2026-12-15",
            time: "00:30", weekday: "Tuesday" });

        vi.setSystemTime(NOW);
        setOptions({ reminderTimeZone: "", reminderAllDayTime: "08:30",
            notificationDisabledCategories: "[\"reminder\"]" });
        expect(call("get_reminder_settings")).toEqual({ date: "2026-12-14", time: "07:20",
            weekday: "Monday", timeZone: "UTC", isTimeZoneSet: false, allDayTime: "08:30",
            areRemindersOn: false });
        setOptions({ reminderTimeZone: "Mars/Olympus" });
        expect(call("get_reminder_settings"))
            .toMatchObject({ timeZone: "UTC", isTimeZoneSet: false });

        // A database without the options has their defaults.
        vi.spyOn(optionService, "getOptionOrNull").mockReturnValue(null);
        expect(call("get_reminder_settings")).toMatchObject({ timeZone: "UTC",
            allDayTime: "09:00", areRemindersOn: true });
    });
});

describe("search_reminders", () => {
    it("gives the reminders of a range, without those of excluded notes", () => {
        const report = createNote([ [ "reminder",
            "2026-12-15 09:00 notifyBeforeStart=12h | Send the weekly report" ] ],
        { title: "Report" });
        const dentist = createNote([ [ "reminder", "2026-12-15 15:00 | Call the dentist" ] ],
            { title: "Dentist" });
        createNote([ [ "reminder", "2026-12-15 10:00" ], [ "excludeFromLlm", "" ] ]);
        const scope = { ancestorNoteId: containerId };

        expect(call("search_reminders", { range: "2026-12-15", ...scope })).toEqual({
            timeZone: ZONE,
            totalCount: 2,
            results: [ {
                noteId: report, title: "Report",
                definition: `reminder:${report}@2026-12-15 09:00 notifyBeforeStart=12h | `
                    + "Send the weekly report",
                followsEvent: false, isCopyable: true, notifyBefore: "start",
                startDate: "2026-12-15", startTime: "09:00", description: "Send the weekly report",
                notifyBeforeStartMinutes: 720, leadTime: { days: 0, minutes: 720 },
                occurrence: { date: "2026-12-15", time: "09:00", notifyDate: "2026-12-14",
                    notifyTime: "21:00", isDismissed: false }
            }, {
                noteId: dentist, title: "Dentist",
                definition: `reminder:${dentist}@2026-12-15 15:00 | Call the dentist`,
                followsEvent: false, isCopyable: true, notifyBefore: "start",
                startDate: "2026-12-15",
                startTime: "15:00", description: "Call the dentist",
                occurrence: { date: "2026-12-15", time: "15:00", notifyDate: "2026-12-15",
                    notifyTime: "15:00", isDismissed: false }
            } ]
        });

        // The report notifies on the evening before its date.
        const today = { range: "2026-12-14", ...scope };
        expect(call("search_reminders", today)).toMatchObject({ totalCount: 0 });
        expect(call("search_reminders", { ...today, includeAdvanceNotification: true }).results
            .map(({ noteId, occurrence }: ToolResult) =>
                [ noteId, occurrence.date, occurrence.notifyDate ]))
            .toEqual([ [ report, "2026-12-15", "2026-12-14" ] ]);

        const limited = call("search_reminders", { range: "2026-12-15", limit: 1, ...scope });
        expect(limited.totalCount).toBe(2);
        expect(limited.results).toHaveLength(1);
    });

    it("refuses an excluded ancestor and a range that does not read", () => {
        const excluded = createNote([ [ "excludeFromLlm", "" ] ]);
        expect(call("search_reminders", { range: "2026-12-15", ancestorNoteId: excluded }))
            .toEqual(NOT_FOUND);
        expect(call("search_reminders", { range: "someday" })).toEqual({ code: "invalid-range",
            error: "The range cannot be read. Write a date (2026-12-07), a date and time, a "
                + "month (2026-12) or a year, or two of them joined by ->." });
        expect(call("search_reminders", { range: "2026-12-15 -> 2026-12-14" }))
            .toEqual({ code: "end-before-start", error: "The end comes before the start." });
    });
});

describe("get_note_reminders", () => {
    it("lists an event's own reminders first, and tells 1d from 24h", () => {
        const event = createNote([ [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ],
            [ "reminder", "" ], [ "reminder:notifyBeforeStart", "1d" ],
            [ "reminder:notifyBeforeStart", "24h" ], [ "reminder", "2027-03-10 09:00 | Pack" ] ],
        { title: "Offsite" });
        const result = call("get_note_reminders", { noteId: event });
        expect(result).toMatchObject({ noteId: event, title: "Offsite" });
        expect(result.reminders.map((reminder: ToolResult) => [ reminder.definition,
            reminder.followsEvent, reminder.notifyBeforeStartMinutes, reminder.leadTime ]))
            .toEqual([ [ `reminder:${event}`, true, 1440, { days: 1, minutes: 0 } ],
                [ `reminder:${event}`, true, 1440, { days: 0, minutes: 1440 } ],
                [ `reminder:${event}@2027-03-10 09:00 | Pack`, false, undefined, undefined ] ]);

        const excluded = createNote([ [ "reminder", "2027-03-16" ], [ "excludeFromLlm", "" ] ]);
        expect(call("get_note_reminders", { noteId: excluded })).toEqual(NOT_FOUND);
        const archived = createNote([ [ "reminder", "2027-03-16" ], [ "archived", "" ] ],
            { title: "Archived" });
        expect(call("get_note_reminders", { noteId: archived }))
            .toEqual({ noteId: archived, title: "Archived", reminders: [] });
    });

    it("says which reminders create_reminder writes back as they are", () => {
        const copyable = [ "2027-03-16 notifyBeforeStart=1d | A", "2027-03-16 10:00 notifyBeforeStart=90m | B",
            "2027-03-17 notifyBeforeStart=1d2h snooze=10m | C" ];
        const kept = [ "2027-03-18 notifyBeforeStart=24h | D", "2027-03-19 snooze=24h | E",
            "2027-03-20 anchorId=a1 | F", "2027-03-21 trackOngoingProgress | G" ];
        const noteId = createNote([ ...copyable, ...kept ].map((value) =>
            [ "reminder", value ] as const));
        const event = createNote([ [ "startDate", "2027-03-16" ], [ "reminder", "" ] ]);
        const reminders = call("get_note_reminders", { noteId }).reminders as ToolResult[];
        expect(reminders.map(({ isCopyable }) => isCopyable))
            .toEqual([ true, true, true, false, false, false, false ]);
        expect(call("get_note_reminders", { noteId: event }).reminders)
            .toMatchObject([ { isCopyable: false } ]);

        // Each copy keeps its key, with `1d2h` written as `1d120m`.
        const withoutText = (list: ToolResult[]) => list.map(({ definition, ...rest }) => rest);
        for (const reminder of reminders.slice(0, copyable.length)) {
            expect(call("create_reminder", { noteId, ...fieldsOf(reminder),
                updates: reminder.definition })).toMatchObject({ success: true });
        }
        expect(withoutText(call("get_note_reminders", { noteId }).reminders))
            .toEqual(withoutText(reminders));
        expect(reminderValues(noteId)[2]).toBe("2027-03-17 notifyBeforeStart=1d120m snooze=10m | C");

        // The fields of a lead time of 24h give a reminder a day before, under another key.
        expect(call("create_reminder", { noteId, ...fieldsOf(reminders[3]) }))
            .toMatchObject({ success: true, leadTime: { days: 1, minutes: 0 } });
        expect(reminderValues(noteId)).toEqual([ ...copyable.slice(0, 2),
            "2027-03-17 notifyBeforeStart=1d120m snooze=10m | C", ...kept,
            "2027-03-18 notifyBeforeStart=1d | D" ]);
    });
});

describe("get_pending_reminders", () => {
    it("lists the cards that wait and the snoozes, without entries, notices and excluded notes",
        () => {
            const dentist = createCardNote("2026-12-14 09:00 | Call the dentist", "Dentist");
            const [ dentistCard ] = raise(dentist);
            const bill = createCardNote("2026-12-14 09:00 | Pay the bill", "Bill");
            answer(() => snoozeCard(refOf(raise(bill)[0]), { duration: "1h" }, user()));
            const done = createCardNote("2026-12-14 09:00 | Done", "Done");
            answer(() => dismissCard(refOf(raise(done)[0]), {}, user()));
            const excluded = createCardNote("2026-12-14 09:00 | Hidden", "Hidden");
            getContext().init(() => excluded.setLabel("excludeFromLlm", ""));
            raise(excluded);
            const excludedSnooze = createCardNote("2026-12-14 09:00 | Hidden snooze", "Hidden");
            const [ hiddenCard ] = raise(excludedSnooze);
            answer(() => snoozeCard(refOf(hiddenCard), { duration: "1h" }, user()));
            getContext().init(() => excludedSnooze.setLabel("excludeFromLlm", ""));
            getContext().init(() => getNotificationService()
                .create(buildCapNotice(NOW), REMINDER_PRODUCER));

            expect(call("get_pending_reminders")).toEqual({
                timeZone: ZONE,
                areRemindersOn: true,
                waiting: [ { id: dentistCard.id, raisedAt: "2026-12-14 07:00:00.000Z",
                    noteId: dentist.noteId, title: "Dentist", class: "reminder",
                    description: "Call the dentist",
                    date: "2026-12-14", time: "09:00", notifyBefore: "start",
                    followsEvent: false, asksForReschedule: false, snoozeMinutes: 10 } ],
                snoozed: [ { noteId: bill.noteId, title: "Bill", class: "reminder",
                    description: "Pay the bill",
                    date: "2026-12-14", time: "09:00", until: "2026-12-14 10:20" } ]
            });
        });

    it("keeps a snooze that left no entry, and the default text of a protected note", () => {
        const dentist = createCardNote("2026-12-14 09:00 snooze=45m | Call the dentist",
            "Dentist");
        const [ card ] = raise(dentist);
        expect(call("get_pending_reminders").waiting).toMatchObject([ { snoozeMinutes: 45 } ]);
        setOptions({ notificationDisabledCategories: "[\"reminder\"]" });
        expect(call("snooze_reminder", { id: card.id, raisedAt: card.raisedAt }))
            .toMatchObject({ success: true });
        expect(call("get_pending_reminders")).toMatchObject({ areRemindersOn: false,
            waiting: [], snoozed: [ { noteId: dentist.noteId, until: "2026-12-14 10:05" } ] });

        setOptions({ notificationDisabledCategories: "[]" });
        const secret = createCardNote("2026-12-14 09:00 | Secret", "Secret");
        secret.isProtected = true;
        try {
            const [ secretCard ] = raise(secret);
            const defaultText = expect.stringMatching(/^Scheduled for Dec 14, 2026/u);
            expect(call("get_pending_reminders").waiting).toMatchObject([
                { title: "[protected]", description: defaultText } ]);
            answer(() => snoozeCard(refOf(secretCard), { duration: "1h" }, user()));
            expect(call("get_pending_reminders").snoozed).toEqual(expect.arrayContaining([
                expect.objectContaining({ title: "[protected]", description: defaultText }) ]));
        } finally {
            secret.isProtected = false;
        }
    });
});

describe("create_reminder", () => {
    it("writes a reminder once, and says whether it will show", () => {
        const noteId = createNote([], { title: "Car" });
        const fields = { startDate: "2026-12-20", startTime: "10:00", description: "Car service" };
        const created = call("create_reminder", { noteId, ...fields });
        expect(created).toEqual({ success: true, noteId, title: "Car",
            definition: `reminder:${noteId}@2026-12-20 10:00 | Car service`, followsEvent: false,
            isCopyable: true, notifyBefore: "start", ...fields, outlook: "scheduled" });
        const before = tableState();
        expect(call("create_reminder", { noteId, ...fields })).toEqual(created);
        expect(tableState()).toEqual(before);

        setOptions({ notificationDisabledCategories: "[\"reminder\"]" });
        expect(call("create_reminder", { noteId, startDate: "2026-12-21" }))
            .toMatchObject({ success: true, outlook: "reminders-off" });
        setOptions({ reminderTimeZone: "" });
        expect(call("create_reminder", { noteId, startDate: "2026-12-22" }))
            .toMatchObject({ success: true, outlook: "no-time-zone" });
        expect(reminderValues(noteId)).toEqual([ "2026-12-20 10:00 | Car service", "2026-12-21",
            "2026-12-22" ]);
    });

    it("tells a dismissed date, a card that waits and a time gone from one ahead", () => {
        // A day before 20 December, dismissed at 10:05 on 19 December in the zone.
        const service = createCardNote("2026-12-20 10:00 notifyBeforeStart=1d | Car service", "Car");
        const raisedAtMs = Date.UTC(2026, 11, 19, 8, 0);
        const [ card ] = raise(service, raisedAtMs);
        answer(() => dismissCard(refOf(card), {}, user(raisedAtMs + 5 * MINUTE)));
        vi.setSystemTime(raisedAtMs + 6 * MINUTE);
        const fields = { noteId: service.noteId, startDate: "2026-12-20", startTime: "10:00",
            notifyBeforeStartMinutes: 1440 };
        expect(call("create_reminder", { ...fields, description: "Car service" }))
            .toMatchObject({ success: true, outlook: "dismissed" });
        expect(call("create_reminder", { ...fields, description: "Service the car" }))
            .toMatchObject({ success: true, outlook: "dismissed" });
        expect(readState(service.noteId, keyOf(card))?.kind).toBe("dismissed");

        vi.setSystemTime(NOW);
        const dentist = createCardNote("2026-12-14 09:00 | Call the dentist", "Dentist");
        raise(dentist);
        const early = createCardNote("2026-12-14 05:00 | Early", "Early");
        const before = tableState();
        expect(call("create_reminder", { noteId: dentist.noteId, startDate: "2026-12-14",
            startTime: "09:00", description: "Call the dentist" })).toMatchObject({
            success: true, outlook: "waiting" });
        expect(call("create_reminder", { noteId: early.noteId, startDate: "2026-12-14",
            startTime: "05:00", description: "Early" })).toMatchObject({
            success: true, outlook: "past" });
        expect(tableState()).toEqual(before);
    });

    it("refuses with onlyIfNew a key that the note has, also one added since the read", () => {
        const noteId = createNote([ [ "reminder", "2026-12-16 09:00 | Pay" ] ]);
        const [ read ] = call("get_note_reminders", { noteId }).reminders as ToolResult[];
        const move = { noteId, ...fieldsOf(read), startDate: "2026-12-17", onlyIfNew: true };
        addLabel(noteId, "reminder", "2026-12-17 09:00 | Renew the registration");
        const before = tableState();
        expect(call("create_reminder", move)).toEqual({ code: "reminder-exists",
            error: expect.stringContaining("Tell the user, and ask before you change either") });
        expect(tableState()).toEqual(before);
        expect(call("create_reminder", { ...move, startDate: "2026-12-18" }))
            .toMatchObject({ success: true, startDate: "2026-12-18", outlook: "scheduled" });
    });

    it("writes with updates only over the label value that it read", () => {
        const value = "2026-12-16 09:00 snooze=10m | Pay";
        const edited = createNote([ [ "reminder", value ] ]);
        const changed = createNote([ [ "reminder", value ] ]);
        const removed = createNote([ [ "reminder", value ] ]);
        const edit = (noteId: string) => {
            const [ read ] = call("get_note_reminders", { noteId }).reminders as ToolResult[];
            return { noteId, ...fieldsOf(read), description: "Pay twice",
                updates: read.definition };
        };
        expect(call("create_reminder", edit(edited))).toMatchObject({ success: true });
        expect(reminderValues(edited)).toEqual([ "2026-12-16 09:00 snooze=10m | Pay twice" ]);

        const changedEdit = edit(changed);
        setLabelValue(changed, "2026-12-16 09:00 snooze=45m | Pay");
        const removedEdit = edit(removed);
        getContext().init(() => becca.getNoteOrThrow(removed).getOwnedLabels("reminder")[0]
            .markAsDeleted());
        for (const request of [ changedEdit, removedEdit ]) {
            expect(call("create_reminder", request)).toEqual({ code: "reminder-changed",
                error: expect.stringContaining("changed or was removed since you read it") });
        }
        expect(reminderValues(changed)).toEqual([ "2026-12-16 09:00 snooze=45m | Pay" ]);
        expect(reminderValues(removed)).toEqual([]);

        expect(call("create_reminder", { ...edit(edited), onlyIfNew: true })).toEqual({
            code: "invalid-input", error: "onlyIfNew is for another date or time, updates for a "
                + "change of the same reminder: pass one of them." });
    });

    it("refuses a note that it cannot write, a date that has passed and fields that do not read",
        () => {
            const noteId = createNote();
            const excluded = createNote([ [ "excludeFromLlm", "" ] ]);
            const secret = createNote();
            becca.getNoteOrThrow(secret).isProtected = true;
            try {
                expect(call("create_reminder", { noteId: secret, startDate: "2027-01-01" }))
                    .toEqual(PROTECTED);
            } finally {
                becca.getNoteOrThrow(secret).isProtected = false;
            }
            expect(call("create_reminder", { noteId: excluded, startDate: "2027-01-01" }))
                .toEqual(NOT_FOUND);

            const before = tableState();
            expect(call("create_reminder", { noteId, startDate: "2026-12-13" })).toEqual({
                code: "date-passed", error: "This reminder would never show: its time has "
                    + `passed, or it is the minute that has just begun. ${CLOCK}` });
            const cases: [ object, string, string ][] = [
                [ { startDate: "2027-02-30" }, "invalid-date", "a date that does not exist" ],
                [ { startDate: "2027-01-01", startTime: "25:00" }, "invalid-time", "HH:mm" ],
                [ { startDate: "2027-01-02", endDate: "2027-01-01" }, "end-before-start",
                    "The end comes before the start." ],
                [ { startDate: "2027-01-01", snoozeMinutes: 0 }, "invalid-duration",
                    "up to 527040" ],
                [ { startDate: "2027-01-01", recurrence: "RRULE:FREQ=HOURLY" },
                    "unsupported-rule", "Repeats dropdown" ],
                [ { startDate: "2027-01-01", description: "x".repeat(1000) }, "too-long",
                    "shorten the description" ],
                [ { startDate: 20270101 }, "invalid-input", "durations whole minutes" ]
            ];
            for (const [ fields, code, sentence ] of cases) {
                expect(call("create_reminder", { noteId, ...fields }), code)
                    .toEqual({ code, error: expect.stringContaining(sentence) });
            }
            expect(tableState()).toEqual(before);

            const entry = createNote([ [ "startDate", "2027-01-01" ], [ "reminder", "" ] ]);
            const archived = createNote([ [ "archived", "" ] ]);
            expect(call("create_reminder", { noteId: entry, startDate: "2027-01-01" }))
                .toMatchObject({ code: "already-defined", error: expect.stringContaining(
                    "Another reminder of the note, the event's own or one of another label") });
            expect(call("create_reminder", { noteId: archived, startDate: "2027-01-01" }))
                .toEqual({ code: "note-archived",
                    error: "The note is archived, and such a note does not remind." });
        });

    it("takes no flag of ongoing progress", () => {
        const [ , tool ] = [ ...reminderTools ].find(([ name ]) => name === "create_reminder")
            ?? [];
        expect(tool?.inputSchema.parse({ noteId: "n", startDate: "2027-01-01",
            trackOngoingProgress: true })).toEqual({ noteId: "n", startDate: "2027-01-01" });
    });
});

describe("create_event_reminder", () => {
    it("asks before it turns on what an opt-out hid, then lists the event's reminders", () => {
        const birthdays = createNote([ [ "reminder", "", true ],
            [ "reminder:notifyBeforeStart", "1d", true ] ], { title: "Birthdays" });
        const ion = createNote([ [ "startDate", "2027-05-02" ],
            [ "recurrence", "RRULE:FREQ=YEARLY" ], [ "reminder", "off" ],
            [ "reminder", "2027-04-30 | Buy a gift" ] ], { parentNoteId: birthdays, title: "Ion" });
        expect(call("create_event_reminder", { noteId: ion, minutes: 60 }))
            .toEqual({ code: "other-reminders-off", error: "This call would also turn on the "
                + "event's reminder 1 day before the start (counted on the calendar), which is "
                + "off now, as #reminder=off on the event can keep it. Ask the user. If they "
                + "agree, call again with alsoTurnOn "
                + "[{\"notifyBefore\":\"start\",\"days\":1,\"minutes\":0}]." });

        const created = call("create_event_reminder", { noteId: ion, minutes: 60,
            alsoTurnOn: [ { notifyBefore: "start", days: 1, minutes: 0 } ] });
        expect(created).toMatchObject({ success: true, noteId: ion, title: "Ion",
            definition: `reminder:${ion}`, followsEvent: true, isCopyable: false,
            notifyBefore: "start", notifyBeforeStartMinutes: 60,
            leadTime: { days: 0, minutes: 60 }, outlook: "scheduled" });
        expect(created.eventReminders.map((reminder: ToolResult) =>
            [ reminder.followsEvent, reminder.leadTime ]))
            .toEqual([ [ true, { days: 0, minutes: 60 } ], [ true, { days: 1, minutes: 0 } ] ]);

        // Several of them, in words and as pairs.
        const offsite = createNote([ [ "startDate", "2027-03-29" ], [ "reminder", "" ],
            [ "reminder:notifyBeforeStart", "1d" ], [ "reminder:notifyBeforeStart", "0m" ],
            [ "reminder:notifyBeforeStart", "24h" ], [ "reminder:notifyBeforeStart", "2h30m" ],
            [ "reminder", "off" ] ]);
        expect(call("create_event_reminder", { noteId: offsite, minutes: 60 }).error)
            .toBe("This call would also turn on the event's reminders 1 day before the start "
            + "(counted on the calendar), at the start, 24 hours before the start and 150 "
            + "minutes before the start, which are off now, as #reminder=off on the event can "
            + "keep it. Ask the user. If they agree, call again with alsoTurnOn "
            + "[{\"notifyBefore\":\"start\",\"days\":1,\"minutes\":0},"
            + "{\"notifyBefore\":\"start\",\"days\":0,\"minutes\":0},"
            + "{\"notifyBefore\":\"start\",\"days\":0,\"minutes\":1440},"
            + "{\"notifyBefore\":\"start\",\"days\":0,\"minutes\":150}].");
    });

    it("refuses, as a program, an event that has passed", () => {
        const past = createNote([ [ "startDate", "2026-12-13" ], [ "startTime", "10:00" ] ]);
        expect(call("create_event_reminder", { noteId: past })).toEqual({ code: "date-passed",
            error: "This reminder would never show: its time has passed, or it is the minute "
                + `that has just begun. ${CLOCK}` });
        expect(reminderValues(past)).toEqual([]);
    });

    it("refuses a note without a start date, and a note that it cannot write", () => {
        const plain = createNote();
        expect(call("create_event_reminder", { noteId: plain })).toEqual({ code: "no-start-date",
            error: "The note is no calendar event: it has no start date. Use create_reminder "
                + "with a date instead." });
        const hourly = createNote([ [ "startDate", "2027-03-16" ],
            [ "recurrence", "RRULE:FREQ=HOURLY" ] ]);
        expect(call("create_event_reminder", { noteId: hourly })).toEqual({
            code: "unsupported-rule", error: "The event repeats by a rule that reminders do not "
                + "support, so it cannot remind." });
        const taken = createNote([ [ "startDate", "2026-12-20" ], [ "startTime", "10:00" ],
            [ "reminder", "2026-12-20 10:00 notifyBeforeStart=60m" ] ]);
        expect(call("create_event_reminder", { noteId: taken, minutes: 60 }))
            .toMatchObject({ code: "already-defined",
                error: expect.stringContaining("would lose its place to it") });

        const excluded = createNote([ [ "startDate", "2027-03-16" ], [ "excludeFromLlm", "" ] ]);
        expect(call("create_event_reminder", { noteId: excluded })).toEqual(NOT_FOUND);
        const secret = createNote([ [ "startDate", "2027-03-16" ] ]);
        becca.getNoteOrThrow(secret).isProtected = true;
        try {
            expect(call("create_event_reminder", { noteId: secret })).toEqual(PROTECTED);
        } finally {
            becca.getNoteOrThrow(secret).isProtected = false;
        }
    });
});

describe("delete_reminder", () => {
    it("removes a separate reminder and the event's own ones, and lists what is left", () => {
        const noteId = createNote([ [ "reminder", "2027-03-16 | First" ],
            [ "reminder", "2027-03-17 | Second" ] ], { title: "Two" });
        const definition = `reminder:${noteId}@2027-03-16 | First`;
        expect(call("delete_reminder", { definition })).toMatchObject({ success: true, noteId,
            definition, remainingReminders: [ { title: "Two", startDate: "2027-03-17" } ] });
        expect(reminderValues(noteId)).toEqual([ "2027-03-17 | Second" ]);

        const calendar = createNote([ [ "reminder", "", true ] ]);
        const event = createNote([ [ "startDate", "2027-03-16" ] ], { parentNoteId: calendar });
        expect(call("delete_reminder", { definition: `reminder:${event}` }))
            .toEqual({ success: true, noteId: event, definition: `reminder:${event}`,
                remainingReminders: [] });
        expect(reminderValues(event)).toEqual([ "off" ]);
    });

    it("refuses a definition that names nothing, and a note that it cannot write", () => {
        const noteId = createNote([ [ "reminder", "2027-03-16 | First" ] ]);
        const notFound = { code: "not-found", error: "No reminder of the note has this "
            + "definition. Read the note's reminders again and copy the definition exactly." };
        expect(call("delete_reminder", { definition: `reminder:${noteId}@2027-03-16 | Other` }))
            .toEqual(notFound);
        expect(call("delete_reminder", { definition: "reminder:unknownNote1@2027-03-16" }))
            .toEqual(notFound);
        expect(call("delete_reminder", { definition: "2027-03-16" }))
            .toMatchObject({ code: "invalid-input" });
        const excluded = createNote([ [ "reminder", "2027-03-16" ], [ "excludeFromLlm", "" ] ]);
        expect(call("delete_reminder", { definition: `reminder:${excluded}@2027-03-16` }))
            .toEqual(notFound);
        becca.getNoteOrThrow(noteId).isProtected = true;
        try {
            expect(call("delete_reminder", { definition: `reminder:${noteId}@2027-03-16 | First` }))
                .toEqual(PROTECTED);
        } finally {
            becca.getNoteOrThrow(noteId).isProtected = false;
        }
        expect(reminderValues(noteId)).toEqual([ "2027-03-16 | First" ]);
    });
});

describe("snooze_reminder", () => {
    it("snoozes for the minutes given, as days and minutes, or for the reminder's own time", () => {
        const cases: [ number | undefined, string, number ][] = [
            [ 90, "2026-12-14 10:50", NOW + 90 * MINUTE ],
            [ 1500, "2026-12-15 10:20", NOW + DAY + HOUR ],
            [ undefined, "2026-12-14 10:05", NOW + 45 * MINUTE ]
        ];
        for (const [ minutes, until, untilMs ] of cases) {
            const note = createCardNote("2026-12-14 09:00 snooze=45m | Stretch", "Stretch");
            const [ card ] = raise(note);
            expect(call("snooze_reminder", { id: card.id, raisedAt: card.raisedAt, minutes }))
                .toEqual({ success: true, noteId: note.noteId, answer: "snoozed",
                    date: "2026-12-14", time: "09:00", until });
            expect(readState(note.noteId, keyOf(card))?.untilMs).toBe(untilMs);
            expect(call("snooze_reminder", { id: card.id, raisedAt: card.raisedAt }))
                .toEqual({ code: "not-waiting", error: "This reminder was answered already, or "
                    + "it changed. Read the pending reminders again." });
        }
    });

    it("counts 1,440 of the minutes as a calendar day, across a change of the clock", () => {
        // 09:20 on 28 March 2026 in the zone, the day before its clock moves forward.
        const nowMs = Date.UTC(2026, 2, 28, 7, 20);
        const note = createReminderNote("2026-03-28 09:00 | Stretch",
            { writtenAtMs: nowMs - 4 * HOUR, parentNoteId: containerId, title: "Stretch" });
        vi.setSystemTime(nowMs);
        const [ card ] = raise(note, nowMs);
        expect(call("snooze_reminder", { id: card.id, raisedAt: card.raisedAt, minutes: 1500 }))
            .toMatchObject({ success: true, until: "2026-03-29 10:20" });
    });

    it("takes a protected note's card, and finds no card of an excluded note", () => {
        const secret = createCardNote("2026-12-14 09:00 | Secret", "Secret");
        secret.isProtected = true;
        try {
            const [ card ] = raise(secret);
            expect(call("snooze_reminder", { id: card.id, raisedAt: card.raisedAt }))
                .toMatchObject({ success: true, answer: "snoozed" });
        } finally {
            secret.isProtected = false;
        }
        const hidden = createCardNote("2026-12-14 09:00 | Hidden", "Hidden");
        const [ hiddenCard ] = raise(hidden);
        getContext().init(() => hidden.setLabel("excludeFromLlm", ""));
        const notFound = { code: "not-found", error: "No pending reminder has this ID. Read the "
            + "pending reminders again." };
        for (const id of [ hiddenCard.id, "trilium:reminders:unknownReminder00001", "general" ]) {
            expect(call("snooze_reminder", { id, raisedAt: hiddenCard.raisedAt }))
                .toEqual(notFound);
        }
    });

    it("gives the end of a snooze in UTC while no zone is set", () => {
        const note = createCardNote("2026-12-14 09:00 | Stretch", "Stretch");
        const [ card ] = raise(note);
        setOptions({ reminderTimeZone: "" });
        expect(call("snooze_reminder", { id: card.id, raisedAt: card.raisedAt, minutes: 45 }))
            .toMatchObject({ success: true, until: "2026-12-14 08:05" });
    });

    it("refuses a read-only database before anything is written", () => {
        const note = createCardNote("2026-12-14 09:00 | Stretch", "Stretch");
        const [ card ] = raise(note);
        config.General.readOnly = true;
        const before = tableState();
        expect(call("snooze_reminder", { id: card.id, raisedAt: card.raisedAt })).toEqual({
            code: "read-only", error: "The database is read-only, so nothing can be changed." });
        expect(call("dismiss_reminder", { id: card.id, raisedAt: card.raisedAt }))
            .toMatchObject({ code: "read-only" });
        expect(tableState()).toEqual(before);
    });
});

describe("dismiss_reminder", () => {
    it("dismisses a card, and moves a reminder that asks for its next date", () => {
        const plain = createCardNote("2026-12-14 09:00 | Plain", "Plain");
        const [ plainCard ] = raise(plain);
        expect(call("dismiss_reminder", { id: plainCard.id, raisedAt: plainCard.raisedAt }))
            .toEqual({ success: true, noteId: plain.noteId, answer: "dismissed",
                date: "2026-12-14", time: "09:00" });

        const passport = createCardNote(
            "2026-12-14 09:00 notifyBeforeStart=30m snooze=15m askForReschedule | Renew", "Passport");
        const [ card ] = raise(passport);
        expect(call("dismiss_reminder", { id: card.id, raisedAt: card.raisedAt,
            newStartDate: "2036-11-30" })).toMatchObject({ success: true, answer: "dismissed",
            newStart: "2036-11-30" });
        expect(reminderValues(passport.noteId))
            .toEqual([ "2036-11-30 notifyBeforeStart=30m snooze=15m askForReschedule | Renew" ]);

        const visa = createCardNote("2026-12-14 09:00 askForReschedule | Visa", "Visa");
        const [ visaCard ] = raise(visa);
        expect(call("dismiss_reminder", { id: visaCard.id, raisedAt: visaCard.raisedAt,
            newStartDate: "2027-01-15", newStartTime: "08:30" }))
            .toMatchObject({ success: true, newStart: "2027-01-15 08:30" });
        expect(reminderValues(visa.noteId)).toEqual([ "2027-01-15 08:30 askForReschedule | Visa" ]);
    });

    it("gives no new date to an event's own reminder, which a plain Dismiss answers", () => {
        const event = createNote([ [ "startDate", "2026-12-14" ], [ "startTime", "09:00" ],
            [ "reminder", "" ], [ "reminder:askForReschedule", "" ] ], { title: "Car service" });
        const [ card ] = raise(becca.getNoteOrThrow(event));
        const before = tableState();
        expect(call("dismiss_reminder", { id: card.id, raisedAt: card.raisedAt,
            newStartDate: "2026-12-18", newStartTime: "12:00" })).toEqual({ code: "moves-event",
            error: expect.stringContaining("a new date would move the event") });
        expect(call("dismiss_reminder", { id: card.id, raisedAt: card.raisedAt,
            newStartDate: "2026-12-18" }).error).toContain("and its endOutlook too");
        expect(tableState()).toEqual(before);
        expect(becca.getNoteOrThrow(event).getLabelValue("startDate")).toBe("2026-12-14");
        expect(readState(event, keyOf(card))).toBeNull();
        expect(call("dismiss_reminder", { id: card.id, raisedAt: card.raisedAt }))
            .toMatchObject({ success: true, answer: "dismissed" });
    });

    it("refuses a new date that the reminder cannot take, before anything is written", () => {
        const plain = createCardNote("2026-12-14 09:00 | Plain", "Plain");
        const asking = createCardNote("2026-12-14 09:00 askForReschedule | Asking", "Asking");
        const long = createCardNote("2026-12-14 09:00 -> 2026-12-15 10:00 askForReschedule | Long",
            "Long");
        const [ plainCard ] = raise(plain);
        const [ askingCard ] = raise(asking);
        const [ longCard ] = raise(long);
        const before = tableState();
        const dismiss = (card: BNotification, start: object) => call("dismiss_reminder",
            { id: card.id, raisedAt: card.raisedAt, ...start });
        expect(dismiss(plainCard, { newStartDate: "2026-12-20" })).toMatchObject({
            code: "no-reschedule", error: expect.stringContaining("Dismiss it without a new date") });
        expect(dismiss(askingCard, { newStartDate: "2026-12-01" })).toEqual({
            code: "date-passed", error: `The new date has passed. ${CLOCK}` });
        expect(dismiss(longCard, { newStartDate: "9999-12-31", newStartTime: "09:00" }))
            .toMatchObject({ code: "date-unwritable" });
        expect(dismiss(askingCard, { newStartTime: "09:00" })).toMatchObject({
            code: "invalid-input" });
        asking.isProtected = true;
        try {
            expect(dismiss(askingCard, { newStartDate: "2026-12-20" })).toEqual(PROTECTED);
        } finally {
            asking.isProtected = false;
        }
        expect(tableState()).toEqual(before);
    });
});

describe("the notifications about the start and the end", () => {
    const meeting = { startDate: "2026-12-14", startTime: "10:00", endTime: "11:00" };

    it("take both notices and the priority in the schemas of the two creating tools", () => {
        const schemaOf = (name: string) =>
            [ ...reminderTools ].find(([ toolName ]) => toolName === name)?.[1].inputSchema;
        const fields = { noteId: "n", startDate: "2027-01-01", notifyBeforeStartMinutes: false,
            notifyBeforeEndMinutes: 10, priority: "high" };
        expect(schemaOf("create_reminder")?.parse(fields)).toEqual(fields);
        expect(schemaOf("create_reminder")?.safeParse({ ...fields, priority: "urgent" }).success)
            .toBe(false);
        const event = { noteId: "n", notifyBefore: "end", minutes: 10,
            alsoTurnOn: [ { notifyBefore: "start", days: 0, minutes: 0 } ] };
        expect(schemaOf("create_event_reminder")?.parse(event)).toEqual(event);
        expect(schemaOf("create_event_reminder")?.safeParse({ ...event,
            alsoTurnOn: [ { days: 0, minutes: 0 } ] }).success).toBe(false);
    });

    it("give each result its edge, its lead time and its priority, and outlooks of both", () => {
        const noteId = createNote([], { title: "Meeting" });
        const startOnly = call("create_reminder", { noteId, ...meeting, priority: "low" });
        expect(startOnly).toMatchObject({ success: true, notifyBefore: "start", priority: "low",
            outlook: "scheduled" });
        expect(startOnly).not.toHaveProperty("endOutlook");
        expect(startOnly.leadTime).toBeUndefined();

        const both = call("create_reminder", { noteId, ...meeting, priority: "low",
            notifyBeforeEndMinutes: 10 });
        expect(both).toMatchObject({ notifyBefore: "start", notifyBeforeEndMinutes: 10,
            outlook: "scheduled", endOutlook: "scheduled" });
        const listed = call("get_note_reminders", { noteId }).reminders as ToolResult[];
        expect(listed.map(({ notifyBefore, leadTime, priority }) =>
            [ notifyBefore, leadTime, priority ])).toEqual([ [ "start", undefined, "low" ],
            [ "end", { days: 0, minutes: 10 }, "low" ] ]);

        const other = createNote();
        const endOnly = call("create_reminder", { noteId: other, ...meeting,
            notifyBeforeStartMinutes: false, notifyBeforeEndMinutes: 0 });
        expect(endOnly).toMatchObject({ notifyBefore: "end", outlook: "scheduled" });
        expect(endOnly).not.toHaveProperty("endOutlook");
        expect(endOnly).not.toHaveProperty("priority");
    });

    it("say that the start was dismissed when the call adds an end that will come", () => {
        const note = createCardNote("2026-12-14 10:00 -> 11:00 | Stand-up", "Stand-up");
        const startMs = Date.UTC(2026, 11, 14, 8, 0);
        const [ card ] = raise(note, startMs);
        answer(() => dismissCard(refOf(card), {}, user(startMs + 5 * MINUTE)));
        vi.setSystemTime(startMs + 30 * MINUTE);
        expect(call("create_reminder", { noteId: note.noteId, ...meeting,
            description: "Stand-up", notifyBeforeEndMinutes: 0 })).toMatchObject({
            success: true, outlook: "dismissed", endOutlook: "scheduled" });
    });

    it("list the waiting cards with what each is about", () => {
        const note = createCardNote("2026-12-14 10:00 -> 11:00 notifyBeforeEnd=on", "Stand-up");
        raise(note, Date.UTC(2026, 11, 14, 9, 5));
        vi.setSystemTime(Date.UTC(2026, 11, 14, 9, 5));
        expect((call("get_pending_reminders").waiting as ToolResult[])
            .map(({ notifyBefore }) => notifyBefore).sort()).toEqual([ "end", "start" ]);
    });

    it("mark a reminder copyable by its lead times, an ignored item and a shared notification",
        () => {
            const noteId = createNote([ [ "reminder", "2027-03-16 notifyBeforeStart=1d | A" ],
                [ "reminder", "2027-03-16 10:00 -> 11:00 notifyBeforeEnd=24h | B" ],
                [ "reminder", "2027-03-16 11:30 notifyBeforeEnd=10m | C" ] ]);
            const reminders = call("get_note_reminders", { noteId }).reminders as ToolResult[];
            expect(reminders.map(({ description, notifyBefore, isCopyable }) =>
                [ description, notifyBefore, isCopyable ])).toEqual([ [ "A", "start", true ],
                [ "B", "start", false ], [ "B", "end", false ], [ "C", "start", true ] ]);
            expect(reminders[3]).not.toHaveProperty("notifyBeforeEndMinutes");
            expect(call("create_reminder", { noteId, ...fieldsOf(reminders[3]),
                updates: reminders[3].definition })).toMatchObject({ success: true });
            expect(reminderValues(noteId)[2]).toBe("2027-03-16 11:30 | C");

            // A label whose end an earlier label of the same meeting owns.
            const dates = "2027-03-16 10:00 -> 11:00";
            const shared = createNote([
                [ "reminder", `${dates} notifyBeforeStart=off notifyBeforeEnd=on | End` ],
                [ "reminder", `${dates} notifyBeforeEnd=on | Later` ] ]);
            const [ , later ] = call("get_note_reminders", { noteId: shared })
                .reminders as ToolResult[];
            expect(later).toMatchObject({ notifyBefore: "start", isCopyable: false,
                notifyBeforeEndMinutes: 0 });
            const change = { noteId: shared, ...fieldsOf(later), description: "Changed",
                updates: later.definition };
            expect(call("create_reminder", change)).toMatchObject({ code: "already-defined",
                error: expect.stringContaining("tell the user to change them by hand") });
            getContext().init(() => becca.getNoteOrThrow(shared).getOwnedLabels("reminder")[0]
                .markAsDeleted());
            expect(call("create_reminder", change)).toMatchObject({ success: true,
                notifyBeforeEndMinutes: 0, endOutlook: "scheduled" });
            expect(reminderValues(shared)).toEqual([ `${dates} notifyBeforeEnd=on | Changed` ]);
        });

    it("mark a label that a copy writes past 1,000 characters as not copyable", () => {
        const heads: [ string, boolean ][] = [
            [ "2027-03-16 notifyInAdvance=1d | ", false ],
            [ "2027-03-16 10:00 -> 11:00 notifyBeforeEnd | ", false ],
            [ "2027-03-16 9:00 | ", false ],
            [ "2027-03-16 10:00 → 11:00 | ", false ],
            [ "2027-03-16 notifyBeforeStart=1h | ", false ],
            [ "2027-03-16 |", false ]
        ];
        const fill = (head: string, length: number) => head + "x".repeat(length - head.length);
        const values = [ ...heads.map(([ head ]) => fill(head, 1000)),
            fill("2027-03-16 notifyInAdvance=1d | ", 998) ];
        const copyable = values.map((value) => {
            const noteId = createNote([ [ "reminder", value ] ]);
            const [ first ] = call("get_note_reminders", { noteId }).reminders as ToolResult[];
            return first.isCopyable;
        });
        expect(copyable).toEqual([ ...heads.map(([ , isCopyable ]) => isCopyable), true ]);
    });
});

describe("the due dates of tasks", () => {
    /** A task due on 14 December at 09:00 that notifies, with other labels. */
    const createTask = (labels: readonly LabelSpec[] = []) => createNote([ [ "due", "" ],
        [ "dueDate", "2026-12-14" ], ...labels ], { title: "Invoice" });

    it("are written by both creating tools, listed with their class, and found alone", () => {
        const report = createNote([], { title: "Report" });
        const created = call("create_reminder", { noteId: report, class: "due",
            startDate: "2026-12-18", description: "Second draft" });
        expect(created).toMatchObject({ success: true, class: "due", outlook: "scheduled",
            definition: `due:${report}@2026-12-18 | Second draft`, followsEvent: false,
            isCopyable: true });
        expect(created).not.toHaveProperty("isSuppressed");
        expect(created).not.toHaveProperty("endOutlook");
        call("create_reminder", { noteId: report, startDate: "2026-12-18", startTime: "10:00" });

        const task = createNote([ [ "dueDate", "2026-12-18" ], [ "startDate", "2026-12-18" ],
            [ "reminder", "" ] ]);
        const armed = call("create_event_reminder", { noteId: task, class: "due", minutes: 60 });
        expect(armed).toMatchObject({ success: true, class: "due", definition: `due:${task}`,
            followsEvent: true, notifyBeforeStartMinutes: 60, outlook: "scheduled" });
        // The event's own reminder is no notification of the due date.
        expect(armed.eventReminders.map(({ definition }: ToolResult) => definition))
            .toEqual([ `due:${task}` ]);

        const classesOf = (filter: object) => call("search_reminders",
            { range: "2026-12-18", ...filter }).results.map((result: ToolResult) =>
            result.class ?? "none").sort();
        expect(classesOf({})).toEqual([ "due", "due", "none", "none" ]);
        expect(classesOf({ class: "due" })).toEqual([ "due", "due" ]);
        expect(classesOf({ class: "reminder" })).toEqual([ "none", "none" ]);
        expect(call("get_note_reminders", { noteId: task }).reminders
            .map((reminder: ToolResult) => reminder.class)).toEqual([ undefined, "due" ]);

        expect(call("delete_reminder", { definition: `due:${task}` })).toMatchObject({
            success: true, remainingReminders: [ { definition: `reminder:${task}` } ] });
        expect(becca.getNoteOrThrow(task).getLabelValue("dueDate")).toBe("2026-12-18");
    });

    it("take no end, and are refused in the words of a task", () => {
        const plain = createNote();
        const event = createNote([ [ "startDate", "2026-12-18" ], [ "endDate", "2026-12-20" ] ]);
        const optedOut = createNote([ [ "dueDate", "2026-12-18" ] ],
            { parentNoteId: createNote([ [ "due", "off", true ] ]) });
        const hourly = createNote([ [ "dueDate", "2026-12-18" ],
            [ "taskRecurrence", "RRULE:FREQ=HOURLY" ] ]);
        const rows: [ string, ToolResult, string, string ][] = [
            [ "create_reminder", { noteId: plain, startDate: "2026-12-18", endDate: "2026-12-20" },
                "invalid-input", "takes no end" ],
            [ "create_event_reminder", { noteId: event }, "no-start-date", "#dueDate" ],
            [ "create_event_reminder", { noteId: optedOut }, "reminder-off", "#due=off" ],
            [ "create_event_reminder", { noteId: hourly }, "unsupported-rule", "The task" ]
        ];
        for (const [ tool, args, code, words ] of rows) {
            const before = tableState();
            expect(call(tool, { ...args, class: "due" }), code).toEqual({ code,
                error: expect.stringContaining(words) });
            expect(tableState(), code).toEqual(before);
        }
        // `updates` names a reminder of the class of the call.
        const both = createNote([ [ "reminder", "2026-12-18" ], [ "due", "2026-12-18" ] ]);
        for (const [ args, updates ] of [ [ {}, `due:${both}@2026-12-18` ],
            [ { class: "due" }, `reminder:${both}@2026-12-18` ] ] as const) {
            expect(call("create_reminder", { noteId: both, startDate: "2026-12-18",
                description: "New", updates, ...args })).toMatchObject({ code: "invalid-input" });
        }
        expect(call("create_reminder", { noteId: both, startDate: "2026-12-18", class: "due",
            description: "New", updates: `due:${both}@2026-12-18` }))
            .toMatchObject({ success: true });
    });

    it("are listed as pending with their class, also a card whose reminder is gone", () => {
        const [ waiting, snoozed, gone ] = [ 1, 2, 3 ].map(() => createTask());
        const [ waitingCard, snoozedCard, goneCard ] = [ waiting, snoozed, gone ].map((noteId) =>
            raise(becca.getNoteOrThrow(noteId))[0]);
        expect(call("snooze_reminder", { id: snoozedCard.id, raisedAt: snoozedCard.raisedAt,
            minutes: 60 })).toMatchObject({ success: true });
        // The label goes, and the service has not read the note since.
        getContext().init(() => becca.getNoteOrThrow(gone).removeLabel("due"));
        const pending = call("get_pending_reminders");
        expect(new Map(pending.waiting.map((card: ToolResult) => [ card.id, card.class ])))
            .toEqual(new Map([ [ waitingCard.id, "due" ], [ goneCard.id, null ] ]));
        expect(pending.waiting.find(({ id }: ToolResult) => id === waitingCard.id))
            .toMatchObject({ title: "Invoice", description: "Due on Dec 14, 2026.",
                date: "2026-12-14", followsEvent: true });
        expect(pending.snoozed).toMatchObject([ { noteId: snoozed, class: "due",
            until: "2026-12-14 10:20" } ]);
        expect(call("dismiss_reminder", { id: goneCard.id, raisedAt: goneCard.raisedAt }))
            .toMatchObject({ success: true, answer: "dismissed" });
    });

    it("say while a task is closed that nothing shows, and that it does again after", () => {
        const task = createTask([ [ "taskState", "done" ] ]);
        const created = call("create_reminder", { noteId: task, startDate: "2026-12-18" });
        expect(created).toMatchObject({ success: true, isSuppressed: true, outlook: "suppressed" });
        const armed = call("create_event_reminder", { noteId: createNote([
            [ "dueDate", "2026-12-18" ], [ "taskState", "cancelled" ] ]), class: "due" });
        expect(armed).toMatchObject({ isSuppressed: true, outlook: "suppressed" });
        // A due date that repeats goes on with its next date.
        const weekly = call("create_event_reminder", { noteId: createNote([
            [ "dueDate", "2026-12-18" ], [ "taskState", "cancelled" ],
            [ "taskRecurrence", "RRULE:FREQ=WEEKLY" ] ]), class: "due" });
        expect(weekly).toMatchObject({ outlook: "scheduled" });
        expect(weekly).not.toHaveProperty("isSuppressed");

        getContext().init(() => becca.getNoteOrThrow(task).setLabel("taskState", "none"));
        const listed = call("get_note_reminders", { noteId: task }).reminders;
        expect(listed.map(({ isSuppressed }: ToolResult) => isSuppressed))
            .toEqual([ undefined, undefined ]);
        // A date in the past stays refused on a closed task.
        const closed = createNote([ [ "taskState", "done" ] ]);
        expect(call("create_reminder", { noteId: closed, class: "due", startDate: "2026-12-01" }))
            .toMatchObject({ code: "date-passed" });
    });

    it("take no answer for a closed task, and no new date from a program", () => {
        const [ closed, open ] = [ 1, 2 ].map(() => createTask([ [ "due:askForReschedule", "" ] ]));
        const [ closedCard, openCard ] = [ closed, open ].map((noteId) =>
            raise(becca.getNoteOrThrow(noteId))[0]);
        getContext().init(() => becca.getNoteOrThrow(closed).setLabel("taskState", "done"));
        expect(call("get_pending_reminders").waiting.map(({ id }: ToolResult) => id))
            .toEqual([ openCard.id ]);
        for (const tool of [ "snooze_reminder", "dismiss_reminder" ]) {
            expect(call(tool, { id: closedCard.id, raisedAt: closedCard.raisedAt }), tool)
                .toMatchObject({ code: "not-waiting" });
        }
        expect(call("dismiss_reminder", { id: openCard.id, raisedAt: openCard.raisedAt,
            newStartDate: "2026-12-20" })).toEqual({ code: "moves-event",
            error: expect.stringContaining("the due date of a task") });
        expect(becca.getNoteOrThrow(open).getLabelValue("dueDate")).toBe("2026-12-14");
    });
});

describe("the answers of programs", () => {
    it("count the tools with ETAPI, 10 a minute", () => {
        const cards = Array.from({ length: 11 }, (_, index) =>
            raise(createCardNote(`2026-12-14 09:00 | Card ${index}`, "Card"))[0]);
        for (const card of cards.slice(0, 5)) {
            answer(() => snoozeCard(refOf(card), {}, { source: "program", nowMs: NOW }));
        }
        for (const card of cards.slice(5, 10)) {
            expect(call("snooze_reminder", { id: card.id, raisedAt: card.raisedAt }))
                .toMatchObject({ success: true });
        }
        expect(call("dismiss_reminder", { id: cards[10].id, raisedAt: cards[10].raisedAt }))
            .toEqual({ code: "budget", error: "Programs answered too many reminders in the last "
                + "minute. Wait a minute, then try again." });
    });
});

describe("the transactions", () => {
    it("leave the tables as they were after a refusal of each writing tool", () => {
        const noteId = createNote();
        const card = raise(createCardNote("2026-12-14 09:00 | Plain", "Plain"))[0];
        const before = tableState();
        const refused = [
            call("create_reminder", { noteId, startDate: "2026-12-01" }),
            call("create_event_reminder", { noteId }),
            call("delete_reminder", { definition: `reminder:${noteId}@2027-01-01` }),
            call("snooze_reminder", { id: card.id, raisedAt: "2026-12-14 06:00:00.000Z" }),
            call("dismiss_reminder", { id: card.id, raisedAt: card.raisedAt,
                newStartDate: "2026-12-20" })
        ];
        expect(refused.map(({ code }) => code)).toEqual([ "date-passed", "no-start-date",
            "not-found", "not-waiting", "no-reschedule" ]);
        expect(tableState()).toEqual(before);
    });

    it("throw an error that is no refusal, logged, and roll the call back", () => {
        const event = createNote([ [ "startDate", "2027-03-16" ] ]);
        const before = tableState();
        const logged = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        failOnCall(BAttribute.prototype, "save", 2);
        expect(() => call("create_event_reminder", { noteId: event, minutes: 60 }))
            .toThrow("injected");
        vi.mocked(BAttribute.prototype.save).mockRestore();
        expect(tableState()).toEqual(before);
        expect(reminderValues(event)).toEqual([]);
        expect(logged).toHaveBeenCalledWith(
            expect.stringMatching(/^A reminder tool failed: create_event_reminder\.\n\s+at /u));
    });

    it("throw a fault of a primitive, which is no refusal, and a value that is no error", () => {
        const noteId = createNote();
        const logged = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        vi.spyOn(shorthand, "formatReminderShorthand").mockReturnValueOnce("2027-03-16 anchorId=a1");
        expect(() => call("create_reminder", { noteId, startDate: "2027-03-16" }))
            .toThrow("internal");
        expect(reminderValues(noteId)).toEqual([]);

        vi.spyOn(optionService, "getOptionOrNull").mockImplementation(() => {
            throw "not an error";
        });
        expect(() => call("get_reminder_settings")).toThrow("not an error");
        expect(logged).toHaveBeenLastCalledWith("A reminder tool failed: get_reminder_settings.");
    });
});

describe("the kinds of the tools", () => {
    it("ask before the five that write, and run the four that read", () => {
        expect([ ...WRITING_TOOLS, ...READING_TOOLS ].map(toolKind))
            .toEqual([ ...WRITING_TOOLS.map(() => "change"), ...READING_TOOLS.map(() => "read") ]);
        expect([ ...reminderTools ].map(([ name ]) => name).sort())
            .toEqual([ ...WRITING_TOOLS, ...READING_TOOLS ].sort());
        expect([ ...reminderTools ].filter(([ , definition ]) => definition.mutates)
            .map(([ name ]) => name)).toEqual(WRITING_TOOLS);
    });
});

/** Runs a tool as the chat does: in a context, and a writing one in a transaction. */
function call(name: string, args: Record<string, unknown> = {}): ToolResult {
    const execute = toolSet[name]?.execute;
    if (!execute) {
        throw new Error(`No tool ${name} is registered.`);
    }
    // A `ToolSet` types the input of its tools as `never`, and the tools read no options.
    return getContext().init(() => execute(args as never, {} as never));
}

/** A note under the spec's container, written before the reminders are due. */
function createNote(
    labels: readonly LabelSpec[] = [],
    { parentNoteId = containerId, title = "Note" }: { parentNoteId?: string; title?: string } = {}
) {
    const nowMs = Date.now();
    vi.setSystemTime(WRITTEN);
    const noteId = getContext().init(() => getSql().transactional(() => {
        const { note } = notes.createNewNote({
            parentNoteId, title, content: "", type: "text", ignoreForbiddenParents: true
        });
        for (const [ name, value, isInheritable = false ] of labels) {
            note.addLabel(name, value, isInheritable);
        }
        return note.noteId;
    }));
    vi.setSystemTime(nowMs);
    return noteId;
}

/** A note with a `#reminder`, written before the reminder is due. */
function createCardNote(reminder: string, title: string): BNote {
    return createReminderNote(reminder, { writtenAtMs: WRITTEN, parentNoteId: containerId, title });
}

/** Raises the current occurrence of each reminder of a note; the clock goes back after. */
function raise(note: BNote, nowMs = NOW) {
    const previousMs = Date.now();
    const cards = raiseReminderCards(note, { zone: ZONE, nowMs });
    vi.setSystemTime(previousMs);
    return cards;
}

function refOf(card: BNotification) {
    return toCardRef(card.id, card.raisedAt);
}

function keyOf(card: BNotification) {
    return parseReminderTag(card.tag ?? "")?.key ?? "";
}

function user(nowMs = NOW) {
    return { source: "user" as const, nowMs };
}

/** Runs an answer as a route does: in a context and a transaction. */
function answer<T>(run: () => T): T {
    return getContext().init(() => getSql().transactional(run));
}

/** The fields of a reminder that `create_reminder` takes. */
function fieldsOf(reminder: ToolResult) {
    const { startDate, startTime, endDate, endTime, recurrence, description,
        notifyBeforeStartMinutes, notifyBeforeEndMinutes, priority, snoozeMinutes,
        askForReschedule } = reminder;
    return { startDate, startTime, endDate, endTime, recurrence, description,
        notifyBeforeStartMinutes, notifyBeforeEndMinutes, priority, snoozeMinutes,
        askForReschedule };
}

/** The values of the `#reminder` labels that a note owns, in their order. */
function reminderValues(noteId: string) {
    return becca.getNoteOrThrow(noteId).getOwnedLabels("reminder")
        .sort((a, b) => a.position - b.position).map(({ value }) => value);
}

function addLabel(noteId: string, name: string, value: string) {
    getContext().init(() => becca.getNoteOrThrow(noteId).addLabel(name, value));
}

/** Gives the first `#reminder` of a note another value, as the user does. */
function setLabelValue(noteId: string, value: string) {
    getContext().init(() => {
        const [ label ] = becca.getNoteOrThrow(noteId).getOwnedLabels("reminder");
        label.value = value;
        label.save();
    });
}

function setOptions(values: Record<string, string>) {
    getContext().init(() => {
        for (const [ name, value ] of Object.entries(values)) {
            optionService.setOption(name as "reminderTimeZone", value);
        }
    });
}

function tableState() {
    return {
        change: getSql().getValue("SELECT MAX(id) FROM entity_changes"),
        attributes: getSql().getValue("SELECT COUNT(*) FROM attributes WHERE isDeleted = 0"),
        notifications: getSql().getValue("SELECT COUNT(*) FROM notifications")
    };
}
