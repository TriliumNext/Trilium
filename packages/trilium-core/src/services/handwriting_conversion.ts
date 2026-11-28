import {
    buildImportedStroke, colorSpan, type ConvertToHandwritingResponse, estimateTextWidth, EVEN_PRESSURE,
    getTextBoxWidth, HANDWRITING_MIME, NOTE_TYPE_IMAGE_ATTACHMENTS, POSITION_SCALE, type SerializedImage,
    serializeImportedHandwriting, type SerializedStroke, type SerializedTextBox, TEXT_BOX_PADDING
} from "@triliumnext/commons";
import { t } from "i18next";

import becca from "../becca/becca.js";
import type BNote from "../becca/entities/bnote.js";
import { ValidationError } from "../errors.js";
import noteService from "./notes.js";
import { getSql } from "./sql/index.js";
import { decodeStrictBase64 } from "./utils/binary.js";
import { escapeHtml } from "./utils/index.js";

/** The content of the handwriting note that a canvas becomes. */
export interface CanvasConversion {
    content: string;
    /** How many elements of the canvas the handwriting note does not hold. */
    skippedElements: number;
}

/** The picture of a canvas, which its shapes are cut out of. */
export interface CanvasPicture {
    /** The SVG that the canvas saves of its scene, which must show the scene as it is. */
    picture: string;
    /** Saves the SVG of a shape, and returns the URL that serves it, if it could be saved. */
    save(svg: string): string | undefined;
}

/**
 * Converts the scene of a canvas note to the content of a handwriting note on an infinite canvas.
 * The freehand strokes are kept with their color, their width and their pressure, the text
 * becomes text boxes, and an image whose `fileId` is in `imageUrls` stays an image at that URL,
 * which must match the client's `IMAGE_URL_PATTERN`. Given the picture of the canvas, each
 * rectangle, diamond, ellipse, line and arrow becomes an image cut out of it. Excalidraw measures
 * in pixels at 96 dpi, as a handwriting note does, so positions are kept.
 */
export function convertCanvasToHandwriting(
    content: string, imageUrls: ReadonlyMap<string, string> = new Map(), shapes?: CanvasPicture
): CanvasConversion {
    const scene = parseScene(content);
    const elements: unknown[] = Array.isArray(scene.elements) ? scene.elements : [];
    const pictures = shapes && cutShapePictures(shapes.picture, elements);
    const strokes: string[] = [];
    const images: SerializedImage[] = [];
    const texts: SerializedTextBox[] = [];
    let skippedElements = 0;
    for (const value of elements) {
        const element = asRecord(value);
        if (!element || element.isDeleted === true) continue;
        const stroke = element.type === "freedraw" ? convertFreedraw(element) : undefined;
        const image = element.type === "image"
            ? convertImage(element, imageUrls)
            : saveShapePicture(pictures?.get(element), shapes);
        const text = element.type === "text" ? convertText(element) : undefined;
        if (stroke) {
            strokes.push(JSON.stringify(stroke));
        } else if (image) {
            images.push(image);
        } else if (text) {
            texts.push({ id: `t${texts.length + 1}`, ...text });
        } else {
            skippedElements++;
        }
    }

    const paper = asRecord(scene.appState)?.gridModeEnabled === true ? "grid" : "blank";
    return { content: serializeImportedHandwriting({ paper, strokes, images, texts }), skippedElements };
}

/**
 * Converts a canvas note in place to a handwriting note, whose images refer to the image
 * attachments of the canvas. A revision of the canvas is saved first, as the conversion drops the
 * elements that a handwriting note cannot hold, and deletes the attachments that only the canvas
 * used: its picture, its library items and the images that the handwriting note does not show.
 *
 * Must be called within a CLS context (Express routes already provide one).
 */
