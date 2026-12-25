import { isReminderServiceLabel, REMINDER_GRANT_LABELS } from "@triliumnext/commons";
import type { ReminderInfo } from "@triliumnext/commons/src/lib/reminders/api.js";
import { formatReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import * as shorthand from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import { ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import BAttribute from "../../becca/entities/battribute.js";
import { failOnCall } from "../../test/notification_fixtures.js";
import cloningService from "../cloning.js";
import config from "../config.js";
import { getContext } from "../context.js";
import notes from "../notes.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import {
    createEventReminder,
    createReminder,
    createReminderEntry,
    findReminderEntries,
    findReminders,
    listReminderEntries,
    listReminders,
    ReminderApiError,
    type ReminderWriteContext,
    removeReminder,
    sharesNotification
} from "./api.js";
import { readNoteReminders } from "./definitions.js";
import { walkNoteAttributes } from "./label_walk.js";
import { getReminderSchedule } from "./schedule.js";
import { readState, type ReminderState, writeState } from "./state.js";

const SETTINGS = { zone: "Europe/Bucharest", allDayTime: "09:00" };
const ZONE = new ReminderZone(SETTINGS.zone);
const WRITTEN = Date.UTC(2026, 11, 14, 4, 0, 0);
const PROGRAM: ReminderWriteContext = { source: "program" };

/** A label to add: its name, its value and whether it is inheritable. */
type LabelSpec = readonly [ string, string ] | readonly [ string, string, boolean ];

/** The dates of a meeting from 10:00 to 11:00 on 16 March 2027. */
const MEETING = [ [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ],
    [ "endTime", "11:00" ] ] as const;

let containerId: string;

beforeEach(() => {
    vi.useFakeTimers({ now: WRITTEN, toFake: [ "Date" ] });
    containerId = run(() => getSql().transactional(() => {
        optionService.setOption("reminderTimeZone", SETTINGS.zone);
        optionService.setOption("reminderAllDayTime", SETTINGS.allDayTime);
        return notes.createNewNote({
            parentNoteId: "root", title: "Reminder methods", content: "", type: "text"
        }).note.noteId;
    }));
});

afterEach(() => {
    config.General.readOnly = false;
    vi.restoreAllMocks();
    run(() => getSql().transactional(() => becca.notes[containerId]?.deleteNote()));
    vi.useRealTimers();
});

describe("createReminder", () => {
    it("writes one shorthand label from the fields, and returns the reminder as read", () => {
        const noteId = createNote();
        const reminder = run(() => createReminder(noteId, {
            startDate: "2027-01-04", startTime: "8:45",
            recurrence: " RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR ", description: "  Stand-up meeting ",
            notifyBeforeStartMinutes: 60, snoozeMinutes: 5
        }));
        const value = "2027-01-04 08:45 RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR notifyBeforeStart=60m"
            + " snooze=5m | Stand-up meeting";
        expect(ownedLabels(noteId)).toEqual([ [ "reminder", value, false ] ]);
        expect(reminder).toStrictEqual({
            noteId, definition: `reminder:${noteId}@${value}`, notifyBefore: "start",
            startDate: "2027-01-04",
            startTime: "08:45", recurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR",
            description: "Stand-up meeting", notifyBeforeStartMinutes: 60, snoozeMinutes: 5
        });
        expect(run(() => listReminders(noteId))).toStrictEqual([ reminder ]);

        // The two flags come back from the word of a shorthand and from a calendar entry's label.
        const flagged = run(() => createReminder(createNote(), {
            startDate: "2027-03-16", endTime: "9:30", askForReschedule: true,
            trackOngoingProgress: true, description: " "
        }));
        expect(flagged).toMatchObject({ askForReschedule: true, trackOngoingProgress: true,
            endTime: "09:30" });
        expect(flagged.definition)
            .toMatch(/@2027-03-16 -> 09:30 askForReschedule trackOngoingProgress$/);
        const unflagged = run(() => createReminder(createNote(), {
            startDate: "2027-03-16", askForReschedule: false, trackOngoingProgress: false
        }));
        expect(Object.keys(unflagged))
            .toEqual([ "noteId", "definition", "notifyBefore", "startDate" ]);
        const entry = createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
            [ "reminder:askForReschedule", "" ], [ "reminder:trackOngoingProgress", "" ] ]);
        expect(run(() => listReminders(entry))).toStrictEqual([ { noteId: entry,
            definition: `reminder:${entry}`, notifyBefore: "start", startDate: "2027-03-16",
            askForReschedule: true, trackOngoingProgress: true } ]);
    });

    it("writes minutes as days and minutes, and refuses a duration out of its limits", () => {
        const noteId = createNote();
        const leadOf = (minutes: number) => run(() =>
            createReminder(noteId, { startDate: "2027-03-16", notifyBeforeStartMinutes: minutes }))
            .definition.replace(`reminder:${noteId}@`, "");
        expect([ 0, 30, 1440, 1500, 527_040 ].map(leadOf)).toEqual([ "2027-03-16",
            "2027-03-16 notifyBeforeStart=30m", "2027-03-16 notifyBeforeStart=1d",
            "2027-03-16 notifyBeforeStart=1d60m", "2027-03-16 notifyBeforeStart=366d" ]);
        for (const fields of [ { notifyBeforeStartMinutes: 527_041 }, { snoozeMinutes: 0 },
            { snoozeMinutes: 1.5 }, { notifyBeforeStartMinutes: -1 }, { snoozeMinutes: 527_041 } ]) {
            expect(refusalOf(() => createReminder(noteId, { startDate: "2027-03-16", ...fields })),
                JSON.stringify(fields)).toBe("invalid-duration");
        }
    });

    it("refuses each field by the code of its grammar, and writes nothing", () => {
        const noteId = createNote();
        const cases: [ Record<string, unknown>, string ][] = [
            [ { startDate: "2027-3-16" }, "invalid-date" ],
            [ { startDate: "2027-02-29" }, "invalid-date" ],
            [ { startDate: "2027-03-16", endDate: "2027-03-16 " }, "invalid-date" ],
            [ { startDate: "2027-03-16", startTime: "25:00" }, "invalid-time" ],
            [ { startDate: "2027-03-16", endTime: "9" }, "invalid-time" ],
            [ { startDate: "2027-03-16", recurrence: "FREQ=DAILY" }, "unsupported-rule" ],
            [ { startDate: "2027-03-16", recurrence: "RRULE:FREQ=HOURLY" }, "unsupported-rule" ],
            [ { startDate: "2027-03-16", recurrence: "RRULE:FREQ=DAILY notifyBeforeStart=1d" },
                "unsupported-rule" ],
            [ { startDate: "2027-03-16", startTime: "10:00", endDate: "2027-03-15",
                endTime: "09:00" }, "end-before-start" ],
            [ { startDate: "2027-03-16", endDate: "2027-03-15" }, "end-before-start" ],
            [ {}, "invalid-input" ],
            [ { startDate: 20270316 }, "invalid-input" ],
            [ { startDate: "2027-03-16", startTime: null }, "invalid-input" ],
            [ { startDate: "2027-03-16", description: 1 }, "invalid-input" ],
            [ { startDate: "2027-03-16", recurrence: 5 }, "invalid-input" ],
            [ { startDate: "2027-03-16", askForReschedule: "yes" }, "invalid-input" ],
            [ { startDate: "2027-03-16", notifyBeforeStartMinutes: "30" }, "invalid-input" ],
            [ { startDate: "2027-03-16", notifyInAvanceMinutes: 30 }, "invalid-input" ]
        ];
        for (const [ fields, code ] of cases) {
            expect(refusalOf(() => createReminder(noteId, fields)), JSON.stringify(fields))
                .toBe(code);
        }
        expect(refusalOf(() => createReminder(noteId, null))).toBe("invalid-input");
        expect(refusalOf(() => createReminder(noteId, [ "2027-03-16" ]))).toBe("invalid-input");
        expect(refusalOf(() => createReminder(42, { startDate: "2027-03-16" })))
            .toBe("invalid-input");
        expect(ownedLabels(noteId)).toEqual([]);

        // The fields that a query returns are ignored, so a returned reminder can be copied.
        expect(run(() => createReminder(noteId, { startDate: "2027-03-16", noteId: "other",
            definition: "reminder:other", occurrence: { date: "2027-03-16" } })).noteId)
            .toBe(noteId);
    });

    it("refuses a description that makes the value longer than a shorthand can hold", () => {
        const noteId = createNote();
        const fits = "x".repeat(1000 - "2027-03-16 | ".length);
        expect(run(() => createReminder(noteId, { startDate: "2027-03-16", description: fits }))
            .description).toBe(fits);
        expect(refusalOf(() => createReminder(noteId,
            { startDate: "2027-03-17", description: `${fits}x` }))).toBe("too-long");
    });

    it("refuses a built value that does not read back as its fields, before any write", () => {
        const noteId = createNote();
        const format = vi.spyOn(shorthand, "formatReminderShorthand");
        for (const value of [ "2027-03-16 anchorId=a1", "2027-03-16 askForReschedule",
            "2027-02-30" ]) {
            format.mockReturnValueOnce(value);
            expect(refusalOf(() => createReminder(noteId, { startDate: "2027-03-16" })), value)
                .toBe("internal");
        }
        expect(ownedLabels(noteId)).toEqual([]);
    });

    it("writes nothing for a reminder that the note has with the same value", () => {
        const noteId = createNote();
        const first = run(() => createReminder(noteId, { startDate: "2027-03-16" }));
        const label = becca.getNoteOrThrow(noteId).getOwnedLabels("reminder")[0];
        const before = tableState();
        vi.setSystemTime(WRITTEN + 60_000);

        expect(run(() => createReminder(noteId, { startDate: "2027-03-16" }))).toStrictEqual(first);
        expect(tableState()).toEqual(before);
        expect(becca.getAttributeOrThrow(label.attributeId).utcDateModified)
            .toBe(label.utcDateModified);
    });

    it("rewrites the label of the reminder with the same key, and adds one for another key", () => {
        const noteId = createNote([ [ "reminder", "2027-03-16 10:00 mystery=1 | First" ],
            [ "reminder", "2027-03-16 10:00 | Second" ] ]);
        const [ first, second ] = becca.getNoteOrThrow(noteId).getOwnedLabels("reminder");
        const [ definition ] = readNoteReminders(noteId, SETTINGS).reminders;
        run(() => writeState(noteId, stateOf(definition.key, "2027-03-16T10:00")));

        const rewritten = run(() => createReminder(noteId, { startDate: "2027-03-16",
            startTime: "10:00", endTime: "11:00", snoozeMinutes: 5, askForReschedule: true,
            trackOngoingProgress: true, description: "Changed" }));
        const value = "2027-03-16 10:00 -> 11:00 snooze=5m askForReschedule trackOngoingProgress"
            + " | Changed";
        expect(rewritten.definition).toBe(`reminder:${noteId}@${value}`);
        // The first label of the key gets the whole value, the word it had too; the second stays.
        expect(becca.getAttributeOrThrow(first.attributeId).value).toBe(value);
        expect(becca.getAttributeOrThrow(second.attributeId).value)
            .toBe("2027-03-16 10:00 | Second");
        expect(readState(noteId, definition.key)).not.toBeNull();

        // Another start, rule or lead time is another reminder.
        for (const fields of [ { startTime: "10:01" }, { recurrence: "RRULE:FREQ=DAILY" },
            { notifyBeforeStartMinutes: 1 } ]) {
            run(() => createReminder(noteId, { startDate: "2027-03-16", startTime: "10:00",
                ...fields }));
        }
        expect(ownedLabels(noteId).filter(([ name ]) => name === "reminder")
            .map(([ , labelValue ]) => labelValue)).toEqual([ value,
            "2027-03-16 10:00 | Second", "2027-03-16 10:01",
            "2027-03-16 10:00 RRULE:FREQ=DAILY", "2027-03-16 10:00 notifyBeforeStart=1m" ]);

        // A label with an anchor is another reminder, and is never rewritten.
        const anchored = createNote([ [ "reminder", "2027-03-16 anchorId=a1 | Anchored" ] ]);
        run(() => createReminder(anchored, { startDate: "2027-03-16", description: "Plain" }));
        expect(ownedLabels(anchored).map(([ , labelValue ]) => labelValue))
            .toEqual([ "2027-03-16 anchorId=a1 | Anchored", "2027-03-16 | Plain" ]);
    });

    it("refuses a note that takes no reminders, for its reason", () => {
        const archive = createNote([ [ "archived", "", true ] ]);
        const archived = createNote([ [ "archived", "" ] ]);
        const inArchive = createNote([], archive);
        const template = createNote([ [ "template", "" ] ]);
        const hidden = createNote([], "_hidden");
        const bookmarked = createNote();
        expect(run(() => getSql().transactional(() =>
            cloningService.cloneNoteToParentNote(bookmarked, "_lbBookmarks"))).success).toBe(true);
        const fields = { startDate: "2027-03-16" };
        try {
            expect(refusalOf(() => createReminder("unknownNote1", fields))).toBe("note-not-found");
            expect(refusalOf(() => createReminder(archived, fields))).toBe("note-archived");
            expect(refusalOf(() => createReminder(inArchive, fields))).toBe("note-archived");
            expect(refusalOf(() => createReminder(template, fields))).toBe("note-template");
            expect(refusalOf(() => createReminder(hidden, fields))).toBe("note-hidden");
            expect(refusalOf(() => createReminder(bookmarked, fields))).toBeNull();
        } finally {
            run(() => getSql().transactional(() => becca.getNoteOrThrow(hidden).deleteNote()));
        }
    });

    it("refuses a 51st shorthand label, counting the labels that define nothing", () => {
        const values = listDays(Date.UTC(2027, 0, 1), 49);
        for (const extra of [ "2027-02-30 | Unreadable", `${values[0]} | Same key` ]) {
            const noteId = createNote([ ...values, extra ].map((value) =>
                [ "reminder", value ] as const));
            expect(run(() => listReminders(noteId))).toHaveLength(49);
            expect(refusalOf(() => createReminder(noteId, { startDate: "2027-03-16" })))
                .toBe("reminder-limit");
            // A rewrite keeps the place of its label.
            expect(refusalOf(() => createReminder(noteId, { startDate: "2027-01-01",
                description: "Rewritten" }))).toBeNull();
        }
    });

    it("refuses a reminder that the calendar entry has, before the limit", () => {
        const entry = createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
            [ "startTime", "10:00" ] ]);
        const fields = { startDate: "2027-03-16", startTime: "10:00" };
        expect(refusalOf(() => createReminder(entry, fields))).toBe("already-defined");
        for (const value of listDays(Date.UTC(2027, 3, 1), 50)) {
            run(() => becca.getNoteOrThrow(entry).addLabel("reminder", value));
        }
        expect(refusalOf(() => createReminder(entry, { startDate: "2027-03-17" })))
            .toBe("reminder-limit");
        expect(refusalOf(() => createReminder(entry, fields))).toBe("already-defined");
    });

    it("refuses a label that moves a date of the calendar entry", () => {
        const entry = createNote([ [ "calendar:startDate", "reminder" ],
            [ "startDate", "2027-03-16" ] ]);
        expect(refusalOf(() => createReminder(entry, { startDate: "2027-04-01" })))
            .toBe("calendar-labels");
        expect(ownedLabels(entry).map(([ name ]) => name))
            .toEqual([ "calendar:startDate", "startDate" ]);
    });

    it("refuses a label that reaches another note, unless it writes nothing", () => {
        for (const relation of [ "inherit", "template" ]) {
            const a = createNote([ [ "reminder", "2027-05-01" ] ]);
            const b = createNote([ [ "calendar:startDate", "reminder" ],
                [ "startDate", "2027-03-16" ] ]);
            addRelation(b, relation, a);
            const datesOfB = readStartDate(b);
            expect(refusalOf(() => createReminder(a, { startDate: "2027-06-01" })))
                .toBe("shared-labels");
            expect(readStartDate(b)).toBe(datesOfB);
            expect(refusalOf(() => createReminder(a, { startDate: "2027-05-01" }))).toBeNull();
        }

        // An inheritable label reaches the children of its note.
        const parent = createNote([ [ "reminder", "2027-03-16 | First", true ] ]);
        createNote([], parent);
        expect(refusalOf(() => createReminder(parent,
            { startDate: "2027-03-16", description: "Second" }))).toBe("shared-labels");
    });
});

