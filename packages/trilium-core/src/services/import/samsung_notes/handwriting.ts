/**
 * Converts a Samsung Notes note that holds drawings to the content of a handwriting note: the
 * strokes of its pages, its text boxes, and its body text as text boxes where Samsung Notes lays it
 * out.
 *
 * Samsung Notes scales text and drawings by the page width over 360, so a world unit is 1/360 of
 * the page width and the body's text keeps the size it has in the app. The pages are stacked into
 * one canvas without bounds, as Samsung Notes scrolls through them.
 *
 * A note written on PDF files becomes a column of sheets instead, one per PDF page, scaled so that a
 * page as wide as the note is `PAGE_WIDTH` across, as a PDF opened in Trilium is. Each point lands
 * on the sheet it falls on, the sheets being apart and centered where the Samsung pages are not.
 * Such a note stays light in a dark theme, as Samsung Notes shows a PDF.
 */

import {
    buildImportedStroke, EVEN_PRESSURE, type ImportedHandwriting, type ImportedSheet, PAGE_GAP, PAGE_WIDTH,
    type SerializedImage, type SerializedStroke, type SerializedTextBox, serializeImportedHandwriting, TEXT_BOX_PADDING
} from "@triliumnext/commons";

import { sanitizeHtml } from "../../sanitizer.js";
import { type ConvertOptions, convertRichText } from "./converter.js";
import {
    type Bounds, DRAWING_OBJECT_TYPES, type EmbeddedObject, type RichText, type SamsungNote, type SamsungPage, type Stroke,
    TemplateType, type TextBox
} from "./format.js";
import { estimateParagraphTops } from "./layout.js";

/** The page width that holds 360 units of text. */
const REFERENCE_WIDTH = 360;
/** The size of body text, which the converter's named sizes are relative to. */
const BODY_FONT_SIZE = 15;
/** The space around the body when the note does not store it, in text units. */
const DEFAULT_MARGINS = { left: 16, top: 10, right: 16, bottom: 10 };
/**
 * How wide a stroke draws, relative to its pen size, as Samsung Notes renders it: a stroke at one
 * pressure (drawn with a finger) about half of it, a marker (a translucent color) all of it
 * whatever the pressure.
 */
const PEN_WIDTH_RATIO = 0.5;
const MARKER_WIDTH_RATIO = 1;
/**
 * A stylus stroke is `base + perPressure × pressure` of its pen size wide. The pressure counts for
 * little: Samsung Notes draws a light stroke nearly as wide as a firm one.
 */
const STYLUS_WIDTH = { base: 0.27, perPressure: 0.58 };
/**
 * The size and sensitivity that draw `STYLUS_WIDTH`. A handwriting stroke of size `s` at a
 * sensitivity of `k` percent is `s × (1 - k + 2k × pressure)` wide.
 */
const STYLUS_SIZE_RATIO = STYLUS_WIDTH.base + STYLUS_WIDTH.perPressure / 2;
const STYLUS_SENSITIVITY = Math.round(100 * STYLUS_WIDTH.perPressure / 2 / STYLUS_SIZE_RATIO);
/** The width of a stroke without a pen size, in world units. */
const DEFAULT_STROKE_WIDTH = 2;

/**
 * Whether the note becomes a handwriting note: a page holds a stroke, a shape or a line, or shows a
 * page of a PDF file, which only a handwriting note can keep.
 */
export function isHandwritingNote(pages: SamsungPage[]): boolean {
    return pages.some((page) => page.strokes.length > 0 || page.pdfPages.length > 0
        || DRAWING_OBJECT_TYPES.some((type) => (page.skipped[type] ?? 0) > 0));
}

export interface ConvertedHandwriting {
    content: string;
    /** How many objects of each kind the handwriting note cannot hold. */
    skipped: Record<string, number>;
    /** Whether the note writes on PDF pages, which Samsung Notes shows light in a dark theme. */
    alwaysLight: boolean;
}

