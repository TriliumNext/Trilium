import {
    buildImportedStroke, colorSpan, estimateTextWidth, EVEN_PRESSURE, getTextBoxCorner, getTextBoxWidth, PAGE_GAP,
    PAGE_HEIGHT, PAGE_WIDTH, readImportedTransform, type SerializedImage, serializeImportedHandwriting,
    type SerializedStroke, type SerializedTextBox
} from "@triliumnext/commons";
import { gunzipSync } from "fflate";

import type BNote from "../../becca/entities/bnote.js";
import imageService from "../image.js";
import { decodeStrictBase64, decodeUtf8 } from "../utils/binary.js";
import { escapeHtml } from "../utils/index.js";

/**
 * A converted Xournal++ document, which `serializeXournal()` turns into the content of a
 * handwriting note laid out in pages. `skipped` counts the elements of each kind the note cannot
 * hold.
 */
export interface XournalConversion {
    paper: string;
    /** The size of each page, in world units, and the page of the PDF under it, counted from zero. */
    sheets: { width: number, height: number, pdfPage?: number }[];
    /** The PDF under the pages, which Xournal++ keeps in a file of its own. */
    pdf?: XournalPdf;
    /** The JSON of each stroke, in drawing order. */
    strokes: string[];
    images: XournalImage[];
    texts: (SerializedTextBox & { s: number })[];
    skipped: Record<string, number>;
}

/**
 * The file of the PDF under the pages: next to the document for the `attach` domain, named
 * `{document}.{filename}`, or at the absolute path `filename` on the computer of the author.
 */
export interface XournalPdf {
    domain: string;
    filename: string;
}

/**
 * A PNG or JPEG picture and the rectangle it covers, in world units, turned around its middle by
 * `rotation` degrees clockwise.
 */
export interface XournalImage {
    data: Uint8Array;
    extension: "png" | "jpg";
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number;
}

/**
 * Converts a Xournal++ document (`.xopp`, gzipped XML) or a Xournal one (`.xoj`) to the parts of a
 * handwriting note. Each page becomes a sheet of its size, the pen and highlighter strokes become
 * strokes, the pictures and the LaTeX formulas saved as pictures become images, and the typed text
 * becomes text boxes. Xournal++ measures in points, which become pixels at 96 dpi. Returns
 * `undefined` for a file that is not a Xournal++ document or that holds none of these.
 */
export function convertXournal(file: Uint8Array): XournalConversion | undefined {
    const xml = readXml(file);
    if (!xml) return undefined;

    const conversion: XournalConversion = { paper: "blank", sheets: [], strokes: [], images: [], texts: [], skipped: {} };
    const skip = (kind: string) => {
        conversion.skipped[kind] = (conversion.skipped[kind] ?? 0) + 1;
    };
    let paper: string | undefined;
    let page: Page | undefined;
    let element: { name: string, attributes: Record<string, string>, text: string } | undefined;

    for (const token of tokenize(xml)) {
        if (token.kind === "text") {
            if (element) element.text += token.text;
        } else if (token.kind === "open" && token.name === "page") {
            page = startPage(conversion.sheets, token.attributes, page);
        } else if (token.kind === "open" && token.name === "background" && page) {
            const { type, style } = token.attributes;
            if (type === "solid") {
                paper ??= convertPaper(style);
            } else if (type === "pdf") {
                conversion.pdf ??= readPdf(token.attributes);
                const pageNumber = parseInt(token.attributes.pageno ?? "", 10);
                if (pageNumber >= 1) conversion.sheets[conversion.sheets.length - 1].pdfPage = pageNumber - 1;
                skip("PDF background");
            } else if (type === "pixmap") {
                skip("image background");
            }
        } else if (token.kind === "open" && page && ELEMENTS.has(token.name)) {
            element = { name: token.name, attributes: token.attributes, text: "" };
            if (token.selfClosing) {
                convertElement(conversion, page, element, skip);
                element = undefined;
            }
        } else if (token.kind === "close" && element && token.name === element.name && page) {
            convertElement(conversion, page, element, skip);
            element = undefined;
        }
    }
    if (!conversion.strokes.length && !conversion.images.length && !conversion.texts.length) return undefined;
    conversion.paper = paper ?? "blank";
    return conversion;
}