export function convertNoteToHandwriting(note: BNote): ConvertToHandwritingResponse {
    if (note.type !== "canvas") {
        throw new ValidationError(`Note '${note.noteId}' of type '${note.type}' is not a canvas note.`);
    }
    if (!note.isContentAvailable()) {
        throw new ValidationError(`Note '${note.noteId}' content is not available; a protected session may be required.`);
    }
    const scene = note.getContent();
    if (typeof scene !== "string") {
        throw new ValidationError(`Note '${note.noteId}' does not have textual content.`);
    }

    // The canvas keeps each image as an image attachment titled with the `fileId` of its element.
    const imageUrls = new Map<string, string>();
    for (const { attachmentId, title } of note.getAttachmentsByRole("image")) {
        if (!attachmentId || title === NOTE_TYPE_IMAGE_ATTACHMENTS.canvas) continue;
        imageUrls.set(title, `api/attachments/${attachmentId}/image/${encodeURIComponent(title)}`);
    }
    const picture = readCurrentPicture(note);

    // One transaction, so that a sync peer never sees the new type with the scene as its content.
    return getSql().transactional(() => {
        note.saveRevision({ description: t("note_conversion.revision_before_handwriting"), source: "manual" });

        // The images and the shapes are saved after the revision, which holds the canvas as it was.
        saveSceneImages(note, scene, imageUrls);
        let shapeCount = 0;
        const { content, skippedElements } = convertCanvasToHandwriting(scene, imageUrls, picture && {
            picture,
            save(svg) {
                const title = `shape${++shapeCount}.svg`;
                const { attachmentId } = note.saveAttachment({ role: "image", mime: "image/svg+xml", title, content: svg });
                return attachmentId && `api/attachments/${attachmentId}/image/${title}`;
            }
        });

        // The type changes before the content, so that `updateNoteData()` scans it as handwriting.
        note.type = "code";
        note.mime = HANDWRITING_MIME;
        note.save();

        noteService.updateNoteData(note.noteId, content);

        for (const attachment of note.getAttachments()) {
            const isShown = content.includes(`api/attachments/${attachment.attachmentId}/image/`);
            if (attachment.role === CANVAS_LIBRARY_ROLE || (attachment.role === "image" && !isShown)) {
                attachment.markAsDeleted();
            }
        }
        return { skippedElements };
    });
}

/** The start of the data URL of an image, which Excalidraw encodes as base64. */
const IMAGE_DATA_URL = /^data:(image\/[a-z0-9.+-]+);base64,/i;

/**
 * Saves the images that the scene of an older canvas holds in its `files`, as data URLs, and that
 * its elements show, as image attachments of `note` titled with their `fileId`, which is how a
 * canvas saves its images now. Adds the URL of each one to `imageUrls`.
 */
function saveSceneImages(note: BNote, content: string, imageUrls: Map<string, string>) {
    const scene = parseScene(content);
    const files = asRecord(scene.files);
    if (!files || !Array.isArray(scene.elements)) return;
    for (const value of scene.elements as unknown[]) {
        const { type, fileId, isDeleted } = asRecord(value) ?? {};
        if (type !== "image" || isDeleted === true || typeof fileId !== "string" || imageUrls.has(fileId)) continue;
        const dataUrl = asRecord(files[fileId])?.dataURL;
        const start = typeof dataUrl === "string" ? IMAGE_DATA_URL.exec(dataUrl) : null;
        const data = typeof dataUrl === "string" && start ? decodeStrictBase64(dataUrl.slice(start[0].length)) : undefined;
        if (!start || !data) continue;

        const { attachmentId } = note.saveAttachment({ role: "image", mime: start[1].toLowerCase(), title: fileId, content: data });
        if (attachmentId) imageUrls.set(fileId, `api/attachments/${attachmentId}/image/${encodeURIComponent(fileId)}`);
    }
}

/**
 * Returns the picture that the canvas saved of `note`, or `undefined` when it has none or the
 * content changed since. The canvas saves its picture a few seconds after its content.
 */
function readCurrentPicture(note: BNote) {
    const picture = note.getAttachmentsByRole("image")
        .find(({ title }) => title === NOTE_TYPE_IMAGE_ATTACHMENTS.canvas);
    const contentDate = becca.getBlob(note)?.utcDateModified;
    if (!picture?.utcDateModified || !contentDate || picture.utcDateModified < contentDate) return undefined;
    const svg = picture.getContent();
    return typeof svg === "string" ? svg : undefined;
}

