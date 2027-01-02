/**
 * Drag and drop for a tree, with the browser's own events. The places of a drop, the classes of the
 * rows and the marker are those of Fancytree. Credits in `tree_model.ts`.
 */

import type { TargetedDragEvent } from "preact";
import { useRef, useState } from "preact/hooks";

import type { Tree, TreeNode } from "./tree_model";
import { getZoom, type TreeViewport } from "./tree_viewport";

/** Where a drop goes: between rows, or into the node. */
export type DropPlace = "before" | "after" | "over";

export interface TreeDragOptions<T> {
    /**
     * Fills in what is dragged. Returns the nodes that move in the order that a drop gives them,
     * or none to refuse the drag.
     */
    dragStart(node: TreeNode<T>, data: DataTransfer): TreeNode<T>[];
    /** Where the node takes the drop: everywhere with `true`. */
    dragEnter(node: TreeNode<T>, data: DataTransfer): boolean | DropPlace[];
    /** The drop itself. */
    dragDrop(node: TreeNode<T>, place: DropPlace, data: DataTransfer): void;
}

/** The line between two rows that shows where the drop goes. */
interface DropLine {
    place: DropPlace;
    /** The position in the element that the tree and the marker are placed in, in px. */
    top: number;
    start: number;
}

/** The row under the pointer. */
interface Hover<T> {
    node: TreeNode<T>;
    places: readonly DropPlace[];
    place: DropPlace | null;
    /** The child that a drop after the node goes before. */
    firstChild?: TreeNode<T>;
    /** Since when the drop goes into the node, until the node starts to open. */
    restingSince: number;
}

const ALL_PLACES: DropPlace[] = [ "before", "after", "over" ];
/** How long a drag rests on a closed node before it opens, in ms. */
const OPEN_DELAY = 600;
/** How far the line starts before the title, in px. */
const LINE_OFFSET = 40;
/** The distance from an edge of the tree that scrolls it, and by how much, in px. */
const SCROLL_ZONE = 20;
const SCROLL_STEP = 5;

/**
 * Drags the nodes of a tree, and takes drops between and into them. Returns the handlers for its
 * list, and where to draw the {@link TreeDropMarker}.
 */
export function useTreeDrag<T>(
    tree: Tree<T>, viewport: TreeViewport<T>, options: TreeDragOptions<T> | undefined
) {
    const draggedRef = useRef<TreeNode<T>[]>([]);
    const hoverRef = useRef<Hover<T> | null>(null);
    const [ dropLine, setDropLine ] = useState<DropLine | null>(null);

    if (!options) return { dropLine: null };
    const { dragStart, dragEnter, dragDrop } = options;

    function leave() {
        hoverRef.current = null;
        setDropLine(null);
        markTarget(tree, null, null);
    }

    function finish() {
        draggedRef.current = [];
        viewport.pinnedNode = null;
        leave();
    }

    /** Where a drop on the row goes, if it is allowed there and changes something. */
    function findPlace(row: HTMLElement, { node, places }: Hover<T>, clientY: number) {
        const place = getPlace(row, clientY, places);
        return place && !staysInPlace(draggedRef.current, node, place) ? place : null;
    }

    function onDragStart(event: TargetedDragEvent<HTMLElement>) {
        const row = getRowOf(event.target);
        const node = viewport.getNodeAt(row);
        if (!node || !event.dataTransfer) return;
        event.dataTransfer.effectAllowed = "all";
        draggedRef.current = dragStart(node, event.dataTransfer);
        if (!draggedRef.current.length) {
            event.preventDefault();
            return;
        }
        // The browser ends a drag whose element leaves the page.
        viewport.pinnedNode = node;
        const title = row?.querySelector(".fancytree-title");
        if (title) event.dataTransfer.setDragImage(title, -10, -10);
    }

    function onDragOver(event: TargetedDragEvent<HTMLElement>) {
        const list = event.currentTarget;
        if (list.parentElement) scrollNearEdge(list.parentElement, event.clientY);
        const row = getRowAt(event);
        const node = viewport.getNodeAt(row);
        if (!row || !node || !event.dataTransfer) {
            leave();
            return;
        }

        const dragged = draggedRef.current;
        if (hoverRef.current?.node !== node) {
            const isInside = dragged.some((source) =>
                node === source || node.isDescendantOf(source));
            const answer = !isInside && dragEnter(node, event.dataTransfer);
            const places = answer === true ? ALL_PLACES : answer || [];
            hoverRef.current = { node, places, place: null, restingSince: event.timeStamp };
        }
        const hover = hoverRef.current;
        hover.place = findPlace(row, hover, event.clientY);
        hover.firstChild = getFirstChild(node);
        markTarget(tree, node, hover.place);
        setDropLine(hover.place && getDropLine(list, row, node, hover.place));

        if (hover.place !== "over" || node.isExpanded() || !node.isFolder()) {
            hover.restingSince = event.timeStamp;
        } else if (event.timeStamp - hover.restingSince > OPEN_DELAY) {
            hover.restingSince = Infinity;
            node.reportIfFails(node.setExpanded());
        }
        if (!hover.place) return;
        event.dataTransfer.dropEffect = "move";
        event.preventDefault();
        event.stopPropagation();
    }

    function onDragLeave(event: TargetedDragEvent<HTMLElement>) {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) leave();
    }

    function onDrop(event: TargetedDragEvent<HTMLElement>) {
        const hover = hoverRef.current;
        const row = getRowAt(event);
        // Since the tree showed where the drop goes, the rows can have moved, and the node opened.
        const isUnchanged = !!row && !!hover && viewport.getNodeAt(row) === hover.node
            && hover.node.isVisible() && findPlace(row, hover, event.clientY) === hover.place
            && (hover.place !== "after" || getFirstChild(hover.node) === hover.firstChild);
        finish();
        if (!hover?.place || !event.dataTransfer) return;
        event.preventDefault();
        event.stopPropagation();
        if (isUnchanged) dragDrop(hover.node, hover.place, event.dataTransfer);
    }

    return {
        dropLine, onDragStart, onDragEnter: onDragOver, onDragOver, onDragLeave, onDrop,
        onDragEnd: finish
    };
}

