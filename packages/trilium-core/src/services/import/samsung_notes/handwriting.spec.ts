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
import { type RichText, SpanType } from "./format.js";
import { sliceParagraphs } from "./handwriting.js";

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
        const document = JSON.parse(decodeUtf8(note.getContent())) as { layout: string; objects: SavedObject[] };
        expect(document.layout).toBe("infinite");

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
