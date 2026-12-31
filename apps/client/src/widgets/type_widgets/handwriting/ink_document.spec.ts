import { getStroke } from "perfect-freehand";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
    AUTO_COLOR, buildStrokePoints, createImage, createStroke, getPiecePoints, getStrokeOutline, getStrokePath,
    getStrokePaint, getStrokeSvgPath,
    getTurnedBounds, getUncroppedRect, hasObjects, type InkDocument, isPointInImage,
    outlineStrokePoints, PageLayout, parseInkDocument, serializeInkDocument, serializeStroke, splitStroke,
    type Stroke, StrokeBuilder, strokeHitsSegment, StrokeIndex, trimLiftOff, trimPrediction
} from "./ink_document";

function distanceToPolygon(x: number, y: number, polygon: number[][]) {
    let closest = Infinity;
    for (const [ index, [ ax, ay ] ] of polygon.entries()) {
        const [ bx, by ] = polygon[(index + 1) % polygon.length];
        const dx = bx - ax;
        const dy = by - ay;
        const lengthSquared = dx * dx + dy * dy;
        const t = lengthSquared ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSquared)) : 0;
        closest = Math.min(closest, Math.hypot(ax + t * dx - x, ay + t * dy - y));
    }
    return closest;
}

/** Whether `polygon` covers `(x, y)` under the nonzero rule, which `outlineToPath()` is filled by. */
function isInsidePolygon(x: number, y: number, polygon: number[][]) {
    let winding = 0;
    for (const [ index, [ ax, ay ] ] of polygon.entries()) {
        const [ bx, by ] = polygon[(index + 1) % polygon.length];
        const cross = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
        if (ay <= y && by > y && cross > 0) winding++;
        else if (ay > y && by <= y && cross < 0) winding--;
    }
    return winding !== 0;
}

/**
 * Returns raw `points` as perfect-freehand takes them, with the first pressed as hard as the first
 * point that `StrokeBuilder` keeps after the start it skips, as `StrokeBuilder` presses it.
 */
function toFreehandInput(points: number[], size: number) {
    const raw: number[][] = [];
    for (let i = 0; i < points.length; i += 3) raw.push(points.slice(i, i + 3));
    const [ , second ] = buildStrokePoints({ size, simulatePressure: false, points });
    raw[0] = [ raw[0][0], raw[0][1], second.pressure ];
    return raw;
}

/** Rounds an outline, which `outlineStrokePoints()` computes at a scale of its own, to 1e-9. */
function rounded(outline: number[][]) {
    return outline.map((point) => point.map((value) => Math.round(value * 1e9) / 1e9));
}

/** A wavy line of `count` raw points with a varying pressure, as a pen draws it. */
function wavyPoints(count: number) {
    const points: number[] = [];
    for (let i = 0; i < count; i++) {
        points.push(i * 1.7, Math.sin(i / 4) * 20 + (i % 3) * 0.4, 0.3 + 0.5 * Math.abs(Math.sin(i / 9)));
    }
    return points;
}

function makeStroke(points: number[], order = 0) {
    return createStroke({
        tool: "pen", color: AUTO_COLOR, size: 4, simulatePressure: false, points, order
    });
}

