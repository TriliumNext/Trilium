import "./handwriting_export.css";

import { renderHandwritingPrint } from "./handwriting_print";

/** The gap between two pages of the exported picture, in CSS pixels. */
const PAGE_GAP = 16;
const SVG_NS = "http://www.w3.org/2000/svg";
/** The styles a text box's elements carry into the file, which the app's stylesheets gave them. */
const TEXT_STYLES = [
    "box-sizing", "color", "font-family", "font-size", "font-style", "font-weight", "line-height",
    "list-style-type", "margin", "padding", "text-align", "text-decoration", "vertical-align"
];

/**
 * Draws the handwriting note of `content` as one SVG picture to download, as it prints: the pages
 * of a note laid out in pages one under another, or the content of a canvas without bounds, on
 * white paper. The pictures and the styles of the text boxes are carried inside it, so that it
 * shows the same outside the app. `undefined` for an empty canvas.
 */
export async function renderHandwritingExport(content: string): Promise<string | undefined> {
    // Text boxes are measured as they are laid out, so the note is drawn in the page, out of view.
    const container = document.createElement("div");
    container.className = "handwriting-export";
    document.body.append(container);
    try {
        await renderHandwritingPrint(content, container, { pageRules: false });
        const pages = [ ...container.children ].filter((child) => child instanceof SVGSVGElement);
        if (!pages.length) return undefined;

        inlineTextStyles(container);
        const picture = stackPages(pages);
        await embedResources(picture);
        return new XMLSerializer().serializeToString(picture);
    } finally {
        container.remove();
    }
}

/** Puts `pages` one under another, centered, in one picture, each on white paper. */
function stackPages(pages: SVGSVGElement[]) {
    const sizes = pages.map((page) => ({
        width: Number(page.getAttribute("width")), height: Number(page.getAttribute("height"))
    }));
    const width = Math.max(...sizes.map((size) => size.width));
    const picture = document.createElementNS(SVG_NS, "svg");

    let y = 0;
    for (const [ index, page ] of pages.entries()) {
        const size = sizes[index];
        page.removeAttribute("class");
        page.removeAttribute("style");
        page.setAttribute("x", String((width - size.width) / 2));
        page.setAttribute("y", String(y));
        page.prepend(createPaper(page));
        picture.append(page);
        y += size.height + PAGE_GAP;
    }

    const height = y - PAGE_GAP;
    picture.setAttribute("width", String(width));
    picture.setAttribute("height", String(height));
    picture.setAttribute("viewBox", `0 0 ${width} ${height}`);
    return picture;
}

/** A white rectangle over the area that `page` shows, which the print page gets from its paper. */
function createPaper(page: SVGSVGElement) {
    const [ x, y, width, height ] = (page.getAttribute("viewBox") ?? "0 0 0 0").split(" ");
    const paper = document.createElementNS(SVG_NS, "rect");
    for (const [ name, value ] of Object.entries({ x, y, width, height, fill: "#fff" })) {
        paper.setAttribute(name, value);
    }
    return paper;
}

/** Writes the computed text styles of the elements of each text box onto them. */
function inlineTextStyles(container: HTMLElement) {
    for (const box of container.querySelectorAll<HTMLElement>(".handwriting-print-text-box")) {
        for (const element of [ box, ...box.querySelectorAll<HTMLElement>("*") ]) {
            const computed = getComputedStyle(element);
            for (const property of TEXT_STYLES) {
                const value = computed.getPropertyValue(property);
                if (value) element.style.setProperty(property, value);
            }
        }
    }
}

/** Replaces the address of every picture in `picture` with its data, as a `data:` URL. */
async function embedResources(picture: SVGSVGElement) {
    const references = [
        ...[ ...picture.querySelectorAll("image") ].map((element) => ({ element, attribute: "href" })),
        ...[ ...picture.querySelectorAll("img") ].map((element) => ({ element, attribute: "src" }))
    ];
    await Promise.all(references.map(async ({ element, attribute }) => {
        const url = element.getAttribute(attribute);
        if (!url || url.startsWith("data:")) return;
        try {
            const blob = await (await fetch(url)).blob();
            element.setAttribute(attribute, await toDataUrl(blob));
        } catch (e) {
            console.warn(`Could not embed the picture '${url}' in the export.`, e);
        } finally {
            if (url.startsWith("blob:")) URL.revokeObjectURL(url);
        }
    }));
}

function toDataUrl(blob: Blob) {
    return new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}
