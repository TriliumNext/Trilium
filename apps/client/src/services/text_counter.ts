import {
    CONTENT_EMBED_KIND_ATTRIBUTE, EXTENDED_CODE_BLOCK_CLASS
} from "@triliumnext/commons/src/lib/content_embeds.js";
import {
    getLinkMentionText, readLinkPreviewData
} from "@triliumnext/commons/src/lib/link_embed_markup.js";
import {
    addStatistics, countBlockText, countSelectedText, type TextStatistics
} from "@triliumnext/commons/src/lib/text_statistics.js";

import { type GetLinkText, LinkTexts } from "./link_texts";
import { SOURCE_EMBED_TYPES } from "./source_embeds";

/** The shortest time from one count to the next while the text changes, in milliseconds. */
export const COUNT_INTERVAL = 200;

/** How many times the duration of a count has to pass before the next one. */
const DURATIONS_BETWEEN_COUNTS = 10;

/** The counts of an empty text, or of nothing selected. */
export const NO_TEXT: TextStatistics = { words: 0, characters: 0, charactersWithoutSpaces: 0 };

/** The counters of the note that a type widget shows: of all its text, and of the selected text. */
export interface TextCounters {
    text: TextCounter;
    selection: TextCounter;
}

type Listener = (statistics: TextStatistics) => void;

/**
 * Counts the text that a type widget shows, for as long as someone watches. The widget calls
 * `refresh()` after each change of the text.
 */
export class TextCounter {
    private readonly listeners = new Set<Listener>();
    private readonly links: LinkTexts;
    private timer: number | undefined;
    private lastDuration = 0;

    /**
     * @param count returns the counts, or `null` until the widget has the text of its note
     * @param hostNoteId the note that the text is in, if the links to its own blocks show only the
     * text of these
     */
    constructor(
        private readonly count: (getLinkText: GetLinkText) => TextStatistics | null,
        hostNoteId?: string
    ) {
        this.links = new LinkTexts(() => this.refresh(), hostNoteId);
    }

    /** Calls `listener` with the counts, soon and after changes. Returns a function to stop. */
    watch(listener: Listener): () => void {
        if (!this.listeners.size) {
            this.links.retry();
        }
        this.listeners.add(listener);
        this.schedule(0);
        return () => {
            this.listeners.delete(listener);
            if (!this.listeners.size) {
                window.clearTimeout(this.timer);
                this.timer = undefined;
                this.links.clear();
            }
        };
    }

    /** Counts again within `COUNT_INTERVAL`, or later if the last count took long. */
    refresh() {
        this.schedule(Math.max(COUNT_INTERVAL, this.lastDuration * DURATIONS_BETWEEN_COUNTS));
    }

    /** Counts again if the text has links, for a change of the notes and files they lead to. */
    refreshLinks() {
        if (this.links.hasLinks) {
            this.refresh();
        }
    }

    /** Counts after `delay`, or with the count that is scheduled already, if someone watches. */
    private schedule(delay: number) {
        if (!this.listeners.size) return;

        this.timer ??= window.setTimeout(() => {
            this.timer = undefined;
            this.links.clear();
            const start = performance.now();
            const statistics = this.count((...args) => this.links.getText(...args));
            this.lastDuration = performance.now() - start;
            if (!statistics) return;

            for (const listener of this.listeners) {
                listener(statistics);
            }
            this.links.load();
        }, delay);
    }
}

/**
 * Whether the selection of the page is in `element`, such as an editor. Without it, an editor keeps
 * a selection that the page does not show.
 */
export function hasSelection(element: Element | null | undefined) {
    return !!element?.contains(document.getSelection()?.anchorNode ?? null);
}

/** What the app adds to a text: the links back from footnotes, and a heading for screen readers. */
const ADDED_TO_TEXT = [
    ".footnote-back-link", "[data-footnote-backref]", "[data-footnotes] > .sr-only"
].join();

