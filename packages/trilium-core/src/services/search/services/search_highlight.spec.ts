import { beforeEach, describe, expect, it } from "vitest";

import becca from "../../../becca/becca.js";
import BBranch from "../../../becca/entities/bbranch.js";
import BNote from "../../../becca/entities/bnote.js";
import { note, NoteBuilder } from "../../../test/becca_mocking.js";
import { normalizePreservingLength } from "../../utils/index.js";
import SearchContext from "../search_context.js";
import SearchResult from "../search_result.js";
import searchService from "./search.js";

let rootNote: NoteBuilder;

// "cafe" + combining acute accent (U+0301), an NFD-decomposed "café".
const DECOMPOSED_CAFE = "café";

function makeResult(title: string, snippet: string): SearchResult {
    const child = note(title);
    rootNote.child(child);
    const result = new SearchResult(["root", child.note.noteId]);
    result.contentSnippet = snippet;
    return result;
}

describe("normalizePreservingLength", () => {
    it("keeps ligatures that a naive stripper would expand (length preserved)", () => {
        for (const s of ["straße", "æther", "ǆungla", "ﬁle"]) {
            expect(normalizePreservingLength(s)).toHaveLength(s.length);
        }
    });

    it("strips diacritics from precomposed characters 1:1", () => {
        expect(normalizePreservingLength("café")).toBe("cafe");
        expect(normalizePreservingLength("Ñandú")).toBe("nandu");
        // İ lowercases to "i̇" (2 code units) under a naive lowercase; the NFD-strip
        // removes the dot first so it stays a single "i" and length is preserved.
        expect(normalizePreservingLength("İ")).toBe("i");
    });

    it("preserves length for NFD-decomposed content (keeps bare combining marks)", () => {
        expect(normalizePreservingLength(DECOMPOSED_CAFE)).toHaveLength(DECOMPOSED_CAFE.length);
    });

    it("preserves length for astral (surrogate-pair) characters", () => {
        const withEmoji = "a\u{1F600}b";
        expect(normalizePreservingLength(withEmoji)).toHaveLength(withEmoji.length);
    });
});

describe("highlightSearchResults", () => {
    beforeEach(() => {
        becca.reset();
        rootNote = new NoteBuilder(new BNote({ noteId: "root", title: "root", type: "text" }));
        new BBranch({ branchId: "none_root", noteId: "root", parentNoteId: "none", notePosition: 10 });
    });

    it("wraps a plain token in <b> markers", () => {
        const result = makeResult("Note", "hello match world");
        searchService.highlightSearchResults([result], ["match"]);
        expect(result.highlightedContentSnippet).toBe("hello <b>match</b> world");
    });

    it("aligns markers correctly past a ligature that would shift a length-changing normalizer", () => {
        const result = makeResult("Note", "straße match");
        searchService.highlightSearchResults([result], ["match"]);
        expect(result.highlightedContentSnippet).toBe("straße <b>match</b>");
    });

    it("aligns markers correctly past NFD-decomposed content (no index drift, no mid-marker split)", () => {
        const result = makeResult("Note", `${DECOMPOSED_CAFE} match`);
        searchService.highlightSearchResults([result], ["match"]);
        expect(result.highlightedContentSnippet).toBe(`${DECOMPOSED_CAFE} <b>match</b>`);
    });

    it("highlights in both diacritic directions, matching what the search itself matched", () => {
        // Matching runs on a normalized field, so the token has to be normalized the same way.
        // An accented query finds the note; without this the match it found went unmarked.
        const accentedToken = makeResult("Note", "slovo ktory znamena");
        searchService.highlightSearchResults([accentedToken], ["ktorý"]);
        expect(accentedToken.highlightedContentSnippet).toBe("slovo <b>ktory</b> znamena");

        const accentedContent = makeResult("Note", "slovo ktorý znamena");
        searchService.highlightSearchResults([accentedContent], ["ktory"]);
        expect(accentedContent.highlightedContentSnippet).toBe("slovo <b>ktorý</b> znamena");
    });

    it("highlights a Turkish dotless ı for an i in the query", () => {
        const result = makeResult("Note", "her kasım ayı");
        searchService.highlightSearchResults([result], ["kasim"]);
        expect(result.highlightedContentSnippet).toBe("her <b>kasım</b> ayı");
    });

    it.each([
        [ "Arabic vowel marks", "محمد", "مُحَمَّد" ],
        [ "Hebrew vowel marks", "שלום", "שָׁלוֹם" ],
        [ "a decomposed accent", "café", DECOMPOSED_CAFE ],
        // `ー` counts as a diacritic, so the tokens arrive without it.
        [ "the Japanese long vowel mark", "コヒ", "コーヒー" ],
        [ "a Hangul syllable written as separate jamo", "가나", "가나".normalize("NFD") ]
    ])("highlights a word with %s together with its marks", (_, token, word) => {
        const result = makeResult("Note", `a ${word} b`);
        searchService.highlightSearchResults([result], [ token ]);
        expect(result.highlightedContentSnippet).toBe(`a <b>${word}</b> b`);
    });

    it("highlights a token of separate jamo in a text that has the same", () => {
        const word = "가나".normalize("NFD");
        const result = makeResult("Note", `a ${word} b`);
        searchService.highlightSearchResults([result], [ word ]);
        expect(result.highlightedContentSnippet).toBe(`a <b>${word}</b> b`);
    });

    it("tells the Greek letter iota from the diacritic it equals when case is ignored", () => {
        const result = makeResult("Note", "και βιβλίο");
        searchService.highlightSearchResults([result], [ "βιβλίο", "α" ]);
        expect(result.highlightedContentSnippet).toBe("κ<b>α</b>ι <b>βιβλίο</b>");
    });

    it.each([
        [ "only diacritics", `${"^".repeat(7)}\u00b4`, "^".repeat(80) ],
        [ "a letter and its diacritics", `${"ι\u0301".repeat(8)}x`, `${"ι\u0301\u0345".repeat(80)}` ]
    ])("rejects a near miss of %s without retrying it in pieces", (_, token, text) => {
        const result = makeResult("Note", `${text} ${text} ${text}`);
        const start = performance.now();
        searchService.highlightSearchResults([result], [ token ]);
        expect(performance.now() - start).toBeLessThan(1000);
        expect(result.highlightedContentSnippet).not.toContain("<b>");
    });

    it.each([ "^", "^x", "(a+b)", "ʻŌlelo", "གྷ" ])("highlights the token %s as it is written", (token) => {
        const result = makeResult("Note", `1 ${token} 2`);
        searchService.highlightSearchResults([result], [ token ]);
        expect(result.highlightedContentSnippet).toBe(`1 <b>${token}</b> 2`);
    });

    it("highlights matches of a regex token via HighlightedTokenInfo", () => {
        const result = makeResult("Note", "coool result");
        searchService.highlightSearchResults([result], [{ token: "co+l", type: "regex" }]);
        expect(result.highlightedContentSnippet).toBe("<b>coool</b> result");
    });

    it("renders a fuzzy token in its own tag so it does not read as an exact hit", () => {
        const result = makeResult("Note", "hello match world");
        searchService.highlightSearchResults([result], [{ token: "match", type: "fuzzy" }]);
        expect(result.highlightedContentSnippet).toBe(`hello <b class="search-fuzzy-match">match</b> world`);
    });

    it("keeps the two marker pairs apart when both appear in one field", () => {
        const result = makeResult("Note", "exact and fuzzy");
        searchService.highlightSearchResults([result], [
            { token: "exact", type: "plain" },
            { token: "fuzzy", type: "fuzzy" }
        ]);
        expect(result.highlightedContentSnippet).toBe(
            `<b>exact</b> and <b class="search-fuzzy-match">fuzzy</b>`
        );
    });

    it("strips braces out of the text so it cannot forge either marker", () => {
        const result = makeResult("Note", "a {{match}} here");
        searchService.highlightSearchResults([result], [{ token: "match", type: "plain" }]);
        expect(result.highlightedContentSnippet).toBe("a <b>match</b> here");
    });

    it("skips invalid regex patterns instead of throwing", () => {
        const result = makeResult("Note", "plain text");
        expect(() =>
            searchService.highlightSearchResults([result], [{ token: "(unclosed", type: "regex" }])
        ).not.toThrow();
        expect(result.highlightedContentSnippet).toBe("plain text");
    });
});

