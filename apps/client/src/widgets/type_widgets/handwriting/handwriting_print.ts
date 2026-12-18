import "./handwriting_print.css";

import { adaptInkColor, TEXT_BOX_PADDING } from "@triliumnext/commons/src/lib/handwriting.js";

import { sanitizeNoteContentHtml } from "../../../services/sanitize_content";
import { isHtmlEmpty } from "../../../services/utils";
import {
    AUTO_COLOR, type Bounds, getStrokePaint, getStrokeSvgPath, getTurnedBounds, type InkDocument,
    type InkImage, type InkTextBox, PageLayout, parseInkDocument, type Sheet, type SheetSource,
    toDegrees
} from "./ink_document";
import type { Picture } from "./ink_images";
import { createPaperLines, createSvgElement } from "./ink_paper";
import { fitPage, openPdf, type PdfPages } from "./ink_pdf";
import { getContentArea } from "./ink_thumbnail";

/** The color of the ink that follows the theme, on white paper. */
const PRINT_AUTO_COLOR = "#000";
/**
 * The CSS property of the ink that follows the theme, in a picture drawn with {@link ThemedInk}. The
 * text of the text boxes takes its color from it.
 */
export const THEMED_INK_PROPERTY = "--handwriting-picture-ink";
/** The class of a highlighter stroke in a picture drawn with {@link ThemedInk}. */
const THEMED_HIGHLIGHTER_CLASS = "handwriting-picture-highlighter";
/** The height of a text box before it is measured, in world units, which leaves its text room to wrap. */
const UNMEASURED_HEIGHT = 100_000;
/** The longest side of a printed page, in CSS pixels: 200 inches, the largest page a PDF viewer such as Acrobat shows. */
const MAX_PAGE_SIDE = 200 * 96;
/** The pixels of the picture of a page of a PDF per world unit: 192 dpi. */
const PDF_PAGE_SCALE = 2;
/** The longest side of the picture of a page of a PDF, in pixels. */
const MAX_PDF_PAGE_PIXELS = 4800;

/** The color of the ink that follows the theme, in a light and in a dark theme. */
export interface ThemedInk {
    light: string;
    dark: string;
}

/**
 * The colors of a picture that follows the color scheme of the page that shows it. The elements
 * carry their colors in a light theme, and the rules of `getStyle()` those in a dark one.
 */
export class ThemedColors {

    /** The class of each color that differs in a dark theme, by its color there. */
    private classes = new Map<string, string>();

    constructor(private ink: ThemedInk) {}

    /** The attributes that fill a stroke of `color`, as {@link adaptInkColor} adapts it to each theme. */
    getFill(color: string, isHighlighter: boolean) {
        const isAuto = color === AUTO_COLOR;
        const light = isAuto ? this.ink.light : adaptInkColor(color, false);
        const dark = isAuto ? this.ink.dark : adaptInkColor(color, true);
        const classes: string[] = [];
        if (dark !== light) {
            let name = this.classes.get(dark);
            if (!name) {
                name = `handwriting-picture-ink-${this.classes.size + 1}`;
                this.classes.set(dark, name);
            }
            classes.push(name);
        }
        if (isHighlighter) classes.push(THEMED_HIGHLIGHTER_CLASS);
        return { fill: light, ...(classes.length && { class: classes.join(" ") }) };
    }

    /** Returns the value of a text style with the black of the print in the color of the ink. */
    adaptTextStyle(value: string) {
        return value.replaceAll("rgb(0, 0, 0)", `var(${THEMED_INK_PROPERTY})`);
    }

    getStyle() {
        const rules = [ ...this.classes ].map(([ color, name ]) => `.${name} { fill: ${color}; }`);
        return [
            `svg { ${THEMED_INK_PROPERTY}: ${this.ink.light}; }`,
            "@media (prefers-color-scheme: dark) {",
            `svg { ${THEMED_INK_PROPERTY}: ${this.ink.dark}; }`,
            ...rules,
            // The blend mode is in the style of the element.
            `.${THEMED_HIGHLIGHTER_CLASS} { mix-blend-mode: ${getStrokePaint("highlighter", true).blend} !important; }`,
            "}"
        ].join("\n");
    }
}