/** What stands in a text and is not text. */
const NOT_TEXT = [
    // Images, icons, diagrams, formulas and embeds.
    "img", ".tn-icon", "svg", ".math-tex", "math", `[${CONTENT_EMBED_KIND_ATTRIBUTE}]`,
    ...SOURCE_EMBED_TYPES.map(({ language }) => `code.language-${language}`),
    // The numbers of footnotes.
    ".footnote-reference", "[data-footnote-ref]",
    // Elements with a text for browsers that cannot display them.
    "audio", "canvas", "meter", "progress", "rp", "video",
    // What the app shows in place of embeds, links as cards and diagrams.
    ".include-note-wrapper", ".link-embed", ".rendered-mermaid-diagram"
].join();

/** The elements that end the line, as browsers display them. All others can be inside a word. */
const BLOCK_TAGS = new Set([
    "ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "BR", "CAPTION", "CENTER", "DD", "DETAILS", "DIR",
    "DIV", "DL", "DT", "FIELDSET", "FIGCAPTION", "FIGURE", "FOOTER", "H1", "H2", "H3", "H4", "H5",
    "H6", "HEADER", "HGROUP", "HR", "LEGEND", "LI", "MAIN", "MENU", "NAV", "OL", "OPTGROUP",
    "OPTION", "P", "PRE", "SEARCH", "SECTION", "SUMMARY", "TABLE", "TBODY", "TD", "TFOOT", "TH",
    "THEAD", "TR", "UL"
]);

/** The values of `white-space` with which the text editor saves all spaces as they are. */
const SPACES_KEPT = /^(pre|pre-wrap|break-spaces)$/;

/**
 * Counts the text of `html`, the content of a note, by the rules that `getTextStatistics()` of the
 * text editor has. Links to notes count with the text that `getLinkText` returns. Of the layout
 * that a `style` attribute sets, only `display: none` and `white-space` matter.
 */
export function countHtml(html: string, getLinkText: GetLinkText): TextStatistics {
    const { body } = new DOMParser().parseFromString(html, "text/html");
    return countContent(body, true, { getLinkText });
}

/**
 * Counts the part of `content`, a note as the app renders it, that is in `range`, by the rules of
 * {@link countHtml}. Links count with the text that they show. `getCode` returns the code of a code
 * block, which the app shows in an editor.
 */
export function countRenderedText(
    content: Element, range: Range, getCode: (codeBlock: Element) => string
): TextStatistics {
    return countContent(content, range, { getCode });
}

/** What is selected of an element: all of it, nothing, or what is in a range. */
type Selected = boolean | Range;

interface ContentReaders {
    /** Returns the text of a link to a note. Without it, the link has its text already. */
    getLinkText?: GetLinkText;
    getCode?: (codeBlock: Element) => string;
}

