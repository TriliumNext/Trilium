import "./TaskDueDate.css";

import type { TaskStateDef } from "@triliumnext/commons";
import { dayjs } from "@triliumnext/commons/src/lib/dayjs.js";
import { isCompletedTaskState } from "@triliumnext/commons/src/lib/task_states.js";
import { clsx } from "clsx";
import type { RefObject } from "preact";
import { useRef, useState } from "preact/hooks";

import type { CommandNames } from "../../../components/app_context";
import FNote from "../../../entities/fnote";
import type { MenuItem } from "../../../menus/context_menu";
import attributes from "../../../services/attributes";
import { t } from "../../../services/i18n";
import { isMobile, NARROW_LAYOUT } from "../../../services/utils";
import {
    getDateValueTimestamp, joinDateValue, splitDateValue, withTime
} from "../../../utils/date_text";
import { formatDayName, formatShortDate, formatTimeText, formatWeekdayName } from "../../../utils/formatters";
import { Badge, BadgeWithDropdown } from "../../react/Badge";
import { getComposerToggleProps } from "../../react/Composer";
import DateInput from "../../react/DateInput";
import DatePicker from "../../react/DatePicker";
import { type DropdownCloseReason, type DropdownHandle, DropdownPanel } from "../../react/Dropdown";
import { useMediaQuery } from "../../react/hooks/dom";
import { useNoteLabel } from "../../react/hooks/note";
import { EventRow } from "../calendar/EventField";
import ReminderEditor from "../calendar/ReminderEditor";
import { getOverdueColorClass } from "./TaskPriority";
import { buildClearChange, clearTaskLabel, formatCompletedDate } from "./task_labels";

