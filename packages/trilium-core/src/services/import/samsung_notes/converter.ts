/**
 * Converts the body of a Samsung Notes note, as read by {@link parseNoteFile}, to the HTML of a
 * Trilium text note.
 *
 * Samsung Notes keeps the body as one string whose paragraphs are separated by `\n`. Character
 * styles are spans over UTF-16 offsets that can overlap, where a later span overrides an earlier
 * one; paragraph styles are records over paragraph indexes. The converter resolves both into blocks
 * (paragraphs, headings and list items) holding runs of identically styled text. An object placed in
 * the text, such as a table, stands on a U+FFFC character at its offset.
 */

import { getMimeTypeFromMarkdownName, MIME_TYPE_AUTO, normalizeMimeTypeForCKEditor } from "@triliumnext/commons/src/lib/mime_type.js";

import { escapeHtml } from "../../utils/index.js";
import { type EmbeddedCode, type EmbeddedObject, ParagraphType, payloadF32, payloadU32, type RichText, SpanType, type Table, type TextBox } from "./format.js";

/** The size Samsung Notes stores for body text, the reference for the editor's named font sizes. */
const BODY_FONT_SIZE = 15;

/** Samsung Notes' default text color, left out so the text follows the theme. */
const DEFAULT_TEXT_COLOR = 0xff252525;

/** The character an object placed in the text stands on. */
const OBJECT_PLACEHOLDER = "\ufffc";

/** The editor's `IndentBlock` offset for one indentation level. */
const INDENT_STEP_PX = 40;

/** An aside to place among the blocks of the body, at a height on the page. */
export interface PlacedAside {
    top: number;
    html: string;
}

/**
 * Converts a body. Each aside goes before the first top-level block that starts below it, given the
 * top of each paragraph; an aside beside a list goes after the list.
 */
export function convertRichText(body: RichText, options: ConvertOptions = {}): string {
    const blocks = buildBlocks(body);
    for (const run of blocks.flatMap((block) => block.runs)) {
        if (run.object) {
            const { table, code } = run.object;
            run.blockHtml = table ? renderTable(table, options.objectHtml)
                : code ? renderCodeBlock(code)
                    : options.objectHtml?.(run.object);
        }
    }
    while (blocks.length && isEmptyParagraph(blocks[blocks.length - 1])) {
        blocks.pop();
    }
    const asides = [ ...options.asides ?? [] ].sort((a, b) => a.top - b.top);
    return renderBlocks(blocks, options.paragraphTops ?? [], asides);
}

export interface ConvertOptions {
    /** The top of each paragraph, which places the asides. */
    paragraphTops?: number[];
    asides?: PlacedAside[];
    /**
     * The HTML of an object placed in the text other than a table, such as an image, or
     * `undefined` to leave it out. Called once per object, in the order of the text.
     */
    objectHtml?: (object: EmbeddedObject) => string | undefined;
}

/**
 * Converts a text box placed on a page to an aside. The box's horizontal center decides the side the
 * aside floats to, with the text wrapped around it; a box spanning most of the page is centered.
 */
export function convertTextBox(box: TextBox, pageWidth: number): string {
    const content = convertRichText(box.text);
    if (!content) {
        return "";
    }
    const width = box.right - box.left;
    const center = (box.left + box.right) / 2;
    const position = width > pageWidth * 0.75 ? "" : center < pageWidth / 2 ? "wrap-left" : "wrap-right";
    const background = toHexColor(box.backgroundColor);
    return `<aside${position ? ` data-position="${position}"` : ""}`
        + `${background ? ` style="background-color:${background};--tn-background:${background};"` : ""}>${content}</aside>`;
}

interface CharacterStyle {
    bold: boolean;
    italic: boolean;
    underline: boolean;
    strikethrough: boolean;
    /** `#rrggbb`, or undefined for the default color. */
    color?: string;
    background?: string;
    /** The class of the editor's named font size, or undefined for the default size. */
    sizeClass?: string;
    href?: string;
}

