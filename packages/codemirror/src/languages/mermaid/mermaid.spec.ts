import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { toggleComment } from "@codemirror/commands";
import { foldable, LanguageSupport } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { fileTests } from "@lezer/generator/test";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import { firstPartyFacets } from "@mermaid-js/language-service";
import { LEZER_HIGHLIGHTERS } from "@mermaid-js/language-service-codemirror";
import { describe, expect, it, vi } from "vitest";

import { buildGrammar, listGrammars } from "../../../scripts/build_mermaid_grammars.mjs";
import { detectDiagramType, foldByIndent, mermaid, OWN_PARSERS } from "./index.js";
import { getHighlightCoverage, MIN_COVERAGE } from "./test/coverage.js";

const support = await mermaid();
const { parser: mermaidParser } = support.language;
const grammars = listGrammars();
const diagrams = grammars.map((grammarPath) => basename(dirname(grammarPath)));

describe("Mermaid grammars", () => {
    it("has a committed parser that matches each grammar", () => {
        for (const grammarPath of grammars) {
            for (const [ path, content ] of Object.entries(buildGrammar(grammarPath))) {
                // Run `pnpm --filter @triliumnext/codemirror build:mermaid-grammars` to regenerate.
                expect(readFileSync(path, "utf8"), path).toBe(content);
            }
        }
    });

    it("wires each grammar into the language", () => {
        expect([ "mermaid", ...Object.keys(OWN_PARSERS) ].sort()).toEqual(diagrams.sort());
    });
});

describe.each(Object.keys(OWN_PARSERS))("own grammar of %s", (type) => {
    const sample = [ ...fileTests(readFixtures(type), `${type}.txt`) ][0].text;
    const facet = firstPartyFacets.find((candidate) => candidate.type === type);

    it("is for a type of Mermaid, whose sample it highlights", () => {
        expect(facet, "Mermaid has no such type: remove or rename the grammar").toBeDefined();
        expect(detectDiagramType(sample)).toBe(type);
        expect(getHighlightCoverage(mermaidParser, sample)).toBeGreaterThan(MIN_COVERAGE);
    });

    it("is for a type that Mermaid does not highlight itself", async () => {
        const advice = "Mermaid highlights this type now: merge what its parser lacks, then remove"
            + " the grammar from `parsers/` and `OWN_PARSERS`";
        expect(Object.keys(LEZER_HIGHLIGHTERS), advice).not.toContain(type);

        // Mermaid can also extend the parser of a related type, as `railroad` covers four types.
        const related = facet && LEZER_HIGHLIGHTERS[facet.id];
        const coverage = related ? getHighlightCoverage(await related(), sample) : 0;
        expect(coverage, advice).toBeLessThan(MIN_COVERAGE);
    });
});

describe.each(diagrams)("%s grammar", (diagram) => {
    const parser = OWN_PARSERS[diagram] ?? mermaidParser;
    for (const { name, run } of fileTests(readFixtures(diagram), `${diagram}.txt`)) {
        it(name, () => run(parser));
    }
});

