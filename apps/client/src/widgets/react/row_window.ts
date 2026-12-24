/**
 * Draws only the rows of a long timeline that are near the view, keeps the view in place while
 * rows change height, and caps the timeline below the height that the browser can scroll.
 *
 * The rows are one sequence: a row per group header and a row per item. `HeightIndex` keeps their
 * heights in a Fenwick tree, so the window and the place of any row cost O(log n).
 */

import type { RefObject } from "preact";
import { flushSync } from "preact/compat";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import { isMotionDisabled, stepSpring } from "./SwipePages";
import type { TimelineRange } from "./Timeline";

/** The px drawn past each edge of the view, so a scroll has rows ready. */
export const OVERSCAN = 800;

/** The edges of the window move in steps of this many rows. */
export const CHUNK = 25;

/** The item rows measured before their mean replaces the nominal height. */
export const ESTIMATE_SAMPLE = 12;

/** Above this many rows, only the rows near the view are drawn. */
export const WINDOW_THRESHOLD = 1000;

/** The tallest timeline, whatever the browser can lay out. */
export const MAX_HEIGHT = 16_000_000;

/**
 * The room kept below the browser's height limit: for the notice, the content around the timeline
 * and rows drawn taller than their estimate.
 */
export const CAP_MARGIN = 100_000;

/** Below this height, no browser limit applies at any zoom up to 16, so none is measured. */
export const CAP_CHECK_FROM = 1_000_000;

/** The height of an item row before 12 item rows are measured. */
export const NOMINAL_ITEM_HEIGHT = 44;

/** The height of a header before a header is measured. */
export const NOMINAL_HEADER_HEIGHT = 49;

/** The px that a revealed row or control keeps from the stuck header and the bottom edge. */
export const REVEAL_MARGIN = 3;

/** How much of a row can be under the stuck header while the row still counts as seen whole. */
const ANCHOR_SLACK = 1;

/** The steps of a 32-bit float that a reported position must be away to be the user's scroll. */
const TOLERANCE_STEPS = 5;

/** The longest smooth scroll, in ms. After it, the view jumps to the item. */
const GLIDE_MAX_DURATION = 1500;

/** The time step of the first frame of a smooth scroll, in ms. */
const GLIDE_FIRST_STEP = 16;

/** The longest time step of a smooth scroll, in ms, so a paused tab does not jump. */
const GLIDE_MAX_STEP = 50;

/** The speed, in px per ms, below which a smooth scroll that reached its item ends. */
const GLIDE_SETTLE_VELOCITY = 0.02;

/** A group of the timeline, as the row model needs it. */
export interface RowGroup {
    key: string;
    items: readonly { key: string }[];
}

/** The rows of a timeline, in document order. */
export interface RowModel {
    rowCount: number;
    itemCount: number;
    /** The group of each row. */
    rowGroup: Int32Array;
    /** The item of each row, or -1 for a header. */
    rowItem: Int32Array;
    /** The row of each group's header. */
    groupHeaderRow: Int32Array;
    /** The first item of each group. */
    groupFirstItem: Int32Array;
    /** The row of each item. Items are numbered through the groups, from 0. */
    itemRow: Int32Array;
    /** The item of each item key. */
    itemIndex: Map<string, number>;
    /** The group of each group key. */
    groupIndex: Map<string, number>;
}

/** The rows from `from` to `until - 1`. */
export interface RowRange {
    from: number;
    until: number;
}

/** The first and the last item that show between the stuck header and the bottom edge. */
export interface VisibleItems {
    firstItem: number;
    lastItem: number;
}

/** A Fenwick tree over the row heights: prefix sums and offset lookups in O(log n). */
export class HeightIndex {
    readonly count: number;
    readonly heights: Float64Array;
    private readonly tree: Float64Array;
    private readonly top: number;

    constructor(count: number) {
        this.count = count;
        this.heights = new Float64Array(count);
        this.tree = new Float64Array(count + 1);
        let top = 1;
        while (top * 2 <= count) top *= 2;
        this.top = top;
    }

    /** Sets every height. `heightOf` can read the old height of the row it is asked for. */
    fill(heightOf: (row: number) => number) {
        const { tree, heights, count } = this;
        tree.fill(0);
        for (let i = 0; i < count; i++) {
            heights[i] = heightOf(i);
            tree[i + 1] = heights[i];
        }
        for (let i = 1; i <= count; i++) {
            const parent = i + (i & -i);
            if (parent <= count) tree[parent] += tree[i];
        }
    }

    /** Changes the height of one row, and returns by how much it changed. */
    set(row: number, height: number) {
        const delta = height - this.heights[row];
        if (delta === 0) return 0;
        this.heights[row] = height;
        for (let i = row + 1; i <= this.count; i += i & -i) this.tree[i] += delta;
        return delta;
    }

    /** The offset of the row's top edge: the sum of the heights before it. */
    offsetOf(row: number) {
        let sum = 0;
        for (let i = row; i > 0; i -= i & -i) sum += this.tree[i];
        return sum;
    }

    get total() {
        return this.offsetOf(this.count);
    }

    /** The row that covers `offset`, clamped to the rows that exist, or -1 without rows. */
    rowAt(offset: number) {
        let position = 0;
        let rest = offset;
        for (let step = this.top; step > 0; step >>= 1) {
            const next = position + step;
            if (next <= this.count && this.tree[next] <= rest) {
                position = next;
                rest -= this.tree[next];
            }
        }
        return Math.min(position, this.count - 1);
    }
}

/** Builds the rows of `groups`: a header row for each group, then a row for each of its items. */
export function buildRowModel(groups: readonly RowGroup[]): RowModel {
    let itemCount = 0;
    for (const group of groups) itemCount += group.items.length;
    const rowCount = groups.length + itemCount;
    const model: RowModel = {
        rowCount,
        itemCount,
        rowGroup: new Int32Array(rowCount),
        rowItem: new Int32Array(rowCount),
        groupHeaderRow: new Int32Array(groups.length),
        groupFirstItem: new Int32Array(groups.length),
        itemRow: new Int32Array(itemCount),
        itemIndex: new Map(),
        groupIndex: new Map()
    };

    let row = 0;
    let item = 0;
    for (const [ g, group ] of groups.entries()) {
        model.groupHeaderRow[g] = row;
        model.groupFirstItem[g] = item;
        model.groupIndex.set(group.key, g);
        model.rowGroup[row] = g;
        model.rowItem[row] = -1;
        row++;
        for (const { key } of group.items) {
            model.rowGroup[row] = g;
            model.rowItem[row] = item;
            model.itemRow[item] = row;
            model.itemIndex.set(key, item);
            row++;
            item++;
        }
    }
    return model;
}

/** The row after the last row of a group. */
export function getGroupEndRow(model: RowModel, group: number) {
    const isLast = group + 1 >= model.groupHeaderRow.length;
    return isLast ? model.rowCount : model.groupHeaderRow[group + 1];
}

/** The height of the header of the row's group. */
export function getHeaderHeight(model: RowModel, index: HeightIndex, row: number) {
    return index.heights[model.groupHeaderRow[model.rowGroup[row]]];
}

/**
 * The rows to draw for a scroll position: those within `OVERSCAN` of the view, rounded outwards to
 * whole chunks, so a scroll by one row changes nothing. `base` is where the first row starts in the
 * scroller's content, and `reachableRows` the rows that the cap lets in.
 */
export function computeRowWindow(
    index: HeightIndex, scrollTop: number, base: number, viewHeight: number, reachableRows: number
): RowRange {
    if (reachableRows <= 0) return { from: 0, until: 0 };
    const top = scrollTop - base - OVERSCAN;
    const bottom = scrollTop - base + viewHeight + OVERSCAN;
    const first = Math.min(index.rowAt(Math.max(0, top)), reachableRows - 1);
    const last = Math.min(index.rowAt(Math.max(0, bottom)), reachableRows - 1);
    return {
        from: Math.floor(first / CHUNK) * CHUNK,
        until: Math.min(reachableRows, Math.ceil((last + 1) / CHUNK) * CHUNK)
    };
}

/** A group that has rows in the window, with the heights of the spacers around its drawn items. */
export interface DrawnGroup {
    group: number;
    /** The item rows drawn, from `from` to `until - 1`. */
    from: number;
    until: number;
    /** The height of the group's items before and after the drawn ones. */
    before: number;
    after: number;
}

/** What the window draws: the groups, and the spacers for the groups before and after them. */
export interface DrawnRows {
    top: number;
    groups: DrawnGroup[];
    bottom: number;
}

/**
 * The groups to draw for a window, each always with its header, and the heights of the four kinds
 * of spacer. Together they are as tall as the rows that the cap lets in.
 */
export function getDrawnRows(
    model: RowModel, index: HeightIndex, range: RowRange, reachableRows: number
): DrawnRows {
    if (range.until <= range.from) {
        return { top: 0, groups: [], bottom: index.offsetOf(reachableRows) };
    }
    const firstGroup = model.rowGroup[range.from];
    const lastGroup = model.rowGroup[range.until - 1];
    const groups: DrawnGroup[] = [];
    for (let group = firstGroup; group <= lastGroup; group++) {
        const firstItemRow = model.groupHeaderRow[group] + 1;
        const endRow = Math.min(getGroupEndRow(model, group), reachableRows);
        const from = Math.max(range.from, firstItemRow);
        const until = Math.max(from, Math.min(range.until, endRow));
        groups.push({
            group,
            from,
            until,
            before: index.offsetOf(from) - index.offsetOf(firstItemRow),
            after: index.offsetOf(endRow) - index.offsetOf(until)
        });
    }
    const drawnEnd = Math.min(getGroupEndRow(model, lastGroup), reachableRows);
    return {
        top: index.offsetOf(model.groupHeaderRow[firstGroup]),
        groups,
        bottom: index.offsetOf(reachableRows) - index.offsetOf(drawnEnd)
    };
}

