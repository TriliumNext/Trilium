import { isReminderServiceLabel } from "@triliumnext/commons";
import type { ReminderInfo } from "@triliumnext/commons/src/lib/reminders/api.js";
import { formatReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import * as shorthand from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import BAttribute from "../../becca/entities/battribute.js";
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
    removeReminder
} from "./api.js";
import { readNoteReminders } from "./definitions.js";
import { getReminderSchedule } from "./schedule.js";
import { readState, type ReminderState, writeState } from "./state.js";
import { ReminderZone } from "./zone.js";

const SETTINGS = { zone: "Europe/Bucharest", allDayTime: "09:00" };
const ZONE = new ReminderZone(SETTINGS.zone);
const WRITTEN = Date.UTC(2026, 11, 14, 4, 0, 0);
const PROGRAM: ReminderWriteContext = { source: "program" };

/** A label to add: its name, its value and whether it is inheritable. */
type LabelSpec = readonly [ string, string ] | readonly [ string, string, boolean ];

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
            notifyInAdvanceMinutes: 60, snoozeMinutes: 5
        }));
        const value = "2027-01-04 08:45 RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR notifyInAdvance=60m"
            + " snooze=5m | Stand-up meeting";
        expect(ownedLabels(noteId)).toEqual([ [ "reminder", value, false ] ]);
        expect(reminder).toStrictEqual({
            noteId, definition: `reminder:${noteId}@${value}`, startDate: "2027-01-04",
            startTime: "08:45", recurrence: "RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR",
            description: "Stand-up meeting", notifyInAdvanceMinutes: 60, snoozeMinutes: 5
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
        expect(Object.keys(unflagged)).toEqual([ "noteId", "definition", "startDate" ]);
        const entry = createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
            [ "reminder:askForReschedule", "" ], [ "reminder:trackOngoingProgress", "" ] ]);
        expect(run(() => listReminders(entry))).toStrictEqual([ { noteId: entry,
            definition: `reminder:${entry}`, startDate: "2027-03-16", askForReschedule: true,
            trackOngoingProgress: true } ]);
    });

    it("writes minutes as days and minutes, and refuses a duration out of its limits", () => {
        const noteId = createNote();
        const leadOf = (minutes: number) => run(() =>
            createReminder(noteId, { startDate: "2027-03-16", notifyInAdvanceMinutes: minutes }))
            .definition.replace(`reminder:${noteId}@`, "");
        expect([ 0, 30, 1440, 1500, 527_040 ].map(leadOf)).toEqual([ "2027-03-16",
            "2027-03-16 notifyInAdvance=30m", "2027-03-16 notifyInAdvance=1d",
            "2027-03-16 notifyInAdvance=1d60m", "2027-03-16 notifyInAdvance=366d" ]);
        for (const fields of [ { notifyInAdvanceMinutes: 527_041 }, { snoozeMinutes: 0 },
            { snoozeMinutes: 1.5 }, { notifyInAdvanceMinutes: -1 }, { snoozeMinutes: 527_041 } ]) {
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
            [ { startDate: "2027-03-16", recurrence: "RRULE:FREQ=DAILY notifyInAdvance=1d" },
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
            [ { startDate: "2027-03-16", notifyInAdvanceMinutes: "30" }, "invalid-input" ],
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
            { notifyInAdvanceMinutes: 1 } ]) {
            run(() => createReminder(noteId, { startDate: "2027-03-16", startTime: "10:00",
                ...fields }));
        }
        expect(ownedLabels(noteId).filter(([ name ]) => name === "reminder")
            .map(([ , labelValue ]) => labelValue)).toEqual([ value,
            "2027-03-16 10:00 | Second", "2027-03-16 10:01",
            "2027-03-16 10:00 RRULE:FREQ=DAILY", "2027-03-16 10:00 notifyInAdvance=1m" ]);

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
                    definition: reminder.definition, startDate: "2027-03-16", ...end });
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

        const hours = createNote([ [ "reminder", "2027-03-16 notifyInAdvance=24h snooze=24h" ] ]);
        const [ read ] = run(() => listReminders(hours));
        expect(read).toMatchObject({ notifyInAdvanceMinutes: 1440, snoozeMinutes: 1440 });
        expect(run(() => createReminder(target, read)).definition)
            .toBe(`reminder:${target}@2027-03-16 notifyInAdvance=1d snooze=1d`);
        // A snooze is no part of the key, so the copy on the same note rewrites the label.
        const sameNote = createNote([ [ "reminder", "2027-03-16 snooze=24h" ] ]);
        run(() => createReminder(sameNote, run(() => listReminders(sameNote))[0]));
        expect(ownedLabels(sameNote)).toEqual([ [ "reminder", "2027-03-16 snooze=1d", false ] ]);
    });
});

