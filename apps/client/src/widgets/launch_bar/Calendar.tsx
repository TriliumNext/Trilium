import "./CalendarWidget.css";

import type { WeekSettings } from "@triliumnext/commons";
import { getWeekInfo, getWeekStartDate } from "@triliumnext/commons/src/lib/week_utils.js";
import type { Tooltip } from "bootstrap";
import clsx from "clsx";
import type { RefObject, TargetedMouseEvent, VNode } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

import { type Dayjs, dayjs } from "../../services/dayjs";
import { t } from "../../services/i18n";
import { formatShortcut, joinShortcut } from "../../services/keyboard_shortcut_display";
import server from "../../services/server";
import { isCtrlKey, isMobile } from "../../services/utils";
import {
    clampTime, type DateValueLimits, formatTime, getDateValueLimits, getTimeLimitsOfDay, getToday,
    isTimeValue, narrowLimits, parseTime, type TimeLimits, WHOLE_DAY
} from "../../utils/date_text";
import { formatDayName } from "../../utils/formatters";
import ActionButton from "../react/ActionButton";
import Button from "../react/Button";
import { useHoldContextMenu } from "../react/hooks/dom";
import { useTriliumOptionInt } from "../react/hooks/options";
import { useStaticTooltip } from "../react/hooks/tooltip";
import { isRightToLeft } from "../react/menu_context";
import SwipePages, { vibrateTick } from "../react/SwipePages";
import { useViewZoom } from "../react/view_zoom";
import { getZoomKeyStep, useWheelSteps, useZoomSteps } from "../react/zoom_pan";
import CalendarTime, { focusTimeColumns } from "./CalendarTime";
import {
    clampMonth, type DateLimits, findCell, type GridSize, isModified, isOutsideLimits, MonthsView,
    scrollYearsPage, useCapturedKeys, YearsView
} from "./CalendarViews";

interface DateNotesForMonth {
    [date: string]: string;
}

const DAYS_OF_WEEK = [
    t("calendar.sun"),
    t("calendar.mon"),
    t("calendar.tue"),
    t("calendar.wed"),
    t("calendar.thu"),
    t("calendar.fri"),
    t("calendar.sat")
];

const MONTHS = [
    t("calendar.january"),
    t("calendar.february"),
    t("calendar.march"),
    t("calendar.april"),
    t("calendar.may"),
    t("calendar.june"),
    t("calendar.july"),
    t("calendar.august"),
    t("calendar.september"),
    t("calendar.october"),
    t("calendar.november"),
    t("calendar.december")
];

/** What a click on a day picks: a single day, or the start or the end of a range. */
export type CalendarMode = "single" | "rangeStart" | "rangeEnd";

/** What the calendar shows: the days of a month, the months of a year, or the years. */
export type CalendarView = "days" | "months" | "years";

/** A day, a month or a year of a calendar. */
export interface CalendarPeriod {
    unit: "day" | "month" | "year";
    /** The period as `YYYY-MM-DD`, `YYYY-MM` or `YYYY`. */
    value: string;
    /** The path of the day note of a day that has one, with `markDayNotes`. */
    notePath?: string;
    /** Set for the period that the header label names, which is the one shown. */
    isHeaderLabel?: boolean;
}

/** A part of a calendar with time columns: the views of the dates, or the time columns. */
export type CalendarPart = "date" | "time";

/** The level of each view. A view has a cell for each period that a lower view shows. */
const VIEW_LEVELS: Record<CalendarView, number> = { days: 0, months: 1, years: 2 };
/** The views by their level. */
const VIEWS: CalendarView[] = [ "days", "months", "years" ];

/**
 * How far two fingers close or spread to switch to the next view, as a share of the height of the
 * views. A pinch over twice that goes through all three.
 */
const PINCH_STEP_HEIGHT = 0.15;
/** `PINCH_STEP_HEIGHT` on mobile. */
const MOBILE_PINCH_STEP_HEIGHT = 1.5 * PINCH_STEP_HEIGHT;

/** The tooltips of the arrows in the header, before and after, in each view. */
const ARROW_TITLES: Record<CalendarView, [ string, string ]> = {
    days: [ t("calendar.month_previous"), t("calendar.month_next") ],
    months: [ t("calendar.year_previous"), t("calendar.year_next") ],
    years: [ t("calendar.years_previous"), t("calendar.years_next") ]
};

/** The weeks in the grid of every month, so the grid keeps its height from month to month. */
const WEEKS_IN_GRID = 6;

