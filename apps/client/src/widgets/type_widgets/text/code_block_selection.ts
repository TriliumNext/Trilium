import type { CKTextEditor } from "@triliumnext/ckeditor5";
import type VanillaCodeMirror from "@triliumnext/codemirror";

import { caretFromPoint, isMac } from "../../../services/utils";
import { createEdgeScroller } from "../../react/edge_scroll";
import {
    CODE_SELECTION_EVENT, type CodePoint, findAdjacentCodeBlock, findCodeBlock, findCodeBlockAt,
    findEmbed, getCaretLeft, getEditable, getElement, getPointBeside, getSelectionEnds,
    getTextBeside, isCodePoint, isForwardSelection, isInEditableText, isSamePoint, isSelectionAt,
    type SelectionEnds, type SelectionPoint, setSelectionEnds, type TextPoint
} from "./code_block_points";
import { getEmbedCodeEditor } from "./content_embed_tools";

/**
 * Lets the selection in `container` extend into its code blocks and out of them, by dragging, with
 * Shift+click and with Shift and the arrow keys. The code is in an editor of its own, and browsers
 * extend no selection across the edge of an editor. `textEditor` is the editor of `container`, if
 * any. Returns a function that removes the listeners.
 */
export function setupCodeBlockSelection(container: HTMLElement, textEditor?: CKTextEditor) {
    const selection = new CrossingSelection(container, textEditor);
    containers.add(container);
    const stopDrags = setupDrags(selection);
    const stopKeys = setupKeys(selection);

    return () => {
        stopKeys();
        stopDrags();
        containers.delete(container);
    };
}

/** The containers set up. An embed in one can contain another. */
const containers = new WeakSet<Element>();

/** The innermost container around `node`, or `null`. */
function getContainer(node: Node | null) {
    let element = node && getElement({ node });
    while (element && !containers.has(element)) {
        element = element.parentElement;
    }
    return element;
}

/**
 * A selection that starts or ends in the code of a code block, and continues outside it. The
 * selection of the page takes each code block whole or not at all. The code editors of the blocks
 * at its ends select the part of the code that it includes.
 */
class CrossingSelection {
    anchor: SelectionPoint | null = null;
    focus: SelectionPoint | null = null;
    /** The code editors in which the selection starts or ends. */
    private codes: VanillaCodeMirror[] = [];
    /** The selection of the page. */
    private ends: SelectionEnds | null = null;
    /** Whether the text editor has the selection as well. */
    private isInTextEditor = false;

    constructor(readonly container: HTMLElement, readonly textEditor?: CKTextEditor) {}

    select(anchor: SelectionPoint, focus: SelectionPoint) {
        // The text editor can replace the text while the user drags the selection.
        if (!getElement(anchor)?.isConnected || !getElement(focus)?.isConnected) return;

        if (this.anchor && this.focus && this.ends
            && isSamePoint(this.anchor, anchor) && isSamePoint(this.focus, focus)) {
            // The browser moves the selection while the user drags it.
            if (!isSelectionAt(this.ends)) this.setPageSelection(this.ends);
            return;
        }
        if (isCodePoint(anchor) && isCodePoint(focus) && anchor.codeBlock === focus.codeBlock) {
            this.clear();
            anchor.code?.focusSelection(anchor.position, focus.position);
            return;
        }

        this.focusText();
        const isForward = isForwardSelection(anchor, focus);
        this.setPageSelection({
            anchor: selectCode(anchor, isForward, true),
            focus: selectCode(focus, !isForward, false)
        });

        const codes = [ anchor, focus ].flatMap((point) =>
            isCodePoint(point) && point.code ? [ point.code ] : []);
        for (const code of this.codes) {
            if (!codes.includes(code)) code.leaveHostSelection();
        }
        this.codes = codes;
        this.anchor = anchor;
        this.focus = focus;
        this.ends = getSelectionEnds();
        this.isInTextEditor = !!this.textEditor && isInEditableText(anchor);
        if (this.isInTextEditor) {
            this.textEditor?.plugins.get("CodeBlockSelection")
                .select(getParts(codes), () => this.clear());
        }
        this.container.dispatchEvent(new Event(CODE_SELECTION_EVENT, { bubbles: true }));
    }

    /** Ends the selection. The selection of the page then takes whole code blocks again. */
    clear() {
        const { codes } = this;
        this.codes = [];
        this.anchor = this.focus = this.ends = null;
        this.textEditor?.plugins.get("CodeBlockSelection").clear();
        for (const code of codes) {
            code.leaveHostSelection();
        }
    }

