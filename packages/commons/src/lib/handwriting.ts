/**
 * The latest version of the saved content, which this build reads and writes.
 * `parseInkDocument()` of the client reads any version up to it, and shows a note of a later
 * version read-only, as it cannot tell what a save would lose. Older builds keep the fields and the
 * objects they do not know, so a note is saved at the earliest version that shows it right:
 * `HANDWRITING_BASE_VERSION`, or a later one only for a note that older builds would show wrong.
 */
export const HANDWRITING_FORMAT_VERSION = 4;
/** The version of a note that holds nothing that a later version added. */
export const HANDWRITING_BASE_VERSION = 2;
/** The version of a note with a rotated image or box, which builds before it draw upright. */
export const ROTATED_OBJECT_VERSION = 3;
/** The version of a note with a cropped image, which builds before it draw whole. */
export const CROPPED_IMAGE_VERSION = 4;

/**
 * What every object in the `objects` of a saved handwriting note holds. The objects are in
 * drawing order, the first one at the bottom.
 */
export interface SerializedObject {
    /** Tells the objects of a note apart, and stays the same for as long as the object exists. */
    id: string;
    /** When the object was made, in milliseconds since the Unix epoch. Left out when unknown. */
    at?: number;
}

/**
 * A stroke in the saved content of a handwriting note, as the client's `serializeStroke()` writes
 * it and its `parseInkDocument()` reads it. A stroke is an object without `o`. An importer leaves
 * out the `id`, which `serializeImportedHandwriting()` gives.
 */
export interface SerializedStroke extends Partial<SerializedObject> {
    /** `"h"` for the highlighter; the pen is left out. */
    t?: "h";
    /** The color, left out for ink in the text color of the theme. */
    c?: string;
    w: number;
    /** `1` when the pressure is simulated. */
    s?: 1;
    /** The pressure sensitivity from 0 to 100, left out for the default one. */
    k?: number;
    /**
     * The `id` of the stroke that this one is a piece of. The pieces of a highlighter stroke that
     * the eraser cut are saved as strokes of their own that share it, and read back as one stroke.
     */
    g?: string;
    /**
     * Flat `x, y, pressure` triples: positions in tenths of a world unit and the pressure between
     * 0 and 255. Every triple after the first holds the difference from the previous one.
     */
    p: number[];
}

/** An image of a handwriting note, which is saved as an object whose `o` is `"image"`. */
export interface SerializedImage {
    /** Where the attachment holding the picture is served from: `api/attachments/{id}/image/{title}`. */
    url: string;
    x: number;
    y: number;
    w: number;
    h: number;
    /** The rotation around the middle of the image, in degrees clockwise, left out for none. */
    r?: number;
    /**
     * The part of the picture that the image shows, as `[x, y, width, height]` in shares of the
     * width and the height of the picture, left out for the whole picture. `x, y, w, h` place
     * that part.
     */
    c?: number[];
}

