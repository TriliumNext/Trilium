import { toggleComment } from "@codemirror/commands";
import { typescriptLanguage } from "@codemirror/lang-javascript";
import { jsonLanguage } from "@codemirror/lang-json";
import { ensureSyntaxTree, foldable, StreamLanguage } from "@codemirror/language";
import { Compartment, EditorState } from "@codemirror/state";
import type { Tree } from "@lezer/common";
import { type Highlighter, highlightTree, tags } from "@lezer/highlight";
import { describe, expect, it } from "vitest";

import { foldSections, ini } from "./ini.js";

const language = StreamLanguage.define(ini);

describe("ini", () => {
    it("reads a section header up to its closing brackets", () => {
        expectTokens([
            [ "[owner]", "section:[owner]" ],
            [ "[fruit \"Apple\"]", "section:[fruit \"Apple\"]" ],
            [ "[fruit.Date]", "section:[fruit.Date]" ],
            [ "[.subsection]", "section:[.subsection]" ],
            [ "[A\\B\\C]", "section:[A\\B\\C]" ],
            [ "[*.{js,py}]", "section:[*.{js,py}]" ],
            [ "[[table]]", "section:[[table]]" ],
            [ "[*.[ch]]", "section:[*.[ch]]" ],
            [ "[]", "section:[]" ],
            [ "[unclosed", "section:[unclosed" ],
            [ "  [indented]", "section:[indented]" ],
            [ "[a]b]", "section:[a] | string:b]" ],
            [ "[a] ; note", "section:[a] | comment:; note" ],
            [ "[a];note", "section:[a] | comment:;note" ],
            [ "[a] junk \"q\"", "section:[a] | string:junk \"q\"" ],
            [ "[a] 5", "section:[a] | string:5" ],
            [ "[a]\nk = 1", "section:[a] | key:k | number:1" ]
        ]);
    });

    it("reads a key up to the first `=` or `:`", () => {
        expectTokens([
            [ "name = John Doe", "key:name | string:John Doe" ],
            [ "name=John", "key:name | string:John" ],
            [ "name: John", "key:name | string:John" ],
            [ "name:John", "key:name | string:John" ],
            [ "name : John", "key:name | string:John" ],
            [ "a = b: c", "key:a | string:b: c" ],
            [ "a: b = c", "key:a | string:b = c" ],
            [ "key=key=v", "key:key | string:key=v" ],
            [ "target region = x", "key:target region | string:x" ],
            [ "a  b\tc = x", "key:a  b\tc | string:x" ],
            [ "a b:c = 1", "key:a b | string:c = 1" ],
            [ "a b;c = 1", "key:a b;c | number:1" ],
            [ "a b#c = 1", "key:a b#c | number:1" ],
            [ "key a[b] = 1", "key:key a[b] | number:1" ],
            [ "key [b] = 1", "key:key [b] | number:1" ],
            [ "a ;b = 1", "key:a ;b | number:1" ],
            [ "a #b c = 1", "key:a #b c | number:1" ],
            [ "key", "key:key" ],
            [ "key   ", "key:key" ],
            [ "two words", "key:two words" ],
            [ "key =", "key:key" ],
            [ "key = ", "key:key" ],
            [ "  name =value", "key:name | string:value" ],
            [ "Name[de]=x", "key:Name[de] | string:x" ],
            [ "key#1 = x", "key:key#1 | string:x" ],
            [ "a;b = 1", "key:a;b | number:1" ],
            [ "\"quoted key\" = 1", "key:\"quoted key\" | number:1" ],
            [ "C:\\path = x", "key:C | string:\\path = x" ],
            [ "= value", "string:value" ],
            [ ": value", "string:value" ],
            [ "=", "" ],
            [ "= 5", "number:5" ],
            [ "a = 1\nb = 2", "key:a | number:1 | key:b | number:2" ]
        ]);
    });

    it("reads a number only when it is the whole value", () => {
        expectTokens([
            [ "k = 143", "key:k | number:143" ],
            [ "k=0", "key:k | number:0" ],
            [ "k = -5", "key:k | number:-5" ],
            [ "k = +5", "key:k | number:+5" ],
            [ "k = 3.14", "key:k | number:3.14" ],
            [ "k = 1e10", "key:k | number:1e10" ],
            [ "k = 1E10", "key:k | number:1E10" ],
            [ "k = -1.5e-3", "key:k | number:-1.5e-3" ],
            [ "k = 2e+3", "key:k | number:2e+3" ],
            [ "k = 0x1F", "key:k | number:0x1F" ],
            [ "k = 0Xff", "key:k | number:0Xff" ],
            [ "k = 0xBcDe9", "key:k | number:0xBcDe9" ],
            [ "k = 5  ; c", "key:k | number:5 | comment:; c" ],
            [ "k = 5   ", "key:k | number:5" ],
            [ "k = 5 ; c", "key:k | number:5 | comment:; c" ],
            [ "k = 5\t# c", "key:k | number:5 | comment:# c" ],
            [ "k = 1.", "key:k | string:1." ],
            [ "k = .5", "key:k | string:.5" ],
            [ "k = 192.0.2.62", "key:k | string:192.0.2.62" ],
            [ "k = 30s", "key:k | string:30s" ],
            [ "k = 1 2", "key:k | string:1 2" ],
            [ "k = 0x", "key:k | string:0x" ],
            [ "k = 0xg", "key:k | string:0xg" ],
            [ "k = 1e", "key:k | string:1e" ],
            [ "k = 1e+", "key:k | string:1e+" ],
            [ "k = --1", "key:k | string:--1" ],
            [ "k = 1_000", "key:k | string:1_000" ],
            [ "k = 5;c", "key:k | string:5;c" ],
            [ "k = x5", "key:k | string:x5" ],
            [ "k = a 5", "key:k | string:a 5" ],
            [ "k = e5", "key:k | string:e5" ]
        ]);
    });

    it("reads any other value as one string", () => {
        expectTokens([
            [ "k = John Doe", "key:k | string:John Doe" ],
            [ "k = a\tb", "key:k | string:a\tb" ],
            [ "k = C:\\Program Files\\App", "key:k | string:C:\\Program Files\\App" ],
            [ "k = \"a b\"", "key:k | string:\"a b\"" ],
            [ "k = 'a b'", "key:k | string:'a b'" ],
            [ "k = \"\"", "key:k | string:\"\"" ],
            [ "k = \"5\"", "key:k | string:\"5\"" ],
            [ "k = true", "key:k | string:true" ],
            [ "k=Off", "key:k | string:Off" ],
            [ "k = yes ; c", "key:k | string:yes | comment:; c" ],
            [ "k = \"a\" \"b\"", "key:k | string:\"a\" \"b\"" ],
            [ "k = say \"hi\" now", "key:k | string:say \"hi\" now" ],
            [ "k = \"a\"b", "key:k | string:\"a\"b" ],
            [ "k = \"unclosed", "key:k | string:\"unclosed" ],
            [ "k = 'a' \"b", "key:k | string:'a' \"b" ],
            [ "k = Don't panic, it's ok", "key:k | string:Don't panic, it's ok" ],
            [ "k = L'\u{e9}diteur", "key:k | string:L'\u{e9}diteur" ]
        ]);
    });

    it("keeps the `;` and `#` of a closed quoted string in the value", () => {
        expectTokens([
            [ "k = \"a ; b\"", "key:k | string:\"a ; b\"" ],
            [ "k = 'a # b'", "key:k | string:'a # b'" ],
            [ "k = \"a ; b\" ; c", "key:k | string:\"a ; b\" | comment:; c" ],
            [ "k = 'a ; b' # c", "key:k | string:'a ; b' | comment:# c" ],
            [ "k = \"a\\\" ; b\" ; c", "key:k | string:\"a\\\" ; b\" | comment:; c" ],
            [ "k = 'it\\'s ; ok' ; c", "key:k | string:'it\\'s ; ok' | comment:; c" ],
            [ "k = \"a\\\\\" ; c", "key:k | string:\"a\\\\\" | comment:; c" ],
            [ "k = \"it's ; ok\" ; c", "key:k | string:\"it's ; ok\" | comment:; c" ],
            [ "k = 'say \"x ; y\"' ; c", "key:k | string:'say \"x ; y\"' | comment:; c" ],
            [ "k = \"a ; b\" \"c # d\" ; e", "key:k | string:\"a ; b\" \"c # d\" | comment:; e" ],
            [
                "k = say \"hi ; there\" now ; c",
                "key:k | string:say \"hi ; there\" now | comment:; c"
            ],
            [ "k = \"a ; b\"'c # d'", "key:k | string:\"a ; b\"'c # d'" ],
            [ "k = \"a ; b\"c ; d", "key:k | string:\"a ; b\"c | comment:; d" ],
            [ "k = \"a\" ; \"b\"", "key:k | string:\"a\" | comment:; \"b\"" ],
            [ "k = 'a' # 'b'", "key:k | string:'a' | comment:# 'b'" ],
            [ "k = \"a\";c", "key:k | string:\"a\" | comment:;c" ],
            [ "k = 'a'#c", "key:k | string:'a' | comment:#c" ],
            [ "k = \"\";c", "key:k | string:\"\" | comment:;c" ],
            [ "k = ''#c", "key:k | string:'' | comment:#c" ],
            [ "k = \"a ; c", "key:k | string:\"a | comment:; c" ],
            [ "k = 'a # c", "key:k | string:'a | comment:# c" ],
            [ "k = \"a\\\" ; c", "key:k | string:\"a\\\" | comment:; c" ],
            [ "k = it's ; c's", "key:k | string:it's | comment:; c's" ],
            [ "k = Don't stop ; it's late", "key:k | string:Don't stop | comment:; it's late" ],
            [ "k = a\"b ; c\" d", "key:k | string:a\"b | comment:; c\" d" ],
            [ "k = \"a' ; b", "key:k | string:\"a' | comment:; b" ],
            [ "k = 'a\" ; b", "key:k | string:'a\" | comment:; b" ],
            [ "k = \"a ; b\nc = d\"", "key:k | string:\"a | comment:; b | key:c | string:d\"" ]
        ]);
    });

    it("reads a comment at the start of a line, and of a later word of a value", () => {
        expectTokens([
            [ "; c", "comment:; c" ],
            [ "# c", "comment:# c" ],
            [ ";", "comment:;" ],
            [ "#!shebang", "comment:#!shebang" ],
            [ "  ; indented", "comment:; indented" ],
            [ "\t# indented", "comment:# indented" ],
            [ "; [x] k = 1 \"s\"", "comment:; [x] k = 1 \"s\"" ],
            [ ";k = 1", "comment:;k = 1" ],
            [ "k = a ; c", "key:k | string:a | comment:; c" ],
            [ "k = a # c", "key:k | string:a | comment:# c" ],
            [ "k = a ;c", "key:k | string:a | comment:;c" ],
            [ "k = a b\t; c", "key:k | string:a b | comment:; c" ],
            [ "k = \"a\" ; c", "key:k | string:\"a\" | comment:; c" ],
            [ "k = ; v ; c", "key:k | string:; v | comment:; c" ],
            [ "k = a ; c \"s\" ; d", "key:k | string:a | comment:; c \"s\" ; d" ],
            [ "k = ; v", "key:k | string:; v" ],
            [ "k = # v", "key:k | string:# v" ],
            [ "k = #fff", "key:k | string:#fff" ],
            [ "sem=;", "key:sem | string:;" ],
            [ "k = a;b", "key:k | string:a;b" ],
            [ "k = a#b", "key:k | string:a#b" ],
            [ "url = http://x/#frag", "key:url | string:http://x/#frag" ],
            [ "k = a \\; b \\# c", "key:k | string:a \\; b \\# c" ],
            [ "k = a; b", "key:k | string:a; b" ]
        ]);
    });

    it("continues a value on the next line, if indented, after a backslash", () => {
        expectTokens([
            [ "k = a \\\n  b = 1", "key:k | string:a \\ | string:b = 1" ],
            [ "k = a \\\n\tb = 1", "key:k | string:a \\ | string:b = 1" ],
            [ "k=\\\n possible", "key:k | string:\\ | string:possible" ],
            [ "k = a \\\\\\\n  b = 1", "key:k | string:a \\\\\\ | string:b = 1" ],
            [
                "k = a \\\n  b \\\n  c = 1\nd = 2",
                "key:k | string:a \\ | string:b \\ | string:c = 1 | key:d | number:2"
            ],
            [ "k = a \\\n  \"s\" ; c", "key:k | string:a \\ | string:\"s\" | comment:; c" ],
            [ "k = \\\n  42", "key:k | string:\\ | string:42" ],
            [ "k = a \\\n  ; note", "key:k | string:a \\ | comment:; note" ],
            [ "k = a \\\n  [x]", "key:k | string:a \\ | string:[x]" ],
            [ "k = a \\\n  b\nc = 1", "key:k | string:a \\ | string:b | key:c | number:1" ],
            [ "k = a \\\nb = 1", "key:k | string:a \\ | key:b | number:1" ],
            [ "k = a \\\\\n  b = 1", "key:k | string:a \\\\ | key:b | number:1" ],
            [ "k = a \\\\\\\\\n  b = 1", "key:k | string:a \\\\\\\\ | key:b | number:1" ],
            [ "k = a \\ \n  b = 1", "key:k | string:a \\ | key:b | number:1" ],
            [ "k = a\n  b = 1", "key:k | string:a | key:b | number:1" ],
            [ "dir=C:\\x\\\nnext=1", "key:dir | string:C:\\x\\ | key:next | number:1" ],
            [ "; c \\\n  b = 1", "comment:; c \\ | key:b | number:1" ],
            [ "k = a ; c \\\n  b = 1", "key:k | string:a | comment:; c \\ | key:b | number:1" ],
            [ "k = \"a\" \\\n[s]", "key:k | string:\"a\" \\ | section:[s]" ],
            [ "k = 5\n  b = 1", "key:k | number:5 | key:b | number:1" ],
            [ "k = a \\\n  b\n  c = 1", "key:k | string:a \\ | string:b | key:c | number:1" ],
            [ "key \\\n  b = 1", "key:key \\ | key:b | number:1" ],
            [
                "k = a \\\nb = \"s\"\n  c = 1",
                "key:k | string:a \\ | key:b | string:\"s\" | key:c | number:1"
            ],
            [ "k = a \\\n[s]\n  c = 1", "key:k | string:a \\ | section:[s] | key:c | number:1" ],
            [ "k = a \\\nkey\n  c = 1", "key:k | string:a \\ | key:key | key:c | number:1" ],
            [
                "k = a \\\n  \"s\"\n  c = 1",
                "key:k | string:a \\ | string:\"s\" | key:c | number:1"
            ],
            [
                "k = a \\\n  ; note\n  b = 1",
                "key:k | string:a \\ | comment:; note | key:b | number:1"
            ],
            [ "k = a \\\n  # note\n  [s]", "key:k | string:a \\ | comment:# note | section:[s]" ],
            [
                "k = a \\\n# note\n  b = 1",
                "key:k | string:a \\ | comment:# note | key:b | number:1"
            ],
            [ "k = a \\\n\n  b = 1", "key:k | string:a \\ | key:b | number:1" ],
            [ "k = a \\\n\n  [s]", "key:k | string:a \\ | section:[s]" ],
            [ "k = a \\\n   \n  b = 1", "key:k | string:a \\ | key:b | number:1" ],
            [ "k = a \\\n\t\n  [s]", "key:k | string:a \\ | section:[s]" ]
        ]);
    });

    it("skips whitespace of any kind", () => {
        expectTokens([
            [ "\tkey\t=\t1", "key:key | number:1" ],
            [ "k\u{a0}=\u{a0}1", "key:k | number:1" ],
            [ "\u{feff}[a]", "section:[a]" ],
            [ "   ", "" ],
            [ "", "" ],
            [ "\n\n[a]\n\n", "section:[a]" ],
            [ "k = a   b   ", "key:k | string:a   b" ]
        ]);
    });

    it("reads a file end to end", () => {
        const text = [
            "; sample settings",
            "[server]",
            "host = 192.0.2.62",
            "port = 8080",
            "secure = yes ; behind a proxy",
            "title = \"Notes server\"",
            "",
            "[paths \"data\"]",
            "root: /var/lib/notes",
            "args = --verbose \\",
            "    --port=8080",
            "#disabled = 1"
        ].join("\n");
        expect(getTokens(text)).toBe([
            "comment:; sample settings",
            "section:[server]",
            "key:host",
            "string:192.0.2.62",
            "key:port",
            "number:8080",
            "key:secure",
            "string:yes",
            "comment:; behind a proxy",
            "key:title",
            "string:\"Notes server\"",
            "section:[paths \"data\"]",
            "key:root",
            "string:/var/lib/notes",
            "key:args",
            "string:--verbose \\",
            "string:--port=8080",
            "comment:#disabled = 1"
        ].join(" | "));
    });

    it("uses the tags of JSON, and of a comment and a declared function of TypeScript", () => {
        const json = "{ \"port\": 8080, \"host\": \"example.com\" }";
        expect(readTokens(jsonLanguage.parser.parse(json), json))
            .toBe("key:\"port\" | number:8080 | key:\"host\" | string:\"example.com\"");

        const typescript = "// note\nfunction start() {}";
        expect(readTokens(typescriptLanguage.parser.parse(typescript), typescript))
            .toBe("comment:// note | section:start");
    });

    it("names the language and comments a line out with a semicolon", () => {
        expect(language.name).toBe("ini");

        let state = EditorState.create({ doc: "key = 1", extensions: [ language ] });
        toggleComment({ state, dispatch: (transaction) => { state = transaction.state; } });
        expect(state.doc.toString()).toBe("; key = 1");
    });

    it("keeps each token on one line and parses an edit like the whole text", () => {
        const random = createRandom(20261224);
        const pick = (items: string[]) => items[Math.floor(random() * items.length)];
        const createLine = () => (random() < 0.5
            ? pick(LINES)
            : Array.from({ length: Math.floor(random() * 9) }, () => pick(PIECES)).join(""));

        for (let i = 0; i < 40; i++) {
            // Longer than a chunk of the parser, which parses an edit from the state of a chunk.
            const lines = Array.from({ length: 120 }, createLine);
            let state = EditorState.create({ doc: lines.join("\n"), extensions: [ language ] });
            ensureSyntaxTree(state, state.doc.length, 5000);
            for (const token of getTokens(state.doc.toString()).split(" | ")) {
                expect(token).not.toContain("\n");
            }

            for (let edit = 0; edit < 3; edit++) {
                const from = Math.floor(random() * (state.doc.length + 1));
                const to = Math.min(state.doc.length, from + Math.floor(random() * 4));
                const insert = random() < 0.3 ? "\n" : createLine();
                state = state.update({ changes: { from, to, insert } }).state;

                const text = state.doc.toString();
                const tree = ensureSyntaxTree(state, text.length, 5000);
                expect(tree && readTokens(tree, text), text).toBe(getTokens(text));
            }
        }
    });

    it("reads a long line in a time that grows with its length", () => {
        for (const createLine of LONG_LINES) {
            // Each line is a fifth longer than the one before. A pattern that tries every split of
            // a line then fails at a length that it still finishes.
            for (let size = 20; size <= 200_000; size = Math.ceil(size * 1.2)) {
                const line = createLine(size);
                const start = performance.now();
                language.parser.parse(line);
                expect(performance.now() - start, line.slice(0, 30)).toBeLessThan(500);
            }
        }
    });

    it("colors 10,000 characters of a line, and the word or quoted string that they end in", () => {
        const words = "a ".repeat(6000);
        const rows: [ value: string, length: number, next: string[] ][] = [
            // The parser stops between two words, before the backslash.
            [ words, 10_000, [ "key:b", "number:1" ] ],
            // One word or quoted string reaches the end of the line, so the value goes on.
            [ "a".repeat(12_000), 12_000, [ "string:b=1" ] ],
            [ `"${words}"`, 12_000, [ "string:b=1" ] ]
        ];
        for (const [ text, length, expected ] of rows) {
            const [ key, value, ...next ] = getTokens(`k=${text}\\\n  b=1`).split(" | ");
            expect(key).toBe("key:k");
            expect(Math.abs(value.length - length)).toBeLessThan(20);
            expect(next).toEqual(expected);
        }
    });

    it("loads on a document with a line of ten million characters", () => {
        for (const line of HUGE_LINES) {
            const slot = new Compartment();
            const state = EditorState.create({ doc: `${line}\n[next]`, extensions: slot.of([]) })
                .update({ effects: slot.reconfigure(language) }).state;
            const tree = ensureSyntaxTree(state, state.doc.length, 5000);
            const last = tree?.resolveInner(state.doc.length, -1);
            expect(last && state.sliceDoc(last.from, last.to), line.slice(0, 30)).toBe("[next]");
        }
    });
});