describe("the reminder object", () => {
    it("keeps the end as the labels write it, and copies to the same schedule", () => {
        // A shorthand value and the same dates as calendar labels, with the fields they give.
        const cases: [ string, Partial<ReminderInfo> ][] = [
            [ "2027-03-16", {} ],
            [ "2027-03-16 -> 2027-03-16", { endDate: "2027-03-16" } ],
            [ "2027-03-16 14:30 -> 2027-03-16", { startTime: "14:30", endDate: "2027-03-16" } ],
            [ "2027-03-16 14:30 -> 2027-03-17 00:00",
                { startTime: "14:30", endDate: "2027-03-17", endTime: "00:00" } ],
            [ "2027-03-16 22:00 -> 02:00", { startTime: "22:00", endTime: "02:00" } ],
            [ "2027-03-16 14:30 -> 2027-03-15 16:00",
                { startTime: "14:30", endDate: "2027-03-15", endTime: "16:00" } ]
        ];
        for (const [ value, end ] of cases) {
            const shorthand = createNote([ [ "reminder", value ] ]);
            const entry = createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
                ...Object.entries(end) as [ string, string ][] ]);
            for (const noteId of [ shorthand, entry ]) {
                const [ reminder ] = run(() => listReminders(noteId));
                expect(reminder, value).toStrictEqual({ noteId,
                    definition: reminder.definition, notifyBefore: "start",
                    startDate: "2027-03-16", ...end });
                const copy = run(() => createReminder(createNote(), reminder));
                expect(copy, value).toStrictEqual({ ...reminder, noteId: copy.noteId,
                    definition: copy.definition });
                expect(scheduleOf(copy.noteId), value).toEqual(scheduleOf(noteId));
            }
        }

        // A time with one digit in its hour comes back with two.
        const shortTimes = [ createNote([ [ "reminder", "2027-03-16 9:05 -> 9:30" ] ]),
            createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
                [ "startTime", "9:05" ], [ "endTime", "9:30" ] ]) ];
        for (const noteId of shortTimes) {
            expect(run(() => listReminders(noteId))[0])
                .toMatchObject({ startTime: "09:05", endTime: "09:30" });
        }
    });

    it("trims a description, refuses a copy that cannot fit, and reads hours as minutes", () => {
        const entry = createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
            [ "reminder:description", "  Call  " ] ]);
        expect(run(() => listReminders(entry))[0].description).toBe("Call");
        const long = createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
            [ "reminder:description", "x".repeat(1000) ] ]);
        const target = createNote();
        expect(refusalOf(() => createReminder(target, run(() => listReminders(long))[0])))
            .toBe("too-long");

        const hours = createNote([ [ "reminder", "2027-03-16 notifyBeforeStart=24h snooze=24h" ] ]);
        const [ read ] = run(() => listReminders(hours));
        expect(read).toMatchObject({ notifyBeforeStartMinutes: 1440, snoozeMinutes: 1440 });
        expect(run(() => createReminder(target, read)).definition)
            .toBe(`reminder:${target}@2027-03-16 notifyBeforeStart=1d snooze=1d`);
        // A snooze is no part of the key, so the copy on the same note rewrites the label.
        const sameNote = createNote([ [ "reminder", "2027-03-16 snooze=24h" ] ]);
        run(() => createReminder(sameNote, run(() => listReminders(sameNote))[0]));
        expect(ownedLabels(sameNote)).toEqual([ [ "reminder", "2027-03-16 snooze=1d", false ] ]);
    });
});

describe("listReminders", () => {
    it("lists the longhand per lead time, then the first label of each key", () => {
        const noteId = createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
            [ "reminder:notifyBeforeStart", "1h" ], [ "reminder:notifyBeforeStart", "1d" ],
            [ "reminder", "2027-03-20 | First" ], [ "reminder", "2027-03-20 | Second" ] ]);
        expect(run(() => listReminders(noteId)).map(({ definition, notifyBeforeStartMinutes }) =>
            [ definition, notifyBeforeStartMinutes ])).toEqual([
            [ `reminder:${noteId}`, 60 ], [ `reminder:${noteId}`, 1440 ],
            [ `reminder:${noteId}@2027-03-20 | First`, undefined ]
        ]);
        expect(run(() => listReminders("unknownNote1"))).toEqual([]);
        expect(run(() => listReminders(createNote([ [ "reminder", "2027-03-16" ],
            [ "archived", "" ] ])))).toEqual([]);
        expect(refusalOf(() => listReminders(undefined))).toBe("invalid-input");
    });

    it("gives two equal objects for lead times of one length, which one removal removes", () => {
        const entry = createNote([ [ "reminder", "" ], [ "startDate", "2027-01-01" ],
            [ "recurrence", "RRULE:FREQ=DAILY" ], [ "reminder:notifyBeforeStart", "1d" ],
            [ "reminder:notifyBeforeStart", "24h" ] ]);
        const [ first, second ] = run(() => listReminders(entry));
        expect(first).toStrictEqual(second);
        expect(first).toMatchObject({ definition: `reminder:${entry}`,
            notifyBeforeStartMinutes: 1440 });

        const [ dismissed ] = readNoteReminders(entry, SETTINGS).reminders;
        run(() => writeState(entry, stateOf(dismissed.key, "2027-01-04")));
        expect(run(() => findReminders("2027-01-04 -> 2027-01-10"))
            .filter(({ noteId }) => noteId === entry)
            .map(({ occurrence }) => occurrence?.date).sort())
            .toEqual([ "2027-01-04", "2027-01-05" ]);

        expect(run(() => removeReminder(first.definition))).toBe(true);
        expect(run(() => listReminders(entry))).toEqual([]);
    });
});