/** The size of a printed page, in CSS pixels. */
export interface PageSize {
    width: number;
    height: number;
}

/** A handwriting note drawn for printing. */
export interface HandwritingPrint {
    /**
     * The size of each printed page, in order: that of its sheet, or of the content of a canvas
     * without bounds, at one CSS pixel per world unit or smaller to stay within
     * {@link MAX_PAGE_SIDE}, in whole points. Empty for an empty canvas, which prints on the
     * chosen paper.
     */
    pageSizes: PageSize[];
}

/** An element of the picture and the bounds of what it shows, in world units. */
interface Placed {
    bounds: Bounds;
    element: SVGElement;
}

/**
 * Fills `container` with a handwriting note of `content` for printing, each page an SVG picture
 * with an `@page` rule of its size, or with none when `pageRules` is `false`, as for an export. With
 * `colors`, the strokes take theirs from it. A note laid out in pages prints each sheet as a page, up to
 * the last one that holds content or a page of a PDF; a canvas without bounds prints as one page
 * of the size of its content. Strokes are vector paths and the text of text boxes stays text, so
 * the pages are sharp at any size; a page of a PDF is a picture. The note boxes are left out, as
 * from the thumbnail.
 */
export async function renderHandwritingPrint(
    content: string, container: HTMLElement,
    { pageRules = true, colors }: { pageRules?: boolean, colors?: ThemedColors } = {}
): Promise<HandwritingPrint> {
    const doc = parseInkDocument(content);
    // The content is laid out once, which measures the text boxes; pages take copies of it.
    const source = createSvgElement("svg", { class: "handwriting-print" });
    container.replaceChildren(source);

    const images = addImages(source, doc.images ?? []);
    const strokes = addStrokes(source, doc, colors);
    const texts = await addTextBoxes(source, doc.texts ?? []);
    await images.loaded;
    const items = [ ...images.placed, ...strokes, ...texts ];

    const pageSizes = doc.layout === "infinite"
        ? printCanvas(source, doc, items)
        : await printSheets(container, source, doc, items);
    if (pageRules) addPageRules(pageSizes);
    return { pageSizes };
}

/** Turns `svg` into the one page of a canvas without bounds, or removes it for an empty canvas. */
function printCanvas(svg: SVGSVGElement, doc: InkDocument, items: Placed[]): PageSize[] {
    const area = getContentArea(items);
    if (!area) {
        svg.remove();
        return [];
    }
    const paper = createPaperLines(doc.paper, area);
    if (paper) svg.prepend(paper);
    return [ setPage(svg, area, 0) ];
}

/**
 * Replaces `source` with a page for each sheet up to the last one that `items` or a page of a PDF
 * lies on, each holding the paper, the page of a PDF, and copies of the items that cross it.
 */
async function printSheets(container: HTMLElement, source: SVGSVGElement, doc: InkDocument, items: Placed[]) {
    const layout = new PageLayout(doc.sheets ?? []);
    let lastUsed = -1;
    for (const { bounds } of items) {
        if (bounds.maxY >= 0) lastUsed = Math.max(lastUsed, layout.indexAt(bounds.maxY));
    }
    const pageCount = Math.max(lastUsed + 1, layout.sizes.length, 1);

    const pdfs = new Map<string, Promise<PdfPages | undefined>>();
    const pageSizes: PageSize[] = [];
    try {
        for (let index = 0; index < pageCount; index++) {
            const sheet = layout.getSheet(index);
            const area = {
                minX: sheet.x, minY: sheet.y, maxX: sheet.x + sheet.width, maxY: sheet.y + sheet.height
            };
            const page = createSvgElement("svg", { class: "handwriting-print-sheet" });
            container.append(page);
            const paper = createPaperLines(doc.paper, area, sheet);
            if (paper) page.append(paper);
            await addPdfPage(page, layout.sizes[index]?.source, sheet, pdfs);
            for (const { bounds, element } of items) {
                if (intersects(bounds, area)) page.append(element.cloneNode(true));
            }
            pageSizes.push(setPage(page, area, index));
        }
    } finally {
        for (const opening of pdfs.values()) void opening.then((pdf) => pdf?.destroy());
    }
    source.remove();
    return pageSizes;
}

