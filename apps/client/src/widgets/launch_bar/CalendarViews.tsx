import clsx from "clsx";
import type { CSSProperties, RefObject, TargetedFocusEvent, VNode } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { type Dayjs, dayjs } from "../../services/dayjs";
import { t } from "../../services/i18n";
import { isMobile } from "../../services/utils";
import { isRightToLeft } from "../react/menu_context";
import SwipePages, { isMotionDisabled, vibrateTick } from "../react/SwipePages";
import { useWheelSteps } from "../react/zoom_pan";

const SHORT_MONTHS = [
    t("calendar.months_short.january"),
    t("calendar.months_short.february"),
    t("calendar.months_short.march"),
    t("calendar.months_short.april"),
    t("calendar.months_short.may"),
    t("calendar.months_short.june"),
    t("calendar.months_short.july"),
    t("calendar.months_short.august"),
    t("calendar.months_short.september"),
    t("calendar.months_short.october"),
    t("calendar.months_short.november"),
    t("calendar.months_short.december")
];

/** The first year the years view lists. */
export const FIRST_YEAR = 1000;
/** The last year the years view lists. */
export const LAST_YEAR = 9999;
/** The pages of years rendered beyond the visible ones, on each side. */
const YEAR_PAGES_BUFFER = 2;

/** The columns and the rows of a grid. */
export interface GridSize {
    columns: number;
    rows: number;
}

/** The first and the last day that can be picked. Either can be missing. */
export interface DateLimits {
    min?: Dayjs | null;
    max?: Dayjs | null;
}

interface CellViewProps {
    viewRef: RefObject<HTMLDivElement | null>;
    /** Set while the view is leaving, during a zoom. */
    isInert: boolean;
    todaysDate: Dayjs;
    /** The days that can be picked. A cell with none of them is disabled. */
    limits: DateLimits;
}

export interface MonthsViewProps extends CellViewProps {
    /** A month of the year shown. While the view is leaving, a new year shows at once. */
    month: Dayjs;
    /** The day marked as picked, whose month is marked. The focus starts on that month. */
    activeDate?: Dayjs | null;
    /** Receives the month a swipe, the wheel or a key moved to, in another year. */
    onMonthChanged?(month: Dayjs): void;
    /** Receives the month clicked, or picked with Enter or Space. */
    onMonthPicked(month: Dayjs): void;
    /** Whether a turn of the wheel moves to the year before or after. */
    enableScrollWheel?: boolean;
}

/**
 * The months of a year in a grid of three columns. A swipe sideways, and a turn of the wheel with
 * `enableScrollWheel`, move to the year before or after. The focus starts on the active month, or
 * else on the first month that is not disabled. The arrow keys move it by month and row, Page Up
 * and Page Down by year, and Home and End to January and December. A month with no day within
 * `limits` is disabled, and the keys do not move the focus to it.
 */
