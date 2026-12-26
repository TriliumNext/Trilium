import { SEARCH_NOTE_PATH } from "@triliumnext/commons/src/lib/search_syntax.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeLabel, makeNote, resetTree } from "../../../test/reminder_fixtures.js";
import SearchContext from "../search_context.js";
import { parseDateRange, type ProcessClock } from "./date_range.js";
import handleParens from "./handle_parens.js";
import lex from "./lex.js";
import searchService from "./search.js";
import { readFunctionArguments, SEARCH_FUNCTIONS, usesSearchFunction } from "./search_functions.js";

/** 2026-12-06 10:15:30 on a clock without a change of time. */
const CLOCK: ProcessClock = {
    nowMs: Date.UTC(2026, 11, 6, 10, 15, 30),
    toLocalMinutes: (instantMs) => Math.floor(instantMs / 60_000)
};
const FUNCTIONS = [ ...SEARCH_FUNCTIONS.values() ];
const ERRORS = {
    unknown: (name: string) => `"${name}" is not a search function. `
        + "The search functions are: note.isEditedOn(), note.hasReminderFor(), note.isDueOn().",
    notCalled: (name: string, example: string) =>
        `"${name}" is a search function, so its value goes in parentheses. Example: ${example}`,
    compared: (name: string, token: string) =>
        `A search function is not compared with a value. Remove "${token}" after "${name}(...)".`,
    parentheses: (name: string) => `The value of "${name}" cannot contain parentheses.`,
    oneDate: (name: string, example: string) => `"${name}" takes one value. `
        + `To search a range of dates, write an arrow between them. Example: ${example}`,
    missing: (name: string, example: string) =>
        `Add a date or a range of dates between the parentheses of "${name}". Example: ${example}`,
    dates: (value: string, example: string) =>
        `"${value}" is not a date or a range of dates. Example: ${example}`,
    endBeforeStart: (value: string) => `The range "${value}" ends before it starts.`,
    brackets: "Did not find matching right parenthesis."
};

afterEach(() => {
    vi.restoreAllMocks();
});

describe("SEARCH_FUNCTIONS", () => {
    it("holds the functions that the editor knows, each with an example that reads", () => {
        expect(FUNCTIONS.map(({ name }) => name)).toEqual([ ...SEARCH_NOTE_PATH.functions ]);
        expect([ ...SEARCH_FUNCTIONS.keys() ])
            .toEqual(SEARCH_NOTE_PATH.functions.map((name) => name.toLowerCase()));
        for (const { name, example } of FUNCTIONS) {
            expect(example.startsWith(`note.${name}(`), example).toBe(true);
            expect(searchService.validateSearchQuery(example), example).toBeNull();
        }
    });
});