/** The part of a picture that an image shows, in shares of the width and the height of the picture. */
export interface ImageCrop {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** The precision of a saved crop: a hundred-thousandth of the picture. */
const CROP_SCALE = 100_000;

/**
 * Returns the crop saved as the `c` of an image, or `undefined` when it cannot be read or shows the
 * whole picture.
 */
export function parseImageCrop(saved: unknown) {
    if (!Array.isArray(saved) || saved.length !== 4 || !saved.every(isFiniteNumber)) return undefined;
    const [ x, y, width, height ] = saved;
    return normalizeImageCrop({ x, y, width, height });
}

/**
 * Returns `crop` cut at the edges of the picture, or `undefined` when it shows nothing or, to the
 * precision of a saved crop, the whole picture.
 */
export function normalizeImageCrop({ x, y, width, height }: ImageCrop): ImageCrop | undefined {
    const left = Math.min(1, Math.max(0, x));
    const top = Math.min(1, Math.max(0, y));
    const shownWidth = Math.min(width - (left - x), 1 - left);
    const shownHeight = Math.min(height - (top - y), 1 - top);
    if (!(shownWidth > 0 && shownHeight > 0)) return undefined;
    const edges = [ left, top, 1 - left - shownWidth, 1 - top - shownHeight ];
    const isWhole = edges.every((edge) => edge * CROP_SCALE < 0.5);
    return isWhole ? undefined : { x: left, y: top, width: shownWidth, height: shownHeight };
}

/** Returns the `c` of an image that shows `crop` of its picture, or `undefined` for the whole picture. */
export function serializeImageCrop(crop: ImageCrop | undefined) {
    const normalized = crop && normalizeImageCrop(crop);
    if (!normalized) return undefined;
    const { x, y, width, height } = normalized;
    return [ x, y, width, height ].map((value) => Math.round(value * CROP_SCALE) / CROP_SCALE);
}

/** A text box of a handwriting note, which is saved as an object whose `o` is `"text"`. */
export interface SerializedTextBox {
    id: string;
    x: number;
    y: number;
    w: number;
    /** The font size, left out for the font size of text notes. */
    s?: number;
    /** The rotation around the top left corner, in degrees clockwise, left out for none. */
    r?: number;
    html: string;
}

/**
 * The space between the edge of a text box and its text, across and down, in world units. It must
 * match the padding of `.handwriting-text-box` in the client's Handwriting.css.
 */
export const TEXT_BOX_PADDING = { x: 8, y: 4 };
/** The narrowest text box, in world units. */
export const MIN_TEXT_BOX_WIDTH = 80;

/**
 * What an imported element keeps of the linear part of the matrix that places it, given as its two
 * columns `(a, b)` and `(c, d)`: the rotation of its first axis, in degrees clockwise on the screen
 * (0 for none); the stretch along each axis; and the stretch across the first axis, which a matrix
 * with shear makes smaller than the stretch along the second one. A handwriting note shows no shear.
 */
export function readImportedTransform(a: number, b: number, c: number, d: number) {
    const degrees = Math.atan2(b, a) * 180 / Math.PI;
    const scaleX = Math.hypot(a, b);
    return {
        rotation: Math.abs(degrees) < 0.005 ? 0 : degrees,
        scaleX,
        scaleY: Math.hypot(c, d),
        scaleAcross: scaleX && Math.abs(a * d - b * c) / scaleX
    };
}

/**
 * Returns the top left corner of a text box whose text starts at `x, y` and which is turned by
 * `rotation` degrees around that corner: `TEXT_BOX_PADDING` before the text, along its sides.
 */
export function getTextBoxCorner(x: number, y: number, rotation: number) {
    const cos = Math.cos(rotation * Math.PI / 180);
    const sin = Math.sin(rotation * Math.PI / 180);
    const { x: padX, y: padY } = TEXT_BOX_PADDING;
    return { x: x - (padX * cos - padY * sin), y: y - (padX * sin + padY * cos) };
}

/**
 * The size of a page (A4 at 96 dpi) and the gap between two pages, in world units. A note laid out
 * in pages is a column of sheets `PAGE_GAP` apart, each centered on the middle of an A4 sheet.
 */
export const PAGE_WIDTH = 794;
export const PAGE_HEIGHT = 1123;
export const PAGE_GAP = 24;

/** A sheet of an imported note, in world units, with the page of a PDF attachment that lies on it, if any. */
export interface ImportedSheet {
    width: number;
    height: number;
    /** The URL of the PDF, `api/attachments/{id}/open`, and its page, counted from zero. */
    source?: { url: string, page: number };
}

/** The parts of a handwriting note that an importer builds. */
export interface ImportedHandwriting {
    paper: string;
    /** Whether the note is drawn in light colors in a dark theme too, its PDF pages as they are (_Always light_). */
    lightPaper?: boolean;
    /** The JSON of each `SerializedStroke`, in drawing order. */
    strokes: string[];
    images?: SerializedImage[];
    texts?: SerializedTextBox[];
    /** The size of each page of a note laid out in pages, in world units. Left out for a canvas without bounds. */
    sheets?: ImportedSheet[];
}

/**
 * Returns the content of a handwriting note, as the client's `parseInkDocument()` reads it: a
 * column of the `sheets` given, or a canvas without bounds. The images lie at the bottom, then
 * the strokes, then the text boxes, which is how the client shows them. Positions and sizes are
 * rounded to the precision of a saved stroke. The images and the strokes are numbered for their `id`.
 */
export function serializeImportedHandwriting({ paper, lightPaper, strokes, images = [], texts = [], sheets }: ImportedHandwriting) {
    const round = (value: number) => Math.round(value * POSITION_SCALE) / POSITION_SCALE;
    const turn = (r: number | undefined) => {
        const degrees = r ? Math.round(r * 100) / 100 : 0;
        return degrees ? { r: degrees } : {};
    };
    const crops = images.map(({ c }) => serializeImageCrop(parseImageCrop(c)));
    const objects = [
        ...images.map(({ url, x, y, w, h, r }, index) => JSON.stringify({
            o: "image", id: `i${index + 1}`, url, x: round(x), y: round(y), w: round(w), h: round(h), ...turn(r),
            ...(crops[index] && { c: crops[index] })
        })),
        ...strokes.map((stroke, index) => `{"id":"s${index + 1}",${stroke.slice(1)}`),
        ...texts.map(({ id, x, y, w, s, r, html }) => JSON.stringify({
            o: "text", id, x: round(x), y: round(y), w: round(w),
            ...(s !== undefined && { s: round(s) }), ...turn(r), html
        }))
    ];
    const isTurned = [ ...images, ...texts ].some(({ r }) => "r" in turn(r));
    const version = getSavedVersion(isTurned, crops.some(Boolean));
    const layout = sheets ? `"layout":"pages",${serializeSheets(sheets, round)}` : `"layout":"infinite"`;
    return `{"version":${version},"paper":${JSON.stringify(paper)},${lightPaper ? `"lightPaper":true,` : ""}${layout},`
        + `"objects":[${objects.join(",")}]}`;
}

/** Returns the version that a note is saved at, from whether it holds a rotated object or a cropped image. */
export function getSavedVersion(hasRotation: boolean, hasCrop: boolean) {
    if (hasCrop) return CROPPED_IMAGE_VERSION;
    return hasRotation ? ROTATED_OBJECT_VERSION : HANDWRITING_BASE_VERSION;
}

/**
 * Returns the `pdfs` and the `sheets` of a note laid out in pages: each sheet as its size, followed
 * by the index of its PDF in `pdfs` and the page when a page of a PDF lies on it.
 */
function serializeSheets(sheets: ImportedSheet[], round: (value: number) => number) {
    const pdfs: string[] = [];
    const saved = sheets.map(({ width, height, source }) => {
        if (!source) return [ round(width), round(height) ];
        if (!pdfs.includes(source.url)) pdfs.push(source.url);
        return [ round(width), round(height), pdfs.indexOf(source.url), source.page ];
    });
    return `${pdfs.length ? `"pdfs":${JSON.stringify(pdfs)},` : ""}"sheets":${JSON.stringify(saved)}`;
}

/** The pressure of an imported stroke whose width does not follow the pressure. */
export const EVEN_PRESSURE = 0.5;
/** The width of a character of imported text, as a share of its font size. */
const CHARACTER_WIDTH = 0.6;

/**
 * Builds an imported stroke from flat `x, y, pressure` triples in world units, without its
 * repeated points, or returns `undefined` for a stroke of no width. At a `sensitivity` of 100, a
 * stroke is as wide as twice its `size` times the pressure.
 */
export function buildImportedStroke(
    look: Pick<SerializedStroke, "t" | "c">, size: number, sensitivity: number, points: number[]
): SerializedStroke | undefined {
    if (!(size > 0)) return undefined;
    return {
        ...look,
        w: Math.min(MAX_STROKE_SIZE, Math.round(size * 100) / 100),
        // The highlighter ignores the sensitivity.
        ...(!look.t && { k: sensitivity }),
        p: encodePoints(dropRepeatedPoints(points))
    };
}

/** Estimates how wide `text` is at `fontSize`: its longest line, in characters of an average width. */
export function estimateTextWidth(text: string, fontSize: number) {
    let longestLine = 0;
    for (const line of text.split(/\r\n|\r|\n/)) {
        longestLine = Math.max(longestLine, line.length);
    }
    return longestLine * fontSize * CHARACTER_WIDTH;
}

/** Returns the width of a text box that holds text `textWidth` wide, with its padding. */
export function getTextBoxWidth(textWidth: number) {
    return Math.max(MIN_TEXT_BOX_WIDTH, textWidth + 2 * TEXT_BOX_PADDING.x);
}

/**
 * Wraps the HTML of a text box in a span of `color`, which carries it both as `color` and as
 * `--tn-color` so that it adapts to the theme.
 */
export function colorSpan(color: string, html: string) {
    return `<span style="color:${color};--tn-color:${color};">${html}</span>`;
}

/** How many steps a world unit is divided into in a saved stroke. */
export const POSITION_SCALE = 10;
const PRESSURE_SCALE = 255;
/** The widest stroke a document can hold: the highlighter at its largest thickness. */
export const MAX_STROKE_SIZE = 60;

/** Returns the `p` of a saved stroke from flat `x, y, pressure` triples in world units. */
export function encodePoints(points: number[]) {
    const encoded: number[] = [];
    let previous = [ 0, 0, 0 ];
    for (let i = 0; i + 2 < points.length; i += 3) {
        const current = [
            Math.round(points[i] * POSITION_SCALE),
            Math.round(points[i + 1] * POSITION_SCALE),
            Math.round(points[i + 2] * PRESSURE_SCALE)
        ];
        encoded.push(current[0] - previous[0], current[1] - previous[1], current[2] - previous[2]);
        previous = current;
    }
    return encoded;
}

/**
 * Returns flat `x, y, pressure` triples without the points that fall on the one before them once
 * rounded to the precision of a saved stroke.
 */
export function dropRepeatedPoints(points: number[]) {
    const kept: number[] = [];
    let previousX: number | undefined;
    let previousY: number | undefined;
    for (let i = 0; i + 2 < points.length; i += 3) {
        const x = Math.round(points[i] * POSITION_SCALE);
        const y = Math.round(points[i + 1] * POSITION_SCALE);
        if (x === previousX && y === previousY) continue;
        kept.push(points[i], points[i + 1], points[i + 2]);
        previousX = x;
        previousY = y;
    }
    return kept;
}

/** Returns the points of a saved stroke, or `undefined` when one of its values is not a finite number. */
export function decodePoints(encoded: unknown[]) {
    const points: number[] = [];
    const current = [ 0, 0, 0 ];
    for (let i = 0; i + 2 < encoded.length; i += 3) {
        const [ dx, dy, dp ] = [ encoded[i], encoded[i + 1], encoded[i + 2] ];
        if (!isFiniteNumber(dx) || !isFiniteNumber(dy) || !isFiniteNumber(dp)) return undefined;
        current[0] += dx;
        current[1] += dy;
        current[2] += dp;
        if (!current.every(Number.isFinite)) return undefined;
        points.push(
            current[0] / POSITION_SCALE,
            current[1] / POSITION_SCALE,
            current[2] / PRESSURE_SCALE
        );
    }
    return points;
}

export interface Line {
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
}

/**
 * Returns the flat `x, y, pressure` triples of a stroke along `line` at one pressure, so at one
 * width. The point in the middle keeps the stroke out of the outline of a two-point stroke, which
 * gives its middle a pressure of its own.
 */
export function lineToPoints({ fromX, fromY, toX, toY }: Line, pressure: number): number[] {
    return [
        fromX, fromY, pressure,
        (fromX + toX) / 2, (fromY + toY) / 2, pressure,
        toX, toY, pressure
    ];
}

/**
 * Returns the flat `x, y, pressure` triples of a stroke around the closed polygon of `corners`, at
 * one pressure. The stroke starts and ends in the middle of the first side, where its two ends
 * make no corner.
 */
export function polygonToPoints(corners: number[][], pressure: number): number[] {
    const [ first, second ] = corners;
    const start = [ (first[0] + second[0]) / 2, (first[1] + second[1]) / 2 ];
    return pathToPoints([ start, ...corners.slice(1), first, start ], pressure);
}

/** The distance from a corner of a shape to the first point after it, in world units. */
const CORNER_STEP = 1;

/**
 * Returns the flat `x, y, pressure` triples of a stroke along the straight segments between
 * `vertices`, at one pressure. The client's `StrokeBuilder` moves each point only part of the way
 * to the next, which rounds a corner by about the distance between the points around it, so the
 * points lie `CORNER_STEP` from each vertex between two segments and twice as far apart with each
 * step away from it.
 */
export function pathToPoints(vertices: number[][], pressure: number): number[] {
    const points = [ vertices[0][0], vertices[0][1], pressure ];
    for (let index = 0; index + 1 < vertices.length; index++) {
        const [ fromX, fromY ] = vertices[index];
        const [ toX, toY ] = vertices[index + 1];
        const length = Math.hypot(toX - fromX, toY - fromY);
        if (!length) continue;
        const add = (distance: number) => points.push(
            fromX + (toX - fromX) * distance / length, fromY + (toY - fromY) * distance / length, pressure
        );
        const steps: number[] = [];
        for (let step = CORNER_STEP; step < length / 2; step *= 2) {
            steps.push(step);
        }

        if (index > 0) {
            for (const step of steps) {
                add(step);
            }
        }
        add(length / 2);
        if (index + 2 < vertices.length) {
            for (let i = steps.length - 1; i >= 0; i--) {
                add(length - steps[i]);
            }
        }
        add(length);
    }
    return points;
}

/**
 * The HSL lightness, from 0 to 1, under which ink is too dark for a dark theme, and from which it
 * is too light for a light one.
 */
const DARK_INK_MAX_LIGHTNESS = 0.5;
const LIGHT_INK_MIN_LIGHTNESS = 0.9;

/**
 * Returns the color that ink of `color` is drawn in: the color itself, or, when it would not show
 * up in the theme, its lightness mirrored by `reflectLightness()`. A dark theme mirrors dark ink,
 * and a light theme mirrors near-white ink. A color not written as `#rgb` or `#rrggbb` is
 * returned as it is.
 */
export function adaptInkColor(color: string, isDarkTheme: boolean) {
    const rgb = parseHexColor(color);
    if (!rgb) return color;
    const lightness = (Math.max(...rgb) + Math.min(...rgb)) / 2 / 255;
    const isHidden = isDarkTheme ? lightness < DARK_INK_MAX_LIGHTNESS : lightness >= LIGHT_INK_MIN_LIGHTNESS;
    return isHidden ? reflectRgb(rgb) : color;
}

/**
 * Returns `color` with its HSL lightness mirrored (L becomes 1 - L) and its hue and saturation
 * kept, as `#rrggbb`, or `undefined` for a color not written as `#rgb` or `#rrggbb`. Mirroring L
 * with H and S kept keeps the chroma, so each channel moves by the same `1 - max - min`.
 */
export function reflectLightness(color: string) {
    const rgb = parseHexColor(color);
    return rgb && reflectRgb(rgb);
}

/** Returns the red, green and blue of `rgb` with their HSL lightness mirrored, as `#rrggbb`. */
function reflectRgb(rgb: number[]) {
    const shift = 255 - Math.max(...rgb) - Math.min(...rgb);
    return `#${rgb.map((channel) => (channel + shift).toString(16).padStart(2, "0")).join("")}`;
}

/** Returns the red, green and blue of `#rgb` or `#rrggbb`, from 0 to 255. */
function parseHexColor(color: string) {
    const hex = /^#([\da-f]{3}|[\da-f]{6})$/i.exec(color.trim())?.[1];
    if (!hex) return undefined;
    const full = hex.length === 3 ? [ ...hex ].map((digit) => digit + digit).join("") : hex;
    return [ 0, 2, 4 ].map((start) => Number.parseInt(full.slice(start, start + 2), 16));
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}
