import { getLinkMentionText } from "@triliumnext/commons/src/lib/link_embed_markup.js";
import {
    addStatistics, countBlockText, countSelectedText, type TextStatistics
} from "@triliumnext/commons/src/lib/text_statistics.js";
import {
    _WIDGET_TYPE_AROUND_SELECTION_ATTRIBUTE as TYPE_AROUND_ATTRIBUTE, type Editor,
    type GHSViewAttributes, type ModelElement, type ModelItem, type ModelRange
} from "ckeditor5";

import { isExtendedCodeBlock } from "./plugins/content_embed/inline_source.js";

/** Returns the text that a link to a note shows, from its address and the title saved for it. */
type GetLinkText = (href: string, savedTitle: string) => string;

/** The text of a block when it was last counted, and its counts. */
interface CountedBlock {
    text: string;
    statistics: TextStatistics;
}

const countedBlocks = new WeakMap<ModelElement, CountedBlock>();

/**
 * Counts the text of the note in `editor`: the text of its blocks and the code of its code blocks.
 * Formulas, diagrams, embeds, hidden text and the numbers of footnotes and lists do not count. A
 * link to a note counts with the text that `getLinkText` returns for it. Blocks whose text has not
 * changed keep their counts.
 */
export function getTextStatistics(editor: Editor, getLinkText: GetLinkText): TextStatistics {
    const { model } = editor;
    const root = model.document.getRoot() as ModelElement;
    return countRanges(editor, [ model.createRangeIn(root) ], getLinkText, false);
}

/**
 * Counts the text that the user selected in `editor`, by the rules of {@link getTextStatistics}.
 * Of a code block at an end of the selection, only the selected part of the code counts.
 */
export function getSelectionStatistics(editor: Editor, getLinkText: GetLinkText): TextStatistics {
    const { selection } = editor.model.document;
    // The editor itself selects a block at the start of the note until the user selects something.
    // The caret beside a block is a selection of the block with `TYPE_AROUND_ATTRIBUTE`.
    const isByUser = selection.hasOwnRange && !selection.hasAttribute(TYPE_AROUND_ATTRIBUTE);
    return countRanges(editor, isByUser ? selection.getRanges() : [], getLinkText, true);
}

function countRanges(
    editor: Editor, ranges: Iterable<ModelRange>, getLinkText: GetLinkText, isSelection: boolean
): TextStatistics {
    const parts: TextStatistics[] = [];
    for (const range of ranges) {
        for (const flatRange of range.getMinimalFlatRanges()) {
            const { start, end } = flatRange;
            const parent = start.parent as ModelElement;
            const ancestors = parent.getAncestors({ includeSelf: true }) as ModelElement[];
            if (ancestors.some(isHidden)) continue;

            const text = readNodes(flatRange.getItems({ shallow: true }));
            if (text) {
                const isWhole = start.isAtStart && end.isAtEnd;
                parts.push(isWhole ? countBlock(parent, text) : countSelectedText(text));
            }
        }
    }
    return addStatistics(parts);

    /** Returns the text in `nodes`, and adds the counts of the elements among them to `parts`. */
    function readNodes(nodes: Iterable<ModelItem>) {
        let text = "";
        for (const node of nodes) {
            if (isHidden(node)) continue;

            if (node.is("$text") || node.is("$textProxy")) {
                text += node.data;
            } else if (node.is("element", "softBreak")) {
                text += "\n";
            } else if (node.is("element", "reference")) {
                // A file that is still uploading has its name instead of a title.
                const savedTitle = readAttribute(node, "storedTitle")
                    || readAttribute(node, "uploadFileName");
                text += getLinkText(readAttribute(node, "href"), savedTitle);
            } else if (node.is("element", "linkMention")) {
                text += getLinkMentionText({
                    url: readAttribute(node, "url"), title: readAttribute(node, "title")
                });
            } else {
                countElement(node as ModelElement);
            }
        }
        return text;
    }

    /** Adds the counts of the text in `element`, and of each element inside it, to `parts`. */
    function countElement(element: ModelElement) {
        const text = readNodes(element.getChildren());
        if (text) {
            parts.push(countBlock(element, text));
        }
        if (element.name === "contentEmbed" && isExtendedCodeBlock(editor, element)) {
            const code = readAttribute(element, "source");
            const part = isSelection
                ? editor.plugins.get("CodeBlockSelection").getPart(element)
                : undefined;
            parts.push(part
                ? countSelectedText(code.slice(part.from, part.to))
                : countBlock(element, code));
        }
    }
}

/** Whether the HTML that `node` comes from hides it, which General HTML Support keeps. */
function isHidden(node: ModelItem) {
    for (const [ name, value ] of node.getAttributes()) {
        if (name.startsWith("html")) {
            const { attributes, styles } = value as GHSViewAttributes;
            if (styles?.display === "none" || attributes?.hidden !== undefined) {
                return true;
            }
        }
    }
    return false;
}

function readAttribute(element: ModelElement, name: string) {
    return String(element.getAttribute(name) ?? "");
}

function countBlock(block: ModelElement, text: string): TextStatistics {
    let counted = countedBlocks.get(block);
    if (counted?.text !== text) {
        counted = { text, statistics: countBlockText(text) };
        countedBlocks.set(block, counted);
    }
    return counted.statistics;
}
