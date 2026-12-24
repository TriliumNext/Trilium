import { NoteMapNote, trimIndentation } from "@triliumnext/commons";
import { beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import { createTextNote } from "../../test/api_fixtures";
import { CoreApiTester } from "../../test/api_tester";
import { buildNote, buildNotes } from "../../test/becca_easy_mocking";
import note_map from "./note_map";

interface LinkMapResponse {
    notes: NoteMapNote[];
    noteIdToDescendantCountMap: Record<string, number>;
    links: { id: string; sourceNoteId: string; targetNoteId: string; name: string }[];
}

interface TreeMapResponse {
    notes: NoteMapNote[];
    noteIdToDescendantCountMap: Record<string, number>;
    links: { sourceNoteId: string; targetNoteId: string }[];
}

describe("Note map service", () => {
    it("correctly identifies backlinks", () => {
        const note = buildNote({ id: "dUtgloZIckax", title: "Backlink text" });
        buildNotes([
            {
                title: "First",
                id: "first",
                "~internalLink": "dUtgloZIckax",
                content: trimIndentation`\
                    <p>
                        The quick brownie
                    </p>
                    <p>
                        <a class="reference-link" href="#root/dUtgloZIckax">
                            Backlink text
                        </a>
                    </p>
                    <figure class="image">
                        <img style="aspect-ratio:960/1280;" src="api/attachments/llY9IHS3ZSqE/image/5877566469045340078_121.jpg" width="960" height="1280">
                    </figure>
                `
            },
            {
                title: "Second",
                id: "second",
                "~internalLink": "dUtgloZIckax",
                content: trimIndentation`\
                    <p>
                        <a class="reference-link" href="#root/dUtgloZIckax">
                            Backlink text
                        </a>
                    </p>
                    <p>
                        <a class="reference-link" href="#root/dUtgloZIckax/wsq5D7wgKWrg">
                            First
                        </a>
                    </p>
                    <p>
                        <a class="reference-link" href="#root/dUtgloZIckax/TvyONGWYgV7N">
                            Second
                        </a>
                    </p>
                `
            }
        ]);

        const backlinksResponse = note_map.getBacklinks({
            params: {
                noteId: note.noteId
            }
        } as any);
        expect(backlinksResponse).toMatchObject([
            {
                excerpts: [
                    trimIndentation`\
                    <div class="ck-content backlink-excerpt"><p>
                        The quick brownie
                    </p>
                    <p>
                        <a class="reference-link backlink-link" href="#root/dUtgloZIckax">
                            Backlink text
                        </a>
                    </p>
                    <figure class="image">
                    ${"    "}
                    </figure>
                    </div>`
                ],
                noteId: "first",
            },
            {
                excerpts: [
                    trimIndentation`\
                    <div class="ck-content backlink-excerpt"><p>
                        <a class="reference-link backlink-link" href="#root/dUtgloZIckax">
                            Backlink text
                        </a>
                    </p>
                    <p>
                        <a class="reference-link" href="#root/dUtgloZIckax/wsq5D7wgKWrg">
                            First
                        </a>
                    </p>
                    <p>
                        <a class="reference-link" href="#root/dUtgloZIckax/TvyONGWYgV7N">
                            Second
                        </a>
                    </p>
                    </div>`
                ],
                noteId: "second"
            }
        ]);
    });
});

function req(noteId: string, body: Record<string, unknown> = {}) {
    return { params: { noteId }, body } as any;
}

describe("Note map service (branch coverage)", () => {
    it("backlink-count counts non-search source relations only", () => {
        const target = buildNote({ id: "bcTarget", title: "BC Target" });
        // text source -> counted
        buildNote({ id: "bcSourceText", title: "Source", type: "text", "~internalLink": "bcTarget" });
        // search source -> filtered out by getFilteredBacklinks
        buildNote({ id: "bcSourceSearch", title: "Search src", type: "search", "~ancestor": "bcTarget" });

        const res = note_map.getBacklinkCount(req(target.noteId));
        expect(res).toEqual({ count: 1 });
    });

    it("backlinks: non-text source yields no excerpts; excerpt cap drops to plain entries", () => {
        const target = buildNote({ id: "blTarget2", title: "Target2" });

        // non-text source (code) -> early return without excerpts
        buildNote({ id: "blCodeSrc", title: "Code", type: "code", "~internalLink": "blTarget2", content: "ignored" });

        const res = note_map.getBacklinks(req(target.noteId));
        const codeEntry = res.find((b) => b.noteId === "blCodeSrc");
        expect(codeEntry).toEqual({ noteId: "blCodeSrc", relationName: "internalLink" });
    });

    it("backlinks: text source over the excerpt cap returns relationName only", () => {
        const target = buildNote({ id: "capTarget", title: "Cap target" });
        const sources: Parameters<typeof buildNotes>[0] = [];
        for (let i = 0; i < 55; i++) {
            sources.push({
                id: `capSrc${i}`,
                title: `S${i}`,
                type: "text" as const,
                "~internalLink": "capTarget",
                content: `<p><a href="#root/capTarget">x</a></p>`
            });
        }
        buildNotes(sources);

        const res = note_map.getBacklinks(req(target.noteId));
        // beyond 50 excerpt computations, entries fall back to { noteId, relationName }
        const overCap = res.filter((b: any) => "relationName" in b);
        expect(overCap.length).toBeGreaterThan(0);
    });

    it("getTreeMap: filters excludeFromNoteMap notes and embedded image children", () => {
        // The map root has a text child that embeds an image (imageLink + parent of the image).
        // The image note is filtered out of the tree because it's an image with no children,
        // it has an incoming imageLink relation, and its imageLink source is also its parent.
        const mapRoot = buildNote({
            id: "treeRoot",
            title: "Tree root",
            children: [
                { id: "treeKeep", title: "Keep" },
                { id: "treeExcluded", title: "Excluded", "#excludeFromNoteMap": "true" },
                {
                    id: "treeImgParent",
                    title: "Img parent",
                    type: "text",
                    "~imageLink": "treeImg",
                    children: [ { id: "treeImg", title: "Embedded img", type: "image" } ]
                }
            ]
        });

        const res = note_map.getTreeMap(req(mapRoot.noteId)) as TreeMapResponse;
        const ids = res.notes.map((n) => n[0]);
        expect(ids).toContain("treeKeep");
        expect(ids).not.toContain("treeExcluded");
        expect(ids).not.toContain("treeImg");
        expect(ids).toContain("treeImgParent");
    });

    it("getTreeMap: keeps image note that is not referenced as imageLink by its parent", () => {
        const mapRoot = buildNote({
            id: "treeRoot2",
            title: "Tree root 2",
            children: [
                { id: "treeImgKeep", title: "Standalone image", type: "image" }
            ]
        });
        const res = note_map.getTreeMap(req(mapRoot.noteId)) as TreeMapResponse;
        expect(res.notes.map((n) => n[0])).toContain("treeImgKeep");
    });

    it("getTreeMap: when root has excludeFromNoteMap, nothing is filtered out", () => {
        const mapRoot = buildNote({
            id: "treeRootExcl",
            title: "Excluded root",
            "#excludeFromNoteMap": "true",
            children: [
                { id: "treeChildExcl", title: "Child", "#excludeFromNoteMap": "true" }
            ]
        });
        const res = note_map.getTreeMap(req(mapRoot.noteId)) as TreeMapResponse;
        const ids = res.notes.map((n) => n[0]);
        expect(ids).toContain("treeRootExcl");
        expect(ids).toContain("treeChildExcl");
    });

    it("getLinkMap: draws the subtree and the links inside it, never notes outside it", () => {
        buildNote({ id: "secOutside", title: "Outside", "~back": "secRoot" });
        const mapRoot = buildNote({
            id: "secRoot",
            title: "Section root",
            "~out": "secOutside",
            children: [ { id: "secChild", title: "Child", "~sibling": "secOther" }, { id: "secOther", title: "Other" } ]
        });

        const res = note_map.getLinkMap(req(mapRoot.noteId, { depth: 5 })) as LinkMapResponse;
        expect(res.notes.map((n) => n[0]).sort()).toEqual([ "secChild", "secOther", "secRoot" ]);
        expect(res.links.map((l) => l.name)).toEqual([ "sibling" ]);
    });

    it("getLinkMap: applies includeRelations / excludeRelations filters", () => {
        const mapRoot = buildNote({
            id: "lmRoot",
            title: "LM root",
            "#color": "red",
            children: [
                { id: "lmChildA", title: "A", "~friend": "lmChildB" },
                { id: "lmChildB", title: "B", "~enemy": "lmChildA" }
            ]
        });

        const all = note_map.getLinkMap(req(mapRoot.noteId)) as LinkMapResponse;
        const linkNames = all.links.map((l) => l.name);
        expect(linkNames).toContain("friend");
        expect(linkNames).toContain("enemy");

        const included = note_map.getLinkMap(req(mapRoot.noteId, { includeRelations: [ "friend" ] })) as LinkMapResponse;
        expect(included.links.map((l) => l.name)).toEqual([ "friend" ]);

        const excluded = note_map.getLinkMap(req(mapRoot.noteId, { excludeRelations: [ "friend" ] })) as LinkMapResponse;
        const exNames = excluded.links.map((l) => l.name);
        expect(exNames).toContain("enemy");
        expect(exNames).not.toContain("friend");
    });

    it("keeps archived notes only for a map rooted at an archived note", () => {
        const archivedRoot = buildNote({
            id: "arcRoot",
            title: "Archived root",
            "#archived": "true",
            children: [
                { id: "arcChild", title: "Archived child", "#archived": "true", "~friend": "arcRoot" }
            ]
        });

        // Without this, the walk skips the root as archived and the map comes out empty: the root is
        // missing from its own map, and the relation goes with it since a link needs both of its ends.
        const linkMap = note_map.getLinkMap(req(archivedRoot.noteId)) as LinkMapResponse;
        expect(linkMap.notes.map((n) => n[0])).toEqual(expect.arrayContaining([ "arcRoot", "arcChild" ]));
        expect(linkMap.links.map((l) => l.name)).toContain("friend");

        const treeMap = note_map.getTreeMap(req(archivedRoot.noteId)) as TreeMapResponse;
        expect(treeMap.notes.map((n) => n[0])).toEqual(expect.arrayContaining([ "arcRoot", "arcChild" ]));

        // A map rooted at a note that isn't archived keeps hiding the archived notes under it.
        const liveRoot = buildNote({
            id: "arcLiveRoot",
            title: "Live root",
            children: [ { id: "arcHidden", title: "Archived child", "#archived": "true" } ]
        });
        const liveMap = note_map.getLinkMap(req(liveRoot.noteId)) as LinkMapResponse;
        expect(liveMap.notes.map((n) => n[0])).not.toContain("arcHidden");
    });

    it("getLinkMap: imageLink retained only when target is not a child of the source", () => {
        // source -> imageLink -> external image note (not a child) => retained as a link
        const mapRoot = buildNote({
            id: "imgLinkRoot",
            title: "Image link root",
            children: [
                { id: "imgSource", title: "Src", "~imageLink": "imgExternal" },
                { id: "imgExternal", title: "External image", type: "image" }
            ]
        });
        const res = note_map.getLinkMap(req(mapRoot.noteId)) as LinkMapResponse;
        expect(res.links.some((l) => l.name === "imageLink" && l.sourceNoteId === "imgSource")).toBe(true);
    });

    it("getLinkMap: imageLink dropped when target is a real child of the source", () => {
        const mapRoot = buildNote({
            id: "imgChildRoot",
            title: "Image child root",
            children: [
                {
                    id: "imgChildSource",
                    title: "Src",
                    "~imageLink": "imgChildTarget",
                    children: [ { id: "imgChildTarget", title: "Embedded", type: "image" } ]
                }
            ]
        });
        const res = note_map.getLinkMap(req(mapRoot.noteId)) as LinkMapResponse;
        expect(res.links.some((l) => l.name === "imageLink")).toBe(false);
    });

    it("getLinkMap: root with excludeFromNoteMap keeps excluded descendants", () => {
        const mapRoot = buildNote({
            id: "lmExclRoot",
            title: "LM excl root",
            "#excludeFromNoteMap": "true",
            children: [
                { id: "lmExclChild", title: "Excl child", "#excludeFromNoteMap": "true" }
            ]
        });
        const res = note_map.getLinkMap(req(mapRoot.noteId)) as LinkMapResponse;
        expect(res.notes.map((n) => n[0])).toContain("lmExclChild");
    });

    it("getLinkMap: search note uses direct search results and removes itself", () => {
        const resultNote = buildNote({ id: "searchResult", title: "Result" });
        const searchNote = buildNote({ id: "searchNote1", title: "Search", type: "search" });
        const spy = vi.spyOn(searchNote, "getSearchResultNotes").mockReturnValue([ resultNote ]);

        const res = note_map.getLinkMap(req(searchNote.noteId)) as LinkMapResponse;
        const ids = res.notes.map((n) => n[0]);
        expect(ids).toContain("searchResult");
        expect(ids).not.toContain("searchNote1");
        spy.mockRestore();
    });

    it("getRootLinksMap: draws the note and its links, not its subtree", () => {
        buildNote({ id: "conLinked", title: "Linked" });
        const note = buildNote({
            id: "conRoot",
            title: "Root links root",
            "~rel": "conLinked",
            children: [ { id: "conChild", title: "Unlinked child" } ]
        });
        const lonely = buildNote({ id: "conLonely", title: "Lonely", "#excludeFromNoteMap": "true" });

        const res = note_map.getRootLinksMap(req(note.noteId)) as LinkMapResponse;
        expect(res.notes.map((n) => n[0]).sort()).toEqual([ "conLinked", "conRoot" ]);
        expect(res.links.map((l) => l.name)).toEqual([ "rel" ]);

        // A note with no links is still on its own map, excluded from note maps or not.
        const alone = note_map.getRootLinksMap(req(lonely.noteId)) as LinkMapResponse;
        expect(alone.notes.map((n) => n[0])).toEqual([ "conLonely" ]);
    });

    it("getRootLinksMap: follows only the relations the filters draw", () => {
        buildNote({ id: "conFriend", title: "Friend" });
        buildNote({ id: "conEnemy", title: "Enemy" });
        buildNote({ id: "conImage", title: "Image from elsewhere", type: "image" });
        const note = buildNote({
            id: "conFiltered", title: "Filtered", "~friend": "conFriend", "~enemy": "conEnemy", "~imageLink": "conImage"
        });
        const ids = (body: Record<string, unknown>) => (note_map.getRootLinksMap(req(note.noteId, body)) as LinkMapResponse)
            .notes.map((n) => n[0]).sort();

        expect(ids({ includeRelations: [ "friend" ] })).toEqual([ "conFiltered", "conFriend" ]);
        expect(ids({ excludeRelations: [ "friend" ] })).toEqual([ "conEnemy", "conFiltered", "conImage" ]);
        expect(ids({ excludeRelations: [ "imageLink" ] })).toEqual([ "conEnemy", "conFiltered", "conFriend" ]);
    });

    it("getRootLinksMap: ignores configured relations and excludeFromNoteMap targets/sources", () => {
        const excludedTarget = buildNote({ id: "nbExcluded", title: "Excluded", "#excludeFromNoteMap": "true" });
        const mapRoot = buildNote({
            id: "nbRoot",
            title: "NB root",
            "~template": "nbExcluded", // ignored relation
            "~link": "nbExcluded" // valid relation but target excluded
        });
        // a source pointing INTO the root, but the source is excluded
        buildNote({ id: "nbSourceExcluded", title: "Src excl", "#excludeFromNoteMap": "true", "~back": "nbRoot" });
        // a note that targets the root via an ignored relation
        buildNote({ id: "bwTemplateSrc", title: "Template src", "~template": "nbRoot" });

        const res = note_map.getRootLinksMap(req(mapRoot.noteId)) as LinkMapResponse;
        expect(res.notes.map((n) => n[0])).toEqual([ "nbRoot" ]);
        expect(excludedTarget).toBeDefined();
    });

    it("getRootLinksMap: walks forward and backward links across depth", () => {
        // root -> a -> b (forward chain), and d -> c -> root (backward chain)
        buildNote({ id: "depthB", title: "B" });
        buildNote({ id: "depthA", title: "A", "~rel": "depthB" });
        const mapRoot = buildNote({ id: "depthRoot", title: "Root", "~rel": "depthA" });
        buildNote({ id: "depthC", title: "C", "~rel": "depthRoot" });
        buildNote({ id: "depthD", title: "D", "~rel": "depthC" });

        const res = note_map.getRootLinksMap(req(mapRoot.noteId)) as LinkMapResponse;
        expect(res.notes.map((n) => n[0]).sort()).toEqual([ "depthA", "depthB", "depthC", "depthD", "depthRoot" ]);
    });

    it("getRootLinksMap: follows as many relations as the requested depth, 2 by default", () => {
        // depthChainRoot -> depthChain1 -> ... -> depthChain6
        for (let i = 6; i >= 1; i--) {
            buildNote({ id: `depthChain${i}`, title: `Chain ${i}`, ...(i < 6 ? { "~rel": `depthChain${i + 1}` } : {}) });
        }
        const mapRoot = buildNote({ id: "depthChainRoot", title: "Chain root", "~rel": "depthChain1" });
        const reached = (body: Record<string, unknown>) => (note_map.getRootLinksMap(req(mapRoot.noteId, body)) as LinkMapResponse)
            .notes.map((n) => n[0]).filter((id) => id.startsWith("depthChain") && id !== "depthChainRoot").sort();

        expect(reached({})).toEqual([ "depthChain1", "depthChain2" ]);
        expect(reached({ depth: 1 })).toEqual([ "depthChain1" ]);
        expect(reached({ depth: 5 })).toEqual([ "depthChain1", "depthChain2", "depthChain3", "depthChain4", "depthChain5" ]);
        for (const invalid of [ 0, "", 9 ]) {
            expect(reached({ depth: invalid })).toEqual([ "depthChain1", "depthChain2" ]);
        }
    });

    it("getRootLinksMap: walks each note's relations once however many paths reach it", () => {
        // two paths from the root to the shared note: root -> left -> shared and root -> right -> shared
        const shared = buildNote({ id: "diamondShared", title: "Shared" });
        buildNote({ id: "diamondLeft", title: "Left", "~rel": "diamondShared" });
        buildNote({ id: "diamondRight", title: "Right", "~rel": "diamondShared" });
        const mapRoot = buildNote({ id: "diamondRoot", title: "Root", "~a": "diamondLeft", "~b": "diamondRight" });
        const spy = vi.spyOn(shared, "getTargetRelations");

        note_map.getRootLinksMap(req(mapRoot.noteId, { depth: 3 }));
        expect(spy).toHaveBeenCalledTimes(1);
        spy.mockRestore();
    });

    it("updateDescendantCountMapForSearch: search parent aggregates child counts", () => {
        buildNote({ id: "udcTarget", title: "Target", children: [ { id: "udcChild", title: "Child" } ] });
        const leaf = buildNote({ id: "udcLeaf", title: "Leaf" });
        const searchNote = buildNote({ id: "udcSearch", title: "Search", type: "search" });
        const spy = vi.spyOn(searchNote, "getSearchResultNotes").mockReturnValue([ becca.getNoteOrThrow("udcTarget"), leaf ]);

        const res = note_map.getTreeMap(req(searchNote.noteId)) as TreeMapResponse;
        // A result with descendants adds their count, a leaf result counts as one.
        expect(res.noteIdToDescendantCountMap["udcSearch"]).toBe(2);
        spy.mockRestore();
    });

    function backlinkExcerpts(sourceId: string, content: string) {
        const target = buildNote({ id: `${sourceId}_t`, title: "ExcerptTarget" });
        buildNote({ id: sourceId, title: "Src", type: "text", "~internalLink": target.noteId, content });
        const res = note_map.getBacklinks(req(target.noteId));
        return (res.find((b: any) => b.noteId === sourceId) as any).excerpts as string[];
    }

    const big = "x".repeat(260);
    const small = "yy";

    it("findExcerpts: expands to sibling blocks and truncates an overflowing previous sibling", () => {
        const target = "exPrefix_t";
        const excerpts = backlinkExcerpts(
            "exPrefix",
            `<p>${big}</p><p>${small}</p><p><a href="#root/${target}">link</a></p><p>${small}</p><p>${big}</p>`
        );
        // the leading truncated previous sibling is prefixed with the ellipsis
        expect(excerpts[0]).toContain("…");
    });

    it("findExcerpts: truncates an overflowing next sibling with a trailing ellipsis", () => {
        const target = "exSuffix_t";
        const excerpts = backlinkExcerpts(
            "exSuffix",
            `<p><a href="#root/${target}">link</a></p><p>${big}</p>`
        );
        expect(excerpts[0]).toContain("…");
    });

    function chatBacklink(sourceId: string, messages: unknown[] | string) {
        const target = buildNote({ id: `${sourceId}_t`, title: "Chat target" });
        buildNote({
            id: sourceId,
            title: "Chat",
            type: "llmChat",
            "~internalLink": target.noteId,
            content: typeof messages === "string" ? messages : JSON.stringify({ messages })
        });
        const res = note_map.getBacklinks(req(target.noteId));
        return res.find((b) => b.noteId === sourceId) as any;
    }

    // The excerpt HTML itself is covered by services/llm_chat_excerpts.spec.ts;
    // these only pin how getBacklinks routes llmChat sources.
    it("llmChat backlinks: a quotable mention yields excerpts instead of the relation name", () => {
        const backlink = chatBacklink("chatWiki", [
            {
                role: "assistant",
                content: [ { type: "text", content: "I found it in [[chatWiki_t]]." } ]
            }
        ]);

        expect(backlink.relationName).toBeUndefined();
        expect(backlink.excerpts).toHaveLength(1);
        expect(backlink.excerpts[0]).toContain(`<a class="reference-link backlink-link" href="#root/chatWiki_t">`);
    });

    it("llmChat backlinks: an excerpt-less chat falls back to the relation name", () => {
        const toolCallOnly = chatBacklink("chatTool", [
            {
                role: "assistant",
                content: [ { type: "tool_call", toolCall: { input: { noteId: "chatTool_t" } } } ]
            }
        ]);
        expect(toolCallOnly).toEqual({ noteId: "chatTool", relationName: "internalLink" });
    });

    function mapBacklink(sourceId: string, nodeData: unknown) {
        const target = buildNote({ id: `${sourceId}_t`, title: "Map target" });
        buildNote({
            id: sourceId,
            title: "Map",
            type: "mindMap",
            "~internalLink": target.noteId,
            content: JSON.stringify({ nodeData })
        });
        const res = note_map.getBacklinks(req(target.noteId));
        return res.find((b) => b.noteId === sourceId) as any;
    }

    // As for chats, the excerpt HTML is covered by services/backlink_excerpts.spec.ts; these pin
    // how getBacklinks routes a map.
    it("mindMap backlinks: the node the link sits on is quoted instead of the relation name", () => {
        const backlink = mapBacklink("mapNode", {
            topic: "Root",
            children: [ { topic: "The node", hyperLink: "#root/mapNode_t" } ]
        });

        expect(backlink.relationName).toBeUndefined();
        expect(backlink.excerpts).toEqual([
            `<div class="ck-content backlink-excerpt">Root › <a class="backlink-link" href="#root/mapNode_t">The node</a></div>`
        ]);
    });

    it("mindMap backlinks: a map with no node to quote falls back to the relation name", () => {
        // The relation says the two are linked, but nothing in the map does — a map whose link was
        // taken off a node between the scan and the asking.
        const noNode = mapBacklink("mapGone", { topic: "Root", children: [] });
        expect(noNode).toEqual({ noteId: "mapGone", relationName: "internalLink" });
    });
});

let api: CoreApiTester;

describe("Note map API (core)", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
    });

    it("returns a tree map for root", async () => {
        const res = await api.post<TreeMapResponse>("/api/note-map/root/tree", { body: {} });
        expect(res.status).toBe(200);
        expect(Array.isArray(res.body.notes)).toBe(true);
        expect(res.body.noteIdToDescendantCountMap).toBeTruthy();
    });

    it("returns a link map for root", async () => {
        const res = await api.post<LinkMapResponse>("/api/note-map/root/link", { body: {} });
        expect(res.status).toBe(200);
        expect(Array.isArray(res.body.notes)).toBe(true);
        expect(Array.isArray(res.body.links)).toBe(true);
    });

    it("returns the link map of a note", async () => {
        const res = await api.post<LinkMapResponse>("/api/note-map/root/rootLinks", { body: { depth: 1 } });
        expect(res.status).toBe(200);
        expect(res.body.notes.map((n) => n[0])).toContain("root");
    });

    it("returns backlinks and backlink-count for a linked note", async () => {
        const target = await createTextNote(api, { title: "Backlink target" });
        const source = await createTextNote(api, {
            title: "Backlink source",
            content: `<p>before <a class="reference-link" href="#root/${target.noteId}">link</a> after</p>`
        });
        await api.put(`/api/notes/${source.noteId}/relations/internalLink/to/${target.noteId}`);

        const backlinks = await api.get<{ noteId: string; excerpts?: string[] }[]>(`/api/note-map/${target.noteId}/backlinks`);
        expect(backlinks.status).toBe(200);
        expect(backlinks.body.some((b) => b.noteId === source.noteId)).toBe(true);

        const count = await api.get<{ count: number }>(`/api/note-map/${target.noteId}/backlink-count`);
        expect(count.status).toBe(200);
        expect(count.body.count).toBeGreaterThanOrEqual(1);
    });

    it("404s for a non-existent map root", async () => {
        const res = await api.post("/api/note-map/missingNote999/tree", { body: {} });
        expect(res.status).toBe(404);
    });
});
