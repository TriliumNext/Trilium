/**
 * Converts a OneNote page (a full HTML document returned by the Graph API) into the HTML body that
 * Trilium stores for a text note: structural normalization followed by sanitization.
 *
 * Background on the normalization: OneNote's content model is paragraph-based (each Enter is a new
 * <p>), but paragraphs render with zero spacing, and OneNote leans on bare <br> elements — including
 * at the BLOCK level, as siblings of <p>/<ol>/<ul> — to create vertical gaps. CKEditor has no place
 * for a block-level <br> (a soft break only lives inside a block) and provides its own inter-block
 * spacing, so importing OneNote's <br>-based spacing verbatim produces doubled gaps and stray empty
 * bullets. We therefore drop block-level <br> spacing and empty list items while preserving genuine
 * in-paragraph soft breaks.
 *
 * Still a first pass: images/attachments (served from authenticated Graph URLs) are not downloaded
 * yet, so embedded media will not render. See the summary for follow-up work.
 *
 * Known unrecoverable loss: paragraph indentation is not preserved. `margin-left`/`text-indent`/
 * `padding-left` are not in the OneNote API's supported output-style set (only background-color,
 * color, font-family, font-size, font-style, font-weight, text-decoration and text-align survive —
 * see https://learn.microsoft.com/en-us/graph/onenote-input-output-html), so Graph emits every
 * paragraph with identical `margin-top:0pt;margin-bottom:0pt` and the indent level never reaches us.
 * No fetch option recovers it; the only indentation Graph keeps is list nesting (ol/ul/li).
 */

import { extractYouTubeVideoId, reflectLightness } from "@triliumnext/commons";
import { sanitize, utils } from "@triliumnext/core";
import Color, { type ColorInstance } from "color";
import { HTMLElement, NodeType, parse } from "node-html-parser";

/**
 * The marker class the importer keys on to find OneNote file attachments (see importer.ts). The href
 * carries the Graph resource URL (a placeholder the importer swaps for a local attachment link) and
 * `data-mime` the original content type.
 */
export const ONENOTE_ATTACHMENT_CLASS = "onenote-attachment";

/** Block containers whose direct <br> children are spacing artifacts rather than soft breaks. */
const BLOCK_CONTAINERS = new Set(["body", "div", "section", "article", "blockquote", "td", "th", "ol", "ul", "dl"]);

/** OneNote uses the CSS alpha keywords; CKEditor (and the sanitizer) use the latin equivalents. */
const LIST_STYLE_MAP = new Map<string, string>([["lower-alpha", "lower-latin"], ["upper-alpha", "upper-latin"]]);

/**
 * OneNote's checkbox-style note tags — the ones it renders with a tick box and that carry a
 * `:completed` status (see https://learn.microsoft.com/en-us/graph/onenote-note-tags). Each becomes a
 * CKEditor task-list item, checked when its status is `completed`. The ones that mean more than a bare
 * to-do (priorities, discussions, meetings, requests) also keep an inner glyph from {@link tagGlyph}.
 */
const CHECKBOX_TAGS = new Set<string>([
    "to-do",
    "to-do-priority-1",
    "to-do-priority-2",
    "discuss-with-person-a",
    "discuss-with-person-b",
    "discuss-with-manager",
    "schedule-meeting",
    "call-back",
    "client-request"
]);

/**
 * OneNote's note tags mapped to a Boxicons name, keyed on the tag *shape* (the part before any
 * `:status`). Every name here is in `icon_pack_boxicons-v2.json`, the one icon pack Trilium builds
 * in — a class from an installable pack would draw nothing on a fresh install.
 */
const TAG_ICON = new Map<string, string>([
    ["important", "bx-star"],
    ["critical", "bx-error-circle"],
    ["question", "bx-help-circle"],
    ["highlight", "bx-highlight"],
    // Graph returns a Definition tag as `remember-for-later`, so this shape never reaches us.
    ["definition", "bx-book-open"],
    ["remember-for-later", "bx-pin"],
    ["remember-for-blog", "bx-edit"],
    ["idea", "bx-bulb"],
    ["password", "bx-key"],
    ["contact", "bx-user"],
    ["address", "bx-home"],
    ["phone-number", "bx-phone"],
    ["web-site-to-visit", "bx-globe"],
    ["source-for-article", "bx-news"],
    ["send-in-email", "bx-envelope"],
    ["movie-to-see", "bx-movie"],
    ["book-to-read", "bx-book"],
    ["music-to-listen-to", "bx-music"],
    // Checkbox tags that carry meaning beyond a bare to-do; `to-do` itself stays glyph-less.
    ["discuss-with-person-a", "bx-message-rounded"],
    ["discuss-with-person-b", "bx-message-rounded"],
    ["discuss-with-manager", "bx-conversation"],
    ["schedule-meeting", "bx-calendar"],
    ["call-back", "bx-phone-call"],
    ["client-request", "bx-clipboard"]
]);

/**
 * The tags whose glyph is a character rather than a picture. Boxicons carries no alphabet and no
 * numerals, so an icon could not tell A from B, and these keep the boxed-character emoji OneNote
 * itself draws. The cost is that they are not findable by name the way an icon is.
 */
const TAG_EMOJI = new Map<string, string>([
    ["project-a", "🅰️"],
    ["project-b", "🅱️"],
    ["to-do-priority-1", "1️⃣"],
    ["to-do-priority-2", "2️⃣"]
]);

