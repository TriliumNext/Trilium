import { render } from "preact";
import { act } from "preact/test-utils";
import { onTestFinished, vi } from "vitest";

import {
    Tree, type TreeNode, type TreeNodeInit, type TreeOptions
} from "../widgets/react/tree/tree_model";
import TreeView, { type TreeViewProps } from "../widgets/react/tree/TreeView";

/** The height that the layout of {@link mountTree} gives a row, in px. */
export const ROW_HEIGHT = 40;
const INDENT = 10;
const TITLE_OFFSET = 60;
const TREE_WIDTH = 300;

export type NamedInit = TreeNodeInit<string>;

/** A node without children. The name of a node is its ID, its data and its `refKey`. */
export const leaf = (name: string): NamedInit =>
    ({ id: name, refKey: name, data: name, isExpanded: false, children: [] });
export const open = (name: string, ...children: NamedInit[]): NamedInit =>
    ({ ...leaf(name), isExpanded: true, children });
export const closed = (name: string, ...children: NamedInit[]): NamedInit =>
    ({ ...leaf(name), children });
/** A node whose children load when it opens. */
export const lazy = (name: string): NamedInit => ({ ...leaf(name), children: undefined });

/** `count` leaves with the names `<prefix>0`, `<prefix>1`, ... */
export const leaves = (count: number, prefix = "n") =>
    Array.from({ length: count }, (_, index) => leaf(`${prefix}${index}`));

/** A tree of nodes that have a name. */
export function makeTree(nodes: NamedInit[], options: Partial<TreeOptions<string>> = {}) {
    const tree = new Tree<string>({
        lazyLoad: () => [],
        describe: ({ data, children }) => ({ title: data, isFolder: children?.length !== 0 }),
        ...options
    });
    tree.reload(nodes);
    return {
        tree,
        find: (name: string) => findNode(tree, name),
        /** The names of the rows, from top to bottom. */
        names: () => tree.rows.map(({ data }) => data)
    };
}

export interface SceneOptions extends Omit<TreeViewProps<string>, "tree"> {
    options?: Partial<TreeOptions<string>>;
    /** The height of the element that scrolls, in px. 0 for a tree that does not show. */
    viewHeight?: number;
    /** Turns the animations on, which run until the test ends them. */
    hasMotion?: boolean;
    /** The CSS `zoom` of the page. */
    zoom?: number;
}

interface DragInit {
    /** By default, where the last event of a drag was. */
    y?: number;
    data?: DataTransfer;
    /** The time of the event, in ms. */
    time?: number;
    /** The element that the pointer moves to. */
    next?: Element | null;
}

/**
 * Draws a tree in an element that scrolls, with the positions that a browser gives its rows and
 * lists, which happy-dom does not lay out.
 */
