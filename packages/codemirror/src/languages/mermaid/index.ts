// The Mermaid language. Mermaid generates the parsers of most diagram types from its own grammars;
// the grammars in `parsers/` cover the types it has no parser for, and the text before a diagram.
// Based on https://github.com/Edge-Tools/codemirror-lang-mermaid (itself a fork of
// https://github.com/inspirnathan/codemirror-lang-mermaid), MIT, see LICENSE.
// After editing a `.grammar` file, regenerate its parser with
// `pnpm --filter @triliumnext/codemirror build:mermaid-grammars`.
import { yamlLanguage } from "@codemirror/lang-yaml";
import { languageDataProp, LanguageSupport, LRLanguage } from "@codemirror/language";
import { parseMixed } from "@lezer/common";
import type { LRParser } from "@lezer/lr";
import { firstPartyFacets } from "@mermaid-js/language-service";
import { LEZER_HIGHLIGHTERS } from "@mermaid-js/language-service-codemirror";

import { parser as c4BetaParser } from "./parsers/c4beta/parser.js";
import { parser as mermaidParser } from "./parsers/mermaid/parser.js";
import { parser as yamlDiagramParser } from "./parsers/yaml/parser.js";
import { parser as zenumlParser } from "./parsers/zenuml/parser.js";

export { foldByIndent } from "./extensions/index.js";

/**
 * The parsers of the diagram types that Mermaid has no parser for, by Mermaid's ID of the type. A
 * type that Mermaid highlights must not be here: `mermaid.spec.ts` fails once it does.
 */
export const OWN_PARSERS: Record<string, LRParser> = {
    c4beta: c4BetaParser,
    yaml: yamlDiagramParser,
    zenuml: zenumlParser
};

let language: Promise<LRLanguage> | undefined;

/** Loads the Mermaid language with the parsers of every diagram type. */
export async function mermaid() {
    // A failed load is not kept, so the next call tries again.
    language ??= loadLanguage().catch((error) => {
        language = undefined;
        throw error;
    });
    return new LanguageSupport(await language);
}

/** Mermaid's ID of the type of the diagram `text`, as `mermaid.detectType()` returns it. */
export function detectDiagramType(text: string) {
    return firstPartyFacets.find(({ detector }) => detector(text))?.type;
}

/**
 * Loads every parser before the language is used, as a code preview renders once and is cached,
 * so it would stay plain if its parser came later.
 */
async function loadLanguage() {
    const mermaidParsers = new Map(await Promise.all(Object.entries(LEZER_HIGHLIGHTERS)
        .map(async ([ id, load ]) => [ id, await load() ] as const)));

    const parsers = new Map<string, LRParser>();
    const mermaidLanguage = LRLanguage.define({
        name: "mermaid",
        parser: mermaidParser.configure({
            wrap: parseMixed((node, input) => {
                if (node.name === "FrontMatterContent") return { parser: yamlLanguage.parser };
                if (node.name !== "Diagram") return null;
                const type = detectDiagramType(input.read(node.from, node.to));
                const parser = type && parsers.get(type);
                return parser ? { parser } : null;
            })
        }),
        languageData: {
            commentTokens: { line: "%%" }
        }
    });

    for (const { type, id } of firstPartyFacets) {
        const parser = OWN_PARSERS[type] ?? mermaidParsers.get(id);
        if (!parser) continue;
        parsers.set(type, parser.configure({
            // CodeMirror reads language data from the innermost top node at a position, which is
            // the diagram's own, so each parser carries the data of `mermaidLanguage` too.
            props: [
                languageDataProp.add((node) => node.isTop ? mermaidLanguage.data : undefined)
            ],
            wrap: parseMixed(({ name }) =>
                name === "YamlBody" ? { parser: yamlLanguage.parser } : null)
        }));
    }
    return mermaidLanguage;
}
