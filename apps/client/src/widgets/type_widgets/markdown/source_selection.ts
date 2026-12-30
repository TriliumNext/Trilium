import { runMarkdownPass } from "@triliumnext/commons/src/lib/markdown_renderer";
import {
    addStatistics, countText, type TextStatistics
} from "@triliumnext/commons/src/lib/text_statistics";
import type { Token } from "marked";

import type { GetLinkText } from "../../../services/link_texts";
import { countHtml, NO_TEXT } from "../../../services/text_counter";

/** Counts the text from `from` to `to` of `source`, Markdown, as `renderPreview` shows it. */
export function countSourceSelection(
    source: string, selection: { from: number; to: number },
    renderPreview: (source: string) => string, getLinkText: GetLinkText
): TextStatistics {
    if (selection.from === selection.to) return NO_TEXT;

    const changes = getChanges(source, selection.from, selection.to);
    const { from, to } = leaveOutMarks(selection, changes);
    if (from >= to) return NO_TEXT;

    // The preview shows the spaces between words. Markdown drops them at the ends of a text.
    const isDropped = (position: number) => /[ \t]/.test(source[position])
        && !findFence(getLinesAbove(source, position));
    const isInLine = (neighbor: string | undefined) => !!neighbor && neighbor !== "\n";
    const hasSpaceAtStart = isInLine(source[from - 1]) && isDropped(from);
    const hasSpaceAtEnd = isInLine(source[to]) && to - from > 1 && isDropped(to - 1);
    const spaces = " ".repeat(Number(hasSpaceAtStart) + Number(hasSpaceAtEnd));
    const html = renderPreview(getSelectedMarkdown(source, from, to, changes));
    return addStatistics([ countHtml(html, getLinkText), countText(spaces) ]);
}

/**
 * Returns the part of `source` from `from` to `to`, after what it needs to read as it does in the
 * whole text: the head of its code or its table, or the marks of its line.
 */
function getSelectedMarkdown(source: string, from: number, to: number, changes: Change[]) {
    if (!from) return applyChanges(source, 0, to, changes);

    // A selection from the end of a line starts in the next line that has text.
    const start = to - source.slice(from, to).replace(/^\n+/, "").length;
    const selected = applyChanges(source, start, to, changes);
    const lineStart = source.slice(source.lastIndexOf("\n", start - 1) + 1, start);
    const head = findHead(getLinesAbove(source, start));
    if (head) {
        const margin = lineStart && getMargin(head);
        return removeIndentation(`${head.join("\n")}\n${margin}${selected}`);
    }
    const marks = lineStart.replace(LINE_WITH_MARKS, "$1");
    return removeIndentation(marks + (lineStart ? selected.trimStart() : selected));
}

/** A part of the source to read in another way: marks to leave out, or code to read as text. */
interface Change {
    from: number;
    to: number;
    isCode?: boolean;
}

/**
 * Returns what to change in the source from `from` to `to`, in order, as formatting that is only
 * partly there does not read as such: its marks would count as text.
 */
function getChanges(source: string, from: number, to: number) {
    const first = parseParagraph(source, from);
    const last = to <= first.end ? first : parseParagraph(source, to);
    const cutAtStart = findCutFormatting(first, from);
    // What starts before the selection and is cut at its end is cut at its start too.
    const cutAtEnd = findCutFormatting(last, to).filter((formatting) => formatting.from >= from);
    return [ ...cutAtStart, ...cutAtEnd ].flatMap((formatting): Change[] => [
        { from: formatting.from, to: formatting.textFrom },
        ...(formatting.isCode
            ? [ { from: formatting.textFrom, to: formatting.textTo, isCode: true } ] : []),
        { from: formatting.textTo, to: formatting.to }
    ]).sort((a, b) => a.from - b.from || a.to - b.to);
}

/** Returns the selection without the marks at its ends that `changes` leave out. */
function leaveOutMarks({ from, to }: { from: number; to: number }, changes: Change[]) {
    const marks = changes.filter(({ isCode }) => !isCode);
    for (const mark of marks) {
        if (mark.from <= from && from < mark.to) from = mark.to;
    }
    for (const mark of marks.toReversed()) {
        if (mark.from < to && to <= mark.to) to = mark.from;
    }
    return { from, to };
}

