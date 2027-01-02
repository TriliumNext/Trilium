/**
 * The component that draws a `Tree`, with the keyboard, the mouse, and drag and drop.
 *
 * Written from scratch for Trilium. The interface and the class names follow Fancytree by Martin
 * Wendt, which the note tree used before, so that stylesheets and themes apply to both.
 *
 * Fancytree: https://github.com/mar10/fancytree, Copyright (c) 2008-2023 Martin Wendt, MIT license.
 */

import "./TreeView.css";

import type { ComponentChildren, TargetedEvent, VNode } from "preact";
import { memo } from "preact/compat";
import { useLayoutEffect, useReducer, useRef, useState } from "preact/hooks";

import { type TreeDragOptions, TreeDropMarker, useTreeDrag } from "./tree_drag";
import { runTreeKey } from "./tree_keys";
import type { Tree, TreeNode } from "./tree_model";
import { getRowId, TreeViewport } from "./tree_viewport";

const MIDDLE_BUTTON = 1;

/** What the row of a node shows beside its icon and title. */
export interface TreeRowParts<T> {
    /** The content of the title, by default its text. */
    renderTitle?(node: TreeNode<T>): ComponentChildren;
    /** What follows the title, at the end of the row. */
    renderRowEnd?(node: TreeNode<T>): ComponentChildren;
    /** The tooltip of the icon. */
    getIconTitle?(node: TreeNode<T>): string | undefined;
}

export interface TreeViewProps<T> extends TreeRowParts<T> {
    tree: Tree<T>;
    /** A click on the title or the icon. By default, it activates the node. */
    onNodeClick?(node: TreeNode<T>, target: "title" | "icon", event: MouseEvent): void;
    drag?: TreeDragOptions<T>;
}

/**
 * Draws the tree in its parent element, which scrolls.
 *
 * Only the rows near the view are in the page. The lists of children are nested, as stylesheets and
 * themes expect, with a padding or a margin in place of the rows that are left out. So a list is as
 * tall as all its rows, and CSS can draw along it, for example a line from a node to its children.
 */
export default function TreeView<T>(props: TreeViewProps<T>) {
    const { tree, onNodeClick, drag, ...parts } = props;
    const [ , redraw ] = useReducer<number, void>((count) => count + 1, 0);
    const [ viewport ] = useState(() => new TreeViewport(tree, () => redraw()));
    const listRef = useRef<HTMLUListElement>(null);
    const { dropLine, ...dragHandlers } = useTreeDrag(tree, viewport, drag);

    useLayoutEffect(() => {
        const list = listRef.current;
        const scroller = list?.parentElement;
        return scroller ? viewport.attach(scroller, list) : undefined;
    }, [ viewport ]);

    useLayoutEffect(() => viewport.endDrawing());

    viewport.startDrawing();
    const { items, style } = drawChildren(tree.rootNode, 1, {
        tree, viewport, parts, isDraggable: !!drag
    });
    const { currentNode } = tree;

    return (
        <>
            <ul
                ref={listRef}
                className={getTreeClasses(tree)}
                style={style}
                role="tree"
                tabIndex={0}
                aria-multiselectable="true"
                aria-activedescendant={currentNode ? getRowId(currentNode) : undefined}
                onFocus={() => tree.focusChanged(true)}
                onBlur={({ currentTarget }) => {
                    // The list stays the active element while another window has the focus.
                    if (document.activeElement !== currentTarget) tree.focusChanged(false);
                }}
                onKeyDown={(event) => handleKey(tree, event)}
                onMouseDown={({ target, button }) => {
                    if (button !== MIDDLE_BUTTON) viewport.getNodeAt(target)?.setFocus();
                }}
                onMouseOver={({ target }) => updateTitleTooltip(target)}
                onClick={(event) => {
                    const node = viewport.getNodeAt(event.target);
                    const target = getRowPart(event.target);
                    if (!node) return;
                    if (target === "expander") {
                        toggle(node);
                    } else if (onNodeClick) {
                        onNodeClick(node, target, event);
                    } else {
                        node.setActive();
                    }
                }}
                onDblClick={({ target }) => {
                    const node = viewport.getNodeAt(target);
                    if (node?.isFolder() && getRowPart(target) === "title") toggle(node);
                }}
                {...dragHandlers}
            >
                {items}
            </ul>
            {dropLine && <TreeDropMarker {...dropLine} />}
        </>
    );
}

