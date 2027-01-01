import {
    BLOCK_ID_ATTRIBUTE, CAPTIONED_CONTENT_EMBED_CLASS, formatBlockMarker,
    getMarkdownNameFromCKEditorLanguage, isValidBlockId, MIME_TYPE_AUTO, MULTICOLUMN_COLUMN_CLASS,
    MULTICOLUMN_LAYOUT_CLASS, safeLinkPreviewHref
} from "@triliumnext/commons";
import {
    ADMONITION_TYPE_MAPPINGS, BARE_ASIDE_BACKGROUND, BARE_ASIDE_POSITION
} from "@triliumnext/commons/src/lib/markdown_renderer.js";
import { HIGHLIGHT_BACKGROUND } from "@triliumnext/commons/src/lib/marked_extensions.js";
import { gfm, serializeStructuralHtml, type TableBlockId } from "@triliumnext/turndown-plugin-gfm";
import { HTMLElement as ParsedElement, parse as parseHtml } from "node-html-parser";
import Turnish, { type Rule, wrapInlineContent } from "turnish";

import { getTaskStates } from "../task_states.js";
import { escapeHtml } from "../utils/index.js";

/** One converter per headerless-table mode, built lazily and reused across invocations. */
const instances = new Map<HeaderlessTableMode, Turnish>();

/** Task markers for the current `toMarkdown` invocation, consulted by the list and list-item filters. */
let currentTaskMarkers = new Map<string, string>();

/** Whether the current `toMarkdown` invocation writes block markers, read by the table rule. */
let isWritingBlockMarkers = false;

/**
 * How a table without a heading row renders: kept as raw HTML so notes round-trip ("keepHtml",
 * the default), or under a synthesized blank header ("emptyHeader") for output that never
 * reimports, such as the clipboard.
 */
export type HeaderlessTableMode = "keepHtml" | "emptyHeader";

export interface ToMarkdownOptions {
    headerlessTables?: HeaderlessTableMode;
    /**
     * Whether the block ids of the note are written as block markers, so that the Markdown keeps
     * them ("markers"), or left out ("drop", the default), as on the clipboard.
     */
    blockIds?: "markers" | "drop";
}

export { ADMONITION_TYPE_MAPPINGS };

export const DEFAULT_ADMONITION_TYPE = ADMONITION_TYPE_MAPPINGS.note;

const fencedCodeBlockFilter: Rule = {
    filter (node, options) {
        return options.codeBlockStyle === "fenced" && node.nodeName === "PRE" && node.firstChild !== null && node.firstChild.nodeName === "CODE";
    },

    replacement (content, node, options) {
        /* v8 ignore next 3 -- unreachable: the filter above only matches when firstChild is a <code>
           element, so getAttribute is always there; the guard is here to narrow the `Node` type. */
        if (!node.firstChild || !("getAttribute" in node.firstChild) || typeof node.firstChild.getAttribute !== "function") {
            return content;
        }

        const className = node.firstChild.getAttribute("class") || "";
        const language = rewriteLanguageTag((className.match(/language-(\S+)/) || [null, ""])[1]);

        // A fence closes on a line starting with at least as many fence characters, so the fence
        // has to be longer than any such run in the code, as Turndown's own rule does.
        const code = String(node.firstChild.textContent);
        const fenceChar = String(options.fence).charAt(0);
        let fenceSize = 3;
        for (const [ run ] of code.matchAll(new RegExp(`^ {0,3}(?:\\${fenceChar}){3,}`, "gm"))) {
            fenceSize = Math.max(fenceSize, run.trimStart().length + 1);
        }
        const fence = fenceChar.repeat(fenceSize);

        return `\n\n${fence}${language}\n${code}\n${fence}\n\n`;
    }
};

/**
 * Text that Turnish leaves unescaped but a Markdown reader still parses: an entity reference
 * (`&copy;` would be imported back as "©"), an ordered list marker closed by a parenthesis
 * (`1) first` would be imported back as a list; Turnish only escapes the `1. ` form) and the
 * opening `$` of a span the importer reads as a formula (`$x$` or `$$x$$` would be imported back
 * as math). The formula patterns mirror the importer's; prices such as `$15 and $6` are left alone.
 * A run of two or more tildes is also escaped, one by one, since `~~x~~` would be imported back
 * as strikethrough; a lone `~` is left alone. A tilde Turnish already escaped stays as it is.
 */