export function MonthsView({
    viewRef, isInert, todaysDate, limits, month, activeDate, onMonthChanged, onMonthPicked,
    enableScrollWheel
}: MonthsViewProps) {
    const year = month.year();
    /** The month a key or a click last moved the focus to. */
    const [ lastFocus, setLastFocus ] = useState<Dayjs>();
    /** Counts the keys that moved the focus, so each one focuses its month once it is rendered. */
    const [ focusRequest, setFocusRequest ] = useState(0);
    const isMonthDisabled = (cellMonth: Dayjs) => isOutsideLimits(cellMonth, "month", limits);
    const isFocusable = (candidate: Dayjs | null | undefined): candidate is Dayjs =>
        !!candidate && candidate.year() === year && !isMonthDisabled(candidate);
    // The month last focused, the active month, or else the first month within `limits`. A year
    // with no month within `limits` has no tab stop.
    const yearMonths = SHORT_MONTHS.map((_, index) => month.month(index));
    const focusMonth = [ lastFocus, activeDate, ...yearMonths ].find(isFocusable);
    const { minYear, maxYear } = getYearLimits(limits);
    const onWheel = useWheelSteps((direction) => {
        const target = month.add(direction, "year");
        if (!isOutsideLimits(target, "year", limits)) onMonthChanged?.(target);
    });

    useLayoutEffect(() => {
        if (!focusRequest || !focusMonth) return;
        findCell(viewRef.current, getMonthSelector(focusMonth))?.focus();
    }, [ focusRequest ]);

    useCapturedKeys((e) => {
        const cell = getCellElement(e.target, viewRef.current, "calendarMonth");
        if (!cell || isModified(e)) return;
        if (e.key === "Enter" || e.key === " ") {
            cell.click();
        } else {
            const target = getMonthKeyTarget(e.key, dayjs.utc(cell.dataset.calendarMonth));
            if (!target || (target.year() !== year && !onMonthChanged)) return;
            if (!isMonthDisabled(target)) moveFocus(target);
        }
        e.preventDefault();
        e.stopPropagation();
    });

    function moveFocus(target: Dayjs) {
        if (target.year() !== year) onMonthChanged?.(target);
        setLastFocus(target);
        setFocusRequest((request) => request + 1);
    }

    /** Moves the tab stop to a month that a click focused. */
    function onFocus(e: TargetedFocusEvent<HTMLDivElement>) {
        const value = getCellElement(e.target, viewRef.current, "calendarMonth")
            ?.dataset.calendarMonth;
        if (!value) return;
        const focusedMonth = dayjs.utc(value);
        setLastFocus((current) => current?.isSame(focusedMonth, "month") ? current : focusedMonth);
    }

    return (
        <div
            ref={viewRef} inert={isInert}
            className="calendar-pane calendar-months-view calendar-body"
            data-menu-keys="ArrowUp ArrowDown" onFocus={onFocus}
            onWheel={enableScrollWheel ? onWheel : undefined}
        >
            <SwipePages
                page={year} min={minYear} max={maxYear} isInstant={isInert}
                onSwipe={onMonthChanged && ((page) => onMonthChanged(month.year(page)))}
            >
                {(page) => (
                    <div className="calendar-months">
                        {SHORT_MONTHS.map((name, index) => {
                            const cellMonth = month.year(page).month(index);
                            const isActive = !!activeDate?.isSame(cellMonth, "month");
                            const isToday = todaysDate.isSame(cellMonth, "month");
                            const isDisabled = isMonthDisabled(cellMonth);
                            return (
                                <a
                                    key={index}
                                    className={clsx("calendar-date", "calendar-cell",
                                        isActive && "calendar-date-active",
                                        isToday && "calendar-date-today",
                                        isDisabled && "calendar-date-disabled"
                                    )}
                                    aria-disabled={isDisabled || undefined}
                                    data-calendar-month={cellMonth.format("YYYY-MM")}
                                    tabIndex={focusMonth?.isSame(cellMonth, "month") ? 0 : -1}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (!isDisabled) onMonthPicked(cellMonth);
                                    }}
                                >
                                    <span>{name}</span>
                                </a>
                            );
                        })}
                    </div>
                )}
            </SwipePages>
        </div>
    );
}

export interface YearsViewProps extends CellViewProps {
    /** The year in the middle cell when the view opens, or the nearest year within `limits`. */
    year: number;
    /** The year marked as picked. The focus starts on it while it is visible. */
    activeYear?: number;
    /** Receives the year clicked, or picked with Enter or Space. */
    onYearPicked(year: number): void;
    /**
     * The columns and the visible rows, 3 by 3 by default, read when the view opens. Each is odd
     * and at least 3: an even number counts as the next odd one, so 6 by 4 shows 7 by 5.
     */
    gridSize?: GridSize;
}

/**
 * The years from {@link FIRST_YEAR} to {@link LAST_YEAR} in rows that scroll up and down, with
 * `year` or the nearest year within `limits` in the middle cell when the view opens. Only the rows
 * near the visible ones are rendered. On a device that can vibrate, each row that a scroll brings
 * to the top gives a tick. The focus starts on the active year while it is visible, or else on the
 * first visible year. The arrow keys move it by year and row, Page Up and Page Down by the visible
 * rows, and Home and End to the ends of the row. A year with no day within `limits` is disabled,
 * and the keys do not move the focus to it.
 */
