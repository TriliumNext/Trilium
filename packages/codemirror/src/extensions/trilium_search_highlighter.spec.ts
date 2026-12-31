import { EditorSelection } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { createFieldEditor } from "../field_editor.js";
import { tokenizeSearchQuery, triliumSearchHighlighter } from "./trilium_search_highlighter.js";

describe("tokenizeSearchQuery", () => {
    it("colours labels, keywords and a property path in an orderBy query", () => {
        expect(tokenize("#author=Tolkien orderBy #publicationDate desc, note.title limit 10")).toEqual([
            "label:#author",
            "operator:=",
            "keyword:orderBy",
            "label:#publicationDate",
            "keyword:desc",
            "property:note",
            "property:.title",
            "keyword:limit",
            "literal:10"
        ]);
    });

    it("follows a property path through a relation", () => {
        expect(tokenize("~author.relations.son.title = 'Christopher Tolkien'")).toEqual([
            "relation:~author",
            "property:.relations",
            "property:.son",
            "property:.title",
            "operator:=",
            "string:'Christopher Tolkien'"
        ]);
    });

    it("handles grouping, negation and the logical keywords", () => {
        expect(tokenize("#book AND not(#!fiction or ~author.title *=* tolkien)")).toEqual([
            "label:#book",
            "keyword:AND",
            "keyword:not",
            "bracket:(",
            "label:#!fiction",
            "keyword:or",
            "relation:~author",
            "property:.title",
            "operator:*=*",
            "bracket:)"
        ]);
    });

    it("reads ~= and ~* as fuzzy operators rather than a relation", () => {
        expect(tokenize("note.title ~= boks")).toEqual([
            "property:note",
            "property:.title",
            "operator:~=",
            // `boks` is the compared value, which carries no colour of its own.
        ]);
        expect(tokenize("note.content ~* progr")).toEqual([
            "property:note",
            "property:.content",
            "operator:~*"
        ]);
    });

    it("splits a smart date value from its offset", () => {
        expect(tokenize("note.dateCreated >= today-30")).toEqual([
            "property:note",
            "property:.dateCreated",
            "operator:>=",
            "literal:today",
            "operator:-",
            "literal:30"
        ]);
    });

    it("leaves full text alone, including an escaped # and a half-typed path", () => {
        expect(tokenize("towers rings")).toEqual([]);
        // The backslash escape is how a literal "#" is searched for as text.
        expect(tokenize("\\#tolkien")).toEqual([]);
        expect(tokenize("note.")).toEqual([ "property:note", "property:." ]);
    });

    it("reads # and ~ inside a full-text word as text, as lex() does", () => {
        expect(tokenize("learn c# towers#book a~b")).toEqual([]);
        expect(tokenize("c# #book")).toEqual([ "label:#book" ]);
        expect(tokenize("(#a)")).toEqual([ "bracket:(", "label:#a", "bracket:)" ]);
        expect(tokenize("#a and b#c")).toEqual([ "label:#a", "keyword:and", "label:#c" ]);
    });

    it("runs an unclosed quote to the end of the query", () => {
        expect(tokenize("#title = \"unfinished")).toEqual([
            "label:#title",
            "operator:=",
            "string:\"unfinished"
        ]);
    });
});

