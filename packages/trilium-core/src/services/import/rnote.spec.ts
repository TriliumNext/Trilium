import { gzipSync, strFromU8, strToU8, unzlibSync } from "fflate";
import { describe, expect, it } from "vitest";

import { convertRnote, serializeRnote } from "./rnote.js";

const BLACK = { r: 0, g: 0, b: 0, a: 1 };
const GREEN = { r: 0.148, g: 0.632, b: 0.41, a: 1 };

function smooth(overrides: Record<string, unknown> = {}) {
    return {
        smooth: {
            stroke_width: 6, stroke_color: BLACK, fill_color: null, pressure_curve: "linear",
            line_style: "solid", line_cap: "straight", ...overrides
        }
    };
}

/** A pen stroke through `[x, y, pressure]` triples. */
function brush(elements: number[][], style = smooth()) {
    const [ start, ...rest ] = elements.map(([ x, y, pressure ]) => ({ pos: [ x, y ], pressure }));
    return { brushstroke: { path: { start, segments: rest.map((end) => ({ lineto: { end } })) }, style } };
}

function rnote(strokes: (object | null)[], times?: number[], document: Record<string, unknown> = {}) {
    return gzipSync(strToU8(JSON.stringify({
        version: "0.14.2",
        data: {
            engine_snapshot: {
                document: { config: { background: { pattern: "grid" }, layout: "infinite" } },
                camera: { offset: [ -96, 300 ], size: [ 1920, 1000 ], zoom: 2 },
                stroke_components: strokes.map((value) => ({ value, version: 1 })),
                chrono_components: strokes.map((value, index) => ({
                    value: value && { t: times?.[index] ?? index, layer: { user_layer: 0 } }, version: 1
                })),
                ...document
            }
        }
    })));
}

/** Returns the `[x, y]` positions of a saved stroke from its `p`, in world units. */
function positions(encoded: number[]) {
    const result: number[][] = [];
    let [ x, y ] = [ 0, 0 ];
    for (let i = 0; i < encoded.length; i += 3) {
        x += encoded[i];
        y += encoded[i + 1];
        result.push([ x / 10, y / 10 ]);
    }
    return result;
}

function convert(file: Uint8Array) {
    const converted = convertRnote(file);
    if (!converted) throw new Error("The file was not converted.");
    const urls = converted.images.map((_, index) => `api/attachments/a${index}/image/image.png`);
    return { ...converted, document: readDocument(serializeRnote(converted, urls)) };
}

/**
 * Reads a saved note, with its objects by kind: the strokes and the images without their `id`,
 * which their place in the note gives.
 */
function readDocument(content: string) {
    const document = JSON.parse(content);
    const objects: Record<string, unknown>[] = document.objects;
    return {
        ...document,
        strokes: objects.filter(({ o }) => o === undefined).map(({ id, ...stroke }) => stroke),
        images: objects.filter(({ o }) => o === "image").map(({ o, id, ...image }) => image),
        texts: objects.filter(({ o }) => o === "text").map(({ o, ...text }) => text)
    };
}

