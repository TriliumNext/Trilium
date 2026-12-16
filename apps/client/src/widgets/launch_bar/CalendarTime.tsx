import { useMemo, useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { getDayPeriodNames, isTwelveHourClock } from "../../utils/formatters";
import PickerColumn from "../react/PickerColumn";

/** The hours of a 24-hour clock. */
const HOURS = Array.from({ length: 24 }, (_, hour) => pad(hour));
/** The hours of a 12-hour clock, from 12 to 11. */
const TWELVE_HOURS = Array.from({ length: 12 }, (_, hour) => String(hour || 12));
const MINUTES = Array.from({ length: 60 }, (_, minute) => pad(minute));

export interface CalendarTimeProps {
    /** The time shown, as `HH:mm`. Midnight when it is missing or not a valid time. */
    time?: string;
    /** Receives the time that a column moved to, as `HH:mm`. */
    onTimeChanged?(time: string): void;
    /** Whether the hours run from 00 to 23. By default, the clock of the formatting locale. */
    is24HourClock?: boolean;
}

/**
 * The columns that pick a time: the hours, the minutes, and AM or PM on a 12-hour clock. The time
 * that a column moved to stays until `time` changes.
 */
export default function CalendarTime({ time, onTimeChanged, is24HourClock }: CalendarTimeProps) {
    const [ shown, update ] = useShownTime(time, onTimeChanged);
    const isTwelveHour = is24HourClock === undefined ? isTwelveHourClock() : !is24HourClock;
    const dayPeriods = useMemo(() => getDayPeriodNames(), []);

    return (
        <div className="calendar-time" role="group" aria-label={t("calendar.dates.time")}>
            <PickerColumn
                key={isTwelveHour ? "12" : "24"}
                className="calendar-time-hours"
                label={t("calendar.time_picker.hour")}
                isLooping
                values={isTwelveHour ? TWELVE_HOURS : HOURS}
                value={isTwelveHour ? shown.hour % 12 : shown.hour}
                onChange={(index) => update((current) => ({
                    ...current,
                    hour: isTwelveHour ? index + (current.hour >= 12 ? 12 : 0) : index
                }))}
            />
            <span className="calendar-time-separator" aria-hidden="true">:</span>
            <PickerColumn
                className="calendar-time-minutes"
                label={t("calendar.time_picker.minute")}
                isLooping
                values={MINUTES}
                value={shown.minute}
                onChange={(minute) => update((current) => ({ ...current, minute }))}
            />
            {isTwelveHour && (
                <PickerColumn
                    className="calendar-time-period"
                    label={t("calendar.time_picker.period")}
                    hasArrows={false}
                    values={dayPeriods}
                    value={shown.hour >= 12 ? 1 : 0}
                    onChange={(period) => update((current) => ({
                        ...current,
                        hour: (current.hour % 12) + 12 * period
                    }))}
                />
            )}
        </div>
    );
}

interface Time {
    hour: number;
    minute: number;
}

/**
 * The time shown: `time`, or the time that the returned function moved to, until `time` changes.
 * Each move calls `onTimeChanged`.
 */
function useShownTime(time: string | undefined, onTimeChanged?: (time: string) => void) {
    const shownRef = useRef({ given: time, time: parseTime(time) });
    const [ , redraw ] = useState(0);
    if (shownRef.current.given !== time) shownRef.current = { given: time, time: parseTime(time) };

    function update(change: (current: Time) => Time) {
        const next = change(shownRef.current.time);
        shownRef.current = { ...shownRef.current, time: next };
        redraw((count) => count + 1);
        onTimeChanged?.(formatTime(next));
    }

    return [ shownRef.current.time, update ] as const;
}

/** `time` as hours and minutes, or midnight when it is missing or not a valid `HH:mm`. */
function parseTime(time: string | undefined): Time {
    const match = /^(\d{2}):(\d{2})$/.exec(time ?? "");
    const hour = Number(match?.[1]);
    const minute = Number(match?.[2]);
    if (!match || hour > 23 || minute > 59) return { hour: 0, minute: 0 };
    return { hour, minute };
}

function formatTime({ hour, minute }: Time) {
    return `${pad(hour)}:${pad(minute)}`;
}

function pad(value: number) {
    return String(value).padStart(2, "0");
}
