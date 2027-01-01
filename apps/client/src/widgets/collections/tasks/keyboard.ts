import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

import type FNote from "../../../entities/fnote";
import type { ShortcutHint, ShortcutHintDefinition } from "../../../services/shortcut_hints";
import { isIMEComposing } from "../../../services/shortcuts";

/** The controls of a task row, whose clicks and keys act on their own instead of on the task. */
export const ROW_CONTROLS = "button, input, label, .dropdown";

export const TASK_ROW = ".task-item";
const TASK_INPUT = ".task-input";
const TASK_TITLE_EDITOR = ".task-title-editor";

/** A task as the list shows it. */
export interface TaskRow {
    task: FNote;
    groupId: string;
}

interface TaskListKeyboardOptions {
    /** The element that holds the list, the bar that adds tasks and the details pane. */
    viewRef: RefObject<HTMLElement | null>;
    /** The tasks with a row, in the order of the list: those of a collapsed group are left out. */
    rows: TaskRow[];
    selectedNoteId: string | undefined;
    onSelect(task: FNote): void;
    /** Checks the task off or reopens it. Not given in a read-only list. */
    onToggle?(task: FNote): void;
    /** Edits the title of the task in its row. Not given in a read-only list. */
    onRename?(task: FNote): void;
    /** Moves the task past the one before (-1) or after (1) it. Not given where none can move. */
    onMove?(task: FNote, step: -1 | 1): void;
    /** Deletes the task after a confirmation; gives whether it did. Not given when read-only. */
    onDelete?(task: FNote): Promise<boolean>;
}

/**
 * The keys of the task list: the arrows, Home and End move the focus between the tasks and the
 * _Add a task_ field, Enter shows the details of the focused task, Space checks it off, F2
 * renames it, Ctrl with an arrow moves it and Delete deletes it. Returns the `keydown` handler of the list.
 *
 * It also keeps the focus in the list when a change takes away the element that had it. See
 * `findRowToFocus()`.
 */
