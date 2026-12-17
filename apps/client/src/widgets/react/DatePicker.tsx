import "../launch_bar/CalendarWidget.css";
import "./DatePicker.css";

import type { Dayjs } from "@triliumnext/commons";
import { getWeekStartDate } from "@triliumnext/commons/src/lib/week_utils.js";
import clsx from "clsx";
import type { TargetedMouseEvent } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { dayjs } from "../../services/dayjs";
import { t } from "../../services/i18n";
import {
    formatTime, getTimeLimitsOfDay, isDateValue, isTimeValue, limitTime
} from "../../utils/date_text";
import { formatDateText, formatTimeText } from "../../utils/formatters";
import Calendar, {
    type CalendarMode, type CalendarPart, type CalendarView, findDay, focusShownView,
    getDateLimits, getTodayDay, getValueLimits, isInGrid, useShownValue
} from "../launch_bar/Calendar";
import { focusTimeColumns } from "../launch_bar/CalendarTime";
import { type DateLimits, hasNoDay, isOutsideLimits } from "../launch_bar/CalendarViews";
import { useTriliumOptionInt } from "./hooks/options";
import { isRightToLeft } from "./menu_context";
import PickerButtons, { focusPickerButtons, type PickerButton } from "./PickerButtons";
import SegmentedChoice, { type SegmentedChoiceOption } from "./SegmentedChoice";

export interface DatePickerProps {
    /** The date shown as picked, as `YYYY-MM-DD`, or `undefined` for none. */
    value: string | undefined;
    /** Receives the date picked, as `YYYY-MM-DD`. */
    onChange(date: string): void;
    /** Adds a Clear button, which calls this. */
    onClear?(): void;
    /**
     * Whether a turn of the wheel moves to the month before or after, and in the months view to the
     * year before or after. Off by default, so that the wheel scrolls the page that the picker is
     * on. Turn it on where the picker is shown in a popup, such as a menu.
     */
    enableScrollWheel?: boolean;
    /** Adds the columns of `Calendar` to pick a time. */
    hasTime?: boolean;
    /**
     * The time shown, as `HH:mm`, or `undefined` for none. Without it, the columns show the first
     * time that the limits allow on the day until a column moves, and a click on a day moves that
     * time without a report.
     */
    time?: string;
    /** Receives the time picked, or `undefined` when the time is removed. */
    onTimeChange?(time: string | undefined): void;
    /**
     * With `hasTime`, whether the columns always show. On by default. When off, the buttons have
     * Add time, or with a time the columns and Remove time.
     */
    isTimeRequired?: boolean;
    /**
     * With `hasTime`, shows the calendar and the time columns one at a time, switched by a
     * segmented button above them that shows the date and the time, instead of side by side. The
     * time part always has the columns. A pick of a day moves on to the time when it is required.
     */
    isTimeSeparate?: boolean;
    /** Adds a Done button, which calls this. */
    onDone?(): void;
    /** Adds a Cancel button, which calls this. */
    onCancel?(): void;
    /**
     * The first value that the picker offers, as `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`. The days, the
     * months, the years and the presets before it are disabled, and on its day the times before
     * its time.
     */
    minDate?: string;
    /** The last value that the picker offers, as `minDate`. */
    maxDate?: string;
    /** What a click picks, as in `Calendar`: in a range mode, `value` is the end that it picks. */
    mode?: CalendarMode;
    /**
     * The first day of the range, as `YYYY-MM-DD`. Every mode marks the range, and only a range
     * mode limits a click by it.
     */
    startDate?: string;
    /** The last day of the range, as `startDate`. */
    endDate?: string;
    /** The time of the start of the range, as `HH:mm`. Without it, the start takes in its day. */
    startTime?: string;
    /** The time of the end of the range, as `HH:mm`. Without it, the end takes in its day. */
    endTime?: string;
}

const DATE_FORMAT = "YYYY-MM-DD";

/**
 * A date picker: a month grid, opening on the month of {@link DatePickerProps.value} with that day
 * marked, or in a range mode without a value on the month of the other end, above buttons for
 * today, tomorrow and the first day of next week. The label above the
 * grid switches to the months of the year, then to the years, to reach a distant month quickly.
 * A new `value` shows its month again. Days, months, years and buttons outside the limits are
 * disabled, and the picker opens on the day within them nearest to the value or to today.
 *
 * From the keyboard, Left and Right move across the buttons and Up enters the grid. In the grid,
 * the arrows move by day and week, Page Up and Page Down by month, Home and End to the ends of
 * the week, Enter or Space picks the day, Backspace goes up to the months, and Down from the last
 * row returns to the buttons. The focus starts on the picked day, or else on the first day. The
 * arrows keep the month shown while the focus stays in its six weeks, and do not move onto a
 * disabled day. Inside a `Menu`, the grid keeps Up and Down and the buttons keep Up through
 * `data-menu-keys`, and a click on a button or a day closes the menu, as a click on a custom
 * row's control does. With `hasTime`, a pick waits for _Done_, so only _Done_ and _Cancel_ close
 * the menu. A swipe sideways on a touch screen, and a turn of the wheel with
 * `enableScrollWheel`, move to the month before or after.
 */