describe("listReminders", () => {
    it("lists the longhand per lead time, then the first label of each key", () => {
        const noteId = createNote([ [ "reminder", "" ], [ "startDate", "2027-03-16" ],
            [ "reminder:notifyInAdvance", "1h" ], [ "reminder:notifyInAdvance", "1d" ],
            [ "reminder", "2027-03-20 | First" ], [ "reminder", "2027-03-20 | Second" ] ]);
        expect(run(() => listReminders(noteId)).map(({ definition, notifyInAdvanceMinutes }) =>
            [ definition, notifyInAdvanceMinutes ])).toEqual([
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
            [ "recurrence", "RRULE:FREQ=DAILY" ], [ "reminder:notifyInAdvance", "1d" ],
            [ "reminder:notifyInAdvance", "24h" ] ]);
        const [ first, second ] = run(() => listReminders(entry));
        expect(first).toStrictEqual(second);
        expect(first).toMatchObject({ definition: `reminder:${entry}`,
            notifyInAdvanceMinutes: 1440 });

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
            [ "startTime", "10:00" ], [ "reminder:notifyInAdvance", "1h" ],
            [ "reminder:notifyInAdvance", "1d" ], [ "reminder:snooze", "5m" ],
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
                [ [ "reminder:notifyInAdvance", "1h" ] ] ] as LabelSpec[][]) {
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
            [ "reminder:notifyInAdvance", "1h" ] ], calendar);
        const before = tableState();
        failOnCall(BAttribute.prototype, "save", 1);
        run(() => expect(() => removeReminder(`reminder:${entry}`)).toThrow("injected"));
        vi.restoreAllMocks();
        expect(tableState()).toEqual(before);
        expect(ownedLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "reminder:notifyInAdvance", "1h", false ] ]);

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
            { notifyInAdvanceMinutes: 60 }));
        expect(ownedLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "startTime", "10:00", false ], [ "reminder", "", false ],
            [ "reminder:notifyInAdvance", "60m", false ] ]);
        expect(info).toStrictEqual({ noteId: entry, definition: `reminder:${entry}`,
            startDate: "2027-03-16", startTime: "10:00", notifyInAdvanceMinutes: 60 });
        expect(definition.shorthandAttributeId).toBeNull();
        expect(run(() => listReminders(entry))).toStrictEqual([ info ]);
    });

    it("adds the flag alone at the start, and writes nothing the second time", () => {
        const entry = createNote([ [ "startDate", "2027-03-16" ] ]);
        const { info } = run(() => createEventReminder(entry, {}));
        expect(ownedLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "reminder", "", false ] ]);
        expect(info).toStrictEqual({ noteId: entry, definition: `reminder:${entry}`,
            startDate: "2027-03-16" });

        const before = tableState();
        expect(run(() => createEventReminder(entry, { notifyInAdvanceMinutes: 0 })).info)
            .toStrictEqual(info);
        expect(tableState()).toEqual(before);
    });

    it("keeps the reminder at the start with 0m, under its key and with its state", () => {
        const entry = createNote([ [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ],
            [ "reminder", "" ] ]);
        const [ start ] = readNoteReminders(entry, SETTINGS).reminders;
        run(() => writeState(entry, stateOf(start.key, "2027-03-16T10:00")));

        run(() => createEventReminder(entry, { notifyInAdvanceMinutes: 60 }));
        expect(userLabels(entry).slice(3)).toEqual([ [ "reminder:notifyInAdvance", "0m", false ],
            [ "reminder:notifyInAdvance", "60m", false ] ]);
        expect(leadsOf(entry)).toEqual([ "0m", "60m" ]);
        expect(readNoteReminders(entry, SETTINGS).reminders[0].key).toBe(start.key);
        expect(readState(entry, start.key)).not.toBeNull();
    });

    it("adds the lead time alone under a calendar that passes on the flag and a lead time", () => {
        const calendar = createNote([ [ "reminder", "", true ],
            [ "reminder:notifyInAdvance", "1d", true ] ]);
        const entry = createNote([ [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ] ],
            calendar);
        const calendarLabels = ownedLabels(calendar);

        run(() => createEventReminder(entry, { notifyInAdvanceMinutes: 60 }));
        expect(ownedLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "startTime", "10:00", false ], [ "reminder:notifyInAdvance", "60m", false ] ]);
        expect(leadsOf(entry)).toEqual([ "60m", "1d" ]);
        expect(ownedLabels(calendar)).toEqual(calendarLabels);

        // A lead time that the entry has already, inherited, is written again by no call.
        const before = tableState();
        expect(run(() => createEventReminder(entry, { notifyInAdvanceMinutes: 1440 })).info)
            .toMatchObject({ notifyInAdvanceMinutes: 1440 });
        expect(tableState()).toEqual(before);

        // The start needs `0m`, since lead times reach the entry.
        run(() => createEventReminder(entry, {}));
        expect(userLabels(entry).at(-1)).toEqual([ "reminder:notifyInAdvance", "0m", false ]);
        expect(leadsOf(entry)).toEqual([ "60m", "0m", "1d" ]);
    });

    it("adds 1d beside 24h, which the service raises an hour apart after a change", () => {
        const entry = createNote([ [ "startDate", "2026-03-29" ], [ "startTime", "10:00" ],
            [ "reminder", "" ], [ "reminder:notifyInAdvance", "24h" ] ]);
        const { info, definition } = run(() => createEventReminder(entry,
            { notifyInAdvanceMinutes: 1440 }));
        expect(info.notifyInAdvanceMinutes).toBe(1440);
        expect(definition.schedule.leadTime).toEqual({ days: 1, minutes: 0 });
        expect(userLabels(entry).at(-1)).toEqual([ "reminder:notifyInAdvance", "1d", false ]);
        expect(leadsOf(entry)).toEqual([ "1440m", "1d" ]);
        expect(new Set(readNoteReminders(entry, SETTINGS).reminders.map(({ key }) => key)).size)
            .toBe(2);
        // 10:00 on 28 March is 08:00 UTC, before the clock moves forward on 29 March.
        expect(dueTimesOf(entry, Date.UTC(2026, 2, 1))).toEqual([ "2026-03-28T07:00:00.000Z",
            "2026-03-28T08:00:00.000Z" ]);

        const before = tableState();
        expect(run(() => createEventReminder(entry, { notifyInAdvanceMinutes: 1440 }))
            .definition.schedule.leadTime).toEqual({ days: 1, minutes: 0 });
        expect(tableState()).toEqual(before);
    });

    it("deletes the entry's own opt-out, and refuses one that reaches it from another note", () => {
        const entry = createNote([ [ "startDate", "2027-03-16" ], [ "reminder", "off" ] ]);
        run(() => createEventReminder(entry, { notifyInAdvanceMinutes: 60 }));
        expect(userLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "reminder", "", false ], [ "reminder:notifyInAdvance", "60m", false ] ]);
        expect(leadsOf(entry)).toEqual([ "60m" ]);

        const calendar = createNote([ [ "reminder", "off", true ] ]);
        const child = createNote([ [ "startDate", "2027-03-16" ] ], calendar);
        expect(refusalOf(() => createEventReminder(child, { notifyInAdvanceMinutes: 60 })))
            .toBe("reminder-off");

        const parent = createNote([ [ "startDate", "2027-03-16" ], [ "reminder", "off", true ] ]);
        createNote([], parent);
        expect(refusalOf(() => createEventReminder(parent, { notifyInAdvanceMinutes: 60 })))
            .toBe("shared-labels");
    });

    it("turns on what an opt-out hid only with alsoTurnOn, which names those lead times", () => {
        const calendar = createNote([ [ "reminder", "", true ],
            [ "reminder:notifyInAdvance", "1d", true ] ]);
        const labels: LabelSpec[] = [ [ "startDate", "2027-03-16" ], [ "startTime", "10:00" ],
            [ "reminder", "off" ] ];
        const entry = createNote(labels, calendar);
        const call = (alsoTurnOn?: unknown) => () =>
            createEventReminder(entry, { notifyInAdvanceMinutes: 60, alsoTurnOn });
        expect(errorOf(call())).toMatchObject({ code: "other-reminders-off",
            leadTimes: [ { days: 1, minutes: 0 } ] });
        for (const alsoTurnOn of [ [ { days: 0, minutes: 60 } ], [ { days: 0, minutes: 1440 } ],
            [ { days: 1, minutes: 0 }, { days: 1, minutes: 0 } ] ]) {
            expect(refusalOf(call(alsoTurnOn))).toBe("other-reminders-off");
        }
        expect(refusalOf(call([ { days: 1, minutes: 0 } ]))).toBeNull();
        expect(userLabels(entry)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "startTime", "10:00", false ], [ "reminder:notifyInAdvance", "60m", false ] ]);
        expect(leadsOf(entry)).toEqual([ "60m", "1d" ]);

        // The reminder that comes back is the one asked for.
        const dayBefore = createNote(labels, calendar);
        expect(refusalOf(() => createEventReminder(dayBefore, { notifyInAdvanceMinutes: 1440 })))
            .toBeNull();
        expect(userLabels(dayBefore)).toEqual([ [ "startDate", "2027-03-16", false ],
            [ "startTime", "10:00", false ] ]);
        expect(leadsOf(dayBefore)).toEqual([ "1d" ]);

        // A lead time that waited for the flag comes on with it.
        const waiting = createNote([ [ "startDate", "2027-03-16" ],
            [ "reminder:notifyInAdvance", "2h" ] ]);
        expect(errorOf(() => createEventReminder(waiting, { notifyInAdvanceMinutes: 60 })))
            .toMatchObject({ code: "other-reminders-off",
                leadTimes: [ { days: 0, minutes: 120 } ] });
    });

    it("names a day and 24 hours apart, and refuses a lead time that changed since", () => {
        const calendar = createNote([ [ "reminder", "", true ],
            [ "reminder:notifyInAdvance", "1d", true ],
            [ "reminder:notifyInAdvance", "24h", true ] ]);
        const labels: LabelSpec[] = [ [ "startDate", "2026-03-29" ], [ "startTime", "10:00" ],
            [ "reminder", "off" ] ];
        const entry = createNote(labels, calendar);
        const both = [ { days: 1, minutes: 0 }, { days: 0, minutes: 1440 } ];
        expect(errorOf(() => createEventReminder(entry, { notifyInAdvanceMinutes: 60 })))
            .toMatchObject({ code: "other-reminders-off", leadTimes: both });
        run(() => createEventReminder(entry,
            { notifyInAdvanceMinutes: 60, alsoTurnOn: [ ...both ].reverse() }));
        expect(leadsOf(entry)).toEqual([ "60m", "1d", "1440m" ]);
        expect(dueTimesOf(entry, Date.UTC(2026, 2, 1))).toEqual([ "2026-03-29T06:00:00.000Z",
            "2026-03-28T08:00:00.000Z", "2026-03-28T07:00:00.000Z" ]);

        const dayCalendar = createNote([ [ "reminder", "", true ],
            [ "reminder:notifyInAdvance", "1d", true ] ]);
        const other = createNote(labels, dayCalendar);
        const call = () => createEventReminder(other,
            { notifyInAdvanceMinutes: 60, alsoTurnOn: [ { days: 1, minutes: 0 } ] });
        expect(errorOf(() => createEventReminder(other, { notifyInAdvanceMinutes: 60 })))
            .toMatchObject({ leadTimes: [ { days: 1, minutes: 0 } ] });
        setLabelValue(dayCalendar, "reminder:notifyInAdvance", "24h");
        expect(errorOf(call)).toMatchObject({ code: "other-reminders-off",
            leadTimes: [ { days: 0, minutes: 1440 } ] });
    });

    it("needs a start date, which a renamed label can give", () => {
        const plain = createNote();
        expect(refusalOf(() => createEventReminder(plain, {}))).toBe("no-start-date");
        const entry = createNote([ [ "calendar:startDate", "due" ], [ "due", "2027-03-16" ] ]);
        expect(run(() => createEventReminder(entry, {})).info).toStrictEqual({ noteId: entry,
            definition: `reminder:${entry}`, startDate: "2027-03-16" });
    });

    it("refuses an entry whose labels another note takes, and leaves that note's reminders", () => {
        for (const relation of [ "inherit", "template" ]) {
            const entry = createNote([ [ "startDate", "2027-03-16" ], [ "reminder", "" ] ]);
            const taker = createNote();
            addRelation(taker, relation, entry);
            const remindersOfTaker = run(() => listReminders(taker));
            expect(remindersOfTaker).toHaveLength(1);
            expect(refusalOf(() => createEventReminder(entry, { notifyInAdvanceMinutes: 60 })))
                .toBe("shared-labels");
            expect(run(() => listReminders(taker))).toStrictEqual(remindersOfTaker);
        }
    });

    it("refuses a write that moves the entry's date", () => {
        const entry = createNote([ [ "calendar:startDate", "reminder" ], [ "reminder", "off" ],
            [ "startDate", "2027-03-16" ] ]);
        const labels = ownedLabels(entry);
        expect(refusalOf(() => createEventReminder(entry, { notifyInAdvanceMinutes: 60 })))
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
            [ "reminder:notifyInAdvance", `${index + 1}m` ] as const);
        const owner = createNote([ [ "startDate", "2027-03-16" ], [ "reminder", "" ], ...leads ]);
        const calendar = createNote([ [ "reminder", "", true ],
            ...leads.map(([ name, value ]) => [ name, value, true ] as const) ]);
        const child = createNote([ [ "startDate", "2027-03-16" ] ], calendar);
        for (const entry of [ owner, child ]) {
            expect(refusalOf(() => createEventReminder(entry, { notifyInAdvanceMinutes: 60 })))
                .toBe("reminder-limit");
            expect(run(() => listReminders(entry))).toHaveLength(50);
        }
    });

    it("refuses a reminder whose key a separate reminder of the entry has", () => {
        const entry = createNote([ [ "startDate", "2026-12-11" ], [ "startTime", "10:00" ],
            [ "reminder", "2026-12-11 10:00 notifyInAdvance=60m" ] ]);
        expect(refusalOf(() => createEventReminder(entry, { notifyInAdvanceMinutes: 60 })))
            .toBe("already-defined");

        // Also a reminder that the call turns on beside the one asked for.
        const packing = createNote([ [ "startDate", "2026-12-11" ], [ "startTime", "10:00" ],
            [ "reminder", "" ], [ "reminder:notifyInAdvance", "1d" ], [ "reminder", "off" ],
            [ "reminder", "2026-12-11 10:00 notifyInAdvance=1d | Pack the bags" ] ]);
        expect(refusalOf(() => createEventReminder(packing,
            { notifyInAdvanceMinutes: 60, alsoTurnOn: [ { days: 1, minutes: 0 } ] })))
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
        for (const input of [ null, [], { description: "Call" }, { notifyInAdvanceMinutes: "60" },
            { alsoTurnOn: {} }, { alsoTurnOn: [ { days: 1 } ] },
            { alsoTurnOn: [ { days: "1", minutes: 0 } ] },
            { alsoTurnOn: [ { days: 1, minutes: 0, hours: 0 } ] } ]) {
            expect(refusalOf(() => createEventReminder(entry, input))).toBe("invalid-input");
        }
        for (const input of [ { notifyInAdvanceMinutes: 1.5 }, { notifyInAdvanceMinutes: -1 },
            { notifyInAdvanceMinutes: 527_041 }, { alsoTurnOn: [ { days: 366, minutes: 1 } ] },
            { alsoTurnOn: [ { days: 0.5, minutes: 0 } ] },
            { alsoTurnOn: [ { days: 0, minutes: -1 } ] } ]) {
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
        run(() => expect(() => createEventReminder(entry, { notifyInAdvanceMinutes: 60 }))
            .toThrow("injected"));
        vi.restoreAllMocks();
        expect(tableState()).toEqual(before);
        expect(ownedLabels(entry)).toEqual(labels);
        expect(run(() => listReminders(entry))).toEqual([]);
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
            { startDate: "2026-12-15", notifyInAdvanceMinutes: 2880 } ];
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
        expect(refusalOf(() => createEventReminder(weekly, { notifyInAdvanceMinutes: 60 },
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
                startDate: "2026-12-01" });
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
        const library = createNote([ [ "reminder", "2026-12-20 notifyInAdvance=24h | Library" ] ]);
        expect(refusalOf(() => createReminderEntry(library,
            { startDate: "2026-12-20", notifyInAdvanceMinutes: 1440, description: "Library" },
            { source: "program",
                updates: `reminder:${library}@2026-12-20 notifyInAdvance=24h | Library` })))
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
            [ "reminder:notifyInAdvance", "1d" ], [ "reminder:notifyInAdvance", "24h" ],
            [ "reminder", "2027-03-16 10:00 | Separate" ] ]);
        const entries = run(() => listReminderEntries(entry));
        expect(entries.map(({ info }) => info)).toStrictEqual(run(() => listReminders(entry)));
        expect(entries.map(({ info }) => info.notifyInAdvanceMinutes))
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

/** Makes the `count`th call of a method throw, and lets the others through. */
function failOnCall<T extends object>(target: T, method: keyof T & string, count: number) {
    const original = target[method] as (...args: unknown[]) => unknown;
    let calls = 0;
    vi.spyOn(target, method as never).mockImplementation(function (this: unknown,
        ...args: unknown[]) {
        calls++;
        if (calls === count) {
            throw new Error("injected");
        }
        return original.apply(this, args);
    } as never);
}