describe("buildSearchResultDetails", () => {
    beforeEach(() => {
        becca.reset();
        rootNote = new NoteBuilder(new BNote({ noteId: "root", title: "root", type: "text" }));
        new BBranch({ branchId: "none_root", noteId: "root", parentNoteId: "none", notePosition: 10 });
    });

    it("maps results to the wire shape including noteId, titles, icon and highlighted attribute snippet", () => {
        const child = note("Meeting notes").label("project", "phoenix");
        rootNote.child(child);
        const result = new SearchResult(["root", child.note.noteId]);

        const searchContext = new SearchContext();
        searchContext.highlightedTokens.push("phoenix");

        const [details] = searchService.buildSearchResultDetails([result], searchContext);

        expect(details.noteId).toBe(child.note.noteId);
        expect(details.noteTitle).toBe("Meeting notes");
        expect(details.notePath).toBe(`root/${child.note.noteId}`);
        expect(details.notePathTitle).toContain("Meeting notes");
        expect(details.icon).toBeTruthy();
        expect(details.attributeSnippet).toContain("phoenix");
        expect(details.highlightedAttributeSnippet).toContain("<b>phoenix</b>");
    });

    it("leaves the help notes' docName and docUrl out of the attribute snippet", () => {
        const child = note("Hidden Notes")
            .label("docName", "User Guide/Hidden Notes")
            .label("docUrl", "https://docs.triliumnotes.org/hidden-notes")
            .label("topic", "hidden");
        rootNote.child(child);
        const result = new SearchResult(["root", child.note.noteId]);

        const searchContext = new SearchContext();
        searchContext.highlightedTokens.push("hidden");

        const [details] = searchService.buildSearchResultDetails([result], searchContext);

        expect(details.attributeSnippet).toBe(`#topic="hidden"`);
    });

    it("keeps a multi-line value on its attribute's line, the lines standing for attributes", () => {
        const child = note("Recipe").label("steps", "chop the onions\r\nfry them\n\nserve").label("course", "main");
        rootNote.child(child);
        const result = new SearchResult(["root", child.note.noteId]);

        const searchContext = new SearchContext();
        searchContext.highlightedTokens.push("onions", "main");

        const [details] = searchService.buildSearchResultDetails([result], searchContext);

        expect(details.attributeSnippet).toBe(`#steps="chop the onions fry them serve"\n#course="main"`);
        expect(details.highlightedAttributeSnippet?.split("<br>")).toHaveLength(2);
    });

    it("matches attribute values with a regex token from getHighlightedTokenInfos", () => {
        const child = note("Server config").label("env", "production");
        rootNote.child(child);
        const result = new SearchResult(["root", child.note.noteId]);

        const searchContext = new SearchContext();
        searchContext.highlightedTokens.push("prod[a-z]+");
        searchContext.regexTokens.add("prod[a-z]+");

        const [details] = searchService.buildSearchResultDetails([result], searchContext);

        expect(details.highlightedAttributeSnippet).toContain("<b>production</b>");
    });
});
