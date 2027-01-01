import { afterEach, describe, expect, it, vi } from "vitest";

import { highlightedRanges } from "../test/highlights";
import { resetLayoutRecords, scrollCalls, stubBox } from "../test/layout_stubs";
import {
    addHighlights, findRegExpRanges, findTermRanges, getMatchText, HIGHLIGHT_ROOT_ATTRIBUTE, removeHighlights,
    scrollRangeIntoView, scrollRectIntoView, WindowedHighlight
} from "./highlight_matches";

const JOINED = { joinTextNodes: true };
const JOINED_WITHOUT_MATH = { joinTextNodes: true, exclude: [ ".math-tex" ] };

afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    CSS.highlights.clear();
});

describe("findTermRanges with joinTextNodes", () => {
    it("finds a match across inline formatting as one range over both text nodes", () => {
        const root = createRoot("Micro<strong>scope</strong> lens");
        const [ micro, scope ] = getTexts(root);

        const ranges = findTermRanges(root, [ "microscope" ], JOINED);

        expect(ranges).toHaveLength(1);
        expect(ranges[0].toString()).toBe("Microscope");
        expect(ranges[0].startContainer).toBe(micro);
        expect(ranges[0].startOffset).toBe(0);
        expect(ranges[0].endContainer).toBe(scope);
        expect(ranges[0].endOffset).toBe(5);
    });

    it("keeps each range inside one text node without the option", () => {
        const root = createRoot("Micro<strong>scope</strong> lens");

        expect(findTermRanges(root, [ "microscope" ])).toEqual([]);

        const ranges = findTermRanges(root, [ "scope" ]);
        expect(ranges).toHaveLength(1);
        expect(ranges[0].startContainer).toBe(ranges[0].endContainer);
        expect(ranges[0].toString()).toBe("scope");
    });

    it("reads a line break and a block boundary as a word break", () => {
        for (const html of [ "North<br>Sta<b>r</b>", "<p>North</p><p>Sta<b>r</b></p>" ]) {
            const root = createRoot(html);

            expect(findTermRanges(root, [ "northstar" ], JOINED)).toEqual([]);
            const ranges = findTermRanges(root, [ "north", "star" ], JOINED);
            expect(ranges.map((range) => range.toString())).toEqual([ "North", "Star" ]);
        }
    });

    it("reads an excluded element as a word break and finds nothing inside it", () => {
        const root = createRoot("Micro<span class=\"math-tex\">\\(x\\)</span>sco<b>pe</b> units");

        expect(findTermRanges(root, [ "microscope" ], JOINED_WITHOUT_MATH)).toEqual([]);
        expect(findTermRanges(root, [ "x" ], JOINED_WITHOUT_MATH)).toEqual([]);
        expect(findTermRanges(root, [ "scope" ], JOINED_WITHOUT_MATH)
            .map((range) => range.toString())).toEqual([ "scope" ]);
    });

    it("keeps case and accent folding", () => {
        const root = createRoot("Mod<em>èle</em> ktor<b>ý</b>");

        expect(findTermRanges(root, [ "modele", "KTORY" ], JOINED).map((range) => range.toString()))
            .toEqual([ "Modèle", "ktorý" ]);
    });

    it("matches the Turkish dotless ı with i", () => {
        const root = createRoot("Kas<b>ım</b> IŞIK");

        expect(findTermRanges(root, [ "kasim", "ışık" ], JOINED).map((range) => range.toString()))
            .toEqual([ "Kasım", "IŞIK" ]);
    });

    it("folds the Arabic hamza and vowel marks", () => {
        const root = createRoot("أح<b>مد</b> و مُحَمَّد");

        expect(findTermRanges(root, [ "احمد", "محمد" ], JOINED).map((range) => range.toString()))
            .toEqual([ "أحمد", "مُحَمَّد" ]);
    });

    it("stops at the limit", () => {
        const root = createRoot("a<b>b</b> a<b>b</b> a<b>b</b>");

        expect(findTermRanges(root, [ "ab" ], { ...JOINED, limit: 2 })).toHaveLength(2);
    });

    it("adds a space only between words at a break, and skips empty text and comments", () => {
        const root = createRoot("a <br>b<br> c<!-- note --><i></i>d");
        root.append(document.createTextNode(""), "e");

        expect(getMatchText(root)).toBe("a b cde");
        expect(findTermRanges(root, [ "cde" ], JOINED).map((range) => range.toString())).toEqual([ "cde" ]);
    });

    it("starts a match on an added space at the next text node, and drops one that covers only that space", () => {
        const root = createRoot("a<br>b");

        expect(findRegExpRanges(root, /\s/, JOINED)).toEqual([]);
        const [ range ] = findRegExpRanges(root, /\sb/g, JOINED);
        expect(range.toString()).toBe("b");
        expect(range.startOffset).toBe(0);
    });

    it("folds a combining mark into the character before it", () => {
        const root = createRoot("\u0301x e\u0301x");

        expect(findTermRanges(root, [ "ex" ], JOINED).map((range) => range.toString())).toEqual([ "e\u0301x" ]);
        expect(findTermRanges(root, [ "x" ]).map((range) => range.toString())).toEqual([ "x", "x" ]);
    });
});