export function mountTree(nodes: NamedInit[], sceneOptions: SceneOptions = {}) {
    const { options, viewHeight = 400, hasMotion = false, zoom = 1, ...props } = sceneOptions;
    const { tree, find, names } = makeTree(nodes, options);
    const scroller = document.body.appendChild(document.createElement("div"));
    const layout = new TreeLayout(scroller, viewHeight, zoom);
    const animations = recordAnimations(layout);
    document.body.classList.toggle("motion-disabled", !hasMotion);
    addDragProperties();
    const observers = new Set<() => void>();
    vi.stubGlobal("ResizeObserver", class {
        constructor(private readonly callback: () => void) {}
        observe() { observers.add(this.callback); }
        disconnect() { observers.delete(this.callback); }
    });
    // A spy records each call, which is slow for so many.
    const { getBoundingClientRect } = Element.prototype;
    Element.prototype.getBoundingClientRect = function () { return layout.getRect(this); };
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get")
        .mockImplementation(function (this: HTMLElement) { return layout.getHeight(this); });
    Object.defineProperty(Element.prototype, "currentCSSZoom",
        { configurable: true, get: () => zoom });
    vi.spyOn(document, "elementFromPoint").mockImplementation((_x, y) =>
        [ ...scroller.querySelectorAll(".fancytree-node") ].find((row) => {
            const { top, bottom } = layout.getRect(row);
            return y >= top && y < bottom;
        }) ?? null);
    let pointerY = 0;

    /** What a browser does after the size of the tree or of a row changed. */
    const resize = (height = layout.viewHeight) => {
        const isShowing = !layout.viewHeight && height > 0;
        layout.viewHeight = height;
        // The position of a tree that shows again can be another one, which comes first.
        if (isShowing) act(() => { scroller.dispatchEvent(new Event("scroll")); });
        act(() => { for (const callback of observers) callback(); });
    };
    const unmount = () => act(() => render(null, scroller));
    onTestFinished(() => {
        unmount();
        scroller.remove();
        document.body.classList.remove("motion-disabled");
        Element.prototype.getBoundingClientRect = getBoundingClientRect;
        Reflect.deleteProperty(Element.prototype, "currentCSSZoom");
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    act(() => render(<TreeView tree={tree} {...props} />, scroller));
    resize();

    const list = scroller.querySelector<HTMLElement>(":scope > ul");
    if (!list) throw new Error("The tree has no list.");
    const itemOf = (name: string) => list.querySelector(`#tree-node-${find(name).key}`);
    const partOf = (name: string, selector: string) => {
        const part = itemOf(name)
            ?.querySelector<HTMLElement>(`:scope > .fancytree-node${selector}`);
        if (!part) throw new Error(`${name} has no ${selector || "row"} in the page.`);
        return part;
    };
    return {
        tree, find, names, scroller, list, layout, animations, resize, unmount,
        /** The names of the rows in the page, from top to bottom. */
        drawn: () => [ ...list.querySelectorAll(".fancytree-node") ]
            .filter((row) => !isHiddenRow(row))
            .map((row) => row.querySelector(".fancytree-title")?.textContent),
        isDrawn: (name: string) => !!itemOf(name),
        itemOf,
        rowOf: (name: string) => partOf(name, ""),
        titleOf: (name: string) => partOf(name, " > .fancytree-title"),
        partOf,
        classesOf: (name: string) => [ ...partOf(name, "").classList ],
        scrollTo(top: number) {
            act(() => { scroller.scrollTop = top; });
        },
        press(key: string, init: KeyboardEventInit = {}) {
            const event = new KeyboardEvent("keydown", {
                key, bubbles: true, cancelable: true, ...init
            });
            act(() => { list.dispatchEvent(event); });
            return event;
        },
        /** Sends the event of a drag to an element, `y` px below the upper edge of the view. */
        drag(type: string, element: Element, init: DragInit = {}) {
            const { y = pointerY, data = new DataTransfer(), time = 0, next = null } = init;
            pointerY = y;
            // happy-dom has the method, which throws.
            data.setDragImage = () => {};
            const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY: y });
            Object.defineProperties(event, {
                dataTransfer: { value: data }, timeStamp: { value: time },
                relatedTarget: { value: next }
            });
            act(() => { element.dispatchEvent(event); });
            return event;
        },
        /** Runs the change, its requests and its drawing. */
        run: (change: () => unknown) => act(async () => { await change(); }),
        settle
    };
}

export type TreeScene = ReturnType<typeof mountTree>;

/** A place in the scrolled content, in px. */
interface Box {
    top: number;
    height: number;
}

/** The positions of the rows and the lists, from their styles and their places in the page. */
class TreeLayout {
    private scrollTop = 0;
    /** The height that an animation gives a list. */
    readonly animatedHeights = new Map<Element, number>();
    /** The rows that a theme makes taller, by their element. */
    readonly rowHeights = new Map<Element, number>();
    /** The padding of the element that scrolls, above the list. */
    paddingTop = 0;

    constructor(
        private readonly scroller: HTMLElement, public viewHeight: number,
        private readonly zoom: number
    ) {
        Object.defineProperties(scroller, {
            clientHeight: { get: () => this.viewHeight },
            scrollHeight: { get: () => Math.max(this.viewHeight, this.contentHeight) },
            // An element that does not show has no position, and comes back with its last one.
            scrollTop: {
                get: () => (this.viewHeight ? this.limit(this.scrollTop) : 0),
                set: (top: number) => { if (this.viewHeight) this.scrollTo(top); }
            }
        });
    }

    /** Loses the position of a tree that does not show. */
    loseScroll() {
        this.scrollTop = 0;
    }

    /** Reports the scroll that the browser makes before the next frame for a shorter content. */
    correctScroll() {
        act(() => this.scrollTo(this.scrollTop));
    }

    private scrollTo(top: number) {
        const previous = this.scrollTop;
        this.scrollTop = this.limit(top);
        if (this.scrollTop !== previous) this.scroller.dispatchEvent(new Event("scroll"));
    }

    private limit(top: number) {
        return Math.max(0, Math.min(top, this.scroller.scrollHeight - this.viewHeight));
    }

    /** The height of all the lists together. */
    get contentHeight() {
        const list = this.scroller.querySelector(":scope > ul");
        return list ? this.paddingTop + this.getHeight(list) : 0;
    }

    getHeight(element: Element) {
        return this.placeAll().get(element)?.height ?? 0;
    }

