import "./ReminderEditor.css";

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    getReminderClass, type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import type { ReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import clsx from "clsx";
import type { ComponentChildren } from "preact";

import FNote from "../../../entities/fnote";
import { t } from "../../../services/i18n";
import { REMINDER_CLASS_CAPTIONS } from "../../../services/reminder_classes";
import ContextualHelp from "../../react/ContextualHelp";
import Dropdown from "../../react/Dropdown";
import { FormListHeader, FormListItem, FormListToggleableItem } from "../../react/FormList";
import FormToggle from "../../react/FormToggle";
import { useUniqueName } from "../../react/hooks/dom";
import {
    /* canTrackProgress, */ type DraftChange, isPresetLeadTime, LeadTimeSelect, PRIORITIES,
    PRIORITY_DESCRIPTIONS, PRIORITY_TITLES, ReminderDurationInput, useIsCustom, useReminderDraft
} from "../../react/ReminderFields";
import {
    type EdgeDraft,
    type EdgeReminder,
    type EventDateValues,
    type EventReminder,
    getLeadTimeLimit,
    readEventReminder,
    readNewEventReminder,
    readReminderLabels,
    type ReminderDraft,
    toReminderDraft,
    withLeadTime
} from "../reminder_model";
import { writeEventReminder } from "./api";
import { EventRow } from "./EventField";
import { readEndLeadLimit } from "./utils";

/**
 * The reminder row of the event popup: a notification at the start and one at the end, each with
 * its time, and a menu with the other options. It writes the longhand labels of the note, as
 * `reminder_model.ts` plans them. For a class of reminders without an end, such as the due date of
 * a task, the row has the notification about the start alone.
 */
export default function ReminderEditor({ note, reminderClass = "reminder", isDisabled }: {
    note: FNote;
    reminderClass?: ReminderClassName;
    isDisabled?: boolean;
}) {
    const labelNames = getReminderClass(reminderClass);
    const endLeadLimit = readEndLeadLimit(note, labelNames);
    const reminder = readEventReminder(readReminderLabels(note, labelNames),
        endLeadLimit !== null, labelNames);
    const { draft, apply, applyAtRest } = useReminderDraft<ReminderDraft>(
        note,
        (previous) => toReminderDraft(reminder, previous),
        (next) => writeEventReminder(note, next, labelNames));

    return (
        <ReminderFields
            reminderClass={reminderClass}
            reminder={reminder}
            draft={draft}
            endLeadLimit={endLeadLimit}
            isDisabled={isDisabled}
            onChange={apply}
            onEdit={applyAtRest}
        />
    );
}

interface NewEventReminderEditorProps {
    /** The calendar that the event is created in. */
    parentNote: FNote;
    templateNoteId?: string;
    dates: EventDateValues;
    /** The reminder that the user set, or `null` to show the one that the labels give. */
    draft: ReminderDraft | null;
    onChange(draft: ReminderDraft): void;
}

/**
 * The reminder row of the form of a new event. It shows the reminder that the labels of the
 * calendar and of the template give the new note, and passes a change to `onChange`, for
 * `newEvent()` to write once the note exists.
 */
export function NewEventReminderEditor({
    parentNote, templateNoteId, dates, draft, onChange
}: NewEventReminderEditorProps) {
    const { reminder, endLeadLimit, draft: shown } =
        readNewEventReminder(parentNote, templateNoteId, dates, draft);

    return (
        <ReminderFields
            reminderClass="reminder"
            reminder={reminder}
            draft={shown}
            endLeadLimit={endLeadLimit}
            onChange={onChange}
            // The event can be created at any time, so no step waits.
            onEdit={(change) => onChange(change(shown))}
        />
    );
}

interface ReminderFieldsProps {
    reminderClass: ReminderClassName;
    reminder: EventReminder;
    draft: ReminderDraft;
    /** The longest lead time of the end, in minutes; `null` for an event without an end. */
    endLeadLimit: number | null;
    isDisabled?: boolean;
    onChange(draft: ReminderDraft): void | Promise<void>;
    /** Receives each step of an edit of a custom time. */
    onEdit(change: DraftChange): void;
}

/**
 * The row itself: the switches and times of the start and the end, and the ⋮ menu. The tooltip of
 * its icon names a switch that has the row to itself.
 */
function ReminderFields({
    reminderClass, reminder, draft, endLeadLimit, isDisabled, onChange, onEdit
}: ReminderFieldsProps) {
    const { rowTitle } = REMINDER_CLASS_CAPTIONS[reminderClass];
    const hasEnd = getReminderClass(reminderClass).noticeLabels.end.length > 0;
    return (
        <EventRow
            className="calendar-event-reminder-row"
            icon="bx-alarm"
            title={rowTitle()}
        >
            <div className={clsx("calendar-event-reminders", !hasEnd && "has-one-switch")}>
                <EdgeField
                    edge="start"
                    reminderClass={reminderClass}
                    hasLabel={hasEnd}
                    reminder={reminder.start}
                    draft={draft.start}
                    limit={getLeadTimeLimit("start", endLeadLimit)}
                    isDisabled={isDisabled}
                    trailing={(
                        <ReminderMenu
                            reminderClass={reminderClass}
                            draft={draft}
                            isDisabled={isDisabled}
                            onChange={onChange}
                        />
                    )}
                    onChange={(start) => void onChange({ ...draft, start })}
                    onEdit={(leadTime) => onEdit(
                        (current) => withLeadTime(current, "start", leadTime))}
                />
                {hasEnd && (
                    <EdgeField
                        edge="end"
                        reminderClass={reminderClass}
                        hasLabel
                        reminder={reminder.end}
                        draft={draft.end}
                        limit={getLeadTimeLimit("end", endLeadLimit)}
                        isDisabled={isDisabled}
                        onChange={(end) => void onChange({ ...draft, end })}
                        onEdit={(leadTime) => onEdit(
                            (current) => withLeadTime(current, "end", leadTime))}
                    />
                )}
            </div>
        </EventRow>
    );
}

interface ReminderMenuProps {
    reminderClass: ReminderClassName;
    draft: ReminderDraft;
    isDisabled?: boolean;
    onChange(draft: ReminderDraft): void | Promise<void>;
}

/**
 * The ⋮ menu of the row, with the progress flag for a class that has it, the request for a new
 * date after Dismiss and the priority. Disabled while both notifications are off.
 */
function ReminderMenu({ reminderClass, draft, isDisabled, onChange }: ReminderMenuProps) {
    return (
        <Dropdown
            className="calendar-event-reminder-menu"
            dropdownContainerClassName="reminder-priority-menu"
            buttonClassName="bx bx-dots-vertical-rounded"
            title={t("calendar.reminders.more_options")}
            iconAction
            hideToggleArrow
            placement="bottom-end"
            disabled={isDisabled || (!draft.start.isOn && !draft.end.isOn)}
        >
            {/* TODO: Show the switch once the progress of an event is implemented.
            {canTrackProgress(reminderClass) && (
                <FormListToggleableItem
                    icon="bx bx-timer"
                    title={t("reminders.track_progress")}
                    currentValue={draft.tracksOngoingProgress}
                    onChange={(tracksOngoingProgress) =>
                        onChange({ ...draft, tracksOngoingProgress })}
                />
            )}
            */}
            <FormListToggleableItem
                icon="bx bx-calendar"
                title={t("reminders.request_reschedule")}
                afterName={(
                    <ContextualHelp helpMessage={t("reminders.request_reschedule_help")} />
                )}
                currentValue={draft.asksForReschedule}
                onChange={(asksForReschedule) => onChange({ ...draft, asksForReschedule })}
            />
            <FormListHeader text={t("reminders.priority")} />
            {PRIORITIES.map((priority) => (
                <FormListItem
                    key={priority}
                    checkable
                    checked={draft.priority === priority}
                    description={PRIORITY_DESCRIPTIONS[priority]()}
                    onClick={() => void onChange({ ...draft, priority })}
                >
                    {PRIORITY_TITLES[priority]()}
                </FormListItem>
            ))}
        </Dropdown>
    );
}

interface EdgeFieldProps {
    edge: ReminderEdge;
    reminderClass: ReminderClassName;
    /** Whether the name of the switch is shown beside it. */
    hasLabel: boolean;
    reminder: EdgeReminder;
    draft: EdgeDraft;
    /** The longest lead time, in minutes. */
    limit: number;
    isDisabled?: boolean;
    /** Shown at the end of the row, after the time. */
    trailing?: ComponentChildren;
    onChange(draft: EdgeDraft): void;
    /** Receives each step of an edit of the custom time. */
    onEdit(leadTime: ReminderDuration): void;
}

/**
 * The switch of the notification about the start or the end and its time, then a row with the
 * duration field of a custom time.
 */
function EdgeField({
    edge, reminderClass, hasLabel, reminder, draft, limit, isDisabled, trailing, onChange, onEdit
}: EdgeFieldProps) {
    const name = edge === "start"
        ? REMINDER_CLASS_CAPTIONS[reminderClass].remind()
        : t("calendar.reminders.remind_at_end");
    const toggleId = useUniqueName(`reminder-${edge}`);
    const amountId = useUniqueName(`reminder-${edge}-amount`);
    const isBlocked = !draft.isOn && reminder.blocker !== null;
    const isLeadTimeDisabled = !!isDisabled || !draft.isOn || reminder.lock !== null;
    const hint = getEdgeHint(reminder, isBlocked, reminderClass);
    const [ isCustom, setIsCustom ] = useIsCustom(isPresetLeadTime(draft.leadTime));

    return (
        <>
            <div
                className={clsx("calendar-event-reminder", isBlocked && "is-disabled")}
                title={hint}
            >
                <FormToggle
                    id={toggleId}
                    aria-label={hasLabel ? undefined : name}
                    currentValue={draft.isOn}
                    disabled={isDisabled || isBlocked}
                    onChange={(isOn) => onChange({ ...draft, isOn })}
                />
                {hasLabel && <label for={toggleId}>{name}</label>}
                <LeadTimeSelect
                    edge={edge}
                    reminderClass={reminderClass}
                    draft={draft}
                    lock={reminder.lock}
                    isDisabled={isLeadTimeDisabled}
                    limit={limit}
                    isCustom={isCustom}
                    onCustomChange={setIsCustom}
                    onChange={onChange}
                />
            </div>
            {trailing}
            {isCustom && reminder.lock !== "several" && (
                <div
                    className={clsx("calendar-event-reminder-custom", isBlocked && "is-disabled")}
                    title={hint}
                >
                    <label for={amountId}>{t("reminders.remind_before")}</label>
                    <ReminderDurationInput
                        id={amountId}
                        duration={draft.leadTime}
                        isDisabled={isLeadTimeDisabled}
                        limit={limit}
                        label={t("reminders.remind_before")}
                        onChange={onEdit}
                    />
                </div>
            )}
        </>
    );
}

/** The tooltip of an edge: why it can't be switched on, or why its time can't change. */
export function getEdgeHint(
    reminder: EdgeReminder, isBlocked: boolean, reminderClass: ReminderClassName
) {
    const captions = REMINDER_CLASS_CAPTIONS[reminderClass];
    if (isBlocked) {
        return reminder.blocker === "no-end"
            ? t("calendar.reminders.no_end_hint")
            : captions.offElsewhereHint();
    }
    if (reminder.lock === "several") {
        return captions.severalHint();
    }
    return reminder.lock === "inherited" ? captions.inheritedHint() : undefined;
}
