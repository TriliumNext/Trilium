import "./index.css";

import { isReminderGrantLabel, isReminderServiceLabel } from "@triliumnext/commons/src/lib/builtin_attributes.js";
import { dayjs } from "@triliumnext/commons/src/lib/dayjs.js";
import { DONE_STATE_NAME } from "@triliumnext/commons/src/lib/task_states.js";
import { clsx } from "clsx";
import { useEffect, useMemo, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import NoteColorPicker from "../../../menus/custom-items/NoteColorPicker";
import link_context_menu from "../../../menus/link_context_menu";
import attributes from "../../../services/attributes";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import CollectionProperties from "../../note_bars/CollectionProperties";
import ActionButton from "../../react/ActionButton";
import { Card, CardSection } from "../../react/Card";
import FormCheckbox from "../../react/FormCheckbox";
import { useTriliumEvent } from "../../react/hooks/events";
import { useNoteLabel } from "../../react/hooks/note";
import { useEffectiveReadOnly, useNoteContext } from "../../react/hooks/note_context";
import Icon from "../../react/Icon";
import NoItems from "../../react/NoItems";
import NoteLink from "../../react/NoteLink";
import { ViewModeProps } from "../interface";
import { getNotePath, NoteAttributes } from "../legacy/ListOrGridView";
import { useFilteredNoteIds } from "../legacy/utils";
import { groupTasksByDueDate } from "./grouping";
import TaskDetailPane from "./TaskDetailPane";
import TaskDueDate, { buildDueDateMenuItem } from "./TaskDueDate";
import TaskInputBar from "./TaskInputBar";
import TaskReminder from "./TaskReminder";

/** Labels a task row shows in its own controls rather than as badges. */
const HIDDEN_TASK_ATTRIBUTES = new Set([ "taskState", "taskCompletedDate", "dueDate", "dueTime", "color" ]);

export default function TasksView({ note, noteIds: unfilteredNoteIds }: ViewModeProps<object>) {
    const noteIds = useFilteredNoteIds(note, unfilteredNoteIds);
    const tasks = useNotes(noteIds);
    const groups = useTaskGroups(tasks);
    const { noteContext } = useNoteContext();
    const isReadOnly = useEffectiveReadOnly(note, noteContext);
    const [ selectedNoteId, setSelectedNoteId ] = useState<string>();
    const selectedTask = tasks?.find((task) => task.noteId === selectedNoteId);

    // A task taken out of the collection takes the pane with it.
    useEffect(() => {
        if (selectedNoteId && !noteIds.includes(selectedNoteId)) setSelectedNoteId(undefined);
    }, [ selectedNoteId, noteIds ]);

    return (
        <div className="tasks-view">
            <CollectionProperties note={note} />
            <div className="tasks-view-body">
                <div className="tasks-view-list">
                    <div className="tasks-view-content">
                        {groups && (groups.length > 0
                            ? groups.map((group) => (
                                <Card
                                    key={group.id}
                                    className={clsx("nested-note-list", "task-group", `task-group-${group.id}`)}
                                    heading={groups.length > 1 ? group.title : undefined}
                                >
                                    {group.tasks.map((task) => (
                                        <TaskItem
                                            key={task.noteId}
                                            task={task}
                                            parentNote={note}
                                            isReadOnly={isReadOnly}
                                            isSelected={task.noteId === selectedNoteId}
                                            onSelect={() => setSelectedNoteId(task.noteId)}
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
                    isReadOnly={isReadOnly}
                    onSelect={setSelectedNoteId}
                />
            </div>
        </div>
    );
}

function TaskItem({ task, parentNote, isReadOnly, isSelected, onSelect }: {
    task: FNote;
    parentNote: FNote;
    isReadOnly: boolean;
    isSelected: boolean;
    onSelect(): void;
}) {
    const notePath = getNotePath(parentNote, task);
    const [ taskState ] = useNoteLabel(task, "taskState");
    const [ iconClass ] = useNoteLabel(task, "iconClass");
    // Read to paint the row again when the color changes.
    useNoteLabel(task, "color");
    const isDone = taskState === DONE_STATE_NAME;

    return (
        <CardSection
            className={clsx("nested-note-list-item", "task-item", "no-tooltip-preview", task.getColorClass(), {
                archived: task.isArchived,
                done: isDone,
                selected: isSelected
            })}
            highlightOnHover
            onAction={(e) => {
                // A modified click on the title still opens the task as a link does elsewhere.
                if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                if (e.target instanceof Element && e.target.closest(ROW_CONTROLS)) return;
                e.preventDefault();
                onSelect();
            }}
            onContextMenu={(e) => {
                // Ctrl with a right-click opens the note in a popup, as on any link.
                if (e.ctrlKey || e.metaKey) return;
                e.preventDefault();
                // The task's menu replaces the plain menu of the title link.
                e.stopPropagation();
                openTaskMenu(task, notePath, e, isReadOnly);
            }}
        >
            <h5>
                <FormCheckbox
                    label={<span className="visually-hidden">{task.title}</span>}
                    currentValue={isDone}
                    disabled={isReadOnly}
                    onChange={(checked) => setTaskCompleted(task, checked)}
                />
                {iconClass && <Icon className="note-icon" icon={task.getIcon()} />}
                <NoteLink className="note-book-title" containerClassName="task-item-title" notePath={notePath} />
                <NoteAttributes note={task} isExcluded={isHiddenTaskAttribute} />
                <TaskDueDate task={task} isDone={isDone} isReadOnly={isReadOnly} />
                <TaskReminder task={task} isDone={isDone} isReadOnly={isReadOnly} />
                <TaskMenuButton task={task} notePath={notePath} isReadOnly={isReadOnly} />
            </h5>
        </CardSection>
    );
}

/** Whether a task row leaves out the badge of the attribute `name`: its state, due date, color and reminder labels. */
function isHiddenTaskAttribute(name: string) {
    return HIDDEN_TASK_ATTRIBUTES.has(name) || isReminderGrantLabel(name) || isReminderServiceLabel(name);
}

/** The controls of a task row, whose clicks act on their own instead of selecting the task. */
const ROW_CONTROLS = "button, input, label, .dropdown";

/** The button that opens the menu of a task. */
function TaskMenuButton({ task, notePath, isReadOnly }: { task: FNote; notePath: string; isReadOnly: boolean }) {
    return (
        <ActionButton
            className="note-book-item-menu"
            icon="bx bx-dots-vertical-rounded"
            text=""
            onClick={(e) => {
                e.stopPropagation();
                openTaskMenu(task, notePath, e, isReadOnly);
            }}
        />
    );
}

/**
 * Opens the note menu of a task, which adds setting its due date and its color unless the
 * collection is read-only.
 */
function openTaskMenu(task: FNote, notePath: string, e: MouseEvent, isReadOnly: boolean) {
    void link_context_menu.openContextMenu(notePath, e, {}, null, isReadOnly ? [] : [
        { kind: "separator" },
        buildDueDateMenuItem(task),
        { kind: "separator" },
        { kind: "custom", componentFn: () => NoteColorPicker({ note: task }) }
    ]);
}

/** The labels whose change can move a task to another group. */
const GROUPING_LABELS = [ "taskState", "dueDate", "dueTime" ];

/**
 * `tasks` grouped by due date, or `undefined` while they load. Regrouped when the state or the due
 * date of a task changes.
 */
function useTaskGroups(tasks: FNote[] | undefined) {
    const [ version, setVersion ] = useState(0);

    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        const isAffected = loadResults.getAttributeRows().some((attr) =>
            GROUPING_LABELS.includes(attr.name ?? "")
            && !!tasks?.some((task) => attributes.isAffecting(attr, task)));
        if (isAffected) setVersion((current) => current + 1);
    });

    return useMemo(() => {
        if (!tasks) return undefined;
        const today = dayjs();
        const tomorrow = today.add(1, "day");
        return groupTasksByDueDate(tasks, today.format("YYYY-MM-DD"), tomorrow.format("YYYY-MM-DD"));
    }, [ tasks, version ]);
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

/**
 * Checks `task` off, writing `#taskState=done` and the local time as `#taskCompletedDate`, or
 * reopens it by removing both labels.
 */
export async function setTaskCompleted(task: FNote, completed: boolean) {
    if (completed) {
        await attributes.setLabel(task.noteId, "taskState", DONE_STATE_NAME);
        await attributes.setLabel(task.noteId, "taskCompletedDate", dayjs().format("YYYY-MM-DDTHH:mm"));
    } else {
        await attributes.removeOwnedLabelByName(task, "taskState");
        await attributes.removeOwnedLabelByName(task, "taskCompletedDate");
    }
}
