import { CROPPED_IMAGE_VERSION, decodePoints, HANDWRITING_MIME, type SerializedStroke } from "@triliumnext/commons";
import { describe, expect, it, vi } from "vitest";

import type BAttachment from "../becca/entities/battachment.js";
import { getContext } from "./context.js";
import { convertCanvasToHandwriting, convertNoteToHandwriting } from "./handwriting_conversion.js";
import noteService from "./notes.js";
import { getSql } from "./sql/index.js";

function freedraw(props: Record<string, unknown> = {}) {
    return {
        type: "freedraw", x: 100, y: 50, angle: 0, opacity: 100, isDeleted: false,
        strokeColor: "#e03131", strokeWidth: 1, simulatePressure: true,
        points: [ [ 0, 0 ], [ 10, 0 ], [ 10, 20 ] ], pressures: [],
        ...props
    };
}

function scene(elements: unknown[], appState: Record<string, unknown> = {}) {
    return JSON.stringify({ type: "excalidraw", version: 2, elements, appState, files: {} });
}

/** Returns the saved document of the conversion, its strokes and how many elements were left out. */
function convert(elements: unknown[], appState?: Record<string, unknown>) {
    const { content, skippedElements } = convertCanvasToHandwriting(scene(elements, appState));
    const document = JSON.parse(content) as { paper: string, layout: string, objects: SerializedStroke[] };
    return { document, strokes: document.objects, skippedElements };
}