/** OneNote's highlight/font palette uses the 16 basic CSS color names; map them to hex (see below). */
const NAMED_COLORS = new Map<string, string>([
    ["yellow", "#ffff00"], ["lime", "#00ff00"], ["aqua", "#00ffff"], ["fuchsia", "#ff00ff"],
    ["blue", "#0000ff"], ["red", "#ff0000"], ["navy", "#000080"], ["teal", "#008080"],
    ["green", "#008000"], ["purple", "#800080"], ["maroon", "#800000"], ["olive", "#808000"],
    ["gray", "#808080"], ["silver", "#c0c0c0"], ["black", "#000000"], ["white", "#ffffff"]
]);

export function convertPageHtml(rawHtml: string): string {
    const root = parse(rawHtml);
    const scope = root.querySelector("body") ?? root;

    sortPositionedOutlines(scope);
    convertContent(scope);

    return sanitize.sanitizeHtml(scope.innerHTML);
}

/** A text box of a page: its top left corner and its width, in pixels from the corner of the page. */
export interface PageTextBox {
    x: number;
    y: number;
    width: number;
    html: string;
}

/** An image lying on a page by itself, and the Graph URL of its picture. */
export interface PageImage {
    x: number;
    y: number;
    width: number;
    height: number;
    url: string;
}

/** A page as OneNote lays it out, for a note that keeps the place of each text box and image. */
export interface PageLayout {
    /** The font size of the page in pixels, or `undefined` when the page states none. */
    fontSize?: number;
    texts: PageTextBox[];
    images: PageImage[];
}

/** Where content that the page gives no position goes: the place of the first outline of a new OneNote page. */
const DEFAULT_OUTLINE = { x: 48, y: 115, width: 624 };
const LAYOUT_BOX_ATTRIBUTE = "data-onenote-box";

/**
 * Converts the HTML of a page as `convertPageHtml()` does, but keeps each text box and each image
 * that lies on the page by itself apart, with its position. The text boxes are in reading order.
 */
export function convertPageLayout(rawHtml: string): PageLayout {
    const root = parse(rawHtml);
    const scope = root.querySelector("body") ?? root;
    const fontSize = parseFontSize(parseStyle(scope.getAttribute("style")).get("font-size"));

    const images: PageImage[] = [];
    const boxes: Omit<PageTextBox, "html">[] = [];
    for (const node of [...scope.childNodes]) {
        if (!(node instanceof HTMLElement)) continue;
        const style = parseStyle(node.getAttribute("style"));
        if (!style.has("position")) continue;
        const x = parseFloat(style.get("left") ?? "") || 0;
        const y = parseFloat(style.get("top") ?? "") || 0;
        const width = parseFloat(node.getAttribute("width") ?? "");
        const height = parseFloat(node.getAttribute("height") ?? "");
        const url = node.getAttribute("src");
        if (node.tagName?.toLowerCase() === "img" && url && width > 0 && height > 0) {
            images.push({ x, y, width, height, url });
            node.remove();
            continue;
        }
        // The conversion replaces some elements, so each box is found again by its index.
        node.insertAdjacentHTML("beforebegin", `<div ${LAYOUT_BOX_ATTRIBUTE}="${boxes.length}"></div>`);
        const wrapper = node.previousElementSibling;
        node.remove();
        wrapper?.appendChild(node);
        boxes.push({ x, y, width: parseFloat(style.get("width") ?? "") || width || DEFAULT_OUTLINE.width });
    }

    convertContent(scope, true);
    // The preview of a text box styles a table through its figure, which the text editor adds
    // only once the box is edited.
    for (const table of scope.querySelectorAll("table")) {
        const parent = table.parentNode;
        if (parent instanceof HTMLElement && parent.tagName?.toLowerCase() === "figure") continue;
        table.insertAdjacentHTML("beforebegin", `<figure class="table">${table.toString()}</figure>`);
        table.remove();
    }

    const texts: PageTextBox[] = [];
    for (const wrapper of scope.querySelectorAll(`[${LAYOUT_BOX_ATTRIBUTE}]`)) {
        const box = boxes[Number(wrapper.getAttribute(LAYOUT_BOX_ATTRIBUTE))];
        // The outline of a text box is a `<div>`, whose content is the content of the box.
        const [ outline, ...others ] = wrapper.childNodes.filter((node): node is HTMLElement => node instanceof HTMLElement);
        const content = !others.length && outline?.tagName?.toLowerCase() === "div" ? outline : wrapper;
        const html = sanitize.sanitizeHtml(content.innerHTML).trim();
        wrapper.remove();
        if (box && hasContent(html)) texts.push({ ...box, html });
    }
    const rest = sanitize.sanitizeHtml(scope.innerHTML).trim();
    if (hasContent(rest)) texts.push({ ...DEFAULT_OUTLINE, html: rest });

    texts.sort((a, b) => a.y - b.y || a.x - b.x);
    return { ...(fontSize !== undefined && { fontSize }), texts, images };
}

/** Whether `html` shows something: text, or an element that needs none, such as an image. */
function hasContent(html: string) {
    const root = parse(html);
    return !!root.querySelector("img, hr, table, a, section") || root.text.trim().length > 0;
}

/** Returns a CSS font size in pixels, from points or pixels. */
function parseFontSize(value: string | undefined) {
    const match = value?.match(/^([\d.]+)(pt|px)$/);
    const size = match ? parseFloat(match[1]) : NaN;
    if (!match || !(size > 0)) return undefined;
    return match[2] === "pt" ? size * 96 / 72 : size;
}

