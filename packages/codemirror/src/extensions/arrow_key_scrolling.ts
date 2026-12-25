import { Prec } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";

/** How far a key scrolls, in pixels, as in Chromium. */
const STEP = 40;

/**
 * Scrolls the code with the arrow keys instead of moving the cursor. Past an edge of the code, the
 * keys scroll the page around it.
 */
const arrowKeyScrolling = Prec.high(keymap.of([
    { key: "ArrowLeft", run: (view) => scrollCode(view, -STEP, 0) },
    { key: "ArrowRight", run: (view) => scrollCode(view, STEP, 0) },
    { key: "ArrowUp", run: (view) => scrollCode(view, 0, -STEP) },
    { key: "ArrowDown", run: (view) => scrollCode(view, 0, STEP) }
]));
export default arrowKeyScrolling;

/** Scrolls the innermost element around the code that can still scroll that way. */
function scrollCode(view: EditorView, left: number, top: number) {
    let element: HTMLElement | null = view.scrollDOM;
    while (element && !scrollElement(element, left, top)) {
        element = element.parentElement;
    }
    return true;
}

/** Returns whether `element` has scrolled. */
function scrollElement(element: HTMLElement, left: number, top: number) {
    const { overflowX, overflowY } = getComputedStyle(element);
    if (!/auto|scroll/.test(left ? overflowX : overflowY)) return false;

    const { scrollLeft, scrollTop } = element;
    element.scrollBy({ left, top, behavior: "instant" });
    return element.scrollLeft !== scrollLeft || element.scrollTop !== scrollTop;
}
