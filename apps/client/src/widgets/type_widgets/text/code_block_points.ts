import type VanillaCodeMirror from "@triliumnext/codemirror";

/**
 * The event that a text fires when its selection includes another part of the code of a code block.
 * The page fires no `selectionchange` then, as its own selection takes the block whole.
 */
export const CODE_SELECTION_EVENT = "codeselectionchange";

/** A position in the text of the page. */
export interface TextPoint {
    node: Node;
    offset: number;
}

/** A position in the code of a code block. */
export interface CodePoint {
    /** The embed box of the code block. */
    codeBlock: Element;
    /** The editor of the code, or `null` for a block that a selection takes whole. */
    code: VanillaCodeMirror | null;
    position: number;
}

/** An end of a selection. */
export type SelectionPoint = TextPoint | CodePoint;

/** What tells where a point is in the page. */
type Place = Pick<TextPoint, "node"> | Pick<CodePoint, "codeBlock">;

export function isCodePoint(point: SelectionPoint): point is CodePoint {
    return "codeBlock" in point;
}

export function isSamePoint(first: SelectionPoint, second: SelectionPoint) {
    if (isCodePoint(first)) {
        return isCodePoint(second)
            && first.codeBlock === second.codeBlock && first.position === second.position;
    }
    return !isCodePoint(second) && first.node === second.node && first.offset === second.offset;
}

/** Whether a selection from `anchor` to `focus`, which are not in the same code, goes forward. */
export function isForwardSelection(anchor: SelectionPoint, focus: SelectionPoint) {
    const from = isCodePoint(anchor) ? getPointBeside(anchor.codeBlock, false) : anchor;
    const to = isCodePoint(focus) ? getPointBeside(focus.codeBlock, false) : focus;
    const range = document.createRange();
    range.setStart(from.node, from.offset);
    const order = range.comparePoint(to.node, to.offset);
    // The code comes after the text position right before its block.
    return isCodePoint(anchor) ? order > 0 : order >= 0;
}

/** The position in the page right before `element`, or right after it. */
export function getPointBeside(element: Element, isAfter: boolean): TextPoint {
    const node = element.parentNode as ParentNode;
    const index = [ ...node.childNodes ].indexOf(element as ChildNode);
    return { node, offset: isAfter ? index + 1 : index };
}

/**
 * The position next to `codeBlock` in `container`, after it or before it: in the text there, or at
 * the edge of the block when an object is there. `null` when the block is the last or the first.
 */
export function getTextBeside(
    codeBlock: Element, isAfter: boolean, container: Element
): TextPoint | null {
    const neighbor = getNeighbor(codeBlock, isAfter, container);
    if (!neighbor) return null;
    if (neighbor.matches(OBJECT_SELECTOR) || neighbor.querySelector(OBJECT_SELECTOR)) {
        return getPointBeside(codeBlock, isAfter);
    }

    const texts = document.createTreeWalker(neighbor, NodeFilter.SHOW_TEXT);
    const text = isAfter ? texts.nextNode() : texts.lastChild();
    return { node: text ?? neighbor, offset: isAfter ? 0 : text?.textContent?.length ?? 0 };
}

/** The element that follows `codeBlock` in the text around it, or that precedes it. */
function getNeighbor(codeBlock: Element, isAfter: boolean, container: Element) {
    const editable = getEditable({ codeBlock });
    let element: Element | null = codeBlock;
    while (element && element !== editable && element !== container) {
        const sibling = isAfter ? element.nextElementSibling : element.previousElementSibling;
        if (sibling && !sibling.matches(FAKE_SELECTION_SELECTOR)) return sibling;
        element = element.parentElement;
    }
    return null;
}

/**
 * The code block next to `focus` in `container`: the next one, or the previous one, when no text
 * is in between. With `isByLine`, the rest of the line of `focus` can be.
 */
