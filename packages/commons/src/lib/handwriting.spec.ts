import { describe, expect, it } from "vitest";

import {
    adaptInkColor, buildImportedStroke, colorSpan, CROPPED_IMAGE_VERSION, decodePoints, dropRepeatedPoints, encodePoints, estimateTextWidth,
    getTextBoxCorner, getTextBoxWidth, HANDWRITING_BASE_VERSION, lineToPoints, MAX_STROKE_SIZE, MIN_TEXT_BOX_WIDTH,
    parseImageCrop, pathToPoints, polygonToPoints, readImportedTransform, reflectLightness, ROTATED_OBJECT_VERSION,
    serializeImportedHandwriting, TEXT_BOX_PADDING
} from "./handwriting.js";

describe("serializeImportedHandwriting", () => {
    it("lists the images, the strokes and the text boxes as objects, in the order they are drawn", () => {
        const url = "api/attachments/abc/image/a.png";
        const content = serializeImportedHandwriting({
            paper: "grid",
            strokes: [ JSON.stringify({ w: 3, p: [ 1, 2, 128 ] }), JSON.stringify({ t: "h", w: 20, p: [ 3, 4, 128 ] }) ],
            images: [ { url, x: 10.04, y: 20, w: 300.26, h: 150 } ],
            texts: [ { id: "box", x: 1.04, y: 2, w: 100, s: 12.04, html: "<p>a</p>" }, { id: "plain", x: 0, y: 0, w: 50, html: "" } ]
        });
        expect(JSON.parse(content)).toEqual({
            version: HANDWRITING_BASE_VERSION, paper: "grid", layout: "infinite",
            objects: [
                { o: "image", id: "i1", url, x: 10, y: 20, w: 300.3, h: 150 },
                { id: "s1", w: 3, p: [ 1, 2, 128 ] },
                { id: "s2", t: "h", w: 20, p: [ 3, 4, 128 ] },
                { o: "text", id: "box", x: 1, y: 2, w: 100, s: 12, html: "<p>a</p>" },
                { o: "text", id: "plain", x: 0, y: 0, w: 50, html: "" }
            ]
        });
        expect(JSON.parse(serializeImportedHandwriting({ paper: "blank", strokes: [] })).objects).toEqual([]);

        // A rotated image or text box keeps its turn, and makes the note one that older builds open read-only.
        const turned = JSON.parse(serializeImportedHandwriting({
            paper: "blank", strokes: [],
            images: [ { url, x: 0, y: 0, w: 10, h: 10, r: 45.004 } ],
            texts: [ { id: "t", x: 0, y: 0, w: 100, r: -90, html: "<p>a</p>" } ]
        }));
        expect(turned.version).toBe(ROTATED_OBJECT_VERSION);
        expect(turned.objects).toEqual([
            { o: "image", id: "i1", url, x: 0, y: 0, w: 10, h: 10, r: 45 },
            { o: "text", id: "t", x: 0, y: 0, w: 100, r: -90, html: "<p>a</p>" }
        ]);

        // A cropped image keeps the part it shows, and makes the note one that older builds open read-only.
        const cropped = JSON.parse(serializeImportedHandwriting({
            paper: "blank", strokes: [],
            images: [
                { url, x: 0, y: 0, w: 10, h: 10, c: [ 0.1234567, 0.25, 0.5, 0.5 ] },
                { url, x: 0, y: 0, w: 10, h: 10, c: [ 0, 0, 1, 1 ] }
            ]
        }));
        expect(cropped.version).toBe(CROPPED_IMAGE_VERSION);
        expect(cropped.objects).toEqual([
            { o: "image", id: "i1", url, x: 0, y: 0, w: 10, h: 10, c: [ 0.12346, 0.25, 0.5, 0.5 ] },
            { o: "image", id: "i2", url, x: 0, y: 0, w: 10, h: 10 }
        ]);
    });

    it("reads the crop of an image as shares of the picture", () => {
        expect(parseImageCrop([ 0.1, 0.2, 0.5, 0.4 ])).toEqual({ x: 0.1, y: 0.2, width: 0.5, height: 0.4 });
        // The whole picture, or one that cannot be read, is no crop.
        expect(parseImageCrop([ 0, 0, 1, 1 ])).toBeUndefined();
        expect(parseImageCrop([ 0, 0, 0.999999, 1 ])).toBeUndefined();
        expect(parseImageCrop([ 0.1, 0.2, 0.5 ])).toBeUndefined();
        expect(parseImageCrop([ 0.1, 0.2, 0, 0.5 ])).toBeUndefined();
        expect(parseImageCrop([ "0", 0, 1, 1 ])).toBeUndefined();
        expect(parseImageCrop(undefined)).toBeUndefined();
        // A crop that reaches past the picture is cut at its edges.
        expect(parseImageCrop([ -0.5, 0.5, 2, 2 ])).toEqual({ x: 0, y: 0.5, width: 1, height: 0.5 });
    });

    it("keeps a note light in a dark theme when asked, after its paper", () => {
        const content = serializeImportedHandwriting({ paper: "blank", lightPaper: true, strokes: [] });
        expect(content.startsWith(`{"version":${HANDWRITING_BASE_VERSION},"paper":"blank","lightPaper":true,"layout":"infinite",`)).toBe(true);
        expect(JSON.parse(serializeImportedHandwriting({ paper: "blank", lightPaper: false, strokes: [] }))).not.toHaveProperty("lightPaper");
    });

    it("lays the note out in pages of the sizes given", () => {
        const content = serializeImportedHandwriting({
            paper: "ruled", strokes: [], sheets: [ { width: 1122.51, height: 793.7 }, { width: 794, height: 1123 } ]
        });
        expect(JSON.parse(content)).toEqual({
            version: HANDWRITING_BASE_VERSION, paper: "ruled", layout: "pages",
            sheets: [ [ 1122.5, 793.7 ], [ 794, 1123 ] ], objects: []
        });

        // A sheet with a page of a PDF names the PDF by its index in `pdfs`, and the page from zero.
        const slides = "api/attachments/abc/open";
        const annotated = serializeImportedHandwriting({
            paper: "blank", strokes: [], sheets: [
                { width: 1056, height: 816, source: { url: slides, page: 1 } },
                { width: 794, height: 1123 },
                { width: 1056, height: 816, source: { url: slides, page: 0 } }
            ]
        });
        expect(JSON.parse(annotated)).toEqual({
            version: HANDWRITING_BASE_VERSION, paper: "blank", layout: "pages", pdfs: [ slides ],
            sheets: [ [ 1056, 816, 0, 1 ], [ 794, 1123 ], [ 1056, 816, 0, 0 ] ], objects: []
        });
    });
});

