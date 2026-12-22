import { decodePoints } from "@triliumnext/commons";
import { gzipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";

import { convertXournal, findXournalPdf, getXournalPdfPath, serializeXournal } from "./xournal.js";

/** A page of 600 by 300 points: a sheet of 800 by 400 world units, 3 units left of an A4 one. */
const PAGE = `<page width="600" height="300"><background type="solid" color="#ffffffff" style="lined"/>`;
const PNG = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4));
const PDF = btoa("%PDF-1.5\n");
/** The pressure of a stroke of one width, as a saved stroke holds it. */
const EVEN = 128 / 255;

function xopp(body: string) {
    return gzipSync(strToU8(`<?xml version="1.0" standalone="no"?>\n<xournal creator="Xournal++ 1.2.3" fileversion="4">`
        + `<title>Xournal++ document</title><preview>${PNG}</preview>${body}</xournal>`));
}

function stroke(points: string, attributes = `tool="pen" color="#000000ff" width="1.5"`) {
    return `<stroke ${attributes}>${points}</stroke>`;
}

/** The start of a PNG of `width` by `height` pixels: its signature and its header chunk. */
function png(width: number, height: number) {
    return [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...strToU8("IHDR"), ...uint32(width), ...uint32(height), 8, 6, 0, 0, 0 ];
}

/**
 * The start of a JPEG of `width` by `height` pixels, with an EXIF `orientation`, in big-endian
 * TIFF: under the tag of the orientation, or of another `tag`, and without its frame header for
 * `hasFrame` false.
 */
function jpeg(width: number, height: number, orientation: number, { tag = 0x0112, hasFrame = true } = {}) {
    const tiff = [ ...strToU8("MM"), 0, 42, ...uint32(8), 0, 1, ...uint16(tag), 0, 3, ...uint32(1), 0, orientation, 0, 0, ...uint32(0) ];
    const exif = [ ...strToU8("Exif"), 0, 0, ...tiff ];
    const frame = [ 8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3 ];
    return [
        0xff, 0xd8, 0xff, 0xe1, ...uint16(exif.length + 2), ...exif,
        ...(hasFrame ? [ 0xff, 0xc0, ...uint16(frame.length + 2), ...frame ] : [])
    ];
}

/** An EXIF segment of a JPEG holding the TIFF data `tiff`. */
function exifSegment(tiff: number[]) {
    const exif = [ ...strToU8("Exif"), 0, 0, ...tiff ];
    return [ 0xff, 0xe1, ...uint16(exif.length + 2), ...exif ];
}

function uint16(value: number) {
    return [ value >> 8, value & 0xff ];
}

function uint32(value: number) {
    return [ value >>> 24, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff ];
}

function base64(bytes: number[]) {
    return btoa(String.fromCharCode(...bytes));
}

function convert(file: Uint8Array) {
    const converted = convertXournal(file);
    if (!converted) throw new Error("The file was not converted.");
    const urls = converted.images.map((_, index) => `api/attachments/a${index}/image/image.png`);
    const document = JSON.parse(serializeXournal(converted, urls));
    const objects: Record<string, unknown>[] = document.objects;
    return {
        conversion: converted,
        skipped: converted.skipped,
        document,
        strokes: objects.filter(({ o }) => o === undefined).map(({ id, p, ...look }) => ({ ...look, points: decodePoints(p as number[]) })),
        placed: objects.filter(({ o }) => o === "image").map(({ o, id, ...image }) => image),
        texts: objects.filter(({ o }) => o === "text").map(({ o, ...text }) => text)
    };
}