describe("readFunctionArguments", () => {
    it("gives a value for each side of an unquoted comma, and null for an omitted one", () => {
        const rows: [ string, (string | null)[] | null ][] = [
            [ "note.a()", [] ],
            [ "note.a( )", [] ],
            [ "note.a(1)", [ "1" ] ],
            [ "note.a(1,,\"works\")", [ "1", null, "works" ] ],
            [ "note.a( 1 , , \"Works\" )", [ "1", null, "works" ] ],
            [ "note.a(,)", [ null, null ] ],
            [ "note.a(,x)", [ null, "x" ] ],
            [ "note.a(x,)", [ "x", null ] ],
            [ "note.a(,,,)", [ null, null, null, null ] ],
            [ "note.a(\"\")", [ "" ] ],
            [ "note.a(\"\", '')", [ "", "" ] ],
            [ "note.a(\"x, y\", 'z')", [ "x, y", "z" ] ],
            [ "note.a(\",\")", [ "," ] ],
            [ "note.a(x\\,y)", [ "x,y" ] ],
            [ "note.a(today-1, -2)", [ "today-1", "-2" ] ],
            [ "note.a(a b,c   d)", [ "a b", "c d" ] ],
            [ "note.a(#x, ~y, note.title)", [ "#x", "~y", "note.title" ] ],
            [ "note.a((x))", null ],
            [ "note.a(x, (y))", null ]
        ];
        for (const [ query, args ] of rows) {
            expect(argumentsOf(query), query).toEqual(args);
        }
    });

    it("joins the tokens of a value back as they were written, in lower case", () => {
        const rows: [ string, string ][] = [
            [ "2026-12-01", "2026-12-01" ],
            [ "2026-12-01 -> 2026-12-09", "2026-12-01 -> 2026-12-09" ],
            [ "2026-12-01 12:00 -> 2026-12-09", "2026-12-01 12:00 -> 2026-12-09" ],
            [ "TODAY -> TODAY+6", "today -> today+6" ],
            [ "2026-12-01->2026-12-09", "2026-12-01->2026-12-09" ],
            [ "2026-12-01 12:00→2026-12-09", "2026-12-01 12:00→2026-12-09" ],
            [ "today -> today + 6", "today -> today + 6" ],
            [ "2026-12-01T12:00", "2026-12-01t12:00" ],
            [ "  TODAY\n->\tTODAY+6 ", "today -> today+6" ]
        ];
        for (const [ written, text ] of rows) {
            expect(argumentsOf(`note.a(${written})`), written).toEqual([ text ]);
            expect(parseDateRange(text, CLOCK), written)
                .toEqual(parseDateRange(written.trim(), CLOCK));
        }
    });

    it("joins the quoting forms of a range, and reads only those that the lexer keeps", () => {
        const rows: [ string, string, boolean ][] = [
            [ "\"2026-12-01 -> 2026-12-09\"", "2026-12-01 -> 2026-12-09", true ],
            [ "\"2026-12-01 → 2026-12-09\"", "2026-12-01 → 2026-12-09", true ],
            [ "\"2026-12-01\"->\"2026-12-09\"", "2026-12-01 -> 2026-12-09", true ],
            [ "\"2026-12-01\" -> \"2026-12-09\"", "2026-12-01 -> 2026-12-09", true ],
            [ "\"2026-12-01\" → \"2026-12-09\"", "2026-12-01 → 2026-12-09", true ],
            [ "\"2026-12-01\"→ \"2026-12-09\"", "2026-12-01 → 2026-12-09", true ],
            [ "\"2026-12-01\"->2026-12-09", "2026-12-01 ->2026-12-09", true ],
            [ "\"2026-12-01\"→2026-12-09", "2026-12-01 →2026-12-09", true ],
            [ "2026-12-01->\"2026-12-09\"", "2026-12-01-> 2026-12-09", true ],
            [ "\"2026-12-01\"→\"2026-12-09\"", "2026-12-01 →\"2026-12-09\"", false ],
            [ "\"2026-12-01\" →\"2026-12-09\"", "2026-12-01 →\"2026-12-09\"", false ],
            [ "2026-12-01→\"2026-12-09\"", "2026-12-01→\"2026-12-09\"", false ]
        ];
        const expected = parseDateRange("2026-12-01 -> 2026-12-09", CLOCK);
        for (const [ written, text, isRange ] of rows) {
            expect(argumentsOf(`note.a(${written})`), written).toEqual([ text ]);
            expect(parseDateRange(text, CLOCK), written)
                .toEqual(isRange ? expected : { fault: "unreadable" });
        }
    });

    it("joins tokens without indices with spaces", () => {
        expect(readFunctionArguments([
            { token: "today" }, { token: "->" }, { token: "today" }, { token: "," }, { token: "x" }
        ])).toEqual([ "today -> today", "x" ]);
    });
});