/** What the rows of one drawing share. */
interface Drawing<T> {
    tree: Tree<T>;
    viewport: TreeViewport<T>;
    parts: TreeRowParts<T>;
    isDraggable: boolean;
}

/** Draws the children of a node that are near the view, with the room of those that are not. */
function drawChildren<T>(parent: TreeNode<T>, level: number, drawing: Drawing<T>) {
    const { viewport } = drawing;
    const { children, rest } = viewport.getDrawnChildren(parent);
    const toHeight = (rows: number) => (rows ? `${rows * viewport.rowHeight}px` : undefined);
    const items = children.map(({ node, gap }, index) =>
        drawItem(node, level, index ? toHeight(gap) : undefined, drawing));
    const style = {
        paddingTop: toHeight(children[0]?.gap ?? 0), paddingBottom: toHeight(rest)
    };
    return { items, style };
}

function drawItem<T>(
    node: TreeNode<T>, level: number, marginTop: string | undefined, drawing: Drawing<T>
): VNode {
    const { tree, viewport, parts, isDraggable } = drawing;
    const id = getRowId(node);
    viewport.drawnNodes.set(id, node);
    const classes = [
        isLastSibling(node) && "fancytree-lastsib",
        viewport.toggling.has(node) && "fancytree-animating"
    ];
    const hiddenLevels = tree.branch ? tree.branch.getLevel() - 1 : 0;
    // The parents of the only branch that shows are in the page only for its place in the lists.
    const semantics = node.row < 0 ? { role: "presentation" } as const : {
        role: "treeitem",
        // Chromium leaves the row out of the name, as it is draggable.
        "aria-labelledby": `${id}-title`,
        "aria-level": level - hiddenLevels,
        "aria-posinset": node.position,
        "aria-setsize": node.parent?.shownChildren,
        "aria-expanded": node.isFolder() ? node.isExpanded() : undefined,
        "aria-selected": node.isSelected()
    } as const;

    return (
        <li
            key={node.key}
            id={id}
            className={classes.filter(Boolean).join(" ") || undefined}
            style={{ marginTop }}
            {...semantics}
        >
            <span className={getRowClasses(tree, node)} draggable={isDraggable}>
                <RowContent
                    titleId={`${id}-title`}
                    node={node as TreeNode<unknown>}
                    version={node.version}
                    hasExpander={level > 1 || !tree.options.hasFixedTopLevel}
                    iconTitle={parts.getIconTitle?.(node)}
                    renderTitle={parts.renderTitle as TreeRowParts<unknown>["renderTitle"]}
                    renderRowEnd={parts.renderRowEnd as TreeRowParts<unknown>["renderRowEnd"]}
                />
            </span>
            {drawList(node, level, drawing)}
        </li>
    );
}

/** The list of the children of an open node. One that closes keeps its last drawing. */
function drawList<T>(node: TreeNode<T>, level: number, drawing: Drawing<T>) {
    const { lists } = drawing.viewport;
    if (node.rowEnd > node.row + 1) {
        const { items, style } = drawChildren(node, level + 1, drawing);
        const role = node.row < 0 ? "presentation" : "group";
        lists.set(node, <ul role={role} style={style}>{items}</ul>);
    }
    return lists.get(node);
}

interface RowContentProps extends Omit<TreeRowParts<unknown>, "getIconTitle"> {
    titleId: string;
    node: TreeNode<unknown>;
    /** Changes with the content of the node, which is the same object. */
    version: number;
    hasExpander: boolean;
    iconTitle: string | undefined;
}

