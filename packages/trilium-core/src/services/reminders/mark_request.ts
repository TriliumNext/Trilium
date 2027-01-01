/**
 * @module
 *
 * The bodies of `POST /api/reminders/mark` and of its _Undo_, read with every rule that needs
 * neither a card nor a note, and the labels of a task in the form in which a body has them.
 */

import { isClosingState, isPlainObject, type TaskStateMeaning } from "@triliumnext/commons";
import {
    type ReminderCardRef,
    type ReminderMarkRequest,
    type ReminderMarkUndoRequest,
    TASK_PLAN_LABELS,
    TASK_STATE_LABELS,
    type TaskPlanChange,
    type TaskPlanLabel,
    type TaskPlanLabelName,
    type TaskStateLabelName
} from "@triliumnext/commons/src/lib/reminders/api.js";

import { parseUtcDateTime } from "../notifications/model.js";
import type { ReminderRow } from "./definitions.js";
import { isReminderCardId } from "./status.js";

const PLAN_NAMES: ReadonlySet<unknown> = new Set(TASK_PLAN_LABELS);
const STATE_NAMES: ReadonlySet<unknown> = new Set(TASK_STATE_LABELS);
const LABEL_FIELDS = [
    "attributeId", "name", "value", "position", "isInheritable", "isOwned"
] as const satisfies (keyof TaskPlanLabel)[];

/**
 * The request of a body, or `null` for a body of another form: a change names a label that a state
 * writes, each once, `day` comes with a new due date alone, and `nextAt` with a state that leaves
 * the task open alone.
 */
export function readMarkRequest(body: unknown): ReminderMarkRequest | null {
    if (!isPlainObject(body)) {
        return null;
    }
    const { id, raisedAt, from, to, otherCards, nextAt, labels, changes, day } = body;
    if (typeof id !== "string" || !isReminderCardId(id)
        || typeof raisedAt !== "string" || parseUtcDateTime(raisedAt) === null
        || !isStateMeaning(from) || !isStateMeaning(to)
        || !isListOf(otherCards, isCardRef) || !isListOf(labels, isPlanLabel)
        || !isListOf(changes, isPlanChange)
        || !(day === undefined || typeof day === "string")
        || !(nextAt === undefined || nextAt === null || typeof nextAt === "string")) {
        return null;
    }
    const names = new Set(changes.map(({ name }) => name));
    if (names.size !== changes.length || names.has("dueDate") !== (day !== undefined)
        || isClosingState(to) !== (nextAt === undefined)) {
        return null;
    }
    return { id, raisedAt, from, to, otherCards, nextAt, labels, changes, day };
}

/** The request of a body, or `null` for a body of another form. */
export function readMarkUndoRequest(body: unknown): ReminderMarkUndoRequest | null {
    if (!isPlainObject(body)) {
        return null;
    }
    const { noteId, labels, restore, added } = body;
    if (typeof noteId !== "string" || !isListOf(labels, isPlanLabel)
        || !isListOf(restore, isPlanLabel) || !restore.every(({ name }) => isStateLabelName(name))
        || !isListOf(added, isText)) {
        return null;
    }
    return { noteId, labels, restore, added };
}

/** The labels among the walked attributes of a note that a state is planned from. */
export function toPlanLabels(noteId: string, list: ReminderRow[]): TaskPlanLabel[] {
    return list.flatMap(({ attribute }) => {
        const { attributeId, type, name, value, position, isInheritable } = attribute;
        return type === "label" && isPlanLabelName(name) ? [ {
            attributeId, name, value, position, isInheritable, isOwned: attribute.noteId === noteId
        } ] : [];
    });
}

/** Whether two lists have the same labels, field by field, in the same order. */
export function isSamePlanLabels(a: TaskPlanLabel[], b: TaskPlanLabel[]) {
    return a.length === b.length && a.every((label, index) =>
        LABEL_FIELDS.every((field) => label[field] === b[index][field]));
}

/** Whether a state writes the labels of a name. */
export function isStateLabelName(name: unknown): name is TaskStateLabelName {
    return STATE_NAMES.has(name);
}

function isPlanLabelName(name: unknown): name is TaskPlanLabelName {
    return PLAN_NAMES.has(name);
}

function isStateMeaning(value: unknown): value is TaskStateMeaning {
    return isPlainObject(value) && (value.id === null || isText(value.id)) && isText(value.name)
        && typeof value.isCompleted === "boolean";
}

function isCardRef(value: unknown): value is ReminderCardRef {
    return isPlainObject(value) && isText(value.id) && isText(value.raisedAt);
}

function isPlanLabel(value: unknown): value is TaskPlanLabel {
    return isPlainObject(value) && isText(value.attributeId) && isPlanLabelName(value.name)
        && isText(value.value) && typeof value.position === "number"
        && typeof value.isInheritable === "boolean" && typeof value.isOwned === "boolean";
}

/** The ID names one of several reminders, and only with a value: `null` removes every label. */
function isPlanChange(value: unknown): value is TaskPlanChange {
    return isPlainObject(value) && isStateLabelName(value.name)
        && (value.value === null || isText(value.value))
        && (value.attributeId === undefined || (isText(value.attributeId)
            && value.name === "reminder" && value.value !== null));
}

function isListOf<T>(value: unknown, isItem: (item: unknown) => item is T): value is T[] {
    return Array.isArray(value) && value.every(isItem);
}

function isText(value: unknown): value is string {
    return typeof value === "string";
}
