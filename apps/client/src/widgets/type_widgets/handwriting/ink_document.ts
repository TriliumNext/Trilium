import type { ImageCrop, SerializedStroke } from "@triliumnext/commons";
import {
    decodePoints, encodePoints, getSavedVersion, HANDWRITING_BASE_VERSION, HANDWRITING_FORMAT_VERSION, MAX_STROKE_SIZE,
    normalizeImageCrop, PAGE_GAP, PAGE_HEIGHT, PAGE_WIDTH, parseImageCrop, serializeImageCrop
} from "@triliumnext/commons/src/lib/handwriting.js";
import { getStroke, getStrokeOutlinePoints, type StrokePoint } from "perfect-freehand";

import { randomString } from "../../../services/utils";

export const PAPER_STYLES = [
    "ruled", "grid", "dots", "isometric_grid", "isometric_dots", "blank"
] as const;
export type PaperStyle = (typeof PAPER_STYLES)[number];

/** Whether the note is a column of pages, or a canvas without bounds. */
export const INK_LAYOUTS = [ "pages", "infinite" ] as const;
export type InkLayout = (typeof INK_LAYOUTS)[number];

/** The shortest and the longest side of a sheet with a size of its own, and how many a note holds. */
export const MIN_SHEET_SIDE = 16;
export const MAX_SHEET_SIDE = 20000;
export const MAX_SHEETS = 10000;

/** The size of a sheet, in world units. */
export interface SheetSize {
    width: number;
    height: number;
}

/** A sheet of a note laid out in pages: its top left corner and its size, in world units. */
/** The page of a PDF that lies on a sheet. */
export interface SheetSource {
    /** The URL of the PDF attachment, which matches {@link PDF_URL_PATTERN}. */
    url: string;
    /** The page of the PDF, counted from zero. */
    page: number;
}

/** A sheet with a size of its own, as a saved document holds it. */
export interface SheetSpec extends SheetSize {
    source?: SheetSource;
}

export interface Sheet extends SheetSize {
    x: number;
    y: number;
}

export type InkTool = "pen" | "highlighter";

/** The color of a stroke that follows the theme's text color. */
export const AUTO_COLOR = "auto";
/** How a stroke is laid over what lies under it. */
export interface StrokePaint {
    /** From 0 to 1. */
    opacity: number;
    /**
     * Any value but `normal` is both a CSS `mix-blend-mode` and a canvas
     * `globalCompositeOperation`.
     */
    blend: "normal" | "darken" | "lighten";
}

/** The opacity of a highlighter stroke, as Boox's Notes app gives its marker. */
const HIGHLIGHTER_OPACITY = 0.5;

/** How ink that neither fades nor blends is laid over what lies under it. */
export const NORMAL_PAINT: StrokePaint = { opacity: 1, blend: "normal" };

/**
 * How a stroke of `tool` is laid over what lies under it, wherever it is drawn. A highlighter keeps
 * the darker of its color and what is under it, or the lighter on dark paper, at half opacity, as
 * Boox's Notes app draws its marker: ink under it keeps its own color instead of taking a tint.
 */
export function getStrokePaint(tool: InkTool, isDarkPaper: boolean): StrokePaint {
    if (tool !== "highlighter") return NORMAL_PAINT;
    return { opacity: HIGHLIGHTER_OPACITY, blend: isDarkPaper ? "lighten" : "darken" };
}

/** Sets `ctx` to lay what it fills next over the canvas with `paint`. */
export function applyStrokePaint(ctx: CanvasRenderingContext2D, paint: StrokePaint) {
    ctx.globalAlpha = paint.opacity;
    ctx.globalCompositeOperation = paint.blend === "normal" ? "source-over" : paint.blend;
}

export interface Bounds {
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

/**
 * What the strokes, the images and the text boxes of a note have in common. Together they are
 * the objects of the note, which a saved document lists in drawing order.
 */
export interface InkObject {
    /** Tells the objects of a note apart, and stays the same for as long as the object exists. */
    id: string;
    /** When the object was made, in milliseconds since the Unix epoch, if the note says. */
    at?: number;
    /**
     * The position of the object in the drawing order of the note, the lowest at the bottom. The
     * surface draws the images under the strokes and the text boxes over them whatever their
     * order, which a saved document keeps all the same.
     */
    order: number;
    /** The fields of the saved object that this build does not know, which a save writes back. */
    extra?: Record<string, unknown>;
}

/** An object of a saved note that this build cannot read, which a save writes back as it is. */
export interface OpaqueObject {
    order: number;
    json: string;
}

/** Returns an `id` for a new object. */
export function createObjectId() {
    return randomString(10);
}

export interface Stroke extends InkObject {
    tool: InkTool;
    /** A CSS color, or {@link AUTO_COLOR}. */
    color: string;
    size: number;
    /** Whether the input device reported no pressure, so the width follows the speed instead. */
    simulatePressure: boolean;
    /** Flat `x, y, pressure` triples in world units, with the pressure between 0 and 1. */
    points: number[];
    /**
     * How much the pressure changes the width, from 0 to 100, as set when the stroke was drawn.
     * `undefined` stands for {@link DEFAULT_PRESSURE_SENSITIVITY}.
     */
    sensitivity?: number;
    /**
     * Where each piece of `points` after the first starts, as an index into `points`, for a
     * highlighter stroke that the eraser cut. The pieces are filled as one path, so that the ink is
     * no darker where they overlap. `undefined` for a stroke in one piece.
     */
    pieces?: number[];
    bounds: Bounds;
    path?: Path2D;
    /**
     * The JSON of the stroke in the saved document, one object per piece joined by commas, kept as
     * a stroke does not change once drawn.
     */
    json?: string;
}

/** A picture on the paper, under the ink. An image does not change: moving it makes a new one. */
export interface InkImage extends InkObject {
    /** Where the attachment holding the picture is served from, which matches {@link IMAGE_URL_PATTERN}. */
    url: string;
    /** The top left corner and the size, in world units, before the rotation. */
    x: number;
    y: number;
    width: number;
    height: number;
    /**
     * The rotation around the middle of the image, in radians clockwise on the screen, between
     * -π and π. Left out for an upright image.
     */
    rotation?: number;
    /** The part of the picture that the image shows, left out for the whole picture. */
    crop?: ImageCrop;
    /** The bounds of the image as rotated. */
    bounds: Bounds;
}

/**
 * The URL of an image attachment of a note. The server's `checkImageAttachments()` finds the
 * attachments a note uses by this shape, and no other URL is loaded from a saved document.
 */
export const IMAGE_URL_PATTERN = /^api\/attachments\/[a-zA-Z0-9_]+\/image\/[^/?#]*$/;

/**
 * The URL of the PDF attachment that a note has as its paper. The server's
 * `checkImageAttachments()` finds the attachment by this shape, and no other URL is loaded from a
 * saved document.
 */
export const PDF_URL_PATTERN = /^api\/attachments\/[a-zA-Z0-9_]+\/open$/;

/** A box of typed text on the paper. */
export interface InkTextBox extends InkObject {
    /** The text, as the HTML of a text editor. */
    html: string;
    /** The top left corner and the width, in world units. The text gives the height. */
    x: number;
    y: number;
    width: number;
    /** The font size in world units, or `undefined` for the font size of text notes. */
    fontSize?: number;
    /**
     * The rotation around the top left corner, in radians, clockwise on the screen, from -π to π,
     * or `undefined` for a box upright. The corner keeps its place as the text changes the height.
     */
    rotation?: number;
}

/** A box on the paper that shows another note, as the note is rendered where it is included. */
export interface InkNoteBox extends InkObject {
    /** The note that the box shows. */
    noteId: string;
    /** The top left corner and the size, in world units. */
    x: number;
    y: number;
    width: number;
    height: number;
    /** The rotation around the top left corner, as that of a text box. */
    rotation?: number;
}

/** The smallest and the largest font size of a text box, in world units. */
const MIN_FONT_SIZE = 4;
const MAX_FONT_SIZE = 400;

/** Returns `size` within the font sizes that a text box can have. */
export function clampFontSize(size: number) {
    return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, size));
}

