import "./index.css";

import { dayjs } from "@triliumnext/commons/src/lib/dayjs.js";
import { DONE_STATE_NAME } from "@triliumnext/commons/src/lib/task_states.js";
import { clsx } from "clsx";
import { useEffect, useMemo, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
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
import TaskDueDate, { buildDueDateMenuItem } from "./TaskDueDate";
import TaskInputBar from "./TaskInputBar";

/** Labels a task row shows in its own controls rather than as badges. */
const HIDDEN_TASK_ATTRIBUTES = [ "taskState", "taskCompletedDate", "dueDate", "dueTime" ];

export default function TasksView({ note, noteIds: unfilteredNoteIds }: ViewModeProps<object>) {
    const noteIds = useFilteredNoteIds(note, unfilteredNoteIds);
    const groups = useTaskGroups(useNotes(noteIds));
    const { noteContext } = useNoteContext();
    const isReadOnly = useEffectiveReadOnly(note, noteContext);

    return (
        <div className="tasks-view">
            <CollectionProperties note={note} />
            <div className="tasks-view-content">
                {groups && (groups.length > 0
                    ? groups.map((group) => (
                        <Card
                            key={group.id}
                            className={clsx("nested-note-list", "task-group", `task-group-${group.id}`)}
                            heading={groups.length > 1 ? group.title : undefined}
                        >
                            {group.tasks.map((task) => (
                                <TaskItem key={task.noteId} task={task} parentNote={note} isReadOnly={isReadOnly} />
                            ))}
                        </Card>
                    ))
                    : <NoItems icon="bx bx-task" text={t("tasks_view.no-tasks")} />)}
            </div>
            {!isReadOnly && note.type !== "search" && <TaskInputBar parentNote={note} />}
        </div>
    );
}

function TaskItem({ task, parentNote, isReadOnly }: { task: FNote; parentNote: FNote; isReadOnly: boolean }) {
    const notePath = getNotePath(parentNote, task);
    const [ taskState ] = useNoteLabel(task, "taskState");
    const [ iconClass ] = useNoteLabel(task, "iconClass");
    const isDone = taskState === DONE_STATE_NAME;

    return (
        <CardSection
            className={clsx("nested-note-list-item", "task-item", "no-tooltip-preview", task.getColorClass(), {
                archived: task.isArchived,
                done: isDone
            })}
            highlightOnHover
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
                <NoteAttributes note={task} exclude={HIDDEN_TASK_ATTRIBUTES} />
                <TaskDueDate task={task} isDone={isDone} isReadOnly={isReadOnly} />
                <TaskMenuButton task={task} notePath={notePath} isReadOnly={isReadOnly} />
            </h5>
        </CardSection>
    );
}

/** The note menu of a task, which adds setting its due date unless the collection is read-only. */
function TaskMenuButton({ task, notePath, isReadOnly }: { task: FNote; notePath: string; isReadOnly: boolean }) {
    return (
        <ActionButton
            className="note-book-item-menu"
            icon="bx bx-dots-vertical-rounded"
            text=""
            onClick={(e) => {
                e.stopPropagation();
                void link_context_menu.openContextMenu(notePath, e, {}, null, isReadOnly
                    ? []
                    : [ { kind: "separator" }, buildDueDateMenuItem(task) ]);
            }}
        />
    );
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
        const taskIds = new Set(tasks?.map((task) => task.noteId));
        const isAffected = loadResults.getAttributeRows().some((attr) =>
            attr.noteId && taskIds.has(attr.noteId) && GROUPING_LABELS.includes(attr.name ?? ""));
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