describe("usesSearchFunction", () => {
    it("finds a function wherever the parser reads one, with or without its parentheses", () => {
        for (const query of [
            "note.isEditedOn(TODAY)", "note.ISEDITEDON(TODAY)", "~event.hasReminderFor(TODAY)",
            "note.parents.isEditedOn(TODAY)", "note.children.children.isEditedOn(TODAY)",
            "~event.parents.isEditedOn(TODAY)", "#scope and not(note.isEditedOn(TODAY",
            "#scope and (note.isEditedOn(TODAY", "note.foo = 1 and note.isEditedOn(TODAY)",
            "note.isEditedOn(TODAY) and note.foo = 1", "note.relations.labels.isEditedOn(x)",
            "note.relations.relations.isEditedOn(x)", "~labels.isEditedOn(x)",
            "~relations.isEditedOn(x)", "note.\"isEditedOn\"(x)", "note.'isEditedOn'(x)",
            "#scope and note.isEditedOn(TODAY) orderBy note.isEditedOn",
            "#x = limit and note.isEditedOn(TODAY)", "#x = orderby and note.isEditedOn(TODAY)",
            "note.labels.limit = x and note.foo = 1 and note.isEditedOn(TODAY)",
            "note.labels.orderby = x and note.foo = 1 and note.isEditedOn(TODAY)",
            "note.relations.limit.title = x and note.isEditedOn(TODAY)",
            "note.relations.orderby.isEditedOn(x)", "#limit and note.isEditedOn(TODAY)",
            "(#a orderBy #b) and note.isEditedOn(TODAY)",
            "#scope = ')' and note.isEditedOn(TODAY) orderBy note.isEditedOn(x)",
            "#scope or note.isEditedOn", "note.isEditedOn", "note.isEditedOn = TODAY",
            "note.isEditedOn (TODAY)",
            // A name that is no function is still a call when parentheses follow it.
            "note.foo(x)", "note.parents.foo(x)", "~rel.foo(1,,\"works\")", "note.title(x)",
            "note.parents(#a)", "note.labels(x)", "note.relations.x.foo(1)",
            // A stray operator or dot, and an operator after a relation, leave the next token a
            // clause; the offset of a date keyword belongs to its value.
            "note.foo = 1 and = note.isEditedOn(TODAY)",
            "note.foo = 1 and . note.isEditedOn(TODAY)",
            "note.foo = 1 and ~rel = note.isEditedOn(TODAY)",
            "note.relations.x = note.isEditedOn(TODAY)",
            "#x = today - limit and note.foo = 1 and note.isEditedOn(TODAY)",
            "#x = today - note.isEditedOn(TODAY)", "note.foo = 1 and # = note.isEditedOn(TODAY)"
        ]) {
            expect(uses(query), query).toBe(true);
        }
    });

    it("finds none in a label, a relation, a value, full text or the sort keys", () => {
        for (const query of [
            "note.labels.isEditedOn = off", "note.parents.labels.hasReminderFor = x",
            "note.relations.isEditedOn.title = x", "note.relations.labels.title = x",
            "note.labels.labels = x", "~isEditedOn.title = x", "\"note.isEditedOn(TODAY)\"",
            "#x = \"note.isEditedOn(TODAY)\"", "note.title = a.isEditedOn(TODAY)",
            "note.title = 'note.isEditedOn(TODAY)'", "#x = labels", "#x = relations.isEditedOn",
            "#x = 'relations.labels.isEditedOn'", "#x = note.isEditedOn(TODAY)", "isEditedOn",
            "#isEditedOn", "#isEditedOn and note.foo = 1", "#isEditedOn.x = 1",
            "#isEditedOn = off", "#isEditedOn(TODAY)", "~isEditedOn(TODAY)", "#a→b",
            "#scope orderBy note.isEditedOn(TODAY)",
            "#scope orderBy note.title, note.isEditedOn desc limit 10",
            "#scope and note.labels.limit = x orderBy note.isEditedOn(TODAY)",
            "#scope = ')' orderBy note.isEditedOn(TODAY)",
            "#scope = \")\" orderBy note.isEditedOn(TODAY)", "(#a) orderBy note.isEditedOn(TODAY)",
            "(#a = ')' orderBy note.isEditedOn(TODAY)", "#a) orderBy note.isEditedOn(TODAY)",
            "#scope limit 5", "note.title = x", "note.relations.x(1)",
            "#x = \"today\" - limit note.isEditedOn(TODAY)", "#!x = note.isEditedOn(TODAY)",
            "note.labels.x = note.isEditedOn(TODAY)", "~rel.title = note.isEditedOn(TODAY)",
            "note.content = today - limit note.isEditedOn(TODAY)"
        ]) {
            expect(uses(query), query).toBe(false);
        }
    });
});