export function useTaskListKeyboard({
    viewRef, rows, selectedNoteId, onSelect, onToggle, onRename, onMove, onDelete
}: TaskListKeyboardOptions) {
    const shownRef = useRef<ShownTasks>({ rows: [], selectedNoteId: undefined });
    // Read during the render, as the commit removes or moves the focused element, which blurs it.
    const focusedNoteId = getFocusedNoteId(viewRef.current, shownRef.current);

    useLayoutEffect(() => {
        const previousRows = shownRef.current.rows;
        shownRef.current = { rows, selectedNoteId };
        const view = viewRef.current;
        if (!view || !focusedNoteId || !isFocusLost()) return;
        focusTask(view, findRowToFocus(focusedNoteId, previousRows, rows));
    });

    return (e: KeyboardEvent) => {
        const view = viewRef.current;
        if (!view || !(e.target instanceof Element)) return;
        if (e.defaultPrevented || isIMEComposing(e)) return;
        if (e.altKey || e.metaKey || e.shiftKey) return;

        if (e.target.matches(TASK_TITLE_EDITOR)) return;

        if (e.target.matches(TASK_INPUT)) {
            if (e.key === "ArrowUp" && !e.ctrlKey && rows.length > 0) {
                take(e);
                focusTask(view, rows.length - 1);
            }
            return;
        }

        const index = getRowIndex(view, e.target);
        const task = rows[index]?.task;
        if (!task) return;

        if (e.ctrlKey) {
            if (!onMove || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
            take(e);
            onMove(task, e.key === "ArrowUp" ? -1 : 1);
            return;
        }

        const destination = getDestination(e.key, index, rows.length);
        if (destination !== undefined) {
            take(e);
            focusTask(view, destination);
            return;
        }

        if (e.target.closest(ROW_CONTROLS)) return;

        if (e.key === "Enter") {
            take(e);
            onSelect(task);
        } else if (e.key === " " && onToggle) {
            take(e);
            if (!e.repeat) onToggle(task);
        } else if (e.key === "F2" && onRename) {
            take(e);
            onRename(task);
        } else if (e.key === "Delete" && onDelete) {
            take(e);
            // Moved first, since the dialog gives the focus back to the element that had it.
            focusTask(view, index + 1 < rows.length ? index + 1 : index - 1);
            void onDelete(task).then((isDeleted) => {
                const current = shownRef.current.rows.findIndex((row) => row.task === task);
                if (!isDeleted && current >= 0) focusTask(view, current);
            });
        }
    };
}

/** What the list showed after its last render. */
interface ShownTasks {
    rows: TaskRow[];
    selectedNoteId: string | undefined;
}

/**
 * The task that has the focus: the one of the focused row, or the selected one while the focus is
 * in the details pane. A control of a row does not count, so that checking a task off with the
 * mouse does not move the focus to the next task.
 */
function getFocusedNoteId(view: HTMLElement | null, { rows, selectedNoteId }: ShownTasks) {
    const focused = document.activeElement;
    if (!view || !focused || !view.contains(focused)) return undefined;
    if (focused.closest(".task-detail-pane")) return selectedNoteId;
    if (focused.closest(ROW_CONTROLS)) return undefined;
    return rows[getRowIndex(view, focused)]?.task.noteId;
}

/** Whether the focused element was removed or moved, which leaves the focus on the page. */
function isFocusLost() {
    return !document.activeElement || document.activeElement === document.body;
}

/**
 * The index in `rows` of the task that gets the focus of `noteId`: the same task while it stays in
 * its group, or else the one that followed it in `previousRows`, or the one before it, so that
 * several tasks can be checked off in a row. -1 when no task is left.
 */
export function findRowToFocus(noteId: string, previousRows: TaskRow[], rows: TaskRow[]) {
    const previousIndex = previousRows.findIndex((row) => row.task.noteId === noteId);
    const indexOf = (id: string) => rows.findIndex((row) => row.task.noteId === id);
    const index = indexOf(noteId);
    const previousGroupId = previousRows[previousIndex]?.groupId ?? rows[index]?.groupId;
    if (index >= 0 && rows[index].groupId === previousGroupId) return index;

    const neighbours = [
        ...previousRows.slice(previousIndex + 1),
        ...previousRows.slice(0, Math.max(previousIndex, 0)).reverse()
    ];
    const neighbour = neighbours.find((row) => indexOf(row.task.noteId) >= 0);
    return neighbour ? indexOf(neighbour.task.noteId) : index;
}

/** The index that `key` leads to from `index`, with `count` for the field below the tasks. */
function getDestination(key: string, index: number, count: number) {
    switch (key) {
        case "ArrowUp": return Math.max(index - 1, 0);
        case "ArrowDown": return index + 1;
        case "Home": return 0;
        case "End": return count - 1;
        default: return undefined;
    }
}

function getRows(view: HTMLElement) {
    return [ ...view.querySelectorAll<HTMLElement>(TASK_ROW) ];
}

/** The index of the row that holds `element`, or -1. */
function getRowIndex(view: HTMLElement, element: Element) {
    const row = element.closest<HTMLElement>(TASK_ROW);
    return row ? getRows(view).indexOf(row) : -1;
}

/** Focuses the row at `index` and scrolls to it, or the _Add a task_ field where there is none. */
function focusTask(view: HTMLElement, index: number) {
    const row = getRows(view)[index];
    if (!row) {
        view.querySelector<HTMLElement>(TASK_INPUT)?.focus();
        return;
    }
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
}

/** Keeps a key that the list answers from scrolling it and from reaching other shortcuts. */
function take(e: KeyboardEvent) {
    e.preventDefault();
    e.stopPropagation();
}

/** The keys of the list for the shortcut hints, by whether tasks can be edited and moved. */
export function getTaskListHints(canEdit: boolean, canMove: boolean): ShortcutHintDefinition {
    const editing: ShortcutHint[] = [
        { keys: [ "Space" ], labelKey: "tasks_view.hints.toggle" },
        { keys: [ "F2" ], labelKey: "tasks_view.hints.rename" },
        ...(canMove
            ? [ { keys: [ "Ctrl+Up", "Ctrl+Down" ], labelKey: "tasks_view.hints.move" } ]
            : []),
        { keys: [ "Delete" ], labelKey: "tasks_view.hints.delete" }
    ];
    return [ {
        titleKey: "tasks_view.hints.title",
        hints: [
            { keys: [ "Up", "Down" ], labelKey: "tasks_view.hints.navigate" },
            { keys: [ "Home", "End" ], labelKey: "tasks_view.hints.first_last" },
            { keys: [ "Enter" ], labelKey: "tasks_view.hints.open" },
            ...(canEdit ? editing : [])
        ]
    } ];
}