describe("foldSections", () => {
    it("folds each section up to the next one", () => {
        expectFolds([
            [ "[a]\nk = 1\nl = 2\n[b]\nk = 3", "1-3 4-5" ],
            [ "[a]\nk = 1\n[a.b]\nk = 2", "1-2 3-4" ],
            [ "  [a]\n  k = 1\n\t[b]\n\tk = 2", "1-2 3-4" ],
            [ "k = 1\n[a]\nk = 2", "2-3" ],
            [ "[a] ; note\nk = 1", "1-2" ],
            [ "[[a]]\nk = 1", "1-2" ],
            [ "[unclosed\nk = 1", "1-2" ],
            [ "\u{feff}[a]\nk = 1", "1-2" ],
            [ "[a]\nk = 1\n\nl = 2", "1-4" ]
        ]);
    });

    it("folds nothing without a section, or in an empty one", () => {
        expectFolds([
            [ "", "" ],
            [ "k = 1\nl = 2", "" ],
            [ "k = [a]\nl = 2", "" ],
            [ "k[a] = 1\nl = 2", "" ],
            [ "; [a]\nk = 1", "" ],
            [ "[a]", "" ],
            [ "[a]\n", "" ],
            [ "[a]\n  \n\n", "" ],
            [ "[a]\n[b]\nk = 1", "2-3" ],
            [ "[a]\n\n[b]\nk = 1", "3-4" ]
        ]);
    });

    it("leaves out the blank lines and the comments directly above the next section", () => {
        expectFolds([
            [ "[a]\nk = 1\n\n  \n[b]\nk = 2\n\n", "1-2 5-6" ],
            [ "[a]\nk = 1\n; about b\n[b]", "1-2" ],
            [ "[a]\nk = 1\n\n; about b\n  # more\n  [b]", "1-2" ],
            [ "[a]\n; about b\n[b]", "" ],
            // A blank line separates these comments from the next section.
            [ "[a]\nk = 1\n#l = 2\n\n[b]", "1-3" ],
            [ "[a]\n#k = 1\n\n; about b\n[b]", "1-2" ],
            // These comments are not above a section.
            [ "[a]\n; about k\nk = 1\n[b]", "1-3" ],
            [ "[a]\nk = 1\n; the end", "1-3" ],
            [ "[a]\nk = 1 ; note\n[b]", "1-2" ]
        ]);
    });

    it("reads a line that continues a value as a part of the section", () => {
        expectFolds([
            [ "[a]\nk = b \\\n  [c]\nl = 1", "1-4" ],
            [ "[a] \\\n  [c]\nk = 1", "1-3" ],
            // Not indented, an escaped backslash, and a blank line between the two.
            [ "[a]\nk = b \\\n[c]\nl = 1", "1-2 3-4" ],
            [ "[a]\nk = b \\\\\n  [c]\nl = 1", "1-2 3-4" ],
            [ "[a]\nk = b \\\n\n  [c]\nl = 1", "1-2 4-5" ],
            // The value began two lines above.
            [ "[a]\nk = b \\\n  c \\\n  [d]\nl = 1", "1-5" ]
        ]);
    });

    it("starts a section below a backslash that continues no value", () => {
        expectFolds([
            [ "[a]\nk = 1\n; C:\\\n  [b]\nl = 2", "1-2 4-5" ],
            [ "[a]\nk = 1 ; C:\\\n  [b]\nl = 2", "1-2 3-4" ],
            [ "[a] ; C:\\\n  [b]\nk = 1", "2-3" ],
            [ "[a]\nk\\\n  [b]\nl = 2", "1-2 3-4" ],
            [ "[a]\nk = b \\\n  ; C:\\\n  [c]\nl = 1", "1-2 4-5" ]
        ]);
    });
});

