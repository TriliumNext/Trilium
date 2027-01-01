import "./TaskReminder.css";

import type { TaskPlanLabel } from "@triliumnext/commons/src/lib/reminders/api.js";
import { moveEventDates } from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { byPositionAndId } from "@triliumnext/commons/src/lib/reminders/label_order.js";
import {
    formatLocalDate, formatLocalDateTime, getWallClockNow, MINUTES_PER_DAY, parseExistingDate,
    parseLocalDateTime, parseLocalTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { getLastOccurrence, getOccurrenceAfter } from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import {
    getReminderMode, parseReminderShorthand, replaceShorthandDates
} from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import { clsx } from "clsx";
import { useRef } from "preact/hooks";

import FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import options from "../../../services/options";
import server from "../../../services/server";
import { joinDateValue, splitDateValue } from "../../../utils/date_text";
import { formatDayName } from "../../../utils/formatters";
import { BadgeWithDropdown } from "../../react/Badge";
import { getComposerToggleProps } from "../../react/Composer";
import DateInput from "../../react/DateInput";
import { type DropdownHandle, DropdownPanel } from "../../react/Dropdown";
import { useNoteLabel } from "../../react/hooks/note";
import { useTriliumOption } from "../../react/hooks/options";
import { EventRow } from "../calendar/EventField";
import { DATE_POPUP_PROPS, type DueDate, DueDatePicker, formatDueDate, useDraftOnDismiss } from "./TaskDueDate";

/**
 * The reminder of `task` as a bell chip that opens a date picker, or nothing while it has none. A
 * task's reminder is a `#reminder` shorthand that it owns, apart from its due date. `now`, from
 * `useReminderNow()`, decides whether the reminder has passed, and which date a repeating one
 * shows.
 */
export default function TaskReminder({ task, isDone, isReadOnly, now }: {
    task: FNote;
    isDone: boolean;
    isReadOnly: boolean;
    now: string;
}) {
    // Read to draw the chip again when a reminder label changes.
    useNoteLabel(task, "reminder");
    const reminder = readTaskReminder(task);
    const shown = readShownOccurrence(task, now);
    if (!reminder || !shown) return null;

    return (
        <ReminderChip
            value={reminder}
            shownDate={shown.date}
            isPast={isDone || shown.isPast}
            disabled={isReadOnly}
            now={now}
            onPick={(value) => setTaskReminder(task, value)}
        />
    );
}

/**
 * The reminder of a task that is yet to be created, as a chip that opens a date picker and shows
 * the picked reminder, if any.
 */
export function ReminderButton({ value, onChange }: { value: DueDate; onChange(value: DueDate): void }) {
    const dropdownRef = useRef<DropdownHandle>(null);
    const { draftRef, onHidden } = useDraftOnDismiss(value, onChange, true);

    const now = useReminderNow();

    return (
        <DropdownPanel
            className="task-reminder-button"
            {...getComposerToggleProps({
                icon: "bx bx-bell",
                label: value.date && formatDueDate(value.date, value.time, now.slice(0, 10)),
                title: value.date
                    ? t("tasks_view.reminder-tooltip", { date: formatDayName(value.date) })
                    : t("tasks_view.set-reminder"),
                className: clsx({ past: value.date && isReminderPast(value, now) })
            })}
            {...DATE_POPUP_PROPS}
            dropdownRef={dropdownRef}
            onHidden={onHidden}
        >
            <DueDatePicker
                value={value}
                draftRef={draftRef}
                isTimeRequired
                onPick={onChange}
                onClose={() => dropdownRef.current?.hide()}
            />
        </DropdownPanel>
    );
}

/** The reminder of `task` as a field with a date and a time, for the task pane. Emptying it removes the reminder. */
export function TaskReminderField({ task, isReadOnly }: { task: FNote; isReadOnly: boolean }) {
    useNoteLabel(task, "reminder");
    const reminder = readTaskReminder(task);

    return (
        <EventRow icon="bx-bell" title={t("tasks_view.reminder")} className="task-reminder-row">
            <DateInput
                value={(reminder?.date && joinDateValue({ date: reminder.date, time: reminder.time })) ?? ""}
                hasTime
                disabled={isReadOnly}
                onChange={(value) => void setTaskReminder(task, splitDateValue(value))}
                inputProps={{ "aria-label": t("tasks_view.reminder") }}
            />
        </EventRow>
    );
}

/**
 * The current time in the time zone of reminders, `YYYY-MM-DDTHH:mm`, read on each render. The
 * dates of reminders are in that zone, which can differ from the device's.
 */
export function useReminderNow() {
    const [ zone ] = useTriliumOption("reminderTimeZone");
    return formatLocalDateTime(getWallClockNow(zone), true);
}

/** A `#reminder` label that a task owns. */
type OwnReminder = Pick<TaskPlanLabel, "attributeId" | "value" | "position">;

/** The date and time of the first `#reminder` shorthand that `task` owns, or `undefined` without one. */
export function readTaskReminder(task: FNote): DueDate | undefined {
    return readReminderDate(task.getOwnedLabels("reminder"));
}

/** The date and time of the first shorthand among the `#reminder` labels that a task owns. */
export function readReminderDate(reminders: OwnReminder[]): DueDate | undefined {
    const own = findShorthand(reminders);
    if (!own) return undefined;
    const { startDate, startTime } = own.reminder.dates;
    return { date: startDate, time: startTime ?? undefined };
}

/**
 * The day that the chip of the task's reminder shows at `now`, `YYYY-MM-DDTHH:mm`: for a repeating
 * one, its next date, or the last one once it is over. A reminder without a time is past after
 * `reminderAllDayTime`, when it notifies.
 */
function readShownOccurrence(task: FNote, now: string) {
    const own = findShorthand(task.getOwnedLabels("reminder"));
    const day = own && parseExistingDate(own.reminder.dates.startDate);
    const localNow = parseLocalDateTime(now);
    if (!own || typeof day !== "number" || localNow === null) return undefined;

    const { dates, rule } = own.reminder;
    const start = day * MINUTES_PER_DAY + (parseLocalTime(dates.startTime ?? "") ?? 0);
    const allDayTime = dates.startTime ? 0 : parseLocalTime(options.get("reminderAllDayTime")) ?? 0;
    const time = localNow - allDayTime;
    const occurrence = rule
        ? Math.max(start, Math.min(getOccurrenceAfter(rule, start, time - 1), getLastOccurrence(rule, start)))
        : start;
    return { date: formatLocalDate(Math.floor(occurrence / MINUTES_PER_DAY)), isPast: occurrence < time };
}

/**
 * Writes the reminder of `task` at `date` and `time` into its first own shorthand, keeping the rest
 * of that value, or as a new `#reminder`. Without both, the shorthand goes.
 */
export async function setTaskReminder(task: FNote, { date, time }: DueDate) {
    const own = findShorthand(task.getOwnedLabels("reminder"));
    if (!date || !time) {
        if (own) await server.remove(`notes/${task.noteId}/attributes/${own.attributeId}`);
        return;
    }

    const start = { startDate: date, startTime: time };
    const dates = (own && moveEventDates(own.reminder.dates, start)) ?? { ...start, endDate: null, endTime: null };
    await writeReminder(task, own?.attributeId,
        own ? replaceShorthandDates(own.value, own.reminder, dates) : `${date} ${time}`);
}

/** Writes `value` into the `#reminder` label `attributeId` of `task`, or into a new one without it. */
async function writeReminder(task: FNote, attributeId: string | undefined, value: string) {
    await server.put(`notes/${task.noteId}/attribute`, {
        attributeId,
        type: "label",
        name: "reminder",
        value,
        isInheritable: false
    });
}

/**
 * The value of a task's reminder after a move by `days`, with the ID of its label, or `undefined`
 * without a reminder to move. One that repeats by a rule of its own stays.
 *
 * @param reminders the `#reminder` labels that the task owns, of which the first shorthand moves.
 */
export function planReminderMove(reminders: OwnReminder[], days: number) {
    const own = findShorthand(reminders);
    const day = own && parseExistingDate(own.reminder.dates.startDate);
    if (!own || own.reminder.recurrence || typeof day !== "number") return undefined;

    const { dates } = own.reminder;
    const moved = moveEventDates(dates, { startDate: formatLocalDate(day + days), startTime: dates.startTime });
    if (!moved) return undefined;
    return {
        attributeId: own.attributeId,
        value: replaceShorthandDates(own.value, own.reminder, moved)
    };
}

/** The `#reminder` labels that a new task with the reminder `value` gets. */
export function reminderAttributes({ date, time }: DueDate) {
    if (!date || !time) return [];
    return [ { type: "label" as const, name: "reminder", value: `${date} ${time}` } ];
}

/**
 * A reminder as a bell chip that opens a date picker with a required time. The chip shows
 * `shownDate`, and the picker edits `value`, the first date of a repeating reminder. `now` is
 * `YYYY-MM-DDTHH:mm`.
 */
function ReminderChip({ value, shownDate, isPast, disabled, now, onPick }: {
    value: DueDate;
    shownDate: string;
    isPast: boolean;
    disabled: boolean;
    now: string;
    onPick(value: DueDate): void;
}) {
    const dropdownRef = useRef<DropdownHandle>(null);
    const { draftRef, onHidden } = useDraftOnDismiss(value, onPick, true);

    return (
        <span className={clsx("task-reminder", { past: isPast })}>
            <BadgeWithDropdown
                panel
                className="task-reminder-badge"
                icon="bx bx-bell"
                text={formatDueDate(shownDate, value.time, now.slice(0, 10))}
                tooltip={t("tasks_view.reminder-tooltip", { date: formatDayName(shownDate) })}
                dropdownProps={{ ...DATE_POPUP_PROPS, dropdownRef, disabled, onHidden }}
            >
                <DueDatePicker
                    value={value}
                    draftRef={draftRef}
                    isTimeRequired
                    onPick={onPick}
                    onClose={() => dropdownRef.current?.hide()}
                />
            </BadgeWithDropdown>
        </span>
    );
}

/** Whether the time of a reminder is before `now`, `YYYY-MM-DDTHH:mm`. */
function isReminderPast({ date, time }: DueDate, now: string) {
    return `${date ?? ""}T${time ?? "00:00"}` < now;
}

/**
 * The first label by position whose value is a shorthand that reads, with its reading. The order in
 * which froca has the labels changes from one start to the next.
 */
function findShorthand(reminders: OwnReminder[]) {
    for (const { attributeId, value } of reminders.toSorted(byPositionAndId)) {
        if (getReminderMode(value) !== "shorthand") continue;
        const result = parseReminderShorthand(value);
        if ("reminder" in result) {
            return { attributeId, value, reminder: result.reminder };
        }
    }
    return undefined;
}
