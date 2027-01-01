import "./Timeline.css";

import clsx from "clsx";
import type { ComponentChildren, JSX, RefObject } from "preact";
import { memo } from "preact/compat";
import { useCallback, useId, useImperativeHandle, useMemo, useRef, useState } from "preact/hooks";

import { t } from "../../services/i18n";
import { isMobile } from "../../services/utils";
import {
    type DateZoneOptions, formatDateNumeric, formatDateTime, formatMonthName, formatYearName
} from "../../utils/formatters";
import { FormListHeader, FormListItem } from "./FormList";
import { pointerMoved } from "./menu_context";
import { ACTING_ELEMENTS, getTabStops } from "./open_popups";
import {
    type DrawnGroup, type RowGroup, type RowModel, type RowTarget, type RowWindow,
    type ScrollToItemOptions, useRowWindow, useRowWindowState
} from "./row_window";
import { vibrateTick } from "./SwipePages";
import { useZoomSteps } from "./zoom_pan";

/** One item: what the component draws itself, and the consumer's data for the body. */
export interface TimelineItem<T = unknown> {
    /** Identifies the item while the data changes. Unique in the timeline. */
    key: string;
    /** The text of the time column. Read only for the rows that are drawn, as `timeTitle` is. */
    time?: string;
    /** The tooltip of the time, such as the full date. */
    timeTitle?: string;
    /**
     * Classes for the dot of the item. A class that sets `--timeline-dot-color` colors the dot,
     * which then gets lighter on hover and focus instead of taking the neutral hover color.
     */
    dotClass?: string;
    /** Classes for the row of the item. */
    className?: string;
    /** What `renderItem()` receives. */
    data: T;
}

/** The items under one sticky header. */
export interface TimelineGroup<T = unknown> {
    /** Identifies the group while the data changes. Unique in the timeline. */
    key: string;
    /** The text of the header. */
    label: string;
    items: TimelineItem<T>[];
}

/** The period of a group in a timeline of dates. */
export type TimelineGrouping = "day" | "month" | "year";

/** The groupings of a timeline of dates, in the order of their menu. */
export const TIMELINE_GROUPINGS: readonly TimelineGrouping[] = [ "day", "month", "year" ];

/** The items in view, as indexes over every item of the timeline, with or without a window. */
export interface TimelineRange {
    /** The first and the last item that show between the stuck header and the bottom edge. */
    firstItem: number;
    lastItem: number;
    itemCount: number;
    /** The items that the scroll and the keys can reach: all, or fewer under the cap. */
    reachableCount: number;
}

export interface TimelineHandle {
    /**
     * Scrolls to an item, and can give it the focus. A key that the data lacks does nothing. While
     * the scroller has no height, as in a dialog that is not shown yet, the item waits. Collapsed
     * groups expand, and the view jumps to the item.
     */
    scrollToItem(key: string, options?: ScrollToItemOptions): void;
}

export interface TimelineProps<T> {
    groups: TimelineGroup<T>[];
    /** The body of an item. Called only for the rows that are drawn. */
    renderItem: (item: TimelineItem<T>) => ComponentChildren;
    /** The accessible name of the timeline. */
    label: string;
    /** Enter on a row, or a click on it that no control inside it took. */
    onActivate?: (item: TimelineItem<T>, e: KeyboardEvent | MouseEvent) => void;
    /** A right click on a row, or the context menu key while it has the focus. */
    onItemContextMenu?: (item: TimelineItem<T>, e: MouseEvent) => void;
    /** The level of the group headers: 3 without a value. */
    headingLevel?: 2 | 3 | 4 | 5 | 6;
    /** Whether rows have a time column. On without a value. */
    hasTime?: boolean;
    /**
     * The period of the groups, for groups of dates: a day without a value. For a month or a year,
     * the time column is wide enough for the date and the time of `formatTimelineTime()`.
     */
    grouping?: TimelineGrouping;
    /** The element that scrolls. Without it, the nearest ancestor that scrolls. */
    scrollElementRef?: RefObject<HTMLElement | null>;
    /** Draws only the rows near the view. Without a value: on above 1,000 rows. */
    isWindowed?: boolean;
    /** At the start of the list too, items that arrive before the first one keep the view. */
    keepPositionAtStart?: boolean;
    /**
     * Called when other items come into view, for a consumer that loads its data in pages. Reports
     * the items in view, not the rows that are drawn, and the items of the headers in view while
     * the groups are collapsed. The first report comes after the layout effects of the mount, and
     * none comes while the scroller has no height or no item is in view.
     */
    onRangeChange?: (range: TimelineRange) => void;
    /**
     * Whether the groups show only their headers, to find a group fast. Ctrl and the wheel, a
     * pinch, a click on a header and `scrollToItem()` collapse or expand the groups too, until
     * this value changes. Off without a value.
     */
    isCollapsed?: boolean;
    /** Called when the timeline collapses or expands the groups by itself. */
    onCollapsedChange?: (isCollapsed: boolean) => void;
    timelineRef?: RefObject<TimelineHandle | null>;
    className?: string;
}

