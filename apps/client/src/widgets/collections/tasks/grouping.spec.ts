import { describe, expect, it, vi } from "vitest";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

import { buildNote } from "../../../test/easy-froca";
import { groupTasksByDueDate } from "./grouping";

describe("groupTasksByDueDate", () => {
    it("groups open tasks by due day and the done ones apart, in a fixed order without empty groups", () => {
        const tasks = [
            buildNote({ id: "gUndated", title: "Undated" }),
            buildNote({ id: "gUpcoming", title: "Upcoming", "#dueDate": "2026-12-30" }),
            buildNote({ id: "gDone", title: "Done", "#dueDate": "2026-12-01", "#taskState": "done" }),
            buildNote({ id: "gTomorrow", title: "Tomorrow", "#dueDate": "2026-12-22" }),
            buildNote({ id: "gToday", title: "Today", "#dueDate": "2026-12-21" }),
            buildNote({ id: "gOverdue", title: "Overdue", "#dueDate": "2026-12-20" }),
            buildNote({ id: "gInvalid", title: "Invalid", "#dueDate": "soon" })
        ];

        const groups = groupTasksByDueDate(tasks, "2026-12-21", "2026-12-22");

        expect(groups.map((group) => [ group.id, group.title, group.tasks.map((task) => task.noteId) ])).toEqual([
            [ "overdue", "tasks_view.group-overdue", [ "gOverdue" ] ],
            [ "today", "tasks_view.group-today", [ "gToday" ] ],
            [ "tomorrow", "tasks_view.group-tomorrow", [ "gTomorrow" ] ],
            [ "upcoming", "tasks_view.group-upcoming", [ "gUpcoming" ] ],
            [ "undated", "tasks_view.group-undated", [ "gUndated", "gInvalid" ] ],
            [ "completed", "tasks_view.group-completed", [ "gDone" ] ]
        ]);
        expect(groupTasksByDueDate([], "2026-12-21", "2026-12-22")).toEqual([]);
    });

    it("sorts a group by due date, the timed tasks of a day first, and otherwise keeps the order", () => {
        const tasks = [
            buildNote({ id: "sLate", title: "Late", "#dueDate": "2027-01-10" }),
            buildNote({ id: "sUntimed", title: "Untimed", "#dueDate": "2027-01-05" }),
            buildNote({ id: "sAfternoon", title: "Afternoon", "#dueDate": "2027-01-05", "#dueTime": "15:00" }),
            buildNote({ id: "sMorning", title: "Morning", "#dueDate": "2027-01-05", "#dueTime": "09:00" }),
            buildNote({ id: "sSameDayToo", title: "Untimed too", "#dueDate": "2027-01-05" })
        ];

        const [ upcoming ] = groupTasksByDueDate(tasks, "2026-12-21", "2026-12-22");

        expect(upcoming.tasks.map((task) => task.noteId))
            .toEqual([ "sMorning", "sAfternoon", "sUntimed", "sSameDayToo", "sLate" ]);
    });
});