describe("convertRnote", () => {
    it("keeps the paper and the positions of the ink on a canvas without bounds, but not RNote's camera", () => {
        const { document } = convert(rnote([ brush([ [ 10, 20, 0.5 ], [ 10.52, 20, 1 ], [ 12, 23.04, 0.25 ] ]) ]));
        expect(document).toMatchObject({ version: 2, paper: "grid", layout: "infinite" });
        expect(document.objects).toEqual([ { id: "s1", w: 3, k: 100, p: [ 100, 200, 128, 5, 0, 127, 15, 30, -191 ] } ]);
        // The note opens fitting its ink, not where the RNote window was last scrolled and zoomed.
        expect(document).not.toHaveProperty("view");
        // Tenths of a unit and a pressure out of 255, each point as the difference from the last.
        expect(document.strokes).toEqual([ { w: 3, k: 100, p: [ 100, 200, 128, 5, 0, 127, 15, 30, -191 ] } ]);

        const paper = (pattern: unknown) => convert(rnote(
            [ brush([ [ 0, 0, 1 ] ]) ], undefined, { document: { config: { background: { pattern } } } }
        )).document.paper;
        expect([ "none", "lines", "dots", "isometric_grid", "isometric_dots", undefined ]
            .map(paper))
            .toEqual([ "blank", "ruled", "dots", "isometric_grid", "isometric_dots", "blank" ]);
        // RNote also saves the background next to the layout, outside a `config`.
        const unwrapped = (pattern: string) => convert(rnote(
            [ brush([ [ 0, 0, 1 ] ]) ], undefined, { document: { background: { pattern }, layout: "continuous_vertical" } }
        )).document.paper;
        expect([ "lines", "grid", "dots" ].map(unwrapped)).toEqual([ "ruled", "grid", "dots" ]);
    });

    it("gives a stroke the width RNote drew it at", () => {
        const { document } = convert(rnote([
            // One pressure all along: the width it has there, whatever the pressure.
            brush([ [ 0, 0, 1 ], [ 5, 0, 1 ] ], smooth({ stroke_width: 5.2 })),
            brush([ [ 0, 0, 0.5 ], [ 5, 0, 0.5 ] ]),
            // A width that ignores the pressure.
            brush([ [ 0, 0, 0.2 ], [ 5, 0, 0.9 ] ], smooth({ pressure_curve: "const", stroke_width: 2 })),
            // A curve of the pressure, on a stroke of twice the size at full pressure.
            brush([ [ 0, 0, 0.25 ], [ 5, 0, 1 ] ], smooth({ pressure_curve: "sqrt" })),
            brush([ [ 0, 0, 0 ], [ 5, 0, 0 ] ]),
            brush([ [ 0, 0, 0.125 ], [ 5, 0, 0.125 ] ], smooth({ pressure_curve: "cbrt" })),
            brush([ [ 0, 0, 0.5 ], [ 5, 0, 0.5 ] ], smooth({ pressure_curve: "pow2" })),
            brush([ [ 0, 0, 0.5 ], [ 5, 0, 0.5 ] ], smooth({ pressure_curve: "pow3", stroke_width: 8 }))
        ]));
        expect(document.strokes.map(({ w, k }: { w: number, k: number }) => [ w, k ]))
            .toEqual([ [ 5.2, 0 ], [ 3, 0 ], [ 2, 0 ], [ 3, 100 ], [ 3, 0 ], [ 1.5, 0 ], [ 1, 0 ] ]);
        expect(document.strokes[3].p).toEqual([ 0, 0, 128, 50, 0, 127 ]);

        // A stroke of more points than a function takes arguments.
        const long = Array.from({ length: 300_000 }, (_, i) => [ i, i % 2, 0.5 ]);
        expect(convert(rnote([ brush(long) ])).document.strokes[0].w).toBe(3);
    });

    it("maps black ink to the text color and translucent ink to the highlighter", () => {
        const { document } = convert(rnote([
            brush([ [ 0, 0, 1 ] ]),
            brush([ [ 0, 0, 1 ] ], smooth({ stroke_color: GREEN })),
            brush([ [ 0, 0, 0.5 ], [ 9, 0, 1 ] ], smooth({ stroke_color: { r: 1, g: 1, b: 0, a: 0.4 }, stroke_width: 20 })),
            brush([ [ 0, 0, 1 ] ], smooth({ stroke_color: { ...GREEN, a: 0 } }))
        ]));
        expect(document.strokes.map(({ p, ...look }: { p: number[] }) => look)).toEqual([
            { w: 6, k: 0 },
            { c: "#26a169", w: 6, k: 0 },
            { t: "h", c: "#ffff00", w: 20 }
        ]);
    });

    it("draws in the order of RNote's counter, and leaves out erased strokes and repeated points", () => {
        const { document } = convert(rnote(
            [
                brush([ [ 30, 0, 1 ] ]),
                null,
                brush([ [ 10, 0, 1 ], [ 10.01, 0, 1 ], [ 10, 0.04, 1 ], [ 11, 0, 1 ] ]),
                brush([ [ 20, 0, 1 ] ])
            ],
            [ 7, 0, 2, 5 ]
        ));
        expect(document.strokes.map(({ p }: { p: number[] }) => p))
            .toEqual([ [ 100, 0, 128, 10, 0, 0 ], [ 200, 0, 128 ], [ 300, 0, 128 ] ]);
    });

    it("turns lines and rectangles into strokes, and counts what a handwriting note cannot hold", () => {
        const shape = (shape: object) => ({ shapestroke: { shape, style: smooth({ stroke_width: 2, stroke_color: GREEN }) } });
        const rect = (halfExtents: number[], affine: number[]) =>
            shape({ rect: { cuboid: { half_extents: halfExtents }, transform: { affine } } });
        const { document, skipped } = convert(rnote([
            shape({ line: { start: [ 0, 10 ], end: [ 100, 30 ] } }),
            // Scaled to twice its size around (100, 50); RNote stores a negative extent as drawn.
            rect([ -20, 10 ], [ 2, 0, 0, 0, 2, 0, 100, 50, 1 ]),
            rect([ 0, 0 ], [ 1, 0, 0, 0, 1, 0, 5, 5, 1 ]),
            // An ellipse without its transform.
            shape({ ellipse: { radii: [ 5, 5 ] } }),
            { textstroke: { text: "Title" } },
            { textstroke: { text: "Title" } },
            { bitmapimage: { image: { data: "" } } },
            // Pixels that are not base64, which Node would decode where a browser throws.
            { bitmapimage: {
                image: { data: "AAAAAA!=", pixel_width: 1, pixel_height: 1, memory_format: "R8g8b8a8Premultiplied" },
                rectangle: { cuboid: { half_extents: [ 1, 1 ] }, transform: { affine: [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ] } }
            } }
        ]));
        expect(skipped).toEqual({ shapestroke: 2, textstroke: 2, bitmapimage: 2 });

        const [ line, box ] = document.strokes;
        expect(line).toEqual({ c: "#26a169", w: 2, k: 0, p: [ 0, 100, 128, 500, 100, 0, 500, 100, 0 ] });

        // The box runs from the middle of a side through the four corners and back.
        let [ x, y ] = [ 0, 0 ];
        const visited: string[] = [];
        for (let i = 0; i < box.p.length; i += 3) {
            x += box.p[i];
            y += box.p[i + 1];
            visited.push(`${x / 10},${y / 10}`);
            expect(x === 600 || x === 1400 || y === 300 || y === 700).toBe(true);
        }
        expect(visited[0]).toBe("100,30");
        expect(visited[visited.length - 1]).toBe("100,30");
        const corners = [ "60,30", "60,70", "140,70", "140,30" ];
        expect(visited.filter((position) => corners.includes(position))).toEqual(corners);
        // Points crowd toward each corner, which keeps it sharp once the stroke is smoothed.
        expect(visited).toContain("60,31");
    });

    it("turns curves, ellipses, arrows, polylines and polygons into strokes", () => {
        const shape = (shape: object, style: object = smooth({ stroke_width: 4 })) => (
            { shapestroke: { shape, style } }
        );
        const CLEAR = { ...BLACK, a: 0 };
        const transform = (scale: number, x: number, y: number) => (
            { affine: [ scale, 0, 0, 0, scale, 0, x, y, 1 ] }
        );
        const { document, skipped } = convert(rnote([
            // The curve under the title of RNote's own overview document, in its hand-drawn style.
            shape(
                { cubbez: {
                    start: [ 0, 0 ], cp1: [ 0, 100 ], cp2: [ 100, 100 ], end: [ 100, 0 ]
                } },
                { rough: { stroke_color: BLACK, stroke_width: 4, fill_color: CLEAR, seed: 1 } }
            ),
            shape({ quadbez: { start: [ 0, 0 ], cp: [ 50, 100 ], end: [ 100, 0 ] } }),
            // Radii of 20 by 10, scaled to twice that around (100, 50).
            shape({ ellipse: { radii: [ 20, 10 ], transform: transform(2, 100, 50) } }),
            shape({ arrow: { start: [ 0, 0 ], tip: [ 100, 0 ] } }),
            shape({ arrow: { start: [ 0, 0 ], tip: [ 0, 20 ] } }),
            shape({ polyline: { start: [ 0, 0 ], path: [ [ 10, 0 ], [ 10, 10 ] ] } }),
            shape({ polygon: { start: [ 0, 0 ], path: [ [ 10, 0 ], [ 10, 10 ] ] } }),
            // Shapes without the points they are drawn through.
            shape({ cubbez: { start: [ 0, 0 ], cp1: [ 0, 100 ], end: [ 100, 0 ] } }),
            shape({ polyline: { start: [ 0, 0 ], path: [] } }),
            shape({ arrow: { start: [ 0, 0 ], tip: [ 0, 0 ] } }),
            shape({ ellipse: { radii: [ 0, 10 ], transform: transform(1, 0, 0) } }),
            shape({ arrow: { start: [ 0, 0 ] } }),
            shape({ polygon: { start: [ 0, 0 ], path: "10,0" } }),
            shape({ ellipse: { radii: [ 20, 10 ], transform: { affine: [ 1, 0, 0, 0, 1, 0, "x", 0, 1 ] } } })
        ]));
        expect(skipped).toEqual({ shapestroke: 7 });
        expect(document.strokes.map(({ w, k }: { w: number, k: number }) => [ w, k ]))
            .toEqual(Array(7).fill([ 4, 0 ]));
        const [ cubic, quadratic, ellipse, arrow, shortArrow, polyline, polygon ] =
            document.strokes.map(({ p }: { p: number[] }) => positions(p));

        // A curve runs between its ends through the point halfway along it.
        expect([ cubic[0], cubic.at(-1) ]).toEqual([ [ 0, 0 ], [ 100, 0 ] ]);
        expect(cubic).toContainEqual([ 50, 75 ]);
        expect(cubic.length).toBeGreaterThan(20);
        expect([ quadratic[0], quadratic.at(-1) ]).toEqual([ [ 0, 0 ], [ 100, 0 ] ]);
        expect(quadratic).toContainEqual([ 50, 50 ]);

        // The ellipse closes on itself, and every point lies on it.
        expect(ellipse[0]).toEqual(ellipse.at(-1));
        expect(ellipse).toContainEqual([ 140, 50 ]);
        for (const [ x, y ] of ellipse) {
            expect(Math.hypot((x - 100) / 40, (y - 50) / 20)).toBeCloseTo(1, 1);
        }

        // An arrow runs along its shaft to the tip, out along one barb at 45°, and by way of the
        // tip again along the other. A barb is 32 long, or half the shaft when that is shorter.
        const ENDS = [ "0,0", "100,0", "77.4,22.6", "77.4,-22.6", "0,20", "7.1,12.9", "-7.1,12.9" ];
        const ends = (points: number[][]) => (
            points.filter((point) => ENDS.includes(point.join(",")))
        );
        expect(ends(arrow))
            .toEqual([ [ 0, 0 ], [ 100, 0 ], [ 77.4, 22.6 ], [ 100, 0 ], [ 77.4, -22.6 ] ]);
        expect(ends(shortArrow))
            .toEqual([ [ 0, 0 ], [ 0, 20 ], [ -7.1, 12.9 ], [ 0, 20 ], [ 7.1, 12.9 ] ]);

        // A polyline ends where it was last drawn, and a polygon goes back to its start.
        const corners = (points: number[][]) => (
            points.filter(([ x, y ]) => x % 10 === 0 && y % 10 === 0)
        );
        expect(corners(polyline)).toEqual([ [ 0, 0 ], [ 10, 0 ], [ 10, 10 ] ]);
        expect(corners(polygon)).toEqual([ [ 10, 0 ], [ 10, 10 ], [ 0, 0 ] ]);
        expect(polygon[0]).toEqual(polygon.at(-1));
    });

    it("keeps the text boxes and the images where they are, next to the ink", () => {
        const text = (content: string, x: number, y: number, color = BLACK, ranges: object[] = []) => ({
            textstroke: {
                text: content,
                transform: { affine: [ 1, 0, 0, 0, 1, 0, x, y, 1 ] },
                text_style: { color, ranged_text_attributes: ranges }
            }
        });
        const RED = { r: 1, g: 0, b: 0, a: 1 };
        // Two premultiplied pixels: opaque red, and green at half opacity.
        const pixels = btoa(String.fromCharCode(255, 0, 0, 255, 0, 64, 0, 128));
        const image = (affine: number[]) => ({
            bitmapimage: {
                image: { data: pixels, pixel_width: 2, pixel_height: 1, memory_format: "R8g8b8a8Premultiplied" },
                rectangle: { cuboid: { half_extents: [ 1, 0.5 ] }, transform: { affine } }
            }
        });
        const converted = convert(rnote([
            text("Second", 0, 200),
            // The ranges count UTF-8 bytes: "Café" is five of them.
            text("Café\nau lait", 0, 300, RED, [ { range: { start: 0, end: 5 }, attribute: { text_color: BLACK } } ]),
            // 2 by 1 pixels scaled by 100 around (150, 150).
            image([ 100, 0, 0, 0, 100, 0, 150, 150, 1 ]),
            text("Title & <more>", 40, 0),
            text("Title & <more>", 40, 0),
            text("Hi", 0, 0),
            text("  ", 0, 400),
            // A box with a width and a font size of 12, twice as wide and three times as tall.
            { textstroke: { text: "Wide", transform: { affine: [ 2, 0, 0, 0, 3, 0, 500, 500, 1 ] }, text_style: { max_width: 400, font_size: 12 } } },
            // Shown 100 by 400, which is not the shape of its pixels.
            image([ 50, 0, 0, 0, 400, 0, 0, 0, 1 ]),
            brush([ [ 0, 0, 1 ] ]),
            { shapestroke: { shape: { rect: { cuboid: { half_extents: [ 0, 0 ] }, transform: { affine: [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ] } } }, style: smooth() } }
        ]));

        expect(converted.skipped).toEqual({ textstroke: 1, shapestroke: 1 });
        expect(converted.document.strokes).toHaveLength(1);
        // The text starts where it did, inside the padding of the box, at the size it had. The box
        // is as wide as the longest line at RNote's font size of 32, or as RNote wrapped it.
        expect(converted.document.texts).toEqual([
            { id: "rnote1", x: -8, y: 196, w: 131.2, s: 32, html: "<p>Second</p>" },
            { id: "rnote2", x: -8, y: 296, w: 150.4, s: 32, html: "<p>Café<span style=\"color:#ff0000;--tn-color:#ff0000;\"><br>au lait</span></p>" },
            { id: "rnote3", x: 32, y: -4, w: 284.8, s: 32, html: "<p>Title &amp; &lt;more&gt;</p>" },
            { id: "rnote4", x: -8, y: -4, w: 80, s: 32, html: "<p>Hi</p>" },
            { id: "rnote5", x: 492, y: 496, w: 816, s: 24, html: "<p>Wide</p>" }
        ]);
        expect(converted.document.images).toEqual([
            { url: "api/attachments/a0/image/image.png", x: 50, y: 100, w: 200, h: 100 },
            { url: "api/attachments/a1/image/image.png", x: -50, y: -200, w: 100, h: 400 }
        ]);
        // An image that has no URL is left out.
        expect(readDocument(serializeRnote(converted, [ undefined, "api/attachments/b/image/b.png" ])).images)
            .toEqual([ { url: "api/attachments/b/image/b.png", x: -50, y: -200, w: 100, h: 400 } ]);
        expect(readDocument(serializeRnote(converted)).images).toEqual([]);
        // The images lie under the strokes, and the text boxes over them.
        expect(converted.document.objects.map(({ o, id }: Record<string, unknown>) => o ?? id))
            .toEqual([ "image", "image", "s1", "text", "text", "text", "text", "text" ]);

        // Each PNG holds the pixels as they are, with their alpha no longer premultiplied.
        for (const { data: png, extension } of converted.images) {
            expect(extension).toBe("png");
            expect([ ...png.slice(0, 8) ]).toEqual([ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ]);
            const view = new DataView(png.buffer, png.byteOffset);
            expect([ view.getUint32(16), view.getUint32(20) ]).toEqual([ 2, 1 ]);
            const idatLength = view.getUint32(33);
            expect(String.fromCharCode(...png.slice(37, 41))).toBe("IDAT");
            expect([ ...unzlibSync(png.slice(41, 41 + idatLength)) ]).toEqual([ 0, 255, 0, 0, 255, 0, 128, 0, 128 ]);
        }

        // A document of text alone is a handwriting note too.
        const typed = convert(rnote([ text("Typed", 0, 0) ]));
        expect(typed.document).toMatchObject({ layout: "infinite", strokes: [], texts: [ { html: "<p>Typed</p>" } ] });

        // The pixels of a screenshot, transparent, are millions of base64 characters.
        const side = 1024;
        const screenshot = convert(rnote([ { bitmapimage: {
            image: {
                data: `${"A".repeat(Math.floor(side * side * 4 / 3) * 4)}AA==`,
                pixel_width: side, pixel_height: side, memory_format: "R8g8b8a8Premultiplied"
            },
            rectangle: { cuboid: { half_extents: [ 1, 1 ] }, transform: { affine: [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ] } }
        } } ]));
        expect(screenshot.skipped).toEqual({});
        expect(screenshot.images).toHaveLength(1);
    });

    it("keeps the rotation of an image around its middle and of a text box around its start", () => {
        // A quarter turn clockwise on the screen, scaled by 2, as RNote stores it a column at a time.
        const turn = (x: number, y: number) => [ 0, 2, 0, -2, 0, 0, x, y, 1 ];
        const pixel = btoa(String.fromCharCode(255, 0, 0, 255));
        const { document } = convert(rnote([
            {
                bitmapimage: {
                    image: { data: pixel, pixel_width: 1, pixel_height: 1, memory_format: "R8g8b8a8Premultiplied" },
                    rectangle: { cuboid: { half_extents: [ 20, 10 ] }, transform: { affine: turn(100, 50) } }
                }
            },
            { textstroke: { text: "Up", transform: { affine: turn(300, 200) }, text_style: { font_size: 10 } } },
            { textstroke: { text: "Flat", transform: { affine: [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ] }, text_style: { font_size: 10 } } }
        ]));
        // Builds before rotated objects would draw them upright, so the note is version 3.
        expect(document.version).toBe(3);
        // The image keeps its middle and its size, 80 by 40, and lies turned.
        expect(document.images).toEqual([ { url: "api/attachments/a0/image/image.png", x: 60, y: 30, w: 80, h: 40, r: 90 } ]);
        // The text starts where it did: the corner of the box lies the padding before it, turned.
        const [ up, flat ] = document.texts;
        expect(up).toMatchObject({ x: 300 + 4, y: 200 - 8, s: 20, r: 90 });
        expect(flat).not.toHaveProperty("r");

        // RNote shears a box it stretches after turning it: the box follows the baseline, and the
        // font the height of a line across it. This matrix is from a document of RNote.
        const sheared = convert(rnote([ { textstroke: {
            text: "Sheared", transform: { affine: [ 1.466, 0.766, 0, -1.304, 0.861, 0, 255.132, 644.397, 1 ] },
            text_style: { font_size: 32 }
        } } ])).document.texts[0];
        expect(sheared.r).toBeCloseTo(27.59, 2);
        expect(sheared.s).toBeCloseTo(32 * (1.466 * 0.861 + 0.766 * 1.304) / Math.hypot(1.466, 0.766), 1);

        // A note without a rotated object stays at version 2.
        expect(convert(rnote([ brush([ [ 0, 0, 1 ] ]) ])).document.version).toBe(2);
    });

    it("keeps the italic, bold, underlined and struck-through text of a text box", () => {
        const text = (content: string, style: object) => convert(rnote([ { textstroke: {
            text: content, transform: { affine: [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ] }, text_style: style
        } } ])).document.texts[0].html;
        const ranged = (...ranges: [ number, number, object ][]) => ({
            ranged_text_attributes: ranges.map(([ start, end, attribute ]) => ({ range: { start, end }, attribute }))
        });

        // RNote saves a range that runs past the end of the text.
        expect(text("a quick fox", ranged([ 0, 47, { font_style: "italic" } ]))).toBe("<p><i>a quick fox</i></p>");
        expect(text("Rnote!", { font_style: "italic", font_weight: 700 })).toBe("<p><strong><i>Rnote!</i></strong></p>");
        // RNote's regular weight is 500, which is not bold.
        expect(text("plain", { font_style: "regular", font_weight: 500 })).toBe("<p>plain</p>");
        expect(text("one two three four", ranged(
            [ 0, 3, { font_weight: 700 } ],
            [ 4, 7, { underline: true } ],
            [ 8, 13, { strikethrough: true } ],
            [ 8, 18, { text_color: { r: 1, g: 0, b: 0, a: 1 } } ],
            // A later range overrides an earlier one.
            [ 0, 18, { font_style: "italic" } ],
            [ 14, 18, { font_style: "regular" } ]
        ))).toBe("<p><strong><i>one</i></strong><i> </i><u><i>two</i></u><i> </i>"
            + "<span style=\"color:#ff0000;--tn-color:#ff0000;\"><s><i>three</i></s><i> </i>four</span></p>");
        expect(text("a\nb", { font_style: "italic" })).toBe("<p><i>a<br>b</i></p>");
        // Ranges without their bounds or their attribute are left out.
        const bold = { font_weight: 700 };
        expect(text("plain", { ranged_text_attributes: [
            { attribute: bold },
            { range: { start: 0, end: 5 } },
            { range: { start: "0", end: 5 }, attribute: bold },
            { range: { start: 0, end: null }, attribute: bold }
        ] })).toBe("<p>plain</p>");
    });

    it("keeps a vector image, such as a page of a PDF, as an SVG where RNote shows it", () => {
        const PAGE = `<svg width="793" height="1122" viewBox="0 0 595 842" `
            + `xmlns="http://www.w3.org/2000/svg"><path d="M 0 0 L 595 842"/></svg>`;
        const vector = (svg: unknown, affine: unknown = [ 1, 0, 0, 0, 1, 0, 300, 400, 1 ]) => ({
            vectorimage: {
                svg_data: svg,
                intrinsic_size: [ 793, 1122 ],
                rectangle: { cuboid: { half_extents: [ 198.5, 280.75 ] }, transform: { affine } }
            }
        });
        const { images, document, skipped } = convert(rnote([
            brush([ [ 0, 0, 1 ] ]),
            vector(PAGE),
            // Twice the size, around (0, 0).
            vector(`<?xml version="1.0"?>\n${PAGE}`, [ 2, 0, 0, 0, 2, 0, 0, 0, 1 ]),
            vector(undefined),
            vector("<html></html>"),
            vector(PAGE, "not a matrix")
        ]));

        expect(skipped).toEqual({ vectorimage: 3 });
        expect(images.map(({ extension }) => extension)).toEqual([ "svg", "svg" ]);
        expect(strFromU8(images[0].data)).toBe(PAGE);
        // The page takes the rectangle RNote shows it in, whatever the size its SVG declares.
        expect(document.images).toEqual([
            { url: "api/attachments/a0/image/image.png", x: 101.5, y: 119.3, w: 397, h: 561.5 },
            { url: "api/attachments/a1/image/image.png", x: -397, y: -561.5, w: 794, h: 1123 }
        ]);
        // The pages lie under the ink.
        expect(document.objects.map(({ o, id }: Record<string, unknown>) => o ?? id))
            .toEqual([ "image", "image", "s1" ]);
    });

    it("draws what a component leaves out as RNote does, and skips one it cannot draw", () => {
        const path = (start: object, ...ends: object[]) => ({ start, segments: ends.map((end) => ({ lineto: { end } })) });
        // One transparent pixel.
        const pixel = { data: "AAAAAA==", pixel_width: 1, pixel_height: 1, memory_format: "R8g8b8a8Premultiplied" };
        const cuboid = { half_extents: [ 1, 1 ] };
        const { document, skipped } = convert(rnote([
            // No width, no pressure, an end without a position, and a color without its alpha.
            { brushstroke: {
                path: path({ pos: [ 0, 0 ] }, {}, { pos: [ 10, 0 ] }),
                style: { smooth: { stroke_color: { r: 0, g: 0, b: 0 } } }
            } },
            // A line in a style without a width or a color.
            { shapestroke: { shape: { line: { start: [ 0, 0 ], end: [ 0, 10 ] } }, style: { smooth: {} } } },
            // A range that sets nothing a text box holds.
            { textstroke: {
                text: "Serif", transform: { affine: [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ] },
                text_style: { ranged_text_attributes: [ { range: { start: 0, end: 5 }, attribute: { font_family: "serif" } } ] }
            } },
            // Without a style, without a point, without a style, and with an end that is not a number.
            { brushstroke: { path: path({ pos: [ 0, 0 ] }) } },
            { brushstroke: { path: path({}), style: smooth() } },
            { shapestroke: { shape: { line: { start: [ 0, 0 ], end: [ 0, 10 ] } } } },
            { shapestroke: { shape: { line: { start: [ 0, 0 ], end: [ "10", 0 ] } }, style: smooth() } },
            // Without a rectangle, with fewer pixels than it says, and shown at no width.
            { bitmapimage: { image: pixel } },
            { bitmapimage: { image: { ...pixel, pixel_width: 2 }, rectangle: { cuboid, transform: { affine: [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ] } } } },
            { bitmapimage: { image: pixel, rectangle: { cuboid, transform: { affine: [ 0, 0, 0, 0, 1, 0, 0, 0, 1 ] } } } }
        ]));

        expect(skipped).toEqual({ brushstroke: 2, shapestroke: 2, bitmapimage: 3 });
        expect(document.strokes).toEqual([
            { w: 2, k: 0, p: [ 0, 0, 128, 100, 0, 0 ] },
            { w: 2, k: 0, p: [ 0, 0, 128, 0, 50, 0, 0, 50, 0 ] }
        ]);
        expect(document.texts.map(({ html }: { html: string }) => html)).toEqual([ "<p>Serif</p>" ]);
    });

    it("returns nothing for a file that is not an RNote document or holds nothing it can convert", () => {
        expect(convertRnote(strToU8("not gzipped"))).toBeUndefined();
        expect(convertRnote(gzipSync(strToU8("not JSON")))).toBeUndefined();
        expect(convertRnote(gzipSync(strToU8(JSON.stringify({ version: "0.14.2", data: {} }))))).toBeUndefined();
        expect(convertRnote(rnote([ { textstroke: { text: " " } }, { vectorimage: {} }, null ]))).toBeUndefined();
    });
});
