/**
 * Validated documentation examples.
 *
 * Every example shown in the search documentation MUST appear here as a test,
 * using the SAME query string and the SAME fixture text as the docs. This spec
 * is the source of truth: the docs may only claim what a test here proves.
 *
 * Docs validated by this file:
 *   docs/User Guide/User Guide/Basic Concepts and Features/Navigation/Search.md
 *   docs/User Guide/User Guide/Basic Concepts and Features/Navigation/Quick search.md
 *
 * When adding a docs example, add its test here first (TDD). If a documented
 * claim does not hold, DO NOT bend the doc or the test. The engine is the
 * authority and the mismatch is a bug to report.
 */
import {
    formatLocalDate,
    parseLocalDate
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import becca from "../../becca/becca.js";
import BAttribute from "../../becca/entities/battribute.js";
import BBranch from "../../becca/entities/bbranch.js";
import BNote from "../../becca/entities/bnote.js";
import { getContext } from "../context.js";
import { getReminderKey, getStateAttributeId } from "../reminders/identity.js";
import { formatReminderState } from "../reminders/state.js";
import dateUtils from "../utils/date.js";
import noteService from "../notes.js";
import { findNoteByTitle, note, NoteBuilder } from "../../test/becca_mocking.js";
import searchService from "./services/search.js";
import SearchContext from "./search_context.js";

describe("Search documentation examples", () => {
    let rootNote: NoteBuilder;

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

    /** Creates a real, content-indexed note under root (body text is searchable). */
    function contentNote(title: string, content: string) {
        return getContext().init(() =>
            noteService.createNewNote({
                parentNoteId: "root",
                title,
                content,
                type: "text"
            }).note
        );
    }

    function search(query: string) {
        return searchService.findResultsWithQuery(query, new SearchContext());
    }

    /** Zero-based position of a note in the result list, or -1 if absent. */
    function rank(results: Array<{ noteId: string }>, noteId: string) {
        return results.findIndex((result) => result.noteId === noteId);
    }

    describe('Default matching (no prefix): substring + fuzzy, relevance-ranked', () => {
        // Docs: Search.md § "The three matching modes", default mode example
        it("`sync` finds the substring `synchronize`, but ranks the exact word `sync` higher", () => {
            const exactWord = contentNote("Guide", "please sync the folders");
            const substring = contentNote("Manual", "synchronize the database now");

            const results = search("sync");

            expect(rank(results, exactWord.noteId)).toBeGreaterThanOrEqual(0);
            expect(rank(results, substring.noteId)).toBeGreaterThanOrEqual(0);
            // exact whole-word match ranks above a mere substring match
            expect(rank(results, exactWord.noteId)).toBeLessThan(rank(results, substring.noteId));
        });
    });

    describe('Exact match prefix (=): whole word / phrase, punctuation-insensitive, no fuzzy/substring', () => {
        // Docs: Search.md § "Exact match prefix (=)", example 1
        it("`=sync` matches the whole word even wrapped in punctuation; not a substring, not a typo", () => {
            const paren = contentNote("Paren", "see (sync) mode");
            const comma = contentNote("Comma", "in sync, then continue");
            const quoted = contentNote("Quoted", `he said "sync" out loud`);
            const substring = contentNote("Long", "synchronize the database now");
            const typo = contentNote("Other", "please send the file");

            const results = search("=sync");

            expect(findNoteByTitle(results, "Paren")).toBeTruthy();
            expect(findNoteByTitle(results, "Comma")).toBeTruthy();
            expect(findNoteByTitle(results, "Quoted")).toBeTruthy();
            // no substring: "synchronize" is NOT matched
            expect(findNoteByTitle(results, "Long")).toBeFalsy();
            // no fuzzy: "send" is NOT matched
            expect(findNoteByTitle(results, "Other")).toBeFalsy();
            expect(results.length).toEqual(3);
        });

        // Docs: Search.md § "Exact match prefix (=)", example 3 (quoted phrase)
        it('`="project plan"` matches the exact phrase in title or content, including across punctuation', () => {
            const titlePhrase = contentNote("Project Plan", "");
            const bodyPhrase = contentNote("Roadmap", "the (project plan) is ready to share");
            const scattered = contentNote("Notes", "the plan for this project is late");

            const results = search('="project plan"');

            expect(findNoteByTitle(results, "Project Plan")).toBeTruthy();
            expect(findNoteByTitle(results, "Roadmap")).toBeTruthy();
            // the words are present but not as a consecutive phrase → no match
            expect(findNoteByTitle(results, "Notes")).toBeFalsy();
            expect(results.length).toEqual(2);
        });
    });

    describe('Attribute / property equality (=, !=): strict full-value, case/diacritic-insensitive', () => {
        function buildCapitals() {
            const austria = note("Austria").label("capital", "Vienna");
            const somewhere = note("Somewhere").label("capital", "Vienna Austria");
            const czech = note("Czech Republic").label("capital", "Prague");
            const swiss = note("Switzerland").label("capital", "Zürich");
            rootNote.child(austria).child(somewhere).child(czech).child(swiss);
        }

        // Docs: Search.md § "Attribute and property equality", example 4
        it("`#capital=Vienna` matches the whole value `Vienna`, but NOT `Vienna Austria`", () => {
            buildCapitals();

            const results = search("#capital=Vienna");

            expect(findNoteByTitle(results, "Austria")).toBeTruthy();
            expect(findNoteByTitle(results, "Somewhere")).toBeFalsy();
            expect(results.length).toEqual(1);
        });

        // Docs: Search.md § "Attribute and property equality", example 4 (quoted full value)
        it('`#capital="Vienna Austria"` matches the full multi-word value', () => {
            buildCapitals();

            const results = search('#capital="Vienna Austria"');

            expect(findNoteByTitle(results, "Somewhere")).toBeTruthy();
            expect(findNoteByTitle(results, "Austria")).toBeFalsy();
            expect(results.length).toEqual(1);
        });

        // Docs: Search.md § "Attribute and property equality", example 4 (inversion)
        it("`#capital!=Vienna` inverts the equality: every capital label except `Vienna`", () => {
            buildCapitals();

            const results = search("#capital!=Vienna");

            expect(findNoteByTitle(results, "Austria")).toBeFalsy();
            expect(findNoteByTitle(results, "Somewhere")).toBeTruthy();
            expect(findNoteByTitle(results, "Czech Republic")).toBeTruthy();
            expect(findNoteByTitle(results, "Switzerland")).toBeTruthy();
            expect(results.length).toEqual(3);
        });

        // Docs: Search.md § "Attribute and property equality", example 4 (diacritic-insensitive)
        it("`#capital=Zurich` matches the diacritic value `Zürich` (equality is diacritic-insensitive)", () => {
            buildCapitals();

            const results = search("#capital=Zurich");

            expect(findNoteByTitle(results, "Switzerland")).toBeTruthy();
            expect(results.length).toEqual(1);
        });

        // Docs: Search.md § "Attribute and property equality", quick-search caveat.
        // Quick search / autocomplete run with fuzzyAttributeSearch, which rewrites attribute `=`
        // to `*=*` (contains); the same `#capital=Vienna` that is strict in full search also
        // matches the substring value `Vienna Austria` there.
        it("quick search relaxes attribute `=` to a substring match (`#capital=Vienna` also matches `Vienna Austria`)", () => {
            buildCapitals();

            const results = searchService.findResultsWithQuery(
                "#capital=Vienna",
                new SearchContext({ fuzzyAttributeSearch: true })
            );

            expect(findNoteByTitle(results, "Austria")).toBeTruthy();
            expect(findNoteByTitle(results, "Somewhere")).toBeTruthy();
        });
    });

    describe('Fuzzy operators (~= fuzzy-equals, ~* fuzzy-contains)', () => {
        // Docs: Search.md § "Fuzzy operators", example 5
        it("`note.title ~= boks` finds title `Books`; `#author ~= tolkein` finds label value `tolkien`", () => {
            const books = note("Books").label("author", "Tolkien");
            rootNote.child(books);

            // fuzzy-equals on a note property (1 edit: boks → books)
            expect(findNoteByTitle(search("note.title ~= boks"), "Books")).toBeTruthy();
            // fuzzy-equals on a label value (typo: tolkein → tolkien)
            expect(findNoteByTitle(search("#author ~= tolkein"), "Books")).toBeTruthy();
        });

        // Docs: Search.md § "Fuzzy operators", example 6
        it("`note.content ~* progr` and `~* programing` both find content `programming`", () => {
            const prog = contentNote("Prog", "learn programming today");

            // fragment-contains: a proper substring fragment matches
            expect(rank(search("note.content ~* progr"), prog.noteId)).toBeGreaterThanOrEqual(0);
            // fuzzy-contains: a 1-edit typo that is not a substring still matches
            expect(rank(search("note.content ~* programing"), prog.noteId)).toBeGreaterThanOrEqual(0);
        });
    });

    describe('Fuzzy tolerance: token length decides allowed edits', () => {
        // Docs: Search.md § "Fuzzy tolerance", length-1-to-3 tier (0 edits)
        it("`cat` (length 3) does NOT find `car`: no edits are allowed below 4 characters", () => {
            const car = contentNote("Vehicle", "a bright red car");

            expect(rank(search("cat"), car.noteId)).toEqual(-1);
        });

        // Docs: Search.md § "Fuzzy tolerance", length-4-to-6 tier (1 edit)
        it("`carr` (length 4) finds `card`: one edit is allowed for 4-6 character tokens", () => {
            const card = contentNote("Wallet", "a blue debit card");

            expect(rank(search("carr"), card.noteId)).toBeGreaterThanOrEqual(0);
        });

        // Docs: Search.md § "Fuzzy tolerance", length-4-to-6 tier rejects 2 edits
        it("`ceck` (length 4) does NOT find `tech`: two edits exceed the 1-edit budget", () => {
            const tech = contentNote("News", "the latest tech trends");

            expect(rank(search("ceck"), tech.noteId)).toEqual(-1);
        });

        // Docs: Search.md § "Fuzzy tolerance", length-7+ tier (2 edits)
        it("`combinef` (length 8) finds `combined`: two edits are allowed for 7+ character tokens", () => {
            const combined = contentNote("Build", "the values were combined together");

            expect(rank(search("combinef"), combined.noteId)).toBeGreaterThanOrEqual(0);
        });
    });

    describe('Phrase and proximity ranking', () => {
        // Docs: Search.md § "Relevance ranking", example 8
        it("`you and me` ranks the exact phrase above scattered words", () => {
            const phrase = contentNote("Alpha", "I like you and me as a phrase");
            const scattered = contentNote("Beta", "the menu is here and you know it");

            const results = search("you and me");

            const phraseRank = rank(results, phrase.noteId);
            const scatteredRank = rank(results, scattered.noteId);

            expect(phraseRank).toBeGreaterThanOrEqual(0);
            expect(scatteredRank).toBeGreaterThanOrEqual(0);
            expect(phraseRank).toBeLessThan(scatteredRank);
        });
    });

    describe('Link and reference indexing: reference-link target titles are searchable', () => {
        // Docs: Search.md § "What is searchable", example 9
        it("a note that only reference-links to `Special Topic` is found by `special topic`; the target ranks first", () => {
            const target = contentNote("Special Topic", "");
            const linker = contentNote(
                "Linker",
                `<p>see <a class="reference-link" href="#root/${target.noteId}"></a></p>`
            );

            const results = search("special topic");

            const targetRank = rank(results, target.noteId);
            const linkerRank = rank(results, linker.noteId);

            expect(targetRank).toBeGreaterThanOrEqual(0);
            expect(linkerRank).toBeGreaterThanOrEqual(0);
            // the linked target (direct title match) ranks above the linking note (indirect match)
            expect(targetRank).toBeLessThan(linkerRank);
        });

        // Docs: Search.md § "What is searchable", example 9 (single word)
        it("a single word `special` from the target's title still finds the reference-linking note", () => {
            const target = contentNote("Special Topic", "");
            const linker = contentNote(
                "Linker",
                `<p>see <a class="reference-link" href="#root/${target.noteId}"></a></p>`
            );

            const results = search("special");

            expect(rank(results, target.noteId)).toBeGreaterThanOrEqual(0);
            expect(rank(results, linker.noteId)).toBeGreaterThanOrEqual(0);
        });

        // Docs: Search.md § "What is searchable", example 9 (diacritic-insensitive)
        it("`zurich` finds a note reference-linking to a note titled `Zürich` (diacritics normalized)", () => {
            const target = contentNote("Zürich", "");
            const linker = contentNote(
                "Linker",
                `<p>see <a class="reference-link" href="#root/${target.noteId}"></a></p>`
            );

            const results = search("zurich");

            expect(rank(results, linker.noteId)).toBeGreaterThanOrEqual(0);
        });
    });

    describe('Diacritics: normalization strips accents on both sides', () => {
        // Docs: Search.md § "Diacritics", example 10
        it("`ktory` finds `ktorý`, and `ktorý` finds `ktory`", () => {
            const accented = contentNote("Slovak", "slovo ktorý znamena nieco");
            const plain = contentNote("Plain", "the word ktory appears here");

            expect(findNoteByTitle(search("ktory"), "Slovak")).toBeTruthy();
            expect(findNoteByTitle(search("ktorý"), "Plain")).toBeTruthy();
        });
    });

    describe('Regular expressions (%=)', () => {
        // Docs: Search.md § "Regular expressions", example 11
        it("`note.content %= 'colou?r'` finds both `color` and `colour`", () => {
            const us = contentNote("US spelling", "my favorite color of all");
            const uk = contentNote("UK spelling", "my favourite colour of all");

            const results = search("note.content %= 'colou?r'");

            expect(findNoteByTitle(results, "US spelling")).toBeTruthy();
            expect(findNoteByTitle(results, "UK spelling")).toBeTruthy();
            expect(results.length).toEqual(2);
        });
    });

    // ------------------------------------------------------------------
    // Legacy reference examples (pre-existing docs sections). Each of the
    // example strings already present in Search.md is validated here so the
    // whole document is covered, not only the newly-authored sections.
    // ------------------------------------------------------------------

    describe('Legacy: Simple Note Search Examples', () => {
        // Docs: Search.md § "Simple Note Search Examples", `rings tolkien`
        it("`rings tolkien` finds a note containing both words, not one with only `rings`", () => {
            contentNote("Both", "the rings by tolkien are legendary");
            contentNote("OnlyRings", "the rings saga continues");

            const results = search("rings tolkien");

            expect(findNoteByTitle(results, "Both")).toBeTruthy();
            expect(findNoteByTitle(results, "OnlyRings")).toBeFalsy();
            expect(results.length).toEqual(1);
        });

        // Docs: Search.md § "Simple Note Search Examples", `"The Lord of the Rings" Tolkien`
        it('`"The Lord of the Rings" Tolkien` requires the exact phrase plus the word', () => {
            contentNote("Book", "The Lord of the Rings was written by Tolkien");
            contentNote("Scrambled", "the rings lord of the tolkien mixed up");

            const results = search('"The Lord of the Rings" Tolkien');

            expect(findNoteByTitle(results, "Book")).toBeTruthy();
            expect(findNoteByTitle(results, "Scrambled")).toBeFalsy();
            expect(results.length).toEqual(1);
        });

        // Docs: Search.md § "Simple Note Search Examples", `note.content *=* rings OR note.content *=* tolkien`
        it("`note.content *=* rings OR note.content *=* tolkien` matches either substring", () => {
            contentNote("RingsOnly", "many rings here");
            contentNote("TolkienOnly", "written by tolkien");
            contentNote("Neither", "nothing relevant at all");

            const results = search("note.content *=* rings OR note.content *=* tolkien");

            expect(findNoteByTitle(results, "RingsOnly")).toBeTruthy();
            expect(findNoteByTitle(results, "TolkienOnly")).toBeTruthy();
            expect(findNoteByTitle(results, "Neither")).toBeFalsy();
            expect(results.length).toEqual(2);
        });

        // Docs: Search.md § "Simple Note Search Examples", `towers #book`, `towers #book or #author`, `towers #!book`
        it("combines full-text `towers` with label filters `#book`, `#book or #author`, `#!book`", () => {
            rootNote
                .child(note("Two Towers").label("book"))
                .child(note("Grey Towers").label("author", "someone"))
                .child(note("Dark Towers"))
                .child(note("Random Author").label("author", "other"));

            // full-text AND a label
            let results = search("towers #book");
            expect(findNoteByTitle(results, "Two Towers")).toBeTruthy();
            expect(results.length).toEqual(1);

            // full-text AND (labelA OR labelB): the author-only note (no "towers") is excluded
            results = search("towers #book or #author");
            expect(findNoteByTitle(results, "Two Towers")).toBeTruthy();
            expect(findNoteByTitle(results, "Grey Towers")).toBeTruthy();
            expect(findNoteByTitle(results, "Random Author")).toBeFalsy();
            expect(results.length).toEqual(2);

            // full-text AND NOT a label
            results = search("towers #!book");
            expect(findNoteByTitle(results, "Grey Towers")).toBeTruthy();
            expect(findNoteByTitle(results, "Dark Towers")).toBeTruthy();
            expect(findNoteByTitle(results, "Two Towers")).toBeFalsy();
            expect(results.length).toEqual(2);
        });

        // Docs: Search.md § "Simple Note Search Examples", `#book #publicationYear = 1954`,
        //  `#book #publicationYear >= 1950 #publicationYear < 1960`, `#publicationYear %= '19[0-9]{2}'`
        it("filters by exact, numeric-range and regex label values on `publicationYear`", () => {
            rootNote
                .child(note("The Lord of the Rings").label("book").label("publicationYear", "1954"))
                .child(note("The Hobbit").label("book").label("publicationYear", "1937"))
                .child(note("Later Book").label("book").label("publicationYear", "1965"))
                .child(note("Modern Book").label("book").label("publicationYear", "2001"));

            // exact numeric equality
            let results = search("#book #publicationYear = 1954");
            expect(findNoteByTitle(results, "The Lord of the Rings")).toBeTruthy();
            expect(results.length).toEqual(1);

            // numeric range (the 1950s)
            results = search("#book #publicationYear >= 1950 #publicationYear < 1960");
            expect(findNoteByTitle(results, "The Lord of the Rings")).toBeTruthy();
            expect(results.length).toEqual(1);

            // regex: a 4-digit year in the 1900s
            results = search("#publicationYear %= '19[0-9]{2}'");
            expect(findNoteByTitle(results, "The Lord of the Rings")).toBeTruthy();
            expect(findNoteByTitle(results, "The Hobbit")).toBeTruthy();
            expect(findNoteByTitle(results, "Later Book")).toBeTruthy();
            expect(findNoteByTitle(results, "Modern Book")).toBeFalsy();
            expect(results.length).toEqual(3);
        });

        // Docs: Search.md § "Simple Note Search Examples", `#genre *=* fan`
        it("`#genre *=* fan` matches a label value containing the substring `fan`", () => {
            rootNote
                .child(note("Fantasy Novel").label("genre", "fantasy"))
                .child(note("SciFi Novel").label("genre", "science fiction"));

            const results = search("#genre *=* fan");

            expect(findNoteByTitle(results, "Fantasy Novel")).toBeTruthy();
            expect(findNoteByTitle(results, "SciFi Novel")).toBeFalsy();
            expect(results.length).toEqual(1);
        });

        // Docs: Search.md § "Simple Note Search Examples", `#dateNote >= TODAY-30`
        it("`#dateNote >= TODAY-30` matches a recent date but not an old one (smart date)", () => {
            rootNote
                .child(note("Recent").label("dateNote", dateUtils.localNowDate()))
                .child(note("Old").label("dateNote", "2000-01-01"));

            const results = search("#dateNote >= TODAY-30");

            expect(findNoteByTitle(results, "Recent")).toBeTruthy();
            expect(findNoteByTitle(results, "Old")).toBeFalsy();
            expect(results.length).toEqual(1);
        });

        // Docs: Search.md § "Simple Note Search Examples", `~author.title *=* Tolkien`
        it("`~author.title *=* Tolkien` matches via the related author note's title", () => {
            const tolkien = note("J. R. R. Tolkien");
            const herbert = note("Frank Herbert");
            rootNote
                .child(tolkien)
                .child(herbert)
                .child(note("Lord of the Rings").relation("author", tolkien.note))
                .child(note("Dune").relation("author", herbert.note));

            const results = search("~author.title *=* Tolkien");

            expect(findNoteByTitle(results, "Lord of the Rings")).toBeTruthy();
            expect(findNoteByTitle(results, "Dune")).toBeFalsy();
            expect(results.length).toEqual(1);
        });

        // Docs: Search.md § "Simple Note Search Examples", `note.content %= '\d{2}:\d{2} (PM|AM)'`
        // NOTE: the docs render the backslashes as `\\d` (a literal backslash must be
        // escaped in the query); in JS source that literal `\\` is written `\\\\`.
        it("`note.content %= '\\\\d{2}:\\\\d{2} (PM|AM)'` matches note content mentioning a time", () => {
            contentNote("Meeting", "the call is at 12:30 PM today");
            contentNote("Plain", "no time here just words");

            const results = search("note.content %= '\\\\d{2}:\\\\d{2} (PM|AM)'");

            expect(findNoteByTitle(results, "Meeting")).toBeTruthy();
            expect(findNoteByTitle(results, "Plain")).toBeFalsy();
            expect(results.length).toEqual(1);
        });
    });

    describe('Legacy: Advanced Use Cases', () => {
        // Docs: Search.md § "Advanced Use Cases", `~author.relations.son.title = 'Christopher Tolkien'`
        it("`~author.relations.son.title = 'Christopher Tolkien'` traverses two relation hops", () => {
            const christopher = note("Christopher Tolkien");
            const brian = note("Brian Herbert");
            const jrr = note("J. R. R. Tolkien").relation("son", christopher.note);
            const frank = note("Frank Herbert").relation("son", brian.note);
            rootNote
                .child(christopher)
                .child(brian)
                .child(jrr)
                .child(frank)
                .child(note("Lord of the Rings").label("book").relation("author", jrr.note))
                .child(note("Dune").label("book").relation("author", frank.note));

            const results = search("~author.relations.son.title = 'Christopher Tolkien'");

            expect(findNoteByTitle(results, "Lord of the Rings")).toBeTruthy();
            expect(findNoteByTitle(results, "Dune")).toBeFalsy();
            expect(results.length).toEqual(1);
        });

        // Docs: Search.md § "Advanced Use Cases", boolean expression with grouping parentheses
        it("`~author.title *= Tolkien OR (#publicationDate >= 1954 AND #publicationDate <= 1960)` groups clauses", () => {
            const tolkien = note("J. R. R. Tolkien");
            rootNote
                .child(tolkien)
                .child(note("Lord of the Rings").relation("author", tolkien.note))
                .child(note("Mid Century").label("publicationDate", "1955"))
                .child(note("Modern").label("publicationDate", "1990"));

            const results = search("~author.title *= Tolkien OR (#publicationDate >= 1954 AND #publicationDate <= 1960)");

            expect(findNoteByTitle(results, "Lord of the Rings")).toBeTruthy();
            expect(findNoteByTitle(results, "Mid Century")).toBeTruthy();
            expect(findNoteByTitle(results, "Modern")).toBeFalsy();
            expect(results.length).toEqual(2);
        });

        // Docs: Search.md § "Advanced Use Cases", `note.parents.title`, `note.parents.parents.title`, `note.ancestors.title`
        it("filters by parent, grandparent and ancestor title against a `Books` subtree", () => {
            const lotr = note("Lord of the Rings");
            const fiction = note("Fiction").child(lotr);
            const books = note("Books").child(fiction);
            rootNote.child(books).child(note("Movies").child(note("Inception")));

            // direct parent named Books
            let results = search("note.parents.title = 'Books'");
            expect(findNoteByTitle(results, "Fiction")).toBeTruthy();
            expect(results.length).toEqual(1);

            // grandparent named Books
            results = search("note.parents.parents.title = 'Books'");
            expect(findNoteByTitle(results, "Lord of the Rings")).toBeTruthy();
            expect(results.length).toEqual(1);

            // any ancestor named Books. The filter is subtree-inclusive: it
            // returns the "Books" note itself as well as its descendants.
            results = search("note.ancestors.title = 'Books'");
            expect(findNoteByTitle(results, "Fiction")).toBeTruthy();
            expect(findNoteByTitle(results, "Lord of the Rings")).toBeTruthy();
            expect(findNoteByTitle(results, "Books")).toBeTruthy();
            expect(findNoteByTitle(results, "Inception")).toBeFalsy();
            expect(results.length).toEqual(3);
        });

        // Docs: Search.md § "Advanced Use Cases", `note.children.title = 'sub-note'`
        it("`note.children.title = 'sub-note'` matches a note that has such a child", () => {
            rootNote
                .child(note("Parent Note").child(note("sub-note")))
                .child(note("Lonely Note"));

            const results = search("note.children.title = 'sub-note'");

            expect(findNoteByTitle(results, "Parent Note")).toBeTruthy();
            expect(findNoteByTitle(results, "Lonely Note")).toBeFalsy();
            expect(results.length).toEqual(1);
        });
    });

    describe('Legacy: Note Properties', () => {
        // Docs: Search.md § "Search with Note Properties", `note.type = code AND note.mime = 'application/json'`
        it("`note.type = code AND note.mime = 'application/json'` filters by type and mime", () => {
            rootNote
                .child(note("Config", { type: "code", mime: "application/json" }))
                .child(note("Script", { type: "code", mime: "application/javascript" }))
                .child(note("Doc", { type: "text", mime: "text/html" }));

            const results = search("note.type = code AND note.mime = 'application/json'");

            expect(findNoteByTitle(results, "Config")).toBeTruthy();
            expect(findNoteByTitle(results, "Script")).toBeFalsy();
            expect(findNoteByTitle(results, "Doc")).toBeFalsy();
            expect(results.length).toEqual(1);
        });
    });

    describe('Legacy: Order by and Limit', () => {
        // Docs: Search.md § "Order by and Limit", `#author=Tolkien orderBy #publicationDate desc, note.title limit 10`
        it("orders by publication date descending with a title tie-breaker, limited", () => {
            rootNote
                .child(note("The Hobbit").label("author", "Tolkien").label("publicationDate", "1937"))
                .child(note("Fellowship").label("author", "Tolkien").label("publicationDate", "1954"))
                .child(note("Two Towers").label("author", "Tolkien").label("publicationDate", "1954"))
                .child(note("Dune").label("author", "Herbert").label("publicationDate", "1965"));

            const results = search("#author=Tolkien orderBy #publicationDate desc, note.title limit 10");

            // Only the three Tolkien books; Dune (author Herbert) is excluded.
            expect(results.length).toEqual(3);
            // 1954 books first (ties broken by title ascending), then 1937.
            expect(becca.notes[results[0].noteId]?.title).toEqual("Fellowship");
            expect(becca.notes[results[1].noteId]?.title).toEqual("Two Towers");
            expect(becca.notes[results[2].noteId]?.title).toEqual("The Hobbit");
        });
    });

    describe('Legacy: Negation', () => {
        // Docs: Search.md § "Negation", `#book AND not(note.ancestors.title = 'Tolkien')`
        // NOTE: the docs previously wrote the singular `note.ancestor.title`, which is an
        // unrecognized property specifier and returns garbage; corrected to the plural
        // `note.ancestors.title` (see task report).
        it("`#book AND not(note.ancestors.title = 'Tolkien')` finds books outside the Tolkien subtree", () => {
            rootNote
                .child(note("Tolkien").child(note("LOTR").label("book")))
                .child(note("Herbert").child(note("Dune").label("book")));

            const results = search("#book AND not(note.ancestors.title = 'Tolkien')");

            expect(findNoteByTitle(results, "Dune")).toBeTruthy();
            expect(findNoteByTitle(results, "LOTR")).toBeFalsy();
            expect(results.length).toEqual(1);
        });
    });

    describe("Search functions and the search by edit date", () => {
        beforeEach(() => {
            // A Tuesday in the middle of a month, so that the last seven days stay in it.
            vi.useFakeTimers({ now: new Date(2027, 2, 16, 10, 0), toFake: [ "Date" ] });
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        /** A note with the local times of its creation and of its last change. */
        function editedNote(title: string, created: string, modified = created, parent = rootNote) {
            const builder = note(title);
            builder.note.dateCreated = `${created}:00.000+0000`;
            builder.note.dateModified = `${modified}:00.000+0000`;
            parent.child(builder);
            return builder;
        }

        /** Saves new content for the notes on a day of March 2027, as the editor does. */
        function editOn(day: number, ...notes: BNote[]) {
            vi.setSystemTime(new Date(2027, 2, day, 9, 0));
            getContext().init(() => {
                for (const edited of notes) {
                    noteService.updateNoteData(edited.noteId, `text of day ${day}`);
                }
            });
        }

        function titlesFound(query: string) {
            return search(query).map(({ noteId }) => becca.notes[noteId]?.title).sort();
        }

        // Docs: Search.md § "Search functions", `note.isEditedOn(TODAY)`
        it("`note.isEditedOn(TODAY)` finds the notes that were edited today", () => {
            editedNote("Today", "2027-03-16 08:00");
            editedNote("Yesterday", "2027-03-15 23:59");

            expect(titlesFound("note.isEditedOn(TODAY)")).toEqual([ "Today" ]);
        });

        // Docs: Search.md § "Search functions", `note.parents.isEditedOn(TODAY)`
        it("`note.parents.isEditedOn(TODAY)` finds the notes with a parent edited today", () => {
            const parent = editedNote("Parent", "2027-03-16 08:00");
            editedNote("Child", "2027-03-01 08:00", "2027-03-01 08:00", parent);
            editedNote("Other", "2027-03-01 08:00");

            expect(titlesFound("note.parents.isEditedOn(TODAY)")).toEqual([ "Child" ]);
        });

        // Docs: Search.md § "Search functions", `~author.isEditedOn(TODAY)`
        it("`~author.isEditedOn(TODAY)` finds the notes whose author was edited today", () => {
            const author = editedNote("Author", "2027-03-01 08:00", "2027-03-16 09:00");
            editedNote("Book", "2027-02-01 08:00").relation("author", author.note);
            const idle = editedNote("Idle author", "2027-03-01 08:00");
            editedNote("Old book", "2027-02-01 08:00").relation("author", idle.note);

            expect(titlesFound("~author.isEditedOn(TODAY)")).toEqual([ "Book" ]);
        });

        // Docs: Search.md § "Search functions", `#book and not(note.isEditedOn(YEAR))`
        it("`#book and not(note.isEditedOn(YEAR))` finds the books not edited this year", () => {
            editedNote("Last year", "2026-05-01 08:00").label("book");
            editedNote("This year", "2026-05-01 08:00", "2027-01-02 08:00").label("book");
            editedNote("No book", "2026-05-01 08:00");

            expect(titlesFound("#book and not(note.isEditedOn(YEAR))")).toEqual([ "Last year" ]);
        });

        // Docs: Search.md § "Search functions", `note.isEditedOn(TODAY) = true`, a comma between
        // two dates, and an error in a search that uses a function
        it("finds no notes for a function compared with a value or given two dates with a comma",
            () => {
                editedNote("Today", "2027-03-16 08:00").label("book");
                const rows: [ string, string ][] = [
                    [ "note.isEditedOn(TODAY) = true",
                        "A search function is not compared with a value" ],
                    [ "note.isEditedOn(2027-03-16, 2027-03-22)",
                        "Example: note.isEditedOn(2027-03-16 -> 2027-03-22)" ],
                    [ "#book or note.isEditedOn(yesterday)", "is not a date or a range of dates" ]
                ];
                for (const [ query, error ] of rows) {
                    const context = new SearchContext();
                    expect(searchService.findResultsWithQuery(query, context), query).toEqual([]);
                    expect(context.getError(), query).toContain(error);
                }
            });

        // Docs: Search.md § "Search by edit date", `note.isEditedOn(2027-03-16)`
        it("`note.isEditedOn(2027-03-16)` finds the notes edited on that day", () => {
            editedNote("That day", "2027-03-16 23:59");
            editedNote("Day before", "2027-03-15 23:59");
            editedNote("Day after", "2027-03-17 00:00");

            expect(titlesFound("note.isEditedOn(2027-03-16)")).toEqual([ "That day" ]);
        });

        // Docs: Search.md § "Search by edit date", `note.isEditedOn(TODAY-1)`
        it("`note.isEditedOn(TODAY-1)` finds the notes edited yesterday", () => {
            editedNote("Yesterday", "2027-03-15 12:00");
            editedNote("Today", "2027-03-16 08:00");

            expect(titlesFound("note.isEditedOn(TODAY-1)")).toEqual([ "Yesterday" ]);
        });

        // Docs: Search.md § "Search by edit date", `note.isEditedOn(TODAY-6 -> TODAY)`
        it("`note.isEditedOn(TODAY-6 -> TODAY)` finds the notes edited in the last seven days",
            () => {
                editedNote("Six days ago", "2027-03-10 00:00");
                editedNote("Today", "2027-03-16 08:00");
                editedNote("Seven days ago", "2027-03-09 23:59");

                expect(titlesFound("note.isEditedOn(TODAY-6 -> TODAY)"))
                    .toEqual([ "Six days ago", "Today" ]);
            });

        // Docs: Search.md § "Search by edit date", `note.isEditedOn(2027-03-16 -> 2027-03-22)`
        it("`note.isEditedOn(2027-03-16 -> 2027-03-22)` finds both dates and the days between them",
            () => {
                editedNote("First day", "2027-03-16 00:00");
                editedNote("Last day", "2027-03-22 23:59");
                editedNote("Day after", "2027-03-23 00:00");

                const expected = [ "First day", "Last day" ];
                expect(titlesFound("note.isEditedOn(2027-03-16 -> 2027-03-22)")).toEqual(expected);
                expect(titlesFound("note.isEditedOn(2027-03-16 → 2027-03-22)")).toEqual(expected);
            });

        // Docs: Search.md § "Search by edit date", `note.isEditedOn(2027-03-16 09:00 -> 12:00)`
        it("`note.isEditedOn(2027-03-16 09:00 -> 12:00)` finds the hours of one day", () => {
            editedNote("Morning", "2027-03-16 09:00");
            editedNote("Noon", "2027-03-16 12:00");
            editedNote("Early", "2027-03-16 08:59");
            editedNote("Afternoon", "2027-03-16 12:01");

            expect(titlesFound("note.isEditedOn(2027-03-16 09:00 -> 12:00)"))
                .toEqual([ "Morning", "Noon" ]);
        });

        // Docs: Search.md § "Search by edit date", `note.isEditedOn(MONTH-1)`
        it("`note.isEditedOn(MONTH-1)` finds the notes edited last month", () => {
            editedNote("February", "2027-02-28 23:59");
            editedNote("March", "2027-03-01 00:00");
            editedNote("January", "2027-01-31 23:59");

            expect(titlesFound("note.isEditedOn(MONTH-1)")).toEqual([ "February" ]);
        });

        // Docs: Search.md § "Search by edit date", when a note was edited on a date, and
        // `note.dateModified`
        it("finds a note on the dates of its creation, of its last change and of its revisions",
            () => {
                vi.setSystemTime(new Date(2027, 2, 1, 9, 0));
                const report = contentNote("Report", "text");
                editOn(5, report);
                editOn(8, report);
                editOn(12, report);

                for (const day of [ "2027-03-01", "2027-03-05", "2027-03-08", "2027-03-12" ]) {
                    expect(titlesFound(`note.isEditedOn(${day})`), day).toEqual([ "Report" ]);
                }
                for (const day of [ "2027-03-02", "2027-03-06", "2027-03-13" ]) {
                    expect(titlesFound(`note.isEditedOn(${day})`), day).toEqual([]);
                }
                expect(titlesFound("note.dateModified =* '2027-03-12'")).toEqual([ "Report" ]);
                expect(titlesFound("note.dateModified =* '2027-03-05'")).toEqual([]);

                // Docs: Search.md § "Search by edit date", after the revisions are erased
                getContext().init(() => {
                    for (const revision of report.getRevisions()) {
                        revision.eraseRevision();
                    }
                });
                expect(titlesFound("note.isEditedOn(2027-03-01)")).toEqual([ "Report" ]);
                expect(titlesFound("note.isEditedOn(2027-03-12)")).toEqual([ "Report" ]);
                expect(titlesFound("note.isEditedOn(2027-03-02 -> 2027-03-11)")).toEqual([]);
            });

        // Docs: Search.md § "Search by edit date", a note that keeps no revisions
        it("finds a note with `#disableVersioning` only on its creation and last change dates",
            () => {
                vi.setSystemTime(new Date(2027, 2, 1, 9, 0));
                const plain = contentNote("Plain", "text");
                const unversioned = contentNote("Unversioned", "text");
                getContext().init(() => unversioned.setLabel("disableVersioning"));
                editOn(8, plain, unversioned);
                editOn(12, plain, unversioned);

                const both = [ "Plain", "Unversioned" ];
                expect(titlesFound("note.isEditedOn(2027-03-01)")).toEqual(both);
                expect(titlesFound("note.isEditedOn(2027-03-08)")).toEqual([ "Plain" ]);
                expect(titlesFound("note.isEditedOn(2027-03-12)")).toEqual(both);
            });

        // Docs: Search.md § "Search by edit date", how the search differs from the list of a day
        // note
        it("finds more than 50 notes, the day note itself, and archived notes only on request",
            () => {
                for (let index = 0; index < 51; index++) {
                    editedNote(`Note ${index}`, "2027-03-15 08:00");
                }
                expect(search("note.isEditedOn(2027-03-15)")).toHaveLength(51);

                editedNote("16 March", "2027-03-16 07:00").label("dateNote", "2027-03-16");
                editedNote("Archived", "2027-03-16 08:00").label("archived");
                expect(titlesFound("note.isEditedOn(2027-03-16)")).toEqual([ "16 March" ]);
                const withArchived = new SearchContext({ includeArchivedNotes: true });
                const found = searchService.findResultsWithQuery(
                    "note.isEditedOn(2027-03-16)", withArchived);
                expect(found.map(({ noteId }) => becca.notes[noteId]?.title).sort())
                    .toEqual([ "16 March", "Archived" ]);
            });
    });

    describe("Search by reminder date and by due date", () => {
        beforeEach(() => {
            // A Tuesday in the middle of a month, so that the next seven days stay in it.
            vi.useFakeTimers({ now: new Date(2027, 2, 16, 10, 0), toFake: [ "Date" ] });
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        /** A note under the root with a `#reminder` label for each value. */
        function reminderNote(title: string, ...values: string[]) {
            const builder = note(title);
            for (const value of values) {
                builder.label("reminder", value);
            }
            rootNote.child(builder);
            return builder.note;
        }

        /** A task of a task list, under the root, with a due date and other labels. */
        function taskNote(title: string, dueDate: string, labels: Record<string, string> = {}) {
            const builder = note(title).label("dueDate", dueDate);
            for (const [ name, value ] of Object.entries(labels)) {
                builder.label(name, value);
            }
            rootNote.child(builder);
        }

        function titlesFound(query: string) {
            return search(query).map(({ noteId }) => becca.notes[noteId]?.title).sort();
        }

        /** The local date `days` after today, as `YYYY-MM-DD`. */
        function today(days = 0) {
            const day = parseLocalDate(dateUtils.localNowDate());
            if (day === null) {
                throw new Error("localNowDate() gives a date.");
            }
            return formatLocalDate(day + days);
        }

        // Docs: Search.md § "Search by reminder date", `note.hasReminderFor(2027-03-16)`
        it("`note.hasReminderFor(2027-03-16)` finds the reminders on that day", () => {
            reminderNote("Dentist", "2027-03-16 09:30");
            reminderNote("Day before", "2027-03-15 23:59");

            expect(titlesFound("note.hasReminderFor(2027-03-16)")).toEqual([ "Dentist" ]);
        });

        // Docs: Search.md § "Search by reminder date", `note.hasReminderFor(2027-03-16 14:30)`
        it("`note.hasReminderFor(2027-03-16 14:30)` finds the reminders at that time", () => {
            reminderNote("Call", "2027-03-16 14:30");
            reminderNote("Later call", "2027-03-16 15:00");

            expect(titlesFound("note.hasReminderFor(2027-03-16 14:30)")).toEqual([ "Call" ]);
        });

        // Docs: Search.md § "Search by reminder date",
        // `note.hasReminderFor(2027-03-16 -> 2027-03-22)`
        it("`note.hasReminderFor(2027-03-16 -> 2027-03-22)` finds a range of days, also with →",
            () => {
                reminderNote("Thursday", "2027-03-18");
                reminderNote("Last day", "2027-03-22 23:30");
                reminderNote("Day after", "2027-03-23");

                const expected = [ "Last day", "Thursday" ];
                expect(titlesFound("note.hasReminderFor(2027-03-16 -> 2027-03-22)"))
                    .toEqual(expected);
                expect(titlesFound("note.hasReminderFor(2027-03-16 → 2027-03-22)"))
                    .toEqual(expected);
            });

        // Docs: Search.md § "Search by reminder date",
        // `note.hasReminderFor(2027-03-16 12:00 -> 18:00)`
        it("`note.hasReminderFor(2027-03-16 12:00 -> 18:00)` finds the hours of one day", () => {
            reminderNote("Lunch", "2027-03-16 13:00");
            reminderNote("Morning", "2027-03-16 11:59");
            reminderNote("Evening", "2027-03-16 18:30");

            expect(titlesFound("note.hasReminderFor(2027-03-16 12:00 -> 18:00)"))
                .toEqual([ "Lunch" ]);
        });

        // Docs: Search.md § "Search by reminder date", `note.hasReminderFor(TODAY)`
        it("`note.hasReminderFor(TODAY)` finds the reminders of today", () => {
            reminderNote("Today", `${today()} 18:00`);
            reminderNote("Tomorrow", today(1));

            expect(titlesFound("note.hasReminderFor(TODAY)")).toEqual([ "Today" ]);
        });

        // Docs: Search.md § "Search by reminder date", `note.hasReminderFor(TODAY -> TODAY+6)`
        it("`note.hasReminderFor(TODAY -> TODAY+6)` finds the reminders of the next seven days",
            () => {
                reminderNote("Today", today());
                reminderNote("Sixth day", today(6));
                reminderNote("Seventh day", today(7));

                expect(titlesFound("note.hasReminderFor(TODAY -> TODAY+6)"))
                    .toEqual([ "Sixth day", "Today" ]);
            });

        // Docs: Search.md § "Search by reminder date", `note.hasReminderFor(MONTH)`
        it("`note.hasReminderFor(MONTH)` finds the reminders of this month", () => {
            reminderNote("This month", `${today().slice(0, 7)}-01`);
            reminderNote("Next month", "2027-04-01");

            expect(titlesFound("note.hasReminderFor(MONTH)")).toEqual([ "This month" ]);
        });

        // Docs: Search.md § "Search by reminder date",
        // `note.hasReminderFor(TODAY -> TODAY+6) and not(note.hasReminderFor(TODAY))`
        it("leaves out the reminders of today with `and not(note.hasReminderFor(TODAY))`", () => {
            reminderNote("Tomorrow", today(1));
            reminderNote("Today", today());
            reminderNote("Today and later", today(), today(3));
            rootNote.child(note("No reminder"));

            const query =
                "note.hasReminderFor(TODAY -> TODAY+6) and not(note.hasReminderFor(TODAY))";
            expect(titlesFound(query)).toEqual([ "Tomorrow" ]);
        });

        // Docs: Search.md § "Search functions", the forms of a date
        it("reads a time, a month, a year and the date values as the table of forms says", () => {
            reminderNote("Afternoon", `${today()} 14:30`);
            reminderNote("Next week", today(7));
            reminderNote("Last month", "2027-02-10");

            expect(titlesFound("note.hasReminderFor(14:30)")).toEqual([ "Afternoon" ]);
            expect(titlesFound("note.hasReminderFor(2027-03)"))
                .toEqual([ "Afternoon", "Next week" ]);
            expect(titlesFound("note.hasReminderFor(2027)"))
                .toEqual([ "Afternoon", "Last month", "Next week" ]);
            expect(titlesFound("note.hasReminderFor(TODAY+7)")).toEqual([ "Next week" ]);
            expect(titlesFound("note.hasReminderFor(MONTH-1)")).toEqual([ "Last month" ]);
        });

        // Docs: Search.md § "Search functions", a time after an arrow
        it("reads an end time that comes before the start time on the next day", () => {
            reminderNote("Night", "2027-03-17 01:00");
            reminderNote("Morning", "2027-03-17 03:00");

            expect(titlesFound("note.hasReminderFor(2027-03-16 22:00 -> 02:00)"))
                .toEqual([ "Night" ]);
        });

        // Docs: Search.md § "Search by reminder date", what the search also finds
        it("finds a repeating reminder on each date, an advance time and each day of an event",
            () => {
                reminderNote("Weekly", "2027-03-01 09:00 RRULE:FREQ=WEEKLY");
                reminderNote("Early", "2027-03-20 14:30 notifyBeforeStart=1d");
                rootNote.child(note("Trip").label("reminder").label("startDate", "2027-03-24")
                    .label("endDate", "2027-03-26"));

                expect(titlesFound("note.hasReminderFor(2027-03-15)")).toEqual([ "Weekly" ]);
                expect(titlesFound("note.hasReminderFor(2027-03-22)")).toEqual([ "Weekly" ]);
                expect(titlesFound("note.hasReminderFor(2027-03-16)")).toEqual([]);
                expect(titlesFound("note.hasReminderFor(2027-03-19 14:30)")).toEqual([ "Early" ]);
                expect(titlesFound("note.hasReminderFor(2027-03-19 14:29)")).toEqual([]);
                expect(titlesFound("note.hasReminderFor(2027-03-20)")).toEqual([ "Early" ]);
                for (const day of [ "2027-03-24", "2027-03-25", "2027-03-26" ]) {
                    expect(titlesFound(`note.hasReminderFor(${day})`), day).toEqual([ "Trip" ]);
                }
                expect(titlesFound("note.hasReminderFor(2027-03-27)")).toEqual([]);
            });

        // Docs: Search.md § "Search by reminder date", an answered reminder
        it("still finds a reminder that was dismissed", () => {
            const dismissed = reminderNote("Dismissed", "2027-03-16 09:00");
            const key = getReminderKey({
                reminderClass: "reminder", anchorId: null, start: "2027-03-16T09:00",
                recurrence: null,
                leadTime: { days: 0, minutes: 0 }, end: null
            });
            const atMs = Date.UTC(2027, 2, 16, 7, 1);
            new BAttribute({
                attributeId: getStateAttributeId(dismissed.noteId, key), noteId: dismissed.noteId,
                type: "label", name: "reminder:state", value: formatReminderState({
                    key, occurrence: "2027-03-16T09:00", kind: "dismissed", answeredMs: atMs,
                    untilMs: null, atMs
                })
            });

            expect(titlesFound("note.hasReminderFor(2027-03-16)")).toEqual([ "Dismissed" ]);
        });

        // Docs: Search.md § "Search by reminder date", a reminder of a task that is done
        it("still finds the reminder of a task that is done, and no due date", () => {
            const done = reminderNote("Done", "2027-03-16 09:00");
            new BAttribute({ attributeId: "doneState", noteId: done.noteId, type: "label",
                name: "taskState", value: "done" });
            taskNote("Due", "2027-03-16", { due: "" });

            expect(titlesFound("note.hasReminderFor(2027-03-16)")).toEqual([ "Done" ]);
        });

        // Docs: Search.md § "Search by due date", `note.isDueOn(TODAY)`, `note.isDueOn(2027-03-16)`
        it("`note.isDueOn(TODAY)` and `note.isDueOn(2027-03-16)` find the notes due then", () => {
            taskNote("Task", today());
            taskNote("Task with a time", today(), { dueTime: "17:00" });
            taskNote("Tomorrow", today(1), { "due:notifyBeforeStart": "1d", due: "" });
            rootNote.child(note("Invoice").label("due", `${today()} | Pay the invoice`));
            reminderNote("Reminder", today());

            const expected = [ "Invoice", "Task", "Task with a time" ];
            expect(titlesFound("note.isDueOn(TODAY)")).toEqual(expected);
            expect(titlesFound("note.isDueOn(2027-03-16)")).toEqual(expected);
        });

        // Docs: Search.md § "Search by due date", `note.isDueOn(TODAY -> TODAY+6)`,
        // `note.isDueOn(MONTH)`
        it("`note.isDueOn(TODAY -> TODAY+6)` and `note.isDueOn(MONTH)` find the notes due then",
            () => {
                taskNote("Today", today());
                taskNote("Sixth day", today(6));
                taskNote("Seventh day", today(7));
                taskNote("Next month", "2027-04-01");

                expect(titlesFound("note.isDueOn(TODAY -> TODAY+6)"))
                    .toEqual([ "Sixth day", "Today" ]);
                expect(titlesFound("note.isDueOn(MONTH)"))
                    .toEqual([ "Seventh day", "Sixth day", "Today" ]);
            });

        // Docs: Search.md § "Search by due date",
        // `note.isDueOn(TODAY -> TODAY+6) and not(#taskState=done)`
        it("leaves out the tasks that are done with `and not(#taskState=done)`", () => {
            taskNote("Open", today(1));
            taskNote("Doing", today(1), { taskState: "doing" });
            taskNote("Done", today(1), { taskState: "done" });

            expect(titlesFound("note.isDueOn(TODAY -> TODAY+6)"))
                .toEqual([ "Doing", "Done", "Open" ]);
            expect(titlesFound("note.isDueOn(TODAY -> TODAY+6) and not(#taskState=done)"))
                .toEqual([ "Doing", "Open" ]);
        });

        // Docs: Search.md § "Search by due date", what the search finds
        it("finds a repeating due date on each date, and one that shows no notification", () => {
            taskNote("Weekly", "2027-03-01", { taskRecurrence: "RRULE:FREQ=WEEKLY" });
            taskNote("Off", "2027-03-15", { due: "off" });

            expect(titlesFound("note.isDueOn(2027-03-15)")).toEqual([ "Off", "Weekly" ]);
            expect(titlesFound("note.isDueOn(2027-03-22)")).toEqual([ "Weekly" ]);
        });
    });
});
