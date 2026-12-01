import { describe, expect, it } from "vitest";

import { NotesAndRelationsData } from "./data";
import { planFraming } from "./framing";

describe("planFraming", () => {
    const node = (id: string) => ({ id, name: id, type: "text", color: null, icon: "bx bx-file" });
    const notesAndRelations: NotesAndRelationsData = {
        nodes: [ node("root"), node("linked"), node("loose") ],
        links: [ { id: "l", source: node("root"), target: node("linked"), name: "relates" } ],
        noteIdToSizeMap: {}
    };
    // A note two relations out, which the walk of the map reaches and the relation above does not
    // mention — so which of the two the framing was measured on can be told apart.
    const hopDistances = new Map([ [ "root", 0 ], [ "linked", 1 ], [ "loose", 2 ] ]);

    it("frames the notes reached from the root of a link map", () => {
        const plan = planFraming({ widgetMode: "sidebar", mapType: "rootLinks", notesAndRelations, hopDistances });

        expect([ ...plan.framedNoteIds ]).toEqual([ "root", "linked", "loose" ]);
        expect(plan.framesSubset).toBe(true);
        expect(plan.fittedNoteCount).toBe(3);
        expect(plan.padding).toBe(20);
    });

    it("frames what the relations touch in the views of a subtree, wherever they are shown", () => {
        for (const plan of [
            planFraming({ widgetMode: "type", mapType: "link", notesAndRelations, hopDistances }),
            planFraming({ widgetMode: "expanded", mapType: "tree", notesAndRelations, hopDistances })
        ]) {
            expect([ ...plan.framedNoteIds ]).toEqual([ "root", "linked" ]);
            expect(plan.fittedNoteCount).toBe(2);
        }

        // A note map note's link map is framed on its root, as the sidebar's is.
        expect([ ...planFraming({ widgetMode: "type", mapType: "rootLinks", notesAndRelations, hopDistances }).framedNoteIds ])
            .toEqual([ "root", "linked", "loose" ]);

        // The maps with room of their own keep their own margins.
        expect(planFraming({ widgetMode: "type", mapType: "link", notesAndRelations, hopDistances }).padding).toBe(30);
    });

    it("falls back to the whole graph where there is no more than a note to frame", () => {
        // A note whose map is only itself has no extent to fit: fitting it alone asks for a zoom of
        // hundreds and fills the card with a single circle.
        const lone = planFraming({ widgetMode: "sidebar", mapType: "rootLinks", notesAndRelations, hopDistances: new Map([ [ "root", 0 ] ]) });
        expect(lone.framesSubset).toBe(false);
        expect(lone.fittedNoteCount).toBe(3);

        // The same where the graph has not yet looked the ends of its relations up, which leaves
        // nothing to be framed at all.
        const unresolved = planFraming({
            widgetMode: "type",
            mapType: "link",
            notesAndRelations: { ...notesAndRelations, links: [ { id: "l", source: "root", target: "linked", name: "relates" } ] },
            hopDistances
        });
        expect(unresolved.framedNoteIds.size).toBe(0);
        expect(unresolved.fittedNoteCount).toBe(3);
    });
});
