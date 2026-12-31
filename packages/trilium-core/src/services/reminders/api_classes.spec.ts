/** The methods of reminders for the class `due`, and for the reminders of a closed task. */
import type { SeenReminderLabel } from "@triliumnext/commons/src/lib/reminders/api.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import { getContext } from "../context.js";
import notes from "../notes.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import { readRaiseOutlook } from "./answers.js";
import {
    createEventReminder,
    createReminder,
    createReminderEntry,
    findReminders,
    formatReminderValue,
    listReminderEntries,
    listReminders,
    ReminderApiError,
    type ReminderWriteContext,
    removeReminder
} from "./api.js";
import { writeState } from "./state.js";

/** 06:00 on 14 December 2026 in the reminder zone. */
const WRITTEN = Date.UTC(2026, 11, 14, 4, 0, 0);
const HOUR = 60 * 60_000;
const PROGRAM: ReminderWriteContext = { source: "program" };

/** A label to add: its name, its value and whether it is inheritable. */
type LabelSpec = readonly [ string, string ] | readonly [ string, string, boolean ];

let containerId: string;

beforeEach(() => {
    vi.useFakeTimers({ now: WRITTEN, toFake: [ "Date" ] });
    containerId = run(() => getSql().transactional(() => {
        optionService.setOption("reminderTimeZone", "Europe/Bucharest");
        optionService.setOption("reminderAllDayTime", "09:00");
        return notes.createNewNote({
            parentNoteId: "root", title: "Reminder classes", content: "", type: "text"
        }).note.noteId;
    }));
});

afterEach(() => {
    vi.restoreAllMocks();
    run(() => getSql().transactional(() => becca.notes[containerId]?.deleteNote()));
    vi.useRealTimers();
});