export default {
    convertCanvasToHandwriting,
    convertNoteToHandwriting
};

/** The role of the attachments that hold the items of a canvas note's library. */
const CANVAS_LIBRARY_ROLE = "canvasLibraryItem";

type JsonRecord = Record<string, unknown>;

/** Returns the scene of a canvas note, which is empty for a note never drawn on. */
function parseScene(content: string): JsonRecord {
    if (!content.trim()) return {};
    let scene: JsonRecord | undefined;
    try {
        scene = asRecord(JSON.parse(content));
    } catch {
        scene = undefined;
    }
    if (!scene) throw new ValidationError("The content of the note is not a canvas scene.");
    return scene;
}

/**
 * How Excalidraw draws a freehand stroke with perfect-freehand, in `getFreeDrawSvgPath()`: the
 * `size` for a stroke width of 1 and the `thinning`.
 */
const FREEDRAW_SIZE = 4.25;
const FREEDRAW_THINNING = 0.6;
/** The colors of black ink and text, of which the first is Excalidraw's default. */
const BLACK_INK = [ "#1e1e1e", "#000000", "#000" ];

/**
 * Returns the radius of an Excalidraw stroke at `pressure`, as a share of its size. Excalidraw
 * eases the radius, which a handwriting note does not.
 */
function getRadiusShare(pressure: number) {
    return Math.sin((0.5 - FREEDRAW_THINNING * (0.5 - pressure)) * Math.PI / 2);
}

/** The radius of a handwriting stroke at full pressure, as a share of its size, at the same thinning. */
const FULL_PRESSURE_SHARE = 0.5 + FREEDRAW_THINNING / 2;

/**
 * Returns the handwriting stroke of a freehand stroke of Excalidraw, or `undefined` for one that
 * cannot be seen or read.
 */
function convertFreedraw(element: JsonRecord): SerializedStroke | undefined {
    const look = convertLook(element);
    const positions = getPositions(element);
    const width = element.strokeWidth;
    if (!look || !positions?.length || !isFiniteNumber(width)) return undefined;
    const size = width * FREEDRAW_SIZE;

    const rawPressures: unknown[] = Array.isArray(element.pressures) ? element.pressures : [];
    const pressures = positions.map((_, index) => {
        const pressure = rawPressures[index];
        return isFiniteNumber(pressure) ? Math.min(1, Math.max(0, pressure)) : EVEN_PRESSURE;
    });
    const isSimulated = element.simulatePressure !== false;
    const even = positions.flatMap(([ x, y ]) => [ x, y, EVEN_PRESSURE ]);

    // The highlighter has one width: that of the stroke where it is widest.
    if (look.t) {
        const widest = isSimulated ? EVEN_PRESSURE : Math.max(...pressures);
        return buildImportedStroke(look, 2 * size * getRadiusShare(widest), 0, even);
    }

    // A handwriting note simulates the pressure in its own way, around the same middle width.
    if (isSimulated) {
        const stroke = buildImportedStroke(
            look, 2 * size * getRadiusShare(EVEN_PRESSURE), FREEDRAW_THINNING * 100, even);
        return stroke && { ...stroke, s: 1 };
    }

    // The stroke is as wide as Excalidraw's at full pressure, and each pressure is the one that
    // gives the handwriting stroke the radius of Excalidraw's at that point.
    const scale = getRadiusShare(1) / FULL_PRESSURE_SHARE;
    const points = positions.flatMap(([ x, y ], index) => [
        x, y,
        (getRadiusShare(pressures[index]) / scale - (0.5 - FREEDRAW_THINNING / 2)) / FREEDRAW_THINNING
    ]);
    return buildImportedStroke(look, size * scale, FREEDRAW_THINNING * 100, points);
}

/**
 * Returns the tool and the color of a stroke, or `undefined` for one that cannot be seen.
 * Excalidraw's black ink takes the color of the text, which is left out of a saved stroke, and
 * translucent ink is the highlighter's.
 */
