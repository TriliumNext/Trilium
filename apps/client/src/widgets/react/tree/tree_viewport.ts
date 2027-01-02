/**
 * Decides which rows of a tree are drawn, and moves them: the rows near the view, the scroll to a
 * row, and the animation of a node that opens or closes. Credits in `tree_model.ts`.
 */

import type { VNode } from "preact";
import { flushSync } from "preact/compat";

import { isMotionDisabled, stepSpring } from "../SwipePages";
import type { Tree, TreeNode, TreeRenderer } from "./tree_model";

/** How many rows are drawn above and below those in view. */
const OVERSCAN = 16;
/** With fewer spare rows than this on one side, the next ones are drawn. */
const MIN_SPARE_ROWS = 6;
/** The height of a row before one is measured, in px. */
const DEFAULT_ROW_HEIGHT = 36;
/** The distance that a row keeps from the edges when the tree scrolls to it, in px. */
const SCROLL_MARGIN = 100;

/** How much faster than `SwipePages` the tree scrolls, which makes it as fast as Fancytree. */
const GLIDE_SPEED = 1.5;

/** The movement of `slideToggle()` of jQuery, with which Fancytree opens and closes a folder. */
const TOGGLE_TIMING = { duration: 200, easing: "cubic-bezier(0.37, 0, 0.63, 1)" };

/** Rows from `start` up to the one before `end`. */
interface RowRange {
    start: number;
    end: number;
}

/** A child to draw, and how many rows are left out between it and the child drawn before it. */
export interface DrawnChild<T> {
    node: TreeNode<T>;
    gap: number;
}

/** The node that the tree scrolled to last. */
interface ScrollTarget<T> {
    node: TreeNode<T>;
    /** Its row, or `null` if the tree does not show yet. */
    row: number | null;
    /** `Tree.scrollCount` at that time. It goes up when something else scrolls. */
    scrollCount: number;
}

/** A scroll on its way, `offset` px from its end. */
interface Glide {
    end: number;
    offset: number;
    /** In px per ms. */
    velocity: number;
    /** When it moved last. */
    time: number;
    frame: number;
    settle: () => void;
}

export class TreeViewport<T> implements TreeRenderer<T> {
    /** The distance from the top of a row to the top of the next one. */
    rowHeight = DEFAULT_ROW_HEIGHT;
    /** The nodes that are opening or closing, each with its animation once that runs. */
    readonly toggling = new Map<TreeNode<T>, Animation | null>();
    /** The list of children of each open node, as last drawn. */
    lists = new Map<TreeNode<T>, VNode>();
    /** The nodes in the page, by the ID of their element. */
    readonly drawnNodes = new Map<string, TreeNode<T>>();
    /** A node whose row stays in the page while it is out of view, such as one that is dragged. */
    pinnedNode: TreeNode<T> | null = null;

    private scroller: HTMLElement | null = null;
    private list: HTMLElement | null = null;
    private ranges: RowRange[] = [];
    /** The rows drawn for the view. They stay until the view comes near one of their ends. */
    private nearRows: RowRange = { start: 0, end: 0 };
    /** The rows of the tree at the last drawing. */
    private knownRows: readonly TreeNode<T>[] = [];
    private isDrawRequested = false;
    private glide: Glide | undefined;
    private target: ScrollTarget<T> | null = null;
    /** Whether `scrollTop` is where the page has to scroll once the rows are drawn. */
    private isMoved = false;
    /** Whether the tree did not show when it was last measured. */
    private isHidden = false;

    /** The scroll position that the tree set or saw last. */
    private scrollTop = 0;
    // Until it is measured, the view counts as tall as the window.
    private viewHeight = window.innerHeight;
    /** The distance of the first row from the top of the scrolled content. */
    private listTop = 0;
    /** How much more than `SCROLL_MARGIN` a row keeps from the lower edge. */
    private bottomInset = 0;

    constructor(private readonly tree: Tree<T>, private readonly redraw: () => void) {}