/** The key of an item. */
export function getItemKey(model: RowModel, groups: readonly RowGroup[], item: number) {
    const group = model.rowGroup[model.itemRow[item]];
    return groups[group].items[item - model.groupFirstItem[group]].key;
}

/** The heights that rows of a timeline measured, and its data. */
export interface MeasuredRows {
    model: RowModel;
    groups: readonly RowGroup[];
    index: HeightIndex;
    measured: Uint8Array;
}

/**
 * Builds the heights of a new model: a row takes the height that `old` measured for its key, an
 * item's or a group's, and otherwise the estimate. Returns the index and the rows it measured.
 */
export function carryHeights(
    old: MeasuredRows, model: RowModel, groups: readonly RowGroup[], itemEstimate: number,
    headerEstimate: number
) {
    const itemHeights = new Map<string, number>();
    const headerHeights = new Map<string, number>();
    for (let row = 0; row < old.model.rowCount; row++) {
        if (!old.measured[row]) continue;
        const group = old.model.rowGroup[row];
        const item = old.model.rowItem[row];
        if (item < 0) {
            headerHeights.set(old.groups[group].key, old.index.heights[row]);
        } else {
            itemHeights.set(getItemKey(old.model, old.groups, item), old.index.heights[row]);
        }
    }

    const index = new HeightIndex(model.rowCount);
    const measured = new Uint8Array(model.rowCount);
    index.fill((row) => {
        const group = model.rowGroup[row];
        const item = model.rowItem[row];
        const height = item < 0
            ? headerHeights.get(groups[group].key)
            : itemHeights.get(getItemKey(model, groups, item));
        if (height === undefined) return item < 0 ? headerEstimate : itemEstimate;
        measured[row] = 1;
        return height;
    });
    return { index, measured };
}

/**
 * The item that takes the place of an item that a change of the data removed: the first item after
 * it in the old order that the new data still has, or else the last one before it. Returns its key,
 * or null when none is left.
 */
export function findSurvivingItem(
    oldModel: RowModel, oldGroups: readonly RowGroup[], key: string, newModel: RowModel
) {
    const at = oldModel.itemIndex.get(key);
    if (at === undefined) return null;
    for (let item = at + 1; item < oldModel.itemCount; item++) {
        const candidate = getItemKey(oldModel, oldGroups, item);
        if (newModel.itemIndex.has(candidate)) return candidate;
    }
    for (let item = at - 1; item >= 0; item--) {
        const candidate = getItemKey(oldModel, oldGroups, item);
        if (newModel.itemIndex.has(candidate)) return candidate;
    }
    return null;
}

/**
 * The group whose header is stuck at the top of the view: the next group's header takes its place
 * once its top edge reaches the top of the view. While the timeline starts below the top, the
 * first group. Only for a model with rows. `viewTop` is the scroll position less where the timeline
 * starts.
 */
export function getStuckGroup(model: RowModel, index: HeightIndex, viewTop: number) {
    return model.rowGroup[index.rowAt(Math.max(0, viewTop))];
}

/**
 * The bottom edge of the header that is stuck at the top of the view, as an offset in the timeline.
 * The next group pushes the header out, so the edge is never past the end of the header's group.
 * `viewTop` is the scroll position less where the timeline starts.
 */
export function getHeaderLine(model: RowModel, index: HeightIndex, viewTop: number) {
    if (model.rowCount === 0) return Math.max(0, viewTop);
    const group = getStuckGroup(model, index, viewTop);
    const headerBottom = viewTop + index.heights[model.groupHeaderRow[group]];
    return Math.max(0, Math.min(headerBottom, index.offsetOf(getGroupEndRow(model, group))));
}

/**
 * The row that a correction of the scroll position keeps in place: the first row that the reader
 * sees whole below the stuck header, with 1 px of slack. A row that covers the header's edge gives
 * way to the next row, unless that row starts below the view.
 */
export function getAnchorRow(
    model: RowModel, index: HeightIndex, viewTop: number, viewHeight: number
) {
    if (model.rowCount === 0) return -1;
    const line = getHeaderLine(model, index, viewTop);
    const row = index.rowAt(line);
    if (row === model.rowCount - 1 || index.offsetOf(row) >= line - ANCHOR_SLACK) return row;
    return index.offsetOf(row + 1) < viewTop + viewHeight ? row + 1 : row;
}

/** Whether a part of the row shows between the stuck header and the bottom edge of the view. */
export function isRowInView(
    model: RowModel, index: HeightIndex, row: number, viewTop: number, viewHeight: number
) {
    const top = index.offsetOf(row);
    return top + index.heights[row] > getHeaderLine(model, index, viewTop)
        && top < viewTop + viewHeight;
}

/**
 * The items that show between the stuck header and the bottom edge of the view, or null when none
 * does, as while the timeline is above or below the view.
 */
export function getVisibleItems(
    model: RowModel, index: HeightIndex, viewTop: number, viewHeight: number, reachableRows: number
): VisibleItems | null {
    if (reachableRows <= 0) return null;
    const line = getHeaderLine(model, index, viewTop);
    const viewBottom = viewTop + viewHeight;
    let first = index.rowAt(line);
    if (index.offsetOf(first) + index.heights[first] <= line + 0.5) first++;
    first = findItemRow(model, first, 1, reachableRows);
    if (first < 0 || index.offsetOf(first) >= viewBottom - 0.5) return null;
    const last = findItemRow(model,
        Math.min(index.rowAt(Math.max(0, viewBottom - 0.5)), reachableRows - 1), -1);
    return { firstItem: model.rowItem[first], lastItem: model.rowItem[Math.max(first, last)] };
}

/** The nearest item row from `row` in a direction, `row` included, or -1 if there is none. */
export function findItemRow(
    model: RowModel, row: number, direction: 1 | -1, limit = model.rowCount
) {
    for (let at = row; at >= 0 && at < limit; at += direction) {
        if (model.rowItem[at] >= 0) return at;
    }
    return -1;
}

/** The last item that the cap lets in, or -1 if there is none. */
export function getLastReachableItem(model: RowModel, reachableRows: number) {
    const row = findItemRow(model, reachableRows - 1, -1);
    return row < 0 ? -1 : model.rowItem[row];
}

/**
 * The scroll position that brings a span of the content, `top` to `bottom` in the scroller's
 * coordinates, clear of the stuck header and of the bottom edge by the smallest scroll, or null
 * when it is clear. A span taller than that band fills it instead: its nearer edge goes to the
 * band's edge, and a span that already fills the band stays.
 */
export function getRevealPosition(
    top: number, bottom: number, scrollTop: number, viewHeight: number, headerHeight: number
) {
    const bandTop = scrollTop + headerHeight + REVEAL_MARGIN;
    const bandBottom = scrollTop + viewHeight - REVEAL_MARGIN;
    const toTop = top - headerHeight - REVEAL_MARGIN;
    const toBottom = bottom - viewHeight + REVEAL_MARGIN;
    if (bottom - top <= bandBottom - bandTop) {
        if (top < bandTop) return toTop;
        if (bottom > bandBottom) return toBottom;
        return null;
    }
    if (top > bandTop) return toTop;
    if (bottom < bandBottom) return toBottom;
    return null;
}

/**
 * The distance that Page Down (1) or Page Up (-1) scrolls inside the item's row while the row is
 * taller than the band and its far edge is not in it: up to a page, the view less the stuck header.
 * 0 once that edge is in the band.
 */
export function getPageScroll(
    model: RowModel, index: HeightIndex, item: number, viewTop: number, viewHeight: number,
    direction: 1 | -1
) {
    const row = model.itemRow[item];
    const headerHeight = getHeaderHeight(model, index, row);
    const bandTop = viewTop + headerHeight + REVEAL_MARGIN;
    const bandBottom = viewTop + viewHeight - REVEAL_MARGIN;
    const top = index.offsetOf(row);
    const bottom = top + index.heights[row];
    if (bottom - top <= bandBottom - bandTop) return 0;
    const rest = direction > 0 ? bottom - bandBottom : bandTop - top;
    return rest > 0.5 ? direction * Math.min(viewHeight - headerHeight, rest) : 0;
}

/**
 * The item for Page Down (1) or Page Up (-1): a page further from the part of the item's row that
 * is in view, and at least the next item.
 */
export function getPageItem(
    model: RowModel, index: HeightIndex, item: number, viewTop: number, viewHeight: number,
    direction: 1 | -1
) {
    const row = model.itemRow[item];
    const headerHeight = getHeaderHeight(model, index, row);
    const top = index.offsetOf(row);
    const from = direction > 0 ? Math.max(top, viewTop + headerHeight) : top;
    const target = index.rowAt(Math.max(0, from + direction * (viewHeight - headerHeight)));
    const found = findItemRow(model, target, direction);
    const itemRow = found >= 0 ? found : findItemRow(model, target, direction > 0 ? -1 : 1);
    const next = itemRow >= 0 ? model.rowItem[itemRow] : item;
    return next === item ? item + direction : next;
}

/** The scroll position that the timeline asked for last, and what the browser reported then. */
export interface ScrollRecord {
    asked: number;
    seen: number;
}

