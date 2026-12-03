/**
 * Converts a Samsung Notes note that holds drawings to the content of a handwriting note: the
 * strokes of its pages, its text boxes, and its body text as text boxes where Samsung Notes lays it
 * out.
 *
 * Samsung Notes scales text and drawings by the page width over 360, so a world unit is 1/360 of
 * the page width and the body's text keeps the size it has in the app. The pages are stacked into
 * one canvas without bounds, as Samsung Notes scrolls through them.
 */

import {
    buildImportedStroke, EVEN_PRESSURE, type ImportedHandwriting, type SerializedStroke, type SerializedTextBox,
    serializeImportedHandwriting, TEXT_BOX_PADDING
} from "@triliumnext/commons";

import { sanitizeHtml } from "../../sanitizer.js";
import { convertRichText } from "./converter.js";
import { DRAWING_OBJECT_TYPES, type RichText, type SamsungNote, type SamsungPage, type Stroke } from "./format.js";
import { estimateParagraphTops } from "./layout.js";

/** The page width that holds 360 units of text. */
const REFERENCE_WIDTH = 360;
/** The size of body text, which the converter's named sizes are relative to. */
const BODY_FONT_SIZE = 15;
/** The space around the body when the note does not store it, in text units. */
const DEFAULT_MARGINS = { left: 16, top: 10, right: 16, bottom: 10 };
/**
 * How wide a stroke draws, relative to its pen size: a pen draws about half of it, a marker
 * (a translucent color) nearly all of it.
 */
const PEN_WIDTH_RATIO = 0.5;
const MARKER_WIDTH_RATIO = 0.9;
/** The width of a stroke without a pen size, in world units. */
const DEFAULT_STROKE_WIDTH = 2;

/** Whether a page of the note holds a stroke, a shape or a line. */
export function hasDrawings(pages: SamsungPage[]): boolean {
    return pages.some((page) => page.strokes.length > 0
        || DRAWING_OBJECT_TYPES.some((type) => (page.skipped[type] ?? 0) > 0));
}

export interface ConvertedHandwriting {
    content: string;
    /** How many objects of each kind the handwriting note cannot hold. */
    skipped: Record<string, number>;
}

export function convertHandwriting(note: SamsungNote, pages: SamsungPage[]): ConvertedHandwriting {
    const pageWidth = note.pageWidth ?? pages[0]?.width ?? REFERENCE_WIDTH;
    const scale = pageWidth / REFERENCE_WIDTH;
    const handwriting: Required<Pick<ImportedHandwriting, "strokes" | "texts">> = { strokes: [], texts: [] };
    const skipped: Record<string, number> = {};

    let pageTop = 0;
    for (const page of pages) {
        for (const stroke of page.strokes) {
            const converted = convertStroke(stroke, scale, pageTop);
            if (converted) {
                handwriting.strokes.push(JSON.stringify(converted));
            }
        }
        for (const box of page.textBoxes) {
            const html = sanitizeHtml(convertRichText(box.text));
            if (html) {
                handwriting.texts.push({
                    id: "",
                    x: box.left / scale,
                    y: (pageTop + box.top) / scale,
                    w: (box.right - box.left) / scale,
                    s: BODY_FONT_SIZE,
                    html
                });
            }
        }
        for (const [ kind, count ] of Object.entries(page.skipped)) {
            skipped[kind] = (skipped[kind] ?? 0) + count;
        }
        pageTop += page.height;
    }
    handwriting.texts.unshift(...convertBody(note.body, pageWidth, scale));
    for (const [ index, text ] of handwriting.texts.entries()) {
        text.id = `t${index + 1}`;
    }

    return {
        content: serializeImportedHandwriting({ paper: "blank", ...handwriting }),
        skipped
    };
}

/**
 * Places each run of consecutive non-empty paragraphs of the body as a text box at the top of its
 * first paragraph, so that a list stays one list. The box spans the width of the body.
 */
function convertBody(body: RichText, pageWidth: number, scale: number): SerializedTextBox[] {
    const margins = body.margins ?? DEFAULT_MARGINS;
    const tops = estimateParagraphTops(body, pageWidth);
    const lines = body.text.split("\n");
    const boxes: SerializedTextBox[] = [];

    let start = 0;
    while (start < lines.length) {
        if (!lines[start].trim()) {
            start++;
            continue;
        }
        let end = start;
        while (end < lines.length && lines[end].trim()) {
            end++;
        }
        const html = sanitizeHtml(convertRichText(sliceParagraphs(body, start, end)));
        if (html) {
            boxes.push({
                id: "",
                x: margins.left - TEXT_BOX_PADDING.x,
                y: margins.top + tops[start] / scale - TEXT_BOX_PADDING.y,
                w: REFERENCE_WIDTH - margins.left - margins.right + 2 * TEXT_BOX_PADDING.x,
                s: BODY_FONT_SIZE,
                html
            });
        }
        start = end;
    }
    return boxes;
}

/** The paragraphs `[start, end)` of `body`, with the offsets of their styles moved to match. */
export function sliceParagraphs(body: RichText, start: number, end: number): RichText {
    const lines = body.text.split("\n");
    let from = 0;
    for (let index = 0; index < start; index++) {
        from += lines[index].length + 1;
    }
    const text = lines.slice(start, end).join("\n");
    const to = from + text.length;

    return {
        text,
        spans: body.spans
            .filter((span) => span.end > from && span.start < to)
            .map((span) => ({ ...span, start: Math.max(span.start, from) - from, end: Math.min(span.end, to) - from })),
        paragraphs: body.paragraphs
            .filter((record) => record.end > start && record.start < end)
            .map((record) => ({
                ...record,
                start: Math.max(record.start, start) - start,
                end: Math.min(record.end, end) - start
            }))
    };
}

/**
 * Converts a stroke to world units, `pageTop` page units down the canvas. A translucent color is
 * Samsung Notes' marker, which becomes the highlighter. A stroke drawn at one pressure keeps an
 * even width; one whose pressure varies follows it.
 */
function convertStroke(stroke: Stroke, scale: number, pageTop: number): SerializedStroke | undefined {
    const alpha = stroke.color === undefined ? 0xff : stroke.color >>> 24;
    const isMarker = alpha < 0xff;
    const color = stroke.color === undefined ? undefined : `#${(stroke.color & 0xffffff).toString(16).padStart(6, "0")}`;
    const look: Pick<SerializedStroke, "t" | "c"> = { ...(isMarker && { t: "h" as const }), ...(color && { c: color }) };
    const width = stroke.penSize === undefined
        ? DEFAULT_STROKE_WIDTH
        : stroke.penSize * (isMarker ? MARKER_WIDTH_RATIO : PEN_WIDTH_RATIO) / scale;

    const first = stroke.points[0]?.pressure;
    const isEven = stroke.points.every(({ pressure }) => pressure === first);
    const points = stroke.points.flatMap(({ x, y, pressure }) => [
        x / scale, (pageTop + y) / scale, isEven ? EVEN_PRESSURE : pressure
    ]);
    // At a sensitivity of 100, a stroke is as wide as twice its size times the pressure.
    return isEven
        ? buildImportedStroke(look, width, 0, points)
        : buildImportedStroke(look, width / 2, 100, points);
}
