import "./reminder_form.css";

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    getReminderClass, REMINDER_CLASSES, type ReminderClassName
} from "@triliumnext/commons/src/lib/reminders/classes.js";
import clsx from "clsx";
import { useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import { REMINDER_CLASS_CAPTIONS } from "../../../services/reminder_classes";
import { isMobile } from "../../../services/utils";
import { splitDateValue } from "../../../utils/date_text";
import RecurrenceCardSection from "../../collections/calendar/RecurrenceCardSection";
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
import {
    isPresetLeadTime, LeadTimeSelect, PRIORITIES, PRIORITY_TITLES, ReminderDurationInput,
    ReminderFlagSections, useIsCustom
} from "../../react/ReminderFields";
import SegmentedChoice from "../../react/SegmentedChoice";
import ReminderDates, { type ReminderDateFields } from "./reminder_dates";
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
    reminderClass: ReminderClassName;
    /** Called for a pick of another class, which a new reminder offers. */
    onClassChange?(reminderClass: ReminderClassName): void;
    draft: ReminderFormDraft;
    fault: DraftFault | null;
    /** Whether the form shows the start and the end alone, as a reschedule edits them. */
    isDatesOnly?: boolean;
    /** Whether the dates are those of the note. By default, whether `item` is a longhand. */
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
 * follows, in no card, and then the priority and the two flags under _More options_. For the
 * dates of the note, a notice first says what a new date moves. A new reminder begins with the
 * choice of its class, and the form has no field for a part that the class lacks.
 */
export default function ReminderForm({
    item, reminderClass, onClassChange, draft, fault, isDatesOnly, isEntryDate, endPlaceholder,
    onChange, onFieldCheck
}: ReminderFormProps) {
    const captions = REMINDER_CLASS_CAPTIONS[reminderClass];
    // The field that the calendar of the desktop layout edits.
    const [ activeEdge, setActiveEdge ] = useState<ReminderEdge>("start");
    const change = (changes: Partial<ReminderFormDraft>) =>
        onChange(fitDraftEnd({ ...draft, ...changes }, item));
    const endLeadLimit = getEndLeadLimit(toEventDates(draft));
    const isWithEnd = endLeadLimit !== null;
    const bothFields = getDateFields(draft, change, onFieldCheck, endPlaceholder);
    const fields = hasEndDate(reminderClass) ? bothFields : { ...bothFields, end: null };
    const shownEdge = fields.end ? activeEdge : "start";
    const isMobileLayout = isMobile();

    const repeats = (
        <RecurrenceCardSection
            value={draft.recurrence}
            error={fault === "unsupported-rule"
                ? t("reminder_dialog.unsupported_rule")
                : undefined}
            onChange={(recurrence) => change({ recurrence })}
        />
    );
    const startNotice = (
        <NoticeField
            edge="start"
            reminderClass={reminderClass}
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
            reminderClass={reminderClass}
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
            {onClassChange && (
                <SegmentedChoice
                    className="reminder-form-class"
                    options={REMINDER_CLASSES.map(({ name }) => ({
                        value: name, label: REMINDER_CLASS_CAPTIONS[name].name()
                    }))}
                    currentValue={reminderClass}
                    onChange={onClassChange}
                />
            )}
            {(isEntryDate ?? item?.isLonghand) && (
                <Admonition type="note">{captions.longhandNotice()}</Admonition>
            )}
            {isMobileLayout ? (
                <>
                    <Card>
                        <OptionCardSection
                            name="reminder-form-start"
                            label={captions.startDate()}
                        >
                            <DateInput {...fields.start} />
                        </OptionCardSection>
                        {!isDatesOnly && <>{repeats}{startNotice}</>}
                    </Card>
                    {fields.end && (
                        <Card>
                            <OptionCardSection
                                name="reminder-form-end"
                                label={t("reminder_dialog.end_date_optional")}
                            >
                                <DateInput {...fields.end} />
                            </OptionCardSection>
                            {!isDatesOnly && endNotice}
                        </Card>
                    )}
                </>
            ) : (
                <>
                    <ReminderDates
                        fields={fields}
                        startLabel={captions.startDate()}
                        activeEdge={shownEdge}
                        onActivate={setActiveEdge}
                    />
                    {!isDatesOnly && (shownEdge === "start"
                        ? <Card key="start">{repeats}{startNotice}</Card>
                        : <Card key="end">{endNotice}</Card>)}
                </>
            )}
            {!isDatesOnly && (
                <DescriptionAndOptions
                    reminderClass={reminderClass}
                    draft={draft}
                    fault={fault}
                    change={change}
                />
            )}
        </div>
    );
}

/**
 * Whether the date fields of a `ReminderForm` pass their checks, and its `onFieldCheck()`. The end
 * counts only for a class that has one: a field that is gone reports no check.
 */
export function useFieldChecks(reminderClass: ReminderClassName | undefined) {
    const [ checks, setChecks ] =
        useState<Record<ReminderEdge, boolean>>({ start: true, end: true });
    const onFieldCheck = (edge: ReminderEdge, isValid: boolean) =>
        setChecks((current) => ({ ...current, [edge]: isValid }));
    const isEndValid = checks.end || (!!reminderClass && !hasEndDate(reminderClass));
    return { areFieldsValid: checks.start && isEndValid, onFieldCheck };
}

/** Whether the reminders of a class have an end date. */
function hasEndDate(reminderClass: ReminderClassName) {
    return getReminderClass(reminderClass).dates.endDate !== null;
}

interface DescriptionAndOptionsProps {
    reminderClass: ReminderClassName;
    draft: ReminderFormDraft;
    fault: DraftFault | null;
    change(changes: Partial<ReminderFormDraft>): void;
}

/** The description, in no card, and the priority and the two flags under _More options_. */
function DescriptionAndOptions({
    reminderClass, draft, fault, change
}: DescriptionAndOptionsProps) {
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
                    <ReminderFlagSections
                        reminderClass={reminderClass}
                        draft={draft}
                        onChange={change}
                    />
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
): ReminderDateFields {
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
            hasClearButton: true,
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
    reminderClass: ReminderClassName;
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
 * The _Notify at start_ or _Notify at end_ row: _Off_, a preset or a custom time, with the duration
 * field of a custom time in a row nested under it. A locked custom time shows its field disabled.
 */
function NoticeField({
    edge, reminderClass, draft, reminder, limit, isDisabled, hint, onChange
}: NoticeFieldProps) {
    const [ isCustom, setIsCustom ] = useIsCustom(isPresetLeadTime(draft.leadTime));
    const lock = reminder?.lock ?? null;
    // An `off` from another note keeps a longhand edge off.
    const isBlocked = !draft.isOn && reminder?.blocker === "off-elsewhere";

    return (
        <OptionCardSection
            label={edge === "start"
                ? REMINDER_CLASS_CAPTIONS[reminderClass].notify()
                : t("reminder_dialog.notify_at_end")}
            title={hint}
            subSectionsVisible={draft.isOn && isCustom && lock !== "several"}
            subSections={
                <OptionCardSection label={t("reminders.remind_before")} title={hint} inline>
                    <ReminderDurationInput
                        duration={draft.leadTime}
                        limit={limit}
                        isDisabled={!!isDisabled || lock !== null}
                        label={t("reminders.remind_before")}
                        onChange={(leadTime) => onChange({ ...draft, leadTime })}
                    />
                </OptionCardSection>
            }
        >
            <LeadTimeSelect
                edge={edge}
                reminderClass={reminderClass}
                draft={draft}
                lock={lock}
                isDisabled={!!isDisabled || isBlocked}
                limit={limit}
                hasOff
                isCustom={isCustom}
                onCustomChange={setIsCustom}
                onChange={onChange}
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
    return getEdgeHint(reminder, !draft.isOn && reminder.blocker === "off-elsewhere",
        item.reminderClass);
}

/** The priorities from the lowest, as a row reads them. */
const PRIORITY_OPTIONS = [ ...PRIORITIES ].reverse();