/**
 * Returns the content of the handwriting note of `conversion`. `imageUrls` holds the URL that
 * serves each of its images, which must match the client's `IMAGE_URL_PATTERN`. An image without
 * a URL is left out. `pdfUrl` serves the PDF under the pages, whose pages then lie on their sheets.
 */
export function serializeXournal(
    { paper, sheets, strokes, images, texts }: XournalConversion, imageUrls: (string | undefined)[] = [], pdfUrl?: string
) {
    const savedImages: SerializedImage[] = [];
    for (const [ index, { x, y, width, height, rotation } ] of images.entries()) {
        const url = imageUrls[index];
        if (url) savedImages.push({ url, x, y, w: width, h: height, ...(rotation && { r: rotation }) });
    }
    const savedSheets = sheets.map(({ width, height, pdfPage }) => ({
        width, height, ...(pdfUrl && pdfPage !== undefined && { source: { url: pdfUrl, page: pdfPage } })
    }));
    return serializeImportedHandwriting({ paper, sheets: savedSheets, strokes, images: savedImages, texts });
}

/** Returns the PDF named under the pages of a Xournal++ document, without converting the rest of it. */
export function findXournalPdf(file: Uint8Array): XournalPdf | undefined {
    const xml = readXml(file);
    if (!xml) return undefined;
    for (const token of tokenize(xml)) {
        if (token.kind === "open" && token.name === "background" && token.attributes.type === "pdf") {
            const pdf = readPdf(token.attributes);
            if (pdf) return pdf;
        }
    }
    return undefined;
}

/**
 * Returns where the PDF of the document at `documentPath` lies in an archive: next to the document
 * for an attached PDF, and in the folder of the document, by its file name, for one the document
 * names by its absolute path.
 */
export function getXournalPdfPath(documentPath: string, { domain, filename }: XournalPdf) {
    if (domain === "attach") return `${documentPath}.${filename}`;
    const folder = documentPath.slice(0, documentPath.lastIndexOf("/") + 1);
    return folder + filename.slice(Math.max(filename.lastIndexOf("/"), filename.lastIndexOf("\\")) + 1);
}

/** The extensions of a Xournal++ document and of a Xournal one, which Xournal++ also opens. */
export const XOURNAL_EXTENSIONS = [ ".xopp", ".xoj" ];

/** Returns the extension of the Xournal++ document at `path`, or `undefined` for another file. */
export function getXournalExtension(path: string) {
    const lower = path.toLowerCase();
    return XOURNAL_EXTENSIONS.find((extension) => lower.endsWith(extension));
}

/**
 * Saves the images of `conversion` as image attachments of `note`, and `pdf`, the PDF under its
 * pages, as a file attachment, and returns the content of the note, which refers to them.
 */
export function saveXournalAttachments(
    note: BNote, conversion: XournalConversion, shrinkImages: boolean, pdf?: { title: string, data: Uint8Array }
) {
    const urls = conversion.images.map(({ data, extension }, index) => {
        const { attachmentId, title } = imageService.saveImageToAttachment(note.noteId, data, `image${index + 1}.${extension}`, shrinkImages);
        return attachmentId && `api/attachments/${attachmentId}/image/${encodeURIComponent(title)}`;
    });
    const pdfAttachment = pdf && note.saveAttachment({ role: "file", mime: "application/pdf", title: pdf.title, content: pdf.data });
    return serializeXournal(conversion, urls, pdfAttachment && `api/attachments/${pdfAttachment.attachmentId}/open`);
}

/** A page of the document: where its top left corner lies and its height, in world units. */
interface Page {
    x: number;
    y: number;
    height: number;
}

type Token =
    | { kind: "open", name: string, attributes: Record<string, string>, selfClosing: boolean }
    | { kind: "close", name: string }
    | { kind: "text", text: string };

/** World units, which are pixels at 96 dpi, per point. */
const UNITS_PER_POINT = 96 / 72;
/** The elements of a layer that `convertElement()` reads. */
const ELEMENTS = new Set([ "stroke", "text", "image", "teximage" ]);
const GZIP_MAGIC = [ 0x1f, 0x8b ];
const PNG_MAGIC = [ 0x89, 0x50, 0x4e, 0x47 ];
const JPEG_MAGIC = [ 0xff, 0xd8, 0xff ];
/** The colors that Xournal names instead of writing them out. */
const NAMED_COLORS: Record<string, string> = {
    black: "#000000", blue: "#3333cc", red: "#ff0000", green: "#008000", gray: "#808080",
    lightblue: "#00c0ff", lightgreen: "#00ff00", magenta: "#ff00ff", orange: "#ff8000",
    yellow: "#ffff00", white: "#ffffff"
};
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'" };