interface Run {
    text: string;
    style: CharacterStyle;
    /** Set on the run of a placeholder, empty when its object is not read. */
    object?: EmbeddedObject | null;
    /** The HTML of the run's object, a block of its own. */
    blockHtml?: string;
}

interface ListKind {
    tag: "ul" | "ol";
    /** `list-style-type` when it differs from the tag's default. */
    styleType?: string;
    /** `list-style-type` by indent level, repeating, for a marker that changes with the level. */
    levelStyles?: string[];
    todo: boolean;
}

interface Block {
    runs: Run[];
    heading?: "h2" | "h3" | "h4";
    align?: string;
    indent: number;
    list?: ListKind;
    checked: boolean;
    /** The first number of a numbered list, when it does not start at 1. */
    start?: number;
}

function buildBlocks(body: RichText): Block[] {
    const lines = body.text.split("\n");
    const styles = resolveCharacterStyles(body);
    const blocks: Block[] = lines.map(() => ({ runs: [], indent: 0, checked: false }));

    for (const record of body.paragraphs) {
        const end = Math.min(record.end, blocks.length);
        for (let index = record.start; index < end; index++) {
            applyParagraphRecord(blocks[index], record.type, record.payload);
        }
    }

    const objects = new Map(body.objects?.map((object) => [ object.textIndex, object ]));
    let offset = 0;
    for (const [index, line] of lines.entries()) {
        blocks[index].runs = splitRuns(line, styles.slice(offset, offset + line.length), offset, objects);
        offset += line.length + 1;
    }
    return blocks;
}

function applyParagraphRecord(block: Block, type: number, payload: Uint8Array) {
    const value = payloadU32(payload, 0);
    if (value === undefined) {
        return;
    }

    switch (type) {
        case ParagraphType.indentLevel:
            block.indent = value;
            break;
        case ParagraphType.alignment:
            block.align = ALIGNMENTS[value];
            break;
        case ParagraphType.predefinedStyle:
            block.heading = HEADINGS[value];
            break;
        case ParagraphType.bullet: {
            block.list = LIST_KINDS[value];
            // A checklist item stores its state in the field a numbered item uses for its number.
            block.checked = !!block.list?.todo && !!payloadU32(payload, 4);
            const start = payloadU32(payload, 12);
            block.start = block.list?.tag === "ol" && start !== undefined && start !== 1 ? start : undefined;
            break;
        }
    }
}

const ALIGNMENTS: Record<number, string | undefined> = { 1: "right", 2: "center", 3: "justify" };

/** Samsung Notes' Heading 1 to 3; Body 1 (3) and Body 2 (no record) are paragraphs. */
const HEADINGS: Record<number, Block["heading"]> = { 0: "h2", 1: "h3", 2: "h4" };

const BULLETED: ListKind = { tag: "ul", todo: false };
const NUMBERED: ListKind = {
    tag: "ol",
    todo: false,
    levelStyles: [ "decimal", "upper-latin", "lower-latin", "lower-roman" ]
};

/** Samsung Notes' list marker types. */
const LIST_KINDS: Record<number, ListKind | undefined> = {
    1: BULLETED, // arrow
    2: { tag: "ul", todo: true }, // checkbox
    3: BULLETED, // diamond
    4: NUMBERED, // digit
    5: NUMBERED, // circled digit
    6: { tag: "ol", styleType: "lower-latin", todo: false },
    7: { tag: "ol", styleType: "lower-roman", todo: false },
    8: BULLETED, // solid circle
    9: { tag: "ul", styleType: "circle", todo: false },
    10: { tag: "ol", styleType: "upper-latin", todo: false },
    11: { tag: "ul", styleType: "square", todo: false },
    12: { tag: "ul", styleType: "square", todo: false }
};