export interface InkDocument {
    /**
     * The version of the saved document. A note of a version after `HANDWRITING_FORMAT_VERSION`
     * was saved by a later build, and must not be saved by this one.
     */
    version: number;
    paper: PaperStyle;
    /** Whether the note is drawn in light colors in a dark theme too, with its PDF pages as they are. */
    lightPaper?: boolean;
    layout: InkLayout;
    strokes: Stroke[];
    images?: InkImage[];
    texts?: InkTextBox[];
    notes?: InkNoteBox[];
    /** The objects that this build cannot read. */
    opaque?: OpaqueObject[];
    /** The fields of the saved document that this build does not know, which a save writes back. */
    extra?: Record<string, unknown>;
    /**
     * The first sheets, each with its size and the page of a PDF that lies on it, if any. The
     * sheets after them are A4.
     */
    sheets?: SheetSpec[];
    /** The view the note was last saved at. */
    view?: InkView;
}

/** A view of a note: the world point at the middle of the screen, and the zoom. */
export interface InkView {
    x: number;
    y: number;
    zoom: number;
}

interface SerializedDocument {
    version: number;
    paper: PaperStyle;
    lightPaper?: boolean;
    layout?: InkLayout;
    /** The URLs of the PDFs whose pages lie on sheets. */
    pdfs?: string[];
    /**
     * The `[width, height]` of each sheet with a size of its own, followed by the index in `pdfs`
     * of a PDF and its page, counted from zero, for a sheet that a page lies on.
     */
    sheets?: number[][];
    /**
     * The strokes, the images and the text boxes in drawing order, the first one at the bottom. A
     * stroke is a `SerializedStroke`, and the `o` of another object names its kind.
     */
    objects: unknown[];
    view?: InkView;
}

/** The fields of a saved document and of each kind of object that this build reads. */
const DOCUMENT_FIELDS = new Set<string>([
    "version", "paper", "lightPaper", "layout", "view", "pdfs", "sheets", "objects"
] satisfies (keyof SerializedDocument)[]);
const STROKE_FIELDS = new Set([ "id", "at", "t", "c", "w", "s", "k", "g", "p" ]);
const IMAGE_FIELDS = new Set([ "o", "id", "at", "url", "x", "y", "w", "h", "r", "c" ]);
const TEXT_FIELDS = new Set([ "o", "id", "at", "x", "y", "w", "s", "r", "html" ]);
const NOTE_FIELDS = new Set([ "o", "id", "at", "noteId", "x", "y", "w", "h", "r" ]);

/**
 * The pressure sensitivity of a stroke that saved none: perfect-freehand's `thinning` of 0.6,
 * which every stroke had before the sensitivity could be set.
 */
export const DEFAULT_PRESSURE_SENSITIVITY = 60;

/** What makes an object: its own fields `K` and its place, with an `id` only to keep one. */
type NewObject<T extends InkObject, K extends keyof T> =
    Pick<T, K | "order"> & Partial<Pick<InkObject, "id" | "at" | "extra">>;

/** Returns a stroke with its bounds, and with a new `id` unless `props` has one. */
export function createStroke(
    props: NewObject<Stroke, "tool" | "color" | "size" | "simulatePressure" | "points">
        & Pick<Stroke, "sensitivity" | "pieces">
): Stroke {
    const { sensitivity, id, ...rest } = props;
    return {
        ...rest,
        id: id ?? createObjectId(),
        ...(sensitivity !== undefined && sensitivity !== DEFAULT_PRESSURE_SENSITIVITY && { sensitivity }),
        bounds: computeBounds(props.points, props.size)
    };
}

/**
 * Returns an image with its bounds, and with a new `id` unless `props` has one. Its rotation is
 * brought between -π and π, and left out when it is none, and its crop is cut at the edges of the
 * picture, and left out when it shows the whole picture.
 */
export function createImage(
    props: NewObject<InkImage, "url" | "x" | "y" | "width" | "height"> & Pick<InkImage, "rotation" | "crop">
): InkImage {
    const { rotation: givenRotation, crop: givenCrop, ...rest } = props;
    const rotation = normalizeRotation(givenRotation);
    const crop = givenCrop && normalizeImageCrop(givenCrop);
    const { x, y, width, height } = props;
    return {
        ...rest,
        ...(rotation !== undefined && { rotation }),
        ...(crop && { crop }),
        id: props.id ?? createObjectId(),
        bounds: getTurnedRectangleBounds(props, rotation, x + width / 2, y + height / 2)
    };
}

/** Returns `rotation`, in radians, from -π to π, or `undefined` for none. */
export function normalizeRotation(rotation: number | undefined) {
    const turn = rotation ? Math.atan2(Math.sin(rotation), Math.cos(rotation)) : 0;
    return Math.abs(turn) < 1e-9 ? undefined : turn;
}

/** Returns `rotation`, in radians, in degrees to two decimals, or 0 for none. */
export function toDegrees(rotation: number | undefined) {
    return rotation ? round(rotation * 180 / Math.PI, 100) : 0;
}

/**
 * Returns the point `x, y` turned by `rotation` radians, clockwise on the screen, around
 * `pivotX, pivotY`. An image turns around its middle, and a text box or a note box around its top
 * left corner.
 */
export function turnPoint(
    pivotX: number, pivotY: number, rotation: number | undefined, x: number, y: number
): [ number, number ] {
    if (!rotation) return [ x, y ];
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const offsetX = x - pivotX;
    const offsetY = y - pivotY;
    return [ pivotX + offsetX * cos - offsetY * sin, pivotY + offsetX * sin + offsetY * cos ];
}

/** The bounds of a rectangle turned by `rotation` around `pivotX, pivotY`, around its four corners. */
export function getTurnedRectangleBounds(
    { x, y, width, height }: { x: number, y: number, width: number, height: number },
    rotation: number | undefined, pivotX: number, pivotY: number
): Bounds {
    const corners = [ [ x, y ], [ x + width, y ], [ x, y + height ], [ x + width, y + height ] ]
        .map(([ cornerX, cornerY ]) => turnPoint(pivotX, pivotY, rotation, cornerX, cornerY));
    return {
        minX: Math.min(...corners.map(([ cornerX ]) => cornerX)),
        minY: Math.min(...corners.map(([ , cornerY ]) => cornerY)),
        maxX: Math.max(...corners.map(([ cornerX ]) => cornerX)),
        maxY: Math.max(...corners.map(([ , cornerY ]) => cornerY))
    };
}

/** The bounds of a text box or a note box of `height`, turned around its top left corner. */
export function getTurnedBounds(box: Pick<InkTextBox, "x" | "y" | "width" | "rotation">, height: number): Bounds {
    return getTurnedRectangleBounds({ ...box, height }, box.rotation, box.x, box.y);
}

