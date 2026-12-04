/**
 * Estimates where each paragraph of a note's body starts on the page, so that a text box can be
 * placed next to the paragraph beside it. The body's layout is not saved, only the text and its
 * styles, so this follows Samsung Notes' line metrics without measuring glyphs:
 *
 * - Text is scaled by the page width over 360.
 * - A line is as tall as its largest text times the paragraph's line spacing, or 1.35 without
 *   one; a spacing in pixels is added to the size instead.
 * - The spacing before and after a paragraph is scaled like the text.
 * - A paragraph wraps at an average character width of half its font size, between the body's
 *   margins.
 */

import { ParagraphType, payloadF32, payloadU32, type RichText, SpanType } from "./format.js";

/** The text size Samsung Notes uses when a span sets none. */
const DEFAULT_FONT_SIZE = 17;
const DEFAULT_LINE_SPACING = 1.35;
/** The page width that holds 360 units of text. */
const REFERENCE_WIDTH = 360;
/** The space on each side of the body when the note does not store it, in text units. */
const DEFAULT_SIDE_MARGIN = 16;
/** The average width of a character, relative to the font size. */
const CHARACTER_WIDTH = 0.5;

const LineSpacingKind = { pixels: 0, percent: 1 } as const;

/** Returns the top of each paragraph of `body`, in page units from the top of the body. */
export function estimateParagraphTops(body: RichText, pageWidth: number): number[] {
    const scale = pageWidth / REFERENCE_WIDTH;
    const margins = (body.margins?.left ?? DEFAULT_SIDE_MARGIN) + (body.margins?.right ?? DEFAULT_SIDE_MARGIN);
    const contentWidth = Math.max(pageWidth - margins * scale, 1);
    const lines = body.text.split("\n");
    const sizes = resolveFontSizes(body);
    const metrics = lines.map(() => ({ lineSpacing: { kind: -1, value: 0 }, before: 0, after: 0 }));

    for (const record of body.paragraphs) {
        const end = Math.min(record.end, metrics.length);
        for (let index = record.start; index < end; index++) {
            const paragraph = metrics[index];
            switch (record.type) {
                case ParagraphType.lineSpacing:
                    paragraph.lineSpacing = {
                        kind: payloadU32(record.payload, 0) ?? -1,
                        value: payloadF32(record.payload, 4) ?? 0
                    };
                    break;
                case ParagraphType.spacingBefore:
                    paragraph.before = payloadF32(record.payload, 0) ?? 0;
                    break;
                case ParagraphType.spacingAfter:
                    paragraph.after = payloadF32(record.payload, 0) ?? 0;
                    break;
            }
        }
    }

    const tops: number[] = [];
    let top = 0;
    let offset = 0;
    for (const [index, line] of lines.entries()) {
        tops.push(top);
        // The paragraph's `\n` counts, so that an empty paragraph takes the size typed into it.
        let fontSize = 0;
        for (let position = offset; position <= offset + line.length; position++) {
            fontSize = Math.max(fontSize, sizes[position] ?? 0);
        }
        const { lineSpacing, before, after } = metrics[index];
        const lineHeight = lineSpacing.kind === LineSpacingKind.percent && lineSpacing.value > 0
            ? fontSize * lineSpacing.value
            : lineSpacing.kind === LineSpacingKind.pixels && lineSpacing.value > 0
                ? fontSize + lineSpacing.value
                : fontSize * DEFAULT_LINE_SPACING;
        const wrappedLines = Math.max(1, Math.ceil(line.length * fontSize * CHARACTER_WIDTH * scale / contentWidth));
        top += (before + lineHeight * wrappedLines + after) * scale;
        offset += line.length + 1;
    }
    return tops;
}

/** The font size of every UTF-16 unit of the text, and of the position after it. */
function resolveFontSizes(body: RichText): number[] {
    const sizes = new Array<number>(body.text.length + 1).fill(DEFAULT_FONT_SIZE);
    for (const span of body.spans) {
        const size = span.type === SpanType.fontSize ? payloadF32(span.payload, 0) : undefined;
        if (size === undefined || !Number.isFinite(size) || size <= 0) {
            continue;
        }
        const end = Math.min(span.end, sizes.length);
        for (let index = span.start; index < end; index++) {
            sizes[index] = size;
        }
    }
    return sizes;
}