describe("reflectLightness", () => {
    it("mirrors the lightness of a gray exactly", () => {
        // #333333 and #404040 are the near-blacks of OneNote's pens.
        expect([ "#333333", "#404040", "#000000", "#ffffff", "#888" ].map(reflectLightness))
            .toEqual([ "#cccccc", "#bfbfbf", "#ffffff", "#000000", "#777777" ]);
    });

    it("keeps the hue and the saturation of a color, in either direction", () => {
        expect([ "#800000", "#008000", "#000080", "#800080", "#ffe6e6", "#004F8B" ].map(reflectLightness))
            .toEqual([ "#ff7f7f", "#7fff7f", "#7f7fff", "#ff7fff", "#190000", "#74c3ff" ]);
    });

    it("returns nothing for a color that is not written in hexadecimal", () => {
        expect([ "red", "rgb(0, 0, 0)", "#12345", "#ggg", "auto", "" ].map(reflectLightness)).toEqual(Array(6).fill(undefined));
    });
});

describe("adaptInkColor", () => {
    it("lightens dark ink in a dark theme and darkens near-white ink in a light one", () => {
        // Dark ink, which a dark theme would hide: mirrored there only.
        expect(adaptInkColor("#004f8b", true)).toBe("#74c3ff");
        expect(adaptInkColor("#004f8b", false)).toBe("#004f8b");
        // Near-white ink, which a light theme would hide: mirrored there only.
        expect(adaptInkColor("#fff0f0", false)).toBe("#0f0000");
        expect(adaptInkColor("#fff0f0", true)).toBe("#fff0f0");
        // A color readable on both is drawn as it is, and so is one that cannot be read.
        for (const color of [ "#e64d4d", "#ffeb3b", "#4de64d", "red" ]) {
            expect([ adaptInkColor(color, true), adaptInkColor(color, false) ]).toEqual([ color, color ]);
        }
    });
});

describe("stroke points", () => {
    it("saves each point as the difference from the one before, and reads it back", () => {
        // The pressure is saved out of 255, and a triple left incomplete is dropped.
        const encoded = encodePoints([ 1.04, 2, 0.5, 1.5, 2, 1, 9 ]);
        expect(encoded).toEqual([ 10, 20, 128, 5, 0, 127 ]);
        expect(decodePoints(encoded)).toEqual([ 1, 2, 128 / 255, 1.5, 2, 1 ]);
    });

    it("reads nothing from a stroke holding a value that is not a finite number", () => {
        expect(decodePoints([ 1, 2, "3" ])).toBeUndefined();
        expect(decodePoints([ 1, 2, Number.NaN ])).toBeUndefined();
        // Two finite differences whose sum is not.
        expect(decodePoints([ Number.MAX_VALUE, 0, 0, Number.MAX_VALUE, 0, 0 ])).toBeUndefined();
    });

    it("drops a point that falls on the one before it at the saved precision", () => {
        expect(dropRepeatedPoints([ 0, 0, 0.1, 0.04, 0.02, 0.9, 0.1, 0, 0.5 ])).toEqual([ 0, 0, 0.1, 0.1, 0, 0.5 ]);
    });
});

