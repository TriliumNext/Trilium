import "./DateInput.css";

import clsx from "clsx";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

import { t } from "../../services/i18n";
import { isMobile, NARROW_LAYOUT } from "../../services/utils";
import {
    type DateInputDraft, type DateTextFormat, type DateValueLimits, formatTime, getDateTextFormat,
    getDateValueLimits, getLimitProblem, getTimeLimitsOfDay, getToday, isDateValue, isTimeValue,
    joinDateValue, limitTime, narrowLimits, parseDateText, splitDateValue, WHOLE_DAY
} from "../../utils/date_text";
import { formatDateText, getDatePlaceholder } from "../../utils/formatters";
import type { CalendarMode, findDay, focusShownView, getTodayDay } from "../launch_bar/Calendar";
import type DatePicker from "./DatePicker";
import { useMediaQuery } from "./hooks/dom";
import PickerInput, {
    fail, type FieldCheck, type FieldEditor, type FieldKind, pass, type PickerFieldProps,
    useInputHandle, usePickerDropdown, usePickerField
} from "./PickerInput";

export interface DateInputProps extends PickerFieldProps {
    /**
     * The date as `YYYY-MM-DD`, or with a time as `YYYY-MM-DDTHH:mm`. A time with `Z` or an offset
     * is shown in the local zone, and an edit drops the offset. Empty for no date. A new value ends
     * an edit. To end an edit and show the same value, call `cancel()` on the handle.
     */
    value: string | null | undefined;
    /**
     * Receives the new value in one of the two forms, or `null` for an emptied field. The host
     * gives it back as `value` in the same update.
     */
    onChange(value: string | null): void;
    /** Whether the text can have a time and the picker shows the time columns. Off by default. */
    hasTime?: boolean;
    /** With `hasTime`, whether every value has a time. On by default. */
    isTimeRequired?: boolean;
    /**
     * The first value that the field accepts, in one of the two forms of `value`. The calendar
     * disables what comes before it. Without it, 1000-01-01.
     */
    minDate?: string;
    /** The last value that the field accepts, in one of the two forms. Without it, 9999-12-31. */
    maxDate?: string;
    /**
     * The end of a range that the field holds, `rangeStart` or `rangeEnd`, as in `DatePicker`: the
     * field and its calendar accept nothing past the other end, and a time picked in an empty
     * field takes the day of the other end. `single` by default.
     */
    mode?: CalendarMode;
    /**
     * The first day of a range, as `YYYY-MM-DD`, which the calendar marks in every mode. The draft
     * of the field takes the place of the end that a range mode holds.
     */
    startDate?: string;
    /** The last day of a range, as `startDate`. */
    endDate?: string;
    /**
     * Whether the field has its calendar button and its dropdown. On by default. Turn it off for
     * a field that drives a calendar elsewhere in the UI.
     */
    hasDropdown?: boolean;
    /** Marks the field as the one that an external calendar edits. */
    isActive?: boolean;
    /** Called when the field takes the focus. */
    onActivate?(): void;
    /** Receives the date and the time that a calendar must show for the field. */
    onDraftChange?(draft: DateInputDraft): void;
    /**
     * Receives what `check()` returns, after the first render and each time it changes, also
     * when the draft stays as it is.
     */
    onCheck?(result: DateInputCommit): void;
    /** Receives the methods that a host calls: the picks of a calendar, the commit, the cancel. */
    dateInputRef?: RefObject<DateInputHandle | null>;
}

/**
 * What `check()` and `commit()` return. A failure keeps the date of the text when that date
 * passes and only the time fails, as a required time that is missing or a time outside the limits.
 */
export type DateInputCommit =
    | { isValid: true; value: string | null }
    | { isValid: false; date?: string };

/** The methods that a host calls. */
export interface DateInputHandle {
    /** Sets the date and keeps the time, as a click on a day does. */
    pickDate(date: string): void;
    /**
     * Sets the time, or removes it with `undefined`, as a time column does. A time in an empty
     * field also gets a date: today, or in a range mode the day of the other end.
     */
    pickTime(time: string | undefined): void;
    /** Empties the field, as _No date_ does. */
    clear(): void;
    /** Gives a required time that is missing the time that the calendar shows, as _Done_ does. */
    confirmTime(): void;
    /** Returns what `commit()` would return, and changes nothing. */
    check(): DateInputCommit;
    /** Commits the edit, as Enter does, and returns the result. */
    commit(): DateInputCommit;
    /** Ends the edit without a report, as Escape does. */
    cancel(): void;
    /** Focuses the text field, which opens its dropdown. */
    focus(): void;
}

