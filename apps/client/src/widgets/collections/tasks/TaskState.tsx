import "./TaskState.css";

import type { TaskStateDef } from "@triliumnext/commons";
import {
    TASK_PLAN_LABELS, type TaskPlanChange, type TaskPlanLabel, type TaskPlanLabelName
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { walkAttributes } from "@triliumnext/commons/src/lib/reminders/label_order.js";
import {
    CANCELLED_STATE_NAME, DEFAULT_TASK_STATES, describeTaskState, DONE_STATE_NAME,
    getActiveTaskStates, getNextTaskState, isClosingState, isCompletedTaskState, NONE_STATE_NAME,
    TASK_STATES_CONTAINER_ID, type TaskStateMeaning
} from "@triliumnext/commons/src/lib/task_states.js";
import { useEffect, useState } from "preact/hooks";

import type { CommandNames } from "../../../components/app_context";
import type FAttribute from "../../../entities/fattribute";
import FNote from "../../../entities/fnote";
import contextMenu, { type MenuItem } from "../../../menus/context_menu";
import attributes from "../../../services/attributes";
import cssClassManager from "../../../services/css_class_manager";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import { getTaskStateDefinitions, openCustomTaskStateConfig } from "../../../services/task_states";
import { menuName } from "../../../services/utils";
import FormDropdownList from "../../react/FormDropdownList";
import { useTriliumEvent } from "../../react/hooks/events";
import { useNoteLabel } from "../../react/hooks/note";
import { EventRow } from "../calendar/EventField";
import { toWalkNote } from "../reminder_model";
import { isTaskRecurrence } from "./recurrence";
import { formatCompletedDate, planClearChange, readPlanLabel } from "./task_labels";
import { formatDueDate, readNow } from "./TaskDueDate";
import {
    type AnsweredRound, planLastDate, planTaskMove, showTaskMove, type TaskMove
} from "./TaskRecurrence";
import { writeReminder } from "./TaskReminder";

/** What a state does to a task. */
export interface TaskStatePlan {
    /** The label changes in the order of their writes, the state last. */
    changes: TaskPlanChange[];
    /** The next due date, where the state moves a repeating task. */
    next?: TaskMove["next"];
    /** Whether the state closes a repeating task because no date is left. */
    endsSeries: boolean;
}

const PLAN_LABEL_NAMES: ReadonlySet<string> = new Set(TASK_PLAN_LABELS);

/**
 * The checkbox of a task in its state, drawn as the checkboxes of text notes are. A click checks the
 * task off or reopens it, a middle click steps to the next state (`getStateAfter()`), and a
 * right-click opens a menu of the states.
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
                void setTaskState(task, getStateAfter(task, state, states), states);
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
    try {
        const hasMoved = await setTaskState(task, input.checked ? DONE_STATE_NAME : NONE_STATE_NAME, states);
        // The state of an open task stays the same, so no render resets the checkbox.
        if (hasMoved) input.checked = false;
    } catch (error) {
        input.checked = isCompletedTaskState(states, task.getLabelValue("taskState"));
        throw error;
    }
}

/**
 * The state that a middle click takes `task` to from `current`. The states that would move a
 * repeating task to its next date are skipped, as the move resets the state and the states after
 * them could not be reached. They are not skipped when no other state is left to step to.
 */
function getStateAfter(task: FNote, current: string, states: TaskStateDef[]) {
    const labels = toPlanLabels(task, task.getAttributes());
    const from = describeTaskState(states, current);
    const staying = states.filter(({ name }) => name === current
        || !planTaskState(labels, from, describeTaskState(states, name)).next);
    const next = getNextTaskState(staying, current);
    return next === current ? getNextTaskState(states, current) : next;
}

/** The state of `task` as a list of the states with their icons, for the task pane. */
export function TaskStateField({ task, states, isReadOnly }: { task: FNote; states: TaskStateDef[]; isReadOnly: boolean }) {
    const [ taskState ] = useNoteLabel(task, "taskState");
    const state = taskState || NONE_STATE_NAME;
    const values = listTaskStates(states, state)
        .map((def) => ({ ...def, iconClass: getStateIconClass(def) }));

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
 * Puts `task` in the state `name` by the plan of `planTaskState()`. A task that moves to its next
 * date instead gets a message that offers to undo the move, and the result is `true`.
 */
export async function setTaskState(task: FNote, name: string, states: TaskStateDef[]): Promise<boolean> {
    // The first label of a name is the one that the row shows and that a change by name writes.
    const labels = toPlanLabels(task, task.getAttributes());
    const { changes, next } = planTaskState(labels,
        describeTaskState(states, readStateName(labels)), describeTaskState(states, name),
        undefined, readTaskLabels(task));
    await writeTaskChanges(task, labels, changes);
    if (!next) return false;

    const date = formatDueDate(next.date, next.time, readNow().slice(0, 10));
    showTaskMove(task, t("tasks_view.next-occurrence", { date }), () => {
        const previous = changes.map((change) => ({
            ...change, value: findOwnLabel(labels, change)?.value ?? null
        }));
        void writeTaskChanges(task, labels, previous);
    });
    return true;
}

/**
 * The labels that reach `task` and that a plan of its state is made from, in the order of the walk,
 * in which the reminders read them too.
 */
export function readTaskLabels(task: FNote): TaskPlanLabel[] {
    return toPlanLabels(task, walkAttributes(toWalkNote(task)) ?? task.getAttributes());
}

/** The name of the state that a task has, `none` without one. */
export function readStateName(labels: TaskPlanLabel[]) {
    return readPlanLabel(labels, "taskState") || NONE_STATE_NAME;
}

/**
 * What the state `to` does to a task in the state `from`, from the task's labels alone.
 *
 * It sets `#taskState`, removed for `none`. Entering a completed state from an open one writes the
 * current time as `#taskCompletedDate`, and an open state removes it. The state comes last, so that
 * a `~runOnAttributeChange` script run for it finds the date up to date.
 *
 * A repeating task that has a next date moves there instead and stays open: in the list, a
 * completed state moves a task that is not completed, and _Cancelled_ one that is open. The answer
 * to a notification, with its `round`, moves the task also when it is closed already, closes it at
 * the last date of its rule where no next date is left, and does not write the state that the task
 * has.
 *
 * @param walked the labels in the order of the walk, where `labels` has another one.
 */
export function planTaskState(
    labels: TaskPlanLabel[],
    from: Pick<TaskStateMeaning, "name" | "isCompleted">,
    to: Pick<TaskStateMeaning, "name" | "isCompleted">,
    round?: AnsweredRound,
    walked = labels
): TaskStatePlan {
    const isSkip = to.name === CANCELLED_STATE_NAME;
    const isClosed = from.isCompleted || (isSkip && from.name === CANCELLED_STATE_NAME);
    const isMove = isClosingState(to) && (!!round || !isClosed);
    const move = isMove ? planTaskMove(labels, isSkip, round, walked) : null;
    const clearedState = planClearChange(labels, "taskState", NONE_STATE_NAME);
    const clearedDate = planClearChange(labels, "taskCompletedDate");
    if (move) {
        const changes = [ ...move.changes, clearedDate, clearedState ];
        return { changes, next: move.next, endsSeries: false };
    }
    const lastDate = isMove && round ? planLastDate(labels, round) : [];
    if (round && from.name === to.name) {
        return { changes: lastDate, endsSeries: lastDate.length > 0 };
    }

    const changes = [ ...lastDate ];
    if (!to.isCompleted) {
        changes.push(clearedDate);
    } else if (!from.isCompleted) {
        changes.push({ name: "taskCompletedDate", value: formatCompletedDate() });
    }
    changes.push(to.name === NONE_STATE_NAME
        ? clearedState
        : { name: "taskState", value: to.name });
    const endsSeries = isMove && isTaskRecurrence(readPlanLabel(labels, "taskRecurrence"));
    return { changes, endsSeries };
}

/**
 * Writes `changes` to `task` in one request. The reminder of a task with several `#reminder` labels
 * follows in a request of its own, by its ID, since a change by name writes the first of them.
 */
async function writeTaskChanges(task: FNote, labels: TaskPlanLabel[], changes: TaskPlanChange[]) {
    const hasSeveralReminders =
        labels.filter(({ name, isOwned }) => isOwned && name === "reminder").length > 1;
    const isAlone = ({ attributeId }: TaskPlanChange) => !!attributeId && hasSeveralReminders;
    await attributes.setAttributes(task.noteId, changes.filter((change) => !isAlone(change))
        .map(({ name, value }) => ({ type: "label", name, value })));
    for (const { attributeId, value } of changes.filter(isAlone)) {
        await writeReminder(task, attributeId, value ?? "");
    }
}

/** The labels in `list` that a plan of the state of `task` is made from. */
function toPlanLabels(task: FNote, list: FAttribute[]): TaskPlanLabel[] {
    return list.filter(({ type, name }) => type === "label" && PLAN_LABEL_NAMES.has(name))
        .map(({ attributeId, name, value, position, isInheritable, noteId }) => ({
            attributeId, name: name as TaskPlanLabelName, value, position, isInheritable,
            isOwned: noteId === task.noteId
        }));
}

/** The label that a change writes, or `undefined` for one that it adds. */
function findOwnLabel(labels: TaskPlanLabel[], { name, attributeId }: TaskPlanChange) {
    return labels.find((label) => label.isOwned && label.name === name
        && (!attributeId || label.attributeId === attributeId));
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

/** The states that a task can take, with `current` checked, then the item that edits them. */
function getStateMenuItems<T>(task: FNote, current: string, states: TaskStateDef[]): MenuItem<T>[] {
    return [
        ...getActiveTaskStates(states).map((state) => ({
            title: menuName(state.title),
            uiIcon: state.icon,
            iconColorClass: getStateIconClass(state),
            checked: state.name === current,
            handler: () => void setTaskState(task, state.name, states)
        })),
        { kind: "separator" },
        { title: t("tasks_view.edit-task-states"), uiIcon: "bx bx-pencil", handler: openCustomTaskStateConfig }
    ];
}

/**
 * The states to choose from for a task in the state `current`: the active ones, and also `current`
 * when it is hidden or unknown.
 */
export function listTaskStates(states: TaskStateDef[], current: string): TaskStateDef[] {
    const offered = getActiveTaskStates(states);
    return offered.some((def) => def.name === current)
        ? offered
        : [ ...offered, states.find((def) => def.name === current) ?? unknownState(current) ];
}

/** The class that tints the icon of `state` in its color, or `undefined` for a state without one. */
export function getStateIconClass(state: TaskStateDef) {
    return state.color ? cssClassManager.createClassForColor(state.color) : undefined;
}

/** Stands in for a state that the definitions lack, as its name. */
function unknownState(name: string): TaskStateDef {
    return { name, title: name, icon: "bx bx-question-mark", markdownSymbol: "", isCompleted: false };
}