describe("removeReminder", () => {
    it("deletes the labels that the note owns with the value of a shorthand", () => {
        const noteId = createNote([ [ "reminder", "2027-03-16 | Test" ], [ "startDate", "x" ],
            [ "reminder", "2027-03-16 | Test" ], [ "reminder", "2027-03-16  | Test" ] ]);
        const definition = `reminder:${noteId}@2027-03-16 | Test`;
        expect(run(() => removeReminder(`reminder:${noteId}@2027-03-16 |  Test`))).toBe(false);
        expect(run(() => removeReminder(definition))).toBe(true);
        expect(ownedLabels(noteId)).toEqual([ [ "startDate", "x", false ],
            [ "reminder", "2027-03-16  | Test", false ] ]);
        expect(run(() => removeReminder(definition))).toBe(false);
        expect(run(() => removeReminder("reminder:unknownNote1@2027-03-16"))).toBe(false);
        expect(run(() => removeReminder("reminder:unknownNote1"))).toBe(false);
        for (const text of [ "2027-03-16", `reminder:${noteId}@off`, "reminder:", 7 ]) {
            expect(refusalOf(() => removeReminder(text)), String(text)).toBe("invalid-input");
        }
    });

    it("deletes the longhand labels that the note owns and passes on to no note", () => {
        const noteId = createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
            [ "startTime", "10:00" ], [ "reminder:notifyBeforeStart", "1h" ],
            [ "reminder:notifyBeforeStart", "1d" ], [ "reminder:snooze", "5m" ],
            [ "reminder:askForReschedule", "" ], [ "reminder:trackOngoingProgress", "" ],
            [ "reminder:description", "Entry" ], [ "notificationGroup", "Work" ],
            [ "reminder", "2027-04-01 | Own" ], [ "calendar:title", "reminder:description" ] ]);
        const [ definition ] = readNoteReminders(noteId, SETTINGS).reminders;
        run(() => writeState(noteId, stateOf(definition.key, "2027-03-16T10:00")));

        expect(run(() => removeReminder(`reminder:${noteId}`))).toBe(true);
        expect(ownedLabels(noteId).filter(([ name ]) => name !== "reminder:state")).toEqual([
            [ "startDate", "2027-03-16", false ], [ "startTime", "10:00", false ],
            [ "notificationGroup", "Work", false ], [ "reminder", "2027-04-01 | Own", false ],
            [ "calendar:title", "reminder:description", false ]
        ]);
        expect(readState(noteId, definition.key)).not.toBeNull();
        expect(run(() => listReminders(noteId)).map(({ definition: text }) => text))
            .toEqual([ `reminder:${noteId}@2027-04-01 | Own` ]);
        expect(run(() => removeReminder(`reminder:${noteId}`))).toBe(false);
    });

    it("keeps a longhand whose reminder labels changed since the client saw them", () => {
        const noteId = createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
            [ "reminder:notifyBeforeStart", "1h" ], [ "color", "red" ] ]);
        const definition = `reminder:${noteId}`;
        const seen = readSeenLabels(noteId);
        expect(seen.map(({ name }) => name)).toEqual([ "reminder", "reminder:notifyBeforeStart" ]);
        run(() => becca.getNoteOrThrow(noteId).setLabel("reminder:notifyBeforeStart", "1d"));

        expect(run(() => removeReminder(definition, true, seen))).toBe(false);
        expect(ownedLabels(noteId)).toContainEqual([ "reminder:notifyBeforeStart", "1d", false ]);
        for (const labels of [ {}, [ { ...seen[0], isInheritable: "no" } ], [ null ] ]) {
            expect(refusalOf(() => removeReminder(definition, true, labels)),
                JSON.stringify(labels)).toBe("invalid-input");
        }
        const current = readSeenLabels(noteId);
        run(() => becca.getNoteOrThrow(noteId).setLabel("color", "blue"));
        expect(run(() => removeReminder(definition, true, current))).toBe(true);
        expect(ownedLabels(noteId)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "color", "blue", false ] ]);
    });

    it("switches off a longhand that the flag of another note or an inheritable one gives", () => {
        const calendar = createNote([ [ "reminder", "", true ], [ "startDate", "2027-01-01" ] ]);
        const entry = createNote([ [ "startDate", "2027-03-16" ],
            [ "reminder", "2027-04-01 | Own" ] ], calendar);
        const other = createNote([ [ "startDate", "2027-03-17" ] ], calendar);

        expect(run(() => removeReminder(`reminder:${entry}`))).toBe(true);
        expect(ownedLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "reminder", "2027-04-01 | Own", false ], [ "reminder", "off", false ] ]);
        expect(ownedLabels(calendar)).toEqual([ [ "reminder", "", true ],
            [ "startDate", "2027-01-01", false ] ]);
        expect(run(() => listReminders(entry)).map(({ definition }) => definition))
            .toEqual([ `reminder:${entry}@2027-04-01 | Own` ]);
        expect(run(() => listReminders(other))).toHaveLength(1);
        // A later create on the note works.
        expect(refusalOf(() => createReminder(entry, { startDate: "2027-05-01" }))).toBeNull();

        // An inheritable flag of the note itself stays, and its children keep their reminders.
        const parent = createNote([ [ "reminder", "", true ], [ "startDate", "2027-03-16" ] ]);
        expect(run(() => removeReminder(`reminder:${parent}`))).toBe(true);
        expect(ownedLabels(parent)).toEqual([ [ "reminder", "", true ],
            [ "startDate", "2027-03-16", false ], [ "reminder", "off", false ] ]);
    });

    it("switches off a longhand whose flag stays under an inherited snooze at fault", () => {
        const calendar = createNote([ [ "reminder", "", true ],
            [ "reminder:snooze", "soon", true ] ]);
        const entry = createNote([ [ "startDate", "2027-03-16" ], [ "reminder:snooze", "10m" ] ],
            calendar);
        expect(run(() => listReminders(entry))).toHaveLength(1);

        expect(run(() => removeReminder(`reminder:${entry}`))).toBe(true);
        expect(ownedLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "reminder", "off", false ] ]);
        run(() => {
            const snooze = becca.getNoteOrThrow(calendar).getOwnedLabels("reminder:snooze")[0];
            snooze.value = "5m";
            snooze.save();
        });
        expect(run(() => listReminders(entry))).toEqual([]);
    });

    it("refuses a longhand of a note whose labels another note takes", () => {
        for (const relation of [ "inherit", "template" ]) {
            for (const own of [ [], [ [ "reminder", "" ] ],
                [ [ "reminder:notifyBeforeStart", "1h" ] ] ] as LabelSpec[][]) {
                const calendar = createNote([ [ "reminder", "", true ] ]);
                const a = createNote([ [ "startDate", "2027-03-16" ], ...own ], calendar);
                const b = createNote([ [ "startDate", "2027-03-20" ] ]);
                addRelation(b, relation, a);
                const labelsOfA = ownedLabels(a);
                expect(refusalOf(() => removeReminder(`reminder:${a}`))).toBe("shared-labels");
                expect(ownedLabels(a)).toEqual(labelsOfA);
                expect(run(() => listReminders(b))).toHaveLength(1);
            }
        }
    });

    it("refuses a shorthand whose label reaches another note", () => {
        for (const relation of [ "inherit", "template" ]) {
            const a = createNote([ [ "reminder", "2027-03-16" ] ]);
            const b = createNote([ [ "calendar:startDate", "reminder" ] ]);
            addRelation(b, relation, a);
            expect(refusalOf(() => removeReminder(`reminder:${a}@2027-03-16`)))
                .toBe("shared-labels");
            expect(readStartDate(b)).toBe("2027-03-16");
        }
        const parent = createNote([ [ "reminder", "2027-03-16", true ] ]);
        createNote([], parent);
        expect(refusalOf(() => removeReminder(`reminder:${parent}@2027-03-16`)))
            .toBe("shared-labels");
        // A label that is not inheritable reaches no child.
        const owner = createNote([ [ "reminder", "2027-03-16" ] ]);
        createNote([], owner);
        expect(run(() => removeReminder(`reminder:${owner}@2027-03-16`))).toBe(true);
    });

    it("refuses a removal that moves a date of the calendar entry", () => {
        const longhand = createNote([ [ "calendar:startDate", "reminder:description" ],
            [ "reminder:description", "2027-03-16" ], [ "reminder", "" ] ]);
        expect(refusalOf(() => removeReminder(`reminder:${longhand}`))).toBe("calendar-labels");
        expect(readStartDate(longhand)).toBe("2027-03-16");

        const shorthand = createNote([ [ "calendar:startDate", "reminder" ],
            [ "reminder", "2027-03-16" ] ]);
        expect(refusalOf(() => removeReminder(`reminder:${shorthand}@2027-03-16`)))
            .toBe("calendar-labels");
        expect(readStartDate(shorthand)).toBe("2027-03-16");
    });

    it("returns false for a note without a longhand reminder, and writes nothing", () => {
        const entry: LabelSpec[] = [ [ "reminder", "" ], [ "startDate", "2027-03-16" ] ];
        const cases: LabelSpec[][] = [ [], [ [ "reminder", "" ] ], [ [ "reminder", "2027-03-16" ] ],
            [ ...entry, [ "reminder", "off" ] ], [ ...entry, [ "archived", "" ] ] ];
        const noteIds = cases.map((labels) => createNote(labels));
        const hidden = createNote(entry, "_hidden");
        try {
            for (const noteId of [ ...noteIds, hidden ]) {
                const before = tableState();
                expect(run(() => removeReminder(`reminder:${noteId}`)), noteId).toBe(false);
                expect(tableState()).toEqual(before);
            }
        } finally {
            run(() => getSql().transactional(() => becca.getNoteOrThrow(hidden).deleteNote()));
        }
    });

    it("refuses a shorthand of a note whose labels the walk cannot read", () => {
        // A ring of templates past the limit of a group, which the note takes from.
        const ring = Array.from({ length: 51 }, () => createNote());
        for (const [ index, noteId ] of ring.entries()) {
            addRelation(noteId, "template", ring[(index + 1) % ring.length]);
        }
        const noteId = createNote([ [ "reminder", "2027-03-16" ] ]);
        addRelation(noteId, "template", ring[0]);
        expect(refusalOf(() => removeReminder(`reminder:${noteId}@2027-03-16`)))
            .toBe("note-unreadable");
    });

    describe("with isUnscheduledIncluded", () => {
        const entry: LabelSpec[] = [ [ "reminder", "" ], [ "startDate", "2027-03-16" ] ];

        it("removes any longhand that the reminders dialog lists, which a script leaves", () => {
            const cases: [ LabelSpec[], LabelSpec[] ][] = [
                [ [ ...entry, [ "reminder:notifyBeforeStart", "off" ] ],
                    [ [ "startDate", "2027-03-16", false ] ] ],
                [ [ ...entry, [ "archived", "" ] ],
                    [ [ "startDate", "2027-03-16", false ], [ "archived", "", false ] ] ],
                [ [ ...entry, [ "template", "" ] ],
                    [ [ "startDate", "2027-03-16", false ], [ "template", "", false ] ] ],
                [ [ ...entry, [ "recurrence", "RRULE:FREQ=MONTHLY;BYSETPOS=1" ],
                    [ "notificationGroup", "Work" ] ],
                [ [ "startDate", "2027-03-16", false ],
                    [ "recurrence", "RRULE:FREQ=MONTHLY;BYSETPOS=1", false ],
                    [ "notificationGroup", "Work", false ] ] ],
                [ [ [ "reminder", "" ], [ "startDate", "2027-02-30" ], [ "startTime", "10:00" ] ],
                    [ [ "startDate", "2027-02-30", false ], [ "startTime", "10:00", false ] ] ]
            ];
            const hidden = createNote(entry, "_hidden");
            try {
                const all: [ string, LabelSpec[] ][] = [
                    ...cases.map(([ labels, after ]): [ string, LabelSpec[] ] =>
                        [ createNote(labels), after ]),
                    [ hidden, [ [ "startDate", "2027-03-16", false ] ] ]
                ];
                for (const [ noteId, after ] of all) {
                    const before = tableState();
                    expect(run(() => removeReminder(`reminder:${noteId}`)), noteId).toBe(false);
                    expect(tableState()).toEqual(before);
                    expect(run(() => removeReminder(`reminder:${noteId}`, true)), noteId)
                        .toBe(true);
                    expect(userLabels(noteId), noteId).toEqual(after);
                }
            } finally {
                run(() => getSql().transactional(() => becca.getNoteOrThrow(hidden).deleteNote()));
            }
        });

        it("returns false for a note that the dialog lists no longhand of", () => {
            const cases: LabelSpec[][] = [
                [ [ "startDate", "2027-03-16" ], [ "reminder:notifyBeforeStart", "1h" ] ],
                [ ...entry, [ "reminder", "off" ] ],
                [ [ "reminder", "" ] ],
                [ [ "reminder", "" ], [ "startDate", "" ] ]
            ];
            for (const noteId of cases.map((labels) => createNote(labels))) {
                const before = tableState();
                expect(run(() => removeReminder(`reminder:${noteId}`, true)), noteId).toBe(false);
                expect(tableState()).toEqual(before);
            }
            expect(run(() => removeReminder("reminder:unknownNote1", true))).toBe(false);
        });

        it("refuses a note that the walk cannot read, an option that is no boolean, and a longhand "
            + "that is off but shares its labels or moves a date", () => {
            const ring = Array.from({ length: 51 }, () => createNote());
            for (const [ index, noteId ] of ring.entries()) {
                addRelation(noteId, "template", ring[(index + 1) % ring.length]);
            }
            const unreadable = createNote(entry);
            addRelation(unreadable, "template", ring[0]);
            expect(run(() => removeReminder(`reminder:${unreadable}`))).toBe(false);
            expect(refusalOf(() => removeReminder(`reminder:${unreadable}`, true)))
                .toBe("note-unreadable");

            const off: LabelSpec = [ "reminder:notifyBeforeStart", "off" ];
            const noteId = createNote([ ...entry, off ]);
            for (const option of [ "yes", 1, null ]) {
                expect(refusalOf(() => removeReminder(`reminder:${noteId}`, option)),
                    String(option)).toBe("invalid-input");
            }

            const alias = createNote([ [ "calendar:startDate", "reminder:description" ],
                [ "reminder:description", "2027-03-16" ], [ "reminder", "" ], off ]);
            expect(refusalOf(() => removeReminder(`reminder:${alias}`, true)))
                .toBe("calendar-labels");
            expect(readStartDate(alias)).toBe("2027-03-16");

            for (const relation of [ "inherit", "template" ]) {
                const shared = createNote([ ...entry, off ]);
                addRelation(createNote([ [ "startDate", "2027-03-20" ] ]), relation, shared);
                expect(refusalOf(() => removeReminder(`reminder:${shared}`, true)), relation)
                    .toBe("shared-labels");
            }
        });
    });

    it("lets a script clear a note by listing it again after each removal", () => {
        const twice = createNote([ [ "reminder", "2027-03-16 | First" ],
            [ "reminder", "2027-03-16 | Second" ] ]);
        const entry = createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
            [ "reminder", "2027-03-16 | Shadowed" ] ]);
        for (const [ noteId, after ] of [ [ twice, "2027-03-16 | Second" ],
            [ entry, "2027-03-16 | Shadowed" ] ]) {
            expect(run(() => listReminders(noteId))).toHaveLength(1);
            let reminders = run(() => listReminders(noteId));
            const seen: string[] = [];
            while (reminders.length > 0) {
                if (!run(() => removeReminder(reminders[0].definition))) {
                    break;
                }
                reminders = run(() => listReminders(noteId));
                seen.push(...reminders.map(({ definition }) => definition));
            }
            expect(seen).toEqual([ `reminder:${noteId}@${after}` ]);
            run(() => createReminder(noteId, { startDate: "2027-06-30", description: "New" }));
            expect(run(() => listReminders(noteId)).map(({ description }) => description))
                .toEqual([ "New" ]);
        }
    });
});

