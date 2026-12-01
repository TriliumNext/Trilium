import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { stubTextLayout } from "../test/text_layout";
import { estimateTextLines, measureTextLines } from "./text_lines";

describe("measureTextLines", () => {
    let element: HTMLElement;
    let restore: () => void = () => {};

    beforeEach(() => {
        element = document.createElement("div");
        document.body.append(element);
    });

    afterEach(() => {
        restore();
        restore = () => {};
        element.remove();
    });

    it("reads one line for each line of text, or one for each text node on it", () => {
        // "alpha beta" wraps before the bold "beta gamma", which wraps before "gamma".
        element.innerHTML = "alpha <b>beta gamma</b>";
        const bold = element.querySelector("b");
        restore = stubTextLayout(element, [ 6, 11 ]);

        expect(measureTextLines(element)?.map(({ text, x, centerY, source }) => [ text, x, centerY, source ])).toEqual([
            [ "alpha", 0, 8, element ], [ "beta", 0, 28, element ], [ "gamma", 0, 48, element ]
        ]);
        expect(measureTextLines(element, true)?.map(({ text, x, centerY, source }) => [ text, x, centerY, source ])).toEqual([
            [ "alpha", 0, 8, element ], [ "beta", 0, 28, bold ], [ "gamma", 0, 48, bold ]
        ]);
    });

    it("splits a line where its text node changes, and takes one line in one call otherwise", () => {
        element.innerHTML = "one <i>two</i>";
        restore = stubTextLayout(element);
        const charRects = vi.spyOn(Range.prototype, "getBoundingClientRect");

        expect(measureTextLines(element)?.map(({ text, x }) => [ text, x ])).toEqual([ [ "one two", 0 ] ]);
        expect(charRects).not.toHaveBeenCalled();
        expect(measureTextLines(element, true)?.map(({ text, x, source }) => [ text, x, source.tagName ]))
            .toEqual([ [ "one", 0, "DIV" ], [ "two", 32, "I" ] ]);
    });

    it("returns nothing for an element that is not laid out, whose lines are then estimated", () => {
        element.textContent = "first\nsecond";
        expect(measureTextLines(element)).toBeNull();
        const style = { fontSize: "10px", lineHeight: "20px", paddingLeft: "4px", paddingTop: "2px" } as CSSStyleDeclaration;
        expect(estimateTextLines(element, style)).toEqual([
            { text: "first", x: 4, centerY: 12, source: element }, { text: "second", x: 4, centerY: 32, source: element }
        ]);
    });

    it("skips hard line breaks and characters without height while reading wrapped text", () => {
        element.textContent = "ab\ncd";
        restore = stubTextLayout(element, [ 3 ]);
        expect(measureTextLines(element)?.map(({ text }) => text)).toEqual([ "ab", "cd" ]);

        element.textContent = "abcd";
        restore();
        restore = stubTextLayout(element, [ 2 ]);
        const charRect = Range.prototype.getBoundingClientRect;
        Range.prototype.getBoundingClientRect = function (this: Range) {
            const rect = charRect.call(this);
            return [ 0, 3 ].includes(this.startOffset) ? new DOMRect(rect.x, rect.y, rect.width, 0) : rect;
        };
        // The first character has no line to join, and the last one joins the line before it.
        expect(measureTextLines(element)?.map(({ text }) => text)).toEqual([ "b", "cd" ]);
    });

    it("reads a single text node split by nodes as one line from its parent, and nothing from empty rects", () => {
        element.innerHTML = "<span>only</span>";
        restore = stubTextLayout(element);
        expect(measureTextLines(element, true)?.map(({ text, source }) => [ text, source.tagName ]))
            .toEqual([ [ "only", "SPAN" ] ]);

        Range.prototype.getClientRects = () => [ new DOMRect(0, 0, 0, 0) ] as unknown as DOMRectList;
        expect(measureTextLines(element)).toBeNull();
    });
});

describe("estimateTextLines", () => {
    it("falls back to the default font size and line height without a style", () => {
        const element = document.createElement("div");
        element.textContent = "one\n\ntwo";
        expect(estimateTextLines(element, {} as CSSStyleDeclaration).map(({ text, x, centerY }) => [ text, x, centerY ]))
            .toEqual([ [ "one", 0, 9.6 ], [ "two", 0, 48 ] ]);
    });
});
