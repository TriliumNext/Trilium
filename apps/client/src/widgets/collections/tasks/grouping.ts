import type { TaskStateDef } from "@triliumnext/commons";
import { isCompletedTaskState } from "@triliumnext/commons/src/lib/task_states.js";

import type FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import { readCompletedDate } from "./TaskDueDate";
import { parseTaskPriority, TASK_PRIORITIES } from "./TaskPriority";

/** The ways `#tasks:groupBy` can group the open tasks of a task list. */
export const TASK_GROUPINGS = [ "dueDate", "priority", "none" ] as const;
export type TaskGrouping = typeof TASK_GROUPINGS[number];

/** The groups of each grouping, in the order they are shown; every grouping ends in `completed`. */
const GROUPS_OF = {
    dueDate: [ "overdue", "today", "tomorrow", "upcoming", "undated", "completed" ],
    priority: [ "high", "medium", "low", "no-priority", "completed" ],
    none: [ "open", "completed" ]
} as const;
export type TaskGroupId = typeof GROUPS_OF[TaskGrouping][number];

export interface TaskGroup {
    id: TaskGroupId;
    /** The heading of the group, or `undefined` for the open tasks of a list that is not grouped. */
    title: string | undefined;
    tasks: FNote[];
}

/** The orders `#tasks:sortBy` can give the open groups of a task list. */
export const TASK_SORT_ORDERS = [ "dueDate", "priority", "title", "dateCreated", "manual" ] as const;
export type TaskSortOrder = typeof TASK_SORT_ORDERS[number];

export interface TaskGroupingOptions {
    /** How the open tasks are grouped; `dueDate` by default. */
    groupBy?: TaskGrouping;
    /** The order of the open tasks within each group; `dueDate` by default. */
    sortBy?: TaskSortOrder;
    /**
     * The creation time of a task in milliseconds, or `undefined` while it is not loaded, which
     * sorts the task first under `dateCreated`.
     */
    creationDate?: (noteId: string) => number | undefined;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Groups the open tasks of `tasks` as `groupBy` says, with the tasks in a completed state of
 * `states` in a group of their own at the end:
 *
 * - `dueDate`: overdue (due before today), today, tomorrow, upcoming and undated;
 * - `priority`: high, medium, low and no priority;
 * - `none`: one group without a heading.
 *
 * The open groups are sorted by `sortBy`, and the completed group by when each task was completed,
 * the latest first. Tasks that tie keep the order of `tasks`. Empty groups are left out.
 *
 * @param today the current day on the user's clock, `YYYY-MM-DD`.
 * @param tomorrow the next day, `YYYY-MM-DD`.
 */
export function groupTasks(
    tasks: FNote[], today: string, tomorrow: string, states: TaskStateDef[],
    { groupBy = "dueDate", sortBy = "dueDate", creationDate = () => undefined }: TaskGroupingOptions = {}
): TaskGroup[] {
    const ids: readonly TaskGroupId[] = GROUPS_OF[groupBy];
    const groups = new Map<TaskGroupId, FNote[]>(ids.map((id) => [ id, [] ]));

    for (const task of tasks) {
        const id = isCompletedTaskState(states, task.getLabelValue("taskState"))
            ? "completed"
            : getOpenTaskGroup(task, groupBy, today, tomorrow);
        groups.get(id)?.push(task);
    }

    return ids
        .map((id) => {
            const groupTasks = groups.get(id) ?? [];
            return {
                id,
                title: id === "open" ? undefined : t(`tasks_view.group-${id}`),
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

/** The grouping `#tasks:groupBy` names, or `dueDate` for a missing or unknown value. */
export function parseTaskGrouping(value: string | null | undefined): TaskGrouping {
    return TASK_GROUPINGS.find((grouping) => grouping === value) ?? "dueDate";
}

function getOpenTaskGroup(task: FNote, groupBy: TaskGrouping, today: string, tomorrow: string): TaskGroupId {
    if (groupBy === "none") return "open";
    if (groupBy === "priority") return parseTaskPriority(task.getLabelValue("taskPriority")) ?? "no-priority";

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
 * - `dueDate`: due date, the undated tasks last, then priority from high to low with the tasks
 *   without one last, then due time, an untimed task after the timed ones of its day;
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
                const dueDate = getDueDate(task) ?? "~";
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
    const priority = parseTaskPriority(task.getLabelValue("taskPriority"));
    return priority ? TASK_PRIORITIES.length - 1 - TASK_PRIORITIES.indexOf(priority) : TASK_PRIORITIES.length;
}

function getDueDate(task: FNote) {
    const dueDate = task.getLabelValue("dueDate");
    return dueDate && DATE_PATTERN.test(dueDate) ? dueDate : undefined;
}