describe("a write that fails", () => {
    it("leaves the tables and Becca as before a removal, with or without a transaction", () => {
        for (const isInTransaction of [ false, true ]) {
            const noteId = createNote([ [ "reminder", "2027-03-16" ],
                [ "reminder", "2027-03-16" ] ]);
            const definition = `reminder:${noteId}@2027-03-16`;
            const before = tableState();
            failOnCall(BAttribute.prototype, "markAsDeleted", 2);

            let kept: number[] = [];
            const call = () => expect(() => removeReminder(definition)).toThrow("injected");
            if (isInTransaction) {
                const { written, after } = run(() => getSql().transactional(() => {
                    const first = becca.getNoteOrThrow(containerId).addLabel("before", "1");
                    call();
                    const second = becca.getNoteOrThrow(containerId).addLabel("after", "1");
                    kept = [ ...(getContext().get("entityChangeIds") ?? []) ];
                    return { written: [ first.attributeId, second.attributeId ],
                        after: run(() => listReminders(noteId)) };
                }));
                expect(after).toHaveLength(1);
                expect(kept).toEqual(changeIdsOf(written));
            } else {
                run(call);
                expect(tableState()).toEqual(before);
            }
            expect(ownedLabels(noteId)).toHaveLength(2);
            expect(run(() => listReminders(noteId))).toHaveLength(1);
            vi.restoreAllMocks();
            expect(run(() => removeReminder(definition))).toBe(true);
            expect(ownedLabels(noteId)).toEqual([]);
        }
    });

    it("leaves a longhand as before when its opt-out fails, and a create out of Becca", () => {
        const calendar = createNote([ [ "reminder", "", true ] ]);
        const entry = createNote([ [ "startDate", "2027-03-16" ],
            [ "reminder:notifyBeforeStart", "1h" ] ], calendar);
        const before = tableState();
        failOnCall(BAttribute.prototype, "save", 1);
        run(() => expect(() => removeReminder(`reminder:${entry}`)).toThrow("injected"));
        vi.restoreAllMocks();
        expect(tableState()).toEqual(before);
        expect(ownedLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "reminder:notifyBeforeStart", "1h", false ] ]);

        const noteId = createNote();
        const upsert = getSql().upsert.bind(getSql());
        vi.spyOn(getSql(), "upsert").mockImplementation((table, key, row) => {
            if (table === "attributes") {
                throw new Error("injected");
            }
            return upsert(table, key, row);
        });
        run(() => expect(() => createReminder(noteId, { startDate: "2027-03-16" }))
            .toThrow("injected"));
        vi.restoreAllMocks();
        expect(becca.getNoteOrThrow(noteId).getOwnedLabels("reminder")).toEqual([]);
        expect(run(() => listReminders(noteId))).toEqual([]);
    });
});

describe("findReminders", () => {
    it("orders by a property that the database gives, such as the size of the content", () => {
        const small = createNote([ [ "reminder", "2027-03-16" ] ]);
        const large = createNote([ [ "reminder", "2027-03-16" ] ]);
        run(() => becca.getNoteOrThrow(large).setContent("x".repeat(1000)));
        const ordered = run(() => findReminders("2027-03-16",
            { orderBy: "contentSize", orderDirection: "desc" }));
        expect(ordered.map(({ noteId }) => noteId)
            .filter((noteId) => noteId === small || noteId === large)).toEqual([ large, small ]);
    });
});

describe("a read-only database", () => {
    it("refuses every write, also one that writes nothing, and serves the reads", () => {
        const noteId = createNote([ [ "reminder", "2027-03-16" ] ]);
        config.General.readOnly = true;
        expect(refusalOf(() => createReminder(noteId, { startDate: "2027-03-16" })))
            .toBe("read-only");
        expect(refusalOf(() => createReminder(noteId, { startDate: "x" }))).toBe("read-only");
        expect(refusalOf(() => removeReminder(`reminder:${noteId}@2027-03-16`)))
            .toBe("read-only");
        expect(refusalOf(() => removeReminder("not a definition"))).toBe("read-only");
        expect(run(() => listReminders(noteId))).toHaveLength(1);
        expect(run(() => findReminders("2027-03-16")).map((reminder) => reminder.noteId))
            .toContain(noteId);
    });
});