describe("the values of a search function", () => {
    const call = [ "property:note", "property:.hasReminderFor", "bracket:(" ];
    const range = [
        "literal:TODAY", "operator:→", "literal:TODAY", "operator:+", "literal:6", "bracket:)"
    ];

    it("reads a date, a time, a month and both arrows as one token each", () => {
        expect(tokenize("note.hasReminderFor(2026-12-01 12:00 -> TODAY+6)")).toEqual([
            ...call, "literal:2026-12-01", "literal:12:00", "operator:->", "literal:TODAY",
            "operator:+", "literal:6", "bracket:)"
        ]);
        expect(tokenize("note.hasReminderFor(2026-12-01->2026-12-09)")).toEqual(
            [ ...call, "literal:2026-12-01", "operator:->", "literal:2026-12-09", "bracket:)" ]);
        expect(tokenize("note.hasReminderFor(2026-12-01T12:00->18:00)")).toEqual(
            [ ...call, "literal:2026-12-01T12:00", "operator:->", "literal:18:00", "bracket:)" ]);
        expect(tokenize("note.hasReminderFor(2026-12-01→2026-12-09)")).toEqual(
            [ ...call, "literal:2026-12-01", "operator:→", "literal:2026-12-09", "bracket:)" ]);
        expect(tokenize("note.hasReminderFor(2026-12 -> 2027-01-05t9:05)")).toEqual(
            [ ...call, "literal:2026-12", "operator:->", "literal:2027-01-05t9:05", "bracket:)" ]);
        expect(tokenize("note.hasReminderFor(9:05→18:00)")).toEqual(
            [ ...call, "literal:9:05", "operator:→", "literal:18:00", "bracket:)" ]);
        expect(tokenize("note.hasReminderFor(\"2026-12-01 -> 2026-12-09\")")).toEqual(
            [ ...call, "string:\"2026-12-01 -> 2026-12-09\"", "bracket:)" ]);
        // A comma between two values is not highlighted.
        expect(tokenize("note.hasReminderFor(TODAY, MONTH)")).toEqual(
            [ ...call, "literal:TODAY", "literal:MONTH", "bracket:)" ]);
    });

    it("splits a compact range at →, along every path that reaches a function", () => {
        const spaced = tokenize("note.hasReminderFor(TODAY → TODAY+6)");
        expect(spaced).toEqual([ ...call, ...range ]);
        expect(tokenize("note.hasReminderFor(TODAY→TODAY+6)")).toEqual(spaced);
        expect(tokenize("note.hasReminderFor (TODAY→TODAY+6)")).toEqual(spaced);
        expect(tokenize("NOTE.HASREMINDERFOR(TODAY→TODAY+6)")).toEqual(
            [ "property:NOTE", "property:.HASREMINDERFOR", "bracket:(", ...range ]);

        const paths: [ string, string[] ][] = [
            [ "note.isEditedOn", [ "property:note", "property:.isEditedOn" ] ],
            [ "note.relations.labels.isEditedOn", [ "property:note", "property:.relations",
                "property:.labels", "property:.isEditedOn" ] ],
            [ "note.relations.relations.isEditedOn", [ "property:note", "property:.relations",
                "property:.relations", "property:.isEditedOn" ] ],
            [ "note.parents.isEditedOn", [ "property:note", "property:.parents",
                "property:.isEditedOn" ] ],
            [ "~event.isEditedOn", [ "relation:~event", "property:.isEditedOn" ] ],
            [ "~!event.isEditedOn", [ "relation:~!event", "property:.isEditedOn" ] ]
        ];
        for (const [ path, tokens ] of paths) {
            expect(tokenize(`${path}(TODAY→TODAY+6)`), path)
                .toEqual([ ...tokens, "bracket:(", ...range ]);
        }
    });

    it("ends the values at the bracket that closes them", () => {
        const edited = [ "property:note", "property:.isEditedOn", "bracket:(" ];
        const today = [ "literal:today", "operator:→", "literal:today" ];
        expect(tokenize("note.isEditedOn(today→today) and today→today")).toEqual(
            [ ...edited, ...today, "bracket:)", "keyword:and" ]);
        expect(tokenize("note.isEditedOn((today→today) today→today) today→today")).toEqual([
            ...edited, "bracket:(", ...today, "bracket:)", ...today, "bracket:)"
        ]);
        expect(tokenize("not(note.isEditedOn(today→today)) today→today")).toEqual([
            "keyword:not", "bracket:(", ...edited, ...today, "bracket:)", "bracket:)"
        ]);
        expect(tokenize("note.isEditedOn(today→today #a→b)")).toEqual(
            [ ...edited, ...today, "label:#a→b", "bracket:)" ]);
    });

    it("keeps → in a name and in a word outside the values of a function", () => {
        const brackets = [ "bracket:(", "bracket:)" ];
        expect(tokenize("#a→b")).toEqual([ "label:#a→b" ]);
        expect(tokenize("today→today")).toEqual([]);
        expect(tokenize("#x and today→today")).toEqual([ "label:#x", "keyword:and" ]);
        expect(tokenize("not(today→today)")).toEqual([ "keyword:not", ...brackets ]);
        expect(tokenize("(today→today)")).toEqual(brackets);
        // A property, a label named as a function, and a word between the name and the bracket.
        expect(tokenize("note.title(today→today)")).toEqual(
            [ "property:note", "property:.title", ...brackets ]);
        expect(tokenize("note.labels.isEditedOn(today→today)")).toEqual(
            [ "property:note", "property:.labels", "property:.isEditedOn", ...brackets ]);
        expect(tokenize("note.isEditedOn x (today→today)")).toEqual(
            [ "property:note", "property:.isEditedOn", ...brackets ]);
        expect(tokenize("note.isEditedOn #x (today→today)")).toEqual(
            [ "property:note", "property:.isEditedOn", "label:#x", ...brackets ]);
        expect(tokenize("note.isEditedOn→x(today→today)")).toEqual(
            [ "property:note", "property:.isEditedOn→x", ...brackets ]);
    });

    it("colours numbers and offsets as before", () => {
        expect(tokenize("#year >= 1950")).toEqual([ "label:#year", "operator:>=", "literal:1950" ]);
        expect(tokenize("2026-12-01x")).toEqual(
            [ "literal:2026", "operator:-", "literal:12", "operator:-", "literal:01" ]);
        expect(tokenize("2026-12-01-5")).toEqual([
            "literal:2026", "operator:-", "literal:12", "operator:-", "literal:01", "operator:-",
            "literal:5"
        ]);
        expect(tokenize("12:00:00")).toEqual([ "literal:12" ]);
        expect(tokenize("#x = 2026-12-05")).toEqual(
            [ "label:#x", "operator:=", "literal:2026-12-05" ]);
    });
});