export default function DatePicker(props: DatePickerProps) {
    const {
        value, onChange, onClear, enableScrollWheel, hasTime, time, onTimeChange,
        isTimeRequired = true, onDone, onCancel, mode
    } = props;
    const [ rawFirstDayOfWeek ] = useTriliumOptionInt("firstDayOfWeek");
    const firstDayOfWeek = Number.isNaN(rawFirstDayOfWeek) ? 1 : rawFirstDayOfWeek;
    const today = getTodayDay();
    const activeDate = parseDate(value);
    const startDate = parseDate(props.startDate);
    const endDate = parseDate(props.endDate);
    const valueLimits = getValueLimits({
        mode, minDate: props.minDate, maxDate: props.maxDate, startDate, endDate,
        startTime: props.startTime, endTime: props.endTime
    });
    const limits = getDateLimits(valueLimits);
    const pickedTime = getPickedTime(props);
    const isTimeSeparate = !!hasTime && !!props.isTimeSeparate;
    const isTimeShown = !!hasTime
        && (isTimeRequired || pickedTime !== undefined || isTimeSeparate);
    /** The part shown when the calendar and the time columns are apart. */
    const [ part, setPart ] = useState<CalendarPart>("date");

    // The month, the focused day and the view follow a new value or new limits.
    const resetKey = `${value}|${valueLimits.min}|${valueLimits.max}`;
    const opening = getOpening(activeDate ?? getOtherEnd(mode, startDate, endDate), today, limits);
    /** The month shown, which can differ from the month of a day in its grid that has the focus. */
    const [ month, setMonth ] = useShownValue(opening.month, resetKey);
    const [ focusDate, setFocusDate ] = useShownValue(opening.focusDate, resetKey);
    const [ view, setView ] = useShownValue<CalendarView>("days", resetKey);
    /** Counts the moves of the focus to a day, each focusing {@link focusDate} once rendered. */
    const [ dayFocusRequest, setDayFocusRequest ] = useState(0);
    const rootRef = useRef<HTMLDivElement>(null);
    const resetKeyRef = useRef(resetKey);

    useLayoutEffect(() => {
        if (dayFocusRequest) findDay(rootRef.current, focusDate)?.focus();
    }, [ dayFocusRequest ]); // eslint-disable-line react-hooks/exhaustive-deps

    // A new value moves a focus that is in the grid to the day of that value.
    useLayoutEffect(() => {
        if (resetKeyRef.current === resetKey) return;
        resetKeyRef.current = resetKey;
        if (getFocusedDay()) setDayFocusRequest((request) => request + 1);
    }, [ resetKey ]); // eslint-disable-line react-hooks/exhaustive-deps

    // Captured at the window, as `Menu` does: Bootstrap captures Up and Down at the document for
    // anything inside a `.dropdown-menu`, which a handler on the picker would see too late.
    const keyHandler = useRef(onKeyDown);
    keyHandler.current = onKeyDown;
    useLayoutEffect(() => {
        const listener = (e: KeyboardEvent) => keyHandler.current(e);
        window.addEventListener("keydown", listener, true);
        return () => window.removeEventListener("keydown", listener, true);
    }, []);

    function getButtons() {
        const rowButtons: PickerButton[] = [];
        if (!hasNoDay(limits)) {
            const presets = [
                { key: "today", text: t("date_picker.today"), date: today },
                { key: "tomorrow", text: t("date_picker.tomorrow"), date: today.add(1, "day") },
                {
                    key: "next-week", text: t("date_picker.next-week"),
                    date: startOfNextWeek(today, firstDayOfWeek)
                }
            ];
            for (const { key, text, date } of presets) {
                rowButtons.push({
                    key, text,
                    title: formatDateText(date.format(DATE_FORMAT)),
                    isPressed: !!activeDate?.isSame(date, "day"),
                    isDisabled: isOutsideLimits(date, "day", limits),
                    onClick: () => pickPreset(date)
                });
            }
        }
        if (onClear) {
            rowButtons.push({ key: "clear", text: t("date_picker.clear"), onClick: onClear });
        }
        if (hasTime && !isTimeRequired) {
            rowButtons.push(pickedTime === undefined
                ? { key: "add-time", text: t("calendar.dates.add_time"), onClick: addTime }
                : {
                    key: "remove-time", text: t("calendar.dates.remove_time"),
                    onClick: () => onTimeChange?.(undefined)
                });
        }
        if (onCancel) {
            rowButtons.push({ key: "cancel", text: t("common.cancel"), onClick: onCancel });
        }
        if (onDone) {
            rowButtons.push({
                key: "done", text: t("date_picker.done"), isPrimary: true, onClick: onDone
            });
        }
        return rowButtons;
    }

    /** The segments that switch between the calendar and the time columns. */
    function getParts(): SegmentedChoiceOption<CalendarPart>[] {
        const dateText = activeDate && formatDateText(activeDate.format(DATE_FORMAT));
        const timeText = pickedTime && isTimeValue(pickedTime) && formatTimeText(pickedTime);
        return [
            { value: "date", icon: "bx-calendar", label: dateText || t("calendar.dates.date") },
            { value: "time", icon: "bx-time", label: timeText || t("calendar.dates.time") }
        ];
    }

    /** Picks the day of a preset. As on a click on a day, a time outside its limits moves. */
    function pickPreset(date: Dayjs) {
        const day = date.format(DATE_FORMAT);
        onChange(day);
        moveOnToTime();
        if (!isTimeShown || pickedTime === undefined) return;
        const limited = limitTime(day, pickedTime, valueLimits);
        if (limited !== pickedTime) onTimeChange?.(limited);
    }

    /** Shows the time part after a pick of a day, when the time is required. */
    function moveOnToTime() {
        if (isTimeSeparate && isTimeRequired) setPart("time");
    }

    /** Focuses the part shown, for Up on the buttons. */
    function focusPart() {
        if (isTimeSeparate && part === "time") focusTimeColumns(rootRef.current);
        else focusShownView(rootRef.current);
    }

    /** Adds the first time that the limits allow on the day, midnight without limits. */
    function addTime() {
        const first = activeDate
            ? getTimeLimitsOfDay(activeDate.format(DATE_FORMAT), valueLimits)?.min
            : undefined;
        onTimeChange?.(formatTime(first ?? 0));
    }

    function onKeyDown(e: KeyboardEvent) {
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (target?.dataset.calendarDate && rootRef.current?.contains(target)) onGridKeyDown(e);
    }

    /** Focuses `date`, showing its month once it is out of the grid. A disabled day is skipped. */
    function focusDay(date: Dayjs) {
        if (isOutsideLimits(date, "day", limits)) return;
        if (!isInGrid(date, month, isoWeekday(firstDayOfWeek))) setMonth(date.startOf("month"));
        setFocusDate(date);
        setDayFocusRequest((request) => request + 1);
    }

    /**
     * Shows `newMonth`, unless no day of it is within the limits. A focused day moves to the same
     * day of that month, or to its last day. Otherwise the focus starts on the picked day of that
     * month, or else on its first day. Either moves into the limits. Returns whether it moved.
     */
    function showMonth(newMonth: Dayjs) {
        if (isOutsideLimits(newMonth, "month", limits)) return false;
        setMonth(newMonth);
        const focusedDay = getFocusedDay();
        let day: Dayjs;
        if (focusedDay) {
            day = newMonth.date(Math.min(focusedDay.date(), newMonth.daysInMonth()));
        } else {
            day = activeDate?.isSame(newMonth, "month") ? activeDate : newMonth.startOf("month");
        }
        setFocusDate(clampDay(day, limits));
        return true;
    }

    /** The day of the grid that has the focus, which a click can have moved it to. */
    function getFocusedDay() {
        const focused = document.activeElement;
        if (!(focused instanceof HTMLElement) || !focused.dataset.calendarDate) return undefined;
        return rootRef.current?.contains(focused)
            ? dayjs.utc(focused.dataset.calendarDate)
            : undefined;
    }

    /** Moves the tab stop of the grid to a day that a click or the host focused. */
    function onFocus(e: FocusEvent) {
        const target = e.target;
        if (!(target instanceof HTMLElement) || !target.dataset.calendarDate) return;
        const day = dayjs.utc(target.dataset.calendarDate);
        if (!day.isSame(focusDate, "day")) setFocusDate(day);
    }

    function onGridKeyDown(e: KeyboardEvent) {
        const rtl = isRightToLeft();
        const weekStart = getWeekStartDate(focusDate, isoWeekday(firstDayOfWeek));
        const dayBelow = focusDate.add(7, "day");
        switch (e.key) {
            case "ArrowLeft": focusDay(focusDate.add(rtl ? 1 : -1, "day")); break;
            case "ArrowRight": focusDay(focusDate.add(rtl ? -1 : 1, "day")); break;
            case "ArrowUp": focusDay(focusDate.subtract(7, "day")); break;
            case "ArrowDown":
                if (isInGrid(dayBelow, month, isoWeekday(firstDayOfWeek))) focusDay(dayBelow);
                else focusPickerButtons(rootRef.current);
                break;
            case "PageUp":
            case "PageDown":
                if (showMonth(month.add(e.key === "PageUp" ? -1 : 1, "month"))) {
                    setDayFocusRequest((request) => request + 1);
                }
                break;
            case "Home": focusDay(weekStart); break;
            case "End": focusDay(weekStart.add(6, "day")); break;
            // A click, so that a menu the picker stands in closes as it does for a pointer.
            case "Enter":
            case " ":
                (e.target as HTMLElement).click();
                break;
            default: return;
        }
        e.preventDefault();
        e.stopPropagation();
    }

    return (
        <div
            ref={rootRef}
            className={clsx("calendar-dropdown-widget date-picker",
                isTimeShown && !isTimeSeparate && "calendar-has-time")}
            onFocus={onFocus}
            onClick={hasTime ? keepPickInside : undefined}
        >
            {isTimeSeparate && (
                <SegmentedChoice<CalendarPart>
                    className="date-picker-parts" options={getParts()} currentValue={part}
                    onChange={setPart}
                />
            )}
            <Calendar
                hasHeader
                date={month}
                todaysDate={today}
                activeDate={activeDate}
                focusDate={focusDate}
                weekNotes={[]}
                markDayNotes={false}
                enableScrollWheel={enableScrollWheel}
                view={view}
                onViewChanged={setView}
                onDateClicked={(date) => {
                    onChange(date);
                    moveOnToTime();
                }}
                onMonthChanged={showMonth}
                minDate={props.minDate}
                maxDate={props.maxDate}
                mode={mode}
                startDate={startDate}
                endDate={endDate}
                startTime={props.startTime}
                endTime={props.endTime}
                hasTime={isTimeShown}
                shownPart={isTimeSeparate ? part : undefined}
                time={time}
                onTimeChanged={onTimeChange}
            />
            <PickerButtons
                className="date-picker-presets" buttons={getButtons()} onUp={focusPart}
            >
                {hasNoDay(limits) && (
                    <span className="date-picker-no-date">
                        {t("date_picker.no_date_available")}
                    </span>
                )}
            </PickerButtons>
        </div>
    );
}

