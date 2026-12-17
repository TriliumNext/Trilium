import "../launch_bar/CalendarWidget.css";
import "./DatePicker.css";

import type { Dayjs } from "@triliumnext/commons";
import { getWeekStartDate } from "@triliumnext/commons/src/lib/week_utils.js";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { dayjs } from "../../services/dayjs";
import { t } from "../../services/i18n";
import Calendar, { findDay, focusShownView, isInGrid } from "../launch_bar/Calendar";
import Button from "./Button";
import { useTriliumOptionInt } from "./hooks/options";
import { isRightToLeft } from "./menu_context";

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
}

const DATE_FORMAT = "YYYY-MM-DD";

/**
 * A date picker: a month grid, opening on the month of {@link DatePickerProps.value} with that day
 * marked, above buttons for today, tomorrow and the first day of next week. The label above the
 * grid switches to the months of the year, then to the years, to reach a distant month quickly.
 *
 * From the keyboard, Left and Right move across the buttons and Up enters the grid. In the grid,
 * the arrows move by day and week, Page Up and Page Down by month, Home and End to the ends of
 * the week, Enter or Space picks the day, Backspace goes up to the months, and Down from the last
 * row returns to the buttons. The focus starts on the picked day, or else on the first day. The
 * arrows keep the month shown while the focus stays in its six weeks. Inside a `Menu`, the grid keeps Up and Down and the buttons keep Up through `data-menu-keys`,
 * and a click on a button or a day closes the menu, as a click on a custom row's control does.
 * A swipe sideways on a touch screen, and a turn of the wheel with `enableScrollWheel`, move to
 * the month before or after.
 */