    /** Follows the elements of the tree until the returned function runs. */
    attach(scroller: HTMLElement, list: HTMLElement) {
        this.scroller = scroller;
        this.list = list;
        this.tree.renderer = this;

        const abort = new AbortController();
        const options = { passive: true, signal: abort.signal };
        scroller.addEventListener("scroll", () => this.followScroll(), options);
        // A drag from elsewhere opens folders.
        for (const type of [ "wheel", "touchstart", "pointerdown", "dragenter" ]) {
            scroller.addEventListener(type, () => {
                this.tree.scrollCount++;
                this.stopGlide();
            }, options);
        }
        // The font, the density and the zoom change the height of the rows, and so of the list.
        const resizes = new ResizeObserver(() => this.measure());
        resizes.observe(scroller);
        resizes.observe(list);

        return () => {
            abort.abort();
            resizes.disconnect();
            this.stopGlide();
            this.tree.renderer = undefined;
        };
    }

    focus() {
        this.list?.focus({ preventScroll: true });
    }

    getNodeAt(target: EventTarget | null) {
        const row = target instanceof Element ? target.closest(".fancytree-node") : null;
        return this.drawnNodes.get(row?.parentElement?.id ?? "") ?? null;
    }

    // What is drawn

    requestDraw() {
        if (this.isDrawRequested) return;
        this.isDrawRequested = true;
        this.redraw();
    }

    /** Draws at once rather than at the end of the task. */
    private drawNow() {
        flushSync(this.redraw);
    }

    /** Called by the component before it draws: picks the rows. */
    startDrawing() {
        this.isDrawRequested = false;
        this.drawnNodes.clear();
        if (this.knownRows !== this.tree.rows) this.keepPlace();
        // A list that is closing keeps its last drawing until it is out of view.
        this.lists = new Map([ ...this.lists ].filter(([ node ]) => this.toggling.has(node)));

        const { rows, activeNode, currentNode } = this.tree;
        this.knownRows = rows;
        const view = this.getRowsInView();
        if (!this.isSurrounded(view)) {
            this.nearRows = { start: view.start - OVERSCAN, end: view.end + OVERSCAN };
        }

        const ranges = [ this.nearRows ];
        // The rows below an opening list are in view until the list has pushed them out.
        for (const { rowEnd } of this.toggling.keys()) {
            ranges.push({ start: rowEnd, end: rowEnd + view.end - view.start });
        }
        for (const node of [ activeNode, currentNode, this.pinnedNode ]) {
            if (node && rows[node.row] === node) {
                ranges.push({ start: node.row, end: node.row + 1 });
            }
        }
        this.ranges = ranges
            .map(({ start, end }) => ({
                start: Math.max(0, start),
                end: Math.min(rows.length, end)
            }))
            .sort((a, b) => a.start - b.start);
    }

    /** Called by the component once the rows are in the page. */
    endDrawing() {
        if (!this.isMoved || !this.scroller) return;
        this.isMoved = false;
        this.scrollTo(this.scrollTop);
    }

    /**
     * Moves the view along with its rows when rows above them come or go. A browser does this only
     * for rows that stay in the page, which are others for each scroll position.
     */
    private keepPlace() {
        const { scroller, glide, rowHeight, knownRows, tree: { rows } } = this;
        if (!scroller) return;
        this.noticeScroll(scroller);
        const { scrollTop } = this;
        const first = Math.max(0, Math.floor((scrollTop - this.listTop) / rowHeight));
        const last = Math.ceil((scrollTop + this.viewHeight - this.listTop) / rowHeight);
        let shift = 0;
        if (scrollTop > 0) {
            // A row that is moved itself has another way to go than the rest.
            const shifts = knownRows.slice(first, last)
                .map((node, index) => (rows[node.row] === node ? node.row - first - index : null))
                .filter((distance) => distance !== null)
                .sort((a, b) => Math.abs(a) - Math.abs(b));
            shift = shifts[0] ?? 0;
        }

        const target = this.getCurrentTarget();
        if (target && target.row !== null) {
            const { row } = target.node;
            const end = (glide?.end ?? scrollTop) + shift * rowHeight;
            if (rows[row] !== target.node) {
                // The node left the tree, or a folder closed over it.
                this.target = null;
                this.stopGlide();
            } else {
                if (!this.isInView(row, end)) shift = row - target.row;
                target.row = row;
            }
        }
        if (!shift) return;
        this.moveView(shift * rowHeight);
        // The view can need all rows of a list that is opening.
        this.cancelToggles();
    }

