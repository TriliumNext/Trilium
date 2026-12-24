import type { RefObject, TargetedMouseEvent } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import options from "../../services/options";
import { isMobile } from "../../services/utils";
import { clampTime, type TimeLimits } from "../../utils/date_text";
import { getDayPeriodNames, isTwelveHourClock } from "../../utils/formatters";
import ActionButton from "../react/ActionButton";
import PickerColumn from "../react/PickerColumn";
import { vibrateTick } from "../react/SwipePages";
import { getZoomKeyStep, useZoomSteps } from "../react/zoom_pan";
import { getPinchDistance, isInside, useCapturedKeys } from "./CalendarViews";

/** The hours of a 24-hour clock. */
const HOURS = Array.from({ length: 24 }, (_, hour) => pad(hour));
/**
 * The hours of a 12-hour clock, from 12 to 11 as AM and PM run, so that limits are a range of
 * indexes. The column reads them from 1 to 12 (`loopStart`).
 */
const TWELVE_HOURS = Array.from({ length: 12 }, (_, hour) => String(hour || 12));
const MINUTES = Array.from({ length: 60 }, (_, minute) => pad(minute));
/** The steps of the minutes that a zoom goes through. */
const MINUTE_STEPS = [ 1, 5, 10 ];
const MINUTES_PER_HOUR = 60;
/** The minutes of AM or PM. */
const MINUTES_PER_PERIOD = 12 * MINUTES_PER_HOUR;
/** The entry of the hours and the minutes for no value. */
const EMPTY_LABEL = "--";

export interface CalendarTimeProps {
    /**
     * The time shown, in minutes from midnight. Without it, the columns show the first time within
     * `limits`, or with `isRequired` off "--" in the hours and the minutes.
     */
    time: number | undefined;
    /**
     * Receives the time that a column moved to, or the nearest time within `limits`. With
     * `isRequired` off, it receives `undefined` when the hours or the minutes move to "--".
     */
    onChange(time: number | undefined): void;
    /** The times that can be picked. A value of a column with none of them is disabled. */
    limits: TimeLimits;
    /**
     * Whether the columns always show a time. On by default. Off: the hours and the minutes have a
     * "--" entry for no value, the minutes move from "--" to 00 once the hours stop on a value, the
     * time is reported once both have a value, and a button after the last column clears the time.
     */
    isRequired?: boolean;
    /** Whether the hours run from 00 to 23. By default, the clock of the formatting locale. */
    is24HourClock?: boolean;
    /** Whether a notch of the wheel moves a column. */
    enableScrollWheel?: boolean;
    /**
     * The time that the columns edit, such as one end of a range. A new key drops an hour or a
     * minute picked without the other, and the columns move to `time`.
     */
    timeKey?: string;
}

/**
 * The columns that pick a time: the hours, the minutes, and AM or PM on a 12-hour clock. The
 * minutes show each minute, or every fifth or tenth one, as set by a zoom over the columns: a notch
 * of the wheel with Ctrl, a pinch, or Ctrl+Minus and Ctrl+Plus with the focus in them.
 */
