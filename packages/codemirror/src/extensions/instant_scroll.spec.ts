import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";

import CodeMirror from "../index.js";

let editor: CodeMirror | undefined;

afterEach(() => {
    editor?.destroy();
    document.body.replaceChildren();
    vi.restoreAllMocks();
});

const CURSOR = { selection: { anchor: 15 }, scrollIntoView: true };

describe("instantScroll", () => {
    it("scrolls the page to the cursor at once, by no more than it takes", async () => {
        const { page, dispatch } = build();
        expect(await dispatch(CURSOR)).toEqual({ top: 725, scrolls: 1 });
        expect(await dispatch(CURSOR)).toEqual({ top: 725, scrolls: 0 });
        page.scrollTo({ top: 900 });
        expect(await dispatch(CURSOR)).toEqual({ top: 795, scrolls: 1 });

        page.scrollTo({ top: 0 });
        page.style.overflowY = "hidden";
        expect(await dispatch(CURSOR)).toEqual({ top: 0, scrolls: 0 });
    });

    it("scrolls to the place that is asked for", async () => {
        const { dispatch } = build();
        for (const [ y, top ] of [ [ "start", 795 ], [ "center", 760 ], [ "end", 725 ] ] as const) {
            const effects = EditorView.scrollIntoView(15, { y });
            expect(await dispatch({ effects })).toEqual({ top, scrolls: 1 });
        }
    });

    it("follows the cursor as the lines drawn at the new place move it", async () => {
        const { dispatch } = build({ shifts: [ 23 ] });
        expect(await dispatch(CURSOR)).toEqual({ top: 748, scrolls: 2 });
    });

    it("stops at the end of the page, and when lines keep moving the cursor", async () => {
        const short = build({ scrollHeight: 500 });
        expect(await short.dispatch(CURSOR)).toEqual({ top: 400, scrolls: 2 });
        const restless = build({ shifts: Array.from({ length: 50 }, () => 23) });
        expect((await restless.dispatch(CURSOR)).scrolls).toBe(5);
    });

    it("scrolls to the row that ends with a cursor at a line wrap", async () => {
        const { dispatch } = build();
        const coordsAtPos = vi.spyOn(CodeMirror.prototype, "coordsAtPos");
        const selection = EditorSelection.create([ EditorSelection.cursor(15, -1) ]);
        await dispatch({ selection, scrollIntoView: true });
        expect(coordsAtPos).toHaveBeenCalledWith(15, -1);
    });

    it("does not scroll to a cursor that is not drawn", async () => {
        const { dispatch } = build();
        vi.spyOn(CodeMirror.prototype, "coordsAtPos").mockReturnValue(null);
        expect(await dispatch(CURSOR)).toEqual({ top: 0, scrolls: 0 });
    });
});

/**
 * Builds an editor in a page of 100px, whose text is 800px below the start of the page. Each scroll
 * moves the text down by the next of `shifts`.
 */
function build({ scrollHeight = 2000, shifts = [] as number[] } = {}) {
    const page = document.createElement("div");
    page.style.overflowY = "auto";
    document.body.append(page);
    const view = new CodeMirror({ parent: page, doc: "first line\nsecond line" });
    editor = view;

    let textTop = 800;
    let scrollTop = 0;
    vi.spyOn(page, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(() =>
        [ new DOMRect(0, textTop - scrollTop, 5, 20) ] as unknown as DOMRectList);
    Object.defineProperties(page, {
        clientHeight: { value: 100 },
        scrollHeight: { value: scrollHeight },
        // As with a smooth scroll, a scroll of CodeMirror does not move the page yet.
        scrollTop: { get: () => scrollTop, set: () => {} }
    });
    const scrollTo = vi.spyOn(page, "scrollTo").mockImplementation((options) => {
        scrollTop = Math.min((options as ScrollToOptions).top ?? 0, scrollHeight - 100);
        textTop += shifts.shift() ?? 0;
    });
    // CodeMirror does not scroll while it has no height.
    vi.spyOn(view.scrollDOM, "clientHeight", "get").mockReturnValue(1000);

    /** Returns where the page is after the next frame, and how often the editor scrolled it. */
    const dispatch = async (transaction: Parameters<CodeMirror["dispatch"]>[0]) => {
        scrollTo.mockClear();
        view.dispatch(transaction);
        await new Promise(requestAnimationFrame);
        for (const [ options ] of scrollTo.mock.calls) {
            expect(options).toHaveProperty("behavior", "instant");
        }
        return { top: scrollTop, scrolls: scrollTo.mock.calls.length };
    };
    return { page, dispatch };
}