/** Whether the point `x, y`, in world units, lies on `image` as rotated. */
export function isPointInImage(image: InkImage, x: number, y: number) {
    const [ localX, localY ] = turnPoint(
        image.x + image.width / 2, image.y + image.height / 2, -(image.rotation ?? 0), x, y
    );
    return localX >= image.x && localX <= image.x + image.width
        && localY >= image.y && localY <= image.y + image.height;
}

/**
 * Returns the rectangle that the whole picture of `image` covers, upright, in world units: the
 * image itself when it is not cropped. The image turns it around its own middle.
 */
export function getUncroppedRect({ x, y, width, height, crop }: InkImage) {
    if (!crop) return { x, y, width, height };
    const wholeWidth = width / crop.width;
    const wholeHeight = height / crop.height;
    return { x: x - crop.x * wholeWidth, y: y - crop.y * wholeHeight, width: wholeWidth, height: wholeHeight };
}

/** Calls `draw`, which draws `image` upright on `ctx`, with `ctx` turned by the rotation of the image. */
export function drawTurned(ctx: CanvasRenderingContext2D, image: InkImage, draw: () => void) {
    const { x, y, width, height, rotation } = image;
    if (!rotation) {
        draw();
        return;
    }
    const middleX = x + width / 2;
    const middleY = y + height / 2;
    ctx.save();
    ctx.translate(middleX, middleY);
    ctx.rotate(rotation);
    ctx.translate(-middleX, -middleY);
    draw();
    ctx.restore();
}

/** What `serializeInkDocument()` saves of a note. */
export interface SavedInkDocument {
    paper: PaperStyle;
    lightPaper?: boolean;
    layout?: InkLayout;
    view?: InkView;
    strokes: Iterable<Stroke>;
    images?: Iterable<InkImage>;
    texts?: Iterable<InkTextBox>;
    notes?: Iterable<InkNoteBox>;
    opaque?: Iterable<OpaqueObject>;
    sheets?: SheetSpec[];
    extra?: Record<string, unknown>;
}

/**
 * Returns the saved document, with the objects of the note in drawing order. It joins the JSON of
 * each stroke, which `serializeStroke()` computes once per stroke, so saving a large document does
 * not encode every point again.
 */
export function serializeInkDocument({
    paper, lightPaper, layout = "pages", view, strokes, images = [], texts = [], notes = [], opaque = [], sheets = [], extra = {}
}: SavedInkDocument): string {
    const objects: OpaqueObject[] = [ ...opaque ];
    for (const stroke of strokes) {
        objects.push({ order: stroke.order, json: serializeStroke(stroke) });
    }
    let hasRotation = false;
    let hasCrop = false;
    for (const image of images) {
        objects.push({ order: image.order, json: serializeImage(image) });
        if (image.rotation) hasRotation = true;
        if (image.crop) hasCrop = true;
    }
    for (const text of texts) {
        objects.push({ order: text.order, json: serializeTextBox(text) });
        if (text.rotation) hasRotation = true;
    }
    for (const note of notes) {
        objects.push({ order: note.order, json: serializeNoteBox(note) });
        if (note.rotation) hasRotation = true;
    }
    objects.sort((a, b) => a.order - b.order);

    const pdfs = getPdfUrls(sheets);
    const fields: Record<string, unknown> = {
        version: getSavedVersion(hasRotation, hasCrop),
        paper,
        ...(lightPaper && { lightPaper }),
        layout,
        ...(view && { view: { x: round(view.x, 10), y: round(view.y, 10), zoom: round(view.zoom, 1000) } }),
        ...(pdfs.length && { pdfs }),
        ...(sheets.length && {
            sheets: sheets.map(({ width, height, source }) => [
                round(width, 10), round(height, 10), ...(source ? [ pdfs.indexOf(source.url), source.page ] : [])
            ])
        }),
        ...extra
    };
    return `${JSON.stringify(fields).slice(0, -1)},"objects":[${objects.map(({ json }) => json).join(",")}]}`;
}

/**
 * Returns the JSON of `stroke` in the saved document, computed on the first call. A stroke in
 * pieces is saved as one stroke per piece, each with the `id` of the stroke as its `g`, so that
 * a build that does not read `g` draws the pieces apart rather than joined across the gaps.
 */
export function serializeStroke(stroke: Stroke): string {
    if (stroke.json === undefined) {
        const pieces = getPiecePoints(stroke);
        stroke.json = pieces.map((points, index) => {
            const serialized: SerializedStroke = {
                id: index ? `${stroke.id}-${index}` : stroke.id,
                ...(stroke.at !== undefined && { at: stroke.at }),
                ...(stroke.tool === "highlighter" && { t: "h" as const }),
                ...(stroke.color !== AUTO_COLOR && { c: stroke.color }),
                w: stroke.size,
                ...(stroke.simulatePressure && { s: 1 as const }),
                ...(stroke.sensitivity !== undefined && { k: stroke.sensitivity }),
                ...(pieces.length > 1 && { g: stroke.id }),
                p: encodePoints(points)
            };
            return JSON.stringify({ ...serialized, ...(index === 0 && stroke.extra) });
        }).join(",");
    }
    return stroke.json;
}

function serializeImage({ id, at, url, x, y, width, height, rotation, crop, extra }: InkImage) {
    const degrees = toDegrees(rotation);
    const savedCrop = serializeImageCrop(crop);
    return JSON.stringify({
        o: "image", id, ...(at !== undefined && { at }), url,
        x: round(x, 10), y: round(y, 10), w: round(width, 10), h: round(height, 10),
        ...(degrees && { r: degrees }),
        ...(savedCrop && { c: savedCrop }),
        ...extra
    });
}

function serializeTextBox({ id, at, x, y, width, fontSize, rotation, html, extra }: InkTextBox) {
    const degrees = toDegrees(rotation);
    return JSON.stringify({
        o: "text", id, ...(at !== undefined && { at }),
        x: round(x, 10), y: round(y, 10), w: round(width, 10),
        ...(fontSize !== undefined && { s: round(fontSize, 10) }),
        ...(degrees && { r: degrees }), html,
        ...extra
    });
}

function serializeNoteBox({ id, at, noteId, x, y, width, height, rotation, extra }: InkNoteBox) {
    const degrees = toDegrees(rotation);
    return JSON.stringify({
        o: "note", id, ...(at !== undefined && { at }), noteId,
        x: round(x, 10), y: round(y, 10), w: round(width, 10), h: round(height, 10),
        ...(degrees && { r: degrees }),
        ...extra
    });
}

/** Whether `doc` holds an object to draw: a stroke, an image or a text box. */
export function hasObjects(doc: InkDocument) {
    return doc.strokes.length > 0 || !!doc.images?.length || !!doc.texts?.length;
}