export function YearsView({
    viewRef, isInert, todaysDate, limits, year, activeYear, onYearPicked,
    gridSize = { columns: 3, rows: 3 }
}: YearsViewProps) {
    const { minYear, maxYear } = getYearLimits(limits);
    const clampToLimits = (cellYear: number) => Math.min(Math.max(cellYear, minYear), maxYear);
    const startYear = clampToLimits(year);
    const [ grid ] = useState(() => getYearGrid(startYear, gridSize));
    /** The first visible row, read at the last scroll. */
    const [ topRow, setTopRow ] = useState(() => getTopRowAround(grid.anchorRow, grid));
    /** The row nearest the top at the last scroll, or the first visible row when the view opens. */
    const nearestRowRef = useRef(topRow);
    const [ lastFocus, setLastFocus ] = useState<number>();
    const [ focusRequest, setFocusRequest ] = useState(0);
    const bufferRows = YEAR_PAGES_BUFFER * grid.rows;
    const firstRow = Math.max(0, Math.min(topRow - bufferRows,
        grid.rowCount - grid.rows - 2 * bufferRows));
    const endRow = Math.min(firstRow + grid.rows + 2 * bufferRows, grid.rowCount);
    const isRendered = (cellYear: number) => {
        const row = getYearRow(cellYear, grid);
        return row >= firstRow && row < endRow;
    };
    const isVisible = (cellYear: number) => {
        const row = getYearRow(cellYear, grid);
        return row >= topRow && row < topRow + grid.rows;
    };
    const isYearDisabled = (cellYear: number) =>
        hasNoDay(limits) || cellYear < minYear || cellYear > maxYear;
    // When the preferred year is disabled, the tab stop is the nearest year that is not.
    const focusYear = clampToLimits(getPreferredFocus());

    // Scrolls the row of `startYear` to the middle, or as near as the scroll allows.
    useLayoutEffect(() => {
        const scroller = viewRef.current;
        const rowHeight = getRowHeight(scroller, grid);
        if (scroller && rowHeight) scroller.scrollTop = topRow * rowHeight;
    }, []);

    useLayoutEffect(() => {
        if (!focusRequest) return;
        scrollRowIntoView(viewRef.current, getYearRow(focusYear, grid), grid);
        findCell(viewRef.current, `[data-calendar-year="${focusYear}"]`)
            ?.focus({ preventScroll: true });
    }, [ focusRequest ]);

    useCapturedKeys((e) => {
        const cell = getCellElement(e.target, viewRef.current, "calendarYear");
        if (!cell || isModified(e)) return;
        if (e.key === "Enter" || e.key === " ") {
            cell.click();
        } else {
            const target = getYearKeyTarget(e.key, Number(cell.dataset.calendarYear), grid);
            if (target === undefined) return;
            if (!isYearDisabled(target)) moveFocus(target);
        }
        e.preventDefault();
        e.stopPropagation();
    });

    /**
     * The year last focused while it is rendered, the active year while it is visible, or else the
     * first visible year.
     */
    function getPreferredFocus() {
        if (lastFocus !== undefined && isRendered(lastFocus)) return lastFocus;
        if (activeYear !== undefined && isVisible(activeYear)) return activeYear;
        return clampYear(grid.firstYear + grid.columns * topRow);
    }

    function moveFocus(target: number) {
        if (!isRendered(target)) setTopRow(getTopRowAround(getYearRow(target, grid), grid));
        setLastFocus(target);
        setFocusRequest((request) => request + 1);
    }

    /** Renders the rows around the visible ones, and ticks for each row that comes to the top. */
    function onScroll() {
        const scroller = viewRef.current;
        const rowHeight = getRowHeight(scroller, grid);
        if (!scroller || !rowHeight) return;
        setTopRow(Math.floor(scroller.scrollTop / rowHeight));
        const nearestRow = Math.round(scroller.scrollTop / rowHeight);
        if (nearestRow !== nearestRowRef.current) vibrateTick();
        nearestRowRef.current = nearestRow;
    }

    /** Moves the tab stop to a year that a click focused. */
    function onFocus(e: TargetedFocusEvent<HTMLDivElement>) {
        const value = getCellElement(e.target, viewRef.current, "calendarYear")
            ?.dataset.calendarYear;
        if (value) setLastFocus(Number(value));
    }

    const cells: VNode[] = [];
    for (let row = firstRow; row < endRow; row++) {
        for (let column = 0; column < grid.columns; column++) {
            const cellYear = grid.firstYear + grid.columns * row + column;
            if (cellYear < FIRST_YEAR || cellYear > LAST_YEAR) {
                cells.push(<span key={cellYear} className="calendar-cell" />);
                continue;
            }
            const isDisabled = isYearDisabled(cellYear);
            cells.push(
                <a
                    key={cellYear}
                    className={clsx("calendar-date", "calendar-cell",
                        cellYear === activeYear && "calendar-date-active",
                        cellYear === todaysDate.year() && "calendar-date-today",
                        isDisabled && "calendar-date-disabled"
                    )}
                    aria-disabled={isDisabled || undefined}
                    data-calendar-year={cellYear}
                    tabIndex={cellYear === focusYear ? 0 : -1}
                    onClick={(e) => {
                        e.stopPropagation();
                        if (!isDisabled) onYearPicked(cellYear);
                    }}
                >
                    <span>{cellYear}</span>
                </a>
            );
        }
    }

    return (
        <div
            ref={viewRef} inert={isInert}
            className="calendar-pane calendar-years-view calendar-body"
            data-menu-keys="ArrowUp ArrowDown" onScroll={onScroll} onFocus={onFocus}
        >
            <div
                className="calendar-years"
                style={{
                    "--calendar-year-rows": grid.rowCount,
                    "--calendar-year-columns": grid.columns,
                    "--calendar-visible-year-rows": grid.rows
                } as CSSProperties}
            >
                <div
                    className="calendar-years-window"
                    style={{ "--calendar-years-first-row": firstRow } as CSSProperties}
                >
                    {cells}
                </div>
            </div>
        </div>
    );
}

