import "./index.css";

import { DONE_STATE_NAME } from "@triliumnext/commons/src/lib/task_states.js";
import { clsx } from "clsx";
import { useEffect, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import CollectionProperties from "../../note_bars/CollectionProperties";
import { Card, CardSection } from "../../react/Card";
import FormCheckbox from "../../react/FormCheckbox";
import { useNoteLabel } from "../../react/hooks/note";
import { useEffectiveReadOnly, useNoteContext } from "../../react/hooks/note_context";
import Icon from "../../react/Icon";
import NoItems from "../../react/NoItems";
import NoteLink from "../../react/NoteLink";
import { ViewModeProps } from "../interface";
import { getNotePath, NoteAttributes, NoteMenuButton } from "../legacy/ListOrGridView";
import { useFilteredNoteIds } from "../legacy/utils";
import TaskInputBar from "./TaskInputBar";

/** Labels a task row shows in its own controls rather than as badges. */
const HIDDEN_TASK_ATTRIBUTES = [ "taskState" ];

export default function TasksView({ note, noteIds: unfilteredNoteIds }: ViewModeProps<object>) {
    const noteIds = useFilteredNoteIds(note, unfilteredNoteIds);
    const tasks = useNotes(noteIds);
    const { noteContext } = useNoteContext();
    const isReadOnly = useEffectiveReadOnly(note, noteContext);

    return (
        <div className="tasks-view">
            <CollectionProperties note={note} />
            <div className="tasks-view-content">
                {tasks && (tasks.length > 0
                    ? (
                        <Card className="nested-note-list">
                            {tasks.map((task) => (
                                <TaskItem key={task.noteId} task={task} parentNote={note} isReadOnly={isReadOnly} />
                            ))}
                        </Card>
                    )
                    : <NoItems icon="bx bx-task" text={t("tasks_view.no-tasks")} />)}
            </div>
            {!isReadOnly && <TaskInputBar parentNote={note} />}
        </div>
    );
}

function TaskItem({ task, parentNote, isReadOnly }: { task: FNote; parentNote: FNote; isReadOnly: boolean }) {
    const notePath = getNotePath(parentNote, task);
    const [ taskState, setTaskState ] = useNoteLabel(task, "taskState");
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
                    onChange={(checked) => setTaskState(checked ? DONE_STATE_NAME : null)}
                />
                <Icon className="note-icon" icon={task.getIcon()} />
                <NoteLink className="note-book-title" notePath={notePath} />
                <NoteAttributes note={task} exclude={HIDDEN_TASK_ATTRIBUTES} />
                <NoteMenuButton notePath={notePath} />
            </h5>
        </CardSection>
    );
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