/**
 * Converts the content under `scope` to the HTML of a text note, in place and before it is
 * sanitized. With `keepLayout`, the content takes the room it has on the page, for a note that
 * shows it next to the ink: an empty line stays, and a table with column widths is as wide as on
 * the page, where a text note stretches it to its own width.
 */
function convertContent(scope: HTMLElement, keepLayout = false) {
    convertResourceReferences(scope);
    convertVideoPlayers(scope);
    wrapFloatingImages(scope);
    convertTags(scope);
    convertCodeBlocks(scope);
    convertInlineFormatting(scope);
    normalizeNamedColors(scope);
    removeDefaultTextColor(scope);
    unwrapListItemParagraphs(scope);
    normalizeListMarkers(scope);
    normalizeTableBorders(scope);
    correctTableShadingColors(scope);
    removeEmptyListItems(scope);
    removeBlockLevelBreaks(scope, keepLayout);
    resizeTables(scope, keepLayout);
}

/**
 * Extracts the page's authored creation timestamp from the Graph page document's
 * `<meta name="created">` header, or undefined when the meta is absent or unparseable.
 *
 * This is the creation date OneNote displays under the page title: it lives in the page *content*
 * and survives moves, copies and notebook migrations, whereas the page object's `createdDateTime`
 * metadata is re-stamped by them (a moved page can report an object date years after the authored
 * one). Graph emits the value without a UTC offset (e.g. "2026-07-23T21:28:00.0000000"), i.e. as
 * wall-clock time, so `new Date()` parses it as server-local time — exact when the server runs in
 * the notebook owner's timezone, and still the right day otherwise.
 */
export function extractPageCreatedDate(rawHtml: string): string | undefined {
    const content = parse(rawHtml).querySelector('meta[name="created"]')?.getAttribute("content");
    return content && !Number.isNaN(Date.parse(content)) ? content : undefined;
}

/**
 * A OneNote page is a free-form canvas of absolutely-positioned text boxes (the top-level outline
 * <div>s) and images. Their document order need not match their visual order, so reorder them
 * top-to-bottom then left-to-right to linearize the page into a sensible reading order. A no-op for
 * the common single-outline page.
 */
function sortPositionedOutlines(scope: HTMLElement) {
    const outlines = scope.childNodes.filter(
        (node): node is HTMLElement => node instanceof HTMLElement && parseStyle(node.getAttribute("style")).has("position")
    );
    if (outlines.length < 2) {
        return;
    }

    const coord = (el: HTMLElement, property: string) => parseFloat(parseStyle(el.getAttribute("style")).get(property) ?? "") || 0;
    const sorted = [...outlines].sort((a, b) => coord(a, "top") - coord(b, "top") || coord(a, "left") - coord(b, "left"));

    for (const outline of sorted) {
        outline.remove();
        scope.appendChild(outline);
    }
}

/**
 * OneNote references binary resources by authenticated Graph URLs that Trilium can't load directly
 * (e.g. `…/onenote/resources/{id}/$value`). Normalize them into a form the importer can recognize and
 * rewrite once the bytes are downloaded:
 *  - file attachments arrive as `<object data-attachment="name" type="mime" data="url">`, a tag the
 *    sanitizer drops entirely; turn each into an `<a class="onenote-attachment">` carrying the URL
 *    (href), mime (data-mime) and filename (text);
 *  - images keep their (display-resolution) `src` but shed OneNote's extra `data-*` URLs — chiefly the
 *    full-resolution variant, a second authenticated URL that would never load.
 * The importer downloads each URL and swaps in a local attachment reference (see importer.ts).
 */
function convertResourceReferences(scope: HTMLElement) {
    for (const object of scope.querySelectorAll("object[data-attachment]")) {
        const url = object.getAttribute("data") ?? "";
        const name = object.getAttribute("data-attachment") || "attachment";
        const mime = object.getAttribute("type") || "application/octet-stream";
        object.insertAdjacentHTML(
            "beforebegin",
            `<a class="${ONENOTE_ATTACHMENT_CLASS}" data-mime="${utils.escapeHtml(mime)}" href="${utils.escapeHtml(url)}">${utils.escapeHtml(name)}</a>`
        );
        object.remove();
    }

    for (const img of scope.querySelectorAll("img")) {
        for (const attr of Object.keys(img.attributes)) {
            if (attr.startsWith("data-")) {
                img.removeAttribute(attr);
            }
        }
    }
}

/**
 * Replaces each `<iframe>`, which the sanitizer drops, with what the text editor stores for it: the
 * `section.link-embed` that plays a YouTube video, in the shape of the player, or a paragraph that
 * links to any other player. `data-original-src` holds the link that was pasted into OneNote.
 */
function convertVideoPlayers(scope: HTMLElement) {
    for (const iframe of scope.querySelectorAll("iframe")) {
        const url = iframe.getAttribute("data-original-src") || iframe.getAttribute("src") || "";
        const isYouTube = !!extractYouTubeVideoId(url) || !!extractYouTubeVideoId(iframe.getAttribute("src") ?? "");
        const width = Math.round(parseFloat(iframe.getAttribute("width") ?? ""));
        const height = Math.round(parseFloat(iframe.getAttribute("height") ?? ""));
        const aspectRatio = width > 0 && height > 0 ? ` data-aspect-ratio="${width}/${height}"` : "";
        const escapedUrl = utils.escapeHtml(url);
        if (isYouTube) {
            iframe.insertAdjacentHTML("beforebegin", `<section class="link-embed" data-url="${escapedUrl}" data-embed-type="youtube"${aspectRatio}></section>`);
        } else if (url) {
            iframe.insertAdjacentHTML("beforebegin", `<p><a href="${escapedUrl}">${escapedUrl}</a></p>`);
        }
        iframe.remove();
    }
}