/**
 * A timeline: items under sticky headers, such as the changes of each day, on a line with a dot and
 * a time per item. Above 1,000 rows only the rows near the view are drawn. On mobile, a scroll of
 * the user that puts another header at the top gives a tick.
 *
 * The timeline does not scroll by itself: it lives in a scroller whose height does not grow with
 * it. One item is a tab stop: the arrow, Home, End and Page keys move between the items, and Tab
 * goes through the controls of a row. A control keeps the focus through a change of the data when
 * it has an action name, `data-timeline-action`, which is also its `key`.
 *
 * Collapsed groups show only their headers, which are buttons that the same keys move between. A
 * click on one expands the groups with its header at the top.
 */
export default function Timeline<T>({
    groups, renderItem, label, onActivate, onItemContextMenu, headingLevel = 3, hasTime = true,
    grouping = "day", scrollElementRef, isWindowed, keepPositionAtStart, onRangeChange,
    isCollapsed: givenCollapsed = false, onCollapsedChange, timelineRef, className
}: TimelineProps<T>) {
    const rootRef = useRef<HTMLDivElement>(null);
    const startGuardRef = useRef<HTMLSpanElement>(null);
    const endGuardRef = useRef<HTMLSpanElement>(null);
    const headerId = useId();
    const [ isKeyboard, setIsKeyboard ] = useState(false);
    const expandedRows = useRowWindowState();
    const collapsedRows = useRowWindowState();
    const collapse = useCollapse({
        isCollapsed: givenCollapsed, onCollapsedChange, rootRef, expandedRows, collapsedRows
    });
    const { isCollapsed } = collapse;
    // While collapsed, the headers are the items of one group without a header.
    const headers = useMemo(() => (isCollapsed ? [ { key: "", items: groups } ] : NO_GROUPS),
        [ isCollapsed, groups ]);
    useRowWindow(expandedRows, {
        rootRef, scrollElementRef, groups, isWindowed, keepPositionAtStart, onRangeChange,
        isActive: !isCollapsed, onStuckHeaderChange: isMobile() ? vibrateTick : undefined
    });
    useRowWindow(collapsedRows, {
        rootRef, scrollElementRef, groups: headers, isWindowed, keepPositionAtStart,
        onRangeChange: onRangeChange && ((range) => {
            const { model } = expandedRows;
            if (model.itemCount > 0) onRangeChange(toItemRange(model, range));
        }),
        isActive: isCollapsed, hasHeaders: false, itemHeight: expandedRows.getHeaderEstimate(),
        isReportedOnChange: true
    });
    const rows = isCollapsed ? collapsedRows : expandedRows;
    useImperativeHandle(timelineRef, () => ({
        scrollToItem(key, options = {}) {
            if (!expandedRows.model.itemIndex.has(key)) return;
            const target = { key, align: options.align, focus: options.focus };
            if (!collapse.switchTo(false, target)) expandedRows.scrollToItem(key, options);
        }
    }));
    useZoomSteps(() => expandedRows.getScroller(), (direction, _clientX, clientY) => {
        if (groups.length > 0) collapse.switchAt(direction > 0, clientY);
    });

    const getItem = (item: number) => {
        const { model } = expandedRows;
        const group = model.rowGroup[model.itemRow[item]];
        return groups[group].items[item - model.groupFirstItem[group]];
    };

    /** Expands the groups with the header of a group at the top. */
    const expandAt = (group: number) => {
        collapse.switchTo(false, { key: groups[group].key, isGroup: true });
    };

    /** Focuses the guard in the direction of Tab, from where the browser's own Tab goes on. */
    const leave = (isForward: boolean) => {
        (isForward ? endGuardRef : startGuardRef).current?.focus({ preventScroll: true });
    };

    const onTab = (e: KeyboardEvent, row: HTMLElement, item: number) => {
        // The row and its controls are moved through here: what a browser makes a tab stop differs.
        // A row that the user scrolled out of view has no stops.
        const stops = rows.isItemInView(item) ? [ row, ...getTabStops(row) ] : [];
        const step = e.shiftKey ? -1 : 1;
        const at = stops.indexOf(e.target as HTMLElement);
        for (let next = at + step; at >= 0 && next >= 0 && next < stops.length; next += step) {
            const stop = stops[next];
            stop.focus({ preventScroll: true });
            if (document.activeElement === stop) {
                e.preventDefault();
                rows.revealStop(stop, row, item);
                return;
            }
        }
        leave(!e.shiftKey);
    };

    const onKeyDown = (e: KeyboardEvent) => {
        // A key with a modifier is left to the browser and the app, before any other check.
        if (e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
        const target = e.target as HTMLElement;
        const isParked = target === rootRef.current;
        const row = isParked ? null : rows.findItemElement(target);
        const item = row ? rows.getItemOf(row) : undefined;
        if (!isParked && (!row || item === undefined)) return;

        if (e.key === "Tab") {
            setIsKeyboard(true);
            if (row && item !== undefined) onTab(e, row, item);
            // Backward from the root, the browser's own Tab already leaves the timeline.
            else if (!e.shiftKey) leave(true);
            return;
        }
        if (e.key === "Enter") {
            if (!row || item === undefined || target !== row) return;
            if (isCollapsed) {
                e.preventDefault();
                expandAt(item);
            } else if (onActivate) {
                e.preventDefault();
                onActivate(getItem(item), e);
            }
            return;
        }
        const isStep = STEP_KEYS.includes(e.key);
        if (!isStep && e.key !== "Home" && e.key !== "End") return;
        if (row && target !== row && keepsKeys(target)) return;

        e.preventDefault();
        setIsKeyboard(true);
        if (e.key === "End") {
            rows.moveToEnd();
        } else if (e.key === "Home") {
            rows.moveTo(0);
        } else if (item === undefined || !rows.isItemInView(item)) {
            // A step from the root or from a row out of view starts at the first row in view.
            rows.moveTo(rows.getFirstVisibleItem());
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            rows.moveTo(item + (e.key === "ArrowDown" ? 1 : -1));
        } else {
            rows.moveTo(rows.pageStep(item, e.key === "PageDown" ? 1 : -1));
        }
    };

    const onFocusIn = (e: FocusEvent) => {
        const root = rootRef.current;
        const row = rows.findItemElement(e.target);
        const item = row ? rows.getItemOf(row) : undefined;
        if (item !== undefined) {
            rows.setActive(item);
            return;
        }
        const isGuard = e.target === startGuardRef.current || e.target === endGuardRef.current;
        const isFromOutside = !(e.relatedTarget instanceof Node && root?.contains(e.relatedTarget));
        if (isGuard && isFromOutside) rows.focusFromGuard();
    };

    const onPointerMove = (e: PointerEvent) => {
        if (!pointerMoved(e)) return;
        setIsKeyboard(false);
        rows.endFollow();
    };

    const onClick = (e: MouseEvent) => {
        const row = rows.findItemElement(e.target);
        const item = row ? rows.getItemOf(row) : undefined;
        if (!row || item === undefined) return;
        if (isCollapsed) {
            expandAt(item);
        } else if (onActivate && !isInsideControl(e.target, row)) {
            onActivate(getItem(item), e);
        }
    };

    const onContextMenu = (e: MouseEvent) => {
        const row = rows.findItemElement(e.target);
        const item = row ? rows.getItemOf(row) : undefined;
        if (onItemContextMenu && item !== undefined && !isCollapsed) {
            onItemContextMenu(getItem(item), e);
        }
    };

    const drawn = rows.getDrawnRows();
    const activeItem = rows.getActiveItem();
    const hiddenCount = isCollapsed
        ? countHiddenItems(expandedRows.model, collapsedRows.getHiddenItemCount())
        : expandedRows.getHiddenItemCount();
    return (
        <div
            ref={rootRef}
            className={clsx("timeline", grouping !== "day" && "timeline-with-date",
                isCollapsed && "timeline-collapsed", isKeyboard && "timeline-keyboard", className)}
            role="group"
            aria-label={label}
            // Takes the focus only from a row that stops being drawn.
            tabIndex={-1}
            onKeyDown={onKeyDown}
            onFocusIn={onFocusIn}
            onFocusOut={(e) => rows.handleFocusOut(e)}
            onPointerMove={onPointerMove}
            onClick={onClick}
            onContextMenu={onContextMenu}
        >
            <span ref={startGuardRef} className="timeline-guard" tabIndex={0} />
            <div className="timeline-spacer" style={{ height: `${drawn.top}px` }} />
            {isCollapsed
                ? drawn.groups.map((part) => (
                    <TimelineHeaders
                        key={part.group}
                        groups={groups}
                        part={part}
                        headingLevel={headingLevel}
                        activeItem={activeItem}
                        rows={rows}
                    />
                ))
                : drawn.groups.map((part) => (
                    <TimelineGroupView
                        key={groups[part.group].key}
                        group={groups[part.group]}
                        part={part}
                        headerId={`${headerId}-${part.group}`}
                        headingLevel={headingLevel}
                        firstItem={rows.model.groupFirstItem[part.group]}
                        firstItemRow={rows.model.groupHeaderRow[part.group] + 1}
                        activeItem={activeItem}
                        lastItem={rows.model.itemCount - 1}
                        hasTime={hasTime}
                        renderItem={renderItem}
                        rows={rows}
                    />
                ))}
            <div className="timeline-spacer" style={{ height: `${drawn.bottom}px` }} />
            {hiddenCount > 0 && (
                <div className="timeline-notice">
                    {t("timeline.hidden_items", { count: hiddenCount })}
                </div>
            )}
            <span ref={endGuardRef} className="timeline-guard" tabIndex={0} />
        </div>
    );
}

/**
 * Groups items that are already in order, one group per key of `getGroupKey()`, placed where the
 * first item of the key appears. The items of a key that comes back after another one join its
 * group, as a period does when a clock goes back. `getGroupLabel()` is called once per group, with
 * its key and its first item.
 */
export function groupTimelineItems<T>(
    items: TimelineItem<T>[],
    getGroupKey: (item: TimelineItem<T>) => string,
    getGroupLabel: (key: string, firstItem: TimelineItem<T>) => string
) {
    const groups = new Map<string, TimelineGroup<T>>();
    for (const item of items) {
        const key = getGroupKey(item);
        let group = groups.get(key);
        if (!group) {
            group = { key, label: getGroupLabel(key, item), items: [] };
            groups.set(key, group);
        }
        group.items.push(item);
    }
    return [ ...groups.values() ];
}

/**
 * The key of the group of a date, a local date and time such as `2026-12-20 10:30:00.000+0200`:
 * its day, month or year, such as `2026-12-20`, `2026-12` or `2026`.
 */
export function getTimelineGroupKey(date: string, grouping: TimelineGrouping) {
    return date.substring(0, GROUP_KEY_LENGTHS[grouping]);
}

/** The label of a group, from its key of `getTimelineGroupKey()`. */
export function formatTimelineGroupLabel(key: string, grouping: TimelineGrouping) {
    if (grouping === "month") return formatMonthName(key);
    if (grouping === "year") return formatYearName(key);
    return formatDateTime(key, "full", "none");
}

/**
 * The text of the time column: the time in a group of a day, else the date and the time. A
 * `timeZone` shows an instant in that zone rather than in the browser's.
 */
export function formatTimelineTime(
    date: string | number, grouping: TimelineGrouping, options: DateZoneOptions = {}
) {
    if (grouping === "day") return formatDateTime(date, "none", "short", options);
    return formatDateNumeric(date, true, options);
}

/** The name of a grouping, such as _Month_. */
export function getTimelineGroupingLabel(grouping: TimelineGrouping) {
    switch (grouping) {
        case "month": return t("timeline.group_by_month");
        case "year": return t("timeline.group_by_year");
        default: return t("timeline.group_by_day");
    }
}

interface TimelineGroupingItemsProps {
    value: TimelineGrouping;
    onChange(grouping: TimelineGrouping): void;
}

/** The rows of a menu that pick the grouping of a timeline of dates, under _Group by_. */
export function TimelineGroupingItems({ value, onChange }: TimelineGroupingItemsProps) {
    return (
        <>
            <FormListHeader text={t("timeline.group_by")} />
            {TIMELINE_GROUPINGS.map((grouping) => (
                <FormListItem
                    key={grouping}
                    checkable
                    checked={grouping === value}
                    onClick={() => onChange(grouping)}
                >{getTimelineGroupingLabel(grouping)}</FormListItem>
            ))}
        </>
    );
}

/** The length of a group key: `YYYY-MM-DD`, `YYYY-MM` or `YYYY`. */
const GROUP_KEY_LENGTHS: Record<TimelineGrouping, number> = { day: 10, month: 7, year: 4 };

const STEP_KEYS = [ "ArrowDown", "ArrowUp", "PageDown", "PageUp" ];

/** The rows of the collapsed groups while they are expanded. */
const NO_GROUPS: readonly RowGroup[] = [];

interface TimelineGroupViewProps<T> {
    group: TimelineGroup<T>;
    part: DrawnGroup;
    headerId: string;
    headingLevel: 2 | 3 | 4 | 5 | 6;
    /** The number of the group's first item, and its row. */
    firstItem: number;
    firstItemRow: number;
    activeItem: number;
    lastItem: number;
    hasTime: boolean;
    renderItem: (item: TimelineItem<T>) => ComponentChildren;
    rows: RowWindow;
}

/** A group: its header, which is sticky inside it, and its drawn items between two spacers. */
function TimelineGroupView<T>({
    group, part, headerId, headingLevel, firstItem, firstItemRow, activeItem, lastItem, hasTime,
    renderItem, rows
}: TimelineGroupViewProps<T>) {
    const headerRef = useCallback((element: HTMLHeadingElement | null) => (element
        ? rows.registerHeader(group.key, element)
        : undefined), [ rows, group.key ]);
    const Heading = `h${headingLevel}` as "h3";
    const items: JSX.Element[] = [];
    for (let row = part.from; row < part.until; row++) {
        const position = row - firstItemRow;
        const item = group.items[position];
        items.push(
            <TimelineRow
                key={item.key}
                item={item}
                position={position + 1}
                setSize={group.items.length}
                isActive={firstItem + position === activeItem}
                isLast={firstItem + position === lastItem}
                hasTime={hasTime}
                renderItem={renderItem}
                rows={rows}
            />
        );
    }

    return (
        <div className="timeline-group">
            <Heading
                ref={headerRef}
                id={headerId}
                className={clsx("timeline-header", firstItemRow === 1 && "timeline-header-first")}
            >{group.label}</Heading>
            <div className="timeline-spacer" style={{ height: `${part.before}px` }} />
            <ol className="timeline-items" aria-labelledby={headerId}>{items}</ol>
            <div className="timeline-spacer" style={{ height: `${part.after}px` }} />
        </div>
    );
}

interface TimelineRowProps<T> {
    item: TimelineItem<T>;
    /** The place of the item in its group, from 1, and the size of the group. */
    position: number;
    setSize: number;
    isActive: boolean;
    isLast: boolean;
    hasTime: boolean;
    renderItem: (item: TimelineItem<T>) => ComponentChildren;
    rows: RowWindow;
}

/** A row renders again only when its item, `renderItem` or one of its flags changes. */
const TimelineRow = memo(TimelineRowView) as typeof TimelineRowView;

function TimelineRowView<T>({
    item, position, setSize, isActive, isLast, hasTime, renderItem, rows
}: TimelineRowProps<T>) {
    const ref = useCallback((element: HTMLLIElement | null) => (element
        ? rows.registerItem(item.key, element)
        : undefined), [ rows, item.key ]);
    return (
        <li
            ref={ref}
            className={clsx("timeline-item", isLast && "timeline-item-last", item.className)}
            tabIndex={isActive ? 0 : -1}
            aria-posinset={position}
            aria-setsize={setSize}
        >
            <span className={clsx("timeline-dot", item.dotClass)} />
            {hasTime && <span className="timeline-time" title={item.timeTitle}>{item.time}</span>}
            <div className="timeline-body">{renderItem(item)}</div>
        </li>
    );
}

interface TimelineHeadersProps<T> {
    groups: TimelineGroup<T>[];
    /** The drawn part of the one group of the collapsed rows, whose items are the headers. */
    part: DrawnGroup;
    headingLevel: 2 | 3 | 4 | 5 | 6;
    activeItem: number;
    rows: RowWindow;
}

/** The drawn headers of the collapsed groups, between two spacers. */
function TimelineHeaders<T>({
    groups, part, headingLevel, activeItem, rows
}: TimelineHeadersProps<T>) {
    const headers: JSX.Element[] = [];
    for (let row = part.from; row < part.until; row++) {
        const at = rows.model.rowItem[row];
        const group = groups[at];
        headers.push(
            <TimelineHeader
                key={group.key}
                groupKey={group.key}
                label={group.label}
                headingLevel={headingLevel}
                isFirst={at === 0}
                isLast={at === groups.length - 1}
                isActive={at === activeItem}
                rows={rows}
            />
        );
    }

    return (
        <>
            <div className="timeline-spacer" style={{ height: `${part.before}px` }} />
            {headers}
            <div className="timeline-spacer" style={{ height: `${part.after}px` }} />
        </>
    );
}

interface TimelineHeaderProps {
    groupKey: string;
    label: string;
    headingLevel: 2 | 3 | 4 | 5 | 6;
    isFirst: boolean;
    isLast: boolean;
    isActive: boolean;
    rows: RowWindow;
}

/** A header renders again only when its group or one of its flags changes. */
const TimelineHeader = memo(TimelineHeaderView);

/**
 * The header of a collapsed group: a button inside the heading, with a dot on the line, registered
 * as an item row.
 */
function TimelineHeaderView({
    groupKey, label, headingLevel, isFirst, isLast, isActive, rows
}: TimelineHeaderProps) {
    const ref = useCallback((element: HTMLButtonElement | null) => (element
        ? rows.registerItem(groupKey, element)
        : undefined), [ rows, groupKey ]);
    const Heading = `h${headingLevel}` as "h3";
    return (
        <div className="timeline-group">
            <Heading
                className={clsx("timeline-header", isFirst && "timeline-header-first",
                    isLast && "timeline-header-last")}
            >
                <button
                    ref={ref}
                    type="button"
                    className="timeline-header-button"
                    tabIndex={isActive ? 0 : -1}
                    aria-expanded="false"
                >
                    <span className="timeline-dot" />
                    {label}
                </button>
            </Heading>
        </div>
    );
}

interface CollapseOptions {
    /** The state that the consumer gives. */
    isCollapsed: boolean;
    onCollapsedChange?: (isCollapsed: boolean) => void;
    rootRef: RefObject<HTMLElement | null>;
    expandedRows: RowWindow;
    collapsedRows: RowWindow;
}

/**
 * Whether the groups are collapsed: the given state, or the state of the last switch of the
 * timeline, until the given state changes. A switch sets the target of the rows that it shows, and
 * the focus goes there when the timeline has it.
 */
function useCollapse({
    isCollapsed, onCollapsedChange, rootRef, expandedRows, collapsedRows
}: CollapseOptions) {
    const stateRef = useRef({ given: isCollapsed, isCollapsed });
    const [ , redraw ] = useState(0);

    /**
     * The target at a client y, or at the top of the view without one: the group there, whose
     * header keeps its place while collapsed, or the header there, which goes to the top.
     */
    const getPointTarget = (toCollapsed: boolean, clientY?: number): RowTarget | null => {
        if (toCollapsed) {
            const anchor = expandedRows.getGroupAnchor(clientY);
            return anchor && { key: anchor.key, align: anchor.align };
        }
        const key = collapsedRows.getItemKeyAt(clientY);
        return key === null ? null : { key, isGroup: true };
    };

    const aim = (toCollapsed: boolean, target: RowTarget | null) => {
        const isFocusInside = !!rootRef.current?.contains(document.activeElement);
        const rows = toCollapsed ? collapsedRows : expandedRows;
        rows.setActivationTarget(target && { ...target, focus: target.focus || isFocusInside });
    };

    if (stateRef.current.given !== isCollapsed) {
        if (stateRef.current.isCollapsed !== isCollapsed) {
            aim(isCollapsed, getPointTarget(isCollapsed));
        }
        stateRef.current = { given: isCollapsed, isCollapsed };
    }

    /** Collapses or expands the groups. Returns false when they already are. */
    const switchTo = (toCollapsed: boolean, target: RowTarget | null) => {
        if (stateRef.current.isCollapsed === toCollapsed) return false;
        aim(toCollapsed, target);
        stateRef.current = { ...stateRef.current, isCollapsed: toCollapsed };
        redraw((count) => count + 1);
        onCollapsedChange?.(toCollapsed);
        return true;
    };

    /** Collapses or expands the groups at the group or the header at a client y. */
    const switchAt = (toCollapsed: boolean, clientY: number) => {
        if (stateRef.current.isCollapsed === toCollapsed) return;
        switchTo(toCollapsed, getPointTarget(toCollapsed, clientY));
    };

    return { isCollapsed: stateRef.current.isCollapsed, switchTo, switchAt };
}

/** The items under the headers of a range of collapsed groups, numbered through all groups. */
function toItemRange(model: RowModel, range: TimelineRange): TimelineRange {
    const getEnd = (group: number) => (group + 1 < model.groupFirstItem.length
        ? model.groupFirstItem[group + 1]
        : model.itemCount);
    const firstItem = Math.min(model.groupFirstItem[range.firstItem], model.itemCount - 1);
    return {
        firstItem,
        lastItem: Math.max(firstItem, getEnd(range.lastItem) - 1),
        itemCount: model.itemCount,
        reachableCount: getEnd(range.reachableCount - 1)
    };
}

/** The number of items in the last groups, which the cap of the collapsed groups leaves out. */
function countHiddenItems(model: RowModel, hiddenGroups: number) {
    if (hiddenGroups === 0) return 0;
    return model.itemCount - model.groupFirstItem[model.groupFirstItem.length - hiddenGroups];
}

/**
 * Whether a click inside a row landed inside one of its controls, enabled or not, or inside the
 * label of a control, which the browser then clicks too.
 */
function isInsideControl(target: EventTarget | null, row: HTMLElement) {
    if (!(target instanceof Element)) return false;
    const control = target.closest(ACTING_ELEMENTS);
    if (control && control !== row && row.contains(control)) return true;
    const label = target.closest("label");
    return !!label && row.contains(label) && label.control !== null;
}

/** Whether a control of a row keeps the step keys for itself: a text field or a list. */
function keepsKeys(target: HTMLElement) {
    return target.matches("textarea, select, [contenteditable]:not([contenteditable='false']), "
        + "input:not([type='checkbox']):not([type='button']):not([type='submit'])"
        + ":not([type='reset'])");
}
