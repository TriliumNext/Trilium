import { useMemo } from "preact/hooks";

import { t } from "../../services/i18n";
import { getDayPeriodNames, isTwelveHourClock } from "../../utils/formatters";
import PickerColumn from "../react/PickerColumn";

/** The hours of a 24-hour clock. */
const HOURS = Array.from({ length: 24 }, (_, hour) => pad(hour));
/** The hours of a 12-hour clock, from 12 to 11. */
const TWELVE_HOURS = Array.from({ length: 12 }, (_, hour) => String(hour || 12));
const MINUTES = Array.from({ length: 60 }, (_, minute) => pad(minute));
const MINUTES_PER_HOUR = 60;
/** The minutes of AM or PM. */
const MINUTES_PER_PERIOD = 12 * MINUTES_PER_HOUR;

/** The first and the last time that can be picked, in minutes from midnight. */
export interface TimeLimits {
    min: number;
    max: number;
}

/** Every time of a day. */
export const WHOLE_DAY: TimeLimits = { min: 0, max: 2 * MINUTES_PER_PERIOD - 1 };

export interface CalendarTimeProps {
    /** The time shown, in minutes from midnight. */
    time: number;
    /** Receives the time that a column moved to, or the nearest time within `limits`. */
    onChange(time: number): void;
    /** The times that can be picked. A value of a column with none of them is disabled. */
    limits: TimeLimits;
    /** Whether the hours run from 00 to 23. By default, the clock of the formatting locale. */
    is24HourClock?: boolean;
    /** Whether a notch of the wheel moves a column. */
    enableScrollWheel?: boolean;
}

/** The columns that pick a time: the hours, the minutes, and AM or PM on a 12-hour clock. */
export default function CalendarTime({
    time, onChange, limits, is24HourClock, enableScrollWheel
}: CalendarTimeProps) {
    const isTwelveHour = is24HourClock === undefined ? isTwelveHourClock() : !is24HourClock;
    const dayPeriods = useMemo(() => getDayPeriodNames(), []);
    const shown = splitTime(time);
    /** The time that a column changes: the time shown, or the nearest time within `limits`. */
    const limited = splitTime(clampTime(time, limits));
    const hours = isTwelveHour ? TWELVE_HOURS : HOURS;
    /** The hour of the value at `index` in the column of the hours. */
    const toHour = (index: number) => isTwelveHour ? index + 12 * limited.period : index;
    const hourLimits = getColumnLimits(hours.length, MINUTES_PER_HOUR,
        (index) => toHour(index) * MINUTES_PER_HOUR, limits);
    const minuteLimits = getColumnLimits(MINUTES.length, 1,
        (index) => limited.hour * MINUTES_PER_HOUR + index, limits);
    const periodLimits = getColumnLimits(dayPeriods.length, MINUTES_PER_PERIOD,
        (index) => index * MINUTES_PER_PERIOD, limits);
    const change = (next: number) => onChange(clampTime(next, limits));

    return (
        <div className="calendar-time" role="group" aria-label={t("calendar.dates.time")}>
            <PickerColumn
                key={isTwelveHour ? "12" : "24"}
                className="calendar-time-hours"
                label={t("calendar.time_picker.hour")}
                isLooping
                values={hours}
                value={isTwelveHour ? shown.hour % 12 : shown.hour}
                min={hourLimits.min}
                max={hourLimits.max}
                enableScrollWheel={enableScrollWheel}
                onChange={(index) => change(toHour(index) * MINUTES_PER_HOUR + limited.minute)}
            />
            <span className="calendar-time-separator" aria-hidden="true">:</span>
            <PickerColumn
                className="calendar-time-minutes"
                label={t("calendar.time_picker.minute")}
                isLooping
                values={MINUTES}
                value={shown.minute}
                min={minuteLimits.min}
                max={minuteLimits.max}
                enableScrollWheel={enableScrollWheel}
                onChange={(index) => change(limited.hour * MINUTES_PER_HOUR + index)}
            />
            {isTwelveHour && (
                <PickerColumn
                    className="calendar-time-period"
                    label={t("calendar.time_picker.period")}
                    hasArrows={false}
                    values={dayPeriods}
                    value={shown.period}
                    min={periodLimits.min}
                    max={periodLimits.max}
                    enableScrollWheel={enableScrollWheel}
                    onChange={(index) => change(index * MINUTES_PER_PERIOD + limited.inPeriod)}
                />
            )}
        </div>
    );
}

/** `time` in minutes from midnight, or midnight when it is missing or not a valid `HH:mm`. */
export function parseTime(time: string | undefined) {
    const match = /^(\d{2}):(\d{2})$/.exec(time ?? "");
    const hour = Number(match?.[1]);
    const minute = Number(match?.[2]);
    if (!match || hour > 23 || minute > 59) return 0;
    return hour * MINUTES_PER_HOUR + minute;
}

/** `time`, in minutes from midnight, as `HH:mm`. */
export function formatTime(time: number) {
    return `${pad(Math.floor(time / MINUTES_PER_HOUR))}:${pad(time % MINUTES_PER_HOUR)}`;
}

/** `time`, or the time within `limits` nearest to it. */
export function clampTime(time: number, { min, max }: TimeLimits) {
    return Math.min(Math.max(time, min), max);
}

/** The hour, the minute, AM or PM, and the minutes since the start of AM or PM of `time`. */
function splitTime(time: number) {
    return {
        hour: Math.floor(time / MINUTES_PER_HOUR),
        minute: time % MINUTES_PER_HOUR,
        period: Math.floor(time / MINUTES_PER_PERIOD),
        inPeriod: time % MINUTES_PER_PERIOD
    };
}

/**
 * The first and the last index of a column whose values have a time within `limits`. The value at
 * an index covers `length` minutes from `getStart(index)`.
 */
function getColumnLimits(
    count: number, length: number, getStart: (index: number) => number, limits: TimeLimits
) {
    const indexes: number[] = [];
    for (let index = 0; index < count; index++) {
        const start = getStart(index);
        if (start <= limits.max && start + length > limits.min) indexes.push(index);
    }
    return { min: indexes[0], max: indexes.at(-1) };
}

function pad(value: number) {
    return String(value).padStart(2, "0");
}
