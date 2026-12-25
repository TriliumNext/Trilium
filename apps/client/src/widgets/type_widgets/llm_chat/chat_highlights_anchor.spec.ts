import { describe, expect, it } from "vitest";

import {
    buildProseProjection, createAnchorFromSelection, resolveAnchorIndices, resolveAnchorRange
} from "./chat_highlights_anchor.js";
import type { HighlightAnchor } from "./llm_chat_types.js";

function anchor(partial: Partial<HighlightAnchor>): HighlightAnchor {
    return { id: "a", start: 0, end: 0, quotedText: "", ...partial };
}

/** Build a message content root (`.llm-chat-message-content`) wrapping rendered markdown. */
function contentRoot(markdownHtml: string, extraHtml = ""): HTMLElement {
    const root = document.createElement("div");
    root.className = "llm-chat-message-content";
    root.innerHTML = `<div class="llm-chat-markdown">${markdownHtml}</div>${extraHtml}`;
    return root;
}

describe("resolveAnchorIndices", () => {
    const text = "the quick brown fox jumps over the lazy dog";

    it("uses the stored offsets when they still frame the quoted text", () => {
        expect(resolveAnchorIndices(text, anchor({ start: 4, end: 9, quotedText: "quick" }))).toEqual({ start: 4, end: 9 });
    });

    it("relocates when the offsets have drifted but the text is unique", () => {
        // Offsets point at the wrong place; there is only one "brown" so it relocates unambiguously.
        expect(resolveAnchorIndices(text, anchor({ start: 0, end: 5, quotedText: "brown" }))).toEqual({ start: 10, end: 15 });
    });

    it("disambiguates repeated text by surrounding context", () => {
        const repeated = "pick the red apple then pick the red cherry";
        const first = resolveAnchorIndices(repeated, anchor({ start: -1, end: -1, quotedText: "red", prefix: "pick the ", suffix: " apple" }));
        const second = resolveAnchorIndices(repeated, anchor({ start: -1, end: -1, quotedText: "red", prefix: "pick the ", suffix: " cherry" }));
        expect(repeated.slice(first?.start, first?.end)).toBe("red");
        expect(repeated.slice(second?.start, second?.end)).toBe("red");
        expect(first?.start).toBe(9);
        expect(second?.start).toBe(33);
    });

    it("picks the repeat nearest to the old offset when the context fits them all", () => {
        const repeated = "red, red, red";
        for (const [ start, expected ] of [ [ -5, 0 ], [ 6, 5 ], [ 90, 10 ] ]) {
            const highlight = anchor({ start, end: start + 3, quotedText: "red" });
            expect(resolveAnchorIndices(repeated, highlight))
                .toEqual({ start: expected, end: expected + 3 });
        }
    });

    it("returns null when the quoted text is gone (e.g. a regenerated message)", () => {
        expect(resolveAnchorIndices(text, anchor({ start: 4, end: 9, quotedText: "elephant" }))).toBeNull();
    });

    it("returns null for an empty quote", () => {
        expect(resolveAnchorIndices(text, anchor({ quotedText: "" }))).toBeNull();
    });
});

describe("buildProseProjection", () => {
    it("concatenates prose while skipping code, math, non-markdown text and thoughts", () => {
        const root = contentRoot(
            `<p>Hello <code>skip()</code> world</p><pre>ignored block</pre><p>bye</p>`,
            `<div class="tool-card">tool noise</div>` +
            `<div class="llm-chat-thinking"><div class="llm-chat-markdown"><p>thought</p></div></div>`
        );
        expect(buildProseProjection(root).text).toBe("Hello  worldbye");
    });

    it("produces a range that reads back the quoted prose", () => {
        const root = contentRoot(`<p>alpha beta gamma</p>`);
        const range = resolveAnchorRange(root, anchor({ start: 6, end: 10, quotedText: "beta" }));
        expect(range?.toString()).toBe("beta");
    });

    it("relocates a drifted anchor to the right prose via its quote", () => {
        const root = contentRoot(`<p>alpha beta gamma</p>`);
        const range = resolveAnchorRange(root, anchor({ start: 999, end: 1000, quotedText: "gamma" }));
        expect(range?.toString()).toBe("gamma");
    });
});

describe("createAnchorFromSelection", () => {
    type Point = [ Node | null, number ];

    /** Selects from one point of the message to another, each a node with an offset in it. */
    function select(root: HTMLElement, start: Point, end: Point) {
        const range = document.createRange();
        range.setStart(start[0] ?? root, start[1]);
        range.setEnd(end[0] ?? root, end[1]);
        return createAnchorFromSelection(root, range);
    }

    it("clips a selection that reaches into code or ends on an element to the prose in it", () => {
        const root = contentRoot("<p>before</p><pre>code</pre><p>after</p><pre>more</pre>");
        document.body.appendChild(root);
        const [ before, after ] = root.querySelectorAll("p");
        const [ code, more ] = root.querySelectorAll("pre");

        expect(select(root, [ code.firstChild, 1 ], [ after.firstChild, 3 ])).toMatchObject(
            { start: 6, end: 9, quotedText: "aft", prefix: "before", suffix: "er" });
        expect(select(root, [ before.firstChild, 2 ], [ code.firstChild, 2 ])).toMatchObject(
            { start: 2, end: 6, quotedText: "fore", prefix: "be", suffix: "after" });
        // A triple click ends the selection at the start of the block that follows.
        expect(select(root, [ before.firstChild, 0 ], [ after, 0 ])).toMatchObject(
            { quotedText: "before" });
        expect(select(root, [ after.firstChild, 0 ], [ more.firstChild, 4 ])).toMatchObject(
            { quotedText: "after", suffix: "" });
        expect(select(root, [ more.firstChild, 0 ], [ more.firstChild, 4 ])).toBeNull();
        root.remove();
    });

    it("keeps at most the 24 characters on each side of the selection", () => {
        const root = contentRoot(`<p>${"ab".repeat(20)}quote${"cd".repeat(20)}</p>`);
        const text = root.querySelector("p")?.firstChild ?? null;
        expect(select(root, [ text, 40 ], [ text, 45 ])).toMatchObject(
            { quotedText: "quote", prefix: "ab".repeat(12), suffix: "cd".repeat(12) });
        expect(select(root, [ text, 5 ], [ text, 45 ])).toMatchObject({ prefix: "ababa" });
    });

    it("has nothing to highlight in blank text or a message without prose", () => {
        const blank = contentRoot("<p>one two</p>");
        const text = blank.querySelector("p")?.firstChild ?? null;
        expect(select(blank, [ text, 3 ], [ text, 4 ])).toBeNull();
        expect(select(blank, [ text, 3 ], [ text, 5 ])).toMatchObject({ quotedText: " t" });

        const onlyCode = contentRoot("<pre>code</pre>");
        expect(select(onlyCode, [ onlyCode, 0 ], [ onlyCode, 1 ])).toBeNull();
    });
});
