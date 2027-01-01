import {
    detectDiagramType, mermaid as loadLanguage
} from "@triliumnext/codemirror/src/languages/mermaid/index.js";
import {
    getHighlightCoverage, MIN_COVERAGE
} from "@triliumnext/codemirror/src/languages/mermaid/test/coverage.js";
import mermaid from "@mermaid-js/mermaid-max";
import { describe, expect, it } from "vitest";

import SAMPLE_DIAGRAMS from "./sample_diagrams";

/**
 * Detector ids that need no highlighting: Mermaid's internal ones, and `info`, which only prints
 * Mermaid's version.
 */
const NOT_HIGHLIGHTED = new Set([ "error", "---", "info" ]);

const FRONT_MATTER = /^---\n.*?\n---\n/s;

/** Code for the types `SAMPLE_DIAGRAMS` has no sample of. */
const UNSAMPLED_CODE = [
    "flowchart-elk TD\n  A --> B",
    "railroad-ebnf-beta\n  a = \"x\";",
    "railroad-abnf-beta\n  a = \"x\";",
    "railroad-peg-beta\n  a <- \"x\";"
];

describe("Mermaid highlighting", () => {
    it("highlights every diagram type Mermaid registers", async () => {
        const { language } = await loadLanguage();
        // `mermaid.parse()` registers the built-in diagrams on first use.
        await mermaid.parse("info");

        const highlighted = new Set<string>();
        const samples = SAMPLE_DIAGRAMS.map(({ content }) => content);
        for (const code of [ ...samples, ...UNSAMPLED_CODE ]) {
            const type = mermaid.detectType(code);
            // A mismatch means that the packages of Mermaid are not at the same version.
            expect(detectDiagramType(code.replace(FRONT_MATTER, ""))).toBe(type);
            expect(getHighlightCoverage(language.parser, code), `${type} is not highlighted`)
                .toBeGreaterThan(MIN_COVERAGE);
            highlighted.add(type);
        }

        const missing = mermaid.getRegisteredDiagramsMetadata()
            .map(({ id }) => id)
            .filter((id) => !NOT_HIGHLIGHTED.has(id) && !highlighted.has(id));
        expect(missing, "types without code that proves their highlighting").toEqual([]);
    });
});
