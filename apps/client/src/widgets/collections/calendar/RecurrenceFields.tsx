/**
 * The fields of the recurrence editors, shared by the dropdown of `RecurrenceDropdown.tsx` and the
 * card sections of `RecurrenceCardSection.tsx`. The editors only lay the fields out.
 */

import "./RecurrenceFields.css";

import {
    FREQUENCIES,
    type Frequency,
    WEEKDAY_CODES,
    type WeekdayCode
} from "@triliumnext/commons/src/lib/reminders/recurrence_rules.js";
import clsx from "clsx";
import { useCallback, useEffect, useState } from "preact/hooks";

import { t } from "../../../services/i18n";
import DateInput from "../../react/DateInput";
import FormSelect from "../../react/FormSelect";
import FormTextBox, { FormTextBoxWithUnit } from "../../react/FormTextBox";
import {
    type ParsedRecurrence,
    parseRecurrence,
    type RecurrenceEnd,
    serializeRecurrence,
    type SimpleRecurrence
} from "./recurrence_model";

/** Commits a new rule from the fields. */
export type RecurrenceCommit = (next: ParsedRecurrence) => void;

/** The props of a field of a simple rule. */
export interface RuleFieldProps {
    rule: SimpleRecurrence;
    commit: RecurrenceCommit;
}

/**
 * The rule of `value` as the fields edit it, and the function that commits a new rule through
 * `onChange`. The rule follows `value` when it changes elsewhere.
 */
export function useRecurrenceModel(
    value: string | null, onChange: (value: string | null) => void
): [ ParsedRecurrence, RecurrenceCommit ] {
    const [ model, setModel ] = useState<ParsedRecurrence>(() => parseRecurrence(value));

    // Parses `value` again only when the fields did not write it. The model can contain more than
    // the value: an `until` without a date is saved as a rule without an end (see
    // recurrence_model.ts).
    useEffect(() => {
        setModel((current) =>
            serializeRecurrence(current) === (value?.trim() || null)
                ? current
                : parseRecurrence(value));
    }, [ value ]);

    const commit = useCallback((next: ParsedRecurrence) => {
        setModel(next);
        onChange(serializeRecurrence(next));
    }, [ onChange ]);

    return [ model, commit ];
}

/** The keys of the frequency choice besides the frequencies. */
const NO_REPEAT = "none";
const CUSTOM = "custom";

/**
 * The frequency choice of a rule, for a `SegmentedChoice` or a `FormSelect`: _None_, the
 * frequencies, and _Custom_ only while the rule is custom, since there is no empty custom rule to
 * pick.
 */
export function getFrequencyChoice(model: ParsedRecurrence, commit: RecurrenceCommit) {
    const current = getFrequencyKey(model);
    const choices = [
        { value: NO_REPEAT, label: t("calendar.recurrence.none") },
        ...FREQUENCIES.map((frequency) => ({
            value: frequency, label: FREQUENCY_TITLES[frequency]()
        })),
        ...(model.kind === "custom"
            ? [ { value: CUSTOM, label: t("calendar.recurrence.custom") } ]
            : [])
    ];

    const onChange = (value: string) => {
        if (value === current) return;

        if (value === NO_REPEAT) {
            commit({ kind: "none" });
            return;
        }

        const frequency = FREQUENCIES.find((f) => f === value);
        if (!frequency) return;

        // The new rule keeps the interval and the end. Only a weekly rule keeps the days.
        const rule = model.kind === "simple" ? model.rule : undefined;
        commit({
            kind: "simple",
            rule: {
                frequency,
                interval: rule?.interval ?? 1,
                weekdays: frequency === "WEEKLY" ? (rule?.weekdays ?? []) : [],
                ends: rule?.ends ?? { type: "never" }
            }
        });
    };

    return { choices, current, onChange };
}

function getFrequencyKey(model: ParsedRecurrence): string {
    switch (model.kind) {
        case "none":
            return NO_REPEAT;
        case "custom":
            return CUSTOM;
        case "simple":
            return model.rule.frequency;
    }
}

const FREQUENCY_TITLES: Record<Frequency, () => string> = {
    DAILY: () => t("calendar.recurrence.daily"),
    WEEKLY: () => t("calendar.recurrence.weekly"),
    MONTHLY: () => t("calendar.recurrence.monthly"),
    YEARLY: () => t("calendar.recurrence.yearly")
};

/** The name of a rule: _Does not repeat_, _Custom_ or the name of its frequency. */
export function getRecurrenceTitle(model: ParsedRecurrence): string {
    switch (model.kind) {
        case "none":
            return t("calendar.recurrence.does_not_repeat");
        case "custom":
            return t("calendar.recurrence.custom");
        case "simple":
            return FREQUENCY_TITLES[model.rule.frequency]();
    }
}

/** A short name of a rule for a list, such as "Weekly" or "Every 2 weeks"; `null` for none. */
export function describeRecurrence(value: string | null): string | null {
    const model = parseRecurrence(value);
    if (model.kind === "none") {
        return null;
    }
    if (model.kind === "simple" && model.rule.interval > 1) {
        return EVERY_INTERVAL_TITLES[model.rule.frequency](model.rule.interval);
    }
    return getRecurrenceTitle(model);
}