function countContent(
    root: Element, selection: Selected, { getLinkText, getCode }: ContentReaders
): TextStatistics {
    const added = new Set(root.querySelectorAll(ADDED_TO_TEXT));
    const notText = new Set(root.querySelectorAll(NOT_TEXT));
    const parts: TextStatistics[] = [];
    /** The selected text of the line. */
    let line = "";
    // Kept apart from `line`, as reading the end of `line` would copy it for each text.
    let isAfterSpace = true;
    /** Whether the last text of the line is selected. */
    let isSelectedAtEnd = true;
    /** Whether the line has text that is not selected. */
    let isLineCut = false;
    readBlock(root, false, getSelectedPart(root, selection));
    return addStatistics(parts);

    function readBlock(block: Element, isPreformatted: boolean, selected: Selected) {
        readChildren(block, isPreformatted, selected);
        endLine();
    }

    function readChildren(parent: Element, isPreformatted: boolean, selected: Selected) {
        for (const node of parent.childNodes) {
            if (node.nodeType === Node.TEXT_NODE) {
                readText(node as Text, isPreformatted, selected);
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                readElement(node as Element, isPreformatted, getSelectedPart(node, selected));
            }
        }
    }

    function readElement(element: Element, isParentPreformatted: boolean, selected: Selected) {
        const style = element.hasAttribute("style") ? (element as HTMLElement).style : undefined;
        if (style?.display === "none" || element.hasAttribute("hidden") || added.has(element)) {
            return;
        }

        const isPreformatted = style?.whiteSpace && style.whiteSpace !== "inherit"
            ? SPACES_KEPT.test(style.whiteSpace)
            : isParentPreformatted || element.tagName === "PRE";
        const isText = !notText.has(element);
        if (BLOCK_TAGS.has(element.tagName)) {
            endLine();
            if (isText && selected) {
                readBlock(element, isPreformatted, selected);
            }
            if (getCode && selected === true && element.matches(`.${EXTENDED_CODE_BLOCK_CLASS}`)) {
                parts.push(countBlockText(getCode(element)));
            }
        } else if (getLinkText && element.matches("a.reference-link")) {
            const href = element.getAttribute("href") ?? "";
            addText(getLinkText(href, element.textContent), isPreformatted, true);
        } else if (selected === true && element.matches(".link-mention")) {
            const preview = readLinkPreviewData((name) => element.getAttribute(name));
            addText(preview ? getLinkMentionText(preview) : "", isPreformatted, true);
        } else if (isText) {
            if (isLinkTarget(element)) {
                addText(" ", isPreformatted, selected === true);
            }
            readChildren(element, isPreformatted, selected);
        } else {
            // The browser displays the spaces on both sides of it.
            isAfterSpace = false;
        }
    }

    function readText(text: Text, isPreformatted: boolean, selected: Selected) {
        const { data } = text;
        const [ from, to ] = getSelectedOffsets(text, selected);
        addText(data.slice(0, from), isPreformatted, false);
        addText(data.slice(from, to), isPreformatted, true);
        addText(data.slice(to), isPreformatted, false);
    }

    function addText(data: string, isPreformatted: boolean, isSelected: boolean) {
        const text = isPreformatted ? data : collapseSpaces(data, isAfterSpace);
        if (!text) return;

        if (isSelected) {
            line += text;
        } else {
            isLineCut = true;
        }
        isSelectedAtEnd = isSelected;
        // A kept space does not take the next one with it, but a kept line break does.
        isAfterSpace = text.endsWith(isPreformatted ? "\n" : " ");
    }

    function endLine() {
        const text = isAfterSpace && isSelectedAtEnd ? line.slice(0, -1) : line;
        if (text) {
            parts.push(isLineCut ? countSelectedText(text) : countBlockText(text));
        }
        line = "";
        isAfterSpace = true;
        isLineCut = false;
    }
}

/** What is selected of `node`, given what is selected of its parent. */
function getSelectedPart(node: Node, selected: Selected): Selected {
    if (typeof selected === "boolean") return selected;

    const { startContainer, endContainer } = selected;
    return node.contains(startContainer) || node.contains(endContainer)
        ? selected
        : selected.intersectsNode(node);
}

/** Where the selected part of `text` starts and ends, given what is selected of its parent. */
function getSelectedOffsets(text: Text, selected: Selected): [ from: number, to: number ] {
    const part = getSelectedPart(text, selected);
    if (typeof part === "boolean") return part ? [ 0, text.length ] : [ 0, 0 ];

    const { startContainer, startOffset, endContainer, endOffset } = part;
    return [
        text === startContainer ? startOffset : 0,
        text === endContainer ? endOffset : text.length
    ];
}

/**
 * Whether `element` shows a place in a note, such as a heading, after the title of the note in a
 * rendered link. It has a margin in place of a space, except for the column of a board.
 */
function isLinkTarget(element: Element) {
    return element.tagName === "SMALL" && !!element.closest("a.reference-link")
        && !element.textContent.startsWith(" ");
}

/** `text` with the spaces that the browser shows in it. */
function collapseSpaces(text: string, isAfterSpace: boolean) {
    const collapsed = text.replace(/[ \t\r\n\f]+/g, " ");
    return isAfterSpace ? collapsed.replace(/^ /, "") : collapsed;
}
