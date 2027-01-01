import { EXTENDED_CODE_BLOCK_CLASS } from "@triliumnext/commons/src/lib/content_embeds.js";
import {
    addStatistics, countSelectedText, type TextStatistics
} from "@triliumnext/commons/src/lib/text_statistics.js";

import { getCopiedCode } from "../../../services/clipboard_image_embed";
import { countRenderedText, hasSelection, NO_TEXT } from "../../../services/text_counter";
import { getEmbedCodeEditor } from "./content_embed_tools";
import { getBoxSource } from "./embed_boxes";

/** Counts the text that is selected in `content`, a text note as the app renders it. */
export function countRenderedSelection(content: Element | null | undefined): TextStatistics {
    const selection = document.getSelection();
    if (!content || !selection) return NO_TEXT;

    const embedStatistics = countEmbedSelection(content, selection);
    if (embedStatistics) return embedStatistics;
    if (selection.isCollapsed) return NO_TEXT;

    // Firefox can select several parts of a page, such as cells of a table.
    const ranges = Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i));
    return addStatistics(ranges.map((range) => countRenderedText(content, range, getSelectedCode)));
}

/**
 * Counts the text that is selected in `root`, the editable root of a text editor. `countText`
 * counts what the editor has selected outside the content of an embed.
 */
export function countEditorSelection(
    root: Element | undefined, countText: () => TextStatistics
): TextStatistics {
    const selection = document.getSelection();
    if (!root || !selection || !hasSelection(root)) return NO_TEXT;

    return countEmbedSelection(root, selection) ?? countText();
}

/**
 * Counts a selection in the content of an embed of `container`. As in the count of the whole note,
 * code blocks count and other embeds do not. Returns `null` for a selection elsewhere.
 */
function countEmbedSelection(
    container: Element, { anchorNode, focusNode }: Selection
): TextStatistics | null {
    const anchor = anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement;
    const embedContent = anchor?.closest(EMBED_CONTENT_SELECTOR);
    if (!embedContent || !container.contains(embedContent) || !embedContent.contains(focusNode)) {
        return null;
    }

    const embed = embedContent.parentElement;
    const outerContent = embed?.closest(EMBED_CONTENT_SELECTOR);
    const isInOuterEmbed = !!outerContent && container.contains(outerContent);
    const code = embed?.matches(`.${EXTENDED_CODE_BLOCK_CLASS}`) && !isInOuterEmbed
        ? getEmbedCodeEditor(embed)
        : null;
    return code ? countSelectedText(code.getSelectedText()) : NO_TEXT;
}

/** The code of `codeBlock` in the selection, which can end in it once its editor has loaded. */
function getSelectedCode(codeBlock: Element) {
    const editor = codeBlock.querySelector(".cm-editor");
    return (editor && getCopiedCode(editor)?.text) ?? getBoxSource(codeBlock);
}

/** The element around the content of an embed, beside its caption. */
const EMBED_CONTENT_SELECTOR = ".include-note-wrapper";
