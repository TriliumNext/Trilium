import "./handwriting_print.css";

import { TEXT_BOX_PADDING } from "@triliumnext/commons/src/lib/handwriting.js";

import { sanitizeNoteContentHtml } from "../../../services/sanitize_content";
import { isHtmlEmpty } from "../../../services/utils";
import {
    AUTO_COLOR, getStrokeSvgPath, HIGHLIGHTER_ALPHA, type InkDocument, type InkImage,
    type InkTextBox, parseInkDocument
} from "./ink_document";
import { createPaperLines, createSvgElement } from "./ink_paper";
import { getContentArea } from "./ink_thumbnail";

/** The color of the ink that follows the theme, on white paper. */
const PRINT_AUTO_COLOR = "#000";
/** The height of a text box before it is measured, in world units, which leaves its text room to wrap. */
const UNMEASURED_HEIGHT = 100_000;

/** The longest side of a printed page, in CSS pixels: 200 inches, the largest page a PDF viewer such as Acrobat shows. */
const MAX_PAGE_SIDE = 200 * 96;

/** A handwriting note drawn for printing. */
export interface HandwritingPrint {
    /**
     * The size of the page that the drawing fills, in CSS pixels: its own size, at one CSS pixel
     * per world unit, or smaller to stay within {@link MAX_PAGE_SIDE}, in whole points. `undefined`
     * for an empty canvas.
     */
    pageSize?: { width: number, height: number };
}

/**
 * Fills `container` with a handwriting note of `content` for printing: a canvas without bounds as
 * one SVG picture of its content, printed on a page of its own size. Strokes are vector
 * paths and the text of text boxes stays text, so the picture is sharp at any size. The note boxes
 * are left out, as from the thumbnail.
 *
 * @returns `false` for a note laid out in pages, which is not drawn.
 */
export async function renderHandwritingPrint(content: string, container: HTMLElement): Promise<HandwritingPrint | false> {
    const doc = parseInkDocument(content);
    if (doc.layout !== "infinite") return false;

    const svg = createSvgElement("svg", { class: "handwriting-print" });
    const imageLayer = createSvgElement("g");
    const inkLayer = createSvgElement("g");
    const textLayer = createSvgElement("g");
    svg.append(imageLayer, inkLayer, textLayer);
    container.replaceChildren(svg);

    const imagesLoaded = addImages(imageLayer, doc.images ?? []);
    addStrokes(inkLayer, doc);
    const texts = await addTextBoxes(textLayer, doc.texts ?? []);
    await imagesLoaded;

    const area = getContentArea([ ...doc.strokes, ...(doc.images ?? []), ...texts ]);
    if (!area) {
        svg.remove();
        return {};
    }

    const width = area.maxX - area.minX;
    const height = area.maxY - area.minY;
    svg.setAttribute("viewBox", `${area.minX} ${area.minY} ${width} ${height}`);
    const paper = createPaperLines(doc.paper, area);
    if (paper) svg.prepend(paper);

    const fit = Math.min(1, MAX_PAGE_SIDE / width, MAX_PAGE_SIDE / height);
    const pageSize = { width: toWholePoints(width * fit), height: toWholePoints(height * fit) };
    // The picture fills the page exactly, whatever viewport the print page is laid out in.
    svg.setAttribute("width", String(pageSize.width));
    svg.setAttribute("height", String(pageSize.height));
    return { pageSize };
}

/**
 * Returns `pixels` rounded down to a multiple of 4 CSS pixels, which are 3 points: Electron rounds
 * a page down to whole points, so a page of this size is not cut short of the picture.
 */
function toWholePoints(pixels: number) {
    return Math.max(4, Math.floor(pixels / 4) * 4);
}

/** Adds the pictures of `images`, and resolves once each has loaded or failed. */
function addImages(layer: SVGGElement, images: InkImage[]) {
    return Promise.all(images.map((image) => new Promise<void>((resolve) => {
        const element = createSvgElement("image", {
            x: image.x, y: image.y, width: image.width, height: image.height, preserveAspectRatio: "none"
        });
        element.addEventListener("load", () => resolve(), { once: true });
        element.addEventListener("error", () => resolve(), { once: true });
        element.setAttribute("href", image.url);
        layer.append(element);
    })));
}

function addStrokes(layer: SVGGElement, doc: InkDocument) {
    for (const stroke of doc.strokes) {
        const d = getStrokeSvgPath(stroke);
        if (!d) continue;
        layer.append(createSvgElement("path", {
            d,
            fill: stroke.color === AUTO_COLOR ? PRINT_AUTO_COLOR : stroke.color,
            ...(stroke.tool === "highlighter" && { "fill-opacity": HIGHLIGHTER_ALPHA })
        }));
    }
}

/**
 * Adds the text boxes that have text, each as HTML in a `foreignObject` as wide as the box, and
 * returns their bounds once the text is laid out.
 */
async function addTextBoxes(layer: SVGGElement, boxes: InkTextBox[]) {
    const shown = boxes.filter((box) => !isHtmlEmpty(box.html));
    if (!shown.length) return [];
    await import("@triliumnext/ckeditor5/src/theme/ck-content.css");

    const placed = shown.map((box) => {
        const object = createSvgElement("foreignObject", {
            x: box.x, y: box.y, width: box.width, height: UNMEASURED_HEIGHT
        });
        const element = document.createElement("div");
        element.className = box.fontSize !== undefined ? "handwriting-print-text-box sized" : "handwriting-print-text-box";
        if (box.fontSize !== undefined) element.style.fontSize = `${box.fontSize}px`;
        const content = document.createElement("div");
        content.className = "ck-content";
        // The HTML comes from the saved note, which a sync or an import can have written.
        content.innerHTML = sanitizeNoteContentHtml(box.html);
        element.append(content);
        object.append(element);
        layer.append(object);
        return { box, object, element };
    });

    const withFormulas = placed.filter(({ element }) => element.querySelector("span.math-tex"));
    if (withFormulas.length) {
        // KaTeX is heavy, so it loads only for a note with formulas.
        const { renderFormulas } = await import("../../../services/math");
        for (const { element } of withFormulas) renderFormulas(element);
    }
    await document.fonts.ready;

    return placed.map(({ box, object, element }) => {
        const height = Math.max(element.offsetHeight, 2 * TEXT_BOX_PADDING.y);
        object.setAttribute("height", String(height));
        return { bounds: { minX: box.x, minY: box.y, maxX: box.x + box.width, maxY: box.y + height } };
    });
}