/** Scrolls the years in `view`, the element of a `YearsView`, by its height up or down. */
export function scrollYearsPage(view: HTMLElement | null, direction: 1 | -1) {
    view?.scrollBy({
        top: direction * view.clientHeight,
        behavior: isMotionDisabled() ? "instant" : "smooth"
    });
}

/**
 * The element in `root` matching `selector` that can take the focus. An element inside an inert
 * part of `root`, such as a page sliding out, cannot.
 */
export function findCell(root: HTMLElement | null, selector: string) {
    const cells = root?.querySelectorAll<HTMLElement>(selector) ?? [];
    return [ ...cells ].find((cell) => {
        const inert = cell.closest("[inert]");
        return !inert || (!!root && inert.contains(root));
    }) ?? null;
}

/**
 * Calls `onKeyDown` for each key pressed in the window, captured as `Menu` does: Bootstrap
 * captures Up and Down at the document for anything in a `.dropdown-menu`, before a handler on
 * the grid.
 */
export function useCapturedKeys(onKeyDown: (e: KeyboardEvent) => void) {
    const handlerRef = useRef(onKeyDown);
    handlerRef.current = onKeyDown;
    useLayoutEffect(() => {
        const listener = (e: KeyboardEvent) => handlerRef.current(e);
        window.addEventListener("keydown", listener, true);
        return () => window.removeEventListener("keydown", listener, true);
    }, []);
}

/**
 * How far two fingers close or spread for a step of a zoom, as a share of the height of the area
 * that zooms. A pinch over twice that goes through all three views or steps.
 */
const PINCH_STEP_HEIGHT = 0.15;
/** `PINCH_STEP_HEIGHT` on mobile. */
const MOBILE_PINCH_STEP_HEIGHT = 1.5 * PINCH_STEP_HEIGHT;

/** How far two fingers close or spread for a step of a zoom of `area`, in px. */
export function getPinchDistance(area: HTMLElement | null) {
    return (isMobile() ? MOBILE_PINCH_STEP_HEIGHT : PINCH_STEP_HEIGHT)
        * (area?.getBoundingClientRect().height ?? 0);
}

/** Whether `target` is a node inside `root`. */
export function isInside(root: HTMLElement | null, target: EventTarget | null) {
    return target instanceof Node && !!root?.contains(target);
}

/** Whether Ctrl, Alt or Meta is pressed with the key. The grids ignore such keys. */
export function isModified(e: KeyboardEvent) {
    return e.ctrlKey || e.metaKey || e.altKey;
}

/** Whether the day, the month or the year of `date` has no day within `limits`. */
export function isOutsideLimits(
    date: Dayjs, unit: "day" | "month" | "year", limits: DateLimits
) {
    const { min, max } = limits;
    return hasNoDay(limits) || (!!min && date.isBefore(min, unit))
        || (!!max && date.isAfter(max, unit));
}

/** `month`, or else the first day of the month within `limits` nearest to it. */
export function clampMonth(month: Dayjs, { min, max }: DateLimits) {
    if (min && month.isBefore(min, "month")) return min.startOf("month");
    if (max && month.isAfter(max, "month")) return max.startOf("month");
    return month;
}

/** Whether `limits` leave no day: the first day that can be picked comes after the last. */
export function hasNoDay({ min, max }: DateLimits) {
    return !!min && !!max && min.isAfter(max, "day");
}

