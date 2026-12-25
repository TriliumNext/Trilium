import type { TaskStateDef } from "@triliumnext/commons";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import { isIMEComposing } from "../../../services/shortcuts";
import { isMobile } from "../../../services/utils";
import {
    announceEmbeddedNoteClosing, EmbeddedNoteActions, EmbeddedNoteScope, EmbeddedNoteSurface,
    NoteColorAction, OpenNoteActions, useEmbeddedNoteContext
} from "../../EmbeddedNotePane";
import NoteDetail from "../../NoteDetail";
import { FLOATING_LAYER_SELECTOR } from "../../react/floating_layers";
import { useBodyClass } from "../../react/hooks/dom";
import { useNoteContext } from "../../react/hooks/note_context";
import {
    TaskCompletedDateField, TaskDueDateField, TaskDueNotificationField
} from "./TaskDueDate";
import { TaskPriorityField } from "./TaskPriority";
import { TaskRecurrenceField } from "./TaskRecurrence";
import { TaskReminderField } from "./TaskReminder";
import { TaskStateField } from "./TaskState";

/** The start of the ntxId of the pane's note context. */
const PANE_NTX_ID_PREFIX = "_tasks";

/**
 * The selected task beside the list: its title, the ways of opening it and of coloring it, its
 * state, its due date and the notification about it, how it repeats, its priority, its reminder and
 * its content, in a note context of its own (see `useEmbeddedNoteContext()`). Selecting another
 * task switches the note in the standing pane, which saves the one being edited. A phone shows it
 * as a dialog.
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
    const { noteContext: hostContext } = useNoteContext();
    const panelRef = useRef<HTMLDivElement>(null);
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

    // On mobile, the `Modal` handles Escape itself.
    useEffect(() => {
        const panel = panelRef.current;
        if (!task || !panel || isMobile()) return;

        // Escape inside a field or a popup is that control's own to answer.
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape" && !e.defaultPrevented && !isIMEComposing(e)
                && isEscapeForPanel(e.target, panel, !!hostContext?.isActive())) closePane();
        };
        // `OverlayPanel` stops the keys pressed inside it from reaching the window.
        panel.addEventListener("keydown", onKeyDown);
        window.addEventListener("keydown", onKeyDown);
        return () => {
            panel.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("keydown", onKeyDown);
        };
    }, [ task?.noteId, hostContext, closePane ]);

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
                panelRef={panelRef}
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
                <TaskDueNotificationField task={task} isReadOnly={isReadOnly} />
                <TaskRecurrenceField task={task} isReadOnly={isReadOnly} />
                <TaskPriorityField task={task} isReadOnly={isReadOnly} />
                <TaskReminderField task={task} isReadOnly={isReadOnly} />
                <NoteDetail />
            </EmbeddedNoteSurface>
        </EmbeddedNoteScope>
    );
}

/**
 * Whether an Escape pressed on `target` is for `panel`: one in the split that holds the panel, or
 * one outside the splits while that split is active (`isHostActive`). An Escape in a dialog or a
 * popup over the panel is not.
 */
function isEscapeForPanel(target: EventTarget | null, panel: HTMLElement, isHostActive: boolean) {
    if (!(target instanceof Element)) return isHostActive;

    const layer = target.closest(FLOATING_LAYER_SELECTOR);
    if (layer && !layer.contains(panel)) return false;

    const split = target.closest(".note-split");
    return split ? split.contains(panel) : panel.contains(target) || isHostActive;
}