/** Resolves the style of every UTF-16 unit of the text, applying the spans in file order. */
function resolveCharacterStyles(body: RichText): CharacterStyle[] {
    const length = body.text.length;
    const styles: CharacterStyle[] = Array.from({ length }, () => ({
        bold: false, italic: false, underline: false, strikethrough: false
    }));

    for (const span of body.spans) {
        const apply = spanSetter(span.type, span.payload, body.text.slice(span.start, span.end));
        if (!apply) {
            continue;
        }
        const end = Math.min(span.end, length);
        for (let index = span.start; index < end; index++) {
            apply(styles[index]);
        }
    }
    return styles;
}

function spanSetter(type: number, payload: Uint8Array, spanText: string): ((style: CharacterStyle) => void) | undefined {
    switch (type) {
        case SpanType.bold:
        case SpanType.italic:
        case SpanType.underline:
        case SpanType.strikethrough: {
            const key = FLAG_KEYS[type];
            // The flag is the first byte; the bytes after it are not cleared.
            const value = !!payload[0];
            return (style) => { style[key] = value; };
        }
        case SpanType.foregroundColor: {
            const argb = payloadU32(payload, 0);
            const color = argb === DEFAULT_TEXT_COLOR ? undefined : toHexColor(argb);
            return (style) => { style.color = color; };
        }
        case SpanType.backgroundColor: {
            const background = toHexColor(payloadU32(payload, 0));
            return (style) => { style.background = background; };
        }
        case SpanType.fontSize: {
            const sizeClass = toSizeClass(payloadF32(payload, 0));
            return (style) => { style.sizeClass = sizeClass; };
        }
        case SpanType.hyperlink: {
            const href = toHref(payload, spanText);
            return (style) => { style.href = href; };
        }
    }
    return undefined;
}

const FLAG_KEYS = {
    [SpanType.bold]: "bold",
    [SpanType.italic]: "italic",
    [SpanType.underline]: "underline",
    [SpanType.strikethrough]: "strikethrough"
} as const;

/** `#rrggbb` from an ARGB value; undefined when it is missing or fully transparent. */
function toHexColor(argb: number | undefined): string | undefined {
    if (argb === undefined || argb >>> 24 === 0) {
        return undefined;
    }
    return `#${(argb & 0xffffff).toString(16).padStart(6, "0")}`;
}

/** Maps a size to the closest of the editor's named sizes (0.7, 0.85, 1, 1.4 and 1.8 em). */
function toSizeClass(size: number | undefined): string | undefined {
    if (size === undefined || !Number.isFinite(size) || size <= 0) {
        return undefined;
    }
    const ratio = size / BODY_FONT_SIZE;
    if (ratio < 0.775) {
        return "text-tiny";
    }
    if (ratio < 0.925) {
        return "text-small";
    }
    if (ratio <= 1.2) {
        return undefined;
    }
    return ratio < 1.6 ? "text-big" : "text-huge";
}

/** Link kinds whose target is the linked text itself, or the custom target stored with the link. */
const LINK_PREFIXES: Record<number, string> = { 1: "mailto:", 2: "tel:", 3: "" };

/**
 * A hyperlink payload: kind, date/time subtype, then a UTF-16 target with a 32-bit unit count. A
 * link detected in the text stores no target, so the linked text is the target.
 */
function toHref(payload: Uint8Array, spanText: string): string | undefined {
    const kind = payloadU32(payload, 0);
    const units = payloadU32(payload, 8);
    if (kind === undefined || LINK_PREFIXES[kind] === undefined) {
        return undefined;
    }
    const target = units && 12 + units * 2 <= payload.length
        ? new TextDecoder("utf-16le").decode(payload.subarray(12, 12 + units * 2))
        : "";
    return LINK_PREFIXES[kind] + (target || spanText.trim());
}