/** The scroll position as the browser has it now. */
export interface ScrollState {
    reported: number;
    /** The position at the last `scroll` event, or right after the timeline's last write. */
    lastScrolled: number;
    /** The largest scroll position: the scroll height less the client height. */
    rangeEnd: number;
}

/** Where a correction of the scroll position starts. */
export interface CorrectionStart {
    position: number;
    /** Whether the browser moved the position to the end of a range that got shorter. */
    isAfterClamp: boolean;
}

/** Records a write of the scroll position. A position outside the range is limited to it. */
export function recordScroll(asked: number, seen: number, rangeEnd: number): ScrollRecord {
    return { asked: asked < 0 || asked > rangeEnd - 1 ? seen : asked, seen };
}

/** The distance between two neighboring 32-bit floats at a scroll position, in px. */
export function getFloatStep(position: number) {
    return 2 ** (Math.floor(Math.log2(Math.max(1, position))) - 23);
}

/**
 * How far a reported position must be from the recorded one to be a scroll of the user: 5 float
 * steps, and at least 1 px. Firefox reports positions that nobody changed up to 3 steps away.
 */
export function getScrollTolerance(position: number) {
    return Math.max(1, TOLERANCE_STEPS * getFloatStep(position));
}

/** Whether a position is at the end of the scroll range. */
export function isAtRangeEnd(position: number, rangeEnd: number) {
    return position >= rangeEnd - 1;
}

/**
 * Whether the view is somewhere else than the timeline put it. A position that the browser moved to
 * the end of a range that got shorter is not a scroll of the user, while the last `scroll` event
 * still reported the recorded position.
 */
export function hasUserScrolled(record: ScrollRecord | null, state: ScrollState) {
    if (!record) return true;
    const { reported, lastScrolled, rangeEnd } = state;
    const tolerance = getScrollTolerance(reported);
    if (Math.abs(reported - record.seen) < tolerance) return false;
    const isMovedByBrowser = reported < record.seen && isAtRangeEnd(reported, rangeEnd)
        && Math.abs(lastScrolled - record.seen) < tolerance;
    return !isMovedByBrowser;
}

/**
 * Where a correction starts: the position that the timeline asked for, while the browser still
 * reports it, or else the reported one. After the browser moved the position to the end of a
 * range that got shorter, it is the position before that move.
 */
export function getCorrectionStart(
    record: ScrollRecord | null, state: ScrollState
): CorrectionStart {
    if (record && !hasUserScrolled(record, state)) {
        const isAfterClamp = Math.abs(state.reported - record.seen)
            >= getScrollTolerance(state.reported);
        return { position: record.asked, isAfterClamp };
    }
    if (isMovedToRangeEnd(state)) return { position: state.lastScrolled, isAfterClamp: true };
    const { reported } = state;
    return { position: reported, isAfterClamp: false };
}

/**
 * The position of the last `scroll` event after one that reports `reported`. The event of the
 * browser's move to the end of a range that got shorter keeps the position before the move: it
 * can come before the observer reports the heights that made the range shorter.
 */
export function getLastScrolled(previous: number, reported: number, rangeEnd: number) {
    return reported < previous && isAtRangeEnd(reported, rangeEnd) ? previous : reported;
}

/**
 * Whether the browser moved the position to the end of a range that got shorter. When the timeline
 * itself made it shorter, by the cap or a taller scroller, no correction follows, and the position
 * becomes its own.
 */
export function isMovedToRangeEnd(state: ScrollState) {
    return isAtRangeEnd(state.reported, state.rangeEnd)
        && state.lastScrolled - state.reported >= getScrollTolerance(state.reported);
}

/**
 * The rows that fit under the cap: the smaller of `MAX_HEIGHT` and the browser's limit less
 * `CAP_MARGIN`. Every row while the timeline is shorter than `CAP_CHECK_FROM` or the limit is not
 * measured.
 */
export function getReachableRows(index: HeightIndex, heightLimit: number | null) {
    const total = index.total;
    if (total <= CAP_CHECK_FROM || heightLimit === null) return index.count;
    const cap = Math.min(MAX_HEIGHT, heightLimit - CAP_MARGIN);
    return total <= cap ? index.count : Math.max(0, index.rowAt(cap));
}

/**
 * The tallest element that the browser lays out at its height inside `root`, under the zoom
 * that applies there. Chromium and WebKit lay out a taller one at the limit, and Firefox with a
 * height of 0. The probe is in a clipping box of no size, so it changes no scroll range.
 */
export function measureHeightLimit(root: HTMLElement) {
    const box = document.createElement("div");
    box.style.cssText = "position:absolute;top:0;left:0;width:0;height:0;"
        + "overflow:hidden;contain:strict";
    const probe = document.createElement("div");
    box.append(probe);
    root.append(box);
    const fits = (height: number) => {
        probe.style.height = `${height}px`;
        return Math.abs(probe.offsetHeight - height) <= 1;
    };
    let low = 0;
    let high = MAX_HEIGHT + CAP_MARGIN;
    if (fits(high)) {
        low = high;
    } else {
        while (high - low > 1000) {
            const middle = Math.floor((low + high) / 2);
            if (fits(middle)) low = middle;
            else high = middle;
        }
    }
    box.remove();
    return low;
}

/** The attribute that names a control of a row, so the control keeps the focus through a change. */
export const ACTION_ATTRIBUTE = "data-timeline-action";

/** The time the scroll must rest before the estimate is settled again, in ms. */
export const ESTIMATE_DELAY = 150;

/** The change of the mean height, as a fraction, that settles the estimate again. */
const ESTIMATE_CHANGE = 0.02;

export interface RowWindowOptions {
    rootRef: RefObject<HTMLElement | null>;
    /** The element that scrolls. Without it, the nearest ancestor that scrolls. */
    scrollElementRef?: RefObject<HTMLElement | null>;
    groups: readonly RowGroup[];
    /** Draws only the rows near the view. Without a value: on above `WINDOW_THRESHOLD` rows. */
    isWindowed?: boolean;
    /** At the start of the list too, items that arrive before the first one keep the view. */
    keepPositionAtStart?: boolean;
    onRangeChange?: (range: TimelineRange) => void;
    /**
     * Whether the timeline draws these rows. On without a value. Rows that become active go to the
     * target of `setActivationTarget()`.
     */
    isActive?: boolean;
    /** Whether the groups show their headers. Without them, a header is a row of 0 px. */
    hasHeaders?: boolean;
    /** The height of an item row while none is measured: `NOMINAL_ITEM_HEIGHT` without a value. */
    itemHeight?: number;
    /** Reports the items in view after each change of the data, also when no row changes size. */
    isReportedOnChange?: boolean;
    /** Called when a scroll of the user puts the header of another group at the top, stuck. */
    onStuckHeaderChange?: () => void;
}

/** Where the view goes, and what takes the focus, when rows become active. */
export interface RowTarget {
    /** The key of an item, or with `isGroup` the key of a group, whose header goes to the top. */
    key: string;
    isGroup?: boolean;
    /** Where an item lands, as in `ScrollToItemOptions`. `nearest` puts it in the center. */
    align?: ScrollToItemOptions["align"];
    /** Whether the item, or the first item of the group, takes the focus. */
    focus?: boolean;
}

export interface ScrollToItemOptions {
    /**
     * Where the item lands: at the top under the stuck header, in the center, with the least
     * scroll that shows it whole (`nearest`, the default), or a number from 0 to 1, the share of
     * the view's height above the item's top, but never less than the stuck header.
     */
    align?: "start" | "center" | "nearest" | number;
    focus?: boolean;
    /**
     * `smooth` moves the view over a few frames, and gives the focus at the end. A scroll of the
     * user or a key stops it. `instant` (the default) jumps, as does `smooth` with
     * `motion-disabled`.
     */
    behavior?: "instant" | "smooth";
}

/** Creates the state of a timeline's rows. A change of the state renders the component again. */
export function useRowWindowState() {
    const [ , setRevision ] = useState(0);
    const rowsRef = useRef<RowWindow | null>(null);
    rowsRef.current ??= new RowWindow(() => setRevision((revision) => revision + 1));
    return rowsRef.current;
}

/**
 * Binds the rows of a timeline to its scroller: which rows to draw, the measurements and the
 * corrections of the scroll position, the cap, and where the focus goes as rows come and go.
 */
export function useRowWindow(rows: RowWindow, options: RowWindowOptions) {
    rows.update(options);
    const isActive = options.isActive ?? true;
    useLayoutEffect(() => rows.connect(), [ rows ]);
    useLayoutEffect(() => (isActive ? rows.attach() : undefined), [ rows, isActive ]);
    useLayoutEffect(() => rows.afterCommit());
}

/** A scroll to an item that waits for the scroller to have a height. */
interface PendingScroll extends ScrollToItemOptions {
    key: string;
}

/** A smooth scroll to an item, with the speed of its spring in px per ms. */
interface Glide {
    key: string;
    align: ScrollToItemOptions["align"];
    focus: boolean;
    velocity: number;
    startTime: number | null;
    lastTime: number | null;
}

/** The focus before a change of the data, to check or give back after the commit. */
interface NotedFocus {
    key: string;
    element: HTMLElement;
    /** The action name of the focused control, null for the row or a control without one. */
    action: string | null;
    /** The item that has the focus after the change: the same one, or the one in its place. */
    survivorKey: string | null;
}

/** What a registered row element is. */
interface RowElement {
    isHeader: boolean;
    key: string;
}