/** The time of the examples in the messages: 2:30 PM. */
const EXAMPLE_TIME = "14:30";

const NO_DRAFT: DateInputDraft = { date: undefined, time: undefined };

/**
 * A text field for a date, and with `hasTime` for a date and a time, with a calendar in a
 * dropdown that opens when the field takes the focus. It reads typed text in the format of the
 * formatting locale, and in other forms only when they have one reading. A commit (Enter, a pick,
 * _Done_, the focus leaving the field and its dropdown, or `commit()`) reports a valid edit as an
 * ISO 8601 value and writes it in the format of the locale; text that is not a date stays, with a
 * message under the field. On mobile, the field takes no typing, only the picks of the calendar.
 *
 * With `hasDropdown={false}`, a calendar elsewhere in the UI edits the field: the field sends
 * its draft and its check out (`onDraftChange`, `onCheck`), and takes the picks of that calendar
 * through `dateInputRef`. The host commits, as the field does not commit when the focus leaves.
 */
export default function DateInput(props: DateInputProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const field = usePickerField(props, DATE_FIELD);
    useFieldCallbacks(props, field.draft, field.result);
    useInputHandle(props.dateInputRef, () => {
        const { pickDate, pickTime, clear, confirmTime, check, commit, cancel, focus } = field;
        return { pickDate, pickTime, clear, confirmTime, check, commit, cancel, focus };
    });
    const dropdown = usePickerDropdown(field, rootRef, {
        load: loadPickerModule,
        focus: (module, popup) => focusDay(module, popup, field.draft.date)
    });
    const hasTime = !!props.hasTime;
    const isTimeShown = hasTime && props.isTimeRequired !== false;
    // The bottom sheet of a narrow screen has no room for the time beside the days.
    const isNarrow = useMediaQuery(NARROW_LAYOUT);
    const range = getRange(props, field.draft.date);
    const Picker = dropdown.module?.DatePicker;

    /** Without a time, a pick commits and closes the dropdown. */
    function finishPick() {
        if (!hasTime) dropdown.finish();
    }

    return (
        <PickerInput
            kindClassName={clsx("date-input", hasTime && "has-time")}
            props={props}
            field={field}
            dropdown={dropdown}
            rootRef={rootRef}
            hasDropdown={props.hasDropdown ?? true}
            isActive={props.isActive}
            onActivate={props.onActivate}
            icon="bx-calendar"
            openLabel={t("date_input.open_calendar")}
            chooseLabel={t("date_input.choose_date")}
            placeholder={getDatePlaceholder(isTimeShown)}
            example={getExample(isTimeShown)}
        >
            {Picker && (
                <Picker
                    value={field.draft.date}
                    mode={props.mode}
                    startDate={range.startDate}
                    endDate={range.endDate}
                    onChange={(date) => {
                        field.rememberPicks();
                        field.pickDate(date);
                        finishPick();
                    }}
                    onClear={props.isRequired ? undefined : () => {
                        field.rememberPicks();
                        field.clear();
                        finishPick();
                    }}
                    enableScrollWheel
                    hasTime={props.hasTime}
                    time={field.draft.time}
                    onTimeChange={(time) => {
                        field.rememberPicks();
                        field.pickTime(time);
                    }}
                    isTimeRequired={props.isTimeRequired}
                    isTimeSeparate={isMobile() && isNarrow}
                    onDone={hasTime ? () => {
                        field.confirmTime();
                        dropdown.finish();
                    } : undefined}
                    onCancel={hasTime ? dropdown.undo : undefined}
                    minDate={props.minDate}
                    maxDate={props.maxDate}
                />
            )}
        </PickerInput>
    );
}

/** The code of the picker, which a field loads when it is first used. */
interface PickerModule {
    DatePicker: typeof DatePicker;
    focusShownView: typeof focusShownView;
    findDay: typeof findDay;
    getTodayDay: typeof getTodayDay;
}

let pickerModule: Promise<PickerModule> | undefined;

function loadPickerModule() {
    pickerModule ??= Promise.all([ import("./DatePicker"), import("../launch_bar/Calendar") ])
        .then(([ picker, calendar ]) => ({
            DatePicker: picker.default,
            focusShownView: calendar.focusShownView,
            findDay: calendar.findDay,
            getTodayDay: calendar.getTodayDay
        }));
    return pickerModule;
}

/** Focuses the day of the draft, the tab stop of the grid, or else today if it is enabled. */
function focusDay(module: PickerModule, popup: HTMLElement, date: string | undefined) {
    const today = date ? null : module.findDay(popup, module.getTodayDay());
    if (today && today.getAttribute("aria-disabled") !== "true") {
        today.focus({ preventScroll: true });
    } else {
        module.focusShownView(popup, { preventScroll: true });
    }
}

