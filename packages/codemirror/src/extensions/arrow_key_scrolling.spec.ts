import { afterEach, describe, expect, it } from "vitest";

import CodeMirror, { type EditorConfig } from "../index.js";

let editor: CodeMirror | undefined;

afterEach(() => {
    editor?.destroy();
    document.body.replaceChildren();
});

describe("arrowKeyScrolling", () => {
    it("scrolls the read-only code, then the page around it, without moving the cursor", () => {
        const { page, code } = build({ readOnly: true, hasArrowKeyScrolling: true });

        expect(press("ArrowRight")).toBe(true);
        expect(position(code)).toEqual([ 40, 0 ]);
        press("ArrowRight");
        press("ArrowRight");
        expect(position(code)).toEqual([ 100, 0 ]);
        press("ArrowLeft");
        expect(position(code)).toEqual([ 60, 0 ]);

        press("ArrowDown");
        expect([ position(code), position(page) ]).toEqual([ [ 60, 40 ], [ 0, 0 ] ]);
        press("ArrowDown");
        press("ArrowDown");
        expect([ position(code), position(page) ]).toEqual([ [ 60, 50 ], [ 0, 40 ] ]);
        press("ArrowUp");
        press("ArrowUp");
        expect([ position(code), position(page) ]).toEqual([ [ 60, 0 ], [ 0, 40 ] ]);
        press("ArrowUp");
        expect(position(page)).toEqual([ 0, 0 ]);
        // Nothing is left to scroll, and the hidden cursor still does not move.
        expect(press("ArrowUp")).toBe(true);
        expect(editor?.state.selection.main.head).toBe(0);
    });

    it("leaves the selection with Shift to the editor", () => {
        const { code } = build({ readOnly: true, hasArrowKeyScrolling: true });
        press("ArrowDown", { shiftKey: true });
        expect(position(code)).toEqual([ 0, 0 ]);
        expect(editor?.state.selection.main.empty).toBe(false);
    });

    it("applies only to an editor that asks for it, while it is read-only", () => {
        const { code } = build({ readOnly: true });
        press("ArrowDown");
        expect(position(code)).toEqual([ 0, 0 ]);
        expect(editor?.state.selection.main.head).toBeGreaterThan(0);
        editor?.destroy();

        const { code: editedCode } = build({ hasArrowKeyScrolling: true });
        press("ArrowDown");
        expect(position(editedCode)).toEqual([ 0, 0 ]);
        expect(editor?.state.selection.main.head).toBeGreaterThan(0);

        editor?.setReadOnly(true);
        press("ArrowDown");
        expect(position(editedCode)).toEqual([ 0, 40 ]);
    });
});

/** Builds an editor whose code scrolls by up to 100 x 50, in a page that scrolls down by 200. */
function build(config: Partial<EditorConfig>) {
    const page = document.createElement("div");
    const clip = document.createElement("div");
    page.append(clip);
    document.body.append(page);
    editor = new CodeMirror({ parent: clip, doc: "first line\nsecond line", ...config });

    fakeScrolling(editor.scrollDOM, "auto", 100, 50);
    // An element that clips its content scrolls from a script, but not from a key.
    fakeScrolling(clip, "hidden", 100, 100);
    fakeScrolling(page, "auto", 0, 200);
    return { page, code: editor.scrollDOM };
}

function fakeScrolling(element: HTMLElement, overflow: string, maxLeft: number, maxTop: number) {
    element.style.overflowX = overflow;
    element.style.overflowY = overflow;
    element.scrollBy = (options?: ScrollToOptions | number) => {
        if (typeof options !== "object") throw new Error("Expected scroll options.");
        const { left = 0, top = 0 } = options;
        element.scrollLeft = Math.min(maxLeft, Math.max(0, element.scrollLeft + left));
        element.scrollTop = Math.min(maxTop, Math.max(0, element.scrollTop + top));
    };
}

function position(element: HTMLElement) {
    return [ element.scrollLeft, element.scrollTop ];
}

/** Presses `key` in the editor. Returns whether the editor handled it. */
function press(key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    editor?.contentDOM.dispatchEvent(event);
    return event.defaultPrevented;
}