export function parseInkDocument(content: string | null | undefined): InkDocument {
    const empty: InkDocument = {
        version: HANDWRITING_FORMAT_VERSION, paper: "ruled", layout: "pages",
        strokes: [], images: [], texts: []
    };
    if (!content) return empty;

    let raw: Partial<SerializedDocument>;
    try {
        raw = JSON.parse(content);
    } catch {
        return empty;
    }
    if (!isRecord(raw)) return empty;
    const version = isFiniteNumber(raw.version) ? raw.version : HANDWRITING_BASE_VERSION;
    const saved = Array.isArray(raw.objects) ? raw.objects : [];

    const strokes: Stroke[] = [];
    const images: InkImage[] = [];
    const texts: InkTextBox[] = [];
    const notes: InkNoteBox[] = [];
    const opaque: OpaqueObject[] = [];
    const ids = new Set<string>();
    // An object without an `id` of its own takes one from its place, which every instance that
    // reads the document gives alike.
    const readObject = (
        entry: Record<string, unknown>, order: number, prefix: string, fields: Set<string>
    ) => {
        let id = typeof entry.id === "string" && entry.id ? entry.id : `${prefix}${order + 1}`;
        while (ids.has(id)) id += "_";
        ids.add(id);
        const extra = getExtra(entry, fields);
        return { id, order, ...(isFiniteNumber(entry.at) && { at: entry.at }), ...(extra && { extra }) };
    };
    const parsedStrokes: { look: StrokeLook, object: ReturnType<typeof readObject>, pieces: number[][] }[] = [];
    // The parsed stroke of each highlighter that the eraser cut, by its `id`, its color and its size.
    const cutStrokes = new Map<string, { pieces: number[][] }>();
    for (const [ order, entry ] of saved.entries()) {
        if (!isRecord(entry)) continue;
        const stroke = entry.o === undefined && parseStroke(entry);
        const image = entry.o === "image" && parseImage(entry);
        const text = entry.o === "text" && parseTextBox(entry);
        const note = entry.o === "note" && parseNoteBox(entry);
        if (stroke) {
            const { group, ...look } = stroke;
            const object = readObject(entry, order, "s", STROKE_FIELDS);
            const key = look.tool === "highlighter" && group !== undefined
                ? `${group}\n${look.color}\n${look.size}`
                : undefined;
            const cut = key === undefined ? undefined : cutStrokes.get(key);
            if (cut) {
                cut.pieces.push(look.points);
            } else {
                const parsed = { look, object, pieces: [ look.points ] };
                parsedStrokes.push(parsed);
                if (key !== undefined) cutStrokes.set(key, parsed);
            }
        } else if (image) {
            images.push(createImage({ ...image, ...readObject(entry, order, "i", IMAGE_FIELDS) }));
        } else if (text) {
            texts.push({ ...text, ...readObject(entry, order, "t", TEXT_FIELDS) });
        } else if (note) {
            notes.push({ ...note, ...readObject(entry, order, "n", NOTE_FIELDS) });
        } else {
            opaque.push({ order, json: JSON.stringify(entry) });
        }
    }
    for (const { look, object, pieces } of parsedStrokes) {
        strokes.push(createStroke({ ...look, ...object, ...joinPieces(pieces) }));
    }

    const paper = PAPER_STYLES.includes(raw.paper as PaperStyle) ? raw.paper as PaperStyle : "ruled";
    const layout = INK_LAYOUTS.includes(raw.layout as InkLayout) ? raw.layout as InkLayout : "pages";
    const isPdfUrl = (url: unknown): url is string => typeof url === "string" && PDF_URL_PATTERN.test(url);
    const sheets = parseSheets(raw.sheets, Array.isArray(raw.pdfs)
        ? raw.pdfs.map((url) => (isPdfUrl(url) ? url : undefined))
        : undefined);
    const extra = getExtra(raw, DOCUMENT_FIELDS);
    return {
        version, paper, layout, strokes, images, texts, notes,
        ...(raw.lightPaper === true && { lightPaper: true }),
        view: parseView(raw.view),
        ...(opaque.length && { opaque }), ...(extra && { extra }),
        ...(sheets.length && { sheets })
    };
}

/** Returns the fields of `saved` that are not among `fields`, or `undefined` when it has none. */
function getExtra(saved: Record<string, unknown>, fields: Set<string>) {
    let extra: Record<string, unknown> | undefined;
    for (const key in saved) {
        if (fields.has(key)) continue;
        extra ??= {};
        extra[key] = saved[key];
    }
    return extra;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseSheets(raw: unknown, pdfs: (string | undefined)[] = []): SheetSpec[] {
    const sheets: SheetSpec[] = [];
    if (!Array.isArray(raw)) return sheets;
    for (const saved of raw.slice(0, MAX_SHEETS)) {
        const [ width, height, pdf, page ] = Array.isArray(saved) ? saved : [];
        // A sheet that cannot be read ends the list: the sheets after it would be out of place.
        if (!isSheetSide(width) || !isSheetSide(height)) break;
        const url = Number.isInteger(pdf) ? pdfs[pdf] : undefined;
        const hasSource = url && Number.isInteger(page) && page >= 0 && page < MAX_SHEETS;
        sheets.push({ width, height, ...(hasSource && { source: { url, page } }) });
    }
    return sheets;
}

/** The URLs of the PDFs whose pages lie on `sheets`, each once, in the order of the sheets. */
export function getPdfUrls(sheets: SheetSpec[]) {
    const urls = new Set<string>();
    for (const { source } of sheets) {
        if (source) urls.add(source.url);
    }
    return [ ...urls ];
}

function isSheetSide(value: unknown): value is number {
    return isFiniteNumber(value) && value >= MIN_SHEET_SIDE && value <= MAX_SHEET_SIDE;
}

type StrokeLook = Omit<NonNullable<ReturnType<typeof parseStroke>>, "group">;

function parseStroke({ t, c, w, s, k, g, p }: Record<string, unknown>) {
    if (!Array.isArray(p) || p.length < 3) return undefined;
    const points = decodePoints(p);
    if (!points) return undefined;
    return {
        tool: t === "h" ? "highlighter" as const : "pen" as const,
        color: typeof c === "string" ? c : AUTO_COLOR,
        size: isFiniteNumber(w) && w > 0 ? Math.min(MAX_STROKE_SIZE, w) : 3,
        simulatePressure: s === 1,
        points,
        sensitivity: isFiniteNumber(k) ? Math.round(Math.min(100, Math.max(0, k))) : undefined,
        ...(typeof g === "string" && g && { group: g })
    };
}

function parseTextBox({ x, y, w, s, r, html }: Record<string, unknown>) {
    if (typeof html !== "string") return undefined;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(w) || w <= 0) return undefined;
    const fontSize = isFiniteNumber(s) && s > 0 ? clampFontSize(s) : undefined;
    const rotation = isFiniteNumber(r) ? normalizeRotation(r * Math.PI / 180) : undefined;
    return {
        x, y, width: w, html,
        ...(fontSize !== undefined && { fontSize }),
        ...(rotation !== undefined && { rotation })
    };
}

function parseNoteBox({ noteId, x, y, w, h, r }: Record<string, unknown>) {
    if (typeof noteId !== "string" || !/^[a-zA-Z0-9_]+$/.test(noteId)) return undefined;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(w) || !isFiniteNumber(h)) return undefined;
    if (w <= 0 || h <= 0) return undefined;
    const rotation = isFiniteNumber(r) ? normalizeRotation(r * Math.PI / 180) : undefined;
    return { noteId, x, y, width: w, height: h, ...(rotation !== undefined && { rotation }) };
}

function parseImage({ url, x, y, w, h, r, c }: Record<string, unknown>) {
    if (typeof url !== "string" || !IMAGE_URL_PATTERN.test(url)) return undefined;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(w) || !isFiniteNumber(h)) return undefined;
    if (w <= 0 || h <= 0) return undefined;
    const crop = parseImageCrop(c);
    return {
        url, x, y, width: w, height: h,
        ...(isFiniteNumber(r) && r !== 0 && { rotation: r * Math.PI / 180 }),
        ...(crop && { crop })
    };
}

function parseView(view: unknown): InkView | undefined {
    if (!view || typeof view !== "object") return undefined;
    const { x, y, zoom } = view as Partial<Record<keyof InkView, unknown>>;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(zoom) || zoom <= 0) return undefined;
    return { x, y, zoom };
}

