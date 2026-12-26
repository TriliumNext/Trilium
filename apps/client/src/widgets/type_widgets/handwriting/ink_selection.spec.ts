import { describe, expect, it } from "vitest";

import { createImage, createStroke, serializeStroke } from "./ink_document";
import {
    createLasso, getBounds, getBoxSize, getResizeTransform, getRotateTransform, isImageInLasso, isPointInLasso,
    isStrokeInLasso, MIN_SELECTION_SIZE, recreateStroke, transformBounds, transformImage, transformStroke
} from "./ink_selection";

/** A square lasso from `0, 0` to `100, 100`. */
const SQUARE = createLasso([ 0, 0, 100, 0, 100, 100, 0, 100 ]);

describe("ink selection", () => {
    it("tells the points a lasso encloses by the non-zero winding rule", () => {
        expect(isPointInLasso(SQUARE, 50, 50)).toBe(true);
        expect(isPointInLasso(SQUARE, 150, 50)).toBe(false);
        expect(isPointInLasso(SQUARE, 50, -1)).toBe(false);

        // A loop drawn twice around a point still encloses it.
        const twice = createLasso([ 0, 0, 100, 0, 100, 100, 0, 100, 0, 0, 100, 0, 100, 100, 0, 100 ]);
        expect(isPointInLasso(twice, 50, 50)).toBe(true);

        // Both halves of a figure eight enclose their points, and the crossing between them none.
        const eight = createLasso([ 0, 0, 100, 100, 100, 0, 0, 100 ]);
        expect(isPointInLasso(eight, 20, 50)).toBe(true);
        expect(isPointInLasso(eight, 80, 50)).toBe(true);
        expect(isPointInLasso(eight, 50, 20)).toBe(false);
    });

    it("selects a stroke once most of its length lies inside the lasso", () => {
        const line = (fromX: number, toX: number) => createStroke({
            tool: "pen", color: "auto", size: 2, simulatePressure: false, order: 0,
            points: [ fromX, 50, 0.5, (fromX + toX) / 2, 50, 0.5, toX, 50, 0.5 ]
        });
        expect(isStrokeInLasso(line(10, 90), SQUARE)).toBe(true);
        // 85 of its 100 units are inside.
        expect(isStrokeInLasso(line(15, 115), SQUARE)).toBe(true);
        // Half of it is inside.
        expect(isStrokeInLasso(line(50, 150), SQUARE)).toBe(false);
        expect(isStrokeInLasso(line(200, 300), SQUARE)).toBe(false);

        const dot = (x: number) => createStroke({
            tool: "pen", color: "auto", size: 2, simulatePressure: false, order: 0, points: [ x, 50, 0.5 ]
        });
        expect(isStrokeInLasso(dot(50), SQUARE)).toBe(true);
        expect(isStrokeInLasso(dot(101), SQUARE)).toBe(false);
    });

    it("selects an image once most of its area lies inside the lasso", () => {
        const image = (x: number, width: number) => createImage({ url: "a", x, y: 10, width, height: 80, order: 0 });
        expect(isImageInLasso(image(10, 80), SQUARE)).toBe(true);
        expect(isImageInLasso(image(30, 80), SQUARE)).toBe(true);
        // A lasso around a turned image selects it, and leaves out the same image upright.
        const tall = createLasso([ 30, -50, 70, -50, 70, 70, 30, 70 ]);
        const wide = { url: "a", x: 0, y: 0, width: 100, height: 20, order: 0 };
        expect(isImageInLasso(createImage({ ...wide, rotation: Math.PI / 2 }), tall)).toBe(true);
        expect(isImageInLasso(createImage(wide), tall)).toBe(false);
        // A lasso around ink on a large picture leaves the picture out.
        expect(isImageInLasso(image(-200, 400), SQUARE)).toBe(false);
        expect(isImageInLasso(image(60, 80), SQUARE)).toBe(false);
    });

    it("resizes from the opposite corner along the diagonal, down to the smallest size", () => {
        const bounds = { minX: 100, minY: 100, maxX: 300, maxY: 200 };
        expect(getResizeTransform(bounds, "se", 500, 300)).toEqual({ originX: 100, originY: 100, scale: 2, rotation: 0, dx: 0, dy: 0 });
        expect(getResizeTransform(bounds, "nw", 200, 150)).toEqual({ originX: 300, originY: 200, scale: 0.5, rotation: 0, dx: 0, dy: 0 });
        // The corner follows the pointer along the diagonal, so a move across it changes the size less.
        expect(getResizeTransform(bounds, "ne", 300, 0).scale).toBeCloseTo(1.2);

        // A line much wider than tall does not grow with a small move down.
        const line = { minX: 0, minY: 0, maxX: 400, maxY: 4 };
        expect(getResizeTransform(line, "se", 400, 40).scale).toBeCloseTo(1, 2);

        // Past the opposite corner, the longer side keeps its smallest size.
        const smallest = getResizeTransform(bounds, "se", 0, 0);
        expect(smallest.scale * 200).toBe(MIN_SELECTION_SIZE);
        expect(getResizeTransform({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, "se", 0, 0).scale).toBe(1);
    });

    it("moves and scales a stroke and an image, keeping what tells them apart", () => {
        const stroke = createStroke({
            id: "s", at: 5, order: 3, extra: { tilt: 1 }, tool: "highlighter", color: "#facc15", size: 10,
            simulatePressure: true, sensitivity: 30, points: [ 10, 10, 0.5, 20, 30, 0.7 ]
        });
        serializeStroke(stroke);
        const transform = { originX: 10, originY: 10, scale: 2, rotation: 0, dx: 5, dy: -5 };

        const moved = transformStroke(stroke, transform);
        expect(moved).toMatchObject({
            id: "s", at: 5, order: 3, extra: { tilt: 1 }, tool: "highlighter", color: "#facc15", size: 20,
            simulatePressure: true, sensitivity: 30, points: [ 15, 5, 0.5, 35, 45, 0.7 ]
        });
        expect(moved.bounds).toEqual({ minX: -5, minY: -15, maxX: 55, maxY: 65 });
        // The saved stroke is encoded again, at its new place.
        expect(JSON.parse(serializeStroke(moved))).toMatchObject({ w: 20, p: [ 150, 50, 128, 200, 400, 51 ] });
        expect(stroke.points).toEqual([ 10, 10, 0.5, 20, 30, 0.7 ]);

        // The width stays within what a saved stroke holds.
        expect(transformStroke(stroke, { ...transform, scale: 100 }).size).toBe(60);
        expect(recreateStroke(stroke, { color: "#e64d4d" })).toMatchObject({ id: "s", color: "#e64d4d", size: 10 });

        const image = createImage({ id: "i", order: 1, url: "a", x: 10, y: 20, width: 100, height: 50 });
        expect(transformImage(image, transform)).toMatchObject({
            id: "i", order: 1, url: "a", x: 15, y: 25, width: 200, height: 100,
            bounds: { minX: 15, minY: 25, maxX: 215, maxY: 125 }
        });
        expect(getBounds([ stroke, image ])).toEqual({ minX: 0, minY: 0, maxX: 110, maxY: 70 });
        expect(getBounds([])).toBeUndefined();
    });

    it("sizes a box from its handle along its turned sides, down to the smallest box", () => {
        const text = { id: "t", order: 0, x: 0, y: 0, width: 200, html: "" };
        expect(getBoxSize(text, 30, 50)).toEqual({ width: 230 });
        expect(getBoxSize(text, -500, 0)).toEqual({ width: 80 });
        // Turned a quarter, the width of a box runs down the screen and its height to the left.
        expect(getBoxSize({ ...text, rotation: Math.PI / 2 }, 30, 50).width).toBeCloseTo(250);
        const note = { id: "n", order: 0, noteId: "a", x: 0, y: 0, width: 200, height: 100, rotation: Math.PI / 2 };
        const turned = getBoxSize(note, -20, 30);
        expect(turned.width).toBeCloseTo(230);
        expect(turned.height).toBeCloseTo(120);
        expect(getBoxSize({ ...note, rotation: undefined }, -1000, -1000)).toEqual({ width: 120, height: 80 });
    });

    it("rotates around the middle of the selection, by steps of 15 degrees when snapping", () => {
        const bounds = { minX: 0, minY: 0, maxX: 100, maxY: 40 };
        // From below the middle to its left is a quarter turn clockwise on the screen.
        const quarter = getRotateTransform(bounds, 50, 80, -10, 20, false);
        expect(quarter).toMatchObject({ originX: 50, originY: 20, scale: 1, dx: 0, dy: 0 });
        expect(quarter.rotation).toBeCloseTo(Math.PI / 2);
        expect(getRotateTransform(bounds, 50, 80, -10, 25, false).rotation).toBeCloseTo(85.24 * Math.PI / 180, 3);
        expect(getRotateTransform(bounds, 50, 80, -10, 25, true).rotation).toBeCloseTo(Math.PI / 2);
        // A turn past the left of the middle goes on, instead of jumping back the other way.
        expect(getRotateTransform(bounds, 50, 80, 40, 10, false).rotation).toBeCloseTo(3 * Math.PI / 4);

        const stroke = createStroke({
            id: "s", order: 0, tool: "pen", color: "auto", size: 4, simulatePressure: false,
            points: [ 50, 0, 0.5, 50, 40, 0.7 ]
        });
        const turned = transformStroke(stroke, quarter);
        expect(turned.points.map(round)).toEqual([ 70, 20, 0.5, 30, 20, 0.7 ]);
        expect(turned).toMatchObject({ id: "s", size: 4 });

        const { minX, minY, maxX, maxY } = transformBounds(bounds, quarter);
        expect([ minX, minY, maxX, maxY ].map(round)).toEqual([ 30, -30, 70, 70 ]);
        // An image turns around the middle of the selection, and keeps its size.
        const image = transformImage(createImage({ url: "a", x: 0, y: 0, width: 20, height: 10, order: 0 }), quarter);
        expect([ image.x, image.y, image.width, image.height ].map(round)).toEqual([ 55, -25, 20, 10 ]);
        expect(image.rotation).toBeCloseTo(Math.PI / 2);
        // Another quarter turn makes a half turn, and a full turn leaves it upright.
        expect(transformImage(image, quarter).rotation).toBeCloseTo(Math.PI);
        const full = [ quarter, quarter, quarter ].reduce((turning, step) => transformImage(turning, step), image);
        expect(full.rotation).toBeUndefined();
    });
});

function round(value: number) {
    return Math.round(value * 100) / 100;
}