describe("createEventReminder", () => {
    it("adds the flag and the lead time to an entry without a reminder", () => {
        const entry = createNote([ [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ] ]);
        const { info, definition } = run(() => createEventReminder(entry,
            { minutes: 60 }));
        expect(ownedLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "startTime", "10:00", false ], [ "reminder", "", false ],
            [ "reminder:notifyBeforeStart", "60m", false ] ]);
        expect(info).toStrictEqual({ noteId: entry, definition: `reminder:${entry}`, notifyBefore: "start",
            startDate: "2027-03-16", startTime: "10:00", notifyBeforeStartMinutes: 60 });
        expect(definition.shorthandAttributeId).toBeNull();
        expect(run(() => listReminders(entry))).toStrictEqual([ info ]);
    });

    it("adds the flag alone at the start, and writes nothing the second time", () => {
        const entry = createNote([ [ "startDate", "2027-03-16" ] ]);
        const { info } = run(() => createEventReminder(entry, {}));
        expect(ownedLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "reminder", "", false ] ]);
        expect(info).toStrictEqual({ noteId: entry, definition: `reminder:${entry}`, notifyBefore: "start",
            startDate: "2027-03-16" });

        const before = tableState();
        expect(run(() => createEventReminder(entry, { minutes: 0 })).info)
            .toStrictEqual(info);
        expect(tableState()).toEqual(before);
    });

    it("keeps the reminder at the start with on, under its key and with its state", () => {
        const entry = createNote([ [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ],
            [ "reminder", "" ] ]);
        const [ start ] = readNoteReminders(entry, SETTINGS).reminders;
        run(() => writeState(entry, stateOf(start.key, "2027-03-16T10:00")));

        run(() => createEventReminder(entry, { minutes: 60 }));
        expect(userLabels(entry).slice(3)).toEqual([ [ "reminder:notifyBeforeStart", "on", false ],
            [ "reminder:notifyBeforeStart", "60m", false ] ]);
        expect(leadsOf(entry)).toEqual([ "0m", "60m" ]);
        expect(readNoteReminders(entry, SETTINGS).reminders[0].key).toBe(start.key);
        expect(readState(entry, start.key)).not.toBeNull();
    });

    it("adds the lead time alone under a calendar that passes on the flag and a lead time", () => {
        const calendar = createNote([ [ "reminder", "", true ],
            [ "reminder:notifyBeforeStart", "1d", true ] ]);
        const entry = createNote([ [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ] ],
            calendar);
        const calendarLabels = ownedLabels(calendar);

        run(() => createEventReminder(entry, { minutes: 60 }));
        expect(ownedLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "startTime", "10:00", false ], [ "reminder:notifyBeforeStart", "60m", false ] ]);
        expect(leadsOf(entry)).toEqual([ "60m", "1d" ]);
        expect(ownedLabels(calendar)).toEqual(calendarLabels);

        // A lead time that the entry has already, inherited, is written again by no call.
        const before = tableState();
        expect(run(() => createEventReminder(entry, { minutes: 1440 })).info)
            .toMatchObject({ notifyBeforeStartMinutes: 1440 });
        expect(tableState()).toEqual(before);

        // The start needs `on`, since lead times reach the entry.
        run(() => createEventReminder(entry, {}));
        expect(userLabels(entry).at(-1)).toEqual([ "reminder:notifyBeforeStart", "on", false ]);
        expect(leadsOf(entry)).toEqual([ "60m", "0m", "1d" ]);
    });

    it("adds 1d beside 24h, which the service raises an hour apart after a change", () => {
        const entry = createNote([ [ "startDate", "2026-03-29" ], [ "startTime", "10:00" ],
            [ "reminder", "" ], [ "reminder:notifyBeforeStart", "24h" ] ]);
        const { info, definition } = run(() => createEventReminder(entry,
            { minutes: 1440 }));
        expect(info.notifyBeforeStartMinutes).toBe(1440);
        expect(definition.schedule.leadTime).toEqual({ days: 1, minutes: 0 });
        expect(userLabels(entry).at(-1)).toEqual([ "reminder:notifyBeforeStart", "1d", false ]);
        expect(leadsOf(entry)).toEqual([ "1440m", "1d" ]);
        expect(new Set(readNoteReminders(entry, SETTINGS).reminders.map(({ key }) => key)).size)
            .toBe(2);
        // 10:00 on 28 March is 08:00 UTC, before the clock moves forward on 29 March.
        expect(dueTimesOf(entry, Date.UTC(2026, 2, 1))).toEqual([ "2026-03-28T07:00:00.000Z",
            "2026-03-28T08:00:00.000Z" ]);

        const before = tableState();
        expect(run(() => createEventReminder(entry, { minutes: 1440 }))
            .definition.schedule.leadTime).toEqual({ days: 1, minutes: 0 });
        expect(tableState()).toEqual(before);
    });

    it("deletes the entry's own opt-out, and refuses one that reaches it from another note", () => {
        const entry = createNote([ [ "startDate", "2027-03-16" ], [ "reminder", "off" ] ]);
        run(() => createEventReminder(entry, { minutes: 60 }));
        expect(userLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "reminder", "", false ], [ "reminder:notifyBeforeStart", "60m", false ] ]);
        expect(leadsOf(entry)).toEqual([ "60m" ]);

        const calendar = createNote([ [ "reminder", "off", true ] ]);
        const child = createNote([ [ "startDate", "2027-03-16" ] ], calendar);
        expect(refusalOf(() => createEventReminder(child, { minutes: 60 })))
            .toBe("reminder-off");

        const parent = createNote([ [ "startDate", "2027-03-16" ], [ "reminder", "off", true ] ]);
        createNote([], parent);
        expect(refusalOf(() => createEventReminder(parent, { minutes: 60 })))
            .toBe("shared-labels");
    });

    it("turns on what an opt-out hid only with alsoTurnOn, which names those lead times", () => {
        const calendar = createNote([ [ "reminder", "", true ],
            [ "reminder:notifyBeforeStart", "1d", true ] ]);
        const labels: LabelSpec[] = [ [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ],
            [ "reminder", "off" ] ];
        const entry = createNote(labels, calendar);
        const call = (alsoTurnOn?: unknown) => () =>
            createEventReminder(entry, { minutes: 60, alsoTurnOn });
        expect(errorOf(call())).toMatchObject({ code: "other-reminders-off",
            turnedOn: [ { notifyBefore: "start", days: 1, minutes: 0 } ] });
        for (const alsoTurnOn of [ [ { notifyBefore: "start", days: 0, minutes: 60 } ],
            [ { notifyBefore: "start", days: 0, minutes: 1440 } ], [ { notifyBefore: "end", days: 1, minutes: 0 } ],
            [ { notifyBefore: "start", days: 1, minutes: 0 }, { notifyBefore: "start", days: 1, minutes: 0 } ] ]) {
            expect(refusalOf(call(alsoTurnOn))).toBe("other-reminders-off");
        }
        expect(refusalOf(call([ { notifyBefore: "start", days: 1, minutes: 0 } ]))).toBeNull();
        expect(userLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "startTime", "10:00", false ], [ "reminder:notifyBeforeStart", "60m", false ] ]);
        expect(leadsOf(entry)).toEqual([ "60m", "1d" ]);

        // The reminder that comes back is the one asked for.
        const dayBefore = createNote(labels, calendar);
        expect(refusalOf(() => createEventReminder(dayBefore, { minutes: 1440 })))
            .toBeNull();
        expect(userLabels(dayBefore)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "startTime", "10:00", false ] ]);
        expect(leadsOf(dayBefore)).toEqual([ "1d" ]);

        // A lead time that waited for the flag comes on with it.
        const waiting = createNote([ [ "startDate", "2027-03-16" ],
            [ "reminder:notifyBeforeStart", "2h" ] ]);
        expect(errorOf(() => createEventReminder(waiting, { minutes: 60 })))
            .toMatchObject({ code: "other-reminders-off",
                turnedOn: [ { notifyBefore: "start", days: 0, minutes: 120 } ] });
    });

    it("names a day and 24 hours apart, and refuses a lead time that changed since", () => {
        const calendar = createNote([ [ "reminder", "", true ],
            [ "reminder:notifyBeforeStart", "1d", true ],
            [ "reminder:notifyBeforeStart", "24h", true ] ]);
        const labels: LabelSpec[] = [ [ "startDate", "2026-03-29" ], [ "startTime", "10:00" ],
            [ "reminder", "off" ] ];
        const entry = createNote(labels, calendar);
        const both = [ { notifyBefore: "start", days: 1, minutes: 0 },
            { notifyBefore: "start", days: 0, minutes: 1440 } ];
        expect(errorOf(() => createEventReminder(entry, { minutes: 60 })))
            .toMatchObject({ code: "other-reminders-off", turnedOn: both });
        run(() => createEventReminder(entry,
            { minutes: 60, alsoTurnOn: [ ...both ].reverse() }));
        expect(leadsOf(entry)).toEqual([ "60m", "1d", "1440m" ]);
        expect(dueTimesOf(entry, Date.UTC(2026, 2, 1))).toEqual([ "2026-03-29T06:00:00.000Z",
            "2026-03-28T08:00:00.000Z", "2026-03-28T07:00:00.000Z" ]);

        const dayCalendar = createNote([ [ "reminder", "", true ],
            [ "reminder:notifyBeforeStart", "1d", true ] ]);
        const other = createNote(labels, dayCalendar);
        const call = () => createEventReminder(other,
            { minutes: 60, alsoTurnOn: [ { notifyBefore: "start", days: 1, minutes: 0 } ] });
        expect(errorOf(() => createEventReminder(other, { minutes: 60 })))
            .toMatchObject({ turnedOn: [ { notifyBefore: "start", days: 1, minutes: 0 } ] });
        setLabelValue(dayCalendar, "reminder:notifyBeforeStart", "24h");
        expect(errorOf(call)).toMatchObject({ code: "other-reminders-off",
            turnedOn: [ { notifyBefore: "start", days: 0, minutes: 1440 } ] });
    });

    it("needs a start date, which a renamed label can give", () => {
        const plain = createNote();
        expect(refusalOf(() => createEventReminder(plain, {}))).toBe("no-start-date");
        const entry = createNote([ [ "calendar:startDate", "due" ], [ "due", "2027-03-16" ] ]);
        expect(run(() => createEventReminder(entry, {})).info).toStrictEqual({ noteId: entry, notifyBefore: "start",
            definition: `reminder:${entry}`, startDate: "2027-03-16" });
    });

    it("refuses an entry whose labels another note takes, and leaves that note's reminders", () => {
        for (const relation of [ "inherit", "template" ]) {
            const entry = createNote([ [ "startDate", "2027-03-16" ], [ "reminder", "" ] ]);
            const taker = createNote();
            addRelation(taker, relation, entry);
            const remindersOfTaker = run(() => listReminders(taker));
            expect(remindersOfTaker).toHaveLength(1);
            expect(refusalOf(() => createEventReminder(entry, { minutes: 60 })))
                .toBe("shared-labels");
            expect(run(() => listReminders(taker))).toStrictEqual(remindersOfTaker);
        }
    });

    it("refuses a write that moves the entry's date", () => {
        const entry = createNote([ [ "calendar:startDate", "reminder" ], [ "reminder", "off" ],
            [ "startDate", "2027-03-16" ] ]);
        const labels = ownedLabels(entry);
        expect(refusalOf(() => createEventReminder(entry, { minutes: 60 })))
            .toBe("calendar-labels");
        expect(ownedLabels(entry)).toEqual(labels);
    });

    it("refuses an entry whose rule or labels define no reminder", () => {
        const hourly = createNote([ [ "startDate", "2027-03-16" ],
            [ "recurrence", "RRULE:FREQ=HOURLY" ] ]);
        expect(refusalOf(() => createEventReminder(hourly, {}))).toBe("unsupported-rule");
        const calendar = createNote([ [ "reminder:snooze", "soon", true ] ]);
        const entry = createNote([ [ "startDate", "2027-03-16" ] ], calendar);
        expect(refusalOf(() => createEventReminder(entry, {}))).toBe("event-unreadable");
    });

    it("refuses a 51st lead time, owned or inherited, and keeps the 50", () => {
        const leads = Array.from({ length: 50 }, (_, index) =>
            [ "reminder:notifyBeforeStart", `${index + 1}m` ] as const);
        const owner = createNote([ [ "startDate", "2027-03-16" ], [ "reminder", "" ], ...leads ]);
        const calendar = createNote([ [ "reminder", "", true ],
            ...leads.map(([ name, value ]) => [ name, value, true ] as const) ]);
        const child = createNote([ [ "startDate", "2027-03-16" ] ], calendar);
        for (const entry of [ owner, child ]) {
            expect(refusalOf(() => createEventReminder(entry, { minutes: 60 })))
                .toBe("reminder-limit");
            expect(run(() => listReminders(entry))).toHaveLength(50);
        }
    });

    it("refuses a reminder whose key a separate reminder of the entry has", () => {
        const entry = createNote([ [ "startDate", "2026-12-11" ], [ "startTime", "10:00" ],
            [ "reminder", "2026-12-11 10:00 notifyBeforeStart=60m" ] ]);
        expect(refusalOf(() => createEventReminder(entry, { minutes: 60 })))
            .toBe("already-defined");

        // Also a reminder that the call turns on beside the one asked for.
        const packing = createNote([ [ "startDate", "2026-12-11" ], [ "startTime", "10:00" ],
            [ "reminder", "" ], [ "reminder:notifyBeforeStart", "1d" ], [ "reminder", "off" ],
            [ "reminder", "2026-12-11 10:00 notifyBeforeStart=1d | Pack the bags" ] ]);
        expect(refusalOf(() => createEventReminder(packing,
            { minutes: 60, alsoTurnOn: [ { notifyBefore: "start", days: 1, minutes: 0 } ] })))
            .toBe("already-defined");
        expect(run(() => listReminders(packing)))
            .toMatchObject([ { description: "Pack the bags" } ]);
    });

    it("refuses a note that takes no reminders, an input it does not know and a duration", () => {
        const entry = createNote([ [ "startDate", "2027-03-16" ] ]);
        const archived = createNote([ [ "startDate", "2027-03-16" ], [ "archived", "" ] ]);
        expect(refusalOf(() => createEventReminder("unknownNote1", {}))).toBe("note-not-found");
        expect(refusalOf(() => createEventReminder(archived, {}))).toBe("note-archived");
        expect(refusalOf(() => createEventReminder(1, {}))).toBe("invalid-input");
        for (const input of [ null, [], { description: "Call" }, { minutes: "60" },
            { alsoTurnOn: {} }, { alsoTurnOn: [ { days: 1 } ] },
            { notifyBefore: "middle" }, { alsoTurnOn: [ { days: 1, minutes: 0 } ] },
            { notifyBeforeStartMinutes: 60 },
            { alsoTurnOn: [ { notifyBefore: "start", days: "1", minutes: 0 } ] },
            { alsoTurnOn: [ { notifyBefore: "start", days: 1, minutes: 0, hours: 0 } ] } ]) {
            expect(refusalOf(() => createEventReminder(entry, input))).toBe("invalid-input");
        }
        for (const input of [ { minutes: 1.5 }, { minutes: -1 },
            { minutes: 527_041 }, { alsoTurnOn: [ { notifyBefore: "start", days: 366, minutes: 1 } ] },
            { alsoTurnOn: [ { notifyBefore: "start", days: 0.5, minutes: 0 } ] },
            { alsoTurnOn: [ { notifyBefore: "start", days: 0, minutes: -1 } ] } ]) {
            expect(refusalOf(() => createEventReminder(entry, input))).toBe("invalid-duration");
        }
        config.General.readOnly = true;
        expect(refusalOf(() => createEventReminder(1, null))).toBe("read-only");
    });

    it("leaves the tables and Becca as before when a write fails", () => {
        const entry = createNote([ [ "startDate", "2027-03-16" ] ]);
        const labels = ownedLabels(entry);
        const before = tableState();
        failOnCall(BAttribute.prototype, "save", 2);
        run(() => expect(() => createEventReminder(entry, { minutes: 60 }))
            .toThrow("injected"));
        vi.restoreAllMocks();
        expect(tableState()).toEqual(before);
        expect(ownedLabels(entry)).toEqual(labels);
        expect(run(() => listReminders(entry))).toEqual([]);
    });
});