/** Groups a line's characters into runs of one style; each placeholder is a run of its own. */
function splitRuns(line: string, styles: CharacterStyle[], offset: number, objects: Map<number, EmbeddedObject>): Run[] {
    const runs: Run[] = [];
    for (let index = 0; index < line.length; index++) {
        const last = runs[runs.length - 1];
        if (line[index] === OBJECT_PLACEHOLDER) {
            runs.push({ text: "", style: styles[index], object: objects.get(offset + index) ?? null });
        } else if (last && last.object === undefined && sameStyle(last.style, styles[index])) {
            last.text += line[index];
        } else {
            runs.push({ text: line[index], style: styles[index] });
        }
    }
    return runs;
}

function sameStyle(a: CharacterStyle, b: CharacterStyle): boolean {
    return a.bold === b.bold && a.italic === b.italic && a.underline === b.underline
        && a.strikethrough === b.strikethrough && a.color === b.color && a.background === b.background
        && a.sizeClass === b.sizeClass && a.href === b.href;
}

function isEmptyParagraph(block: Block): boolean {
    return !block.list && block.runs.every((run) => !run.text.trim() && !run.blockHtml);
}

function renderBlocks(blocks: Block[], paragraphTops: number[], asides: PlacedAside[]): string {
    let html = "";
    let nextAside = 0;
    const placeAsidesAbove = (top: number) => {
        while (nextAside < asides.length && asides[nextAside].top < top) {
            html += asides[nextAside++].html;
        }
    };
    /** The lists open around the current item, outermost first. */
    const openLists: { level: number; kind: ListKind }[] = [];

    const closeListsAbove = (level: number) => {
        while (openLists.length && openLists[openLists.length - 1].level > level) {
            html += `</li></${openLists.pop()?.kind.tag}>`;
        }
    };

    for (const [index, block] of blocks.entries()) {
        const top = paragraphTops[index] ?? Infinity;
        if (!block.list) {
            closeListsAbove(-1);
            placeAsidesAbove(top);
            html += renderParagraph(block);
            continue;
        }

        if (!openLists.length) {
            placeAsidesAbove(top);
        }
        closeListsAbove(block.indent);
        const current = openLists[openLists.length - 1];
        if (current && current.level === block.indent && sameListKind(current.kind, block.list)) {
            html += "</li>";
        } else {
            if (current && current.level === block.indent) {
                html += `</li></${current.kind.tag}>`;
                openLists.pop();
            }
            html += openList(block);
            openLists.push({ level: block.indent, kind: block.list });
        }
        html += `<li>${renderListItem(block)}`;
    }
    closeListsAbove(-1);
    placeAsidesAbove(Infinity);
    return html;
}

function sameListKind(a: ListKind, b: ListKind): boolean {
    return a.tag === b.tag && a.styleType === b.styleType && a.todo === b.todo;
}

function openList(block: Block): string {
    const kind = block.list;
    if (kind?.todo) {
        return `<ul class="todo-list">`;
    }
    const styleType = kind?.styleType ?? levelStyle(kind, block.indent);
    const style = styleType ? ` style="list-style-type:${styleType};"` : "";
    const start = block.start !== undefined ? ` start="${block.start}"` : "";
    return `<${kind?.tag ?? "ul"}${start}${style}>`;
}

/** The level's style; none at the top level, where the tag's default applies. */
function levelStyle(kind: ListKind | undefined, level: number): string | undefined {
    const styles = kind?.levelStyles;
    return styles && level > 0 ? styles[level % styles.length] : undefined;
}

/** A list item's text, then the objects placed in it, which are blocks of their own. */
function renderListItem(block: Block): string {
    const content = renderRuns(block.runs);
    const objects = block.runs.map((run) => run.blockHtml ?? "").join("");
    if (!block.list?.todo) {
        return content + objects;
    }
    const checked = block.checked ? ` checked="checked"` : "";
    return `<label class="todo-list__label"><input type="checkbox"${checked} disabled="disabled">`
        + `<span class="todo-list__label__description">${content}</span></label>${objects}`;
}