/**
 * The sheets of a note laid out in pages: a column of sheets `PAGE_GAP` apart, each centered on
 * the middle of an A4 sheet. The first sheets have the `sizes` given, as the pages of a PDF, each
 * with the page that lies on it, and every sheet after them is A4, so a note without `sizes` is a
 * column of A4 sheets from the origin.
 */
export class PageLayout {

    /** The top of each sheet of `sizes`, then of the first sheet after them. */
    private tops: number[] = [ 0 ];

    constructor(readonly sizes: SheetSpec[] = []) {
        for (const { height } of sizes) {
            this.tops.push(this.tops[this.tops.length - 1] + height + PAGE_GAP);
        }
    }

    /** The top of sheet `index`, counted from zero, in world units. */
    getPageTop(index: number) {
        const count = this.sizes.length;
        if (index <= count) return this.tops[Math.max(0, index)];
        return this.tops[count] + (index - count) * (PAGE_HEIGHT + PAGE_GAP);
    }

    /** Where sheet `index`, counted from zero, lies. */
    getSheet(index: number): Sheet {
        const { width, height } = this.sizes[index] ?? { width: PAGE_WIDTH, height: PAGE_HEIGHT };
        return { x: (PAGE_WIDTH - width) / 2, y: this.getPageTop(index), width, height };
    }

    /**
     * The index of the sheet at `y`, in world units, the gap under a sheet counting as the sheet.
     * Above the first sheet, it is the first.
     */
    indexAt(y: number) {
        const count = this.sizes.length;
        if (y >= this.tops[count]) {
            return count + Math.floor((y - this.tops[count]) / (PAGE_HEIGHT + PAGE_GAP));
        }
        let low = 0;
        let high = count - 1;
        while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            if (this.tops[middle] <= y) low = middle;
            else high = middle - 1;
        }
        return low;
    }

    /**
     * The index of the page that fills most of the view from `top` to `bottom`, in world units:
     * the first of those that fill it alike, and the nearest page when the view shows none.
     */
    getVisiblePage(top: number, bottom: number, pageCount: number) {
        const last = Math.max(0, pageCount - 1);
        const from = Math.min(last, this.indexAt(top));
        const to = Math.min(last, this.indexAt(bottom));
        let visible = from;
        let visibleHeight = -Infinity;
        for (let page = from; page <= to; page++) {
            const sheet = this.getSheet(page);
            const height = Math.min(bottom, sheet.y + sheet.height) - Math.max(top, sheet.y);
            if (height > visibleHeight) {
                visible = page;
                visibleHeight = height;
            }
        }
        return visible;
    }

    /**
     * How many pages a note shows: those up to the last one holding one of `items`, its strokes
     * and images, and an empty one after it.
     */
    getPageCount(items: Iterable<{ bounds: Bounds }>) {
        let lastUsed = -1;
        for (const { bounds } of items) {
            if (bounds.maxY >= 0) lastUsed = Math.max(lastUsed, this.indexAt(bounds.maxY));
        }
        return lastUsed + 2;
    }

}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

/** Rounds `value` to a multiple of `1 / precision`. */
function round(value: number, precision: number) {
    return Math.round(value * precision) / precision;
}

export function computeBounds(points: number[], size: number): Bounds {
    const bounds: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (let i = 0; i + 2 < points.length; i += 3) {
        bounds.minX = Math.min(bounds.minX, points[i]);
        bounds.maxX = Math.max(bounds.maxX, points[i]);
        bounds.minY = Math.min(bounds.minY, points[i + 1]);
        bounds.maxY = Math.max(bounds.maxY, points[i + 1]);
    }
    return {
        minX: bounds.minX - size,
        minY: bounds.minY - size,
        maxX: bounds.maxX + size,
        maxY: bounds.maxY + size
    };
}