    /** Scrolls by `distance` px with the next drawing, also a glide on its way. */
    private moveView(distance: number) {
        if (!distance) return;
        this.scrollTop = Math.max(0, this.scrollTop + distance);
        this.isMoved = true;
        if (this.glide) this.glide.end += distance;
    }

    /** Whether the scroll position `top` has the whole row in view. */
    private isInView(row: number, top: number) {
        return Math.abs(this.getTopFor(row, top) - top) <= 1;
    }

    /** The scroll position nearest to `top` that has the whole row in view. */
    private getTopFor(row: number, top: number) {
        const start = this.listTop + row * this.rowHeight;
        return Math.max(start + this.rowHeight - this.viewHeight, Math.min(start, top));
    }

    /** The node that the tree scrolled to, unless something else scrolled since. */
    private getCurrentTarget() {
        return this.target?.scrollCount === this.tree.scrollCount ? this.target : null;
    }

    /** The children of a node to draw, and how many rows are left out after the last one. */
    getDrawnChildren(parent: TreeNode<T>) {
        const { rows } = this.tree;
        const children: DrawnChild<T>[] = [];
        let next = parent.row + 1;
        for (const { start, end } of this.ranges) {
            while (Math.max(next, start) < Math.min(end, parent.rowEnd)) {
                let node = rows[Math.max(next, start)];
                while (node.parent && node.parent !== parent) node = node.parent;
                // A parent of the only branch that shows has no row, so nothing is left out.
                children.push({ node, gap: node.row < 0 ? 0 : node.row - next });
                next = node.rowEnd;
            }
        }
        return { children, rest: parent.rowEnd - next };
    }

    private getRowsInView(): RowRange {
        const { rowHeight } = this;
        const count = this.tree.rows.length;
        // When rows go away, the browser corrects the scroll position only after they are gone.
        const lastTop = Math.max(0, this.listTop + count * rowHeight - this.viewHeight);
        const top = Math.min(this.scrollTop, lastTop) - this.listTop;
        const start = Math.max(0, Math.floor(top / rowHeight));
        const end = Math.min(count, start + Math.ceil(this.viewHeight / rowHeight) + 1);
        return { start, end };
    }

    /** Whether enough rows are drawn above and below the view. */
    private isSurrounded(view: RowRange) {
        const { nearRows } = this;
        return nearRows.start <= Math.max(0, view.start - MIN_SPARE_ROWS)
            && nearRows.end >= Math.min(this.tree.rows.length, view.end + MIN_SPARE_ROWS);
    }

    private followScroll() {
        if (!this.scroller) return;
        this.noticeScroll(this.scroller);
        if (!this.isSurrounded(this.getRowsInView())) this.drawNow();
    }

    /** Finds out whether something else scrolled, such as a key of the browser or the scrollbar. */
    private noticeScroll(scroller: HTMLElement) {
        // A hidden element has no position, and `measure()` gives it back.
        if (this.isHidden || !scroller.clientHeight) return;
        const { scrollTop } = scroller;
        const distance = scrollTop - this.scrollTop;
        this.scrollTop = scrollTop;
        if (Math.abs(distance) <= 1) return;
        // The browser moves the view up when the rows below it go away.
        const isAtEnd = scrollTop + scroller.clientHeight > scroller.scrollHeight - 1;
        if (distance < 0 && isAtEnd) return;
        this.tree.scrollCount++;
        this.stopGlide();
    }

    private scrollTo(top: number) {
        if (!this.scroller) return;
        this.scrollTop = top;
        this.scroller.scrollTop = top;
        // The browser reports the scroll only with the next frame.
        if (!this.isSurrounded(this.getRowsInView())) this.drawNow();
    }