/**
 * Converts the note. `pdfUrls` gives the URL of each PDF file saved as an attachment, by media ID;
 * a page of a PDF without one becomes an empty sheet. `objectHtml` gives the HTML of an object
 * placed in the text other than a table, as `convertRichText()` takes it. An image of the body
 * placed on the page instead becomes an image of the note, at the URL `imageUrl` gives, and
 * leaves the text.
 */
export function convertHandwriting(
    note: SamsungNote, pages: SamsungPage[], pdfUrls = new Map<number, string>(), objectHtml?: ConvertOptions["objectHtml"],
    imageUrl?: (object: EmbeddedObject) => string | undefined
): ConvertedHandwriting {
    const pageWidth = note.pageWidth ?? pages[0]?.width ?? REFERENCE_WIDTH;
    const placement = placePages(pages, pageWidth, pdfUrls);
    const handwriting: Required<Pick<ImportedHandwriting, "strokes" | "texts" | "images">> = { strokes: [], texts: [], images: [] };
    const inlineHtml = objectHtml && ((object: EmbeddedObject) => (object.image?.bounds ? undefined : objectHtml(object)));
    for (const object of note.body.objects ?? []) {
        const bounds = object.image?.bounds;
        const url = bounds && imageUrl?.(object);
        if (bounds && url) handwriting.images.push(convertFreeImage(bounds, object.image?.rotation, url, placement));
    }
    const skipped: Record<string, number> = {};

    let pageTop = 0;
    for (const page of pages) {
        for (const stroke of page.strokes) {
            const converted = convertStroke(stroke, placement, pageTop);
            if (converted) {
                handwriting.strokes.push(JSON.stringify(converted));
            }
        }
        for (const box of page.textBoxes) {
            const html = sanitizeHtml(convertRichText(box.text, { objectHtml: inlineHtml }));
            if (html) {
                handwriting.texts.push({ ...placeTextBox(box, placement, pageTop), s: BODY_FONT_SIZE * placement.textUnit, html });
            }
        }
        for (const [ kind, count ] of Object.entries(page.skipped)) {
            skipped[kind] = (skipped[kind] ?? 0) + count;
        }
        pageTop += page.height;
    }
    handwriting.texts.unshift(...convertBody(note.body, pageWidth, placement, inlineHtml));
    for (const [ index, text ] of handwriting.texts.entries()) {
        text.id = `t${index + 1}`;
    }

    return {
        content: serializeImportedHandwriting({
            paper: PAPERS[pages[0]?.templateType ?? 0] ?? "blank",
            ...handwriting,
            ...(placement.sheets && { sheets: placement.sheets })
        }),
        skipped,
        alwaysLight: !!placement.sheets
    };
}

/**
 * The handwriting paper of each template with a pattern. The paper has one spacing, so the narrow
 * and wide variants share it; the Oxford template is ruled paper with a margin.
 */
const PAPERS: Record<number, string> = {
    [TemplateType.narrowLines]: "ruled",
    [TemplateType.lines]: "ruled",
    [TemplateType.wideLines]: "ruled",
    [TemplateType.oxford]: "ruled",
    [TemplateType.narrowGrid]: "grid",
    [TemplateType.grid]: "grid",
    [TemplateType.wideGrid]: "grid",
    [TemplateType.narrowDots]: "dots",
    [TemplateType.dots]: "dots",
    [TemplateType.wideDots]: "dots"
};

/** Where the content of the pages lands in the handwriting note. */
interface Placement {
    /** Page units per world unit. */
    unit: number;
    /** World units per text unit, 1/360 of the page width. */
    textUnit: number;
    /** A point in page units, `y` counted down the stacked pages, in world units. */
    toWorld(x: number, y: number): { x: number; y: number };
    /** The index of the sheet that `y` (page units down the stacked pages) falls on, 0 without sheets. */
    sheetAt(y: number): number;
    /** The sheets of a note laid out in pages, absent for a canvas without bounds. */
    sheets?: ImportedSheet[];
}

/** A sheet and the area of the stacked pages it shows, in page units. */
interface SheetArea {
    top: number;
    bottom: number;
    left: number;
    worldTop: number;
    worldLeft: number;
}