    /** Ends the selection if the page has another one. The text editor ends the one that it has. */
    checkPage() {
        if (this.ends && !this.isInTextEditor && !isSelectionAt(this.ends)) this.clear();
    }

    /** Whether the selection includes the code at `position`, in an embed that it covers. */
    includes(code: VanillaCodeMirror, position: number) {
        const { from, to } = code.state.selection.main;
        return !this.codes.includes(code) || (position >= from && position <= to);
    }

    /** The editor of the code in `codeBlock`, or `null` where a selection takes the block whole. */
    getCode(codeBlock: Element) {
        // The text editor does not copy the static content of an embed.
        const isStatic = !!this.textEditor && !isInEditableText({ codeBlock });
        const code = isStatic ? null : getEmbedCodeEditor(codeBlock);
        return code?.dom.checkVisibility() ? code : null;
    }

    /** The code that has the focus, with the ends of its selection, or `null`. */
    getFocusedCode() {
        const focused = document.activeElement;
        const codeBlock = findCodeBlock(focused);
        if (!codeBlock || getContainer(codeBlock) !== this.container) return null;

        const code = this.getCode(codeBlock);
        if (code?.contentDOM !== focused) return null;

        const { anchor, head } = code.state.selection.main;
        return { codeBlock, code, anchor, head };
    }

    private setPageSelection(ends: SelectionEnds) {
        setSelectionEnds(ends);
        // Chromium focuses the code when a selection of read-only text starts right before it.
        this.focusText();
    }

    /** Moves the focus from the code to the text, as the selection leaves the code. */
    private focusText() {
        const focused = document.activeElement;
        if (!(focused instanceof HTMLElement) || !focused.closest(".cm-editor")) return;

        if (this.textEditor) {
            this.textEditor.editing.view.focus();
        } else {
            focused.blur();
        }
    }
}

/**
 * Selects the code from `point`, an end of the selection, to the edge of the code past which the
 * selection continues. Returns the position of that end in the page.
 */
function selectCode(point: SelectionPoint, isStart: boolean, isAnchor: boolean): TextPoint {
    if (!isCodePoint(point)) return point;

    const { codeBlock, code, position } = point;
    if (!code) return getPointBeside(codeBlock, !isStart);

    const edge = isStart ? code.state.doc.length : 0;
    code.selectInHost(isAnchor ? position : edge, isAnchor ? edge : position);
    // A block without selected code stays outside the selection of the page.
    return getPointBeside(codeBlock, isStart === (position === edge));
}

/** The selected parts of the code in `codes`, without code selected whole or not at all. */
function getParts(codes: VanillaCodeMirror[]) {
    return codes.flatMap(({ dom, state: { doc, selection: { main: { from, to } } } }) =>
        from < to && to - from < doc.length ? [ { element: dom, from, to } ] : []);
}

/** Code that is pressed. */
interface PressedCode {
    codeBlock: Element;
    code: VanillaCodeMirror;
    /** The selection of the code before the press. */
    selection: VanillaCodeMirror["state"]["selection"]["main"];
}

/** A press of the mouse that can start a selection. */
interface Press {
    /** The event of the press, or of the last move. */
    pointer: MouseEvent;
    /** The editable element of the press, which the selection does not leave. */
    editable: Element | null;
    /** The code that is pressed, or `null` for a press in the text. */
    origin: PressedCode | null;
    /** Where the selection starts. `null` until the pointer moves. */
    anchor: SelectionPoint | null;
    /** Whether the selection is extended here in the text as well, instead of by the browser. */
    isOwner: boolean;
}