describe("the fields of the notifications and of the priority", () => {
    const meeting = { startDate: "2027-03-16", startTime: "10:00", endTime: "11:00" };
    const dates = "2027-03-16 10:00 -> 11:00";

    it("writes each field, and leaves one at its default out of the result", () => {
        const cases: [ object, string, Partial<ReminderInfo> ][] = [
            [ { notifyBeforeStartMinutes: 0, notifyBeforeEndMinutes: false, priority: "medium" },
                dates, {} ],
            [ { notifyBeforeStartMinutes: 1500 }, `${dates} notifyBeforeStart=1d60m`,
                { notifyBeforeStartMinutes: 1500 } ],
            [ { notifyBeforeStartMinutes: false, notifyBeforeEndMinutes: 0 },
                `${dates} notifyBeforeStart=off notifyBeforeEnd=on`,
                { notifyBefore: "end", notifyBeforeStartMinutes: false, notifyBeforeEndMinutes: 0 } ],
            [ { notifyBeforeEndMinutes: 527_040, priority: "high" },
                `${dates} notifyBeforeEnd=366d priority=high`,
                { notifyBeforeEndMinutes: 527_040, priority: "high" } ],
            [ { priority: "low" }, `${dates} priority=low`, { priority: "low" } ]
        ];
        for (const [ fields, value, expected ] of cases) {
            const noteId = createNote();
            const info = run(() => createReminder(noteId, { ...meeting, ...fields }));
            expect(reminderValues(noteId), value).toEqual([ value ]);
            expect(info, value).toStrictEqual({ noteId, definition: `reminder:${noteId}@${value}`,
                notifyBefore: "start", ...meeting, ...expected });
        }
    });

    it("refuses a field of another type or range, the old name, and a notification it cannot give",
        () => {
            const noteId = createNote();
            const cases: [ object, string ][] = [
                [ { ...meeting, notifyBeforeStartMinutes: true }, "invalid-input" ],
                [ { ...meeting, notifyBeforeEndMinutes: "10" }, "invalid-input" ],
                [ { ...meeting, priority: "urgent" }, "invalid-input" ],
                [ { ...meeting, priority: "High" }, "invalid-input" ],
                [ { ...meeting, notifyInAdvanceMinutes: 60 }, "invalid-input" ],
                [ { ...meeting, notifyBeforeEndMinutes: -1 }, "invalid-duration" ],
                [ { ...meeting, notifyBeforeEndMinutes: 527_041 }, "invalid-duration" ],
                [ { startDate: "2027-03-16", startTime: "10:00", notifyBeforeEndMinutes: 0 },
                    "no-end" ],
                [ { startDate: "2027-03-16", endDate: "2027-03-16", notifyBeforeEndMinutes: 0 },
                    "no-end" ],
                [ { ...meeting, notifyBeforeStartMinutes: false }, "no-notification" ],
                [ { ...meeting, notifyBeforeStartMinutes: false, notifyBeforeEndMinutes: false },
                    "no-notification" ]
            ];
            for (const [ fields, code ] of cases) {
                expect(refusalOf(() => createReminder(noteId, fields)), JSON.stringify(fields))
                    .toBe(code);
            }
            expect(reminderValues(noteId)).toEqual([]);
        });

    it("rewrites the label of the reminder for a notification added or switched off", () => {
        const noteId = createNote([ [ "reminder", `${dates} | Stand-up` ] ]);
        const described = { ...meeting, description: "Stand-up" };
        expect(run(() => createReminder(noteId, { ...described, notifyBeforeEndMinutes: 0 })))
            .toMatchObject({ notifyBefore: "start", notifyBeforeEndMinutes: 0 });
        expect(reminderValues(noteId)).toEqual([ `${dates} notifyBeforeEnd=on | Stand-up` ]);

        const endOnly = { ...described, notifyBeforeStartMinutes: false, notifyBeforeEndMinutes: 0 };
        expect(run(() => createReminder(noteId, endOnly))).toMatchObject({ notifyBefore: "end" });
        const value = `${dates} notifyBeforeStart=off notifyBeforeEnd=on | Stand-up`;
        expect(reminderValues(noteId)).toEqual([ value ]);

        // A call without a key in common is another reminder, which `updates` does not select.
        const updates = `reminder:${noteId}@${value}`;
        expect(refusalOf(() => createReminderEntry(noteId, described,
            { source: "program", updates }))).toBe("reminder-changed");
        run(() => createReminder(noteId, described));
        expect(reminderValues(noteId)).toEqual([ value, `${dates} | Stand-up` ]);
    });

    it("removes both notifications of a label, and every label of the longhand", () => {
        const value = `${dates} notifyBeforeEnd=on`;
        const noteId = createNote([ [ "reminder", value ] ]);
        expect(run(() => listReminders(noteId))).toHaveLength(2);
        expect(run(() => removeReminder(`reminder:${noteId}@${value}`))).toBe(true);
        expect(run(() => listReminders(noteId))).toEqual([]);

        const entry = createNote([ ...MEETING, [ "reminder", "" ],
            [ "reminder:notifyBeforeStart", "1h" ], [ "reminder:notifyInAdvance", "1d" ],
            [ "reminder:notifyBeforeEnd", "on" ], [ "reminder:priority", "high" ] ]);
        expect(run(() => listReminders(entry))).toHaveLength(3);
        expect(run(() => removeReminder(`reminder:${entry}`))).toBe(true);
        expect(userLabels(entry)).toEqual(MEETING.map(([ name, value ]) => [ name, value, false ]));
    });

    it("refuses a copy that the new name takes past the limit, and takes one that fits", () => {
        const head = "2027-03-16 notifyInAdvance=1d | ";
        for (const [ length, code ] of [ [ 1000, "too-long" ], [ 998, null ] ] as const) {
            const source = createNote([ [ "reminder", head + "x".repeat(length - head.length) ] ]);
            const [ object ] = run(() => listReminders(source));
            const target = createNote();
            expect(refusalOf(() => createReminder(target, object)), String(length)).toBe(code);
            expect(reminderValues(target).map((value) => String(value).length))
                .toEqual(code ? [] : [ 1000 ]);
        }
    });
});

describe("the notifications that another reminder of the note gives", () => {
    const dates = "2027-03-16 10:00 -> 11:00";
    const startOnly = `${dates} | Start`;
    const endOnly = `${dates} notifyBeforeStart=off notifyBeforeEnd=on | End`;
    const later = `${dates} notifyBeforeEnd=on | Later`;
    const both = { startDate: "2027-03-16", startTime: "10:00", endTime: "11:00",
        notifyBeforeEndMinutes: 0, description: "Both" };

    it("refuses a call that takes a notification from another reminder, in both orders", () => {
        for (const values of [ [ startOnly, endOnly ], [ endOnly, startOnly ] ]) {
            const noteId = createNote(values.map((value) => [ "reminder", value ] as const));
            const owners = ownersOf(noteId);
            expect(refusalOf(() => createReminder(noteId, both)), values[0]).toBe("already-defined");
            expect(ownersOf(noteId)).toEqual(owners);
        }
        // A label that has the value already, while an earlier label owns one of its keys.
        const shadowed = createNote([ [ "reminder", endOnly ],
            [ "reminder", `${dates} notifyBeforeEnd=on | Both` ] ]);
        expect(refusalOf(() => createReminder(shadowed, both))).toBe("already-defined");
        // A key that the longhand owns.
        const entry = createNote([ ...MEETING, [ "reminder", "" ] ]);
        expect(refusalOf(() => createReminder(entry, both))).toBe("already-defined");
    });

    it("tells which label shares a notification, and that no longhand does", () => {
        const noteId = createNote([ [ "reminder", startOnly ], [ "reminder", later ] ]);
        const entry = createNote([ ...MEETING, [ "reminder", "" ] ]);
        const shares = [ noteId, entry ]
            .flatMap((id) => readNoteReminders(id, SETTINGS).reminders)
            .map((reminder) => `${reminder.edge} ${reminder.shorthandValue ?? "longhand"} `
                + String(run(() => sharesNotification(reminder))));
        expect(shares).toEqual([ `start ${startOnly} false`, `end ${later} true`,
            "start longhand false" ]);
    });

    it("passes a key that a rewritten label gives up to a later label that has it", () => {
        const first = `${dates} notifyBeforeEnd=on | First`;
        const noteId = createNote([ [ "reminder", first ], [ "reminder", endOnly ] ]);
        expect(ownersOf(noteId)).toEqual([ `start ${first}`, `end ${first}` ]);
        run(() => createReminder(noteId, { startDate: "2027-03-16", startTime: "10:00",
            endTime: "11:00", description: "First" }));
        expect(ownersOf(noteId)).toEqual([ `start ${dates} | First`, `end ${endOnly}` ]);
    });

    it.each([ "start", "end" ])("keeps a label whose %s an earlier label gives as written", (edge) => {
        const earlier = edge === "start" ? startOnly : endOnly;
        const noteId = createNote([ [ "reminder", earlier ], [ "reminder", later ] ]);
        const object = objectOf(noteId, later);
        expect(object).toMatchObject({ notifyBefore: edge === "start" ? "end" : "start",
            notifyBeforeEndMinutes: 0 });
        expect(object.notifyBeforeStartMinutes).toBeUndefined();

        // Its fields hold both notifications, so a change of it on its note takes one.
        const changed = { ...object, description: "Changed" };
        const updates = object.definition;
        for (const context of [ PROGRAM, { source: "program" as const, updates } ]) {
            expect(refusalOf(() => createReminderEntry(noteId, changed, context)))
                .toBe("already-defined");
        }
        expect(refusalOf(() => createReminder(noteId, object))).toBe("already-defined");
        expect(reminderValues(noteId)).toEqual([ earlier, later ]);
        const other = createNote();
        run(() => createReminder(other, object));
        expect(ownersOf(other)).toEqual([ `start ${later}`, `end ${later}` ]);

        // Once the earlier label goes, the change read before is written, both notifications kept.
        run(() => removeReminder(`reminder:${noteId}@${earlier}`));
        expect(ownersOf(noteId)).toEqual([ `start ${later}`, `end ${later}` ]);
        run(() => createReminderEntry(noteId, changed, { source: "program", updates }));
        const written = `${dates} notifyBeforeEnd=on | Changed`;
        expect(ownersOf(noteId)).toEqual([ `start ${written}`, `end ${written}` ]);
    });

    it("reads a label without an item that it ignores, and copies it without the item", () => {
        const value = "2027-03-16 10:00 notifyBeforeEnd=10m";
        const noteId = createNote([ [ "reminder", value ] ]);
        const object = objectOf(noteId, value);
        expect(object).toStrictEqual({ noteId, definition: `reminder:${noteId}@${value}`,
            notifyBefore: "start", startDate: "2027-03-16", startTime: "10:00" });
        const keys = ownersOf(noteId);
        run(() => createReminder(noteId, object));
        expect(reminderValues(noteId)).toEqual([ "2027-03-16 10:00" ]);
        expect(ownersOf(noteId)).toEqual(keys.map(() => "start 2027-03-16 10:00"));
        const other = createNote();
        run(() => createReminder(other, object));
        expect(reminderValues(other)).toEqual([ "2027-03-16 10:00" ]);
    });
});

