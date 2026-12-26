import type { AttributeChange } from "@triliumnext/commons";
import { dayjs } from "@triliumnext/commons/src/lib/dayjs.js";
import type {
    TaskPlanChange, TaskPlanLabel, TaskPlanLabelName
} from "@triliumnext/commons/src/lib/reminders/api.js";

import FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";

/**
 * The change that removes the label `name` that `task` owns, or, where `task` also inherits one,
 * sets it to `emptyValue` so that the inherited value no longer applies.
 */
export function buildClearChange(task: FNote, name: string, emptyValue = ""): AttributeChange {
    const isInherited = task.getLabels(name).some((label) => label.noteId !== task.noteId);
    return { type: "label", name, value: isInherited ? emptyValue : null };
}

/** The change of `buildClearChange()` for a task whose labels a plan is made from. */
export function planClearChange(
    labels: TaskPlanLabel[], name: TaskPlanChange["name"], emptyValue = ""
): TaskPlanChange {
    const isInherited = labels.some((label) => label.name === name && !label.isOwned);
    return { name, value: isInherited ? emptyValue : null };
}

/** The value of the first label of a name that reaches a task, or `null` without one. */
export function readPlanLabel(labels: TaskPlanLabel[], name: TaskPlanLabelName) {
    return labels.find((label) => label.name === name)?.value ?? null;
}

/** Clears the label `name` of `task` as `buildClearChange()` does, in a request of its own. */
export async function clearTaskLabel(task: FNote, name: string) {
    const { value } = buildClearChange(task, name);
    if (value !== null) {
        await attributes.setLabel(task.noteId, name, value);
    } else {
        await attributes.removeOwnedLabelByName(task, name);
    }
}

/**
 * The `#taskCompletedDate` of the local time `date`, now by default. It has the offset of the local
 * zone, so that the tasks completed on devices in different zones sort by the moment.
 */
export function formatCompletedDate(date?: string) {
    return dayjs(date).format("YYYY-MM-DDTHH:mm:ssZ");
}