describe("a reminder of the class due", () => {
    it("is written as a #due label, and returned with its class and its definition", () => {
        const noteId = createNote();
        const reminder = run(() => createReminder(noteId, { class: "due",
            startDate: "2026-12-25", description: "This is a second stage due date" }));
        expect(reminder).toStrictEqual({
            noteId, class: "due",
            definition: `due:${noteId}@2026-12-25 | This is a second stage due date`,
            notifyBefore: "start", startDate: "2026-12-25",
            description: "This is a second stage due date"
        });
        expect(labelsOf(noteId))
            .toEqual([ [ "due", "2026-12-25 | This is a second stage due date" ] ]);
        expect(run(() => listReminders(noteId))).toStrictEqual([ reminder ]);

        const all = { class: "due", startDate: "2026-12-28", startTime: "17:00",
            recurrence: "RRULE:FREQ=WEEKLY", description: "Rent", notifyBeforeStartMinutes: 120,
            priority: "high", snoozeMinutes: 5, askForReschedule: true } as const;
        expect(run(() => createReminder(noteId, all))).toMatchObject(all);
        expect(labelsOf(noteId)[1]).toEqual([ "due", "2026-12-28 17:00 RRULE:FREQ=WEEKLY "
            + "notifyBeforeStart=120m priority=high snooze=5m askForReschedule | Rent" ]);
        expect(formatReminderValue(all)).toBe(labelsOf(noteId)[1][1]);
        // A copy of the returned object is the same reminder.
        for (const copied of run(() => listReminders(noteId))) {
            expect(run(() => createReminder(noteId, copied))).toStrictEqual(copied);
        }
        expect(labelsOf(noteId)).toHaveLength(2);
    });

    it("keeps the default class out of the object, and takes its name", () => {
        const noteId = createNote();
        const fields = { startDate: "2026-12-25" };
        const reminder = run(() => createReminder(noteId, { ...fields, class: "reminder" }));
        expect(reminder).toStrictEqual({ noteId, definition: `reminder:${noteId}@2026-12-25`,
            notifyBefore: "start", ...fields });
        expect(run(() => createReminder(noteId, fields))).toStrictEqual(reminder);
        expect(labelsOf(noteId)).toEqual([ [ "reminder", "2026-12-25" ] ]);
    });

    it("refuses an unknown class and a field that the class lacks, and writes nothing", () => {
        const noteId = createNote([ [ "reminder", "2026-12-25" ], [ "due", "2026-12-25" ] ]);
        const fields = { class: "due", startDate: "2026-12-28" };
        const [ reminder, due ] = run(() => listReminders(noteId)).map(({ definition }) =>
            definition);
        const calls: (() => unknown)[] = [
            ...[ "task", "Due", "", null, 1, [ "due" ] ].map((name) => () =>
                createReminder(noteId, { ...fields, class: name })),
            () => createReminder(noteId, { ...fields, endDate: "2026-12-29" }),
            () => createReminder(noteId, { ...fields, endTime: "10:00" }),
            () => createReminder(noteId, { ...fields, notifyBeforeEndMinutes: 5 }),
            () => createReminder(noteId, { ...fields, notifyBeforeEndMinutes: "off" }),
            () => createReminder(noteId, { ...fields, trackOngoingProgress: false }),
            // The label that a program read must be of the class that it writes.
            () => createReminderEntry(noteId, fields, { ...PROGRAM, updates: reminder }),
            () => createReminderEntry(noteId, { startDate: "2026-12-28" },
                { ...PROGRAM, updates: due }),
            () => findReminders("2026-12-25", { class: "task" }),
            () => removeReminder(`task:${noteId}@2026-12-25`)
        ];
        for (const [ index, call ] of calls.entries()) {
            expect(refusalOf(call), String(index)).toBe("invalid-input");
        }
        // Left out, such a field is no part of the input.
        expect(run(() => createReminder(noteId, { ...fields, endDate: undefined })))
            .toMatchObject(fields);
    });

    it("stands beside the reminder of the same date, and a removal takes one of them", () => {
        const noteId = createNote([ [ "reminder", "2026-12-25" ], [ "due", "2026-12-25" ] ]);
        expect(run(() => listReminders(noteId))).toHaveLength(2);
        expect(run(() => removeReminder(`due:${noteId}@2026-12-25`))).toBe(true);
        expect(labelsOf(noteId)).toEqual([ [ "reminder", "2026-12-25" ] ]);
        expect(run(() => removeReminder(`due:${noteId}@2026-12-25`))).toBe(false);
        expect(run(() => removeReminder(`reminder:${noteId}@2026-12-25`))).toBe(true);
        expect(labelsOf(noteId)).toEqual([]);
    });

    it("rewrites its own label, and refuses one with the dates of the task", () => {
        const noteId = createNote([ [ "due", "" ], [ "dueDate", "2026-12-25" ],
            [ "due", "2026-12-28 | Old" ] ]);
        run(() => createReminder(noteId, { class: "due", startDate: "2026-12-28",
            description: "New" }));
        expect(labelsOf(noteId).at(-1)).toEqual([ "due", "2026-12-28 | New" ]);
        expect(refusalOf(() => createReminder(noteId, { class: "due",
            startDate: "2026-12-25" }))).toBe("already-defined");
        // The class `reminder` has no reminder of that date.
        expect(run(() => createReminder(noteId, { startDate: "2026-12-25" })))
            .toMatchObject({ startDate: "2026-12-25" });
    });

    it("refuses a copy of a series that moved, by its present dates and by its first ones", () => {
        const noteId = createNote([ [ "due", "" ], [ "dueDate", "2026-12-26" ],
            [ "taskRecurrence", "RRULE:FREQ=DAILY;COUNT=2" ],
            [ "taskSeries",
                "2026-12-25 RRULE:FREQ=DAILY;COUNT=3 2026-12-26 RRULE:FREQ=DAILY;COUNT=2" ] ]);
        const [ longhand ] = run(() => listReminders(noteId));
        expect(longhand).toMatchObject({ definition: `due:${noteId}`, startDate: "2026-12-26",
            recurrence: "RRULE:FREQ=DAILY;COUNT=2" });
        for (const copy of [ longhand, { class: "due", startDate: "2026-12-25",
            recurrence: "RRULE:FREQ=DAILY;COUNT=3" } ]) {
            expect(refusalOf(() => createReminder(noteId, copy))).toBe("already-defined");
        }
        expect(run(() => createReminder(noteId, { class: "due", startDate: "2026-12-27",
            recurrence: "RRULE:FREQ=DAILY;COUNT=1" }))).toMatchObject({ startDate: "2026-12-27" });
    });

    it("keeps the longhand of the class apart from that of the other", () => {
        const both: LabelSpec[] = [ [ "startDate", "2026-12-25" ], [ "reminder", "" ],
            [ "reminder:priority", "high" ], [ "dueDate", "2026-12-26" ], [ "due", "" ],
            [ "due:priority", "low" ], [ "due:notifyBeforeStart", "1d" ] ];
        const noteId = createNote(both);
        expect(run(() => removeReminder(`due:${noteId}`))).toBe(true);
        expect(labelsOf(noteId)).toEqual(both.filter(([ name ]) => !name.startsWith("due")
            || name === "dueDate"));
        expect(run(() => removeReminder(`due:${noteId}`))).toBe(false);
        expect(run(() => removeReminder(`reminder:${noteId}`))).toBe(true);
        expect(labelsOf(noteId)).toEqual([ [ "startDate", "2026-12-25" ],
            [ "dueDate", "2026-12-26" ] ]);

        // Below a list that notifies, the task opts out of its class alone.
        const list = createNote([ [ "due", "", true ], [ "reminder", "", true ] ]);
        const task = createNote([ [ "dueDate", "2026-12-26" ], [ "startDate", "2026-12-26" ] ],
            list);
        expect(run(() => removeReminder(`due:${task}`))).toBe(true);
        expect(labelsOf(task).at(-1)).toEqual([ "due", "off" ]);
        expect(run(() => listReminders(task)).map(({ definition }) => definition))
            .toEqual([ `reminder:${task}` ]);
    });

    it("refuses a removal by the labels that a client saw, once one of the class changed", () => {
        const noteId = createNote([ [ "dueDate", "2026-12-26" ], [ "due", "" ],
            [ "due:priority", "low" ], [ "notificationGroup", "Home" ] ]);
        const seen = becca.getNoteOrThrow(noteId).getOwnedAttributes("label")
            .filter(({ name }) => name !== "dueDate")
            .map(({ attributeId, name, value, isInheritable }) =>
                ({ attributeId, name, value, isInheritable }));
        const remove = (expected: SeenReminderLabel[]) =>
            run(() => removeReminder(`due:${noteId}`, false, expected));
        expect(seen).toHaveLength(3);
        expect(remove(seen.slice(1))).toBe(false);
        expect(remove(seen.map((label) => label.name === "due:priority"
            ? { ...label, value: "high" } : label))).toBe(false);
        // A label of the other class is none of these.
        run(() => becca.getNoteOrThrow(noteId).setLabel("reminder:priority", "high"));
        expect(remove(seen)).toBe(true);
    });
});