function convertLook({ strokeColor, opacity }: JsonRecord): Pick<SerializedStroke, "t" | "c"> | undefined {
    const alpha = isFiniteNumber(opacity) ? opacity : 100;
    if (typeof strokeColor !== "string" || strokeColor === "transparent" || alpha <= 0) return undefined;
    return {
        ...(alpha < 100 && { t: "h" as const }),
        ...(!isBlack(strokeColor) && { c: strokeColor })
    };
}

function isBlack(color: string) {
    return BLACK_INK.includes(color.toLowerCase());
}

/**
 * Returns the image of an image element, or `undefined` for one that cannot be seen or that has
 * no URL. A handwriting note shows a whole image upright, so a rotated image keeps its place
 * without its rotation, and a cropped one is laid out so that the part the canvas showed stays
 * where it was.
 */
function convertImage(
    { fileId, x, y, width, height, opacity, crop }: JsonRecord, imageUrls: ReadonlyMap<string, string>
): SerializedImage | undefined {
    const url = typeof fileId === "string" ? imageUrls.get(fileId) : undefined;
    if (!url || opacity === 0) return undefined;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(width) || !isFiniteNumber(height)) return undefined;
    if (width <= 0 || height <= 0) return undefined;

    const shown = asRecord(crop);
    const fields = [ shown?.x, shown?.y, shown?.width, shown?.height, shown?.naturalWidth, shown?.naturalHeight ];
    if (!fields.every(isFiniteNumber)) return { url, x, y, w: width, h: height };
    const [ cropX, cropY, cropWidth, cropHeight, naturalWidth, naturalHeight ] = fields;
    if (cropWidth <= 0 || cropHeight <= 0) return { url, x, y, w: width, h: height };
    const [ scaleX, scaleY ] = [ width / cropWidth, height / cropHeight ];
    return {
        url,
        x: x - cropX * scaleX,
        y: y - cropY * scaleY,
        w: naturalWidth * scaleX,
        h: naturalHeight * scaleY
    };
}

/**
 * Returns the text box of a text element, or `undefined` for one that cannot be seen. The text
 * keeps its lines, its color, its font size and its alignment, and starts where it does on the
 * canvas, upright. Black text takes the theme's text color.
 */
function convertText(element: JsonRecord): Omit<SerializedTextBox, "id"> | undefined {
    const { x, y, width, fontSize, strokeColor, opacity, textAlign } = element;
    // Excalidraw wraps the text of an element of a set width, and keeps the text as typed too.
    const isWrapped = element.autoResize === false && typeof element.originalText === "string";
    const text = isWrapped ? element.originalText : element.text;
    if (typeof text !== "string" || !text.trim() || opacity === 0) return undefined;
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(width)) return undefined;
    const size = isFiniteNumber(fontSize) && fontSize > 0 ? fontSize : DEFAULT_FONT_SIZE;

    // A text box has another font, so a box as wide as the element could break a line of its own.
    const textWidth = isWrapped ? width : Math.max(width, estimateTextWidth(text, size));
    const alignment = textAlign === "center" || textAlign === "right" ? textAlign : undefined;
    const widened = textWidth - width;
    const shift = alignment === "center" ? widened / 2 : alignment === "right" ? widened : 0;

    const lines = text.split(/\r\n|\r|\n/).map(escapeHtml).join("<br>");
    const html = typeof strokeColor === "string" && strokeColor !== "transparent" && !isBlack(strokeColor)
        ? colorSpan(strokeColor, lines)
        : lines;
    return {
        x: x - shift - TEXT_BOX_PADDING.x,
        y: y - TEXT_BOX_PADDING.y,
        w: getTextBoxWidth(textWidth),
        s: size,
        html: `<p${alignment ? ` style="text-align:${alignment};"` : ""}>${html}</p>`
    };
}

/** The font size of Excalidraw's text tool. */
const DEFAULT_FONT_SIZE = 20;