/**
 * Adds to `page` the picture of the page of a PDF that lies on `sheet`, placed as the surface
 * places it, and resolves once it has loaded. A sheet without one, or whose PDF cannot be read,
 * gets none.
 */
async function addPdfPage(
    page: SVGSVGElement, source: SheetSource | undefined, sheet: Sheet,
    pdfs: Map<string, Promise<PdfPages | undefined>>
) {
    if (!source) return;
    let opening = pdfs.get(source.url);
    if (!opening) {
        opening = openPdf(source.url);
        pdfs.set(source.url, opening);
    }
    const pdf = await opening;
    if (!pdf || source.page >= pdf.pageCount) return;

    const pixels = Math.min(MAX_PDF_PAGE_PIXELS, Math.max(sheet.width, sheet.height) * PDF_PAGE_SCALE);
    const { picture, width, height } = await pdf.render(source.page, pixels);
    const url = await toObjectUrl(picture);
    if (!url) return;
    const rect = fitPage(width, height, sheet);
    const image = createSvgElement("image", {
        x: rect.x, y: rect.y, width: rect.width, height: rect.height, preserveAspectRatio: "none"
    });
    page.append(image);
    await whenLoaded(image, url);
}

/**
 * Makes `svg` show `area` as page `index`, of the size of `area` in whole points or smaller to
 * stay within {@link MAX_PAGE_SIDE}, and returns that size.
 */
function setPage(svg: SVGSVGElement, area: Bounds, index: number): PageSize {
    const width = area.maxX - area.minX;
    const height = area.maxY - area.minY;
    svg.setAttribute("viewBox", `${area.minX} ${area.minY} ${width} ${height}`);
    const fit = Math.min(1, MAX_PAGE_SIDE / width, MAX_PAGE_SIDE / height);
    const size = { width: toWholePoints(width * fit), height: toWholePoints(height * fit) };
    // The picture fills the page exactly, whatever viewport the print page is laid out in.
    svg.setAttribute("width", String(size.width));
    svg.setAttribute("height", String(size.height));
    svg.style.setProperty("page", getPageName(index));
    return size;
}

/**
 * Names the size of each page in an `@page` rule of its own, which a browser and Electron print it
 * on. The body takes the name of the first page: the elements before the pages would otherwise
 * stay on an unnamed page, printed blank before them.
 */
function addPageRules(pageSizes: PageSize[]) {
    if (!pageSizes.length) return;
    const style = document.createElement("style");
    style.textContent = [
        `body { page: ${getPageName(0)}; }`,
        ...pageSizes.map(({ width, height }, index) => `@page ${getPageName(index)} { size: ${width}px ${height}px; margin: 0; }`)
    ].join("\n");
    document.head.append(style);
}

function getPageName(index: number) {
    return `handwriting-page-${index + 1}`;
}

/**
 * Returns `pixels` rounded down to a multiple of 4 CSS pixels, which are 3 points: Electron rounds
 * a page down to whole points, so a page of this size is not cut short of the picture.
 */
function toWholePoints(pixels: number) {
    return Math.max(4, Math.floor(pixels / 4) * 4);
}

function intersects(a: Bounds, b: Bounds) {
    return a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY;
}

/** Adds the pictures of `images`, which are `loaded` once each has loaded or failed. */
function addImages(svg: SVGSVGElement, images: InkImage[]) {
    const placed: Placed[] = [];
    const loading: Promise<void>[] = [];
    for (const image of images) {
        const { x, y, width, height, rotation, crop } = image;
        const degrees = toDegrees(rotation);
        const turn: Record<string, string> = degrees ? { transform: `rotate(${degrees} ${x + width / 2} ${y + height / 2})` } : {};
        let element: SVGElement;
        let picture: SVGImageElement;
        if (crop) {
            // The frame shows the crop of a picture one unit wide and tall.
            picture = createSvgElement("image", { x: 0, y: 0, width: 1, height: 1, preserveAspectRatio: "none" });
            const frame = createSvgElement("svg", {
                x, y, width, height, preserveAspectRatio: "none",
                viewBox: `${crop.x} ${crop.y} ${crop.width} ${crop.height}`
            });
            frame.append(picture);
            element = createSvgElement("g", turn);
            element.append(frame);
        } else {
            picture = createSvgElement("image", { x, y, width, height, preserveAspectRatio: "none", ...turn });
            element = picture;
        }
        svg.append(element);
        loading.push(whenLoaded(picture, image.url));
        placed.push({ bounds: image.bounds, element });
    }
    return { placed, loaded: Promise.all(loading) };
}

