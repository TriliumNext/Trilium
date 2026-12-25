import { describe, expect, it, vi } from "vitest";

import { NoteMapNodeObject } from "./data";
import {
    getArrowChevron, getArrowheadStyle, getArrowOutline, paintArrowheads, strokeArrowheads, strokeLinks, traceRoundedPath
} from "./links";

describe("strokeLinks", () => {
    const node = (id: string, x: number, y = 0) => ({ id, name: id, type: "text", color: null, icon: "bx bx-file", x, y });
    const link = (id: string, source: NoteMapNodeObject | string, target: NoteMapNodeObject | string) =>
        ({ id, source, target, name: "relates" });

    it("strokes the relations of one color and width as one path, leaving out those outside the view", () => {
        const [ a, b, c ] = [ node("a", 0), node("b", 100), node("c", 200) ];
        const [ farA, farB, above, below ] = [ node("farA", 5000), node("farB", 6000), node("above", 100, -500), node("below", 100, 500) ];
        const links = [
            link("ab", a, b), link("bc", b, c), link("wide", c, a),
            // Wholly to one side of the view, a relation is left out. One that crosses the view is
            // drawn, though both of its ends are outside it.
            link("outside", farA, farB), link("across", above, below),
            link("unresolved", "a", "b")
        ];
        const strokes: [ string, number ][] = [];
        const ctx = {
            strokeStyle: "", lineWidth: 0,
            save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
            stroke: vi.fn(() => strokes.push([ ctx.strokeStyle, ctx.lineWidth ]))
        };

        strokeLinks(ctx as unknown as CanvasRenderingContext2D, links, {
            getColor: () => "#111111",
            getWidth: (drawn) => (drawn.id === "wide" ? 3 : 1),
            view: { minX: -50, minY: -50, maxX: 250, maxY: 50 }
        });

        expect(strokes).toEqual([ [ "#111111", 1 ], [ "#111111", 3 ] ]);
        expect(ctx.moveTo).toHaveBeenCalledTimes(4);
        expect(ctx.lineTo).toHaveBeenCalledTimes(4);
        expect(ctx.moveTo).toHaveBeenCalledWith(100, -500);
        expect(ctx.restore).toHaveBeenCalledTimes(1);
    });
});

describe("getArrowheadStyle", () => {
    it("fills arrowheads from a zoom of 4, strokes chevrons from 0.6 and draws none below", () => {
        expect(getArrowheadStyle(7)).toBe("filled");
        expect(getArrowheadStyle(4)).toBe("filled");
        expect(getArrowheadStyle(3.99)).toBe("chevron");
        expect(getArrowheadStyle(0.6)).toBe("chevron");
        expect(getArrowheadStyle(0.59)).toBe("none");
    });
});

describe("paintArrowheads", () => {
    const node = (id: string, x: number) => ({ id, name: id, type: "text", color: null, icon: "bx bx-file", x, y: 0 });
    const link = (id: string, source: NoteMapNodeObject | string, target: NoteMapNodeObject | string) =>
        ({ id, source, target, name: "relates" });
    const fakeContext = () => {
        const fills: string[] = [];
        const ctx = {
            fillStyle: "",
            save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), arcTo: vi.fn(), closePath: vi.fn(),
            fill: vi.fn(() => fills.push(ctx.fillStyle))
        };
        return { ctx, fills };
    };

    it("fills each arrowhead in its color under one saved state, and leaves out those with nowhere to go", () => {
        const [ a, b, c, tooClose ] = [ node("a", 0), node("b", 100), node("c", 200), node("tooClose", 101) ];
        const links = [
            link("ab", a, b), link("bc", b, c), link("ca", c, a),
            // Ends the graph has yet to look up, and ends too close together to hold an arrowhead.
            link("unresolved", "a", "b"), link("bTooClose", b, tooClose)
        ];
        const colors: Record<string, string> = { ab: "#111111", bc: "#111111", ca: "#222222", bTooClose: "#333333" };
        const { ctx, fills } = fakeContext();

        paintArrowheads(ctx as unknown as CanvasRenderingContext2D, links, {
            getColor: (drawn) => colors[drawn.id],
            getTargetRadius: () => 10,
            length: 10,
            rounding: 1
        });

        expect(fills).toEqual([ "#111111", "#111111", "#222222" ]);
        expect(ctx.beginPath).toHaveBeenCalledTimes(3);
        // One rounded outline of four corners for each of the three arrowheads drawn.
        expect(ctx.arcTo).toHaveBeenCalledTimes(12);
        expect(ctx.save).toHaveBeenCalledTimes(1);
        expect(ctx.restore).toHaveBeenCalledTimes(1);
    });

    it("leaves out the arrowheads whose tip is outside the view", () => {
        const [ a, b, far ] = [ node("a", 0), node("b", 100), node("far", 5000) ];
        const { ctx, fills } = fakeContext();

        paintArrowheads(ctx as unknown as CanvasRenderingContext2D, [ link("ab", a, b), link("aFar", a, far), link("farA", far, a) ], {
            getColor: (drawn) => drawn.id, getTargetRadius: () => 10, length: 10, rounding: 1,
            view: { minX: -50, minY: -50, maxX: 200, maxY: 50 }
        });

        // The arrowhead of a relation pointing back into the view is drawn, wherever it starts.
        expect(fills).toEqual([ "ab", "farA" ]);
    });

    it("strokes the chevrons of one color as one path, leaving out those outside the view", () => {
        const [ a, b, c, far ] = [ node("a", 0), node("b", 100), node("c", 200), node("far", 5000) ];
        const links = [ link("ab", a, b), link("bc", b, c), link("ca", c, a), link("aFar", a, far), link("unresolved", "a", "b") ];
        // Two notes in one place leave no direction to point in.
        links.push(link("onto", a, node("onA", 0)));
        const colors: Record<string, string> = { ab: "#111111", bc: "#111111", ca: "#222222", aFar: "#333333" };
        colors.onto = "#444444";
        const strokes: string[] = [];
        const ctx = {
            strokeStyle: "", lineWidth: 0,
            save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
            stroke: vi.fn(() => strokes.push(ctx.strokeStyle))
        };

        strokeArrowheads(ctx as unknown as CanvasRenderingContext2D, links, {
            getColor: (drawn) => colors[drawn.id], getTargetRadius: () => 10, length: 10,
            view: { minX: -50, minY: -50, maxX: 250, maxY: 50 }
        });

        expect(strokes).toEqual([ "#111111", "#222222" ]);
        expect(ctx.beginPath).toHaveBeenCalledTimes(2);
        // A wing, the tip and the other wing for each of the three arrowheads in view.
        expect(ctx.moveTo).toHaveBeenCalledTimes(3);
        expect(ctx.lineTo).toHaveBeenCalledTimes(6);
        expect(ctx.lineWidth).toBeGreaterThan(0);
        expect(ctx.restore).toHaveBeenCalledTimes(1);
    });
});

