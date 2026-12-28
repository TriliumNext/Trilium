/**
 * Makes a selection that the user drags from the text of `container` onto a code block include the
 * whole block. The code is in an editor of its own, and browsers do not extend a selection into it
 * or select only a part of it. Returns a function that removes the listeners.
 */
export function setupCodeBlockDragSelection(container: HTMLElement) {
    let press: MouseEvent | null = null;
    /** Where the drag started. Browsers can lose it while the pointer is over a code block. */
    let anchor: SelectionPoint | null = null;
    /** The code block under the pointer. */
    let codeBlock: Element | null = null;
    let appliedEnds: SelectionEnds | null = null;

    function includeCodeBlock() {
        const selection = document.getSelection();
        const parent = codeBlock?.parentNode;
        if (!selection || !codeBlock || !parent || !anchor?.node.isConnected) return;
        // Setting the selection fires `selectionchange` again.
        if (isSelectionAt(selection, appliedEnds)) return;

        const index = [ ...parent.childNodes ].indexOf(codeBlock);
        const start = document.createRange();
        start.setStart(anchor.node, anchor.offset);
        const isAfterAnchor = start.comparePoint(parent, index) >= 0;
        selection.setBaseAndExtent(
            anchor.node, anchor.offset, parent, isAfterAnchor ? index + 1 : index
        );
        appliedEnds = getSelectionEnds(selection);
    }

    function onMouseMove(e: MouseEvent) {
        const isDragging = (e.buttons & PRIMARY_BUTTON) !== 0;
        if (!press || !isDragging || press.defaultPrevented) {
            stop();
            return;
        }

        const hoveredCodeBlock = findCodeBlockBeside(press.target, e.target);
        if (hoveredCodeBlock !== codeBlock) {
            codeBlock = hoveredCodeBlock;
            appliedEnds = null;
        }
        if (anchor) {
            includeCodeBlock();
        } else {
            // Chromium starts a drag and drop if the selection changes before it handles this move.
            anchor = getAnchor();
        }
    }

    function onMouseUp() {
        includeCodeBlock();
        stop();
    }

    function onMouseDown(e: MouseEvent) {
        stop();
        press = e;
        window.addEventListener("mousemove", onMouseMove, true);
        window.addEventListener("mouseup", onMouseUp, true);
        // The capture phase runs before the text editor reads the selection.
        window.addEventListener("selectionchange", includeCodeBlock, true);
    }

    function stop() {
        press = anchor = codeBlock = appliedEnds = null;
        window.removeEventListener("mousemove", onMouseMove, true);
        window.removeEventListener("mouseup", onMouseUp, true);
        window.removeEventListener("selectionchange", includeCodeBlock, true);
    }

    container.addEventListener("mousedown", onMouseDown, true);
    return () => {
        stop();
        container.removeEventListener("mousedown", onMouseDown, true);
    };
}

/** The bit of the primary button in `MouseEvent.buttons`. */
const PRIMARY_BUTTON = 1;

interface SelectionPoint {
    node: Node;
    offset: number;
}

type SelectionEnds = ReturnType<typeof getSelectionEnds>;

/**
 * The code block that contains `hovered`, if a selection that starts at `pressed` can include it:
 * `pressed` is outside the block and in the same editable element, such as a table cell.
 */
function findCodeBlockBeside(pressed: EventTarget | null, hovered: EventTarget | null) {
    if (!(pressed instanceof Element) || !(hovered instanceof Element)) return null;

    const codeBlock = hovered.closest(".type-extendedCodeBlock")?.closest(".include-note");
    if (!codeBlock || codeBlock.contains(pressed)) return null;

    const isInSameEditable = pressed.closest("[contenteditable]")
        === codeBlock.parentElement?.closest("[contenteditable]");
    return isInSameEditable ? codeBlock : null;
}

function getAnchor(): SelectionPoint | null {
    const selection = document.getSelection();
    return selection?.anchorNode
        ? { node: selection.anchorNode, offset: selection.anchorOffset }
        : null;
}

function getSelectionEnds({ anchorNode, anchorOffset, focusNode, focusOffset }: Selection) {
    return { anchorNode, anchorOffset, focusNode, focusOffset };
}

function isSelectionAt(selection: Selection, ends: SelectionEnds | null) {
    return !!ends
        && selection.anchorNode === ends.anchorNode
        && selection.anchorOffset === ends.anchorOffset
        && selection.focusNode === ends.focusNode
        && selection.focusOffset === ends.focusOffset;
}