    private measure() {
        const { scroller, list } = this;
        if (!scroller || !list) return;
        if (!scroller.clientHeight) {
            this.isHidden = true;
            return;
        }

        if (this.isHidden) {
            // The rows can have moved meanwhile, and the browser limits the position to them.
            this.isHidden = false;
            this.scrollTo(this.scrollTop);
        }
        // The browser can report a scroll after this.
        this.noticeScroll(scroller);
        const target = this.getCurrentTarget();
        const { rowHeight, viewHeight } = this;
        this.readSizes(scroller, list);
        if (this.rowHeight !== rowHeight || this.viewHeight !== viewHeight) {
            // The first row in view stays there, and the one that the tree went to stays in view.
            const end = this.glide?.end ?? this.scrollTop;
            const offset = Math.max(0, end - this.listTop);
            let top = end + offset * (this.rowHeight / rowHeight - 1);
            if (target?.row) top = this.getTopFor(target.row, top);
            this.moveView(top - end);
            this.drawNow();
        }
        if (target?.row === null) void this.scrollToNode(target.node, false);
    }

    private readSizes(scroller: HTMLElement, list: HTMLElement) {
        this.rowHeight = this.measureRowHeight(list);
        this.viewHeight = scroller.clientHeight;
        const distance = list.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        this.listTop = distance / getZoom(list) - scroller.clientTop + scroller.scrollTop;
        // As in Fancytree, which compared the content of the row with the content of the scroller.
        const row = list.querySelector<HTMLElement>(".fancytree-node");
        this.bottomInset = getBlockPadding(scroller) - (row ? getBlockPadding(row) : 0);
    }

    /** The most common distance between rows, as a theme can make a few rows taller. */
    private measureRowHeight(list: HTMLElement) {
        const counts = new Map<number, number>();
        const tops = [ ...this.drawnNodes.keys() ].map((id) =>
            list.querySelector(`#${id}`)?.getBoundingClientRect().top ?? 0);
        for (const [ index, top ] of tops.entries()) {
            const distance = (top - (tops[index - 1] ?? top)) / getZoom(list);
            if (distance > 0) counts.set(distance, (counts.get(distance) ?? 0) + 1);
        }
        return [ ...counts ].sort((a, b) => b[1] - a[1])[0]?.[0] ?? this.rowHeight;
    }

    // The scroll to a row

    async scrollToNode(node: TreeNode<T>, isAnimated: boolean) {
        const { scroller, tree } = this;
        this.target = { node, row: null, scrollCount: tree.scrollCount };
        if (!scroller?.clientHeight) return;
        // The tree scrolls only as far as the rows in the page make it tall.
        if (this.knownRows !== tree.rows) this.drawNow();
        this.noticeScroll(scroller);
        const { row } = node;
        this.target = tree.rows[row] === node ? { node, row, scrollCount: tree.scrollCount } : null;
        if (!this.target) return;
        const { velocity, time } = this.glide ?? { velocity: 0, time: performance.now() };
        // An animation to another row can move this one out of the view.
        this.stopGlide();
        const target = this.getScrollTarget(node, this.scrollTop);
        if (target === undefined) return;

        const getLastTop = () => scroller.scrollHeight - scroller.clientHeight;
        // A list that is opening is not as tall as its rows yet.
        if (target > getLastTop() && this.toggling.size) {
            this.cancelToggles();
            this.drawNow();
        }
        const end = Math.max(0, Math.min(target, getLastTop()));
        if (!isAnimated || isMotionDisabled()) {
            this.scrollTo(end);
            return;
        }
        const distance = this.scrollTop - end;
        if (!distance) return;
        // Of a long way, only the last part is animated.
        const offset = Math.max(-this.viewHeight, Math.min(this.viewHeight, distance));
        await new Promise<void>((settle) => {
            this.glide = { end, offset, velocity, time, frame: 0, settle };
            this.stepGlide(this.glide);
        });
    }

