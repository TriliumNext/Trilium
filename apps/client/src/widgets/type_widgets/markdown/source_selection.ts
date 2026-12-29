import {
    addStatistics, countText, type TextStatistics
} from "@triliumnext/commons/src/lib/text_statistics";

import type { GetLinkText } from "../../../services/link_texts";
import { countHtml, NO_TEXT } from "../../../services/text_counter";

/** Counts the text from `from` to `to` of `source`, Markdown, as `renderPreview` shows it. */
export function countSourceSelection(
    source: string, { from, to }: { from: number; to: number },
    renderPreview: (source: string) => string, getLinkText: GetLinkText
): TextStatistics {
    if (from === to) return NO_TEXT;

    // The preview shows the spaces between words. Markdown drops them at the ends of a text.
    const isDropped = (position: number) => /[ \t]/.test(source[position])
        && !findFence(getLinesAbove(source, position));
    const isInLine = (neighbor: string | undefined) => !!neighbor && neighbor !== "\n";
    const hasSpaceAtStart = isInLine(source[from - 1]) && isDropped(from);
    const hasSpaceAtEnd = isInLine(source[to]) && to - from > 1 && isDropped(to - 1);
    const spaces = " ".repeat(Number(hasSpaceAtStart) + Number(hasSpaceAtEnd));
    const html = renderPreview(getSelectedMarkdown(source, from, to));
    return addStatistics([ countHtml(html, getLinkText), countText(spaces) ]);
}

/**
 * Returns the part of `source` from `from` to `to`, after what it needs to read as it does in the
 * whole text: the head of its code or its table, or the marks of its line.
 */
function getSelectedMarkdown(source: string, from: number, to: number) {
    if (!from) return source.slice(0, to);

    // A selection from the end of a line starts in the next line that has text.
    const selected = source.slice(from, to).replace(/^\n+/, "");
    const start = to - selected.length;
    const lineStart = source.slice(source.lastIndexOf("\n", start - 1) + 1, start);
    const head = findHead(getLinesAbove(source, start));
    if (head) {
        const margin = lineStart && getMargin(head);
        return removeIndentation(`${head.join("\n")}\n${margin}${selected}`);
    }
    const marks = lineStart.replace(LINE_WITH_MARKS, "$1");
    return removeIndentation(marks + (lineStart ? selected.trimStart() : selected));
}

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
