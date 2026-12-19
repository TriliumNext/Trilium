import "./plugin_document_print.css";

import type { PrintedDocument } from "@triliumnext/commons/src/lib/plugin_ui.js";

import appContext from "../components/app_context";
import type NoteContext from "../components/note_context";
import type FNote from "../entities/fnote";
import { LIVE_PRINT_TEMPORARY_ATTR, printLiveInBrowser } from "../services/live_print";
import { isElectron } from "../services/utils";
import { sanitizePrintedHtml } from "./plugin_print";

/** The most pages that a plugin can print at once. */
export const MAX_PRINTED_PAGES = 1000;
/** The longest edge of a printed page, in CSS pixels: 5 m. */
const MAX_PAGE_EDGE = 5000 / 25.4 * 96;

/**
 * Prints a document that a plugin laid out on pages: through the print preview on Electron, and
 * the browser's print dialog otherwise. The pages go into an element of the app window that only
 * a live print shows, which `endLivePrint()` removes once the print is done. The HTML of each
 * page is sanitized as the HTML of a `print` script is, as it lands in the app window.
 *
 * @throws when the document has no page, too many, or a page size out of range.
 */
export async function printPluginDocument(
    note: FNote, noteContext: NoteContext | undefined, printed: PrintedDocument
) {
    const { pages, pageSize } = printed;
    const isPageList = Array.isArray(pages) && pages.length >= 1 && pages.length <= MAX_PRINTED_PAGES;
    if (!isPageList || !pages.every((page) => typeof page === "string")) {
        throw new Error(`A printed document needs from 1 to ${MAX_PRINTED_PAGES} pages of HTML.`);
    }
    const width = pageSize?.width;
    const height = pageSize?.height;
    if (!isPageEdge(width) || !isPageEdge(height)) {
        throw new Error("A printed document needs a page size in CSS pixels, from 1 px to 5 m a side.");
    }

    const target = buildPrintedDocument(pages, { width, height });
    document.body.appendChild(target);
    if (isElectron() && noteContext?.notePath) {
        appContext.triggerCommand("showPrintPreview", {
            note, notePath: noteContext.notePath, liveTarget: target, documentPageSize: { width, height }
        });
        return;
    }
    await printLiveInBrowser(note, target);
}

/**
 * The element that prints the pages, each in a box of the page size. The size reaches the boxes
 * through custom properties, and the browser's paper through an `@page` rule, which Electron
 * leaves aside for the page size that it is given.
 */
function buildPrintedDocument(pages: string[], { width, height }: PrintedDocument["pageSize"]) {
    const target = document.createElement("div");
    target.className = "plugin-printed-document";
    target.setAttribute(LIVE_PRINT_TEMPORARY_ATTR, "true");
    target.style.setProperty("--printed-page-width", `${width}px`);
    target.style.setProperty("--printed-page-height", `${height}px`);

    const pageRule = document.createElement("style");
    pageRule.textContent = `@page { size: ${width}px ${height}px; margin: 0; }`;
    target.appendChild(pageRule);

    for (const html of pages) {
        const page = document.createElement("div");
        page.className = "plugin-printed-page";
        page.innerHTML = sanitizePrintedHtml(html);
        target.appendChild(page);
    }
    return target;
}

function isPageEdge(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value)
        && value >= 1 && value <= MAX_PAGE_EDGE;
}
