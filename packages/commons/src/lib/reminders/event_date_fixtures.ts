/**
 * @module
 *
 * Fixed cases for the dates of an event (requirement 37). The specs of the calendar and of the
 * reminder service read the same cases, so that the calendar draws an event at the time at which
 * its reminder is due.
 */

import type { TaskPlanLabel } from "./api.js";

/**
 * A completion of a repeating task that notifies when it is due. The Task List writes the labels,
 * and the reminder service gives the reminder one key before and after them.
 */
export interface TaskMoveFixture {
    name: string;
    /** The day of the completion. */
    today: string;
    labels: Record<string, string>;
    /** The labels of the dates that the completion writes. */
    written: Record<string, string>;
    key: string;
}

/** The labels of a note, and the start and the end that they mean (`normalizeEventDates()`). */
export interface EventDateFixture {
    name: string;
    labels: Record<string, string>;
    start: string;
    end: string | null;
}

/** An attribute of a tree fixture. */
export interface FixtureAttribute {
    attributeId: string;
    type: "label" | "relation";
    name: string;
    value: string;
    position: number;
    isInheritable: boolean;
}

/** A note of a tree fixture. Its parents and attributes are listed in the order of arrival. */
export interface FixtureNote {
    noteId: string;
    parents: { noteId: string; branchId: string }[];
    attributes: FixtureAttribute[];
}

/** A small tree in which two values of one date label reach a note. */
export interface EventTreeFixture {
    name: string;
    notes: FixtureNote[];
    /** The start date that counts for each note of the tree that is an event. */
    startDates: Record<string, string>;
}

/** A small tree, and the labels that a plan of the state of its note `task` is made from. */
export interface TaskLabelFixture {
    name: string;
    notes: FixtureNote[];
    labels: TaskPlanLabel[];
}

export const TASK_MOVE_FIXTURES: TaskMoveFixture[] = [
    {
        name: "a first completion",
        today: "2026-12-25",
        labels: {
            dueDate: "2026-12-25", taskRecurrence: "RRULE:FREQ=DAILY",
            "due:notifyBeforeStart": "1d"
        },
        written: {
            dueDate: "2026-12-26",
            taskSeries: "2026-12-25 RRULE:FREQ=DAILY 2026-12-26 RRULE:FREQ=DAILY"
        },
        key: "0X5FwMf2TgaH"
    },
    {
        name: "a second completion",
        today: "2026-12-26",
        labels: {
            dueDate: "2026-12-26", taskRecurrence: "RRULE:FREQ=DAILY",
            "due:notifyBeforeStart": "1d",
            taskSeries: "2026-12-25 RRULE:FREQ=DAILY 2026-12-26 RRULE:FREQ=DAILY"
        },
        written: {
            dueDate: "2026-12-27",
            taskSeries: "2026-12-25 RRULE:FREQ=DAILY 2026-12-27 RRULE:FREQ=DAILY"
        },
        key: "0X5FwMf2TgaH"
    },
    // The Task List reads no time from `9:00`, and a reminder does.
    ...[ "9:00", "09:00" ].map((dueTime) => ({
        name: `a due time of ${dueTime}`,
        today: "2026-12-25",
        labels: {
            dueDate: "2026-12-25", dueTime, taskRecurrence: "RRULE:FREQ=DAILY",
            "due:notifyBeforeStart": "1d"
        },
        written: {
            dueDate: "2026-12-26",
            taskSeries: "2026-12-25T09:00 RRULE:FREQ=DAILY 2026-12-26T09:00 RRULE:FREQ=DAILY"
        },
        key: "WryBgZID1KOw"
    })),
    {
        name: "a rule that counts",
        today: "2026-12-25",
        labels: { dueDate: "2026-12-25", taskRecurrence: "RRULE:FREQ=DAILY;COUNT=3" },
        written: {
            dueDate: "2026-12-26", taskRecurrence: "RRULE:FREQ=DAILY;COUNT=2",
            taskSeries: "2026-12-25 RRULE:FREQ=DAILY;COUNT=3 2026-12-26 RRULE:FREQ=DAILY;COUNT=2"
        },
        key: "H793KcxkdJzy"
    }
];

