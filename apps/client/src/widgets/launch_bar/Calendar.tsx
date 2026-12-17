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
import { isMobile } from "../../services/utils";
import ActionButton from "../react/ActionButton";
import Button from "../react/Button";
import { useTriliumOptionInt } from "../react/hooks/options";
import { useStaticTooltip } from "../react/hooks/tooltip";
import { isRightToLeft } from "../react/menu_context";
import SwipePages from "../react/SwipePages";
import { useViewZoom } from "../react/view_zoom";
import { useWheelSteps } from "../react/zoom_pan";
import CalendarTime, {
    clampTime, formatTime, parseTime, type TimeLimits, WHOLE_DAY
} from "./CalendarTime";
import {
    type DateLimits, findCell, type GridSize, isModified, isOutsideLimits, MonthsView,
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

/** The level of each view. A view has a cell for each period that a lower view shows. */
const VIEW_LEVELS: Record<CalendarView, number> = { days: 0, months: 1, years: 2 };

/** The tooltips of the arrows in the header, before and after, in each view. */
const ARROW_TITLES: Record<CalendarView, [ string, string ]> = {
    days: [ t("calendar.month_previous"), t("calendar.month_next") ],
    months: [ t("calendar.year_previous"), t("calendar.year_next") ],
    years: [ t("calendar.years_previous"), t("calendar.years_next") ]
};

/** The weeks in the grid of every month, so the grid keeps its height from month to month. */
const WEEKS_IN_GRID = 6;

export interface CalendarArgs {
    /** A day of the month shown. The months view shows its year, and the years view opens on it. */
    date: Dayjs;
    todaysDate: Dayjs;
    /** The day marked as picked in the `single` mode. */
    activeDate: Dayjs | null;
    onDateClicked(date: string, e: TargetedMouseEvent<HTMLAnchorElement>): void;
    onWeekClicked?: (week: string, e: TargetedMouseEvent<HTMLAnchorElement>) => void;
    weekNotes: string[];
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
     * year is picked. Without it, the calendar stays on its month.
     */
    onMonthChanged?(month: Dayjs): void;
    /** Focuses the grid once it is mounted. */
    autoFocus?: boolean;
    /** `single` by default. */
    mode?: CalendarMode;
    /**
     * The first day of the range. The `rangeEnd` mode disables the days, the months and the years
     * before it.
     */
    startDate?: Dayjs | null;
    /**
     * The last day of the range. The `rangeStart` mode disables the days, the months and the years
     * after it.
     */
    endDate?: Dayjs | null;
    /**
     * The view shown, `days` by default. The header label, Backspace and a click on a month or a
     * year switch to another view, which stays until `view` changes.
     */
    view?: CalendarView;
    /**
     * Receives the view that the header label, Backspace or a click on a month or a year switched
     * to.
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
    /** The time picked in the columns in the `single` mode, as `HH:mm`. Midnight by default. */
    time?: string;
    /** The time of the start of the range, which the `rangeStart` mode picks, as `HH:mm`. */
    startTime?: string;
    /** The time of the end of the range, which the `rangeEnd` mode picks, as `HH:mm`. */
    endTime?: string;
    /**
     * Receives the time that a column moved to, as `HH:mm`. In a range mode, the columns do not
     * pick a time that puts the start after the end, and a click on the day of the other end
     * moves such a time to the time of that end.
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
 * A calendar with three views: the days of a month, the months of its year, and the years. Every
 * view fills the area of the days, so the calendar keeps its size. A switch to a higher view zooms
 * the view left into its cell of the new one, and a switch to a lower view zooms out of that cell.
 * Backspace switches to the higher view, and in the header, Page Up and Page Down move to the
 * period before and after. The focus in a view starts on its active cell, or else on its first
 * cell that is not disabled. With `hasTime`, columns to pick a time are shown beside the views.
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
    const { from } = useViewZoom(view, {
        levels: VIEW_LEVELS,
        areaRef,
        getView: (shown) => viewRefs[shown].current,
        getCell: (upper) => (upper === "months"
            ? findCell(monthsRef.current, `[data-calendar-month="${month.format("YYYY-MM")}"]`)
            : findCell(yearsRef.current, `[data-calendar-year="${month.year()}"]`))
    });
    const requestFocus = useViewFocus(view, viewRefs);
    const isShown = (shown: CalendarView) => shown === view || shown === from;
    const activeDate = getActiveDate(args);
    const limits = getDateLimits(args);
    const [ time, setTime ] = useShownTime(getPickedTime(args), args.mode, args.onTimeChanged);

    useEffect(() => {
        if (args.autoFocus) findTabStop(viewRefs[view].current)?.focus();
    }, []);

    // Each view handles Page Up and Page Down on its own cells.
    useCapturedKeys((e) => {
        const isInHeader = isInside(headerRef.current, e.target);
        if (isModified(e) || (!isInHeader && !isInside(areaRef.current, e.target))) return;
        if (e.key === "Backspace" && view !== "years") {
            showUpperView();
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
        // On the day of the other end of a range, the time moves into the range.
        const limitedTime = clampTime(time, getTimeLimits(args, dayjs(date)));
        if (limitedTime !== time) setTime(limitedTime);
    }

    function pickMonth(picked: Dayjs) {
        requestFocus();
        args.onMonthChanged?.(picked);
        showView("days");
    }

    function pickYear(year: number) {
        requestFocus();
        args.onMonthChanged?.(month.year(year));
        showView("months");
    }

    /** Switches from the days to the months, and from the months to the years. */
    function showUpperView() {
        const focused = document.activeElement;
        // The label does nothing in the years view, so the focus moves on to the years.
        const isLabelFocused = view === "months" && focused === labelRef.current;
        // Without motion, the view left unmounts at once, so `useViewFocus()` misses the focus.
        if (isLabelFocused || isInside(viewRefs[view].current, focused)) requestFocus();
        showView(view === "days" ? "months" : "years");
    }

    /** Moves to the month, the year or the page of years before or after. */
    function stepPeriod(direction: 1 | -1) {
        if (view === "years") scrollYearsPage(yearsRef.current, direction);
        else args.onMonthChanged?.(month.add(direction, view === "days" ? "month" : "year"));
    }

    const dateViews = (
        <>
            {args.hasHeader && (
                <CalendarHeader
                    view={view} month={month} headerRef={headerRef} labelRef={labelRef}
                    onLabelClicked={showUpperView} onStep={stepPeriod}
                />
            )}
            <div ref={areaRef} className={clsx("calendar-views", from && "calendar-views-zooming")}>
                <div
                    ref={daysRef} inert={view !== "days"}
                    className={clsx("calendar-pane", "calendar-days-view",
                        args.hasWeekNumbers === false && "calendar-without-week-numbers",
                        !isShown("days") && "calendar-view-hidden")}
                >
                    <CalendarDays
                        key={days.key} {...args} date={days.month} onDateClicked={onDateClicked}
                    />
                </div>
                {isShown("months") && (
                    <MonthsView
                        viewRef={monthsRef} isInert={view !== "months"} month={month}
                        todaysDate={args.todaysDate} limits={limits} activeDate={activeDate}
                        onMonthChanged={args.onMonthChanged} onMonthPicked={pickMonth}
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

    return (
        <div className="calendar-with-time">
            <div className="calendar-date-part">{dateViews}</div>
            <CalendarTime
                time={time} onChange={setTime} limits={getTimeLimits(args, activeDate)}
                is24HourClock={args.is24HourClock} enableScrollWheel={args.enableScrollWheel}
            />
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
     * the years view moved to, as `YYYY-MM`. The calendar shows it until `month` changes.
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
     * The view shown, `days` by default. The header label, Backspace, a click on a month and a
     * click on a year switch to another view, which stays until `view` changes.
     */
    view?: CalendarView;
    /**
     * Receives the view that the header label, Backspace or a click on a month or a year switched
     * to.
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
    const givenMonth = useMemo(() => {
        const date = dayjs(month);
        return (date.isValid() ? date : dayjs()).startOf("month");
    }, [ month ]);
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
                todaysDate={dayjs()}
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
 * The time of the time columns, in minutes from midnight: `time`, or the time that the returned
 * function moved to, until `time` or `mode` changes. Each move calls `onTimeChanged`.
 */
function useShownTime(
    time: string | undefined, mode: CalendarMode | undefined,
    onTimeChanged?: (time: string) => void
) {
    const shownRef = useRef({ time, mode, minutes: parseTime(time) });
    const [ , redraw ] = useState(0);
    if (shownRef.current.time !== time || shownRef.current.mode !== mode) {
        shownRef.current = { time, mode, minutes: parseTime(time) };
    }

    function update(minutes: number) {
        shownRef.current = { ...shownRef.current, minutes };
        redraw((count) => count + 1);
        onTimeChanged?.(formatTime(minutes));
    }

    return [ shownRef.current.minutes, update ] as const;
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

interface CalendarHeaderProps {
    view: CalendarView;
    month: Dayjs;
    headerRef: RefObject<HTMLDivElement | null>;
    labelRef: RefObject<HTMLButtonElement | null>;
    onLabelClicked(): void;
    /** Moves to the period before or after. */
    onStep(direction: 1 | -1): void;
}

/**
 * The label of the view, between arrows to the month, the year or the page of years before and
 * after. A click on the label switches from the days to the months, and from the months to the
 * years. The tooltips name the keys that do the same: Backspace, Page Up and Page Down.
 */
function CalendarHeader({
    view, month, headerRef, labelRef, onLabelClicked, onStep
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
        <div ref={headerRef} className="calendar-header">
            <HeaderArrow
                icon="bx bx-chevron-left" text={previousTitle} shortcut="PageUp"
                onClick={() => onStep(-1)}
            />
            <Button
                buttonRef={labelRef} className="calendar-header-label" kind="lowProfile"
                text={getHeaderLabel(view, month)} disabled={view === "years"}
                onClick={(e) => {
                    e.stopPropagation();
                    onLabelClicked();
                }}
            />
            <HeaderArrow
                icon="bx bx-chevron-right" text={nextTitle} shortcut="PageDown"
                onClick={() => onStep(1)}
            />
        </div>
    );
}

interface HeaderArrowProps {
    icon: string;
    text: string;
    /** The key that does the same, named in the tooltip. */
    shortcut: string;
    onClick(): void;
}

function HeaderArrow({ icon, text, shortcut, onClick }: HeaderArrowProps) {
    return (
        <ActionButton
            icon={icon} text={text} shortcut={shortcut} className="calendar-btn tn-tool-button"
            noIconActionClass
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
 * with `enableScrollWheel` or a new `date` slides the weeks of another month in.
 */
function CalendarDays(args: CalendarArgs) {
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
    const { onMonthChanged } = args;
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
function CalendarMonth({ weekSettings, ...args }: CalendarArgs & { weekSettings: WeekSettings }) {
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
}: { date: Dayjs, dateNotesForMonth?: DateNotesForMonth, className?: string } & CalendarArgs) {
    const dateString = date.local().format('YYYY-MM-DD');
    const dateNoteId = dateNotesForMonth?.[dateString];
    const { isActive, isRangeStart, isRangeEnd, isInRange, isDisabled } = getDayState(date, args);
    return (
        <a
            className={clsx("calendar-date", className,
                dateNoteId && "calendar-date-exists",
                isActive && "calendar-date-active",
                isRangeStart && "calendar-date-range-start",
                isRangeEnd && "calendar-date-range-end",
                isInRange && "calendar-date-in-range",
                isDisabled && "calendar-date-disabled",
                date.isSame(todaysDate, "day") && "calendar-date-today"
            )}
            aria-disabled={isDisabled || undefined}
            data-calendar-date={date.local().format("YYYY-MM-DD")}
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

type DayStateArgs = Pick<CalendarArgs, "mode" | "activeDate" | "startDate" | "endDate">;

/** How `date` is marked. Only the range modes mark a range and disable days. */
function getDayState(date: Dayjs, args: DayStateArgs) {
    const { mode, activeDate, startDate, endDate } = args;
    if (mode === "rangeStart" || mode === "rangeEnd") {
        const isPickingStart = mode === "rangeStart";
        return {
            isActive: isSameDay(date, isPickingStart ? startDate : endDate),
            isRangeStart: isSameDay(date, startDate),
            isRangeEnd: isSameDay(date, endDate),
            isInRange: !!startDate && !!endDate
                && date.isAfter(startDate, "day") && date.isBefore(endDate, "day"),
            isDisabled: isOutsideLimits(date, "day", getDateLimits(args))
        };
    }

    return {
        isActive: isSameDay(date, activeDate),
        isRangeStart: false,
        isRangeEnd: false,
        isInRange: false,
        isDisabled: false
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
    args: CalendarArgs, firstDayOfWeek: number, bodyRef: RefObject<HTMLDivElement | null>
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
            const from = dayjs(day.dataset.calendarDate);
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
        setLastFocusDate((current) => current?.isSame(date, "day") ? current : dayjs(date));
    }

    /**
     * Moves to the month before or after. The focus on a day of the grid moves to the same day of
     * that month, as on Page Up and Page Down, or to the month's tab stop when that day is
     * disabled.
     */
    function stepMonth(direction: 1 | -1) {
        const day = getDayElement(document.activeElement, bodyRef.current);
        if (!day) {
            args.onMonthChanged?.(month.add(direction, "month"));
            return;
        }
        const key = direction < 0 ? "PageUp" : "PageDown";
        const target = getKeyTarget(key, dayjs(day.dataset.calendarDate), month, firstDayOfWeek);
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
function getDefaultFocusDate(month: Dayjs, args: CalendarArgs) {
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
function getActiveDate({ mode, activeDate, startDate, endDate }: DayStateArgs) {
    if (mode === "rangeStart") return startDate;
    if (mode === "rangeEnd") return endDate;
    return activeDate;
}

/** The days a click can pick: in a range mode, the days up to the other end of the range. */
function getDateLimits({ mode, startDate, endDate }: DayStateArgs): DateLimits {
    return {
        min: mode === "rangeEnd" ? startDate : null,
        max: mode === "rangeStart" ? endDate : null
    };
}

/** The time of the time columns: the time of the start or the end in a range mode. */
function getPickedTime({ mode, time, startTime, endTime }: CalendarArgs) {
    if (mode === "rangeStart") return startTime;
    if (mode === "rangeEnd") return endTime;
    return time;
}

/**
 * The times that the columns can pick on `day`, a day of the end that a range mode picks. On the
 * day of the other end, the times stop at the time of that end.
 */
function getTimeLimits(args: CalendarArgs, day: Dayjs | null | undefined): TimeLimits {
    if (!day) return WHOLE_DAY;
    if (args.mode === "rangeStart" && isSameDay(day, args.endDate)) {
        return { ...WHOLE_DAY, max: parseTime(args.endTime) };
    }
    if (args.mode === "rangeEnd" && isSameDay(day, args.startDate)) {
        return { ...WHOLE_DAY, min: parseTime(args.startTime) };
    }
    return WHOLE_DAY;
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
                data-date={date.local().format("YYYY-MM-DD")}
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

/** `value` as a day, or `null` when it is missing or not a valid date. */
function parseDay(value: string | undefined) {
    const date = value ? dayjs(value) : null;
    return date?.isValid() ? date : null;
}