/**
 * Lays the pages out. Without a PDF, on a canvas without bounds, a world unit being a text unit.
 * With one, as a column of sheets: each page of a PDF is a sheet, and each part of a page that no
 * PDF covers is a sheet without one.
 */
function placePages(pages: SamsungPage[], pageWidth: number, pdfUrls: Map<number, string>): Placement {
    if (!pages.some((page) => page.pdfPages.length)) {
        const unit = pageWidth / REFERENCE_WIDTH;
        return { unit, textUnit: 1, toWorld: (x, y) => ({ x: x / unit, y: y / unit }), sheetAt: () => 0 };
    }

    const unit = pageWidth / PAGE_WIDTH;
    const sheets: ImportedSheet[] = [];
    const areas: SheetArea[] = [];
    let worldTop = 0;
    const addSheet = (top: number, bottom: number, left: number, right: number, source?: ImportedSheet["source"]) => {
        const width = (right - left) / unit;
        const height = (bottom - top) / unit;
        sheets.push({ width, height, ...(source && { source }) });
        areas.push({ top, bottom, left, worldTop, worldLeft: (PAGE_WIDTH - width) / 2 });
        worldTop += height + PAGE_GAP;
    };

    let pageTop = 0;
    for (const page of pages) {
        let covered = 0;
        for (const pdf of page.pdfPages) {
            if (pdf.top - covered >= MIN_BLANK_SHEET * pageWidth) {
                addSheet(pageTop + covered, pageTop + pdf.top, 0, page.width);
            }
            const url = pdfUrls.get(pdf.mediaId);
            addSheet(pageTop + pdf.top, pageTop + pdf.bottom, pdf.left, pdf.right, url ? { url, page: pdf.pageIndex } : undefined);
            covered = Math.max(covered, pdf.bottom);
        }
        if (page.height - covered >= MIN_BLANK_SHEET * pageWidth) {
            addSheet(pageTop + covered, pageTop + page.height, 0, page.width);
        }
        pageTop += page.height;
    }

    // The sheet the point falls on, or the last one above it; the first for a point above them all.
    const sheetAt = (y: number) => Math.max(0, areas.findLastIndex((candidate) => candidate.top <= y));
    return {
        unit,
        textUnit: PAGE_WIDTH / REFERENCE_WIDTH,
        sheets,
        sheetAt,
        toWorld: (x, y) => {
            const area = areas[sheetAt(y)];
            return { x: area.worldLeft + (x - area.left) / unit, y: area.worldTop + (y - area.top) / unit };
        }
    };
}

/**
 * Places a text box of a page, `pageTop` page units down the stacked pages. Samsung Notes turns a
 * box around its middle and a handwriting note around its top left corner, so a turned box takes
 * the corner that the turn around the middle moves, with the height it has in Samsung Notes.
 */
function placeTextBox(box: TextBox, placement: Placement, pageTop: number): Pick<SerializedTextBox, "id" | "x" | "y" | "w" | "r"> {
    const w = (box.right - box.left) / placement.unit;
    const { x, y } = placement.toWorld(box.left, pageTop + box.top);
    if (!box.rotation) {
        return { id: "", x, y, w };
    }
    const h = (box.bottom - box.top) / placement.unit;
    const turn = box.rotation * Math.PI / 180;
    const [ cos, sin ] = [ Math.cos(turn), Math.sin(turn) ];
    const middle = { x: x + w / 2, y: y + h / 2 };
    return {
        id: "",
        x: middle.x - (w / 2 * cos - h / 2 * sin),
        y: middle.y - (w / 2 * sin + h / 2 * cos),
        w,
        r: box.rotation
    };
}

/**
 * Converts an image of the body placed on the page, at `bounds` and turned by `rotation` degrees
 * around its middle, to an image of the note, which turns around its middle too.
 */
function convertFreeImage(
    { left, top, right, bottom }: Bounds, rotation: number | undefined, url: string, placement: Placement
): SerializedImage {
    const { x, y } = placement.toWorld(left, top);
    return { url, x, y, w: (right - left) / placement.unit, h: (bottom - top) / placement.unit, ...(rotation && { r: rotation }) };
}

