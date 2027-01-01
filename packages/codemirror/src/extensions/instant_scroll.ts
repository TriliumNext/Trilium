import type { SelectionRange } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

type Place = "nearest" | "start" | "end" | "center";

/** The limit for one jump. The lines drawn at a new place move the cursor once or twice. */
const MAX_SCROLLS = 5;

/**
 * Scrolls the page to the cursor at once, before it is painted. CodeMirror corrects its own scroll
 * for the lines that it draws meanwhile. In a page with `scroll-behavior: smooth`, that ends the
 * scroll early, and in any page, it can move the cursor out of view.
 */
const instantScroll = EditorView.scrollHandler.of((view, range, { y, yMargin }) => {
    // CodeMirror scrolls right after its scroll handlers.
    queueMicrotask(() => {
        for (let i = 0; i < MAX_SCROLLS && scrollToCursor(view, range, y, yMargin); i++) {
            // Draws and measures the lines at the new place before the cursor is located again.
            view.requestMeasure();
        }
    });
    return false;
});
export default instantScroll;

/** Scrolls the boxes around `view` to its cursor. Returns whether one of them has moved. */
function scrollToCursor(view: EditorView, range: SelectionRange, place: Place, margin: number) {
    let hasScrolled = false;
    for (let box = view.dom.parentElement; box; box = box.parentElement) {
        if (!isScroller(box)) continue;

        const cursor = view.coordsAtPos(range.head, range.assoc || 1);
        const distance = cursor ? getDistance(cursor, box, place, margin) : 0;
        if (Math.abs(distance) >= 1) {
            const { scrollTop } = box;
            box.scrollTo({ top: scrollTop + distance, behavior: "instant" });
            hasScrolled ||= box.scrollTop !== scrollTop;
        }
    }
    return hasScrolled;
}

function isScroller(element: HTMLElement) {
    return element.scrollHeight > element.clientHeight
        && /auto|scroll/.test(getComputedStyle(element).overflowY);
}

/** How far `box` has to scroll to show `cursor` at `place`, `margin` pixels from its edge. */
function getDistance(
    cursor: { top: number; bottom: number }, box: HTMLElement, place: Place, margin: number
) {
    const { top } = box.getBoundingClientRect();
    const toStart = cursor.top - margin - top;
    const toEnd = cursor.bottom + margin - (top + box.clientHeight);
    switch (place) {
        case "start":
            return toStart;
        case "end":
            return toEnd;
        case "center":
            return (toStart + toEnd) / 2;
        case "nearest":
            return toStart < 0 ? toStart : Math.max(toEnd, 0);
    }
}