function readXml(file: Uint8Array) {
    let xml: string;
    try {
        xml = decodeUtf8(file[0] === GZIP_MAGIC[0] && file[1] === GZIP_MAGIC[1] ? gunzipSync(file) : file);
    } catch {
        return undefined;
    }
    return /^\s*(<\?xml[^>]*\?>\s*)?<xournal[\s>]/.test(xml) ? xml : undefined;
}

/**
 * Splits the XML that Xournal++ writes into its tags and its text, skipping the declaration and
 * the comments. Attribute values and text have their entities decoded.
 */
function* tokenize(xml: string): Generator<Token> {
    const pattern = /<!--[\s\S]*?-->|<[?!][^>]*>|<\/([\w:-]+)\s*>|<([\w:-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
    for (const [ , closing, opening, attributes, selfClosing, text ] of xml.matchAll(pattern)) {
        if (closing) {
            yield { kind: "close", name: closing };
        } else if (opening) {
            const parsed: Record<string, string> = {};
            for (const [ , name, double, single ] of attributes.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
                parsed[name] = decodeEntities(double ?? single);
            }
            yield { kind: "open", name: opening, attributes: parsed, selfClosing: !!selfClosing };
        } else if (text) {
            yield { kind: "text", text: decodeEntities(text) };
        }
    }
}

function readPdf({ domain, filename }: Record<string, string>): XournalPdf | undefined {
    return domain && filename ? { domain, filename } : undefined;
}

function decodeEntities(text: string) {
    return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (entity, name: string) => {
        if (name.startsWith("#")) {
            const code = name[1] === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
            return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
        }
        return ENTITIES[name] ?? entity;
    });
}

/**
 * Adds the sheet of a page and returns where the page lies: under `previous`, centered on the
 * middle of an A4 sheet, as the client's `PageLayout` places it.
 */
function startPage(sheets: XournalConversion["sheets"], attributes: Record<string, string>, previous: Page | undefined): Page {
    const width = parsePositive(attributes.width);
    const height = parsePositive(attributes.height);
    const sheet = width && height
        ? { width: width * UNITS_PER_POINT, height: height * UNITS_PER_POINT }
        : { width: PAGE_WIDTH, height: PAGE_HEIGHT };
    sheets.push(sheet);
    return {
        x: (PAGE_WIDTH - sheet.width) / 2,
        y: previous ? previous.y + previous.height + PAGE_GAP : 0,
        height: sheet.height
    };
}

function convertElement(
    conversion: XournalConversion, page: Page, element: { name: string, attributes: Record<string, string>, text: string },
    skip: (kind: string) => void
) {
    const { name, attributes, text } = element;
    if (name === "stroke" && attributes.tool === "eraser") {
        skip("eraser");
    } else if (name === "stroke") {
        const stroke = convertStroke(page, attributes, text);
        if (stroke) conversion.strokes.push(JSON.stringify(stroke));
        else skip("stroke");
    } else if (name === "text") {
        const box = convertText(page, attributes, text, conversion.texts.length + 1);
        if (box) conversion.texts.push(box);
        else skip("text");
    } else {
        const image = convertImage(page, attributes, text);
        if (image) conversion.images.push(image);
        else skip(name === "teximage" ? "LaTeX formula" : "image");
    }
}

/**
 * Returns a stroke through the points of a Xournal++ stroke. A pen stroke drawn with pressure
 * stores the width of each segment after its own width; a point takes the width of the segment
 * that starts there, and the last point that of the last segment.
 */
function convertStroke(page: Page, attributes: Record<string, string>, coordinates: string): SerializedStroke | undefined {
    const numbers = coordinates.trim().split(/\s+/).map(Number);
    const widths = (attributes.width ?? "").trim().split(/\s+/).map(Number);
    if (numbers.length < 2 || numbers.length % 2 || !numbers.every(Number.isFinite) || !widths.every(Number.isFinite)) {
        return undefined;
    }
    const isHighlighter = attributes.tool === "highlighter";
    const color = toHex(attributes.color);
    const look: Pick<SerializedStroke, "t" | "c"> = { ...(isHighlighter && { t: "h" as const }), ...(color && { c: color }) };

    const segments = widths.slice(1);
    const positions: number[][] = [];
    for (let i = 0; i < numbers.length; i += 2) {
        positions.push([ page.x + numbers[i] * UNITS_PER_POINT, page.y + numbers[i + 1] * UNITS_PER_POINT ]);
    }
    if (isHighlighter || !segments.length) {
        return buildImportedStroke(look, widths[0] * UNITS_PER_POINT, 0, positions.flatMap(([ x, y ]) => [ x, y, EVEN_PRESSURE ]));
    }
    // At a sensitivity of 100, a stroke is as wide as twice its size times the pressure.
    let widest = 0;
    for (const width of segments) widest = Math.max(widest, width);
    const points = positions.flatMap(([ x, y ], index) => [
        x, y, Math.max(0, segments[Math.min(index, segments.length - 1)] / widest)
    ]);
    return buildImportedStroke(look, widest * UNITS_PER_POINT / 2, 100, points);
}

/**
 * Returns a text box whose text starts where it does on the page, as one paragraph with its line
 * breaks. Since version 1.4, Xournal++ places turned or stretched text with a `matrix` from the
 * start of the text, the text keeping its `size`; the box keeps the turn and the smaller stretch. A bold or italic font makes the text bold or italic, and a color other than black
 * becomes a span that carries it both as `color` and as `--tn-color`, so it adapts to the theme.
 * The box is as wide as its longest line at its font size.
 */
function convertText(
    page: Page, attributes: Record<string, string>, text: string, number: number
): XournalConversion["texts"][number] | undefined {
    const matrix = readMatrix(attributes.matrix) ?? [ 1, 0, 0, 1, Number(attributes.x), Number(attributes.y) ];
    const [ a, b, c, d, x, y ] = matrix;
    if (!text.trim() || !matrix.every(Number.isFinite)) return undefined;
    const { rotation, scaleX, scaleAcross } = readImportedTransform(a, b, c, d);
    const scale = Math.min(scaleX, scaleAcross);
    if (!(scale > 0)) return undefined;
    const fontSize = (parsePositive(attributes.size) ?? 12) * scale * UNITS_PER_POINT;

    const lines = text.split(/\r\n|\r|\n/);
    let html = lines.map(escapeHtml).join("<br>");
    const font = attributes.font ?? "";
    if (/\b(italic|oblique)\b/i.test(font)) html = `<i>${html}</i>`;
    if (/\bbold\b/i.test(font)) html = `<strong>${html}</strong>`;
    const color = toHex(attributes.color);
    if (color) html = colorSpan(color, html);

    return {
        id: `xournal${number}`,
        ...getTextBoxCorner(page.x + x * UNITS_PER_POINT, page.y + y * UNITS_PER_POINT, rotation),
        w: getTextBoxWidth(estimateTextWidth(text, fontSize)),
        s: fontSize,
        ...(rotation && { r: rotation }),
        html: `<p>${html}</p>`
    };
}

/**
 * Returns a picture and the rectangle it covers on the page. A LaTeX formula is one too when
 * Xournal++ saved it as a PNG; since version 1.1 it saves a PDF, which is left out. Since version
 * 1.4, Xournal++ places a turned or stretched picture with a `matrix` from its pixels to the page,
 * so the size of the picture gives the size it covers.
 */
function convertImage(page: Page, attributes: Record<string, string>, base64: string): XournalImage | undefined {
    const data = decodeStrictBase64(base64.replace(/\s+/g, ""));
    if (!data) return undefined;
    const extension = startsWith(data, PNG_MAGIC) ? "png" : startsWith(data, JPEG_MAGIC) ? "jpg" : undefined;
    if (!extension) return undefined;

    if (attributes.matrix !== undefined) {
        const matrix = readMatrix(attributes.matrix);
        const size = getPictureSize(data);
        if (!matrix || !size) return undefined;
        const [ a, b, c, d, tx, ty ] = matrix;
        const { rotation, scaleX, scaleY } = readImportedTransform(a, b, c, d);
        const width = size.width * scaleX * UNITS_PER_POINT;
        const height = size.height * scaleY * UNITS_PER_POINT;
        if (!(width > 0) || !(height > 0)) return undefined;
        const middleX = a * size.width / 2 + c * size.height / 2 + tx;
        const middleY = b * size.width / 2 + d * size.height / 2 + ty;
        return {
            data, extension, width, height,
            x: page.x + middleX * UNITS_PER_POINT - width / 2,
            y: page.y + middleY * UNITS_PER_POINT - height / 2,
            ...(rotation && { rotation })
        };
    }

    const [ left, top, right, bottom ] = [ attributes.left, attributes.top, attributes.right, attributes.bottom ].map(Number);
    if (![ left, top, right, bottom ].every(Number.isFinite) || right <= left || bottom <= top) return undefined;
    return {
        data,
        extension,
        x: page.x + left * UNITS_PER_POINT,
        y: page.y + top * UNITS_PER_POINT,
        width: (right - left) * UNITS_PER_POINT,
        height: (bottom - top) * UNITS_PER_POINT
    };
}

/**
 * Reads a `matrix` of Xournal++: `xx yx xy yy x0 y0`, as cairo orders it, from the coordinates of
 * an element to those of the page. Returns `undefined` for one that cannot be read.
 */
function readMatrix(value: string | undefined) {
    const numbers = value?.trim().split(/\s+/).map(Number);
    return numbers?.length === 6 && numbers.every(Number.isFinite) ? numbers : undefined;
}

/**
 * Returns the size of a PNG or a JPEG in pixels, as Xournal++ shows it: a JPEG turned by a quarter
 * by its EXIF orientation swaps its sides. Returns `undefined` for a picture whose size cannot be read.
 */
function getPictureSize(data: Uint8Array): { width: number, height: number } | undefined {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (startsWith(data, PNG_MAGIC)) {
        return data.length >= 24 ? { width: view.getUint32(16), height: view.getUint32(20) } : undefined;
    }

    // A JPEG is a list of segments, each a marker and a length; the frame header holds the size.
    let orientation = 1;
    let offset = 2;
    while (offset + 4 <= data.length && data[offset] === 0xff) {
        const marker = data[offset + 1];
        const length = view.getUint16(offset + 2);
        const body = offset + 4;
        if (marker === 0xe1 && decodeUtf8(data.subarray(body, body + 6)) === "Exif\0\0") {
            orientation = readExifOrientation(view, body + 6) ?? orientation;
        } else if (JPEG_FRAME_MARKERS.has(marker) && body + 5 <= data.length) {
            const height = view.getUint16(body + 1);
            const width = view.getUint16(body + 3);
            return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };
        }
        offset = body + length - 2;
    }
    return undefined;
}

