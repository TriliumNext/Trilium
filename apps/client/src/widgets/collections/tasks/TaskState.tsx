import "./TaskState.css";

import type { AttributeChange, TaskStateDef } from "@triliumnext/commons";
import {
    CANCELLED_STATE_NAME, DEFAULT_TASK_STATES, DONE_STATE_NAME, getActiveTaskStates, getNextTaskState, isCompletedTaskState,
    NONE_STATE_NAME, TASK_STATES_CONTAINER_ID
} from "@triliumnext/commons/src/lib/task_states.js";
import { useEffect, useState } from "preact/hooks";

import type { CommandNames } from "../../../components/app_context";
import FNote from "../../../entities/fnote";
import contextMenu, { type MenuItem } from "../../../menus/context_menu";
import attributes from "../../../services/attributes";
import cssClassManager from "../../../services/css_class_manager";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import { canEditTaskStates, getTaskStateDefinitions, openCustomTaskStateConfig } from "../../../services/task_states";
import { menuName } from "../../../services/utils";
import FormDropdownList from "../../react/FormDropdownList";
import { useTriliumEvent } from "../../react/hooks/events";
import { useNoteLabel } from "../../react/hooks/note";
import { EventRow } from "../calendar/EventField";
import { buildClearChange, formatCompletedDate } from "./task_labels";
import { moveToNextOccurrence } from "./TaskRecurrence";

/**
 * The checkbox of a task in its state, drawn as the checkboxes of text notes are. A click checks the
 * task off or reopens it, a middle click steps to the next state, and a right-click opens a menu of
 * the states.
 */
export function TaskStateCheckbox({ task, states, disabled }: { task: FNote; states: TaskStateDef[]; disabled: boolean }) {
    const [ taskState ] = useNoteLabel(task, "taskState");
    const state = taskState || NONE_STATE_NAME;
    const stateTitle = states.find((def) => def.name === state)?.title ?? state;

    return (
        <input
            type="checkbox"
            className="tn-task-checkbox task-state-checkbox"
            data-trilium-task-state={state}
            checked={isCompletedTaskState(states, state)}
            disabled={disabled}
            title={stateTitle}
            aria-label={task.title}
            onChange={(e) => void toggleTask(e.currentTarget, task, states)}
            // A middle press would otherwise start the browser's scrolling by dragging.
            onMouseDown={(e) => e.button === 1 && e.preventDefault()}
            onAuxClick={(e) => {
                if (e.button !== 1) return;
                e.preventDefault();
                void setTaskState(task, getNextTaskState(states, state), states);
            }}
            onContextMenu={(e) => {
                e.preventDefault();
                // The menu of the states replaces the menu of the task row.
                e.stopPropagation();
                openTaskStateMenu(e, task, state, states);
            }}
        />
    );
}

/** Checks `task` off or reopens it, as its checkbox `input` was just set. */
async function toggleTask(input: HTMLInputElement, task: FNote, states: TaskStateDef[]) {
    const hasMoved = await setTaskState(task, input.checked ? DONE_STATE_NAME : NONE_STATE_NAME, states);
    // The state of an open task stays the same, so no render resets the checkbox.
    if (hasMoved) input.checked = false;
}

/** The state of `task` as a list of the states with their icons, for the task pane. */
export function TaskStateField({ task, states, isReadOnly }: { task: FNote; states: TaskStateDef[]; isReadOnly: boolean }) {
    const [ taskState ] = useNoteLabel(task, "taskState");
    const state = taskState || NONE_STATE_NAME;
    const offered = getActiveTaskStates(states);
    // A hidden or unknown state is listed too, so the field can show it.
    const listed = offered.some((def) => def.name === state)
        ? offered
        : [ ...offered, states.find((def) => def.name === state) ?? unknownState(state) ];
    const values = listed.map((def) => ({ ...def, iconClass: getStateIconClass(def) }));

    return (
        <EventRow icon="bx-list-check" title={t("tasks_view.status")} className="task-state-row">
            <FormDropdownList
                values={values}
                keyProperty="name"
                titleProperty="title"
                iconProperty="icon"
                iconClassNameProperty="iconClass"
                currentValue={state}
                onChange={(name) => void setTaskState(task, name, states)}
                disabled={isReadOnly}
                buttonProps={{ "aria-label": t("tasks_view.status") }}
            />
        </EventRow>
    );
}