/** Extends the selection with the mouse. */
function setupDrags(selection: CrossingSelection) {
    const { container } = selection;
    let press: Press | null = null;
    let isTakingOver = false;
    const scroller = createEdgeScroller({ margin: SCROLL_MARGIN, onScroll });

    /** The point nearest to the pointer at which a selection in `editable` can end, or `null`. */
    function getPointAt({ clientX, clientY }: MouseEvent, editable: Element | null) {
        const { left, top, right, bottom } = getShownBox(container);
        const x = Math.max(left, Math.min(clientX, right - 1));
        const y = Math.max(top, Math.min(clientY, bottom - 1));
        const target = document.elementFromPoint(x, y);
        if (!target || !container.contains(target)) return null;

        const hovered = findCodeBlock(target) ?? findCodeBlockAt(target, y);
        const caret = hovered ? null : caretFromPoint(x, y);
        // Between two blocks, the nearest caret can be in the code.
        const codeBlock = hovered ?? (caret && findCodeBlock(caret.node));
        const code = codeBlock && selection.getCode(codeBlock);
        const point: SelectionPoint | null = codeBlock
            ? { codeBlock, code, position: code?.posAtCoords({ x, y }, false) ?? 0 }
            : caret;
        return point && getEditable(point) === editable ? point : null;
    }

    /**
     * Extends the selection to the pointer, unless the browser or CodeMirror does. `isScroll` tells
     * that the text has moved instead of the pointer. Not all browsers follow it past a code block.
     */
    function extendToPointer(isScroll = false) {
        const focus = press && getPointAt(press.pointer, press.editable);
        if (!press || !focus) return;

        const { isOwner, origin } = press;
        if (!isOwner && origin) {
            const isInOrigin = isCodePoint(focus) && focus.codeBlock === origin.codeBlock;
            if (isInOrigin || isSelectionPressed(origin)) return;
            takeOver(press, origin);
        } else if (!isOwner && !isCodePoint(focus) && !(isScroll && selection.anchor)) {
            return;
        }
        if (press.anchor) selection.select(press.anchor, focus);
    }

    function onScroll() {
        extendToPointer(true);
    }

    /** Ends the selection that CodeMirror makes, to extend it outside the code. */
    function takeOver(press: Press, { codeBlock, code }: PressedCode) {
        press.anchor = { codeBlock, code, position: code.state.selection.main.anchor };
        press.isOwner = true;
        // Dispatches a move of the mouse.
        isTakingOver = true;
        code.endMouseSelection();
        isTakingOver = false;
    }

    function onMouseMove(e: MouseEvent) {
        if (isTakingOver) return;
        if (!press || !(e.buttons & PRIMARY_BUTTON)) {
            stop();
            return;
        }

        const { anchor, origin, pointer } = press;
        press.pointer = e;
        if (!anchor && !origin) {
            if (pointer.defaultPrevented) {
                stop();
                return;
            }
            // Chromium starts a drag and drop if the selection changes before it handles this move.
            press.anchor = getSelectionEnds()?.anchor ?? null;
            return;
        }

        extendToPointer();
        const scrollingElement = press.isOwner ? getScrollingElement(container) : null;
        if (scrollingElement) {
            scroller.update([ { element: scrollingElement, axis: "y" } ], e.clientX, e.clientY);
        }
    }

    function onMouseUp() {
        extendToPointer();
        stop();
    }

    function onSelectionChange() {
        extendToPointer();
        selection.checkPage();
    }

    function onMouseDown(e: MouseEvent) {
        stop();
        const { target } = e;
        if (!(target instanceof Element) || getContainer(target) !== container) return;
        if (opensMenu(e)) {
            onMenuPress(e, target);
            return;
        }
        if (e.button !== 0) return;
        if (e.shiftKey && extendByClick(e)) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }

        const codeBlock = findCodeBlock(target);
        if (!codeBlock) {
            const editable = getEditable({ node: target });
            start({ pointer: e, editable, origin: null, anchor: null, isOwner: false });
            return;
        }

        const code = selection.getCode(codeBlock);
        if (code?.contentDOM.contains(target)) {
            selection.clear();
            const editable = getEditable({ codeBlock });
            const origin = { codeBlock, code, selection: code.state.selection.main };
            start({ pointer: e, editable, origin, anchor: null, isOwner: false });
        }
    }

    /** Keeps the selection when a menu opens on selected code, for the menu to act on it. */
    function onMenuPress(e: MouseEvent, target: Element) {
        const codeBlock = findEmbed(target);
        if (!codeBlock || !document.getSelection()?.containsNode(codeBlock)) return;

        const code = getEmbedCodeEditor(codeBlock);
        if (!code?.dom.contains(target)) return;

        const position = code.posAtCoords({ x: e.clientX, y: e.clientY }, false);
        if (selection.includes(code, position)) {
            // Browsers focus code that is pressed, whose selection replaces that of the page.
            e.preventDefault();
        } else {
            const caret = { codeBlock, code, position };
            selection.select(caret, caret);
        }
    }

    /** Extends the selection to the pointer. Returns `false` if it is all in the same editor. */
    function extendByClick(e: MouseEvent) {
        const focused = selection.getFocusedCode();
        const anchor = focused
            ? { ...focused, position: focused.anchor }
            : selection.anchor ?? getSelectionEnds()?.anchor;
        if (!anchor || getContainer(getElement(anchor)) !== container) return false;

        const editable = getEditable(anchor);
        const focus = getPointAt(e, editable);
        if (!focus) return false;

        const isInText = !isCodePoint(anchor) && !isCodePoint(focus);
        const isInFocusedCode = isCodePoint(focus) && focus.codeBlock === focused?.codeBlock;
        if (isInText || isInFocusedCode) return false;

        selection.select(anchor, focus);
        start({ pointer: e, editable, origin: null, anchor, isOwner: true });
        return true;
    }

    function start(started: Press) {
        press = started;
        window.addEventListener("mousemove", onMouseMove, true);
        window.addEventListener("mouseup", onMouseUp, true);
        window.addEventListener("dragstart", stop, true);
        window.addEventListener("scroll", onScroll, true);
    }

    function stop() {
        press = null;
        scroller.stop();
        window.removeEventListener("mousemove", onMouseMove, true);
        window.removeEventListener("mouseup", onMouseUp, true);
        window.removeEventListener("dragstart", stop, true);
        window.removeEventListener("scroll", onScroll, true);
    }

    container.addEventListener("mousedown", onMouseDown, true);
    // The capture phase runs before the text editor reads the selection.
    window.addEventListener("selectionchange", onSelectionChange, true);
    return () => {
        stop();
        window.removeEventListener("selectionchange", onSelectionChange, true);
        container.removeEventListener("mousedown", onMouseDown, true);
    };
}

