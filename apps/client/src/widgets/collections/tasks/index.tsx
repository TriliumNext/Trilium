import "./index.css";

import { isReminderGrantLabel, isReminderServiceLabel } from "@triliumnext/commons/src/lib/builtin_attributes.js";
import type { TaskStateDef } from "@triliumnext/commons";
import { dayjs } from "@triliumnext/commons/src/lib/dayjs.js";
import {
    DONE_STATE_NAME, getClosedTaskStates, isCompletedTaskState, NONE_STATE_NAME
} from "@triliumnext/commons/src/lib/task_states.js";
import { clsx } from "clsx";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import type { CommandNames } from "../../../components/app_context";
import type FBranch from "../../../entities/fbranch";
import FNote from "../../../entities/fnote";
import { getArchiveMenuItems } from "../../../menus/context_menu_utils";
import NoteColorPicker from "../../../menus/custom-items/NoteColorPicker";
import link_context_menu from "../../../menus/link_context_menu";
import attributes from "../../../services/attributes";
import branches from "../../../services/branches";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import { claimLinkClick } from "../../../services/link";
import { getCreationDate, loadCreationDates } from "../../../services/note_dates";
import server from "../../../services/server";
import ws from "../../../services/ws";
import CollectionProperties from "../../note_bars/CollectionProperties";
import ActionButton from "../../react/ActionButton";
import { Card, CardSection } from "../../react/Card";
import Dropdown from "../../react/Dropdown";
import { FormListItem } from "../../react/FormList";
import { useTriliumEvent } from "../../react/hooks/events";
import { useNoteLabel, useNoteLabelBoolean } from "../../react/hooks/note";
import { useEffectiveReadOnly, useNoteContext } from "../../react/hooks/note_context";
import { useContextualShortcutHints } from "../../react/hooks/shortcuts";
import Icon from "../../react/Icon";
import NoItems from "../../react/NoItems";
import NoteLink from "../../react/NoteLink";
import { ViewModeProps } from "../interface";
import { getNotePath, NoteAttributes } from "../legacy/ListOrGridView";
import { useFilteredNoteIds } from "../legacy/utils";
import { groupTasks, parseTaskGrouping, parseTaskSortOrder, type TaskGrouping, type TaskSortOrder } from "./grouping";
import { getTaskListHints, ROW_CONTROLS, useTaskListKeyboard } from "./keyboard";
import { isTaskRecurrence } from "./recurrence";
import TaskDetailPane from "./TaskDetailPane";
import TaskDueDate, { buildDueDateMenuItem, readNow } from "./TaskDueDate";
import TaskInputBar from "./TaskInputBar";
import { buildPriorityMenuItem, getOverdueColorClass, parseTaskPriority, TaskPriorityIcon } from "./TaskPriority";
import { TaskRecurrenceIcon } from "./TaskRecurrence";
import TaskReminder, { useReminderNow } from "./TaskReminder";
import { buildStateMenuItem, setTaskState, TaskStateCheckbox, useTaskStates } from "./TaskState";
import TaskTitleEditor from "./TaskTitleEditor";

/** Labels a task row shows in its own controls rather than as badges. */
const HIDDEN_TASK_ATTRIBUTES = new Set([
    "taskState", "taskCompletedDate", "dueDate", "dueTime", "taskSeries", "color"
]);

/** What a Task List stores in its `viewConfig` attachment. */
export interface TasksViewConfig {
    /** Whether the _Completed_ group is folded under its heading. */
    completedCollapsed?: boolean;
}

