import { describe, expect, it, vi } from "vitest";

import {
    calculateExtraWindowUrl,
    calculateHash,
    getNavigationTarget,
    getNoteIdAndParentIdFromUrl,
    getNoteIdFromUrl,
    isSameViewScope,
    parseNavigationStateFromUrl
} from "./navigation_state";

const LOCATION = { protocol: "http:", host: "localhost:8080", pathname: "/", search: "" };

/** A split pane with every field a pane carries through the hash. */
const SOURCE_PANE = {
    notePath: "root/efgh", hoistedNoteId: "hoist", viewScope: { viewMode: "source" as const }
};

function parse(url: string | undefined) {
    return parseNavigationStateFromUrl(url, LOCATION);
}

describe("calculateHash", () => {
    it("returns an empty hash when there is neither a path nor a parameter", () => {
        expect(calculateHash({})).toBe("");
        expect(calculateHash({
            notePath: null, hoistedNoteId: "root", viewScope: { viewMode: "default" }
        })).toBe("");
    });

    it("writes the path alone, and every set parameter after it", () => {
        expect(calculateHash({ notePath: "root/abcd" })).toBe("#root/abcd");
        expect(calculateHash({
            notePath: "root/abcd",
            ntxId: "ntx1",
            hoistedNoteId: "hoist",
            viewScope: {
                viewMode: "source",
                attachmentId: "att1",
                block: "b1:b2",
                column: "col",
                columnTitle: "A title",
                columnIcon: "bx-star",
                columnColor: "#f00",
                card: "card1",
                page: "3",
                annotation: "ann",
                heading: "h1",
                searchTerms: [ "a,b", "c" ]
            }
        })).toBe("#root/abcd?ntxId=ntx1&hoistedNoteId=hoist&viewMode=source&attachmentId=att1"
            + "&block=b1:b2&column=col&columnTitle=A%20title&columnIcon=bx-star&columnColor=%23f00"
            + "&card=card1&page=3&annotation=ann&heading=h1&searchTerms=a%252Cb%2Cc");
    });

    it("writes parameters without a path, and serializes splits with the active one", () => {
        expect(calculateHash({ ntxId: "ntx1" })).toBe("#?ntxId=ntx1");
        expect(calculateHash({
            notePath: "root/abcd",
            splits: [ SOURCE_PANE, { notePath: null } ],
            activeSplit: 2
        })).toBe("#root/abcd?splits=root%2Fefgh%3FhoistedNoteId%3Dhoist%26viewMode%3Dsource%2C"
            + "&activeSplit=2");
        expect(calculateHash({ notePath: "root/abcd", splits: [], activeSplit: 2 }))
            .toBe("#root/abcd");
        expect(calculateHash({ notePath: "root/abcd", splits: [ { notePath: "root/efgh" } ] }))
            .toBe("#root/abcd?splits=root%2Fefgh");
    });

    it("writes popup for a link that opens in quick edit, which the parser reads back", () => {
        expect(calculateHash({ notePath: "root/abcd", openInPopup: true }))
            .toBe("#root/abcd?popup");
        const hash = calculateHash({
            notePath: "root/abcd", viewScope: { page: "3" }, openInPopup: true
        });
        expect(hash).toBe("#root/abcd?page=3&popup");
        expect(parse(hash)).toMatchObject({
            notePath: "root/abcd", openInPopup: true, viewScope: { page: "3" }
        });
        expect(calculateHash({ notePath: "root/abcd", openInPopup: false })).toBe("#root/abcd");
    });

    it("writes the subtree of the list of reminders, which the parser and the tab keep", () => {
        const hash = calculateHash({
            notePath: "_hidden/_reminderList", viewScope: { ancestorNoteId: "abcd" }
        });
        expect(hash).toBe("#_hidden/_reminderList?ancestorNoteId=abcd");
        expect(parse(hash)).toMatchObject({
            noteId: "_reminderList", viewScope: { viewMode: "default", ancestorNoteId: "abcd" }
        });
        expect(getNavigationTarget({ viewMode: "default", ancestorNoteId: "abcd" }))
            .toEqual({ viewMode: "default", ancestorNoteId: "abcd" });
    });

    it("writes the period that the list of reminders opens at, which the parser and the tab keep",
        () => {
            const hash = calculateHash({
                notePath: "_hidden/_reminderList", viewScope: { period: "2027-03" }
            });
            expect(hash).toBe("#_hidden/_reminderList?period=2027-03");
            expect(parse(hash)).toMatchObject({
                noteId: "_reminderList", viewScope: { viewMode: "default", period: "2027-03" }
            });
            expect(getNavigationTarget({ viewMode: "default", period: "2027-03" }))
                .toEqual({ viewMode: "default", period: "2027-03" });
        });
});