describe("mermaid", () => {
    it("detects the type of a diagram as Mermaid does, and leaves other text plain", () => {
        expect(support).toBeInstanceOf(LanguageSupport);
        expect(detectDiagramType("swimlane-beta\n  A")).toBe("swimlane");
        expect(detectDiagramType("ISHIKAWA-BETA\n  A")).toBe("ishikawa");
        expect(detectDiagramType("not a diagram")).toBeUndefined();
        expect(styles("not a diagram")).toEqual([]);
    });

    it("loads the language once, and again after a failed load", async () => {
        expect((await mermaid()).language).toBe(support.language);

        vi.resetModules();
        const load = vi.spyOn(LEZER_HIGHLIGHTERS, "pie").mockRejectedValueOnce(new Error("gone"));
        vi.doMock("@mermaid-js/language-service-codemirror", () => ({ LEZER_HIGHLIGHTERS }));
        const { mermaid: freshMermaid } = await import("./index.js");
        await expect(freshMermaid()).rejects.toThrow("gone");
        expect((await freshMermaid()).language.name).toBe("mermaid");
        expect(load).toHaveBeenCalledTimes(2);
        vi.doUnmock("@mermaid-js/language-service-codemirror");
    });

    it("leaves a type that has no parser plain", async () => {
        vi.resetModules();
        const highlighters = Object.fromEntries(Object.entries(LEZER_HIGHLIGHTERS)
            .filter(([ id ]) => id !== "kanban"));
        vi.doMock("@mermaid-js/language-service-codemirror", () => ({
            LEZER_HIGHLIGHTERS: highlighters
        }));
        const { mermaid: freshMermaid } = await import("./index.js");
        const { parser } = (await freshMermaid()).language;
        vi.doUnmock("@mermaid-js/language-service-codemirror");

        expect(parser.parse("kanban\n  Todo").toString()).toBe("MermaidDiagram(Diagram)");
        expect(getHighlightCoverage(parser, "pie\n  \"Dogs\" : 386")).toBeGreaterThan(MIN_COVERAGE);
    });

    it("highlights the front matter as YAML, and the diagram after it", () => {
        const doc = "---\ntitle: x\n---\n%%{init: {}}%%\n%% note\n\nflowchart LR\n  A --> B";
        for (const text of [ doc, doc.replaceAll("\n", "\r\n") ]) {
            const highlighted = styles(text).map((style) => style.trim());
            expect(highlighted).toContain("title tok-propertyName tok-definition");
            expect(highlighted).toContain("%%{init: {}}%% tok-meta");
            expect(highlighted.some((style) => /^%% note\s* tok-comment$/.test(style))).toBe(true);
            expect(highlighted).toContain("flowchart tok-keyword");
            expect(highlighted).toContain("A tok-variableName");
        }
    });

    it("highlights accessibility lines in Mermaid's parsers and in ours", () => {
        const lines = "  accTitle: My title\n  accDescr {\n    My description\n  }\n";
        for (const header of [ "flowchart LR", "c4-beta", "zenuml", "yaml" ]) {
            const highlighted = styles(`${header}\n${lines}`).map((style) => style.trim());
            const textOf = (style: string) => highlighted
                .filter((entry) => entry.endsWith(style)).join(" ");
            expect(textOf("tok-keyword"), header).toMatch(/accTitle.*accDescr/s);
            expect(textOf("tok-string"), header).toMatch(/My title.*My description/s);
        }
    });

    it("toggles # comments in YAML and %% comments in a diagram", () => {
        const doc = "---\ntitle: x\n---\nflowchart\n    A --> B";
        expect(toggleCommentAt(doc, 2)).toBe(doc.replace("title", "# title"));
        expect(toggleCommentAt(doc, 5)).toBe(doc.replace("A -->", "%% A -->"));
        expect(toggleCommentAt("c4-beta\nperson a \"A\"", 2)).toBe("c4-beta\n%% person a \"A\"");
        expect(toggleCommentAt("yaml\na: 1", 2)).toBe("yaml\n# a: 1");
    });

    it("highlights the document of a YAML diagram after its statements", () => {
        expect(styles("yaml\nstyle a fill:red\n# comment\na: 1")).toEqual([
            "yaml tok-keyword", "style tok-keyword", "a tok-variableName", "fill:red tok-string",
            "# comment tok-comment", "a tok-propertyName tok-definition", ": tok-punctuation",
            "1 tok-number"
        ]);
    });
});

describe("foldByIndent", () => {
    function foldAt(doc: string, lineNumber: number) {
        const state = EditorState.create({ doc, extensions: [ foldByIndent() ] });
        const line = state.doc.line(lineNumber);
        const range = foldable(state, line.from, line.to);
        return range && state.sliceDoc(range.from, range.to);
    }

    it("folds the more deeply indented lines that follow, across blank lines", () => {
        const doc = "mindmap\n  root\n    a\n\n    b\n  next\n";
        expect(foldAt(doc, 2)).toBe("\n    a\n\n    b");
        expect(foldAt(doc, 1)).toBe("\n  root\n    a\n\n    b\n  next");
    });

    it("counts a tab as four spaces", () => {
        expect(foldAt("root\n\tchild\n    sibling\n", 2)).toBeNull();
        expect(foldAt("root\n\tchild\n      grandchild\n", 2)).toBe("\n      grandchild");
    });

    it("does not fold a blank line or a line with nothing nested under it", () => {
        expect(foldAt("a\n\n  b\n", 2)).toBeNull();
        expect(foldAt("a\nb\n", 1)).toBeNull();
        expect(foldAt("a", 1)).toBeNull();
    });
});

function readFixtures(diagram: string) {
    return readFileSync(join(import.meta.dirname, "test", `${diagram}.txt`), "utf8");
}

/** The text of `doc` after the comment command runs on a line, counted from 1. */
function toggleCommentAt(doc: string, lineNumber: number) {
    const state = EditorState.create({ doc, extensions: [ support ] });
    const view = new EditorView({ state });
    view.dispatch({ selection: { anchor: state.doc.line(lineNumber).from } });
    toggleComment(view);
    const text = view.state.doc.toString();
    view.destroy();
    return text;
}

/** Each highlighted range of `doc` as its text and classes, in document order. */
function styles(doc: string) {
    const result: string[] = [];
    highlightTree(mermaidParser.parse(doc), classHighlighter, (from, to, style) => {
        result.push(`${doc.slice(from, to)} ${style}`);
    });
    return result;
}
