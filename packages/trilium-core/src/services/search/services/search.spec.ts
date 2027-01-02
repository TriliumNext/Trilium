import {
    CANVAS_LIBRARY_MIME, CANVAS_LIBRARY_QUERY, type NoteRow, type NoteType
} from "@triliumnext/commons";
import i18next from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import searchService from "./search.js";
import BAttribute from "../../../becca/entities/battribute.js";
import BNote from "../../../becca/entities/bnote.js";
import BBranch from "../../../becca/entities/bbranch.js";
import SearchContext from "../search_context.js";
import SearchResult from "../search_result.js";
import dateUtils from "../../utils/date.js";
import becca from "../../../becca/becca.js";
import becca_service from "../../../becca/becca_service.js";
import config from "../../config.js";
import { getContext } from "../../context.js";
import hoistedNoteService from "../../hoisted_note.js";
import { getLog } from "../../log.js";
import noteService from "../../notes.js";
import optionService from "../../options.js";
import protectedSessionService from "../../protected_session.js";
import scriptService from "../../script.js";
import { encodeUtf8 } from "../../utils/binary.js";
import { findNoteByTitle, note, NoteBuilder } from "../../../test/becca_mocking.js";

const PROTECTED_KEY = encodeUtf8("0123456789abcdef"); // exactly 16 bytes