/** Drawn beside the list, so that both have the same offset parent. */
export function TreeDropMarker({ place, top, start }: DropLine) {
    return (
        <div
            id="fancytree-drop-marker"
            className={`fancytree-drop-${place}`}
            style={{ top: `${top}px`, insetInlineStart: `${start}px` }}
        />
    );
}

function getRowOf(target: EventTarget | null) {
    return target instanceof Element ? target.closest<HTMLElement>(".fancytree-node") : null;
}

/**
 * The row at the height of the pointer. The target of the event can have another row, which moved
 * since, or none, as in the indent of a list.
 */
function getRowAt({ clientY, currentTarget, target }: TargetedDragEvent<HTMLElement>) {
    const row = getRowOf(target);
    const box = row?.getBoundingClientRect();
    if (box && clientY >= box.top && clientY <= box.bottom) return row;
    const { left, width } = currentTarget.getBoundingClientRect();
    return getRowOf(document.elementFromPoint?.(left + width / 2, clientY));
}

/** A quarter of the row at each end is before or after it, or half without a place in between. */
function getPlace(row: HTMLElement, clientY: number, places: readonly DropPlace[]) {
    const { top, height } = row.getBoundingClientRect();
    const position = (clientY - top) / height;
    const edge = places.includes("over") ? 0.25 : 0.5;
    if (places.includes("after") && position > 1 - edge) return "after";
    if (places.includes("before") && position <= edge) return "before";
    return places.includes("over") ? "over" : null;
}

/** Whether the drop puts the dragged nodes where they are already, one after the other. */
function staysInPlace<T>(dragged: TreeNode<T>[], target: TreeNode<T>, place: DropPlace) {
    const [ first ] = dragged;
    const last = dragged.at(-1);
    const isThere = {
        before: () => last?.getNextSibling() === target,
        after: () => {
            const firstChild = getFirstChild(target);
            return firstChild ? first === firstChild : first?.getPrevSibling() === target;
        },
        over: () => last?.parent === target && !last.getNextSibling()
    }[place]();
    if (!isThere) return false;
    const siblings = first?.parent?.children?.filter(({ isHidden }) => !isHidden) ?? [];
    const start = siblings.indexOf(first);
    return dragged.every((node, index) => node === siblings[start + index]);
}

/** The child that a drop after the node goes before, which is its first one while it is open. */
function getFirstChild<T>(node: TreeNode<T>) {
    return node.isExpanded() ? node.children?.[0] : undefined;
}

function markTarget<T>(tree: Tree<T>, node: TreeNode<T> | null, place: DropPlace | null) {
    const marks = {
        "fancytree-drop-target": !!place, "fancytree-drop-accept": place === "over",
        "fancytree-drop-before": place === "before", "fancytree-drop-after": place === "after"
    };
    for (const [ className, isMarked ] of Object.entries(marks)) {
        tree.setMark(className, isMarked ? node : null);
    }
}

/** A drop after an open node goes before its first child, so the line starts at that child. */
function getDropLine<T>(
    list: HTMLElement, row: HTMLElement, node: TreeNode<T>, place: DropPlace
): DropLine {
    const firstChild = place === "after" && node.isExpanded()
        ? row.parentElement?.querySelector(":scope > ul .fancytree-title") : null;
    const title = (firstChild ?? row.querySelector(".fancytree-title") ?? row)
        .getBoundingClientRect();
    const { top, bottom } = row.getBoundingClientRect();
    const y = { before: top, after: bottom, over: (top + bottom) / 2 }[place];
    const origin = list.offsetParent ?? document.documentElement;
    const box = origin.getBoundingClientRect();
    const isRtl = getComputedStyle(row).direction === "rtl";
    const start = isRtl ? box.right - title.right : title.left - box.left;
    const zoom = getZoom(list);
    return {
        place,
        top: (y - box.top) / zoom - origin.clientTop + origin.scrollTop,
        start: start / zoom - LINE_OFFSET
    };
}

function scrollNearEdge(scroller: HTMLElement, clientY: number) {
    const { top, bottom } = scroller.getBoundingClientRect();
    if (bottom - clientY < SCROLL_ZONE) {
        scroller.scrollTop += SCROLL_STEP;
    } else if (clientY - top < SCROLL_ZONE) {
        scroller.scrollTop -= SCROLL_STEP;
    }
}