describe("the due date's own notification", () => {
    it("adds the flag and the lead time to a task, and turns its opt-out off", () => {
        const noteId = createNote([ [ "dueDate", "2026-12-25" ] ]);
        const { info } = run(() => createEventReminder(noteId, { class: "due",
            notifyBefore: "start", minutes: 1440 }));
        expect(info).toMatchObject({ class: "due", definition: `due:${noteId}`,
            startDate: "2026-12-25", notifyBeforeStartMinutes: 1440 });
        expect(labelsOf(noteId)).toEqual([ [ "dueDate", "2026-12-25" ], [ "due", "" ],
            [ "due:notifyBeforeStart", "1d" ] ]);

        const off = createNote([ [ "dueDate", "2026-12-25" ], [ "startDate", "2026-12-25" ],
            [ "due", "off" ], [ "reminder", "off" ] ]);
        run(() => createEventReminder(off, { class: "due", notifyBefore: "start", minutes: 0 }));
        const labels = labelsOf(off).map(([ name, value ]) => `${name}=${value}`);
        // The opt-out that went leaves its record, of this class.
        expect(labels.filter((label) => label.startsWith("reminder:activated="))).toEqual([
            expect.stringMatching(/=due:longhand 2026-12-14T/) ]);
        expect(labels).toHaveLength(5);
        expect(labels).toEqual(expect.arrayContaining(
            [ "dueDate=2026-12-25", "startDate=2026-12-25", "reminder=off", "due=" ]));
        expect(run(() => listReminders(off)).map(({ definition }) => definition))
            .toEqual([ `due:${off}` ]);
    });

    it("needs the date of its class, and has no notification about an end", () => {
        const event = createNote([ [ "startDate", "2026-12-25" ], [ "endDate", "2026-12-27" ] ]);
        const task = createNote([ [ "dueDate", "2026-12-25" ], [ "endDate", "2026-12-27" ] ]);
        const add = (noteId: string, input: object) => () =>
            createEventReminder(noteId, { notifyBefore: "start", minutes: 0, ...input });
        const eventCode = refusalOf(add(event, { class: "due" }));
        expect(eventCode).not.toBeNull();
        expect(refusalOf(add(task, {}))).toBe(eventCode);
        expect(refusalOf(add(task, { class: "due", notifyBefore: "end" }))).not.toBeNull();
        expect(refusalOf(add(task, { class: "event" }))).toBe("invalid-input");
        expect(labelsOf(task)).toHaveLength(2);
    });
});

