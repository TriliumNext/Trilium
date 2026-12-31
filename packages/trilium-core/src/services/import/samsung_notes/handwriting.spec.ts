import { HANDWRITING_MIME } from "@triliumnext/commons";
import fs from "fs";
import { default as path, dirname } from "path";
import { fileURLToPath } from "url";
import { beforeAll, describe, expect, it } from "vitest";

import becca from "../../../becca/becca.js";
import { getContext } from "../../context.js";
import sql_init from "../../sql_init.js";
import TaskContext from "../../task_context.js";
import { decodeUtf8 } from "../../utils/binary.js";
import importFile from "../dispatch.js";
import { type EmbeddedObject, type RichText, SpanType } from "./format.js";
import { convertHandwriting, isHandwritingNote, sliceParagraphs } from "./handwriting.js";

const samplesDir = path.join(dirname(fileURLToPath(import.meta.url)), "..", "samples");

interface SavedObject {
    o?: string;
    t?: string;
    c?: string;
    w?: number;
    k?: number;
    p?: number[];
    x?: number;
    y?: number;
    html?: string;
}

describe("Samsung Notes handwriting import", () => {
    beforeAll(async () => {
        sql_init.initializeDb();
        await sql_init.dbReady;
    });

    it("imports a note with drawings as a handwriting note, with its text where Samsung Notes lays it out", async () => {
        const buffer = new Uint8Array(fs.readFileSync(path.join(samplesDir, "Samsung Notes handwriting.sdocx")));
        const taskContext = TaskContext.getInstance("samsung-notes-handwriting", "importNotes", {});
        const note = await getContext().init(() => importFile(taskContext, {
            originalname: "Handwriting test_261203_230834.sdocx", mimetype: "application/octet-stream", buffer
        }, becca.getNoteOrThrow("root"), {
            safeImport: true, shrinkImages: false, textImportedAsText: true, codeImportedAsCode: true,
            spreadsheetImportedAsSpreadsheet: true, drawingImportedAsHandwriting: true, explodeArchives: true,
            replaceUnderscoresWithSpaces: true
        }));
        if (!note || Array.isArray(note)) {
            throw new Error("the import created no note");
        }

        expect([ note.title, note.type, note.mime ]).toEqual([ "Handwriting test", "code", HANDWRITING_MIME ]);
        const document = JSON.parse(decodeUtf8(note.getContent())) as {
            layout: string; paper: string; objects: SavedObject[];
        };
        expect(document.layout).toBe("infinite");
        // The note is written on Samsung Notes' narrow dots.
        expect(document.paper).toBe("dots");
        expect(note.hasLabel("alwaysLight")).toBe(false);

        // Six strokes; the shape is not imported yet. The translucent marker becomes the highlighter.
        const strokes = document.objects.filter((object) => !object.o);
        expect(strokes.map(({ t, c }) => [ t, c ])).toEqual([
            [ undefined, "#1447ff" ], [ undefined, "#3396ff" ], [ "h", "#ffcb30" ], [ "h", "#ffcb30" ],
            [ undefined, "#3396ff" ], [ undefined, "#3396ff" ]
        ]);
        // A world unit is 1/360 of the 1968-unit page: the first stroke starts within its stored
        // bounds (197-1447 × 256-1047 page units), which a saved stroke rounds to a tenth.
        const [ x, y ] = strokes[0].p ?? [];
        expect(x / 10).toBeGreaterThanOrEqual(197 / 5.4667 - 0.2);
        expect(x / 10).toBeLessThanOrEqual(1447 / 5.4667 + 0.2);
        expect(y / 10).toBeGreaterThanOrEqual(256 / 5.4667 - 0.2);
        expect(y / 10).toBeLessThanOrEqual(1047 / 5.4667 + 0.2);

        // The body's paragraphs, then the page's text boxes. "And here" is on the body's fifth line:
        // 10 down for the margin, four lines of 20.25 (15 × 1.35), less the box's padding of 4.
        const texts = document.objects.filter((object) => object.o === "text");
        expect(texts.map(({ html }) => html)).toEqual([
            "<p>Text goes here</p>", "<p>And here</p>", "<p>And here</p>", "<p>And also here</p>",
            "<p>Text box here</p>", "<p>And another text</p>"
        ]);
        expect(texts[1].x).toBe(8);
        expect(texts[1].y).toBeCloseTo(10 + 4 * 20.25 - 4, 0);
        // The text box keeps its stored bounds: 718 × 1133 page units.
        expect([ texts[4].x, texts[4].y ]).toEqual([ 131.3, 207.2 ]);
    });

    it("keeps a turned text box and a turned image placed on the page, and the stroke turned already", async () => {
        const buffer = new Uint8Array(fs.readFileSync(path.join(samplesDir, "Samsung Notes rotation.sdocx")));
        const taskContext = TaskContext.getInstance("samsung-notes-rotation", "importNotes", {});
        const note = await getContext().init(() => importFile(taskContext, {
            originalname: "Rotation test_261204_224923.sdocx", mimetype: "application/octet-stream", buffer
        }, becca.getNoteOrThrow("root"), {
            safeImport: true, shrinkImages: false, textImportedAsText: true, codeImportedAsCode: true,
            spreadsheetImportedAsSpreadsheet: true, drawingImportedAsHandwriting: true, explodeArchives: true,
            replaceUnderscoresWithSpaces: true
        }));
        if (!note || Array.isArray(note)) {
            throw new Error("the import created no note");
        }

        const document = JSON.parse(decodeUtf8(note.getContent())) as { version: number; objects: (SavedObject & { r?: number; h?: number })[] };
        expect(document.version).toBe(3);
        // A world unit is 1/360 of the 1968-unit page. The photo, 861 × 1148 page units at
        // (326, 860), is turned 32° counterclockwise around its middle.
        const [ image, ...otherImages ] = document.objects.filter(({ o }) => o === "image");
        expect(otherImages).toEqual([]);
        expect(image.r).toBe(-32);
        expect([ image.x, image.y, image.w, image.h ].map((value) => Math.round(value ?? 0))).toEqual([ 60, 157, 158, 210 ]);
        // The text box, 896 × 266 page units, is turned 56° around its middle: its top left corner
        // moves to (134.9, 32.3), and the photo is no longer in the text of the body.
        const texts = document.objects.filter(({ o }) => o === "text");
        expect(texts).toHaveLength(1);
        expect(texts[0]).toMatchObject({ r: 56 });
        expect(texts[0].html).toContain("Rotated text");
        expect([ texts[0].x, texts[0].y, texts[0].w ].map((value) => Math.round((value ?? 0) * 10) / 10)).toEqual([ 134.9, 32.3, 163.9 ]);
        expect(document.objects.filter(({ o }) => !o)).toHaveLength(1);
    });

    it("lays a note written on PDF files out as their pages, with the writing on the page it was on", async () => {
        const buffer = new Uint8Array(fs.readFileSync(path.join(samplesDir, "Samsung Notes PDF.sdocx")));
        const taskContext = TaskContext.getInstance("samsung-notes-pdf", "importNotes", {});
        const note = await getContext().init(() => importFile(taskContext, {
            originalname: "Trilium Demo_261204_181831.sdocx", mimetype: "application/octet-stream", buffer
        }, becca.getNoteOrThrow("root"), {
            safeImport: true, shrinkImages: false, textImportedAsText: true, codeImportedAsCode: true,
            spreadsheetImportedAsSpreadsheet: true, drawingImportedAsHandwriting: true, explodeArchives: true,
            replaceUnderscoresWithSpaces: true
        }));
        if (!note || Array.isArray(note)) {
            throw new Error("the import created no note");
        }

        expect([ note.type, note.mime ]).toEqual([ "code", HANDWRITING_MIME ]);
        const pdfs = note.getAttachments();
        expect(pdfs.map(({ title, mime }) => [ title, mime ])).toEqual([
            [ "Trilium Demo.pdf", "application/pdf" ], [ "Trilium Demo 2.pdf", "application/pdf" ]
        ]);

        // Two PDFs of two A4 pages each, stacked on one Samsung page 1968 wide: each page a sheet
        // 794 wide, A4 in world units, 24 apart.
        const document = JSON.parse(decodeUtf8(note.getContent())) as {
            layout: string; pdfs: string[]; sheets: number[][]; objects: SavedObject[];
        };
        expect(document.layout).toBe("pages");
        // Samsung Notes shows a PDF light in a dark theme too.
        expect(note.hasLabel("alwaysLight")).toBe(true);
        expect(document).not.toHaveProperty("lightPaper");
        expect(document.pdfs).toEqual(pdfs.map(({ attachmentId }) => `api/attachments/${attachmentId}/open`));
        expect(document.sheets).toEqual([ [ 794, 1121.6, 0, 0 ], [ 794, 1121.6, 0, 1 ], [ 794, 1121.6, 1, 0 ], [ 794, 1121.6, 1, 1 ] ]);

        // The stroke (252-916 page units down) and the body's text are on the first page, the text
        // box (3692 down) on the second.
        const [ , strokeY ] = document.objects.find((object) => !object.o)?.p ?? [];
        expect(strokeY / 10).toBeGreaterThanOrEqual(252 * 794 / 1968);
        expect(strokeY / 10).toBeLessThanOrEqual(916 * 794 / 1968);
        const texts = document.objects.filter((object) => object.o === "text");
        expect(texts.map(({ html }) => html)).toEqual([ "<p>Some text here</p>", "<p>Bar</p>" ]);
        expect(texts[0].y).toBeLessThan(1121.6);
        expect(texts[1].y).toBeCloseTo(1121.6 + 24 + (3692 - 2780) * 794 / 1968, 0);
    });

    it("keeps the tables and images of the body in its text boxes", async () => {
        const buffer = new Uint8Array(fs.readFileSync(path.join(samplesDir, "Samsung Notes handwriting table.sdocx")));
        const taskContext = TaskContext.getInstance("samsung-notes-handwriting-table", "importNotes", {});
        const note = await getContext().init(() => importFile(taskContext, {
            originalname: "Formatting test_261204_192149.sdocx", mimetype: "application/octet-stream", buffer
        }, becca.getNoteOrThrow("root"), {
            safeImport: true, shrinkImages: false, textImportedAsText: true, codeImportedAsCode: true,
            spreadsheetImportedAsSpreadsheet: true, drawingImportedAsHandwriting: true, explodeArchives: true,
            replaceUnderscoresWithSpaces: true
        }));
        if (!note || Array.isArray(note)) {
            throw new Error("the import created no note");
        }

        expect(note.mime).toBe(HANDWRITING_MIME);
        const html = (JSON.parse(decodeUtf8(note.getContent())) as { objects: SavedObject[] }).objects
            .flatMap(({ html }) => html ?? []).join("");
        expect(html).toContain(`<figure class="table"><table><tbody><tr><td><p>1</p></td><td><p>2</p></td></tr>`
            + `<tr><td><p>3</p></td><td><p>4</p></td></tr></tbody></table></figure>`);
        const [ image ] = note.getAttachments();
        expect(image?.role).toBe("image");
        expect(html).toContain(`<img src="api/attachments/${image?.attachmentId}/image/`);
    });

    it("adds a sheet without a PDF for the part of a page that none covers", () => {
        const note = { title: "", body: { text: "", spans: [], paragraphs: [] }, pageWidth: 1000, createdUsec: 0n, modifiedUsec: 0n };
        const page = {
            width: 1000, height: 2000, textBoxes: [], memos: [], skipped: {},
            pdfPages: [ { mediaId: 0, pageIndex: 0, left: 0, top: 0, right: 1000, bottom: 1000 } ],
            strokes: [ { points: [ { x: 500, y: 1500, pressure: 0.5 }, { x: 600, y: 1500, pressure: 0.5 } ] } ]
        };

        const document = JSON.parse(convertHandwriting(note, [ page ], new Map([ [ 0, "api/attachments/a/open" ] ])).content) as {
            sheets: number[][]; objects: SavedObject[];
        };
        expect(document.sheets).toEqual([ [ 794, 794, 0, 0 ], [ 794, 794 ] ]);
        // Half way down the blank sheet: one sheet and a gap above it.
        expect(document.objects[0].p?.slice(0, 2)).toEqual([ 3970, Math.round((794 + 24 + 500 * 0.794) * 10) ]);
    });

    it("starts a run of paragraphs again on the next sheet, and places a point above the first sheet on it", () => {
        // A page 360 wide: a text unit is a page unit. The first PDF page starts 10 down, too little
        // for a sheet above it; the second leaves 200 uncovered above it and has no attachment.
        const unit = 360 / 794;
        const note = { title: "", body: { text: "a\nb\nc\nd\ne", spans: [], paragraphs: [] }, createdUsec: 0n, modifiedUsec: 0n };
        const page = {
            width: 360, height: 1000, textBoxes: [], memos: [], skipped: {},
            pdfPages: [
                { mediaId: 0, pageIndex: 0, left: 0, top: 10, right: 360, bottom: 100 },
                { mediaId: 1, pageIndex: 0, left: 0, top: 300, right: 360, bottom: 1000 }
            ],
            strokes: [ { points: [ { x: 0, y: 5, pressure: 0.5 } ] } ]
        };

        const document = JSON.parse(convertHandwriting(note, [ page ], new Map([ [ 0, "api/attachments/a/open" ] ])).content) as {
            sheets: number[][]; objects: SavedObject[];
        };
        expect(document.sheets.map((sheet) => sheet.length)).toEqual([ 4, 2, 2 ]);
        // Lines 17 × 1.35 apart below the top margin of 10: "e" (101.8) is past the first sheet's end at 100.
        const texts = document.objects.filter((object) => object.o === "text");
        expect(texts.map(({ html }) => html)).toEqual([ "<p>a</p><p>b</p><p>c</p><p>d</p>", "<p>e</p>" ]);
        expect(texts[1].y).toBeCloseTo(90 / unit + 24 + (10 + 4 * 22.95 - 100) / unit - 4, 0);
        // The point 5 down is above the first sheet, which starts 10 down.
        expect(document.objects.find((object) => !object.o)?.p?.[1]).toBe(Math.round(-5 / unit * 10));

        // Without a page width or pages, a canvas 360 wide.
        const canvas = JSON.parse(convertHandwriting(note, []).content) as { objects: SavedObject[] };
        expect(canvas.objects.map(({ html }) => html)).toEqual([ "<p>a</p><p>b</p><p>c</p><p>d</p><p>e</p>" ]);
    });

    it("turns a text box around its middle, and places a body image placed freely as an image of the canvas", () => {
        // A page 360 wide: a world unit is a page unit.
        const free = { left: 50, top: 400, right: 150, bottom: 600 };
        const note = {
            title: "", pageWidth: 360, createdUsec: 0n, modifiedUsec: 0n,
            body: {
                text: "\ufffc\ninline \ufffc", spans: [], paragraphs: [],
                objects: [
                    { textIndex: 0, type: 3, image: { mediaId: 1, rotation: -32, bounds: free } },
                    { textIndex: 9, type: 3, image: { mediaId: 2 } }
                ]
            }
        };
        const page = {
            width: 360, height: 1000, memos: [], skipped: {}, pdfPages: [], strokes: [],
            textBoxes: [ { text: { text: "Turned", spans: [], paragraphs: [] }, left: 100, top: 100, right: 300, bottom: 160, rotation: 90 } ]
        };
        const objectHtml = ({ image }: EmbeddedObject) => `<figure class="image"><img src="api/attachments/i${image?.mediaId}/image/a.png"></figure>`;
        const imageUrl = ({ image }: EmbeddedObject) => `api/attachments/i${image?.mediaId}/image/a.png`;

        const document = JSON.parse(convertHandwriting(note, [ page ], new Map(), objectHtml, imageUrl).content) as {
            version: number; objects: SavedObject[];
        };
        expect(document.version).toBe(3);
        // The image keeps its middle and its size, turned as in Samsung Notes.
        expect(document.objects.filter(({ o }) => o === "image")).toEqual([
            { o: "image", id: "i1", url: "api/attachments/i1/image/a.png", x: 50, y: 400, w: 100, h: 200, r: -32 }
        ]);
        // The box turns around its corner, which lies where Samsung Notes turns it to around the middle (200, 130).
        const texts = document.objects.filter(({ o }) => o === "text");
        expect(texts.find(({ html }) => html?.includes("Turned"))).toMatchObject({ x: 230, y: 30, w: 200, r: 90 });
        // The image placed freely leaves the text, and the one in a line stays in it.
        const body = texts.map(({ html }) => html).join("");
        expect(body).toContain("i2/image");
        expect(body).not.toContain("i1/image");
    });

    it("makes a handwriting note of a page with a drawing or a PDF, written on or not", () => {
        const page = { width: 1000, height: 2000, textBoxes: [], memos: [], strokes: [], skipped: {}, pdfPages: [] };
        const pdfPage = { mediaId: 0, pageIndex: 0, left: 0, top: 0, right: 1000, bottom: 1000 };
        const stroke = { points: [ { x: 0, y: 0, pressure: 0.5 } ] };

        expect(isHandwritingNote([ page ])).toBe(false);
        expect(isHandwritingNote([ { ...page, skipped: { images: 1 } } ])).toBe(false);
        expect(isHandwritingNote([ page, { ...page, strokes: [ stroke ] } ])).toBe(true);
        expect(isHandwritingNote([ { ...page, skipped: { shapes: 1 } } ])).toBe(true);
        expect(isHandwritingNote([ page, { ...page, pdfPages: [ pdfPage ] } ])).toBe(true);
    });

    it("writes on the paper of the first page's template, and on blank paper for a template without a pattern", () => {
        const note = { title: "", body: { text: "", spans: [], paragraphs: [] }, pageWidth: 1000, createdUsec: 0n, modifiedUsec: 0n };
        const page = (templateType?: number) => ({
            width: 1000, height: 2000, textBoxes: [], memos: [], skipped: {}, pdfPages: [], templateType,
            strokes: [ { points: [ { x: 500, y: 500, pressure: 0.5 } ] } ]
        });
        const paper = (...templateTypes: (number | undefined)[]) =>
            (JSON.parse(convertHandwriting(note, templateTypes.map(page)).content) as { paper: string }).paper;

        expect([ 1, 2, 3, 11 ].map((type) => paper(type))).toEqual([ "ruled", "ruled", "ruled", "ruled" ]);
        expect([ 4, 5, 6 ].map((type) => paper(type))).toEqual([ "grid", "grid", "grid" ]);
        expect([ 7, 8, 9 ].map((type) => paper(type))).toEqual([ "dots", "dots", "dots" ]);
        expect([ paper(0), paper(10), paper(12), paper(undefined) ]).toEqual([ "blank", "blank", "blank", "blank" ]);
        expect(paper(6, 1)).toBe("grid");
    });

    it("draws strokes as wide as Samsung Notes renders them", () => {
        // A page 360 wide: a world unit is a page unit.
        const note = { title: "", body: { text: "", spans: [], paragraphs: [] }, pageWidth: 360, createdUsec: 0n, modifiedUsec: 0n };
        const stroke = (color: number, ...pressures: number[]) => ({
            color, penSize: 10, points: pressures.map((pressure, index) => ({ x: index * 10, y: 0, pressure }))
        });
        const page = {
            width: 360, height: 500, skipped: {}, pdfPages: [], memos: [],
            strokes: [ stroke(0xff000000, 0.2, 0.6, 0.4), stroke(0xff000000, 1, 1), stroke(0x80ffcb30, 0.1, 0.5), { ...stroke(0xff000000, 1), penSize: 0 } ],
            // An empty text box, which is left out.
            textBoxes: [ { text: { text: "\n", spans: [], paragraphs: [] }, left: 0, top: 0, right: 100, bottom: 100 } ]
        };

        const objects = (JSON.parse(convertHandwriting(note, [ page ]).content) as { objects: SavedObject[] }).objects;
        // A stroke without a width is left out.
        expect(objects).toHaveLength(3);
        const [ stylus, finger, marker ] = objects;
        // A stylus stroke is 0.27 + 0.58 × the pressure of its pen size wide: a size of 0.56 at a
        // sensitivity of 52 draws 0.56 × (0.48 + 1.04 × pressure).
        expect([ stylus.w, stylus.k ]).toEqual([ 5.6, 52 ]);
        // A stroke at one pressure, as a finger draws, is half its pen size wide.
        expect([ finger.w, finger.k ]).toEqual([ 5, 0 ]);
        // A marker is its pen size wide whatever the pressure.
        expect([ marker.t, marker.w, marker.k ]).toEqual([ "h", 10, undefined ]);
    });

    it("cuts paragraphs out of a body with their styles", () => {
        const body: RichText = {
            text: "one\ntwo bold\nthree",
            spans: [ { type: SpanType.bold, start: 8, end: 17, payload: new Uint8Array([ 1, 0, 0, 0 ]) } ],
            paragraphs: [ { type: 2, start: 0, end: 3, payload: new Uint8Array(8) } ]
        };

        expect(sliceParagraphs(body, 1, 2)).toEqual({
            text: "two bold",
            spans: [ { type: SpanType.bold, start: 4, end: 8, payload: new Uint8Array([ 1, 0, 0, 0 ]) } ],
            paragraphs: [ { type: 2, start: 0, end: 1, payload: new Uint8Array(8) } ]
        });
    });
});