/** The state of `useRowWindow()`, with the methods that the timeline calls. */
export class RowWindow {
    model: RowModel = buildRowModel([]);
    index = new HeightIndex(0);
    /** The rows that are drawn. */
    window: RowRange = { from: 0, until: 0 };
    /** The rows that the cap lets in. */
    reachableRows = 0;
    /** The key of the item that is the tab stop. Null for the first item. */
    activeKey: string | null = null;

    private options: RowWindowOptions = { rootRef: { current: null }, groups: [] };
    private groups: readonly RowGroup[] = [];
    private measured = new Uint8Array(0);
    private measuredSum = 0;
    private measuredCount = 0;
    private itemEstimate = NOMINAL_ITEM_HEIGHT;
    private headerEstimate = NOMINAL_HEADER_HEIGHT;
    private isEstimateSettled = false;
    private isWindowed = false;
    private drawnReach = 0;
    private heightLimit: number | null = null;
    private lastWidth: number | null = null;
    private isScrollerUnbounded = false;

    private root: HTMLElement | null = null;
    private scroller: HTMLElement | null = null;
    private resizeObserver: ResizeObserver | null = null;
    private readonly itemElements = new Map<string, HTMLElement>();
    private readonly headerElements = new Map<string, HTMLElement>();
    private readonly rowElements = new WeakMap<Element, RowElement>();

    private record: ScrollRecord | null = null;
    private lastScrolled = 0;

    /** The item whose row had the focus when the window dropped it. The root has the focus. */
    private parkedKey: string | null = null;
    /** The item that a key moved to, kept clear of the header and the edges until the user acts. */
    private followedKey: string | null = null;
    /** Whether that key was End, whose item is the last one that the cap lets in. */
    private isFollowingEnd = false;
    /** The item that was the last one when End was pressed: End does not go past it. */
    private endBoundKey: string | null = null;

    private pending: PendingScroll | null = null;
    private glide: Glide | null = null;
    private glideFrame: number | undefined;
    private focusKeyAfterCommit: string | null = null;
    private notedFocus: NotedFocus | null = null;
    /** The scroll position that keeps the view on its rows after a change of the data. */
    private shiftTarget: number | null = null;
    private lastReport: TimelineRange | null = null;
    /** Whether a change of the data waits for its report, with `isReportedOnChange`. */
    private isReportDue = false;

    private isActive = true;
    private activationTarget: RowTarget | null = null;

    private estimateTimer: ReturnType<typeof setTimeout> | undefined;
    private scrollerFrame: number | undefined;

    constructor(private readonly requestRender: () => void) {}

    /** Takes the options of a render, and builds the rows again when the data changed. */
    update(options: RowWindowOptions) {
        this.options = options;
        if (options.hasHeaders === false) this.headerEstimate = 0;
        const isActive = options.isActive ?? true;
        const isActivated = isActive && !this.isActive;
        if (!isActive && this.isActive) this.deactivate();
        this.isActive = isActive;
        const isNewData = options.groups !== this.groups;
        if (isNewData) {
            if (options.itemHeight !== undefined && this.measuredCount === 0) {
                this.itemEstimate = options.itemHeight;
            }
            this.rebuild(options.groups, isActive && !isActivated);
        }
        const isWindowed = options.isWindowed ?? this.model.rowCount > WINDOW_THRESHOLD;
        const isWindowChanged = isNewData || isWindowed !== this.isWindowed;
        this.isWindowed = isWindowed;
        if (isActivated) {
            this.activate();
        } else if (isActive && isWindowChanged) {
            this.window = this.computeWindow(this.shiftTarget ?? this.getScrollTop());
            this.drawnReach = this.reachableRows;
        }
    }

    /** Sets where the view goes, and what takes the focus, when these rows become active. */
    setActivationTarget(target: RowTarget | null) {
        this.activationTarget = target;
    }

    /** Finds the root and the scroller. Returns the function that clears them. */
    connect() {
        const root = this.options.rootRef.current;
        if (!root) return undefined;
        const namedScroller = this.options.scrollElementRef?.current ?? null;
        const scroller = namedScroller ?? findScroller(root);
        this.root = root;
        this.scroller = scroller;
        // Firefox makes a scroller a tab stop of its own, before the timeline.
        const isTabIndexOwned = !!namedScroller && !namedScroller.hasAttribute("tabindex");
        if (isTabIndexOwned) scroller.tabIndex = -1;
        return () => {
            if (isTabIndexOwned) scroller.removeAttribute("tabindex");
            this.root = null;
            this.scroller = null;
        };
    }

    /** Starts to observe the scroller and the rows. Returns the function that stops it. */
    attach() {
        const { root, scroller } = this;
        if (!root || !scroller) return undefined;
        this.lastScrolled = scroller.scrollTop;
        // The position of the target that `activate()` found.
        if (this.shiftTarget !== null) {
            this.setScrollTop(this.shiftTarget);
            this.shiftTarget = null;
        }
        this.checkScroller();
        const resizeObserver = new ResizeObserver(this.onResize);
        this.resizeObserver = resizeObserver;
        resizeObserver.observe(root);
        for (const element of [ ...this.headerElements.values(), ...this.itemElements.values() ]) {
            resizeObserver.observe(element);
        }
        // Read in the next frame: rows drawn in the observer's own pass get no measurement in it.
        const scrollerObserver = new ResizeObserver(() => {
            this.scrollerFrame ??= requestAnimationFrame(this.onScrollerResize);
        });
        scrollerObserver.observe(scroller);
        const isDocument = scroller === document.scrollingElement;
        const scrollTarget: EventTarget = isDocument ? window : scroller;
        scrollTarget.addEventListener("scroll", this.onScroll, { passive: true });
        window.addEventListener("resize", this.onWindowResize);
        window.addEventListener("pointerdown", this.onPress, true);

        this.window = this.computeWindow(scroller.scrollTop);
        this.drawnReach = this.reachableRows;
        this.requestRender();

        return () => {
            resizeObserver.disconnect();
            scrollerObserver.disconnect();
            scrollTarget.removeEventListener("scroll", this.onScroll);
            window.removeEventListener("resize", this.onWindowResize);
            window.removeEventListener("pointerdown", this.onPress, true);
            clearTimeout(this.estimateTimer);
            if (this.scrollerFrame !== undefined) cancelAnimationFrame(this.scrollerFrame);
            this.scrollerFrame = undefined;
            this.stopGlide();
            this.resizeObserver = null;
        };
    }

    /** Runs after each commit: the correction of a change of the data, and the focus. */
    afterCommit() {
        if (!this.isActive) return;
        const target = this.shiftTarget;
        this.shiftTarget = null;
        if (target !== null) this.setScrollTop(target);
        this.restoreFocusAfterChange();
        const focusKey = this.focusKeyAfterCommit;
        this.focusKeyAfterCommit = null;
        if (focusKey !== null) this.itemElements.get(focusKey)?.focus({ preventScroll: true });
        this.restoreParkedFocus();
        if (this.isReportDue) {
            this.isReportDue = false;
            // After the layout effects of the consumer, which can scroll the list.
            queueMicrotask(() => {
                if (this.isActive) this.reportRange();
            });
        }
    }

    /** Registers the element of an item row. Returns the function that unregisters it. */
    registerItem(key: string, element: HTMLElement) {
        return this.register(this.itemElements, false, key, element);
    }

    /** Registers the element of a group header. Returns the function that unregisters it. */
    registerHeader(key: string, element: HTMLElement) {
        return this.register(this.headerElements, true, key, element);
    }

    /** The groups to draw, and the heights of the spacers. */
    getDrawnRows() {
        return getDrawnRows(this.model, this.index, this.window, this.reachableRows);
    }

    /** The item that is the tab stop. */
    getActiveItem() {
        const item = this.activeKey === null ? undefined : this.model.itemIndex.get(this.activeKey);
        return item ?? 0;
    }

    /** The number of items that the cap leaves out. */
    getHiddenItemCount() {
        return this.model.itemCount - (this.getLastReachableItem() + 1);
    }

    getLastReachableItem() {
        return getLastReachableItem(this.model, this.reachableRows);
    }

    /** The element of the item row that contains `target`, if it is drawn. */
    findItemElement(target: EventTarget | null) {
        let element = target instanceof Element ? target : null;
        while (element && element !== this.root) {
            const info = this.rowElements.get(element);
            if (info && !info.isHeader && this.itemElements.get(info.key) === element) {
                return element as HTMLElement;
            }
            element = element.parentElement;
        }
        return null;
    }

    /** The item of a row element. */
    getItemOf(element: Element) {
        const info = this.rowElements.get(element);
        return info && !info.isHeader ? this.model.itemIndex.get(info.key) : undefined;
    }

    /** The height of a header: the last one measured, or the nominal height. */
    getHeaderEstimate() {
        return this.headerEstimate;
    }

    getScroller() {
        return this.scroller;
    }

    /**
     * The group under a client y, or without one the group at the top of the view, with its
     * header's distance from the top as a share of the view. Null without rows.
     */
    getGroupAnchor(clientY?: number) {
        const viewHeight = this.getViewHeight();
        if (this.model.rowCount === 0 || viewHeight === 0) return null;
        const viewTop = this.getViewTop();
        const at = viewTop + (clientY === undefined ? 0 : this.toViewY(clientY));
        const group = this.model.rowGroup[this.index.rowAt(Math.max(0, at))];
        const headerTop = this.index.offsetOf(this.model.groupHeaderRow[group]);
        return {
            key: this.groups[group].key,
            align: Math.max(0, headerTop - viewTop) / viewHeight
        };
    }

