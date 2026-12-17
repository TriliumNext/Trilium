import "./reminder_form.css";

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import { formatReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";

import { t } from "../../../services/i18n";
import LabelValueInput from "../../attribute_widgets/label_value_input";
import { RecurrenceDropdown } from "../../collections/calendar/RecurrenceEditor";
import { getEdgeHint } from "../../collections/calendar/ReminderEditor";
import {
    type EdgeDraft,
    type EdgeReminder,
    getEndLeadLimit,
    getLeadTimeLimit
} from "../../collections/reminder_model";
import Admonition from "../../react/Admonition";
import { Card, ExpandableCardSection, OptionCardSection } from "../../react/Card";
import { FieldCaption } from "../../react/FormGroup";
import FormTextArea from "../../react/FormTextArea";
import FormToggle from "../../react/FormToggle";
import { useUniqueName } from "../../react/hooks/dom";
import {
    CUSTOM_KEY, CustomDuration, isPresetLeadTime, LeadTimeSelect, PRIORITIES, PRIORITY_TITLES,
    useIsCustom
} from "../../react/ReminderFields";
import SegmentedChoice from "../../react/SegmentedChoice";
import {
    type DraftFault,
    fitDraftEnd,
    type ReminderFormDraft,
    type ReminderItem,
    toEventDates
} from "./reminder_items";

interface ReminderFormProps {
    /** The reminder that the form edits, `null` for a new shorthand. */
    item: ReminderItem | null;
    draft: ReminderFormDraft;
    fault: DraftFault | null;
    onChange(draft: ReminderFormDraft): void;
}

/**
 * The fields of a reminder: its dates and times, its rule and its two notifications, then the
 * priority and the two flags in a card of their own, under _More options_, and the description
 * last, in no card. For a longhand, a notice first explains that a new date moves the event.
 */
export default function ReminderForm({ item, draft, fault, onChange }: ReminderFormProps) {
    const change = (changes: Partial<ReminderFormDraft>) =>
        onChange(fitDraftEnd({ ...draft, ...changes }, item));
    const endLeadLimit = getEndLeadLimit(toEventDates(draft));
    const isWithEnd = endLeadLimit !== null;

    return (
        <div className="reminder-form">
            {item?.isLonghand && (
                <Admonition type="note">{t("reminder_dialog.longhand_notice")}</Admonition>
            )}
            <Card>
                <OptionCardSection
                    label={t("calendar.dates.date")}
                    stacked
                    error={fault === "invalid-date" || fault === "end-before-start"
                        ? FAULT_MESSAGES[fault]()
                        : undefined}
                >
                    <div className="reminder-form-pair">
                        <LabelValueInput
                            labelType="date"
                            value={draft.startDate}
                            onCommit={(startDate) => change({ startDate })}
                            inputProps={{
                                className: "form-control",
                                "aria-label": t("calendar.dates.start_date")
                            }}
                        />
                        <span className="reminder-form-separator" aria-hidden="true">–</span>
                        <LabelValueInput
                            labelType="date"
                            value={draft.endDate}
                            onCommit={(endDate) => change({ endDate })}
                            inputProps={{
                                className: "form-control",
                                "aria-label": t("calendar.dates.end_date")
                            }}
                        />
                    </div>
                </OptionCardSection>
                <OptionCardSection
                    label={t("calendar.dates.time")}
                    stacked
                    error={fault === "invalid-time" ? FAULT_MESSAGES[fault]() : undefined}
                >
                    <div className="reminder-form-pair">
                        <LabelValueInput
                            labelType="time"
                            value={draft.startTime}
                            onCommit={(startTime) => change({ startTime })}
                            inputProps={{
                                className: "form-control",
                                "aria-label": t("calendar.dates.start_time")
                            }}
                        />
                        <span className="reminder-form-separator" aria-hidden="true">–</span>
                        <LabelValueInput
                            labelType="time"
                            // A reminder without a start time lasts whole days.
                            value={draft.startTime ? draft.endTime : ""}
                            onCommit={(endTime) => change({ endTime })}
                            inputProps={{
                                className: "form-control",
                                "aria-label": t("calendar.dates.end_time"),
                                disabled: !draft.startTime,
                                title: draft.startTime
                                    ? undefined
                                    : t("reminder_dialog.no_start_time_hint")
                            }}
                        />
                    </div>
                </OptionCardSection>
                <OptionCardSection
                    label={t("calendar.recurrence.repeats")}
                    error={fault === "unsupported-rule" ? FAULT_MESSAGES[fault]() : undefined}
                >
                    <RecurrenceDropdown
                        value={draft.recurrence}
                        onChange={(recurrence) => change({ recurrence })}
                    />
                </OptionCardSection>
                <OptionCardSection
                    className="reminder-form-notify"
                    label={t("reminder_dialog.notify")}
                    stacked
                >
                    <NoticeField
                        edge="start"
                        draft={draft.start}
                        reminder={item?.edges?.start ?? null}
                        limit={getLeadTimeLimit("start", endLeadLimit)}
                        hint={getNoticeHint(item, "start", draft.start, isWithEnd)}
                        onChange={(start) => change({ start })}
                    />
                    <span className="reminder-form-separator" aria-hidden="true">–</span>
                    <NoticeField
                        edge="end"
                        caption={t("reminder_dialog.notify_at_end")}
                        // Without an end, the end notifies nothing.
                        draft={isWithEnd ? draft.end : { ...draft.end, isOn: false }}
                        reminder={item?.edges?.end ?? null}
                        limit={getLeadTimeLimit("end", endLeadLimit)}
                        isDisabled={!isWithEnd}
                        hint={getNoticeHint(item, "end", draft.end, isWithEnd)}
                        onChange={(end) => change({ end })}
                    />
                </OptionCardSection>
            </Card>
            <Card>
                <ExpandableCardSection label={t("reminder_dialog.more_options")}>
                    <OptionCardSection label={t("reminders.priority")} inline>
                        <SegmentedChoice
                            options={PRIORITY_OPTIONS.map((priority) => ({
                                value: priority, label: PRIORITY_TITLES[priority]()
                            }))}
                            currentValue={draft.priority}
                            onChange={(priority) => change({ priority })}
                        />
                    </OptionCardSection>
                    <OptionCardSection
                        name="reminder-form-track-progress"
                        label={t("reminders.track_progress")}
                    >
                        <FormToggle
                            currentValue={draft.tracksOngoingProgress}
                            onChange={(tracksOngoingProgress) => change({ tracksOngoingProgress })}
                        />
                    </OptionCardSection>
                    <OptionCardSection
                        name="reminder-form-reschedule"
                        label={t("reminders.request_reschedule")}
                    >
                        <FormToggle
                            currentValue={draft.asksForReschedule}
                            onChange={(asksForReschedule) => change({ asksForReschedule })}
                        />
                    </OptionCardSection>
                </ExpandableCardSection>
            </Card>
            <div className="reminder-form-description">
                <FormTextArea
                    rows={2}
                    currentValue={draft.description}
                    placeholder={t("reminder_dialog.description")}
                    aria-label={t("reminder_dialog.description")}
                    onChange={(description) => change({ description })}
                />
                {fault === "too-long" && (
                    <small className="form-field-error" role="alert">
                        {FAULT_MESSAGES[fault]()}
                    </small>
                )}
            </div>
        </div>
    );
}

interface NoticeFieldProps {
    edge: ReminderEdge;
    /** The caption above the list, which then names it. */
    caption?: string;
    draft: EdgeDraft;
    /** The edge of a longhand as its labels give it, with what locks it. */
    reminder: EdgeReminder | null;
    /** The longest lead time, in minutes. */
    limit: number;
    isDisabled?: boolean;
    /** Why the notification can't change, shown on hover. */
    hint?: string;
    onChange(draft: EdgeDraft): void;
}

/**
 * The time of a notification: its caption, _Off_, a preset or a custom time, and the number and
 * unit of a custom time, each a cell of the grid of both notifications. A locked custom time shows
 * its number and unit disabled.
 */
function NoticeField({
    edge, caption, draft, reminder, limit, isDisabled, hint, onChange
}: NoticeFieldProps) {
    const [ isCustom, setIsCustom ] = useIsCustom(isPresetLeadTime(draft.leadTime));
    const selectId = useUniqueName(`reminder-notice-${edge}`);
    const lock = reminder?.lock ?? null;
    // An `off` from another note keeps a longhand edge off.
    const isBlocked = !draft.isOn && reminder?.blocker === "off-elsewhere";

    return (
        <>
            {caption && (
                <FieldCaption htmlFor={selectId} className={`reminder-form-caption is-${edge}`}>
                    {caption}
                </FieldCaption>
            )}
            <div className={`reminder-form-notice is-${edge}`} title={hint}>
                <LeadTimeSelect
                    edge={edge}
                    id={caption ? selectId : undefined}
                    chosenKey={isCustom ? CUSTOM_KEY : formatReminderDuration(draft.leadTime)}
                    lock={lock}
                    isDisabled={!!isDisabled || isBlocked}
                    limit={limit}
                    isOff={!draft.isOn}
                    onOff={() => onChange({ ...draft, isOn: false })}
                    onOn={() => onChange({ ...draft, isOn: true })}
                    onCustom={() => {
                        setIsCustom(true);
                        onChange({ ...draft, isOn: true });
                    }}
                    onChange={(leadTime) => {
                        setIsCustom(false);
                        onChange({ isOn: true, leadTime });
                    }}
                />
            </div>
            {draft.isOn && isCustom && lock !== "several" && (
                <div className={`reminder-form-custom is-${edge}`} title={hint}>
                    <CustomDuration
                        duration={draft.leadTime}
                        isDisabled={!!isDisabled || lock !== null}
                        limit={limit}
                        amountLabel={t("reminders.remind_before")}
                        onChange={(leadTime) => onChange({ ...draft, leadTime })}
                    />
                </div>
            )}
        </>
    );
}

/** Why a notification can't be switched on or can't change its time, or nothing. */
function getNoticeHint(
    item: ReminderItem | null, edge: ReminderEdge, draft: EdgeDraft, isWithEnd: boolean
) {
    if (edge === "end" && !isWithEnd) {
        return t("reminder_dialog.no_end_hint");
    }
    const reminder = item?.edges?.[edge];
    if (!reminder) {
        return undefined;
    }
    return getEdgeHint(reminder, !draft.isOn && reminder.blocker === "off-elsewhere");
}

/** The priorities from the lowest, as a row reads them. */
const PRIORITY_OPTIONS = [ ...PRIORITIES ].reverse();

const FAULT_MESSAGES: Record<DraftFault, () => string> = {
    "invalid-date": () => t("reminder_dialog.invalid_date"),
    "invalid-time": () => t("reminder_dialog.invalid_time"),
    "end-before-start": () => t("reminder_dialog.end_before_start"),
    "unsupported-rule": () => t("reminder_dialog.unsupported_rule"),
    "too-long": () => t("reminder_dialog.too_long")
};