const EXTRA_TEXT_ESCAPES: [ RegExp, string ][] = [
    [ /&(?=#\d+;|#x[\da-f]+;|[a-z][a-z\d]*;)/gi, "\\&" ],
    [ /^(\d+)\) /g, "$1\\) " ],
    [ /(?<![\\$])\$(?=\$(?!\$)(?:(?!\n{2,})[^$])+?\$\$(?!\$))/g, "\\$$" ],
    [ /(?<![\\$])\$(?![\s$])(?=[^$\n]*?[^\s$]\$(?![$\d]))/g, "\\$$" ],
    [ /(?<!\\)~(?=~)|(?<=~)~/g, "\\~" ]
];

function toMarkdown(content: string, options: ToMarkdownOptions = {}) {
    currentTaskMarkers = new Map(getTaskStates().map((state) => [state.name, state.markdownSymbol]));
    isWritingBlockMarkers = options.blockIds === "markers";

    const headerlessTables = options.headerlessTables ?? "keepHtml";
    let instance = instances.get(headerlessTables);
    if (instance === undefined) {
        instance = new Turnish({
            headingStyle: "atx",
            bulletListMarker: "*",
            emDelimiter: "_",
            codeBlockStyle: "fenced",
            headerlessTables,
            tableBlockId: getTableBlockId,
            keepReplacement: (_content, node) => toInlineHtml(node as Element),
            blankReplacement(_content, node) {
                if (isContentEmbed(node)) {
                    return toInlineHtml(node);
                }

                // Only reached by a link preview without a data-url (the fallback anchor injected
                // by `injectLinkPreviewFallbacks` makes every other one non-blank).
                if (isLinkPreview(node)) {
                    return linkPreviewReplacement(node);
                }

                // A tab without text still keeps its `=== ""` line, or the import loses the tab.
                const blankTabs = blankTabsReplacement(node);
                if (blankTabs !== null) {
                    return blankTabs;
                }

                if (isMulticolumnLayout(node) || isMulticolumnColumn(node)) {
                    return blankMulticolumnReplacement(node);
                }
                if (isAside(node)) {
                    return asideReplacement(node, "");
                }
                // Original implementation as per https://github.com/mixmark-io/turndown/blob/master/src/turndown.js.
                return ("isBlock" in node && node.isBlock) ? '\n\n' : '';
            },
        });
        // Filter is heavily based on: https://github.com/mixmark-io/turndown/issues/274#issuecomment-458730974
        instance.addRule("fencedCodeBlock", fencedCodeBlockFilter);
        instance.addRule("img", buildImageFilter());
        instance.addRule("admonition", buildAdmonitionFilter());
        instance.addRule("details", buildDetailsFilter());
        instance.addRule("tabTitle", buildTabTitleFilter());
        instance.addRule("tabPanel", buildTabPanelFilter());
        instance.addRule("multicolumn", buildMulticolumnFilter());
        instance.addRule("aside", buildAsideFilter());
        instance.addRule("inlineLink", buildInlineLinkFilter());
        instance.addRule("bookmark", buildBookmarkFilter());
        instance.addRule("figure", buildFigureFilter());
        instance.addRule("linkPreview", buildLinkPreviewFilter());
        instance.addRule("inlineIcon", buildInlineIconFilter());
        // Before "math": rules are consulted in reverse registration order, so a highlighted
        // formula stays a formula instead of being flattened into `==\(x\)==`.
        instance.addRule("highlight", buildHighlightFilter());
        instance.addRule("math", buildMathFilter());
        instance.addRule("todoList", buildTodoListFilter());
        instance.addRule("li", buildListItemFilter());
        instance.addRule("blockMarker", buildBlockMarkerFilter());
        instance.addRule("intrawordEmphasis", intrawordEmphasisFilter);
        instance.addRule("heading", headingFilter);
        instance.use(gfm);
        instance.keep([ "kbd", "sup", "sub" ]);
        // `escape()` gets only the text, so `process()` records whether that text is in a link.
        let isInLink = false;
        const processNode = instance.process.bind(instance);
        instance.process = (node: Node) => {
            const wasInLink = isInLink;
            isInLink ||= node.nodeName === "A" && (node as Element).hasAttribute("href");
            try {
                return processNode(node);
            } finally {
                isInLink = wasInLink;
            }
        };
        const escapeText = instance.escape.bind(instance);
        instance.escape = (text: string) => unescapeBareUrls(EXTRA_TEXT_ESCAPES.reduce(
            (escaped, [ pattern, replacement ]) => escaped.replace(pattern, replacement), escapeText(text)), isInLink);
        instances.set(headerlessTables, instance);
    }

    const html = isWritingBlockMarkers ? injectBlockMarkers(content) : content;
    return instance.render(injectIconFallbacks(injectLinkPreviewFallbacks(mergeAdjacentMarks(html))));
}

/** The inline elements written with a Markdown delimiter, keyed by the delimiter they share. */
const MARK_KINDS: Record<string, string> = {
    EM: "em", I: "em",
    STRONG: "strong", B: "strong",
    S: "del", DEL: "del", STRIKE: "del",
    CODE: "code"
};
const ADJACENT_MARKS = /<\/(?:em|i|strong|b|s|del|strike|code)\s*><(?:em|i|strong|b|s|del|strike|code)\s*>/i;

/** Merge adjacent same-kind inline marks so their delimiters don't collide in Markdown output. */
function mergeAdjacentMarks(content: string): string {
    if (!ADJACENT_MARKS.test(content)) {
        return content;
    }

    const root = parseHtml(content);
    const selector = Object.keys(MARK_KINDS).join(", ").toLowerCase();
    for (const element of root.querySelectorAll(selector)) {
        if (!element.parentNode || Object.keys(element.attributes).length) {
            continue;
        }

        let next = element.nextSibling;
        while (next instanceof ParsedElement && MARK_KINDS[next.tagName] === MARK_KINDS[element.tagName]
            && !Object.keys(next.attributes).length) {
            for (const child of [ ...next.childNodes ]) {
                element.appendChild(child);
            }
            next.remove();
            next = element.nextSibling;
        }
    }

    return root.toString();
}

/** Escape trailing hashes so Markdown readers keep them as heading text. */
const headingFilter: Rule = {
    filter: [ "h1", "h2", "h3", "h4", "h5", "h6" ],
    replacement (content, node) {
        const level = Number(node.nodeName.charAt(1));
        return `\n\n${"#".repeat(level)} ${content.replace(/(^|[ \t])(#+)[ \t]*$/, "$1\\$2")}\n\n`;
    }
};

/** A bare URL in text, which GFM turns into a link of its own. Schemes match in any case. */
const BARE_URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<]+/gi;

/**
 * GFM keeps backslashes in bare URLs, so the escapes that cannot form emphasis or strikethrough there
 * are removed: an underscore between letters or digits, and a tilde, which the URL link takes first.
 * The text of a link is not linked again, so a tilde there keeps its escape.
 */
