import type { CKTextEditor, ModelPosition } from "@triliumnext/ckeditor5";

import "./block_selection.css";

/** How far the pointer moves before a press on empty space draws a selection box. */
const DRAG_THRESHOLD = 5;
/** How close to the top or bottom of the scrolling area the pointer scrolls it while dragging. */
const SCROLL_EDGE = 40;
const SELECTED_CLASS = "tn-block-selected";

/**
 * Lets a drag that starts on empty space around the blocks of `editor` draw a box, and selects the
 * top-level blocks the box touches, from the first to the last. The empty space is the editable root
 * itself, such as its padding and the gaps between blocks, and the area of `container` around it.
 * Returns a function that removes the listeners.
 */
export function setupBlockSelection(container: HTMLElement, editor: CKTextEditor): () => void {
    const scroller = container.closest<HTMLElement>(".scrolling-container") ?? container;
    let highlighted: HTMLElement[] = [];

    const clearHighlight = () => {
        for (const element of highlighted) element.classList.remove(SELECTED_CLASS);
        highlighted = [];
    };

    const onMouseDown = (event: MouseEvent) => {
        const root = editor.editing.view.getDomRoot();
        if (event.button !== 0 || event.shiftKey || !root || !isEmptySpace(event, root, scroller)) return;

        event.preventDefault();
        const start = { x: event.clientX, y: event.clientY + scroller.scrollTop };
        let box: HTMLDivElement | null = null;
        let last = { x: event.clientX, y: event.clientY };

        const update = () => {
            const top = Math.min(start.y, last.y + scroller.scrollTop) - scroller.scrollTop;
            const bottom = Math.max(start.y, last.y + scroller.scrollTop) - scroller.scrollTop;
            const rect = {
                left: Math.min(start.x, last.x), right: Math.max(start.x, last.x), top, bottom
            };
            if (box) {
                box.style.left = `${rect.left}px`;
                box.style.top = `${rect.top}px`;
                box.style.width = `${rect.right - rect.left}px`;
                box.style.height = `${rect.bottom - rect.top}px`;
            }
            selectBlocks(rect);
        };

        const selectBlocks = (rect: { left: number; right: number; top: number; bottom: number }) => {
            const touched = getTopLevelBlocks(editor, root).filter(({ dom }) => intersects(dom.getBoundingClientRect(), rect));
            clearHighlight();
            const first = touched.at(0);
            const lastBlock = touched.at(-1);
            if (!first || !lastBlock) return;

            editor.model.change((writer) => {
                writer.setSelection(writer.createRange(first.start, lastBlock.end));
            });
            const all = getTopLevelBlocks(editor, root);
            highlighted = all.slice(all.findIndex((block) => block.dom === first.dom),
                all.findIndex((block) => block.dom === lastBlock.dom) + 1).map(({ dom }) => dom);
            for (const element of highlighted) element.classList.add(SELECTED_CLASS);
        };

        const onMove = (moveEvent: MouseEvent) => {
            last = { x: moveEvent.clientX, y: moveEvent.clientY };
            if (!box) {
                if (Math.hypot(last.x - start.x, last.y + scroller.scrollTop - start.y) < DRAG_THRESHOLD) return;
                box = document.createElement("div");
                box.className = "tn-block-selection-box";
                document.body.append(box);
                document.body.classList.add("tn-block-selecting");
                editor.editing.view.focus();
            }
            const bounds = scroller.getBoundingClientRect();
            if (last.y > bounds.bottom - SCROLL_EDGE) scroller.scrollTop += 20;
            else if (last.y < bounds.top + SCROLL_EDGE) scroller.scrollTop -= 20;
            update();
        };

        const onUp = (upEvent: MouseEvent) => {
            window.removeEventListener("mousemove", onMove);
            window.removeEventListener("mouseup", onUp);
            if (box) {
                box.remove();
                document.body.classList.remove("tn-block-selecting");
                return;
            }
            if (upEvent.target === root) placeCaret(editor, upEvent);
        };

        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
    };

    const selection = editor.model.document.selection;
    const onSelectionChange = () => {
        if (!document.body.classList.contains("tn-block-selecting")) clearHighlight();
    };

    scroller.addEventListener("mousedown", onMouseDown);
    selection.on("change:range", onSelectionChange);
    return () => {
        scroller.removeEventListener("mousedown", onMouseDown);
        selection.off("change:range", onSelectionChange);
        clearHighlight();
    };
}

/** Whether a press is on the editable root itself or on the area around it, below its top. */
function isEmptySpace(event: MouseEvent, root: HTMLElement, scroller: HTMLElement) {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return false;
    if (target === root) return true;
    if (!scroller.contains(target) || !target.contains(root)) return false;

    const rect = root.getBoundingClientRect();
    return event.clientY >= rect.top && event.clientX < scroller.getBoundingClientRect().right - 16;
}

/**
 * The top-level elements of the editable root with the model range each one shows. A list shows
 * several list items, and a code block is bound to the `<code>` inside its `<pre>`.
 */
function getTopLevelBlocks(editor: CKTextEditor, root: HTMLElement) {
    const { view, mapper } = editor.editing;
    const blocks: { dom: HTMLElement; start: ModelPosition; end: ModelPosition }[] = [];
    for (const dom of root.children) {
        if (!(dom instanceof HTMLElement)) continue;
        const viewElement = view.domConverter.mapDomToView(dom);
        if (!viewElement?.is("element") || viewElement.is("uiElement")) continue;
        const range = mapper.toModelRange(view.createRangeOn(viewElement));
        if (range.isCollapsed || !range.start.parent.is("rootElement")) continue;
        blocks.push({ dom, start: range.start, end: range.end });
    }
    return blocks;
}

function intersects(a: DOMRect, b: { left: number; right: number; top: number; bottom: number }) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** Puts the caret where a click on the editable root landed, as the browser would have. */
function placeCaret(editor: CKTextEditor, event: MouseEvent) {
    const range = document.caretRangeFromPoint?.(event.clientX, event.clientY);
    editor.editing.view.focus();
    if (!range) return;
    const viewPosition = editor.editing.view.domConverter.domPositionToView(range.startContainer, range.startOffset);
    const modelPosition = viewPosition ? editor.editing.mapper.toModelPosition(viewPosition) : null;
    if (modelPosition && editor.model.schema.checkChild(modelPosition, "$text")) {
        editor.model.change((writer) => writer.setSelection(modelPosition));
    }
}

