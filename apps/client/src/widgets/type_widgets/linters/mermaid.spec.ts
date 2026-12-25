import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { trimIndentation } from "@triliumnext/commons/src/lib/test-utils.js";
import mermaid from "mermaid";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getMermaidDiagnostics, validateMermaid } from "./mermaid.js";

describe("Mermaid linter", () => {
    const views: EditorView[] = [];

    afterEach(() => {
        vi.restoreAllMocks();
        for (const view of views.splice(0)) {
            view.destroy();
        }
    });

    /** The text that `validateMermaid()` marks in an editor of `doc`, with its position. */
    async function mark(doc: string) {
        const view = new EditorView({ state: EditorState.create({ doc }) });
        views.push(view);
        return (await validateMermaid(view)).map(({ from, to, severity }) =>
            ({ from, marked: doc.slice(from, to), severity }));
    }

    /** An error of Mermaid's grammar at the given lines, from 1, and columns, from 0. */
    function parseErrorAt(
        first_line: number, first_column: number, last_line: number, last_column: number
    ) {
        return Object.assign(new Error("Expecting something"), {
            hash: { loc: { first_line, first_column, last_line, last_column } }
        });
    }

    it("reports correctly bad diagram type", async () => {
        const input = trimIndentation`\
            stateDiagram-v23
            [*] -> Still
        `;

        const result = await getMermaidDiagnostics(input);
        expect(result).toMatchObject([{
            message: "Expecting 'SPACE', 'NL', 'SD', got 'ID'",
            fromLine: 1,
            fromColumn: 0,
            toLine: 1,
            toColumn: 1
        }]);
    });

    it("reports lexical errors by highlighting the whole line", async () => {
        const input = trimIndentation`\
            flowchart TDs
                A[Christmas] -->|Get money| B(Go shopping)
        `;

        const result = await getMermaidDiagnostics(input);
        expect(result).toMatchObject([{
            message: "Lexical error on line 1. Unrecognized text.",
            fromLine: 1,
            fromColumn: 0,
            toLine: 1,
            toColumn: "flowchart TDs".length
        }]);
    });

    it("reports correctly basic arrow missing in diagram", async () => {
        const input = trimIndentation`\
            xychart-beta horizontal
            title "Percentage usge"
            x-axis [data, sys, usr, var]
            y-axis 0--->100
            bar [20, 70, 0, 0]
        `;

        const result = await getMermaidDiagnostics(input);
        expect(result).toMatchObject([{
            message: "Expecting 'ARROW_DELIMITER', got 'MINUS'",
            fromLine: 4,
            fromColumn: 8,
            toLine: 4,
            toColumn: 9
        }]);
    });

    it("marks the error where it is, and nothing in a valid or empty source", async () => {
        const valid = "xychart-beta\nx-axis [a, b]\ny-axis 0 --> 100\nbar [20, 70]";
        expect(await mark(valid)).toEqual([]);
        expect(await mark(" \n ")).toEqual([]);

        const doc = valid.replace("0 -->", "0--->");
        expect(await mark(doc))
            .toEqual([ { from: doc.indexOf("--->"), marked: "-", severity: "error" } ]);
    });

    it("keeps the mark inside the text for a position past its end or turned around", async () => {
        const parse = vi.spyOn(mermaid, "parse");
        parse.mockRejectedValue(parseErrorAt(9, 0, 12, 40));
        expect(await mark("one\ntwo")).toMatchObject([ { from: 5, marked: "wo" } ]);
        parse.mockRejectedValue(parseErrorAt(0, 90, 1, 0));
        expect(await mark("one\ntwo")).toMatchObject([ { from: 1, marked: "ne" } ]);
    });

    it("marks nothing for an error without a position", async () => {
        const parse = vi.spyOn(mermaid, "parse");
        for (const error of [ "failed", null, new Error("no hash"),
            Object.assign(new Error("no line"), { hash: { text: "" } }) ]) {
            parse.mockRejectedValueOnce(error);
            expect(await getMermaidDiagnostics("flowchart TD")).toEqual([]);
        }
        expect(parse).toHaveBeenCalledTimes(4);
        // The same source is marked once its error has a line.
        parse.mockRejectedValueOnce(Object.assign(new Error("Lexical"), { hash: { line: 0 } }));
        expect(await getMermaidDiagnostics("flowchart TD"))
            .toMatchObject([ { fromLine: 1, toColumn: 12 } ]);
    });
});