function unescapeBareUrls(markdown: string, isInLink: boolean) {
    return markdown.replace(BARE_URL_PATTERN, (url) => {
        const unescaped = url.replace(/(?<=[\p{L}\p{N}])\\_(?=[\p{L}\p{N}])/gu, "_");
        return isInLink ? unescaped : unescaped.replace(/(?<!\\)\\~/g, "~");
    });
}

/**
 * Writes an element as HTML within a line of Markdown. A `$` in it can form a formula with another
 * one in the text around it, so every `$` becomes `&#36;`.
 */
function toInlineHtml(node: { outerHTML: string }): string {
    return node.outerHTML.replaceAll("$", "&#36;");
}

/** Writes emphasis next to a letter, digit or `_` with `*`: `_` can't open or close emphasis inside a word. */
const intrawordEmphasisFilter: Rule = {
    filter: (node) => (node.nodeName === "EM" || node.nodeName === "I") && touchesWordCharacter(node),
    replacement: (content) => wrapInlineContent(content, (text) => `*${text}*`)
};

const WORD_CHARACTER_BEFORE = /[\p{L}\p{N}_]$/u;
const WORD_CHARACTER_AFTER = /^[\p{L}\p{N}_]/u;

function touchesWordCharacter(node: Node) {
    return WORD_CHARACTER_BEFORE.test(getBareText(node.previousSibling))
        || WORD_CHARACTER_AFTER.test(getBareText(node.nextSibling));
}

/** The text of a neighbor, if the export writes it without a delimiter or a tag around it. */
function getBareText(node: Node | null) {
    const isBare = node?.nodeType === 3 || node?.nodeName === "SPAN" || node?.nodeName === "U";
    return isBare ? node?.textContent ?? "" : "";
}

/** The attribute of an element that stands for a block marker while Turnish runs, with the id. */
const MARKER_ATTRIBUTE = "data-trilium-block-marker";

/** Marks the marker of an empty paragraph, which keeps the paragraph's non-breaking space. */
const EMPTY_PARAGRAPH_ATTRIBUTE = "data-trilium-empty-paragraph";

/**
 * Places a block marker where the renderer reads each block id back on the same block, for the
 * blocks that the export writes as Markdown. Tables are left to the table rule, which alone knows
 * whether a table becomes Markdown. A block written as raw HTML keeps the attribute on its tag,
 * and so does everything in a `<details>` or a to-do list kept as HTML.
 */
function injectBlockMarkers(content: string): string {
    if (!content.includes(BLOCK_ID_ATTRIBUTE)) {
        return content;
    }

    // The `<code>` of a code block holds its id, so `<pre>` is parsed as elements.
    const textElements = { script: true, noscript: true, style: true };
    const root = parseHtml(content, { blockTextElements: textElements });
    const blockSelector = `[${BLOCK_ID_ATTRIBUTE}]`;
    const rawTodoBlocks = new Set(root.querySelectorAll("ul.todo-list")
        .filter(keepTodoListAsHtml)
        .flatMap((list) => list.querySelectorAll(blockSelector)));
    for (const element of root.querySelectorAll(blockSelector)) {
        const id = element.getAttribute(BLOCK_ID_ATTRIBUTE);
        if (!isValidBlockId(id) || element.closest("details, table") || rawTodoBlocks.has(element)) {
            continue;
        }

        const markerLine = `<p><a ${MARKER_ATTRIBUTE}="${escapeHtml(id)}"></a></p>`;
        const classes = element.classList;
        switch (element.tagName) {
            case "P": case "H1": case "H2": case "H3": case "H4": case "H5": case "H6":
                placeMarkerInText(element, id);
                break;
            case "CODE":
                if (element.parentNode?.tagName === "PRE" && !isBlank(element.parentNode)) {
                    element.parentNode.insertAdjacentHTML("beforebegin", markerLine);
                }
                break;
            case "PRE": case "BLOCKQUOTE":
                if (!isBlank(element)) {
                    element.insertAdjacentHTML("beforebegin", markerLine);
                }
                break;
            case "HR":
                element.insertAdjacentHTML("beforebegin", markerLine);
                break;
            case "ASIDE":
                if (classes.contains("admonition") && !isBlank(element)) {
                    element.insertAdjacentHTML("beforebegin", markerLine);
                }
                break;
            case "DIV":
                if (classes.contains(TABS_CLASS)) {
                    element.insertAdjacentHTML("beforebegin", markerLine);
                }
                break;
            case "SECTION": {
                const title = classes.contains(TAB_CLASS)
                    ? element.querySelector(`.${TAB_TITLE_CLASS}`)
                    : null;
                if (title) {
                    placeMarkerInText(title, id);
                }
                break;
            }
        }
    }
    return root.toString();
}

/**
 * Puts the marker of `id` at the end of the text of `block`, before the line breaks that end it,
 * which would leave the marker alone on a line, where it marks the next block. A paragraph that
 * starts with a formula takes it in front: a line that starts with a formula is raw HTML to
 * Markdown. An empty paragraph keeps a non-breaking space in front of it, for the same reason.
 */
function placeMarkerInText(block: ParsedElement, id: string) {
    const inner = block.innerHTML;
    const marker = `<a ${MARKER_ATTRIBUTE}="${escapeHtml(id)}"></a>`;
    const hasElements = block.childNodes.some((node) =>
        node.nodeType === ELEMENT_NODE && (node as ParsedElement).tagName !== "BR");
    if (!block.textContent.trim() && !hasElements) {
        block.set_content(marker.replace("></a>", ` ${EMPTY_PARAGRAPH_ATTRIBUTE}></a>`));
    } else if (/^\s*<span class="math-tex"/.test(inner)) {
        block.set_content(marker + inner);
    } else {
        const end = inner.search(/(?:\s|&nbsp;|<br\s*\/?>)*$/);
        block.set_content(inner.slice(0, end) + marker + inner.slice(end));
    }
}

