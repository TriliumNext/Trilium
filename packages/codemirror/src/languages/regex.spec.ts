import { matchBrackets, StreamLanguage } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { type Highlighter, highlightTree, tags } from "@lezer/highlight";
import { describe, expect, it } from "vitest";

import { regex } from "./regex.js";

const language = StreamLanguage.define(regex);

describe("regex", () => {
    it("reads assertions", () => {
        expectTokens([
            [ "^A", "assertion:^" ],
            [ "a^b$c", "assertion:^ | assertion:$" ],
            [ "\\Aa\\Zb\\z", "assertion:\\A | assertion:\\Z | assertion:\\z" ],
            [ "\\bm\\B", "assertion:\\b | assertion:\\B" ],
            [ "Jack(?=Sprat)", "assertion:(?= | assertion:)" ],
            [ "a(?!b)", "assertion:(?! | assertion:)" ],
            [ "(?<=Jack|Tom)S", "assertion:(?<= | group:| | assertion:)" ],
            [ "(?<!-)3", "assertion:(?<! | assertion:)" ],
            [ "(?=a(b)c)d", "assertion:(?= | group:( | group:) | assertion:)" ]
        ]);
    });

    it("reads character classes", () => {
        expectTokens([
            [ "a[xyz]b", "class:[xyz]" ],
            [ "[^a-c]d", "class:[^a-c]" ],
            [ "a.y", "class:." ],
            [ "\\d\\D\\w\\W\\s\\Sa", "class:\\d\\D\\w\\W\\s\\S" ],
            [ "\\p{L}\\P{Script=Greek_1}a", "class:\\p{L}\\P{Script=Greek_1}" ],
            [ "[\\b\\]]a", "class:[\\b\\]]" ],
            [ "[^\\\\]]", "class:[^\\\\]" ],
            [ "[]a[^]b", "class:[] | class:[^]" ],
            [ "[(?=a|b)*.$/]c", "class:[(?=a|b)*.$/]" ],
            [ "a[bc", "class:[bc" ],
            [ "[a\\", "class:[a\\" ]
        ]);
    });

    it("reads escaped characters", () => {
        expectTokens([
            [ "\\t\\r\\n\\v\\f\\0a", "escape:\\t\\r\\n\\v\\f\\0" ],
            [ "\\cM\\cja", "escape:\\cM\\cj" ],
            [ "\\x7Ea\\xe9a", "escape:\\x7E | escape:\\xe9" ],
            [ "\\u00E9a\\u00e9a", "escape:\\u00E9 | escape:\\u00e9" ],
            [ "\\u{1F60E}a\\u{1f60e}a", "escape:\\u{1F60E} | escape:\\u{1f60e}" ],
            [ "a\\*b\\/\\\\c", "escape:\\* | escape:\\/\\\\" ],
            [ "\\x4 \\u12 \\u{} \\c1", "escape:\\x | escape:\\u | escape:\\u | escape:\\c" ],
            [ "\\p{L \\P{} \\k<a \\k<>", "escape:\\p | escape:\\P | escape:\\k | escape:\\k" ],
            [ "\\\u{1F600}a", "escape:\\\u{1F600}" ],
            [ "a\\", "escape:\\" ]
        ]);
    });

    it("reads groups and alternatives", () => {
        expectTokens([
            [ "(foo)", "group:( | group:)" ],
            [ "(?<area>a)", "group:(?<area> | group:)" ],
            [ "(?<$\u{e9}_1>a>b)", "group:(?<$\u{e9}_1> | group:)" ],
            [ "(?:a)", "group:(?: | group:)" ],
            [ "(?i:a)", "group:(?i: | group:)" ],
            [ "(?ms-i:a)", "group:(?ms-i: | group:)" ],
            [ "green|red", "group:|" ],
            [ "((a)b)", "group:(( | group:) | group:)" ],
            [ "a)b", "group:)" ],
            // Syntax of other languages, and names that are not valid.
            [ "(?P<year>a)(?>b)", "group:(? | group:)(? | group:)" ],
            [ "(?<>a)", "group:(? | group:)" ],
            [ "(?<a(b>c)", "group:(? | group:( | group:)" ],
            [ "(?<a|b>c)", "group:(? | group:| | group:)" ],
            [ "(?<\\d+>c)", "group:(? | class:\\d | quantifier:+ | group:)" ]
        ]);
    });

    it("reads backreferences", () => {
        expectTokens([
            [ "(,)a\\1b", "group:( | group:) | backreference:\\1" ],
            [ "\\5a\\90a", "backreference:\\5 | backreference:\\90" ],
            [ "(?<x>.)\\k<x>a>b", "group:(?<x> | class:. | group:) | backreference:\\k<x>" ],
            [ "\\k<$\u{e9}_1>a", "backreference:\\k<$\u{e9}_1>" ],
            // Names that are not valid.
            [ "\\k<a(b>c)", "escape:\\k | group:( | group:)" ],
            [ "\\k<a|b>c", "escape:\\k | group:|" ],
            [ "\\k<\\d+>c", "escape:\\k | class:\\d | quantifier:+" ]
        ]);
    });

    it("reads quantifiers", () => {
        expectTokens([
            [ "a*b+c?d", "quantifier:* | quantifier:+ | quantifier:?" ],
            [ "a{2}b{2,}c{10,30}d", "quantifier:{2} | quantifier:{2,} | quantifier:{10,30}" ],
            [ "a*?b+?c??d", "quantifier:*? | quantifier:+? | quantifier:??" ],
            [ "a{2}?b{2,}?c{1,3}?d", "quantifier:{2}? | quantifier:{2,}? | quantifier:{1,3}?" ],
            [ "a{b}{,3}{1,b}{}", "" ],
            [ "{(a)}", "group:( | group:)" ]
        ]);
    });

    it("reads the other characters as text", () => {
        const rows: [ text: string, tokens: string ][] = [
            [ "ab c{,3}<\u{1F600}>]", "text:ab c{,3}<\u{1F600}>]" ],
            [ "/a b.c/g", "literal:/ | text:a b | class:. | text:c | literal:/g" ],
            [ "/api/v1", "text:/api/v1" ]
        ];
        for (const [ text, tokens ] of rows) expect(getTokens(text, true), text).toBe(tokens);
    });

    it("reads the slashes and the flags of a literal", () => {
        expectTokens([
            [ "/ab+c/", "literal:/ | quantifier:+ | literal:/" ],
            [ "/a/dgimsuvy", "literal:/ | literal:/dgimsuvy" ],
            [ "/a[/]b\\/c/g", "literal:/ | class:[/] | escape:\\/ | literal:/g" ],
            [ "/a/b/g", "literal:/ | literal:/g" ],
            [ "\t/a/g ", "literal:\t/ | literal:/g" ],
            [ "/a\\//g", "literal:/ | escape:\\/ | literal:/g" ],
            [ "/a\\\\/g", "literal:/ | escape:\\\\ | literal:/g" ],
            [ "/\\\\/", "literal:/ | escape:\\\\ | literal:/" ],
            // The last slash is escaped or in a class, so nothing closes the literal.
            [ "/a\\/", "escape:\\/" ],
            [ "/a\\\\\\/g", "escape:\\\\\\/" ],
            [ "/[a/g", "class:[a/g" ],
            [ "/[a]b[c/g", "class:[a] | class:[c/g" ],
            [ "/[/\\]/g", "class:[/\\]/g" ],
            [ "/\\[/g", "literal:/ | escape:\\[ | literal:/g" ],
            [ "/[\\]]/g", "literal:/ | class:[\\]] | literal:/g" ],
            // Patterns with slashes of their own.
            [ "/api/v1", "" ],
            [ "https?://a/", "quantifier:?" ],
            [ "//a/", "" ]
        ]);
    });

    it("colors both slashes of a literal, or none in a line that is too long", () => {
        const getSlashes = (length: number) => getTokens(`/${" ".repeat(length - 2)}/`);
        expect(getSlashes(10_000)).toBe("literal:/ | literal:/");
        for (const length of [ 10_001, 20_000 ]) expect(getSlashes(length)).toBe("");
    });

    it("ends a class and a literal with their line, but not an open parenthesis", () => {
        expectTokens([
            [ "[a\nb]", "class:[a" ],
            [ "(?=a\n)b)", "assertion:(?= | assertion:) | group:)" ],
            [ "/a/g\nb/g", "literal:/ | literal:/g" ],
            // CodeMirror does not end a line at a line separator.
            [ "a\u{2028}[b\u{2028}c]", "class:[b\u{2028}c]" ]
        ]);
    });

    it("gives the parentheses of a pair the same token, which bracket matching needs", () => {
        const pairs: [ text: string, from: number, to: number ][] = [
            [ "a(?=b(c)d)e", 1, 9 ],
            [ "a(?=b(c)d)e", 5, 7 ],
            [ "(?<!a(?!b))c", 0, 10 ],
            [ "(a\\)[)])", 0, 7 ],
            [ "(?:\n(?=a\n)\n)", 0, 11 ],
            [ "(?:\n(?=a\n)\n)", 4, 9 ]
        ];
        for (const [ doc, from, to ] of pairs) {
            const state = EditorState.create({ doc, extensions: language });
            expect(matchBrackets(state, from, 1), doc)
                .toMatchObject({ matched: true, end: { from: to } });
        }
    });

    it("remembers the last 100 open parentheses", () => {
        const nest = (depth: number) =>
            getTokens(`(?=${"(".repeat(depth)}${"a)".repeat(depth + 1)}`);
        expect(nest(99).endsWith("group:) | assertion:)")).toBe(true);
        expect(nest(100).endsWith("group:) | group:)")).toBe(true);
    });

    it("reads a long line in a time that grows with its length", () => {
        for (const createLine of LONG_LINES) {
            // Each line is a fifth longer than the one before. A pattern that tries every split of
            // a line then fails at a length that it still finishes.
            for (let size = 20; size <= 50_000; size = Math.ceil(size * 1.2)) {
                const line = createLine(size);
                const start = performance.now();
                language.parser.parse(line);
                expect(performance.now() - start, line.slice(0, 30)).toBeLessThan(500);
            }
        }
    });
});