    /** The scroll position that moves the row away from the edges, if it is too close to one. */
    private getScrollTarget(node: TreeNode<T>, scrollTop: number) {
        const { rowHeight, viewHeight } = this;
        const margin = Math.min(SCROLL_MARGIN, (viewHeight - rowHeight) / 2);
        const top = this.listTop + node.row * rowHeight;
        const bottom = top + rowHeight + this.bottomInset;
        if (top < scrollTop + margin) return top - margin;
        if (bottom > scrollTop + viewHeight - margin) return bottom - viewHeight + margin;
        return undefined;
    }

    private stepGlide(glide: Glide) {
        glide.frame = requestAnimationFrame((time) => {
            const elapsed = Math.max(0, time - glide.time) * GLIDE_SPEED;
            Object.assign(glide, stepSpring(glide, elapsed), { time });
            const isDone = Math.abs(glide.offset) < 0.5 && Math.abs(glide.velocity) < 0.01;
            this.scrollTo(isDone ? glide.end : glide.end + glide.offset);
            if (isDone) {
                this.stopGlide();
            } else {
                this.stepGlide(glide);
            }
        });
    }

    private stopGlide() {
        const { glide } = this;
        if (!glide) return;
        this.glide = undefined;
        cancelAnimationFrame(glide.frame);
        glide.settle();
    }

    // The animation of a node that opens or closes

    async animateToggle(node: TreeNode<T>) {
        const view = this.getRowsInView();
        const isInView = node.row >= view.start && node.row < view.end;
        if (!isInView || isMotionDisabled()) return;

        const isOpening = node.isExpanded();
        const height = this.getListElement(node)?.offsetHeight ?? 0;
        const isReversed = this.toggling.has(node);
        this.toggling.get(node)?.cancel();
        this.toggling.set(node, null);
        this.drawNow();
        // The view moved to keep its place.
        if (!this.toggling.has(node)) return;

        const animation = this.startAnimation(node, {
            from: isOpening && !isReversed ? 0 : height,
            to: isOpening ? (node.rowEnd - node.row - 1) * this.rowHeight : 0
        });
        this.toggling.set(node, animation);
        // A toggle in the meantime cancels this one and takes over.
        const isFinished = !animation
            || await animation.finished.then(() => true, () => false);
        if (!isFinished) return;
        this.toggling.delete(node);
        this.drawNow();
        animation?.cancel();
    }

    /** Gives all lists their last height with the next drawing. */
    private cancelToggles() {
        for (const animation of this.toggling.values()) animation?.cancel();
        this.toggling.clear();
    }

    /** Changes the height of the list of children. What is out of view does not move. */
    private startAnimation(node: TreeNode<T>, { from, to }: { from: number; to: number }) {
        const list = this.getListElement(node);
        if (!list?.animate) return null;
        const top = this.listTop + (node.row + 1) * this.rowHeight;
        const room = Math.max(0, this.scrollTop + this.viewHeight - top);
        return list.animate(
            [ from, to ].map((height) => ({ height: `${Math.min(height, room)}px` })),
            // Keeps the last height until the list is drawn without the animation.
            { ...TOGGLE_TIMING, fill: "forwards" }
        );
    }

    private getListElement(node: TreeNode<T>) {
        return this.list?.querySelector<HTMLElement>(`#${getRowId(node)} > ul`);
    }
}

/** The ID of the element around the row of a node and its children. */
export function getRowId({ key }: { key: string }) {
    return `tree-node-${key}`;
}

/**
 * How many pixels of the page a pixel of the element takes, as a theme can set the CSS `zoom`.
 * Safari leaves the zoom out of `getBoundingClientRect()`, and has no `currentCSSZoom`.
 */
export function getZoom(element: Element) {
    return element.currentCSSZoom ?? 1;
}

function getBlockPadding(element: HTMLElement) {
    const { paddingTop, paddingBottom } = getComputedStyle(element);
    return (parseFloat(paddingTop) || 0) + (parseFloat(paddingBottom) || 0);
}