/**
 * Whether Turnish drops `element` as blank: no text and nothing shown without text. A marker line
 * above it would mark the block after it.
 */
function isBlank(element: ParsedElement) {
    return !element.textContent.trim()
        && !element.querySelector("img, hr, iframe, video, audio, input, figure, table");
}

const ELEMENT_NODE = 1;

/** Writes a marker that `injectBlockMarkers()` placed, in the form the renderer reads. */
function buildBlockMarkerFilter(): Rule {
    return {
        filter(node) {
            return node.nodeName === "A" && node.hasAttribute(MARKER_ATTRIBUTE);
        },
        replacement(_content, node) {
            const element = node as HTMLElement;
            const marker = formatBlockMarker(element.getAttribute(MARKER_ATTRIBUTE) as string);
            return element.hasAttribute(EMPTY_PARAGRAPH_ATTRIBUTE) ? `&nbsp;${marker}` : marker;
        }
    };
}

/** The block id of the figure around `table`, which the table rule writes when markers are on. */
function getTableBlockId(table: HTMLTableElement): TableBlockId | null {
    const figure = table.parentElement;
    const id = isWritingBlockMarkers && figure?.nodeName === "FIGURE"
        ? figure.getAttribute(BLOCK_ID_ATTRIBUTE)
        : null;
    if (!isValidBlockId(id)) {
        return null;
    }
    return {
        marker: formatBlockMarker(id),
        figure: `<figure class="table" ${BLOCK_ID_ATTRIBUTE}="${escapeHtml(id)}">`
    };
}

/** The class every icon in the application wears beside its pack's own. */
const ICON_CLASS = "tn-icon";

/**
 * Stands in for an icon's own content while Turndown runs. Turndown drops an element holding
 * nothing before it consults a single rule, and collapses the space beside it away with it.
 */
const ICON_PLACEHOLDER = String.fromCodePoint(0xE000);

function injectIconFallbacks(content: string): string {
    if (!content.includes(ICON_CLASS)) {
        return content;
    }

    const root = parseHtml(content);
    const icons = root.querySelectorAll(`span.${ICON_CLASS}`);
    // Returned as it came where the class was only ever mentioned, rather than serialized back out
    // of a parse that had nothing to change.
    if (!icons.length) {
        return content;
    }

    for (const icon of icons) {
        icon.textContent = ICON_PLACEHOLDER;
    }

    return root.toString();
}

function buildInlineIconFilter() {
    const iconFilter: Rule = {
        filter(node) {
            return node.nodeName === "SPAN" && node.classList.contains(ICON_CLASS);
        },
        replacement(_content, node) {
            // Written from the class alone, so an icon leaves in the form it is stored in and the
            // placeholder injected above never reaches the file.
            /* v8 ignore next -- the filter matched an element by its class, so the attribute is there */
            const classNames = "getAttribute" in node ? node.getAttribute("class") ?? "" : "";

            return `<span class="${escapeHtml(classNames)}"></span>`;
        }
    };

    return iconFilter;
}

function rewriteLanguageTag(source: string) {
    if (!source) {
        return source;
    }

    switch (source) {
        case MIME_TYPE_AUTO:
            return "";
        case "application-javascript-env-frontend":
        case "application-javascript-env-backend":
            return "javascript";
        default:
            return getMarkdownNameFromCKEditorLanguage(source) ?? source.split("-").at(-1);
    }
}

