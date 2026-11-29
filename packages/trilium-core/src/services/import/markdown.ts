import { MULTICOLUMN_LAYOUT_CLASS, type TaskStateDef, type WikiLinkOptions } from "@triliumnext/commons";
import type { BlockIndexHost } from "@triliumnext/commons/src/lib/markdown_block_index.js";
import { renderToHtml as renderToHtmlShared } from "@triliumnext/commons/src/lib/markdown_renderer.js";
import { HTMLElement, Node, NodeType, parse as parseHtml } from "node-html-parser";

import { getDefaultTaskStates } from "../content_jobs/env.js";
import { sanitizeHtml } from "../sanitizer.js";

export interface RenderToHtmlOptions {
    obsidian?: boolean;
    /** Holds a function, so a content job cannot carry it. */
    wikiLink?: WikiLinkOptions;
    /** Defaults to the task states of the `_taskStates` subtree. */
    taskStates?: TaskStateDef[];
    /** Defaults to the `allowedHtmlTags` option. */
    allowedTags?: readonly string[];
}

function renderToHtml(content: string, title: string, opts: RenderToHtmlOptions = {}): string {
    const html = renderToHtmlShared(content, title, {
        sanitize: (dirtyHtml) => sanitizeHtml(dirtyHtml, opts.allowedTags),
        taskStates: opts.taskStates ?? getDefaultTaskStates(),
        obsidian: opts.obsidian,
        wikiLink: opts.wikiLink
    });
    return normalizeToEditorMarkup(html);
}

/**
 * How the server reads rendered Markdown, as the share renderer does: core's sanitizer, and a
 * parser that reads the content of `<pre>` as elements, where a code block holds its block id.
 */
export const serverBlockHost: BlockIndexHost = {
    sanitize: sanitizeHtml,
    parse: (html) => parseHtml(html, { blockTextElements: {} })
};

export default {
    renderToHtml
};

/**
 * Restores what the Markdown exporter gives up on a `<details>` block, on a table it keeps as raw
 * HTML, on a multicolumn layout and on an aside: the `trilium-collapsible` class, the
 * `<figure class="table">` wrapper, the paragraph of an empty column or aside, and the absence of
 * whitespace between block children, which the exporter puts on lines of their own for
 * readability. All of them are what CKEditor downcasts, so a note that goes out to Markdown and
 * comes back keeps the content it started with instead of changing on its next save.
 */
function normalizeToEditorMarkup(html: string): string {
    const hasLayout = html.includes(MULTICOLUMN_LAYOUT_CLASS);
    const hasAside = html.includes("<aside");
    if (!html.includes("<details") && !html.includes("<table") && !hasLayout && !hasAside) {
        return html;
    }

    const root = parseHtml(html);
    const collapsibles = root.querySelectorAll("details");
    const tables = root.querySelectorAll("table");
    const layouts = hasLayout ? root.querySelectorAll(`.${MULTICOLUMN_LAYOUT_CLASS}`) : [];
    // An admonition is saved as an `<aside>` too, which the exporter writes as a block quote.
    const asides = hasAside
        ? root.querySelectorAll("aside").filter((aside) => !aside.classList.contains("admonition"))
        : [];
    if (!collapsibles.length && !tables.length && !layouts.length && !asides.length) {
        return html;
    }

    for (const layout of layouts) {
        removeLayoutWhitespace(layout, NO_CONTAINER_TAGS);
        for (const column of layout.childNodes) {
            if (column instanceof HTMLElement) {
                removeBlockWhitespace(column);
            }
        }
    }

    for (const aside of asides) {
        removeBlockWhitespace(aside);
    }

    for (const collapsible of collapsibles) {
        // The plugin builds the element around `class`, so writing the attributes back in that
        // order keeps a collapsible the user has expanded (`open=""`) byte-identical too.
        const { class: classNames, ...rest } = collapsible.attributes;
        const classList = classNames ? classNames.split(/\s+/) : [];
        if (!classList.includes(COLLAPSIBLE_CLASS)) {
            classList.push(COLLAPSIBLE_CLASS);
        }
        collapsible.setAttributes({ class: classList.join(" "), ...rest });
        removeLayoutWhitespace(collapsible, COLLAPSIBLE_CONTAINER_TAGS);
    }

    // Innermost table first: wrapping re-serializes the element, so an inner table has to carry
    // its own wrapper by the time the one around it is rewritten.
    for (const table of tables.reverse()) {
        removeLayoutWhitespace(table, TABLE_CONTAINER_TAGS);

        const parent = table.parentNode;
        if (parent instanceof HTMLElement && parent.tagName === "FIGURE") {
            continue;
        }
        table.insertAdjacentHTML("beforebegin", `<figure class="table">${table.toString()}</figure>`);
        table.remove();
    }
    return root.toString();
}

/**
 * Drops whitespace-only text nodes from an element whose children are blocks, and recurses into
 * `containerTags`, the tags the exporter indents into. An element holding text of its own is left
 * alone, so spacing that separates inline content survives. Whitespace inside `<pre>` and inside a
 * table cell is never reached — neither is one of the containers.
 */
function removeLayoutWhitespace(element: HTMLElement, containerTags: Set<string>) {
    const isText = (node: Node) => node.nodeType === NodeType.TEXT_NODE;
    const holdsText = (node: Node) => isText(node) && node.rawText.trim() !== "";

    if (!element.childNodes.some(holdsText)) {
        element.childNodes = element.childNodes.filter((node) => !isText(node) || holdsText(node));
    }

    for (const child of element.childNodes) {
        if (child instanceof HTMLElement && containerTags.has(child.tagName)) {
            removeLayoutWhitespace(child, containerTags);
        }
    }
}

/**
 * Drops the whitespace between the blocks of a column or an aside, and gives an empty one the
 * paragraph that CKEditor writes into it.
 */
function removeBlockWhitespace(element: HTMLElement) {
    removeLayoutWhitespace(element, NO_CONTAINER_TAGS);
    if (!element.childNodes.length) {
        element.set_content("<p>&nbsp;</p>");
    }
}

/** The styling hook `collapsible_editing.ts` downcasts onto every `<details>` it writes. */
const COLLAPSIBLE_CLASS = "trilium-collapsible";

/** Mirrors `DETAILS_CONTAINER_TAGS` in `services/export/markdown.ts`. */
const COLLAPSIBLE_CONTAINER_TAGS = new Set(["DETAILS", "UL", "OL", "LI", "BLOCKQUOTE"]);

const NO_CONTAINER_TAGS = new Set<string>();

/** Mirrors `TABLE_CONTAINER_TAGS` in `@triliumnext/turndown-plugin-gfm`. */
const TABLE_CONTAINER_TAGS = new Set(["TABLE", "THEAD", "TBODY", "TFOOT", "TR", "COLGROUP"]);
