---
name: developing-mermaid-highlighting
description: Use when changing how Mermaid diagram source is highlighted in Trilium's code editor — the parsers Mermaid generates (`@mermaid-js/language-service-codemirror`), our Lezer grammars for the types it does not cover (`packages/codemirror/src/languages/mermaid/`, `OWN_PARSERS`), the grammar for the text before a diagram, `scripts/build_mermaid_grammars.mts`, or the `text/vnd.mermaid` entry and the Markdown code-block wiring (`buildMarkdown()`) in `syntax_highlighting.ts`. Also use when a Mermaid upgrade fails `mermaid_highlighting.spec.ts` (a type without highlighting) or the "own grammar of …" tests (Mermaid now highlights a type we have a grammar for). Covers regenerating the committed parsers, adding and removing a grammar, the Lezer traps already hit, and how to prove a grammar change. Includes tree.mts, fixtures.mts and compare.mts — don't write new parse-tree probes.
---

# Developing Mermaid syntax highlighting

A Mermaid note is highlighted by a Lezer language in `packages/codemirror/src/languages/mermaid/`,
loaded by `syntax_highlighting.ts` for the `text/vnd.mermaid` and `text/mermaid` MIME types. In
Markdown, `buildMarkdown()` there mounts it on ` ```mermaid ` code blocks through a
`LanguageDescription` listed ahead of `@codemirror/language-data`'s languages, which have no
Mermaid; `foldByIndent()` stays off there, since it folds by indentation across the whole document.

**Most diagrams are highlighted by Mermaid's own parsers**, which Mermaid generates from its
grammars and publishes as `LEZER_HIGHLIGHTERS` in `@mermaid-js/language-service-codemirror`. We do
not maintain them. `parsers/` holds grammars only for the types that Mermaid has no parser for
(C4 Beta, YAML and ZenUML in Mermaid 13.0.0), and for the text before a diagram.

## Layout

```
languages/mermaid/
  index.ts              mermaid(), OWN_PARSERS, detectDiagramType(); re-exports foldByIndent()
  extensions/index.ts   foldByIndent() — folds a line with the deeper-indented lines after it
  tags/index.ts         highlight tags of our grammars, one set per diagram
  parsers/mermaid/      the text before a diagram: front matter, directives and comments
  parsers/<type>/       <type>.grammar, tokens.ts (external tokenizers), highlight.ts (styleTags),
                        parser.ts + parser.terms.ts (GENERATED); <type> is Mermaid's ID of the type
  parsers/line_text.ts  lineText() and blockText(): the text after a keyword (titles, accDescr)
  test/<type>.txt       Lezer fixtures, one file per parsers/ directory, same name
  test/coverage.ts      getHighlightCoverage(): the share of a diagram's text that gets a style
  mermaid.spec.ts       runs the fixtures, checks the generated parsers and the guard below
  LICENSE               MIT notices of codemirror-lang-mermaid and Mermaid — keep them
