import { describe, expect, it } from "vitest";

import {
    allowedSearchOperators, blankSearchQuotes, CONTENT_SEARCH_OPERATORS,
    FUNCTION_SEARCH_OPERATORS, NO_SEARCH_OPERATORS, readSearchFunction, readSearchPath,
    SEARCH_NOTE_PATH, SEARCH_NOTE_PATH_SEGMENTS, SEARCH_OPERATORS, TEXT_SEARCH_OPERATORS
} from "./search_syntax.js";

describe("SEARCH_NOTE_PATH_SEGMENTS", () => {
    it("holds every segment of the path, and names each one once", () => {
        const { properties, contentProperties, functions, traversals, attributeSegments } =
            SEARCH_NOTE_PATH;

        expect(SEARCH_NOTE_PATH_SEGMENTS).toEqual([
            ...properties, ...contentProperties, ...functions, ...traversals,
            ...attributeSegments
        ]);
        expect(Object.values(SEARCH_NOTE_PATH).flat()).toEqual(SEARCH_NOTE_PATH_SEGMENTS);
        expect(new Set(SEARCH_NOTE_PATH_SEGMENTS).size).toBe(SEARCH_NOTE_PATH_SEGMENTS.length);
        expect(SEARCH_NOTE_PATH_SEGMENTS.indexOf("isEditedOn"))
            .toBe(SEARCH_NOTE_PATH_SEGMENTS.indexOf("text") + 1);
    });
});

describe("readSearchPath", () => {
    it("ends at a property, also after traversals and after the name of a relation", () => {
        expect(read("note.title")).toEqual({ kind: "property", name: "title" });
        expect(read("note.parents.children.revisionCount"))
            .toEqual({ kind: "property", name: "revisioncount" });
        expect(read("~event.isEditedOn")).toEqual({ kind: "property", name: "iseditedon" });
        expect(read("note.relations.author.title")).toEqual({ kind: "property", name: "title" });
        // A relation named `labels` or `relations` is a name, and the path goes on in its target.
        expect(read("note.relations.labels.type")).toEqual({ kind: "property", name: "type" });
        expect(read("note.relations.relations.type"))
            .toEqual({ kind: "property", name: "type" });
        expect(read("~labels.type")).toEqual({ kind: "property", name: "type" });
        // A path that ends at a step names no attribute yet.
        expect(read("note.labels")).toEqual({ kind: "property", name: "labels" });
        expect(read("note")).toEqual({ kind: "property", name: "" });
    });

    it("ends at a label after `labels`, and at a relation after `relations` or as `~name`", () => {
        expect(read("note.labels.reminder")).toEqual({ kind: "label", name: "reminder" });
        expect(read("note.parents.labels.Year")).toEqual({ kind: "label", name: "Year" });
        expect(read("note.labels.labels")).toEqual({ kind: "label", name: "labels" });
        expect(read("note.relations.reminder")).toEqual({ kind: "relation", name: "reminder" });
        expect(read("note.relations.author.relations.son"))
            .toEqual({ kind: "relation", name: "son" });
        expect(read("~reminder")).toEqual({ kind: "relation", name: "reminder" });
    });

    it("reads the steps and the properties in any case, and keeps the case of a name", () => {
        expect(read("NOTE.Parents.TITLE")).toEqual({ kind: "property", name: "title" });
        expect(read("note.LABELS.Genre")).toEqual({ kind: "label", name: "Genre" });
        expect(read("note.Relations.Author")).toEqual({ kind: "relation", name: "Author" });
    });
});