describe("ink document", () => {
    it("round-trips strokes through the delta-encoded format", () => {
        const pen = makeStroke([ 10, 20, 0.5, 12.34, 25.67, 1, -3.2, 8, 0 ], 1);
        const highlighter = createStroke({
            tool: "highlighter", color: "#ff0000", size: 15, simulatePressure: true,
            points: [ 0, 0, 0.5, 100, 0, 0.5 ], order: 0
        });

        const content = serializeInkDocument({ paper: "grid", strokes: [ pen, highlighter ] });
        const raw = JSON.parse(content);
        expect(raw.version).toBe(2);
        expect(raw.objects[0]).toEqual({ id: highlighter.id, t: "h", c: "#ff0000", w: 15, s: 1, p: [ 0, 0, 128, 1000, 0, 0 ] });
        expect(content).toContain(`{"id":"${highlighter.id}","t":"h","c":"#ff0000","w":15,"s":1,"p":[`);
        expect(raw.objects[1]).toEqual({ id: pen.id, w: 4, p: [ 100, 200, 128, 23, 57, 127, -155, -177, -255 ] });

        const doc = parseInkDocument(content);
        expect(doc.paper).toBe("grid");
        expect(doc.strokes.map((stroke) => [ stroke.tool, stroke.order ])).toEqual([
            [ "highlighter", 0 ], [ "pen", 1 ]
        ]);
        const [ x, y, pressure ] = doc.strokes[1].points.slice(3, 6);
        expect([ x, y ]).toEqual([ 12.3, 25.7 ]);
        expect(pressure).toBe(1);
        expect(doc.strokes[1].bounds).toEqual({ minX: -7.2, minY: 4, maxX: 16.3, maxY: 29.7 });
        expect(doc.strokes[1].color).toBe(AUTO_COLOR);
    });

    it("joins the JSON that each stroke keeps from its first save", () => {
        const strokes = [ makeStroke([ 1, 2, 0.5, 3, 4, 0.5 ], 0), makeStroke([ 5, 6, 1 ], 1) ];
        const content = serializeInkDocument({ paper: "dots", strokes });
        expect(content).toBe(JSON.stringify(JSON.parse(content)));
        expect(strokes[0].json).toBe(JSON.stringify(JSON.parse(content).objects[0]));

        strokes[0].points[0] = 100;
        expect(serializeInkDocument({ paper: "dots", strokes })).toBe(content);
    });

    it("saves the view rounded, and reads it back only when it is whole", () => {
        const content = serializeInkDocument({ paper: "ruled", strokes: [], view: { x: 12.345, y: -6.789, zoom: 0.83333 } });
        expect(parseInkDocument(content).view).toEqual({ x: 12.3, y: -6.8, zoom: 0.833 });
        expect(parseInkDocument(serializeInkDocument({ paper: "ruled", strokes: [] })).view).toBeUndefined();
        for (const view of [ { x: 1, y: 2 }, { x: 1, y: "2", zoom: 1 }, { x: 1, y: 2, zoom: 0 }, [] ]) {
            expect(parseInkDocument(JSON.stringify({ objects: [], view })).view).toBeUndefined();
        }
    });

    it("keeps the layout, and lays out a note without a known one in pages", () => {
        const stroke = makeStroke([ 1, 2, 0.5 ]);
        expect(parseInkDocument(serializeInkDocument({ paper: "ruled", strokes: [ stroke ], layout: "infinite" })).layout).toBe("infinite");
        expect(parseInkDocument(serializeInkDocument({ paper: "ruled", strokes: [ stroke ] })).layout).toBe("pages");

        const unknown = { version: 2, paper: "ruled", layout: "scroll", objects: [ JSON.parse(serializeStroke(stroke)) ] };
        expect(parseInkDocument(JSON.stringify(unknown)).layout).toBe("pages");
    });

    it("saves the images in drawing order, and reads back only those of the note's attachments", () => {
        const url = "api/attachments/abc_123/image/exercise%201.png";
        const first = createImage({ id: "first", url, x: 10.04, y: 20, width: 300.26, height: 150, order: 0 });
        const second = createImage({ id: "second", at: 1700000000000, url, x: 0, y: 2000, width: 50, height: 50, order: 1 });

        const saved = serializeInkDocument({ paper: "ruled", strokes: [], images: [ second, first ] });
        expect(JSON.parse(saved).objects).toEqual([
            { o: "image", id: "first", url, x: 10, y: 20, w: 300.3, h: 150 },
            { o: "image", id: "second", at: 1700000000000, url, x: 0, y: 2000, w: 50, h: 50 }
        ]);
        const images = parseInkDocument(saved).images ?? [];
        expect(images.map(({ id, at, order }) => [ id, at, order ])).toEqual([ [ "first", undefined, 0 ], [ "second", 1700000000000, 1 ] ]);
        expect(images[0].bounds).toEqual({ minX: 10, minY: 20, maxX: 310.3, maxY: 170 });
        // The second image is on the second page, which shows a third one after it.
        expect(new PageLayout().getPageCount(images)).toBe(3);

        const rect = { x: 0, y: 0, w: 10, h: 10 };
        const parsed = parseInkDocument(JSON.stringify({ version: 2, paper: "ruled", objects: [
            { ...rect, url: "https://example.com/tracker.png" },
            { ...rect, url: "api/attachments/abc/image/a.png?x=1" },
            { ...rect, url: "api/attachments/abc/image/../../notes/a" },
            { ...rect, url, w: 0 },
            { ...rect, url, x: "1" },
            null,
            { ...rect, url }
        ].map((image) => image && { o: "image", ...image }) }));
        expect(parsed.images).toHaveLength(1);
        expect(parseInkDocument(JSON.stringify({ version: 2, objects: "none" })).images).toEqual([]);
    });

    it("saves the rotation of an image, and the later version only for a note that has one", () => {
        const url = "api/attachments/abc/image/a.png";
        const upright = createImage({ id: "u", order: 0, url, x: 0, y: 0, width: 40, height: 20 });
        const turned = createImage({ id: "t", order: 1, url, x: 100, y: 0, width: 40, height: 20, rotation: Math.PI / 2 });
        // The bounds of a rotated image go around its corners, turned around its middle at 120, 10.
        const { minX, minY, maxX, maxY } = turned.bounds;
        expect([ minX, minY, maxX, maxY ].map(Math.round)).toEqual([ 110, -10, 130, 30 ]);
        expect(isPointInImage(turned, 120, 28)).toBe(true);
        expect(isPointInImage(turned, 135, 10)).toBe(false);
        expect(isPointInImage(upright, 35, 10)).toBe(true);
        // A point along a long image turned by 30° clockwise lies on it, and its mirror does not.
        const slanted = createImage({ id: "s", order: 2, url, x: 0, y: 0, width: 100, height: 20, rotation: Math.PI / 6 });
        expect(isPointInImage(slanted, 84.6, 30)).toBe(true);
        expect(isPointInImage(slanted, 84.6, -10)).toBe(false);

        // Builds before rotated images would draw one upright, so only a note with one is version 3.
        expect(JSON.parse(serializeInkDocument({ paper: "ruled", strokes: [], images: [ upright ] })).version).toBe(2);
        const saved = JSON.parse(serializeInkDocument({ paper: "ruled", strokes: [], images: [ upright, turned ] }));
        expect(saved.version).toBe(3);
        expect(saved.objects).toEqual([
            { o: "image", id: "u", url, x: 0, y: 0, w: 40, h: 20 },
            { o: "image", id: "t", url, x: 100, y: 0, w: 40, h: 20, r: 90 }
        ]);
        const [ first, second ] = parseInkDocument(JSON.stringify(saved)).images ?? [];
        expect(first.rotation).toBeUndefined();
        expect(second.rotation).toBeCloseTo(Math.PI / 2);
        expect(second.extra).toBeUndefined();

        // A rotation that cannot be read leaves the image upright.
        const read = (r: unknown) => parseInkDocument(JSON.stringify({
            version: 3, objects: [ { o: "image", url, x: 0, y: 0, w: 10, h: 10, r } ]
        })).images?.[0];
        expect(read(-45)?.rotation).toBeCloseTo(-Math.PI / 4);
        expect(read("90")).not.toHaveProperty("rotation");
        expect(read("90")).not.toHaveProperty("extra");
        expect(read(0)?.rotation).toBeUndefined();
    });

    it("saves the crop of an image, and the later version only for a note that has one", () => {
        const url = "api/attachments/abc/image/a.png";
        const whole = createImage({ id: "w", order: 0, url, x: 0, y: 0, width: 40, height: 20, crop: { x: 0, y: 0, width: 1, height: 1 } });
        const cropped = createImage({
            id: "c", order: 1, url, x: 100, y: 0, width: 40, height: 20, rotation: Math.PI / 2,
            crop: { x: 0.25, y: 0.5, width: 0.5, height: 0.25 }
        });
        // A crop of the whole picture is no crop, and the bounds are those of the part shown.
        expect(whole).not.toHaveProperty("crop");
        expect(cropped.bounds).toEqual({ minX: 110, minY: -10, maxX: 130, maxY: 30 });
        // The whole picture lies around the part shown, twice as wide and four times as tall.
        expect(getUncroppedRect(cropped)).toEqual({ x: 80, y: -40, width: 80, height: 80 });
        expect(getUncroppedRect(whole)).toEqual({ x: 0, y: 0, width: 40, height: 20 });

        // Builds before cropped images would draw the whole picture, so only a note with one is version 4.
        expect(JSON.parse(serializeInkDocument({ paper: "ruled", strokes: [], images: [ whole ] })).version).toBe(2);
        const saved = JSON.parse(serializeInkDocument({ paper: "ruled", strokes: [], images: [ whole, cropped ] }));
        expect(saved.version).toBe(4);
        expect(saved.objects[1]).toEqual({
            o: "image", id: "c", url, x: 100, y: 0, w: 40, h: 20, r: 90, c: [ 0.25, 0.5, 0.5, 0.25 ]
        });
        const [ first, second ] = parseInkDocument(JSON.stringify(saved)).images ?? [];
        expect(first.crop).toBeUndefined();
        expect(second.crop).toEqual({ x: 0.25, y: 0.5, width: 0.5, height: 0.25 });
        expect(second.extra).toBeUndefined();
        // A crop that cannot be read shows the whole picture.
        const read = (c: unknown) => parseInkDocument(JSON.stringify({
            version: 4, objects: [ { o: "image", url, x: 0, y: 0, w: 10, h: 10, c } ]
        })).images?.[0];
        expect(read([ 0, 0, 0.5 ])).not.toHaveProperty("crop");
        expect(read([ 0, 0, 0.5 ])).not.toHaveProperty("extra");
    });

    it("saves the rotation of a text box or a note box around its top left corner, as version 3", () => {
        const upright = { id: "u", order: 0, x: 0, y: 0, width: 100, html: "<p>a</p>" };
        const turned = { id: "t", order: 1, x: 200, y: 0, width: 100, rotation: -Math.PI / 4, html: "<p>b</p>" };
        expect(JSON.parse(serializeInkDocument({ paper: "ruled", strokes: [], texts: [ upright ] })).version).toBe(2);
        const saved = JSON.parse(serializeInkDocument({ paper: "ruled", strokes: [], texts: [ upright, turned ] }));
        expect(saved.version).toBe(3);
        expect(saved.objects[1]).toEqual({ o: "text", id: "t", x: 200, y: 0, w: 100, r: -45, html: "<p>b</p>" });
        const [ first, second ] = parseInkDocument(JSON.stringify(saved)).texts ?? [];
        expect(first).not.toHaveProperty("rotation");
        expect(second.rotation).toBeCloseTo(-Math.PI / 4);
        expect(second.extra).toBeUndefined();

        // A note box keeps its rotation the same way.
        const note = { id: "n", order: 2, noteId: "abc", x: 0, y: 0, width: 60, height: 40, rotation: Math.PI };
        const withNote = JSON.parse(serializeInkDocument({ paper: "ruled", strokes: [], notes: [ note ] }));
        expect(withNote.version).toBe(3);
        expect(withNote.objects[0]).toMatchObject({ o: "note", r: 180 });
        expect(parseInkDocument(JSON.stringify(withNote)).notes?.[0].rotation).toBeCloseTo(Math.PI);

        // The bounds go around the corners turned around the top left one, here a quarter turn.
        const { minX, minY, maxX, maxY } = getTurnedBounds({ x: 200, y: 0, width: 100, rotation: Math.PI / 2 }, 40);
        expect([ minX, minY, maxX, maxY ].map(Math.round)).toEqual([ 160, 0, 200, 100 ]);
    });

    it("saves the page of a PDF that lies on each sheet, and reads back only the note's attachments", () => {
        const [ slides, notes ] = [ "api/attachments/abc_123/open", "api/attachments/def/open" ];
        const sheets = [
            { width: 1280, height: 720, source: { url: slides, page: 1 } },
            { width: 794, height: 1123 },
            { width: 600, height: 800, source: { url: notes, page: 0 } },
            { width: 1280, height: 720, source: { url: slides, page: 0 } }
        ];
        const saved = serializeInkDocument({ paper: "ruled", strokes: [], sheets });
        expect(JSON.parse(saved)).toMatchObject({
            pdfs: [ slides, notes ],
            sheets: [ [ 1280, 720, 0, 1 ], [ 794, 1123 ], [ 600, 800, 1, 0 ], [ 1280, 720, 0, 0 ] ]
        });
        expect(JSON.parse(saved)).not.toHaveProperty("pdf");
        expect(parseInkDocument(saved).sheets).toEqual(sheets);

        // A sheet keeps its size without a page that names no PDF of the note.
        const parse = (content: object) => parseInkDocument(JSON.stringify({ version: 2, objects: [], ...content }));
        expect(parse({
            pdfs: [ "https://example.com/a.pdf", slides, "api/attachments/abc/open?x=1" ],
            sheets: [ [ 500, 500, 0, 0 ], [ 500, 500, 1, 2 ], [ 500, 500, 2, 0 ], [ 500, 500, 7, 0 ], [ 500, 500, 1, -1 ], [ 500, 500, 1.5, 0 ] ]
        }).sheets).toEqual([
            { width: 500, height: 500 }, { width: 500, height: 500, source: { url: slides, page: 2 } },
            { width: 500, height: 500 }, { width: 500, height: 500 }, { width: 500, height: 500 }, { width: 500, height: 500 }
        ]);
        expect(parse({ sheets: [ [ 500, 500 ] ] }).sheets).toEqual([ { width: 500, height: 500 } ]);
    });

    it("saves the text boxes with their text, and reads back one box for each ID", () => {
        const box = { id: "abc_123", order: 0, x: 10.04, y: 20, width: 320, html: "<p>Exercise <strong>2</strong></p>" };
        const saved = serializeInkDocument({ paper: "ruled", strokes: [], texts: [ box ] });
        expect(JSON.parse(saved).objects).toEqual([ { o: "text", id: "abc_123", x: 10, y: 20, w: 320, html: box.html } ]);
        expect(parseInkDocument(saved).texts).toEqual([ { ...box, x: 10 } ]);

        // A box keeps a font size of its own, within what can be read.
        const sized = serializeInkDocument({ paper: "ruled", strokes: [], texts: [ { ...box, fontSize: 12.04 } ] });
        expect(JSON.parse(sized).objects[0]).toMatchObject({ s: 12 });
        expect(parseInkDocument(sized).texts?.[0].fontSize).toBe(12);
        const texts = (boxes: (Record<string, unknown> | null)[]) => parseInkDocument(JSON.stringify({
            version: 2, objects: boxes.map((box) => box && { o: "text", ...box })
        })).texts;
        const sizes = texts([
            { id: "a", x: 0, y: 0, w: 10, html: "", s: 0.5 },
            { id: "b", x: 0, y: 0, w: 10, html: "", s: 9000 },
            { id: "c", x: 0, y: 0, w: 10, html: "", s: "12" },
            { id: "d", x: 0, y: 0, w: 10, html: "", s: -3 }
        ])?.map(({ fontSize }) => fontSize);
        expect(sizes).toEqual([ 4, 400, undefined, undefined ]);

        // No two boxes share an ID.
        expect(texts([
            { noteId: "abc", x: 0, y: 0, w: 10 },
            { id: "abc", x: 0, y: 0, w: 0, html: "" },
            { id: "abc", x: 0, y: 0, w: 10 },
            null,
            { id: "abc", x: 1, y: 2, w: 10, html: "<p>a</p>" },
            { id: "abc", x: 5, y: 5, w: 10, html: "<p>b</p>" }
        ])).toEqual([
            { id: "abc", order: 4, x: 1, y: 2, width: 10, html: "<p>a</p>" },
            { id: "abc_", order: 5, x: 5, y: 5, width: 10, html: "<p>b</p>" }
        ]);
    });

    it("saves the note boxes with their note and their size, and leaves out one it cannot read", () => {
        const box = { id: "n1", order: 0, noteId: "abc_123", x: 10.04, y: 20, width: 480, height: 320 };
        const saved = serializeInkDocument({ paper: "blank", strokes: [], notes: [ box ] });
        expect(JSON.parse(saved).objects).toEqual([ { o: "note", id: "n1", noteId: "abc_123", x: 10, y: 20, w: 480, h: 320 } ]);
        expect(parseInkDocument(saved).notes).toEqual([ { ...box, x: 10 } ]);

        const unread = [
            { o: "note", id: "a", noteId: "bad id", x: 0, y: 0, w: 100, h: 100 },
            { o: "note", id: "b", x: 0, y: 0, w: 100, h: 100 },
            { o: "note", id: "c", noteId: "abc", x: 0, y: 0, w: 0, h: 100 },
            { o: "note", id: "d", noteId: "abc", x: "left", y: 0, w: 100, h: 100 },
            { o: "note", id: "e", noteId: "abc", x: 0, y: 0, w: 100 }
        ];
        const doc = parseInkDocument(JSON.stringify({ version: 2, objects: unread }));
        expect(doc.notes).toEqual([]);
        // A save writes back what this build did not read.
        expect(doc.opaque?.map(({ json }) => JSON.parse(json))).toEqual(unread);
    });

    it("lists the strokes, the images and the text boxes as one, in drawing order", () => {
        const url = "api/attachments/abc/image/a.png";
        const under = makeStroke([ 1, 2, 0.5 ], 0);
        const image = createImage({ id: "picture", url, x: 0, y: 0, width: 10, height: 10, order: 1 });
        const over = createStroke({ ...makeStroke([ 3, 4, 0.5 ], 2), id: "over", at: 1700000000000 });
        const box = { id: "box", order: 3, x: 0, y: 0, width: 100, html: "<p>a</p>" };

        const saved = serializeInkDocument({ paper: "ruled", strokes: [ over, under ], images: [ image ], texts: [ box ] });
        expect(JSON.parse(saved)).not.toHaveProperty("strokes");
        expect(JSON.parse(saved).objects.map(({ o, id, at }: Record<string, unknown>) => [ o, id, at ])).toEqual([
            [ undefined, under.id, undefined ], [ "image", "picture", undefined ], [ undefined, "over", 1700000000000 ], [ "text", "box", undefined ]
        ]);
        expect(under.id).toMatch(/^\w{10}$/);

        // Reading the document gives each object its place, its ID and its time back.
        const parsed = parseInkDocument(saved);
        expect(parsed.strokes.map(({ id, at, order }) => [ id, at, order ])).toEqual([ [ under.id, undefined, 0 ], [ "over", 1700000000000, 2 ] ]);
        expect(parsed.images?.map(({ id, order }) => [ id, order ])).toEqual([ [ "picture", 1 ] ]);
        expect(parsed.texts?.map(({ id, order }) => [ id, order ])).toEqual([ [ "box", 3 ] ]);
        expect(serializeInkDocument({ ...parsed, layout: "pages" })).toBe(saved);

        // Objects without an ID take one from their place, which is the same each time it is read.
        const unnamed = JSON.stringify({ version: 2, paper: "ruled", objects: [ { o: "image", url, x: 0, y: 0, w: 10, h: 10 }, { w: 4, p: [ 0, 0, 128 ] } ] });
        for (const read of [ parseInkDocument(unnamed), parseInkDocument(unnamed) ]) {
            expect([ ...read.images ?? [], ...read.strokes ].map(({ id, order }) => [ id, order ])).toEqual([ [ "i1", 0 ], [ "s2", 1 ] ]);
        }
    });

    it("writes back what it does not know, and tells a note of a later version", () => {
        const saved = JSON.stringify({
            version: 2, paper: "ruled", layout: "pages", audio: { url: "api/attachments/abc/open" },
            objects: [
                { id: "a", w: 4, p: [ 0, 0, 128 ], tilt: [ 1, 2 ] },
                { o: "shape", id: "b", kind: "ellipse" },
                { o: "text", id: "c", x: 0, y: 0, w: 100, html: "<p>a</p>", rotation: 90 },
                { o: "image", id: "d", url: "https://example.com/tracker.png", x: 0, y: 0, w: 10, h: 10 },
                { id: "e", w: 4, p: "packed" },
                7
            ]
        });
        const parsed = parseInkDocument(saved);
        expect(parsed.extra).toEqual({ audio: { url: "api/attachments/abc/open" } });
        expect(parsed.strokes.map(({ id, extra }) => [ id, extra ])).toEqual([ [ "a", { tilt: [ 1, 2 ] } ] ]);
        expect(parsed.texts?.[0].extra).toEqual({ rotation: 90 });
        // An object of another kind, and one that cannot be read, are neither shown nor lost.
        expect(parsed.images).toEqual([]);
        expect(parsed.opaque?.map(({ order }) => order)).toEqual([ 1, 3, 4 ]);

        const again = JSON.parse(serializeInkDocument({ ...parsed, layout: "pages" }));
        expect(again).toEqual({ ...JSON.parse(saved), objects: JSON.parse(saved).objects.slice(0, 5) });

        expect(parsed.version).toBe(2);
        expect(parseInkDocument(JSON.stringify({ version: 4, paper: "ruled", objects: [] })).version).toBe(4);
        expect(parseInkDocument(JSON.stringify({ version: 4, pages: [] })).version).toBe(4);
        expect(parseInkDocument(JSON.stringify({ objects: [] })).version).toBe(2);
    });

    it("falls back to an empty ruled page for missing or broken content", () => {
        for (const content of [ "", null, "{", "{}", "[]", "null", "7", JSON.stringify({ objects: [ { p: [ 1 ] } ] }) ]) {
            expect(parseInkDocument(content)).toMatchObject({ paper: "ruled", layout: "pages", strokes: [], images: [], texts: [] });
        }
        expect(parseInkDocument(JSON.stringify({ paper: "plaid", objects: [] })).paper).toBe("ruled");
        for (const paper of [ "isometric_grid", "isometric_dots" ]) {
            expect(parseInkDocument(JSON.stringify({ paper, objects: [] })).paper).toBe(paper);
        }
    });

    it("keeps the width of a saved stroke within the tools' range and drops strokes with bad points", () => {
        const strokes = [
            { w: 1e9, p: [ 0, 0, 128 ] },
            { w: -4, p: [ 0, 0, 128 ] },
            { w: "4", p: [ 0, 0, 128 ] },
            { w: 2, p: [ 0, 0, 128, "x", 1, 0 ] },
            { w: 2, p: [ 0, 0, 128, 1e308, 1e308, 0, 1e308, 1e308, 0 ] },
            { w: 2, p: [ 0, 0, null ] }
        ];
        const parsed = parseInkDocument(JSON.stringify({ version: 2, objects: strokes })).strokes;
        expect(parsed.map((stroke) => stroke.size)).toEqual([ 60, 3, 3 ]);
    });

    it("outlines a pen stroke as perfect-freehand does, built all at once or point by point", () => {
        const stroke = makeStroke(wavyPoints(300));
        const raw = toFreehandInput(stroke.points, 4);
        const expected = getStroke(raw, {
            size: 4, thinning: 0.6, smoothing: 0.1, streamline: 0.35, simulatePressure: false, last: true
        });
        expect(rounded(getStrokeOutline(stroke))).toEqual(rounded(expected));

        const builder = new StrokeBuilder(stroke);
        for (let i = 0; i + 5 < stroke.points.length; i += 3) {
            builder.add(stroke.points[i], stroke.points[i + 1], stroke.points[i + 2]);
        }
        const finished = buildStrokePoints(stroke);
        expect(builder.points).toEqual(finished.slice(0, -1));

        const before = builder.points.length;
        const preview = builder.preview(stroke.points.slice(-3));
        expect(builder.points).toHaveLength(before);
        expect(preview).toHaveLength(1);
        expect(preview[0].point).not.toEqual(finished[finished.length - 1].point);
    });

    it("leaves out samples that repeat the start, and predicted ones that do not move away from it", () => {
        const look = { size: 10, simulatePressure: false };
        const points = [ 0, 0, 0.5, 40, 0, 0.5, 80, 0, 0.5 ];
        expect(buildStrokePoints({ ...look, points: [ 0, 0, 0.5, ...points ] }))
            .toEqual(buildStrokePoints({ ...look, points }));
        // A tap whose two samples lie on one place is a dot.
        expect(buildStrokePoints({ ...look, points: [ 7, 8, 0.5, 7, 8, 0.5 ] }).map(({ point }) => point)).toEqual([ [ 7, 8 ] ]);

        const builder = new StrokeBuilder(look);
        builder.add(0, 0, 0.5);
        expect(builder.preview([ 0, 0, 0.5, 1, 0, 0.5 ])).toEqual([]);
        const [ ahead, ...others ] = builder.preview([ 1, 0, 0.5, 100, 0, 0.9 ]);
        expect(others).toEqual([]);
        expect(ahead.point[0]).toBeGreaterThan(10);
        expect(builder.points).toHaveLength(1);
    });

    it("draws the curl at the end of a stroke instead of a ball beside it", () => {
        // Down for 30 units, then a curl to the right and up in the last 3, as a pen turns before it lifts.
        const points: number[] = [];
        for (let y = 0; y <= 30; y++) points.push(0, y, 0.27);
        const curl = [ [ 0.4, 31.2, 0.26 ], [ 1, 31.9, 0.25 ], [ 1.8, 32.1, 0.23 ], [ 2.6, 31.9, 0.2 ], [ 3.2, 31.3, 0.17 ], [ 3.6, 30.6, 0.15 ] ];
        points.push(...curl.flat());
        const stroke = createStroke({
            tool: "pen", color: AUTO_COLOR, size: 12, simulatePressure: false, order: 0, sensitivity: 80, points
        });
        const outline = getStrokeOutline(stroke);
        const uncovered: number[][] = [];
        for (const { point: [ x, y ], pressure } of buildStrokePoints(stroke)) {
            const reach = 0.7 * 12 * (0.5 - 0.8 * (0.5 - pressure));
            for (let step = 0; step < 8; step++) {
                const angle = step / 8 * 2 * Math.PI;
                const [ px, py ] = [ x + reach * Math.cos(angle), y + reach * Math.sin(angle) ];
                if (!isInsidePolygon(px, py, outline)) uncovered.push([ px, py ]);
            }
        }
        expect(uncovered).toEqual([]);
    });

    it("starts a stroke as wide as the point after the samples its start skips", () => {
        // An Apple Pencil touches down at a pressure of 0.078 and presses harder from the next sample on.
        const points = [ 0, 0, 0.078, 0, 1, 0.078 ];
        for (let i = 1; i <= 20; i++) points.push(i, 1, 0.34);
        const stroke = createStroke({
            tool: "pen", color: AUTO_COLOR, size: 10, simulatePressure: false, order: 0, sensitivity: 80, points
        });
        const [ first, second ] = buildStrokePoints(stroke);
        expect(second.runningLength).toBeGreaterThanOrEqual(10);
        expect(first.pressure).toBe(second.pressure);

        const builder = new StrokeBuilder(stroke);
        for (let i = 0; i + 2 < points.length; i += 3) builder.add(points[i], points[i + 1], points[i + 2]);
        expect(builder.points[0].pressure).toBe(builder.points[1].pressure);
    });

    it("outlines a stroke of two points as wide as its pressure", () => {
        const stroke = createStroke({
            tool: "pen", color: AUTO_COLOR, size: 12, simulatePressure: false, order: 0, sensitivity: 100,
            points: [ 0, 0, 0.1, 4, 0, 0.2 ]
        });
        const outline = getStrokeOutline(stroke);
        expect(outline.length).toBeGreaterThan(0);
        const distanceToSegment = ([ x, y ]: number[]) => Math.hypot(x - Math.max(0, Math.min(4, x)), y);
        const widest = Math.max(...outline.map(distanceToSegment));
        expect(widest).toBeGreaterThan(12 * 0.1);
        expect(widest).toBeLessThanOrEqual(12 * 0.2 + 0.01);
    });

    it("outlines a tap of a fine pen as a round dot on its samples", () => {
        const tap = (points: number[]) => getStrokeOutline(createStroke({
            tool: "pen", color: AUTO_COLOR, size: 1.5, simulatePressure: false, order: 0, sensitivity: 30, points
        }));
        const reach = (outline: number[][], x: number, y: number) =>
            Math.max(...outline.map(([ px, py ]) => Math.hypot(px - x, py - y)));

        // One sample: a dot around it, no wider than the pen, as round on every side.
        const dot = tap([ 100, 100, 0.08 ]);
        const distances = dot.map(([ x, y ]) => Math.hypot(x - 100, y - 100));
        expect(Math.max(...distances)).toBeLessThanOrEqual(1.5 / 2);
        expect(Math.max(...distances) - Math.min(...distances)).toBeLessThan(0.05);

        // Two samples 0.6 apart: a short dash that reaches no farther than the pen's radius past either.
        const dash = tap([ 100, 100, 0.3, 100.6, 100, 0.4 ]);
        expect(reach(dash, 100.3, 100)).toBeLessThanOrEqual(0.3 + 1.5 / 2);
    });

    it("writes the outline of a stroke as an SVG path, one closed subpath per piece", () => {
        const stroke = makeStroke(wavyPoints(40));
        const outline = getStrokeOutline(stroke);
        const d = getStrokeSvgPath(stroke);
        // The path starts at the first point of the outline and curves through every point of it.
        const [ x, y ] = outline[0].map((value) => Math.round(value * 100) / 100);
        expect(d.startsWith(`M${x} ${y}Q`)).toBe(true);
        expect(d.match(/Q/g)).toHaveLength(outline.length);
        expect(d.endsWith("Z")).toBe(true);

        const cut = createStroke({
            tool: "highlighter", color: "#ff0", size: 20, simulatePressure: false, order: 0,
            points: [ ...wavyPoints(10), ...wavyPoints(10).map((value, index) => (index % 3 === 1 ? value + 100 : value)) ],
            pieces: [ 30 ]
        });
        expect(getStrokeSvgPath(cut).match(/M/g)).toHaveLength(2);
        expect(getStrokeSvgPath(cut).match(/Z/g)).toHaveLength(2);
    });

    it("keeps the pressure sensitivity each stroke was drawn with", () => {
        const points = wavyPoints(100);
        const raw = toFreehandInput(points, 4);
        const outlineAt = (thinning: number) => getStroke(raw, {
            size: 4, thinning, smoothing: 0.1, streamline: 0.35, simulatePressure: false, last: true
        });
        const pen = (sensitivity?: number) => createStroke({
            tool: "pen", color: AUTO_COLOR, size: 4, simulatePressure: false, points, order: 0, sensitivity
        });

        // A stroke saves its own sensitivity, and its outline follows it.
        const soft = pen(20);
        expect(JSON.parse(serializeStroke(soft)).k).toBe(20);
        const [ parsed ] = parseInkDocument(serializeInkDocument({ paper: "ruled", strokes: [ soft ] })).strokes;
        expect(parsed.sensitivity).toBe(20);
        expect(rounded(getStrokeOutline(soft))).toEqual(rounded(outlineAt(0.2)));
        expect(rounded(getStrokeOutline(pen(0)))).toEqual(rounded(outlineAt(0)));

        // The default is left out, and a stroke saved without one outlines as before the setting.
        expect(JSON.parse(serializeStroke(pen(60)))).not.toHaveProperty("k");
        const [ older ] = parseInkDocument(JSON.stringify({ objects: [ { w: 4, p: [ 0, 0, 128, 10, 0, 255 ] } ] })).strokes;
        expect(older.sensitivity).toBeUndefined();
        expect(rounded(getStrokeOutline(pen()))).toEqual(rounded(outlineAt(0.6)));

        // A saved value out of range is brought back into it, and one that is not a number is dropped.
        const saved = [ 150, -5, "40" ].map((k) => ({ w: 4, k, p: [ 0, 0, 128 ] }));
        expect(parseInkDocument(JSON.stringify({ objects: saved })).strokes.map((stroke) => stroke.sensitivity))
            .toEqual([ 100, 0, undefined ]);

        // The highlighter keeps its width whatever the pressure.
        const highlighter = createStroke({
            tool: "highlighter", color: AUTO_COLOR, size: 4, simulatePressure: false, points, order: 0, sensitivity: 90
        });
        expect(rounded(getStrokeOutline(highlighter))).toEqual(rounded(outlineAt(0)));
    });

    it("gives a run of stroke points the width it has in the whole stroke", () => {
        for (const simulatePressure of [ false, true ]) {
            const stroke = createStroke({
                tool: "pen", color: AUTO_COLOR, size: 4, simulatePressure, points: wavyPoints(200), order: 0
            });
            const points = buildStrokePoints(stroke);
            const whole = outlineStrokePoints(stroke, points);
            const run = outlineStrokePoints(stroke, points.slice(100));
            const [ startX, startY ] = points[100].point;
            const [ endX, endY ] = points[points.length - 1].point;

            // Away from the round caps at both ends of the run, its outline lies on the whole one.
            const sides = run.filter(([ x, y ]) =>
                Math.hypot(x - startX, y - startY) > 8 && Math.hypot(x - endX, y - endY) > 8);
            expect(sides.length).toBeGreaterThan(50);
            for (const [ x, y ] of sides) {
                expect(distanceToPolygon(x, y, whole)).toBeLessThan(0.05);
            }
        }
    });

    it("keeps the outline of a thin stroke on its path through tight curves", () => {
        // A wave with crests 12 units apart, pressed lightly: a stroke about 2.4 units wide.
        const points: number[] = [];
        for (let i = 0; i <= 200; i++) {
            const x = i * 0.3;
            points.push(x, 3 * Math.sin(x / 2), 0.1);
        }
        const stroke = createStroke({
            tool: "pen", color: AUTO_COLOR, size: 12, simulatePressure: false, order: 0, sensitivity: 100, points
        });
        const outline = getStrokeOutline(stroke);
        const uncovered = buildStrokePoints(stroke).filter(({ point: [ x, y ] }) => !isInsidePolygon(x, y, outline));
        expect(uncovered).toEqual([]);
    });

    it("hits a stroke only where the eraser reaches its centerline", () => {
        const stroke = makeStroke([ 0, 0, 0.5, 100, 0, 0.5 ]);
        expect(strokeHitsSegment(stroke, 50, -20, 50, 20, 1)).toBe(true);
        expect(strokeHitsSegment(stroke, 50, 5, 60, 5, 4)).toBe(true);
        expect(strokeHitsSegment(stroke, 50, 7, 60, 7, 4)).toBe(false);
        expect(strokeHitsSegment(stroke, 110, -20, 110, 20, 4)).toBe(false);

        const dot = makeStroke([ 10, 10, 0.5 ]);
        expect(strokeHitsSegment(dot, 0, 10, 20, 10, 1)).toBe(true);
        expect(strokeHitsSegment(dot, 0, 20, 20, 20, 1)).toBe(false);
    });

    it("finds strokes by area in drawing order and forgets removed ones", () => {
        const far = makeStroke([ 5000, 5000, 0.5, 5010, 5010, 0.5 ], 0);
        const late = makeStroke([ 0, 0, 0.5, 600, 0, 0.5 ], 2);
        const early = makeStroke([ 10, 10, 0.5, 20, 20, 0.5 ], 1);
        const index = new StrokeIndex();
        for (const stroke of [ far, late, early ]) {
            index.add(stroke);
        }

        const area = { minX: -10, minY: -10, maxX: 50, maxY: 50 };
        expect(index.query(area)).toEqual([ early, late ]);
        expect(index.query({ minX: 590, minY: -10, maxX: 700, maxY: 10 })).toEqual([ late ]);

        index.remove(late);
        expect(index.query(area)).toEqual([ early ]);
    });

    it("indexes a stroke that spans the world, and answers a query over all of it, without a cell each", () => {
        const wide = makeStroke([ -1e12, -1e12, 0.5, 1e12, 1e12, 0.5 ], 1);
        const small = makeStroke([ 10, 10, 0.5, 20, 20, 0.5 ], 0);
        const index = new StrokeIndex();
        index.add(wide);
        index.add(small);

        expect(index.query({ minX: 0, minY: 0, maxX: 50, maxY: 50 })).toEqual([ small, wide ]);
        expect(index.query({ minX: -Infinity, minY: -Infinity, maxX: Infinity, maxY: Infinity }))
            .toEqual([ small, wide ]);
        expect(index.query({ minX: 5000, minY: 5000, maxX: 5100, maxY: 5100 })).toEqual([ wide ]);

        index.remove(wide);
        expect(index.query({ minX: -1e9, minY: -1e9, maxX: 1e9, maxY: 1e9 })).toEqual([ small ]);
        index.clear();
        expect(index.query({ minX: 0, minY: 0, maxX: 50, maxY: 50 })).toEqual([]);
    });
});