describe("calculateExtraWindowUrl", () => {
    it("keeps the current query string and marks the window as an extra one", () => {
        const location = { ...LOCATION, search: "?safeMode=1" };
        expect(calculateExtraWindowUrl({ notePath: "root/abcd" }, location))
            .toBe("http://localhost:8080/?safeMode=1&extraWindow=1#root/abcd");
    });

    it("reads window.location by default", () => {
        expect(calculateExtraWindowUrl({ notePath: "root/abcd" }))
            .toContain("extraWindow=1#root/abcd");
    });
});

describe("parseNavigationStateFromUrl", () => {
    it("treats a missing URL, one without a hash and an external one as external", () => {
        expect(parse(undefined)).toEqual({});
        expect(parse("https://example.com/page")).toEqual({});
        expect(parse("https://example.com/page#root/abcd")).toEqual({});
    });

    it("reads a bare hash and the accepted internal URL forms", () => {
        expect(parse("  #root/abcd  ")).toMatchObject({
            notePath: "root/abcd", noteId: "abcd", ntxId: null, hoistedNoteId: null,
            viewScope: { viewMode: "default" }, openInPopup: false, splits: null, activeSplit: 0
        });
        expect(parse("https://other/#root/abcd")).toMatchObject({ noteId: "abcd" });
        expect(parse("https://other/#?searchString=foo")).toEqual({ searchString: "foo" });
        expect(parse("http://localhost:8080/#abcd/efgh")).toMatchObject({ noteId: "efgh" });
        expect(parse("https://other/?extraWindow=1#abcd")).toMatchObject({ noteId: "abcd" });

        const { protocol, host, pathname, search } = window.location;
        expect(parseNavigationStateFromUrl(`${protocol}//${host}${pathname}${search}#abcd/efgh`))
            .toMatchObject({ noteId: "efgh" });
    });

    it("reads every parameter and warns on an unknown one", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const state = parse(
            "#root/abcd?ntxId=ntx1&hoistedNoteId=hoist&viewMode=source&page=4&popup"
            + "&searchTerms=a%252Cb%2C%25E0%25A4%2Cc&activeSplit=x&bogus=1");
        expect(state).toMatchObject({
            ntxId: "ntx1",
            hoistedNoteId: "hoist",
            openInPopup: true,
            activeSplit: 0,
            viewScope: { viewMode: "source", page: "4", searchTerms: [ "a,b", "c" ] }
        });
        expect(warn).toHaveBeenCalledOnce();
        warn.mockRestore();
    });

    it("drops a parameter with a malformed escape, and keeps the others", () => {
        expect(parse("#root/abcd?bookmark=50%&page=4&%=x&block=%E0%A4").viewScope)
            .toEqual({ viewMode: "default", page: "4" });
    });

    it("rejects a hash that is not a note path", () => {
        expect(parse("#not a path")).toEqual({});
        expect(parse("#")).toEqual({});
    });

    it("honours splits only in an extra window", () => {
        const hash = calculateHash({
            splits: [ SOURCE_PANE, { notePath: null }, { notePath: "bad path!" } ],
            activeSplit: 1
        });
        // `ntxId` inside a pane describes a window, so the pane parser drops it.
        const withPaneNtx = hash.replace("viewMode%3Dsource", "viewMode%3Dsource%26ntxId%3Dx");

        expect(parse(`http://localhost:8080/?extraWindow=1${withPaneNtx}`)).toMatchObject({
            notePath: "",
            noteId: null,
            activeSplit: 1,
            splits: [
                SOURCE_PANE,
                { notePath: null, hoistedNoteId: null, viewScope: { viewMode: "default" } }
            ]
        });
        expect(parse(`#root/abcd${hash.slice(1)}`))
            .toMatchObject({ notePath: "root/abcd", splits: null });
        expect(parse(hash)).toEqual({});
    });
});

describe("getNoteIdFromUrl", () => {
    it("returns the last path segment", () => {
        expect(getNoteIdFromUrl(null)).toBeNull();
        expect(getNoteIdFromUrl("root/abcd/efgh?ntxId=1")).toBe("efgh");
    });
});

describe("getNoteIdAndParentIdFromUrl", () => {
    it("returns the note and its parent", () => {
        expect([ "", "root", "abcd", "abcd/efgh?x=1", "?x=1" ].map(getNoteIdAndParentIdFromUrl))
            .toEqual([
                {},
                { noteId: "root", parentNoteId: "none" },
                { noteId: "abcd", parentNoteId: "root" },
                { noteId: "efgh", parentNoteId: "abcd" },
                { noteId: "", parentNoteId: "root" }
            ]);
    });
});

describe("isSameViewScope", () => {
    it("ignores view state keys and undefined values", () => {
        expect(getNavigationTarget({ viewMode: "default", isReadOnly: true, bookmark: undefined }))
            .toEqual({ viewMode: "default" });
        expect(isSameViewScope(undefined, {})).toBe(true);
        expect(isSameViewScope(
            { viewMode: "default", readOnlyTemporarilyDisabled: true }, { viewMode: "default" }
        )).toBe(true);
        expect(isSameViewScope({ viewMode: "source" }, { viewMode: "default" })).toBe(false);
    });
});
