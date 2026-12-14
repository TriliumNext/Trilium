import "./ReminderEditor.css";

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    formatReminderDuration,
    type ReminderDuration,
    reminderDurationToMinutes
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import type { ReminderPriority } from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import clsx from "clsx";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import { t } from "../../../services/i18n";
import Dropdown from "../../react/Dropdown";
import { FormListHeader, FormListItem, FormListToggleableItem } from "../../react/FormList";
import FormSelect from "../../react/FormSelect";
import FormTextBox from "../../react/FormTextBox";
import FormToggle from "../../react/FormToggle";
import { useUniqueName } from "../../react/hooks/dom";
import { useTriliumEvent } from "../../react/hooks/events";
import { writeEventReminder } from "./api";
import { EventRow } from "./EventField";
import {
    type EdgeDraft,
    type EdgeReminder,
    type EventDateValues,
    type EventReminder,
    fromLeadTimeAmount,
    getEndLeadLimit,
    getLeadTimeLimit,
    getLeadTimeUnit,
    LEAD_TIME_PRESETS,
    type LeadTimeUnit,
    readEndLeadLimit,
    readEventReminder,
    readNewEventReminderLabels,
    readReminderLabels,
    type ReminderDraft,
    toLeadTimeAmount,
    toReminderDraft,
    UNIT_MINUTES
} from "./reminder_model";

/**
 * The reminder row of the event popup: a notification at the start and one at the end, each with
 * its time, and a menu with the other options. It writes the longhand labels of the note, as
 * `reminder_model.ts` plans them.
 */
export default function ReminderEditor({ note }: { note: FNote }) {
    const { reminder, draft, endLeadLimit, apply } = useEventReminder(note);

    return (
        <ReminderFields
            reminder={reminder}
            draft={draft}
            endLeadLimit={endLeadLimit}
            onChange={apply}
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
 * `newEvent()` to write with the note.
 */
export function NewEventReminderEditor({
    parentNote, templateNoteId, dates, draft, onChange
}: NewEventReminderEditorProps) {
    const endLeadLimit = getEndLeadLimit(dates);
    const labels = readNewEventReminderLabels(parentNote, templateNoteId);
    const reminder = readEventReminder(labels, endLeadLimit !== null);
    const base = draft ?? toReminderDraft(reminder, null);
    // Without an end, `newEvent()` writes no notification about the end.
    const shown = { ...base, end: { ...base.end, isOn: base.end.isOn && endLeadLimit !== null } };

    return (
        <ReminderFields
            reminder={reminder}
            draft={shown}
            endLeadLimit={endLeadLimit}
            onChange={onChange}
        />
    );
}

interface ReminderFieldsProps {
    reminder: EventReminder;
    draft: ReminderDraft;
    /** The longest lead time of the end, in minutes; `null` for an event without an end. */
    endLeadLimit: number | null;
    onChange(draft: ReminderDraft): void | Promise<void>;
}

/** The row itself: the switches and times of the start and the end, and the ⋮ menu. */
function ReminderFields({ reminder, draft, endLeadLimit, onChange }: ReminderFieldsProps) {
    return (
        <EventRow
            className="calendar-event-reminder-row"
            icon="bx-alarm"
            title={t("calendar.reminders.title")}
        >
            <div className="calendar-event-reminders">
                <EdgeField
                    edge="start"
                    reminder={reminder.start}
                    draft={draft.start}
                    limit={getLeadTimeLimit("start", endLeadLimit)}
                    trailing={<ReminderMenu draft={draft} onChange={onChange} />}
                    onChange={(start) => void onChange({ ...draft, start })}
                />
                <EdgeField
                    edge="end"
                    reminder={reminder.end}
                    draft={draft.end}
                    limit={getLeadTimeLimit("end", endLeadLimit)}
                    onChange={(end) => void onChange({ ...draft, end })}
                />
            </div>
        </EventRow>
    );
}

/**
 * The reminder of `note` as its labels give it, the draft that the row shows, and `apply()`, which
 * writes a draft. While the writes run, the row shows the last draft asked for.
 */
function useEventReminder(note: FNote) {
    const [ , setRevision ] = useState(0);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getAttributeRows().some((row) => attributes.isAffecting(row, note))) {
            setRevision((revision) => revision + 1);
        }
    });

    const endLeadLimit = readEndLeadLimit(note);
    const reminder = readEventReminder(readReminderLabels(note), endLeadLimit !== null);
    const remembered = useRef<ReminderDraft | null>(null);
    remembered.current = toReminderDraft(reminder, remembered.current);

    const [ pending, setPending ] = useState<ReminderDraft | null>(null);
    const queued = useRef<ReminderDraft | null>(null);
    const isWriting = useRef(false);

    async function apply(draft: ReminderDraft) {
        setPending(draft);
        queued.current = draft;
        if (isWriting.current) {
            return;
        }

        isWriting.current = true;
        try {
            // Each draft is planned from the labels that the writes before it left.
            while (queued.current) {
                const next = queued.current;
                queued.current = null;
                await writeEventReminder(note, next);
            }
        } catch {
            // `server` shows the error of the failed request. The row then shows the labels again.
            queued.current = null;
        } finally {
            isWriting.current = false;
            setPending(null);
        }
    }

    return { reminder, endLeadLimit, draft: pending ?? remembered.current, apply };
}