    /** The key of the item under a client y, or without one of the first item seen whole. */
    getItemKeyAt(clientY?: number) {
        if (this.model.itemCount === 0 || !this.scroller) return null;
        if (clientY === undefined) {
            return getItemKey(this.model, this.groups, this.getFirstVisibleItem());
        }
        const at = this.getViewTop() + this.toViewY(clientY);
        const row = Math.min(this.index.rowAt(Math.max(0, at)), this.reachableRows - 1);
        const below = findItemRow(this.model, row, 1, this.reachableRows);
        const itemRow = below >= 0 ? below : findItemRow(this.model, row, -1);
        if (itemRow < 0) return null;
        return getItemKey(this.model, this.groups, this.model.rowItem[itemRow]);
    }

    /** Makes an item the tab stop. */
    setActive(item: number) {
        const key = getItemKey(this.model, this.groups, item);
        if (key === this.activeKey) return;
        this.activeKey = key;
        this.requestRender();
    }

    /** Whether a part of the item's row shows between the stuck header and the bottom edge. */
    isItemInView(item: number) {
        const row = this.model.itemRow[item];
        return isRowInView(this.model, this.index, row, this.getViewTop(), this.getViewHeight());
    }

    /** The first item that the reader sees whole, for a step from a row out of view. */
    getFirstVisibleItem() {
        const anchor = getAnchorRow(this.model, this.index, this.getViewTop(),
            this.getViewHeight());
        const start = Math.min(anchor, this.reachableRows - 1);
        const below = findItemRow(this.model, start, 1, this.reachableRows);
        const row = below >= 0 ? below : findItemRow(this.model, start, -1);
        return row >= 0 ? this.model.rowItem[row] : 0;
    }

    /**
     * Moves the focus to an item for a key: makes it the tab stop, scrolls it clear of the header
     * and the edges, draws its rows and follows it. `isEnd` makes the follow that of End.
     */
    moveTo(item: number, isEnd = false) {
        this.stopGlide();
        const last = this.getLastReachableItem();
        if (last < 0) return;
        const target = Math.max(0, Math.min(last, item));
        const key = getItemKey(this.model, this.groups, target);
        this.isFollowingEnd = isEnd;
        if (!isEnd) this.endBoundKey = null;
        this.activeKey = key;
        this.revealItem(target);
        this.drawWindow(true);
        const element = this.itemElements.get(key);
        if (!element) return;
        element.focus({ preventScroll: true });
        // The row is measured after this frame's layout, and can then be taller than assumed.
        this.followedKey = key;
        // The position that the key ends with is the timeline's own, also without a scroll.
        if (this.hasUserScrolled()) this.takeReportedPosition();
    }

    /** End: the last item that the cap lets in, followed while the data of the press lasts. */
    moveToEnd() {
        const lastItem = this.model.itemCount - 1;
        if (lastItem < 0) return;
        this.endBoundKey = getItemKey(this.model, this.groups, lastItem);
        this.moveTo(this.getLastReachableItem(), true);
    }

    /**
     * The item for Page Down (1) or Page Up (-1) from `item`. Inside a row taller than the view,
     * scrolls by up to a page and returns `item`, while the browser moves the view that way.
     */
    pageStep(item: number, direction: 1 | -1) {
        this.stopGlide();
        const viewTop = this.getViewTop();
        const viewHeight = this.getViewHeight();
        const distance = getPageScroll(this.model, this.index, item, viewTop, viewHeight,
            direction);
        if (distance !== 0) {
            const before = this.getScrollTop();
            this.setScrollTop(before + distance);
            // Far down a list, a browser can be unable to move by what is left of the row.
            if ((this.getScrollTop() - before) * direction > 0) return item;
        }
        return getPageItem(this.model, this.index, item, viewTop, viewHeight, direction);
    }

    /** Shows the stop that Tab focused, a control or the row, and follows it as a key's item. */
    revealStop(stop: HTMLElement, row: HTMLElement, item: number) {
        this.stopGlide();
        if (stop === row) this.revealItem(item);
        else this.revealElement(stop, item);
        this.drawWindow(false);
        this.followedKey = getItemKey(this.model, this.groups, item);
        this.isFollowingEnd = false;
        this.endBoundKey = null;
        if (this.hasUserScrolled()) this.takeReportedPosition();
    }

    /**
     * Gives the focus that a guard took from outside to the active row when a part of it is in
     * view, or else to the first row in view. Firefox scrolls to a guard far down a list before
     * the focus events, so the view first goes back to the position of the last `scroll` event.
     */
    focusFromGuard() {
        const scroller = this.scroller;
        if (!scroller || this.model.itemCount === 0) return;
        this.stopGlide();
        const distance = Math.abs(scroller.scrollTop - this.lastScrolled);
        if (distance >= getScrollTolerance(this.lastScrolled)) this.setScrollTop(this.lastScrolled);
        const item = this.getActiveItem();
        const element = this.itemElements.get(getItemKey(this.model, this.groups, item));
        if (element && this.isItemInView(item)) {
            element.focus({ preventScroll: true });
        } else {
            this.moveTo(this.getFirstVisibleItem());
        }
    }

    /** Ends the follow of a key, for the user's own navigation. */
    endFollow() {
        this.followedKey = null;
        this.isFollowingEnd = false;
        this.endBoundKey = null;
    }

    /**
     * Ends the follow when the focus leaves the timeline. A focus that goes nowhere, as after
     * `blur()`, is checked after the current commit, which can give the focus back by key.
     */
    handleFocusOut(e: FocusEvent) {
        const root = this.root;
        if (!root) return;
        if (e.target === root) this.parkedKey = null;
        const next = e.relatedTarget;
        if (next instanceof Node && root.contains(next)) return;
        if (next) {
            this.endFollow();
            return;
        }
        queueMicrotask(() => {
            if (!root.contains(document.activeElement)) this.endFollow();
        });
    }

    /**
     * Scrolls to an item and can give it the focus. While the scroller has no height, as in a
     * dialog that is not shown yet, the item waits for the first height. Rows that are not active
     * go to the item when they become active.
     */
    scrollToItem(key: string, options: ScrollToItemOptions = {}) {
        if (!this.model.itemIndex.has(key)) return;
        if (!this.isActive) {
            this.activationTarget = { key, align: options.align, focus: options.focus };
            return;
        }
        this.stopGlide();
        const pending = { key, ...options };
        if (!this.scroller || this.scroller.clientHeight === 0) {
            this.pending = pending;
            return;
        }
        this.pending = null;
        this.scrollToItemNow(pending);
    }

    private register(
        elements: Map<string, HTMLElement>, isHeader: boolean, key: string, element: HTMLElement
    ) {
        elements.set(key, element);
        this.rowElements.set(element, { isHeader, key });
        this.resizeObserver?.observe(element);
        return () => {
            this.resizeObserver?.unobserve(element);
            if (elements.get(key) === element) elements.delete(key);
        };
    }

    /** Builds the rows of new data. With `isAnchored`, the rows in view keep their place. */
    private rebuild(groups: readonly RowGroup[], isAnchored: boolean) {
        const old: MeasuredRows = {
            model: this.model, groups: this.groups, index: this.index, measured: this.measured
        };
        const model = buildRowModel(groups);
        const start = isAnchored && this.scroller && old.model.rowCount > 0
            ? this.getCorrectionStart()
            : null;
        const anchor = start ? this.findAnchor(start.position, model) : null;
        this.noteFocus(old, model);

        const carried = carryHeights(old, model, groups, this.itemEstimate, this.headerEstimate);
        this.groups = groups;
        this.model = model;
        this.index = carried.index;
        this.measured = carried.measured;
        this.countMeasured();
        this.keepKeys(old);
        this.lastReport = null;
        this.isReportDue = this.isActive && !!this.options.isReportedOnChange;

        this.shiftTarget = null;
        const row = anchor ? this.findRow(anchor) : undefined;
        if (start && anchor && row !== undefined) {
            const isShifted = start.position > 0 || !!this.options.keepPositionAtStart;
            const shift = isShifted ? this.index.offsetOf(row) - anchor.offset : 0;
            if (shift !== 0 || start.isAfterClamp) this.shiftTarget = start.position + shift;
        }
    }

    /**
     * The row to keep in place through a change of the data, by its key, and its offset now. At
     * the start of the list with `keepPositionAtStart`, it is the first item in view that the new
     * data still has, not the first header: the header's offset does not change when items arrive
     * in its group.
     */
    private findAnchor(position: number, model: RowModel) {
        const viewTop = position - this.getBase();
        const viewHeight = this.getViewHeight();
        const row = getAnchorRow(this.model, this.index, viewTop, viewHeight);
        if (row < 0) return null;
        const visible = row === 0 && this.options.keepPositionAtStart
            ? getVisibleItems(this.model, this.index, viewTop, viewHeight, this.reachableRows)
            : null;
        for (let item = visible?.firstItem ?? 0; visible && item <= visible.lastItem; item++) {
            const key = getItemKey(this.model, this.groups, item);
            if (model.itemIndex.has(key)) {
                const offset = this.index.offsetOf(this.model.itemRow[item]);
                return { isHeader: false, key, offset };
            }
        }
        const item = this.model.rowItem[row];
        const key = item < 0
            ? this.groups[this.model.rowGroup[row]].key
            : getItemKey(this.model, this.groups, item);
        return { isHeader: item < 0, key, offset: this.index.offsetOf(row) };
    }

    private findRow({ isHeader, key }: RowElement) {
        if (isHeader) {
            const group = this.model.groupIndex.get(key);
            return group === undefined ? undefined : this.model.groupHeaderRow[group];
        }
        const item = this.model.itemIndex.get(key);
        return item === undefined ? undefined : this.model.itemRow[item];
    }