/** Block contexts whose direct <img> children are standalone (block) images, not inline runs. */
const FLOATING_IMAGE_PARENTS = new Set(["body", "div", "section", "article"]);

/**
 * OneNote lays a standalone image out as a bare <img> floating in the outline <div>, frequently
 * trailed — across OneNote's block-level <br> spacing — by a <cite> caption (e.g. a screen clipping's
 * "Screen clipping taken: …"). Left verbatim the caption renders as loose body text beside the image.
 *
 * CKEditor represents a block image as `<figure class="image">`, with any caption as its
 * `<figcaption>`, so wrap each floating image in a figure, carry its width/height into an
 * `aspect-ratio` (the form CKEditor stores so the image reserves space and resizes proportionally),
 * and pull a trailing <cite> in as the caption. Inline images (inside a <p>/<a>/<span>) are left alone.
 */
function wrapFloatingImages(scope: HTMLElement) {
    for (const img of scope.querySelectorAll("img")) {
        const parent = img.parentNode;
        if (!(parent instanceof HTMLElement) || !FLOATING_IMAGE_PARENTS.has(parent.tagName?.toLowerCase() ?? "")) {
            continue;
        }

        const width = img.getAttribute("width");
        const height = img.getAttribute("height");
        const style = parseStyle(img.getAttribute("style"));
        if (width && height && !style.has("aspect-ratio") && /^\d+(\.\d+)?$/.test(width) && /^\d+(\.\d+)?$/.test(height)) {
            style.set("aspect-ratio", `${width}/${height}`);
            img.setAttribute("style", serializeStyle(style));
        }

        const caption = takeTrailingCaption(img);
        const figcaption = caption ? `<figcaption>${caption}</figcaption>` : "";
        img.insertAdjacentHTML("beforebegin", `<figure class="image">${img.toString()}${figcaption}</figure>`);
        img.remove();
    }
}

/**
 * Consumes the <cite> caption that trails a floating image (OneNote separates the two with block-level
 * <br>s), returning the markup for the image's <figcaption> and removing the cite and the intervening
 * breaks from the document. The caption's text is placed in a fresh <cite>, wrapped in its font-size
 * class (e.g. text-small) — OneNote's inline caption styling (its grey chrome colour, point size and
 * zero margins) is dropped so the caption inherits the theme foreground. Returns null when the image
 * has no trailing cite. Runs before convertInlineFormatting so the fresh cite's content is still
 * formatted (a caption's own bold/italic runs survive).
 */
function takeTrailingCaption(img: HTMLElement): string | null {
    const breaks: HTMLElement[] = [];
    let sibling = img.nextElementSibling;
    while (sibling && sibling.tagName?.toLowerCase() === "br") {
        breaks.push(sibling);
        sibling = sibling.nextElementSibling;
    }
    if (!sibling || sibling.tagName?.toLowerCase() !== "cite") {
        return null;
    }

    const sizeClass = fontSizeClass(parseStyle(sibling.getAttribute("style")).get("font-size"), sibling);
    const cite = `<cite>${sibling.innerHTML}</cite>`;
    const caption = sizeClass ? `<span class="${sizeClass}">${cite}</span>` : cite;

    breaks.forEach((br) => br.remove());
    sibling.remove();
    return caption;
}

/**
 * OneNote represents note tags as a `data-tag` attribute on a <p> — a comma-separated list of
 * `shape[:status]` values (e.g. `to-do:completed`, `important`, `movie-to-see,book-to-read`).
 *
 * Checkbox-style tags (CHECKBOX_TAGS — `to-do` and its priority/discussion/meeting siblings) become a
 * CKEditor task list, checked when their status is `completed`; runs of consecutive ones collapse into
 * one list, matching the structure Trilium's TodoList plugin produces. The glyph prefix ({@link
 * tagGlyph}) is orthogonal: it applies to decorative tags and to the meaningful checkbox tags alike,
 * so e.g. a `discuss-with-manager` paragraph becomes a task item led by a `bx-conversation` icon while
 * bare `to-do` stays a plain checkbox. A paragraph can carry several comma-separated tags (e.g.
 * `to-do,important`), in which case its glyphs stack and a single checkbox tag still turns it into a
 * task item.
 */
