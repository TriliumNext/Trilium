import type { ReminderInfo } from "@triliumnext/commons/src/lib/reminders/api.js";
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
    createReminder,
    findReminders,
    listReminders,
    ReminderApiError,
    removeReminder
} from "./api.js";
import { readNoteReminders } from "./definitions.js";
import { readState, type ReminderState, writeState } from "./state.js";

const SETTINGS = { zone: "Europe/Bucharest", allDayTime: "09:00" };
const WRITTEN = Date.UTC(2026, 11, 14, 4, 0, 0);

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
