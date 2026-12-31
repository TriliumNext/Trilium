import type ForceGraph from "force-graph";
import { describe, expect, it, vi } from "vitest";

import { NoteMapLinkObject, NoteMapNodeObject, NotesAndRelationsData } from "./data";
import { planFraming, setupFraming } from "./framing";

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

describe("setupFraming", () => {
    it("fits the view to the linked notes on every tick, until the user takes over", () => {
        for (const eventName of [ "wheel", "pointerdown" ]) {
            const { graph, tick, canvas, framing } = setup(3, 1);
            tick();
            tick();
            expect(graph.zoomToFit).toHaveBeenCalledTimes(2);
            const [ duration, padding, filter ] = graph.zoomToFit.mock.calls[0];
            expect([ duration, padding ]).toEqual([ 0, 30 ]);
            expect([ "n0", "n1", "n2" ].map((id) => filter?.({ id })))
                .toEqual([ true, true, false ]);
            expect(graph.zoom).not.toHaveBeenCalled();

            // d3-zoom stops the event on the canvas, so it never bubbles to the container.
            canvas.addEventListener(eventName, (event) => event.stopImmediatePropagation());
            canvas.dispatchEvent(new Event(eventName, { bubbles: true }));
            tick();
            expect(graph.zoomToFit).toHaveBeenCalledTimes(2);

            framing.fit(250);
            expect(graph.zoomToFit).toHaveBeenCalledTimes(3);
        }
    });

    it("no longer listens for the user once stopped", () => {
        const { graph, tick, canvas, framing } = setup(3, 1);
        framing.stop();
        canvas.dispatchEvent(new Event("pointerdown", { bubbles: true }));
        tick();
        expect(graph.zoomToFit).toHaveBeenCalledTimes(1);

        framing.release();
        tick();
        expect(graph.zoomToFit).toHaveBeenCalledTimes(1);
    });

    it("shows a lone note at a readable zoom", () => {
        const { graph, tick } = setup(1, 0);
        tick();
        expect(graph.zoomToFit).toHaveBeenCalledWith(0, 30, undefined);
        expect(graph.zoom).toHaveBeenCalledWith(4, 0);
    });

    it("brings a small map to rest after 60 ticks, but not one of 30 linked notes", () => {
        const small = setup(29, 28);
        for (let i = 0; i < 59; i++) small.tick();
        expect(small.graph.d3VelocityDecay).not.toHaveBeenCalled();
        small.tick();
        small.tick();
        expect(small.graph.d3VelocityDecay.mock.calls).toEqual([ [ 0.4 ] ]);

        const large = setup(30, 29);
        for (let i = 0; i < 61; i++) large.tick();
        expect(large.graph.d3VelocityDecay).not.toHaveBeenCalled();
    });

    /** A map of `noteCount` notes, the first of which is linked to the `linkCount` after it. */
    function setup(noteCount: number, linkCount: number) {
        const nodes = Array.from({ length: noteCount }, (_, index): NoteMapNodeObject => (
            { id: `n${index}`, name: "", type: "text", color: null, icon: "" }));
        const links = Array.from({ length: linkCount }, (_, index) => (
            { id: `l${index}`, source: nodes[0], target: nodes[index + 1], name: "" }));

        let onTick = () => {};
        type NodeFilter = (node: { id: string }) => boolean;
        const graph = {
            zoomToFit: vi.fn((_ms: number, _padding: number, _filter?: NodeFilter) => {}),
            zoom: vi.fn(),
            d3VelocityDecay: vi.fn(),
            onEngineTick: (callback: () => void) => {
                onTick = callback;
            }
        };
        const container = document.createElement("div");
        const canvas = document.createElement("canvas");
        container.append(canvas);
        const framing = setupFraming(
            graph as unknown as ForceGraph<NoteMapNodeObject, NoteMapLinkObject>, container, {
                widgetMode: "type", mapType: "link", hopDistances: new Map(),
                notesAndRelations: { nodes, links, noteIdToSizeMap: {} }
            });
        return { graph, canvas, framing, tick: () => onTick() };
    }
});