/** The settings of a field that its checks and its picks follow. */
interface FieldRules {
    hasTime: boolean;
    /** Whether every value has a time. */
    isTimeRequired: boolean;
    limits: DateValueLimits;
    format: DateTextFormat;
}

/** What text gives a field: a date with an optional time, or the problem of the text. */
interface TextReading {
    date?: string;
    time?: string;
    problem?: "empty" | "invalid" | "two-digit-year";
}

type DatePicks = ReturnType<typeof createDatePicks>;

/** How a date field reads, writes and checks its text. */
const DATE_FIELD: FieldKind<DateInputProps, DateInputDraft, DatePicks> = {
    noDraft: NO_DRAFT,
    getRequiredMessage: () => t("date_input.date_required"),
    getValueText(value, { hasTime }) {
        const { date, time } = splitDateValue(value);
        return date ? formatDateText(date, hasTime ? time : undefined) : value;
    },
    getValueDraft(value, { hasTime }) {
        const { date, time } = splitDateValue(value);
        return { date, time: hasTime ? time : undefined };
    },
    getPickText: (draft) => (draft.date ? formatDateText(draft.date, draft.time) : ""),
    getTypedDraft(text, draft, props) {
        const reading = readFieldText(text, getRules(props));
        return reading.date ? { date: reading.date, time: reading.time } : draft;
    },
    checkText: (text, props) => checkText(text, getRules(props)),
    checkValue: (value, props) => checkValue(value, getRules(props)),
    createPicks: createDatePicks
};

/** The picks of a date field: a day, a time, and the time that _Done_ confirms. */
function createDatePicks(editor: FieldEditor<DateInputProps, DateInputDraft>) {
    return {
        /** Sets the date and keeps the time, as a click on a day does. */
        pickDate(date: string) {
            if (editor.isLocked() || !isDateValue(date)) return;
            const rules = getRules(editor.getProps());
            const reading = readFieldText(editor.getText(), rules);
            // The time of the text, or else the time of the draft.
            const source = reading.time === undefined ? editor.getDraft() : reading;
            let time = rules.hasTime ? source.time : undefined;
            if (time) time = limitTime(date, time, rules.limits);
            editor.setPick({ date, time });
        },
        /**
         * Sets the time, or removes it with `undefined`, as a time column does. A time picked in an
         * empty field gets the day of `getDayForTime()`, and moves into the limits of that day.
         */
        pickTime(time: string | undefined) {
            const props = editor.getProps();
            const rules = getRules(props);
            const isTime = time === undefined || isTimeValue(time);
            if (editor.isLocked() || !rules.hasTime || !isTime) return;
            const text = editor.getText();
            const reading = readFieldText(text, rules);
            if (reading.date) {
                editor.setPick({ date: reading.date, time });
                return;
            }
            const day = getDayForTime(props, rules.limits);
            if (time && reading.problem === "empty" && day) {
                editor.setPick({ date: day, time: limitTime(day, time, rules.limits) });
                return;
            }
            // The time waits in the draft for a date. Text that is not a date gets the mark.
            if (reading.problem !== "empty") editor.mark();
            editor.setEdit(text, { ...editor.getDraft(), time });
        },
        /** Gives a required time that is missing the time that the calendar shows. */
        confirmTime() {
            const rules = getRules(editor.getProps());
            if (editor.isLocked() || !rules.isTimeRequired) return;
            const reading = readFieldText(editor.getText(), rules);
            if (!reading.date || reading.time !== undefined) return;
            const first = getTimeLimitsOfDay(reading.date, rules.limits)?.min ?? WHOLE_DAY.min;
            editor.setPick({ date: reading.date, time: formatTime(first) });
        }
    };
}

/**
 * Sends the draft and the check to the host after a render, when they changed. The draft is not
 * sent at the first render: the host takes it from `splitDateValue(value)`.
 */
function useFieldCallbacks(props: DateInputProps, draft: DateInputDraft, result: DateInputCommit) {
    const sent = useRef<{ draft?: string, result?: string }>({});
    const draftKey = `${draft.date} ${draft.time}`;
    const resultKey = JSON.stringify(result);
    useLayoutEffect(() => {
        if (sent.current.draft !== undefined && sent.current.draft !== draftKey) {
            props.onDraftChange?.(draft);
        }
        if (sent.current.result !== resultKey) props.onCheck?.(result);
        sent.current = { draft: draftKey, result: resultKey };
    });
}

