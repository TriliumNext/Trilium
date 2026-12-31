import type { CKTextEditor } from "@triliumnext/ckeditor5";
import CodeMirror from "@triliumnext/codemirror";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeFrames } from "../../../test/dom_events";
import { CODE_SELECTION_EVENT } from "./code_block_points";
import { setupCodeBlockSelection } from "./code_block_selection";
import { registerEmbedCodeEditor } from "./content_embed_tools";

/** A position in the page: a line, and an offset in it. */
type Place = [ line: string, offset: number ];
type Parts = { element: Element; from: number; to: number }[];

describe("setupCodeBlockSelection", () => {
    let page: HTMLElement;
    let editor: ReturnType<typeof buildTextEditor>;
    let codes: CodeMirror[] = [];
    const cleanups: (() => void)[] = [];
    const modify = vi.fn<Selection["modify"]>();

    beforeEach(() => {
        page = document.createElement("div");
        page.tabIndex = -1;
        document.body.append(page);
        stubPageLayout();
        modify.mockReset().mockImplementation((_alter, direction) => {
            const { focusNode, focusOffset = 0 } = document.getSelection() ?? {};
            const offset = focusOffset + (direction === "forward" ? 1 : -1);
            if (focusNode) document.getSelection()?.extend(focusNode, offset);
        });
        Selection.prototype.modify = modify;
    });

    afterEach(() => {
        cleanUp();
        page.remove();
        document.getSelection()?.removeAllRanges();
        vi.restoreAllMocks();
        Reflect.deleteProperty(Selection.prototype, "modify");
        Reflect.deleteProperty(document, "caretPositionFromPoint");
    });

    describe("with the mouse", () => {
        it("extends from the text into the code, in both directions", () => {
            for (const isEditable of [ true, false ]) {
                build(`<p>above</p>${codeBlock("one/two/three")}<p>below</p>`, isEditable);
                press([ "above", 2 ]);
                moveTo([ "two", 1 ]);
                expect(getSelected()).toEqual([ "ove", "one/t" ]);
                expect(getEnds()).toEqual([ text("above"), 2, page, 2 ]);

                moveTo([ "three", 5 ]);
                expect(getSelected()).toEqual([ "ove", "one/two/three" ]);
                moveTo([ "one", 0 ]);
                expect(getSelected()).toEqual([ "ove" ]);
                dropAt([ "one", 2 ]);
                expect(getSelected()).toEqual([ "ove", "on" ]);

                press([ "below", 3 ]);
                moveTo([ "two", 2 ]);
                expect(getSelected()).toEqual([ "o/three", "bel" ]);
                expect(getEnds()).toEqual([ text("below"), 3, page, 1 ]);
                release([ "two", 2 ]);
            }
        });

        it("gives the text editor the code that is selected in part", () => {
            build(`<p>above</p>${codeBlock("one/two")}${codeBlock("three")}`);
            press([ "above", 2 ]);
            moveTo([ "two", 1 ]);
            expect(getParts()).toEqual([ [ 0, 0, 5 ] ]);
            moveTo([ "two", 3 ]);
            expect(getParts()).toEqual([]);
            moveTo([ "three", 0 ]);
            expect(getParts()).toEqual([]);
            dropAt([ "three", 2 ]);
            expect(getParts()).toEqual([ [ 1, 0, 2 ] ]);

            press([ "two", 2 ]);
            moveTo([ "three", 1 ]);
            expect(getSelected()).toEqual([ "o", "t" ]);
            expect(getParts()).toEqual([ [ 0, 6, 7 ], [ 1, 0, 1 ] ]);
            release([ "three", 1 ]);

            press([ "three", 2 ]);
            moveTo([ "two", 1 ]);
            expect(getSelected()).toEqual([ "wo", "th" ]);
        });

        it("reports each part of the code that the selection takes", () => {
            build(`<p>above</p>${codeBlock("one/two")}`, false);
            const onChange = vi.fn();
            document.addEventListener(CODE_SELECTION_EVENT, onChange);
            cleanups.push(() => document.removeEventListener(CODE_SELECTION_EVENT, onChange));
            press([ "above", 2 ]);
            moveTo([ "two", 1 ]);
            expect(onChange).toHaveBeenCalledOnce();
            moveTo([ "two", 2 ]);
            expect(onChange).toHaveBeenCalledTimes(2);
            release([ "two", 2 ]);
            expect(onChange).toHaveBeenCalledTimes(2);
        });

        it("extends from the code to the text, and back into the code", () => {
            for (const isEditable of [ true, false ]) {
                build(`<p>above</p>${codeBlock("one/two/three")}<p>below</p>`, isEditable);
                const [ code ] = codes;
                press([ "two", 1 ]);
                moveTo([ "three", 2 ]);
                expect([ code.hasFocus, code.getSelectedText() ]).toEqual([ true, "wo\nth" ]);

                moveTo([ "below", 3 ]);
                expect(getSelected()).toEqual([ "wo/three", "bel" ]);
                expect(getEnds()).toEqual([ page, 1, text("below"), 3 ]);
                expect([ code.hasFocus, document.activeElement ])
                    .toEqual([ false, isEditable ? page : document.body ]);
                moveTo([ "above", 2 ]);
                expect(getSelected()).toEqual([ "ove", "one/t" ]);
                expect(getEnds()).toEqual([ page, 2, text("above"), 2 ]);

                moveTo([ "two", 3 ]);
                expect([ code.hasFocus, code.getSelectedText() ]).toEqual([ true, "wo" ]);
                expect(code.getTextInHost()).toBe("one\ntwo\nthree");
                dropAt([ "below", 1 ]);
                moveTo([ "above", 0 ]);
                expect(getSelected()).toEqual([ "wo/three", "b" ]);
            }
        });

        it("leaves the first move to the browser, which can start a drag and drop", async () => {
            build(`<p>above</p>${codeBlock("one")}`);
            const drag = () => {
                dispatch("mousedown", [ "above", 2 ]);
                setCaret([ "above", 2 ]);
                moveTo([ "one", 1 ]);
                expect(getSelected()).toEqual([ "" ]);
            };
            drag();
            await selectionChange();
            expect(getSelected()).toEqual([ "ove", "o" ]);
            release([ "one", 1 ]);

            drag();
            release([ "one", 1 ]);
            expect(getSelected()).toEqual([ "ove", "o" ]);

            drag();
            window.dispatchEvent(new Event("dragstart"));
            moveTo([ "one", 1 ]);
            expect(getSelected()).toEqual([ "" ]);
        });

        it("leaves a press on selected code to CodeMirror, which can start a drag and drop", () => {
            build(`${codeBlock("one/two")}<p>below</p>`);
            const [ code ] = codes;
            const pressSelection = () => {
                code.focusSelection(0, 6);
                vi.mocked(Range.prototype.getClientRects)
                    .mockReturnValueOnce([ new DOMRect(0, 0, 800, 40) ] as unknown as DOMRectList);
                dispatch("mousedown", [ "one", 1 ]);
            };
            pressSelection();
            moveTo([ "below", 2 ]);
            window.dispatchEvent(new Event("dragstart"));
            moveTo([ "below", 3 ]);
            expect(editor.codeBlockSelection.select).not.toHaveBeenCalled();
            release([ "below", 3 ]);

            // Without a drag, CodeMirror selects from the place of the press.
            pressSelection();
            moveTo([ "below", 2 ]);
            expect(editor.codeBlockSelection.select).not.toHaveBeenCalled();
            moveTo([ "below", 3 ]);
            expect(getSelected()).toEqual([ "ne/two", "bel" ]);
            release([ "below", 3 ]);
        });

        it("restores the selection that the browser changes while over the code", async () => {
            build(`<p>above</p>${codeBlock("one")}<p>below</p>`, false);
            press([ "above", 2 ]);
            moveTo([ "one", 1 ]);
            for (const line of [ "above", "below" ]) {
                select([ line, 1 ], [ line, 4 ]);
                await selectionChange();
                expect(getSelected()).toEqual([ "ove", "o" ]);
            }

            // Sets it once where the browser stores the ends in another form.
            const selection = document.getSelection();
            if (!selection) throw new Error("Expected a selection.");
            const setBaseAndExtent = selection.setBaseAndExtent.bind(selection);
            const spy = vi.fn((anchor: Node, offset: number) =>
                setBaseAndExtent(anchor, offset, text("below"), 0));
            selection.setBaseAndExtent = spy;
            try {
                moveTo([ "one", 2 ]);
                await selectionChange();
                await selectionChange();
            } finally {
                Reflect.deleteProperty(selection, "setBaseAndExtent");
            }
            expect(spy).toHaveBeenCalledOnce();
        });

        it("takes the focus out of the code that Chromium focuses", () => {
            build(`${codeBlock("one")}<p>below</p>`, false);
            const setBaseAndExtent = Selection.prototype.setBaseAndExtent;
            vi.spyOn(Selection.prototype, "setBaseAndExtent").mockImplementation(function (
                this: Selection, ...ends
            ) {
                setBaseAndExtent.apply(this, ends);
                codes[0].contentDOM.focus();
            });
            press([ "one", 1 ]);
            moveTo([ "below", 2 ]);
            expect(codes[0].hasFocus).toBe(false);
            expect(getSelected()).toEqual([ "ne", "be" ]);
        });

        it("leaves the selection to the browser while the pointer is over the text", async () => {
            build(`<p>above</p>${codeBlock("one")}<p>below</p>`, false);
            press([ "above", 2 ]);
            moveTo([ "one", 1 ]);
            moveTo([ "below", 1 ]);
            select([ "above", 2 ], [ "below", 1 ]);
            await selectionChange();
            expect(getSelected()).toEqual([ "ove", "one", "b" ]);

            // The button was released outside the window.
            dispatch("mousemove", [ "one", 1 ], { buttons: 0 });
            moveTo([ "one", 1 ]);
            expect(getSelected()).toEqual([ "ove", "one", "b" ]);
        });

        it("finds the code beside the pointer, and that between two blocks", () => {
            build(`<p>above</p>${codeBlock("one/two")}<p>below</p>`);
            press([ "above", 2 ]);
            moveTo([ "one", BESIDE ]);
            expect(getSelected()).toEqual([ "ove", "one" ]);

            const [ , line ] = page.querySelectorAll(".cm-line");
            vi.spyOn(document, "caretPositionFromPoint")
                .mockReturnValue({ offsetNode: line, offset: 0 } as unknown as CaretPosition);
            moveTo([ "below", BESIDE ]);
            expect(getSelected()).toEqual([ "ove", "one/two" ]);
        });

        it("takes a code block whole where its code cannot be selected in part", () => {
            build(`<p>above</p>${codeBlock("one")}${codeBlock("static", true)}<p>below</p>`);
            press([ "above", 2 ]);
            moveTo([ "static", 1 ]);
            expect(getSelected()).toEqual([ "ove", "one", "static" ]);
            release([ "static", 1 ]);
            press([ "below", 1 ]);
            moveTo([ "static", 1 ]);
            expect(getSelected()).toEqual([ "static", "b" ]);
            release([ "static", 1 ]);

            // The editor stays in the page while other content covers it.
            codes[0].dom.parentElement?.style.setProperty("display", "none");
            press([ "above", 2 ]);
            moveTo([ "one", 1 ]);
            expect(getSelected()).toEqual([ "ove", "one" ]);
            expect(getParts()).toEqual([]);
            release([ "one", 1 ]);

            // The text editor does not copy the content that an embed renders.
            build(`<div contenteditable="false"><p>above</p>${codeBlock("one")}</div>`);
            press([ "above", 2 ]);
            moveTo([ "one", 1 ]);
            expect(getSelected()).toEqual([ "ove", "one" ]);
            expect(editor.codeBlockSelection.select).not.toHaveBeenCalled();
        });

        it("ignores the drags that do not cross the edge of a code block", () => {
            build(`<p>above</p>${codeBlock("one")}
                <figure class="include-note" contenteditable="false"><p>diagram</p></figure>
                <div contenteditable="false"><div contenteditable="true">
                    ${codeBlock("cell")}</div></div>
                <div class="ck-fake-selection-container"></div>`);
            const expectIgnored = (start: Place, end: Place, init?: MouseEventInit) => {
                press(start, init);
                const ends = getEnds();
                moveTo(end);
                release(end);
                expect(getEnds()).toEqual(ends);
                expect(editor.codeBlockSelection.select).not.toHaveBeenCalled();
            };
            expectIgnored([ "above", 2 ], [ "diagram", 2 ]);
            expectIgnored([ "above", 2 ], [ "cell", 2 ]);
            expectIgnored([ "above", 2 ], [ "one", 2 ], { button: 1, buttons: 4 });
            expectIgnored([ "above", 2 ], [ "one", 2 ], { button: 2, buttons: 2 });
            page.addEventListener("mousedown", (e) => e.preventDefault(), { once: true });
            expectIgnored([ "above", 2 ], [ "one", 2 ]);

            // A press on a button of the block selects nothing.
            const button = page.querySelector("button");
            button?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, buttons: 1 }));
            moveTo([ "above", 1 ]);
            moveTo([ "one", 1 ]);
            expect(editor.codeBlockSelection.select).not.toHaveBeenCalled();

            // A press on an object selects it, without a selection in the text.
            dispatch("mousedown", [ "above", 2 ]);
            const fakeSelection = page.querySelector(".ck-fake-selection-container");
            document.getSelection()?.collapse(fakeSelection, 0);
            moveTo([ "above", 3 ]);
            moveTo([ "one", 1 ]);
            expect(editor.codeBlockSelection.select).not.toHaveBeenCalled();
            release([ "one", 1 ]);

            // CodeMirror goes on with its own selection.
            press([ "one", 1 ]);
            moveTo([ "cell", 2 ]);
            expect([ codes[0].hasFocus, codes[0].getSelectedText() ]).toEqual([ true, "n" ]);
            expect(editor.codeBlockSelection.select).not.toHaveBeenCalled();
            release([ "cell", 2 ]);

            // Something else covers the text there.
            press([ "above", 2 ]);
            vi.mocked(document.elementFromPoint).mockReturnValueOnce(document.body);
            moveTo([ "one", 1 ]);
            expect(editor.codeBlockSelection.select).not.toHaveBeenCalled();

            // The last cleanup removes the listeners, also in the middle of a drag.
            cleanups.pop()?.();
            moveTo([ "one", 1 ]);
            expectIgnored([ "above", 2 ], [ "one", 2 ]);
        });

        it("ignores a start that is no longer in the page", () => {
            for (const start of [ "above", "two" ]) {
                build(`<p>above</p>${codeBlock("one")}${codeBlock("two")}`);
                press([ start, 2 ]);
                text(start).parentElement?.closest("p, .include-note")?.remove();
                moveTo([ "one", 1 ]);
                expect(editor.codeBlockSelection.select).not.toHaveBeenCalled();
            }
        });

        it("follows the text that scrolls, also at the edge of the view", async () => {
            const view = document.createElement("div");
            view.className = "scrolling-container";
            page.replaceWith(view);
            view.append(page);
            build(`<p>above</p>${codeBlock("one/two")}${"<p>text</p>".repeat(9)}<p>last</p>`,
                false);
            const frames = fakeFrames();
            Object.assign(view, {
                getBoundingClientRect: () => new DOMRect(0, 0, 800, 200), scrollTo: vi.fn()
            });
            Object.defineProperty(view, "clientHeight", { value: 200 });
            Object.defineProperty(view, "scrollHeight", { value: 260 });

            press([ "above", 2 ]);
            moveTo([ "one", 1 ]);
            vi.mocked(codes[0].posAtCoords).mockReturnValueOnce(5);
            window.dispatchEvent(new Event("scroll"));
            expect(getSelected()).toEqual([ "ove", "one/t" ]);

            // Not all browsers extend the selection past the code before the pointer moves.
            const scrollTo = (line: string) => {
                vi.mocked(document.elementFromPoint).mockReturnValueOnce(text(line).parentElement);
                vi.spyOn(document, "caretPositionFromPoint").mockReturnValueOnce(
                    { offsetNode: text(line), offset: 2 } as unknown as CaretPosition);
                window.dispatchEvent(new Event("scroll"));
            };
            scrollTo("last");
            expect(getSelected().at(-1)).toBe("la");
            release([ "one", 1 ]);

            // Browsers extend a selection of only text.
            press([ "above", 2 ]);
            await selectionChange();
            scrollTo("last");
            expect(getSelected()).toEqual([ "" ]);
            release([ "above", 2 ]);

            press([ "one", 1 ]);
            moveTo([ "last", 4 ]);
            expect(getSelected().slice(0, 2)).toEqual([ "ne/two", "text" ]);
            frames.step();
            frames.step();
            expect(view.scrollTo).toHaveBeenCalled();
            release([ "last", 4 ]);
            vi.mocked(view.scrollTo).mockClear();
            frames.step();
            expect(view.scrollTo).not.toHaveBeenCalled();
            view.remove();
        });

        it("extends the selection with Shift+click, and by dragging on", () => {
            build(`<p>above</p>${codeBlock("one/two")}<p>below</p>${codeBlock("three")}`);
            /** Returns what is selected, or `null` when the browser or CodeMirror extends it. */
            const click = (place: Place) => {
                const isHandled = isStopped("mousedown", () =>
                    dispatch("mousedown", place, { shiftKey: true }));
                const selected = getSelected();
                release(place);
                return isHandled ? selected : null;
            };
            setCaret([ "above", 2 ]);
            expect(click([ "above", 4 ])).toBeNull();
            expect(click([ "two", 1 ])).toEqual([ "ove", "one/t" ]);
            expect(click([ "one", 2 ])).toEqual([ "ove", "on" ]);
            expect(click([ "three", 1 ])).toEqual([ "ove", "one/two", "below", "t" ]);

            codes[0].focusSelection(5, 5);
            expect(click([ "two", 3 ])).toBeNull();
            codes[0].focusSelection(5, 5);
            dispatch("mousedown", [ "below", 1 ], { shiftKey: true });
            moveTo([ "below", 3 ]);
            expect(getSelected()).toEqual([ "wo", "bel" ]);
            moveTo([ "two", 3 ]);
            expect([ codes[0].hasFocus, codes[0].getSelectedText() ]).toEqual([ true, "wo" ]);
            release([ "two", 3 ]);

            // From a selection elsewhere in the window, and over something else.
            const outside = document.body.appendChild(document.createElement("p"));
            page.focus();
            document.getSelection()?.collapse(outside, 0);
            expect(click([ "two", 1 ])).toBeNull();
            document.getSelection()?.removeAllRanges();
            expect(click([ "two", 1 ])).toBeNull();
            setCaret([ "above", 2 ]);
            vi.mocked(document.elementFromPoint).mockReturnValueOnce(document.body);
            expect(click([ "two", 1 ])).toBeNull();

            build(`<p>above</p>${codeBlock("one")}`, false);
            document.getSelection()?.collapse(outside, 0);
            expect(click([ "one", 1 ])).toBeNull();
            outside.remove();
        });
    });

    describe("when a menu opens", () => {
        /** Presses the button that opens a menu. Returns whether the press moves the caret. */
        const pressForMenu = (place: Place, init: MouseEventInit = { button: 2, buttons: 2 }) =>
            dispatch("mousedown", place, init);

        it("keeps the selection on selected code, and moves the caret to other code", () => {
            for (const isEditable of [ true, false ]) {
                build(`<p>above</p>${codeBlock("one/two")}<p>below</p>${codeBlock("three")}`,
                    isEditable);
                const [ code ] = codes;
                press([ "above", 2 ]);
                dropAt([ "two", 1 ]);
                expect(pressForMenu([ "one", 2 ])).toBe(false);
                expect(pressForMenu([ "above", 3 ])).toBe(true);
                expect(pressForMenu([ "three", 2 ])).toBe(true);
                expect(getSelected()).toEqual([ "ove", "one/t" ]);

                expect(pressForMenu([ "one", 2 ], { button: 1, buttons: 4 })).toBe(true);
                expect(getSelected()).toEqual([ "ove", "one/t" ]);

                expect(pressForMenu([ "two", 2 ])).toBe(true);
                expect([ code.hasFocus, code.state.selection.main.head ]).toEqual([ true, 6 ]);
                expect(code.getTextInHost()).toBe("one\ntwo");

                press([ "below", 2 ]);
                dropAt([ "two", 1 ]);
                expect(pressForMenu([ "two", 2 ])).toBe(false);
                expect(pressForMenu([ "one", 2 ])).toBe(true);
                expect([ code.hasFocus, code.state.selection.main.head ]).toEqual([ true, 2 ]);
            }
        });

        it("keeps a selection that takes all of the code", () => {
            build(`<p>above</p>${codeBlock("one")}<p>below</p>`);
            select([ "above", 2 ], [ "below", 1 ]);
            expect(pressForMenu([ "one", 2 ])).toBe(false);

            // The other parts of a code block do not take the focus.
            const init = { button: 2, bubbles: true, cancelable: true };
            const press = new MouseEvent("mousedown", init);
            expect(page.querySelector("button")?.dispatchEvent(press)).toBe(true);
        });

        it("takes Ctrl+click as the press of a menu on macOS", () => {
            build(`<p>above</p>${codeBlock("one")}<p>below</p>`);
            select([ "above", 2 ], [ "below", 1 ]);
            vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
            expect(pressForMenu([ "one", 2 ], { ctrlKey: true })).toBe(false);
            expect(codes[0].hasFocus).toBe(false);

            vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
            pressForMenu([ "one", 2 ], { ctrlKey: true });
            expect(codes[0].hasFocus).toBe(true);
        });
    });

    describe("with the keyboard", () => {
        it("moves by characters into the code, in it and out of it", () => {
            for (const isEditable of [ true, false ]) {
                build(`<p>above</p>${codeBlock("one/two")}<p>below</p>`, isEditable);
                if (isEditable) page.focus();
                select([ "above", 3 ], [ "above", 4 ]);
                expect(pressKey("ArrowRight")).toBe(false);
                select([ "above", 3 ], [ "above", 5 ]);
                expect(pressKey("ArrowRight")).toBe(true);
                expect(getSelected()).toEqual([ "ve" ]);
                const steps: [ string, KeyboardEventInit, string[] ][] = [
                    [ "ArrowRight", {}, [ "ve", "o" ] ],
                    [ "End", {}, [ "ve", "one" ] ],
                    [ "End", {}, [ "ve", "one" ] ],
                    [ "End", { ctrlKey: true }, [ "ve", "one/two" ] ],
                    [ "End", {}, [ "ve", "one/two" ] ],
                    [ "ArrowRight", {}, [ "ve", "one/two", "" ] ],
                    [ "ArrowRight", {}, [ "ve", "one/two", "b" ] ],
                    [ "ArrowLeft", {}, [ "ve", "one/two", "" ] ],
                    [ "ArrowLeft", {}, [ "ve", "one/two" ] ],
                    [ "ArrowLeft", {}, [ "ve", "one/tw" ] ],
                    [ "Home", { ctrlKey: true }, [ "ve" ] ],
                    [ "ArrowLeft", {}, [ "ve" ] ]
                ];
                for (const [ key, init, selected ] of steps) {
                    expect(pressKey(key, init)).toBe(true);
                    expect([ key, getSelected() ]).toEqual([ key, selected ]);
                }
                expect(modify.mock.calls.splice(0)).toEqual([
                    [ "extend", "forward", "character" ], [ "extend", "backward", "character" ]
                ]);
            }
        });

        it("moves by lines into the code below or above the caret", () => {
            build(`<p>first<br>second</p>${codeBlock("one/two")}<p>below<br>last</p>`);
            page.focus();
            setCaret([ "first", 2 ]);
            expect(pressKey("ArrowDown")).toBe(false);
            setCaret([ "second", 2 ]);
            expect(pressKey("ArrowDown")).toBe(true);
            expect(getSelected()).toEqual([ "cond", "on" ]);

            setCaret([ "last", 1 ]);
            expect(pressKey("ArrowUp")).toBe(false);
            setCaret([ "below", 1 ]);
            expect(pressKey("ArrowUp")).toBe(true);
            expect(getSelected()).toEqual([ "wo", "b" ]);

            // The browser has no box for the caret in an empty paragraph.
            build(`<p></p>${codeBlock("one/two")}`);
            document.getSelection()?.collapse(page.querySelector("p"), 0);
            expect(pressKey("ArrowDown")).toBe(true);
            expect(getEnds()).toEqual([ page.firstChild, 0, page, 1 ]);
        });

        it("moves from the code that has the focus to the text, at its edges", () => {
            for (const isEditable of [ true, false ]) {
                build(`<p>above</p>${codeBlock("one/two")}<p>below</p>`, isEditable);
                const [ code ] = codes;
                code.focusSelection(1, 5);
                expect(pressKey("ArrowDown")).toBe(false);
                code.focusSelection(1, 7);
                expect(pressKey("End")).toBe(false);
                expect(pressKey("End", { ctrlKey: true })).toBe(false);
                expect(pressKey("ArrowDown")).toBe(true);
                expect(getSelected()).toEqual([ "ne/two", "" ]);
                expect(code.hasFocus).toBe(false);

                code.focusSelection(5, 0);
                expect(pressKey("ArrowUp")).toBe(true);
                expect(getSelected()).toEqual([ "", "one/t" ]);
                expect(getEnds()).toEqual([ page, 2, text("above"), 5 ]);
            }
        });

        it("stops beside a block that has no text next to it", () => {
            build(`<hr>${codeBlock("one")}<ul><li>${codeBlock("two")}</li></ul><p></p>`);
            const [ first, second ] = codes;
            first.focusSelection(1, 0);
            expect(pressKey("ArrowLeft")).toBe(true);
            expect(getEnds()).toEqual([ page, 2, page, 1 ]);
            // There is no code before the line.
            expect(pressKey("ArrowLeft")).toBe(true);
            expect(modify).toHaveBeenCalledOnce();
            first.focusSelection(1, 3);
            expect(pressKey("ArrowRight")).toBe(true);
            expect(getEnds()).toEqual([ page, 1, page, 2 ]);

            second.focusSelection(1, 3);
            expect(pressKey("ArrowRight")).toBe(true);
            expect(getSelected()).toEqual([ "wo", "" ]);
            expect(getEnds().slice(2)).toEqual([ page.lastChild, 0 ]);

            build(`<p></p>${codeBlock("one")}`);
            codes[0].focusSelection(1, 0);
            expect(pressKey("ArrowLeft")).toBe(true);
            expect(getEnds()).toEqual([ page, 2, page.firstChild, 0 ]);

        });

        it("stays in the code at the end of the text", () => {
            const outside = document.body.appendChild(document.createElement("p"));
            const code = codeBlock("one");
            const pages = [
                `<p>above</p>${code}`,
                `<p>above</p>${code}<div class="ck-fake-selection-container">fake</div>`,
                `<div contenteditable="false"><div contenteditable="true"><p>above</p>${code}</div>
                    <div contenteditable="true"><p>next</p></div></div>`
            ];
            for (const html of pages) {
                build(html);
                codes[0].focusSelection(1, 3);
                expect(pressKey("ArrowRight")).toBe(false);
            }
            build(pages[0], false);
            codes[0].focusSelection(1, 3);
            expect(pressKey("ArrowRight")).toBe(false);
            outside.remove();

            build(pages[0]);
            select([ "above", 1 ], [ "above", 5 ]);
            const steps = [
                [ "ArrowRight", [ "bove" ] ], [ "End", [ "bove", "one" ] ],
                [ "ArrowRight", [ "bove", "one" ] ], [ "ArrowLeft", [ "bove", "on" ] ]
            ] as const;
            for (const [ key, selected ] of steps) {
                expect(pressKey(key)).toBe(true);
                expect(getSelected()).toEqual(selected);
            }
        });

        it("ignores the line breaks between the blocks of the HTML", async () => {
            build(`<p>above</p>\n${codeBlock("one")}\n<p>below</p>`, false);
            setCaret([ "above", 5 ]);
            expect(pressKey("ArrowRight")).toBe(true);
            setCaret([ "below", 0 ]);
            await selectionChange();
            expect(pressKey("ArrowLeft")).toBe(true);
            expect(codes[0].state.selection.main.head).toBe(3);
        });

        it("moves over a code block that is taken whole", () => {
            build(`<p>above</p>${codeBlock("one", true)}<p>below</p>`);
            page.focus();
            select([ "above", 3 ], [ "above", 5 ]);
            expect(pressKey("ArrowRight")).toBe(true);
            expect(getSelected()).toEqual([ "ve", "one" ]);
            expect(pressKey("ArrowRight")).toBe(true);
            expect(getSelected()).toEqual([ "ve", "one", "" ]);
        });

        it("follows the direction of the text, and the keys of macOS", () => {
            build(`<p style="direction: rtl">above</p>${codeBlock("one two")}<p>below</p>`);
            page.focus();
            setCaret([ "above", 5 ]);
            expect(pressKey("ArrowRight")).toBe(false);
            expect(pressKey("ArrowLeft")).toBe(true);
            expect(getSelected()).toEqual([ "" ]);
            setCaret([ "above", 2 ]);
            expect(pressKey("ArrowDown")).toBe(true);
            expect(getSelected()).toEqual([ "ove", "on" ]);

            const press = (...key: Parameters<typeof pressKey>) => {
                select([ "below", 3 ], [ "below", 2 ]);
                codes[0].focusSelection(2, 7);
                pressKey("ArrowRight");
                modify.mockClear();
                pressKey(...key);
                return modify.mock.calls.map(([ , direction, unit ]) => [ direction, unit ]);
            };
            expect(press("ArrowRight", { ctrlKey: true })).toEqual([ [ "forward", "word" ] ]);
            expect(press("End")).toEqual([ [ "forward", "lineboundary" ] ]);
            for (const modifier of [ "altKey", "metaKey" ]) {
                expect(press("ArrowRight", { [modifier]: true })).toEqual([]);
            }
            expect(press("ArrowDown", { ctrlKey: true })).toEqual([]);

            vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
            expect(press("ArrowRight", { altKey: true })).toEqual([ [ "forward", "word" ] ]);
            expect(press("ArrowRight", { metaKey: true }))
                .toEqual([ [ "forward", "lineboundary" ] ]);
            expect(press("ArrowDown", { metaKey: true }))
                .toEqual([ [ "forward", "documentboundary" ] ]);
            expect(press("ArrowRight", { ctrlKey: true })).toEqual([]);
        });

        it("leaves other keys to the browser, and to Vim in its command modes", () => {
            build(`<p>above</p>${codeBlock("one")}<p>below</p>${codeBlock("two")}`);
            page.focus();
            setCaret([ "above", 5 ]);
            expect(pressKey("ArrowRight", { shiftKey: false })).toBe(false);
            expect(pressKey("PageDown")).toBe(false);
            expect(pressKey("x")).toBe(false);
            expect(pressKey("ArrowRight", { isComposing: true })).toBe(false);
            expect(pressKey("End")).toBe(false);

            const prevented = new KeyboardEvent("keydown", {
                key: "ArrowRight", shiftKey: true, bubbles: true, cancelable: true
            });
            prevented.preventDefault();
            page.dispatchEvent(prevented);
            expect(editor.codeBlockSelection.select).not.toHaveBeenCalled();

            editor.vim.status.mode = "visual";
            expect(pressKey("ArrowRight")).toBe(false);
            for (const mode of [ "insert", null ]) {
                editor.vim.status.mode = mode;
                setCaret([ "above", 5 ]);
                expect(pressKey("ArrowRight")).toBe(true);
            }

            // Text comes between the caret and the code, or an object does.
            setCaret([ "below", 2 ]);
            expect(pressKey("ArrowRight")).toBe(false);
            expect(pressKey("ArrowLeft")).toBe(false);
            build(`<p>above</p><hr>${codeBlock("one")}`);
            page.focus();
            setCaret([ "above", 5 ]);
            expect(pressKey("ArrowDown")).toBe(false);

            document.getSelection()?.removeAllRanges();
            expect(pressKey("ArrowDown")).toBe(false);
            build(`<p>above</p><div class="ck-fake-selection-container"><p>fake</p></div>
                ${codeBlock("one")}`);
            setCaret([ "fake", 4 ]);
            expect(pressKey("ArrowRight")).toBe(false);
        });

        it("leaves the keys to what has the focus outside the text of the selection", () => {
            for (const isEditable of [ true, false ]) {
                build(`<p>above</p>${codeBlock("one")}<figure><input></figure>`, isEditable);
                setCaret([ "above", 5 ]);
                const inside = page.querySelector("input");
                const outside = document.body.appendChild(document.createElement("button"));
                for (const element of [ inside, outside ]) {
                    element?.focus();
                    expect(pressKey("ArrowRight")).toBe(false);
                }
                page.querySelector("button")?.focus();
                expect(pressKey("ArrowRight")).toBe(!isEditable);
                outside.remove();
            }
        });

        it("keeps the end of a selection that the browser loses", () => {
            build(`<p>above</p>${codeBlock("one")}<p>below</p>`);
            codes[0].focusSelection(1, 3);
            pressKey("ArrowRight");
            modify.mockImplementationOnce(() => document.getSelection()?.removeAllRanges());
            expect(pressKey("End")).toBe(true);
            expect(getSelected()).toEqual([ "ne", "" ]);
        });
    });

    it("ends once the page or the text editor has another selection", async () => {
        const html = `<p>above</p>${codeBlock("one")}<p>below</p>`;
        for (const isEditable of [ true, false ]) {
            build(html, isEditable);
            press([ "above", 2 ]);
            dropAt([ "one", 1 ]);
            expect(codes[0].getTextInHost()).toBe("o");
            await selectionChange();
            expect(codes[0].getTextInHost()).toBe("o");

            document.getSelection()?.collapse(text("below"), 2);
            await selectionChange();
            // The text editor tells when it has read the selection of the page.
            expect(codes[0].getTextInHost()).toBe(isEditable ? "o" : "one");
            editor.codeBlockSelection.clear();
            expect(codes[0].getTextInHost()).toBe("one");
            expect(pressKey("ArrowRight")).toBe(false);
        }

        // A press in the code ends it before CodeMirror selects.
        build(html);
        press([ "above", 2 ]);
        dropAt([ "one", 1 ]);
        expect(getParts()).toEqual([ [ 0, 0, 1 ] ]);
        dispatch("mousedown", [ "one", 2 ]);
        expect([ codes[0].getTextInHost(), getParts() ]).toEqual([ "one", undefined ]);
        release([ "one", 2 ]);
    });

    it("leaves the text of an embed to the container that shows it", () => {
        build(`<p>above</p><figure class="include-note"><section>
            <p>inner</p>${codeBlock("one")}</section></figure>`);
        const section = page.querySelector("section");
        if (!section) throw new Error("Expected a section.");
        cleanups.push(setupCodeBlockSelection(section));

        press([ "inner", 2 ]);
        dropAt([ "one", 1 ]);
        expect(getSelected()).toEqual([ "ner", "o" ]);
        codes[0].focusSelection(1, 0);
        expect(pressKey("ArrowLeft")).toBe(true);
        expect(editor.codeBlockSelection.select).not.toHaveBeenCalled();

        build(`<section>${codeBlock("one")}<p>x</p>${codeBlock("two")}</section>`, false);
        const inner = page.querySelector("section");
        if (inner) cleanups.push(setupCodeBlockSelection(inner));
        codes[0].focusSelection(1, 3);
        for (const key of [ "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight" ]) {
            expect(pressKey(key)).toBe(true);
        }
        expect(getSelected()).toEqual([ "ne", "x", "t" ]);
    });

    /** Shows `html` in the page, in the text editor or read-only. */
    function build(html: string, isEditable = true) {
        cleanUp();
        page.innerHTML = html;
        if (isEditable) {
            page.setAttribute("contenteditable", "true");
        } else {
            page.removeAttribute("contenteditable");
        }
        codes = [ ...page.querySelectorAll<HTMLElement>("[data-code]") ].map((parent) => {
            const doc = parent.dataset.code?.replaceAll("/", "\n");
            const code = new CodeMirror({ parent, doc });
            stubCodeLayout(code);
            const unregister = registerEmbedCodeEditor(code);
            cleanups.push(() => {
                unregister();
                code.destroy();
            });
            return code;
        });
        editor = buildTextEditor();
        cleanups.push(setupCodeBlockSelection(page, isEditable ? editor.textEditor : undefined));
    }

    function cleanUp() {
        for (const cleanup of cleanups.splice(0).reverse()) cleanup();
    }

    /** A code block with a line for each part of `code` around a `/`. */
    function codeBlock(code: string, isStatic = false) {
        const content = isStatic ? `<p>${code}</p>` : `<div data-code="${code}"></div>`;
        return `<figure class="include-note" contenteditable="false">
            <div class="type-extendedCodeBlock"><button>Copy</button>${content}</div>
        </figure>`.replace(/\s+</g, "<");
    }

    function buildTextEditor() {
        let end: (() => void) | null = null;
        const codeBlockSelection = {
            parts: null as Parts | null,
            select: vi.fn((parts: Parts, onEnd: () => void) => {
                codeBlockSelection.parts = parts;
                end = onEnd;
            }),
            clear: () => {
                const onEnd = end;
                codeBlockSelection.parts = end = null;
                onEnd?.();
            }
        };
        const vim = { status: { mode: "insert" as string | null } };
        const plugins: Record<string, object> = {
            CodeBlockSelection: codeBlockSelection, TriliumVim: vim
        };
        const focus = () => {
            page.focus();
            document.getSelection()?.collapse(page, 0);
        };
        const textEditor = {
            editing: { view: { focus } },
            plugins: {
                get: (name: string) => plugins[name],
                has: (name: string) => name in plugins
            }
        } as unknown as CKTextEditor;
        return { textEditor, codeBlockSelection, vim };
    }

    /** The parts that the text editor has: the index of the code, and its range. */
    function getParts() {
        return editor.codeBlockSelection.parts?.map(({ element, from, to }) =>
            [ codes.findIndex(({ dom }) => dom === element), from, to ]);
    }

    /** What the selection takes: the text of each paragraph, and the code of each code block. */
    function getSelected() {
        const selection = document.getSelection();
        const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
        return [ ...page.querySelectorAll("p, [data-code]") ].flatMap((block) => {
            const element = block.closest(".include-note:has([data-code]), p") ?? block;
            if (!range?.intersectsNode(element)) return [];

            const code = codes.find(({ dom }) => block.contains(dom));
            if (code) return [ code.getTextInHost().replaceAll("\n", "/") ];

            const part = document.createRange();
            part.selectNodeContents(block);
            if (part.comparePoint(range.startContainer, range.startOffset) === 0) {
                part.setStart(range.startContainer, range.startOffset);
            }
            if (part.comparePoint(range.endContainer, range.endOffset) === 0) {
                part.setEnd(range.endContainer, range.endOffset);
            }
            return [ part.toString() ];
        });
    }

    function getEnds() {
        const { anchorNode, anchorOffset, focusNode, focusOffset } = document.getSelection() ?? {};
        return [ anchorNode, anchorOffset, focusNode, focusOffset ];
    }

    /** The text node, or the line of code, that contains `line`. */
    function text(line: string) {
        const found = getLines().find(({ textContent }) => textContent === line);
        if (!found) throw new Error(`No line "${line}".`);
        return found;
    }

    /** The lines of the page: the text nodes of the paragraphs, and the lines of the code. */
    function getLines(): Node[] {
        return [ ...page.querySelectorAll("p, .cm-line") ].flatMap((line): Node[] =>
            line.matches("p") && line.hasChildNodes()
                ? [ ...line.childNodes ].filter((node) => node instanceof Text)
                : [ line ]);
    }

    /** The lines that `element` contains, as a box. */
    function getBox(element: Element) {
        const rows = [ ...getLines().entries() ].flatMap(([ row, line ]) =>
            element.contains(line) ? [ row ] : []);
        return new DOMRect(
            0, (rows[0] ?? 0) * LINE_HEIGHT, PAGE_WIDTH, rows.length * LINE_HEIGHT);
    }

    /** Lays the page out in lines of one height, with characters of one width. */
    function stubPageLayout() {
        vi.spyOn(Element.prototype, "getBoundingClientRect")
            .mockImplementation(function (this: Element) {
                return getBox(this);
            });
        vi.spyOn(document, "elementFromPoint").mockImplementation(getElementAt);
        Object.assign(document, {
            caretPositionFromPoint: (x: number, y: number) => {
                const line = getLines()[Math.floor(y / LINE_HEIGHT)];
                const length = line?.textContent?.length ?? 0;
                const offset = Math.min(length, Math.round(x / CHARACTER_WIDTH));
                return line instanceof Text
                    ? { offsetNode: line, offset }
                    : { offsetNode: page, offset: 0 };
            }
        });
        vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (this: Range) {
            const rects = [ ...getLines().entries() ].flatMap(([ row, line ]) => {
                if (!(line instanceof Text) || !this.intersectsNode(line)) return [];
                const start = line === this.startContainer ? this.startOffset : 0;
                return [
                    new DOMRect(),
                    new DOMRect(start * CHARACTER_WIDTH, row * LINE_HEIGHT, 0, LINE_HEIGHT)
                ];
            });
            return (this.collapsed ? rects.slice(1) : rects) as unknown as DOMRectList;
        });
    }

    /** The element that shows at a point, which is the page beside the lines. */
    function getElementAt(x: number, y: number) {
        const line = getLines()[Math.floor(y / LINE_HEIGHT)];
        if (!line || x >= BESIDE * CHARACTER_WIDTH) return page;
        return line instanceof Element ? line : line.parentElement;
    }

    function stubCodeLayout(code: CodeMirror) {
        const getPosition = ({ x, y }: { x: number; y: number }) => {
            const { doc } = code.state;
            const row = Math.floor((y - getBox(code.dom).top) / LINE_HEIGHT);
            const { from, to } = doc.line(Math.max(1, Math.min(row + 1, doc.lines)));
            return Math.min(to, from + Math.round(x / CHARACTER_WIDTH));
        };
        vi.spyOn(code, "posAtCoords").mockImplementation(getPosition);
        vi.spyOn(code, "posAndSideAtCoords")
            .mockImplementation((coords) => ({ pos: getPosition(coords), assoc: 1 }));
        vi.spyOn(code, "coordsAtPos").mockImplementation((position) => {
            const { number, from } = code.state.doc.lineAt(position);
            const left = (position - from) * CHARACTER_WIDTH;
            const top = getBox(code.dom).top + (number - 1) * LINE_HEIGHT;
            return { left, right: left, top, bottom: top + LINE_HEIGHT };
        });
    }

    function dispatch(type: string, [ line, offset ]: Place, init: MouseEventInit = {}) {
        const clientX = offset * CHARACTER_WIDTH;
        const clientY = getLines().indexOf(text(line)) * LINE_HEIGHT + LINE_HEIGHT / 2;
        return getElementAt(clientX, clientY)?.dispatchEvent(new MouseEvent(type, {
            bubbles: true, cancelable: true, buttons: 1, detail: 1, clientX, clientY, ...init
        }));
    }

    /** Presses the button at `place`, where the browser puts the caret, and starts to move. */
    function press(place: Place, init?: MouseEventInit) {
        const isDefault = dispatch("mousedown", place, init);
        if (isDefault && text(place[0]) instanceof Text) setCaret(place);
        dispatch("mousemove", place, init);
    }

    function moveTo(place: Place) {
        dispatch("mousemove", place);
    }

    /** Moves to `place` and releases the button there. */
    function dropAt(place: Place) {
        moveTo(place);
        release(place);
    }

    function release(place: Place) {
        dispatch("mouseup", place, { buttons: 0 });
    }

    function setCaret(place: Place) {
        select(place, place);
    }

    /** Selects text as the user does, which ends the parts that the text editor has. */
    function select([ anchor, anchorOffset ]: Place, [ focus, focusOffset ]: Place) {
        page.focus();
        document.getSelection()
            ?.setBaseAndExtent(text(anchor), anchorOffset, text(focus), focusOffset);
        editor.codeBlockSelection.clear();
    }

    /** Presses `key` with Shift. Returns whether it is handled before the browser or CodeMirror. */
    function pressKey(key: string, init: KeyboardEventInit = {}) {
        const event = new KeyboardEvent("keydown", {
            key, shiftKey: true, bubbles: true, cancelable: true, ...init
        });
        return isStopped("keydown", () =>
            (document.activeElement ?? document.body).dispatchEvent(event));
    }

    /** Whether an event of `type` that `dispatchEvent` dispatches does not reach its target. */
    function isStopped(type: string, dispatchEvent: () => void) {
        const onEvent = vi.fn();
        document.addEventListener(type, onEvent);
        dispatchEvent();
        document.removeEventListener(type, onEvent);
        return !onEvent.mock.calls.length;
    }

    /** Waits for `selectionchange`, which `test/setup.ts` delays as browsers do. */
    async function selectionChange() {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
});

const LINE_HEIGHT = 20;
const CHARACTER_WIDTH = 10;
const PAGE_WIDTH = 800;
/** An offset beside the lines. */
const BESIDE = 60;