/** The shortest part of a page, as a share of the page width, that becomes a sheet of its own. */
const MIN_BLANK_SHEET = 0.05;

/**
 * Places each run of consecutive non-empty paragraphs of the body as a text box at the top of its
 * first paragraph, so that a list stays one list. A run that crosses from one sheet to the next is
 * split there, since the sheets are apart. The box spans the width of the body.
 */
function convertBody(body: RichText, pageWidth: number, placement: Placement, objectHtml: ConvertOptions["objectHtml"]): SerializedTextBox[] {
    const margins = body.margins ?? DEFAULT_MARGINS;
    const tops = estimateParagraphTops(body, pageWidth);
    /** Page units per text unit. */
    const textScale = pageWidth / REFERENCE_WIDTH;
    const lines = body.text.split("\n");
    const boxes: SerializedTextBox[] = [];

    let start = 0;
    while (start < lines.length) {
        if (!lines[start].trim()) {
            start++;
            continue;
        }
        const top = (index: number) => margins.top * textScale + tops[index];
        const sheet = placement.sheetAt(top(start));
        let end = start;
        while (end < lines.length && lines[end].trim() && placement.sheetAt(top(end)) === sheet) {
            end++;
        }
        const html = sanitizeHtml(convertRichText(sliceParagraphs(body, start, end), { objectHtml }));
        if (html) {
            const { x, y } = placement.toWorld(margins.left * textScale, top(start));
            boxes.push({
                id: "",
                x: x - TEXT_BOX_PADDING.x,
                y: y - TEXT_BOX_PADDING.y,
                w: (REFERENCE_WIDTH - margins.left - margins.right) * placement.textUnit + 2 * TEXT_BOX_PADDING.x,
                s: BODY_FONT_SIZE * placement.textUnit,
                html
            });
        }
        start = end;
    }
    return boxes;
}

/** The paragraphs `[start, end)` of `body`, with the offsets of their styles and objects moved to match. */
export function sliceParagraphs(body: RichText, start: number, end: number): RichText {
    const lines = body.text.split("\n");
    let from = 0;
    for (let index = 0; index < start; index++) {
        from += lines[index].length + 1;
    }
    const text = lines.slice(start, end).join("\n");
    const to = from + text.length;
    const objects = body.objects
        ?.filter((object) => object.textIndex >= from && object.textIndex < to)
        .map((object) => ({ ...object, textIndex: object.textIndex - from }));

    return {
        text,
        ...(objects?.length && { objects }),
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
 * Converts a stroke to world units, `pageTop` page units down the stacked pages. A translucent
 * color is Samsung Notes' marker, which becomes the highlighter and keeps an even width. A stroke
 * drawn at one pressure keeps an even width; one whose pressure varies follows it as
 * `STYLUS_WIDTH` says.
 */
function convertStroke(stroke: Stroke, placement: Placement, pageTop: number): SerializedStroke | undefined {
    const alpha = stroke.color === undefined ? 0xff : stroke.color >>> 24;
    const isMarker = alpha < 0xff;
    const color = stroke.color === undefined ? undefined : `#${(stroke.color & 0xffffff).toString(16).padStart(6, "0")}`;
    const look: Pick<SerializedStroke, "t" | "c"> = { ...(isMarker && { t: "h" as const }), ...(color && { c: color }) };
    const first = stroke.points[0]?.pressure;
    const isEven = isMarker || stroke.points.every(({ pressure }) => pressure === first);
    const ratio = isMarker ? MARKER_WIDTH_RATIO : isEven ? PEN_WIDTH_RATIO : STYLUS_SIZE_RATIO;
    const width = stroke.penSize === undefined
        ? DEFAULT_STROKE_WIDTH * placement.textUnit
        : stroke.penSize * ratio / placement.unit;

    const points = stroke.points.flatMap(({ x, y, pressure }) => {
        const world = placement.toWorld(x, pageTop + y);
        return [ world.x, world.y, isEven ? EVEN_PRESSURE : pressure ];
    });
    return buildImportedStroke(look, width, isEven ? 0 : STYLUS_SENSITIVITY, points);
}
