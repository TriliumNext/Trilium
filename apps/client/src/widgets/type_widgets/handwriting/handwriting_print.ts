import "./handwriting_print.css";

import { TEXT_BOX_PADDING } from "@triliumnext/commons/src/lib/handwriting.js";

import { sanitizeNoteContentHtml } from "../../../services/sanitize_content";
import { isHtmlEmpty } from "../../../services/utils";
import {
    AUTO_COLOR, getStrokeSvgPath, HIGHLIGHTER_ALPHA, type InkDocument, type InkImage,
    type InkTextBox, parseInkDocument
} from "./ink_document";
import { createPaperPattern, createSvgElement } from "./ink_paper";
import { getContentArea } from "./ink_thumbnail";

/** The color of the ink that follows the theme, on white paper. */
const PRINT_AUTO_COLOR = "#000";
/**
 * The printable area of an A4 page with the default margins of 2 cm, in CSS pixels. The paper is
 * drawn for the scale that fits the picture on it, as the print page cannot know the paper chosen.
 */
const PRINTED_WIDTH = (210 - 2 * 20) / 25.4 * 96;
const PRINTED_HEIGHT = (297 - 2 * 20) / 25.4 * 96;
/** The height of a text box before it is measured, in world units, which leaves its text room to wrap. */
const UNMEASURED_HEIGHT = 100_000;
const PAPER_PATTERN_ID = "handwriting-print-paper";

/**
 * Fills `container` with a handwriting note of `content` for printing: a canvas without bounds as
 * one SVG picture of its content, which the print stylesheet fits on one page. Strokes are vector
 * paths and the text of text boxes stays text, so the picture is sharp at any size. The note boxes
 * are left out, as from the thumbnail.
 *
 * @returns `false` for a note laid out in pages, which is not drawn.
 */
export async function renderHandwritingPrint(content: string, container: HTMLElement) {
    const doc = parseInkDocument(content);
    if (doc.layout !== "infinite") return false;

    const svg = createSvgElement("svg", { class: "handwriting-print" });
    const paper = createSvgElement("rect", { fill: `url(#${PAPER_PATTERN_ID})` });
    const imageLayer = createSvgElement("g");
    const inkLayer = createSvgElement("g");
    const textLayer = createSvgElement("g");
    svg.append(paper, imageLayer, inkLayer, textLayer);
    container.replaceChildren(svg);

    const imagesLoaded = addImages(imageLayer, doc.images ?? []);
    addStrokes(inkLayer, doc);
    const texts = await addTextBoxes(textLayer, doc.texts ?? []);
    await imagesLoaded;

    const area = getContentArea([ ...doc.strokes, ...(doc.images ?? []), ...texts ]);
    if (!area) {
        svg.remove();
        return true;
    }

    const width = area.maxX - area.minX;
    const height = area.maxY - area.minY;
    svg.setAttribute("viewBox", `${area.minX} ${area.minY} ${width} ${height}`);
    // A small drawing prints at its own size rather than as wide as the paper.
    svg.style.maxWidth = `${width}px`;
    for (const [ key, value ] of Object.entries({ x: area.minX, y: area.minY, width, height })) {
        paper.setAttribute(key, String(value));
    }

    const scale = Math.min(1, PRINTED_WIDTH / width, PRINTED_HEIGHT / height);
    const pattern = createPaperPattern(doc.paper, scale, PAPER_PATTERN_ID);
    if (pattern) {
        const defs = createSvgElement("defs");
        defs.append(pattern);
        svg.prepend(defs);
    } else {
        paper.remove();
    }
    return true;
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
