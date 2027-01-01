import { renderToHtml } from "@triliumnext/commons/src/lib/markdown_renderer";
import { expect, it } from "vitest";

import { countSourceSelection } from "./source_selection";

it("counts the source that is selected as the preview shows it in the whole text", () => {
    // The selection is between « and ».
    expectCounts({
        "one«» two": [ 0, 0, 0 ],
        "one« »two": [ 0, 1, 0 ],
        "one« two »three": [ 1, 5, 3 ],
        "one« two»": [ 1, 4, 3 ],
        "« one \n\ntwo »": [ 2, 6, 6 ],
        "«## A *title*\n\n- an **item**»": [ 4, 14, 12 ],
        "«See [[root/abc123]]» now": [ 4, 19, 16 ],
        "«    # a_b\n\ntwo»": [ 3, 8, 7 ],
        "«\n\n    # a_b»": [ 2, 5, 4 ]
    });
});

it("reads a selection that starts in a list, in code or in a table as a part of it", () => {
    const table = "| one | two |\n|---|:-:|\n| three | four |\n| five | six |\n";
    expectCounts({
        "- one\n«    - two\n        - six\n»": [ 2, 6, 6 ],
        "- one\n    - tw«o\n        - six\n    - ten»": [ 3, 7, 7 ],
        "- one\n«\n    - two»": [ 1, 3, 3 ],
        "1. on«e\n2. two\n3. six»": [ 3, 7, 7 ],
        "2. one\n\n   tw«o\n3. six\n4. ten»": [ 3, 7, 7 ],
        "> - on«e\n>     - two»": [ 2, 4, 4 ],
        "«```\n# a_b_c\n```»": [ 2, 7, 6 ],
        "```\n«# a_b_c»\n```": [ 2, 7, 6 ],
        "```\na« b_c »d\n```": [ 1, 5, 3 ],
        "```\na «b_c\n```\n\n- *end*»": [ 2, 6, 6 ],
        "- one\n\n    ```\n    # «a\n    # b\n    ```\n- two»": [ 4, 7, 6 ],
        "=== \"Tab\"\n\n    ~~~js\n    a «*b\n      c\n    ~~~\n\n    *end*»": [ 3, 8, 6 ],
        "> ```\n> a «*b\n> c\n> ```\n\n*end*»": [ 3, 6, 6 ],
        "```\na\n```\n\n- b« *c*»": [ 1, 2, 1 ],
        "a «```b``` *c*\n\nd»": [ 3, 4, 3 ],
        "- «one\n\n```\n    a\n```»": [ 2, 8, 4 ],
        [`«${table}»`]: [ 6, 22, 22 ],
        [table.replace("| three", "«| three") + "»"]: [ 4, 16, 16 ],
        [table.replace("four |\n", "four |«\n") + "»"]: [ 2, 7, 7 ],
        [table.replace("three | four", "th«ree | fo»ur")]: [ 2, 5, 5 ],
        [`- a\n\n${table.replace(/^/gm, "    ").replace("four", "fo«ur")}»`]: [ 3, 9, 9 ]
    });
});

it("leaves out the marks of formatting that the selection cuts through", () => {
    expectCounts({
        "**two «words**»": [ 1, 5, 5 ],
        "**two« words**»": [ 1, 6, 5 ],
        "«**two »words**": [ 1, 4, 3 ],
        "**«two» words**": [ 1, 3, 3 ],
        "*«*two» words**": [ 1, 3, 3 ],
        "**two wo«rds** and» more": [ 2, 7, 6 ],
        "**a _b«_ c**»": [ 1, 2, 1 ],
        "***on«e***»": [ 1, 1, 1 ],
        "*it«al* ~~st»rike~~": [ 2, 5, 4 ],
        "==hi«gh== x»": [ 2, 4, 3 ],
        "## **a «b** c»": [ 2, 3, 2 ],
        "«**»two**": [ 0, 0, 0 ],
        "a `b_«c_d` e»": [ 2, 5, 4 ],
        "`**a «b**` c»": [ 2, 5, 4 ],
        "a «`**b»**`": [ 1, 3, 3 ],
        "[lin«k](https://example.com/a)» x": [ 1, 1, 1 ],
        "«[lin»k](https://example.com/a)": [ 1, 3, 3 ],
        "[link](https://exa«mple.com/a) x»": [ 1, 2, 1 ],
        "[a](htt«ps»://example.com)": [ 0, 0, 0 ],
        "<https://exa«mple.com>»": [ 1, 8, 8 ]
    });
});

it("counts no part of what the preview shows in place of its source", () => {
    expectCounts({
        "See [[root/ab«c123]] now»": [ 1, 4, 3 ],
        "«See [[root/ab»c123]]": [ 1, 4, 3 ],
        "[[root/«abc»123]]": [ 0, 0, 0 ],
        "![al«t](a.png) x»": [ 1, 2, 1 ],
        "x $a_«b$ y»": [ 1, 2, 1 ]
    });
});

it("finds the formatting in all lines of a paragraph, and in no other text", () => {
    expectCounts({
        // The preview shows the source of a heading of the first level.
        "# **a «b** c»": [ 2, 5, 4 ],
        "**one\ntw«o** x»": [ 2, 3, 2 ],
        "> **one\n«> two** x»": [ 2, 5, 4 ],
        "«> **one\n>» two**": [ 1, 3, 3 ],
        "- **on«e\n  two** x»": [ 3, 7, 5 ],
        "**one\n- tw«o** x»": [ 2, 5, 4 ],
        "| a | b |\n|---|---|\n| **th«ree** | fo»ur |": [ 2, 5, 5 ],
        "```\na\n```\n**b «c**»": [ 1, 1, 1 ],
        "```\n**a «b**\n```»": [ 1, 3, 3 ]
    });
});

it("counts all of a text in its two parts, wherever it is cut", () => {
    const source = "A **b *c d* e** f\n\n> One [li *nk* s](https://example.com/a_b) and\n"
        + "> `co_de_ *x*` ~~go **ne**~~\n\n- ==hi _gh_== ***x*** y\n  **z\n  z** <b>w</b>";
    const count = (from: number, to: number) => countSourceSelection(
        source, { from, to }, renderPreview, () => "").charactersWithoutSpaces;
    const total = count(0, source.length);
    expect(total).toBe("Abcdef".length + "Onelinksand".length + "co_de_*x*gone".length
        + "highxyzzw".length);

    const wrongCuts = Array.from(source, (_, position) => position)
        .filter((position) => count(0, position) + count(position, source.length) !== total)
        .map((position) => `${source.slice(0, position)}|${source.slice(position)}`);
    expect(wrongCuts).toEqual([]);
});

/** Expects the counts of what is selected in each source: its words and characters. */
function expectCounts(cases: Record<string, [ number, number, number ]>) {
    const results = Object.keys(cases).map((marked) => {
        const source = marked.replace(/[«»]/g, "");
        const range = { from: marked.indexOf("«"), to: marked.indexOf("»") - 1 };
        const statistics = countSourceSelection(
            source, range, renderPreview, () => "The linked note");
        return [ marked, Object.values(statistics) ];
    });
    expect(Object.fromEntries(results)).toEqual(cases);
}

function renderPreview(source: string) {
    return renderToHtml(source, "", {
        sanitize: (html) => html,
        wikiLink: { formatHref: (id) => `#root/${id}` },
        demoteH1: false
    });
}
