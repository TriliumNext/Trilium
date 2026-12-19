import "./reminder_form.css";

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import { formatReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";

import { t } from "../../../services/i18n";
import { splitDateValue } from "../../../utils/date_text";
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
import DateInput from "../../react/DateInput";
import FormTextArea from "../../react/FormTextArea";
import FormToggle from "../../react/FormToggle";
import {
    CUSTOM_KEY, CustomDuration, isPresetLeadTime, LeadTimeSelect, PRIORITIES, PRIORITY_TITLES,
    useIsCustom
} from "../../react/ReminderFields";
import SegmentedChoice from "../../react/SegmentedChoice";
import {
    type DraftFault,
    fitDraftEnd,
    getDraftEnd,
    getDraftStart,
    moveDraftStart,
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
    /** Receives whether the text of the start or the end field passes its check. */
    onFieldCheck(edge: ReminderEdge, isValid: boolean): void;
}

/**
 * The fields of a reminder: a card with its start, its rule and the notification about the start,
 * a card with its end and the notification about the end, then the description, in no card, and
 * last the priority and the two flags under _More options_, in a card of their own. For a
 * longhand, a notice first explains that a new date moves the event.
 */
export default function ReminderForm({
    item, draft, fault, onChange, onFieldCheck
}: ReminderFormProps) {
    const change = (changes: Partial<ReminderFormDraft>) =>
        onChange(fitDraftEnd({ ...draft, ...changes }, item));
    const endLeadLimit = getEndLeadLimit(toEventDates(draft));
    const isWithEnd = endLeadLimit !== null;
    const start = getDraftStart(draft);
    const end = getDraftEnd(draft);

    return (
        <div className="reminder-form">
            {item?.isLonghand && (
                <Admonition type="note">{t("reminder_dialog.longhand_notice")}</Admonition>
            )}
            <Card>
                <OptionCardSection name="reminder-form-start" label={t("reminder_dialog.start")}>
                    <DateInput
                        value={start}
                        hasTime
                        isTimeRequired={false}
                        isRequired
                        startDate={draft.startDate}
                        endDate={splitDateValue(end).date}
                        onChange={(value) => value && change(moveDraftStart(draft, value))}
                        onCheck={({ isValid }) => onFieldCheck("start", isValid)}
                    />
                </OptionCardSection>
                <OptionCardSection
                    label={t("calendar.recurrence.repeats")}
                    error={fault === "unsupported-rule"
                        ? t("reminder_dialog.unsupported_rule")
                        : undefined}
                >
                    <RecurrenceDropdown
                        value={draft.recurrence}
                        onChange={(recurrence) => change({ recurrence })}
                    />
                </OptionCardSection>
                <NoticeField
                    edge="start"
                    draft={draft.start}
                    reminder={item?.edges?.start ?? null}
                    limit={getLeadTimeLimit("start", endLeadLimit)}
                    hint={getNoticeHint(item, "start", draft.start, isWithEnd)}
                    onChange={(start) => change({ start })}
                />
            </Card>
            <Card>
                <OptionCardSection name="reminder-form-end" label={t("reminder_dialog.end")}>
                    <DateInput
                        value={end}
                        // A reminder without a start time lasts whole days.
                        hasTime={!!draft.startTime}
                        isTimeRequired={false}
                        mode="rangeEnd"
                        startDate={draft.startDate}
                        minDate={start}
                        onChange={(value) => {
                            const { date, time } = splitDateValue(value);
                            change({ endDate: date ?? "", endTime: time ?? "" });
                        }}
                        onCheck={({ isValid }) => onFieldCheck("end", isValid)}
                    />
                </OptionCardSection>
                <NoticeField
                    edge="end"
                    // Without an end, the end notifies nothing.
                    draft={isWithEnd ? draft.end : { ...draft.end, isOn: false }}
                    reminder={item?.edges?.end ?? null}
                    limit={getLeadTimeLimit("end", endLeadLimit)}
                    isDisabled={!isWithEnd}
                    hint={getNoticeHint(item, "end", draft.end, isWithEnd)}
                    onChange={(end) => change({ end })}
                />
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
                        {t("reminder_dialog.too_long")}
                    </small>
                )}
            </div>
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
        </div>
    );
}

interface NoticeFieldProps {
    edge: ReminderEdge;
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
 * The _Notify_ row of the start or the end: _Off_, a preset or a custom time, with the number and
 * the unit of a custom time in a row nested under it. A locked custom time shows its number and
 * unit disabled.
 */
function NoticeField({
    edge, draft, reminder, limit, isDisabled, hint, onChange
}: NoticeFieldProps) {
    const [ isCustom, setIsCustom ] = useIsCustom(isPresetLeadTime(draft.leadTime));
    const lock = reminder?.lock ?? null;
    // An `off` from another note keeps a longhand edge off.
    const isBlocked = !draft.isOn && reminder?.blocker === "off-elsewhere";

    return (
        <OptionCardSection
            label={t("reminder_dialog.notify")}
            title={hint}
            subSectionsVisible={draft.isOn && isCustom && lock !== "several"}
            subSections={
                <OptionCardSection label={t("reminders.remind_before")} title={hint} inline>
                    <div className="reminder-form-custom">
                        <CustomDuration
                            duration={draft.leadTime}
                            isDisabled={!!isDisabled || lock !== null}
                            limit={limit}
                            amountLabel={t("reminders.remind_before")}
                            onChange={(leadTime) => onChange({ ...draft, leadTime })}
                        />
                    </div>
                </OptionCardSection>
            }
        >
            <LeadTimeSelect
                edge={edge}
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
        </OptionCardSection>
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