/** The name of each token in the rows above, by the tag that JSON or TypeScript gives it. */
const TOKEN_NAMES = new Map([
    [ tags.function(tags.definition(tags.variableName)), "section" ],
    [ tags.propertyName, "key" ],
    [ tags.string, "string" ],
    [ tags.number, "number" ],
    [ tags.lineComment, "comment" ]
]);

/**
 * Names a token by its exact tag. A theme also styles a tag that is close to one of its own, so
 * `classHighlighter` gives a line comment the class of any comment.
 */
const exactHighlighter: Highlighter = {
    style: (found) => found.map((tag) => TOKEN_NAMES.get(tag)).join("+")
};

/** Whole lines for the random documents: values that continue, and lines that follow them. */
const LINES = [
    "key = value \\", "  more \\", "  more", "\tkey = 1", "key = on ; note", "[section]", "; note",
    "", "   ", "path = C:\\dir\\", "name = \"two ; words\" ; note"
];

/** Pieces that the random documents join into lines. */
const PIECES = [
    "[", "]", "=", ":", ";", "#", "\"", "'", "\\", " ", " ", "\t", "a", "key", "value", "1", "42",
    "-", "+", ".", "e", "0x", "true", "no", "on", "[s]", " = ", " ; ", "\\\\"
];

/** Lines of `size` repeats, each built against one pattern. */
const LONG_LINES: ((size: number) => string)[] = [
    (size) => `key${" ".repeat(size)}`,
    (size) => `a${" ".repeat(size)}b${" ".repeat(size)}`,
    (size) => `key = a${" ".repeat(size)}b`,
    (size) => `key = a${" ".repeat(size)}; c`,
    (size) => `key = 1${" ".repeat(size)}; c`,
    (size) => `key = 1${" ".repeat(size)}x`,
    (size) => `key = ${"1".repeat(size)}x`,
    (size) => `key = ${"\\".repeat(size)}`,
    (size) => `key = "${"a".repeat(size)}`,
    (size) => `key = '${"a".repeat(size)}`,
    (size) => `key = "${"\\a".repeat(size)}`,
    (size) => `key = "${"a\\b".repeat(size)}`,
    (size) => `key = ${"ab ".repeat(size)}`,
    (size) => `key = ${"'".repeat(size)}`,
    (size) => `key = ${"\" ".repeat(size)}`,
    (size) => `key = ${"\"a ".repeat(size)}'`,
    (size) => "[".repeat(size),
    (size) => `[${"]".repeat(size)}`
];