    /**
     * Prepares rows that become active: the window and the position of the activation target,
     * which `attach()` scrolls to, and the item that becomes the tab stop or takes the focus.
     * While the scroller has no height, an item target waits as a pending scroll.
     */
    private activate() {
        const target = this.activationTarget;
        this.activationTarget = null;
        const isWaiting = !!target && !target.isGroup
            && (!this.scroller || this.scroller.clientHeight === 0);
        if (target && isWaiting) {
            const align = target.align === "nearest" ? "center" : target.align ?? "center";
            this.pending = { key: target.key, align, focus: target.focus };
        }
        const found = target && !isWaiting ? this.findTarget(target) : null;
        this.shiftTarget = found?.position ?? null;
        this.window = this.computeWindow(found?.position ?? this.getScrollTop());
        this.drawnReach = this.reachableRows;
        if (!target || found?.item === undefined) return;
        const key = getItemKey(this.model, this.groups, found.item);
        this.activeKey = key;
        if (!target.focus) return;
        this.focusKeyAfterCommit = key;
        // The header of a group target stays at the top; an item target is kept in view.
        if (!target.isGroup) this.followedKey = key;
    }

    /** Clears what only drawn rows use: the follow, the parked focus and the pending work. */
    private deactivate() {
        this.endFollow();
        this.stopGlide();
        this.pending = null;
        this.parkedKey = null;
        this.shiftTarget = null;
        this.focusKeyAfterCommit = null;
        this.notedFocus = null;
        this.lastReport = null;
        this.isReportDue = false;
    }

    /**
     * The scroll position of an activation target, and the item that it focuses, if any. Null for
     * a key that the data lacks.
     */
    private findTarget({ key, isGroup, align = "center" }: RowTarget) {
        this.updateReach();
        const { model, index } = this;
        if (isGroup) {
            const group = model.groupIndex.get(key);
            if (group === undefined) return null;
            const headerRow = model.groupHeaderRow[group];
            const hasItems = getGroupEndRow(model, group) > headerRow + 1;
            return {
                position: this.getBase() + index.offsetOf(headerRow),
                item: hasItems ? model.groupFirstItem[group] : undefined
            };
        }
        const item = model.itemIndex.get(key);
        if (item === undefined) return null;
        if (item > this.getLastReachableItem()) {
            return { position: this.getBase() + index.offsetOf(this.reachableRows) };
        }
        const position = this.getAlignedPosition(item, align === "nearest" ? "center" : align);
        return { position, item };
    }

    /** Keeps the active, the parked and the followed item by key through a change of the data. */
    private keepKeys(old: MeasuredRows) {
        const findSurvivor = (key: string | null) => (key === null || this.model.itemIndex.has(key)
            ? key
            : findSurvivingItem(old.model, old.groups, key, this.model));
        this.activeKey = findSurvivor(this.activeKey);
        this.parkedKey = findSurvivor(this.parkedKey);
        const { itemIndex } = this.model;
        const isFollowedGone = this.followedKey !== null && !itemIndex.has(this.followedKey);
        const isBoundGone = this.endBoundKey !== null && !itemIndex.has(this.endBoundKey);
        if (isFollowedGone || isBoundGone) this.endFollow();
    }

    /** Notes the focus before the rows of a change are drawn, as the commit can lose it. */
    private noteFocus(old: MeasuredRows, model: RowModel) {
        this.notedFocus = null;
        const root = this.root;
        const active = document.activeElement;
        if (!root || !(active instanceof HTMLElement) || active === root) return;
        if (!root.contains(active)) return;
        const row = this.findItemElement(active);
        const key = row ? this.rowElements.get(row)?.key : undefined;
        if (!row || key === undefined) return;
        this.notedFocus = {
            key,
            element: active,
            action: active === row ? null : active.getAttribute(ACTION_ATTRIBUTE),
            survivorKey: model.itemIndex.has(key)
                ? key
                : findSurvivingItem(old.model, old.groups, key, model)
        };
    }

    /**
     * Checks the focus after the commit of a change of the data. An element that kept it must still
     * be in the row of the same item, with the same action name, and enabled. A lost focus goes to
     * the control of that row with the same action name, or else to the row. An element that took
     * the focus during the commit keeps it.
     */
    private restoreFocusAfterChange() {
        const note = this.notedFocus;
        this.notedFocus = null;
        const root = this.root;
        if (!note || !root) return;
        const now = document.activeElement;
        const isLost = !now || now === document.body || !now.isConnected;
        if (!isLost && (now !== note.element || this.isSameFocus(note))) return;

        const key = note.survivorKey;
        const row = key === null ? undefined : this.itemElements.get(key);
        if (!row) {
            root.focus({ preventScroll: true });
            this.parkedKey = key;
            return;
        }
        let target: HTMLElement = row;
        if (key === note.key && note.action !== null) {
            const control = [ ...row.querySelectorAll<HTMLElement>(`[${ACTION_ATTRIBUTE}]`) ]
                .find((element) => element.getAttribute(ACTION_ATTRIBUTE) === note.action);
            if (control && isEnabled(control)) target = control;
        }
        target.focus({ preventScroll: true });
        // A control can refuse the focus.
        if (document.activeElement !== target) row.focus({ preventScroll: true });
    }

    private isSameFocus(note: NotedFocus) {
        const row = this.findItemElement(note.element);
        if (!row || this.rowElements.get(row)?.key !== note.key) return false;
        if (note.element === row) return true;
        return note.element.getAttribute(ACTION_ATTRIBUTE) === note.action
            && isEnabled(note.element);
    }

    private getScrollTop() {
        return this.scroller?.scrollTop ?? 0;
    }

    /** The scroll position less where the timeline starts in the scroller's content. */
    private getViewTop() {
        return this.getScrollTop() - this.getBase();
    }

    /** Where the first row starts in the scroller's content. */
    private getBase() {
        const { root, scroller } = this;
        if (!root || !scroller) return 0;
        let offset = 0;
        let element: HTMLElement | null = root;
        while (element && element !== scroller) {
            offset += element.offsetTop;
            element = element.offsetParent as HTMLElement | null;
            if (element && !scroller.contains(element)) {
                // The scroller is not positioned, so both offsets are from the same ancestor.
                return offset - scroller.offsetTop - scroller.clientTop;
            }
        }
        return offset;
    }

    /** The height of the view: the scroller's, or the window's while the scroller is taller. */
    private getViewHeight() {
        const scroller = this.scroller;
        if (!scroller) return 0;
        if (!this.isScrollerUnbounded) return scroller.clientHeight;
        return window.innerHeight * scroller.clientHeight / scroller.getBoundingClientRect().height;
    }

    private getScrollState(): ScrollState {
        const scroller = this.scroller;
        return {
            reported: scroller?.scrollTop ?? 0,
            lastScrolled: this.lastScrolled,
            rangeEnd: scroller ? scroller.scrollHeight - scroller.clientHeight : 0
        };
    }

    private hasUserScrolled() {
        return hasUserScrolled(this.record, this.getScrollState());
    }

    private getCorrectionStart() {
        return getCorrectionStart(this.record, this.getScrollState());
    }

    /**
     * Scrolls to a position by its distance from the reported one, with its fraction. A relative
     * scroll adds to a scroll of the user that the browser has not reported yet.
     */
    private setScrollTop(position: number) {
        const scroller = this.scroller;
        if (!scroller) return;
        scroller.scrollBy({ top: position - scroller.scrollTop, behavior: "instant" });
        const seen = scroller.scrollTop;
        this.record = recordScroll(position, seen, scroller.scrollHeight - scroller.clientHeight);
        this.lastScrolled = seen;
    }

    /** Takes the reported position as the timeline's own. */
    private takeReportedPosition() {
        const reported = this.getScrollTop();
        this.record = { asked: reported, seen: reported };
        this.lastScrolled = reported;
    }

    /** Takes a position at the end of a range that the timeline shortened as its own. */
    private takeClampedPosition() {
        if (this.scroller && isMovedToRangeEnd(this.getScrollState())) this.takeReportedPosition();
    }

    /**
     * Reports a scroller that is taller than the window, once: the page scrolls instead of it, and
     * the rows drawn are not the rows in view. The view then takes the window's height.
     */
    private checkScroller() {
        const scroller = this.scroller;
        if (!scroller || scroller === document.scrollingElement) return;
        const isTall = scroller.getBoundingClientRect().height > window.innerHeight + 1;
        if (isTall && !this.isScrollerUnbounded) {
            console.error("Timeline: the scroller is taller than the window, so the rows that are "
                + "drawn are not the rows in view. Give the scroller a height or a max-height.");
        }
        this.isScrollerUnbounded = isTall;
    }

    private updateReach() {
        const root = this.root;
        // The probe gets no layout in a root without a box, as in a hidden dialog.
        if (root && root.offsetWidth > 0 && this.heightLimit === null
            && this.index.total > CAP_CHECK_FROM) {
            this.heightLimit = measureHeightLimit(root);
        }
        this.reachableRows = getReachableRows(this.index, this.heightLimit);
    }

    private computeWindow(scrollTop: number): RowRange {
        this.updateReach();
        if (!this.isWindowed) return { from: 0, until: this.reachableRows };
        if (!this.scroller) return { from: 0, until: Math.min(this.reachableRows, 2 * CHUNK) };
        return computeRowWindow(this.index, scrollTop, this.getBase(), this.getViewHeight(),
            this.reachableRows);
    }