export default function CalendarTime({
    time, onChange, limits, isRequired = true, is24HourClock, enableScrollWheel, timeKey
}: CalendarTimeProps) {
    const isTwelveHour = is24HourClock === undefined ? isTwelveHourClock() : !is24HourClock;
    const dayPeriods = useMemo(() => getDayPeriodNames(), []);
    const rootRef = useRef<HTMLDivElement>(null);
    const minuteStep = useMinuteStep(rootRef);
    const shown = useShownParts(isRequired ? time ?? limits.min : time, limits, timeKey);
    const { parts } = shown;
    const base = getBaseParts(parts, limits);
    const hours = isTwelveHour ? TWELVE_HOURS : HOURS;
    /** The hour of the value at `index` in the column of the hours. */
    const toHour = (index: number) => isTwelveHour ? index + 12 * base.period : index;
    const hourLimits = getColumnLimits(hours.length, (index) =>
        hasTimeWithin(toHour(index) * MINUTES_PER_HOUR, MINUTES_PER_HOUR, limits));
    const minuteLimits = getColumnLimits(MINUTES.length, (index) => (base.hour === undefined
        ? HOURS.some((_, hour) => hasTimeWithin(hour * MINUTES_PER_HOUR + index, 1, limits))
        : hasTimeWithin(base.hour * MINUTES_PER_HOUR + index, 1, limits)));
    const periodLimits = getColumnLimits(dayPeriods.length, (index) =>
        hasTimeWithin(index * MINUTES_PER_PERIOD, MINUTES_PER_PERIOD, limits));
    const emptyLabel = isRequired ? undefined : EMPTY_LABEL;
    const emptyValueText = isRequired ? undefined : t("calendar.time_picker.not_set");

    /**
     * Shows `next`, or once it has a time the nearest time within `limits`, and reports that time
     * when it changed.
     */
    function change(next: TimeParts) {
        const nextTime = getPartsTime(next);
        const limited = nextTime === undefined ? undefined : clampTime(nextTime, limits);
        const isChanged = limited !== shown.time;
        shown.show(limited === undefined ? next : toParts(limited), limited);
        if (isChanged) onChange(limited);
    }

    function moveHour(index: number | undefined) {
        const hour = index === undefined ? undefined : toHour(index);
        change({ ...base, hour, period: hour === undefined ? base.period : getPeriod(hour) });
    }

    /**
     * Moves the minutes from "--" to 00, or the nearest minute within `limits`, once the hours
     * stop on a value.
     */
    function fillMinutes(index: number | undefined) {
        if (index === undefined || parts.minute !== undefined) return;
        const hour = toHour(index);
        change({ hour, minute: 0, period: getPeriod(hour) });
    }

    function movePeriod(period: number) {
        const hour = base.hour === undefined ? undefined : (base.hour % 12) + 12 * period;
        change({ ...base, hour, period });
    }

    function clear(e: TargetedMouseEvent<HTMLButtonElement>) {
        // Keeps a menu around the columns open.
        e.stopPropagation();
        const hadFocus = e.currentTarget === document.activeElement;
        change(toParts(undefined));
        // The cleared time disables the button, so the focus moves on to the hours.
        if (hadFocus) focusTimeColumns(rootRef.current);
    }

    return (
        <div
            ref={rootRef}
            className="calendar-time"
            role="group"
            aria-label={t("calendar.dates.time")}
        >
            <PickerColumn
                key={isTwelveHour ? "12" : "24"}
                className="calendar-time-hours"
                label={t("calendar.time_picker.hour")}
                isLooping
                values={hours}
                value={parts.hour !== undefined && isTwelveHour ? parts.hour % 12 : parts.hour}
                emptyLabel={emptyLabel}
                emptyValueText={emptyValueText}
                loopStart={isTwelveHour ? 1 : 0}
                min={hourLimits.min}
                max={hourLimits.max}
                enableScrollWheel={enableScrollWheel}
                onChange={moveHour}
                onRest={fillMinutes}
            />
            <span className="calendar-time-separator" aria-hidden="true">:</span>
            <PickerColumn
                className="calendar-time-minutes"
                label={t("calendar.time_picker.minute")}
                isLooping
                values={MINUTES}
                step={minuteStep}
                steps={MINUTE_STEPS}
                value={parts.minute}
                emptyLabel={emptyLabel}
                emptyValueText={emptyValueText}
                min={minuteLimits.min}
                max={minuteLimits.max}
                enableScrollWheel={enableScrollWheel}
                onChange={(index) => change({ ...base, minute: index })}
            />
            {isTwelveHour && (
                <PickerColumn
                    className="calendar-time-period"
                    label={t("calendar.time_picker.period")}
                    hasArrows={false}
                    values={dayPeriods}
                    value={parts.period}
                    min={periodLimits.min}
                    max={periodLimits.max}
                    enableScrollWheel={enableScrollWheel}
                    onChange={(index) => movePeriod(index ?? base.period)}
                />
            )}
            {!isRequired && (
                <ActionButton
                    className="calendar-time-clear"
                    icon="bx bx-x"
                    text={t("calendar.time_picker.clear")}
                    disabled={parts.hour === undefined && parts.minute === undefined}
                    onClick={clear}
                />
            )}
        </div>
    );
}

/** Focuses the column of the hours in `root`, an element that contains time columns. */
export function focusTimeColumns(root: HTMLElement | null, options?: FocusOptions) {
    root?.querySelector<HTMLElement>(".calendar-time [role='spinbutton']")?.focus(options);
}

/**
 * The step of the minutes, which a zoom over the time columns in `rootRef` changes. It is saved on
 * the device, separately for the desktop and the mobile layout.
 */