const EVERY_INTERVAL_TITLES: Record<Frequency, (count: number) => string> = {
    DAILY: (count) => t("calendar.recurrence.every_days", { count }),
    WEEKLY: (count) => t("calendar.recurrence.every_weeks", { count }),
    MONTHLY: (count) => t("calendar.recurrence.every_months", { count }),
    YEARLY: (count) => t("calendar.recurrence.every_years", { count })
};

/** The number of days, weeks, months or years between two occurrences, with its unit. */
export function IntervalInput({ id, rule, commit }: RuleFieldProps & {
    /** The id of the number box, for a `<label>`. */
    id?: string;
}) {
    return (
        <FormTextBoxWithUnit
            id={id}
            type="number"
            min={1}
            currentValue={String(rule.interval)}
            onBlur={(value) => commitRule(rule, commit, { interval: parseInt(value, 10) || 1 })}
            unit={INTERVAL_UNITS[rule.frequency]()}
        />
    );
}

const INTERVAL_UNITS: Record<Frequency, () => string> = {
    DAILY: () => t("calendar.recurrence.unit_days"),
    WEEKLY: () => t("calendar.recurrence.unit_weeks"),
    MONTHLY: () => t("calendar.recurrence.unit_months"),
    YEARLY: () => t("calendar.recurrence.unit_years")
};

/**
 * The days of a weekly rule, a button per day. With no day pressed, the rule repeats on the day of
 * the start date.
 */
export function WeekdayToggles({ rule, commit }: RuleFieldProps) {
    const { weekdays } = rule;
    const toggle = (code: WeekdayCode) => {
        commitRule(rule, commit, {
            weekdays: weekdays.includes(code)
                ? weekdays.filter((day) => day !== code)
                : [ ...weekdays, code ]
        });
    };

    return (
        <div className="calendar-recurrence-weekdays">
            {WEEKDAY_CODES.map((code) => (
                <button
                    key={code}
                    type="button"
                    className={clsx("calendar-recurrence-weekday", {
                        active: weekdays.includes(code)
                    })}
                    aria-pressed={weekdays.includes(code)}
                    onClick={() => toggle(code)}
                >
                    {WEEKDAY_TITLES[code]()}
                </button>
            ))}
        </div>
    );
}

const WEEKDAY_TITLES: Record<WeekdayCode, () => string> = {
    MO: () => t("calendar.mon"),
    TU: () => t("calendar.tue"),
    WE: () => t("calendar.wed"),
    TH: () => t("calendar.thu"),
    FR: () => t("calendar.fri"),
    SA: () => t("calendar.sat"),
    SU: () => t("calendar.sun")
};

/** The count that an "after N times" end starts with. */
const DEFAULT_COUNT = 10;

/**
 * When the repetition stops: never, on a date, or after a number of times. The list and the date
 * or the number are in one row.
 */
export function EndsControls({ id, rule, commit }: RuleFieldProps & {
    /** The id of the list, for a `<label>`. */
    id?: string;
}) {
    const { ends } = rule;
    const setEnds = (next: RecurrenceEnd) => commitRule(rule, commit, { ends: next });
    const choices = [
        { key: "never", title: t("calendar.recurrence.never") },
        { key: "until", title: t("calendar.recurrence.until") },
        { key: "count", title: t("calendar.recurrence.count") }
    ];

    const onPick = (key: string) => {
        if (key === ends.type) return;

        if (key === "until") {
            // The date comes next. Until then, the rule has no end (see recurrence_model.ts).
            setEnds({ type: "until", date: "" });
        } else if (key === "count") {
            setEnds({ type: "count", count: DEFAULT_COUNT });
        } else {
            setEnds({ type: "never" });
        }
    };

    return (
        <div className="calendar-recurrence-ends">
            <FormSelect
                id={id}
                values={choices}
                keyProperty="key"
                titleProperty="title"
                currentValue={ends.type}
                onChange={onPick}
            />

            {ends.type === "until" && (
                <DateInput
                    value={ends.date}
                    onChange={(date) => setEnds({ type: "until", date: date ?? "" })}
                    inputProps={{ "aria-label": t("calendar.recurrence.until") }}
                />
            )}

            {ends.type === "count" && (
                <FormTextBoxWithUnit
                    type="number"
                    min={1}
                    currentValue={String(ends.count)}
                    onBlur={(value) => setEnds({ type: "count", count: parseInt(value, 10) || 1 })}
                    unit={t("calendar.recurrence.times")}
                />
            )}
        </div>
    );
}

/** The RRULE text of a rule that the other fields can't show (see recurrence_model.ts). */
export function CustomRuleInput({ id, value, commit }: {
    /** The id of the text box, for a `<label>`. */
    id?: string;
    value: string;
    commit: RecurrenceCommit;
}) {
    return (
        <FormTextBox
            id={id}
            currentValue={value}
            spellcheck={false}
            placeholder="RRULE:FREQ=WEEKLY;BYDAY=MO,FR"
            // Parsed again, since an edit can give a rule that the other fields can show.
            onBlur={(newValue) => commit(parseRecurrence(newValue))}
        />
    );
}

function commitRule(
    rule: SimpleRecurrence, commit: RecurrenceCommit, changes: Partial<SimpleRecurrence>
) {
    commit({ kind: "simple", rule: { ...rule, ...changes } });
}