export function boundsIntersect(a: Bounds, b: Bounds) {
    return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

const STREAMLINE = 0.35;
/** How far each smoothed point moves toward the pointer, as in perfect-freehand's `getStrokePoints()`. */
const STREAMLINE_STEP = 0.15 + (1 - STREAMLINE) * 0.85;
/** How fast a simulated pressure follows the speed, as in perfect-freehand's `getStrokeOutlinePoints()`. */
const PRESSURE_RATE = 0.275;
/**
 * The spacing of the points along each side of an outline, as a fraction of the stroke's size.
 * A light pressure draws a stroke much thinner than its size, whose curves a wider spacing cuts across.
 */
const SMOOTHING = 0.1;

type OutlinedStroke = Pick<Stroke, "tool" | "size" | "simulatePressure" | "points" | "sensitivity">;

/**
 * Turns the raw points of a stroke into perfect-freehand's smoothed stroke points, one at a time.
 * It reproduces `getStrokePoints()` for three or more points, so a stroke outlined while it is
 * drawn matches the outline of the finished stroke. A simulated pressure is computed here as the
 * points arrive, so that any run of the points outlines to the same width as the whole stroke.
 */
export class StrokeBuilder {

    readonly points: StrokePoint[] = [];
    private runningLength = 0;
    private pastStart = false;
    private pressure = 0.5;

    constructor(private stroke: Pick<Stroke, "size" | "simulatePressure">) {}

    /** Adds a raw point. The `last` point of a finished stroke is kept where it is, unsmoothed. */
    add(x: number, y: number, pressure: number, last = false) {
        const next = this.next(this.points[this.points.length - 1], this.runningLength, this.pastStart, this.pressure, x, y, pressure, last);
        if (!next) return;
        if (next.skipped) {
            this.runningLength = next.runningLength;
            return;
        }
        this.points.push(next.point);
        if (this.points.length === 2) {
            // The first point joins the second across the start that `next()` skips, so it takes the
            // second's pressure too: the pressure a pen reports as it touches down is only an estimate.
            this.points[0].vector = next.point.vector;
            this.points[0].pressure = next.point.pressure;
        }
        this.runningLength = next.runningLength;
        this.pastStart = this.points.length > 1;
        this.pressure = next.point.pressure;
    }

    /** Returns the stroke points that raw `extra` triples would add, without adding them. */
    preview(extra: number[]): StrokePoint[] {
        const added: StrokePoint[] = [];
        let previous = this.points[this.points.length - 1];
        let { runningLength, pastStart, pressure } = this;
        for (let i = 0; i + 2 < extra.length; i += 3) {
            const next = this.next(previous, runningLength, pastStart, pressure, extra[i], extra[i + 1], extra[i + 2], false);
            if (!next) continue;
            runningLength = next.runningLength;
            if (next.skipped) continue;
            added.push(next.point);
            previous = next.point;
            pastStart = true;
            pressure = next.point.pressure;
        }
        return added;
    }

    private next(
        previous: StrokePoint | undefined, runningLength: number, pastStart: boolean, lastPressure: number,
        x: number, y: number, rawPressure: number, last: boolean
    ): { skipped: boolean, runningLength: number, point: StrokePoint } | undefined {
        if (!previous) {
            const pressure = this.stroke.simulatePressure ? this.pressure : rawPressure;
            return {
                skipped: false,
                runningLength: 0,
                point: { point: [ x, y ], pressure, vector: [ 1, 1 ], distance: 0, runningLength: 0 }
            };
        }

        const [ px, py ] = previous.point;
        const point: [ number, number ] = last ? [ x, y ] : [ px + (x - px) * STREAMLINE_STEP, py + (y - py) * STREAMLINE_STEP ];
        if (point[0] === px && point[1] === py) return undefined;

        const distance = Math.hypot(point[0] - px, point[1] - py);
        const length = runningLength + distance;
        if (!last && !pastStart && length < this.stroke.size) {
            return { skipped: true, runningLength: length, point: previous };
        }

        let pressure = rawPressure;
        if (this.stroke.simulatePressure) {
            const speed = Math.min(1, distance / this.stroke.size);
            const target = Math.min(1, 1 - speed);
            pressure = Math.min(1, lastPressure + (target - lastPressure) * (speed * PRESSURE_RATE));
        }
        return {
            skipped: false,
            runningLength: length,
            point: {
                point,
                pressure,
                vector: [ (px - point[0]) / distance, (py - point[1]) / distance ],
                distance,
                runningLength: length
            }
        };
    }
}

/**
 * Returns the predicted `x, y, pressure` triples that continue the last move of the pointer, from
 * `(fromX, fromY)` to `(toX, toY)`, cut off where they turn back or reach farther ahead than that
 * move went. Chrome's predictions swing around at the end of a stroke and outrun a pen that slows
 * down, and its outline would follow them.
 */
export function trimPrediction(
    fromX: number, fromY: number, toX: number, toY: number, predicted: number[]
) {
    const moveX = toX - fromX;
    const moveY = toY - fromY;
    let remaining = Math.hypot(moveX, moveY);
    const kept: number[] = [];
    let [ lastX, lastY ] = [ toX, toY ];
    for (let i = 0; i + 2 < predicted.length && remaining > 0; i += 3) {
        const stepX = predicted[i] - lastX;
        const stepY = predicted[i + 1] - lastY;
        if (stepX * moveX + stepY * moveY <= 0) break;
        const step = Math.hypot(stepX, stepY);
        const scale = Math.min(1, remaining / step);
        lastX += stepX * scale;
        lastY += stepY * scale;
        kept.push(lastX, lastY, predicted[i + 2]);
        remaining -= step;
    }
    return kept;
}

/** The most samples `trimLiftOff()` drops from the end of a stroke. */
const LIFT_OFF_SAMPLES = 3;
/** How many samples before one `trimLiftOff()` compares its pressure to. */
const LIFT_OFF_WINDOW = 5;

/**
 * Returns the raw `x, y, pressure` triples of a finished pen stroke without the samples of the pen
 * leaving the screen: up to `LIFT_OFF_SAMPLES` at its end, each pressed less than half as hard as
 * the firmest of the `LIFT_OFF_WINDOW` samples before it. A pen still reports them as it lifts,
 * turning aside or running on toward the next stroke, and they would end the stroke in a hook or a
 * ball. A taper that fades steadily keeps its samples above that half.
 */
export function trimLiftOff(points: number[]) {
    let end = points.length / 3;
    const last = end - LIFT_OFF_SAMPLES;
    while (end > Math.max(last, LIFT_OFF_WINDOW)) {
        const index = end - 1;
        let firmest = 0;
        for (let i = index - LIFT_OFF_WINDOW; i < index; i++) firmest = Math.max(firmest, points[i * 3 + 2]);
        if (points[index * 3 + 2] >= firmest / 2) break;
        end = index;
    }
    return end * 3 === points.length ? points : points.slice(0, end * 3);
}

/** Builds the stroke points of a finished stroke. */
export function buildStrokePoints(stroke: Pick<Stroke, "size" | "simulatePressure" | "points">) {
    const builder = new StrokeBuilder(stroke);
    const { points } = stroke;
    for (let i = 0; i + 2 < points.length; i += 3) {
        builder.add(points[i], points[i + 1], points[i + 2], i + 5 >= points.length);
    }
    return builder.points;
}

/** Returns the outline of a finished stroke as a closed polygon of `[x, y]` points. */
export function getStrokeOutline(stroke: OutlinedStroke): number[][] {
    if (stroke.points.length <= 6) return getShortStrokeOutline(stroke);
    return outlineStrokePoints(stroke, buildStrokePoints(stroke));
}

/** Returns the path of a finished stroke, which the stroke keeps for the next time it is drawn. */
export function getStrokePath(stroke: Stroke) {
    if (!stroke.path) {
        const path = new Path2D();
        for (const piece of getPieces(stroke)) outlineToPath(getStrokeOutline(piece), path);
        stroke.path = path;
    }
    return stroke.path;
}

/** Returns the path of a finished stroke as the `d` of an SVG path, filled by the same rule as {@link getStrokePath}. */
export function getStrokeSvgPath(stroke: Stroke) {
    return getPieces(stroke)
        .map((piece) => outlineToSvgPath(getStrokeOutline(piece)))
        .filter(Boolean)
        .join(" ");
}

/** Returns the points of each piece of `stroke`, which are all of its points for a stroke in one piece. */
export function getPiecePoints({ points, pieces }: Pick<Stroke, "points" | "pieces">) {
    if (!pieces) return [ points ];
    const starts = [ 0, ...pieces ];
    return starts.map((start, index) => points.slice(start, starts[index + 1] ?? points.length));
}

/** Returns each piece of `stroke` as a stroke of its own with the same look, or `stroke` alone. */
function getPieces(stroke: Stroke): Stroke[] {
    if (!stroke.pieces) return [ stroke ];
    return getPiecePoints(stroke).map((points) => ({
        ...stroke, pieces: undefined, path: undefined, json: undefined, points,
        bounds: computeBounds(points, stroke.size)
    }));
}

/** Returns the points and the `pieces` of a stroke made of the points of each of `pieces`. */
function joinPieces(pieces: number[][]): Pick<Stroke, "points" | "pieces"> {
    if (pieces.length < 2) return { points: pieces[0] ?? [] };
    const starts: number[] = [];
    let start = 0;
    for (const piece of pieces.slice(0, -1)) {
        start += piece.length;
        starts.push(start);
    }
    return { points: pieces.flat(), pieces: starts };
}

/**
 * Returns `path` with a closed subpath through the midpoints of the edges of `outline`, curved at
 * its points. The outlines of perfect-freehand all wind the same way, so the nonzero rule fills
 * the union of several in one path.
 */
export function outlineToPath(outline: number[][], path = new Path2D()) {
    if (outline.length < 2) return path;

    path.moveTo(outline[0][0], outline[0][1]);
    for (let i = 0; i < outline.length; i++) {
        const [ x, y ] = outline[i];
        const [ nextX, nextY ] = outline[(i + 1) % outline.length];
        path.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
    }
    path.closePath();
    return path;
}

/** Returns `outline` as the `d` of an SVG path, with the same curves as {@link outlineToPath}. */
function outlineToSvgPath(outline: number[][]) {
    if (outline.length < 2) return "";

    const round = (value: number) => Math.round(value * 100) / 100;
    const commands = [ `M${round(outline[0][0])} ${round(outline[0][1])}` ];
    for (let i = 0; i < outline.length; i++) {
        const [ x, y ] = outline[i];
        const [ nextX, nextY ] = outline[(i + 1) % outline.length];
        commands.push(`Q${round(x)} ${round(y)} ${round((x + nextX) / 2)} ${round((y + nextY) / 2)}`);
    }
    commands.push("Z");
    return commands.join("");
}

/** The scale at which `outlineStrokePoints()` outlines a stroke. */
const OUTLINE_SCALE = 1000;

/** Returns the outline of a run of a stroke's points, which can be any part of the stroke. */
export function outlineStrokePoints(
    stroke: Pick<Stroke, "tool" | "size" | "sensitivity">, points: StrokePoint[]
): number[][] {
    // perfect-freehand leaves the last 3 units of a stroke off its sides and draws its end cap alone
    // around the last point, which puts a ball beside a stroke that curls as it ends. Outlining at
    // `OUTLINE_SCALE` shrinks those 3 units to nothing; every other length scales with the size.
    const scaled = points.map((point) => ({
        ...point,
        point: [ point.point[0] * OUTLINE_SCALE, point.point[1] * OUTLINE_SCALE ] as [ number, number ],
        distance: point.distance * OUTLINE_SCALE,
        runningLength: point.runningLength * OUTLINE_SCALE
    }));
    const options = { ...outlineOptions(stroke), size: stroke.size * OUTLINE_SCALE, simulatePressure: false };
    return getStrokeOutlinePoints(scaled, options).map(([ x, y ]) => [ x / OUTLINE_SCALE, y / OUTLINE_SCALE ]);
}

/**
 * Returns the outline of a stroke of one or two raw points, which perfect-freehand widens into a
 * short line of its own; `StrokeBuilder` covers every longer stroke. perfect-freehand adds a
 * point 1 unit away along each axis to a single point and leaves the last 3 units off the sides,
 * lengths that do not scale with the size, so the outline is computed at `OUTLINE_SCALE` as well.
 */
export function getShortStrokeOutline(stroke: OutlinedStroke): number[][] {
    const input: number[][] = [];
    for (let i = 0; i + 2 < stroke.points.length; i += 3) {
        input.push([ stroke.points[i] * OUTLINE_SCALE, stroke.points[i + 1] * OUTLINE_SCALE, stroke.points[i + 2] ]);
    }
    if (input.length === 2) {
        // perfect-freehand fills in the points between two points without their pressure, which
        // outlines them at its default pressure of 0.5, so the points come filled in here.
        const [ [ ax, ay, ap ], [ bx, by, bp ] ] = input;
        input.splice(1, 1);
        for (let i = 1; i <= 4; i++) {
            const t = i / 4;
            input.push([ ax + (bx - ax) * t, ay + (by - ay) * t, ap + (bp - ap) * t ]);
        }
    }
    return getStroke(input, {
        ...outlineOptions(stroke),
        size: stroke.size * OUTLINE_SCALE,
        streamline: STREAMLINE,
        simulatePressure: stroke.tool !== "highlighter" && stroke.simulatePressure,
        last: true
    }).map(([ x, y ]) => [ x / OUTLINE_SCALE, y / OUTLINE_SCALE ]);
}

function outlineOptions(stroke: Pick<Stroke, "tool" | "size" | "sensitivity">) {
    return {
        size: stroke.size,
        thinning: getThinning(stroke),
        smoothing: SMOOTHING
    };
}

/** Whether the segment from `a` to `b`, widened by `radius`, touches the centerline of `stroke`. */
export function strokeHitsSegment(
    stroke: Stroke, ax: number, ay: number, bx: number, by: number, radius: number
) {
    const reach = radius + stroke.size / 2;
    const { bounds, points } = stroke;
    if (Math.max(ax, bx) + reach < bounds.minX || Math.min(ax, bx) - reach > bounds.maxX
        || Math.max(ay, by) + reach < bounds.minY || Math.min(ay, by) - reach > bounds.maxY) {
        return false;
    }

    if (stroke.pieces) {
        return getPieces(stroke).some((piece) => strokeHitsSegment(piece, ax, ay, bx, by, radius));
    }

    const reachSquared = reach * reach;
    if (points.length === 3) {
        return pointToSegmentSquared(points[0], points[1], ax, ay, bx, by) <= reachSquared;
    }
    for (let i = 0; i + 5 < points.length; i += 3) {
        const distance = segmentToSegmentSquared(
            points[i], points[i + 1], points[i + 3], points[i + 4], ax, ay, bx, by
        );
        if (distance <= reachSquared) return true;
    }
    return false;
}

export function pointToSegmentSquared(
    px: number, py: number, ax: number, ay: number, bx: number, by: number
) {
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0
        ? 0
        : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
    const cx = ax + t * dx - px;
    const cy = ay + t * dy - py;
    return cx * cx + cy * cy;
}

function segmentToSegmentSquared(
    ax: number, ay: number, bx: number, by: number,
    cx: number, cy: number, dx: number, dy: number
) {
    if (segmentsCross(ax, ay, bx, by, cx, cy, dx, dy)) return 0;
    return Math.min(
        pointToSegmentSquared(ax, ay, cx, cy, dx, dy),
        pointToSegmentSquared(bx, by, cx, cy, dx, dy),
        pointToSegmentSquared(cx, cy, ax, ay, bx, by),
        pointToSegmentSquared(dx, dy, ax, ay, bx, by)
    );
}

function segmentsCross(
    ax: number, ay: number, bx: number, by: number,
    cx: number, cy: number, dx: number, dy: number
) {
    const side = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
        Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px));
    return side(ax, ay, bx, by, cx, cy) !== side(ax, ay, bx, by, dx, dy)
        && side(cx, cy, dx, dy, ax, ay) !== side(cx, cy, dx, dy, bx, by);
}