describe("getStrokePaint", () => {
    it("lays a highlighter at half opacity, with darken on light paper and lighten on dark", () => {
        expect(getStrokePaint("pen", false)).toEqual({ opacity: 1, blend: "normal" });
        expect(getStrokePaint("pen", true)).toEqual({ opacity: 1, blend: "normal" });
        expect(getStrokePaint("highlighter", false)).toEqual({ opacity: 0.5, blend: "darken" });
        expect(getStrokePaint("highlighter", true)).toEqual({ opacity: 0.5, blend: "lighten" });
    });
});

describe("hasObjects", () => {
    it("counts strokes, images and text boxes, each on its own", () => {
        const empty: InkDocument = { version: 2, paper: "blank", layout: "infinite", strokes: [] };
        expect(hasObjects(empty)).toBe(false);
        expect(hasObjects({ ...empty, images: [], texts: [] })).toBe(false);
        expect(hasObjects({ ...empty, strokes: [ makeStroke([ 0, 0, 0.5 ]) ] })).toBe(true);
        expect(hasObjects({ ...empty, images: [ createImage({ url: "a.png", order: 0, x: 0, y: 0, width: 1, height: 1 }) ] })).toBe(true);
        expect(hasObjects({ ...empty, texts: [ { id: "t", order: 0, html: "<p>a</p>", x: 0, y: 0, width: 1 } ] })).toBe(true);
    });
});