describe("a call in a query", () => {
    beforeEach(() => {
        resetTree();
        makeLabel(makeNote("scoped").noteId, "scope", "", 0);
    });

    it("reads a call on every path, in any case and with any spacing", () => {
        for (const query of [
            "note.isEditedOn(TODAY)", "note.isEditedOn (TODAY)", "note.isEditedOn( today )",
            "NOTE.ISEDITEDON(TODAY)", "note.isEditedOn\n(\nTODAY\n)", "note.\"isEditedOn\"(TODAY)",
            "note.parents.isEditedOn(TODAY)", "note.children.hasReminderFor(TODAY)",
            "note.ancestors.isEditedOn(TODAY)", "~author.isEditedOn(TODAY)",
            "note.relations.author.isEditedOn(TODAY)", "#scope and not(note.isEditedOn(TODAY))",
            "#scope or (note.isEditedOn(TODAY) and note.hasReminderFor(TODAY))",
            "note.isEditedOn(TODAY) #scope", "note.isEditedOn(TODAY) note.title = x",
            "note.isEditedOn(TODAY) (#a or #b)", "note.isEditedOn(TODAY) not(#scope)",
            "note.isEditedOn(TODAY) orderBy note.title limit 5", "text note.isEditedOn(TODAY)"
        ]) {
            expect(searchService.validateSearchQuery(query), query).toBeNull();
        }
    });

    it("gives the function its arguments, with null for an omitted one", () => {
        const [ isEditedOn ] = FUNCTIONS;
        const build = vi.spyOn(isEditedOn, "build").mockReturnValue(null);
        const context = new SearchContext();

        searchService.findResultsWithQuery("#scope and note.isEditedOn(1,,\"works\")", context);
        expect(build).toHaveBeenCalledExactlyOnceWith({
            searchFunction: isEditedOn, args: [ "1", null, "works" ], searchContext: context,
            reminders: expect.anything()
        });
        expect(context.strictClauseCount).toBe(1);
    });

    it("finds no note for every refusal of a call, with its text", () => {
        const rows: [ string, string ][] = [
            [ "note.isEditedOm(TODAY)", ERRORS.unknown("iseditedom") ],
            [ "note.title(x)", ERRORS.unknown("title") ],
            [ "note.parents(#scope)", ERRORS.unknown("parents") ],
            [ "~author.a(1,,\"works\")", ERRORS.unknown("a") ],
            [ "#scope or note.isEditedOm(TODAY)", ERRORS.unknown("iseditedom") ],
            [ "note.isEditedOn(2026-12-01, 2026-12-17)", ERRORS.oneDate("isEditedOn",
                "note.isEditedOn(2026-12-01 -> 2026-12-17)") ],
            [ "note.hasReminderFor(today, \"today + 6\")", ERRORS.oneDate("hasReminderFor",
                "note.hasReminderFor(TODAY -> TODAY + 6)") ]
        ];
        for (const { name, example } of FUNCTIONS) {
            rows.push(
                [ `note.${name}`, ERRORS.notCalled(name, example) ],
                [ `note.${name} = TODAY`, ERRORS.notCalled(name, example) ],
                [ `note.${name} >= TODAY`, ERRORS.notCalled(name, example) ],
                [ `note.${name} TODAY`, ERRORS.notCalled(name, example) ],
                [ `note.${name} and #scope`, ERRORS.notCalled(name, example) ],
                [ `note.${name}(TODAY) = true`, ERRORS.compared(name, "=") ],
                [ `note.${name}(TODAY) != 1`, ERRORS.compared(name, "!=") ],
                [ `note.${name}(TODAY) *=* x`, ERRORS.compared(name, "*=*") ],
                [ `note.${name}((TODAY))`, ERRORS.parentheses(name) ],
                [ `note.${name}(TODAY -> (TODAY+1))`, ERRORS.parentheses(name) ],
                [ `note.${name}()`, ERRORS.missing(name, example) ],
                [ `note.${name}( )`, ERRORS.missing(name, example) ],
                [ `note.${name}("")`, ERRORS.missing(name, example) ],
                [ `note.${name}(" ")`, ERRORS.missing(name, example) ],
                [ `note.${name}(,)`, ERRORS.oneDate(name, example) ],
                [ `note.${name}(TODAY,)`, ERRORS.oneDate(name, example) ],
                [ `note.${name}(TODAY,,TODAY+1)`, ERRORS.oneDate(name, example) ],
                [ `note.${name}(tomorrow)`, ERRORS.dates("TOMORROW", example) ],
                [ `note.${name}(2026-02-30)`, ERRORS.dates("2026-02-30", example) ],
                [ `note.${name}(TODAY meeting)`, ERRORS.dates("TODAY MEETING", example) ],
                [ `note.${name}(#scope)`, ERRORS.dates("#SCOPE", example) ],
                [ `note.${name}(2026-12-09 -> 2026-12-01)`,
                    ERRORS.endBeforeStart("2026-12-09 -> 2026-12-01") ],
                [ `#scope and not(note.${name}(2026-02-30))`, ERRORS.dates("2026-02-30", example) ],
                [ `#scope or note.${name}(2026-02-30)`, ERRORS.dates("2026-02-30", example) ],
                [ `~author.${name}(2026-02-30)`, ERRORS.dates("2026-02-30", example) ],
                [ `note.parents.${name}(2026-02-30)`, ERRORS.dates("2026-02-30", example) ]
            );
        }
        for (const [ query, error ] of rows) {
            expect(find(query), query).toEqual({ noteIds: [], error });
            expect(searchService.validateSearchQuery(query), query).toBe(error);
        }
    });

    it("finds no note for an error elsewhere in a query that calls a function", () => {
        const rows: [ string, string ][] = [
            [ "#scope and not(note.isEditedOn(TODAY)", ERRORS.brackets ],
            [ "#scope and (note.isEditedOn(TODAY", ERRORS.brackets ],
            [ "note.isEditedOn(TODAY", ERRORS.brackets ],
            [ "note.foo = 1 and note.isEditedOn(TODAY)", "Unrecognized note property \"foo\"" ],
            [ "note.isEditedOn(TODAY) and note.foo = 1", "Unrecognized note property \"foo\"" ],
            [ "note.isEditedOn(2001 -> YEAR) or note.content >= x", "operator >= given" ],
            [ "#scope and note.isEditedOn(2001 -> YEAR).title = x", "\".\" is not a valid" ],
            [ "#scope and note.isEditedOn(2001 -> YEAR) orderBy note.isEditedOn",
                "Unrecognized property specifier iseditedon" ]
        ];
        for (const [ query, error ] of rows) {
            const { noteIds, error: reported } = find(query);
            expect(noteIds, query).toEqual([]);
            expect(reported, query).toContain(error);
        }
    });

    it("keeps what a query without a call returns, error and notes", () => {
        const everyNote = [ "root", "scoped" ];
        expect(find("#scope and (#x")).toEqual({ noteIds: everyNote, error: ERRORS.brackets });
        expect(find("#scope orderBy note.isEditedOn")).toEqual({
            noteIds: [ "scoped" ], error: "Unrecognized property specifier iseditedon"
        });
        const labelled = find("note.labels.isEditedOn = off and note.foo = 1");
        expect(labelled.noteIds).toEqual(everyNote);
        expect(labelled.error).toContain("Unrecognized note property \"foo\"");
        // A label or a relation with the name of a function is no call.
        expect(find("#isEditedOn or #scope")).toEqual({ noteIds: [ "scoped" ], error: null });
    });
});

/** The arguments of the call `note.a(...)` in a query, as the parser reads them. */
function argumentsOf(query: string) {
    const group = handleParens(lex(query).expressionTokens).find((token) => Array.isArray(token));
    if (!Array.isArray(group)) {
        throw new Error(`${query} has no parentheses.`);
    }
    return readFunctionArguments(group);
}

function uses(query: string) {
    return usesSearchFunction(lex(query).expressionTokens);
}

/** Searches as the routes do, and gives the note IDs in order of ID with the first error. */
function find(query: string) {
    const context = new SearchContext();
    const noteIds = searchService.findResultsWithQuery(query, context)
        .map(({ noteId }) => noteId).sort();
    return { noteIds, error: context.getError() };
}