/**
 * Whether the press is on the selected code. Moving the pointer then drags the code, unless
 * CodeMirror starts another selection.
 */
function isSelectionPressed({ code, selection }: PressedCode) {
    return !selection.empty && selection.eq(code.state.selection.main);
}

/** Whether a press of the mouse opens the context menu. */
function opensMenu(e: MouseEvent) {
    return e.button === 2 || (isMac() && e.button === 0 && e.ctrlKey);
}

/** The part of `container` that shows in the window. */
function getShownBox(container: HTMLElement) {
    const box = container.getBoundingClientRect();
    const view = getScrollingElement(container)?.getBoundingClientRect() ?? box;
    return {
        left: Math.max(0, box.left, view.left),
        top: Math.max(0, box.top, view.top),
        right: Math.min(window.innerWidth, box.right, view.right),
        bottom: Math.min(window.innerHeight, box.bottom, view.bottom)
    };
}

function getScrollingElement(container: HTMLElement) {
    return container.closest<HTMLElement>(".scrolling-container");
}

/** The bit of the primary button in `MouseEvent.buttons`. */
const PRIMARY_BUTTON = 1;
/** How near to an edge of the view the pointer scrolls the text, in pixels. */
const SCROLL_MARGIN = 20;

/** How a key extends the selection. */
interface Move {
    /** In text that runs from right to left, a horizontal move goes the other way. */
    isForward: boolean;
    isHorizontal: boolean;
    /** A unit of `Selection.modify()`. */
    unit: "character" | "word" | "line" | "lineboundary" | "documentboundary";
}

/** Whether a move by `unit` can cross an edge of the code. One to a boundary stops there. */
function isStep(unit: Move["unit"]) {
    return unit === "character" || unit === "word" || unit === "line";
}

