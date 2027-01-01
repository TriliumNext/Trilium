import "./TaskRecurrence.css";

import type {
    TaskPlanChange, TaskPlanLabel, TaskPlanLabelName
} from "@triliumnext/commons/src/lib/reminders/api.js";
import { getReminderClass } from "@triliumnext/commons/src/lib/reminders/classes.js";
import { planSeriesLabel } from "@triliumnext/commons/src/lib/reminders/series_identity.js";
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
import { isLonghandOn } from "../reminder_model";
import {
    findLastOccurrence, isTaskRecurrence, type NextOccurrence, planNextOccurrence
} from "./recurrence";
import { clearTaskLabel, readPlanLabel } from "./task_labels";
import { type DueDate, readDueDate, readNow } from "./TaskDueDate";
import { planReminderMove, readReminderDate } from "./TaskReminder";

/** The date of a repeating task that a notification asks about, and the day of the answer. */
export interface AnsweredRound {
    /** The date of the notification, `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. */
    occurrence: string;
    /** The current day of the reminder zone, `YYYY-MM-DD`. */
    day: string;
}

/** A move of a repeating task to its next date, which leaves the task open. */
export interface TaskMove {
    /** The changes of the date, the rule and the reminder, in the order of their writes. */
    changes: TaskPlanChange[];
    /** The next due date. */
    next: Required<Pick<DueDate, "date">> & Pick<DueDate, "time">;
}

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
 * The move of a repeating task to its next date: the first one after both its due date and today.
 * Its reminder moves by as many days. The list counts today on the user's clock, and lets a task
 * without a due date repeat from the day of its reminder, or else from today. With a `round`, the
 * next date is also after the date of the notification, at the time that the notification has.
 *
 * @param isSkip whether the date is skipped and not completed, which uses up no repetition.
 * @param walked the labels in the order of the walk, where `labels` has another one.
 * @returns `null` for a task that has no next date.
 */
export function planTaskMove(
    labels: TaskPlanLabel[], isSkip: boolean, round?: AnsweredRound, walked = labels
): TaskMove | null {
    const recurrence = readPlanLabel(labels, "taskRecurrence");
    const dueDate = readPlanLabel(labels, "dueDate");
    // A reminder also reads a time such as `9:00`, which the list leaves out.
    const time = round
        ? round.occurrence.slice(11) || undefined
        : readDueDate(dueDate, readPlanLabel(labels, "dueTime")).time;

    const today = round ? getAnsweredDay(round) : readNow().slice(0, 10);
    const date = dueDate
        || (round ? "" : readReminderDate(getOwnReminders(labels))?.date || today);
    const next = planNextOccurrence(recurrence, { date, time }, today, isSkip);
    return next && {
        changes: planDateChanges(labels, next, walked), next: { date: next.date, time }
    };
}

/**
 * The changes that put a repeating task on the last date of its rule, for an answer that closes the
 * task there. Closed on an earlier date, the task could notify about a later one. None without such
 * a date, and for the one that the task has.
 */
export function planLastDate(
    labels: TaskPlanLabel[], { occurrence }: AnsweredRound
): TaskPlanChange[] {
    const last = findLastOccurrence(readPlanLabel(labels, "taskRecurrence"),
        { date: readPlanLabel(labels, "dueDate") ?? "", time: occurrence.slice(11) });
    return last?.days ? planDateChanges(labels, last) : [];
}

/** The changes of a move of a repeating task to another date, in the order of their writes. */
function planDateChanges(
    labels: TaskPlanLabel[], { date, days, recurrence }: NextOccurrence, walked = labels
) {
    const changes: TaskPlanChange[] = [ { name: "dueDate", value: date } ];
    if (recurrence !== readPlanLabel(labels, "taskRecurrence")) {
        changes.push({ name: "taskRecurrence", value: recurrence });
    }
    const series = planTaskSeries(walked, changes);
    if (series) {
        changes.push({ name: "taskSeries", value: series });
    }
    const reminder = planReminderMove(getOwnReminders(labels), days);
    if (reminder) {
        changes.push({ name: "reminder", ...reminder });
    }
    return changes;
}

function getOwnReminders(labels: TaskPlanLabel[]) {
    return labels.filter(({ name, isOwned }) => isOwned && name === "reminder");
}

/** The date of the notification or the day of its answer, whichever is later. */
function getAnsweredDay({ occurrence, day }: AnsweredRound) {
    const date = occurrence.slice(0, 10);
    return date > day ? date : day;
}

/** Says for ten seconds that `task` moved to its next date, with a button that calls `onUndo`. */
export function showTaskMove(task: FNote, message: string, onUndo: () => void) {
    toast.showPersistent({
        id: `task-next-occurrence-${task.noteId}`,
        icon: "bx bx-repeat",
        title: task.title,
        message,
        timeout: UNDO_TIMEOUT,
        buttons: [ {
            text: t("tasks_view.undo"),
            onClick: ({ dismissToast }) => {
                dismissToast();
                onUndo();
            }
        } ]
    });
}

/**
 * The `#taskSeries` that a move by `changes` writes, so that the notifications about the due date
 * that the user answered stay answered. `null` for a task without these notifications, and for a
 * date or a rule that reminders do not read.
 *
 * @param labels the labels of the task in the order of the walk, in which the reminders read them.
 */
function planTaskSeries(labels: TaskPlanLabel[], changes: TaskPlanChange[]) {
    const flags = labels.filter(({ name }) => name === "due")
        .map((label) => ({ ...label, role: "flag" as const }));
    if (!isLonghandOn(flags)) return null;

    // The dates of the class `due` are labels of a plan.
    const read = (name: string) => readPlanLabel(labels, name as TaskPlanLabelName);
    const readMoved = (name: string) =>
        changes.find((change) => change.name === name)?.value ?? read(name);
    const values = labels.filter(({ name, isOwned }) => isOwned && name === "taskSeries")
        .map(({ value }) => value);
    return planSeriesLabel(read, readMoved, values, DUE_CLASS);
}
