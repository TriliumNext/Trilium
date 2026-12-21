import type { TaskStateDef } from "@triliumnext/commons";
import { isCompletedTaskState } from "@triliumnext/commons/src/lib/task_states.js";

import type FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";

/** The groups of a task list, in the order they are shown. */
export const TASK_GROUPS = [ "overdue", "today", "tomorrow", "upcoming", "undated", "completed" ] as const;
export type TaskGroupId = typeof TASK_GROUPS[number];

export interface TaskGroup {
    id: TaskGroupId;
    title: string;
    tasks: FNote[];
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Groups `tasks` by their due date: overdue (due before today), today, tomorrow, upcoming and
 * undated, with the tasks in a completed state of `states` in a group of their own whatever their
 * date. Each group is sorted by
 * due date, a timed task before an untimed one on the same day, and otherwise keeps the order of
 * `tasks`. Empty groups are left out.
 *
 * @param today the current day on the user's clock, `YYYY-MM-DD`.
 * @param tomorrow the next day, `YYYY-MM-DD`.
 */
export function groupTasksByDueDate(
    tasks: FNote[], today: string, tomorrow: string, states: TaskStateDef[]
): TaskGroup[] {
    const groups = new Map<TaskGroupId, FNote[]>(TASK_GROUPS.map((id) => [ id, [] ]));

    for (const task of tasks) {
        groups.get(getTaskGroup(task, today, tomorrow, states))?.push(task);
    }

    return TASK_GROUPS
        .map((id) => ({ id, title: t(`tasks_view.group-${id}`), tasks: sortByDueDate(groups.get(id) ?? []) }))
        .filter((group) => group.tasks.length > 0);
}

function getTaskGroup(task: FNote, today: string, tomorrow: string, states: TaskStateDef[]): TaskGroupId {
    if (isCompletedTaskState(states, task.getLabelValue("taskState"))) return "completed";

    const dueDate = getDueDate(task);
    if (!dueDate) return "undated";
    if (dueDate < today) return "overdue";
    if (dueDate === today) return "today";
    if (dueDate === tomorrow) return "tomorrow";
    return "upcoming";
}

/** `tasks` by due date and time, a stable sort so tasks due alike keep their order. */
function sortByDueDate(tasks: FNote[]) {
    // "~" sorts after every time, so an untimed task follows the timed ones of its day.
    const keys = new Map(tasks.map((task) => [
        task, `${getDueDate(task) ?? ""} ${task.getLabelValue("dueTime") || "~"}`
    ]));
    return tasks.toSorted((a, b) => {
        const keyA = keys.get(a) ?? "";
        const keyB = keys.get(b) ?? "";
        return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
    });
}

function getDueDate(task: FNote) {
    const dueDate = task.getLabelValue("dueDate");
    return dueDate && DATE_PATTERN.test(dueDate) ? dueDate : undefined;
}
