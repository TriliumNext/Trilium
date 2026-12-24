import "./TaskRecurrence.css";

import type { AttributeChange } from "@triliumnext/commons";
import { getReminderClass } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { byPositionAndId } from "@triliumnext/commons/src/lib/reminders/label_order.js";
import { planSeriesLabel } from "@triliumnext/commons/src/lib/reminders/series_identity.js";
import { NONE_STATE_NAME } from "@triliumnext/commons/src/lib/task_states.js";
import { useCallback } from "preact/hooks";

import FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import { t } from "../../../services/i18n";
import toast from "../../../services/toast";
import { useNoteLabel } from "../../react/hooks/note";
import Icon from "../../react/Icon";
import { EventRow } from "../calendar/EventField";
import RecurrenceDropdown from "../calendar/RecurrenceDropdown";
import { describeRecurrence, useRecurrenceModel } from "../calendar/RecurrenceFields";
import { getEventLabelReaders } from "../calendar/utils";
import { isLonghandOn, readReminderLabels } from "../reminder_model";
import { isTaskRecurrence, planNextOccurrence } from "./recurrence";
import { buildClearChange, clearTaskLabel } from "./task_labels";
import { formatDueDate, readDueDate, readNow } from "./TaskDueDate";
import { planReminderMove, readTaskReminder, writeReminder } from "./TaskReminder";

/** How long the message about the next occurrence offers to undo the move. */
const UNDO_TIMEOUT = 10_000;
const DUE_CLASS = getReminderClass("due");

/** The icon that marks a repeating task in its row, with its rule as the tooltip. Shown for an open task only. */
export function TaskRecurrenceIcon({ task, isDone }: { task: FNote; isDone: boolean }) {
    const [ value ] = useNoteLabel(task, "taskRecurrence");
    if (isDone || !isTaskRecurrence(value)) return null;

    const description = describeRecurrence(value ?? null) ?? undefined;
    return (
        <Icon
            className="task-recurrence-icon"
            icon="bx bx-repeat"
            role="img"
            title={description}
            aria-label={description}
        />
    );
}

/** The rule by which `task` repeats, in `#taskRecurrence`, as a field of the task pane. */
export function TaskRecurrenceField({ task, isReadOnly }: { task: FNote; isReadOnly: boolean }) {
    const [ value ] = useNoteLabel(task, "taskRecurrence");
    const onChange = useCallback((recurrence: string | null) => void (recurrence
        ? attributes.setLabel(task.noteId, "taskRecurrence", recurrence)
        : clearTaskLabel(task, "taskRecurrence")), [ task ]);
    const [ model, commit ] = useRecurrenceModel(value ?? null, onChange);

    return (
        <EventRow icon="bx-repeat" title={t("calendar.recurrence.repeats")} className="task-recurrence-row">
            <RecurrenceDropdown
                model={model}
                commit={commit}
                customHint={t("tasks_view.recurrence-custom-hint")}
                disabled={isReadOnly}
            />
        </EventRow>
    );
}

/**
 * Moves a repeating `task` to its next occurrence and leaves it open, with a message that offers to
 * undo it. Its reminder moves by as many days. Without a due date, the task repeats from the day of
 * its reminder, or else from today. Returns `false`, changing nothing, for a task that has no next
 * occurrence.
 */
export async function moveToNextOccurrence(task: FNote): Promise<boolean> {
    const today = readNow().slice(0, 10);
    const recurrence = task.getLabelValue("taskRecurrence");
    const dueDate = task.getLabelValue("dueDate");
    const { time } = readDueDate(dueDate, task.getLabelValue("dueTime"));
    const next = planNextOccurrence(recurrence, { date: dueDate || readTaskReminder(task)?.date || today, time }, today);
    if (!next) return false;

    const reminder = planReminderMove(task, next.days);
    // `setAttributes()` writes the first label of a name, which might not be the task's reminder.
    const isOnlyReminder = task.getOwnedLabels("reminder").length === 1;

    // The state comes last, as in `setTaskState()`.
    const changes: AttributeChange[] = [ { type: "label", name: "dueDate", value: next.date } ];
    if (next.recurrence !== recurrence) {
        changes.push({ type: "label", name: "taskRecurrence", value: next.recurrence });
    }
    const series = planTaskSeries(task, changes);
    if (series) {
        changes.push({ type: "label", name: "taskSeries", value: series });
    }
    if (reminder && isOnlyReminder) {
        changes.push({ type: "label", name: "reminder", value: reminder.to });
    }
    changes.push(buildClearChange(task, "taskCompletedDate"), buildClearChange(task, "taskState", NONE_STATE_NAME));
    const previous = changes.map((change) => ({ ...change, value: task.getOwnedLabelValue(change.name) ?? null }));

    const write = async (labels: AttributeChange[], reminderValue: string | undefined) => {
        await attributes.setAttributes(task.noteId, labels);
        if (reminder && reminderValue && !isOnlyReminder) {
            await writeReminder(task, reminder.attributeId, reminderValue);
        }
    };
    await write(changes, reminder?.to);

    toast.showPersistent({
        id: `task-next-occurrence-${task.noteId}`,
        icon: "bx bx-repeat",
        title: task.title,
        message: t("tasks_view.next-occurrence", { date: formatDueDate(next.date, time, today) }),
        timeout: UNDO_TIMEOUT,
        buttons: [ {
            text: t("tasks_view.undo"),
            onClick: ({ dismissToast }) => {
                dismissToast();
                void write(previous, reminder?.from);
            }
        } ]
    });
    return true;
}

/**
 * The `#taskSeries` that a move by `changes` writes, so that the notifications about the due date
 * that the user answered stay answered. `null` for a task without these notifications, and for a
 * date or a rule that reminders do not read.
 */
function planTaskSeries(task: FNote, changes: AttributeChange[]) {
    if (!isLonghandOn(readReminderLabels(task, DUE_CLASS))) return null;

    const { read } = getEventLabelReaders(task);
    const moved = new Map(changes.map(({ name, value }) => [ name, value ]));
    const readMoved = (name: string) => moved.has(name) ? moved.get(name) ?? null : read(name);
    const values = task.getOwnedLabels("taskSeries").toSorted(byPositionAndId)
        .map(({ value }) => value);
    return planSeriesLabel(read, readMoved, values, DUE_CLASS);
}
