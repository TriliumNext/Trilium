import "./index.css";

import { clsx } from "clsx";
import { useEffect, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import CollectionProperties from "../../note_bars/CollectionProperties";
import { Card, CardSection } from "../../react/Card";
import { useEffectiveReadOnly, useNoteContext } from "../../react/hooks/note_context";
import Icon from "../../react/Icon";
import NoItems from "../../react/NoItems";
import NoteLink from "../../react/NoteLink";
import { ViewModeProps } from "../interface";
import { getNotePath, NoteAttributes, NoteMenuButton } from "../legacy/ListOrGridView";
import { useFilteredNoteIds } from "../legacy/utils";
import TaskInputBar from "./TaskInputBar";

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
                                <TaskItem key={task.noteId} task={task} parentNote={note} />
                            ))}
                        </Card>
                    )
                    : <NoItems icon="bx bx-task" text={t("tasks_view.no-tasks")} />)}
            </div>
            {!isReadOnly && <TaskInputBar parentNote={note} />}
        </div>
    );
}

function TaskItem({ task, parentNote }: { task: FNote; parentNote: FNote }) {
    const notePath = getNotePath(parentNote, task);

    return (
        <CardSection
            className={clsx("nested-note-list-item", "task-item", "no-tooltip-preview", task.getColorClass(), {
                archived: task.isArchived
            })}
            highlightOnHover
        >
            <h5>
                <Icon className="note-icon" icon={task.getIcon()} />
                <NoteLink className="note-book-title" notePath={notePath} />
                <NoteAttributes note={task} />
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