const TOKEN_NAMES = new Map([
    [ tags.definitionKeyword, "assertion" ],
    [ tags.className, "class" ],
    [ tags.content, "escape" ],
    [ tags.function(tags.definition(tags.variableName)), "group" ],
    [ tags.meta, "backreference" ],
    [ tags.number, "quantifier" ],
    [ tags.regexp, "literal" ],
    [ tags.string, "text" ]
]);

/** Names a token by its exact tag. */
const exactHighlighter: Highlighter = {
    style: (found) => found.map((tag) => TOKEN_NAMES.get(tag)).join("+")
};

/** Lines of `size` repeats, each built against one pattern. */
const LONG_LINES: ((size: number) => string)[] = [
    (size) => `${"a".repeat(size)} `,
    (size) => " ".repeat(size),
    (size) => `/a/${" ".repeat(size)}b`,
    (size) => `/${"\\".repeat(size)}/`,
    (size) => `/${"[".repeat(size)}/`,
    (size) => "/g".repeat(size),
    (size) => `[${"\\]".repeat(size)}`,
    (size) => "(".repeat(size),
    (size) => "(?=)".repeat(size),
    (size) => "(?<a".repeat(size),
    (size) => `(?<${"a".repeat(size)}`,
    (size) => "\\k<a".repeat(size),
    (size) => `\\k<${"a".repeat(size)}`,
    (size) => "\\p{a".repeat(size),
    (size) => `\\p{${"a".repeat(size)}`,
    (size) => `\\u{${"1".repeat(size)}`,
    (size) => `{${"1".repeat(size)}`,
    (size) => "{1,".repeat(size)
];

/** Checks rows of a text and its tokens. */
function expectTokens(rows: [ text: string, tokens: string ][]) {
    for (const [ text, tokens ] of rows) {
        expect(getTokens(text), JSON.stringify(text)).toBe(tokens);
    }
}

/** The tokens of `text` as `name:text` joined by ` | `, read the way a theme reads them. */
function getTokens(text: string, isTextShown = false) {
    const tokens: string[] = [];
    highlightTree(language.parser.parse(text), exactHighlighter, (from, to, name) => {
        if (name !== "text" || isTextShown) tokens.push(`${name}:${text.slice(from, to)}`);
    });
    return tokens.join(" | ");
}