export default function TasksView({
    note, noteIds: unfilteredNoteIds, viewConfig, saveConfig, isReadOnly: forcedReadOnly
}: ViewModeProps<TasksViewConfig>) {
    const noteIds = useFilteredNoteIds(note, unfilteredNoteIds);
    const tasks = useNotes(noteIds);
    const taskStates = useTaskStates();
    const now = useNow();
    const reminderNow = useReminderNow();
    const [ sortBy ] = useNoteLabel(note, "tasks:sortBy");
    const [ groupBy ] = useNoteLabel(note, "tasks:groupBy");
    const [ hasTreeSort ] = useNoteLabelBoolean(note, "sorted");
    const groups = useTaskGroups(tasks, taskStates, now.slice(0, 10), parseTaskGrouping(groupBy), parseTaskSortOrder(sortBy));
    const { noteContext } = useNoteContext();
    const isReadOnly = useEffectiveReadOnly(note, noteContext) || !!forcedReadOnly;
    // `#sorted=off` is how the tree turns a sort off, which `useNoteLabelBoolean()` reads as on.
    const canMoveTasks = !isReadOnly && note.type !== "search" && parseTaskSortOrder(sortBy) === "manual"
        && !(hasTreeSort && note.getLabelValue("sorted") !== "off");
    const [ isCompletedCollapsed, setCompletedCollapsed ] = useCompletedCollapsed(viewConfig, saveConfig, isReadOnly);
    const [ selectedNoteId, setSelectedNoteId ] = useState<string>();
    const [ renamedNoteId, setRenamedNoteId ] = useState<string>();
    const startRenaming = (task: FNote) => {
        if (task.isContentAvailable()) setRenamedNoteId(task.noteId);
    };
    const selectedTask = tasks?.find((task) => task.noteId === selectedNoteId);

    const viewRef = useRef<HTMLDivElement>(null);
    const rows = (groups ?? [])
        .filter((group) => group.id !== "completed" || !isCompletedCollapsed)
        .flatMap((group) => group.tasks.map((task) => ({ task, groupId: group.id })));
    const onKeyDown = useTaskListKeyboard({
        viewRef,
        rows,
        selectedNoteId,
        onSelect: (task) => setSelectedNoteId(task.noteId),
        ...(!isReadOnly && {
            onToggle: (task: FNote) => {
                const isDone = isCompletedTaskState(taskStates, task.getLabelValue("taskState"));
                void setTaskState(task, isDone ? NONE_STATE_NAME : DONE_STATE_NAME, taskStates);
            },
            onRename: startRenaming,
            onDelete: (task: FNote) => deleteTask(task, note)
        }),
        ...(canMoveTasks && {
            onMove: (task: FNote, step: -1 | 1) => {
                const group = groups?.find((candidate) => candidate.tasks.includes(task));
                if (!group || group.id === "completed") return;
                moveTask(task, group.tasks[group.tasks.indexOf(task) + step], step, note);
            }
        })
    });
    useContextualShortcutHints(getTaskListHints(!isReadOnly, canMoveTasks));

    // A task taken out of the collection takes the pane with it.
    useEffect(() => {
        if (selectedNoteId && !noteIds.includes(selectedNoteId)) setSelectedNoteId(undefined);
    }, [ selectedNoteId, noteIds ]);

    return (
        <div className="tasks-view" ref={viewRef}>
            <CollectionProperties note={note} />
            <div className="tasks-view-body">
                <div className="tasks-view-list" onKeyDown={onKeyDown}>
                    <div className="tasks-view-content">
                        {groups && (groups.length > 0
                            ? groups.map((group) => (
                                <Card
                                    key={group.id}
                                    className={clsx(group.id === "overdue" && getOverdueColorClass(),
                                        "nested-note-list", "task-group", `task-group-${group.id}`)}
                                    heading={groups.length > 1 || group.id === "completed" ? group.title : undefined}
                                    {...(group.id === "completed" && {
                                        count: group.tasks.length,
                                        isCollapsed: isCompletedCollapsed,
                                        onCollapsedChange: setCompletedCollapsed,
                                        actions: !isReadOnly && note.type !== "search"
                                            && <CompletedTasksMenu parentNote={note} tasks={group.tasks} />
                                    })}
                                >
                                    {group.tasks.map((task, index) => (
                                        <TaskItem
                                            key={task.noteId}
                                            task={task}
                                            parentNote={note}
                                            taskStates={taskStates}
                                            now={now}
                                            reminderNow={reminderNow}
                                            isReadOnly={isReadOnly}
                                            neighbours={canMoveTasks && group.id !== "completed"
                                                ? { previous: group.tasks[index - 1], next: group.tasks[index + 1] }
                                                : undefined}
                                            isSelected={task.noteId === selectedNoteId}
                                            onSelect={() => setSelectedNoteId(task.noteId)}
                                            isRenaming={!isReadOnly && task.noteId === renamedNoteId}
                                            onRename={() => startRenaming(task)}
                                            onRenamed={() => setRenamedNoteId(
                                                (current) => current === task.noteId ? undefined : current)}
                                        />
                                    ))}
                                </Card>
                            ))
                            : <NoItems icon="bx bx-task" text={t("tasks_view.no-tasks")} />)}
                    </div>
                    {!isReadOnly && note.type !== "search" && <TaskInputBar parentNote={note} />}
                </div>
                <TaskDetailPane
                    task={selectedTask}
                    taskIds={noteIds}
                    taskStates={taskStates}
                    isReadOnly={isReadOnly}
                    onSelect={setSelectedNoteId}
                />
            </div>
        </div>
    );
}