describe("convertCanvasToHandwriting", () => {
    it("turns the freehand strokes into ink, in drawing order, and counts the rest", () => {
        const { document, strokes, skippedElements } = convert([
            freedraw(),
            { type: "rectangle", x: 0, y: 0, width: 10, height: 10, isDeleted: false },
            freedraw({ isDeleted: true }),
            { type: "text", x: 0, y: 0, text: "Hi", isDeleted: true },
            freedraw({ x: 0, y: 0, strokeColor: "#1971c2" }),
            freedraw({ strokeColor: "transparent" }),
            freedraw({ opacity: 0 }),
            freedraw({ points: [] }),
            freedraw({ points: [ [ 0, "x" ] ] })
        ]);

        expect(document.layout).toBe("infinite");
        expect(document.paper).toBe("blank");
        expect(strokes.map(({ id, c }) => [ id, c ])).toEqual([ [ "s1", "#e03131" ], [ "s2", "#1971c2" ] ]);
        // The rectangle and the four strokes that cannot be seen or read; deleted elements do not count.
        expect(skippedElements).toBe(5);

        const points = decodePoints(strokes[0].p);
        expect(points?.filter((_, index) => index % 3 !== 2)).toEqual([ 100, 50, 110, 50, 110, 70 ]);
        expect(convert([], { gridModeEnabled: true }).document.paper).toBe("grid");
    });

    it("keeps the width of a stroke under either kind of pressure", () => {
        const { strokes } = convert([
            freedraw({ strokeWidth: 2 }),
            freedraw({ strokeWidth: 2, simulatePressure: false, pressures: [ 0, 0.5, 1 ] }),
            freedraw({ strokeWidth: 400 })
        ]);
        const [ simulated, pressed, widest ] = strokes;

        // Excalidraw draws a stroke of width 2 with a size of 8.5, at a radius of sin(45°) of it
        // under the pressure of 0.5 that a simulation hovers around.
        expect(simulated.s).toBe(1);
        expect(simulated.w).toBeCloseTo(8.5 * Math.SQRT2, 2);
        expect(widest.w).toBe(60);

        expect(pressed.s).toBeUndefined();
        expect(pressed.k).toBe(60);
        const pressures = decodePoints(pressed.p)?.filter((_, index) => index % 3 === 2) ?? [];
        expect(pressures).toHaveLength(3);
        // The radius of the handwriting stroke at each point matches Excalidraw's eased radius.
        for (const [ index, pressure ] of [ 0, 0.5, 1 ].entries()) {
            const expected = 8.5 * Math.sin((0.5 - 0.6 * (0.5 - pressure)) * Math.PI / 2);
            expect(pressed.w * (0.5 - 0.6 * (0.5 - pressures[index]))).toBeCloseTo(expected, 1);
        }
    });

    it("maps black to the text color, translucent ink to the highlighter and applies the rotation", () => {
        const { strokes } = convert([
            freedraw({ strokeColor: "#1e1e1e" }),
            freedraw({ opacity: 40 }),
            freedraw({ x: 0, y: 0, angle: Math.PI / 2, points: [ [ 0, 0 ], [ 10, 0 ] ] })
        ]);

        expect(strokes[0].c).toBeUndefined();
        expect(strokes[0].t).toBeUndefined();
        expect(strokes[1].t).toBe("h");
        expect(strokes[1].c).toBe("#e03131");
        // A quarter turn about the middle of the stroke, (5, 0).
        const rotated = decodePoints(strokes[2].p)?.filter((_, index) => index % 3 !== 2);
        expect(rotated).toEqual([ 5, -5, 5, 5 ]);
    });

    it("turns text into text boxes with its color, its size and its lines", () => {
        const text = (props: Record<string, unknown>) => ({
            type: "text", x: 100, y: 200, width: 60, height: 50, angle: 0, opacity: 100, isDeleted: false,
            strokeColor: "#2f9e44", fontSize: 20, textAlign: "left", autoResize: true,
            text: "a <b>\nsecond", originalText: "a <b>\nsecond",
            ...props
        });
        const { content, skippedElements } = convertCanvasToHandwriting(scene([
            text({}),
            text({ strokeColor: "#1e1e1e", text: "Hi", originalText: "Hi", width: 300, textAlign: "center" }),
            text({ autoResize: false, width: 400, text: "wrapped\nby width", originalText: "wrapped by width" }),
            text({ text: "  ", originalText: "  " }),
            freedraw()
        ]));
        const objects = JSON.parse(content).objects as Record<string, unknown>[];

        // The strokes come before the text boxes, and the blank text is left out.
        expect(objects.map(({ o, id }) => [ o, id ])).toEqual([
            [ undefined, "s1" ], [ "text", "t1" ], [ "text", "t2" ], [ "text", "t3" ]
        ]);
        expect(skippedElements).toBe(1);

        const [ , colored, black, wrapped ] = objects;
        // The box starts its padding before the text, and is as wide as the estimate of its longest line.
        expect(colored).toMatchObject({
            x: 92, y: 196, s: 20, w: 88,
            html: `<p><span style="color:#2f9e44;--tn-color:#2f9e44;">a &lt;b&gt;<br>second</span></p>`
        });
        // Black text takes the color of the theme, and a box wider than its text keeps its alignment.
        expect(black).toMatchObject({ x: 92, w: 316, html: `<p style="text-align:center;">Hi</p>` });
        // Text wrapped by the width of its element is wrapped again by the box.
        expect(wrapped).toMatchObject({ w: 416 });
        expect(wrapped.html).toContain("wrapped by width");
    });

    it("keeps the images that have an attachment, cropped as on the canvas and upright", () => {
        const image = (props: Record<string, unknown>) => ({
            type: "image", x: 10, y: 20, width: 100, height: 50, angle: 1, opacity: 100, isDeleted: false,
            fileId: "abc", crop: null,
            ...props
        });
        const urls = new Map([ [ "abc", "api/attachments/att1/image/abc" ] ]);
        const { content, skippedElements } = convertCanvasToHandwriting(scene([
            freedraw(),
            image({}),
            // The element shows the right half of a picture 400 by 100, at half its size.
            image({ crop: { x: 200, y: 0, width: 200, height: 100, naturalWidth: 400, naturalHeight: 100 } }),
            image({ fileId: "missing" })
        ]), urls);
        const objects = JSON.parse(content).objects as Record<string, unknown>[];

        expect(skippedElements).toBe(1);
        expect(objects.map(({ o, id }) => [ o, id ])).toEqual([
            [ "image", "i1" ], [ "image", "i2" ], [ undefined, "s1" ]
        ]);
        expect(objects[0]).toMatchObject({ url: "api/attachments/att1/image/abc", x: 10, y: 20, w: 100, h: 50 });
        expect(objects[0]).not.toHaveProperty("c");
        expect(objects[1]).toMatchObject({ x: 10, y: 20, w: 100, h: 50, c: [ 0.5, 0, 0.5, 1 ] });
        expect(JSON.parse(content).version).toBe(CROPPED_IMAGE_VERSION);
    });

    it("falls back on missing styles and leaves out the elements it cannot read", () => {
        const image = (props: Record<string, unknown>) => ({
            type: "image", x: 10, y: 20, width: 100, height: 50, opacity: 100, isDeleted: false, fileId: "abc", ...props
        });
        const text = (props: Record<string, unknown>) => ({
            type: "text", x: 100, y: 200, width: 1, strokeColor: "#1e1e1e", fontSize: 20, text: "Hi", ...props
        });
        const urls = new Map([ [ "abc", "api/attachments/att1/image/abc" ] ]);
        const { content, skippedElements } = convertCanvasToHandwriting(scene([
            freedraw({ pressures: undefined, opacity: undefined }),
            freedraw({ opacity: 40, simulatePressure: false, pressures: [ 0.2, 0.8, 0.5 ] }),
            freedraw({ opacity: 40 }),
            freedraw({ points: [ 5 ] }),
            image({ crop: { x: 0, y: 0, width: 0, height: 0, naturalWidth: 400, naturalHeight: 100 } }),
            image({ fileId: 1 }),
            image({ opacity: 0 }),
            image({ x: "10" }),
            image({ width: 0 }),
            text({ fontSize: 0, textAlign: "right" }),
            text({ x: null })
        ]), urls);
        const [ uncropped, plain, pressed, simulated, right ] = JSON.parse(content).objects as Record<string, unknown>[];

        // The stroke that cannot be read, four images and a text.
        expect(skippedElements).toBe(6);
        expect(uncropped).toMatchObject({ o: "image", x: 10, y: 20, w: 100, h: 50 });
        // A stroke without an opacity is opaque, and one without pressures has an even pressure.
        expect(plain).toMatchObject({ id: "s1", s: 1 });
        expect(plain.t).toBeUndefined();
        // A highlighter drawn with pressure is as wide as the stroke at its hardest press.
        expect([ pressed.t, simulated.t ]).toEqual([ "h", "h" ]);
        expect(pressed.w).toBeGreaterThan(simulated.w as number);
        // A text without a font size takes that of the text tool, and right-aligned text widens to its left.
        expect(right).toMatchObject({ o: "text", s: 20, html: `<p style="text-align:right;">Hi</p>` });
        expect(right.x).toBeLessThan(92);
    });

    describe("shapes", () => {
        const rectangle = {
            type: "rectangle", x: 100, y: 200, width: 50, height: 30, angle: 0, strokeWidth: 2, isDeleted: false
        };
        const arrow = {
            type: "arrow", x: 300, y: 400, width: 40, height: 20, angle: 0, strokeWidth: 4, isDeleted: false,
            points: [ [ 0, 0 ], [ 40, -20 ] ]
        };
        const elements = [ rectangle, freedraw({ x: 0, y: 0 }), { ...rectangle, isDeleted: true }, arrow ];
        // The picture lays the scene out from its top left corner, (0, 0), behind a padding of 5.
        const group = (x: number, y: number, body: string) =>
            `<g stroke-linecap="round" transform="translate(${x} ${y}) rotate(0 1 1)">${body}</g>`;
        const nodes = [
            group(105, 205, `<path d="M0 0" stroke="#e03131"></path>`),
            `<mask></mask><g transform="translate(5 5) rotate(0 0 0)" stroke="none"><path d="M1 1"/></g>`,
            `<mask id="m"></mask><g stroke-linecap="round" mask="url(#m)">${group(305, 405, `<path d="M2 2"></path>`)}</g>`
        ];
        const picture = (body = nodes.join("")) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500" `
            + `class="trilium-drawing-picture"><style>svg > g { filter: invert(1); }</style><defs><style>@font-face {}`
            + `</style><symbol id="image-a"><image href="data:x"/></symbol></defs>${body}</svg>`;

        function convertShapes(body?: string, scene: unknown[] = elements) {
            const saved: string[] = [];
            const { content, skippedElements } = convertCanvasToHandwriting(JSON.stringify({ elements: scene }), new Map(), {
                picture: picture(body),
                save: (svg) => `api/attachments/shape${saved.push(svg)}/image/shape.svg`
            });
            const images = (JSON.parse(content).objects as Record<string, unknown>[]).filter(({ o }) => o === "image");
            return { saved, images, skippedElements };
        }

        it("cuts each shape out of the picture of the canvas, as an image of its own", () => {
            const { saved, images, skippedElements } = convertShapes();

            expect(skippedElements).toBe(0);
            // A margin of 24 and twice the stroke width lies around each shape.
            expect(images).toEqual([
                { o: "image", id: "i1", url: "api/attachments/shape1/image/shape.svg", x: 72, y: 172, w: 106, h: 86 },
                { o: "image", id: "i2", url: "api/attachments/shape2/image/shape.svg", x: 268, y: 348, w: 104, h: 84 }
            ]);
            expect(saved[0]).toBe(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="77 177 106 86" width="106" height="86">`
                + `${nodes[0]}</svg>`);
            // The mask of an arrow comes along, and the styles and the definitions of the picture do not.
            expect(saved[1]).toBe(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="273 353 104 84" width="104" height="84">`
                + `${nodes[2]}</svg>`);
        });

        it("covers a rotated shape, and leaves the shapes out of a picture of another scene", () => {
            const turned = { ...rectangle, angle: Math.PI / 2 };
            const { images } = convertShapes(nodes[0], [ turned ]);
            // The box of 50 by 30 turns about its middle, (125, 215), into one of 30 by 50.
            expect(images).toMatchObject([ { x: 82, y: 162, w: 86, h: 106 } ]);

            // A node too few, shapes that moved since, markup that does not open or close, and a
            // node that is not moved.
            for (const body of [
                nodes.slice(0, 2).join(""),
                [ group(105, 260, ""), nodes[1], nodes[2] ].join(""),
                [ nodes[0], nodes[1], group(305, 460, "") ].join(""),
                [ nodes[0], nodes[1], group(360, 405, "") ].join(""),
                `${nodes.join("")}<g>`,
                `</g>${nodes.join("")}`,
                [ nodes[0], `<g><path d="M1 1"/></g>`, nodes[2] ].join("")
            ]) {
                const stale = convertShapes(body);
                expect(stale.images).toEqual([]);
                expect(stale.saved).toEqual([]);
                expect(stale.skippedElements).toBe(2);
            }
            // An element without a place, among nodes that match the others.
            expect(convertShapes(nodes.slice(0, 2).join(""), [ rectangle, { type: "text" } ]).images).toEqual([]);
        });

        it("leaves out the shapes it cannot measure, and keeps one without a stroke width", () => {
            const shapes = [
                { ...rectangle, strokeWidth: undefined },
                { type: "rectangle", x: 0, y: 0, height: 10, isDeleted: false },
                { type: "line", x: 0, y: 0, points: "x", isDeleted: false }
            ];
            const body = [ group(105, 205, ""), group(5, 5, ""), group(5, 5, "") ].join("");
            const { images, skippedElements } = convertShapes(body, shapes);
            expect(images).toMatchObject([ { x: 76, y: 176, w: 98, h: 78 } ]);
            expect(skippedElements).toBe(2);
        });
    });

    it("reads an empty canvas and rejects content that is not a scene", () => {
        expect(convert([]).strokes).toEqual([]);
        expect(JSON.parse(convertCanvasToHandwriting("").content).objects).toEqual([]);
        expect(() => convertCanvasToHandwriting("{not json")).toThrow("not a canvas scene");
        expect(() => convertCanvasToHandwriting("[]")).toThrow("not a canvas scene");
    });
});