function convertTags(scope: HTMLElement) {
    const tagged = scope.querySelectorAll("p[data-tag]");

    // Prefix each tagged paragraph's glyph in place, and record whether it is a checkbox paragraph
    // (and if so, whether it's completed) so adjacent ones can be grouped.
    const completedByCheckbox = new Map<HTMLElement, boolean>();
    for (const p of tagged) {
        /* v8 ignore next -- the p[data-tag] selector guarantees the attribute, so the fallback never applies. */
        const tagList = p.getAttribute("data-tag") ?? "";
        const tags = tagList.split(",").map((entry) => {
            const [shape, status] = entry.trim().split(":");
            return { shape, status };
        });
        p.removeAttribute("data-tag");

        const glyphs = tags.map((tag) => tagGlyph(tag.shape)).filter((glyph): glyph is string => Boolean(glyph));
        if (glyphs.length > 0) {
            p.set_content(`${glyphs.join("")} ${p.innerHTML}`);
        }

        const checkbox = tags.find((tag) => CHECKBOX_TAGS.has(tag.shape));
        if (checkbox) {
            completedByCheckbox.set(p, checkbox.status === "completed");
        }
    }

    // Collect adjacent checkbox paragraphs so each run becomes one list.
    const runs: HTMLElement[][] = [];
    for (const p of tagged) {
        if (!completedByCheckbox.has(p)) {
            continue;
        }
        const currentRun = runs[runs.length - 1];
        if (currentRun && currentRun[currentRun.length - 1].nextElementSibling === p) {
            currentRun.push(p);
        } else {
            runs.push([p]);
        }
    }

    for (const run of runs) {
        const items = run.map((p) => {
            const checked = completedByCheckbox.get(p) ? ` checked="checked"` : "";
            return `<li><label class="todo-list__label"><input type="checkbox"${checked}><span class="todo-list__label__description">${p.innerHTML}</span></label></li>`;
        });
        run[0].insertAdjacentHTML("beforebegin", `<ul class="todo-list">${items.join("")}</ul>`);
        run.forEach((p) => p.remove());
    }
}

/**
 * What one tag shape is drawn as: an inline icon in the form the text editor and the share theme
 * both read, or the emoji from {@link TAG_EMOJI}. Returns undefined for plain `to-do`, which is a
 * bare tick box, and for a shape neither map lists.
 */
function tagGlyph(shape: string) {
    const icon = TAG_ICON.get(shape);

    return icon ? `<span class="tn-icon bx ${icon}"></span>` : TAG_EMOJI.get(shape);
}

/**
 * OneNote carries bold/italic/underline/strikethrough as inline styles (`font-weight:bold`,
 * `font-style:italic`, `text-decoration:underline`/`line-through`), which the sanitizer strips. Wrap
 * the styled element's content in the equivalent semantic tags (which survive sanitization) so the
 * formatting is preserved.
 */
function convertInlineFormatting(scope: HTMLElement) {
    for (const el of scope.querySelectorAll("[style]")) {
        const style = parseStyle(el.getAttribute("style"));
        const weight = style.get("font-weight");
        const decorations = (style.get("text-decoration") ?? "").split(/\s+/);

        const open: string[] = [];
        const close: string[] = [];
        const wrap = (tag: string) => {
            open.push(`<${tag}>`);
            close.unshift(`</${tag}>`);
        };

        if (weight === "bold" || Number(weight) >= 600) {
            wrap("strong");
        }
        if (style.get("font-style") === "italic") {
            wrap("em");
        }
        if (decorations.includes("underline")) {
            wrap("u");
        }
        // Trilium's editor represents strikethrough as <del> (see ckeditor5 StrikethroughAsDel), not <s>.
        if (decorations.includes("line-through")) {
            wrap("del");
        }
        // OneNote's "Code" style is just a Consolas font; map it to an inline <code> element — but
        // only when some of the element's own text actually renders in it. After leaving the code
        // style, OneNote keeps Consolas on the paragraph mark while every text run overrides it
        // back to the body font, and that dead paragraph-level Consolas must not become <code>.
        if ((style.get("font-family") ?? "").includes(MONOSPACE_FONT) && hasUnoverriddenText(el)) {
            wrap("code");
        }
        // OneNote carries explicit point sizes; map them onto CKEditor's tiny/small/big/huge scale.
        const sizeClass = fontSizeClass(style.get("font-size"), el);
        if (sizeClass) {
            open.push(`<span class="${sizeClass}">`);
            close.unshift("</span>");
        }

        if (open.length > 0) {
            el.set_content(`${open.join("")}${el.innerHTML}${close.join("")}`);
        }
    }
}

/** The font-family OneNote's community "Code" style applies; its only marker for code-styled text. */
const MONOSPACE_FONT = "consolas";

/**
 * Whether any of the element's text actually renders in the element's own font — i.e. some
 * non-empty text node is not inside a descendant that declares a font-family of its own. A
 * descendant that declares one either overrides the font away (its text doesn't count) or restates
 * a monospace font (and then gets its own <code> wrap on its own visit), so either way its subtree
 * is skipped.
 */
function hasUnoverriddenText(el: HTMLElement): boolean {
    for (const child of el.childNodes) {
        if (child instanceof HTMLElement) {
            if (!declaredFontFamily(child) && hasUnoverriddenText(child)) {
                return true;
            }
        } else if (child.nodeType === NodeType.TEXT_NODE && child.text.trim().length > 0) {
            return true;
        }
    }
    return false;
}

/**
 * OneNote has no code-block construct: its community "Code" style is just Consolas-styled ordinary
 * paragraphs. A run of two or more consecutive paragraphs whose entire text renders in Consolas is
 * a code block in all but markup, so merge it into one <pre><code> (with the language-autodetect
 * class the Markdown and ENEX importers use). Blank lines survive as OneNote's block-level <br>
 * spacing between code paragraphs; lines are flattened to plain text, matching CKEditor's code
 * blocks, so any inline formatting within them is dropped. A lone all-Consolas paragraph is left to
 * convertInlineFormatting's inline <code> treatment — one line reads fine inline, and eagerly
 * promoting every such paragraph to a block would catch code-styled asides like filenames. Runs
 * before convertInlineFormatting so the merged lines aren't first wrapped as inline <code>.
 */