function applyChanges(source: string, from: number, to: number, changes: Change[]) {
    let text = "";
    let position = from;
    for (const change of changes) {
        const start = Math.min(Math.max(change.from, position), to);
        const end = Math.min(Math.max(change.to, start), to);
        text += source.slice(position, start);
        if (change.isCode) {
            text += source.slice(start, end).replace(/[!-/:-@[-`{-~]/g, "\\$&");
        }
        position = end;
    }
    return text + source.slice(position, to);
}

/** Formatting in the source, such as bold text or a link, and the text that it shows. */
interface Formatting {
    from: number;
    textFrom: number;
    textTo: number;
    to: number;
    isCode: boolean;
}

/** Returns the formatting of a paragraph that `position` is inside, from the outer to the inner. */
function findCutFormatting({ positions, tokens, getSource }: Paragraph, position: number) {
    const found: Formatting[] = [];
    const offset = positions.findIndex((other) => other >= position);
    const findToken = (siblings: Token[], start: number) => {
        for (const token of siblings) {
            const end = start + getSource(token).length;
            if (offset < end) return offset > start ? { token, start, end } : null;
            start = end;
        }
        return null;
    };

    const block = findToken(tokens, 0);
    if (!block || !showsFormatting(block.token)) return found;

    let siblings = getChildren(block.token);
    let start = block.start + getSource(block.token).indexOf(siblings.map(getSource).join(""));
    for (;;) {
        const cut = findToken(siblings, start);
        if (!cut || PLAIN_TEXT.has(cut.token.type)) return found;

        const { token } = cut;
        const raw = getSource(token);
        siblings = FORMATTING.has(token.type) ? getChildren(token) : [];
        const isCode = token.type === "codespan";
        const { length } = isCode ? token.text : siblings.map(getSource).join("");
        // The marks before and after the text are equally long, except for those of a link.
        const marks = raw.startsWith("[") ? 1 : (raw.length - length) / 2;
        start = cut.start + (length ? marks : raw.length);
        found.push({
            from: positions[cut.start],
            textFrom: positions[start],
            textTo: positions[start + length],
            to: positions[cut.end],
            isCode
        });
    }
}

/** Whether the preview shows the formatting of a block. It shows the source of an H1. */
function showsFormatting(block: Token) {
    return block.type === "paragraph" || (block.type === "heading" && block.depth > 1);
}

/** The tokens that show other ones. All others are shown as a whole, such as links to notes. */
const FORMATTING = new Set([ "strong", "em", "del", "highlight", "link" ]);
const PLAIN_TEXT = new Set([ "text", "escape", "br", "literalTilde" ]);

function getChildren(token: Token) {
    return "tokens" in token ? token.tokens ?? [] : [];
}

interface Paragraph {
    /** The position in the source of each character of the text, and of its end. */
    positions: number[];
    end: number;
    /** The tokens of the text. Fenced code has none. */
    tokens: Token[];
    getSource: (token: Token) => string;
}

/** Parses the paragraph around `position`, without the marks of quotes and list items. */
function parseParagraph(source: string, position: number): Paragraph {
    const lines = readParagraph(source, position);
    const text = lines.map(({ content }) => content).join("\n");
    const { tokens, formulaSources } = findFence(getLinesAbove(source, position))
        ? { tokens: [] }
        : runMarkdownPass(text, "", { sanitize: (html) => html });
    return {
        positions: lines.flatMap(({ content, end }) => Array.from(
            { length: content.length + 1 }, (_, index) => end - content.length + index)),
        end: lines[lines.length - 1].end,
        tokens: tokens.filter(({ type }) => type !== "footnotes"),
        getSource: ({ raw }) => raw.replace(FORMULA, (key) => formulaSources?.get(key) ?? key)
    };
}

/** What stands in a token for a formula, which the renderer reads before all else. */
const FORMULA = /<!--FORMULA_\w+-->/g;

interface Line {
    /** The marks of quotes and list items, and the indentation. */
    marks: string;
    content: string;
    start: number;
    end: number;
}

/** Returns the lines of the paragraph that the line at `position` is in. */
function readParagraph(source: string, position: number) {
    const lines = [ readLine(source, position) ];
    while (lines[0].start) {
        const above = readLine(source, lines[0].start - 1);
        if (!isJoined(above, lines[0])) break;
        lines.unshift(above);
    }
    for (;;) {
        const last = lines[lines.length - 1];
        const below = last.end < source.length ? readLine(source, last.end + 1) : null;
        if (!below || !isJoined(last, below)) return lines;
        lines.push(below);
    }
}

function readLine(source: string, position: number): Line {
    const start = source.lastIndexOf("\n", position - 1) + 1;
    const lineEnd = source.indexOf("\n", position);
    const end = lineEnd < 0 ? source.length : lineEnd;
    const line = source.slice(start, end);
    const marks = line.replace(LINE_WITH_MARKS, "$1");
    return { marks, content: line.slice(marks.length), start, end };
}

/** Whether two lines that follow each other are in one paragraph. */
function isJoined(above: Line, below: Line) {
    return !/[^\s>]/.test(below.marks)
        && [ above, below ].every(({ content }) => content && !SEPARATE_LINE.test(content));
}

/** A line that is no part of a paragraph: a heading, a line of a table, or one around code. */
const SEPARATE_LINE = /^(?:#{1,6}(?:\s|$)|`{3}|~{3})|\|/;

/** A line, with its indentation and the marks of quotes and list items in the first group. */
const LINE_WITH_MARKS = /^((?:[ \t]*(?:>|(?:[*+-]|\d+[.)])(?=[ \t])))*[ \t]*).*/;

/** The lines of `source` above the one that `position` is in. */
function getLinesAbove(source: string, position: number) {
    return source.slice(0, position).split("\n").slice(0, -1);
}

/**
 * Returns what the text below `lines` needs if they end in code or in a table: the line that opens
 * the code, or the header of the table, without its text, and the delimiters below it.
 */
function findHead(lines: string[]) {
    const fence = findFence(lines);
    if (fence) return [ fence ];

    for (let i = lines.length - 1; i > 0 && lines[i].includes("|"); i--) {
        const isDelimiters = /^[\s>|:-]+$/.test(lines[i]) && lines[i].includes("-");
        if (isDelimiters && lines[i - 1].includes("|")) {
            return [ lines[i].replace(/[-:]/g, " "), lines[i] ];
        }
    }
    return null;
}

/** A line that opens or closes fenced code, after the marks of quotes and list items. */
const FENCE = /^(?:[ \t>]|(?:[*+-]|\d+[.)])[ \t])*(`{3,}(?!.*`)|~{3,})(.*)$/;

/** Returns the one of `lines` that opens fenced code which the others do not close, or `null`. */
function findFence(lines: string[]) {
    let openLine: string | null = null;
    let openMark = "";
    for (const line of lines) {
        const [ , mark, info ] = FENCE.exec(line) ?? [];
        if (!mark) continue;

        if (!openLine) {
            openLine = line;
            openMark = mark;
        } else if (mark.startsWith(openMark) && !info.trim()) {
            openLine = null;
        }
    }
    return openLine;
}

/** What is before the code or the table with `head` in each of its lines, such as spaces. */
function getMargin(head: string[]) {
    const line = head[head.length - 1];
    return line.slice(0, line.search(/[`~|:]|--/)).replace(/[^\s>]/g, " ");
}

/**
 * Removes the indentation of the block that `source` starts in, such as a nested list, and of the
 * blocks around it. Without these blocks, indented text reads as code.
 */
function removeIndentation(source: string) {
    let width = Infinity;
    return source.split("\n").map((line) => {
        const lineWidth = line.search(/\S/);
        if (lineWidth === -1 || lineWidth >= width) return line.slice(width);

        // A nested block ends above this line. Right below its text, a number starts no list.
        width = lineWidth;
        return `\n${line.slice(width)}`;
    }).join("\n");
}