/** The props of `Calendar`. Every date is a dayjs date in UTC mode. */
export interface CalendarArgs {
    /** A day of the month shown. The months view shows its year, and the years view opens on it. */
    date: Dayjs;
    todaysDate: Dayjs;
    /** The day marked as picked in the `single` mode. */
    activeDate: Dayjs | null;
    onDateClicked(date: string, e: TargetedMouseEvent<HTMLAnchorElement>): void;
    onWeekClicked?: (week: string, e: TargetedMouseEvent<HTMLAnchorElement>) => void;
    weekNotes: string[];
    /**
     * Called on a right-click or a long press on a day, a month or a year that is not disabled, or
     * on the header label, which stands for the month or the year shown. The years view has no
     * period for its label. Ctrl with a right-click on a day note opens it in quick edit instead,
     * as on any link.
     */
    onPeriodContextMenu?(period: CalendarPeriod, e: MouseEvent): void;
    /** Whether days that have a day note are marked, which reads each shown month's day notes. */
    markDayNotes?: boolean;
    /**
     * The day that has the focus in the grid, for a parent that moves the focus with keys of its
     * own. Without it, the grid moves the focus itself.
     */
    focusDate?: Dayjs;
    /**
     * Called with the first day of the new month when a key moves the focus out of the grid, a
     * swipe, the wheel or an arrow of the header moves to another month or year, or a month or a
     * year is picked. A move to a month outside the limits gives the nearest month within them.
     * Without it, the calendar stays on its month.
     */
    onMonthChanged?(month: Dayjs): void;
    /** Focuses the grid once it is mounted. */
    autoFocus?: boolean;
    /** `single` by default. */
    mode?: CalendarMode;
    /**
     * The first day of the range, which every mode marks. The `rangeEnd` mode disables the days,
     * the months and the years before it.
     */
    startDate?: Dayjs | null;
    /**
     * The last day of the range, which every mode marks. The `rangeStart` mode disables the days,
     * the months and the years after it.
     */
    endDate?: Dayjs | null;
    /**
     * The first value that a click can pick, as `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, in every mode.
     * The days, the months and the years before it are disabled, and on its day the times before
     * its time. 1000-01-01 without it.
     */
    minDate?: string;
    /** The last value that a click can pick, as `minDate`. 9999-12-31 without it. */
    maxDate?: string;
    /**
     * The view shown, `days` by default. The header label, Backspace, a zoom and a click on a
     * month or a year switch to another view, which stays until `view` changes.
     */
    view?: CalendarView;
    /**
     * Receives the view that the header label, Backspace, a zoom or a click on a month or a year
     * switched to.
     */
    onViewChanged?(view: CalendarView): void;
    /**
     * Adds a header: arrows to the period before and after, around a label that moves up a view.
     */
    hasHeader?: boolean;
    /** Whether the days view has a column of week numbers. On by default. */
    hasWeekNumbers?: boolean;
    /** Adds columns beside the days to pick a time: the hours, the minutes, and AM or PM. */
    hasTime?: boolean;
    /**
     * With `hasTime`, shows this part alone instead of the views and the time columns side by
     * side. A change slides the other part in. Both parts take the height of the taller one.
     */
    shownPart?: CalendarPart;
    /**
     * The time picked in the columns in the `single` mode, as `HH:mm`. Without it, the columns
     * show the first time that the limits allow on the active day until a column moves, and a
     * click on a day moves that time without a report. With `isTimeRequired` off, they show "--".
     */
    time?: string;
    /** The time of the start of the range, which the `rangeStart` mode picks, as `HH:mm`. */
    startTime?: string;
    /** The time of the end of the range, which the `rangeEnd` mode picks, as `HH:mm`. */
    endTime?: string;
    /**
     * Receives the time that a column moved to, as `HH:mm`, or `undefined` when the time is
     * cleared. The columns do not pick a time outside the limits, and a click on the day of a
     * limit or of the other end of a range moves the time picked into them.
     */
    onTimeChanged?(time: string | undefined): void;
    /**
     * With `hasTime`, whether the columns always show a time. On by default. Off: the hours and
     * the minutes have a "--" entry for no time, which a missing time shows, the time is picked
     * once both have a value, and a button after the columns clears it.
     */
    isTimeRequired?: boolean;
    /**
     * Whether the hours run from 00 to 23, without AM and PM. By default, the clock of the
     * formatting locale.
     */
    is24HourClock?: boolean;
    /**
     * Whether a turn of the wheel moves the days view to the month before or after, the months
     * view to the year before or after, and a time column to another value. Off by default, so
     * that the wheel scrolls the page that the calendar is on. The years view scrolls under the
     * wheel either way.
     */
    enableScrollWheel?: boolean;
    /**
     * The columns and the rows of years that the years view shows at once, 3 by 3 by default.
     * Each is odd and at least 3, so that the year the view opens on is in the middle: an even
     * number counts as the next odd one, so 6 by 4 shows 7 by 5.
     */
    yearsGridSize?: GridSize;
}

/** The props of the days view, with the days that can be picked. */
interface DaysArgs extends CalendarArgs {
    limits: DateLimits;
}

/**
 * A calendar with three views: the days of a month, the months of its year, and the years. Every
 * view fills the area of the days, so the calendar keeps its size. A switch to a higher view zooms
 * the view left into its cell of the new one, and a switch to a lower view zooms out of that cell.
 * Backspace switches to the higher view, and in the header, Page Up and Page Down move to the
 * period before and after. Zooming out switches to the higher view and zooming in to the lower one,
 * on the same month: a pinch, a turn of the wheel with Ctrl, or Ctrl+Minus and Ctrl+Plus. The focus
 * in a view starts on its active cell, or else on its first cell that is not disabled. With
 * `hasTime`, columns to pick a time are shown beside the views, or with `shownPart` one part at a
 * time. On a device that can vibrate, a step to another month or year gives a tick, as does each
 * view that a zoom switches to and each row of years that a scroll brings to the top; a pick does
 * not.
 */