describe("strings", () => {
    it("open only where the lexer opens a quote", () => {
        expect(tokenize("d'Artagnan #book")).toEqual([ "label:#book" ]);
        expect(tokenize("O'Connor note.hasReminderFor(TODAY→TODAY+6)")).toEqual([
            "property:note", "property:.hasReminderFor", "bracket:(", "literal:TODAY",
            "operator:→", "literal:TODAY", "operator:+", "literal:6", "bracket:)"
        ]);
        expect(tokenize("#x = 'it' #y")).toEqual(
            [ "label:#x", "operator:=", "string:'it'", "label:#y" ]);
        expect(tokenize("note.title = \"a \\\" b\" #y")).toEqual([
            "property:note", "property:.title", "operator:=", "string:\"a \\\" b\"", "label:#y"
        ]);
        expect(tokenize("\"full text\" #x")).toEqual([ "string:\"full text\"", "label:#x" ]);
        expect(tokenize("#x = a\"b\" #y")).toEqual([ "label:#x", "operator:=", "label:#y" ]);
    });
});

describe("negation in the token stream", () => {
    it("keeps a negated attribute one token, which the linter reads as the operand", () => {
        expect(tokenize("#!fiction ~!author = x")).toEqual([
            "label:#!fiction",
            "relation:~!author",
            "operator:="
        ]);
    });
});

describe("triliumSearchHighlighter", () => {
    it("marks the tokens in the rendered editor", () => {
        const parent = document.createElement("div");
        document.body.appendChild(parent);
        const editor = createFieldEditor({
            parent,
            doc: "#book or ~author.title = 'Tolkien'",
            extensions: [ triliumSearchHighlighter ]
        });

        try {
            expect(textOf(parent, ".cm-search-label")).toEqual([ "#book" ]);
            expect(textOf(parent, ".cm-search-keyword")).toEqual([ "or" ]);
            expect(textOf(parent, ".cm-search-relation")).toEqual([ "~author" ]);
            expect(textOf(parent, ".cm-search-property")).toEqual([ ".title" ]);
            expect(textOf(parent, ".cm-search-string")).toEqual([ "'Tolkien'" ]);

            // An edit recolours the query, while a transaction that changes no text keeps what is drawn.
            editor.dispatch({ changes: { from: 0, to: 5, insert: "#novel" } });
            expect(textOf(parent, ".cm-search-label")).toEqual([ "#novel" ]);

            editor.dispatch({ selection: EditorSelection.cursor(0) });
            expect(textOf(parent, ".cm-search-label")).toEqual([ "#novel" ]);
        } finally {
            editor.destroy();
        }
    });
    it("draws the negation apart from the attribute it negates", () => {
        const parent = document.createElement("div");
        document.body.appendChild(parent);
        const editor = createFieldEditor({
            parent,
            doc: "#!fiction ~!author.title = x",
            extensions: [ triliumSearchHighlighter ]
        });

        try {
            // The marker and the name keep the attribute's own colour, split around the `!`.
            expect(textOf(parent, ".cm-search-negation")).toEqual([ "!", "!" ]);
            expect(textOf(parent, ".cm-search-label")).toEqual([ "#", "fiction" ]);
            expect(textOf(parent, ".cm-search-relation")).toEqual([ "~", "author" ]);
        } finally {
            editor.destroy();
        }
    });
});

/** Renders the tokens as `kind:text` pairs, which reads far better in an expectation than offsets. */
function tokenize(query: string): string[] {
    return tokenizeSearchQuery(query).map(({ kind, from, to }) => `${kind}:${query.slice(from, to)}`);
}

function textOf(parent: HTMLElement, selector: string): string[] {
    return Array.from(parent.querySelectorAll(selector)).map((element) => element.textContent ?? "");
}
