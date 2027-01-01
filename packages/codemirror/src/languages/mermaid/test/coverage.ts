import { classHighlighter, highlightTree } from "@lezer/highlight";
import type { Parser } from "@lezer/common";

/**
 * The least share of a diagram's characters that its parser has to color. A parser of another
 * type colors less than a tenth, and the lowest of a right one is 54%, for a quadrant chart.
 */
export const MIN_COVERAGE = 0.4;

/** The share of the characters of `code`, spaces left out, that `parser` colors. */
export function getHighlightCoverage(parser: Parser, code: string) {
    const isColored = new Array<boolean>(code.length).fill(false);
    highlightTree(parser.parse(code), classHighlighter, (from, to) => {
        isColored.fill(true, from, to);
    });
    const textOffsets = [ ...code.matchAll(/\S/g) ].map(({ index }) => index);
    return textOffsets.filter((offset) => isColored[offset]).length / textOffsets.length;
}