// TODO: Remove once upstream delivers a fix for https://github.com/mixmark-io/turndown/issues/467.
function buildImageFilter() {
    const ESCAPE_PATTERNS = {
        before: /([\\*`[\]_]|(?:^[-+>])|(?:^~~~)|(?:^#{1-6}))/g,
        after: /((?:^\d+(?=\.)))/
    };

    const escapePattern = new RegExp(`(?:${ESCAPE_PATTERNS.before.source}|${ESCAPE_PATTERNS.after.source})`, 'g');

    function escapeMarkdown (content: string) {
        return content.replace(escapePattern, (match, before, after) => {
            return before ? `\\${before}` : `${after}\\`;
        });
    }

    function escapeLinkDestination(destination: string) {
        return destination
            .replace(/([()])/g, '\\$1')
            .replace(/ /g, "%20");
    }

    function escapeLinkTitle (title: string) {
        return title.replace(/"/g, '\\"');
    }

    const imageFilter: Rule = {
        filter: "img",
        replacement(content, _node) {
            const node = _node as HTMLElement;

            // Preserve image verbatim if it has a width or height attribute.
            if (node.hasAttribute("width") || node.hasAttribute("height")) {
                return toInlineHtml(node);
            }

            // TODO: Deduplicate with upstream.
            const untypedNode = (node as any);
            const alt = escapeMarkdown(cleanAttribute(untypedNode.getAttribute('alt')));
            const src = escapeLinkDestination(untypedNode.getAttribute('src') || '');
            const title = cleanAttribute(untypedNode.getAttribute('title'));
            const titlePart = title ? ` "${escapeLinkTitle(title)}"` : '';

            return src ? `![${alt}](${src}${titlePart})` : '';
        }
    };
    return imageFilter;
}

function buildAdmonitionFilter() {
    function parseAdmonitionType(_node: Node) {
        /* v8 ignore next 3 -- unreachable: the filter below only matches an <aside> element, so
           getAttribute is always there; the guard is here to narrow the `Node` type. */
        if (!("getAttribute" in _node)) {
            return DEFAULT_ADMONITION_TYPE;
        }

        const node = _node as Element;
        /* v8 ignore next -- the filter requires class="… admonition …", so the attribute is always set. */
        const classList = node.getAttribute("class")?.split(" ") ?? [];

        for (const className of classList) {
            if (className === "admonition") {
                continue;
            }

            const mappedType = ADMONITION_TYPE_MAPPINGS[className];
            if (mappedType) {
                return mappedType;
            }
        }

        return DEFAULT_ADMONITION_TYPE;
    }

    const admonitionFilter: Rule = {
        filter(node, options) {
            return node.nodeName === "ASIDE" && node.classList.contains("admonition");
        },
        replacement(content, node) {
            // Parse the admonition type.
            const admonitionType = parseAdmonitionType(node);

            content = content.replace(/^\n+|\n+$/g, '');
            content = content.replace(/^/gm, '> ');
            content = `> [!${admonitionType}]\n${content}`;

            return `\n\n${content}\n\n`;
        }
    };
    return admonitionFilter;
}

/**
 * Variation of the original ruleset: https://github.com/mixmark-io/turndown/blob/master/src/commonmark-rules.js.
 *
 * Detects if the URL is a Trilium reference link and returns it verbatim if that's the case.
 *
 * @returns
 */
function buildInlineLinkFilter(): Rule {
    return {
        filter (node, options) {
            return (
                options.linkStyle === 'inlined' &&
                node.nodeName === 'A' &&
                !!node.getAttribute('href')
            );
        },

        replacement (content, _node) {
            const node = _node as HTMLElement;

            // Return reference links verbatim.
            if (node.classList.contains("reference-link")) {
                return toInlineHtml(node);
            }

            // Otherwise treat as normal.
            // TODO: Call super() somehow instead of duplicating the implementation.
            let href = node.getAttribute('href');
            // A space ends the destination, so encode it as the image rule does.
            /* v8 ignore next -- the filter requires a non-empty href, so this never falls through. */
            if (href) href = href.replace(/([\\()])/g, '\\$1').replace(/ /g, "%20");
            let title = cleanAttribute(node.getAttribute('title'));
            if (title) title = ` "${title.replace(/"/g, '\\"')}"`;
            return `[${content}](${href}${title})`;
        }
    };
}

/**
 * Keeps a bookmark, an `<a>` with an `id` and no `href`, as HTML: Markdown has no syntax for it,
 * and links to `#<id>` find it only by that `id`.
 */
function buildBookmarkFilter(): Rule {
    return {
        filter(node) {
            return node.nodeName === "A" && node.hasAttribute("id") && !node.hasAttribute("href");
        },
        replacement(content, node) {
            return `<a id="${escapeHtml((node as HTMLElement).id)}"></a>${content}`;
        }
    };
}

function buildFigureFilter(): Rule {
    return {
        filter(node, options) {
            return (node.nodeName === "FIGURE" && node.classList.contains("image"))
                || isContentEmbed(node);
        },
        replacement(content, node) {
            return toInlineHtml(node as HTMLElement);
        }
    };
}

/**
 * Whether `node` is an embed, or the figure that holds an embed with its caption. Embeds saved
 * before captions existed are `<section>`s.
 */
function isContentEmbed(node: Pick<LinkPreviewNodeLike, "nodeName" | "classList">) {
    return ((node.nodeName === "FIGURE" || node.nodeName === "SECTION")
        && node.classList.contains("include-note"))
        || (node.nodeName === "FIGURE" && node.classList.contains(CAPTIONED_CONTENT_EMBED_CLASS));
}

/**
 * Link previews (block `<section class="link-embed">`, inline `<span class="link-mention">`) keep
 * all their metadata in data attributes on an empty element, so without special handling turndown
 * treats them as blank nodes and drops them from the export entirely — URL included.
 *
 * A fallback `<a>` child is injected before turndown parses the content, which solves three
 * problems at once: the export stays meaningful in renderers that don't know the widget (GitHub,
 * Obsidian show a plain link), the inline mention is no longer blank so turndown's whitespace
 * collapsing doesn't eat the space that follows it (an empty inline element is assumed to render
 * as nothing), and the `linkPreview` rule below fires (rules never run on blank nodes).
 *
 * An anchor already present — e.g. in content imported from Markdown that was never re-saved by
 * the editor — is regenerated rather than kept, so a stale title is refreshed instead of
 * accumulated. On reimport the round-trip is lossless: the sanitizer allows `section`/`span` and
 * `data-*`, and the editor upcasts both purely by tag + class, ignoring children.
 */
function injectLinkPreviewFallbacks(content: string): string {
    if (!content.includes("link-embed") && !content.includes("link-mention")) {
        return content;
    }

    const root = parseHtml(content);
    for (const element of root.querySelectorAll("section.link-embed, span.link-mention")) {
        const url = element.getAttribute("data-url");
        if (url) {
            const title = element.getAttribute("data-title") || url;
            // `safeLinkPreviewHref` renders a hostile scheme (`javascript:`, `data:`) inert —
            // stored `data-url` values reach here unsanitized (see its JSDoc); `escapeHtml` on top
            // stops an otherwise-valid http(s) URL containing a quote from breaking out of the attribute.
            element.innerHTML = `<a href="${escapeHtml(safeLinkPreviewHref(url))}">${escapeHtml(title)}</a>`;
        }
    }

    return root.toString();
}

/**
 * The slice of a DOM node the link-preview rules read. Turndown hands its callbacks its own
 * ExtendedNode — not a real HTMLElement — so the helpers ask only for what they use.
 */