export function findAdjacentCodeBlock(
    container: Element, focus: TextPoint, isForward: boolean, isByLine: boolean
) {
    const codeBlocks = getCodeBlocks(container);
    const isAhead = (codeBlock: Element) =>
        isForwardSelection(focus, { codeBlock, code: null, position: 0 });
    const codeBlock = isForward
        ? codeBlocks.find(isAhead)
        : codeBlocks.findLast((candidate) => !isAhead(candidate));
    if (!codeBlock) return null;

    const edge = getPointBeside(codeBlock, !isForward);
    const [ start, end ] = isForward ? [ focus, edge ] : [ edge, focus ];
    const between = document.createRange();
    between.setStart(start.node, start.offset);
    between.setEnd(end.node, end.offset);
    if (between.cloneContents().querySelector(OBJECT_SELECTOR)) return null;

    // The line breaks between the blocks of the HTML do not show.
    const isAdjacent = isByLine ? isOnOneLine(between) : !/[^\r\n]/.test(between.toString());
    return isAdjacent ? codeBlock : null;
}

/** Whether `range` shows on one line. */
function isOnOneLine(range: Range) {
    let bottom: number | null = null;
    for (const rect of range.getClientRects()) {
        // An empty rectangle, as of an empty text node, has no position.
        if (!rect.width && !rect.height) continue;
        if (bottom !== null && Math.round(rect.top) >= bottom) return false;
        bottom = Math.max(bottom ?? 0, Math.round(rect.bottom));
    }
    return true;
}

/** The left edge of a caret at `point`, or `undefined` where the browser has no box for it. */
export function getCaretLeft({ node, offset }: TextPoint) {
    const range = document.createRange();
    range.setStart(node, offset);
    return range.getClientRects()[0]?.left;
}

/** The embed that contains `element`, or `null`. */
export function findEmbed(element: Element) {
    return element.closest(EMBED_SELECTOR);
}

/** The code block that contains `node`, or `null`. */
export function findCodeBlock(node: Node | null) {
    const element = node && getElement({ node });
    return element?.closest(CODE_SELECTOR)?.closest(EMBED_SELECTOR) ?? null;
}

/** The code block in `element` that is level with `y`, for the blank area beside the block. */
export function findCodeBlockAt(element: Element, y: number) {
    return getCodeBlocks(element).find((codeBlock) => {
        const { top, bottom } = codeBlock.getBoundingClientRect();
        return y >= top && y < bottom;
    }) ?? null;
}

function getCodeBlocks(element: Element) {
    return [ ...element.querySelectorAll(CODE_SELECTOR) ]
        .map((code) => code.closest(EMBED_SELECTOR))
        .filter((embed) => embed !== null);
}

/** The element of the page that contains a point. A code block contains none of its points. */
export function getElement(place: Place) {
    const node = "codeBlock" in place ? place.codeBlock.parentNode : place.node;
    return node instanceof Element ? node : node?.parentElement ?? null;
}

/** The closest element around a point with a `contenteditable` attribute, or `null`. */
export function getEditable(place: Place) {
    return getElement(place)?.closest("[contenteditable]") ?? null;
}

export function isInEditableText(place: Place) {
    return getEditable(place)?.getAttribute("contenteditable") === "true";
}

/** The ends of the selection of the page. */
export interface SelectionEnds {
    anchor: TextPoint;
    focus: TextPoint;
}

/** The ends of the selection of the page, or `null` while there is none in the text. */
export function getSelectionEnds(): SelectionEnds | null {
    const selection = document.getSelection();
    if (!selection?.anchorNode || !selection.focusNode
        || getElement({ node: selection.anchorNode })?.closest(FAKE_SELECTION_SELECTOR)) {
        return null;
    }
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    return {
        anchor: { node: anchorNode, offset: anchorOffset },
        focus: { node: focusNode, offset: focusOffset }
    };
}

export function setSelectionEnds({ anchor, focus }: SelectionEnds) {
    document.getSelection()
        ?.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
}

export function isSelectionAt({ anchor, focus }: SelectionEnds) {
    const ends = getSelectionEnds();
    return !!ends && isSamePoint(ends.anchor, anchor) && isSamePoint(ends.focus, focus);
}

const CODE_SELECTOR = ".type-extendedCodeBlock";
const EMBED_SELECTOR = ".include-note";
/** The content that a selection takes whole, other than text. */
const OBJECT_SELECTOR = "img, hr, table, .include-note, .ck-widget";
/** The hidden element that the selection of the page is in while CKEditor selects an object. */
const FAKE_SELECTION_SELECTOR = ".ck-fake-selection-container";