function renderParagraph(block: Block): string {
    const tag = block.heading ?? "p";
    const styles: string[] = [];
    if (block.align) {
        styles.push(`text-align:${block.align};`);
    }
    if (block.indent > 0) {
        styles.push(`margin-left:${block.indent * INDENT_STEP_PX}px;`);
    }
    const style = styles.length ? ` style="${styles.join("")}"` : "";
    // Samsung Notes stores a heading's size and weight on its text; the editor's heading styles set both.
    const runs = block.heading
        ? block.runs.map((run) => ({ ...run, style: { ...run.style, bold: false, sizeClass: undefined } }))
        : block.runs;
    if (!runs.some((run) => run.blockHtml)) {
        return `<${tag}${style}>${renderRuns(runs) || "&nbsp;"}</${tag}>`;
    }

    // An object is a block of its own, so the paragraph's text goes before and after it.
    let html = "";
    let text: Run[] = [];
    const flushText = () => {
        if (text.some((run) => run.text.trim())) {
            html += `<${tag}${style}>${renderRuns(text)}</${tag}>`;
        }
        text = [];
    };
    for (const run of runs) {
        if (run.blockHtml) {
            flushText();
            html += run.blockHtml;
        } else {
            text.push(run);
        }
    }
    flushText();
    return html;
}

/**
 * A table as the editor saves it. A heading row goes in `<thead>`; the cells of a heading column
 * are `<th>`. Each cell's text is converted like the body.
 */
function renderTable(table: Table, objectHtml: ConvertOptions["objectHtml"]): string {
    const renderRow = (cells: Table["rows"][number], isHeading: boolean) => `<tr>${cells.map((cell) => {
        const tag = isHeading || (table.headingColumn && cell.columnIndex === 0) ? "th" : "td";
        const background = toHexColor(cell.backgroundColor);
        const attributes = (cell.columnSpan > 1 ? ` colspan="${cell.columnSpan}"` : "")
            + (cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : "")
            + (background ? ` style="background-color:${background};--tn-background:${background};"` : "");
        return `<${tag}${attributes}>${convertRichText(cell.text, { objectHtml })}</${tag}>`;
    }).join("")}</tr>`;

    const [ first, ...rest ] = table.rows;
    const head = table.headingRow && first ? `<thead>${renderRow(first, true)}</thead>` : "";
    const body = (table.headingRow ? rest : table.rows).map((cells) => renderRow(cells, false)).join("");
    return `<figure class="table"><table>${head}<tbody>${body}</tbody></table></figure>`;
}

/** A code block as the editor saves it; a language Trilium does not know is detected from the code. */
function renderCodeBlock({ language, text }: EmbeddedCode): string {
    const mime = getMimeTypeFromMarkdownName(language.trim().toLowerCase())?.mime;
    const languageClass = mime ? normalizeMimeTypeForCKEditor(mime) : MIME_TYPE_AUTO;
    return `<pre><code class="language-${languageClass}">${escapeHtml(text)}</code></pre>`;
}

function renderRuns(runs: Run[]): string {
    return runs.filter((run) => run.object === undefined).map(renderRun).join("");
}

function renderRun({ text, style }: Run): string {
    let html = escapeHtml(text);
    const inlineStyles: string[] = [];
    if (style.color) {
        inlineStyles.push(`color:${style.color};--tn-color:${style.color};`);
    }
    if (style.background) {
        inlineStyles.push(`background-color:${style.background};--tn-background:${style.background};`);
    }
    if (inlineStyles.length) {
        html = `<span style="${inlineStyles.join("")}">${html}</span>`;
    }
    if (style.sizeClass) {
        html = `<span class="${style.sizeClass}">${html}</span>`;
    }
    if (style.strikethrough) {
        html = `<s>${html}</s>`;
    }
    if (style.underline) {
        html = `<u>${html}</u>`;
    }
    if (style.italic) {
        html = `<i>${html}</i>`;
    }
    if (style.bold) {
        html = `<strong>${html}</strong>`;
    }
    if (style.href) {
        html = `<a href="${escapeHtml(style.href)}">${html}</a>`;
    }
    return html;
}
