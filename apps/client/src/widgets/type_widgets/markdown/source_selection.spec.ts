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
