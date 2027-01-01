import { countText, type TextStatistics } from "@triliumnext/commons/src/lib/text_statistics";
import {
    LINKED_NOTE, TEXT_STATISTICS_FIXTURES
} from "@triliumnext/commons/src/lib/text_statistics_fixtures";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { COUNT_INTERVAL, countHtml, countRenderedText, TextCounter } from "./text_counter";

describe("TextCounter", () => {
    let words: number | null;
    const count = vi.fn((): TextStatistics | null => (words === null
        ? null
        : { words, characters: words, charactersWithoutSpaces: words }));

    beforeEach(() => {
        vi.useFakeTimers();
        words = 1;
        count.mockClear();
    });
    afterEach(() => vi.useRealTimers());

    it("counts nothing unless someone watches", () => {
        const counter = new TextCounter(count);
        counter.refresh();
        vi.runAllTimers();
        const stop = counter.watch(() => {});
        stop();
        vi.runAllTimers();
        expect(count).not.toHaveBeenCalled();
    });

    it("reports the counts at once, then once per interval while the text changes", () => {
        const counter = new TextCounter(count);
        const seen: number[] = [];
        const stop = counter.watch((statistics) => seen.push(statistics.words));
        vi.advanceTimersByTime(0);
        expect(seen).toEqual([ 1 ]);

        // A change every 50 ms for two seconds, as with fast typing.
        for (let i = 0; i < 40; i++) {
            words = i + 2;
            counter.refresh();
            vi.advanceTimersByTime(50);
        }
        const intervals = 2000 / COUNT_INTERVAL;
        expect(count.mock.calls.length).toBeGreaterThanOrEqual(intervals - 2);
        vi.advanceTimersByTime(COUNT_INTERVAL);
        expect(seen.at(-1)).toBe(41);
        expect(count.mock.calls.length).toBeLessThanOrEqual(intervals + 2);

        counter.refresh();
        stop();
        words = 100;
        vi.runAllTimers();
        expect(seen.at(-1)).toBe(41);
    });

    it("waits longer after a count that takes long", () => {
        let now = 0;
        let duration = 50;
        const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
        const slowCount = vi.fn(() => {
            now += duration;
            return countText("text");
        });
        const counter = new TextCounter(slowCount);
        counter.watch(() => {});
        vi.advanceTimersByTime(0);
        counter.refresh();
        vi.advanceTimersByTime(499);
        expect(slowCount).toHaveBeenCalledOnce();
        duration = 1;
        vi.advanceTimersByTime(1);
        expect(slowCount).toHaveBeenCalledTimes(2);
        counter.refresh();
        vi.advanceTimersByTime(COUNT_INTERVAL);
        expect(slowCount).toHaveBeenCalledTimes(3);
        clock.mockRestore();
    });

    it("reports to each watcher, and nothing until the widget has the text", () => {
        words = null;
        const counter = new TextCounter(count);
        const [ first, second ] = [ vi.fn(), vi.fn() ];
        const stopFirst = counter.watch(first);
        counter.watch(second);
        vi.runAllTimers();
        expect(first).not.toHaveBeenCalled();

        words = 3;
        counter.refresh();
        stopFirst();
        vi.runAllTimers();
        expect(first).not.toHaveBeenCalled();
        expect(second).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ words: 3 }));
    });
});

describe("countHtml", () => {
    const getLinkText = (href: string, savedText: string) => (
        href === LINKED_NOTE.href ? LINKED_NOTE.title : savedText
    );

    it.each(TEXT_STATISTICS_FIXTURES)("counts $name", ({ html, counts }) => {
        expect(Object.values(countHtml(html, getLinkText))).toEqual(counts);
    });

    it.each([
        [ "one <span hidden>two three</span> four", [ 2, 8, 7 ] ],
        [ "one <span style=\"display:none\">two three</span> four", [ 2, 8, 7 ] ],
        [ "<span style=\"white-space:pre-wrap\">one   two</span>", [ 2, 9, 6 ] ],
        [ "<pre style=\"white-space:normal\">one   two</pre>", [ 2, 7, 6 ] ],
        [ `<b style="white-space:pre">a<i style="white-space:inherit">  b</i></b>`, [ 2, 4, 2 ] ],
        // The space after a kept line break is at the start of a line.
        [ "<span style=\"white-space:pre\">one\n</span> two", [ 2, 6, 6 ] ],
        // No other style matters.
        [ "before<span style=\"display:block\">middle</span>after", [ 1, 17, 17 ] ]
    ])("follows a layout that changes which characters are displayed: %s", (html, counts) => {
        expect(Object.values(countHtml(html, getLinkText))).toEqual(counts);
    });

    it("leaves out drawings, and the texts for browsers that cannot display something", () => {
        const html = "<p>one<video>no video</video> <ruby>two<rp>(</rp><rt>three</rt></ruby></p>"
            + "<p><progress>30 %</progress><svg><text>a drawing</text></svg></p>"
            // The text editor displays no text for a link preview without an address.
            + "<p>four<span class=\"link-mention\">no address</span></p>";
        expect(Object.values(countHtml(html, getLinkText))).toEqual([ 3, 16, 15 ]);
    });

    it("counts a Markdown preview, without the numbers and the heading of footnotes", () => {
        const html = `<p>see <a class="reference-link">text</a><sup><a id="footnote-ref-1"`
            + ` href="#footnote-1" data-footnote-ref>1</a></sup></p>`
            + `<section class="footnotes" data-footnotes><h2 id="footnote-label" class="sr-only">`
            + `Footnotes</h2><ol><li id="footnote-1"><p>The text. <a href="#footnote-ref-1"`
            + ` data-footnote-backref>↩</a></p></li></ol></section>`;
        expect(Object.values(countHtml(html, getLinkText))).toEqual([ 4, 17, 15 ]);
    });
});