function getRules(props: DateInputProps): FieldRules {
    const hasTime = !!props.hasTime;
    return {
        hasTime,
        isTimeRequired: hasTime && props.isTimeRequired !== false,
        limits: getFieldLimits(props),
        format: getDateTextFormat()
    };
}

/** The limits of `minDate` and `maxDate`, narrowed in a range mode by the other end. */
function getFieldLimits({ minDate, maxDate, mode, startDate, endDate }: DateInputProps) {
    const limits = getDateValueLimits(minDate, maxDate);
    if (mode === "rangeEnd") return narrowLimits(limits, { min: startDate });
    if (mode === "rangeStart") return narrowLimits(limits, { max: endDate });
    return limits;
}

/** The range that the calendar marks, with `draftDate` as the end that a range mode holds. */
function getRange({ mode, startDate, endDate }: DateInputProps, draftDate: string | undefined) {
    if (mode === "rangeStart") return { startDate: draftDate, endDate };
    if (mode === "rangeEnd") return { startDate, endDate: draftDate };
    return { startDate, endDate };
}

/** The day of the end of the range that a range mode does not hold, if it is a date. */
function getOtherEnd({ mode, startDate, endDate }: DateInputProps) {
    let date: string | undefined;
    if (mode === "rangeEnd") date = startDate;
    else if (mode === "rangeStart") date = endDate;
    return date && isDateValue(date) ? date : undefined;
}

/**
 * The day that a time picked in an empty field gets: that of the other end of a range, or else
 * today, if `limits` allow it.
 */
function getDayForTime(props: DateInputProps, limits: DateValueLimits) {
    const today = getToday();
    return getOtherEnd(props) ?? (getTimeLimitsOfDay(today, limits) ? today : undefined);
}

function readFieldText(text: string, rules: FieldRules): TextReading {
    if (!text.trim()) return { problem: "empty" };
    const result = parseDateText(text, rules.format, { hasTime: rules.hasTime });
    if (!result) return { problem: "invalid" };
    return "problem" in result ? { problem: result.problem } : result;
}

/** What a commit of the typed `text`, which is not blank, gives. */
function checkText(text: string, rules: FieldRules): FieldCheck<DateInputCommit> {
    const reading = readFieldText(text, rules);
    if (reading.problem === "two-digit-year") {
        return fail(t("date_input.four_digit_year", { example: getExample(false) }));
    }
    if (!reading.date) {
        return fail(t("date_input.invalid", { example: getExample(rules.isTimeRequired) }));
    }
    const { date, time } = reading;
    return checkDateAndTime(date, time, rules) ?? pass(joinDateValue({ date, time }) ?? null);
}

/** What a commit gives without an edit: `value` itself, unless it fails. */
function checkValue(value: string, rules: FieldRules): FieldCheck {
    const { date, time } = splitDateValue(value);
    if (!date) return fail(t("date_input.invalid", { example: getExample(rules.isTimeRequired) }));
    return checkDateAndTime(date, rules.hasTime ? time : undefined, rules) ?? pass(value);
}

/** The failed check of a date and a time against the limits and a required time, if any. */
function checkDateAndTime(
    date: string, time: string | undefined, rules: FieldRules
): FieldCheck<DateInputCommit> | undefined {
    const dateProblem = getLimitProblem(date, undefined, rules.limits);
    if (dateProblem) return fail(getLimitMessage(dateProblem, rules));
    // The date passes, so a failure of the time keeps it.
    if (rules.isTimeRequired && !time) {
        return failTime(t("date_input.time_required", { example: getExample(true) }), date);
    }
    const timeProblem = getLimitProblem(date, time, rules.limits);
    return timeProblem ? failTime(getLimitMessage(timeProblem, rules), date) : undefined;
}

/** A check that fails for the time of `date`, which passes. */
function failTime(message: string, date: string): FieldCheck<DateInputCommit> {
    return { result: { isValid: false, date }, message };
}

/** The message that names the limit that a date fails, in the format of the field. */
function getLimitMessage(problem: "before_min" | "after_max", rules: FieldRules) {
    const isBeforeMin = problem === "before_min";
    const limit = isBeforeMin ? rules.limits.min : rules.limits.max;
    const { date: day, time } = splitDateValue(limit);
    const date = day ? formatDateText(day, rules.hasTime ? time : undefined) : limit;
    return isBeforeMin
        ? t("date_input.before_min", { date })
        : t("date_input.after_max", { date });
}

/** Today in the format of the field, with an example time. */
function getExample(withTime: boolean) {
    return formatDateText(getToday(), withTime ? EXAMPLE_TIME : undefined);
}
