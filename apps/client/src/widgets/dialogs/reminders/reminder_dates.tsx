import "./reminder_dates.css";

import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import clsx from "clsx";
import type { RefObject, TargetedFocusEvent } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import { type DateInputDraft, splitDateValue } from "../../../utils/date_text";
import DateInput, {
    type DateInputCommit, type DateInputHandle, type DateInputProps
} from "../../react/DateInput";
import DatePicker from "../../react/DatePicker";
import { useUniqueName } from "../../react/hooks/dom";
import { isInsideOrOwned, usePressOutside } from "../../react/open_popups";

/** The props of the date field of the start and of the end, `null` without an end. */
export interface ReminderDateFields {
    start: DateInputProps;
    end: DateInputProps | null;
}

interface ReminderDatesProps {
    fields: ReminderDateFields;
    startLabel: string;
    /** The field that the calendar edits: the start without an end. */
    activeEdge: ReminderEdge;
    /** Called when a field takes the focus. */
    onActivate(edge: ReminderEdge): void;
}

/**
 * The start and the end of a reminder in the desktop layout: their fields side by side, or the
 * start alone, and a calendar under them that edits the active field. A pick in the calendar
 * commits the field at once. Typed text commits on Enter, when the other field takes the focus,
 * and when the focus leaves the fields and the calendar.
 */
export default function ReminderDates({
    fields, startLabel, activeEdge, onActivate
}: ReminderDatesProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const handles: Record<ReminderEdge, RefObject<DateInputHandle | null>> = {
        start: useRef<DateInputHandle>(null),
        end: useRef<DateInputHandle>(null)
    };
    const ids: Record<ReminderEdge, string> = {
        start: useUniqueName("reminder-dates-start"),
        end: useUniqueName("reminder-dates-end")
    };
    // Each field reports every change of its draft and of its check, so these copies stay current.
    const [ drafts, setDrafts ] = useState<Record<ReminderEdge, DateInputDraft>>(() => ({
        start: splitDateValue(fields.start.value),
        end: splitDateValue(fields.end?.value)
    }));
    const [ checks, setChecks ] = useState<Record<ReminderEdge, DateInputCommit>>({
        start: { isValid: false },
        end: { isValid: false }
    });
    // An end field that is mounted again reports its check, but not its draft.
    const hasEnd = fields.end !== null;
    useLayoutEffect(() => {
        if (!hasEnd) {
            setDrafts((current) => ({ ...current, end: splitDateValue(null) }));
        }
    }, [ hasEnd ]);
    const labels: Record<ReminderEdge, string> = {
        start: startLabel, end: t("reminder_dialog.end_date_optional")
    };
    const active = fields[activeEdge] ?? fields.start;
    const draft = drafts[activeEdge];
    // The calendar shows the draft of the active field, and the other field as it would commit.
    const shownStart = activeEdge === "start" ? drafts.start : toRangeBound(checks.start);
    const shownEnd = activeEdge === "end" ? drafts.end : toRangeBound(checks.end);
    const commitActive = () => handles[activeEdge].current?.commit();
    usePressOutside(rootRef, commitActive);

    /** Commits the active field, then makes `edge` the field that the calendar edits. */
    function activate(edge: ReminderEdge) {
        if (edge === activeEdge) return;
        commitActive();
        onActivate(edge);
    }

    /** Applies a pick of the calendar to the active field, and commits the field. */
    function pick(apply: (field: DateInputHandle) => void) {
        const field = handles[activeEdge].current;
        if (!field) return;
        apply(field);
        field.commit();
    }

    function onFocusOut(e: TargetedFocusEvent<HTMLDivElement>) {
        // The edit stays when the window loses the focus, as in a field with a dropdown.
        if (!document.hasFocus() || isInsideOrOwned(e.currentTarget, e.relatedTarget)) return;
        commitActive();
    }

    const renderField = (edge: ReminderEdge, field: DateInputProps) => (
        <>
            <label className={`reminder-dates-${edge}-label`} htmlFor={ids[edge]}>
                {labels[edge]}
            </label>
            <DateInput
                {...field}
                id={ids[edge]}
                className={`reminder-dates-${edge}`}
                hasDropdown={false}
                dateInputRef={handles[edge]}
                isActive={edge === activeEdge}
                onActivate={() => activate(edge)}
                onDraftChange={(next) => setDrafts((current) => ({ ...current, [edge]: next }))}
                onCheck={(result) => {
                    field.onCheck?.(result);
                    setChecks((current) => ({ ...current, [edge]: result }));
                }}
            />
        </>
    );

    return (
        <div ref={rootRef} className="reminder-dates" onFocusOut={onFocusOut}>
            <div className={clsx("reminder-dates-fields", !hasEnd && "is-start-alone")}>
                {renderField("start", fields.start)}
                {fields.end && <>
                    <span
                        className="bx bx-right-arrow-alt reminder-dates-arrow"
                        aria-hidden="true"
                    />
                    {renderField("end", fields.end)}
                </>}
            </div>
            <div role="group" aria-label={labels[activeEdge]}>
                <DatePicker
                    mode={active.mode}
                    value={draft.date}
                    hasTime={active.hasTime}
                    time={draft.time}
                    isTimeRequired={active.isTimeRequired}
                    startDate={shownStart.date}
                    endDate={hasEnd ? shownEnd.date : undefined}
                    startTime={shownStart.time}
                    endTime={hasEnd ? shownEnd.time : undefined}
                    minDate={active.minDate}
                    maxDate={active.maxDate}
                    enableScrollWheel
                    onChange={(date) => pick((field) => field.pickDate(date))}
                    onTimeChange={(time) => pick((field) => field.pickTime(time))}
                    onClear={active.isRequired ? undefined : () => pick((field) => field.clear())}
                />
            </div>
        </div>
    );
}

/** The other end of the range in the calendar: its value, or else the date of its text. */
function toRangeBound(result: DateInputCommit): DateInputDraft {
    return result.isValid ? splitDateValue(result.value) : { date: result.date, time: undefined };
}