const RowContent = memo(function RowContent(props: RowContentProps) {
    const { titleId, node, hasExpander, iconTitle, renderTitle, renderRowEnd } = props;
    return (
        <>
            {hasExpander && <span role="button" className="fancytree-expander" />}
            <span
                role="presentation"
                className={`fancytree-custom-icon ${node.icon ?? ""}`}
                title={iconTitle}
            />
            <span id={titleId} className="fancytree-title">
                {renderTitle ? renderTitle(node) : node.title}
            </span>
            {renderRowEnd?.(node)}
        </>
    );
});

function getTreeClasses<T>(tree: Tree<T>) {
    return [
        "tn-tree ui-fancytree fancytree-container fancytree-plain",
        tree.branch && "fancytree-ext-filter fancytree-ext-filter-hide",
        tree.hasFocus() && "fancytree-treefocus"
    ].filter(Boolean).join(" ");
}

/** The classes that Fancytree gives a row, for the stylesheets and the themes that use them. */
function getRowClasses<T>(tree: Tree<T>, node: TreeNode<T>) {
    const isExpanded = node.isExpanded();
    const isFolder = node.isFolder();
    const isLast = isLastSibling(node);
    const hasChildren = node.children?.length !== 0;
    const hasClones = tree.hasClones(node);
    const expanderState = hasChildren
        ? `${isExpanded ? "e" : "c"}${node.isLoaded() ? "" : "d"}` : "n";
    return [
        "fancytree-node",
        node.isActive() && "fancytree-active",
        tree.hasFocus() && tree.currentNode === node && "fancytree-focused",
        isExpanded && "fancytree-expanded",
        isFolder && "fancytree-folder",
        hasChildren && "fancytree-has-children",
        isLast && "fancytree-lastsib",
        !node.isLoaded() && "fancytree-lazy",
        node.isLoading() && "fancytree-loading",
        node.isSelected() && "fancytree-selected",
        node.extraClasses,
        `fancytree-exp-${expanderState}${isLast ? "l" : ""}`,
        `fancytree-ico-${isExpanded ? "e" : "c"}${isFolder ? "f" : ""}`,
        // The stylesheet hides the rows that do not match: the parents of the branch.
        tree.branch && node.row >= 0 && "fancytree-match",
        tree.branch && node.children?.length && "fancytree-submatch",
        hasClones && "fancytree-clone",
        hasClones && tree.activeNode?.refKey === node.refKey && "fancytree-active-clone",
        ...[ ...tree.marks ].map(([ className, marked ]) => marked === node && className)
    ].filter(Boolean).join(" ");
}

function isLastSibling<T>({ position, parent }: TreeNode<T>) {
    return position === parent?.shownChildren;
}

function handleKey<T>(tree: Tree<T>, event: TargetedEvent<HTMLElement, KeyboardEvent>) {
    const hasModifier = event.ctrlKey || event.altKey || event.metaKey || event.shiftKey;
    // A field inside the tree handles its own keys.
    if (hasModifier || event.target !== event.currentTarget) return;
    if (runTreeKey(tree, event.key, event.repeat)) event.preventDefault();
}

function toggle<T>(node: TreeNode<T>) {
    node.reportIfFails(node.setExpanded(!node.isExpanded() && !node.isOpening()));
}

function getRowPart(target: EventTarget | null) {
    const isOn = (selector: string) => target instanceof Element && !!target.closest(selector);
    if (isOn(".fancytree-expander")) return "expander";
    return isOn(".fancytree-custom-icon") ? "icon" : "title";
}

/** Gives a title that is cut off a tooltip with its text. */
function updateTitleTooltip(target: EventTarget | null) {
    const title = target instanceof Element && target.closest<HTMLElement>(".fancytree-title");
    if (title) title.title = title.scrollWidth > title.clientWidth ? title.innerText : "";
}
