import { useCallback, useEffect } from "preact/hooks";

import FNote from "../../../entities/fnote";
import NoteColorPicker from "../../../menus/custom-items/NoteColorPicker";
import { t } from "../../../services/i18n";
import {
    announceEmbeddedNoteClosing, EmbeddedNoteActions, EmbeddedNoteScope, EmbeddedNoteSurface,
    OpenNoteActions, useEmbeddedNoteContext
} from "../../EmbeddedNotePane";
import NoteDetail from "../../NoteDetail";
import { EventRow } from "../calendar/EventField";
import { TaskDueDateField } from "./TaskDueDate";
import { TaskReminderField } from "./TaskReminder";

/** The start of the ntxId of the pane's note context. */
const PANE_NTX_ID_PREFIX = "_tasks";

/**
 * The selected task beside the list: its title, the ways of opening it, its due date, its reminder,
 * its color and its content, in a note context of its own (see `useEmbeddedNoteContext()`). Selecting another task
 * switches the note in the standing pane, which saves the one being edited. A phone shows it as a
 * dialog.
 *
 * @param taskIds the tasks of the list, which a link inside the pane selects instead of opening.
 */
export default function TaskDetailPane({ task, taskIds, isReadOnly, onSelect }: {
    task: FNote | undefined;
    taskIds: string[];
    isReadOnly: boolean;
    onSelect(noteId: string | undefined): void;
}) {
    const { noteContext, component, ntxId } = useEmbeddedNoteContext(task, PANE_NTX_ID_PREFIX);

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
            if (e.key === "Escape" && !e.defaultPrevented) closePane();
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [ task?.noteId, closePane ]);

    if (!task) return null;

    return (
        <EmbeddedNoteScope component={component} noteContext={noteContext}>
            <EmbeddedNoteSurface
                note={task}
                panelClassName="task-detail-pane"
                docked
                sheetClassName="task-detail-sheet"
                bodyClassName="task-detail-pane-body"
                closeText={t("tasks_view.close-details")}
                onClose={closePane}
                onFollowLink={followLink}
            >
                <EmbeddedNoteActions>
                    <OpenNoteActions note={task} />
                </EmbeddedNoteActions>
                <TaskDueDateField task={task} isReadOnly={isReadOnly} />
                <TaskReminderField task={task} isReadOnly={isReadOnly} />
                {!isReadOnly && (
                    <EventRow icon="bx-palette" title={t("tasks_view.color")} className="task-color-row">
                        <NoteColorPicker note={task} />
                    </EventRow>
                )}
                <NoteDetail />
            </EmbeddedNoteSurface>
        </EmbeddedNoteScope>
    );
}