function convertCodeBlocks(scope: HTMLElement) {
    const consumed = new Set<HTMLElement>();
    for (const paragraph of scope.querySelectorAll("p")) {
        if (consumed.has(paragraph) || !isCodeParagraph(paragraph)) {
            continue;
        }

        // Gather the run: consecutive code paragraphs, bridging bare <br> gaps as blank lines.
        // A trailing gap with no code paragraph after it is left in place, not consumed.
        const members: HTMLElement[] = [paragraph];
        const lines: string[] = [paragraph.text];
        let paragraphCount = 1;
        let cursor = paragraph.nextElementSibling;
        while (cursor) {
            const gap: HTMLElement[] = [];
            while (cursor && cursor.tagName?.toLowerCase() === "br") {
                gap.push(cursor);
                cursor = cursor.nextElementSibling;
            }
            if (!cursor || cursor.tagName?.toLowerCase() !== "p" || !isCodeParagraph(cursor)) {
                break;
            }
            members.push(...gap, cursor);
            lines.push(...gap.map(() => ""), cursor.text);
            paragraphCount++;
            cursor = cursor.nextElementSibling;
        }
        if (paragraphCount < 2) {
            continue;
        }

        for (const member of members) {
            consumed.add(member);
        }
        const code = lines.map((line) => utils.escapeHtml(line)).join("\n");
        paragraph.insertAdjacentHTML("beforebegin", `<pre><code class="language-text-x-trilium-auto">${code}</code></pre>`);
        for (const member of members) {
            member.remove();
        }
    }
}

/**
 * Whether a paragraph is one line of code-styled text: every non-empty text node in it renders in
 * Consolas — via the paragraph's own font or a wrapping span's — with descendant font-family
 * declarations overriding the inherited state either way. A paragraph with no text at all only
 * qualifies through its own Consolas paragraph mark (a blank line inside a code passage).
 */
function isCodeParagraph(paragraph: HTMLElement): boolean {
    const base = (declaredFontFamily(paragraph) ?? "").includes(MONOSPACE_FONT);
    if (paragraph.text.trim().length === 0) {
        return base;
    }
    return allTextMonospace(paragraph, base);
}

/** Whether every non-empty text node under `el` renders in Consolas, given the inherited state. */
function allTextMonospace(el: HTMLElement, inherited: boolean): boolean {
    for (const child of el.childNodes) {
        if (child instanceof HTMLElement) {
            const family = declaredFontFamily(child);
            const monospace = family ? family.includes(MONOSPACE_FONT) : inherited;
            if (!allTextMonospace(child, monospace)) {
                return false;
            }
        } else if (child.nodeType === NodeType.TEXT_NODE && child.text.trim().length > 0 && !inherited) {
            return false;
        }
    }
    return true;
}

/** The element's own font-family declaration, if any. */
function declaredFontFamily(el: HTMLElement): string | undefined {
    return parseStyle(el.getAttribute("style")).get("font-family");
}

/**
 * Maps an OneNote font-size onto CKEditor's named size scale, relative to the 11pt OneNote base:
 * ≤8pt → tiny, 9-10pt → small, 11-16pt → base (null), 18-26pt → big, ≥28pt → huge. Headings are
 * skipped — their level already conveys size. Returns null for the base band and unparseable values.
 */
function fontSizeClass(value: string | undefined, el: HTMLElement): string | null {
    if (!value || /^h[1-6]$/i.test(el.tagName)) {
        return null;
    }
    const match = value.match(/^([\d.]+)\s*(pt|px)?$/);
    if (!match) {
        return null;
    }
    const points = match[2] === "px" ? parseFloat(match[1]) * 0.75 : parseFloat(match[1]);
    if (points < 9) {
        return "text-tiny";
    }
    if (points < 11) {
        return "text-small";
    }
    if (points < 18) {
        return null;
    }
    return points < 28 ? "text-big" : "text-huge";
}

/** Parses an inline `style` attribute into a property→value map (both lowercased); empty when absent. */
function parseStyle(style: string | undefined): Map<string, string> {
    const declarations = new Map<string, string>();
    for (const declaration of (style ?? "").split(";")) {
        const separator = declaration.indexOf(":");
        if (separator > 0) {
            const property = declaration.slice(0, separator).trim().toLowerCase();
            const value = declaration.slice(separator + 1).trim().toLowerCase();
            declarations.set(property, value);
        }
    }
    return declarations;
}

/**
 * Rewrites CSS named color/background-color values (e.g. `yellow`) to hex so they pass the sanitizer's
 * color allowlist (which only permits hex/rgb/hsl). The styles stay as <span style="color|
 * background-color"> — the representation Trilium's FontColor / FontBackgroundColor editor plugins use.
 */
function normalizeNamedColors(scope: HTMLElement) {
    for (const el of scope.querySelectorAll("[style]")) {
        const style = parseStyle(el.getAttribute("style"));
        let changed = false;
        for (const property of ["color", "background-color"]) {
            const hex = NAMED_COLORS.get(style.get(property) ?? "");
            if (hex) {
                style.set(property, hex);
                changed = true;
            }
        }
        if (changed) {
            el.setAttribute("style", serializeStyle(style));
        }
    }
}

function serializeStyle(style: Map<string, string>): string {
    return [...style].map(([property, value]) => `${property}:${value}`).join(";");
}