```

How a document parses: `mermaid.grammar` takes the front matter (only when a closing `---` line
follows, as in Mermaid), the directives and comments, then one `Diagram` node for the rest.
`parseMixed()` in `index.ts` mounts YAML on the front matter. For the `Diagram` node it asks the
detectors of Mermaid (`firstPartyFacets` in `@mermaid-js/language-service`) for the type, and mounts
`OWN_PARSERS[type]`, or else the parser of Mermaid. Text of no known type stays plain.

- **`mermaid()` is async and loads every parser first.** `code_note_preview.ts` renders a preview
  once and caches it, so a parser that came later would leave it plain.
- **Do not use the package's ready-made `mermaidLanguageDefinition`.** It reads the document from
  its start, so it cannot be nested in a Markdown code block.
- Each facet has a `type` (the ID that `mermaid.detectType()` returns) and an `id` (the parser it
  uses). Several types can share a parser: `swimlane` uses `flowchart`, and `yaml` names `json`,
  which leaves nearly all of a YAML diagram plain. So a parser for the `id` does not prove that the
  type is highlighted; the tests measure the coverage.

## The two guards

| Test | Fails when | What to do |
|---|---|---|
| `mermaid_highlighting.spec.ts` in `apps/client`, next to `sample_diagrams.ts` | a type that Mermaid registers has no sample code, is detected as another type, or gets styles on less than `MIN_COVERAGE` of its text | Check that all `@mermaid-js` packages have the same version. Add code for the type to `sample_diagrams.ts` or `UNSAMPLED_CODE`. If Mermaid has no parser for it, add a grammar (below) |
| "own grammar of …" in `mermaid.spec.ts` | Mermaid has a parser for a type in `OWN_PARSERS`, or the parser of a related type now styles our sample | Merge (below) |

**To merge**: compare both parsers on the fixtures of the type. Delete `parsers/<type>/`,
`test/<type>.txt`, its tags and its entry in `OWN_PARSERS`. If Mermaid's parser leaves out something
important, report it to Mermaid rather than keep two parsers for a type.

## Rules

- **Never edit `parser.ts` or `parser.terms.ts`.** After any `.grammar` change, regenerate:
  `pnpm --filter @triliumnext/codemirror build:mermaid-grammars`. The spec fails while a committed
  parser differs from what its grammar generates. The parsers are committed because the client
  consumes `packages/codemirror` as source, and no Vite/Vitest config compiles `.grammar` files.
- **Relative imports end in `.js`** (`nodenext`), in TypeScript and in a grammar's
  `@external … from "./tokens.js"` alike.
- **Run the narrow suite**: `pnpm --filter @triliumnext/codemirror test src/languages/mermaid`
  (add `syntax_highlighting` when touching the wiring). Then `pnpm typecheck` once.
- **The package gates on 100% coverage** in CI (`pnpm run --filter=codemirror test --coverage`),
  and vendored code counts. Measure just this folder:
  ```bash
  cd packages/codemirror && pnpm exec vitest run src/languages/mermaid \
    --coverage --coverage.include='src/languages/mermaid/**/*.ts' --coverage.reporter=json-summary
  ```
  then read `test-output/vitest/coverage/coverage-summary.json`. The text table hides rows that are
  at 100%, so read totals rather than inferring them from missing output. Generated parsers are
  excluded from coverage (`vite.config.ts`) and from the formatter (`eslint.format.config.mjs`).
- **Format check** only the folder:
  `pnpm exec eslint -c eslint.format.config.mjs packages/codemirror/src/languages/mermaid`.

## Adding a grammar

Only for a type that fails the first guard because Mermaid has no parser for it.

**Write it from Mermaid's own grammar, not from its user docs.** Mermaid 13 publishes one EBNF
grammar and token table per diagram, in `v13/docs/syntax/<diagram>.md` of mermaid-js/mermaid.
ZenUML is the exception: its lexer is in `@zenuml/core`. The grammar can still differ from what
Mermaid accepts, so check each construct with the probe below.

1. **`parsers/<type>/<type>.grammar`**, where `<type>` is Mermaid's ID of the type. Its `@top` node
   is named `<Something>Diagram`. It starts at the diagram's header line and handles `%%` comments
   and the accessibility lines (`accTitle:`, `accDescr:`, `accDescr { … }`) itself.
2. **`highlight.ts`** maps node names to tags with `styleTags`, using `@external propSource … from
   "./highlight.js"` in the grammar. **`tokens.ts`** only if the grammar needs external tokenizers.
   A literal (`"(("`) is a node, and so can be styled, only when the grammar's `@tokens` block
   declares it; otherwise it stays anonymous and unstyled.
3. **Tags** go in `tags/index.ts`. Give each one a standard parent
   (`Tag.define(t.keyword)`): themes style standard tags only, so a parentless tag renders unstyled.
4. **Wire it** into `OWN_PARSERS` in `index.ts`. The spec fails if a directory is missing there.
5. **Fixtures**: `test/<type>.txt`. The first one is Trilium's own sample for the type
   (`sample_diagrams.ts`), because the guard measures it; then one per construct.
6. **Credit the source** in `LICENSE`. Regenerate, run both specs, measure coverage.

## Lezer traps already hit

- **`@precedence` beats length.** A higher-precedence token wins even where a lower one would match
  more.
- **External tokenizers run before the grammar's skip.** One that reads text must decline at
  whitespace, or its token starts with the spaces after the keyword. `lineText()` declines, lets
  the skip run, then looks back for a newline so a `title` on its own line takes no text.
- **External tokenizers run in declaration order; the first that accepts wins.** In `yaml.grammar`,
  `accText` must come before `statementStart`, which takes any text as the document.
- **An external tokenizer runs only in parse states that accept one of its tokens**, and
  `stack.canShift(term)` says which. For context (am I at the start, inside front matter?) ask the
  stack, not `input.pos`: `frontMatter` has a separate `frontMatterStart` token, valid only at the
  start of the document, and both its `---` tokens keep one node name with `[@name=DashLine]`.
  The same rule makes branches dead: a literal in `@tokens` (such as `}`) is claimed before a
  later external tokenizer runs. Coverage finds these; delete them instead of writing fixtures.
- **`styleTags` selectors treat `/` as a path separator**: quote it (`'"/"'`). `Tag.define()`
  cannot take a modified tag such as `t.definition(…)`; apply the modifier in `styleTags` instead.
- **Line endings.** CodeMirror normalizes `\r\n` and `\r` to `\n` before parsing, but the grammars
  still meet CRLF in specs and anywhere else they run. Git normalizes CRLF in `.txt` fixtures, so a
  CRLF case belongs in `mermaid.spec.ts`.
- **Language data lives on top nodes.** `state.languageDataAt()` reads it from the innermost top
  node at a position, which inside a diagram is that diagram's own top node, not `MermaidDiagram`.
  `languageData` on `mermaidLanguage` alone reaches only the preamble, so `index.ts` configures every
  diagram parser, Mermaid's too, with `languageDataProp` pointing at `mermaidLanguage.data` (that is
  how `%%` comment toggling, `commentTokens`, reaches the diagram body). The YAML parser keeps its
  own data, which is why Ctrl+/ comments front matter with `#`.