describe("countRenderedText", () => {
    it("counts a note that is selected whole as the note itself", () => {
        for (const { name, html, counts } of TEXT_STATISTICS_FIXTURES) {
            // The app shows the title that the note has now.
            const content = render(html.replace("Old title", LINKED_NOTE.title));
            const range = document.createRange();
            range.selectNode(content);
            expect(count(content, range), name).toEqual(counts);
        }
    });

    it.each([
        [ "<p>one [two</p><p>three</p><ul><li>fo]ur</li></ul>", [ 3, 10, 10 ] ],
        [ "<p>o[ne <b>two</b> th]ree</p>", [ 3, 9, 7 ] ],
        [ "<p>[]one</p>", [ 0, 0, 0 ] ],
        // Spaces inside a line count, also at the ends of the selection.
        [ "<p>one[ two ]three</p>", [ 1, 5, 3 ] ],
        [ "<p>one [ two]</p>", [ 1, 3, 3 ] ],
        [ "<p>one[ ]two</p>", [ 0, 1, 0 ] ],
        [ "<p><b>one</b>[ two <i> ]three</i></p>", [ 1, 5, 3 ] ],
        // Those at the ends of a line do not.
        [ "<p>[  one </p><p> two] </p>", [ 2, 6, 6 ] ],
        [ "<pre>a[  b\n]c</pre>", [ 1, 3, 1 ] ],
        // Of a link, the part that is selected.
        [ "<p>[<span class=\"link-mention\" data-url=\"https://example.com\""
            + " data-title=\"A title\"><a><img>A ti]tle</a></span></p>", [ 2, 4, 3 ] ],
        // Nothing after the end of the selection, which can be at the start of a block.
        [ "<p>[one</p><p>]two</p><p>three</p>", [ 1, 3, 3 ] ]
    ])("counts the text between the brackets: %s", (html, counts) => {
        const content = render(html);
        expect(count(content, takeRange(content))).toEqual(counts);
    });

    it("counts the title of a link to a heading, a space and the heading", () => {
        const link = (target: string) => "<a class=\"reference-link\" href=\"#root/note\"><span>"
            + "<span class=\"tn-icon\"></span>My note<small><span class=\"bx\"></span>"
            + `${target}</small></span></a>`;
        const heading = render(`<p>[see ${link("The heading")} x]</p>`);
        expect(count(heading, takeRange(heading))).toEqual([ 6, 25, 20 ]);
        const column = render(`<p>[see ${link(" Done")}]</p>`);
        expect(count(column, takeRange(column))).toEqual([ 4, 16, 13 ]);
    });

    it("counts the captions of embeds and the code of code blocks, but no other content", () => {
        const embed = (className: string) => `<figure class="include-note ${className}">`
            + "<div class=\"include-note-wrapper\"><p>Shown content</p></div>"
            + "<figcaption>Its caption</figcaption></figure>";
        const content = render(`<p>o[ne</p>${embed("")}${embed("extended-code-block")}`
            + "<div class=\"rendered-mermaid-diagram\">graph</div>"
            + "<section class=\"link-embed\"><a>A card</a></section><p>tw]o</p>");
        expect(count(content, takeRange(content))).toEqual([ 9, 40, 36 ]);

        // A selection that ends in the box of a code block does not include its code.
        const range = document.createRange();
        range.setStart(content, 0);
        range.setEnd(content.querySelectorAll(".include-note-wrapper p")[1], 0);
        expect(count(content, range)).toEqual([ 3, 14, 13 ]);
    });

    const count = (content: Element, range: Range) =>
        Object.values(countRenderedText(content, range, () => "the whole code"));

    function render(html: string) {
        const content = document.createElement("div");
        content.innerHTML = html;
        document.body.append(content);
        onTestFinished(() => content.remove());
        return content;
    }

    /** Takes the brackets out of the text of `content`, and returns the range between them. */
    function takeRange(content: Element) {
        const range = document.createRange();
        const [ start, startOffset ] = takeBracket(content, "[");
        range.setStart(start, startOffset);
        const [ end, endOffset ] = takeBracket(content, "]");
        range.setEnd(end, endOffset);
        return range;
    }

    function takeBracket(content: Element, bracket: string): [ Text, number ] {
        const texts = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) {
            const text = texts.currentNode as Text;
            const offset = text.data.indexOf(bracket);
            if (offset >= 0) {
                text.deleteData(offset, 1);
                return [ text, offset ];
            }
        }
        throw new Error(`No ${bracket} in ${content.innerHTML}`);
    }
});
