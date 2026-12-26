import { describe, expect, it, vi } from "vitest";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

import { DEFAULT_TASK_STATES } from "@triliumnext/commons/src/lib/task_states.js";

import { buildNote } from "../../../test/easy-froca";
import { useTimeZone } from "../../../test/time_zone";
import { groupTasks, parseTaskGrouping, parseTaskSortOrder, TASK_GROUPINGS, type TaskSortOrder } from "./grouping";

/** The default states, with one more that counts as completed. */
const STATES = [
    ...DEFAULT_TASK_STATES,
    { name: "shipped", title: "Shipped", markdownSymbol: "!", isCompleted: true, icon: "bx bx-rocket" }
];

describe("groupTasks", () => {
    useTimeZone("Europe/Bucharest");

    it("groups open tasks by due day and the completed ones apart, in a fixed order without empty groups", () => {
        const tasks = [
            buildNote({ id: "gUndated", title: "Undated" }),
            buildNote({ id: "gUpcoming", title: "Upcoming", "#dueDate": "2026-12-30" }),
            buildNote({ id: "gDone", title: "Done", "#dueDate": "2026-12-01", "#taskState": "done" }),
            buildNote({ id: "gShipped", title: "Shipped", "#dueDate": "2026-12-21", "#taskState": "shipped" }),
            buildNote({ id: "gDoing", title: "Doing", "#dueDate": "2026-12-21", "#taskState": "doing" }),
            buildNote({ id: "gTomorrow", title: "Tomorrow", "#dueDate": "2026-12-22" }),
            buildNote({ id: "gToday", title: "Today", "#dueDate": "2026-12-21" }),
            buildNote({ id: "gOverdue", title: "Overdue", "#dueDate": "2026-12-20" }),
            buildNote({ id: "gInvalid", title: "Invalid", "#dueDate": "soon" })
        ];

        const groups = groupTasks(tasks, "2026-12-21", "2026-12-22", STATES);

        expect(groups.map((group) => [ group.id, group.title, group.tasks.map((task) => task.noteId) ])).toEqual([
            [ "overdue", "tasks_view.group-overdue", [ "gOverdue" ] ],
            [ "today", "tasks_view.group-today", [ "gDoing", "gToday" ] ],
            [ "tomorrow", "tasks_view.group-tomorrow", [ "gTomorrow" ] ],
            [ "upcoming", "tasks_view.group-upcoming", [ "gUpcoming" ] ],
            [ "undated", "tasks_view.group-undated", [ "gUndated", "gInvalid" ] ],
            [ "completed", "tasks_view.group-completed", [ "gDone", "gShipped" ] ]
        ]);
        expect(groupTasks([], "2026-12-21", "2026-12-22", STATES)).toEqual([]);
    });

    it("puts a cancelled task with the completed ones, under every grouping and without its definition", () => {
        const cancelled = buildNote({ id: "gCancelled", title: "Cancelled", "#dueDate": "2026-12-01",
            "#taskPriority": "high", "#taskState": "cancelled" });
        for (const groupBy of TASK_GROUPINGS) {
            for (const states of [ STATES, STATES.filter(({ name }) => name !== "cancelled") ]) {
                const groups = groupTasks([ cancelled ], "2026-12-21", "2026-12-22", states, { groupBy });
                expect(groups.map(({ id }) => id), groupBy).toEqual([ "completed" ]);
            }
        }
    });

    it("sorts the completed tasks by when they were completed, the latest first, then those without a date", () => {
        const tasks = [
            buildNote({ id: "cUndated", title: "No date", "#taskState": "done", "#dueDate": "2026-11-01" }),
            buildNote({ id: "cOld", title: "Old", "#taskState": "done", "#taskCompletedDate": "2026-12-01T10:00" }),
            buildNote({ id: "cInvalid", title: "Invalid", "#taskState": "done", "#taskCompletedDate": "lately" }),
            buildNote({ id: "cRecent", title: "Recent", "#taskState": "shipped", "#taskCompletedDate": "2026-12-20T18:05" }),
            buildNote({ id: "cMorning", title: "Morning", "#taskState": "done", "#taskCompletedDate": "2026-12-20T08:00" })
        ];

        const [ completed ] = groupTasks(tasks, "2026-12-21", "2026-12-22", STATES);

        expect(completed.tasks.map((task) => task.noteId))
            .toEqual([ "cRecent", "cMorning", "cOld", "cUndated", "cInvalid" ]);
    });

    it("sorts the completed tasks by the moment, across zones and within a minute", () => {
        const done = (id: string, date: string) =>
            buildNote({ id, title: id, "#taskState": "done", "#taskCompletedDate": date });
        const tasks = [
            done("zBucharest", "2026-12-21T18:00:05+02:00"),
            done("zBucharestLater", "2026-12-21T18:00:40+02:00"),
            // 19:00 in Bucharest, without an offset.
            done("zLocal", "2026-12-21T19:00"),
            done("zNewYork", "2026-12-21T13:00:00-05:00")
        ];

        const [ completed ] = groupTasks(tasks, "2026-12-21", "2026-12-22", STATES);

        expect(completed.tasks.map((task) => task.noteId))
            .toEqual([ "zNewYork", "zLocal", "zBucharestLater", "zBucharest" ]);
    });

    it("sorts a group by due date, the timed tasks of a day first, and otherwise keeps the order", () => {
        const tasks = [
            buildNote({ id: "sLate", title: "Late", "#dueDate": "2027-01-10" }),
            buildNote({ id: "sUntimed", title: "Untimed", "#dueDate": "2027-01-05" }),
            buildNote({ id: "sAfternoon", title: "Afternoon", "#dueDate": "2027-01-05", "#dueTime": "15:00" }),
            buildNote({ id: "sMorning", title: "Morning", "#dueDate": "2027-01-05", "#dueTime": "09:00" }),
            buildNote({ id: "sSameDayToo", title: "Untimed too", "#dueDate": "2027-01-05" }),
            // An empty owned label overrides an inherited time.
            buildNote({ id: "sEmptied", title: "Emptied time", "#dueDate": "2027-01-05", "#dueTime": "" })
        ];

        const [ upcoming ] = groupTasks(tasks, "2026-12-21", "2026-12-22", STATES);

        expect(upcoming.tasks.map((task) => task.noteId))
            .toEqual([ "sMorning", "sAfternoon", "sUntimed", "sSameDayToo", "sEmptied", "sLate" ]);
    });

    it("sorts the tasks of a day by priority before their time, high to low, then those without one", () => {
        const tasks = [
            buildNote({ id: "pNone", title: "None", "#dueDate": "2027-01-05", "#dueTime": "08:00" }),
            buildNote({ id: "pUnknown", title: "Unknown", "#dueDate": "2027-01-05", "#taskPriority": "5" }),
            buildNote({ id: "pLow", title: "Low", "#dueDate": "2027-01-05", "#taskPriority": "low" }),
            buildNote({ id: "pHighLate", title: "High late", "#dueDate": "2027-01-05", "#dueTime": "17:00", "#taskPriority": "high" }),
            buildNote({ id: "pMedium", title: "Medium", "#dueDate": "2027-01-05", "#taskPriority": "medium" }),
            buildNote({ id: "pHighEarly", title: "High early", "#dueDate": "2027-01-05", "#dueTime": "09:00", "#taskPriority": "high" }),
            buildNote({ id: "pEarlierDay", title: "Earlier day", "#dueDate": "2027-01-04", "#taskPriority": "low" }),
            buildNote({ id: "pUndatedLow", title: "Undated low", "#taskPriority": "low" }),
            buildNote({ id: "pUndatedHigh", title: "Undated high", "#taskPriority": "high" })
        ];

        const [ upcoming, undated ] = groupTasks(tasks, "2026-12-21", "2026-12-22", STATES);

        expect(upcoming.tasks.map((task) => task.noteId)).toEqual([
            "pEarlierDay", "pHighEarly", "pHighLate", "pMedium", "pLow", "pNone", "pUnknown"
        ]);
        expect(undated.tasks.map((task) => task.noteId)).toEqual([ "pUndatedHigh", "pUndatedLow" ]);
    });

    it("sorts the open groups by the chosen order, keeping the completed group by completion date", () => {
        const tasks = [
            buildNote({ id: "oLowEarly", title: "Task 10", "#dueDate": "2027-01-04", "#taskPriority": "low" }),
            buildNote({ id: "oNoneLate", title: "éclair", "#dueDate": "2027-01-09" }),
            buildNote({ id: "oHighLate", title: "Task 2", "#dueDate": "2027-01-09", "#dueTime": "18:00", "#taskPriority": "high" }),
            buildNote({ id: "oHighMorning", title: "apple", "#dueDate": "2027-01-09", "#dueTime": "08:00", "#taskPriority": "high" }),
            buildNote({ id: "oDoneA", title: "Zebra", "#taskState": "done", "#taskCompletedDate": "2026-12-01T10:00" }),
            buildNote({ id: "oDoneB", title: "Ant", "#taskState": "done", "#taskCompletedDate": "2026-12-20T10:00" })
        ];
        // oHighLate's creation date is not loaded yet.
        const created = new Map([ [ "oLowEarly", 3000 ], [ "oNoneLate", 1000 ], [ "oHighMorning", 2000 ], [ "oDoneA", 9000 ] ]);
        const order = (sortBy: TaskSortOrder) => groupTasks(
            tasks, "2026-12-21", "2026-12-22", STATES, { sortBy, creationDate: (noteId) => created.get(noteId) }
        ).map((group) => [ group.id, group.tasks.map((task) => task.noteId) ]);

        expect(order("priority")).toEqual([
            [ "upcoming", [ "oHighMorning", "oHighLate", "oLowEarly", "oNoneLate" ] ],
            [ "completed", [ "oDoneB", "oDoneA" ] ]
        ]);
        expect(order("title")).toEqual([
            [ "upcoming", [ "oHighMorning", "oNoneLate", "oHighLate", "oLowEarly" ] ],
            [ "completed", [ "oDoneB", "oDoneA" ] ]
        ]);
        expect(order("dateCreated")).toEqual([
            [ "upcoming", [ "oHighLate", "oLowEarly", "oHighMorning", "oNoneLate" ] ],
            [ "completed", [ "oDoneB", "oDoneA" ] ]
        ]);
        expect(order("manual")).toEqual([
            [ "upcoming", [ "oLowEarly", "oNoneLate", "oHighLate", "oHighMorning" ] ],
            [ "completed", [ "oDoneB", "oDoneA" ] ]
        ]);
        expect(order("dueDate")).toEqual(
            groupTasks(tasks, "2026-12-21", "2026-12-22", STATES)
                .map((group) => [ group.id, group.tasks.map((task) => task.noteId) ]));
        expect(order("dueDate")[0]).toEqual([ "upcoming", [ "oLowEarly", "oHighMorning", "oHighLate", "oNoneLate" ] ]);
    });

    it("reads the sort order from its label, falling back to the due date for a missing or unknown one", () => {
        expect([ "priority", "title", "dateCreated", "manual", "dueDate", "dateModified", "", undefined, null ]
            .map(parseTaskSortOrder))
            .toEqual([ "priority", "title", "dateCreated", "manual", "dueDate", "dueDate", "dueDate", "dueDate", "dueDate" ]);
    });

    it("groups the open tasks by priority, sorted by due date within each with the undated ones last", () => {
        const tasks = [
            buildNote({ id: "rNoneUndated", title: "None undated" }),
            buildNote({ id: "rLowLater", title: "Low later", "#taskPriority": "low", "#dueDate": "2027-01-09" }),
            buildNote({ id: "rHighUndated", title: "High undated", "#taskPriority": "high" }),
            buildNote({ id: "rUnknown", title: "Unknown", "#taskPriority": "5", "#dueDate": "2026-12-20" }),
            buildNote({ id: "rHighOverdue", title: "High overdue", "#taskPriority": "high", "#dueDate": "2026-12-01" }),
            buildNote({ id: "rLowSooner", title: "Low sooner", "#taskPriority": "low", "#dueDate": "2027-01-02" }),
            buildNote({ id: "rDoneHigh", title: "Done high", "#taskPriority": "high", "#taskState": "done" })
        ];
        const groupsOf = (sortBy: TaskSortOrder) => groupTasks(
            tasks, "2026-12-21", "2026-12-22", STATES, { groupBy: "priority", sortBy }
        ).map((group) => [ group.id, group.title, group.tasks.map((task) => task.noteId) ]);

        expect(groupsOf("dueDate")).toEqual([
            [ "high", "tasks_view.group-high", [ "rHighOverdue", "rHighUndated" ] ],
            [ "low", "tasks_view.group-low", [ "rLowSooner", "rLowLater" ] ],
            [ "no-priority", "tasks_view.group-no-priority", [ "rUnknown", "rNoneUndated" ] ],
            [ "completed", "tasks_view.group-completed", [ "rDoneHigh" ] ]
        ]);
        expect(groupsOf("priority")).toEqual(groupsOf("dueDate"));
    });

    it("puts the open tasks in one untitled group when not grouped, the completed ones still apart", () => {
        const tasks = [
            buildNote({ id: "nUndatedHigh", title: "Undated high", "#taskPriority": "high" }),
            buildNote({ id: "nLater", title: "Later", "#dueDate": "2027-01-09" }),
            buildNote({ id: "nOverdue", title: "Overdue", "#dueDate": "2026-12-01" }),
            buildNote({ id: "nDone", title: "Done", "#taskState": "done" })
        ];

        const groups = groupTasks(tasks, "2026-12-21", "2026-12-22", STATES, { groupBy: "none" });

        expect(groups.map((group) => [ group.id, group.title, group.tasks.map((task) => task.noteId) ])).toEqual([
            [ "open", undefined, [ "nOverdue", "nLater", "nUndatedHigh" ] ],
            [ "completed", "tasks_view.group-completed", [ "nDone" ] ]
        ]);
    });

    it("reads the grouping from its label, falling back to the due date for a missing or unknown one", () => {
        expect([ "priority", "none", "dueDate", "state", "", undefined, null ].map(parseTaskGrouping))
            .toEqual([ "priority", "none", "dueDate", "dueDate", "dueDate", "dueDate", "dueDate" ]);
    });
});