/** Extends the selection with Shift and the arrow keys, Home and End. */
function setupKeys(selection: CrossingSelection) {
    const { container, textEditor } = selection;

    function onKeyDown(e: KeyboardEvent) {
        if (e.shiftKey && !isInVimCommandMode(textEditor) && extend(e)) {
            e.preventDefault();
            e.stopPropagation();
        }
    }

    /** Extends the selection as `e` does. Returns `false` if the browser or CodeMirror does it. */
    function extend(e: KeyboardEvent) {
        const move = getMove(e);
        if (!move) return false;

        const focused = selection.getFocusedCode();
        if (focused) return leaveCode(focused, move);

        const ends = getSelectionEnds();
        const anchor = selection.anchor ?? ends?.anchor;
        const focus = selection.focus && isCodePoint(selection.focus)
            ? selection.focus
            : ends?.focus;
        if (!anchor || !focus || !isPressedAt(focus, e.target)) return false;

        if (isCodePoint(focus)) {
            extendInCode(anchor, focus, e, move);
            return true;
        }
        const isReversed = move.isHorizontal && isRightToLeft(focus.node);
        return extendInText(anchor, focus, { ...move, isForward: move.isForward !== isReversed });
    }

    /** Whether a key pressed in `target` extends a selection that ends at `focus`. */
    function isPressedAt(focus: SelectionPoint, target: EventTarget | null) {
        if (getContainer(getElement(focus)) !== container) return false;

        const editable = getEditable(focus);
        if (editable) return target === editable;
        // Read-only text does not take the focus, which is on an element around it or in it.
        return target instanceof Element && !target.matches("input, textarea")
            && (target.contains(container) || container.contains(target));
    }

    /** Extends the selection of the code past the edge that its head is at. */
    function leaveCode(
        { codeBlock, code, anchor, head }: NonNullable<ReturnType<typeof selection.getFocusedCode>>,
        { isForward, unit }: Move
    ) {
        const outside = isStep(unit) && head === (isForward ? code.state.doc.length : 0)
            ? getTextBeside(codeBlock, isForward, container)
            : null;
        if (outside) selection.select({ codeBlock, code, position: anchor }, outside);
        return !!outside;
    }

    /** Moves `focus`, the end of the selection, in the code, or past the edge that it is at. */
    function extendInCode(
        anchor: SelectionPoint, { codeBlock, code }: CodePoint, e: KeyboardEvent,
        { isForward, unit }: Move
    ) {
        if (code?.moveInHost(e)) {
            const { head } = code.state.selection.main;
            selection.select(anchor, { codeBlock, code, position: head });
        } else if (isStep(unit)) {
            const outside = getTextBeside(codeBlock, isForward, container);
            if (outside) selection.select(anchor, outside);
        }
    }

    /** Moves `focus`, the end of the selection, in the text, or into the code next to it. */
    function extendInText(anchor: SelectionPoint, focus: TextPoint, { isForward, unit }: Move) {
        const isByLine = unit === "line";
        const codeBlock = isStep(unit)
            ? findAdjacentCodeBlock(container, focus, isForward, isByLine)
            : null;
        if (codeBlock) {
            const left = isByLine ? getCaretLeft(focus) : undefined;
            selection.select(anchor, enterCode(codeBlock, isForward, left));
            return true;
        }
        // The browser extends a selection that has not crossed the edge of a code block.
        if (!selection.anchor) return false;

        document.getSelection()?.modify("extend", isForward ? "forward" : "backward", unit);
        selection.select(anchor, getSelectionEnds()?.focus ?? focus);
        return true;
    }

    /** The point at the near edge of the code in `codeBlock`: below or above `left`, if set. */
    function enterCode(codeBlock: Element, isForward: boolean, left?: number): CodePoint {
        const code = selection.getCode(codeBlock);
        if (!code) return { codeBlock, code, position: 0 };

        const edge = isForward ? 0 : code.state.doc.length;
        const line = code.coordsAtPos(edge);
        const position = left !== undefined && line
            ? code.posAtCoords({ x: left, y: (line.top + line.bottom) / 2 }, false)
            : edge;
        return { codeBlock, code, position };
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
}

/** Whether Vim takes the keys pressed in `textEditor`, as it does in all modes but Insert. */
function isInVimCommandMode(textEditor: CKTextEditor | undefined) {
    const mode = textEditor?.plugins.has("TriliumVim")
        ? textEditor.plugins.get("TriliumVim").status.mode
        : null;
    return !!mode && mode !== "insert";
}

/** How the key of `e` extends a selection, or `null` for a key that is not handled here. */
function getMove(e: KeyboardEvent): Move | null {
    const isWord = isMac() ? e.altKey : e.ctrlKey;
    const isBoundary = isMac() && e.metaKey;
    const hasOtherModifier = isMac() ? e.ctrlKey : e.altKey || e.metaKey;
    if (e.isComposing || e.defaultPrevented || hasOtherModifier) return null;

    switch (e.key) {
        case "ArrowLeft":
        case "ArrowRight": {
            const unit = isWord ? "word" : "character";
            return {
                isForward: e.key === "ArrowRight",
                isHorizontal: true,
                unit: isBoundary ? "lineboundary" : unit
            };
        }
        case "ArrowUp":
        case "ArrowDown":
            return isWord ? null : {
                isForward: e.key === "ArrowDown",
                isHorizontal: false,
                unit: isBoundary ? "documentboundary" : "line"
            };
        case "Home":
        case "End":
            return {
                isForward: e.key === "End",
                isHorizontal: false,
                unit: e.ctrlKey ? "documentboundary" : "lineboundary"
            };
        default:
            return null;
    }
}

function isRightToLeft(node: Node) {
    const element = getElement({ node });
    return !!element && getComputedStyle(element).direction === "rtl";
}