/** `target` if it is a cell in `root` that has the data attribute `key`. */
function getCellElement(target: EventTarget | null, root: HTMLElement | null, key: string) {
    if (!(target instanceof HTMLElement) || target.dataset[key] === undefined) return null;
    return root?.contains(target) ? target : null;
}

/** How far `key` moves the focus in a grid of `columns`: by a cell, a row, or `page`. */
function getGridStep(key: string, columns: number, page: number) {
    const rtl = isRightToLeft();
    switch (key) {
        case "ArrowLeft": return rtl ? 1 : -1;
        case "ArrowRight": return rtl ? -1 : 1;
        case "ArrowUp": return -columns;
        case "ArrowDown": return columns;
        case "PageUp": return -page;
        case "PageDown": return page;
        default: return undefined;
    }
}

/** The month `key` moves the focus to from `from`; `undefined` for other keys. */
function getMonthKeyTarget(key: string, from: Dayjs) {
    if (key === "Home") return from.month(0);
    if (key === "End") return from.month(11);
    const step = getGridStep(key, 3, 12);
    return step === undefined ? undefined : from.add(step, "month");
}

function getMonthSelector(month: Dayjs) {
    return `[data-calendar-month="${month.format("YYYY-MM")}"]`;
}

/** The rows of the years view, with the year it opened on in the middle column. */
interface YearGrid {
    columns: number;
    /** The rows visible at once. */
    rows: number;
    /** The first year of the first row, which can come before {@link FIRST_YEAR}. */
    firstYear: number;
    rowCount: number;
    /** The row of the year the view opened on. */
    anchorRow: number;
}

function getYearGrid(year: number, size: GridSize): YearGrid {
    const columns = toOddCount(size.columns);
    const anchorRowStart = clampYear(year) - (columns - 1) / 2;
    // The rows before the row of `year`, enough to reach FIRST_YEAR.
    const anchorRow = Math.ceil((anchorRowStart - FIRST_YEAR) / columns);
    const firstYear = anchorRowStart - columns * anchorRow;
    return {
        columns,
        rows: toOddCount(size.rows),
        firstYear,
        rowCount: Math.floor((LAST_YEAR - firstYear) / columns) + 1,
        anchorRow
    };
}

/** `count` rounded up to an odd number of at least 3, or 3 if it is not a finite number. */
function toOddCount(count: number) {
    const whole = Number.isFinite(count) ? Math.max(3, Math.ceil(count)) : 3;
    return whole % 2 === 0 ? whole + 1 : whole;
}

function getYearRow(year: number, grid: YearGrid) {
    return Math.floor((year - grid.firstYear) / grid.columns);
}

/** The first visible row that puts `row` in the middle, or as near as the scroll allows. */
function getTopRowAround(row: number, grid: YearGrid) {
    return Math.max(0, Math.min(row - (grid.rows - 1) / 2, grid.rowCount - grid.rows));
}

/** The year `key` moves the focus to from `from`; `undefined` for other keys. */
function getYearKeyTarget(key: string, from: number, grid: YearGrid) {
    const column = (from - grid.firstYear) % grid.columns;
    if (key === "Home") return clampYear(from - column);
    if (key === "End") return clampYear(from - column + grid.columns - 1);
    const step = getGridStep(key, grid.columns, grid.columns * grid.rows);
    return step === undefined ? undefined : clampYear(from + step);
}

function clampYear(year: number) {
    return Math.max(FIRST_YEAR, Math.min(year, LAST_YEAR));
}

/** The first and the last year that have a day within `limits`. */
function getYearLimits({ min, max }: DateLimits) {
    return { minYear: min?.year() ?? -Infinity, maxYear: max?.year() ?? Infinity };
}

/** The height of a row of years in `scroller`, or 0 before it is laid out. */
function getRowHeight(scroller: HTMLElement | null, grid: YearGrid) {
    return scroller ? scroller.scrollHeight / grid.rowCount : 0;
}

/** Scrolls `scroller` as little as it takes to show all of `row`. */
function scrollRowIntoView(scroller: HTMLElement | null, row: number, grid: YearGrid) {
    const rowHeight = getRowHeight(scroller, grid);
    if (!scroller || !rowHeight) return;

    const top = row * rowHeight;
    const bottom = top + rowHeight;
    if (top < scroller.scrollTop) {
        scroller.scrollTop = top;
    } else if (bottom > scroller.scrollTop + scroller.clientHeight) {
        scroller.scrollTop = bottom - scroller.clientHeight;
    }
}