interface LinkPreviewNodeLike {
    nodeName: string;
    classList: { contains(className: string): boolean };
    outerHTML: string;
}

function isLinkPreview(node: LinkPreviewNodeLike): boolean {
    return (node.nodeName === "SECTION" && node.classList.contains("link-embed"))
        || (node.nodeName === "SPAN" && node.classList.contains("link-mention"));
}

function linkPreviewReplacement(node: LinkPreviewNodeLike): string {
    const html = toInlineHtml(node);
    return node.nodeName === "SECTION" ? `\n\n${html}\n\n` : html;
}

function buildLinkPreviewFilter(): Rule {
    return {
        filter(node) {
            return isLinkPreview(node);
        },
        replacement(_content, node) {
            return linkPreviewReplacement(node);
        }
    };
}

/**
 * Markdown has no native syntax for disclosure widgets, but GitHub, Obsidian
 * and most CommonMark+HTML renderers accept raw <details>/<summary> verbatim
 * — and Trilium's markdown importer already parses them back into the
 * collapsible model node, so passthrough round-trips losslessly.
 *
 * We match on tag name only (not on the trilium-collapsible class) so any
 * pasted/imported <details> is preserved too; stripping it to plain text
 * would silently lose structure.
 *
 * The block is pretty-printed (one child per line, indented) with the same
 * serializer the GFM plugin uses for raw-HTML tables, so it stays readable in
 * the exported Markdown. The block-level containers below are recursed into so
 * nested lists indent too; inline wrappers (<summary>, list-item <span>s, etc.)
 * are emitted verbatim on a single line, and a node holding direct text is kept
 * verbatim as well so its content is never dropped.
 *
 * The Trilium-only `trilium-collapsible` styling hook is dropped from the
 * exported <details> (any user-added classes are kept), so the Markdown stays
 * portable. `normalizeCollapsibles()` in `services/import/markdown.ts` puts the
 * class and the collapsed whitespace back, so the cycle returns the note
 * unchanged.
 */
function buildDetailsFilter(): Rule {
    // Block containers whose children are themselves blocks. Inline-content
    // elements (P, SUMMARY, SPAN, headings) are deliberately excluded so their
    // formatting stays on one line.
    const DETAILS_CONTAINER_TAGS = ["DETAILS", "UL", "OL", "LI", "BLOCKQUOTE"];

    return {
        filter(node) {
            return node.nodeName === "DETAILS";
        },
        replacement(_content, node) {
            const details = node as HTMLElement;
            details.classList.remove("trilium-collapsible");
            if (details.classList.length === 0) {
                details.removeAttribute("class");
            }
            return `\n\n${serializeStructuralHtml(details, DETAILS_CONTAINER_TAGS)}\n\n`;
        }
    };
}

/**
 * Exports a multicolumn layout and each of its columns as `<div>` tags on lines of their own, with
 * the Markdown of each column between them. A blank line ends a CommonMark HTML block, so the blank
 * lines inside each column make renderers, the importer included, parse the column as Markdown.
 */
function buildMulticolumnFilter(): Rule {
    return {
        filter(node) {
            return isMulticolumnLayout(node) || isMulticolumnColumn(node);
        },
        replacement(content, node) {
            return multicolumnReplacement(node, content);
        }
    };
}

function multicolumnReplacement(node: Element, content: string): string {
    if (isMulticolumnColumn(node)) {
        const body = content.trim();
        const opening = getOpeningTag(node);
        return `\n${opening}\n${body ? `\n${body}\n\n` : ""}</div>\n`;
    }
    const opening = getOpeningTag(node);
    return `\n\n${opening}\n${content.trim()}\n</div>\n\n`;
}

/** Turndown skips the children of a blank element, so this writes the columns of a blank layout. */
function blankMulticolumnReplacement(node: Element): string {
    const columns = isMulticolumnLayout(node)
        ? Array.from(node.children).filter(isMulticolumnColumn)
            .map((column) => multicolumnReplacement(column, "").trim())
        : [];
    return multicolumnReplacement(node, columns.join("\n"));
}

/** The opening tag of `node`, with its attributes as they are. */
function getOpeningTag(node: Element): string {
    const attributes = Array.from(node.attributes)
        .map(({ name, value }) => ` ${name}="${escapeHtml(value)}"`);
    return `<${node.nodeName.toLowerCase()}${attributes.join("")}>`;
}

/**
 * Exports an aside as `<aside>` tags on lines of their own around the Markdown of its blocks, as a
 * column of a multicolumn layout is, so that the import gets the aside back.
 */
function buildAsideFilter(): Rule {
    return {
        filter(node) {
            return isAside(node);
        },
        replacement(content, node) {
            return asideReplacement(node, content);
        }
    };
}

function asideReplacement(node: Element, content: string): string {
    const body = content.trim();
    return `\n\n${getAsideOpeningTag(node)}\n${body ? `\n${body}\n\n` : ""}</aside>\n\n`;
}

/**
 * The opening tag of an aside in Markdown, where a bare `<aside>` is placed at
 * `BARE_ASIDE_POSITION` in `BARE_ASIDE_BACKGROUND`. An aside in the flow, saved without
 * attributes, gets `data-position="center"`.
 */
function getAsideOpeningTag(node: Element): string {
    if (!node.attributes.length) {
        return `<aside data-position="center">`;
    }
    return isBareAside(node) ? "<aside>" : getOpeningTag(node);
}