/** The buttons that end a pick with the time. */
const CLOSING_BUTTONS = new Set([ "done", "cancel" ]);

/**
 * Stops a click from reaching a menu around the picker, which closes on it, unless the click is on
 * _Done_ or _Cancel_.
 */
function keepPickInside(e: TargetedMouseEvent<HTMLDivElement>) {
    const target = e.target instanceof Element ? e.target : null;
    const key = target?.closest<HTMLElement>("[data-picker-button]")?.dataset.pickerButton;
    if (!key || !CLOSING_BUTTONS.has(key)) e.stopPropagation();
}

/** The time of the end that the mode picks, or the time of the `single` mode. */
function getPickedTime({ mode, time, startTime, endTime }: DatePickerProps) {
    if (mode === "rangeStart") return startTime;
    if (mode === "rangeEnd") return endTime;
    return time;
}

/**
 * The month and the focused day the picker opens on: `shownDate`, or else the first day of this
 * month. A day or a today outside the limits moves to the nearest day within them.
 */
function getOpening(shownDate: Dayjs | null, today: Dayjs, limits: DateLimits) {
    const day = shownDate ?? today;
    const inside = clampDay(day, limits);
    const month = inside.startOf("month");
    if (shownDate || !inside.isSame(day, "day")) return { month, focusDate: inside };
    return { month, focusDate: clampDay(month, limits) };
}

/** The end of the range that `mode` does not pick, or `null` in the `single` mode. */
function getOtherEnd(
    mode: CalendarMode | undefined, startDate: Dayjs | null, endDate: Dayjs | null
) {
    if (mode === "rangeStart") return endDate;
    if (mode === "rangeEnd") return startDate;
    return null;
}

/** `day`, or the nearest day within `limits`. */
function clampDay(day: Dayjs, { min, max }: DateLimits) {
    if (min && day.isBefore(min, "day")) return min;
    if (max && day.isAfter(max, "day")) return max;
    return day;
}

/** `value` as a day in UTC mode, or `null` when it is missing or not a real `YYYY-MM-DD`. */
function parseDate(value: string | undefined) {
    return value && isDateValue(value) ? dayjs.utc(value) : null;
}

/** `firstDayOfWeek` (0 for Sunday) as an ISO weekday (7 for Sunday). */
function isoWeekday(firstDayOfWeek: number) {
    return firstDayOfWeek === 0 ? 7 : firstDayOfWeek;
}

function startOfNextWeek(today: Dayjs, firstDayOfWeek: number) {
    return getWeekStartDate(today, isoWeekday(firstDayOfWeek)).add(7, "day");
}