/** The start-of-frame markers of a JPEG, leaving out those of other segments in their range. */
const JPEG_FRAME_MARKERS = new Set([ 0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf ]);
/** The EXIF tag of the orientation. */
const EXIF_ORIENTATION = 0x0112;

/** Reads the orientation from the first directory of the TIFF data at `start`, in either byte order. */
function readExifOrientation(view: DataView, start: number) {
    if (start + 8 > view.byteLength) return undefined;
    const littleEndian = view.getUint16(start) === 0x4949;
    const directory = start + view.getUint32(start + 4, littleEndian);
    if (directory + 2 > view.byteLength) return undefined;
    const count = view.getUint16(directory, littleEndian);
    for (let i = 0; i < count; i++) {
        const entry = directory + 2 + i * 12;
        if (entry + 12 > view.byteLength) return undefined;
        if (view.getUint16(entry, littleEndian) === EXIF_ORIENTATION) return view.getUint16(entry + 8, littleEndian);
    }
    return undefined;
}

/** Returns a color of Xournal++ (`#rrggbbaa`) or of Xournal (a name) as `#rrggbb`, or `undefined` for black and for no color. */
function toHex(color: string | undefined) {
    if (!color) return undefined;
    const hex = NAMED_COLORS[color] ?? (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(color) ? color.slice(0, 7).toLowerCase() : undefined);
    return hex === "#000000" ? undefined : hex;
}

/** Returns the paper nearest to the background style of a page. */
function convertPaper(style: string | undefined) {
    switch (style) {
        case "lined":
        case "ruled":
        case "staves":
            return "ruled";
        case "graph":
            return "grid";
        case "isograph":
            return "isometric_grid";
        case "dotted":
            return "dots";
        case "isodotted":
            return "isometric_dots";
        default:
            return "blank";
    }
}

function parsePositive(value: string | undefined) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : undefined;
}

function startsWith(data: Uint8Array, magic: number[]) {
    return magic.every((byte, index) => data[index] === byte);
}