/** A due date, `YYYY-MM-DD`, with an optional time, `HH:mm`. */
export interface DueDate {
    date?: string;
    time?: string;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^\d{2}:\d{2}$/;
/** The class of a submenu with a picker; `menus.css` lifts the width cap for it. */
const PICKER_SUBMENU = "tn-picker-submenu";
/** The popup of a {@link DueDatePicker}, shown as the one of a `DateInput`: a sheet on a phone. */
export const DATE_POPUP_PROPS = {
    autoClose: "outside",
    mobileBottomSheet: true,
    dropdownContainerClassName: "calendar-dropdown-menu"
} as const;

/**
 * The due date of `task` as a chip that opens a date picker, or nothing while it has none. `now`,
 * `YYYY-MM-DDTHH:mm`, decides whether the task is overdue. A completed task with a
 * `#taskCompletedDate` shows when it was completed instead, on a chip that opens nothing.
 */
export default function TaskDueDate({ task, isDone, isReadOnly, now }: {
    task: FNote;
    isDone: boolean;
    isReadOnly: boolean;
    now: string;
}) {
    const [ dueDate ] = useNoteLabel(task, "dueDate");
    const [ dueTime ] = useNoteLabel(task, "dueTime");
    const [ completedDate ] = useNoteLabel(task, "taskCompletedDate");
    const completed = isDone ? readCompletedDate(completedDate) : undefined;

    if (completed && completedDate) {
        return (
            <span className="task-due-date task-completed-date done">
                <Badge
                    className="task-due-date-badge"
                    icon="bx bx-check"
                    text={formatDueDate(completed.date, completed.time, now.slice(0, 10))}
                    tooltip={getCompletedTooltip(completedDate, dueDate, dueTime)}
                />
            </span>
        );
    }

    if (!dueDate) return null;

    return (
        <DueDateChip
            value={readDueDate(dueDate, dueTime)}
            rawDate={dueDate}
            isDone={isDone}
            disabled={isReadOnly}
            now={now}
            onPick={(value) => setTaskDueDate(task, value)}
        />
    );
}

/**
 * The due date of a task that is yet to be created, as a chip that opens a date picker and shows
 * the picked date, if any.
 */
export function DueDateButton({ value, onChange }: { value: DueDate; onChange(value: DueDate): void }) {
    const dropdownRef = useRef<DropdownHandle>(null);
    const { draftRef, onHidden } = useDraftOnDismiss(value, onChange);

    const now = readNow();

    return (
        <DropdownPanel
            className="task-due-date-button"
            {...getComposerToggleProps({
                icon: "bx bx-calendar",
                label: value.date && formatDueDate(value.date, value.time, now.slice(0, 10)),
                title: value.date
                    ? t("tasks_view.due-tooltip", { date: formatDayName(value.date) })
                    : t("tasks_view.set-due-date"),
                className: value.date && isOverdue(value.date, value.time, now)
                    ? clsx("overdue", getOverdueColorClass())
                    : undefined
            })}
            {...DATE_POPUP_PROPS}
            dropdownRef={dropdownRef}
            onHidden={onHidden}
        >
            <DueDatePicker
                value={value}
                draftRef={draftRef}
                onPick={onChange}
                onClose={() => dropdownRef.current?.hide()}
            />
        </DropdownPanel>
    );
}

/**
 * The due date of `task` as a field with an optional time, for the task pane. Emptying the field
 * removes the due date.
 */
export function TaskDueDateField({ task, isReadOnly }: { task: FNote; isReadOnly: boolean }) {
    const [ dueDate ] = useNoteLabel(task, "dueDate");
    const [ dueTime ] = useNoteLabel(task, "dueTime");
    const { date, time } = readDueDate(dueDate, dueTime);

    return (
        <EventRow icon="bx-calendar" title={t("tasks_view.due-date")} className="task-due-date-row">
            <DateInput
                value={joinDateValue({ date, time }) ?? ""}
                hasTime
                isTimeRequired={false}
                disabled={isReadOnly}
                onChange={(value) => void setTaskDueDate(task, splitDateValue(value))}
                inputProps={{ "aria-label": t("tasks_view.due-date") }}
            />
        </EventRow>
    );
}

/** The notification about the due date of `task`, for the task pane: nothing without a due date. */
export function TaskDueNotificationField({ task, isReadOnly }: {
    task: FNote;
    isReadOnly: boolean;
}) {
    const [ dueDate ] = useNoteLabel(task, "dueDate");
    if (!readDueDate(dueDate, null).date) return null;

    // The pane keeps its fields for another task, and an edit that waits belongs to this one.
    return (
        <ReminderEditor
            key={task.noteId}
            note={task}
            reminderClass="due"
            isDisabled={isReadOnly}
        />
    );
}

/**
 * The field of the details pane that edits when `task` was completed, shown only while its state is
 * one of the completed `states`. Emptying it removes `#taskCompletedDate` and keeps the state.
 */
export function TaskCompletedDateField({ task, states, isReadOnly }: {
    task: FNote;
    states: TaskStateDef[];
    isReadOnly: boolean;
}) {
    const [ taskState ] = useNoteLabel(task, "taskState");
    const [ completedDate ] = useNoteLabel(task, "taskCompletedDate");
    const completed = readCompletedDate(completedDate);

    if (!isCompletedTaskState(states, taskState)) return null;

    return (
        <EventRow icon="bx-calendar-check" title={t("tasks_view.completed-date")} className="task-completed-date-row">
            <DateInput
                value={(completed && joinDateValue(completed)) ?? ""}
                hasTime
                disabled={isReadOnly}
                onChange={(value) => void (value
                    ? attributes.setLabel(task.noteId, "taskCompletedDate", formatCompletedDate(value))
                    : clearTaskLabel(task, "taskCompletedDate"))}
                inputProps={{ "aria-label": t("tasks_view.completed-date") }}
            />
        </EventRow>
    );
}

/**
 * The local day and time of a `#taskCompletedDate` and its moment in milliseconds, or `undefined`
 * when `value` is not a date. Reads what `formatCompletedDate()` writes, and also a value without the
 * offset, which is in the local zone, without a time, or with a space in place of the `T`.
 */
export function readCompletedDate(value: string | null | undefined) {
    const isoValue = value?.replace(" ", "T");
    const { date, time } = splitDateValue(isoValue);
    const timestamp = getDateValueTimestamp(isoValue);
    return date && timestamp !== undefined ? { date, time, timestamp } : undefined;
}

/**
 * The tooltip of a completed task's chip: when it was completed, `completedDate`, and on a second line
 * when it was due, if it had a due date.
 */
export function getCompletedTooltip(completedDate: string, dueDate?: string | null, dueTime?: string | null) {
    const completed = readCompletedDate(completedDate);
    if (!completed) return undefined;
    const lines = [ t("tasks_view.completed-tooltip", { date: formatDayTime(completed.date, completed.time) }) ];
    const due = readDueDate(dueDate, dueTime);
    if (due.date) lines.push(t("tasks_view.due-tooltip", { date: formatDayTime(due.date, due.time) }));
    return lines.join("\n");
}

function formatDayTime(date: string, time: string | undefined) {
    const day = formatDayName(date);
    return time ? t("tasks_view.due-with-time", { date: day, time: formatTimeText(time) }) : day;
}

/** The menu item of a task that sets its due date in a submenu holding the date picker. */
export function buildDueDateMenuItem(task: FNote): MenuItem<CommandNames> {
    return {
        title: t("tasks_view.due-date"),
        uiIcon: "bx bx-calendar",
        submenuClassName: PICKER_SUBMENU,
        items: [ {
            kind: "custom",
            // A click on _Done_ or _Cancel_ closes the menu by itself.
            componentFn: () => (
                <DueDatePicker
                    value={readDueDate(task.getLabelValue("dueDate"), task.getLabelValue("dueTime"))}
                    onPick={(value) => setTaskDueDate(task, value)}
                    onClose={() => {}}
                />
            )
        } ]
    };
}

/** Writes `#dueDate` and `#dueTime` on `task`, clearing each that is not given (`buildClearChange()`). */
export async function setTaskDueDate(task: FNote, { date, time }: DueDate) {
    await attributes.setAttributes(task.noteId, [
        date ? { type: "label", name: "dueDate", value: date } : buildClearChange(task, "dueDate"),
        date && time ? { type: "label", name: "dueTime", value: time } : buildClearChange(task, "dueTime")
    ]);
}

/**
 * The due date as a task row shows it: Today, Tomorrow or Yesterday, the weekday for the rest of
 * the coming week, and otherwise the month and day, with the year outside the current one. A time
 * follows the day.
 *
 * @param dueDate the due date, `YYYY-MM-DD`.
 * @param dueTime the due time, `HH:mm`.
 * @param today the current day on the user's clock, `YYYY-MM-DD`.
 */
export function formatDueDate(dueDate: string, dueTime: string | undefined, today: string) {
    const days = dayjs(dueDate).diff(dayjs(today), "day");
    let day: string;
    if (days === 0) {
        day = t("tasks_view.due-today");
    } else if (days === 1) {
        day = t("tasks_view.due-tomorrow");
    } else if (days === -1) {
        day = t("tasks_view.due-yesterday");
    } else if (days > 1 && days < 7) {
        day = formatWeekdayName(dueDate);
    } else {
        day = formatShortDate(dueDate, dueDate.slice(0, 4) !== today.slice(0, 4));
    }

    return dueTime ? t("tasks_view.due-with-time", { date: day, time: formatTimeText(dueTime) }) : day;
}

/**
 * Whether a task due at `dueDate` (and `dueTime`) is past due at `now`. A task without a time is
 * due until the end of its day.
 *
 * @param now the current time on the user's clock, `YYYY-MM-DDTHH:mm`.
 */
export function isOverdue(dueDate: string, dueTime: string | undefined, now: string) {
    return dueTime ? `${dueDate}T${dueTime}` < now : dueDate < now.slice(0, 10);
}

/** The current time on the user's clock, `YYYY-MM-DDTHH:mm`, as `isOverdue()` takes it. */
export function readNow() {
    return dayjs().format("YYYY-MM-DDTHH:mm");
}

/**
 * A due date as a chip that opens a date picker. `rawDate` is shown as it is when `value` holds no
 * valid date. `now` is `YYYY-MM-DDTHH:mm`.
 */
function DueDateChip({ value, rawDate, isDone, disabled, now, onPick }: {
    value: DueDate;
    rawDate: string;
    isDone: boolean;
    disabled: boolean;
    now: string;
    onPick(value: DueDate): void;
}) {
    const dropdownRef = useRef<DropdownHandle>(null);
    const { draftRef, onHidden } = useDraftOnDismiss(value, onPick);
    const isLate = !isDone && !!value.date && isOverdue(value.date, value.time, now);

    return (
        <span className={clsx("task-due-date", isLate && [ "overdue", getOverdueColorClass() ], { done: isDone })}>
            <BadgeWithDropdown
                panel
                className="task-due-date-badge"
                icon="bx bx-calendar"
                text={value.date ? formatDueDate(value.date, value.time, now.slice(0, 10)) : rawDate}
                tooltip={value.date ? t("tasks_view.due-tooltip", { date: formatDayName(value.date) }) : undefined}
                dropdownProps={{ ...DATE_POPUP_PROPS, dropdownRef, disabled, onHidden }}
            >
                <DueDatePicker
                    value={value}
                    draftRef={draftRef}
                    onPick={onPick}
                    onClose={() => dropdownRef.current?.hide()}
                />
            </BadgeWithDropdown>
        </span>
    );
}

/**
 * A {@link DatePicker} with an optional time, or a required one with `isTimeRequired`. _Done_
 * passes the picked date to `onPick`, or an empty one after _No date_. A time picked without a date
 * gets today. `draftRef` receives what is picked so far.
 */
export function DueDatePicker({ value, draftRef, isTimeRequired = false, onPick, onClose }: {
    value: DueDate;
    draftRef?: RefObject<DueDate | undefined>;
    isTimeRequired?: boolean;
    onPick(value: DueDate): void;
    onClose(): void;
}) {
    const [ draft, setDraft ] = useState(value);
    const isNarrow = useMediaQuery(NARROW_LAYOUT);
    if (draftRef) draftRef.current = draft;

    return (
        <DatePicker
            value={draft.date}
            onChange={(date) => setDraft((current) => ({ ...current, date }))}
            hasTime
            isTimeRequired={isTimeRequired}
            time={draft.time}
            onTimeChange={(time) => setDraft((current) => withTime(current, time))}
            isTimeSeparate={isMobile() && isNarrow}
            onDone={() => {
                if (isComplete(draft, isTimeRequired)) onPick(draft);
                onClose();
            }}
            onClear={() => setDraft({})}
            onCancel={onClose}
            enableScrollWheel
        />
    );
}

/**
 * Keeps the pick of a dropdown's {@link DueDatePicker}, a date or none, when a click outside or on
 * the toggle closes it, as _Done_ would. Escape still drops it.
 */
export function useDraftOnDismiss(value: DueDate, onPick: (value: DueDate) => void, isTimeRequired = false) {
    const draftRef = useRef<DueDate | undefined>(undefined);

    function onHidden(reason: DropdownCloseReason) {
        const draft = draftRef.current;
        draftRef.current = undefined;
        if (reason !== "outside" && reason !== "toggle") return;
        if (draft && isComplete(draft, isTimeRequired)
            && (draft.date !== value.date || draft.time !== value.time)) onPick(draft);
    }

    return { draftRef, onHidden };
}

/** Whether `value` has no date, or a date with a time where `isTimeRequired`. */
function isComplete({ date, time }: DueDate, isTimeRequired: boolean) {
    return !date || !isTimeRequired || !!time;
}

/** The due date that the labels hold, leaving out a value that is not a date or a time. */
export function readDueDate(dueDate: string | null | undefined, dueTime: string | null | undefined): DueDate {
    const date = dueDate && DATE_PATTERN.test(dueDate) ? dueDate : undefined;
    return {
        date,
        time: date && dueTime && TIME_PATTERN.test(dueTime) ? dueTime : undefined
    };
}
