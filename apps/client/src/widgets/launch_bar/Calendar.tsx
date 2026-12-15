import "./CalendarWidget.css";

import { type Dayjs, dayjs } from "../../services/dayjs";
import { useTriliumOptionInt } from "../react/hooks/options";
import clsx from "clsx";
import server from "../../services/server";
import { TargetedMouseEvent, VNode } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { WeekSettings } from "@triliumnext/commons";
import { getWeekInfo } from "@triliumnext/commons/src/lib/week_utils.js";
import { t } from "../../services/i18n";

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
    /** The day that takes focus in the grid. When set, every other day is left out of the tab order. */
    focusDate?: Dayjs;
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

    const date = args.date;
    const firstDay = date.startOf('month');
    const firstDayISO = firstDay.isoWeekday();
    const monthInfo = getMonthInformation(date, firstDayISO, weekSettings);

    return (
        <>
            <CalendarWeekHeader rawFirstDayOfWeek={rawFirstDayOfWeek} />
            <div className="calendar-body" data-calendar-area="month">
                {firstDayISO !== firstDayOfWeekISO && <PreviousMonthDays info={monthInfo.prevMonth} weekSettings={weekSettings} {...args} />}
                <CurrentMonthDays weekSettings={weekSettings} {...args} />
                <NextMonthDays dates={monthInfo.nextMonth.dates} {...args} />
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
    month, activeDate, onDateClicked, markDayNotes, mode, startDate, endDate
}: MonthCalendarProps) {
    const shownMonth = useMemo(() => {
        const date = dayjs(month);
        return (date.isValid() ? date : dayjs()).startOf("month");
    }, [ month ]);
    // The grid reads `markDayNotes` only when its month changes, so a new value remounts it.
    const gridKey = markDayNotes === false ? "unmarked" : "marked";

    return (
        <div className="calendar-dropdown-widget">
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

function PreviousMonthDays({ date, info: { dates, weekNumbers, weekYears }, weekSettings, ...args }: { date: Dayjs, info: DateRangeInfo, weekSettings: WeekSettings } & CalendarArgs) {
    const prevMonth = date.subtract(1, 'month').format('YYYY-MM');
    const [ dateNotesForPrevMonth, setDateNotesForPrevMonth ] = useState<DateNotesForMonth>();

    useEffect(() => {
        if (args.markDayNotes === false) return;
        server.get<DateNotesForMonth>(`special-notes/notes-for-month/${prevMonth}`).then(setDateNotesForPrevMonth);
    }, [ date ]);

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
    }, [ date ]);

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
    }, [ date ]);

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
            tabIndex={focusDate ? (date.isSame(focusDate, "day") ? 0 : -1) : undefined}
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
