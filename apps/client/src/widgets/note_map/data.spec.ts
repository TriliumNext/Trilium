import { NoteMapPostResponse } from "@triliumnext/commons";
import { afterEach, describe, expect, it, vi } from "vitest";

import server from "../../services/server";
import { loadNotesAndRelations } from "./data";

const RELATION_FILTERS = { excludeRelations: [ "template" ], includeRelations: [] };
const FILTERS = { ...RELATION_FILTERS, depth: 3 };

describe("loadNotesAndRelations", () => {
    afterEach(() => vi.restoreAllMocks());

    /** Two notes pointed at from the root, one of them by two relations at once, and a loose note. */
    const response: NoteMapPostResponse = {
        notes: [
            [ "root", "Root", "text", null, "bx bx-home" ],
            [ "linked", "Linked", "code", "#ff0000", "bx bx-code" ],
            [ "loose", "Loose", "text", null, "bx bx-file" ]
        ],
        links: [
            { key: "1", sourceNoteId: "root", targetNoteId: "linked", name: "relates" },
            { key: "2", sourceNoteId: "root", targetNoteId: "linked", name: "mentions" },
            // The same relation twice over — a note can carry two of a name pointing the same way.
            { key: "3", sourceNoteId: "root", targetNoteId: "linked", name: "relates" }
        ],
        noteIdToDescendantCountMap: { root: 4, linked: 0 }
    };
    const answerWith = (resp: NoteMapPostResponse) => vi.spyOn(server, "post").mockResolvedValue(resp);

    it("reads the notes and gathers the relations running between each pair into one", async () => {
        answerWith(response);
        const { nodes, links, noteIdToSizeMap } = await loadNotesAndRelations("root", FILTERS, "link");
        expect(server.post).toHaveBeenCalledWith("note-map/root/link", RELATION_FILTERS);

        expect(nodes).toEqual([
            { id: "root", name: "Root", type: "text", color: null, icon: "bx bx-home" },
            { id: "linked", name: "Linked", type: "code", color: "#ff0000", icon: "bx bx-code" },
            { id: "loose", name: "Loose", type: "text", color: null, icon: "bx bx-file" }
        ]);

        // One relation drawn for the pair, named for each of the ways they are related, and a name
        // carried twice named once.
        expect(links).toEqual([ { id: "root-linked", source: "root", target: "linked", name: "relates, mentions" } ]);

        // A note of a link map is drawn the larger the more is pointed at it, counting every relation
        // rather than the one drawn for them.
        // The map root is drawn half as large again, and at least twice the size of a plain note.
        expect(noteIdToSizeMap).toEqual({ root: 8, linked: 4 + Math.sqrt(3), loose: 4 });
    });

    it("asks for the link map of a note with the depth, and sizes them as a link map", async () => {
        answerWith(response);
        const rootLinks = await loadNotesAndRelations("root", FILTERS, "rootLinks");
        expect(server.post).toHaveBeenCalledWith("note-map/root/rootLinks", FILTERS);
        expect(rootLinks.noteIdToSizeMap).toEqual({ root: 8, linked: 4 + Math.sqrt(3), loose: 4 });

        // Only a note on the map has a size to raise.
        const elsewhere = await loadNotesAndRelations("missing", FILTERS, "link");
        expect(elsewhere.noteIdToSizeMap)
            .toEqual({ root: 4, linked: 4 + Math.sqrt(3), loose: 4 });
    });

    it("sizes a tree map by what hangs off each note rather than by what points at it", async () => {
        answerWith(response);
        const treeMap = await loadNotesAndRelations("root", FILTERS, "tree");
        expect(server.post).toHaveBeenCalledWith("note-map/root/tree", RELATION_FILTERS);
        expect(treeMap.nodes.map((node) => node.id)).toEqual([ "root", "linked", "loose" ]);
        expect(treeMap.noteIdToSizeMap).toEqual({ root: 1.5 * (4 + 1 + Math.round(Math.log(4) / Math.log(1.5))), linked: 4 });
    });
});