describe("trimLiftOff", () => {
    /** The number of samples kept of a line with these pressures. */
    const kept = (pressures: number[]) => trimLiftOff(pressures.flatMap((pressure, index) => [ index, 0, pressure ])).length / 3;

    it("drops the samples of a pen leaving the screen, whose pressure collapses", () => {
        // An Apple Pencil whose last two samples turn aside as it lifts.
        expect(kept([ 0.231, 0.216, 0.192, 0.188, 0.157, 0.149, 0.075, 0.035 ])).toBe(6);
        // An Android pen that runs on toward the next stroke at a tenth of its pressure.
        expect(kept([ 0.55, 0.56, 0.52, 0.51, 0.51, 0.5, 0.47, 0.4, 0.04, 0.035, 0.03 ])).toBe(8);
        // A taper that fades steadily loses only the samples below half of the pressure before it.
        expect(kept([ 0.63, 0.62, 0.63, 0.54, 0.46, 0.3, 0.18 ])).toBe(5);
        // No more than three samples go, whatever the pressure.
        expect(kept([ 0.5, 0.5, 0.5, 0.5, 0.5, 0.2, 0.1, 0.05, 0.02 ])).toBe(6);
    });

    it("keeps the end of a stroke that stays pressed, and short strokes", () => {
        expect(kept([ 0.97, 0.97, 0.96, 0.94, 0.94, 0.64 ])).toBe(6);
        expect(kept([ 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05 ])).toBe(7);
        expect(kept([ 0.5, 0.1, 0.05 ])).toBe(3);
    });
});