describe("buildImportedStroke", () => {
    it("keeps the look, rounds and caps the width, and drops repeated points", () => {
        expect(buildImportedStroke({ c: "#f00" }, 2.345, 40, [ 0, 0, 0.5, 0.01, 0, 0.5, 1, 1, 1 ]))
            .toEqual({ c: "#f00", w: 2.35, k: 40, p: encodePoints([ 0, 0, 0.5, 1, 1, 1 ]) });
        // The highlighter carries no sensitivity.
        expect(buildImportedStroke({ t: "h" }, 1000, 40, [ 0, 0, 0.5 ]))
            .toEqual({ t: "h", w: MAX_STROKE_SIZE, p: encodePoints([ 0, 0, 0.5 ]) });
    });

    it("builds nothing for a stroke of no width", () => {
        expect(buildImportedStroke({}, 0, 100, [ 0, 0, 0.5 ])).toBeUndefined();
        expect(buildImportedStroke({}, Number.NaN, 100, [ 0, 0, 0.5 ])).toBeUndefined();
    });
});

describe("text boxes", () => {
    it("estimates the width of text from its longest line", () => {
        expect(estimateTextWidth("ab\r\nabcd\rabc\na", 10)).toBe(4 * 10 * 0.6);
        expect(estimateTextWidth("", 10)).toBe(0);
    });

    it("pads the width of a text box and keeps it from getting too narrow", () => {
        expect(getTextBoxWidth(200)).toBe(200 + 2 * TEXT_BOX_PADDING.x);
        expect(getTextBoxWidth(0)).toBe(MIN_TEXT_BOX_WIDTH);
    });

    it("sets the corner of a turned text box the padding before its text, along its sides", () => {
        expect(getTextBoxCorner(100, 50, 0)).toEqual({ x: 100 - TEXT_BOX_PADDING.x, y: 50 - TEXT_BOX_PADDING.y });
        const turned = getTextBoxCorner(100, 50, 90);
        expect(turned.x).toBeCloseTo(100 + TEXT_BOX_PADDING.y);
        expect(turned.y).toBeCloseTo(50 - TEXT_BOX_PADDING.x);
    });

    it("colors the HTML of a text box so that it adapts to the theme", () => {
        expect(colorSpan("#123456", "<b>a</b>"))
            .toBe(`<span style="color:#123456;--tn-color:#123456;"><b>a</b></span>`);
    });
});

describe("readImportedTransform", () => {
    it("reads the turn and the stretches of a matrix, the stretch across smaller under shear", () => {
        const turned = readImportedTransform(0, 2, -2, 0);
        expect(turned.rotation).toBeCloseTo(90);
        expect(turned).toMatchObject({ scaleX: 2, scaleY: 2, scaleAcross: 2 });

        // Sheared: the second column leans, so the height across the first axis is less than its length.
        const sheared = readImportedTransform(1, 0, 1, 1);
        expect(sheared).toMatchObject({ rotation: 0, scaleX: 1, scaleAcross: 1 });
        expect(sheared.scaleY).toBeCloseTo(Math.SQRT2);

        // A turn too small to show, and a first axis of no length, read as none.
        expect(readImportedTransform(1, 0.00001, 0, 1).rotation).toBe(0);
        expect(readImportedTransform(0, 0, 0, 1)).toMatchObject({ rotation: 0, scaleX: 0, scaleAcross: 0 });
    });
});

describe("shape points", () => {
    it("builds a line of three points at one pressure", () => {
        expect(lineToPoints({ fromX: 0, fromY: 10, toX: 100, toY: 30 }, 0.4))
            .toEqual([ 0, 10, 0.4, 50, 20, 0.4, 100, 30, 0.4 ]);
    });

    it("crowds the points of a path toward the corners between its segments", () => {
        // The repeated vertex makes a segment of no length, which adds no points.
        const points = pathToPoints([ [ 0, 0 ], [ 8, 0 ], [ 8, 0 ], [ 8, 8 ] ], 0.5);
        const positions: string[] = [];
        for (let i = 0; i < points.length; i += 3) {
            expect(points[i + 2]).toBe(0.5);
            positions.push(`${points[i]},${points[i + 1]}`);
        }
        expect(positions).toEqual([ "0,0", "4,0", "6,0", "7,0", "8,0", "8,1", "8,2", "8,4", "8,8" ]);
    });

    it("runs around a polygon from the middle of its first side", () => {
        const points = polygonToPoints([ [ 0, 0 ], [ 8, 0 ], [ 8, 8 ], [ 0, 8 ] ], 0.5);
        expect(points.slice(0, 3)).toEqual([ 4, 0, 0.5 ]);
        expect(points.slice(-3)).toEqual([ 4, 0, 0.5 ]);
        const positions = new Set<string>();
        for (let i = 0; i < points.length; i += 3) {
            positions.add(`${points[i]},${points[i + 1]}`);
        }
        expect([ "0,0", "8,0", "8,8", "0,8" ].every((corner) => positions.has(corner))).toBe(true);
    });
});