    /** The place of an element in the page, where its pixels are zoomed. */
    getRect(element: Element) {
        const { zoom } = this;
        if (element === this.scroller) {
            return new DOMRect(0, 0, TREE_WIDTH * zoom, this.viewHeight * zoom);
        }
        // The parts of a row are as tall as the row.
        const box = this.placeAll().get(element.closest(".fancytree-node") ?? element);
        if (!box) return new DOMRect();
        let left = element.classList.contains("fancytree-title") ? TITLE_OFFSET : 0;
        for (let list = element.closest("ul ul"); list;) {
            left += INDENT;
            list = list.parentElement?.closest("ul ul") ?? null;
        }
        const top = box.top - this.scroller.scrollTop;
        return new DOMRect(
            left * zoom, top * zoom, (TREE_WIDTH - left) * zoom, box.height * zoom);
    }

    /** Places the lists, their items and the rows, from top to bottom. */
    placeAll() {
        const boxes = new Map<Element, Box>();
        const place = (element: Element, top: number) => {
            let height: number;
            if (element.matches(".fancytree-node")) {
                height = isHiddenRow(element) ? 0 : this.rowHeights.get(element) ?? ROW_HEIGHT;
            } else {
                height = getLength(element, "paddingTop");
                for (const child of element.children) {
                    height += getLength(child, "marginTop");
                    height += place(child, top + height);
                }
                height += getLength(element, "paddingBottom");
                height = this.animatedHeights.get(element) ?? height;
            }
            boxes.set(element, { top, height });
            return height;
        };
        const list = this.scroller.querySelector(":scope > ul");
        if (list) place(list, this.paddingTop);
        return boxes;
    }
}

/** Whether the stylesheet hides a row, as it does for the parents of the only branch that shows. */
function isHiddenRow({ classList }: Element) {
    return classList.contains("fancytree-submatch") && !classList.contains("fancytree-match");
}

/** An animation that runs until the test ends it. */
interface FakeAnimation {
    list: Element;
    /** The first and the last height, in px. */
    heights: number[];
    /** Moves the list to a height on its way. */
    moveTo(height: number): void;
    finish(): Promise<void>;
    isCanceled: boolean;
}

/** Records the animations of the lists, which give them their heights. */
function recordAnimations({ animatedHeights }: TreeLayout) {
    const animations: FakeAnimation[] = [];
    function animate(this: Element, keyframes: { height: string }[]) {
        const heights = keyframes.map(({ height }) => parseFloat(height));
        const { promise: finished, resolve, reject } = defer<void>();
        const animation: FakeAnimation = {
            list: this, heights, isCanceled: false,
            moveTo: (height) => void animatedHeights.set(this, height),
            finish: () => {
                if (!animation.isCanceled) animatedHeights.set(this, heights.at(-1) ?? 0);
                resolve();
                return settle();
            }
        };
        animatedHeights.set(this, heights[0]);
        animations.push(animation);
        return {
            finished,
            cancel: () => {
                animation.isCanceled = true;
                if (animations.findLast(({ list }) => list === this) === animation) {
                    animatedHeights.delete(this);
                }
                reject(new DOMException("The animation was canceled.", "AbortError"));
            }
        };
    }
    vi.spyOn(Element.prototype, "animate").mockImplementation(animate as never);
    return animations;
}

/**
 * Gives happy-dom the `on*` properties of the drag events. Preact looks for them to find the name
 * of an event, and otherwise listens to `DragStart` in place of `dragstart`.
 */
export function addDragProperties() {
    for (const type of [ "start", "enter", "over", "leave", "end" ]) {
        Object.defineProperty(HTMLElement.prototype, `ondrag${type}`,
            { value: null, writable: true, configurable: true });
    }
    Object.defineProperty(HTMLElement.prototype, "ondrop",
        { value: null, writable: true, configurable: true });
}

/** A promise that the test settles. */
export function defer<T>() {
    let resolve: (value: T) => void = () => {};
    let reject: (reason: unknown) => void = () => {};
    const promise = new Promise<T>((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
    });
    return { promise, resolve, reject };
}

/** Random numbers from 0 to 1 (Mulberry32), the same ones for each seed. */
export function makeRandom(seed: number) {
    let state = seed;
    return () => {
        state = (state + 0x6D2B79F5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Runs the pending promises, and the drawing that follows. */
function settle() {
    return act(async () => { await new Promise((resume) => setTimeout(resume)); });
}

function findNode(tree: Tree<string>, name: string) {
    let found: TreeNode<string> | undefined;
    tree.visit((node) => {
        if (node.data === name) found = node;
        return !found;
    });
    if (!found) throw new Error(`The tree has no node ${name}.`);
    return found;
}

function getLength(element: Element, property: "paddingTop" | "paddingBottom" | "marginTop") {
    return parseFloat((element as HTMLElement).style[property]) || 0;
}