describe("the reminders of a closed task", () => {
    const outlookOf = (noteId: string, index = 0) => run(() => readRaiseOutlook(
        listReminderEntries(noteId)[index].definition, { nowMs: Date.now() }));

    it("say that they are held back, but for a due date that repeats", () => {
        const noteId = createNote([ [ "due", "" ], [ "dueDate", "2026-12-25" ],
            [ "reminder", "2026-12-23 10:00 RRULE:FREQ=WEEKLY" ],
            [ "due", "2026-12-25 RRULE:FREQ=MONTHLY" ], [ "taskState", "done" ] ]);
        const listed = run(() => listReminders(noteId));
        expect(listed.map(({ class: name, isSuppressed }) => [ name, isSuppressed ])).toEqual([
            [ "due", true ], [ undefined, true ], [ "due", undefined ] ]);
        // The object can go back into the method that made it.
        for (const reminder of listed.slice(1)) {
            expect(run(() => createReminder(noteId, reminder))).toStrictEqual(reminder);
        }
        expect(run(() => findReminders("2026-12-25")).map(({ class: name, isSuppressed }) =>
            [ name, isSuppressed ])).toEqual([ [ "due", true ], [ "due", undefined ] ]);
        run(() => becca.getNoteOrThrow(noteId).setLabel("taskState", "doing"));
        expect(run(() => listReminders(noteId)).some(({ isSuppressed }) => isSuppressed))
            .toBe(false);
    });

    it("count as dismissed for a query once a snooze came back while the task was closed", () => {
        const noteId = createNote([ [ "due", "2026-12-14 RRULE:FREQ=WEEKLY" ] ]);
        const [ { definition } ] = run(() => listReminderEntries(noteId));
        const nowMs = WRITTEN + 4 * HOUR;
        const untilMs = nowMs + 2 * HOUR;
        run(() => writeState(noteId, { key: definition.key, occurrence: "2026-12-14",
            kind: "snoozed", answeredMs: WRITTEN + 3 * HOUR, untilMs, atMs: nowMs }));
        /** Which dates a query finds, with the dismissed ones and without. */
        const findAt = (timeMs: number) => {
            vi.setSystemTime(timeMs);
            return [ false, true ].map((includeDismissed) => run(() =>
                findReminders("2026-12-14 -> 2026-12-20", { class: "due", includeDismissed }))
                .filter((found) => found.noteId === noteId)
                .map(({ occurrence }) => `${occurrence?.date} ${occurrence?.isDismissed}`));
        };
        const open = [ [ "2026-12-14 false" ], [ "2026-12-14 false" ] ];
        const lost = [ [], [ "2026-12-14 true" ] ];
        const setState = (timeMs: number, state: string) => {
            vi.setSystemTime(timeMs);
            run(() => becca.getNoteOrThrow(noteId).setLabel("taskState", state));
        };
        expect(findAt(nowMs)).toEqual(open);

        setState(nowMs + HOUR, "done");
        // Reopened before its end, the snooze would still return.
        expect(findAt(untilMs - 1)).toEqual(open);
        expect(findAt(untilMs)).toEqual(lost);
        setState(untilMs + HOUR, "none");
        expect(findAt(untilMs + 2 * HOUR)).toEqual(lost);
    });

    it("are written by a program for a date ahead, and refused for one that passed", () => {
        const rows: [ string, boolean, string ][] = [
            [ "done", true, "suppressed" ], [ "none", false, "scheduled" ]
        ];
        for (const [ state, isSuppressed, outlook ] of rows) {
            const noteId = createNote([ [ "taskState", state ], [ "dueDate", "2026-12-25" ],
                [ "startDate", "2026-12-10" ] ]);
            const { info } = run(() => createReminderEntry(noteId,
                { startDate: "2026-12-20" }, PROGRAM));
            expect(info.isSuppressed ?? false, state).toBe(isSuppressed);
            expect(outlookOf(noteId), state).toBe(outlook);
            const due = run(() => createEventReminder(noteId,
                { class: "due", notifyBefore: "start", minutes: 60 }, PROGRAM));
            expect(due.info.isSuppressed ?? false, state).toBe(isSuppressed);

            for (const input of [ { startDate: "2026-12-10" },
                { class: "due", startDate: "2026-12-10" } ]) {
                expect(refusalOf(() => createReminderEntry(noteId, input, PROGRAM)), state)
                    .toBe("date-passed");
            }
            expect(refusalOf(() => createEventReminder(noteId,
                { notifyBefore: "start", minutes: 0 }, PROGRAM)), state).toBe("date-passed");
            // A series that began in the past goes on.
            const series = run(() => createReminderEntry(noteId, { class: "due",
                startDate: "2026-12-10", recurrence: "RRULE:FREQ=WEEKLY" }, PROGRAM));
            expect(series.info.isSuppressed, state).toBeUndefined();
        }
    });
});

function run<T>(callback: () => T): T {
    return getContext().init(callback);
}

/** A note under the container of the test, or under `parentNoteId`, with labels. */
function createNote(labels: readonly LabelSpec[] = [], parentNoteId = containerId) {
    return run(() => {
        const { note } = notes.createNewNote({
            parentNoteId, title: "Task", content: "", type: "text"
        });
        for (const [ name, value, isInheritable = false ] of labels) {
            note.addLabel(name, value, isInheritable);
        }
        return note.noteId;
    });
}

/** The labels that a note owns, by their position. */
function labelsOf(noteId: string) {
    return becca.getNoteOrThrow(noteId).getOwnedAttributes("label")
        .sort((a, b) => a.position - b.position)
        .map(({ name, value }) => [ name, value ]);
}

/** The code of a method's refusal, the tables checked unchanged; `null` when the call works. */
function refusalOf(call: () => unknown) {
    const before = getSql().getValue("SELECT MAX(id) FROM entity_changes");
    try {
        run(call);
    } catch (e) {
        if (!(e instanceof ReminderApiError)) {
            throw e;
        }
        expect(getSql().getValue("SELECT MAX(id) FROM entity_changes")).toBe(before);
        return e.code;
    }
    return null;
}