function useMinuteStep(rootRef: RefObject<HTMLElement | null>) {
    const optionName = isMobile() ? "mobileTimePickerMinuteStep" : "timePickerMinuteStep";
    // Kept here, so that the server's report of an earlier save does not bring its step back.
    const [ step, setStep ] = useState(() => {
        const saved = Number(options.get(optionName));
        return MINUTE_STEPS.includes(saved) ? saved : MINUTE_STEPS[0];
    });

    /** Zooms out to the next larger step (1) or in to the next smaller one (-1), with a tick. */
    function zoom(direction: 1 | -1) {
        const next = MINUTE_STEPS[MINUTE_STEPS.indexOf(step) + direction];
        if (!next) return;
        vibrateTick();
        setStep(next);
        void options.save(optionName, next);
    }

    useZoomSteps(() => rootRef.current, zoom, () => getPinchDistance(rootRef.current));
    useCapturedKeys((e) => {
        const direction = isInside(rootRef.current, e.target) ? getZoomKeyStep(e) : 0;
        if (direction === 0) return;
        zoom(direction);
        e.preventDefault();
        e.stopPropagation();
    });

    return step;
}

/** The values of the columns: `undefined` for a column that shows "--". */
interface TimeParts {
    hour: number | undefined;
    minute: number | undefined;
    /** AM (0) or PM (1): the period of `hour`, or the one shown while `hour` has no value. */
    period: number;
}

/**
 * The parts of `given`, or the parts that `show()` set since, until `given` changes to a time other
 * than that of those parts, or `key` changes. Parts without a time have their hour and period kept
 * within `limits`. The returned `time` is the time of the parts shown, `undefined` for parts
 * without one.
 */
function useShownParts(given: number | undefined, limits: TimeLimits, key: string | undefined) {
    const shownRef = useRef({ given, key, time: given, parts: toParts(given) });
    const [ , redraw ] = useState(0);
    const current = shownRef.current;
    if (current.given !== given || current.key !== key) {
        shownRef.current = given === current.time && key === current.key
            ? { ...current, given }
            : { given, key, time: given, parts: toParts(given) };
    }
    const limitedParts = limitPartialParts(shownRef.current.parts, limits);
    if (limitedParts !== shownRef.current.parts) {
        shownRef.current = { ...shownRef.current, parts: limitedParts };
    }

    function show(parts: TimeParts, time: number | undefined) {
        shownRef.current = { ...shownRef.current, time, parts };
        redraw((count) => count + 1);
    }

    return { time: shownRef.current.time, parts: shownRef.current.parts, show };
}

/** The parts of `time`. Without a time, the hours and the minutes have no value, and it is AM. */
function toParts(time: number | undefined): TimeParts {
    if (time === undefined) return { hour: undefined, minute: undefined, period: 0 };
    const hour = Math.floor(time / MINUTES_PER_HOUR);
    return { hour, minute: time % MINUTES_PER_HOUR, period: getPeriod(hour) };
}

/**
 * `parts`, or for parts without a time, the same parts with the hour and the period moved to the
 * nearest ones that have a time within `limits`.
 */
function limitPartialParts(parts: TimeParts, limits: TimeLimits): TimeParts {
    if (getPartsTime(parts) !== undefined) return parts;
    const hour = parts.hour === undefined
        ? undefined
        : Math.floor(clampTime(parts.hour * MINUTES_PER_HOUR, limits) / MINUTES_PER_HOUR);
    const period = hour === undefined
        ? Math.floor(clampTime(parts.period * MINUTES_PER_PERIOD, limits) / MINUTES_PER_PERIOD)
        : getPeriod(hour);
    return hour === parts.hour && period === parts.period ? parts : { ...parts, hour, period };
}

/** The time of `parts` in minutes from midnight, or `undefined` while a column shows "--". */
function getPartsTime({ hour, minute }: TimeParts) {
    if (hour === undefined || minute === undefined) return undefined;
    return hour * MINUTES_PER_HOUR + minute;
}

/**
 * The parts that a column move starts from: `parts`, or for parts with a time those of the nearest
 * time within `limits`.
 */
function getBaseParts(parts: TimeParts, limits: TimeLimits) {
    const time = getPartsTime(parts);
    return time === undefined ? parts : toParts(clampTime(time, limits));
}

/** AM (0) or PM (1) of `hour`. */
function getPeriod(hour: number) {
    return Math.floor(hour / 12);
}

/** The first and the last index of a column of `count` values whose value `isAllowed`. */
function getColumnLimits(count: number, isAllowed: (index: number) => boolean) {
    const indexes = Array.from({ length: count }, (_, index) => index).filter(isAllowed);
    return { min: indexes[0], max: indexes.at(-1) };
}

/** Whether `length` minutes from `start` have a time within `limits`. */
function hasTimeWithin(start: number, length: number, limits: TimeLimits) {
    return start <= limits.max && start + length > limits.min;
}

function pad(value: number) {
    return String(value).padStart(2, "0");
}