export default function Calendar(args: CalendarArgs) {
    const month = args.date.startOf("month");
    const [ view, showView ] = useShownView(args.view, args.onViewChanged);
    const days = useDaysMonth(view, month);
    const headerRef = useRef<HTMLDivElement>(null);
    const areaRef = useRef<HTMLDivElement>(null);
    const daysRef = useRef<HTMLDivElement>(null);
    const monthsRef = useRef<HTMLDivElement>(null);
    const yearsRef = useRef<HTMLDivElement>(null);
    const labelRef = useRef<HTMLButtonElement>(null);
    const viewRefs = { days: daysRef, months: monthsRef, years: yearsRef };
    const shownViews = useViewZoom(view, {
        levels: VIEW_LEVELS,
        getView: (shown) => viewRefs[shown].current,
        getCell: (upper) => (upper === "months"
            ? findCell(monthsRef.current, `[data-calendar-month="${month.format("YYYY-MM")}"]`)
            : findCell(yearsRef.current, `[data-calendar-year="${month.year()}"]`))
    });
    const periodMenuProps = usePeriodContextMenu(args.onPeriodContextMenu, (target) => (
        isInside(labelRef.current, target) ? getLabelPeriod(view, month) : getCellPeriod(target)));
    const requestFocus = useViewFocus(view, viewRefs);
    const isShown = (shown: CalendarView) => shownViews.includes(shown);
    const activeDate = getActiveDate(args);
    const valueLimits = getValueLimits(args);
    const limits = getDateLimits(valueLimits);
    // The day whose times the columns offer: the active day, or the day clicked since.
    const [ timeDay, showTimeDay ] = useShownValue(activeDate, activeDate?.format("YYYY-MM-DD"));
    const timeLimits = getTimeLimits(valueLimits, timeDay);
    const time = useShownTime(args);
    const datePartRef = useRef<HTMLDivElement>(null);
    const timePartRef = useRef<HTMLDivElement>(null);
    usePartFocus(args.shownPart, { date: datePartRef, time: timePartRef }, (part) => {
        if (part === "date") findTabStop(viewRefs[view].current)?.focus();
        else focusTimeColumns(timePartRef.current);
    });
    const withTimeRef = useRef<HTMLDivElement>(null);
    useFitTimeColumns(withTimeRef, !!args.hasTime && !args.shownPart);
    const stepUnit = view === "days" ? "month" : "year";
    const canStep = (direction: 1 | -1) =>
        view === "years" || !isOutsideLimits(month.add(direction, stepUnit), stepUnit, limits);
    const { onMonthChanged } = args;
    /**
     * Reports the month that a swipe, the wheel, a key or an arrow of the header steps to, with a
     * tick. A pick in the months or the years view reports its month without one.
     */
    const onMonthStepped = onMonthChanged && ((stepped: Dayjs) => {
        vibrateTick();
        onMonthChanged(clampMonth(stepped, limits));
    });

    /** Switches the view for a step of a zoom, with a tick. */
    const zoomView = (direction: 1 | -1) => {
        if (switchView(direction)) vibrateTick();
    };
    // The parent of the views, as it also contains the header.
    useZoomSteps(() => areaRef.current?.parentElement ?? null, zoomView, () =>
        (isMobile() ? MOBILE_PINCH_STEP_HEIGHT : PINCH_STEP_HEIGHT)
            * (areaRef.current?.getBoundingClientRect().height ?? 0));

    useEffect(() => {
        if (args.autoFocus) findTabStop(viewRefs[view].current)?.focus();
    }, []);

    // Each view handles Page Up and Page Down on its own cells.
    useCapturedKeys((e) => {
        const isInHeader = isInside(headerRef.current, e.target);
        if (!isInHeader && !isInside(areaRef.current, e.target)) return;
        const zoomStep = getZoomKeyStep(e);
        if (zoomStep !== 0) {
            zoomView(zoomStep);
        } else if (isModified(e)) {
            return;
        } else if (e.key === "Backspace" && view !== "years") {
            switchView(1);
        } else if (isInHeader && (e.key === "PageUp" || e.key === "PageDown")) {
            stepPeriod(e.key === "PageUp" ? -1 : 1);
        } else {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
    });

    function onDateClicked(date: string, e: TargetedMouseEvent<HTMLAnchorElement>) {
        args.onDateClicked(date, e);
        if (!args.hasTime) return;
        const day = dayjs.utc(date);
        showTimeDay(day);
        // A missing time moves only its preview.
        if (time.minutes === undefined) return;
        const limitedTime = clampTime(time.minutes, getTimeLimits(valueLimits, day));
        if (limitedTime !== time.minutes) time.update(limitedTime);
    }

    function pickMonth(picked: Dayjs) {
        requestFocus();
        args.onMonthChanged?.(picked);
        showView("days");
    }

    function pickYear(year: number) {
        requestFocus();
        args.onMonthChanged?.(clampMonth(month.year(year), limits));
        showView("months");
    }

    /** Switches to the view a level up (1) or down (-1). Returns whether there is one. */
    function switchView(direction: 1 | -1) {
        const next = VIEWS[VIEW_LEVELS[view] + direction];
        if (!next) return false;
        const focused = document.activeElement;
        // The label does nothing in the years view, so the focus moves on to the years.
        const isLabelFocused = next === "years" && focused === labelRef.current;
        // Without motion, the view left unmounts at once, so `useViewFocus()` misses the focus.
        if (isLabelFocused || isInside(viewRefs[view].current, focused)) requestFocus();
        showView(next);
        return true;
    }

    /** Moves to the month, the year or the page of years before or after, within the limits. */
    function stepPeriod(direction: 1 | -1) {
        if (view === "years") scrollYearsPage(yearsRef.current, direction);
        else if (canStep(direction)) onMonthStepped?.(month.add(direction, stepUnit));
    }

    const dateViews = (
        <>
            {args.hasHeader && (
                <CalendarHeader
                    view={view} month={month} headerRef={headerRef} labelRef={labelRef}
                    onLabelClicked={() => switchView(1)} onStep={stepPeriod}
                    canStepBack={canStep(-1)} canStepOn={canStep(1)}
                    periodMenuProps={periodMenuProps}
                />
            )}
            <div
                ref={areaRef} {...periodMenuProps}
                className={clsx("calendar-views",
                    shownViews.length > 1 && "calendar-views-zooming")}
            >
                <div
                    ref={daysRef} inert={view !== "days"}
                    className={clsx("calendar-pane", "calendar-days-view",
                        args.hasWeekNumbers === false && "calendar-without-week-numbers",
                        !isShown("days") && "calendar-view-hidden")}
                >
                    <CalendarDays
                        key={days.key} {...args} limits={limits} date={days.month}
                        onDateClicked={onDateClicked} onMonthChanged={onMonthStepped}
                    />
                </div>
                {isShown("months") && (
                    <MonthsView
                        viewRef={monthsRef} isInert={view !== "months"} month={month}
                        todaysDate={args.todaysDate} limits={limits} activeDate={activeDate}
                        onMonthChanged={onMonthStepped} onMonthPicked={pickMonth}
                        enableScrollWheel={args.enableScrollWheel}
                    />
                )}
                {isShown("years") && (
                    <YearsView
                        // The view reads its size when it opens, so a new size opens it again.
                        key={`${args.yearsGridSize?.columns}x${args.yearsGridSize?.rows}`}
                        viewRef={yearsRef} isInert={view !== "years"} year={month.year()}
                        todaysDate={args.todaysDate} limits={limits}
                        activeYear={activeDate?.year()} onYearPicked={pickYear}
                        gridSize={args.yearsGridSize}
                    />
                )}
            </div>
        </>
    );
    if (!args.hasTime) return dateViews;

    const timeColumns = (
        <CalendarTime
            time={time.minutes} onChange={time.update} limits={timeLimits} timeKey={args.mode}
            isRequired={args.isTimeRequired} is24HourClock={args.is24HourClock}
            enableScrollWheel={args.enableScrollWheel}
        />
    );
    if (args.shownPart) {
        return (
            <SwipePages page={args.shownPart === "time" ? 1 : 0} min={0} max={1} isStacked>
                {(page) => (page
                    ? <div ref={timePartRef} className="calendar-time-page">{timeColumns}</div>
                    : <div ref={datePartRef} className="calendar-date-page">{dateViews}</div>)}
            </SwipePages>
        );
    }

    return (
        <div ref={withTimeRef} className="calendar-with-time">
            <div className="calendar-date-part">{dateViews}</div>
            {timeColumns}
        </div>
    );
}

export interface MonthCalendarProps {
    /** The month shown, as `YYYY-MM` or a day in it as `YYYY-MM-DD`. The current one by default. */
    month?: string;
    /** The day marked as active in the `single` mode, as `YYYY-MM-DD`. */
    activeDate?: string;
    /** Receives the day clicked, as `YYYY-MM-DD`. */
    onDateClicked?(date: string): void;
    /**
     * Receives the month that a key, a swipe or the wheel moved to, or that a pick in the months or
     * the years view moved to, as `YYYY-MM`. The calendar shows it until `month` changes. In a
     * range mode, a move to a disabled month gives the nearest month that is not disabled.
     */
    onMonthChanged?(month: string): void;
    /** Whether days that have a day note are underlined. On by default. */
    markDayNotes?: boolean;
    /** `single` by default. */
    mode?: CalendarMode;
    /** The first day of the range, as `YYYY-MM-DD`. */
    startDate?: string;
    /** The last day of the range, as `YYYY-MM-DD`. */
    endDate?: string;
    /**
     * The view shown, `days` by default. The header label, Backspace, a zoom (a pinch, a turn of
     * the wheel with Ctrl, or Ctrl+Plus and Ctrl+Minus), a click on a month and a click on a year
     * switch to another view, which stays until `view` changes.
     */
    view?: CalendarView;
    /**
     * Receives the view that the header label, Backspace, a zoom or a click on a month or a year
     * switched to.
     */
    onViewChanged?(view: CalendarView): void;
    /** Whether the calendar has its header, with the arrows and the label. On by default. */
    hasHeader?: boolean;
    /** Whether the days view has a column of week numbers. On by default. */
    hasWeekNumbers?: boolean;
    /** Adds columns beside the days to pick a time: the hours, the minutes, and AM or PM. */
    hasTime?: boolean;
    /** The time picked in the columns in the `single` mode, as `HH:mm`. Midnight by default. */
    time?: string;
    /** The time of the start of the range, which the `rangeStart` mode picks, as `HH:mm`. */
    startTime?: string;
    /** The time of the end of the range, which the `rangeEnd` mode picks, as `HH:mm`. */
    endTime?: string;
    /**
     * Receives the time that a column moved to, as `HH:mm`. The columns show it until the time
     * of the mode changes. In a range mode, the columns do not pick a time that puts the start
     * after the end, and a click on the day of the other end moves such a time to the time of
     * that end.
     */
    onTimeChanged?(time: string): void;
    /**
     * Whether the hours run from 00 to 23, without AM and PM. By default, the clock of the
     * formatting locale.
     */
    is24HourClock?: boolean;
    /**
     * Whether a turn of the wheel moves the days view to the month before or after, the months
     * view to the year before or after, and a time column to another value. Off by default, so
     * that the wheel scrolls the page that the calendar is on. The years view scrolls under the
     * wheel either way.
     */
    enableScrollWheel?: boolean;
    /**
     * The columns and the rows of years that the years view shows at once, 3 by 3 by default.
     * Each is odd and at least 3, so that the year the view opens on is in the middle: an even
     * number counts as the next odd one, so 6 by 4 shows 7 by 5.
     */
    yearsGridSize?: GridSize;
}

/**
 * The calendar of the launcher with its header and styles, taking dates as strings, for scripts
 * (`trilium:preact`).
 */
export function MonthCalendar({
    month, activeDate, onDateClicked, onMonthChanged, markDayNotes, mode, startDate, endDate,
    view, onViewChanged, hasHeader = true, hasWeekNumbers = true, hasTime, time, startTime,
    endTime, onTimeChanged, is24HourClock, enableScrollWheel, yearsGridSize
}: MonthCalendarProps) {
    const givenMonth = useMemo(
        () => (parseDay(month) ?? getTodayDay()).startOf("month"), [ month ]);
    /** The month a key or a swipe moved to, which applies while `givenMonth` is still `from`. */
    const [ movedTo, setMovedTo ] = useState<{ from: Dayjs, month: Dayjs }>();
    const shownMonth = movedTo?.from === givenMonth ? movedTo.month : givenMonth;
    // The grid reads `markDayNotes` only when its month changes, so a new value remounts it.
    const gridKey = markDayNotes === false ? "unmarked" : "marked";

    return (
        <div
            className={clsx("calendar-dropdown-widget", "no-link-navigation",
                hasTime && "calendar-has-time")}
        >
            <Calendar
                key={gridKey}
                hasHeader={hasHeader}
                hasWeekNumbers={hasWeekNumbers}
                hasTime={hasTime}
                time={time}
                startTime={startTime}
                endTime={endTime}
                onTimeChanged={onTimeChanged}
                is24HourClock={is24HourClock}
                enableScrollWheel={enableScrollWheel}
                yearsGridSize={yearsGridSize}
                date={shownMonth}
                todaysDate={getTodayDay()}
                activeDate={parseDay(activeDate)}
                weekNotes={[]}
                markDayNotes={markDayNotes}
                mode={mode}
                startDate={parseDay(startDate)}
                endDate={parseDay(endDate)}
                view={view}
                onViewChanged={onViewChanged}
                onDateClicked={(date) => onDateClicked?.(date)}
                onMonthChanged={(newMonth) => {
                    setMovedTo({ from: givenMonth, month: newMonth });
                    onMonthChanged?.(newMonth.format("YYYY-MM"));
                }}
            />
        </div>
    );
}

/** Focuses the tab stop of the view shown in `root`, an element that contains a calendar. */
export function focusShownView(root: HTMLElement | null, options?: FocusOptions) {
    const view = root?.querySelector<HTMLElement>(".calendar-pane:not([inert])") ?? null;
    findTabStop(view)?.focus(options);
}

/** Today on the clock of the user, as a day in UTC mode. */
export function getTodayDay() {
    return dayjs.utc(getToday());
}

/**
 * `given`, or the value that the returned function set since, until `key` changes. `key` is
 * `given` by default; pass another one for a value that is a new object at each render.
 */
export function useShownValue<T>(given: T, key: unknown = given) {
    const [ shown, setShown ] = useState<{ key: unknown; value: T }>();
    const value = shown && Object.is(shown.key, key) ? shown.value : given;
    return [ value, (next: T) => setShown({ key, value: next }) ] as const;
}

/** What limits the days and the times that a calendar can pick. */
export type LimitArgs = Pick<CalendarArgs,
    "mode" | "minDate" | "maxDate" | "startDate" | "endDate" | "startTime" | "endTime">;

/**
 * The values that a click can pick: those within `minDate` and `maxDate`, and in a range mode up
 * to the other end, which takes in its whole day without a time.
 */
export function getValueLimits(args: LimitArgs): DateValueLimits {
    const limits = getDateValueLimits(args.minDate, args.maxDate);
    if (args.mode === "rangeEnd") {
        return narrowLimits(limits, { min: toValue(args.startDate, args.startTime) });
    }
    if (args.mode === "rangeStart") {
        return narrowLimits(limits, { max: toValue(args.endDate, args.endTime) });
    }
    return limits;
}

/** The days of `limits`, for the views and the keys. Limits that leave no value leave no day. */
export function getDateLimits(limits: DateValueLimits): DateLimits {
    const min = dayjs.utc(limits.min.slice(0, 10));
    const max = dayjs.utc(limits.max.slice(0, 10));
    const isEmpty = getTimeLimitsOfDay(limits.min.slice(0, 10), limits) === null;
    return { min, max: isEmpty ? min.subtract(1, "day") : max };
}

/** The times that the columns can pick on `day`, or every time of a day outside the limits. */
function getTimeLimits(limits: DateValueLimits, day: Dayjs | null | undefined): TimeLimits {
    if (!day) return WHOLE_DAY;
    return getTimeLimitsOfDay(day.format("YYYY-MM-DD"), limits) ?? WHOLE_DAY;
}

/** The last day in the grid of `month`, whose weeks start on `firstDayOfWeek` (7 for Sunday). */
function getGridEnd(month: Dayjs, firstDayOfWeek: number) {
    const start = getWeekStartDate(month.startOf("month"), firstDayOfWeek);
    return start.add(WEEKS_IN_GRID * 7 - 1, "day");
}

/**
 * The view shown: `view`, or the view that the returned function switched to, until `view`
 * changes. Each switch calls `onViewChanged`.
 */
function useShownView(
    view: CalendarView | undefined, onViewChanged?: (view: CalendarView) => void
) {
    const given = view ?? "days";
    const shownRef = useRef({ given, view: given });
    const [ , redraw ] = useState(0);
    if (shownRef.current.given !== given) shownRef.current = { given, view: given };

    function show(next: CalendarView) {
        if (next === shownRef.current.view) return;
        shownRef.current = { ...shownRef.current, view: next };
        redraw((count) => count + 1);
        onViewChanged?.(next);
    }

    return [ shownRef.current.view, show ] as const;
}

/**
 * The time of the time columns, in minutes from midnight: the time picked, or the time that
 * `update()` moved to, until the time picked or `mode` changes. `minutes` is `undefined` for a
 * missing time. Each move calls `onTimeChanged`.
 */
function useShownTime(args: CalendarArgs) {
    const time = getPickedTime(args);
    const { mode, onTimeChanged } = args;
    const given = { time, mode, minutes: time ? parseTime(time) : undefined };
    const shownRef = useRef(given);
    const [ , redraw ] = useState(0);
    if (shownRef.current.time !== time || shownRef.current.mode !== mode) {
        shownRef.current = given;
    }

    function update(minutes: number | undefined) {
        shownRef.current = { ...shownRef.current, minutes };
        redraw((count) => count + 1);
        onTimeChanged?.(minutes === undefined ? undefined : formatTime(minutes));
    }

    return { minutes: shownRef.current.minutes, update };
}

/**
 * The month the days view shows, which stays put while another view is shown, and a key for the
 * days view. The key changes when the days view comes back on another month, so that month shows
 * up at once instead of sliding in.
 */
function useDaysMonth(view: CalendarView, month: Dayjs) {
    const isShown = view === "days";
    const daysRef = useRef({ month, key: 0, isShown });
    const days = daysRef.current;
    if (isShown && !days.month.isSame(month, "month")) {
        daysRef.current = { month, key: days.isShown ? days.key : days.key + 1, isShown };
    } else if (days.isShown !== isShown) {
        daysRef.current = { ...days, isShown };
    }
    return daysRef.current;
}

/**
 * Focuses the tab stop of the view shown when the view changes, if the focus was in the view left
 * or the returned function asked for it.
 */
function useViewFocus(
    view: CalendarView, viewRefs: Record<CalendarView, RefObject<HTMLElement | null>>
) {
    const lastViewRef = useRef(view);
    const isRequestedRef = useRef(false);

    useLayoutEffect(() => {
        const lastView = lastViewRef.current;
        const isRequested = isRequestedRef.current;
        lastViewRef.current = view;
        isRequestedRef.current = false;
        if (lastView === view) return;

        const focused = document.activeElement;
        const wasInLastView = !!focused && !!viewRefs[lastView].current?.contains(focused);
        if (isRequested || wasInLastView) findTabStop(viewRefs[view].current)?.focus();
    }, [ view ]);

    return () => {
        isRequestedRef.current = true;
    };
}

/**
 * Focuses the part shown with `focus` when `part` changes, if the focus was in the part left,
 * which is `inert` from then on.
 */
function usePartFocus(
    part: CalendarPart | undefined, partRefs: Record<CalendarPart, RefObject<HTMLElement | null>>,
    focus: (part: CalendarPart) => void
) {
    const lastPartRef = useRef(part);

    useLayoutEffect(() => {
        const lastPart = lastPartRef.current;
        lastPartRef.current = part;
        if (!part || !lastPart || lastPart === part) return;
        if (partRefs[lastPart].current?.contains(document.activeElement)) focus(part);
    }, [ part ]);
}

/**
 * The listeners of the header and of the views that call `onPeriodContextMenu` for the period under
 * a right-click or a press that is held, or `undefined` without it. A press on anything else, such
 * as an arrow of the header, keeps its click however long it is.
 */
function usePeriodContextMenu(
    onPeriodContextMenu: CalendarArgs["onPeriodContextMenu"],
    getPeriod: (target: EventTarget | null) => CalendarPeriod | null
) {
    const hold = useHoldContextMenu((e) => {
        const period = getPeriod(e.target);
        if (period) onPeriodContextMenu?.(period, e);
    });
    if (!onPeriodContextMenu) return undefined;

    return {
        ...hold,
        onPointerDown(e: PointerEvent) {
            if (getPeriod(e.target)) hold.onPointerDown(e);
        },
        onContextMenu(e: MouseEvent) {
            const period = getPeriod(e.target);
            if (!period || (period.notePath && isCtrlKey(e))) return;
            // A listener of the document opens the menu of links for a day note.
            e.preventDefault();
            e.stopPropagation();
            hold.onContextMenu(e);
        }
    };
}

/** The period of the cell that contains `target`, or `null` for a disabled cell and for none. */
function getCellPeriod(target: EventTarget | null): CalendarPeriod | null {
    const cell = target instanceof Element
        ? target.closest<HTMLElement>(".calendar-date:not(.calendar-date-disabled)")
        : null;
    const { calendarDate, calendarMonth, calendarYear, href } = cell?.dataset ?? {};
    if (calendarDate) {
        return { unit: "day", value: calendarDate, ...(href ? { notePath: href.slice(1) } : {}) };
    }
    if (calendarMonth) return { unit: "month", value: calendarMonth };
    if (calendarYear) return { unit: "year", value: calendarYear };
    return null;
}

/** The period that the header label names in `view`. */
function getLabelPeriod(view: CalendarView, month: Dayjs): CalendarPeriod | null {
    switch (view) {
        case "days":
            return { unit: "month", value: month.format("YYYY-MM"), isHeaderLabel: true };
        case "months":
            return { unit: "year", value: String(month.year()), isHeaderLabel: true };
        case "years":
            return null;
    }
}

/**
 * Fits the time columns in `rowRef` to the height of the calendar beside them through their font
 * size: the sizes of a column are in `em`, so all of it scales. It fits them again when the
 * calendar changes size, as when a font loads or the theme changes.
 */
function useFitTimeColumns(rowRef: RefObject<HTMLElement | null>, isBeside: boolean) {
    useLayoutEffect(() => {
        const datePart = rowRef.current?.querySelector<HTMLElement>(".calendar-date-part");
        const time = rowRef.current?.querySelector<HTMLElement>(".calendar-time");
        if (!datePart || !time) return;

        const fit = () => {
            const height = datePart.getBoundingClientRect().height;
            const timeHeight = time.getBoundingClientRect().height;
            if (!height || !timeHeight) return;
            const fontSize = parseFloat(getComputedStyle(time).fontSize);
            time.style.fontSize = `${fontSize * height / timeHeight}px`;
        };
        fit();
        // The calendar alone, as each fit changes the size of the columns.
        const observer = new ResizeObserver(fit);
        observer.observe(datePart);
        return () => observer.disconnect();
    }, [ isBeside ]);
}

interface CalendarHeaderProps {
    view: CalendarView;
    month: Dayjs;
    headerRef: RefObject<HTMLDivElement | null>;
    labelRef: RefObject<HTMLButtonElement | null>;
    onLabelClicked(): void;
    /** Moves to the period before or after. */
    onStep(direction: 1 | -1): void;
    /** Whether the limits allow the period before. */
    canStepBack: boolean;
    /** Whether the limits allow the period after. */
    canStepOn: boolean;
    periodMenuProps: ReturnType<typeof usePeriodContextMenu>;
}

/**
 * The label of the view, between arrows to the month, the year or the page of years before and
 * after. A click on the label switches from the days to the months, and from the months to the
 * years. The tooltips name the keys that do the same: Backspace, Page Up and Page Down. The label
 * is a polite live region, so that a screen reader reads the new month.
 */
function CalendarHeader({
    view, month, headerRef, labelRef, onLabelClicked, onStep, canStepBack, canStepOn,
    periodMenuProps
}: CalendarHeaderProps) {
    const [ previousTitle, nextTitle ] = ARROW_TITLES[view];
    const labelTitle = getLabelTitle(view);
    useStaticTooltip(labelRef, useMemo<Partial<Tooltip.Options>>(() => ({
        title: labelTitle,
        placement: "bottom",
        fallbackPlacements: [ "bottom" ],
        trigger: isMobile() ? "focus" : "hover focus",
        animation: false
    }), [ labelTitle ]));

    return (
        <div ref={headerRef} className="calendar-header" {...periodMenuProps}>
            <HeaderArrow
                icon="bx bx-chevron-left" text={previousTitle} shortcut="PageUp"
                isDisabled={!canStepBack} onClick={() => onStep(-1)}
            />
            <Button
                buttonRef={labelRef} className="calendar-header-label" kind="lowProfile"
                text={<span aria-live="polite">{getHeaderLabel(view, month)}</span>}
                disabled={view === "years"}
                onClick={(e) => {
                    e.stopPropagation();
                    onLabelClicked();
                }}
            />
            <HeaderArrow
                icon="bx bx-chevron-right" text={nextTitle} shortcut="PageDown"
                isDisabled={!canStepOn} onClick={() => onStep(1)}
            />
        </div>
    );
}

interface HeaderArrowProps {
    icon: string;
    text: string;
    /** The key that does the same, named in the tooltip. */
    shortcut: string;
    isDisabled: boolean;
    onClick(): void;
}

function HeaderArrow({ icon, text, shortcut, isDisabled, onClick }: HeaderArrowProps) {
    return (
        <ActionButton
            icon={icon} text={text} shortcut={shortcut} className="calendar-btn tn-tool-button"
            noIconActionClass disabled={isDisabled}
            onClick={(e) => {
                e.stopPropagation();
                onClick();
            }}
        />
    );
}

function getHeaderLabel(view: CalendarView, month: Dayjs) {
    switch (view) {
        case "days": return `${MONTHS[month.month()]} ${month.year()}`;
        case "months": return String(month.year());
        case "years": return t("calendar.select_year");
    }
}

/** The tooltip of the header label: the view it opens, and Backspace, which opens it too. */
function getLabelTitle(view: CalendarView) {
    if (view === "years") return "";
    const title = view === "days" ? t("calendar.select_month") : t("calendar.select_year");
    return `${title} (${joinShortcut(formatShortcut("Backspace"))})`;
}

/**
 * The weekday header above the weeks of the month of `date`. A key, a swipe, a turn of the wheel
 * with `enableScrollWheel` or a new `date` slides the weeks of another month in, within the
 * months that have a day within the limits.
 */
function CalendarDays(args: DaysArgs) {
    const [ rawFirstDayOfWeek ] = useTriliumOptionInt("firstDayOfWeek");
    const [ firstWeekOfYear ] = useTriliumOptionInt("firstWeekOfYear");
    const [ minDaysInFirstWeek ] = useTriliumOptionInt("minDaysInFirstWeek");
    const firstDayOfWeekISO = (rawFirstDayOfWeek === 0 ? 7 : rawFirstDayOfWeek);

    const weekSettings = {
        firstDayOfWeek: firstDayOfWeekISO,
        firstWeekOfYear: firstWeekOfYear ?? 0,
        minDaysInFirstWeek: minDaysInFirstWeek ?? 4
    };

    const month = args.date.startOf("month");
    const monthIndex = getMonthIndex(month);
    const bodyRef = useRef<HTMLDivElement>(null);
    const { focusDate, onFocus, stepMonth } =
        useKeyboardNavigation(args, firstDayOfWeekISO, bodyRef);
    const onWheel = useWheelSteps(stepMonth);
    const wheelHandler = args.enableScrollWheel ? onWheel : undefined;
    const { onMonthChanged, limits } = args;
    const getMonthAt = (index: number) => month.add(index - monthIndex, "month");

    return (
        <>
            <CalendarWeekHeader
                rawFirstDayOfWeek={rawFirstDayOfWeek}
                hasWeekNumbers={args.hasWeekNumbers !== false}
                onWheel={wheelHandler}
            />
            <div
                ref={bodyRef} className="calendar-body" data-calendar-area="month"
                data-menu-keys="ArrowUp ArrowDown" onFocus={(e) => onFocus(e.target)}
                onWheel={wheelHandler}
            >
                <SwipePages
                    page={monthIndex}
                    min={limits.min ? getMonthIndex(limits.min) : undefined}
                    max={limits.max ? getMonthIndex(limits.max) : undefined}
                    onSwipe={onMonthChanged && ((index) => onMonthChanged(getMonthAt(index)))}
                >
                    {(index) => (
                        <CalendarMonth
                            {...args} date={getMonthAt(index)} focusDate={focusDate}
                            weekSettings={weekSettings}
                        />
                    )}
                </SwipePages>
            </div>
        </>
    );
}

function CalendarWeekHeader({ rawFirstDayOfWeek, hasWeekNumbers, onWheel }: {
    rawFirstDayOfWeek: number;
    hasWeekNumbers: boolean;
    onWheel?: (e: WheelEvent) => void;
}) {
    let localeDaysOfWeek = [...DAYS_OF_WEEK];
    const shifted = localeDaysOfWeek.splice(0, rawFirstDayOfWeek);
    localeDaysOfWeek = [...localeDaysOfWeek, ...shifted];
    if (hasWeekNumbers) localeDaysOfWeek.unshift("");

    return (
        <div className="calendar-week" onWheel={onWheel}>
            {localeDaysOfWeek.map(dayOfWeek => <span key={dayOfWeek}>{dayOfWeek}</span>)}
        </div>
    )
}

/**
 * The six weeks from the week of `date`, the first day of a month, with the days of the adjacent
 * months in them.
 */
function CalendarMonth({ weekSettings, ...args }: DaysArgs & { weekSettings: WeekSettings }) {
    const { date: month, ...dayArgs } = args;
    const start = getWeekStartDate(month, weekSettings.firstDayOfWeek);
    const isMarking = args.markDayNotes !== false;
    const notesOfMonths = [
        useDayNotes(month.subtract(1, "month"), isMarking && start.isBefore(month, "day")),
        useDayNotes(month, isMarking),
        useDayNotes(month.add(1, "month"), isMarking)
    ];

    const cells: VNode[] = [];
    for (let week = 0; week < WEEKS_IN_GRID; week++) {
        const weekStart = start.add(week * 7, "day");
        if (args.hasWeekNumbers !== false) {
            const { weekYear, weekNumber } = getWeekInfo(weekStart, weekSettings);
            cells.push(
                <CalendarWeek
                    key={`${weekYear}-W${weekNumber}`} date={weekStart} weekNumber={weekNumber}
                    weekYear={weekYear} weekNotes={args.weekNotes}
                    onWeekClicked={args.onWeekClicked}
                />
            );
        }
        for (let day = 0; day < 7; day++) {
            const date = weekStart.add(day, "day");
            const monthOffset = getMonthIndex(date) - getMonthIndex(month);
            cells.push(
                <CalendarDay
                    key={date.toISOString()} {...dayArgs} date={date}
                    dateNotesForMonth={notesOfMonths[monthOffset + 1]}
                    className={clsx(monthOffset < 0 && "calendar-date-prev-month",
                        monthOffset > 0 && "calendar-date-next-month")}
                />
            );
        }
    }

    return <div className="calendar-month">{cells}</div>;
}

/** The day notes of `month` by date, read when the month changes while `isEnabled`. */
function useDayNotes(month: Dayjs, isEnabled: boolean) {
    const monthString = month.format("YYYY-MM");
    const [ notes, setNotes ] = useState<DateNotesForMonth>();

    useEffect(() => {
        if (!isEnabled) return;
        const url = `special-notes/notes-for-month/${monthString}`;
        server.get<DateNotesForMonth>(url).then(setNotes);
    }, [ monthString ]);

    return notes;
}

function CalendarDay({
    date, dateNotesForMonth, className, todaysDate, focusDate, onDateClicked, ...args
}: { date: Dayjs, dateNotesForMonth?: DateNotesForMonth, className?: string } & DaysArgs) {
    const dateString = date.format("YYYY-MM-DD");
    const dateNoteId = dateNotesForMonth?.[dateString];
    const { isActive, isRangeStart, isRangeEnd, isInRange, isDisabled } = getDayState(date, args);
    const isToday = date.isSame(todaysDate, "day");
    return (
        <a
            className={clsx("calendar-date", className,
                dateNoteId && "calendar-date-exists",
                isActive && "calendar-date-active",
                isRangeStart && "calendar-date-range-start",
                isRangeEnd && "calendar-date-range-end",
                isInRange && "calendar-date-in-range",
                isDisabled && "calendar-date-disabled",
                isToday && "calendar-date-today"
            )}
            role="button"
            aria-label={formatDayName(dateString)}
            aria-pressed={isActive}
            aria-current={isToday ? "date" : undefined}
            aria-disabled={isDisabled || undefined}
            data-calendar-date={dateString}
            data-href={dateNoteId && !isDisabled ? `#root/${dateNoteId}` : undefined}
            tabIndex={isSameDay(date, focusDate) ? 0 : -1}
            onClick={(e) => {
                if (!isDisabled) onDateClicked(dateString, e);
            }}
        >
            <span>
                {date.date()}
            </span>
        </a>
    );
}

type ActiveDateArgs = Pick<CalendarArgs, "mode" | "activeDate" | "startDate" | "endDate">;

/** How `date` is marked. The limits disable days in every mode, and every mode marks a range. */
function getDayState(date: Dayjs, args: ActiveDateArgs & Pick<DaysArgs, "limits">) {
    const { startDate, endDate } = args;
    return {
        isActive: isSameDay(date, getActiveDate(args)),
        isRangeStart: isSameDay(date, startDate),
        isRangeEnd: isSameDay(date, endDate),
        isInRange: !!startDate && !!endDate
            && date.isAfter(startDate, "day") && date.isBefore(endDate, "day"),
        isDisabled: isOutsideLimits(date, "day", args.limits)
    };
}

function isSameDay(date: Dayjs, other: Dayjs | null | undefined) {
    return !!other && date.isSame(other, "day");
}

/** A day the focus moves to, and the first day of the month whose grid shows it. */
interface KeyTarget {
    date: Dayjs;
    month: Dayjs;
}

/**
 * Moves the focus over the days in `bodyRef` with the arrow keys, Page Up, Page Down, Home and
 * End, and clicks the focused day on Enter or Space, unless the parent sets `focusDate`. Returns
 * the day that has the focus, and `stepMonth()` for the wheel.
 */
function useKeyboardNavigation(
    args: DaysArgs, firstDayOfWeek: number, bodyRef: RefObject<HTMLDivElement | null>
) {
    const month = args.date.startOf("month");
    /** The day a key or a click last moved the focus to. */
    const [ lastFocusDate, setLastFocusDate ] = useState<Dayjs>();
    /** Counts the keys that moved the focus, so each one focuses its day once it is rendered. */
    const [ focusRequest, setFocusRequest ] = useState(0);
    const isFocusable = (date: Dayjs | undefined): date is Dayjs => !!date
        && isInGrid(date, month, firstDayOfWeek) && !getDayState(date, args).isDisabled;
    const focusDate = args.focusDate
        ?? (isFocusable(lastFocusDate) ? lastFocusDate : getDefaultFocusDate(month, args));

    useLayoutEffect(() => {
        if (focusRequest) findDay(bodyRef.current, focusDate)?.focus();
    }, [ focusRequest ]);

    useCapturedKeys((e) => {
        const day = getDayElement(e.target, bodyRef.current);
        if (!day || args.focusDate || isModified(e)) return;
        if (e.key === "Enter" || e.key === " ") {
            day.click();
        } else {
            const from = dayjs.utc(day.dataset.calendarDate);
            const target = getKeyTarget(e.key, from, month, firstDayOfWeek);
            if (!target) return;
            if (!getDayState(target.date, args).isDisabled) moveFocus(target);
        }
        e.preventDefault();
        e.stopPropagation();
    });

    function moveFocus(target: KeyTarget) {
        if (!target.month.isSame(month, "month")) {
            if (!args.onMonthChanged) return;
            args.onMonthChanged(target.month);
        }
        setLastFocusDate(target.date);
        setFocusRequest((request) => request + 1);
    }

    /** Moves the grid's tab stop to a day that a click focused. */
    function onFocus(target: EventTarget | null) {
        const date = getDayElement(target, bodyRef.current)?.dataset.calendarDate;
        if (!date || args.focusDate) return;
        const focusedDay = dayjs.utc(date);
        setLastFocusDate((current) => current?.isSame(focusedDay, "day") ? current : focusedDay);
    }

    /**
     * Moves to the month before or after, if it has a day within the limits. The focus on a day of
     * the grid moves to the same day of that month, as on Page Up and Page Down, or to the month's
     * tab stop when that day is disabled.
     */
    function stepMonth(direction: 1 | -1) {
        if (isOutsideLimits(month.add(direction, "month"), "month", args.limits)) return;
        const day = getDayElement(document.activeElement, bodyRef.current);
        if (!day) {
            args.onMonthChanged?.(month.add(direction, "month"));
            return;
        }
        const key = direction < 0 ? "PageUp" : "PageDown";
        const from = dayjs.utc(day.dataset.calendarDate);
        const target = getKeyTarget(key, from, month, firstDayOfWeek);
        if (target) moveFocus(target);
    }

    return { focusDate, onFocus, stepMonth };
}

/** Where `key` moves the focus from `from` in the grid of `month`; `undefined` for other keys. */
function getKeyTarget(
    key: string, from: Dayjs, month: Dayjs, firstDayOfWeek: number
): KeyTarget | undefined {
    // The month stays unless the day is past the edge of the grid.
    const step = (date: Dayjs) => ({
        date, month: isInGrid(date, month, firstDayOfWeek) ? month : date.startOf("month")
    });
    // The same day of the month, or the last day of a shorter month.
    const sameDayIn = (other: Dayjs) => ({
        date: other.date(Math.min(from.date(), other.daysInMonth())), month: other
    });
    const rtl = isRightToLeft();
    switch (key) {
        case "ArrowLeft": return step(from.add(rtl ? 1 : -1, "day"));
        case "ArrowRight": return step(from.add(rtl ? -1 : 1, "day"));
        case "ArrowUp": return step(from.subtract(7, "day"));
        case "ArrowDown": return step(from.add(7, "day"));
        case "PageUp": return sameDayIn(month.subtract(1, "month"));
        case "PageDown": return sameDayIn(month.add(1, "month"));
        case "Home": return { date: month, month };
        case "End": return { date: month.date(month.daysInMonth()), month };
        default: return undefined;
    }
}

/**
 * Whether the grid of `month`, its six weeks starting on `firstDayOfWeek` (7 for Sunday), shows
 * `date`.
 */
export function isInGrid(date: Dayjs, month: Dayjs, firstDayOfWeek: number) {
    const start = getWeekStartDate(month, firstDayOfWeek);
    const end = getGridEnd(month, firstDayOfWeek);
    return !date.isBefore(start, "day") && !date.isAfter(end, "day");
}

/**
 * The day that has the focus in the grid of `month` until a key or a click moves it: the active
 * day, or else the first day of the month that is not disabled.
 */
function getDefaultFocusDate(month: Dayjs, args: DaysArgs) {
    const isEnabledInMonth = (date: Dayjs) =>
        date.isSame(month, "month") && !getDayState(date, args).isDisabled;
    const activeDate = getActiveDate(args);
    if (activeDate && isEnabledInMonth(activeDate)) return activeDate;
    for (let date = month; date.isSame(month, "month"); date = date.add(1, "day")) {
        if (isEnabledInMonth(date)) return date;
    }
    return undefined;
}

/** The day marked as picked: the active day, or in a range mode the end that a click picks. */
function getActiveDate({ mode, activeDate, startDate, endDate }: ActiveDateArgs) {
    if (mode === "rangeStart") return startDate;
    if (mode === "rangeEnd") return endDate;
    return activeDate;
}

/** The time of the time columns: the time of the start or the end in a range mode. */
function getPickedTime({ mode, time, startTime, endTime }: CalendarArgs) {
    if (mode === "rangeStart") return startTime;
    if (mode === "rangeEnd") return endTime;
    return time;
}

/** The value of `day` with `time`, or of the day alone when `time` is missing or not valid. */
function toValue(day: Dayjs | null | undefined, time: string | undefined) {
    if (!day) return undefined;
    const date = day.format("YYYY-MM-DD");
    return time && isTimeValue(time) ? `${date}T${time}` : date;
}

/** Whether `target` is a node inside `root`. */
function isInside(root: HTMLElement | null, target: EventTarget | null) {
    return target instanceof Node && !!root?.contains(target);
}

/** `target` if it is a day of the grid in `body`. */
function getDayElement(target: EventTarget | null, body: HTMLElement | null) {
    if (!(target instanceof HTMLElement) || !target.dataset.calendarDate) return null;
    return body?.contains(target) ? target : null;
}

/** The day of `date` in `root` that can take the focus, which a month sliding out cannot. */
export function findDay(root: HTMLElement | null, date: Dayjs | undefined) {
    if (!date) return null;
    return findCell(root, `[data-calendar-date="${date.format("YYYY-MM-DD")}"]`);
}

/** The cell of `view` that takes the focus when the grid is tabbed into. */
function findTabStop(view: HTMLElement | null) {
    return findCell(view, "[tabindex='0']");
}

/** The number of months from year 0 to the month of `date`, which puts the months in order. */
function getMonthIndex(date: Dayjs) {
    return date.year() * 12 + date.month();
}

function CalendarWeek({ date, weekNumber, weekYear, weekNotes, onWeekClicked }: { weekNumber: number, weekYear: number, weekNotes: string[] } & Pick<CalendarArgs, "date" | "onWeekClicked">) {
    const weekString = `${weekYear}-W${String(weekNumber).padStart(2, '0')}`;

    if (onWeekClicked) {
        return (
            <a
                className={clsx("calendar-week-number", "calendar-date",
                    weekNotes.includes(weekString) && "calendar-date-exists")}
                data-calendar-week-number={weekNumber}
                data-date={date.format("YYYY-MM-DD")}
                onClick={(e) => onWeekClicked(weekString, e)}
            >{weekNumber}</a>
        )
    }

    return (
        <span
            className="calendar-week-number calendar-week-number-disabled"
            data-calendar-week-number={weekNumber}
        >{weekNumber}</span>);
}

/** `value` as a day in UTC mode, or `null` when it is missing or not a valid date. */
function parseDay(value: string | undefined) {
    const date = value ? dayjs.utc(value) : null;
    return date?.isValid() ? date : null;
}