describe("convertNoteToHandwriting (real DB)", () => {
    function createNote(type: "canvas" | "text", content: string) {
        return getContext().init(() => noteService.createNewNote({
            parentNoteId: "root", title: `to-handwriting-${type}`, content, type
        }).note);
    }

    it("converts a canvas note in place and saves a revision of the canvas", () => {
        const note = createNote("canvas", scene([ freedraw(), { type: "ellipse", isDeleted: false } ]));
        const revisionsBefore = note.getRevisions().length;

        const response = getContext().init(() => convertNoteToHandwriting(note));

        expect(response).toEqual({ skippedElements: 1 });
        expect(note.type).toBe("code");
        expect(note.mime).toBe(HANDWRITING_MIME);
        expect(note.isHandwriting()).toBe(true);
        expect(JSON.parse(note.getContent() as string).objects).toHaveLength(1);

        const revisions = note.getRevisions();
        expect(revisions).toHaveLength(revisionsBefore + 1);
        expect(revisions.at(-1)?.type).toBe("canvas");
        expect(revisions.at(-1)?.source).toBe("manual");
        expect(revisions.at(-1)?.description).toBeTruthy();
    });

    it("refers to the image attachments of the canvas, which the note keeps", () => {
        const image = { type: "image", x: 0, y: 0, width: 10, height: 10, fileId: "file1", isDeleted: false };
        const note = createNote("canvas", scene([ image ]));
        const { attachmentId } = getContext().init(() => note.saveAttachment({
            role: "image", mime: "image/png", title: "file1", content: new Uint8Array([ 1 ])
        }));
        getContext().init(() => {
            note.saveAttachment({ role: "image", mime: "image/svg+xml", title: "canvas-export.svg", content: "<svg/>" });
            note.saveAttachment({ role: "image", mime: "image/png", title: "erased", content: new Uint8Array([ 2 ]) });
            note.saveAttachment({ role: "canvasLibraryItem", mime: "application/json", title: "item", content: "{}" });
            note.saveAttachment({ role: "file", mime: "text/plain", title: "notes.txt", content: "mine" });
        });

        expect(getContext().init(() => convertNoteToHandwriting(note))).toEqual({ skippedElements: 0 });

        const [ saved ] = JSON.parse(note.getContent() as string).objects;
        expect(saved).toMatchObject({ o: "image", url: `api/attachments/${attachmentId}/image/file1` });
        // What only the canvas used is deleted: its picture, its library and the images it no longer shows.
        const kept = note.getAttachments();
        expect(kept.map(({ title }) => title).sort()).toEqual([ "file1", "notes.txt" ]);
        expect(kept.find(({ title }) => title === "file1")?.utcDateScheduledForErasureSince).toBeFalsy();
        // The revision saved before the conversion holds them all.
        const revision = note.getRevisions().at(-1);
        expect(revision?.getAttachments().map(({ title }) => title).sort())
            .toEqual([ "canvas-export.svg", "erased", "file1", "item", "notes.txt" ]);
    });

    it("saves the images that an older canvas keeps in its scene as attachments", () => {
        const image = (fileId: string) => ({ type: "image", x: 0, y: 0, width: 10, height: 10, fileId, isDeleted: false });
        const file = (dataURL: string) => ({ mimeType: "image/png", dataURL });
        const note = createNote("canvas", JSON.stringify({
            elements: [
                null, image("inline"), image("broken"), image("remote"), image("numeric"), image("empty"),
                { ...image("deleted"), isDeleted: true }
            ],
            files: {
                inline: file("data:image/png;base64,AQID"),
                broken: file("data:image/png;base64,not base64"),
                remote: file("https://example.com/a.png"),
                numeric: { mimeType: "image/png", dataURL: 5 },
                deleted: file("data:image/png;base64,AQID"),
                unused: file("data:image/png;base64,AQID")
            }
        }));

        expect(getContext().init(() => convertNoteToHandwriting(note))).toEqual({ skippedElements: 4 });

        const [ attachment ] = note.getAttachments();
        expect(note.getAttachments()).toHaveLength(1);
        expect(attachment).toMatchObject({ role: "image", mime: "image/png", title: "inline" });
        expect([ ...(attachment.getContent() as Uint8Array) ]).toEqual([ 1, 2, 3 ]);
        expect(JSON.parse(note.getContent() as string).objects).toMatchObject([
            { o: "image", url: `api/attachments/${attachment.attachmentId}/image/inline` }
        ]);
        // The revision of the canvas has the image in its scene, and no attachment for it.
        expect(note.getRevisions().at(-1)?.getAttachments()).toEqual([]);

        // A scene without files, and an image whose attachment was not saved.
        const withoutFiles = createNote("canvas", JSON.stringify({ elements: [ image("inline") ] }));
        expect(getContext().init(() => convertNoteToHandwriting(withoutFiles))).toEqual({ skippedElements: 1 });
        const unsaved = createNote("canvas", JSON.stringify({
            elements: [ image("inline") ], files: { inline: file("data:image/png;base64,AQID") }
        }));
        vi.spyOn(unsaved, "saveAttachment").mockReturnValueOnce({ attachmentId: undefined } as unknown as BAttachment);
        expect(getContext().init(() => convertNoteToHandwriting(unsaved))).toEqual({ skippedElements: 1 });
    });

    it("saves the shapes of an up-to-date picture as images, and none of an older one", () => {
        const rectangle = { type: "rectangle", x: 0, y: 0, width: 10, height: 10, strokeWidth: 1, isDeleted: false };
        const svg = `<svg xmlns="http://www.w3.org/2000/svg"><defs></defs><g transform="translate(5 5)"><path d="M0 0"/></g></svg>`;
        function convertWithPicture(isOutdated: boolean, content: string | Uint8Array = svg) {
            const note = createNote("canvas", scene([ rectangle ]));
            const mime = typeof content === "string" ? "image/svg+xml" : "image/png";
            const picture = getContext().init(() => note.saveAttachment({
                role: "image", mime, title: "canvas-export.svg", content
            }));
            if (isOutdated) {
                getSql().execute("UPDATE attachments SET utcDateModified = ? WHERE attachmentId = ?",
                    [ "2000-01-01 00:00:00.000Z", picture.attachmentId ]);
            }
            const response = getContext().init(() => convertNoteToHandwriting(note));
            return { note, response };
        }

        const { note, response } = convertWithPicture(false);
        expect(response).toEqual({ skippedElements: 0 });
        const [ shape ] = note.getAttachments();
        expect(note.getAttachments()).toHaveLength(1);
        expect(shape).toMatchObject({ role: "image", mime: "image/svg+xml", title: "shape1.svg" });
        expect(shape.getContent()).toContain(`<g transform="translate(5 5)">`);
        expect(JSON.parse(note.getContent() as string).objects).toMatchObject([
            { o: "image", url: `api/attachments/${shape.attachmentId}/image/shape1.svg` }
        ]);
        // The revision of the canvas holds its picture, and not the shape cut out of it.
        expect(note.getRevisions().at(-1)?.getAttachments().map(({ title }) => title)).toEqual([ "canvas-export.svg" ]);

        const outdated = convertWithPicture(true);
        expect(outdated.response).toEqual({ skippedElements: 1 });
        expect(outdated.note.getAttachments()).toEqual([]);
        expect(convertWithPicture(false, new Uint8Array([ 1 ])).response).toEqual({ skippedElements: 1 });
    });

    it("rejects a note of another type and unavailable content", () => {
        expect(() => convertNoteToHandwriting(createNote("text", "<p>Hi</p>"))).toThrow("not a canvas note");

        const unavailable = createNote("canvas", scene([]));
        vi.spyOn(unavailable, "isContentAvailable").mockReturnValue(false);
        expect(() => convertNoteToHandwriting(unavailable)).toThrow("not available");

        const binary = createNote("canvas", scene([]));
        vi.spyOn(binary, "getContent").mockReturnValue(new Uint8Array([ 1 ]));
        expect(() => convertNoteToHandwriting(binary)).toThrow("textual content");
    });
});