describe("allowedSearchOperators", () => {
    it("restricts nothing for a label, a property or a traversal", () => {
        expect(allowedSearchOperators("#book")).toBeUndefined();
        expect(allowedSearchOperators("#reminder")).toBeUndefined();
        expect(allowedSearchOperators("note.title")).toBeUndefined();
        expect(allowedSearchOperators("note.parents.title")).toBeUndefined();
    });

    it("restricts nothing after `labels.`, where the name is the user's own", () => {
        // `note.labels.text` names a label called `text`, not the note's own text.
        expect(allowedSearchOperators("note.labels.text")).toBeUndefined();
        expect(allowedSearchOperators("note.labels.content")).toBeUndefined();
        expect(allowedSearchOperators("note.labels.reminder")).toBeUndefined();
        expect(allowedSearchOperators("note.parents.labels.x")).toBeUndefined();
    });

    it("allows no operator on a relation, which only a further property continues", () => {
        expect(allowedSearchOperators("~author")).toBe(NO_SEARCH_OPERATORS);
        expect(allowedSearchOperators("~reminder")).toBe(NO_SEARCH_OPERATORS);
        expect(allowedSearchOperators("note.relations.author")).toBe(NO_SEARCH_OPERATORS);
        expect(allowedSearchOperators("note.relations.reminder")).toBe(NO_SEARCH_OPERATORS);
        // Walking into the note the relation names lands on an ordinary property again.
        expect(allowedSearchOperators("~author.title")).toBeUndefined();
        expect(allowedSearchOperators("note.relations.relations.title")).toBeUndefined();
    });

    it("matches text with `*=*` alone", () => {
        expect(allowedSearchOperators("note.text")).toBe(TEXT_SEARCH_OPERATORS);
        expect(allowedSearchOperators("~author.text")).toBe(TEXT_SEARCH_OPERATORS);
        expect(allowedSearchOperators("note.relations.labels.text")).toBe(TEXT_SEARCH_OPERATORS);
        expect([ ...TEXT_SEARCH_OPERATORS ]).toEqual([ "*=*" ]);
    });

    it("matches content with every operator but the ordering ones", () => {
        expect(allowedSearchOperators("note.content")).toBe(CONTENT_SEARCH_OPERATORS);
        expect(allowedSearchOperators("note.rawContent")).toBe(CONTENT_SEARCH_OPERATORS);
        expect(allowedSearchOperators("note.relations.x.content")).toBe(CONTENT_SEARCH_OPERATORS);
        expect(CONTENT_SEARCH_OPERATORS).toEqual(
            new Set(SEARCH_OPERATORS.filter((operator) => ![ ">", ">=", "<", "<=" ].includes(operator)))
        );
    });

    it("allows no operator on a function, wherever the path reaches it", () => {
        for (const path of [
            "note.isEditedOn", "note.ISEDITEDON", "~event.hasReminderFor",
            "note.parents.hasReminderFor", "note.relations.labels.isEditedOn",
            "note.relations.relations.hasReminderFor"
        ]) {
            expect(allowedSearchOperators(path), path).toBe(FUNCTION_SEARCH_OPERATORS);
        }
        expect([ ...FUNCTION_SEARCH_OPERATORS ]).toEqual([]);
        // The two empty sets are different objects, so the linter picks its message by identity.
        expect(FUNCTION_SEARCH_OPERATORS).not.toBe(NO_SEARCH_OPERATORS);
        // A label or a relation named like a function is not a function.
        expect(allowedSearchOperators("note.labels.isEditedOn")).toBeUndefined();
        expect(allowedSearchOperators("~isEditedOn")).toBe(NO_SEARCH_OPERATORS);
    });
});

describe("readSearchFunction", () => {
    it("names the function that a path ends at, in any case and after any steps", () => {
        const rows: [ string, string | undefined ][] = [
            [ "note.isEditedOn", "isEditedOn" ],
            [ "NOTE.ISEDITEDON", "isEditedOn" ],
            [ "note.parents.hasReminderFor", "hasReminderFor" ],
            [ "~event.hasreminderfor", "hasReminderFor" ],
            [ "note.relations.labels.isEditedOn", "isEditedOn" ],
            // A function ends the path, as a property does.
            [ "note.isEditedOn.title", "isEditedOn" ],
            [ "note.title", undefined ],
            [ "note.labels.isEditedOn", undefined ],
            [ "note.relations.isEditedOn", undefined ],
            [ "~isEditedOn", undefined ],
            [ "note", undefined ]
        ];
        for (const [ path, name ] of rows) {
            expect(readSearchFunction(path.split(".")), path).toBe(name);
        }
    });

    it("reads a property whatever it is spelled in, as the parser does", () => {
        expect(allowedSearchOperators("note.TEXT")).toBe(TEXT_SEARCH_OPERATORS);
        expect(allowedSearchOperators("NOTE.RawContent")).toBe(CONTENT_SEARCH_OPERATORS);
        expect(allowedSearchOperators("note.LABELS.text")).toBeUndefined();
    });
});