function TaskItem({
    task, parentNote, taskStates, now, reminderNow, isReadOnly, neighbours, isSelected, onSelect,
    isRenaming, onRename, onRenamed
}: {
    task: FNote;
    parentNote: FNote;
    taskStates: TaskStateDef[];
    /** The current time, `YYYY-MM-DDTHH:mm`, from `useNow()`. */
    now: string;
    /** The current time in the time zone of reminders, from `useReminderNow()`. */
    reminderNow: string;
    isReadOnly: boolean;
    /** The tasks before and after this one in its group, given only where tasks can be moved by hand. */
    neighbours?: TaskNeighbours;
    isSelected: boolean;
    onSelect(): void;
    /** Whether the row shows the editor of its title. */
    isRenaming: boolean;
    onRename(): void;
    /** Called once the title is saved or the renaming is canceled. */
    onRenamed(): void;
}) {
    const notePath = getNotePath(parentNote, task);
    const [ taskState ] = useNoteLabel(task, "taskState");
    const [ iconClass ] = useNoteLabel(task, "iconClass");
    // Read to paint the row again when the color changes.
    useNoteLabel(task, "color");
    const isDone = getClosedTaskStates(taskStates).has(taskState ?? "");
    const openMenu = (e: MouseEvent) => openTaskMenu(e, {
        task, parentNote, notePath, taskStates, isReadOnly, neighbours, onRename
    });

    return (
        <CardSection
            className={clsx("nested-note-list-item", "task-item", "no-tooltip-preview", task.getColorClass(), {
                archived: task.isArchived,
                done: isDone,
                selected: isSelected,
                renaming: isRenaming
            })}
            highlightOnHover
            tabIndex={0}
            onAction={(e) => {
                // A modified click on the title still opens the task as a link does elsewhere.
                if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                if (e.target instanceof Element && e.target.closest(ROW_CONTROLS)) return;
                claimLinkClick(e);
                onSelect();
            }}
            onContextMenu={(e) => {
                // Ctrl with a right-click opens the note in a popup, as on any link.
                if (e.ctrlKey || e.metaKey) return;
                e.preventDefault();
                // The task's menu replaces the plain menu of the title link.
                e.stopPropagation();
                openMenu(e);
            }}
        >
            <h5>
                <TaskStateCheckbox task={task} states={taskStates} disabled={isReadOnly} />
                {iconClass && <Icon className="note-icon" icon={task.getIcon()} />}
                <NoteLink
                    className="note-book-title"
                    containerClassName="task-item-title"
                    notePath={notePath}
                    noPreview
                />
                {isRenaming && <TaskTitleEditor task={task} onClose={onRenamed} />}
                <span className="task-item-details">
                    <NoteAttributes note={task} isExcluded={isHiddenTaskAttribute} />
                    <TaskRecurrenceIcon task={task} isDone={isDone} />
                    <TaskDueDate task={task} isDone={isDone} isReadOnly={isReadOnly} now={now} />
                    <TaskReminder
                        task={task}
                        isDone={isDone}
                        isReadOnly={isReadOnly}
                        now={reminderNow}
                    />
                </span>
                <TaskPriorityIcon task={task} isDone={isDone} />
                <TaskMenuButton onOpen={openMenu} />
            </h5>
        </CardSection>
    );
}