describe("the event's own notification about the end", () => {
    it("adds a label of the end, written as on at the end itself, and refuses no end", () => {
        const entry = createNote([ ...MEETING, [ "reminder", "" ] ]);
        const { info, definition } = run(() => createEventReminder(entry,
            { notifyBefore: "end", minutes: 10 }));
        expect(userLabels(entry).at(-1)).toEqual([ "reminder:notifyBeforeEnd", "10m", false ]);
        expect(info).toMatchObject({ notifyBefore: "end", notifyBeforeStartMinutes: false,
            notifyBeforeEndMinutes: 10 });
        expect(definition.edge).toBe("end");
        expect(refusalOf(() => createEventReminder(entry, { notifyBefore: "end", minutes: 10 })))
            .toBeNull();
        run(() => createEventReminder(entry, { notifyBefore: "end" }));
        expect(userLabels(entry).at(-1)).toEqual([ "reminder:notifyBeforeEnd", "on", false ]);
        expect(readNoteReminders(entry, SETTINGS).reminders.map(({ edge }) => edge))
            .toEqual([ "start", "end", "end" ]);

        for (const labels of [ [ [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ] ],
            [ [ "startDate", "2027-03-16" ], [ "endDate", "2027-03-16" ] ] ] as const) {
            const noEnd = createNote([ ...labels, [ "reminder", "" ] ]);
            expect(refusalOf(() => createEventReminder(noEnd, { notifyBefore: "end" })))
                .toBe("no-end");
        }
    });

    it("deletes the entry's own off of the edge, and refuses one that reaches it", () => {
        const entry = createNote([ ...MEETING, [ "reminder", "" ],
            [ "reminder:notifyBeforeStart", "off" ], [ "reminder:notifyBeforeEnd", "off" ] ]);
        run(() => createEventReminder(entry, { notifyBefore: "end", minutes: 10 }));
        expect(userLabels(entry).slice(3)).toEqual([ [ "reminder", "", false ],
            [ "reminder:notifyBeforeStart", "off", false ],
            [ "reminder:notifyBeforeEnd", "10m", false ] ]);

        const calendar = createNote([ [ "reminder", "", true ],
            [ "reminder:notifyBeforeEnd", "off", true ] ]);
        const child = createNote(MEETING, calendar);
        expect(refusalOf(() => createEventReminder(child, { notifyBefore: "end" })))
            .toBe("reminder-off");
        expect(refusalOf(() => createEventReminder(child, {}))).toBeNull();
    });

    it("names the notifications that the call turns on with their edges", () => {
        const calendar = createNote([ [ "reminder", "", true ],
            [ "reminder:notifyBeforeEnd", "on", true ] ]);
        const entry = createNote([ ...MEETING, [ "reminder", "off" ] ], calendar);
        const atEnd = { notifyBefore: "end", days: 0, minutes: 0 };
        expect(errorOf(() => createEventReminder(entry, { minutes: 60 })))
            .toMatchObject({ code: "other-reminders-off", turnedOn: [ atEnd ] });
        expect(refusalOf(() => createEventReminder(entry, { minutes: 60,
            alsoTurnOn: [ { ...atEnd, notifyBefore: "start" } ] }))).toBe("other-reminders-off");
        expect(refusalOf(() => createEventReminder(entry, { minutes: 60, alsoTurnOn: [ atEnd ] })))
            .toBeNull();
        expect(leadsOf(entry)).toEqual([ "60m", "0m" ]);
    });

    it("counts the 50 labels of each edge apart", () => {
        const ends = Array.from({ length: 50 }, (_, index) =>
            [ "reminder:notifyBeforeEnd", `${index + 1}m` ] as const);
        const entry = createNote([ ...MEETING, [ "reminder", "" ], ...ends ]);
        expect(refusalOf(() => createEventReminder(entry, { notifyBefore: "end", minutes: 55 })))
            .toBe("reminder-limit");
        expect(refusalOf(() => createEventReminder(entry, { minutes: 55 }))).toBeNull();
    });

    it("refuses a notification whose key one of the two of a shorthand label has", () => {
        const entry = createNote([ ...MEETING,
            [ "reminder", "2027-03-16 10:00 -> 11:00 notifyBeforeEnd=on" ] ]);
        expect(refusalOf(() => createEventReminder(entry, { notifyBefore: "end" })))
            .toBe("already-defined");
        expect(refusalOf(() => createEventReminder(entry, {}))).toBe("already-defined");
    });
});

describe("a reminder that a program writes", () => {
    it("is refused when it would never show, and written by a script as before", () => {
        // It is 06:00 on 14 December in the zone.
        const refused = [ { startDate: "2026-12-13" },
            { startDate: "2026-12-14", startTime: "05:00" },
            { startDate: "2026-12-01", startTime: "09:00",
                recurrence: "RRULE:FREQ=DAILY;UNTIL=20261210" } ];
        for (const fields of refused) {
            const noteId = createNote();
            expect(refusalOf(() => createReminderEntry(noteId, fields, PROGRAM)))
                .toBe("date-passed");
            expect(refusalOf(() => createReminder(noteId, fields))).toBeNull();
        }
        const accepted = [ { startDate: "2026-12-14" },
            { startDate: "2026-12-14", startTime: "05:00", endTime: "07:00" },
            { startDate: "2026-12-15", notifyBeforeStartMinutes: 2880 } ];
        for (const fields of accepted) {
            expect(refusalOf(() => createReminderEntry(createNote(), fields, PROGRAM)))
                .toBeNull();
        }
    });

    it("is refused at the minute that has begun, which the service never raises", () => {
        const nowMs = Date.UTC(2026, 11, 14, 7, 0, 30);
        vi.setSystemTime(nowMs);
        const fields = { startDate: "2026-12-14", startTime: "09:00" };
        const noteId = createNote();
        expect(refusalOf(() => createReminderEntry(noteId, fields, PROGRAM)))
            .toBe("date-passed");

        run(() => createReminder(noteId, fields));
        const [ { schedule, effectiveSinceMs } ] = readNoteReminders(noteId, SETTINGS).reminders;
        expect(getReminderSchedule(schedule, { zone: ZONE, allDayTime: 540, answer: null,
            effectiveSinceMs, nowMs })).toMatchObject({ current: null, nextWakeMs: null });
    });

    it("is refused for an entry that has passed, and taken for a series that goes on", () => {
        const past = createNote([ [ "startDate", "2026-12-13" ], [ "startTime", "10:00" ] ]);
        expect(refusalOf(() => createEventReminder(past, {}, PROGRAM))).toBe("date-passed");
        expect(refusalOf(() => createEventReminder(past, {}))).toBeNull();
        // The reminder that the entry has now comes back without a write.
        const before = tableState();
        expect(run(() => createEventReminder(past, {}, PROGRAM)).info.startDate)
            .toBe("2026-12-13");
        expect(tableState()).toEqual(before);
        const weekly = createNote([ [ "startDate", "2025-12-14" ], [ "startTime", "10:00" ],
            [ "recurrence", "RRULE:FREQ=WEEKLY" ] ]);
        expect(refusalOf(() => createEventReminder(weekly, { minutes: 60 },
            PROGRAM))).toBeNull();
    });

    it("reads the day in the reminder zone, whatever the clock of the process", () => {
        // 22:30 UTC on 6 December is past midnight in the zone.
        const fields = { startDate: "2026-12-06" };
        const noteId = createNote();
        expect(refusalOf(() => createReminderEntry(noteId, fields,
            { source: "program", nowMs: Date.UTC(2026, 11, 6, 22, 30) }))).toBe("date-passed");
        expect(refusalOf(() => createReminderEntry(noteId, fields,
            { source: "program", nowMs: Date.UTC(2026, 11, 6, 21, 59) }))).toBeNull();
    });

    it("takes a time that the clock skips, which the service raises after the gap", () => {
        // 04:00 on 29 March in the zone, an hour after the clock moved from 03:00 to 04:00.
        const nowMs = Date.UTC(2026, 2, 29, 1, 0);
        const { definition } = run(() => createReminderEntry(createNote(),
            { startDate: "2026-03-29", startTime: "03:30" }, { source: "program", nowMs }));
        expect(getReminderSchedule(definition.schedule, { zone: ZONE, allDayTime: 540,
            answer: null, effectiveSinceMs: definition.effectiveSinceMs, nowMs }).nextWakeMs)
            .toBe(Date.UTC(2026, 2, 29, 1, 30));
    });

    it("gets a reminder that the note has with the same value, also one that has passed", () => {
        const noteId = createNote([ [ "reminder", "2026-12-01" ] ]);
        const before = tableState();
        expect(run(() => createReminderEntry(noteId, { startDate: "2026-12-01" }, PROGRAM)).info)
            .toStrictEqual({ noteId, definition: `reminder:${noteId}@2026-12-01`,
                notifyBefore: "start", startDate: "2026-12-01" });
        expect(tableState()).toEqual(before);
    });

    it("is refused with onlyIfNew for a key that a reminder of the note has", () => {
        const noteId = createNote([ [ "reminder", "2027-03-16 09:00 | Pay" ] ]);
        const onlyIfNew: ReminderWriteContext = { source: "program", onlyIfNew: true };
        for (const description of [ "Pay", "Pay twice" ]) {
            expect(refusalOf(() => createReminderEntry(noteId, { startDate: "2027-03-16",
                startTime: "09:00", description }, onlyIfNew))).toBe("reminder-exists");
        }
        const entry = createNote([ [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ],
            [ "reminder", "" ] ]);
        expect(refusalOf(() => createReminderEntry(entry,
            { startDate: "2027-03-16", startTime: "10:00" }, onlyIfNew))).toBe("already-defined");

        expect(refusalOf(() => createReminderEntry(noteId, { startDate: "2027-03-17",
            startTime: "09:00", description: "Pay" }, onlyIfNew))).toBeNull();
        run(() => createReminderEntry(noteId, { startDate: "2027-03-16", startTime: "09:00",
            description: "Pay twice" }, PROGRAM));
        expect(reminderValues(noteId))
            .toEqual([ "2027-03-16 09:00 | Pay twice", "2027-03-17 09:00 | Pay" ]);
    });

    it("rewrites with updates only the label value that the caller read", () => {
        const value = "2026-12-16 09:00 snooze=10m | Pay";
        const fields = { startDate: "2026-12-16", startTime: "09:00", snoozeMinutes: 10,
            description: "Pay twice" };
        const write = (noteId: string, context: Partial<ReminderWriteContext> = {}) => () =>
            createReminderEntry(noteId, fields,
                { source: "program", updates: `reminder:${noteId}@${value}`, ...context });

        const edited = createNote([ [ "reminder", value ] ]);
        expect(refusalOf(write(edited))).toBeNull();
        expect(reminderValues(edited)).toEqual([ "2026-12-16 09:00 snooze=10m | Pay twice" ]);

        // A change made since the read stays, and a removed reminder does not come back.
        const changed = createNote([ [ "reminder", value ] ]);
        setLabelValue(changed, "reminder", "2026-12-16 09:00 snooze=45m | Pay");
        expect(refusalOf(write(changed))).toBe("reminder-changed");
        expect(reminderValues(changed)).toEqual([ "2026-12-16 09:00 snooze=45m | Pay" ]);
        const removed = createNote([ [ "reminder", value ] ]);
        run(() => becca.getNoteOrThrow(removed).getOwnedLabels("reminder")[0].markAsDeleted());
        expect(refusalOf(write(removed))).toBe("reminder-changed");
        expect(reminderValues(removed)).toEqual([]);

        // A copy whose lead time comes back under another key does not rewrite the reminder.
        const library = createNote([ [ "reminder", "2026-12-20 notifyBeforeStart=24h | Library" ] ]);
        expect(refusalOf(() => createReminderEntry(library,
            { startDate: "2026-12-20", notifyBeforeStartMinutes: 1440, description: "Library" },
            { source: "program",
                updates: `reminder:${library}@2026-12-20 notifyBeforeStart=24h | Library` })))
            .toBe("reminder-changed");

        // A merge rewrites the reminder at the key as the user saw it.
        const destination = "2026-12-18 09:00 | Compare";
        const merge = (noteId: string) => () => createReminderEntry(noteId,
            { startDate: "2026-12-18", startTime: "09:00", description: "Pay" },
            { source: "program", updates: `reminder:${noteId}@${destination}` });
        const merged = createNote([ [ "reminder", destination ] ]);
        expect(refusalOf(merge(merged))).toBeNull();
        expect(reminderValues(merged)).toEqual([ "2026-12-18 09:00 | Pay" ]);
        const moved = createNote([ [ "reminder", destination ] ]);
        setLabelValue(moved, "reminder", "2026-12-18 09:00 | Compare offers");
        expect(refusalOf(merge(moved))).toBe("reminder-changed");

        for (const context of [ { onlyIfNew: true }, { updates: `reminder:${library}@${value}` },
            { updates: `reminder:${edited}` }, { updates: "a definition" } ]) {
            expect(refusalOf(write(edited, context))).toBe("invalid-input");
        }
    });
});

