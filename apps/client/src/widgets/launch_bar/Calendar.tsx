import "./CalendarWidget.css";

import { type Dayjs, dayjs } from "../../services/dayjs";
import { useTriliumOptionInt } from "../react/hooks/options";
import clsx from "clsx";
import server from "../../services/server";
import { RefObject, TargetedMouseEvent, VNode } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { WeekSettings } from "@triliumnext/commons";
import { getWeekInfo, getWeekStartDate } from "@triliumnext/commons/src/lib/week_utils.js";
import { t } from "../../services/i18n";
import { isRightToLeft } from "../react/menu_context";
import SwipePages from "../react/SwipePages";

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

interface DateRangeInfo {
    weekNumbers: number[];
    weekYears: number[];
    dates: Dayjs[];
}

/** What a click on a day picks: a single day, or the start or the end of a range. */
export type CalendarMode = "single" | "rangeStart" | "rangeEnd";

export interface CalendarArgs {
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
     * Called when a key moves the focus out of the grid, or a swipe moves to another month, with
     * the first day of the new month. Without it, the grid stays on its month.
     */
    onMonthChanged?(month: Dayjs): void;
    /** Focuses the grid once it is mounted. */
    autoFocus?: boolean;
    /** `single` by default. */
    mode?: CalendarMode;
    /** The first day of the range. The `rangeEnd` mode disables the days before it. */
    startDate?: Dayjs | null;
    /** The last day of the range. The `rangeStart` mode disables the days after it. */
    endDate?: Dayjs | null;
}

export default function Calendar(args: CalendarArgs) {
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
    const { focusDate, onFocus } = useKeyboardNavigation(args, firstDayOfWeekISO, bodyRef);
    const { onMonthChanged } = args;
    const getMonthAt = (index: number) => month.add(index - monthIndex, "month");

    return (
        <>
            <CalendarWeekHeader rawFirstDayOfWeek={rawFirstDayOfWeek} />
            <div
                ref={bodyRef} className="calendar-body" data-calendar-area="month"
                data-menu-keys="ArrowUp ArrowDown" onFocus={(e) => onFocus(e.target)}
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
    )
}

