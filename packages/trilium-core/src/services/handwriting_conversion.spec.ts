import { decodePoints, HANDWRITING_MIME, type SerializedStroke } from "@triliumnext/commons";
import { describe, expect, it, vi } from "vitest";

import { getContext } from "./context.js";
import { convertCanvasToHandwriting, convertNoteToHandwriting } from "./handwriting_conversion.js";
import noteService from "./notes.js";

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

    it("keeps the images that have an attachment, uncropped and upright", () => {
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
        expect(objects[1]).toMatchObject({ x: -90, y: 20, w: 200, h: 50 });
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

    it("rejects a note of another type and unavailable content", () => {
        expect(() => convertNoteToHandwriting(createNote("text", "<p>Hi</p>"))).toThrow("not a canvas note");

        const unavailable = createNote("canvas", scene([]));
        vi.spyOn(unavailable, "isContentAvailable").mockReturnValue(false);
        expect(() => convertNoteToHandwriting(unavailable)).toThrow("not available");
    });
});
