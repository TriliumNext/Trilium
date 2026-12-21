import type { TaskStateDef } from "@triliumnext/commons";
import { isCompletedTaskState } from "@triliumnext/commons/src/lib/task_states.js";

import type FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import { readCompletedDate } from "./TaskDueDate";
import { parseTaskPriority, TASK_PRIORITIES } from "./TaskPriority";

/** The groups of a task list, in the order they are shown. */
export const TASK_GROUPS = [ "overdue", "today", "tomorrow", "upcoming", "undated", "completed" ] as const;
export type TaskGroupId = typeof TASK_GROUPS[number];

export interface TaskGroup {
    id: TaskGroupId;
    title: string;
    tasks: FNote[];
}

/** The orders `#tasks:sortBy` can give the open groups of a task list. */
export const TASK_SORT_ORDERS = [ "dueDate", "priority", "title", "dateCreated", "manual" ] as const;
export type TaskSortOrder = typeof TASK_SORT_ORDERS[number];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Groups `tasks` by their due date: overdue (due before today), today, tomorrow, upcoming and
 * undated, with the tasks in a completed state of `states` in a group of their own whatever their
 * date. The open groups are sorted by `sortBy`, and the completed group by when each task was
 * completed, the latest first. Tasks that tie keep the order of `tasks`. Empty groups are left out.
 *
 * @param today the current day on the user's clock, `YYYY-MM-DD`.
 * @param tomorrow the next day, `YYYY-MM-DD`.
 * @param creationDate the creation time of a task in milliseconds, or `undefined` while it is not
 *        loaded, which sorts the task first under `dateCreated`.
 */
export function groupTasksByDueDate(
    tasks: FNote[], today: string, tomorrow: string, states: TaskStateDef[],
    sortBy: TaskSortOrder = "dueDate", creationDate: (noteId: string) => number | undefined = () => undefined
): TaskGroup[] {
    const groups = new Map<TaskGroupId, FNote[]>(TASK_GROUPS.map((id) => [ id, [] ]));

    for (const task of tasks) {
        groups.get(getTaskGroup(task, today, tomorrow, states))?.push(task);
    }

    return TASK_GROUPS
        .map((id) => {
            const groupTasks = groups.get(id) ?? [];
            return {
                id,
                title: t(`tasks_view.group-${id}`),
                tasks: id === "completed"
                    ? sortByCompletedDate(groupTasks)
                    : sortOpenTasks(groupTasks, sortBy, creationDate)
            };
        })
        .filter((group) => group.tasks.length > 0);
}

/** The order `#tasks:sortBy` names, or `dueDate` for a missing or unknown value. */
export function parseTaskSortOrder(value: string | null | undefined): TaskSortOrder {
    return TASK_SORT_ORDERS.find((order) => order === value) ?? "dueDate";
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

/**
 * `tasks` in the order `sortBy` names, with a stable sort so that tasks alike keep their order:
 *
 * - `dueDate`: due date, then priority from high to low with the tasks without one last, then due
 *   time, an untimed task after the timed ones of its day;
 * - `priority`: priority, then due date and time;
 * - `title`: title, with numbers in their natural order;
 * - `dateCreated`: the newest first, a task whose creation date is not loaded counting as the
 *   newest, since it is usually one just added;
 * - `manual`: the order of `tasks`.
 */
function sortOpenTasks(
    tasks: FNote[], sortBy: TaskSortOrder, creationDate: (noteId: string) => number | undefined
) {
    switch (sortBy) {
        case "manual":
            return tasks;
        case "title":
            return tasks.toSorted((a, b) => TITLE_COLLATOR.compare(a.title, b.title));
        case "dateCreated":
            return tasks.toSorted((a, b) =>
                (creationDate(b.noteId) ?? Infinity) - (creationDate(a.noteId) ?? Infinity) || 0);
        case "priority":
            return sortByKey(tasks, (task) => `${getPriorityRank(task)} ${getDueKey(task)}`);
        case "dueDate":
            return sortByKey(tasks, (task) => {
                const dueDate = getDueDate(task) ?? "";
                return `${dueDate} ${getPriorityRank(task)} ${task.getLabelValue("dueTime") || "~"}`;
            });
    }
}

/** Compares titles as the user reads them, so that "Task 10" sorts after "Task 2". */
const TITLE_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** `tasks` by the string `keyOf` gives each, in code-point order. */
function sortByKey(tasks: FNote[], keyOf: (task: FNote) => string) {
    const keys = new Map(tasks.map((task) => [ task, keyOf(task) ]));
    return tasks.toSorted((a, b) => {
        const keyA = keys.get(a) ?? "";
        const keyB = keys.get(b) ?? "";
        return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
    });
}

/**
 * The due date and time of a task as one key: an undated task after the dated ones, and an untimed
 * task after the timed ones of its day, as "~" sorts after every digit.
 */
function getDueKey(task: FNote) {
    return `${getDueDate(task) ?? "~"} ${task.getLabelValue("dueTime") || "~"}`;
}

/**
 * `tasks` by `#taskCompletedDate`, the latest first, then the tasks without a valid one. A stable
 * sort, so tasks completed alike keep their order.
 */
function sortByCompletedDate(tasks: FNote[]) {
    const keys = new Map(tasks.map((task) => {
        const completed = readCompletedDate(task.getLabelValue("taskCompletedDate"));
        return [ task, completed ? `${completed.date}T${completed.time ?? "00:00"}` : "" ];
    }));
    return tasks.toSorted((a, b) => {
        const keyA = keys.get(a) ?? "";
        const keyB = keys.get(b) ?? "";
        return keyA > keyB ? -1 : keyA < keyB ? 1 : 0;
    });
}

/** 0 for a high priority, up to 3 for none. */
function getPriorityRank(task: FNote) {
    const priority = parseTaskPriority(task.getLabelValue("priority"));
    return priority ? TASK_PRIORITIES.length - 1 - TASK_PRIORITIES.indexOf(priority) : TASK_PRIORITIES.length;
}

function getDueDate(task: FNote) {
    const dueDate = task.getLabelValue("dueDate");
    return dueDate && DATE_PATTERN.test(dueDate) ? dueDate : undefined;
}
