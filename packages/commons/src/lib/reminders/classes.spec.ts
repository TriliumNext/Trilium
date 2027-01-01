import { describe, expect, it } from "vitest";

import BUILTIN_ATTRIBUTES from "../builtin_attributes.js";
import { SEARCH_NOTE_PATH } from "../search_syntax.js";
import {
    DEFAULT_REMINDER_CLASS,
    findReminderClass,
    getReminderClass,
    hasReminderFlag,
    REMINDER_CLASSES,
    REMINDER_PARAMETERS
} from "./classes.js";
import { EVENT_LABELS } from "./event_dates.js";

const REGISTRY = new Map(BUILTIN_ATTRIBUTES
    .filter((attribute) => attribute.type === "label")
    .map((attribute) => [ attribute.name, attribute ]));

describe("the classes of reminders", () => {
    it("gives the class of an event every part", () => {
        const reminder = getReminderClass("reminder");
        expect(reminder).toBe(DEFAULT_REMINDER_CLASS);
        expect(reminder).toMatchObject({ isDefault: true, countsStart: false, seriesLabel: null });
        expect(Object.keys(reminder.labels)).toEqual(REMINDER_PARAMETERS);
        expect(reminder.noticeLabels).toEqual({
            start: [ "reminder:notifyBeforeStart", "reminder:notifyInAdvance" ],
            end: [ "reminder:notifyBeforeEnd" ]
        });
        expect(reminder.grantLabels).toEqual([ "reminder", "reminder:notifyBeforeStart",
            "reminder:notifyInAdvance", "reminder:notifyBeforeEnd", "reminder:priority",
            "reminder:snooze", "reminder:askForReschedule", "reminder:trackOngoingProgress",
            "reminder:description" ]);
        expect([ ...reminder.dateLabels ].sort()).toEqual([
            ...EVENT_LABELS, ...EVENT_LABELS.map((name) => `calendar:${name}`),
            "recurrenceException"
        ].sort());
    });

    it("gives the class of a due date no end, no exceptions and no names of the calendar", () => {
        const due = getReminderClass("due");
        expect(due).toMatchObject({ isDefault: false, countsStart: true });
        expect(due.labels).toEqual({
            notifyBeforeStart: "due:notifyBeforeStart", priority: "due:priority",
            snooze: "due:snooze", askForReschedule: "due:askForReschedule",
            description: "due:description"
        });
        expect(due.noticeLabels).toEqual({ start: [ "due:notifyBeforeStart" ], end: [] });
        expect(due.grantLabels).toEqual([ "due", "due:notifyBeforeStart", "due:priority",
            "due:snooze", "due:askForReschedule", "due:description" ]);
        expect(due.dateLabels).toEqual([ "dueDate", "dueTime", "taskRecurrence", "taskSeries" ]);
    });

    it("names labels of the registry, guards those that define a reminder, and no name twice",
        () => {
            const names = REMINDER_CLASSES.flatMap(({ grantLabels, dateLabels }) =>
                [ ...grantLabels, ...dateLabels ]);
            expect(new Set(names).size).toBe(names.length);
            for (const { grantLabels, dateLabels, searchFunction } of REMINDER_CLASSES) {
                for (const name of grantLabels) {
                    expect(REGISTRY.get(name)?.isDangerous, name).toBe(true);
                }
                for (const name of dateLabels) {
                    expect(REGISTRY.has(name), name).toBe(true);
                    expect(REGISTRY.get(name)?.isDangerous, name).toBeUndefined();
                }
                expect(SEARCH_NOTE_PATH.functions).toContain(searchFunction);
            }
        });

    it("finds a class by its name as written, which is also the name of its flag", () => {
        expect(findReminderClass("due")).toBe(getReminderClass("due"));
        expect(findReminderClass("reminder")).toBe(DEFAULT_REMINDER_CLASS);
        for (const name of [ "", "Due", "due:priority", "dueDate", "constructor" ]) {
            expect(findReminderClass(name), name).toBeNull();
        }
        expect(hasReminderFlag((name) => name === "due")).toBe(true);
        expect(hasReminderFlag((name) => name === "reminder")).toBe(true);
        expect(hasReminderFlag((name) => name === "dueDate")).toBe(false);
    });
});