/**
 * Whether a task row leaves out the badge of the attribute `name`: its state, due date, color and
 * reminder labels, a `#taskPriority` whose `value` is a priority, and a `#taskRecurrence` that is empty
 * or that the task can follow.
 */
function isHiddenTaskAttribute(name: string, value: string | undefined) {
    return HIDDEN_TASK_ATTRIBUTES.has(name) || isReminderGrantLabel(name) || isReminderServiceLabel(name)
        || (name === "taskPriority" && !!parseTaskPriority(value))
        || (name === "taskRecurrence" && (!value || isTaskRecurrence(value)));
}

/** The button that opens the menu of a task. */
function TaskMenuButton({ onOpen }: { onOpen(e: MouseEvent): void }) {
    return (
        <ActionButton
            className="note-book-item-menu"
            icon="bx bx-dots-vertical-rounded"
            text=""
            onClick={(e) => {
                e.stopPropagation();
                onOpen(e);
            }}
        />
    );
}

/** The tasks shown right before and after a task in its group. */
interface TaskNeighbours {
    previous: FNote | undefined;
    next: FNote | undefined;
}

/**
 * Opens the note menu of a task, which adds renaming it, its state, due date and priority, moving it past
 * `neighbours` when given, duplicating, archiving and deleting it, and its color, unless the
 * collection is read-only.
 */
function openTaskMenu(e: MouseEvent, { task, parentNote, notePath, taskStates, isReadOnly, neighbours, onRename }: {
    task: FNote;
    parentNote: FNote;
    notePath: string;
    taskStates: TaskStateDef[];
    isReadOnly: boolean;
    neighbours?: TaskNeighbours;
    onRename(): void;
}) {
    const branch = getTaskBranch(task, parentNote);
    const moveItem = (title: string, uiIcon: string, neighbour: FNote | undefined, step: -1 | 1) => ({
        title,
        uiIcon,
        enabled: !!branch && !!neighbour && !!getTaskBranch(neighbour, parentNote),
        handler: () => moveTask(task, neighbour, step, parentNote)
    });
    void link_context_menu.openContextMenu(notePath, e, {}, null, isReadOnly ? [] : [
        { kind: "separator" },
        {
            title: t("tasks_view.rename"),
            uiIcon: "bx bx-rename",
            shortcut: "F2",
            enabled: task.isContentAvailable(),
            handler: onRename
        },
        buildStateMenuItem(task, taskStates),
        buildDueDateMenuItem(task),
        buildPriorityMenuItem(task),
        { kind: "separator" },
        ...(neighbours ? [
            moveItem(t("tasks_view.move-up"), "bx bx-up-arrow-alt", neighbours.previous, -1),
            moveItem(t("tasks_view.move-down"), "bx bx-down-arrow-alt", neighbours.next, 1),
            { kind: "separator" as const }
        ] : []),
        ...(branch ? [ {
            title: t("tasks_view.duplicate"),
            uiIcon: "bx bx-outline",
            handler: () => void duplicateTask(task, branch)
        } ] : []),
        ...getArchiveMenuItems<CommandNames>([ task ]),
        ...(branch ? [ {
            title: t("tasks_view.delete"),
            uiIcon: "bx bx-trash",
            handler: () => void deleteTask(task, parentNote)
        } ] : []),
        { kind: "separator" },
        { kind: "custom", componentFn: () => NoteColorPicker({ note: task }) }
    ]);
}

