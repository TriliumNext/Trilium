import "./reminder_form.css";

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import { formatReminderDuration } from "@triliumnext/commons/src/lib/reminders/durations.js";
import clsx from "clsx";
import { useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import { isMobile } from "../../../services/utils";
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
import DateInput, { type DateInputProps } from "../../react/DateInput";
import FormTextArea from "../../react/FormTextArea";
import FormToggle from "../../react/FormToggle";
import {
    CUSTOM_KEY, CustomDuration, isPresetLeadTime, LeadTimeSelect, PRIORITIES, PRIORITY_TITLES,
    useIsCustom
} from "../../react/ReminderFields";
import SegmentedChoice from "../../react/SegmentedChoice";
import ReminderDates from "./reminder_dates";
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
    /** The reminder that the form edits, `null` for a new shorthand or a reschedule. */
    item: ReminderItem | null;
    draft: ReminderFormDraft;
    fault: DraftFault | null;
    /** Whether the form shows the start and the end alone, as a reschedule edits them. */
    isDatesOnly?: boolean;
    /** Whether the dates are a calendar entry's. By default, whether `item` is the longhand. */
    isEntryDate?: boolean;
    /** What an empty end field shows, as a `DateInput` value. */
    endPlaceholder?: string;
    onChange(draft: ReminderFormDraft): void;
    /** Receives whether the text of the start or the end field passes its check. */
    onFieldCheck(edge: ReminderEdge, isValid: boolean): void;
}

/**
 * The fields of a reminder. On mobile, one card has the start, its rule and its notification, and
 * another card has the end and its notification. On desktop, the start and the end are fields side
 * by side above a calendar, and the card of the active field is under them. The description
 * follows, in no card, and then the priority and the two flags under _More options_. For a
 * calendar entry, a notice first says that a new date moves the event.
 */
export default function ReminderForm({
    item, draft, fault, isDatesOnly, isEntryDate, endPlaceholder, onChange, onFieldCheck
}: ReminderFormProps) {
    // The field that the calendar of the desktop layout edits.
    const [ activeEdge, setActiveEdge ] = useState<ReminderEdge>("start");
    const change = (changes: Partial<ReminderFormDraft>) =>
        onChange(fitDraftEnd({ ...draft, ...changes }, item));
    const endLeadLimit = getEndLeadLimit(toEventDates(draft));
    const isWithEnd = endLeadLimit !== null;
    const fields = getDateFields(draft, change, onFieldCheck, endPlaceholder);
    const isMobileLayout = isMobile();

    const repeats = (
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
    );
    const startNotice = (
        <NoticeField
            edge="start"
            draft={draft.start}
            reminder={item?.edges?.start ?? null}
            limit={getLeadTimeLimit("start", endLeadLimit)}
            hint={getNoticeHint(item, "start", draft.start, isWithEnd)}
            onChange={(start) => change({ start })}
        />
    );
    const endNotice = (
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
    );

    return (
        <div className={clsx("reminder-form", !isMobileLayout && "reminder-form-desktop")}>
            {(isEntryDate ?? item?.isLonghand) && (
                <Admonition type="note">{t("reminder_dialog.longhand_notice")}</Admonition>
            )}
            {isMobileLayout ? (
                <>
                    <Card>
                        <OptionCardSection
                            name="reminder-form-start"
                            label={t("calendar.dates.start_date")}
                        >
                            <DateInput {...fields.start} />
                        </OptionCardSection>
                        {!isDatesOnly && <>{repeats}{startNotice}</>}
                    </Card>
                    <Card>
                        <OptionCardSection
                            name="reminder-form-end"
                            label={t("calendar.dates.end_date")}
                        >
                            <DateInput {...fields.end} />
                        </OptionCardSection>
                        {!isDatesOnly && endNotice}
                    </Card>
                </>
            ) : (
                <>
                    <ReminderDates
                        fields={fields}
                        activeEdge={activeEdge}
                        onActivate={setActiveEdge}
                    />
                    {!isDatesOnly && (activeEdge === "start"
                        ? <Card key="start">{repeats}{startNotice}</Card>
                        : <Card key="end">{endNotice}</Card>)}
                </>
            )}
            {!isDatesOnly && <DescriptionAndOptions draft={draft} fault={fault} change={change} />}
        </div>
    );
}

/** The description, in no card, and the priority and the two flags under _More options_. */
function DescriptionAndOptions({ draft, fault, change }: {
    draft: ReminderFormDraft;
    fault: DraftFault | null;
    change(changes: Partial<ReminderFormDraft>): void;
}) {
    return (
        <>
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
        </>
    );
}

/** The props of the date fields of the start and the end, the same in both layouts. */
function getDateFields(
    draft: ReminderFormDraft,
    change: (changes: Partial<ReminderFormDraft>) => void,
    onFieldCheck: (edge: ReminderEdge, isValid: boolean) => void,
    endPlaceholder: string | undefined
): Record<ReminderEdge, DateInputProps> {
    const start = getDraftStart(draft);
    const end = getDraftEnd(draft);
    return {
        start: {
            value: start,
            hasTime: true,
            isTimeRequired: false,
            isRequired: true,
            startDate: draft.startDate,
            endDate: splitDateValue(end).date,
            onChange: (value) => value && change(moveDraftStart(draft, value)),
            onCheck: ({ isValid }) => onFieldCheck("start", isValid)
        },
        end: {
            value: end,
            placeholderValue: endPlaceholder,
            // A reminder without a start time lasts whole days.
            hasTime: !!draft.startTime,
            isTimeRequired: false,
            mode: "rangeEnd",
            startDate: draft.startDate,
            minDate: start,
            onChange: (value) => {
                const { date, time } = splitDateValue(value);
                change({ endDate: date ?? "", endTime: time ?? "" });
            },
            onCheck: ({ isValid }) => onFieldCheck("end", isValid)
        }
    };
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
 * The _Notify at start_ or _Notify at end_ row: _Off_, a preset or a custom time, with the number
 * and the unit of a custom time in a row nested under it. A locked custom time shows its number
 * and unit disabled.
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
            label={edge === "start"
                ? t("reminder_dialog.notify")
                : t("reminder_dialog.notify_at_end")}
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