describe("convertXournal", () => {
    it("lays the pages out as sheets of their size and keeps the ink where it is on them", () => {
        const { document, strokes, skipped } = convert(xopp(
            `${PAGE}<layer>${stroke("0 0 30 15")}</layer><layer>${stroke("3 0 3 3")}</layer></page>`
            + `<page width="300" height="600"><background type="pdf" domain="attach" filename="bg.pdf" pageno="1ll"/>`
            + `<layer>${stroke("30 15 60 15")}</layer></page>`
            + `<page width="600" height="300"><background type="solid" color="#ffffffff" style="graph"/><layer/></page>`
            + `<page width="600" height="300"><background type="pixmap" domain="attach" filename="bg.png"/>`
            + `<layer><stroke tool="pen" color="#000000ff" width="1.5"/></layer></page>`
        ));
        expect(document).toMatchObject({
            paper: "ruled", layout: "pages", sheets: [ [ 800, 400 ], [ 400, 800 ], [ 800, 400 ], [ 800, 400 ] ]
        });
        // Points become world units, 4/3 of a point. A sheet is centered on an A4 sheet, 794 units
        // wide, and lies 24 units under the one before it.
        expect(strokes.map(({ points }) => points)).toEqual([
            [ -3, 0, EVEN, 37, 20, EVEN ],
            [ 1, 0, EVEN, 1, 4, EVEN ],
            [ 237, 444, EVEN, 277, 444, EVEN ]
        ]);
        // The page of a PDF lies on its sheet in Xournal++ only, as the PDF is a file of its own, and
        // a picture background or a stroke without points is left out.
        expect(skipped).toEqual({ "PDF background": 1, "image background": 1, stroke: 1 });

        const paper = (style: string) => convert(xopp(
            `<page width="600" height="300"><background type="solid" color="#ffffffff" style="${style}"/>`
            + `<layer>${stroke("0 0")}</layer></page>`
        )).document.paper;
        const styles = [
            "plain", "lined", "ruled", "staves", "graph", "isograph", "dotted", "isodotted", "other"
        ];
        expect(styles.map(paper))
            .toEqual([
                "blank", "ruled", "ruled", "ruled", "grid", "isometric_grid",
                "dots", "isometric_dots", "blank"
            ]);
    });

    it("lays each page of the PDF under the pages on its sheet, once the PDF is attached", () => {
        const pdfPage = (number: string, attributes = "") =>
            `<page width="300" height="600"><background type="pdf"${attributes} pageno="${number}"/><layer>${stroke("0 0")}</layer></page>`;
        const file = xopp(pdfPage("2ll", ` domain="attach" filename="bg.pdf"`) + `${PAGE}<layer/></page>` + pdfPage("1ll") + pdfPage("none"));
        const conversion = convertXournal(file);
        expect(conversion?.pdf).toEqual({ domain: "attach", filename: "bg.pdf" });
        expect(findXournalPdf(file)).toEqual(conversion?.pdf);

        const url = "api/attachments/slides/open";
        const document = conversion && JSON.parse(serializeXournal(conversion, [], url));
        expect(document).toMatchObject({
            layout: "pages", pdfs: [ url ],
            sheets: [ [ 400, 800, 0, 1 ], [ 800, 400 ], [ 400, 800, 0, 0 ], [ 400, 800 ] ]
        });
        // Without the PDF, the sheets keep the size of its pages.
        expect(conversion && JSON.parse(serializeXournal(conversion)))
            .toMatchObject({ sheets: [ [ 400, 800 ], [ 800, 400 ], [ 400, 800 ], [ 400, 800 ] ] });
        expect(conversion && JSON.parse(serializeXournal(conversion))).not.toHaveProperty("pdfs");

        // An attached PDF lies next to the document, and one of another folder is looked for beside it.
        expect(getXournalPdfPath("Lectures/Week 1.xopp", { domain: "attach", filename: "bg.pdf" })).toBe("Lectures/Week 1.xopp.bg.pdf");
        expect([ "/home/me/slides.pdf", "C:\\Users\\me\\slides.pdf" ].map((filename) => getXournalPdfPath("Lectures/Week 1.xopp", { domain: "absolute", filename })))
            .toEqual([ "Lectures/slides.pdf", "Lectures/slides.pdf" ]);
        expect(getXournalPdfPath("Week 1.xopp", { domain: "absolute", filename: "/home/me/slides.pdf" })).toBe("slides.pdf");

        expect(findXournalPdf(xopp(`${PAGE}<layer>${stroke("0 0")}</layer></page>`))).toBeUndefined();
        expect(findXournalPdf(strToU8("not a document"))).toBeUndefined();
    });

    it("keeps the tool, the color and the width of each stroke, and the pressure it was drawn at", () => {
        const { strokes, skipped } = convert(xopp(`${PAGE}<layer>${[
            stroke("0 0 3 0"),
            stroke("0 0 3 0", `tool="pen" color="#3333ccff" width="0.75"`),
            stroke("0 0 3 0", `tool="highlighter" color="#ffff007f" width="9"`),
            // A width of 3, and the width of each segment.
            stroke("0 0 3 0 6 0", `tool="pen" color="#000000ff" width="3 1.5 3"`),
            // A color of Xournal, by its name.
            stroke("0 0 3 0", `tool="pen" color="red" width="1.5"`),
            stroke("0 0 3 0", `tool="eraser" color="white" width="6"`),
            stroke("0 0 3", `tool="pen" color="#000000ff" width="1.5"`),
            stroke("0 0 3 0", `tool="pen" color="#000000ff" width="0"`)
        ].join("")}</layer></page>`));

        expect(strokes.map(({ points, ...look }) => look)).toEqual([
            { w: 2, k: 0 },
            { c: "#3333cc", w: 1, k: 0 },
            { t: "h", c: "#ffff00", w: 12 },
            { w: 2, k: 100 },
            { c: "#ff0000", w: 2, k: 0 }
        ]);
        // A point has the width of the segment that starts there, and the last one that of the last segment.
        expect(strokes[3].points).toEqual([ -3, 0, EVEN, 1, 0, 1, 5, 0, 1 ]);
        expect(skipped).toEqual({ eraser: 1, stroke: 2 });
    });

    it("turns typed text into text boxes and keeps the pictures", () => {
        const converted = convert(xopp(`${PAGE}<layer>`
            + `<image left="30" top="15" right="60" bottom="45">${PNG}</image>`
            + `<text font="Sans" size="12" x="30" y="15" color="#000000ff">H&#x69;&#33;&#x110000;</text>`
            + `<text font="Liberation Serif Bold Italic" size="9" x="0" y="150" color="#ff0000ff">a &amp; &lt;b&gt;\nlonger line</text>`
            + `<teximage text="x^2" left="0" top="0" right="15" bottom="15">${PNG}</teximage>`
            + `<teximage text="\\LaTeX" left="0" top="0" right="15" bottom="15">${PDF}</teximage>`
            + `<image left="0" top="0" right="15" bottom="15">AAAA!=</image>`
            + `<text font="Sans" size="12" x="0" y="0" color="#000000ff">  </text>`
            + `</layer></page>`));

        expect(converted.placed).toEqual([
            { url: "api/attachments/a0/image/image.png", x: 37, y: 20, w: 40, h: 40 },
            { url: "api/attachments/a1/image/image.png", x: -3, y: 0, w: 20, h: 20 }
        ]);
        expect(converted.texts).toEqual([
            { id: "xournal1", x: 29, y: 16, w: 140.8, s: 16, html: "<p>Hi!&amp;#x110000;</p>" },
            {
                id: "xournal2", x: -11, y: 196, w: 95.2, s: 12,
                html: "<p><span style=\"color:#ff0000;--tn-color:#ff0000;\"><strong><i>a &amp; &lt;b&gt;<br>longer line</i></strong></span></p>"
            }
        ]);
        expect(converted.skipped).toEqual({ "LaTeX formula": 1, image: 1, text: 1 });
        // The pictures are kept as they are.
        const png = [ ...atob(PNG) ].map((character) => character.charCodeAt(0));
        expect(converted.conversion.images.map((image) => [ ...image.data ])).toEqual([ png, png ]);
    });

    it("keeps the rotation of the pictures and the text that later versions of Xournal++ place with a matrix", () => {
        // A quarter turn clockwise, scaled by 15, around (150, 75) on the page: "xx yx xy yy x0 y0".
        const turn = `matrix="0 15 -15 0 150 75"`;
        const converted = convert(xopp(`${PAGE}<layer>`
            + `<image ${turn}>${base64(png(4, 2))}</image>`
            // Stored 2 by 4 pixels, and shown 4 by 2 as its EXIF orientation turns it.
            + `<image ${turn}>${base64(jpeg(2, 4, 6))}</image>`
            + `<text font="Sans" size="12" matrix="0 2 -2 0 100 50" color="#000000ff">Up</text>`
            + `<image matrix="0 15 -15">${base64(png(4, 2))}</image>`
            + `<image ${turn}>${PNG}</image>`
            // EXIF without an orientation leaves the picture as stored; a JPEG without its frame has no size.
            + `<image ${turn}>${base64(jpeg(4, 2, 6, { tag: 0x0110 }))}</image>`
            + `<image ${turn}>${base64(jpeg(4, 2, 1, { hasFrame: false }))}</image>`
            // A frame header cut short, and EXIF data cut short at each of its parts, give no size.
            + [ [ 0xff, 0xc0, 0, 8, 8, 0, 2 ], exifSegment([ ...strToU8("MM"), 0, 42 ]),
                exifSegment([ ...strToU8("MM"), 0, 42, ...uint32(100) ]),
                exifSegment([ ...strToU8("MM"), 0, 42, ...uint32(8), 0, 1, 0x01, 0x12 ]) ]
                .map((segment) => `<image ${turn}>${base64([ 0xff, 0xd8, ...segment ])}</image>`).join("")
            // A matrix that squashes a picture to no width or no height, or text to no size.
            + `<image matrix="0 0 0 0 150 75">${base64(png(4, 2))}</image>`
            + `<image matrix="15 0 0 0 150 75">${base64(png(4, 2))}</image>`
            + `<text font="Sans" size="12" matrix="0 0 0 0 100 50">Gone</text>`
            + `</layer></page>`));

        // The picture of 4 by 2 pixels covers 60 by 30 points around (135, 105): 80 by 40 units
        // around (177, 140) on a sheet 3 units left of the page.
        const turned = { url: "api/attachments/a0/image/image.png", x: 137, y: 120, w: 80, h: 40, r: 90 };
        expect(converted.placed).toEqual([
            turned, { ...turned, url: "api/attachments/a1/image/image.png" }, { ...turned, url: "api/attachments/a2/image/image.png" }
        ]);
        // The text starts at (100, 50) points at twice its size, the corner of its box the padding
        // before it along its turned sides.
        const [ text ] = converted.texts;
        expect(text).toMatchObject({ s: 32, r: 90 });
        expect(text.x).toBeCloseTo(100 * 4 / 3 - 3 + 4, 1);
        expect(text.y).toBeCloseTo(50 * 4 / 3 - 8, 1);
        // A matrix that cannot be read, or a picture whose size cannot be read, is left out.
        expect(converted.skipped).toEqual({ image: 9, text: 1 });
        expect(converted.document.version).toBe(3);
    });

    it("fills in what a document leaves out", () => {
        const JPEG = btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0));
        const file = xopp(`<page><background type="pdf"/><background type="unknown"/><layer>`
            + `<stroke tool="pen">0 0 3 0</stroke>`
            + `<stroke tool="pen" color="#zzz" width="1.5">0 0 3 0</stroke>`
            + `<text x='0' y='0'>a&nbsp;b</text>`
            + `<text size="-3" x="0" y="0">c</text>`
            + `<image left="0" top="0" right="15" bottom="15">${JPEG}</image>`
            + `<image left="15" top="0" right="15" bottom="15">${JPEG}</image>`
            + `<stroke tool="pen" width="1.5">0 0 3 0</stroke>`
            + `</layer></page>`);
        const { document, strokes, placed, texts, skipped } = convert(file);

        // A page without a size is an A4 sheet.
        expect(document.sheets).toEqual([ [ 794, 1123 ] ]);
        expect(strokes.map(({ points, ...look }) => look)).toEqual([ { w: 2, k: 0 }, { w: 2, k: 0 } ]);
        expect(placed).toEqual([ { url: "api/attachments/a0/image/image.png", x: 0, y: 0, w: 20, h: 20 } ]);
        expect(texts.map(({ s, html }) => [ s, html ])).toEqual([ [ 16, "<p>a&amp;nbsp;b</p>" ], [ 16, "<p>c</p>" ] ]);
        expect(skipped).toEqual({ "PDF background": 1, stroke: 1, image: 1 });
        // A PDF background without its file names no PDF.
        expect(findXournalPdf(file)).toBeUndefined();
        expect(convertXournal(file)?.pdf).toBeUndefined();
    });

    it("returns nothing for a file that is not a Xournal++ document or holds nothing it can convert", () => {
        expect(convertXournal(strToU8("not gzipped"))).toBeUndefined();
        expect(convertXournal(new Uint8Array([ 0x1f, 0x8b, 1, 2 ]))).toBeUndefined();
        expect(convertXournal(gzipSync(strToU8("<html></html>")))).toBeUndefined();
        expect(convertXournal(xopp(`${PAGE}<layer/></page>`))).toBeUndefined();
        // Xournal++ also reads a document that is not compressed.
        expect(convertXournal(strToU8(`<?xml version="1.0"?><xournal>${PAGE}<layer>${stroke("0 0")}</layer></page></xournal>`)))
            .toBeDefined();
    });
});