/**
 * The branch of `task` under `parentNote`. A saved search holds its results by virtual branches
 * that the server does not know, so a result goes by the first of its real places.
 */
function getTaskBranch(task: FNote, parentNote: FNote) {
    const realBranches = task.getParentBranches().filter((candidate) => !candidate.fromSearchNote);
    return realBranches.find((candidate) => candidate.parentNoteId === parentNote.noteId) ?? realBranches[0];
}

/** Moves `task` right before (`step` -1) or right after (1) `neighbour`, if there is one. */
function moveTask(task: FNote, neighbour: FNote | undefined, step: -1 | 1, parentNote: FNote) {
    const branchId = getTaskBranch(task, parentNote)?.branchId;
    const neighbourBranchId = neighbour && getTaskBranch(neighbour, parentNote)?.branchId;
    if (!branchId || !neighbourBranchId) return;
    void (step < 0 ? branches.moveBeforeBranch : branches.moveAfterBranch)([ branchId ], neighbourBranchId);
}

/** Deletes `task` after the confirmation of the delete dialog, and gives whether it was deleted. */
async function deleteTask(task: FNote, parentNote: FNote) {
    const branch = getTaskBranch(task, parentNote);
    return !!branch && await branches.deleteNotes([ branch.branchId ], false, false);
}

/** The ⋮ menu at the end of the _Completed_ heading, which acts on all of `tasks`. */
function CompletedTasksMenu({ parentNote, tasks }: { parentNote: FNote; tasks: FNote[] }) {
    const tasksToArchive = tasks.filter((task) => !task.isArchived);
    return (
        <Dropdown
            className="task-group-menu"
            buttonClassName="bx bx-dots-vertical-rounded"
            title={t("tasks_view.completed-tasks-menu")}
            iconAction
            hideToggleArrow
            placement="bottom-end"
            mobileBottomSheet
        >
            <FormListItem
                icon="bx bx-archive"
                disabled={tasksToArchive.length === 0}
                onClick={() => void archiveTasks(tasksToArchive)}
            >
                {t("tasks_view.archive-completed")}
            </FormListItem>
            <FormListItem icon="bx bx-trash" onClick={() => void deleteTasks(parentNote, tasks)}>
                {t("tasks_view.delete-completed")}
            </FormListItem>
        </Dropdown>
    );
}

/**
 * Deletes `tasks` from `parentNote` after the confirmation of the delete dialog, which offers to
 * delete their clones elsewhere too.
 */
function deleteTasks(parentNote: FNote, tasks: FNote[]) {
    const branchIds = tasks.flatMap((task) => task.getParentBranches()
        .find((branch) => branch.parentNoteId === parentNote.noteId)?.branchId ?? []);
    return branches.deleteNotes(branchIds, false, false);
}

/**
 * Adds `#archived` to `tasks` in one bulk action, which takes them out of a collection without
 * `#includeArchived`. The bulk action service loads on the first use, as its dialogs are not needed
 * before.
 */
async function archiveTasks(tasks: FNote[]) {
    const { executeBulkActions } = await import("../../../services/bulk_action");
    await executeBulkActions(
        tasks.map((task) => task.noteId), [ { name: "addLabel", labelName: "archived" } ], { silent: true });
}

/** Copies `task` into the parent of `branch`, right after it, and leaves the copy closed. */
async function duplicateTask(task: FNote, branch: FBranch) {
    const { branch: copy } = await server.post<{ branch: { branchId: string } }>(
        `notes/${task.noteId}/duplicate/${branch.parentNoteId}`);
    await ws.waitForMaxKnownEntityChangeId();
    await branches.moveAfterBranch([ copy.branchId ], branch.branchId);
}

/** The labels whose change can move a task to another group or another place in its group. */
const GROUPING_LABELS = [ "taskState", "taskCompletedDate", "dueDate", "dueTime", "taskPriority" ];