export const EVENT_DATE_FIXTURES: EventDateFixture[] = [
    {
        name: "a start date alone",
        labels: { startDate: "2026-12-16" },
        start: "2026-12-16",
        end: "2026-12-17"
    },
    {
        name: "a whole day with an end date",
        labels: { startDate: "2026-12-16", endDate: "2026-12-18" },
        start: "2026-12-16",
        end: "2026-12-19"
    },
    {
        name: "a start time without an end",
        labels: { startDate: "2026-12-16", startTime: "09:00" },
        start: "2026-12-16T09:00",
        end: null
    },
    {
        name: "an end time without an end date",
        labels: { startDate: "2026-12-16", startTime: "09:00", endTime: "10:30" },
        start: "2026-12-16T09:00",
        end: "2026-12-16T10:30"
    },
    {
        name: "a timed end before the start",
        labels: { startDate: "2026-12-16", startTime: "23:00", endTime: "01:00" },
        start: "2026-12-16T23:00",
        end: "2026-12-17T01:00"
    },
    {
        name: "a timed event over several days",
        labels: {
            startDate: "2026-12-16", endDate: "2026-12-18", startTime: "09:00", endTime: "17:00"
        },
        start: "2026-12-16T09:00",
        end: "2026-12-18T17:00"
    },
    {
        name: "an end date without an end time",
        labels: { startDate: "2026-12-16", endDate: "2026-12-18", startTime: "13:30" },
        start: "2026-12-16T13:30",
        end: "2026-12-18"
    },
    {
        name: "an end time without a start time",
        labels: { startDate: "2026-12-16", endTime: "10:00" },
        start: "2026-12-16",
        end: "2026-12-17T10:00"
    },
    {
        name: "a renamed label",
        labels: {
            "calendar:startDate": "deadline", deadline: "2026-12-20", startDate: "2026-12-16"
        },
        start: "2026-12-20",
        end: "2026-12-21"
    },
    {
        name: "a renamed label that is empty",
        labels: { "calendar:startDate": "deadline", deadline: "", startDate: "2026-12-16" },
        start: "2026-12-16",
        end: "2026-12-17"
    },
    {
        name: "renamed times",
        labels: {
            startDate: "2026-12-16",
            "calendar:startTime": "from",
            from: "08:15",
            "calendar:endTime": "until",
            until: "09:45"
        },
        start: "2026-12-16T08:15",
        end: "2026-12-16T09:45"
    },
    {
        name: "hours of one digit",
        labels: { startDate: "2026-12-16", startTime: "9:00", endTime: "9:30" },
        start: "2026-12-16T09:00",
        end: "2026-12-16T09:30"
    }
];

export const EVENT_TREE_FIXTURES: EventTreeFixture[] = [
    {
        // Froca sorts the parents by note ID, which puts 16 December first; the walk sorts them
        // by branch ID.
        name: "a clone under two parents that pass down two start dates",
        notes: [
            {
                noteId: "aParent",
                parents: [],
                attributes: [ label("aDate", "startDate", "2026-12-16", 0, true) ]
            },
            {
                noteId: "bParent",
                parents: [],
                attributes: [ label("bDate", "startDate", "2026-12-20", 0, true) ]
            },
            {
                noteId: "clone",
                parents: [
                    { noteId: "aParent", branchId: "zBranch" },
                    { noteId: "bParent", branchId: "aBranch" }
                ],
                attributes: []
            }
        ],
        startDates: { clone: "2026-12-20" }
    },
    {
        name: "a note that owns two start dates",
        notes: [
            {
                noteId: "byPosition",
                parents: [],
                attributes: [
                    label("late", "startDate", "2026-12-18", 20),
                    label("early", "startDate", "2026-12-17", 10)
                ]
            },
            {
                noteId: "byId",
                parents: [],
                attributes: [
                    label("x9", "startDate", "2026-12-19", 10),
                    label("x1", "startDate", "2026-12-21", 10)
                ]
            }
        ],
        startDates: { byPosition: "2026-12-17", byId: "2026-12-21" }
    },
    {
        name: "two notes that take each other as template, the date on the smaller ID",
        notes: [
            {
                noteId: "cycleA",
                parents: [],
                attributes: [
                    label("aStart", "startDate", "2026-12-22", 0),
                    relation("aToB", "template", "cycleB", 10)
                ]
            },
            {
                noteId: "cycleB",
                parents: [],
                attributes: [ relation("bToA", "template", "cycleA", 10) ]
            }
        ],
        startDates: { cycleA: "2026-12-22", cycleB: "2026-12-22" }
    },
    {
        name: "two notes that take each other as template, the date on the larger ID",
        notes: [
            {
                noteId: "loopA",
                parents: [],
                attributes: [ relation("loopAToB", "template", "loopB", 10) ]
            },
            {
                noteId: "loopB",
                parents: [],
                attributes: [
                    label("bStart", "startDate", "2026-12-23", 0),
                    relation("loopBToA", "template", "loopA", 10)
                ]
            }
        ],
        startDates: { loopA: "2026-12-23", loopB: "2026-12-23" }
    }
];