describe("trimPrediction", () => {
    it("keeps predicted points that continue the last move, no farther than that move went", () => {
        // Moving right by 10: the prediction runs on in the same direction.
        expect(trimPrediction(0, 0, 10, 0, [ 14, 0, 0.5, 18, 1, 0.6 ])).toEqual([ 14, 0, 0.5, 18, 1, 0.6 ]);

        // The prediction overshoots: it stops at 10 past the pointer, along the last kept step.
        expect(trimPrediction(0, 0, 10, 0, [ 16, 0, 0.5, 30, 0, 0.5 ])).toEqual([ 16, 0, 0.5, 20, 0, 0.5 ]);

        // The prediction turns back against the move: nothing from there on is kept.
        expect(trimPrediction(0, 0, 10, 0, [ 12, 0, 0.5, 11, 3, 0.5, 15, 0, 0.5 ])).toEqual([ 12, 0, 0.5 ]);
        expect(trimPrediction(0, 0, 10, 0, [ 7, 0, 0.5 ])).toEqual([]);

        // A pointer that has stopped predicts nothing.
        expect(trimPrediction(10, 0, 10, 0, [ 14, 0, 0.5 ])).toEqual([]);
    });
});

describe("PageLayout", () => {
    it("lays out the sheets of a PDF at their sizes, around the middle of an A4 sheet, then A4 sheets", () => {
        const slide = { width: 1280, height: 720 };
        const layout = new PageLayout([ slide, { width: 400, height: 300 } ]);
        expect(layout.getSheet(0)).toEqual({ x: -243, y: 0, ...slide });
        expect(layout.getSheet(1)).toEqual({ x: 197, y: 744, width: 400, height: 300 });
        expect(layout.getSheet(2)).toEqual({ x: 0, y: 1068, width: 794, height: 1123 });
        expect(layout.getSheet(4).y).toBe(1068 + 2 * 1147);
        // The gap under a sheet counts as the sheet, and what is above the first as the first.
        expect([ -50, 0, 743, 744, 1067, 1068, 2214, 2215, 1068 + 2 * 1147 ].map((y) => layout.indexAt(y)))
            .toEqual([ 0, 0, 0, 1, 1, 2, 2, 3, 4 ]);
        expect(layout.getVisiblePage(600, 900, 5)).toBe(1);
        expect(layout.getVisiblePage(600, 5000, 5)).toBe(2);

        const at = (maxY: number) => [ { bounds: { minX: 0, minY: maxY - 10, maxX: 10, maxY } } ];
        expect([ -5, 100, 800, 1100 ].map((maxY) => layout.getPageCount(at(maxY)))).toEqual([ 1, 2, 3, 4 ]);
        expect(new PageLayout().getSheet(1)).toEqual({ x: 0, y: 1147, width: 794, height: 1123 });
    });

    it("saves the sizes of the sheets rounded, and reads them back up to the first that is broken", () => {
        const saved = serializeInkDocument({ paper: "ruled", strokes: [], sheets: [
            { width: 1280.04, height: 720 }, { width: 400, height: 300.26 }
        ] });
        expect(JSON.parse(saved).sheets).toEqual([ [ 1280, 720 ], [ 400, 300.3 ] ]);
        expect(parseInkDocument(saved).sheets).toEqual([ { width: 1280, height: 720 }, { width: 400, height: 300.3 } ]);
        expect(serializeInkDocument({ paper: "ruled", strokes: [] })).not.toContain("sheets");

        const parse = (sheets: unknown) => parseInkDocument(JSON.stringify({ version: 2, objects: [], sheets })).sheets;
        expect(parse([ [ 500, 500 ], [ 0, 500 ], [ 600, 600 ] ])).toEqual([ { width: 500, height: 500 } ]);
        expect(parse([ [ 500, 500 ], null, [ 600, 600 ] ])).toEqual([ { width: 500, height: 500 } ]);
        expect(parse([ [ 500, 1e9 ] ])).toBeUndefined();
        expect(parse("A4")).toBeUndefined();
    });

    it("picks the page that fills most of the view, the first of those that tie", () => {
        const getVisiblePage = (top: number, bottom: number, pageCount: number) =>
            new PageLayout().getVisiblePage(top, bottom, pageCount);
        // Pages span 0-1123, 1147-2270 and 2294-3417.
        expect(getVisiblePage(-32, 500, 3)).toBe(0);
        expect(getVisiblePage(1000, 1600, 3)).toBe(1);
        expect(getVisiblePage(1100, 1300, 3)).toBe(1);
        // Zoomed out, the first page shown whole wins over the whole one below it.
        expect(getVisiblePage(1100, 4000, 3)).toBe(1);
        // Past either end of the pages, the nearest one.
        expect(getVisiblePage(-900, -100, 3)).toBe(0);
        expect(getVisiblePage(5000, 6000, 3)).toBe(2);
    });
});