/**
 * `tasks` grouped by `groupBy` and sorted by `sortBy`, with due dates read relative to `today`
 * (`YYYY-MM-DD`), or `undefined` while they load. Regrouped when one of these changes or when the
 * state, the due date or the priority of a task changes.
 */
function useTaskGroups(
    tasks: FNote[] | undefined, taskStates: TaskStateDef[], today: string, groupBy: TaskGrouping, sortBy: TaskSortOrder
) {
    const [ version, setVersion ] = useState(0);
    const [ datesLoadedFor, setDatesLoadedFor ] = useState<FNote[]>();

    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        const isAffected = loadResults.getAttributeRows().some((attr) =>
            GROUPING_LABELS.includes(attr.name ?? "")
            && !!tasks?.some((task) => attributes.isAffecting(attr, task)))
            || (sortBy === "title" && !!tasks?.some((task) => loadResults.isNoteReloaded(task.noteId)));
        if (isAffected) setVersion((current) => current + 1);
    });

    useEffect(() => {
        if (sortBy !== "dateCreated" || !tasks) return;
        let active = true;
        const settle = () => {
            if (active) setDatesLoadedFor(tasks);
        };
        loadCreationDates(tasks.map((task) => task.noteId))
            .then(settle)
            .catch((error: unknown) => {
                console.error("Failed to load the task creation dates:", error);
                settle();
            });
        return () => {
            active = false;
        };
    }, [ tasks, sortBy ]);

    // Only the first load waits: a task that arrives later sorts as the newest until its date loads.
    const isWaitingForDates = sortBy === "dateCreated" && !datesLoadedFor;

    return useMemo(() => {
        if (!tasks || isWaitingForDates) return undefined;
        const tomorrow = dayjs(today).add(1, "day").format("YYYY-MM-DD");
        return groupTasks(tasks, today, tomorrow, taskStates, { groupBy, sortBy, creationDate: getCreationDate });
    }, [ tasks, taskStates, today, groupBy, sortBy, isWaitingForDates, datesLoadedFor, version ]);
}

/**
 * The current time on the user's clock, `YYYY-MM-DDTHH:mm`. Updated as each minute starts, and when
 * the page shows or gets the focus again, since timers do not run while the computer sleeps.
 */
function useNow() {
    const [ now, setNow ] = useState(readNow);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        function update() {
            setNow(readNow());
            clearTimeout(timer);
            timer = setTimeout(update, 60_000 - Date.now() % 60_000);
        }
        update();
        document.addEventListener("visibilitychange", update);
        window.addEventListener("focus", update);
        return () => {
            clearTimeout(timer);
            document.removeEventListener("visibilitychange", update);
            window.removeEventListener("focus", update);
        };
    }, []);

    return now;
}

/**
 * Whether the _Completed_ group is folded, and the function that folds or unfolds it. The state is
 * stored in the view's config, except in a read-only collection, where it lasts as long as the view.
 */
function useCompletedCollapsed(
    viewConfig: TasksViewConfig | undefined, saveConfig: (config: TasksViewConfig) => void, isReadOnly: boolean
): [ boolean, (isCollapsed: boolean) => void ] {
    const isStored = !!viewConfig?.completedCollapsed;
    const [ viewed, setViewed ] = useState<boolean>();
    if (isReadOnly) return [ viewed ?? isStored, setViewed ];
    return [ isStored, (isCollapsed) => saveConfig({ ...viewConfig, completedCollapsed: isCollapsed }) ];
}

/** The notes of `noteIds`, or `undefined` until they first load. */
function useNotes(noteIds: string[]) {
    const [ notes, setNotes ] = useState<FNote[]>();

    useEffect(() => {
        let active = true;
        void froca.getNotes(noteIds).then((result) => {
            if (active) {
                setNotes(result);
            }
        });
        return () => {
            active = false;
        };
    }, [ noteIds ]);

    return notes;
}