export default function DatePicker({
    value, onChange, onClear, enableScrollWheel
}: DatePickerProps) {
    const [ rawFirstDayOfWeek ] = useTriliumOptionInt("firstDayOfWeek");
    const firstDayOfWeek = Number.isNaN(rawFirstDayOfWeek) ? 1 : rawFirstDayOfWeek;
    const today = dayjs().startOf("day");
    const activeDate = parseDate(value);
    const [ focusDate, setFocusDate ] = useState(() => activeDate ?? today.startOf("month"));
    /** The month shown, which can differ from the month of a day in its grid that has the focus. */
    const [ month, setMonth ] = useState(() => focusDate.startOf("month"));
    const [ focusedPreset, setFocusedPreset ] = useState(0);
    /** Counts the keys that moved focus to a day, so each one focuses {@link focusDate} once rendered. */
    const [ dayFocusRequest, setDayFocusRequest ] = useState(0);
    const rootRef = useRef<HTMLDivElement>(null);

    const presets = [
        { title: t("date_picker.today"), date: today },
        { title: t("date_picker.tomorrow"), date: today.add(1, "day") },
        { title: t("date_picker.next-week"), date: startOfNextWeek(today, firstDayOfWeek) }
    ];

    useLayoutEffect(() => {
        if (dayFocusRequest) findDay(rootRef.current, focusDate)?.focus();
    }, [ dayFocusRequest ]); // eslint-disable-line react-hooks/exhaustive-deps

    // Captured at the window, as `Menu` does: Bootstrap captures Up and Down at the document for
    // anything inside a `.dropdown-menu`, which a handler on the picker would see too late.
    const keyHandler = useRef(onKeyDown);
    keyHandler.current = onKeyDown;
    useLayoutEffect(() => {
        const listener = (e: KeyboardEvent) => keyHandler.current(e);
        window.addEventListener("keydown", listener, true);
        return () => window.removeEventListener("keydown", listener, true);
    }, []);

    function onKeyDown(e: KeyboardEvent) {
        const target = e.target instanceof HTMLElement ? e.target : null;
        if (!target || !rootRef.current?.contains(target)) return;
        if (target.closest(".date-picker-presets")) onPresetKeyDown(e);
        else if (target.dataset.calendarDate) onGridKeyDown(e);
    }

    /** Focuses `date`, showing its month once it is out of the grid of the month shown. */
    function focusDay(date: Dayjs) {
        if (!isInGrid(date, month, isoWeekday(firstDayOfWeek))) setMonth(date.startOf("month"));
        setFocusDate(date);
        setDayFocusRequest((request) => request + 1);
    }

    /**
     * Shows `newMonth`. A focused day moves to the same day of that month, or to its last day.
     * Otherwise the focus starts on the picked day of that month, or else on its first day.
     */
    function showMonth(newMonth: Dayjs) {
        setMonth(newMonth);
        const focusedDay = getFocusedDay();
        if (focusedDay) {
            setFocusDate(newMonth.date(Math.min(focusedDay.date(), newMonth.daysInMonth())));
        } else {
            setFocusDate(activeDate?.isSame(newMonth, "month")
                ? activeDate
                : newMonth.startOf("month"));
        }
    }

    /** The day of the grid that has the focus, which a click can have moved it to. */
    function getFocusedDay() {
        const focused = document.activeElement;
        if (!(focused instanceof HTMLElement) || !focused.dataset.calendarDate) return undefined;
        return rootRef.current?.contains(focused) ? dayjs(focused.dataset.calendarDate) : undefined;
    }

    function focusPreset(index: number) {
        setFocusedPreset(index);
        rootRef.current?.querySelectorAll<HTMLElement>(".date-picker-presets button")[index]?.focus();
    }

    function onPresetKeyDown(e: KeyboardEvent) {
        const count = presets.length + (onClear ? 1 : 0);
        const forward = isRightToLeft() ? "ArrowLeft" : "ArrowRight";
        const back = isRightToLeft() ? "ArrowRight" : "ArrowLeft";
        if (e.key === forward) focusPreset((focusedPreset + 1) % count);
        else if (e.key === back) focusPreset((focusedPreset - 1 + count) % count);
        else if (e.key === "ArrowUp") focusShownView(rootRef.current);
        else return;
        e.preventDefault();
        e.stopPropagation();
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
                else focusPreset(focusedPreset);
                break;
            case "PageUp":
            case "PageDown":
                showMonth(month.add(e.key === "PageUp" ? -1 : 1, "month"));
                setDayFocusRequest((request) => request + 1);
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
        <div ref={rootRef} className="calendar-dropdown-widget date-picker">
            <Calendar
                hasHeader
                date={month}
                todaysDate={today}
                activeDate={activeDate}
                focusDate={focusDate}
                weekNotes={[]}
                markDayNotes={false}
                enableScrollWheel={enableScrollWheel}
                onDateClicked={(date) => onChange(date)}
                onMonthChanged={showMonth}
            />
            <div className="date-picker-presets" role="group" data-menu-keys="ArrowUp">
                {presets.map(({ title, date }, index) => {
                    const pressed = !!activeDate?.isSame(date, "day");
                    return (
                        <Button
                            key={title} text={title} kind="lowProfile"
                            className={pressed ? "active" : undefined} aria-pressed={pressed}
                            tabIndex={index === focusedPreset ? 0 : -1}
                            onClick={() => onChange(date.format(DATE_FORMAT))}
                        />
                    );
                })}
                {onClear && (
                    <Button
                        text={t("date_picker.clear")} kind="lowProfile"
                        tabIndex={focusedPreset === presets.length ? 0 : -1}
                        onClick={onClear}
                    />
                )}
            </div>
        </div>
    );
}

function parseDate(value: string | undefined) {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = dayjs(`${value}T00:00:00`);
    return date.isValid() ? date : null;
}

/** `firstDayOfWeek` (0 for Sunday) as an ISO weekday (7 for Sunday). */
function isoWeekday(firstDayOfWeek: number) {
    return firstDayOfWeek === 0 ? 7 : firstDayOfWeek;
}

function startOfNextWeek(today: Dayjs, firstDayOfWeek: number) {
    return getWeekStartDate(today, isoWeekday(firstDayOfWeek)).add(7, "day");
}
