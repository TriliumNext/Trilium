import { describe, expect, it } from "vitest";

import {
    APP_LINK_SCHEME, buildNoteAppLink, DEV_APP_LINK_SCHEME, getAppLinkTarget, getNoteHashFromAppLink,
    getNotePathFromAppLink
} from "./app_links.js";

describe("app links", () => {
    it("reads a note ID or a note path, and nothing else", () => {
        for (const [ link, notePath ] of [
            [ "trilium://notes/DS0GJ5fsmbol", "DS0GJ5fsmbol" ],
            [ "trilium://notes/root/J0ynNYniExjS/DS0GJ5fsmbol", "root/J0ynNYniExjS/DS0GJ5fsmbol" ],
            [ "trilium://notes/qVJGvo9mlIT5/DS0GJ5fsmbol", "qVJGvo9mlIT5/DS0GJ5fsmbol" ],
            [ "trilium://notes/_hidden/_help_abc", "_hidden/_help_abc" ],
            [ "trilium://notes/DS0GJ5fsmbol/", "DS0GJ5fsmbol" ],
            [ "TRILIUM://Notes/DS0GJ5fsmbol", "DS0GJ5fsmbol" ],
            [ "trilium://notes/DS0GJ5fsmbol?heading=intro#part", "DS0GJ5fsmbol" ]
        ]) {
            expect(getNotePathFromAppLink(link), link).toBe(notePath);
        }

        for (const link of [
            "trilium://notes",
            "trilium://notes/",
            "trilium://DS0GJ5fsmbol",
            "trilium://search/DS0GJ5fsmbol",
            "trilium://notes:8080/DS0GJ5fsmbol",
            "trilium:notes/DS0GJ5fsmbol",
            "trilium://notes/abc",
            "trilium://notes/root/has space",
            "trilium://notes/root/%41bcd",
            "trilium://notes/root/a.b.c.d",
            "trilium://notes/root/../etcd",
            "trilium://user@notes/DS0GJ5fsmbol",
            `trilium://notes/${"a".repeat(129)}`,
            "trilium-dev://notes/DS0GJ5fsmbol",
            "https://notes/DS0GJ5fsmbol",
            "#root/DS0GJ5fsmbol",
            "not a link",
            ""
        ]) {
            expect(getNotePathFromAppLink(link), link).toBeNull();
        }
    });

    it("reads only the schemes it is given", () => {
        const schemes = [ APP_LINK_SCHEME, DEV_APP_LINK_SCHEME ];
        expect(getNotePathFromAppLink("trilium-dev://notes/abcd", schemes)).toBe("abcd");
        expect(getNotePathFromAppLink("trilium://notes/abcd", schemes)).toBe("abcd");
        expect(getNotePathFromAppLink("trilium://notes/abcd", [ DEV_APP_LINK_SCHEME ])).toBeNull();
    });

    it("turns an app link into the link inside Trilium, with its query", () => {
        expect(getNoteHashFromAppLink("trilium://notes/root/abcd/efgh")).toBe("#root/abcd/efgh");
        expect(getNoteHashFromAppLink("trilium://notes/efgh")).toBe("#root/efgh");
        expect(getNoteHashFromAppLink("trilium://notes/root")).toBe("#root");
        expect(getNoteHashFromAppLink("trilium://notes/root/efgh?block=s1:e1#ignored")).toBe("#root/efgh?block=s1:e1");
        expect(getNoteHashFromAppLink("trilium://notes/root/efgh?block=s1&page=2")).toBe("#root/efgh?block=s1&page=2");
        expect(getNoteHashFromAppLink("trilium-dev://notes/efgh", [ DEV_APP_LINK_SCHEME ])).toBe("#root/efgh");
        expect(getNoteHashFromAppLink("trilium://search/efgh?block=x")).toBeNull();
        expect(getNoteHashFromAppLink("trilium://notes/root/efgh?block=x", [ DEV_APP_LINK_SCHEME ])).toBeNull();
    });

    it("reads the note and the blocks an app link opens", () => {
        expect(getAppLinkTarget("trilium://notes/root/abcd")).toEqual({ kind: "note", notePath: "root/abcd", viewScope: {} });
        expect(getAppLinkTarget("trilium://notes/root/abcd?block=s1:e1"))
            .toEqual({ kind: "note", notePath: "root/abcd", viewScope: { block: "s1:e1" } });
        expect(getAppLinkTarget("trilium://notes/abcd?other=2&block=s1"))
            .toEqual({ kind: "note", notePath: "abcd", viewScope: { block: "s1" } });
        // A block id can be any text, encoded in the link.
        expect(getAppLinkTarget("trilium://notes/abcd?block=my%20id%26more:end"))
            .toEqual({ kind: "note", notePath: "abcd", viewScope: { block: "my id&more:end" } });

        for (const query of [ "?block=", "?block=a:b:c", "?block=:e1", "?other=2", `?block=${"a".repeat(1025)}` ]) {
            expect(getAppLinkTarget(`trilium://notes/abcd${query}`), query).toEqual({ kind: "note", notePath: "abcd", viewScope: {} });
        }
        expect(getAppLinkTarget("trilium://search/abcd?block=s1")).toBeNull();
        // Text that is not a URL is no link at all.
        expect(getAppLinkTarget("not a link")).toBeNull();
        expect(getAppLinkTarget("trilium:notes/abcd")).toBeNull();
    });

    it("reads a heading, a bookmark, a page and an attachment", () => {
        expect(getAppLinkTarget("trilium://notes/root/abcd?bookmark=my%20anchor"))
            .toEqual({ kind: "note", notePath: "root/abcd", viewScope: { bookmark: "my anchor" } });
        expect(getAppLinkTarget("trilium://notes/root/abcd?heading=h-1.2%20x"))
            .toEqual({ kind: "note", notePath: "root/abcd", viewScope: { heading: "h-1.2 x" } });
        expect(getAppLinkTarget("trilium://notes/root/abcd?page=12&heading=h1"))
            .toEqual({ kind: "note", notePath: "root/abcd", viewScope: { page: "12", heading: "h1" } });
        expect(getAppLinkTarget("trilium://notes/root/abcd?page=12&annotation=34R"))
            .toEqual({ kind: "note", notePath: "root/abcd", viewScope: { page: "12", annotation: "34R" } });
        expect(getAppLinkTarget("trilium://notes/root/abcd?viewMode=attachments&attachmentId=att1abcd&heading=h1"))
            .toEqual({
                kind: "note",
                notePath: "root/abcd",
                viewScope: { viewMode: "attachments", attachmentId: "att1abcd", heading: "h1" }
            });

        for (const query of [
            "?heading=", "?heading=a%0Ab", `?heading=${"h".repeat(1025)}`,
            "?bookmark=", "?bookmark=a%09b", `?bookmark=${"b".repeat(1025)}`,
            "?page=0", "?page=-1", "?page=1.5", "?page=1234567",
            "?annotation=34R", "?page=x&annotation=34R",
            "?viewMode=attachments", "?attachmentId=att1abcd", "?viewMode=source&attachmentId=att1abcd",
            "?viewMode=attachments&attachmentId=a b", "?viewMode=attachments&attachmentId=ab"
        ]) {
            expect(viewScopeOf(`trilium://notes/abcd${query}`), query).toEqual({});
        }
    });

    it("reads a column or a card of a board, without the label of the column", () => {
        expect(getAppLinkTarget(
            "trilium://notes/root/board?column=colTodo00001&columnTitle=To%20Do&columnIcon=bx%20bx-list-ul&columnColor=%23f00"
        )).toEqual({ kind: "note", notePath: "root/board", viewScope: { column: "colTodo00001" } });
        expect(getAppLinkTarget("trilium://notes/root/board?card=cardNote01"))
            .toEqual({ kind: "note", notePath: "root/board", viewScope: { card: "cardNote01" } });

        for (const query of [ "?column=", "?column=a%0Ab", `?column=${"c".repeat(1025)}`, "?card=a b", "?card=ab" ]) {
            expect(viewScopeOf(`trilium://notes/board${query}`), query).toEqual({});
        }
    });

    it("reads a search, empty or not, and nothing else under that host", () => {
        expect(getAppLinkTarget("trilium://search?q=meeting%20notes%20%23todo"))
            .toEqual({ kind: "search", query: "meeting notes #todo" });
        expect(getAppLinkTarget("trilium://search/?q=a+b&other=1")).toEqual({ kind: "search", query: "a b" });
        expect(getAppLinkTarget("TRILIUM://Search")).toEqual({ kind: "search", query: "" });
        expect(getAppLinkTarget("trilium-dev://search?q=x", [ DEV_APP_LINK_SCHEME ])).toEqual({ kind: "search", query: "x" });

        for (const link of [
            "trilium://search/abcd?q=x", "trilium://search?q=a%0Ab", `trilium://search?q=${"s".repeat(1025)}`,
            "trilium-dev://search?q=x", "trilium://searches?q=x"
        ]) {
            expect(getAppLinkTarget(link), link).toBeNull();
        }
    });

    it("reads a day of the journal: today, or a date that exists", () => {
        expect(getAppLinkTarget("trilium://calendar/days/today")).toEqual({ kind: "day", date: "today" });
        expect(getAppLinkTarget("TRILIUM://Calendar/days/TODAY/")).toEqual({ kind: "day", date: "today" });
        expect(getAppLinkTarget("trilium://calendar/days/2024-02-29")).toEqual({ kind: "day", date: "2024-02-29" });

        for (const link of [
            "trilium://calendar/days/2026-02-30", "trilium://calendar/days/2026-13-01", "trilium://calendar/days/26-1-1",
            "trilium://calendar/days/", "trilium://calendar/days/today/extra", "trilium://calendar/months/2026-12",
            "trilium://calendar/today", "trilium-dev://calendar/days/today"
        ]) {
            expect(getAppLinkTarget(link), link).toBeNull();
        }
    });

    it("builds a link that reads back as the same note path", () => {
        expect(buildNoteAppLink("root/abcd/efgh")).toBe("trilium://notes/root/abcd/efgh");
        expect(buildNoteAppLink("abcd", DEV_APP_LINK_SCHEME)).toBe("trilium-dev://notes/abcd");
        expect(getNotePathFromAppLink(buildNoteAppLink("root/abcd/efgh"))).toBe("root/abcd/efgh");
        expect(getNoteHashFromAppLink(buildNoteAppLink("root/abcd?block=x"))).toBe("#root/abcd?block=x");
    });
});

/** The view scope of the note an app link opens, or `undefined` for a link to anything else. */
function viewScopeOf(link: string) {
    const target = getAppLinkTarget(link);
    return target?.kind === "note" ? target.viewScope : undefined;
}
