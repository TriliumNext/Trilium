import "./ReminderEditor.css";

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    formatReminderDuration,
    type ReminderDuration
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import clsx from "clsx";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";

import FNote from "../../../entities/fnote";
import attributes from "../../../services/attributes";
import { t } from "../../../services/i18n";
import Dropdown from "../../react/Dropdown";
import { FormListHeader, FormListItem, FormListToggleableItem } from "../../react/FormList";
import FormToggle from "../../react/FormToggle";
import { useUniqueName } from "../../react/hooks/dom";
import { useTriliumEvent } from "../../react/hooks/events";
import {
    CUSTOM_KEY, CustomDuration, isPresetLeadTime, LeadTimeSelect, PRIORITIES, PRIORITY_TITLES,
    useIsCustom
} from "../../react/ReminderFields";
import {
    type EdgeDraft,
    type EdgeReminder,
    type EventDateValues,
    type EventReminder,
    getEndLeadLimit,
    getLeadTimeLimit,
    readEventReminder,
    readNewEventReminderLabels,
    readReminderLabels,
    type ReminderDraft,
    toReminderDraft
} from "../reminder_model";
import { writeEventReminder } from "./api";
import { EventRow } from "./EventField";
import { readEndLeadLimit } from "./utils";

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
                title={t("reminders.track_progress")}
                currentValue={draft.tracksOngoingProgress}
                onChange={(tracksOngoingProgress) => onChange({ ...draft, tracksOngoingProgress })}
            />
            <FormListToggleableItem
                icon="bx bx-calendar"
                title={t("reminders.request_reschedule")}
                currentValue={draft.asksForReschedule}
                onChange={(asksForReschedule) => onChange({ ...draft, asksForReschedule })}
            />
            <FormListHeader text={t("reminders.priority")} />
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
    const [ isCustom, setIsCustom ] = useIsCustom(isPresetLeadTime(draft.leadTime));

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
                    chosenKey={isCustom ? CUSTOM_KEY : formatReminderDuration(draft.leadTime)}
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
                    <label for={amountId}>{t("reminders.remind_before")}</label>
                    <CustomDuration
                        amountId={amountId}
                        duration={draft.leadTime}
                        isDisabled={isLeadTimeDisabled}
                        limit={limit}
                        onChange={setLeadTime}
                    />
                </div>
            )}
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

const EDGE_TITLES: Record<ReminderEdge, () => string> = {
    start: () => t("calendar.reminders.remind"),
    end: () => t("calendar.reminders.remind_at_end")
};