/** Sets the `href` of `image` to `url`, and resolves once it has loaded or failed. */
function whenLoaded(image: SVGImageElement, url: string) {
    return new Promise<void>((resolve) => {
        image.addEventListener("load", () => resolve(), { once: true });
        image.addEventListener("error", () => resolve(), { once: true });
        image.setAttribute("href", url);
    });
}

/** Returns a URL of the PNG of `picture`, or `undefined` when it cannot be encoded. */
async function toObjectUrl(picture: Picture) {
    let canvas: HTMLCanvasElement;
    if (picture instanceof HTMLCanvasElement) {
        canvas = picture;
    } else {
        canvas = document.createElement("canvas");
        canvas.width = picture.width;
        canvas.height = picture.height;
        canvas.getContext("2d")?.drawImage(picture, 0, 0);
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob ? URL.createObjectURL(blob) : undefined;
}

function addStrokes(svg: SVGSVGElement, doc: InkDocument, colors?: ThemedColors): Placed[] {
    const placed: Placed[] = [];
    for (const stroke of doc.strokes) {
        const d = getStrokeSvgPath(stroke);
        if (!d) continue;
        const paint = getStrokePaint(stroke.tool, false);
        const element = createSvgElement("path", {
            d,
            ...(colors?.getFill(stroke.color, stroke.tool === "highlighter")
                ?? { fill: stroke.color === AUTO_COLOR ? PRINT_AUTO_COLOR : adaptInkColor(stroke.color, false) }),
            ...(paint.opacity < 1 && { "fill-opacity": paint.opacity }),
            ...(paint.blend !== "normal" && { style: `mix-blend-mode: ${paint.blend}` })
        });
        svg.append(element);
        placed.push({ bounds: stroke.bounds, element });
    }
    return placed;
}

/**
 * Adds the text boxes that have text, each as HTML in a `foreignObject` as wide as the box, and
 * returns them with their bounds once the text is laid out.
 */
async function addTextBoxes(svg: SVGSVGElement, boxes: InkTextBox[]): Promise<Placed[]> {
    const shown = boxes.filter((box) => !isHtmlEmpty(box.html));
    if (!shown.length) return [];
    await import("@triliumnext/ckeditor5/src/theme/ck-content.css");

    const placed = shown.map((box) => {
        const degrees = toDegrees(box.rotation);
        const object = createSvgElement("foreignObject", {
            x: box.x, y: box.y, width: box.width, height: UNMEASURED_HEIGHT,
            ...(degrees && { transform: `rotate(${degrees} ${box.x} ${box.y})` })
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
        svg.append(object);
        return { box, object, element };
    });

    const withFormulas = placed.filter(({ element }) => element.querySelector("span.math-tex"));
    if (withFormulas.length) {
        // KaTeX is heavy, so it loads only for a note with formulas.
        const { renderFormulas } = await import("../../../services/math");
        for (const { element } of withFormulas) renderFormulas(element);
    }
    await Promise.all([ document.fonts.ready, ...placed.map(({ element }) => loadImages(element)) ]);

    return placed.map(({ box, object, element }) => {
        const height = Math.max(element.offsetHeight, 2 * TEXT_BOX_PADDING.y);
        object.setAttribute("height", String(height));
        return { bounds: getTurnedBounds(box, height), element: object };
    });
}

/** Resolves once every image in `element` has loaded or failed, so that its height is final. */
function loadImages(element: HTMLElement) {
    return Promise.all([ ...element.querySelectorAll("img") ].map((image) => {
        image.loading = "eager";
        if (image.complete) return Promise.resolve();
        return new Promise<void>((resolve) => {
            image.addEventListener("load", () => resolve(), { once: true });
            image.addEventListener("error", () => resolve(), { once: true });
        });
    }));
}