describe("getArrowOutline", () => {
    it("points the arrowhead along the relation and stops it at the dot it points at", () => {
        const outline = getArrowOutline({ x: 0, y: 0 }, { x: 100, y: 0 }, 10, 10);
        expect(outline).not.toBeNull();
        const [ tip, leftFlank, notch, rightFlank ] = outline ?? [];

        // Stopped a note's radius short of the middle of the note it points at.
        expect(tip).toEqual([ 90, 0 ]);

        // The tail is as far across as the width the arrowhead is drawn at, evenly either side of the
        // line, and swept in towards the tip in the middle — an arrowhead rather than a triangle.
        expect(leftFlank[0]).toBeCloseTo(80);
        expect(rightFlank[0]).toBeCloseTo(80);
        expect(leftFlank[1]).toBeCloseTo(3.6);
        expect(rightFlank[1]).toBeCloseTo(-3.6);
        expect(notch[0]).toBeGreaterThan(leftFlank[0]);
        expect(notch[0]).toBeLessThan(tip[0]);
        expect(notch[1]).toBeCloseTo(0);
    });

    it("turns with the relation, and gives up where there is nowhere to be drawn but inside a note", () => {
        // The same relation the other way up: the tip is a radius short of the note at the bottom.
        const outline = getArrowOutline({ x: 0, y: 0 }, { x: 0, y: 100 }, 10, 10) ?? [];
        expect(outline[0][0]).toBeCloseTo(0);
        expect(outline[0][1]).toBeCloseTo(90);

        // Two notes all but on top of one another: an arrowhead there would be drawn inside one of
        // them, pointing back the way it came.
        expect(getArrowOutline({ x: 0, y: 0 }, { x: 19, y: 0 }, 10, 10)).toBeNull();
        expect(getArrowOutline({ x: 0, y: 0 }, { x: 21, y: 0 }, 10, 10)).not.toBeNull();
    });
});

describe("getArrowChevron", () => {
    it("gives the two wings of the outline and a tip held back for the miter of the stroke", () => {
        const outline = getArrowOutline({ x: 0, y: 0 }, { x: 100, y: 0 }, 10, 10) ?? [];
        const chevron = getArrowChevron({ x: 0, y: 0 }, { x: 100, y: 0 }, 10, 10, 2) ?? [];

        expect(chevron).toHaveLength(3);
        expect(chevron[0]).toEqual(outline[1]);
        expect(chevron[2]).toEqual(outline[3]);
        // Behind the tip of the outline, which is at 90, and ahead of the wings, which are at 80.
        expect(chevron[1][0]).toBeLessThan(90);
        expect(chevron[1][0]).toBeGreaterThan(80);
        expect(chevron[1][1]).toBeCloseTo(0);
        expect(getArrowChevron({ x: 0, y: 0 }, { x: 19, y: 0 }, 10, 10, 2)).toBeNull();
    });
});

describe("traceRoundedPath", () => {
    it("rounds every corner by drawing an arc between the middles of the edges meeting at it", () => {
        const ctx = { beginPath: vi.fn(), moveTo: vi.fn(), arcTo: vi.fn(), closePath: vi.fn() };
        const square: [ number, number ][] = [ [ 0, 0 ], [ 10, 0 ], [ 10, 10 ], [ 0, 10 ] ];

        traceRoundedPath(ctx as unknown as CanvasRenderingContext2D, square, 2);

        // Started at the middle of an edge rather than at a corner, which is what leaves every corner
        // to be rounded — the first one included.
        expect(ctx.moveTo).toHaveBeenCalledWith(0, 5);
        expect(ctx.arcTo).toHaveBeenCalledTimes(4);
        expect(ctx.arcTo).toHaveBeenNthCalledWith(1, 0, 0, 5, 0, 2);
        // The last corner is rounded towards the point the path started from.
        expect(ctx.arcTo).toHaveBeenNthCalledWith(4, 0, 10, 0, 5, 2);
        expect(ctx.closePath).toHaveBeenCalled();
    });
});
