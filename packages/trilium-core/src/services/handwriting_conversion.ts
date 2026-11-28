import {
    buildImportedStroke, type ConvertToHandwritingResponse, EVEN_PRESSURE, HANDWRITING_MIME,
    type SerializedStroke, serializeImportedHandwriting
} from "@triliumnext/commons";
import { t } from "i18next";

import type BNote from "../becca/entities/bnote.js";
import { ValidationError } from "../errors.js";
import noteService from "./notes.js";
import { getSql } from "./sql/index.js";

/** The content of the handwriting note that a canvas becomes. */
export interface CanvasConversion {
    content: string;
    /** How many elements of the canvas the handwriting note does not hold. */
    skippedElements: number;
}

/**
 * Converts the scene of a canvas note to the content of a handwriting note on an infinite canvas.
 * Only the freehand strokes are kept, with their color, their width and their pressure. Excalidraw
 * measures in pixels at 96 dpi, as a handwriting note does, so positions are kept.
 */
export function convertCanvasToHandwriting(content: string): CanvasConversion {
    const scene = parseScene(content);
    const elements: unknown[] = Array.isArray(scene.elements) ? scene.elements : [];
    const strokes: string[] = [];
    let skippedElements = 0;
    for (const value of elements) {
        const element = asRecord(value);
        if (!element || element.isDeleted === true) continue;
        const stroke = element.type === "freedraw" ? convertFreedraw(element) : undefined;
        if (stroke) {
            strokes.push(JSON.stringify(stroke));
        } else {
            skippedElements++;
        }
    }

    const paper = asRecord(scene.appState)?.gridModeEnabled === true ? "grid" : "blank";
    return { content: serializeImportedHandwriting({ paper, strokes }), skippedElements };
}

/**
 * Converts a canvas note in place to a handwriting note. A revision of the canvas is saved first,
 * as the conversion drops every element that is not a freehand stroke.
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

    const { content, skippedElements } = convertCanvasToHandwriting(scene);

    // One transaction, so that a sync peer never sees the new type with the scene as its content.
    getSql().transactional(() => {
        note.saveRevision({ description: t("note_conversion.revision_before_handwriting"), source: "manual" });

        // The type changes before the content, so that `updateNoteData()` scans it as handwriting.
        note.type = "code";
        note.mime = HANDWRITING_MIME;
        note.save();

        noteService.updateNoteData(note.noteId, content);
    });
    return { skippedElements };
}

export default {
    convertCanvasToHandwriting,
    convertNoteToHandwriting
};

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
 * `size` for a stroke width of 1, the `thinning`, and the color of its default, black ink.
 */
const FREEDRAW_SIZE = 4.25;
const FREEDRAW_THINNING = 0.6;
const FREEDRAW_BLACK = "#1e1e1e";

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
        ...(strokeColor.toLowerCase() !== FREEDRAW_BLACK && { c: strokeColor })
    };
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
