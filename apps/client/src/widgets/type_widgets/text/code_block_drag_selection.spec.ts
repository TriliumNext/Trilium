import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setupCodeBlockDragSelection } from "./code_block_drag_selection";

describe("setupCodeBlockDragSelection", () => {
    let container: HTMLElement;
    let cleanup: () => void;

    beforeEach(() => {
        container = document.createElement("div");
        container.setAttribute("contenteditable", "true");
        container.innerHTML = [
            `<p id="above">Above</p>`,
            embed("code", "extendedCodeBlock"),
            embed("next-code", "extendedCodeBlock"),
            `<p id="below">Below</p>`,
            embed("diagram", "mermaidDiagram"),
            `<div contenteditable="false">
                <div id="cell" contenteditable="true">
                    ${embed("cell-code", "extendedCodeBlock")}
                </div>
            </div>`
        ].join("");
        document.body.append(container);
        cleanup = setupCodeBlockDragSelection(container);
    });

    afterEach(() => {
        cleanup();
        container.remove();
        document.getSelection()?.removeAllRanges();
    });

    it("includes the whole code block under the pointer, in both directions", () => {
        press("above", 2);
        moveOver("code-line");
        expect(getEnds()).toEqual([ text("above"), 2, container, 2 ]);

        moveOver("next-code-line");
        expect(getEnds()).toEqual([ text("above"), 2, container, 3 ]);
        release("next-code-line");

        press("below", 3);
        moveOver("next-code-line");
        expect(getEnds()).toEqual([ text("below"), 3, container, 2 ]);
        moveOver("code-line");
        expect(getEnds()).toEqual([ text("below"), 3, container, 1 ]);
    });

    it("leaves the first move to the browser, which can still start a drag and drop", async () => {
        press("above", 2, undefined, 0, false);
        moveOver("code-line");
        expect(getEnds()).toEqual([ text("above"), 2, text("above"), 2 ]);
        await selectionChange();
        expect(getEnds()).toEqual([ text("above"), 2, container, 2 ]);
        release("code-line");

        press("above", 2, undefined, 0, false);
        moveOver("code-line");
        release("code-line");
        expect(getEnds()).toEqual([ text("above"), 2, container, 2 ]);
    });

    it("tells the direction from the offset when the drag starts in the parent of the block", () => {
        press("below", 0, { node: container, offset: 4 });
        moveOver("next-code-line");
        expect(getEnds()).toEqual([ container, 4, container, 2 ]);
        release("next-code-line");

        press("above", 0, { node: container, offset: 1 });
        moveOver("code-line");
        expect(getEnds()).toEqual([ container, 1, container, 2 ]);
    });

    it("restores the selection that the browser changes while over the code block", async () => {
        press("above", 2);
        moveOver("code-line");
        changeSelection(text("above"), 2, text("above"), 5);
        await selectionChange();
        expect(getEnds()).toEqual([ text("above"), 2, container, 2 ]);

        // The browser can lose the start of the drag too.
        changeSelection(text("code-line"), 1, text("code-line"), 3);
        await selectionChange();
        expect(getEnds()).toEqual([ text("above"), 2, container, 2 ]);

        changeSelection(text("above"), 2, text("above"), 5);
        release("code-line");
        expect(getEnds()).toEqual([ text("above"), 2, container, 2 ]);

        changeSelection(text("above"), 0, text("above"), 1);
        await selectionChange();
        expect(getEnds()).toEqual([ text("above"), 0, text("above"), 1 ]);
    });

    it("leaves the selection to the browser once the pointer is off the code block", async () => {
        press("above", 2);
        moveOver("code-line");
        expect(getEnds()).toEqual([ text("above"), 2, container, 2 ]);
        moveOver("below");
        changeSelection(text("above"), 2, text("below"), 1);
        await selectionChange();
        expect(getEnds()).toEqual([ text("above"), 2, text("below"), 1 ]);

        // The button was released outside the window.
        moveOver("code-line", 0);
        moveOver("code-line");
        expect(getEnds()).toEqual([ text("above"), 2, text("below"), 1 ]);
    });

    it("sets a selection once when the browser stores it in another form", async () => {
        const selection = document.getSelection();
        if (!selection) throw new Error("Expected a selection.");
        const setBaseAndExtent = selection.setBaseAndExtent.bind(selection);
        let count = 0;
        selection.setBaseAndExtent = (anchor, anchorOffset) => {
            if (++count > 5) return;
            setBaseAndExtent(anchor, anchorOffset, text("below"), 0);
        };
        try {
            press("above", 2);
            moveOver("code-line");
            await selectionChange();
            await selectionChange();
        } finally {
            Reflect.deleteProperty(selection, "setBaseAndExtent");
        }
        expect(count).toBe(1);
    });

    it("ignores the drags that select no text around the code block", () => {
        const expectIgnored = (start: () => void, over = "code-line") => {
            start();
            const ends = getEnds();
            moveOver(over);
            expect(getEnds()).toEqual(ends);
            release(over);
            expect(getEnds()).toEqual(ends);
        };

        expectIgnored(() => press("code-line", 1));
        expectIgnored(() => press("code-button", 0));
        expectIgnored(() => press("above", 2), "diagram-line");
        expectIgnored(() => press("above", 2), "cell-code-line");
        expectIgnored(() => press("above", 2, undefined, 2));
        expectIgnored(() => {
            container.addEventListener("mousedown", (e) => e.preventDefault(), { once: true });
            press("above", 2);
        });

        // Only the code itself is `contenteditable` in a read-only note.
        for (const block of [ container, ...container.querySelectorAll("figure") ]) {
            block.removeAttribute("contenteditable");
        }
        expectIgnored(() => press("code-button", 0));
        press("above", 2);
        moveOver("code-line");
        expect(getEnds()).toEqual([ text("above"), 2, container, 2 ]);
        release("code-line");

        cleanup();
        expectIgnored(() => press("above", 2));
    });

    function embed(id: string, contentType: string) {
        return `<figure class="include-note" contenteditable="false"><div>
            <div class="include-note-content type-${contentType}">
                <div contenteditable="true"><div id="${id}-line">Line</div></div>
                <button id="${id}-button">Copy</button>
            </div>
        </div></figure>`;
    }

    function element(id: string) {
        const found = document.getElementById(id);
        if (!found) throw new Error(`No element ${id}.`);
        return found;
    }

    function text(id: string): Node {
        return element(id).firstChild ?? element(id);
    }

    function dispatch(type: string, id: string, init: MouseEventInit) {
        element(id).dispatchEvent(
            new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
    }

    /** Presses a button in `id`, where the browser puts the caret at `caret`, and moves in `id`. */
    function press(
        id: string, offset: number, caret = { node: text(id), offset }, button = 0, isMoved = true
    ) {
        const buttons = button === 2 ? 2 : 1;
        dispatch("mousedown", id, { button, buttons });
        document.getSelection()?.collapse(caret.node, caret.offset);
        if (isMoved) {
            moveOver(id, buttons);
        }
    }

    function moveOver(id: string, buttons = 1) {
        dispatch("mousemove", id, { buttons });
    }

    function release(id: string) {
        dispatch("mouseup", id, { button: 0 });
    }

    /** Sets the selection as the browser does for a drag. */
    function changeSelection(
        anchor: Node, anchorOffset: number, focus: Node, focusOffset: number
    ) {
        document.getSelection()?.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset);
    }

    /** Waits for `selectionchange`, which `test/setup.ts` delays as browsers do. */
    async function selectionChange() {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }

    function getEnds() {
        const selection = document.getSelection();
        return [
            selection?.anchorNode, selection?.anchorOffset,
            selection?.focusNode, selection?.focusOffset
        ];
    }
});