/** Whether `node` has only the position and the background color of a new aside. */
function isBareAside(node: Element): boolean {
    const names = Array.from(node.attributes, ({ name }) => name).sort();
    // The text editor repeats the color in a `--tn-*` variable for the theme to adapt.
    const declarations = parseStyleDeclarations(node.getAttribute("style"))
        .filter(({ property }) => !property.startsWith("--tn-"));
    const [ declaration ] = declarations;

    return names.join(" ") === "data-position style"
        && node.getAttribute("data-position") === BARE_ASIDE_POSITION
        && declarations.length === 1 && declaration.property === "background-color"
        && normalizeColor(declaration.value) === normalizeColor(BARE_ASIDE_BACKGROUND);
}

/** Whether `node` is an aside, which an admonition is not, although it is saved as `<aside>`. */
function isAside(node: Node): boolean {
    return isElement(node) && node.nodeName === "ASIDE" && !node.classList.contains("admonition");
}

function isMulticolumnLayout(node: Node): boolean {
    return isElement(node) && node.classList.contains(MULTICOLUMN_LAYOUT_CLASS);
}

function isMulticolumnColumn(node: Node): boolean {
    return isElement(node) && node.classList.contains(MULTICOLUMN_COLUMN_CLASS);
}

/** Exports a tab title as the `=== "Title"` line of MkDocs content tabs (`pymdownx.tabbed`). */
function buildTabTitleFilter(): Rule {
    return {
        filter(node) {
            return node.classList.contains(TAB_TITLE_CLASS);
        },
        replacement(content, node) {
            return `\n\n${tabTitleLine(node, content)}\n\n`;
        }
    };
}

function buildTabPanelFilter(): Rule {
    return {
        filter(node) {
            return node.classList.contains(TAB_PANEL_CLASS);
        },
        replacement(content) {
            const indented = content
                .trim()
                .split("\n")
                .map((line) => (line ? `    ${line}` : line))
                .join("\n");
            return `\n\n${indented}\n\n`;
        }
    };
}

/** The title lines of a tabs block, tab or title that holds no text; `null` for any other node. */
function blankTabsReplacement(node: Node): string | null {
    /* v8 ignore next 3 -- Turnish calls blankReplacement for elements only */
    if (!isElement(node)) {
        return null;
    }
    const childrenWithClass = (parent: Element, className: string) =>
        Array.from(parent.children).filter((child) => child.classList.contains(className));

    const titles = node.classList.contains(TABS_CLASS)
        ? childrenWithClass(node, TAB_CLASS).flatMap((tab) => childrenWithClass(tab, TAB_TITLE_CLASS))
        : node.classList.contains(TAB_CLASS)
            ? childrenWithClass(node, TAB_TITLE_CLASS)
            : node.classList.contains(TAB_TITLE_CLASS) ? [node] : null;
    if (!titles) {
        return null;
    }
    return `\n\n${titles.map((title) => tabTitleLine(title, "")).join("\n\n")}\n\n`;
}

/** `content` is the title as Turndown rendered it, so its icons and formatting stay inline Markdown. */
function tabTitleLine(title: Element, content: string): string {
    const tab = title.parentElement;
    const block = tab?.parentElement;
    const startsNewBlock = block?.firstElementChild === tab
        && block?.previousElementSibling?.classList.contains(TABS_CLASS);
    // Collapses line breaks but keeps U+00A0: CKEditor drops a plain space after an inline icon.
    const text = content.replace(/[^\S\u00A0]+/g, " ").trim();
    return `===${startsNewBlock ? "!" : ""} "${text}"`;
}

function isElement(node: Node): node is Element {
    return node.nodeType === 1;
}

const TABS_CLASS = "trilium-tabs";
const TAB_CLASS = "trilium-tab";
const TAB_TITLE_CLASS = "trilium-tab-title";
const TAB_PANEL_CLASS = "trilium-tab-panel";

// A custom state can have no Markdown symbol, or its definition may have been deleted.
// Keep the list together as HTML rather than turning such an item into an ordinary checkbox.
function keepTodoListAsHtml(node: Element | ParsedElement): boolean {
    if (node.tagName !== "UL" || !node.classList.contains("todo-list")) {
        return false;
    }
    const items = node.children;
    for (let i = 0; i < items.length; i++) {
        const state = items[i].getAttribute("data-trilium-task-state");
        if (state && !currentTaskMarkers.get(state)) {
            return true;
        }
    }
    return false;
}

function buildTodoListFilter(): Rule {
    return {
        filter: keepTodoListAsHtml,
        replacement(_content, node) {
            return `\n\n${serializeStructuralHtml(node, ["UL"])}\n\n`;
        }
    };
}

// Keep in line with https://github.com/mixmark-io/turndown/blob/master/src/commonmark-rules.js.
function buildListItemFilter(): Rule {
    return {
        filter: "li",
        replacement(content, node, options) {
            let prefix = `${options.bulletListMarker}   `;
            let indentWidth = 4;
            const parent = node.parentNode as HTMLElement;
            if (parent.nodeName === 'OL') {
                const start = parent.getAttribute('start');
                const index = Array.prototype.indexOf.call(parent.children, node);
                prefix = `${start ? Number(start) + index : index + 1}.  `;
                // Nested blocks must reach the item's content column, which moves right from item 10.
                indentWidth = prefix.length;
            } else if (parent.classList.contains("todo-list")) {
                const state = (node as HTMLElement).getAttribute("data-trilium-task-state");
                const stateMarker = state && currentTaskMarkers.get(state);
                if (stateMarker) {
                    prefix = `- [${stateMarker}] `;
                } else {
                    const isChecked = node.querySelector("input[type=checkbox]:checked");
                    prefix = (isChecked ? "- [x] " : "- [ ] ");
                }
            }

            content = content
                .trim()
                .replace(/\n/gm, `\n${" ".repeat(indentWidth)}`);
            const result = prefix + content +(node.nextSibling && !/\n$/.test(content) ? '\n' : '');
            return result;
        }
    };
}