/** A shape as an SVG of its own, and the rectangle it covers on the canvas. */
interface ShapePicture {
    svg: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

/** The elements that become images cut out of the picture of the canvas. */
const SHAPE_TYPES = new Set([ "rectangle", "diamond", "ellipse", "line", "arrow" ]);
/**
 * The space kept around a shape, in world units, on top of twice its stroke width. The hand-drawn
 * line of a shape, the head of an arrow and the bend of a curve reach outside of its box.
 */
const SHAPE_MARGIN = 24;
/** How far the place of an element in the picture can be from its place in the scene. */
const POSITION_TOLERANCE = 0.5;

/**
 * Returns the picture of each shape among `elements`, cut out of `picture`, the SVG that
 * Excalidraw exports of the scene. The export holds one node for each element that is not deleted,
 * in their order, which is moved to the place of the element in the scene, less the top left
 * corner of the scene. Returns `undefined` unless every node is at the place of its element, as a
 * picture of another state of the scene would show other shapes.
 */
function cutShapePictures(picture: string, elements: unknown[]): Map<JsonRecord, ShapePicture> | undefined {
    const shown: JsonRecord[] = [];
    for (const value of elements) {
        const element = asRecord(value);
        if (element && element.isDeleted !== true) shown.push(element);
    }
    const nodes = readPictureNodes(picture);
    if (!nodes || nodes.length !== shown.length) return undefined;

    let offset: { x: number, y: number } | undefined;
    for (const [ index, { x, y } ] of nodes.entries()) {
        const element = shown[index];
        if (!isFiniteNumber(element.x) || !isFiniteNumber(element.y)) return undefined;
        offset ??= { x: x - element.x, y: y - element.y };
        if (Math.abs(x - element.x - offset.x) > POSITION_TOLERANCE) return undefined;
        if (Math.abs(y - element.y - offset.y) > POSITION_TOLERANCE) return undefined;
    }

    const pictures = new Map<JsonRecord, ShapePicture>();
    for (const [ index, element ] of shown.entries()) {
        const box = SHAPE_TYPES.has(String(element.type)) ? getShapeBox(element) : undefined;
        if (!box || !offset) continue;
        const [ left, top ] = [ round(box.x + offset.x), round(box.y + offset.y) ];
        const [ width, height ] = [ round(box.width), round(box.height) ];
        pictures.set(element, {
            ...box,
            svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}" `
                + `width="${width}" height="${height}">${nodes[index].markup}</svg>`
        });
    }
    return pictures;
}

/** Saves the picture of a shape, and returns its image, if there is a picture and it was saved. */
function saveShapePicture(shape: ShapePicture | undefined, shapes: CanvasPicture | undefined): SerializedImage | undefined {
    const url = shape && shapes?.save(shape.svg);
    return shape && url ? { url, x: shape.x, y: shape.y, w: shape.width, h: shape.height } : undefined;
}

/** A tag of an SVG: whether it closes an element, its name, and its attributes. */
const SVG_TAG = /<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const TRANSLATE = /translate\(\s*(-?[\d.e+-]+)[\s,]+(-?[\d.e+-]+)\s*\)/;

/**
 * Returns the nodes that the exported `picture` holds after its definitions, each with the place
 * it is first moved to, or `undefined` for a picture that cannot be read. A mask belongs to the
 * node that follows it.
 */
function readPictureNodes(picture: string) {
    const definitionsEnd = picture.indexOf("</defs>");
    const end = picture.lastIndexOf("</svg>");
    if (definitionsEnd < 0 || end < 0) return undefined;
    const body = picture.slice(definitionsEnd + "</defs>".length, end);

    const nodes: { markup: string, x: number, y: number }[] = [];
    let depth = 0;
    let nodeStart = 0;
    let markupStart: number | undefined;
    for (const tag of body.matchAll(SVG_TAG)) {
        const [ text, isClosing, name, attributes ] = tag;
        if (depth === 0 && !isClosing) {
            nodeStart = tag.index;
            markupStart ??= tag.index;
        }
        if (isClosing) {
            depth--;
        } else if (!attributes.endsWith("/")) {
            depth++;
        }
        if (depth < 0) return undefined;
        if (depth > 0 || name === "mask") continue;

        const nodeEnd = tag.index + text.length;
        const place = TRANSLATE.exec(body.slice(nodeStart, nodeEnd));
        const [ x, y ] = [ Number(place?.[1]), Number(place?.[2]) ];
        if (markupStart === undefined || !Number.isFinite(x) || !Number.isFinite(y)) return undefined;
        nodes.push({ markup: body.slice(markupStart, nodeEnd), x, y });
        markupStart = undefined;
    }
    return depth === 0 ? nodes : undefined;
}