    /** Draws the rows for a scroll position before returning, when they or the cap changed. */
    private drawWindow(isForced: boolean, scrollTop = this.getScrollTop()) {
        const next = this.computeWindow(scrollTop);
        const isSame = next.from === this.window.from && next.until === this.window.until
            && this.reachableRows === this.drawnReach;
        if (isSame && !isForced) return;
        this.parkFocus(next);
        const previousReach = this.drawnReach;
        this.window = next;
        this.drawnReach = this.reachableRows;
        flushSync(this.requestRender);
        if (this.reachableRows < previousReach) this.takeClampedPosition();
    }

    /** Draws the rows for the scroll position at the next commit, for a call during a commit. */
    private drawWindowLater() {
        const next = this.computeWindow(this.getScrollTop());
        this.parkFocus(next);
        this.window = next;
        this.drawnReach = this.reachableRows;
        this.requestRender();
    }

    /**
     * Gives the focus to the root when the row that has it is not in the next window, before any
     * row leaves: `focus()` makes Chromium lay out, and a layout after rows left but before their
     * spacer grew moves a position near the end of the range.
     */
    private parkFocus(next: RowRange) {
        const root = this.root;
        const row = this.findItemElement(document.activeElement);
        const item = row ? this.getItemOf(row) : undefined;
        if (!root || !row || item === undefined) return;
        const rowIndex = this.model.itemRow[item];
        if (rowIndex >= next.from && rowIndex < next.until) return;
        root.focus({ preventScroll: true });
        this.parkedKey = this.rowElements.get(row)?.key ?? null;
    }

    /** Gives the focus back to the row that had it, once it is drawn again. */
    private restoreParkedFocus() {
        if (this.parkedKey === null || document.activeElement !== this.root) return;
        const element = this.itemElements.get(this.parkedKey);
        if (!element) return;
        this.parkedKey = null;
        element.focus({ preventScroll: true });
    }

    private onResize = (entries: ResizeObserverEntry[]) => {
        if (!this.root || !this.scroller) return;
        this.releaseFollowIfScrolled();
        // The row that the reader sees first stays where it is while heights change.
        const start = this.getCorrectionStart();
        const anchor = getAnchorRow(this.model, this.index, start.position - this.getBase(),
            this.getViewHeight());
        const anchorBefore = anchor < 0 ? 0 : this.index.offsetOf(anchor);
        let isWidthChange = false;
        for (const entry of entries) {
            if (entry.target === this.root) {
                const width = entry.contentRect.width;
                isWidthChange = this.lastWidth !== null && width !== this.lastWidth;
                this.lastWidth = width;
                continue;
            }
            const row = this.getRowOf(entry.target);
            const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
            if (row === undefined || !entry.target.isConnected || height === 0) continue;
            this.setMeasured(row, height);
        }
        // Another width can come with another zoom, which moves the browser's height limit.
        if (isWidthChange) this.heightLimit = null;

        let isRefilled = false;
        if (this.isWindowed) {
            // Heights follow the width, so only the drawn rows are still known.
            if (isWidthChange) this.forgetUndrawnHeights();
            const isDue = isWidthChange || !this.isEstimateSettled;
            const mean = isDue ? this.getMeanHeight() : undefined;
            if (mean !== undefined) {
                this.refill(mean);
                isRefilled = true;
            }
        }

        const isShifted = start.position > 0 && anchor >= 0;
        const shift = isShifted ? this.index.offsetOf(anchor) - anchorBefore : 0;
        this.applyShift(shift, isRefilled, start);
        this.scheduleEstimate();
        this.revealFollowed();
        this.keepWithinReach();
        this.applyPendingScroll();
        this.reportRange();
    };

    private onScroll = () => {
        const previous = this.lastScrolled;
        const state = this.getScrollState();
        this.lastScrolled = getLastScrolled(this.lastScrolled, state.reported, state.rangeEnd);
        this.reportStuckHeader(previous, state.reported);
        this.releaseFollowIfScrolled();
        this.drawWindow(false);
        this.scheduleEstimate();
        this.reportRange();
    };

    private onScrollerResize = () => {
        this.scrollerFrame = undefined;
        if (!this.scroller) return;
        this.checkScroller();
        this.releaseFollowIfScrolled();
        this.drawWindow(false);
        // A taller scroller makes the scroll range shorter.
        this.takeClampedPosition();
        // A shorter one can leave the followed item below the view, with every row unchanged.
        this.revealFollowed();
        this.keepWithinReach();
        this.applyPendingScroll();
        this.reportRange();
    };

    /** A page zoom fires `resize`, and changes the browser's height limit in px. */
    private onWindowResize = () => {
        this.heightLimit = null;
    };

    /** A press is the user's own navigation, as a scroll is: it ends the follow of a key. */
    private onPress = () => {
        this.endFollow();
    };

    private getRowOf(element: Element) {
        const info = this.rowElements.get(element);
        if (!info) return undefined;
        const elements = info.isHeader ? this.headerElements : this.itemElements;
        return elements.get(info.key) === element ? this.findRow(info) : undefined;
    }

    private setMeasured(row: number, height: number) {
        if (this.model.rowItem[row] < 0) {
            this.headerEstimate = height;
        } else if (this.measured[row]) {
            this.measuredSum += height - this.index.heights[row];
        } else {
            this.measuredSum += height;
            this.measuredCount++;
        }
        this.measured[row] = 1;
        this.index.set(row, height);
    }

    private countMeasured() {
        let sum = 0;
        let count = 0;
        for (let row = 0; row < this.model.rowCount; row++) {
            if (this.measured[row] && this.model.rowItem[row] >= 0) {
                sum += this.index.heights[row];
                count++;
            }
        }
        this.measuredSum = sum;
        this.measuredCount = count;
    }

    private forgetUndrawnHeights() {
        this.measured.fill(0);
        for (const [ key, element ] of this.headerElements) {
            const row = this.findRow({ isHeader: true, key });
            if (row !== undefined && element.isConnected) this.measured[row] = 1;
        }
        for (const [ key, element ] of this.itemElements) {
            const row = this.findRow({ isHeader: false, key });
            if (row !== undefined && element.isConnected) this.measured[row] = 1;
        }
        this.countMeasured();
    }

    /** The mean height of the measured item rows, or undefined while they are too few. */
    private getMeanHeight() {
        if (this.measuredCount < ESTIMATE_SAMPLE) return undefined;
        return this.measuredSum / this.measuredCount;
    }

    /** Gives every row that is not measured the estimate. */
    private refill(estimate: number) {
        this.itemEstimate = estimate;
        this.isEstimateSettled = true;
        const { measured, model, index } = this;
        const heights = index.heights;
        index.fill((row) => {
            if (measured[row]) return heights[row];
            return model.rowItem[row] < 0 ? this.headerEstimate : estimate;
        });
    }

    /**
     * Moves the view with its rows. The rows for the new position are drawn first: at the end of
     * the list, the new position does not exist until the content is taller.
     */
    private applyShift(shift: number, isForced: boolean, start: CorrectionStart) {
        const target = start.position + shift;
        this.drawWindow(isForced, target);
        if (shift !== 0 || start.isAfterClamp) this.setScrollTop(target);
    }

    private scheduleEstimate() {
        if (!this.isEstimateSettled || !this.isWindowed) return;
        clearTimeout(this.estimateTimer);
        this.estimateTimer = setTimeout(this.reestimate, ESTIMATE_DELAY);
    }

    /** While the scroll rests, the rows not measured yet take the mean of the measured ones. */
    private reestimate = () => {
        const mean = this.getMeanHeight();
        if (!this.scroller || mean === undefined
            || Math.abs(mean - this.itemEstimate) / this.itemEstimate < ESTIMATE_CHANGE) {
            return;
        }
        this.releaseFollowIfScrolled();
        const start = this.getCorrectionStart();
        const anchor = getAnchorRow(this.model, this.index, start.position - this.getBase(),
            this.getViewHeight());
        const before = anchor < 0 ? 0 : this.index.offsetOf(anchor);
        this.refill(mean);
        const isShifted = start.position > 0 && anchor >= 0;
        this.applyShift(isShifted ? this.index.offsetOf(anchor) - before : 0, true, start);
        this.revealFollowed();
        this.keepWithinReach();
    };

    /** Ends the follow when the view is not where the timeline put it. */
    private releaseFollowIfScrolled() {
        if (this.followedKey !== null && this.hasUserScrolled()) this.endFollow();
    }

    /** Keeps the followed row, or its control that has the focus, clear of the header and edges. */
    private revealFollowed() {
        const key = this.followedKey;
        const element = key === null ? undefined : this.itemElements.get(key);
        const item = key === null ? undefined : this.model.itemIndex.get(key);
        const active = document.activeElement;
        if (!element || item === undefined || !(active instanceof HTMLElement)) return;
        if (active === element) this.revealItem(item);
        else if (element.contains(active)) this.revealElement(active, item);
    }

    /** Scrolls the item's row clear of the stuck header and of the bottom edge. */
    private revealItem(item: number) {
        const row = this.model.itemRow[item];
        const top = this.getBase() + this.index.offsetOf(row);
        const headerHeight = getHeaderHeight(this.model, this.index, row);
        this.revealSpan(top, top + this.index.heights[row], headerHeight);
    }