/**
 * The task states as `getTaskStateDefinitions()` reads them, the defaults until they load. Read
 * again when a note under `_taskStates` changes.
 */
export function useTaskStates() {
    const [ states, setStates ] = useState(DEFAULT_TASK_STATES);
    const [ revision, setRevision ] = useState(0);

    useEffect(() => {
        let isActive = true;
        void getTaskStateDefinitions().then((definitions) => {
            if (isActive) setStates(definitions);
        });
        return () => {
            isActive = false;
        };
    }, [ revision ]);

    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        const isStateNote = (noteId: string | undefined) =>
            !!noteId && !!froca.getNoteFromCache(noteId)?.getParentNoteIds().includes(TASK_STATES_CONTAINER_ID);
        if (loadResults.getBranchRows().some((branch) => branch.parentNoteId === TASK_STATES_CONTAINER_ID)
            || loadResults.getNoteIds().some(isStateNote)
            || loadResults.getAttributeRows().some((attr) => isStateNote(attr.noteId))) {
            setRevision((current) => current + 1);
        }
    });

    return states;
}

/**
 * Puts `task` in the state `name`: `#taskState`, removed for `none`. Entering a completed state
 * from an open one writes the current time as `#taskCompletedDate`, and an open state removes it. The
 * state comes last, so that a `~runOnAttributeChange` script run for it finds the date up to date.
 *
 * A repeating task that would be completed moves to its next occurrence instead
 * (`moveToNextOccurrence()`), and the result is `true`. Cancelling it does not.
 */
export async function setTaskState(task: FNote, name: string, states: TaskStateDef[]): Promise<boolean> {
    const wasCompleted = isCompletedTaskState(states, task.getLabelValue("taskState"));
    const isCompleted = isCompletedTaskState(states, name);
    if (isCompleted && !wasCompleted && name !== CANCELLED_STATE_NAME && await moveToNextOccurrence(task)) {
        return true;
    }

    const changes: AttributeChange[] = [];
    if (isCompleted && !wasCompleted) {
        changes.push({ type: "label", name: "taskCompletedDate", value: formatCompletedDate() });
    } else if (!isCompleted) {
        changes.push(buildClearChange(task, "taskCompletedDate"));
    }
    changes.push(name === NONE_STATE_NAME
        ? buildClearChange(task, "taskState", NONE_STATE_NAME)
        : { type: "label", name: "taskState", value: name });

    await attributes.setAttributes(task.noteId, changes);
    return false;
}

/** The _Status_ item of a task's menu, whose submenu holds the states of the checkbox's menu. */
export function buildStateMenuItem(task: FNote, states: TaskStateDef[]): MenuItem<CommandNames> {
    return {
        title: t("tasks_view.status"),
        uiIcon: "bx bx-checkbox-checked",
        items: getStateMenuItems(task, task.getLabelValue("taskState") || NONE_STATE_NAME, states)
    };
}

/** Opens the menu of the states that a task can take, with the current one checked. */
function openTaskStateMenu(e: MouseEvent, task: FNote, current: string, states: TaskStateDef[]) {
    void contextMenu.show({
        x: e.pageX,
        y: e.pageY,
        items: getStateMenuItems(task, current, states),
        selectMenuItemHandler: () => {}
    });
}

/**
 * The states that a task can take, with `current` checked, then the item that edits them for a user
 * who can.
 */
function getStateMenuItems<T>(task: FNote, current: string, states: TaskStateDef[]): MenuItem<T>[] {
    const editItems: MenuItem<T>[] = canEditTaskStates() ? [
        { kind: "separator" },
        { title: t("tasks_view.edit-task-states"), uiIcon: "bx bx-pencil", handler: openCustomTaskStateConfig }
    ] : [];

    return [
        ...getActiveTaskStates(states).map((state) => ({
            title: menuName(state.title),
            uiIcon: state.icon,
            iconColorClass: getStateIconClass(state),
            checked: state.name === current,
            handler: () => void setTaskState(task, state.name, states)
        })),
        ...editItems
    ];
}

/** The class that tints the icon of `state` in its color, or `undefined` for a state without one. */
function getStateIconClass(state: TaskStateDef) {
    return state.color ? cssClassManager.createClassForColor(state.color) : undefined;
}

/** Stands in for a state that the definitions lack, as its name. */
function unknownState(name: string): TaskStateDef {
    return { name, title: name, icon: "bx bx-question-mark", markdownSymbol: "", isCompleted: false };
}