/**
 * Returns the rectangle that a shape covers on the canvas with its `SHAPE_MARGIN`, or `undefined`
 * for one that cannot be read. A line or an arrow covers its points, and a turned shape the box
 * around its turned corners.
 */
function getShapeBox(element: JsonRecord) {
    const { x, y, width, height, angle, strokeWidth, type } = element;
    if (!isFiniteNumber(x) || !isFiniteNumber(y)) return undefined;
    let corners: number[][];
    if (type === "line" || type === "arrow") {
        const positions = getPositions({ x, y, points: element.points });
        if (!positions?.length) return undefined;
        const xs = positions.map(([ px ]) => px);
        const ys = positions.map(([ , py ]) => py);
        corners = [ [ Math.min(...xs), Math.min(...ys) ], [ Math.max(...xs), Math.max(...ys) ] ];
    } else {
        if (!isFiniteNumber(width) || !isFiniteNumber(height)) return undefined;
        corners = [ [ x, y ], [ x + width, y + height ] ];
    }

    const [ [ left, top ], [ right, bottom ] ] = corners;
    const turned = turn([ [ left, top ], [ right, top ], [ right, bottom ], [ left, bottom ] ], angle);
    const xs = turned.map(([ px ]) => px);
    const ys = turned.map(([ , py ]) => py);
    const margin = SHAPE_MARGIN + 2 * (isFiniteNumber(strokeWidth) ? Math.max(0, strokeWidth) : 0);
    return {
        x: Math.min(...xs) - margin,
        y: Math.min(...ys) - margin,
        width: Math.max(...xs) - Math.min(...xs) + 2 * margin,
        height: Math.max(...ys) - Math.min(...ys) + 2 * margin
    };
}

/** Rounds to the precision of a saved position, so that the picture and its place agree. */
function round(value: number) {
    return Math.round(value * POSITION_SCALE) / POSITION_SCALE;
}

/**
 * Returns the points of a freehand stroke on the canvas, or `undefined` when one cannot be read.
 * Excalidraw saves them relative to the element, and turns the element about the middle of its
 * points.
 */
function getPositions({ x, y, angle, points }: JsonRecord): number[][] | undefined {
    if (!isFiniteNumber(x) || !isFiniteNumber(y) || !Array.isArray(points)) return undefined;
    const positions: number[][] = [];
    for (const point of points as unknown[]) {
        const [ px, py ]: unknown[] = Array.isArray(point) ? point : [];
        if (!isFiniteNumber(px) || !isFiniteNumber(py)) return undefined;
        positions.push([ x + px, y + py ]);
    }
    return turn(positions, angle);
}

/** Returns `positions` turned by `angle` about the middle of the box around them. */
function turn(positions: number[][], angle: unknown): number[][] {
    if (!isFiniteNumber(angle) || !angle || !positions.length) return positions;

    const xs = positions.map(([ px ]) => px);
    const ys = positions.map(([ , py ]) => py);
    const centerX = (Math.min(...xs) + Math.max(...xs)) / 2;
    const centerY = (Math.min(...ys) + Math.max(...ys)) / 2;
    const [ cos, sin ] = [ Math.cos(angle), Math.sin(angle) ];
    return positions.map(([ px, py ]) => [
        centerX + (px - centerX) * cos - (py - centerY) * sin,
        centerY + (px - centerX) * sin + (py - centerY) * cos
    ]);
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value);
}

function asRecord(value: unknown): JsonRecord | undefined {
    return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : undefined;
}
