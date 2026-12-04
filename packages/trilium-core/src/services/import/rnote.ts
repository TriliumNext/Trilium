import {
    buildImportedStroke, colorSpan, estimateTextWidth, EVEN_PRESSURE, getTextBoxWidth, lineToPoints, pathToPoints,
    polygonToPoints, type SerializedImage, serializeImportedHandwriting, type SerializedStroke,
    type SerializedTextBox, TEXT_BOX_PADDING
} from "@triliumnext/commons";
import { gunzipSync, zlibSync } from "fflate";

import type BNote from "../../becca/entities/bnote.js";
import imageService from "../image.js";
import { decodeStrictBase64, decodeUtf8, encodeUtf8 } from "../utils/binary.js";
import { escapeHtml } from "../utils/index.js";

/**
 * A converted RNote document, which `serializeRnote()` turns into the content of a handwriting
 * note. `skipped` counts the elements of each kind the note cannot hold.
 */
export interface RnoteConversion {
    paper: string;
    /** The JSON of each stroke, in drawing order. */
    strokes: string[];
    images: RnoteImage[];
    texts: RnoteTextBox[];
    skipped: Record<string, number>;
}

/**
 * A PNG or an SVG and the rectangle it covers, in world units, turned around its middle by
 * `rotation` degrees clockwise.
 */
export interface RnoteImage {
    data: Uint8Array;
    extension: "png" | "svg";
    x: number;
    y: number;
    width: number;
    height: number;
    rotation?: number;
}

/** A text box with a font size, in world units. */
export type RnoteTextBox = SerializedTextBox & { s: number };

/**
 * Converts an RNote document (`.rnote`, gzipped JSON) to the parts of a handwriting note. The pen
 * strokes and the shapes become strokes, the images become images and the text boxes become text
 * boxes. A vector image, such as a page of a PDF, stays an SVG. RNote measures in pixels at 96
 * dpi, as a handwriting note does, so positions are kept. Returns `undefined` for a file that is
 * not an RNote document or that holds none of these.
 */