/** OneNote's automatic/default text color in the forms it can reach us in (named black already mapped to hex). */
const DEFAULT_TEXT_COLORS = new Set(["#000000", "#000", "black"]);

/**
 * OneNote treats a page as a white canvas, so it stamps an explicit `color:#000000` (its automatic
 * text color) on essentially every run of body text. Preserved verbatim, that hard black overrides the
 * note's theme-inherited foreground and renders as unreadable black-on-dark under a dark theme. Treat
 * default black as "automatic" and strip it so the text inherits the theme color — identical under a
 * light theme, where the default already is black. A span left with no other styling is unwrapped so we
 * don't leave bare `<span>` noise behind; deliberately colored non-black text and background-colors
 * (e.g. highlights) are untouched. Runs after normalizeNamedColors so `color:black` has become hex.
 */
function removeDefaultTextColor(scope: HTMLElement) {
    for (const el of scope.querySelectorAll("[style]")) {
        const style = parseStyle(el.getAttribute("style"));
        if (!DEFAULT_TEXT_COLORS.has(style.get("color") ?? "")) {
            continue;
        }
        style.delete("color");

        if (style.size > 0) {
            el.setAttribute("style", serializeStyle(style));
            continue;
        }

        el.removeAttribute("style");
        if (el.tagName?.toLowerCase() === "span") {
            el.insertAdjacentHTML("beforebegin", el.innerHTML);
            el.remove();
        }
    }
}

/** Unwraps OneNote's margin-0 <p> wrappers inside <li> so item text sits directly in the <li>. */
function unwrapListItemParagraphs(scope: HTMLElement) {
    for (const li of scope.querySelectorAll("li")) {
        for (const child of [...li.childNodes]) {
            if (child instanceof HTMLElement && child.tagName?.toLowerCase() === "p") {
                child.insertAdjacentHTML("beforebegin", child.innerHTML);
                child.remove();
            }
        }
    }
}

/**
 * OneNote puts the list marker type on every <li> (e.g. list-style-type:circle / lower-alpha). CKEditor
 * instead carries it once on the <ul>/<ol>, so move the first item's marker onto the (top-level) list,
 * mapping lower-alpha/upper-alpha to CKEditor's lower-latin/upper-latin, and strip it from all items.
 * Nested lists keep the default marker.
 */
function normalizeListMarkers(scope: HTMLElement) {
    for (const list of scope.querySelectorAll("ul, ol")) {
        const parent = list.parentNode;
        const nested = parent instanceof HTMLElement && parent.tagName?.toLowerCase() === "li";
        if (nested) {
            continue;
        }
        const firstItem = list.childNodes.find((node): node is HTMLElement => node instanceof HTMLElement && node.tagName?.toLowerCase() === "li");
        const marker = firstItem && parseStyle(firstItem.getAttribute("style")).get("list-style-type");
        if (marker) {
            list.setAttribute("style", `list-style-type:${LIST_STYLE_MAP.get(marker) ?? marker};`);
        }
    }

    for (const li of scope.querySelectorAll("li")) {
        const style = parseStyle(li.getAttribute("style"));
        if (style.delete("list-style-type")) {
            if (style.size === 0) {
                li.removeAttribute("style");
            } else {
                li.setAttribute("style", serializeStyle(style));
            }
        }
    }
}

/**
 * OneNote carries cell/table borders as a `border` shorthand and `border-collapse`, which the
 * sanitizer drops. Visible borders are left to CKEditor's default table styling, but a zero-width /
 * none border must be made explicit, so map `border:0px` to `border-color:transparent` (the CKEditor
 * representation of a hidden border), keeping any background-color.
 */
function normalizeTableBorders(scope: HTMLElement) {
    for (const el of scope.querySelectorAll("table, td, th")) {
        const style = parseStyle(el.getAttribute("style"));
        const border = style.get("border");
        style.delete("border");
        style.delete("border-collapse");

        if (border !== undefined && /^0(px|pt|em)?$|\bnone\b|\bhidden\b/.test(border)) {
            style.set("border-color", "transparent");
            if (el.tagName?.toLowerCase() === "table") {
                style.set("border-style", "solid");
            }
        }

        if (style.size === 0) {
            el.removeAttribute("style");
        } else {
            el.setAttribute("style", serializeStyle(style));
        }
    }
}

/**
 * OneNote carries a resized column's width as a bare pixel `width` on every cell of that column
 * (e.g. `<td style="width:150;…">`), a per-cell form the sanitizer drops — so column widths are lost.
 * CKEditor instead stores column widths as percentages in a <colgroup> on a `ck-table-resized` table
 * wrapped in `<figure class="table" style="width:100%;">`. When every column carries an explicit width,
 * translate OneNote's pixel widths into that representation: emit a <colgroup> of proportional
 * percentages (summing to 100), strip the now-redundant per-cell widths, tag the table resized and wrap
 * it in a table figure. Tables that don't width every column, or that merge cells (colspan/rowspan,
 * which this flat column model can't represent), are left untouched.
 */