interface ReminderMenuProps {
    draft: ReminderDraft;
    onChange(draft: ReminderDraft): void | Promise<void>;
}

/**
 * The ⋮ menu of the row, with the progress flag, the request for a new date after Dismiss and the
 * priority. Disabled while both notifications are off.
 */
function ReminderMenu({ draft, onChange }: ReminderMenuProps) {
    return (
        <Dropdown
            className="calendar-event-reminder-menu"
            buttonClassName="bx bx-dots-vertical-rounded"
            title={t("calendar.reminders.more_options")}
            iconAction
            hideToggleArrow
            placement="bottom-end"
            disabled={!draft.start.isOn && !draft.end.isOn}
        >
            <FormListToggleableItem
                icon="bx bx-timer"
                title={t("calendar.reminders.track_progress")}
                currentValue={draft.tracksOngoingProgress}
                onChange={(tracksOngoingProgress) => onChange({ ...draft, tracksOngoingProgress })}
            />
            <FormListToggleableItem
                icon="bx bx-calendar"
                title={t("calendar.reminders.request_reschedule")}
                currentValue={draft.asksForReschedule}
                onChange={(asksForReschedule) => onChange({ ...draft, asksForReschedule })}
            />
            <FormListHeader text={t("calendar.reminders.priority")} />
            {PRIORITIES.map((priority) => (
                <FormListItem
                    key={priority}
                    checkable
                    checked={draft.priority === priority}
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
    reminder: EdgeReminder;
    draft: EdgeDraft;
    /** The longest lead time, in minutes. */
    limit: number;
    /** Shown at the end of the row, after the time. */
    trailing?: ComponentChildren;
    onChange(draft: EdgeDraft): void;
}

/**
 * The switch of the notification about the start or the end and its time, then a row with the
 * number and the unit of a custom time.
 */
function EdgeField({ edge, reminder, draft, limit, trailing, onChange }: EdgeFieldProps) {
    const toggleId = useUniqueName(`reminder-${edge}`);
    const amountId = useUniqueName(`reminder-${edge}-amount`);
    const isBlocked = !draft.isOn && reminder.blocker !== null;
    const isLeadTimeDisabled = !draft.isOn || reminder.lock !== null;
    const hint = getEdgeHint(reminder, isBlocked);

    const key = formatReminderDuration(draft.leadTime);
    const isPreset = key === AT_THE_TIME_KEY || PRESET_KEYS.has(key);
    const [ isCustom, setIsCustom ] = useState(!isPreset);
    // A lead time that no preset matches can only show as a custom one.
    useEffect(() => {
        if (!isPreset) {
            setIsCustom(true);
        }
    }, [ isPreset ]);

    const setLeadTime = (leadTime: ReminderDuration) => onChange({ ...draft, leadTime });

    return (
        <>
            <div
                className={clsx("calendar-event-reminder", isBlocked && "is-disabled")}
                title={hint}
            >
                <FormToggle
                    id={toggleId}
                    currentValue={draft.isOn}
                    disabled={isBlocked}
                    onChange={(isOn) => onChange({ ...draft, isOn })}
                />
                <label for={toggleId}>{EDGE_TITLES[edge]()}</label>
                <LeadTimeSelect
                    edge={edge}
                    chosenKey={isCustom ? CUSTOM_KEY : key}
                    lock={reminder.lock}
                    isDisabled={isLeadTimeDisabled}
                    limit={limit}
                    onCustom={() => setIsCustom(true)}
                    onChange={(leadTime) => {
                        setIsCustom(false);
                        setLeadTime(leadTime);
                    }}
                />
            </div>
            {trailing}
            {isCustom && reminder.lock !== "several" && (
                <div
                    className={clsx("calendar-event-reminder-custom", isBlocked && "is-disabled")}
                    title={hint}
                >
                    <label for={amountId}>{t("calendar.reminders.remind_before")}</label>
                    <CustomLeadTime
                        amountId={amountId}
                        leadTime={draft.leadTime}
                        isDisabled={isLeadTimeDisabled}
                        limit={limit}
                        onChange={setLeadTime}
                    />
                </div>
            )}
        </>
    );
}

interface LeadTimeSelectProps {
    edge: ReminderEdge;
    /** The chosen item: a lead time as `formatReminderDuration()` writes it, or `custom`. */
    chosenKey: string;
    lock: EdgeReminder["lock"];
    isDisabled: boolean;
    /** The longest lead time, in minutes. A longer preset is disabled. */
    limit: number;
    onCustom(): void;
    onChange(leadTime: ReminderDuration): void;
}

interface LeadTimeChoice {
    key: string;
    title: string;
    isDisabled?: boolean;
}

/** The list of the times of a notification: the time itself, the preset lead times and _Custom_. */
function LeadTimeSelect({
    edge, chosenKey, lock, isDisabled, limit, onCustom, onChange
}: LeadTimeSelectProps) {
    const choices: LeadTimeChoice[] = [
        { key: AT_THE_TIME_KEY, title: AT_THE_TIME_TITLES[edge]() },
        ...LEAD_TIME_PRESETS.map((preset) => ({
            key: formatReminderDuration(preset),
            title: describeLeadTime(preset),
            isDisabled: reminderDurationToMinutes(preset) > limit
        })),
        { key: CUSTOM_KEY, title: t("calendar.reminders.custom") }
    ];
    let current = chosenKey;
    if (lock === "several") {
        choices.push({ key: SEVERAL_KEY, title: t("calendar.reminders.several") });
        current = SEVERAL_KEY;
    }

    const onPick = (picked: string) => {
        if (picked === CUSTOM_KEY) {
            onCustom();
            return;
        }
        const preset = [ AT_THE_TIME, ...LEAD_TIME_PRESETS ]
            .find((candidate) => formatReminderDuration(candidate) === picked);
        if (preset) {
            onChange(preset);
        }
    };

    return (
        <FormSelect
            values={choices}
            keyProperty="key"
            titleProperty="title"
            disabledProperty="isDisabled"
            currentValue={current}
            disabled={isDisabled}
            aria-label={LEAD_TIME_TITLES[edge]()}
            onChange={onPick}
        />
    );
}

interface CustomLeadTimeProps {
    /** The ID of the number, which the label of the row names. */
    amountId: string;
    leadTime: ReminderDuration;
    isDisabled: boolean;
    /** The longest lead time, in minutes. */
    limit: number;
    onChange(leadTime: ReminderDuration): void;
}

/** A custom lead time: a number and its unit. A number over the limit is lowered to it. */
function CustomLeadTime({ amountId, leadTime, isDisabled, limit, onChange }: CustomLeadTimeProps) {
    const [ chosenUnit, setChosenUnit ] = useState(() => getLeadTimeUnit(leadTime));
    // A lead time that is not a whole number of the chosen unit shows in a unit of its own.
    const unit = toLeadTimeAmount(leadTime, chosenUnit) === null
        ? getLeadTimeUnit(leadTime)
        : chosenUnit;
    const amount = toLeadTimeAmount(leadTime, unit) ?? 0;
    const getMaxAmount = (candidate: LeadTimeUnit) => Math.floor(limit / UNIT_MINUTES[candidate]);

    const commit = (nextAmount: number, nextUnit: LeadTimeUnit) => {
        setChosenUnit(nextUnit);
        const bounded = Math.min(Math.max(nextAmount, 0), getMaxAmount(nextUnit));
        onChange(fromLeadTimeAmount(bounded, nextUnit));
    };

    return (
        <>
            <FormTextBox
                id={amountId}
                className="calendar-event-reminder-amount"
                type="number"
                min={0}
                max={getMaxAmount(unit)}
                currentValue={String(amount)}
                disabled={isDisabled}
                onBlur={(value) => {
                    const parsed = parseInt(value, 10);
                    if (Number.isFinite(parsed)) {
                        commit(parsed, unit);
                    }
                }}
            />
            <FormSelect
                values={UNITS.map((candidate) => ({
                    key: candidate,
                    title: UNIT_TITLES[candidate](),
                    isDisabled: getMaxAmount(candidate) < 1
                }))}
                keyProperty="key"
                titleProperty="title"
                disabledProperty="isDisabled"
                currentValue={unit}
                disabled={isDisabled}
                aria-label={t("calendar.reminders.custom_unit")}
                onChange={(picked) => {
                    const nextUnit = UNITS.find((candidate) => candidate === picked);
                    if (nextUnit) {
                        commit(amount, nextUnit);
                    }
                }}
            />
        </>
    );
}

/** The tooltip of an edge: why it can't be switched on, or why its time can't change. */
function getEdgeHint(reminder: EdgeReminder, isBlocked: boolean) {
    if (isBlocked) {
        return reminder.blocker === "no-end"
            ? t("calendar.reminders.no_end_hint")
            : t("calendar.reminders.off_elsewhere_hint");
    }
    if (reminder.lock === "several") {
        return t("calendar.reminders.several_hint");
    }
    return reminder.lock === "inherited" ? t("calendar.reminders.inherited_hint") : undefined;
}

/** The name of a preset lead time in the list, such as "15 min before". */
function describeLeadTime({ days, minutes }: ReminderDuration) {
    if (days > 0) {
        return t("calendar.reminders.days_before", { count: days });
    }
    if (minutes % 60 === 0) {
        return t("calendar.reminders.hours_before", { count: minutes / 60 });
    }
    return t("calendar.reminders.minutes_before", { count: minutes });
}

const AT_THE_TIME: ReminderDuration = { days: 0, minutes: 0 };
const AT_THE_TIME_KEY = formatReminderDuration(AT_THE_TIME);
const PRESET_KEYS = new Set(LEAD_TIME_PRESETS.map(formatReminderDuration));
const CUSTOM_KEY = "custom";
const SEVERAL_KEY = "several";
const UNITS: LeadTimeUnit[] = [ "m", "h", "d" ];
const PRIORITIES: ReminderPriority[] = [ "high", "medium", "low" ];

const EDGE_TITLES: Record<ReminderEdge, () => string> = {
    start: () => t("calendar.reminders.remind"),
    end: () => t("calendar.reminders.remind_at_end")
};

const AT_THE_TIME_TITLES: Record<ReminderEdge, () => string> = {
    start: () => t("calendar.reminders.at_start"),
    end: () => t("calendar.reminders.at_end")
};

const LEAD_TIME_TITLES: Record<ReminderEdge, () => string> = {
    start: () => t("calendar.reminders.start_lead_time"),
    end: () => t("calendar.reminders.end_lead_time")
};

const UNIT_TITLES: Record<LeadTimeUnit, () => string> = {
    m: () => t("calendar.reminders.unit_minutes"),
    h: () => t("calendar.reminders.unit_hours"),
    d: () => t("calendar.reminders.unit_days")
};

const PRIORITY_TITLES: Record<ReminderPriority, () => string> = {
    high: () => t("calendar.reminders.priority_high"),
    medium: () => t("calendar.reminders.priority_medium"),
    low: () => t("calendar.reminders.priority_low")
};