/** Lines that a pattern with a repeated group runs out of stack on. */
const WORDS = "a ".repeat(5_000_000);
const HUGE_LINES = [
    `key = "${WORDS}"`, `key = '${WORDS}'`, `key = "${WORDS}`, `${WORDS}= 1`, WORDS,
    `key = "${"\\\"".repeat(5_000_000)}"`
];

/** Checks rows of a text and its tokens. */
function expectTokens(rows: [ text: string, tokens: string ][]) {
    for (const [ text, tokens ] of rows) {
        expect(getTokens(text), JSON.stringify(text)).toBe(tokens);
    }
}

/** Checks rows of a text and its folds: the line of each header and the last line it hides. */
function expectFolds(rows: [ text: string, folds: string ][]) {
    for (const [ text, expected ] of rows) {
        const state = EditorState.create({ doc: text, extensions: [ language, foldSections ] });
        const folds: string[] = [];
        for (let number = 1; number <= state.doc.lines; number++) {
            const line = state.doc.line(number);
            const range = foldable(state, line.from, line.to);
            if (!range) continue;

            // The header stays whole, and the last line is hidden to its end.
            const lastLine = state.doc.lineAt(range.to);
            expect(range, JSON.stringify(text)).toEqual({ from: line.to, to: lastLine.to });
            folds.push(`${number}-${lastLine.number}`);
        }
        expect(folds.join(" "), JSON.stringify(text)).toBe(expected);
    }
}

/** The tokens of `text` as `name:text` joined by ` | `, read the way a theme reads them. */
function getTokens(text: string) {
    return readTokens(language.parser.parse(text), text);
}

function readTokens(tree: Tree, text: string) {
    const tokens: string[] = [];
    highlightTree(tree, exactHighlighter, (from, to, name) => {
        tokens.push(`${name}:${text.slice(from, to)}`);
    });
    return tokens.join(" | ");
}

/** A seeded random number generator, so that a failure repeats. */
function createRandom(seed: number) {
    return () => {
        seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