function resizeTables(scope: HTMLElement, keepTableWidths: boolean) {
    for (const table of scope.querySelectorAll("table")) {
        const cellRows = table.querySelectorAll("tr").map((row) => row.querySelectorAll("td, th"));
        const columnCount = Math.max(0, ...cellRows.map((cells) => cells.length));
        if (columnCount === 0 || cellRows.some((cells) => cells.some(hasCellSpan))) {
            continue;
        }

        // A resized column repeats its width on every cell; take the first one seen per column. Bail
        // unless every column has one — a partial set can't be faithfully turned into a full colgroup.
        const widths: number[] = [];
        for (let column = 0; column < columnCount; column++) {
            const width = cellRows.map((cells) => columnWidth(cells[column])).find((value) => value !== undefined);
            if (width === undefined) {
                break;
            }
            widths.push(width);
        }
        if (widths.length !== columnCount) {
            continue;
        }

        for (const cells of cellRows) {
            for (const cell of cells) {
                const style = parseStyle(cell.getAttribute("style"));
                if (style.delete("width")) {
                    if (style.size === 0) {
                        cell.removeAttribute("style");
                    } else {
                        cell.setAttribute("style", serializeStyle(style));
                    }
                }
            }
        }

        const colgroup = `<colgroup>${columnPercentages(widths).map((percent) => `<col style="width:${percent}%;">`).join("")}</colgroup>`;
        const existingClass = table.getAttribute("class");
        table.setAttribute("class", existingClass ? `${existingClass} ck-table-resized` : "ck-table-resized");
        table.set_content(`${colgroup}<tbody>${table.innerHTML}</tbody>`);
        const figureWidth = keepTableWidths ? `${Math.round(widths.reduce((sum, width) => sum + width, 0))}px` : "100%";
        table.insertAdjacentHTML("beforebegin", `<figure class="table" style="width:${figureWidth};">${table.toString()}</figure>`);
        table.remove();
    }
}

/** Whether a cell spans multiple rows/columns, which the flat column model in resizeTables can't map. */
function hasCellSpan(cell: HTMLElement): boolean {
    return cell.getAttribute("colspan") != null || cell.getAttribute("rowspan") != null;
}

/** A cell's positive pixel `width` (OneNote writes it unit-less, e.g. `width:150`), or undefined. */
function columnWidth(cell: HTMLElement | undefined): number | undefined {
    const value = cell && parseStyle(cell.getAttribute("style")).get("width");
    const pixels = value ? parseFloat(value) : NaN;
    return Number.isFinite(pixels) && pixels > 0 ? pixels : undefined;
}

/**
 * Turns pixel column widths into percentages of their total, rounded to two decimals. The last column
 * takes the remainder so the set sums to exactly 100% (matching CKEditor's normalized colgroup) rather
 * than drifting a hundredth off through independent rounding.
 */
function columnPercentages(widths: number[]): number[] {
    const total = widths.reduce((sum, width) => sum + width, 0);
    let allocated = 0;
    return widths.map((width, index) => {
        if (index === widths.length - 1) {
            return Math.round((100 - allocated) * 100) / 100;
        }
        const percent = Math.round((width / total) * 10000) / 100;
        allocated += percent;
        return percent;
    });
}

/**
 * OneNote's Graph API exports table cell shading as a dark *shade* of the colour OneNote actually
 * displays: it keeps the hue and saturation but inverts the lightness (e.g. a cell shown as #b6d9a1
 * comes back as #375623). Left as-is the cell imports far too dark — commonly dark-on-dark and
 * unreadable. So for a cell whose background is dark, reflect its lightness (L → 100 − L,
 * hue/saturation untouched) to recover the displayed light tint; light backgrounds (plausible shading
 * as-is, and the form correctly-exported colours arrive in) are left alone.
 */
function correctTableShadingColors(scope: HTMLElement) {
    for (const cell of scope.querySelectorAll("td, th")) {
        const style = parseStyle(cell.getAttribute("style"));
        const background = parseColor(style.get("background-color") ?? "");
        const reflected = background && background.lightness() < 50 ? reflectLightness(background.hex()) : undefined;
        if (!reflected) continue;
        style.set("background-color", reflected);
        cell.setAttribute("style", serializeStyle(style));
    }
}

/** Drops list items that hold nothing but whitespace/<br> (OneNote's "exited the list" remnant). */
function removeEmptyListItems(scope: HTMLElement) {
    for (const li of scope.querySelectorAll("li")) {
        const hasText = li.textContent.trim().length > 0;
        const hasNonBreakElement = li.querySelectorAll("*").some((el) => el.tagName?.toLowerCase() !== "br");
        if (!hasText && !hasNonBreakElement) {
            li.remove();
        }
    }
}

/** The block containers that cannot hold a paragraph. */
const LIST_CONTAINERS = new Set(["ol", "ul", "dl"]);

/**
 * Removes the `<br>` elements that OneNote writes between blocks, each for an empty line. Soft
 * breaks inside `<p>`, `<span>` and the like are kept. With `keepEmptyLines`, an empty paragraph
 * takes the place of each, except in a list.
 */
function removeBlockLevelBreaks(scope: HTMLElement, keepEmptyLines: boolean) {
    for (const br of scope.querySelectorAll("br")) {
        const container = br.parentNode.tagName?.toLowerCase() ?? "";
        if (!BLOCK_CONTAINERS.has(container)) continue;
        if (keepEmptyLines && !LIST_CONTAINERS.has(container)) {
            br.insertAdjacentHTML("beforebegin", "<p>&nbsp;</p>");
        }
        br.remove();
    }
}

/** Parses any CSS color (`#rgb`, `#rrggbb`, a name, `rgb()` and the like), or returns `null` for a value that is not one. */
export function parseColor(value: string): ColorInstance | null {
    try {
        return Color(value);
    } catch {
        return null;
    }
}

export default { convertPageHtml, convertPageLayout, extractPageCreatedDate };