describe("Search", () => {
    let rootNote: any;

    beforeEach(() => {
        becca.reset();

        rootNote = new NoteBuilder(new BNote({ noteId: "root", title: "root", type: "text" }));
        new BBranch({
            branchId: "none_root",
            noteId: "root",
            parentNoteId: "none",
            notePosition: 10
        });
    });

    it("simple path match", () => {
        rootNote.child(note("Europe").child(note("Austria")));

        const searchContext = new SearchContext();
        const searchResults = searchService.findResultsWithQuery("europe austria", searchContext);

        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();
    });

    it("runs a query whose expression part opens with a parenthesis", () => {
        rootNote
            .child(note("Alpha").label("a"))
            .child(note("Beta").label("b"))
            .child(note("Gamma"));

        const titles = (query: string) => {
            const searchContext = new SearchContext();
            const results = searchService.findResultsWithQuery(query, searchContext);
            expect(searchContext.error).toBeNull();
            return results.map((r) => becca.notes[r.noteId].title).sort();
        };

        expect(titles("(#a OR #b)")).toEqual([ "Alpha", "Beta" ]);
        expect(titles("(note.title = 'Alpha')")).toEqual([ "Alpha" ]);
        expect(titles("(#a) OR (#b)")).toEqual([ "Alpha", "Beta" ]);
        expect(titles("alpha (#a OR #b)")).toEqual([ "Alpha" ]);
    });

    it("normal search looks also at attributes", () => {
        const austria = note("Austria");
        const vienna = note("Vienna");

        rootNote.child(austria.relation("capital", vienna.note)).child(vienna.label("inhabitants", "1888776"));

        const searchContext = new SearchContext();
        let searchResults = searchService.findResultsWithQuery("capital", searchContext);

        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("inhabitants", searchContext);

        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Vienna")).toBeTruthy();
    });

    it("normal search looks also at type and mime", () => {
        rootNote.child(note("Effective Java", { type: "book", mime: "" })).child(note("Hello World.java", { type: "code", mime: "text/x-java" }));

        const searchContext = new SearchContext();
        let searchResults = searchService.findResultsWithQuery("book", searchContext);

        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Effective Java")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("text", searchContext); // should match mime

        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Hello World.java")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("java", searchContext);

        expect(searchResults.length).toEqual(2);
    });

    it("only end leafs are results", () => {
        rootNote.child(note("Europe").child(note("Austria")));

        const searchContext = new SearchContext();
        const searchResults = searchService.findResultsWithQuery("europe", searchContext);

        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Europe")).toBeTruthy();
    });

    it("only end leafs are results", () => {
        rootNote.child(note("Europe").child(note("Austria").label("capital", "Vienna")));

        const searchContext = new SearchContext();

        const searchResults = searchService.findResultsWithQuery("Vienna", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();
    });

    it("label comparison with short syntax", () => {
        rootNote.child(note("Europe").child(note("Austria").label("capital", "Vienna")).child(note("Czech Republic").label("capital", "Prague")));

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery("#capital=Vienna", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();

        // case sensitivity:
        searchResults = searchService.findResultsWithQuery("#CAPITAL=VIENNA", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("#caPItal=vienNa", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();
    });

    it("label comparison with a comma in a quoted value", () => {
        rootNote.child(note("Eiffel Tower").label("geolocation", "48.8583,2.2945")).child(note("Charles Bridge").label("geolocation", "50.0865,14.4114"));

        const searchContext = new SearchContext();

        // The Geo Map manual documents exactly this form; the lexer used to strip the comma
        // inside the quotes, so the stored value could never be matched (#11132).
        let searchResults = searchService.findResultsWithQuery('#geolocation="48.8583,2.2945"', searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Eiffel Tower")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("#geolocation='50.0865,14.4114'", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Charles Bridge")).toBeTruthy();

        // A quoted value that matches no stored value still returns nothing.
        searchResults = searchService.findResultsWithQuery('#geolocation="48.8583"', searchContext);
        expect(searchResults.length).toEqual(0);
    });

    it("label comparison with full syntax", () => {
        rootNote.child(note("Europe").child(note("Austria").label("capital", "Vienna")).child(note("Czech Republic").label("capital", "Prague")));

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery("# note.labels.capital=Prague", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Czech Republic")).toBeTruthy();
    });

    it("label comparison after #template leaves out notes created from the template", () => {
        const template = note("Part template").label("template").label("note_type", "group_part");
        rootNote.child(template).child(note("Part").relation("template", template.note));

        for (const query of [
            "#template and #note_type=group_part",
            "note.labels.template and note.labels.note_type=group_part"
        ]) {
            const searchResults = searchService.findResultsWithQuery(query, new SearchContext());
            expect(searchResults.map((r) => becca.notes[r.noteId]?.title)).toEqual(["Part template"]);
        }
    });

    it("numeric label comparison", () => {
        rootNote.child(note("Europe")
                .label("country", "", true)
                .child(note("Austria").label("population", "8859000"))
                .child(note("Czech Republic").label("population", "10650000"))
        );

        const searchContext = new SearchContext();

        const searchResults = searchService.findResultsWithQuery("#country #population >= 10000000", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Czech Republic")).toBeTruthy();
    });

    it("inherited label comparison", () => {
        rootNote.child(note("Europe").label("country", "", true).child(note("Austria")).child(note("Czech Republic")));

        const searchContext = new SearchContext();

        const searchResults = searchService.findResultsWithQuery("austria #country", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();
    });

    it("compares and orders by the default of a label, whatever the display language", () => {
        rootNote
            .child(note("Austria").label("capital", "Vienna").label("locale:ro:capital", "Alba"))
            .child(note("Czech Republic").label("capital", "Prague"));
        const search = (query: string) => searchService
            .findResultsWithQuery(query, new SearchContext())
            .map(({ noteId }) => becca.getNoteOrThrow(noteId).title);

        const language = i18next.language;
        i18next.language = "ro";
        const results = [
            "#capital=Vienna", "#capital=Alba", "#locale:ro:capital=Alba",
            "#capital orderBy #capital"
        ].map(search);
        i18next.language = language;

        expect(results).toEqual([
            [ "Austria" ], [], [ "Austria" ], [ "Czech Republic", "Austria" ]
        ]);
    });

    it("numeric label comparison fallback to string comparison", () => {
        // dates should not be coerced into numbers which would then give wrong numbers

        rootNote.child(note("Europe")
                .label("country", "", true)
                .child(note("Austria").label("established", "1955-07-27"))
                .child(note("Czech Republic").label("established", "1993-01-01"))
                .child(note("Hungary").label("established", "1920-06-04"))
        );

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery('#established <= "1955-01-01"', searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Hungary")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery('#established > "1955-01-01"', searchContext);
        expect(searchResults.length).toEqual(2);
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();
        expect(findNoteByTitle(searchResults, "Czech Republic")).toBeTruthy();
    });

    it("smart date comparisons", () => {
        // dates should not be coerced into numbers which would then give wrong numbers

        rootNote.child(note("My note", { dateCreated: dateUtils.localNowDateTime() })
                .label("year", new Date().getFullYear().toString())
                .label("month", dateUtils.localNowDate().substr(0, 7))
                .label("date", dateUtils.localNowDate())
                .label("dateTime", dateUtils.localNowDateTime())
        );

        const searchContext = new SearchContext();

        function test(query: string, expectedResultCount: number) {
            const searchResults = searchService.findResultsWithQuery(query, searchContext);
            expect(searchResults.length, `Searching for '${query}' unexpectedly returned ${Number(searchResults?.length)} instead of ${expectedResultCount} results. SearchResult: '${JSON.stringify(searchResults)}'`)
                .toEqual(expectedResultCount);

            if (expectedResultCount === 1) {
                expect(findNoteByTitle(searchResults, "My note")).toBeTruthy();
            }
        }

        test("#year = YEAR", 1);
        test("#year = 'YEAR'", 0);
        test("#year >= YEAR", 1);
        test("#year <= YEAR", 1);
        test("#year < YEAR+1", 1);
        test("#year < YEAR + 1", 1);
        test("#year < year + 1", 1);
        test("#year > YEAR+1", 0);

        test("#month = MONTH", 1);
        test("#month = month", 1);
        test("#month = 'MONTH'", 0);

        test("note.dateCreated =* month", 2);

        test("#date = TODAY", 1);
        test("#date = today", 1);
        test("#date = 'today'", 0);
        test("#date > TODAY", 0);
        test("#date > TODAY-1", 1);
        test("#date > TODAY - 1", 1);
        test("#date < TODAY+1", 1);
        test("#date < TODAY + 1", 1);
        test("#date < 'TODAY + 1'", 1);

        test("#dateTime <= NOW+10", 1);
        test("#dateTime <= NOW + 10", 1);
        test("#dateTime < NOW-10", 0);
        test("#dateTime >= NOW-10", 1);
        test("#dateTime < NOW-10", 0);
    });

    it("logical or", () => {
        rootNote.child(note("Europe")
                .label("country", "", true)
                .child(note("Austria").label("languageFamily", "germanic"))
                .child(note("Czech Republic").label("languageFamily", "slavic"))
                .child(note("Hungary").label("languageFamily", "finnougric"))
        );

        const searchContext = new SearchContext();

        const searchResults = searchService.findResultsWithQuery("#languageFamily = slavic OR #languageFamily = germanic", searchContext);
        expect(searchResults.length).toEqual(2);
        expect(findNoteByTitle(searchResults, "Czech Republic")).toBeTruthy();
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();
    });

    it("leading = operator for exact match", () => {
        rootNote
            .child(note("Example Note").label("type", "document"))
            .child(note("Examples of Usage").label("type", "tutorial"))
            .child(note("Sample").label("type", "example"));

        const searchContext = new SearchContext();

        // Using leading = for exact word match - should find notes containing the exact word "example"
        let searchResults = searchService.findResultsWithQuery("=example", searchContext);
        expect(searchResults.length).toEqual(2); // "Example Note" and "Sample" (has label "example")
        expect(findNoteByTitle(searchResults, "Example Note")).toBeTruthy();
        expect(findNoteByTitle(searchResults, "Sample")).toBeTruthy();

        // Without =, it should find all notes containing "example" (substring match)
        searchResults = searchService.findResultsWithQuery("example", searchContext);
        expect(searchResults.length).toEqual(3); // All notes

        // = operator should not match partial words
        searchResults = searchService.findResultsWithQuery("=examples", searchContext);
        expect(searchResults.length).toEqual(1); // Only "Examples of Usage"
        expect(findNoteByTitle(searchResults, "Examples of Usage")).toBeTruthy();
    });

    it("leading = operator for exact match - comprehensive title tests", () => {
        // Create notes with varying titles to test exact vs contains matching
        rootNote
            .child(note("testing"))
            .child(note("testing123"))
            .child(note("My testing notes"))
            .child(note("123testing"))
            .child(note("test"));

        const searchContext = new SearchContext();

        // Test 1: Exact word match with leading = should find notes containing the exact word "testing"
        let searchResults = searchService.findResultsWithQuery("=testing", searchContext);
        expect(searchResults.length).toEqual(2); // "testing" and "My testing notes" (word boundary)
        expect(findNoteByTitle(searchResults, "testing")).toBeTruthy();
        expect(findNoteByTitle(searchResults, "My testing notes")).toBeTruthy();

        // Test 2: Without =, it should find all notes containing "testing" (substring contains behavior)
        searchResults = searchService.findResultsWithQuery("testing", searchContext);
        expect(searchResults.length).toEqual(4); // All notes with "testing" substring

        // Test 3: Exact match should only find the exact composite word
        searchResults = searchService.findResultsWithQuery("=testing123", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "testing123")).toBeTruthy();

        // Test 4: Exact match should only find the exact composite word
        searchResults = searchService.findResultsWithQuery("=123testing", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "123testing")).toBeTruthy();

        // Test 5: Verify that "test" doesn't match "testing" with exact search
        searchResults = searchService.findResultsWithQuery("=test", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "test")).toBeTruthy();
    });

    it("leading = operator with quoted phrases", () => {
        rootNote
            .child(note("exact phrase"))
            .child(note("exact phrase match"))
            .child(note("this exact phrase here"))
            .child(note("phrase exact"));

        const searchContext = new SearchContext();

        // Test 1: With = and quotes, treat as exact phrase match (consecutive words in order)
        let searchResults = searchService.findResultsWithQuery("='exact phrase'", searchContext);
        // Should match only notes containing the exact phrase "exact phrase"
        expect(searchResults.length).toEqual(3); // Only notes with consecutive "exact phrase"
        expect(findNoteByTitle(searchResults, "exact phrase")).toBeTruthy();
        expect(findNoteByTitle(searchResults, "exact phrase match")).toBeTruthy();
        expect(findNoteByTitle(searchResults, "this exact phrase here")).toBeTruthy();

        // Test 2: Without =, quoted phrase should find substring/contains matches
        searchResults = searchService.findResultsWithQuery("'exact phrase'", searchContext);
        expect(searchResults.length).toEqual(3); // All notes containing the phrase substring
        expect(findNoteByTitle(searchResults, "exact phrase")).toBeTruthy();
        expect(findNoteByTitle(searchResults, "exact phrase match")).toBeTruthy();
        expect(findNoteByTitle(searchResults, "this exact phrase here")).toBeTruthy();

        // Test 3: Verify word order matters with exact phrase matching
        searchResults = searchService.findResultsWithQuery("='phrase exact'", searchContext);
        expect(searchResults.length).toEqual(1); // Only "phrase exact" matches
        expect(findNoteByTitle(searchResults, "phrase exact")).toBeTruthy();
    });

    it("leading = operator case sensitivity", () => {
        rootNote
            .child(note("TESTING"))
            .child(note("testing"))
            .child(note("Testing"))
            .child(note("TeStiNg"));

        const searchContext = new SearchContext();

        // Exact match should be case-insensitive (based on lex.ts line 4: str.toLowerCase())
        let searchResults = searchService.findResultsWithQuery("=testing", searchContext);
        expect(searchResults.length).toEqual(4); // All variants of "testing"

        searchResults = searchService.findResultsWithQuery("=TESTING", searchContext);
        expect(searchResults.length).toEqual(4); // All variants

        searchResults = searchService.findResultsWithQuery("=Testing", searchContext);
        expect(searchResults.length).toEqual(4); // All variants

        searchResults = searchService.findResultsWithQuery("=TeStiNg", searchContext);
        expect(searchResults.length).toEqual(4); // All variants
    });

    it("leading = operator with special characters", () => {
        rootNote
            .child(note("test-note"))
            .child(note("test_note"))
            .child(note("test.note"))
            .child(note("test note"))
            .child(note("testnote"));

        const searchContext = new SearchContext();

        // Each exact match should only find its specific variant (compound words are treated as single words)
        let searchResults = searchService.findResultsWithQuery("=test-note", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "test-note")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("=test_note", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "test_note")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("=test.note", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "test.note")).toBeTruthy();

        // For phrases with spaces, use quotes to keep them together
        // With exact phrase matching, this finds notes with the consecutive phrase
        searchResults = searchService.findResultsWithQuery("='test note'", searchContext);
        expect(searchResults.length).toEqual(1); // Only "test note" has the exact phrase
        expect(findNoteByTitle(searchResults, "test note")).toBeTruthy();

        // Without quotes, "test note" is tokenized as two separate tokens
        // and will be treated as an exact phrase search with = operator
        searchResults = searchService.findResultsWithQuery("=test note", searchContext);
        expect(searchResults.length).toEqual(1); // Only "test note" has the exact phrase

        // Without =, should find all matches containing "test" substring
        searchResults = searchService.findResultsWithQuery("test", searchContext);
        expect(searchResults.length).toEqual(5);
    });

    it("a # inside a full-text word is searched literally", () => {
        rootNote
            .child(note("Learning C# basics"))
            .child(note("C basics").label("book"));

        const searchContext = new SearchContext();
        const literal = searchService.findResultsWithQuery("c# basics", searchContext);
        expect(searchContext.error).toBeNull();
        expect(literal.map((r) => becca.notes[r.noteId].title)).toEqual(["Learning C# basics"]);

        expect(searchService.findResultsWithQuery("basics#book", new SearchContext())).toEqual([]);
    });

    it("exact word search matches a content word wrapped in punctuation (#10616)", () => {
        // The note body contains "(sync)" (parenthesised). Exact-word search for
        // "sync" must still find it, because content tokenization strips boundary
        // punctuation so "(sync)" tokenizes to the word "sync". The title
        // deliberately omits the word so the match comes from the body.
        const guide = getContext().init(() => noteService.createNewNote({
            parentNoteId: "root",
            title: "Networking Guide",
            content: "see (sync) mode",
            type: "text"
        }).note);

        const searchContext = new SearchContext();
        const searchResults = searchService.findResultsWithQuery("=sync", searchContext);

        expect(searchResults.length).toEqual(1);
        expect(searchResults[0].noteId).toEqual(guide.noteId);
    });

    it("refuses the regex operator when the search context disallows it", () => {
        const target = getContext().init(() => {
            const { note: created } = noteService.createNewNote({
                parentNoteId: "root",
                title: "Regex target",
                content: "aaaa body",
                type: "text"
            });
            created.setLabel("code", "abc");
            return created;
        });

        const queries = [
            "note.content %= 'a+ body'",
            "#code %= 'a.c'",
            "note.title %= '^Regex'",
            "#code = x OR (note.content %= 'body')",
            "#code '%=' 'a.c'"
        ];
        for (const query of queries) {
            const allowed = new SearchContext();
            expect(searchService.findResultsWithQuery(query, allowed).map((r) => r.noteId), query)
                .toContain(target.noteId);

            const refused = new SearchContext({ allowRegex: false });
            expect(searchService.findResultsWithQuery(query, refused), query).toEqual([]);
            expect(refused.getError(), query).toContain("%=");
        }
    });

    it("fuzzy operator queries (~=) match note properties, labels and relations end-to-end (#9426)", () => {
        const tolkienAuthor = note("Tolkien");
        const booksNote = note("Books")
            .label("title", "Books")
            .label("book", "Tolkien")
            .relation("author", tolkienAuthor.note);
        rootNote.child(booksNote).child(tolkienAuthor);

        const searchContext = new SearchContext();

        // note.property ~= value
        expect(findNoteByTitle(searchService.findResultsWithQuery("note.title ~= books", searchContext), "Books")).toBeTruthy();
        // #label ~= value
        expect(findNoteByTitle(searchService.findResultsWithQuery("#title ~= books", searchContext), "Books")).toBeTruthy();
        expect(findNoteByTitle(searchService.findResultsWithQuery("#book ~= tolkien", searchContext), "Books")).toBeTruthy();
        // ~relation.property ~= value
        expect(findNoteByTitle(searchService.findResultsWithQuery("~author.title ~= tolkien", searchContext), "Books")).toBeTruthy();
    });

    it("fuzzy attribute search", () => {
        rootNote.child(note("Europe")
                .label("country", "", true)
                .child(note("Austria").label("languageFamily", "germanic"))
                .child(note("Czech Republic").label("languageFamily", "slavic"))
        );

        let searchContext = new SearchContext({ fuzzyAttributeSearch: false });

        let searchResults = searchService.findResultsWithQuery("#language", searchContext);
        expect(searchResults.length).toEqual(0);

        searchResults = searchService.findResultsWithQuery("#languageFamily=ger", searchContext);
        expect(searchResults.length).toEqual(0);

        searchContext = new SearchContext({ fuzzyAttributeSearch: true });

        searchResults = searchService.findResultsWithQuery("#language", searchContext);
        expect(searchResults.length).toEqual(2);

        searchResults = searchService.findResultsWithQuery("#languageFamily=ger", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();
    });

    it("filter by note property", () => {
        rootNote.child(note("Europe").child(note("Austria")).child(note("Czech Republic")));

        const searchContext = new SearchContext();

        const searchResults = searchService.findResultsWithQuery("# note.title =* czech", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Czech Republic")).toBeTruthy();
    });

    it("filter by note's parent", () => {
        rootNote
            .child(note("Europe")
                    .child(note("Austria"))
                    .child(note("Czech Republic").child(note("Prague")))
            )
            .child(note("Asia").child(note("Taiwan")));

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery("# note.parents.title = Europe", searchContext);
        expect(searchResults.length).toEqual(2);
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();
        expect(findNoteByTitle(searchResults, "Czech Republic")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("# note.parents.title = Asia", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Taiwan")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("# note.parents.parents.title = Europe", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Prague")).toBeTruthy();
    });

    it("filter by note's ancestor", () => {
        rootNote
            .child(note("Europe")
                    .child(note("Austria"))
                    .child(note("Czech Republic").child(note("Prague").label("city")))
            )
            .child(note("Asia").child(note("Taiwan").child(note("Taipei").label("city"))));

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery("#city AND note.ancestors.title = Europe", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Prague")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("#city AND note.ancestors.title = Asia", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Taipei")).toBeTruthy();
    });

    it("follows links and backlinks, counting user relations and link types but not built-in ones", () => {
        const tolkien = note("Tolkien");
        const essay = note("Essay").relation("internalLink", tolkien.note);
        const book = note("The Hobbit").relation("author", tolkien.note);
        const fromTemplate = note("Created from Tolkien").relation("template", tolkien.note);
        const savedSearch = note("Search under Tolkien", { type: "search" }).relation("ancestor", tolkien.note);
        const imported = note("Imported widget").relation("disabled:widget", tolkien.note);
        rootNote.child(tolkien).child(essay).child(book).child(fromTemplate).child(savedSearch).child(imported);

        const titles = (query: string) => searchService.findResultsWithQuery(query, new SearchContext())
            .map((result) => becca.notes[result.noteId].title)
            .sort();

        expect(titles("note.links.title = Tolkien")).toEqual([ "Essay", "The Hobbit" ]);
        expect(titles(`note.links.noteId = ${tolkien.note.noteId}`)).toEqual([ "Essay", "The Hobbit" ]);
        expect(titles("note.backlinks.title = Essay")).toEqual([ "Tolkien" ]);
        expect(titles("note.backlinks.title = 'Created from Tolkien'")).toEqual([]);
        expect(titles("note.title = Tolkien AND note.backlinks.title *=* o")).toEqual([ "Tolkien" ]);
    });

    it("filter by note's child", () => {
        rootNote
            .child(note("Europe")
                    .child(note("Austria").child(note("Vienna")))
                    .child(note("Czech Republic").child(note("Prague")))
            )
            .child(note("Oceania").child(note("Australia")));

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery("# note.children.title =* Aust", searchContext);
        expect(searchResults.length).toEqual(2);
        expect(findNoteByTitle(searchResults, "Europe")).toBeTruthy();
        expect(findNoteByTitle(searchResults, "Oceania")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("# note.children.title =* Aust AND note.children.title *= republic", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Europe")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("# note.children.children.title = Prague", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Europe")).toBeTruthy();
    });

    it("filter by relation's note properties using short syntax", () => {
        const austria = note("Austria");
        const portugal = note("Portugal");

        rootNote.child(note("Europe")
                .child(austria)
                .child(note("Czech Republic").relation("neighbor", austria.note))
                .child(portugal)
                .child(note("Spain").relation("neighbor", portugal.note))
        );

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery("# ~neighbor.title = Austria", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Czech Republic")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("# ~neighbor.title = Portugal", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Spain")).toBeTruthy();
    });

    it("filter by relation's note properties using long syntax", () => {
        const austria = note("Austria");
        const portugal = note("Portugal");

        rootNote.child(note("Europe")
                .child(austria)
                .child(note("Czech Republic").relation("neighbor", austria.note))
                .child(portugal)
                .child(note("Spain").relation("neighbor", portugal.note))
        );

        const searchContext = new SearchContext();

        const searchResults = searchService.findResultsWithQuery("# note.relations.neighbor.title = Austria", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Czech Republic")).toBeTruthy();
    });

    it("filter by multiple level relation", () => {
        const austria = note("Austria");
        const slovakia = note("Slovakia");
        const italy = note("Italy");
        const ukraine = note("Ukraine");

        rootNote.child(note("Europe")
                .child(austria.relation("neighbor", italy.note).relation("neighbor", slovakia.note))
                .child(note("Czech Republic").relation("neighbor", austria.note).relation("neighbor", slovakia.note))
                .child(slovakia.relation("neighbor", ukraine.note))
                .child(ukraine)
        );

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery("# note.relations.neighbor.relations.neighbor.title = Italy", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(findNoteByTitle(searchResults, "Czech Republic")).toBeTruthy();

        searchResults = searchService.findResultsWithQuery("# note.relations.neighbor.relations.neighbor.title = Ukraine", searchContext);
        expect(searchResults.length).toEqual(2);
        expect(findNoteByTitle(searchResults, "Czech Republic")).toBeTruthy();
        expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();
    });

    it("test note properties", () => {
        const austria = note("Austria");

        austria.relation("myself", austria.note);
        austria.label("capital", "Vienna");
        austria.label("population", "8859000");

        rootNote
            .child(note("Asia"))
            .child(note("Europe").child(austria.child(note("Vienna")).child(note("Sebastian Kurz"))))
            .child(note("Mozart").child(austria));

        austria.note.isProtected = false;
        austria.note.dateCreated = "2020-05-14 12:11:42.001+0200";
        austria.note.dateModified = "2020-05-14 13:11:42.001+0200";
        austria.note.utcDateCreated = "2020-05-14 10:11:42.001Z";
        austria.note.utcDateModified = "2020-05-14 11:11:42.001Z";
        // austria.note.contentLength = 1001;

        const searchContext = new SearchContext();

        function test(propertyName: string, value: string, expectedResultCount: number) {
            const searchResults = searchService.findResultsWithQuery(`# note.${propertyName} = ${value}`, searchContext);
            expect(searchResults.length).toEqual(expectedResultCount);
        }

        test("type", "text", 7);
        test("TYPE", "TEXT", 7);
        test("type", "code", 0);

        test("mime", "text/html", 6);
        test("mime", "application/json", 0);

        test("isProtected", "false", 7);
        test("isProtected", "FALSE", 7);
        test("isProtected", "true", 0);
        test("isProtected", "TRUE", 0);

        test("dateCreated", "'2020-05-14 12:11:42.001+0200'", 1);
        test("dateCreated", "wrong", 0);

        test("dateModified", "'2020-05-14 13:11:42.001+0200'", 1);
        test("dateModified", "wrong", 0);

        test("utcDateCreated", "'2020-05-14 10:11:42.001Z'", 1);
        test("utcDateCreated", "wrong", 0);

        test("utcDateModified", "'2020-05-14 11:11:42.001Z'", 1);
        test("utcDateModified", "wrong", 0);

        test("parentCount", "2", 1);
        test("parentCount", "3", 0);

        test("childrenCount", "2", 1);
        test("childrenCount", "10", 0);

        test("attributeCount", "3", 1);
        test("attributeCount", "4", 0);

        test("labelCount", "2", 1);
        test("labelCount", "3", 0);

        test("relationCount", "1", 1);
        test("relationCount", "2", 0);
    });

    it("test order by", () => {
        const italy = note("Italy").label("capital", "Rome");
        const slovakia = note("Slovakia").label("capital", "Bratislava");
        const austria = note("Austria").label("capital", "Vienna");
        const ukraine = note("Ukraine").label("capital", "Kiev");

        rootNote.child(note("Europe").child(ukraine).child(slovakia).child(austria).child(italy));

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery("# note.parents.title = Europe orderBy note.title", searchContext);
        expect(searchResults.length).toEqual(4);
        expect(becca.notes[searchResults[0].noteId].title).toEqual("Austria");
        expect(becca.notes[searchResults[1].noteId].title).toEqual("Italy");
        expect(becca.notes[searchResults[2].noteId].title).toEqual("Slovakia");
        expect(becca.notes[searchResults[3].noteId].title).toEqual("Ukraine");

        searchResults = searchService.findResultsWithQuery("# note.parents.title = Europe orderBy note.labels.capital", searchContext);
        expect(searchResults.length).toEqual(4);
        expect(becca.notes[searchResults[0].noteId].title).toEqual("Slovakia");
        expect(becca.notes[searchResults[1].noteId].title).toEqual("Ukraine");
        expect(becca.notes[searchResults[2].noteId].title).toEqual("Italy");
        expect(becca.notes[searchResults[3].noteId].title).toEqual("Austria");

        searchResults = searchService.findResultsWithQuery("# note.parents.title = Europe orderBy note.labels.capital DESC", searchContext);
        expect(searchResults.length).toEqual(4);
        expect(becca.notes[searchResults[0].noteId].title).toEqual("Austria");
        expect(becca.notes[searchResults[1].noteId].title).toEqual("Italy");
        expect(becca.notes[searchResults[2].noteId].title).toEqual("Ukraine");
        expect(becca.notes[searchResults[3].noteId].title).toEqual("Slovakia");

        searchResults = searchService.findResultsWithQuery("# note.parents.title = Europe orderBy note.labels.capital DESC limit 2", searchContext);
        expect(searchResults.length).toEqual(2);
        expect(becca.notes[searchResults[0].noteId].title).toEqual("Austria");
        expect(becca.notes[searchResults[1].noteId].title).toEqual("Italy");

        searchResults = searchService.findResultsWithQuery("# note.parents.title = Europe orderBy #capital DESC limit 1", searchContext);
        expect(searchResults.length).toEqual(1);

        searchResults = searchService.findResultsWithQuery("# note.parents.title = Europe orderBy #capital DESC limit 1000", searchContext);
        expect(searchResults.length).toEqual(4);
    });

    it("test order by multiple properties", () => {
        // Two notes deliberately share a title: with only one order key their relative order is
        // whatever the sort happens to produce, so a second key is what makes the result stable.
        const bravo = new NoteBuilder(new BNote({ noteId: "nB", title: "Shared", type: "text" }));
        const alpha = new NoteBuilder(new BNote({ noteId: "nA", title: "Shared", type: "text" }));
        const unique = new NoteBuilder(new BNote({ noteId: "nZ", title: "Unique", type: "text" }));

        rootNote.child(note("Europe").child(bravo).child(alpha).child(unique));

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery("# note.parents.title = Europe orderBy note.title, note.noteId", searchContext);
        expect(searchResults.map((sr) => sr.noteId)).toEqual([ "nA", "nB", "nZ" ]);

        // The secondary key carries its own direction, independently of the primary one.
        searchResults = searchService.findResultsWithQuery("# note.parents.title = Europe orderBy note.title, note.noteId DESC", searchContext);
        expect(searchResults.map((sr) => sr.noteId)).toEqual([ "nB", "nA", "nZ" ]);
    });

    it("test attribute group AND-ed with a note property, then ordered", () => {
        // The shape the Content Manager builds when its filter box is used: an OR chain of attribute
        // filters grouped in parens, AND-ed with a title match, with `orderBy` still at top level.
        // The title condition leads deliberately: a query *starting* with "(" is mis-lexed, since
        // the paren is swallowed into the fulltext portion before any token ends it.
        const alpha = note("Alpha script").label("run", "hourly");
        const beta = note("Beta script").label("run", "daily");
        const gamma = note("Gamma other").label("disabled:run", "hourly");

        rootNote.child(note("Scripts").child(alpha).child(beta).child(gamma));

        const searchContext = new SearchContext();

        // The attribute group leads so the cheap index-backed lookup narrows the set before the
        // title comparison walks it. A bare "#" ends the fulltext portion, which a leading "(" alone
        // would not do.
        let searchResults = searchService.findResultsWithQuery(
            `# (#run OR #disabled:run) AND note.title *=* script orderBy note.title`, searchContext);
        expect(searchResults.map((sr) => becca.notes[sr.noteId].title)).toEqual([ "Alpha script", "Beta script" ]);

        // Same results with the operands the other way round, confirming the ordering is purely an
        // optimisation rather than a semantic difference.
        searchResults = searchService.findResultsWithQuery(
            `note.title *=* script AND (#run OR #disabled:run) orderBy note.title`, searchContext);
        expect(searchResults.map((sr) => becca.notes[sr.noteId].title)).toEqual([ "Alpha script", "Beta script" ]);

        // A quoted value keeps a multi-word filter in one token.
        searchResults = searchService.findResultsWithQuery(
            `# (#run OR #disabled:run) AND note.title *=* "gamma other" orderBy note.title`, searchContext);
        expect(searchResults.map((sr) => becca.notes[sr.noteId].title)).toEqual([ "Gamma other" ]);

        // The filter also matches the parent's title, so a second group is AND-ed on as a whole.
        searchResults = searchService.findResultsWithQuery(
            `# (#run OR #disabled:run) AND (note.title *=* nothing OR note.parents.title *=* scripts) orderBy note.title`,
            searchContext);
        expect(searchResults.map((sr) => becca.notes[sr.noteId].title))
            .toEqual([ "Alpha script", "Beta script", "Gamma other" ]);

        expect(searchContext.getError()).toBeFalsy();
    });

    it("test the query of the Content Manager for the Excalidraw libraries", () => {
        // The same notes as in the spec of `/api/canvas-libraries`, which offers them.
        const file = (title: string, mime = "application/octet-stream") =>
            note(title, { type: "file", mime });
        rootNote.child(note("Files")
            .child(file("Shapes.ExcalidrawLib"))
            .child(file("Architecture", CANVAS_LIBRARY_MIME))
            .child(file("My icons").label("originalFileName", "icons.excalidrawlib"))
            .child(file("Drawing.excalidraw"))
            .child(note("About a.excalidrawlib")));

        const searchContext = new SearchContext();
        const find = (query: string) => searchService.findResultsWithQuery(query, searchContext)
            .map(({ noteId }) => becca.notes[noteId].title);
        expect(find(`# ${CANVAS_LIBRARY_QUERY} orderBy note.title`))
            .toEqual([ "Architecture", "My icons", "Shapes.ExcalidrawLib" ]);
        expect(find(`# (${CANVAS_LIBRARY_QUERY}) AND (note.title *=* "icons"`
            + ` OR note.parents.title *=* "icons") orderBy note.title`)).toEqual([ "My icons" ]);
        expect(searchContext.getError()).toBeFalsy();
    });

    it("test not(...)", () => {
        const italy = note("Italy").label("capital", "Rome");
        const slovakia = note("Slovakia").label("capital", "Bratislava");

        rootNote.child(note("Europe").child(slovakia).child(italy));

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery("# not(#capital) and note.noteId != root", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(becca.notes[searchResults[0].noteId].title).toEqual("Europe");

        searchResults = searchService.findResultsWithQuery("#!capital and note.noteId != root", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(becca.notes[searchResults[0].noteId].title).toEqual("Europe");
    });

    it("test note.text *=* something", () => {
        const italy = note("Italy").label("capital", "Rome");
        const slovakia = note("Slovakia").label("capital", "Bratislava");

        rootNote.child(note("Europe").child(slovakia).child(italy));

        const searchContext = new SearchContext();

        let searchResults = searchService.findResultsWithQuery("# note.text *=* vaki and note.noteId != root", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(becca.notes[searchResults[0].noteId].title).toEqual("Slovakia");
    });

    it("test that fulltext does not match archived notes", () => {
        const italy = note("Italy").label("capital", "Rome");
        const slovakia = note("Slovakia").label("capital", "Bratislava");

        rootNote.child(note("Reddit").label("archived", "", true).child(note("Post X")).child(note("Post Y"))).child(note("Reddit is bad"));

        const searchContext = new SearchContext({ includeArchivedNotes: false });

        let searchResults = searchService.findResultsWithQuery("reddit", searchContext);
        expect(searchResults.length).toEqual(1);
        expect(becca.notes[searchResults[0].noteId].title).toEqual("Reddit is bad");
    });

    it("checks only the notes with the label for being archived or hidden", () => {
        rootNote.child(note("Match").label("book"));
        for (let i = 0; i < 20; i++) {
            rootNote.child(note(`Other ${i}`));
        }

        const isHidden = vi.spyOn(BNote.prototype, "isHiddenCompletely");
        const isArchived = vi.spyOn(BNote.prototype, "isArchived", "get");
        try {
            for (const query of [ "#book", "#book = ''", "#book AND note.title = Match" ]) {
                isHidden.mockClear();
                isArchived.mockClear();
                const results = searchService.findResultsWithQuery(query, new SearchContext());

                expect(results.map((r) => becca.notes[r.noteId].title)).toEqual([ "Match" ]);
                expect.soft(new Set(isHidden.mock.contexts).size, query).toBeLessThan(5);
                expect.soft(new Set(isArchived.mock.contexts).size, query).toBeLessThan(5);
            }
        } finally {
            isHidden.mockRestore();
            isArchived.mockRestore();
        }
    });

    it("keeps archived and hidden notes out of a label search", () => {
        const target = note("Target");
        const archivedOwner = note("Archived owner").label("archived").label("book");
        const inheritor = note("Inheritor").label("book");
        new BAttribute({
            attributeId: "inheritableRel",
            noteId: archivedOwner.note.noteId,
            type: "relation",
            name: "about",
            value: target.note.noteId,
            isInheritable: true
        });
        const area = note("Area").label("book", "", true);
        rootNote
            .child(target)
            .child(archivedOwner.child(inheritor))
            .child(area
                .child(note("First"))
                .child(note("Archived").label("archived"))
                .child(note("Second")))
            .child(note("Hidden subtree", { noteId: "_hidden" }).child(note("Hidden").label("book")));

        const titles = (query: string, params = {}) => searchService
            .searchNotes(query, params).map((n) => n.title).sort();

        expect(titles("#book")).toEqual([ "Area", "First", "Inheritor", "Second" ]);
        expect(titles("#book", { includeArchivedNotes: true, includeHiddenNotes: true })).toEqual([
            "Archived", "Archived owner", "Area", "First", "Hidden", "Inheritor", "Second"
        ]);
        expect(titles("#book", { ancestorNoteId: area.note.noteId }))
            .toEqual([ "Area", "First", "Second" ]);
        // `RelationWhereExp` skips a relation whose owner the filters removed.
        expect(titles("#book AND ~about.title = Target")).toEqual([]);
        expect(titles("~about.title = Target AND #book")).toEqual([]);
    });

    it("search completes in reasonable time", () => {
        // Create a moderate-sized dataset to test performance
        const countries = ["Austria", "Belgium", "Croatia", "Denmark", "Estonia", "Finland", "Germany", "Hungary", "Ireland", "Japan"];
        const europeanCountries = note("Europe");

        countries.forEach(country => {
            europeanCountries.child(note(country).label("type", "country").label("continent", "Europe"));
        });

        rootNote.child(europeanCountries);

        const searchContext = new SearchContext();
        const startTime = Date.now();

        // Perform a search that exercises multiple features
        const searchResults = searchService.findResultsWithQuery("#type=country AND continent", searchContext);

        const endTime = Date.now();
        const duration = endTime - startTime;

        // Search should complete in under 1 second for reasonable dataset
        expect(duration).toBeLessThan(1000);
        expect(searchResults.length).toEqual(10);
    });

    it("progressive search always puts exact matches before fuzzy matches", () => {
        rootNote
            .child(note("Analysis Report")) // Exact match
            .child(note("Data Analysis")) // Exact match
            .child(note("Test Analysis")) // Exact match
            .child(note("Advanced Anaylsis")) // Fuzzy match (typo)
            .child(note("Quick Anlaysis")); // Fuzzy match (typo)

        const searchContext = new SearchContext();
        const searchResults = searchService.findResultsWithQuery("analysis", searchContext);

        // With only 3 exact matches (below threshold), fuzzy should be triggered
        // Should find all 5 matches but exact ones should come first
        expect(searchResults.length).toEqual(5);

        // Get note titles in result order
        const resultTitles = searchResults.map(r => becca.notes[r.noteId].title);

        // Find all exact matches (contain "analysis")
        const exactMatchIndices = resultTitles.map((title, index) =>
            title.toLowerCase().includes("analysis") ? index : -1
        ).filter(index => index !== -1);

        // Find all fuzzy matches (contain typos)
        const fuzzyMatchIndices = resultTitles.map((title, index) =>
            (title.includes("Anaylsis") || title.includes("Anlaysis")) ? index : -1
        ).filter(index => index !== -1);

        expect(exactMatchIndices.length).toEqual(3);
        expect(fuzzyMatchIndices.length).toEqual(2);

        // CRITICAL: All exact matches must appear before all fuzzy matches
        const lastExactIndex = Math.max(...exactMatchIndices);
        const firstFuzzyIndex = Math.min(...fuzzyMatchIndices);

        expect(lastExactIndex).toBeLessThan(firstFuzzyIndex);
    });

    describe("content-aware ranking (search-overhaul)", () => {
        function contentNote(title: string, content: string) {
            return getContext().init(() => noteService.createNewNote({
                parentNoteId: "root",
                title,
                content,
                type: "text"
            }).note);
        }

        function rank(searchResults: Array<{ noteId: string }>, noteId: string) {
            return searchResults.findIndex((result) => result.noteId === noteId);
        }

        it("ranks a body phrase match above scattered word matches (#10616)", () => {
            const phrase = contentNote("Alpha", "I like you and me as a phrase");
            const scattered = contentNote("Beta", "the menu is here and you know it");

            const searchResults = searchService.findResultsWithQuery("you and me", new SearchContext());

            const phraseRank = rank(searchResults, phrase.noteId);
            const scatteredRank = rank(searchResults, scattered.noteId);

            expect(phraseRank).toBeGreaterThanOrEqual(0);
            expect(scatteredRank).toBeGreaterThanOrEqual(0);
            expect(phraseRank).toBeLessThan(scatteredRank);
        });

        it("ranks a title match above a content-only match for the same query", () => {
            const titled = contentNote("sync stuff", "");
            const bodyOnly = contentNote("Docs", "please sync now");

            const searchResults = searchService.findResultsWithQuery("sync", new SearchContext());

            const titledRank = rank(searchResults, titled.noteId);
            const bodyRank = rank(searchResults, bodyOnly.noteId);

            expect(titledRank).toBeGreaterThanOrEqual(0);
            expect(bodyRank).toBeGreaterThanOrEqual(0);
            expect(titledRank).toBeLessThan(bodyRank);
        });

        it("ranks the title spelled with the query's diacritics first (#11787)", () => {
            // Without the accent sorting first, the alphabetical tie-break settles this in favour
            // of "ktory" both ways, as "y" sorts before "ý".
            const accented = contentNote("ktorý", "");
            const plain = contentNote("ktory", "");
            const accentedPhrase = contentNote("ktorý je", "");
            const plainPhrase = contentNote("ktory je", "");

            const accentedSearch = searchService.findResultsWithQuery("ktorý", new SearchContext());
            expect(rank(accentedSearch, accented.noteId)).toBeGreaterThanOrEqual(0);
            expect(rank(accentedSearch, accented.noteId)).toBeLessThan(rank(accentedSearch, plain.noteId));
            expect(rank(accentedSearch, accentedPhrase.noteId)).toBeLessThan(rank(accentedSearch, plainPhrase.noteId));

            const plainSearch = searchService.findResultsWithQuery("ktory", new SearchContext());
            expect(rank(plainSearch, plain.noteId)).toBeGreaterThanOrEqual(0);
            expect(rank(plainSearch, plain.noteId)).toBeLessThan(rank(plainSearch, accented.noteId));
            expect(rank(plainSearch, plainPhrase.noteId)).toBeLessThan(rank(plainSearch, accentedPhrase.noteId));
        });

        it("finds a body typo via phase-2 fuzzy fallback, ranked below exact matches (combinef -> combined)", () => {
            const exact = contentNote("ExactNote", "the combinef marker is set");
            const fuzzy = contentNote("FuzzyNote", "the values were combined together");

            const searchResults = searchService.findResultsWithQuery("combinef", new SearchContext());

            const exactRank = rank(searchResults, exact.noteId);
            const fuzzyRank = rank(searchResults, fuzzy.noteId);

            expect(exactRank).toBeGreaterThanOrEqual(0);
            expect(fuzzyRank).toBeGreaterThanOrEqual(0);
            expect(exactRank).toBeLessThan(fuzzyRank);
            // A fuzzy-only body match (weight 5) stays below the quality threshold (10),
            // so it never suppresses the fuzzy phase.
            expect(searchResults[fuzzyRank].score).toBeLessThan(10);
        });

        it("finds a note via a reference-link's resolved target title, ranked below the target (#10616)", () => {
            // Note A is the link target; note B links to it with an empty-text reference link.
            // Searching A's title must find B (its title is injected into B's searchable content)
            // and rank A (a direct title match) above B (an indirect content match).
            const target = contentNote("Special Topic", "");
            const linker = contentNote("Linker", `<p>see <a class="reference-link" href="#root/${target.noteId}"></a></p>`);

            const searchResults = searchService.findResultsWithQuery("special topic", new SearchContext());

            const targetRank = rank(searchResults, target.noteId);
            const linkerRank = rank(searchResults, linker.noteId);

            expect(targetRank).toBeGreaterThanOrEqual(0);
            expect(linkerRank).toBeGreaterThanOrEqual(0);
            expect(targetRank).toBeLessThan(linkerRank);
        });

        it("finds a note by a SINGLE word from a reference-link's target title, as a phase-1 exact match", () => {
            // The injected title is normalized like the body, so a single lowercased query token
            // hits it via the default *=* content includes() in phase 1, not only via phase-2
            // fuzzy (where it would rank last, or be dropped entirely once phase 1 is sufficient).
            const target = contentNote("Special Topic", "");
            const linker = contentNote("Linker", `<p>see <a class="reference-link" href="#root/${target.noteId}"></a></p>`);

            const context = new SearchContext();
            const searchResults = searchService.findResultsWithQuery("special", context);

            expect(rank(searchResults, linker.noteId)).toBeGreaterThanOrEqual(0);
            // exact_word (not "fuzzy") proves the injected title matched in phase 1, not the fallback.
            expect(context.contentMatches.get(linker.noteId)?.tier).toBe("exact_word");
        });

        it("finds a note via a reference-link target title with diacritics (zurich -> Zürich), as an exact match", () => {
            // Normalization strips diacritics on the injected title too, so `zurich` matches a
            // linked "Zürich"; without normalizing the injected text this only surfaced via fuzzy.
            const target = contentNote("Zürich", "");
            const linker = contentNote("Linker", `<p>see <a class="reference-link" href="#root/${target.noteId}"></a></p>`);

            const context = new SearchContext();
            const searchResults = searchService.findResultsWithQuery("zurich", context);

            expect(rank(searchResults, linker.noteId)).toBeGreaterThanOrEqual(0);
            expect(context.contentMatches.get(linker.noteId)?.tier).toBe("exact_word");
        });

        it("skips content matching in fast search, so content scoring is a natural no-op", () => {
            const doc = contentNote("Doc", "please sync the database now");

            // Fast search builds no NoteContentFulltextExp, so the body is never
            // scanned: no content match is recorded and the body-only note is absent.
            const fast = new SearchContext({ fastSearch: true });
            const fastResults = searchService.findResultsWithQuery("sync", fast);
            expect(fast.contentMatches.size).toBe(0);
            expect(rank(fastResults, doc.noteId)).toBe(-1);

            // A normal search does scan the body and records the content match.
            const full = new SearchContext();
            const fullResults = searchService.findResultsWithQuery("sync", full);
            expect(full.contentMatches.get(doc.noteId)?.tier).toBe("exact_word");
            expect(rank(fullResults, doc.noteId)).toBeGreaterThanOrEqual(0);
        });
    });

    describe("the two-pass shortlist cut", () => {
        function create(title: string, parentNoteId: string) {
            return getContext().init(() => noteService.createNewNote({
                parentNoteId,
                title,
                content: "<p>widget details</p>",
                type: "text"
            }).note);
        }

        it("cuts down to the shallowest matches, the way a tie is ranked", () => {
            // 505 notes share one title and one body, so the first pass scores them alike and the
            // shortlist keeps the shallowest of them. The shallow notes are created last, so scan
            // order alone would drop them.
            const outer = create("Boxes", "root");
            const inner = create("Sub", outer.noteId);

            for (let index = 0; index < 500; index++) {
                create("Widget", inner.noteId);
            }

            const shallow = [ ...Array(5) ].map(() => create("Widget", "root"));

            const searchContext = new SearchContext({ rankInTwoPasses: true });
            const results = searchService.findResultsWithQuery("widget", searchContext);
            const shallowIds = new Set(shallow.map((note) => note.noteId));
            const kept = results.filter((result) => shallowIds.has(result.noteId));

            expect(results.length).toEqual(200);
            expect(kept.length).toEqual(5);
        });
    });

    describe("fuzzy content match highlighting", () => {
        function contentNote(title: string, content: string) {
            return getContext().init(() => noteService.createNewNote({
                parentNoteId: "root",
                title,
                content,
                type: "text"
            }).note);
        }

        function detailsFor(query: string) {
            const searchContext = new SearchContext();
            const results = searchService.findResultsWithQuery(query, searchContext);
            return searchService.buildSearchResultDetails(results, searchContext);
        }

        it("names the icon a note was found by, and highlights it", () => {
            // An icon is an empty element. Striptags leaves no trace of it, so a note found by the
            // icon's name had nothing in its snippet to centre on or to mark.
            const icons = contentNote("Icons", `<p>${"padding ".repeat(60)}`
                + `Press <span class="tn-icon bx bx-star"></span> to favourite.</p>`);

            const detail = detailsFor("star").find((d) => d.noteId === icons.noteId);

            expect(detail?.contentSnippet).toContain("[star]");
            expect(detail?.highlightedContentSnippet).toContain("<b>star</b>");
        });

        it.each([
            [ "محمد", "مُحَمَّد" ],
            [ "コーヒー", "コーヒー" ]
        ])("shows and highlights the match of %s, whose diacritics the search ignores", (query, word) => {
            const diacritics = contentNote("Diacritics", `<p>${"padding ".repeat(60)}${word}</p>`);

            const detail = detailsFor(query).find((d) => d.noteId === diacritics.noteId);

            expect(detail?.highlightedContentSnippet).toContain(`<b>${word}</b>`);
            expect(detail?.matchedTerms).toEqual([ word ]);
        });

        it("reports the words the snippet matched, spelled as the note has them (#11787)", () => {
            const slovak = contentNote("Slovak", "<p>Ktorý deň je dnes?</p>");
            for (const query of [ "ktorý", "ktory" ]) {
                expect(detailsFor(query).find((d) => d.noteId === slovak.noteId)?.matchedTerms).toEqual([ "Ktorý" ]);
            }

            // A fuzzy match reports the word that is in the note rather than the one typed.
            const asimov = contentNote("Asimov", "<p>by American writer Isaac Asimov</p>");
            expect(detailsFor("orbiter").find((d) => d.noteId === asimov.noteId)?.matchedTerms).toEqual([ "writer" ]);
        });

        it("reports whether the body continues past the snippet", () => {
            const short = contentNote("Short", "<p>the needle is here</p>");
            const long = contentNote("Long", `<p>${"padding ".repeat(60)}the needle is here</p>`);

            const details = detailsFor("needle");

            expect(details.find((d) => d.noteId === short.noteId)?.contentSnippetTruncated).toBe(false);
            expect(details.find((d) => d.noteId === long.noteId)?.contentSnippetTruncated).toBe(true);
        });

        it("highlights the word a fuzzy body match actually matched", () => {
            // "writer" is two edits from "orbiter", which AUTO allows for a 7-character token, so
            // this note is a result even though the word the user typed appears nowhere in it.
            // The padding pushes the match past the snippet window, so the excerpt only reaches it
            // by centering on the matched word rather than starting at the top of the note.
            const asimov = contentNote("Asimov", `<p>${"padding ".repeat(60)}by American writer Isaac Asimov</p>`);

            const detail = detailsFor("orbiter").find((d) => d.noteId === asimov.noteId);

            expect(detail?.contentSnippet).toContain("writer");
            expect(detail?.highlightedContentSnippet).toContain(`<b class="search-fuzzy-match">writer</b>`);
        });

        it("keeps one note's fuzzy word out of another note's highlighting", () => {
            const shuttle = contentNote("Shuttle", "<p>The Orbiter met the writer yesterday.</p>");
            const asimov = contentNote("Asimov", "<p>a short story by American writer Isaac Asimov</p>");

            const details = detailsFor("orbiter");
            const exact = details.find((d) => d.noteId === shuttle.noteId);
            const fuzzy = details.find((d) => d.noteId === asimov.noteId);

            // The exact match highlights only what was typed, even though "writer" is the word
            // that pulled the other note in and appears here too.
            expect(exact?.highlightedContentSnippet).toContain("<b>Orbiter</b>");
            expect(exact?.highlightedContentSnippet).not.toContain("search-fuzzy-match");
            expect(fuzzy?.highlightedContentSnippet).toContain(`<b class="search-fuzzy-match">writer</b>`);
        });

        it("marks an exact hit and a fuzzy stand-in apart in the same snippet", () => {
            // "rocket" is in the note and "orbiter" is not, so the note only survives phase 2 by
            // accepting "writer" for "orbiter". The two have to render differently, or the word
            // the user never typed reads exactly like the word they did.
            const both = contentNote("Both", "<p>The rocket and the writer met</p>");

            const detail = detailsFor("orbiter rocket").find((d) => d.noteId === both.noteId);

            expect(detail?.highlightedContentSnippet).toBe(
                `The <b>rocket</b> and the <b class="search-fuzzy-match">writer</b> met`
            );
        });
    });


    it("breaks a collapsible summary onto its own line in the quick-search snippet", () => {
        // `stripTags()` concatenates block text with no separator, which would merge a
        // collapsible's summary straight into its body ("Summary TitleBody text").
        const noteBuilder = note("Collapsible note");
        noteBuilder.note.getContent = () => "<details class=\"trilium-collapsible\"><summary>Summary Title</summary><p>Body text here</p></details><p>After the block</p>";
        rootNote.child(noteBuilder);

        // The snippet gets a newline at the summary boundary and after the whole block, so
        // neither the summary nor the body runs into the surrounding text.
        const snippet = searchService.extractContentSnippet(noteBuilder.note.noteId, [ "body" ]);
        expect(snippet.split("\n")).toEqual([ "Summary Title", "Body text here", "After the block" ]);

        // ...which the quick-search route (extractContentSnippet -> highlightSearchResults)
        // turns into <br> tags in the HTML the dropdown renders.
        const result: any = {
            notePathTitle: "Collapsible note", noteTitleSegment: "Collapsible note", parentPathTitle: "",
            contentSnippet: snippet, attributeSnippet: ""
        };
        searchService.highlightSearchResults([ result ], [ "body" ]);
        expect(result.highlightedContentSnippet).toBe("Summary Title<br><b>Body</b> text here<br>After the block");
    });

    it("keeps soft line breaks and paragraphs apart in the snippet (#11787)", () => {
        // Shift+Enter in the text editor inserts a <br> rather than starting a new paragraph.
        const noteBuilder = note("Soft breaks note");
        noteBuilder.note.getContent = () => "<p>First line<br>second line<br/>third line</p><p>Next paragraph</p>";
        rootNote.child(noteBuilder);

        const snippet = searchService.extractContentSnippet(noteBuilder.note.noteId, [ "second" ]);
        expect(snippet.split("\n")).toEqual([ "First line", "second line", "third line", "Next paragraph" ]);
    });

    it("keeps a code note's indentation in the snippet", () => {
        // Collapsing the whitespace of a line, as prose snippets do, would run the source together
        // and lose the nesting the code is read by.
        const noteBuilder = note("script.ts", { type: "code", mime: "text/typescript" });
        noteBuilder.note.getContent = () => "function main() {\n\tif (ready) {\n\t\trun();\n\t}\n}";
        rootNote.child(noteBuilder);

        const snippet = searchService.extractContentSnippet(noteBuilder.note.noteId, [ "run" ]);
        // Tabs are widened to the four spaces the code editor draws them as.
        expect(snippet.split("\n")).toEqual([ "    if (ready) {", "        run();", "    }", "}..." ]);
    });

    it("escapes angle brackets in the note title instead of dropping them", () => {
        // The title is interpolated into the autocomplete dropdown as raw HTML, so a title
        // containing markup-like text must come back escaped. Stripping only "<" would render
        // "Issues caused by <div>" as "Issues caused by div>".
        const result: any = {
            notePathTitle: "Bugs › Issues caused by <div>", noteTitleSegment: "Issues caused by <div>",
            parentPathTitle: "Bugs", contentSnippet: "", attributeSnippet: ""
        };
        searchService.highlightSearchResults([ result ], [ "caused" ]);
        expect(result.highlightedNotePathTitle).toBe("Bugs › Issues <b>caused</b> by &lt;div&gt;");
        expect(result.highlightedNoteTitle).toBe("Issues <b>caused</b> by &lt;div&gt;");
        expect(result.highlightedParentPathTitle).toBe("Bugs");

        // Escaping happens after highlighting, so a token that looks like part of an entity
        // ("lt" in "&lt;") cannot cut the entity in half and produce "&<b>lt</b>;".
        const entityResult: any = {
            notePathTitle: "a < b", noteTitleSegment: "a < b", parentPathTitle: "",
            contentSnippet: "x < y", attributeSnippet: "#lt=1 < 2"
        };
        searchService.highlightSearchResults([ entityResult ], [ "lt" ]);
        expect(entityResult.highlightedNotePathTitle).toBe("a &lt; b");
        expect(entityResult.highlightedContentSnippet).toBe("x &lt; y");
        expect(entityResult.highlightedAttributeSnippet).toBe("#<b>lt</b>=1 &lt; 2");
    });

    it("surfaces link-preview url/title/description as separate lines in the quick-search snippet", () => {
        // The url/title/description live in data attributes that `stripTags()` would drop,
        // leaving a blank snippet even though the note matched on the embedded title. The entity-
        // encoded ampersand in the title must be decoded rather than shown as "&amp;".
        const noteBuilder = note("Link preview note");
        noteBuilder.note.getContent = () => "<section class=\"link-embed\" data-url=\"https://example.com/?a=1&amp;b=2\" data-title=\"Tom &amp; Jerry\" data-description=\"A 1984 science fiction film.\">&nbsp;</section>";
        rootNote.child(noteBuilder);

        const snippet = searchService.extractContentSnippet(noteBuilder.note.noteId, [ "jerry" ]);
        expect(snippet.split("\n")).toEqual([ "https://example.com/?a=1&b=2", "Tom & Jerry", "A 1984 science fiction film." ]);
    });

    it("decodes HTML entities in the quick-search snippet instead of showing escape codes", () => {
        // `stripTags()` leaves entities (&lt;, &gt;, &amp;, &nbsp;) untouched, so they would
        // surface as literal escape codes in the dropdown.
        const noteBuilder = note("Entity note");
        noteBuilder.note.getContent = () => "<p>if a &lt; b &amp;&amp; b &gt; c, then&nbsp;done</p>";
        rootNote.child(noteBuilder);

        const snippet = searchService.extractContentSnippet(noteBuilder.note.noteId, [ "done" ]);
        expect(snippet).toBe("if a < b && b > c, then done");
    });

    it("takes a protected note's content as given, having already been decrypted on the way out", () => {
        protectedSessionService.setDataKey(PROTECTED_KEY);
        try {
            const noteBuilder = note("Protected note");
            noteBuilder.note.isProtected = true;
            // What a real note hands back with a session open. Decrypting it a second time here would
            // put it through the cipher as though it were still encrypted.
            noteBuilder.note.getContent = () => "<p>secret body text</p>";
            rootNote.child(noteBuilder);

            expect(searchService.extractContentSnippet(noteBuilder.note.noteId, [ "secret" ]))
                .toBe("secret body text");
        } finally {
            protectedSessionService.resetDataKey();
        }
    });

    it("shows nothing of a protected note whose content the closed session withheld", () => {
        const noteBuilder = note("Locked note");
        noteBuilder.note.isProtected = true;
        // A real note answers with nothing at all when it cannot be read.
        noteBuilder.note.getContent = () => "";
        rootNote.child(noteBuilder);

        expect(searchService.extractContentSnippet(noteBuilder.note.noteId, [ "secret" ])).toBe("");
    });

    describe("body text held in HTML entities", () => {
        function bodyNote(title: string, content: string) {
            return getContext().init(() => noteService.createNewNote({
                parentNoteId: "root",
                title,
                content,
                type: "text"
            }).note);
        }

        function finds(query: string, noteId: string) {
            const results = searchService.findResultsWithQuery(query, new SearchContext());

            return results.some((result) => result.noteId === noteId);
        }

        it("finds a body by the text the editor shows for it", () => {
            // The first body reads "AT&T and R&D, where a<b." on screen; the second displays
            // "&amp;" and "&lt;", which a second decode would turn into "&" and "<".
            const telco = bodyNote("Telco", "<p>AT&amp;T and R&amp;D, where a&lt;b.</p>");
            const literal = bodyNote("Literal", "<p>write &amp;amp;t rather than &amp;lt;</p>");

            expect(finds("AT&T", telco.noteId)).toBe(true);
            expect(finds("R&D", telco.noteId)).toBe(true);
            expect(finds("a<b", telco.noteId)).toBe(true);
            expect(finds("&lt;", literal.noteId)).toBe(true);
            expect(finds("at<t", literal.noteId)).toBe(false);
        });
    });

    describe("saved search notes", () => {
        it("returns a debug search ordered by its orderBy label without failing to serialize", () => {
            rootNote
                .child(note("Alpha").label("tagged"))
                .child(note("Beta").label("tagged"));
            const search = note("Debug saved search", { type: "search" })
                .label("searchString", "#tagged")
                .label("debug")
                .label("orderBy", "title")
                .label("orderDirection", "desc");
            rootNote.child(search);

            const result = searchService.searchFromNote(search.note);
            expect(result.error).toBeNull();
            expect(result.searchResultNoteIds.map((noteId) => becca.notes[noteId].title))
                .toEqual([ "Beta", "Alpha" ]);
        });

        it("keeps the debug expression serializable when the query has an orderBy clause", () => {
            rootNote.child(note("Alpha").label("tagged"));
            const searchContext = new SearchContext({ debug: true });

            searchService.findResultsWithQuery("#tagged orderBy note.title desc", searchContext);

            expect(() => JSON.stringify(searchContext.debugInfo)).not.toThrow();
            expect(JSON.stringify(searchContext.debugInfo)).toContain("OrderByAndLimitExp");
        });
    });

    describe("saved searches backed by a script", () => {
        const originalScriptingEnabled = config.Security.backendScriptingEnabled;

        beforeEach(() => {
            config.Security.backendScriptingEnabled = true;
        });

        afterEach(() => {
            config.Security.backendScriptingEnabled = originalScriptingEnabled;
            vi.restoreAllMocks();
        });

        function savedSearch(scriptParams: Partial<NoteRow> = { type: "code", mime: "application/javascript;env=backend" }) {
            const script = note("Search script", scriptParams);
            const search = note("Saved search", { type: "search" }).relation("searchScript", script.note);
            rootNote.child(script).child(search);
            return { script: script.note, search: search.note };
        }

        it("returns the notes the script hands back, as ids or as notes", () => {
            const { search } = savedSearch();
            const europe = note("Europe");
            rootNote.child(europe);
            const executeNote = vi.spyOn(scriptService, "executeNote");

            executeNote.mockReturnValue([ europe.note.noteId, "missingNote", "root", search.noteId ]);
            expect(searchService.searchFromNote(search)).toEqual({
                searchResultNoteIds: [ europe.note.noteId, "missingNote" ],
                highlightedTokens: [],
                highlightedTokenInfos: [],
                error: null
            });

            executeNote.mockReturnValue([ europe.note ]);
            expect(searchService.searchFromNote(search).searchResultNoteIds).toEqual([ europe.note.noteId ]);

            executeNote.mockReturnValue([]);
            expect(searchService.searchFromNote(search).searchResultNoteIds).toEqual([]);

            executeNote.mockReturnValue("not an array");
            expect(searchService.searchFromNote(search).searchResultNoteIds).toEqual([]);
        });

        it("runs nothing when the script cannot or must not be run", () => {
            const executeNote = vi.spyOn(scriptService, "executeNote");

            const missing = savedSearch();
            delete becca.notes[missing.script.noteId];
            expect(searchService.searchFromNote(missing.search).searchResultNoteIds).toEqual([]);

            const frontend = savedSearch({ type: "code", mime: "application/javascript;env=frontend" });
            expect(searchService.searchFromNote(frontend.search).searchResultNoteIds).toEqual([]);

            const textScript = savedSearch({ type: "text", mime: "text/html" });
            expect(searchService.searchFromNote(textScript.search).searchResultNoteIds).toEqual([]);

            const locked = savedSearch();
            locked.search.isProtected = true;
            expect(searchService.searchFromNote(locked.search).searchResultNoteIds).toEqual([]);

            config.Security.backendScriptingEnabled = false;
            expect(searchService.searchFromNote(savedSearch().search).searchResultNoteIds).toEqual([]);

            expect(executeNote).not.toHaveBeenCalled();
        });
    });

    describe("query handling", () => {
        afterEach(() => vi.restoreAllMocks());

        it("refuses a note that has no path to the root", () => {
            note("Orphan").label("orphanMark");

            const searchContext = new SearchContext({ includeHiddenNotes: true, includeArchivedNotes: true });
            expect(() => searchService.findResultsWithQuery("#orphanMark", searchContext))
                .toThrow("Can't find note path");
        });

        it("reports an unclosed parenthesis and treats an empty query as a search", () => {
            rootNote.child(note("Alpha").label("a"));
            const searchContext = new SearchContext();

            expect(searchService.findResultsWithQuery("#a AND (#b", searchContext)).toBeDefined();
            expect(searchContext.getError()).toBe("Did not find matching right parenthesis.");
            expect(searchService.findFirstNoteWithQuery("", new SearchContext())).toBeInstanceOf(BNote);
            expect(searchService.validateSearchQuery("#a AND (#b")).toBe("Did not find matching right parenthesis.");
        });

        it("ignores an empty or blank quoted token instead of failing the search", () => {
            rootNote.child(note("Alpha")).child(note("Beta"));
            const noteIdsOf = (query: string) => searchService.searchNotes(query).map((found) => found.noteId).sort();

            expect(noteIdsOf(`alpha ""`)).toEqual(noteIdsOf("alpha"));
            expect(noteIdsOf(`alpha " "`)).toEqual(noteIdsOf("alpha"));
            expect(noteIdsOf(`""`)).toEqual(noteIdsOf(""));
            expect(searchService.validateSearchQuery(`""`)).toBeNull();
        });

        it("finds an Arabic title without its hamza or madda in the autocomplete", () => {
            for (const title of [ "أحمد", "أمل", "إسلام", "القرآن" ]) {
                rootNote.child(note(title));
            }
            vi.spyOn(optionService, "getOptionBool").mockReturnValue(false);
            const titlesOf = (query: string) =>
                searchService.searchNotesForAutocomplete(query).map((result) => result.noteTitle);

            expect(titlesOf("احمد")).toEqual([ "أحمد" ]);
            expect(titlesOf("امل")).toEqual([ "أمل" ]);
            expect(titlesOf("اسلام")).toEqual([ "إسلام" ]);
            expect(titlesOf("القران")).toEqual([ "القرآن" ]);
        });

        it("searches from the root when hoisted inside the hidden subtree", () => {
            rootNote.child(note("Europe"));
            vi.spyOn(hoistedNoteService, "isHoistedInHiddenSubtree").mockReturnValue(true);
            vi.spyOn(optionService, "getOptionBool").mockReturnValue(false);
            vi.spyOn(becca_service, "getNoteTitleAndIcon").mockReturnValue({ title: "Europe" });

            const results = searchService.searchNotesForAutocomplete("europe");

            expect(results.map((result) => [ result.noteTitle, result.icon ])).toEqual([ [ "Europe", "bx bx-note" ] ]);
        });
    });

    describe("content snippet edge cases", () => {
        afterEach(() => vi.restoreAllMocks());

        function snippetNote(type: NoteType, content: string) {
            const noteBuilder = note("Snippet", { type, mime: type === "text" ? "text/html" : "application/json" });
            noteBuilder.note.getContent = () => content;
            rootNote.child(noteBuilder);
            return noteBuilder.note.noteId;
        }

        it("returns nothing for a missing note, empty chat or whitespace-only body", () => {
            expect(searchService.extractContentSnippet("missingNote", [ "x" ])).toBe("");
            expect(searchService.extractContentSnippet(snippetNote("llmChat", "{}"), [ "x" ])).toBe("");
            expect(searchService.extractContentSnippet(snippetNote("text", "<p> </p>"), [ "x" ])).toBe("");
        });

        it("shows the prose of a chat note", () => {
            const chat = JSON.stringify({ messages: [ { role: "user", content: "hello assistant" } ] });

            expect(searchService.extractContentSnippet(snippetNote("llmChat", chat), [ "hello" ])).toBe("hello assistant");
        });

        it("keeps link previews without data attributes and icons without a name out of the text", () => {
            const noteId = snippetNote("text", `<p>before</p><section class="link-embed"></section>`
                + `<p>icon <span class="tn-icon"></span> after</p>`);

            expect(searchService.extractContentSnippet(noteId, [ "icon" ])).toBe("before\nicon after");
        });

        it("takes the first four lines when no line holds a token or a regex token is invalid", () => {
            const noteId = snippetNote("text", [ "one", "two", "three", "four", "five", "six" ].map((line) => `<p>${line}</p>`).join(""));

            expect(searchService.extractContentSnippet(noteId, [ { token: "(", type: "regex" } ]))
                .toBe("one\ntwo\nthree\nfour...");
        });

        it("keeps long words whole at both ends of a single-line snippet", () => {
            const content = `${"a".repeat(150)} needle ${"b".repeat(150)}`;
            const noteId = snippetNote("text", `<p>${content}</p>`);

            expect(searchService.extractContentSnippet(noteId, [ "needle" ]))
                .toBe(`...${content.substring(51, 251)}...`);
        });
    });

    describe("attribute snippet edge cases", () => {
        afterEach(() => vi.restoreAllMocks());

        it("returns nothing for a missing note and logs a failure", () => {
            const broken = note("Broken").label("topic");
            rootNote.child(broken);
            vi.spyOn(broken.note, "getAttributes").mockImplementation(() => {
                throw new Error("broken");
            });
            const error = vi.spyOn(getLog(), "error").mockImplementation(() => {});

            expect(searchService.extractAttributeSnippet("missingNote", [ "topic" ])).toBe("");
            expect(searchService.extractAttributeSnippet(broken.note.noteId, [ "topic" ])).toBe("");
            expect(error).toHaveBeenCalledWith(expect.stringContaining(broken.note.noteId));
        });

        it("names a relation's target by its title, or by its id when the target is gone", () => {
            const target = note("Target");
            const gone = note("Gone");
            const source = note("Source").relation("author", target.note).relation("authorOld", gone.note);
            rootNote.child(target).child(source);
            delete becca.notes[gone.note.noteId];

            expect(searchService.extractAttributeSnippet(source.note.noteId, [ "author" ]))
                .toBe(`~author="Target"\n~authorOld="${gone.note.noteId}"`);
        });

        it("leaves out a definition when the note holds the attribute it defines", () => {
            const parent = note("Parent")
                .label("label:origin", "promoted,single,boolean", true)
                .label("relation:source", "promoted,single", true);
            const child = note("Child").label("origin", "true");
            const other = note("Other").label("source");
            rootNote.child(parent);
            parent.child(child).child(other);

            expect(searchService.extractAttributeSnippet(child.note.noteId, [ "origin" ]))
                .toBe(`#origin="true"`);
            expect(searchService.extractAttributeSnippet(parent.note.noteId, [ "origin" ]))
                .toBe(`#label:origin="promoted,single,boolean"`);
            expect(searchService.extractAttributeSnippet(other.note.noteId, [ "source" ]))
                .toBe(`#source\n#relation:source="promoted,single"`);
        });

        it("cuts a long snippet at a line, at a word or mid-word", () => {
            const lines = note("Lines").label("topic1", "x".repeat(30)).label("topic2", "y".repeat(30));
            const words = note("Words").label("topic", "word ".repeat(20).trim());
            const solid = note("Solid").label("topic", "z".repeat(100));
            rootNote.child(lines).child(words).child(solid);

            expect(searchService.extractAttributeSnippet(lines.note.noteId, [ "topic" ], 60))
                .toBe(`#topic1="${"x".repeat(30)}"`);
            expect(searchService.extractAttributeSnippet(words.note.noteId, [ "topic" ], 60))
                .toBe(`#topic="${"word ".repeat(10).trim()}...`);
            expect(searchService.extractAttributeSnippet(solid.note.noteId, [ "topic" ], 60))
                .toBe(`#topic="${"z".repeat(49)}...`);
        });
    });

    describe("highlighting edge cases", () => {
        it("reports a term matched by two spellings of a token once", () => {
            const needle = note("Needle");
            needle.note.getContent = () => "<p>the needle</p>";
            rootNote.child(needle);
            const searchContext = new SearchContext();
            searchContext.highlightedTokens.push("needle", "NEEDLE");

            const [ details ] = searchService.buildSearchResultDetails([ new SearchResult([ "root", needle.note.noteId ]) ], searchContext);

            expect(details.matchedTerms).toEqual([ "needle" ]);
        });

        it("skips empty and repeated tokens, zero-width matches and runaway matches", () => {
            const empty = note("");
            const many = note("a ".repeat(60).trim());
            rootNote.child(empty).child(many);
            const emptyResult = new SearchResult([ "root", empty.note.noteId ]);
            const manyResult = new SearchResult([ "root", many.note.noteId ]);

            searchService.highlightSearchResults([ emptyResult, manyResult ], [
                { token: "", type: "plain" },
                { token: "a", type: "plain" },
                { token: "a", type: "plain" },
                { token: "x*", type: "regex" }
            ]);

            expect(emptyResult.highlightedNoteTitle).toBe("");
            expect(manyResult.highlightedNoteTitle?.match(/<b>a<\/b>/g)).toHaveLength(50);
        });

        it("shows the attribute and highlights the title a Hangul query matched (#12601)", () => {
            const gpu = note("그래픽 GPU").label("alias", "Graphic Card").label("alias", "그래픽카드");
            rootNote.child(gpu);
            const searchContext = new SearchContext();

            const results = searchService.findResultsWithQuery("그래픽", searchContext);
            const [ details ] = searchService.buildSearchResultDetails(results, searchContext);

            expect(details.noteId).toBe(gpu.note.noteId);
            expect(details.highlightedNoteTitle).toBe("<b>그래픽</b> GPU");
            expect(details.attributeSnippet).toBe(`#alias="그래픽카드"`);
        });
    });

    // FIXME: test what happens when we order without any filter criteria

    // it("comparison between labels", () => {
    //     rootNote
    //         .child(note("Europe")
    //             .child(note("Austria")
    //                 .label('capital', 'Vienna')
    //                 .label('largestCity', 'Vienna'))
    //             .child(note("Canada")
    //                 .label('capital', 'Ottawa')
    //                 .label('largestCity', 'Toronto'))
    //             .child(note("Czech Republic")
    //                 .label('capital', 'Prague')
    //                 .label('largestCity', 'Prague'))
    //         );
    //
    //     const searchContext = new SearchContext();
    //
    //     const searchResults = searchService.findResultsWithQuery('#capital = #largestCity', searchContext);
    //     expect(searchResults.length).toEqual(2);
    //     expect(findNoteByTitle(searchResults, "Czech Republic")).toBeTruthy();
    //     expect(findNoteByTitle(searchResults, "Austria")).toBeTruthy();
    // })
});
