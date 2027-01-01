import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { trimIndentation } from "@triliumnext/commons/src/lib/test-utils.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadMermaid } from "../../../services/mermaid";
import mermaidLinter, { getMermaidDiagnostics, validateMermaid } from "./mermaid.js";

/** The diagnostics of `text`, each with the source it marks in place of its offsets. */
async function lint(text: string) {
    return (await getMermaidDiagnostics(text))
        .map(({ severity, message, from, to }) =>
            ({ severity, message, marked: text.slice(from, to) }));
}

describe("Mermaid linter", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("marks the source of each error", async () => {
        expect(await lint(trimIndentation`\
            flowchart TDs
                A[Christmas] -->|Get money| B(Go shopping)
        `)).toEqual([
            {
                severity: "error",
                message: expect.stringContaining("Unknown direction `TDs`"),
                marked: "TDs"
            }
        ]);

        // The front matter counts in the position.
        expect(await lint(trimIndentation`\
            ---
            title: Usage
            ---
            xychart-beta horizontal
            x-axis [data, sys, usr, var]
            y-axis 0--->100
            bar [20, 70, 0, 0]
        `)).toEqual([
            { severity: "error", message: expect.stringContaining("Expected `-->`"), marked: "-" }
        ]);

        const errors = await lint("sequenceDiagram\n A->>B hi\n foo bar\n");
        expect(errors).toHaveLength(2);
    });

    it("reports nothing for a valid, empty or unknown diagram", async () => {
        expect(await lint("flowchart TD\n A --> B")).toEqual([]);
        expect(await lint("  \n")).toEqual([]);
        expect(await lint("not a diagram")).toEqual([]);
    });

    it("keeps positions inside the document and skips errors of other shapes", async () => {
        const mermaid = await loadMermaid();
        const parse = vi.spyOn(mermaid, "parse");
        parse.mockRejectedValueOnce({
            diagnostics: [
                { severity: "error", message: "Past the end", range: { start: 50, end: 60 } },
                { severity: "warning", message: "Ignored", range: { start: 0, end: 1 } }
            ]
        });
        expect(await getMermaidDiagnostics("pie"))
            .toEqual([ { severity: "error", message: "Past the end", from: 3, to: 3 } ]);

        for (const error of [ null, "text", new Error("No diagnostics") ]) {
            parse.mockRejectedValueOnce(error);
            expect(await getMermaidDiagnostics("pie")).toEqual([]);
        }
    });

    it("lints the document of an editor", async () => {
        const view = new EditorView({
            state: EditorState.create({ doc: "flowchart TDs", extensions: mermaidLinter() })
        });
        expect(await validateMermaid(view)).toMatchObject([ { from: 10, to: 13 } ]);
        view.destroy();
    });
});