const CELL_SIZE = 512;
/** How many cells a stroke can cover before `StrokeIndex` keeps it apart, and checks it on every query. */
const MAX_STROKE_CELLS = 4096;

/**
 * A uniform grid over the world that finds the strokes near a rectangle without visiting all. A
 * stroke that covers more than `MAX_STROKE_CELLS` cells is kept in `wide` instead, and a query
 * over more cells than the grid holds visits the cells it holds, so neither costs more than the
 * strokes themselves however far they reach.
 */
export class StrokeIndex {
    private cells = new Map<string, Set<Stroke>>();
    private wide = new Set<Stroke>();

    add(stroke: Stroke) {
        if (countCells(stroke.bounds) > MAX_STROKE_CELLS) {
            this.wide.add(stroke);
            return;
        }
        for (const key of cellKeys(stroke.bounds)) {
            let cell = this.cells.get(key);
            if (!cell) {
                cell = new Set();
                this.cells.set(key, cell);
            }
            cell.add(stroke);
        }
    }

    remove(stroke: Stroke) {
        if (this.wide.delete(stroke)) return;
        for (const key of cellKeys(stroke.bounds)) {
            const cell = this.cells.get(key);
            if (!cell) continue;
            cell.delete(stroke);
            if (cell.size === 0) this.cells.delete(key);
        }
    }

    clear() {
        this.cells.clear();
        this.wide.clear();
    }

    /** Returns the strokes whose bounds intersect `bounds`, in drawing order. */
    query(bounds: Bounds): Stroke[] {
        const found = new Set<Stroke>();
        const cells = countCells(bounds) > this.cells.size
            ? this.cells.values()
            : Array.from(cellKeys(bounds), (key) => this.cells.get(key));
        for (const cell of [ ...cells, this.wide ]) {
            if (!cell) continue;
            for (const stroke of cell) {
                if (boundsIntersect(stroke.bounds, bounds)) found.add(stroke);
            }
        }
        return [ ...found ].sort((a, b) => a.order - b.order);
    }
}

/** How many cells of the grid `bounds` covers, or `Infinity` for bounds that are not finite. */
function countCells(bounds: Bounds) {
    const columns = Math.floor(bounds.maxX / CELL_SIZE) - Math.floor(bounds.minX / CELL_SIZE) + 1;
    const rows = Math.floor(bounds.maxY / CELL_SIZE) - Math.floor(bounds.minY / CELL_SIZE) + 1;
    const count = Math.max(0, columns) * Math.max(0, rows);
    return Number.isFinite(count) ? count : Infinity;
}