/**
 * The window and the backend each read these labels, and an answer to a notification is refused
 * where the two differ.
 */
export const TASK_LABEL_FIXTURES: TaskLabelFixture[] = [
    {
        name: "its own labels by position and ID, then those of its parents by branch ID",
        notes: [
            {
                noteId: "aList",
                parents: [],
                attributes: [
                    label("aState", "taskState", "doing", 0, true),
                    label("aDate", "dueDate", "2026-12-01", 10)
                ]
            },
            {
                noteId: "bList",
                parents: [],
                attributes: [
                    label("bDue", "due", "", 20, true),
                    label("bState", "taskState", "maybe", 10, true)
                ]
            },
            {
                noteId: "task",
                parents: [
                    { noteId: "aList", branchId: "zBranch" },
                    { noteId: "bList", branchId: "aBranch" }
                ],
                attributes: [
                    label("late", "reminder", "2026-12-20 09:00", 30),
                    label("x9", "dueDate", "2026-12-24", 10),
                    label("x1", "dueDate", "2026-12-21", 10),
                    label("other", "taskPriority", "high", 0),
                    label("early", "reminder", "off", 20, true)
                ]
            }
        ],
        labels: [
            planLabel("x1", "dueDate", "2026-12-21", 10),
            planLabel("x9", "dueDate", "2026-12-24", 10),
            planLabel("early", "reminder", "off", 20, { isInheritable: true }),
            planLabel("late", "reminder", "2026-12-20 09:00", 30),
            planLabel("bState", "taskState", "maybe", 10, { isInheritable: true, isOwned: false }),
            planLabel("bDue", "due", "", 20, { isInheritable: true, isOwned: false }),
            planLabel("aState", "taskState", "doing", 0, { isInheritable: true, isOwned: false })
        ]
    },
    {
        name: "the labels of its template last, and none from a cycle twice",
        notes: [
            {
                noteId: "task",
                parents: [],
                attributes: [
                    relation("toTemplate", "template", "template", 10),
                    label("time", "dueTime", "09:00", 20)
                ]
            },
            {
                noteId: "template",
                parents: [],
                attributes: [
                    relation("toTask", "inherit", "task", 0),
                    label("rule", "taskRecurrence", "RRULE:FREQ=DAILY", 20),
                    label("series", "taskSeries", "2026-12-01 RRULE:FREQ=DAILY", 10),
                    label("date", "dueDate", "2026-12-21", 30, true),
                    label("done", "taskCompletedDate", "", 40)
                ]
            }
        ],
        labels: [
            planLabel("time", "dueTime", "09:00", 20),
            planLabel("series", "taskSeries", "2026-12-01 RRULE:FREQ=DAILY", 10,
                { isOwned: false }),
            planLabel("rule", "taskRecurrence", "RRULE:FREQ=DAILY", 20, { isOwned: false }),
            planLabel("date", "dueDate", "2026-12-21", 30,
                { isInheritable: true, isOwned: false }),
            planLabel("done", "taskCompletedDate", "", 40, { isOwned: false })
        ]
    }
];

function planLabel(
    attributeId: string, name: TaskPlanLabel["name"], value: string, position: number,
    { isInheritable = false, isOwned = true }: Partial<TaskPlanLabel> = {}
): TaskPlanLabel {
    return { attributeId, name, value, position, isInheritable, isOwned };
}

function label(
    attributeId: string, name: string, value: string, position: number, isInheritable = false
): FixtureAttribute {
    return { attributeId, type: "label", name, value, position, isInheritable };
}

function relation(
    attributeId: string, name: string, value: string, position: number
): FixtureAttribute {
    return { attributeId, type: "relation", name, value, position, isInheritable: false };
}