- **Error recovery is behaviour too.** A fixture whose tree has `⚠` pins how the grammar recovers.
  That is fine for input Mermaid rejects; for input Mermaid accepts it records a limitation, and the
  fixture name must say so.

## Proving a change

**Fixtures first.** Write or correct the fixture, run it red against the current grammar, then fix.
`fixtures.mts` generates fixture blocks from the current parser — that is for recording behaviour
you have already judged correct, never for deciding what correct is.

**Real Mermaid is the referee** on what syntax is valid. Before pinning a tree for an odd input, ask
Mermaid, from a throwaway client spec (delete it afterwards):

```ts
// apps/client/src/zz_probe.spec.ts
import mermaid from "@mermaid-js/mermaid-max";
import { it } from "vitest";
it("probe", async () => {
    for (const code of [ "c4-beta\n  person a \"A\"", "zenuml\n  A->B: hi" ]) {
        try { await mermaid.parse(code); console.log("OK ", code); }
        catch (e) { console.log("ERR", code, (e as Error).message.split("\n")[0]); }
    }
});
```

run with `cd apps/client && pnpm exec vitest run src/zz_probe.spec.ts`.

**A refactor that claims "no behaviour change" needs proof, not reasoning.** Record the trees,
change the code, check:

```bash
K=.claude/skills/developing-mermaid-highlighting
npx tsx $K/compare.mts record zenuml /tmp/before.json
# … change, regenerate if a grammar changed …
npx tsx $K/compare.mts check zenuml /tmp/before.json
```

The corpus recombines the lines of the diagram's fixtures (2000 documents, LF and CRLF) and
compares every node with its range. Then **break the changed line on purpose once** and confirm
`check` reports differences — a corpus that never reaches the code passes everything.

**Before deleting a branch as unreachable**, log what reaches it across the corpus, not across a
few documents you wrote. If the corpus reaches it, it needs a fixture; if neither the corpus nor
any document Mermaid accepts reaches it, remove it, and say how you know in the commit.

## Tools

| | does |
|---|---|
| `tree.mts <diagram> '<input>' [--spans]` | prints the parse tree; `--spans` adds each node's range and text. `mermaid` parses with the top-level language |
| `fixtures.mts <cases.json> [--append]` | `[diagram, name, input][]` → fixture blocks from the current parser; `--append` writes them to `test/<diagram>.txt` |
| `compare.mts record\|check <diagram> <file>` | before/after tree comparison over a generated corpus |

All run with `npx tsx .claude/skills/developing-mermaid-highlighting/<script>` from the repository
root; `\n`, `\r` and `\t` in an input are unescaped.

## Known limitations

- The parsers of Mermaid style most header lines and names as plain keywords and variables, show the
  node properties `@{ … }` as one `meta` block, and give the levels of a mind map one color.
- No directive's JSON is highlighted: Mermaid accepts single quotes there, so a JSON parser would
  flag valid input.
- In a `yaml` diagram, an `accTitle:` or `accDescr:` key at the start of the document highlights as
  an accessibility line; Mermaid reads it as YAML.