    /** The same for an element inside the item's row, such as a control that Tab moved to. */
    private revealElement(element: HTMLElement, item: number) {
        const scroller = this.scroller;
        if (!scroller) return;
        const box = element.getBoundingClientRect();
        const scrollerBox = scroller.getBoundingClientRect();
        // The px of a box and the px of the scroll position differ under a CSS zoom.
        const scale = scroller.offsetHeight ? scrollerBox.height / scroller.offsetHeight : 1;
        const top = scroller.scrollTop + (box.top - scrollerBox.top) / scale - scroller.clientTop;
        const headerHeight = getHeaderHeight(this.model, this.index, this.model.itemRow[item]);
        this.revealSpan(top, top + box.height / scale, headerHeight);
    }

    private revealSpan(top: number, bottom: number, headerHeight: number) {
        const target = getRevealPosition(top, bottom, this.getScrollTop(), this.getViewHeight(),
            headerHeight);
        if (target !== null) this.setScrollTop(target);
    }

    /**
     * Keeps the focus within the rows that the cap lets in, which change with the heights. While
     * End is followed, the focus moves to the last item that fits, but not past the item that was
     * the last one at the press. Otherwise an active or a parked item past the last one becomes it.
     */
    private keepWithinReach() {
        const reachable = this.getLastReachableItem();
        if (reachable < 0) return;
        if (this.followedKey !== null && this.isFollowingEnd) {
            const bound = this.endBoundKey === null
                ? undefined
                : this.model.itemIndex.get(this.endBoundKey);
            const last = bound === undefined ? reachable : Math.min(reachable, bound);
            const isFocusInside = !!this.root?.contains(document.activeElement);
            if (this.followedKey !== getItemKey(this.model, this.groups, last) && isFocusInside) {
                this.moveTo(last, true);
            }
            return;
        }
        if (this.getActiveItem() > reachable) {
            this.activeKey = getItemKey(this.model, this.groups, reachable);
            this.requestRender();
        }
        const parked = this.parkedKey === null
            ? undefined
            : this.model.itemIndex.get(this.parkedKey);
        if (parked !== undefined && parked > reachable) {
            this.parkedKey = getItemKey(this.model, this.groups, reachable);
            this.restoreParkedFocus();
        }
    }

    private applyPendingScroll() {
        const pending = this.pending;
        if (!pending || !this.scroller || this.scroller.clientHeight === 0) return;
        this.pending = null;
        this.scrollToItemNow(pending);
    }

    private scrollToItemNow({
        key, align = "nearest", focus = false, behavior = "instant"
    }: PendingScroll) {
        const item = this.model.itemIndex.get(key);
        if (!this.scroller || item === undefined) return;
        if (behavior === "smooth" && !isMotionDisabled()) {
            // The current position becomes the timeline's own, so the first frame sees no scroll.
            this.takeReportedPosition();
            this.glide = { key, align, focus, velocity: 0, startTime: null, lastTime: null };
            this.glideFrame = requestAnimationFrame(this.onGlideFrame);
            return;
        }
        const target = this.getScrollTarget(item, align);
        if (target !== null) this.setScrollTop(target);
        // For an item past the cap, the notice is shown instead, without the focus.
        if (focus && item <= this.getLastReachableItem()) this.focusAfterScroll(key);
        this.drawWindowLater();
    }

    /**
     * The scroll position that shows an item as `align` asks, or null for `nearest` while the item
     * shows whole. For an item past the cap, the end of the range.
     */
    private getScrollTarget(item: number, align: ScrollToItemOptions["align"] = "nearest") {
        const scroller = this.scroller;
        if (!scroller) return null;
        const rangeEnd = scroller.scrollHeight - scroller.clientHeight;
        if (item > this.getLastReachableItem()) return rangeEnd;
        if (align !== "nearest") return this.getAlignedPosition(item, align);
        const row = this.model.itemRow[item];
        const top = this.getBase() + this.index.offsetOf(row);
        const bottom = top + this.index.heights[row];
        const headerHeight = getHeaderHeight(this.model, this.index, row);
        return getRevealPosition(top, bottom, scroller.scrollTop, this.getViewHeight(),
            headerHeight);
    }

    /**
     * The scroll position that puts an item at the top under the stuck header, in the center, or
     * at a share of the view's height, but never under the stuck header.
     */
    private getAlignedPosition(item: number, align: "start" | "center" | number) {
        const row = this.model.itemRow[item];
        const top = this.getBase() + this.index.offsetOf(row);
        const bottom = top + this.index.heights[row];
        const headerHeight = getHeaderHeight(this.model, this.index, row);
        const viewHeight = this.getViewHeight();
        if (typeof align === "number") {
            return top - Math.max(viewHeight * align, headerHeight + REVEAL_MARGIN);
        }
        if (align === "start") return top - headerHeight - REVEAL_MARGIN;
        return (top + bottom - viewHeight) / 2;
    }

    /** The distance from the top of the view to a client y, in the px of the scroll position. */
    private toViewY(clientY: number) {
        const scroller = this.scroller;
        if (!scroller) return 0;
        if (scroller === document.scrollingElement) return clientY;
        const box = scroller.getBoundingClientRect();
        // The px of a box and the px of the scroll position differ under a CSS zoom.
        const scale = scroller.offsetHeight ? box.height / scroller.offsetHeight : 1;
        return (clientY - box.top) / scale - scroller.clientTop;
    }

    /** Makes an item the tab stop, focuses it after the next commit and follows it. */
    private focusAfterScroll(key: string) {
        this.activeKey = key;
        this.focusKeyAfterCommit = key;
        this.followedKey = key;
        this.isFollowingEnd = false;
        this.endBoundKey = null;
    }

    /**
     * Moves the view one frame toward the item of the smooth scroll, on the spring of
     * `stepSpring()`. The target is computed again each frame, as rows get measured on the way.
     */
    private onGlideFrame = (time: number) => {
        this.glideFrame = undefined;
        const glide = this.glide;
        const scroller = this.scroller;
        const item = glide ? this.model.itemIndex.get(glide.key) : undefined;
        if (!glide || !scroller || item === undefined || this.hasUserScrolled()) {
            this.glide = null;
            return;
        }
        const target = this.getScrollTarget(item, glide.align);
        if (target === null) {
            this.finishGlide(glide, item);
            return;
        }
        const end = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, target));
        glide.startTime ??= time;
        const elapsed = Math.min(time - (glide.lastTime ?? time - GLIDE_FIRST_STEP),
            GLIDE_MAX_STEP);
        const step = stepSpring({ offset: this.getScrollTop() - end, velocity: glide.velocity },
            elapsed);
        glide.lastTime = time;
        glide.velocity = step.velocity;
        const isSettled = Math.abs(step.offset) < getScrollTolerance(end)
            && Math.abs(step.velocity) < GLIDE_SETTLE_VELOCITY;
        if (isSettled || time - glide.startTime >= GLIDE_MAX_DURATION) {
            this.setScrollTop(end);
            this.finishGlide(glide, item);
            return;
        }
        this.setScrollTop(end + step.offset);
        this.drawWindow(false);
        this.glideFrame = requestAnimationFrame(this.onGlideFrame);
    };

    /** Ends a smooth scroll that reached its item, and gives the item the focus if asked. */
    private finishGlide(glide: Glide, item: number) {
        this.glide = null;
        const isFocused = glide.focus && item <= this.getLastReachableItem();
        if (isFocused) this.focusAfterScroll(glide.key);
        // A forced draw commits, and the commit gives the focus.
        this.drawWindow(isFocused);
    }

    private stopGlide() {
        this.glide = null;
        if (this.glideFrame !== undefined) cancelAnimationFrame(this.glideFrame);
        this.glideFrame = undefined;
    }

    /**
     * Calls `onStuckHeaderChange` when a scroll of the user from `previous`, the position of the
     * last `scroll` event or of the timeline's last write, puts another group's header at the top.
     */
    private reportStuckHeader(previous: number, position: number) {
        const onStuckHeaderChange = this.options.onStuckHeaderChange;
        if (!onStuckHeaderChange || this.model.rowCount === 0 || !this.hasUserScrolled()) return;
        const base = this.getBase();
        const before = getStuckGroup(this.model, this.index, previous - base);
        if (getStuckGroup(this.model, this.index, position - base) !== before) {
            onStuckHeaderChange();
        }
    }

    /**
     * Reports the items in view when they change, and once after each change of the data, where
     * the same numbers can name other items. Nothing is reported while a scroll to an item waits,
     * while the scroller has no height, or while no item is in view.
     */
    private reportRange() {
        const onRangeChange = this.options.onRangeChange;
        const scroller = this.scroller;
        if (!onRangeChange || this.pending || !scroller || scroller.clientHeight === 0) return;
        const visible = getVisibleItems(this.model, this.index, this.getViewTop(),
            this.getViewHeight(), this.reachableRows);
        if (!visible) return;
        const range: TimelineRange = {
            ...visible,
            itemCount: this.model.itemCount,
            reachableCount: this.getLastReachableItem() + 1
        };
        const last = this.lastReport;
        if (last && last.firstItem === range.firstItem && last.lastItem === range.lastItem
            && last.itemCount === range.itemCount && last.reachableCount === range.reachableCount) {
            return;
        }
        this.lastReport = range;
        onRangeChange(range);
    }
}

/** The nearest ancestor that scrolls, or the document's scroller. */
function findScroller(root: HTMLElement) {
    for (let element = root.parentElement; element; element = element.parentElement) {
        const { overflowY } = getComputedStyle(element);
        if (overflowY === "auto" || overflowY === "scroll") return element;
    }
    return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

function isEnabled(element: Element) {
    return !element.matches(":disabled") && element.getAttribute("aria-disabled") !== "true";
}
