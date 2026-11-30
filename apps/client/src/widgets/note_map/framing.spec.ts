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

    it("frames the notes reached from the one the map is rooted at, where it is rooted at one", () => {
        const plan = planFraming({ widgetMode: "sidebar", noteType: "text", notesAndRelations, hopDistances });

        expect([ ...plan.framedNoteIds ]).toEqual([ "root", "linked", "loose" ]);
        expect(plan.framesSubset).toBe(true);
        expect(plan.fittedNoteCount).toBe(3);
        expect(plan.padding).toBe(20);
    });

    it("frames what the relations touch where there is no note to walk out from", () => {
        // A search note is not among its own results, and the maps that are not rooted at the note
        // being read have nowhere to walk out from either.
        for (const plan of [
            planFraming({ widgetMode: "sidebar", noteType: "search", notesAndRelations, hopDistances }),
            planFraming({ widgetMode: "type", noteType: "text", notesAndRelations, hopDistances })
        ]) {
            expect([ ...plan.framedNoteIds ]).toEqual([ "root", "linked" ]);
            expect(plan.fittedNoteCount).toBe(2);
        }

        // The maps with room of their own keep their own margins.
        expect(planFraming({ widgetMode: "type", noteType: "text", notesAndRelations, hopDistances }).padding).toBe(30);
    });

    it("falls back to the whole graph where there is no more than a note to frame", () => {
        // A note whose map is only itself has no extent to fit: fitting it alone asks for a zoom of
        // hundreds and fills the card with a single circle.
        const lone = planFraming({ widgetMode: "sidebar", noteType: "text", notesAndRelations, hopDistances: new Map([ [ "root", 0 ] ]) });
        expect(lone.framesSubset).toBe(false);
        expect(lone.fittedNoteCount).toBe(3);

        // The same where the graph has not yet looked the ends of its relations up, which leaves
        // nothing to be framed at all.
        const unresolved = planFraming({
            widgetMode: "type",
            noteType: "text",
            notesAndRelations: { ...notesAndRelations, links: [ { id: "l", source: "root", target: "linked", name: "relates" } ] },
            hopDistances
        });
        expect(unresolved.framedNoteIds.size).toBe(0);
        expect(unresolved.fittedNoteCount).toBe(3);
    });
});