describe("findRegExpRanges and findTermRanges", () => {
    it("finds every non-empty match of a pattern, global or not, up to the limit", () => {
        const root = createRoot("ab <b>ab</b> ab");

        expect(findRegExpRanges(root, /ab/)).toHaveLength(3);
        expect(findRegExpRanges(root, /ab/g, { limit: 2 })).toHaveLength(2);
        expect(findRegExpRanges(root, /x*/)).toEqual([]);
        expect(root.hasAttribute(HIGHLIGHT_ROOT_ATTRIBUTE)).toBe(true);
    });

    it("finds nothing inside an excluded element, nor for blank terms", () => {
        const root = createRoot("match <span class=\"skip\">match</span><script>match</script>");

        expect(findTermRanges(root, [ "match" ], { exclude: [ ".skip" ] })).toHaveLength(1);
        expect(findTermRanges(root, [ " ", "" ])).toEqual([]);
    });
});

describe("addHighlights / removeHighlights", () => {
    it("adds to and removes from a named highlight at its priority", () => {
        const [ first, second ] = findTermRanges(createRoot("a a"), [ "a" ]);
        removeHighlights("find-result-selected", [ first ]);

        addHighlights("find-result-selected", [ first, second ]);
        expect(CSS.highlights.get("find-result-selected")?.priority).toBe(2);
        removeHighlights("find-result-selected", [ first ]);
        expect([ ...CSS.highlights.get("find-result-selected") ?? [] ]).toEqual([ second ]);
    });

    it("draws nothing where the browser has no highlights", () => {
        const ranges = findTermRanges(createRoot("a"), [ "a" ]);
        vi.stubGlobal("Highlight", undefined);

        addHighlights("search-match", ranges);
        removeHighlights("search-match", ranges);
        expect(CSS.highlights.has("search-match")).toBe(false);
    });
});

describe("scrollRangeIntoView", () => {
    afterEach(() => resetLayoutRecords());

    it("centres the range in each scrolling ancestor, skipping those that do not scroll", () => {
        const outer = createRoot("");
        outer.style.overflowX = "scroll";
        stubBox(outer, { top: 0, height: 400, width: 200 });
        Object.defineProperty(outer, "scrollWidth", { value: 1000 });
        const middle = outer.appendChild(document.createElement("div"));
        middle.style.overflowY = "auto";
        stubBox(middle, { top: 0, height: 100 });
        const inner = middle.appendChild(document.createElement("div"));
        inner.style.overflowY = "auto";
        stubBox(inner, { top: 100, height: 200, scrollHeight: 800 });
        inner.innerHTML = "<p>match</p>";
        const [ range ] = findTermRanges(inner, [ "match" ]);
        range.getBoundingClientRect = () => new DOMRect(10, 500, 20, 10);

        scrollRangeIntoView(range, "smooth");
        expect(scrollCalls).toEqual([
            { element: inner, method: "scrollBy", options: { left: -30, top: 305, behavior: "smooth" } },
            { element: outer, method: "scrollBy", options: { left: -80, top: 305, behavior: "smooth" } }
        ]);

        resetLayoutRecords();
        scrollRectIntoView(inner, () => new DOMRect(0, 200, 0, 0));
        expect(scrollCalls.map(({ options }) => options)).toEqual([ { left: -50, top: 0 }, { left: -100, top: 0 } ]);
    });
});

describe("getMatchText", () => {
    const html = "<p>Micro<strong>scope</strong></p><p>North<br>Star</p>"
        + "<span class=\"math-tex\">\\(x\\)</span>end";

    it("joins inline text and breaks words at blocks, line breaks and excluded elements", () => {
        expect(getMatchText(createRoot(html), { exclude: [ ".math-tex" ] }))
            .toBe("Microscope North Star end");
    });

    it("reads the same text from an inert copy as from the live element", () => {
        const template = document.createElement("template");
        template.innerHTML = html;
        const live = createRoot(html);
        // The live element has math rendered in place of its source.
        const math = live.querySelector(".math-tex");
        if (math) math.innerHTML = "<span class=\"katex\">x rendered</span>";

        const inertText = getMatchText(template.content, { exclude: [ ".math-tex" ] });
        expect(getMatchText(live, { exclude: [ ".math-tex" ] })).toBe(inertText);
        expect(findTermRanges(live, [ "microscope" ], JOINED_WITHOUT_MATH)).toHaveLength(1);
    });
});