function buildMathFilter(): Rule {
    const MATH_INLINE_PREFIX = "\\(";
    const MATH_INLINE_SUFFIX = "\\)";

    const MATH_DISPLAY_PREFIX = "\\[";
    const MATH_DISPLAY_SUFFIX = "\\]";

    return {
        filter(node) {
            return node.nodeName === "SPAN" && node.classList.contains("math-tex");
        },
        replacement(_, node) {
            // We have to use the raw HTML text, otherwise the content is escaped too much.
            const content = (node as HTMLElement).innerText;

            // Inline math. The import only reads `$…$` as math when no space touches a delimiter,
            // so the equation is trimmed, as CKEditor does when it loads one.
            if (content.startsWith(MATH_INLINE_PREFIX) && content.endsWith(MATH_INLINE_SUFFIX)) {
                return `$${content.substring(MATH_INLINE_PREFIX.length, content.length - MATH_INLINE_SUFFIX.length).trim()}$`;
            }

            // Display math
            if (content.startsWith(MATH_DISPLAY_PREFIX) && content.endsWith(MATH_DISPLAY_SUFFIX)) {
                return `$$${content.substring(MATH_DISPLAY_PREFIX.length, content.length - MATH_DISPLAY_SUFFIX.length)}$$`;
            }

            // Unknown.
            return content;
        }
    };
}

/**
 * Coloured inline text, in every shape it reaches the exporter: CKEditor's Font Color and Font
 * Background Color emit `<span style="color:…">` / `<span style="background-color:…">`, and
 * `<mark>` arrives from pasted or imported HTML. None has a rule of its own, so without this
 * the wrapper is dropped and only the text survives — the colour is silently lost on export.
 *
 * A *plain default-yellow* highlight collapses to `==text==`: that is the colour `==…==`
 * imports to and CKEditor's stock Yellow, so the syntax survives a round-trip unchanged. Every
 * other colour is kept as inline HTML, which Markdown passes through and the importer accepts
 * verbatim — lossless, where `==…==` would silently repaint it yellow.
 *
 * "Plain" means the element carries nothing else that `==…==` cannot express: no second
 * declaration, no class. Anything more and the element is kept whole rather than partly lost.
 * The content is Markdown either way, since Markdown inside an inline tag is still parsed.
 */
function buildHighlightFilter(): Rule {
    // Only a `color`/`background-color` declaration of its own — `border-color` and friends have
    // a `-` before "color" rather than the start of the attribute or a `;`.
    const COLOR_DECLARATION = /(?:^|;)\s*(?:background-)?color\s*:/i;

    return {
        filter(node) {
            return node.nodeName === "MARK"
                || (node.nodeName === "SPAN" && COLOR_DECLARATION.test(node.getAttribute("style") ?? ""));
        },
        replacement(content: string, node: HTMLElement) {
            // Turnish hoists flanking whitespace out of the delimiters, but an element whose only
            // content is a `<br>` still lands here; `==  ==` would not parse back as a highlight.
            if (!content.trim()) {
                return content;
            }

            if (isPlainDefaultHighlight(node)) {
                return `==${content}==`;
            }

            const attributes = Array.from(node.attributes)
                .map((attribute) => ` ${attribute.name}="${escapeHtml(attribute.value)}"`)
                .join("");
            const tag = node.nodeName.toLowerCase();

            return `<${tag}${attributes}>${content}</${tag}>`;
        }
    };
}

/** Whether the element is a highlight in the default colour and carries nothing else. */
function isPlainDefaultHighlight(node: HTMLElement): boolean {
    if (Array.from(node.attributes).some((attribute) => attribute.name !== "style")) {
        return false;
    }

    // The text editor repeats every color in a `--tn-*` variable for the theme to adapt.
    const declarations = parseStyleDeclarations(node.getAttribute("style"))
        .filter(({ property }) => !property.startsWith("--tn-"));

    // A bare `<mark>` is a highlight with no colour of its own; a span always has a declaration,
    // since that is what the filter matched on.
    if (declarations.length === 0) {
        return true;
    }

    if (declarations.length > 1) {
        return false;
    }

    const [ declaration ] = declarations;

    return declaration.property === "background-color"
        && DEFAULT_HIGHLIGHT_BACKGROUNDS.includes(normalizeColor(declaration.value));
}

/** The palette Yellow, and CKEditor's stock yellow that Markdown imports used before it. */
const DEFAULT_HIGHLIGHT_BACKGROUNDS = [ HIGHLIGHT_BACKGROUND, "hsl(60, 75%, 60%)" ]
    .map(normalizeColor);

function parseStyleDeclarations(style: string | null) {
    return (style ?? "")
        .split(";")
        .map((declaration) => declaration.trim())
        .filter((declaration) => declaration.length > 0)
        .map((declaration) => {
            const [ property, ...value ] = declaration.split(":");

            return {
                property: property.trim().toLowerCase(),
                value: value.join(":").trim()
            };
        });
}

/** Colours are compared ignoring case and the spacing browsers and sanitizers move around. */
function normalizeColor(color: string) {
    return color.replace(/\s+/g, "").toLowerCase();
}

// Taken from upstream since it's not exposed.
// https://github.com/mixmark-io/turndown/blob/master/src/commonmark-rules.js
function cleanAttribute(attribute: string | null | undefined) {
    return attribute ? attribute.replace(/(\n+\s*)+/g, '\n') : '';
}

export default {
    toMarkdown
};