function* cellKeys(bounds: Bounds) {
    const fromX = Math.floor(bounds.minX / CELL_SIZE);
    const toX = Math.floor(bounds.maxX / CELL_SIZE);
    const fromY = Math.floor(bounds.minY / CELL_SIZE);
    const toY = Math.floor(bounds.maxY / CELL_SIZE);
    for (let x = fromX; x <= toX; x++) {
        for (let y = fromY; y <= toY; y++) {
            yield `${x},${y}`;
        }
    }
}

/** The shortest run of a stroke's centerline that the eraser cuts out, in world units. */
const MIN_CUT = 1e-6;

/**
 * Returns what is left of `stroke` outside the eraser, the segment from `a` to `b` widened by
 * `radius`, or `undefined` when the eraser misses its ink. Each piece ends where its round end
 * meets the eraser. A piece of the pen is a stroke of its own; the pieces of the highlighter stay
 * one stroke, whose `pieces` say where each starts. The pieces of a stroke whose width follows
 * the speed save the pressure it simulated as their own, so that they keep the width they had in
 * the stroke. What is left has a new `id`, and the time `stroke` was made.
 */
export function splitStroke(
    stroke: Stroke, ax: number, ay: number, bx: number, by: number, radius: number
): Stroke[] | undefined {
    const pieces: number[][] = [];
    let hit = false;
    for (const piece of getPieces(stroke)) {
        const cut = cutPiece(piece, ax, ay, bx, by, radius);
        if (cut) hit = true;
        pieces.push(...(cut ?? [ piece.points ]));
    }
    if (!hit) return undefined;

    const { tool, color, size, sensitivity, order, at } = stroke;
    const look = { tool, color, size, sensitivity, order, at, simulatePressure: false };
    if (tool !== "highlighter") return pieces.map((points) => createStroke({ ...look, points }));
    return pieces.length ? [ createStroke({ ...look, ...joinPieces(pieces) }) ] : [];
}

/** Returns the points of the pieces of a stroke in one piece that `splitStroke()` leaves. */
function cutPiece(
    stroke: Stroke, ax: number, ay: number, bx: number, by: number, radius: number
): number[][] | undefined {
    const thinning = getThinning(stroke);
    if (!strokeHitsSegment(stroke, ax, ay, bx, by, radius + stroke.size * thinning / 2)) return undefined;

    const points = stroke.simulatePressure ? withSimulatedPressure(stroke) : stroke.points;
    const reachAt = (pressure: number) => radius + stroke.size * (0.5 - thinning * (0.5 - pressure));
    if (points.length < 6) {
        const reach = reachAt(points[2]);
        return pointToSegmentSquared(points[0], points[1], ax, ay, bx, by) <= reach * reach ? [] : undefined;
    }

    const pieces: number[][] = [];
    let piece: number[] | undefined = points.slice(0, 3);
    let hit = false;
    for (let i = 0; i + 5 < points.length; i += 3) {
        const covered = coveredInterval(
            points[i], points[i + 1], points[i + 3], points[i + 4], ax, ay, bx, by,
            reachAt(Math.max(points[i + 2], points[i + 5]))
        );
        if (!covered) {
            piece ??= points.slice(i, i + 3);
            piece.push(points[i + 3], points[i + 4], points[i + 5]);
            continue;
        }
        hit = true;
        if (piece) {
            if (covered.from > 0) piece.push(...interpolatePoint(points, i, covered.from));
            pieces.push(piece);
            piece = undefined;
        }
        if (covered.to < 1) {
            piece = [ ...interpolatePoint(points, i, covered.to), points[i + 3], points[i + 4], points[i + 5] ];
        }
    }
    if (!hit) return undefined;
    if (piece) pieces.push(piece);

    return pieces.filter((piecePoints) => piecePoints.length >= 6);
}

/** Returns the raw points of `stroke` with the pressure that `StrokeBuilder` simulates for each. */
function withSimulatedPressure(stroke: Stroke) {
    const builder = new StrokeBuilder(stroke);
    const points = [ ...stroke.points ];
    for (let i = 0; i + 2 < points.length; i += 3) {
        builder.add(points[i], points[i + 1], points[i + 2], i + 5 >= points.length);
        points[i + 2] = builder.points[builder.points.length - 1].pressure;
    }
    return points;
}

/** Returns the point a fraction `t` of the way from raw point `i` of `points` to the next. */
function interpolatePoint(points: number[], i: number, t: number) {
    return [
        points[i] + (points[i + 3] - points[i]) * t,
        points[i + 1] + (points[i + 4] - points[i + 1]) * t,
        points[i + 2] + (points[i + 5] - points[i + 2]) * t
    ];
}

/**
 * Returns the fractions of the segment from `p` to `q` between which it lies within `reach` of
 * the segment from `a` to `b`, or `undefined` when it never does. The points within `reach` of a
 * segment are the union of a band and two discs, and form a convex shape that the segment from
 * `p` to `q` crosses at most once, so the run is the span of the runs through each of the three.
 * A run shorter than `MIN_CUT` does not count, so a piece that ends on the eraser is not cut again.
 */
function coveredInterval(
    px: number, py: number, qx: number, qy: number,
    ax: number, ay: number, bx: number, by: number, reach: number
) {
    const dx = qx - px;
    const dy = qy - py;
    let from = Infinity;
    let to = -Infinity;
    const include = (start: number, end: number) => {
        if (start > end) return;
        from = Math.min(from, start);
        to = Math.max(to, end);
    };

    const lengthSquared = dx * dx + dy * dy;
    for (const [ cx, cy ] of [ [ ax, ay ], [ bx, by ] ]) {
        const ox = px - cx;
        const oy = py - cy;
        const half = ox * dx + oy * dy;
        const rest = ox * ox + oy * oy - reach * reach;
        if (lengthSquared === 0) {
            if (rest <= 0) include(0, 1);
            continue;
        }
        const discriminant = half * half - lengthSquared * rest;
        if (discriminant < 0) continue;
        const root = Math.sqrt(discriminant);
        include((-half - root) / lengthSquared, (-half + root) / lengthSquared);
    }

    const eraserLength = Math.hypot(bx - ax, by - ay);
    if (eraserLength > 0) {
        const ux = (bx - ax) / eraserLength;
        const uy = (by - ay) / eraserLength;
        let start = -Infinity;
        let end = Infinity;
        // Keeps the fractions at which `value + step * t` lies between `min` and `max`.
        const clamp = (value: number, step: number, min: number, max: number) => {
            if (step === 0) {
                if (value < min || value > max) [ start, end ] = [ Infinity, -Infinity ];
                return;
            }
            const [ first, second ] = [ (min - value) / step, (max - value) / step ];
            start = Math.max(start, Math.min(first, second));
            end = Math.min(end, Math.max(first, second));
        };
        clamp((px - ax) * ux + (py - ay) * uy, dx * ux + dy * uy, 0, eraserLength);
        clamp((py - ay) * ux - (px - ax) * uy, dy * ux - dx * uy, -reach, reach);
        include(start, end);
    }

    from = Math.max(0, from);
    to = Math.min(1, to);
    if (from > to || (lengthSquared > 0 && (to - from) * Math.sqrt(lengthSquared) < MIN_CUT)) return undefined;
    return { from, to };
}

function getThinning(stroke: Pick<Stroke, "tool" | "sensitivity">) {
    return stroke.tool === "highlighter" ? 0 : (stroke.sensitivity ?? DEFAULT_PRESSURE_SENSITIVITY) / 100;
}
