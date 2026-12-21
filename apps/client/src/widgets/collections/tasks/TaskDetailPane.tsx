import type { TaskStateDef } from "@triliumnext/commons";
import { useCallback, useEffect, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import { isIMEComposing } from "../../../services/shortcuts";
import {
    announceEmbeddedNoteClosing, EmbeddedNoteActions, EmbeddedNoteScope, EmbeddedNoteSurface,
    NoteColorAction, OpenNoteActions, useEmbeddedNoteContext
} from "../../EmbeddedNotePane";
import NoteDetail from "../../NoteDetail";
import { useBodyClass } from "../../react/hooks/dom";
import { TaskCompletedDateField, TaskDueDateField } from "./TaskDueDate";
import { TaskPriorityField } from "./TaskPriority";
import { TaskReminderField } from "./TaskReminder";
import { TaskStateField } from "./TaskState";

/** The start of the ntxId of the pane's note context. */
const PANE_NTX_ID_PREFIX = "_tasks";

/**
 * The selected task beside the list: its title, the ways of opening it and of coloring it, its
 * state, its due date, its priority, its reminder and its content, in a note context of its own (see `useEmbeddedNoteContext()`). Selecting another task
 * switches the note in the standing pane, which saves the one being edited. A phone shows it as a
 * dialog.
 *
 * @param taskIds the tasks of the list, which a link inside the pane selects instead of opening.
 */
export default function TaskDetailPane({ task, taskIds, taskStates, isReadOnly, onSelect }: {
    task: FNote | undefined;
    taskIds: string[];
    taskStates: TaskStateDef[];
    isReadOnly: boolean;
    onSelect(noteId: string | undefined): void;
}) {
    const { noteContext, component, ntxId } = useEmbeddedNoteContext(task, PANE_NTX_ID_PREFIX);
    const [ maximized, setMaximized ] = useState(false);
    useBodyClass("backdrop-open", maximized);

    // Resets the maximized state when the pane closes, so the pane reopens beside the list.
    useEffect(() => {
        if (!task) setMaximized(false);
    }, [ task ]);

    const closePane = useCallback(() => {
        void announceEmbeddedNoteClosing(component, ntxId);
        onSelect(undefined);
    }, [ component, ntxId, onSelect ]);

    const followLink = useCallback((noteId: string) => {
        if (!taskIds.includes(noteId)) return false;
        onSelect(noteId);
        return true;
    }, [ taskIds, onSelect ]);

    useEffect(() => {
        if (!task) return;

        // Escape inside a field or a popup is that control's own to answer.
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !e.defaultPrevented && !isIMEComposing(e)) closePane();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [ task?.noteId, closePane ]);

    if (!task) return null;

    return (
        <EmbeddedNoteScope component={component} noteContext={noteContext}>
            {maximized && <div className="task-detail-backdrop" onClick={() => setMaximized(false)} />}
            <EmbeddedNoteSurface
                note={task}
                panelClassName="task-detail-pane"
                docked
                sheetClassName="task-detail-sheet"
                bodyClassName="task-detail-pane-body"
                closeText={t("tasks_view.close-details")}
                maximize={{
                    maximized,
                    onChange: setMaximized,
                    expandText: t("tasks_view.expand-details"),
                    restoreText: t("tasks_view.restore-details")
                }}
                onClose={closePane}
                onFollowLink={followLink}
            >
                <EmbeddedNoteActions>
                    <OpenNoteActions note={task} />
                    {!isReadOnly && <NoteColorAction note={task} title={t("tasks_view.task-color")} />}
                </EmbeddedNoteActions>
                <TaskStateField task={task} states={taskStates} isReadOnly={isReadOnly} />
                <TaskCompletedDateField task={task} states={taskStates} isReadOnly={isReadOnly} />
                <TaskDueDateField task={task} isReadOnly={isReadOnly} />
                <TaskPriorityField task={task} isReadOnly={isReadOnly} />
                <TaskReminderField task={task} isReadOnly={isReadOnly} />
                <NoteDetail />
            </EmbeddedNoteSurface>
        </EmbeddedNoteScope>
    );
}