export function convertRnote(file: Uint8Array): RnoteConversion | undefined {
    const read = readSnapshot(file);
    if (!read) return undefined;
    const { snapshot, components } = read;

    const chrono: unknown[] = Array.isArray(snapshot.chrono_components) ? snapshot.chrono_components : [];
    const strokes: Ordered<string>[] = [];
    const images: Ordered<RnoteImage>[] = [];
    const texts: Ordered<Omit<RnoteTextBox, "id">>[] = [];
    const skipped: Record<string, number> = {};
    for (const [ index, component ] of components.entries()) {
        const record = asRecord(asRecord(component)?.value);
        if (!record) continue;
        const [ kind ] = Object.keys(record);
        const value = asRecord(record[kind]);
        const time = asRecord(asRecord(chrono[index])?.value)?.t;
        const order = isFiniteNumber(time) ? time : index;

        const stroke = value && convertStroke(kind, value);
        const image = value && convertImage(kind, value);
        const text = value && kind === "textstroke" ? convertText(value) : undefined;
        if (stroke) {
            strokes.push({ order, item: JSON.stringify(stroke) });
        } else if (image) {
            images.push({ order, item: image });
        } else if (text) {
            texts.push({ order, item: text });
        } else {
            skipped[kind] = (skipped[kind] ?? 0) + 1;
        }
    }
    if (!strokes.length && !images.length && !texts.length) return undefined;

    // A document converted from OneNote holds its title twice, as two text boxes at one place.
    const seen = new Set<string>();
    const uniqueTexts = inOrder(texts).filter(({ x, y, html }) => {
        const key = `${x},${y},${html}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });

    // RNote saves the background either in `document.config` or in `document` itself.
    const document = asRecord(snapshot.document);
    const background = asRecord(asRecord(document?.config)?.background) ?? asRecord(document?.background);
    return {
        paper: convertPaper(background?.pattern),
        strokes: inOrder(strokes),
        images: inOrder(images),
        texts: uniqueTexts.map((text, index) => ({ id: `rnote${index + 1}`, ...text })),
        skipped
    };
}

/**
 * Returns the content of the handwriting note of `conversion`. `imageUrls` holds the URL that
 * serves each of its images, which must match the client's `IMAGE_URL_PATTERN`. An image without
 * a URL is left out.
 */
export function serializeRnote(
    { paper, strokes, images, texts }: RnoteConversion, imageUrls: (string | undefined)[] = []
) {
    const savedImages: SerializedImage[] = [];
    for (const [ index, { x, y, width, height, rotation } ] of images.entries()) {
        const url = imageUrls[index];
        if (url) savedImages.push({ url, x, y, w: width, h: height, ...(rotation && { r: rotation }) });
    }
    return serializeImportedHandwriting({ paper, strokes, images: savedImages, texts });
}

/** The extension of an RNote document. */
export const RNOTE_EXTENSION = ".rnote";

/** Whether the file at `path` is an RNote document by its name. */
export function isRnoteFile(path: string) {
    return path.toLowerCase().endsWith(RNOTE_EXTENSION);
}

/**
 * Saves the images of `conversion` as image attachments of `note` and returns the content of the
 * note, whose images refer to the attachments.
 */
export function saveRnoteImages(note: BNote, conversion: RnoteConversion, shrinkImages: boolean) {
    const urls = conversion.images.map(({ data, extension }, index) => {
        const name = `image${index + 1}.${extension}`;
        const { attachmentId, title } =
            imageService.saveImageToAttachment(note.noteId, data, name, shrinkImages);
        return attachmentId && `api/attachments/${attachmentId}/image/${encodeURIComponent(title)}`;
    });
    return serializeRnote(conversion, urls);
}

type JsonRecord = Record<string, unknown>;

/** A converted element and its place in the drawing order. */
interface Ordered<T> {
    order: number;
    item: T;
}

function inOrder<T>(items: Ordered<T>[]) {
    return items.sort((a, b) => a.order - b.order).map(({ item }) => item);
}

/** The only pixel format of an image that `convertImage()` reads. */
const PREMULTIPLIED_RGBA = "R8g8b8a8Premultiplied";
/** The font size of a text box that holds none, as in RNote. */
const DEFAULT_FONT_SIZE = 32;

const GZIP_MAGIC = [ 0x1f, 0x8b ];

function readSnapshot(file: Uint8Array) {
    if (file[0] !== GZIP_MAGIC[0] || file[1] !== GZIP_MAGIC[1]) return undefined;
    let parsed: unknown;
    try {
        parsed = JSON.parse(decodeUtf8(gunzipSync(file)));
    } catch {
        return undefined;
    }
    const snapshot = asRecord(asRecord(asRecord(parsed)?.data)?.engine_snapshot);
    const components: unknown = snapshot?.stroke_components;
    return snapshot && Array.isArray(components) ? { snapshot, components: components as unknown[] } : undefined;
}

function convertStroke(kind: string, stroke: JsonRecord): SerializedStroke | undefined {
    if (kind === "brushstroke") return convertBrushStroke(stroke);
    if (kind === "shapestroke") return convertShapeStroke(stroke);
    return undefined;
}

function convertBrushStroke(stroke: JsonRecord): SerializedStroke | undefined {
    const style = firstValue(stroke.style);
    const path = asRecord(stroke.path);
    if (!style || !path || !Array.isArray(path.segments)) return undefined;

    // Each segment is a line or a curve to its `end`; a curve is followed through its ends.
    const elements = [ path.start, ...path.segments.map((segment) => firstValue(segment)?.end) ];
    const positions: number[][] = [];
    const widths: number[] = [];
    for (const element of elements) {
        const position = asPosition(asRecord(element)?.pos);
        if (!position) continue;
        positions.push(position);
        widths.push(getWidthShare(style.pressure_curve, asRecord(element)?.pressure));
    }
    if (!widths.length) return undefined;

    const width = isFiniteNumber(style.stroke_width) ? style.stroke_width : 2;
    const look = convertColor(style.stroke_color);
    if (!look) return undefined;

    // The highlighter has one width, and so has a stroke drawn at one pressure.
    if (look.t || widths.every((share) => share === widths[0])) {
        const points = positions.flatMap(([ x, y ]) => [ x, y, EVEN_PRESSURE ]);
        let widest = 0;
        for (const share of widths) widest = Math.max(widest, share);
        return buildImportedStroke(look, width * widest, 0, points);
    }
    // At a sensitivity of 100, a stroke is as wide as twice its size times the pressure.
    const points = positions.flatMap(([ x, y ], index) => [ x, y, widths[index] ]);
    return buildImportedStroke(look, width / 2, 100, points);
}

function convertShapeStroke(stroke: JsonRecord): SerializedStroke | undefined {
    const style = firstValue(stroke.style);
    const shape = asRecord(stroke.shape);
    const look = convertColor(style?.stroke_color);
    if (!style || !shape || !look) return undefined;

    const points = getShapePoints(shape);
    if (!points) return undefined;
    const width = isFiniteNumber(style.stroke_width) ? style.stroke_width : 2;
    return buildImportedStroke(look, width, 0, points);
}

/**
 * Returns the points of a stroke along a shape of RNote's shape tool, or `undefined` for a shape
 * it cannot read. A filled shape keeps only its outline.
 */
function getShapePoints(shape: JsonRecord): number[] | undefined {
    const line = asRecord(shape.line);
    if (line) {
        const start = asPosition(line.start);
        const end = asPosition(line.end);
        if (!start || !end) return undefined;
        return lineToPoints({ fromX: start[0], fromY: start[1], toX: end[0], toY: end[1] }, EVEN_PRESSURE);
    }

    const cubic = asRecord(shape.cubbez);
    const quadratic = asRecord(shape.quadbez);
    if (cubic || quadratic) {
        const controls = cubic
            ? [ cubic.start, cubic.cp1, cubic.cp2, cubic.end ].map(asPosition)
            : [ quadratic?.start, quadratic?.cp, quadratic?.end ].map(asPosition);
        return controls.every(Boolean) ? bezierToPoints(controls as number[][]) : undefined;
    }

    const arrow = asRecord(shape.arrow);
    if (arrow) {
        const start = asPosition(arrow.start);
        const tip = asPosition(arrow.tip);
        return start && tip ? arrowToPoints(start, tip) : undefined;
    }

    const polyline = asRecord(shape.polyline);
    const polygon = asRecord(shape.polygon);
    const outline = polyline ?? polygon;
    if (outline) {
        const path = Array.isArray(outline.path) ? outline.path : [];
        const vertices = [ outline.start, ...path ].map(asPosition);
        if (vertices.length < 2 || !vertices.every(Boolean)) return undefined;
        return polyline
            ? pathToPoints(vertices as number[][], EVEN_PRESSURE)
            : polygonToPoints(vertices as number[][], EVEN_PRESSURE);
    }

    const ellipse = asRecord(shape.ellipse);
    if (ellipse) {
        const radii = asPosition(ellipse.radii);
        const affine = asRecord(ellipse.transform)?.affine;
        if (!radii || !radii[0] || !radii[1] || !Array.isArray(affine)) return undefined;
        return affine.every(isFiniteNumber) ? ellipseToPoints(radii, affine) : undefined;
    }

    const rect = asRecord(shape.rect);
    const extents = asPosition(asRecord(rect?.cuboid)?.half_extents);
    const affine = asRecord(rect?.transform)?.affine;
    if (!extents || !extents[0] || !extents[1] || !Array.isArray(affine) || !affine.every(isFiniteNumber)) {
        return undefined;
    }
    // The 3x3 matrix is stored a column at a time.
    const [ a, b, , c, d, , tx, ty ] = affine;
    const corners = [ [ -1, -1 ], [ 1, -1 ], [ 1, 1 ], [ -1, 1 ] ].map(([ signX, signY ]) => {
        const x = signX * extents[0];
        const y = signY * extents[1];
        return [ a * x + c * y + tx, b * x + d * y + ty ];
    });
    return polygonToPoints(corners, EVEN_PRESSURE);
}

/**
 * Returns the points of a stroke along the Bézier curve of `controls`: its start, its one or two
 * control points and its end. The count of points is even, so one lies halfway along the curve.
 */
function bezierToPoints(controls: number[][]) {
    let length = 0;
    for (let i = 1; i < controls.length; i++) {
        const [ fromX, fromY ] = controls[i - 1];
        length += Math.hypot(controls[i][0] - fromX, controls[i][1] - fromY);
    }
    const steps = Math.max(MIN_CURVE_POINTS, Math.min(MAX_CURVE_POINTS, length / CURVE_STEP));
    const count = 2 * Math.ceil(steps / 2);
    const points: number[] = [];
    for (let step = 0; step <= count; step++) {
        // De Casteljau's algorithm: the curve's point is the last one left after interpolating
        // between neighboring points.
        let level = controls;
        while (level.length > 1) {
            level = level.slice(1).map(([ x, y ], i) => [
                level[i][0] + (x - level[i][0]) * step / count,
                level[i][1] + (y - level[i][1]) * step / count
            ]);
        }
        points.push(level[0][0], level[0][1], EVEN_PRESSURE);
    }
    return points;
}

/**
 * Returns the points of a stroke along an arrow from `start` to `tip`: the shaft, one barb, and by
 * way of the tip again the other. Each barb is at `ARROW_BARB_ANGLE` to the shaft and
 * `ARROW_BARB_LENGTH` long, or half the shaft where that is shorter.
 */
function arrowToPoints([ fromX, fromY ]: number[], [ toX, toY ]: number[]) {
    const shaft = Math.hypot(toX - fromX, toY - fromY);
    if (!shaft) return undefined;
    const length = Math.min(ARROW_BARB_LENGTH, shaft / 2);
    const shaftAngle = Math.atan2(fromY - toY, fromX - toX);
    const barb = (side: number) => {
        const angle = shaftAngle + side * ARROW_BARB_ANGLE;
        return [ toX + length * Math.cos(angle), toY + length * Math.sin(angle) ];
    };
    const vertices = [ [ fromX, fromY ], [ toX, toY ], barb(-1), [ toX, toY ], barb(1) ];
    return pathToPoints(vertices, EVEN_PRESSURE);
}

/**
 * Returns the points of a closed stroke around an ellipse of `radii` around the origin, placed by
 * the 3x3 `affine` matrix, which is stored a column at a time.
 */
function ellipseToPoints([ radiusX, radiusY ]: number[], affine: number[]) {
    const [ a, b, , c, d, , tx, ty ] = affine;
    const longest = Math.max(
        Math.abs(radiusX) * Math.hypot(a, b), Math.abs(radiusY) * Math.hypot(c, d)
    );
    const steps = Math.ceil(2 * Math.PI * longest / CURVE_STEP);
    const count = Math.max(MIN_ELLIPSE_POINTS, Math.min(MAX_CURVE_POINTS, steps));
    const points: number[] = [];
    for (let step = 0; step <= count; step++) {
        const x = radiusX * Math.cos(2 * Math.PI * step / count);
        const y = radiusY * Math.sin(2 * Math.PI * step / count);
        points.push(a * x + c * y + tx, b * x + d * y + ty, EVEN_PRESSURE);
    }
    return points;
}

/** The distance between the points of a curve or an ellipse, in world units, and their bounds. */
const CURVE_STEP = 4;
const MIN_CURVE_POINTS = 8;
const MIN_ELLIPSE_POINTS = 24;
const MAX_CURVE_POINTS = 200;
/** The longest barb of an arrow, in world units, and its angle to the shaft. */
const ARROW_BARB_LENGTH = 32;
const ARROW_BARB_ANGLE = Math.PI / 4;

/**
 * Returns a text box whose text starts where it does in the document, as one paragraph. Its line
 * breaks are kept, and so are its italic, bold, underlined and struck-through runs. Its color and
 * the colors of its ranges become spans that carry the color both as `color` and as `--tn-color`,
 * so it adapts to the theme. Black text takes the theme's text color. The box keeps the font size,
 * and one without a width is as wide as its longest line at that size.
 */
function convertText(stroke: JsonRecord): Omit<RnoteTextBox, "id"> | undefined {
    const { text } = stroke;
    const affine = asRecord(stroke.transform)?.affine;
    if (typeof text !== "string" || !text.trim() || !Array.isArray(affine) || !affine.every(isFiniteNumber)) {
        return undefined;
    }
    const style = asRecord(stroke.text_style);
    const baseFormat: TextFormat = { color: toHex(style?.color), ...readFormat(style ?? {}) };

    // The ranges count the bytes of the UTF-8 text, and a later one overrides an earlier one.
    const ranges: { start: number, end: number, format: Partial<TextFormat> }[] = [];
    const attributes = style?.ranged_text_attributes;
    for (const attribute of Array.isArray(attributes) ? attributes : []) {
        const range = asRecord(asRecord(attribute)?.range);
        const values = asRecord(asRecord(attribute)?.attribute);
        if (!range || !values || !isFiniteNumber(range.start) || !isFiniteNumber(range.end)) continue;
        const format: Partial<TextFormat> = readFormat(values);
        if ("text_color" in values) format.color = toHex(values.text_color);
        ranges.push({ start: range.start, end: range.end, format });
    }

    const runs: { format: TextFormat, key: string, text: string }[] = [];
    let byte = 0;
    for (const character of text) {
        let format = baseFormat;
        for (const range of ranges) {
            if (byte >= range.start && byte < range.end) format = { ...format, ...range.format };
        }
        const key = JSON.stringify([ format.color, format.bold, format.italic, format.underline, format.strikethrough ]);
        const last = runs.at(-1);
        if (last && last.key === key) {
            last.text += character;
        } else {
            runs.push({ format, key, text: character });
        }
        byte += encodeUtf8(character).length;
    }

    // Runs of one color share a span, so the formatting of its parts nests inside it.
    const colorRuns: { color: string | undefined, html: string }[] = [];
    for (const { format, text } of runs) {
        let html = text.split(/\r\n|\r|\n/).map(escapeHtml).join("<br>");
        for (const [ property, tag ] of FORMAT_TAGS) {
            if (format[property]) html = `<${tag}>${html}</${tag}>`;
        }
        const last = colorRuns.at(-1);
        if (last && last.color === format.color) {
            last.html += html;
        } else {
            colorRuns.push({ color: format.color, html });
        }
    }
    const html = colorRuns.map(({ color, html }) => (
        color ? colorSpan(color, html) : html
    )).join("");

    // RNote can stretch a box more one way than the other, which a text box cannot. The font size
    // follows the smaller stretch, so the text takes no more lines and no taller ones than in RNote.
    // A box stretched after it was turned is also sheared, so its height is measured across the
    // baseline: the area of the matrix over the stretch along the baseline.
    const scaleX = Math.hypot(affine[0], affine[1]);
    const scaleY = scaleX && Math.abs(affine[0] * affine[4] - affine[1] * affine[3]) / scaleX;
    const fontSize = isFiniteNumber(style?.font_size) && style.font_size > 0 ? style.font_size : DEFAULT_FONT_SIZE;
    const maxWidth = style?.max_width;
    const width = isFiniteNumber(maxWidth) && maxWidth > 0 ? maxWidth : estimateTextWidth(text, fontSize);
    // The text starts at the origin of the matrix, and the box turns around its corner, which lies
    // the padding before the text along the turned sides of the box.
    const rotation = getRotation(affine);
    const cos = Math.cos(rotation * Math.PI / 180);
    const sin = Math.sin(rotation * Math.PI / 180);
    const { x: padX, y: padY } = TEXT_BOX_PADDING;
    return {
        x: affine[6] - (padX * cos - padY * sin),
        y: affine[7] - (padX * sin + padY * cos),
        w: getTextBoxWidth(width * scaleX),
        s: fontSize * Math.min(scaleX, scaleY),
        ...(rotation && { r: rotation }),
        html: `<p>${html}</p>`
    };
}

/** The formatting of a run of text that a text box keeps. */
interface TextFormat {
    color?: string;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strikethrough?: boolean;
}

/** The element of each format, from the innermost to the outermost. */
const FORMAT_TAGS = [
    [ "italic", "i" ], [ "strikethrough", "s" ], [ "underline", "u" ], [ "bold", "strong" ]
] as const;
/** The lightest font weight that is bold, as in CSS. RNote's regular weight is 500. */
const BOLD_WEIGHT = 600;

/**
 * Returns the formats that a text style or a ranged attribute sets, leaving out those it does not
 * mention, so a range overrides only what it sets.
 */
function readFormat(values: JsonRecord): Omit<TextFormat, "color"> {
    const format: Omit<TextFormat, "color"> = {};
    if (isFiniteNumber(values.font_weight)) format.bold = values.font_weight >= BOLD_WEIGHT;
    if (typeof values.font_style === "string") format.italic = values.font_style === "italic";
    if (typeof values.underline === "boolean") format.underline = values.underline;
    if (typeof values.strikethrough === "boolean") format.strikethrough = values.strikethrough;
    return format;
}

/** Returns an image of RNote, a bitmap or a vector image, or `undefined` for another component. */
function convertImage(kind: string, image: JsonRecord): RnoteImage | undefined {
    if (kind === "bitmapimage") return convertBitmapImage(image);
    if (kind === "vectorimage") return convertVectorImage(image);
    return undefined;
}

/**
 * Returns a vector image as its SVG and the rectangle it covers in the document. RNote keeps each
 * page of an imported PDF as one, with its text as outlines.
 */
function convertVectorImage(image: JsonRecord): RnoteImage | undefined {
    const svg = image.svg_data;
    if (typeof svg !== "string" || !SVG_START.test(svg)) return undefined;
    const rectangle = getImageRectangle(image.rectangle);
    return rectangle && { data: encodeUtf8(svg), extension: "svg", ...rectangle };
}

/**
 * Returns a bitmap image as a PNG and the rectangle it covers in the document. RNote stores the
 * pixels as premultiplied RGBA.
 */
function convertBitmapImage(image: JsonRecord): RnoteImage | undefined {
    const pixels = asRecord(image.image);
    const width = pixels?.pixel_width;
    const height = pixels?.pixel_height;
    if (!pixels || typeof pixels.data !== "string" || pixels.memory_format !== PREMULTIPLIED_RGBA
        || !isFiniteNumber(width) || !isFiniteNumber(height) || width < 1 || height < 1) {
        return undefined;
    }
    const rectangle = getImageRectangle(image.rectangle);
    if (!rectangle) return undefined;

    const data = decodeStrictBase64(pixels.data);
    if (data?.length !== width * height * 4) return undefined;
    return { data: encodePng(data, width, height), extension: "png", ...rectangle };
}

/**
 * Returns the rectangle that an image of RNote covers, which stretches the picture when it has
 * another shape, and its rotation around its middle.
 */
function getImageRectangle(value: unknown) {
    const rectangle = asRecord(value);
    const extents = asPosition(asRecord(rectangle?.cuboid)?.half_extents);
    const affine = asRecord(rectangle?.transform)?.affine;
    if (!extents || !Array.isArray(affine) || !affine.every(isFiniteNumber)) return undefined;

    // The 3x3 matrix is stored a column at a time.
    const [ a, b, , c, d, , tx, ty ] = affine;
    const halfWidth = Math.abs(extents[0]) * Math.hypot(a, b);
    const halfHeight = Math.abs(extents[1]) * Math.hypot(c, d);
    if (!(halfWidth > 0) || !(halfHeight > 0)) return undefined;
    const rotation = getRotation(affine);
    return {
        x: tx - halfWidth, y: ty - halfHeight, width: 2 * halfWidth, height: 2 * halfHeight,
        ...(rotation && { rotation })
    };
}

/**
 * Returns the rotation of a 3x3 matrix of RNote, stored a column at a time, in degrees clockwise
 * on the screen, or 0 for none.
 */
function getRotation([ a, b ]: number[]) {
    const degrees = Math.atan2(b, a) * 180 / Math.PI;
    return Math.abs(degrees) < 0.005 ? 0 : degrees;
}

/** The start of an SVG document: its root element, after an optional XML declaration. */
const SVG_START = /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/;

/** Encodes premultiplied RGBA pixels as a PNG of straight RGBA, each row unfiltered. */
function encodePng(premultiplied: Uint8Array, width: number, height: number) {
    const rowLength = width * 4 + 1;
    const rows = new Uint8Array(height * rowLength);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width * 4; x += 4) {
            const from = y * width * 4 + x;
            const to = y * rowLength + 1 + x;
            const alpha = premultiplied[from + 3];
            for (let channel = 0; channel < 3; channel++) {
                const value = premultiplied[from + channel];
                rows[to + channel] = alpha === 0 || alpha === 255
                    ? value
                    : Math.min(255, Math.round(value * 255 / alpha));
            }
            rows[to + 3] = alpha;
        }
    }

    const header = new Uint8Array(13);
    const view = new DataView(header.buffer);
    view.setUint32(0, width);
    view.setUint32(4, height);
    // A bit depth of 8, the RGBA color type, and the default compression, filter and interlace.
    header.set([ 8, 6, 0, 0, 0 ], 8);

    const chunks = [ pngChunk("IHDR", header), pngChunk("IDAT", zlibSync(rows)), pngChunk("IEND", new Uint8Array()) ];
    const png = new Uint8Array(PNG_SIGNATURE.length + chunks.reduce((total, chunk) => total + chunk.length, 0));
    png.set(PNG_SIGNATURE);
    let offset = PNG_SIGNATURE.length;
    for (const chunk of chunks) {
        png.set(chunk, offset);
        offset += chunk.length;
    }
    return png;
}

const PNG_SIGNATURE = [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ];

/** Returns a PNG chunk: the length of `data`, the type, `data`, and the CRC-32 of the type and `data`. */
function pngChunk(type: string, data: Uint8Array) {
    const chunk = new Uint8Array(12 + data.length);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) {
        chunk[4 + i] = type.charCodeAt(i);
    }
    chunk.set(data, 8);
    const table = getCrcTable();
    let crc = 0xffffffff;
    for (let i = 4; i < 8 + data.length; i++) {
        crc = table[(crc ^ chunk[i]) & 0xff] ^ (crc >>> 8);
    }
    view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
    return chunk;
}

let crcTable: Uint32Array | undefined;

function getCrcTable() {
    if (!crcTable) {
        crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) {
                c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            }
            crcTable[n] = c;
        }
    }
    return crcTable;
}

/** The share of its full width that a stroke has at `pressure`, under one of RNote's pressure curves. */
function getWidthShare(curve: unknown, pressure: unknown) {
    const clamped = isFiniteNumber(pressure) ? Math.min(1, Math.max(0, pressure)) : 1;
    switch (curve) {
        case "const": return 1;
        case "sqrt": return Math.sqrt(clamped);
        case "cbrt": return Math.cbrt(clamped);
        case "pow2": return clamped ** 2;
        case "pow3": return clamped ** 3;
        default: return clamped;
    }
}

/**
 * Returns the tool and the color of a stroke, or `undefined` for one that cannot be seen. Black
 * ink takes the color of the text, which is left out of a saved stroke, and translucent ink is
 * the highlighter's.
 */
function convertColor(color: unknown): Pick<SerializedStroke, "t" | "c"> | undefined {
    const { a } = asRecord(color) ?? {};
    const alpha = isFiniteNumber(a) ? a : 1;
    if (alpha <= 0) return undefined;
    const hex = toHex(color);
    return {
        ...(alpha < 1 && { t: "h" as const }),
        ...(hex && { c: hex })
    };
}

/** Returns an RNote color as `#rrggbb`, or `undefined` for black and for no color. */
function toHex(color: unknown) {
    const { r, g, b } = asRecord(color) ?? {};
    if (!isFiniteNumber(r) || !isFiniteNumber(g) || !isFiniteNumber(b)) return undefined;
    const channels = [ r, g, b ].map((channel) => Math.round(Math.min(1, Math.max(0, channel)) * 255));
    const hex = `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    return hex === "#000000" ? undefined : hex;
}

function convertPaper(pattern: unknown) {
    if (typeof pattern !== "string") return "blank";
    if (pattern === "isometric_grid" || pattern === "isometric_dots") return pattern;
    if (pattern.includes("grid")) return "grid";
    if (pattern.includes("dots")) return "dots";
    if (pattern.includes("lines")) return "ruled";
    return "blank";
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function asRecord(value: unknown): JsonRecord | undefined {
    return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : undefined;
}

/** Returns the value of the only key of an object that stands for a Rust enum, such as `{ "lineto": { … } }`. */
function firstValue(value: unknown) {
    const record = asRecord(value);
    return record ? asRecord(Object.values(record)[0]) : undefined;
}

function asPosition(value: unknown): [ number, number ] | undefined {
    if (!Array.isArray(value)) return undefined;
    const [ x, y ] = value;
    return isFiniteNumber(x) && isFiniteNumber(y) ? [ x, y ] : undefined;
}