describe("splitStroke", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    /** A straight line along the x axis from 0 to `length`, with a raw point every `step`. */
    function linePoints(length: number, step: number, pressure: (x: number) => number) {
        const points: number[] = [];
        for (let x = 0; x <= length; x += step) points.push(x, 0, pressure(x));
        return points;
    }
    const xsOf = (stroke: Stroke) => stroke.points.filter((_, i) => i % 3 === 0);

    it("cuts out the ink the eraser covers, and keeps the pieces on either side", () => {
        // Without thinning, the ink reaches 2 from the centerline, so an eraser of 8 cuts 10 away.
        const stroke = createStroke({
            tool: "pen", color: "#e64d4d", size: 4, simulatePressure: false, sensitivity: 0, order: 7,
            at: 1700000000000, points: linePoints(100, 10, (x) => x / 100)
        });

        const tapped = splitStroke(stroke, 55, 0, 55, 0, 8);
        expect(tapped?.map(xsOf)).toEqual([ [ 0, 10, 20, 30, 40, 45 ], [ 65, 70, 80, 90, 100 ] ]);
        const [ before, after ] = tapped ?? [];
        expect(before.points.at(-1)).toBeCloseTo(0.45);
        expect(after.points[2]).toBeCloseTo(0.65);
        expect(before.bounds.maxX).toBe(49);
        expect(after).toMatchObject({
            tool: "pen", color: "#e64d4d", size: 4, simulatePressure: false, sensitivity: 0, order: 7,
            at: 1700000000000
        });
        // Each piece is a stroke of its own.
        expect(new Set([ stroke.id, before.id, after.id ]).size).toBe(3);

        // Across the stroke, and along it a little to one side.
        expect(splitStroke(stroke, 55, -30, 55, 30, 8)?.map(xsOf))
            .toEqual([ [ 0, 10, 20, 30, 40, 45 ], [ 65, 70, 80, 90, 100 ] ]);
        const dragged = splitStroke(stroke, 20, 5, 50, 5, 8)?.map(xsOf) ?? [];
        expect(dragged).toHaveLength(2);
        expect(dragged[0].slice(0, 2)).toEqual([ 0, 10 ]);
        expect(dragged[0][2]).toBeCloseTo(20 - Math.sqrt(75));
        expect(dragged[1][0]).toBeCloseTo(50 + Math.sqrt(75));
        expect(dragged[1].slice(1)).toEqual([ 60, 70, 80, 90, 100 ]);

        // The same eraser leaves the pieces it cut alone, as it does when it rests or moves back.
        expect(splitStroke(before, 55, 0, 55, 0, 8)).toBeUndefined();
        expect(splitStroke(after, 55, 0, 55, 0, 8)).toBeUndefined();
        for (const piece of splitStroke(stroke, 20, 5, 50, 5, 8) ?? []) {
            expect(splitStroke(piece, 20, 5, 50, 5, 8)).toBeUndefined();
        }

        // At an end, only one piece is left; over the whole stroke, none.
        expect(splitStroke(stroke, 0, 0, 0, 0, 8)?.map(xsOf)).toEqual([ [ 10, 20, 30, 40, 50, 60, 70, 80, 90, 100 ] ]);
        expect(splitStroke(stroke, -20, 0, 120, 0, 8)).toEqual([]);

        // Missing the ink leaves the stroke as it is.
        expect(splitStroke(stroke, 55, 10.1, 55, 10.1, 8)).toBeUndefined();
        expect(splitStroke(stroke, 55, 9.9, 55, 9.9, 8)).toHaveLength(2);

        const dot = createStroke({ ...stroke, points: [ 5, 5, 0.5 ] });
        expect(splitStroke(dot, 12, 5, 12, 5, 8)).toEqual([]);
        expect(splitStroke(dot, 20, 5, 20, 5, 8)).toBeUndefined();
        // A dot is as wide as the pen pressed.
        const [ light, hard ] = [ 0.1, 1 ].map((pressure) =>
            createStroke({ ...stroke, size: 20, sensitivity: 100, points: [ 5, 5, pressure ] }));
        expect(splitStroke(light, 20, 5, 20, 5, 8)).toBeUndefined();
        expect(splitStroke(hard, 20, 5, 20, 5, 8)).toEqual([]);
    });

    it("keeps the parts of a bent stroke that the eraser passes beside, and cuts where the pen rested", () => {
        const look = { tool: "pen", color: AUTO_COLOR, size: 4, simulatePressure: false, sensitivity: 0, order: 0 } as const;
        const bent = createStroke({ ...look, points: [ 0, 0, 0.5, 100, 0, 0.5, 100, 80, 0.5 ] });
        // Level, across the part that goes down and 40 below the level one.
        expect(splitStroke(bent, 80, 40, 120, 40, 8)?.map(({ points }) => points)).toEqual([
            [ 0, 0, 0.5, 100, 0, 0.5, 100, 30, 0.5 ], [ 100, 50, 0.5, 100, 80, 0.5 ]
        ]);

        // The pen rested at 50, which leaves the same sample twice.
        const rested = createStroke({ ...look, points: [ 0, 0, 0.5, 50, 0, 0.5, 50, 0, 0.5, 100, 0, 0.5 ] });
        expect(splitStroke(rested, 50, 0, 50, 0, 8)?.map(xsOf)).toEqual([ [ 0, 40 ], [ 60, 100 ] ]);
        expect(splitStroke(rested, 20, 0, 20, 0, 8)?.map(xsOf)).toEqual([ [ 0, 10 ], [ 30, 50, 50, 100 ] ]);
    });

    it("ends each piece where its round end meets the eraser, however hard the pen pressed", () => {
        // At full pressure and sensitivity, the ink reaches 6 from the centerline, not 3.
        const stroke = createStroke({
            tool: "pen", color: AUTO_COLOR, size: 6, simulatePressure: false, sensitivity: 100, order: 0,
            points: wavyPoints(80).map((value, i) => i % 3 === 2 ? 1 : value)
        });
        const [ eraserX, eraserY ] = [ stroke.points[120], stroke.points[121] ];
        const pieces = splitStroke(stroke, eraserX, eraserY, eraserX, eraserY, 8) ?? [];
        expect(pieces).toHaveLength(2);
        for (const piece of pieces) {
            const closest = Math.min(...getStrokeOutline(piece).map(([ x, y ]) => Math.hypot(x - eraserX, y - eraserY)));
            expect(closest).toBeGreaterThan(7.9);
            expect(closest).toBeLessThan(8.5);
        }
    });

    it("keeps the width of a stroke that follows the speed", () => {
        // A slow stroke grows from the starting pressure of 0.5 over its first hundred points.
        const stroke = createStroke({
            tool: "pen", color: AUTO_COLOR, size: 4, simulatePressure: true, order: 0,
            points: linePoints(150, 0.5, () => 0.5)
        });
        const pieces = splitStroke(stroke, 100, 0, 100, 0, 8) ?? [];
        expect(pieces).toHaveLength(2);
        expect(pieces[1].simulatePressure).toBe(false);

        const original = getStrokeOutline(stroke);
        for (const [ piece, x ] of [ [ pieces[0], 50 ], [ pieces[1], 125 ] ] as const) {
            expect(distanceToPolygon(x, 0, getStrokeOutline(piece))).toBeCloseTo(distanceToPolygon(x, 0, original), 2);
        }
    });

    it("keeps the pieces of a highlighter stroke as one stroke, through another cut and a save", () => {
        // Without thinning, the ink reaches 10 from the centerline, so an eraser of 8 cuts 18 away.
        const highlight = createStroke({
            tool: "highlighter", color: "#ffe14d", size: 20, simulatePressure: false, order: 3,
            at: 1700000000000, points: linePoints(200, 10, () => 0.5)
        });
        const piecesOf = (stroke: Stroke) => getPiecePoints(stroke)
            .map((points) => points.filter((_, i) => i % 3 === 0).map((x) => Math.round(x)));

        const cut = splitStroke(highlight, 100, 0, 100, 0, 8) ?? [];
        expect(cut).toHaveLength(1);
        const [ halves ] = cut;
        expect(piecesOf(halves)).toEqual([
            [ 0, 10, 20, 30, 40, 50, 60, 70, 80, 82 ], [ 118, 120, 130, 140, 150, 160, 170, 180, 190, 200 ]
        ]);
        expect(halves).toMatchObject({ tool: "highlighter", color: "#ffe14d", size: 20, order: 3, at: 1700000000000 });
        expect(halves.id).not.toBe(highlight.id);
        // The gap holds no ink for the eraser or a tap to hit.
        expect(strokeHitsSegment(halves, 100, 0, 100, 0, 1)).toBe(false);
        expect(strokeHitsSegment(halves, 70, 0, 70, 0, 1)).toBe(true);

        // Another cut adds a piece, and an eraser over all but one piece leaves a stroke in one piece.
        const [ thirds ] = splitStroke(halves, 40, 0, 40, 0, 8) ?? [];
        expect(piecesOf(thirds).map((xs) => [ xs[0], xs.at(-1) ])).toEqual([ [ 0, 22 ], [ 58, 82 ], [ 118, 200 ] ]);
        const [ last ] = splitStroke(thirds, 150, 0, 150, 0, 100) ?? [];
        expect(last.pieces).toBeUndefined();
        expect(piecesOf(last)).toEqual([ [ 0, 10, 20, 22 ] ]);
        expect(splitStroke(thirds, -50, 0, 250, 0, 8)).toEqual([]);

        // The pieces are filled as one path.
        const moves = vi.fn();
        vi.stubGlobal("Path2D", class { moveTo = moves; quadraticCurveTo() {} closePath() {} });
        getStrokePath(thirds);
        expect(moves).toHaveBeenCalledTimes(3);

        // Each piece is saved as a stroke of its own, and read back into one.
        const pen = makeStroke(linePoints(20, 10, () => 0.5), 4);
        const saved = serializeInkDocument({ paper: "blank", strokes: [ thirds, pen ] });
        const objects: { id: string, g?: string, c?: string }[] = JSON.parse(saved).objects;
        expect(objects.map(({ id, g }) => [ id, g ])).toEqual([
            [ thirds.id, thirds.id ], [ `${thirds.id}-1`, thirds.id ], [ `${thirds.id}-2`, thirds.id ], [ pen.id, undefined ]
        ]);
        const [ read, readPen ] = parseInkDocument(saved).strokes;
        expect(read).toMatchObject({ id: thirds.id, tool: "highlighter", order: 0, pieces: thirds.pieces });
        expect(piecesOf(read)).toEqual(piecesOf(thirds));
        expect(readPen).toMatchObject({ id: pen.id, order: 3 });
        expect(readPen.pieces).toBeUndefined();

        // A piece left alone or recolored by a build that does not read `g` is a stroke of its own.
        const reread = (changed: unknown[]) => parseInkDocument(JSON.stringify({ ...JSON.parse(saved), objects: changed })).strokes;
        const [ alone ] = reread(objects.slice(1, 2));
        expect(alone.pieces).toBeUndefined();
        expect(serializeStroke(alone)).not.toContain('"g"');
        const recolored = reread([ objects[0], { ...objects[1], c: "#4dd2ff" }, objects[2] ]);
        expect(recolored.map((stroke) => getPiecePoints(stroke).length)).toEqual([ 2, 1 ]);
    });
});