describe("blankSearchQuotes", () => {
    it("blanks what the lexer reads as quoted, its quotes and every escape", () => {
        // Each row: the query, the query with every blanked character as `_`, where the expression
        // part starts, and whether a quote is still open.
        const rows: [ string, string, number, boolean ][] = [
            // A quote opens at the start of a word, or after an operator character.
            [ "#x = \"a b\" #y", "#x = __ __ #y", 0, false ],
            [ "#x=\"a\"", "#x=___", 0, false ],
            [ "#x = 'it\"s' or #y = `z`", "#x = ______ or #y = ___", 0, false ],
            // An escape is blanked inside a quote and out, and never opens or closes one.
            [ "note.title = \"a \\\" b\" #y", "note.title = __ __ __ #y", 0, false ],
            [ "\\#tolkien", "__tolkien", 9, false ],
            [ "hello \\\"world\\\"", "hello __world__", 15, false ],
            [ "abc \\", "abc \\", 5, false ],
            // A quote inside a word is a character of the word.
            [ "d'Artagnan #book", "d'Artagnan #book", 11, false ],
            [ "O'Connor note.isEditedOn(today→to", "O'Connor note.isEditedOn(today→to", 9, false ],
            // A comma is dropped in the full-text part, and is a token in the expression part.
            [ "a,\"b\" #c", "a,\"b\" #c", 6, false ],
            [ "#c a,\"b\"", "#c a,___", 0, false ],
            [ "#c =,\"b\"", "#c =,___", 0, false ],
            [ "note.a(1,,\"works\")", "note.a(1,,_______)", 0, false ],
            [ "note.a(\"x, y\",'z')", "note.a(___ __,___)", 0, false ],
            // In the full-text part, `(` is a character of a word.
            [ "foo(\"x\") #a", "foo(\"x\") #a", 9, false ],
            // A quote left open runs to the end.
            [ "#title = 'unclosed", "#title = _________", 0, true ],
            [ "#x = \"", "#x = _", 0, true ],
            // The lexer drops a leading `=`, the prefix of an exact match.
            [ "=\"a b\"", "=__ __", 6, false ],
            [ "= \"a b\"", "= __ __", 7, false ],
            // The negated and the fuzzy markers are words of their own.
            [ "#!x = \"y\" ~!r.title ~= `z`", "#!x = ___ ~!r.title ~= ___", 0, false ]
        ];
        for (const [ query, expected, expressionStart, isQuoteOpen ] of rows) {
            const result = blankSearchQuotes(query);
            expect(shown(query), query).toBe(expected);
            expect(result.bare.length, query).toBe(query.length);
            expect([ result.expressionStart, result.isQuoteOpen ], query)
                .toEqual([ expressionStart, isQuoteOpen ]);
        }
    });

    it("starts the expression part where the lexer ends the full-text part", () => {
        const rows: [ string, number ][] = [
            [ "#x", 0 ],
            [ "towers ~author.title = x", 7 ],
            [ "towers note.title = x", 7 ],
            [ "towers NOTE.title = x", 7 ],
            [ "towers (#a or #b)", 7 ],
            [ "towers ((  note.title = x)", 7 ],
            [ "=#a", 1 ],
            [ "=note.title = x", 1 ],
            [ "\"note.title\" #x", 13 ],
            // `not(` and a word before `(` keep the full-text part, and so does `note.` at the end.
            [ "not(note.isEditedOn(x", 21 ],
            [ "foo(note.title = x", 18 ],
            [ "denote.title = x", 16 ],
            [ "towers note.", 12 ],
            [ "c# towers#book", 14 ],
            [ "(a b)", 5 ]
        ];
        for (const [ query, expressionStart ] of rows) {
            expect(blankSearchQuotes(query).expressionStart, query).toBe(expressionStart);
        }
    });
});

function read(path: string) {
    return readSearchPath(path.split("."));
}

/** The query with every character that `blankSearchQuotes()` blanked shown as `_`. */
function shown(query: string) {
    const { bare } = blankSearchQuotes(query);
    return query.split("").map((char, at) => (bare[at] === char ? char : "_")).join("");
}