export interface MonthCalendarProps {
    /** The month shown, as `YYYY-MM` or a day in it as `YYYY-MM-DD`. The current one by default. */
    month?: string;
    /** The day marked as active in the `single` mode, as `YYYY-MM-DD`. */
    activeDate?: string;
    /** Receives the day clicked, as `YYYY-MM-DD`. */
    onDateClicked?(date: string): void;
    /**
     * Receives the month a key or a swipe moved to, as `YYYY-MM`. The grid shows it until `month`
     * changes.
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
}

/** The month grid with its styles, taking dates as strings, for scripts (`trilium:preact`). */
export function MonthCalendar({
    month, activeDate, onDateClicked, onMonthChanged, markDayNotes, mode, startDate, endDate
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
        <div className="calendar-dropdown-widget no-link-navigation">
            <Calendar
                key={gridKey}
                date={shownMonth}
                todaysDate={dayjs()}
                activeDate={parseDay(activeDate)}
                weekNotes={[]}
                markDayNotes={markDayNotes}
                mode={mode}
                startDate={parseDay(startDate)}
                endDate={parseDay(endDate)}
                onDateClicked={(date) => onDateClicked?.(date)}
                onMonthChanged={(newMonth) => {
                    setMovedTo({ from: givenMonth, month: newMonth });
                    onMonthChanged?.(newMonth.format("YYYY-MM"));
                }}
            />
        </div>
    );
}

function CalendarWeekHeader({ rawFirstDayOfWeek }: { rawFirstDayOfWeek: number }) {
    let localeDaysOfWeek = [...DAYS_OF_WEEK];
    const shifted = localeDaysOfWeek.splice(0, rawFirstDayOfWeek);
    localeDaysOfWeek = ['', ...localeDaysOfWeek, ...shifted];

    return (
        <div className="calendar-week">
            {localeDaysOfWeek.map(dayOfWeek => <span key={dayOfWeek}>{dayOfWeek}</span>)}
        </div>
    )
}

/** The weeks of the month that starts on `date`, with the days of the adjacent months in them. */
function CalendarMonth({ weekSettings, ...args }: CalendarArgs & { weekSettings: WeekSettings }) {
    const firstDayISO = args.date.isoWeekday();
    const monthInfo = getMonthInformation(args.date, firstDayISO, weekSettings);

    return (
        <div className="calendar-month">
            {firstDayISO !== weekSettings.firstDayOfWeek && (
                <PreviousMonthDays
                    info={monthInfo.prevMonth} weekSettings={weekSettings} {...args}
                />
            )}
            <CurrentMonthDays weekSettings={weekSettings} {...args} />
            <NextMonthDays dates={monthInfo.nextMonth.dates} {...args} />
        </div>
    );
}

function PreviousMonthDays({ date, info: { dates, weekNumbers, weekYears }, weekSettings, ...args }: { date: Dayjs, info: DateRangeInfo, weekSettings: WeekSettings } & CalendarArgs) {
    const prevMonth = date.subtract(1, 'month').format('YYYY-MM');
    const [ dateNotesForPrevMonth, setDateNotesForPrevMonth ] = useState<DateNotesForMonth>();

    useEffect(() => {
        if (args.markDayNotes === false) return;
        server.get<DateNotesForMonth>(`special-notes/notes-for-month/${prevMonth}`).then(setDateNotesForPrevMonth);
    }, [ prevMonth ]);

    return (
        <>
            <CalendarWeek date={date} weekNumber={weekNumbers[0]} weekYear={weekYears[0]} {...args} />
            {dates.map(date => <CalendarDay key={date.toISOString()} date={date} dateNotesForMonth={dateNotesForPrevMonth} className="calendar-date-prev-month" {...args} />)}
        </>
    )
}

function CurrentMonthDays({ date, weekSettings, ...args }: { date: Dayjs, weekSettings: WeekSettings } & CalendarArgs) {
    let dateCursor = date;
    const currentMonth = date.month();
    const items: VNode[] = [];
    const curMonthString = date.format('YYYY-MM');
    const [ dateNotesForCurMonth, setDateNotesForCurMonth ] = useState<DateNotesForMonth>();
    const { firstDayOfWeek, firstWeekOfYear, minDaysInFirstWeek } = weekSettings;

    useEffect(() => {
        if (args.markDayNotes === false) return;
        server.get<DateNotesForMonth>(`special-notes/notes-for-month/${curMonthString}`).then(setDateNotesForCurMonth);
    }, [ curMonthString ]);

    while (dateCursor.month() === currentMonth) {
        const { weekYear, weekNumber } = getWeekInfo(dateCursor, weekSettings);
        if (dateCursor.isoWeekday() === firstDayOfWeek) {
            items.push(<CalendarWeek key={`${weekYear}-W${weekNumber}`} date={dateCursor} weekNumber={weekNumber} weekYear={weekYear} {...args}/>)
        }

        items.push(<CalendarDay key={dateCursor.toISOString()} date={dateCursor} dateNotesForMonth={dateNotesForCurMonth} {...args} />)
        dateCursor = dateCursor.add(1, "day");
    }

    return items;
}

function NextMonthDays({ date, dates, ...args }: { date: Dayjs, dates: Dayjs[] } & CalendarArgs) {
    const nextMonth = date.add(1, 'month').format('YYYY-MM');
    const [ dateNotesForNextMonth, setDateNotesForNextMonth ] = useState<DateNotesForMonth>();

    useEffect(() => {
        if (args.markDayNotes === false) return;
        server.get<DateNotesForMonth>(`special-notes/notes-for-month/${nextMonth}`).then(setDateNotesForNextMonth);
    }, [ nextMonth ]);

    return dates.map(date => (
        <CalendarDay key={date.toISOString()} date={date} dateNotesForMonth={dateNotesForNextMonth} className="calendar-date-next-month" {...args} />
    ));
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
function getDayState(date: Dayjs, { mode, activeDate, startDate, endDate }: DayStateArgs) {
    if (mode === "rangeStart" || mode === "rangeEnd") {
        const isPickingStart = mode === "rangeStart";
        // The other end of the range: the days past it cannot be picked.
        const limit = isPickingStart ? endDate : startDate;
        return {
            isActive: isSameDay(date, isPickingStart ? startDate : endDate),
            isRangeStart: isSameDay(date, startDate),
            isRangeEnd: isSameDay(date, endDate),
            isInRange: !!startDate && !!endDate
                && date.isAfter(startDate, "day") && date.isBefore(endDate, "day"),
            isDisabled: !!limit
                && (isPickingStart ? date.isAfter(limit, "day") : date.isBefore(limit, "day"))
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
 * the day that has the focus.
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

    useEffect(() => {
        if (args.autoFocus) findDay(bodyRef.current, focusDate)?.focus();
    }, []);

    // Captured at the window, as `Menu` does: Bootstrap captures Up and Down at the document for
    // anything in a `.dropdown-menu`, before a handler on the grid.
    const keyHandler = useRef(onKeyDown);
    keyHandler.current = onKeyDown;
    useLayoutEffect(() => {
        const listener = (e: KeyboardEvent) => keyHandler.current(e);
        window.addEventListener("keydown", listener, true);
        return () => window.removeEventListener("keydown", listener, true);
    }, []);

    function onKeyDown(e: KeyboardEvent) {
        const day = getDayElement(e.target, bodyRef.current);
        if (!day || args.focusDate || e.ctrlKey || e.metaKey || e.altKey) return;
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
    }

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

    return { focusDate, onFocus };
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

/** Whether the grid of `month`, the weeks from its first day to its last, shows `date`. */
function isInGrid(date: Dayjs, month: Dayjs, firstDayOfWeek: number) {
    const start = getWeekStartDate(month, firstDayOfWeek);
    const end = getWeekStartDate(month.endOf("month"), firstDayOfWeek).add(6, "day");
    return !date.isBefore(start, "day") && !date.isAfter(end, "day");
}

/**
 * The day that has the focus in the grid of `month` until a key or a click moves it: the active
 * day, today, or else the first day of the month that is not disabled.
 */
function getDefaultFocusDate(month: Dayjs, args: CalendarArgs) {
    const isEnabledInMonth = (date: Dayjs | null | undefined) =>
        !!date && date.isSame(month, "month") && !getDayState(date, args).isDisabled;
    const preferred = [ getActiveDate(args), args.todaysDate ].find(isEnabledInMonth);
    if (preferred) return preferred;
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

/** `target` if it is a day of the grid in `body`. */
function getDayElement(target: EventTarget | null, body: HTMLElement | null) {
    if (!(target instanceof HTMLElement) || !target.dataset.calendarDate) return null;
    return body?.contains(target) ? target : null;
}

/** The day of `date` in `root` that can take the focus, which a month sliding out cannot. */
export function findDay(root: HTMLElement | null, date: Dayjs | undefined) {
    if (!date) return null;
    const days = root?.querySelectorAll<HTMLElement>(
        `[data-calendar-date="${date.format("YYYY-MM-DD")}"]`) ?? [];
    return [ ...days ].find((day) => !day.closest("[inert]")) ?? null;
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

export function getMonthInformation(date: Dayjs, firstDayISO: number, weekSettings: WeekSettings) {
    return {
        prevMonth: getPrevMonthDays(date, firstDayISO, weekSettings),
        nextMonth: getNextMonthDays(date, weekSettings.firstDayOfWeek)
    }
}

function getPrevMonthDays(date: Dayjs, firstDayISO: number, weekSettings: WeekSettings): DateRangeInfo {
    const prevMonthLastDay = date.subtract(1, 'month').endOf('month');
    const daysToAdd = (firstDayISO - weekSettings.firstDayOfWeek + 7) % 7;
    const dates: Dayjs[] = [];

    const firstDay = date.startOf('month');
    const { weekYear, weekNumber } = getWeekInfo(firstDay, weekSettings);

    // Get dates from previous month
    for (let i = daysToAdd - 1; i >= 0; i--) {
        dates.push(prevMonthLastDay.subtract(i, 'day'));
    }

    return { weekNumbers: [ weekNumber ], weekYears: [ weekYear ], dates };
}

function getNextMonthDays(date: Dayjs, firstDayOfWeek: number): DateRangeInfo {
    const lastDayOfMonth = date.endOf('month');
    const lastDayISO = lastDayOfMonth.isoWeekday();
    const lastDayOfUserWeek = ((firstDayOfWeek + 6 - 1) % 7) + 1;
    const nextMonthFirstDay = date.add(1, 'month').startOf('month');
    const dates: Dayjs[] = [];

    if (lastDayISO !== lastDayOfUserWeek) {
        const daysToAdd = (lastDayOfUserWeek - lastDayISO + 7) % 7;

        for (let i = 0; i < daysToAdd; i++) {
            dates.push(nextMonthFirstDay.add(i, 'day'));
        }
    }
    return { weekNumbers: [], weekYears: [], dates };
}

/** `value` as a day, or `null` when it is missing or not a valid date. */
function parseDay(value: string | undefined) {
    const date = value ? dayjs(value) : null;
    return date?.isValid() ? date : null;
}