describe("WindowedHighlight", () => {
    it("draws the blocks within one view of the visible part, then follows the observer", () => {
        const observers = stubIntersectionObserver();
        const scroller = createRoot("");
        scroller.style.overflowY = "auto";
        stubBox(scroller, { top: 0, height: 400 });
        const root = scroller.appendChild(document.createElement("div"));
        root.innerHTML = "<p>match match</p><p>match</p><p>match <b>match</b></p>";
        const [ near, edge, far ] = root.querySelectorAll("p");
        stubBox(near, { top: 100, height: 20 });
        stubBox(edge, { top: 790, height: 20 });
        stubBox(far, { top: 1300, height: 20 });
        const highlight = new WindowedHighlight("find-result", root);

        highlight.add(findTermRanges(root, [ "match" ]));
        const [ observer ] = observers;
        expect(observer.options).toEqual({ root: scroller, rootMargin: "100% 0px" });
        expect(observer.observed).toEqual([ near, edge, far ]);
        expect(drawnBlocks(root)).toEqual([ near, near, edge ]);

        // A block with no box keeps its state.
        observer.report([
            { target: far, isIntersecting: true },
            { target: near, isIntersecting: false },
            { target: edge, isIntersecting: false, size: 0 }
        ]);
        expect(drawnBlocks(root)).toEqual([ edge, far, far ]);

        // Ranges added to a drawn block draw at once, others wait for their block.
        highlight.add([ near, far ].flatMap((block) => findTermRanges(block, [ "match" ])));
        expect(drawnBlocks(root)).toEqual([ edge, far, far, far, far ]);

        // An observer reports a block again, or one it holds no ranges for.
        const stray = document.createElement("p");
        observer.report([
            { target: far, isIntersecting: true },
            { target: near, isIntersecting: false },
            { target: stray, isIntersecting: true },
            { target: stray, isIntersecting: false }
        ]);
        expect(drawnBlocks(root)).toEqual([ edge, far, far, far, far ]);

        highlight.clear();
        expect(drawnBlocks(root)).toEqual([]);
        expect(observer.disconnect).toHaveBeenCalled();
        observer.report([ { target: near, isIntersecting: true } ]);
        expect(drawnBlocks(root)).toEqual([]);
    });

    it("draws every range where the browser has no IntersectionObserver", () => {
        vi.stubGlobal("IntersectionObserver", undefined);
        const root = createRoot("<p>match</p><p>match</p>");
        const [ , far ] = root.querySelectorAll("p");
        stubBox(far, { top: 5000, height: 20 });

        new WindowedHighlight("find-result", root).add(findTermRanges(root, [ "match" ]));

        expect(drawnBlocks(root)).toHaveLength(2);
    });

    it("draws against the viewport without a scroller, and groups ranges by their block under the root", () => {
        const observers = stubIntersectionObserver();
        vi.stubGlobal("innerHeight", 500);
        const container = createRoot("<p>match <span>in</span></p>");
        const root = container.querySelector("span");
        if (!root) throw new Error("no root");
        stubBox(root, { top: 900, height: 20 });
        const element = document.createElement("div");
        const fragment = document.createDocumentFragment();
        fragment.append("loose");
        const elementRange = document.createRange();
        elementRange.setStart(element, 0);
        const looseRange = document.createRange();
        looseRange.setStart(fragment.firstChild ?? fragment, 0);
        const highlight = new WindowedHighlight("find-result", root);

        highlight.add([ ...findTermRanges(root, [ "in" ]), elementRange, looseRange ]);
        expect(observers[0].options).toEqual({ root: null, rootMargin: "100% 0px" });
        // The paragraph lies outside the root, so the range groups under its own element.
        expect(observers[0].observed).toEqual([ root, element ]);
        expect(drawnBlocks(container)).toEqual([ container.querySelector("p") ]);
        highlight.clear();
    });
});

function createRoot(html: string) {
    const root = document.createElement("div");
    root.innerHTML = html;
    document.body.appendChild(root);
    return root;
}

function getTexts(root: HTMLElement) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) {
        texts.push(walker.currentNode as Text);
    }
    return texts;
}

/** The paragraph of each range of the `find-result` highlight under `root`, in drawing order. */
function drawnBlocks(root: HTMLElement) {
    return highlightedRanges("find-result", root)
        .map((range) => range.startContainer.parentElement?.closest("p"));
}

interface ReportedEntry {
    target: Element;
    isIntersecting: boolean;
    /** The width and height of the target's box. */
    size?: number;
}

/** Replaces `IntersectionObserver` with observers that report only when a spec tells them to. */
function stubIntersectionObserver() {
    const observers: FakeIntersectionObserver[] = [];

    class FakeIntersectionObserver {

        readonly observed: Element[] = [];
        readonly disconnect = vi.fn();

        constructor(
            private readonly callback: IntersectionObserverCallback,
            readonly options?: IntersectionObserverInit
        ) {
            observers.push(this);
        }

        observe(target: Element) {
            this.observed.push(target);
        }

        report(entries: ReportedEntry[]) {
            this.callback(entries.map(({ target, isIntersecting, size = 20 }) => ({
                target,
                isIntersecting,
                boundingClientRect: { width: size, height: size }
            }) as unknown as IntersectionObserverEntry), this as unknown as IntersectionObserver);
        }

    }

    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    return observers;
}
