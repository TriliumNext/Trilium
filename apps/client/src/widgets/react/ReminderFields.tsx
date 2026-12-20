import type { ReminderEdge } from "@triliumnext/commons/src/lib/reminders/api.js";
import {
    formatReminderDuration,
    type ReminderDuration,
    reminderDurationToMinutes
} from "@triliumnext/commons/src/lib/reminders/durations.js";
import type { ReminderPriority } from "@triliumnext/commons/src/lib/reminders/shorthand.js";
import { useEffect, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import {
    type EdgeReminder,
    fromLeadTimeAmount,
    getLeadTimeUnit,
    LEAD_TIME_PRESETS,
    type LeadTimeUnit,
    toLeadTimeAmount,
    UNIT_MINUTES
} from "../collections/reminder_model";
import DurationInput from "./DurationInput";
import type { DurationUnit, PickedDuration } from "./DurationPicker";
import FormSelect from "./FormSelect";
import FormTextBox from "./FormTextBox";

/** The key of the _Custom_ item of a list of durations. */
export const CUSTOM_KEY = "custom";

/** The key of the _Off_ item of the list of the times of a notification. */
export const OFF_KEY = "off";

/** The priorities of a reminder, the highest first. */
export const PRIORITIES: readonly ReminderPriority[] = [ "high", "medium", "low" ];

export const PRIORITY_TITLES: Record<ReminderPriority, () => string> = {
    high: () => t("reminders.priority_high"),
    medium: () => t("reminders.priority_medium"),
    low: () => t("reminders.priority_low")
};

/**
 * Whether a list of durations shows the number and the unit of a custom duration: from a pick of
 * _Custom_ until a preset is picked, and always for a duration that no preset matches.
 */
export function useIsCustom(isPreset: boolean): [ boolean, (isCustom: boolean) => void ] {
    const [ isCustom, setIsCustom ] = useState(!isPreset);
    useEffect(() => {
        if (!isPreset) {
            setIsCustom(true);
        }
    }, [ isPreset ]);
    return [ isCustom, setIsCustom ];
}

/** Whether the list of the times of a notification has an item for `leadTime`. */
export function isPresetLeadTime(leadTime: ReminderDuration) {
    const key = formatReminderDuration(leadTime);
    return key === AT_THE_TIME_KEY || PRESET_KEYS.has(key);
}

/**
 * The lead time that _Custom_ starts from: `leadTime`, or 1 minute for the time itself, which the
 * duration field of `LeadTimeInput` can't pick.
 */
export function getCustomLeadTime(leadTime: ReminderDuration): ReminderDuration {
    return reminderDurationToMinutes(leadTime) === 0 ? { days: 0, minutes: 1 } : leadTime;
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
    /** Adds an _Off_ item first, which calls this. With a `lock`, only the locked time stays. */
    onOff?(): void;
    /** Whether the list shows _Off_. */
    isOff?: boolean;
    /** Called for a pick of the locked time, which switches the notification on. */
    onOn?(): void;
}

interface LeadTimeChoice {
    key: string;
    title: string;
    isDisabled?: boolean;
}

/**
 * The list of the times of a notification: _Off_ when `onOff` is given, the time itself, the
 * preset lead times and _Custom_.
 */
export function LeadTimeSelect({
    edge, chosenKey, lock, isDisabled, limit, onCustom, onChange, onOff, isOff, onOn
}: LeadTimeSelectProps) {
    const choices: LeadTimeChoice[] = [
        ...(onOff ? [ { key: OFF_KEY, title: t("reminders.off") } ] : []),
        { key: AT_THE_TIME_KEY, title: AT_THE_TIME_TITLES[edge]() },
        ...LEAD_TIME_PRESETS.map((preset) => ({
            key: formatReminderDuration(preset),
            title: describeLeadTime(preset),
            isDisabled: reminderDurationToMinutes(preset) > limit
        })),
        { key: CUSTOM_KEY, title: t("reminders.custom") }
    ];
    let current = chosenKey;
    if (lock === "several") {
        choices.push({ key: SEVERAL_KEY, title: t("reminders.several") });
        current = SEVERAL_KEY;
    }
    // A locked time can't change, so it is the only time to pick besides Off.
    if (onOff && lock) {
        for (const choice of choices) {
            choice.isDisabled = choice.key !== OFF_KEY && choice.key !== current;
        }
    }
    if (isOff) {
        current = OFF_KEY;
    }

    const onPick = (picked: string) => {
        if (picked === OFF_KEY) {
            onOff?.();
            return;
        }
        if (onOff && lock) {
            onOn?.();
            return;
        }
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

interface CustomDurationProps {
    duration: ReminderDuration;
    isDisabled: boolean;
    /** The shortest duration, in minutes. */
    min?: number;
    /** The longest duration, in minutes. */
    limit: number;
    /** The ID of the number, which a label of the caller names. */
    amountId?: string;
    /** The accessible name of the number, where no label names it. */
    amountLabel?: string;
    onChange(duration: ReminderDuration): void;
}

/**
 * A custom duration: a number and its unit. A number outside the limits is set to the nearest
 * limit.
 */
export function CustomDuration({
    duration, isDisabled, min = 0, limit, amountId, amountLabel, onChange
}: CustomDurationProps) {
    const [ chosenUnit, setChosenUnit ] = useState(() => getLeadTimeUnit(duration));
    // A duration that is not a whole number of the chosen unit shows in a unit of its own.
    const unit = toLeadTimeAmount(duration, chosenUnit) === null
        ? getLeadTimeUnit(duration)
        : chosenUnit;
    const amount = toLeadTimeAmount(duration, unit) ?? 0;
    const getMinAmount = (candidate: LeadTimeUnit) => Math.ceil(min / UNIT_MINUTES[candidate]);
    const getMaxAmount = (candidate: LeadTimeUnit) => Math.floor(limit / UNIT_MINUTES[candidate]);

    const commit = (nextAmount: number, nextUnit: LeadTimeUnit) => {
        setChosenUnit(nextUnit);
        const bounded = Math.min(
            Math.max(nextAmount, getMinAmount(nextUnit)), getMaxAmount(nextUnit));
        onChange(fromLeadTimeAmount(bounded, nextUnit));
    };

    return (
        <>
            <FormTextBox
                id={amountId}
                className="reminder-duration-amount"
                type="number"
                min={getMinAmount(unit)}
                max={getMaxAmount(unit)}
                currentValue={String(amount)}
                disabled={isDisabled}
                aria-label={amountLabel}
                onBlur={(value) => {
                    const parsed = parseInt(value, 10);
                    if (Number.isFinite(parsed)) {
                        commit(parsed, unit);
                    }
                }}
            />
            <FormSelect
                className="reminder-duration-unit"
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
                aria-label={t("reminders.custom_unit")}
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

interface LeadTimeInputProps {
    leadTime: ReminderDuration;
    /** The longest lead time, in minutes. Longer amounts are disabled. */
    limit: number;
    isDisabled: boolean;
    /** The accessible name of the field. */
    label: string;
    onChange(leadTime: ReminderDuration): void;
}

/**
 * A custom lead time in the duration field, in minutes, hours or days. A lead time that the field
 * can't pick, such as 90 minutes, shows as it is until it changes.
 */
export function LeadTimeInput({
    leadTime, limit, isDisabled, label, onChange
}: LeadTimeInputProps) {
    const [ chosenUnit, setChosenUnit ] = useState(() => getLeadTimeUnit(leadTime));
    // A lead time that is not a whole number of the chosen unit shows in a unit of its own.
    const unit = toLeadTimeAmount(leadTime, chosenUnit) === null
        ? getLeadTimeUnit(leadTime)
        : chosenUnit;
    const value: PickedDuration = {
        amount: toLeadTimeAmount(leadTime, unit) ?? 0, unit: DURATION_UNITS_OF[unit]
    };

    return (
        <DurationInput
            value={value}
            units={LEAD_TIME_UNITS}
            maxAmounts={{
                minutes: limit,
                hours: Math.floor(limit / UNIT_MINUTES.h),
                days: Math.floor(limit / UNIT_MINUTES.d)
            }}
            disabled={isDisabled}
            label={label}
            onChange={(picked) => {
                const next = UNITS.find(
                    (candidate) => DURATION_UNITS_OF[candidate] === picked.unit);
                if (next) {
                    setChosenUnit(next);
                    onChange(fromLeadTimeAmount(picked.amount, next));
                }
            }}
        />
    );
}

/** The name of a preset lead time in the list, such as "15 min before". */
function describeLeadTime({ days, minutes }: ReminderDuration) {
    if (days > 0) {
        return t("reminders.days_before", { count: days });
    }
    if (minutes % 60 === 0) {
        return t("reminders.hours_before", { count: minutes / 60 });
    }
    return t("reminders.minutes_before", { count: minutes });
}

const AT_THE_TIME: ReminderDuration = { days: 0, minutes: 0 };
const AT_THE_TIME_KEY = formatReminderDuration(AT_THE_TIME);
const PRESET_KEYS = new Set(LEAD_TIME_PRESETS.map(formatReminderDuration));
const SEVERAL_KEY = "several";
const UNITS: LeadTimeUnit[] = [ "m", "h", "d" ];

/** The unit of the duration field for each unit of a lead time. */
const DURATION_UNITS_OF: Record<LeadTimeUnit, DurationUnit> = {
    m: "minutes",
    h: "hours",
    d: "days"
};

/** The units of the duration field of a lead time, which has no month. */
const LEAD_TIME_UNITS = UNITS.map((unit) => DURATION_UNITS_OF[unit]);

const AT_THE_TIME_TITLES: Record<ReminderEdge, () => string> = {
    start: () => t("reminders.at_start"),
    end: () => t("reminders.at_end")
};

const LEAD_TIME_TITLES: Record<ReminderEdge, () => string> = {
    start: () => t("reminders.start_lead_time"),
    end: () => t("reminders.end_lead_time")
};

const UNIT_TITLES: Record<LeadTimeUnit, () => string> = {
    m: () => t("reminders.unit_minutes"),
    h: () => t("reminders.unit_hours"),
    d: () => t("reminders.unit_days")
};