describe("the entry variants", () => {
    it("give the objects of the methods, beside definitions that tell 1d and 24h apart", () => {
        const entry = createNote([ [ "startDate", "2027-03-16" ], [ "reminder", "" ],
            [ "reminder:notifyBeforeStart", "1d" ], [ "reminder:notifyBeforeStart", "24h" ],
            [ "reminder", "2027-03-16 10:00 | Separate" ] ]);
        const entries = run(() => listReminderEntries(entry));
        expect(entries.map(({ info }) => info)).toStrictEqual(run(() => listReminders(entry)));
        expect(entries.map(({ info }) => info.notifyBeforeStartMinutes))
            .toEqual([ 1440, 1440, undefined ]);
        expect(entries.map(({ definition }) => definition.schedule.leadTime)).toEqual([
            { days: 1, minutes: 0 }, { days: 0, minutes: 1440 }, { days: 0, minutes: 0 } ]);
        expect(entries.map(({ definition }) => definition.shorthandValue))
            .toEqual([ null, null, "2027-03-16 10:00 | Separate" ]);

        const params = { ancestorNoteId: entry };
        const found = run(() => findReminderEntries("2027-03-16", params));
        expect(found.map(({ info }) => info))
            .toStrictEqual(run(() => findReminders("2027-03-16", params)));
        expect(found.map(({ definition }) => formatReminderDuration(definition.schedule.leadTime))
            .sort()).toEqual([ "0m", "1440m", "1d" ]);

        const noteId = createNote();
        const created = run(() => createReminderEntry(noteId, { startDate: "2027-03-16" }));
        const [ label ] = becca.getNoteOrThrow(noteId).getOwnedLabels("reminder");
        expect(created.info).toStrictEqual(run(() => listReminders(noteId))[0]);
        expect(created.definition.shorthandAttributeId).toBe(label.attributeId);
    });
});

function run<T>(callback: () => T): T {
    return getContext().init(callback);
}

/** A note under the spec's container, or under `parentNoteId`, with the labels given. */
function createNote(labels: readonly LabelSpec[] = [], parentNoteId = containerId) {
    return run(() => getSql().transactional(() => {
        const { note } = notes.createNewNote({
            parentNoteId, title: "Note", content: "", type: "text", ignoreForbiddenParents: true
        });
        for (const [ name, value, isInheritable = false ] of labels) {
            note.addLabel(name, value, isInheritable);
        }
        return note.noteId;
    }));
}

/** The reminder labels that reach a note, as the list of reminders sends them with a deletion. */
function readSeenLabels(noteId: string) {
    const names: readonly string[] = REMINDER_GRANT_LABELS;
    return (walkNoteAttributes(noteId) ?? [])
        .filter(({ attribute }) => attribute.type === "label" && names.includes(attribute.name))
        .map(({ attribute: { attributeId, name, value, isInheritable } }) =>
            ({ attributeId, name, value, isInheritable }));
}

function addRelation(noteId: string, name: string, targetNoteId: string) {
    run(() => becca.getNoteOrThrow(noteId).addRelation(name, targetNoteId));
}

/** The labels that a note owns, in the order of the walk: `[ name, value, isInheritable ]`. */
function ownedLabels(noteId: string) {
    return becca.getNoteOrThrow(noteId).getOwnedAttributes("label")
        .sort((a, b) => a.position - b.position || (a.attributeId < b.attributeId ? -1 : 1))
        .map(({ name, value, isInheritable }) => [ name, value, isInheritable ]);
}

/** The labels that a note owns, without those of the reminder service. */
function userLabels(noteId: string) {
    return ownedLabels(noteId).filter(([ name ]) => !isReminderServiceLabel(String(name)));
}

/** The values of the `#reminder` labels that a note owns. */
function reminderValues(noteId: string) {
    return ownedLabels(noteId).filter(([ name ]) => name === "reminder")
        .map(([ , value ]) => value);
}

/** Gives the first label of a name that a note owns another value, as the user does. */
function setLabelValue(noteId: string, name: string, value: string) {
    run(() => {
        const [ label ] = becca.getNoteOrThrow(noteId).getOwnedLabels(name);
        label.value = value;
        label.save();
    });
}

/** The edge and the label value of each reminder of a note, `longhand` for the longhand. */
function ownersOf(noteId: string) {
    return readNoteReminders(noteId, SETTINGS).reminders.map(({ edge, shorthandValue }) =>
        `${edge} ${shorthandValue ?? "longhand"}`);
}

/** The object of the reminder that a label value gives on a note. */
function objectOf(noteId: string, value: string) {
    const [ object ] = run(() => listReminderEntries(noteId))
        .filter(({ definition }) => definition.shorthandValue === value)
        .map(({ info }) => info);
    return object;
}

/** The lead times of the longhand reminders of a note, written as durations. */
function leadsOf(noteId: string) {
    return readNoteReminders(noteId, SETTINGS).reminders
        .filter(({ shorthandAttributeId }) => shorthandAttributeId === null)
        .map(({ schedule }) => formatReminderDuration(schedule.leadTime));
}

/** When the service raises the next occurrence of each reminder of a note, seen at `nowMs`. */
function dueTimesOf(noteId: string, nowMs: number) {
    return readNoteReminders(noteId, SETTINGS).reminders.map(({ schedule }) => {
        const { nextWakeMs } = getReminderSchedule(schedule,
            { zone: ZONE, allDayTime: 540, answer: null, effectiveSinceMs: 0, nowMs });
        return nextWakeMs === null ? null : new Date(nextWakeMs).toISOString();
    });
}

/** The start date that the calendar reads for a note, through `#calendar:startDate`. */
function readStartDate(noteId: string) {
    const note = becca.getNoteOrThrow(noteId);
    const custom = note.getLabelValue("calendar:startDate");
    return (custom ? note.getLabelValue(custom) : null) || note.getLabelValue("startDate");
}

/** The schedule of the first reminder of a note, without its getter. */
function scheduleOf(noteId: string) {
    const [ { schedule } ] = readNoteReminders(noteId, SETTINGS).reminders;
    return { start: schedule.start, end: schedule.end, isAllDay: schedule.isAllDay,
        rule: schedule.rule, leadTime: schedule.leadTime };
}

/** Shorthand values of `count` days in a row from `fromMs`, each a reminder of its own. */
function listDays(fromMs: number, count: number) {
    return Array.from({ length: count }, (_, index) =>
        new Date(fromMs + index * 24 * 60 * 60_000).toISOString().substring(0, 10));
}

function stateOf(key: string, occurrence: string): ReminderState {
    return { key, occurrence, kind: "dismissed", answeredMs: WRITTEN, untilMs: null,
        atMs: WRITTEN };
}

/** The code of a method's refusal, the tables checked unchanged; `null` when the call works. */
function refusalOf(call: () => unknown) {
    const before = tableState();
    try {
        run(call);
    } catch (e) {
        if (!(e instanceof ReminderApiError)) {
            throw e;
        }
        expect(tableState()).toEqual(before);
        return e.code;
    }
    return null;
}

/** The refusal of a method, the tables checked unchanged. */
function errorOf(call: () => unknown) {
    const before = tableState();
    try {
        run(call);
    } catch (e) {
        if (!(e instanceof ReminderApiError)) {
            throw e;
        }
        expect(tableState()).toEqual(before);
        return e;
    }
    throw new Error("The call was not refused.");
}

function tableState() {
    return {
        change: getSql().getValue("SELECT MAX(id) FROM entity_changes"),
        attributes: getSql().getValue("SELECT COUNT(*) FROM attributes WHERE isDeleted = 0")
    };
}

/** The entity changes of the attributes, in their order. */
function changeIdsOf(attributeIds: string[]) {
    return getSql().getManyRows<{ id: number }>(`SELECT id FROM entity_changes
        WHERE entityName = 'attributes' AND entityId IN (???) ORDER BY id`, attributeIds)
        .map(({ id }) => id);
}
