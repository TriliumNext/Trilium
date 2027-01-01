import {
    getCodeBlockLanguage, getMimeTypeFromCKEditorLanguage, MIME_TYPE_AUTO, resolveEnabledMimeTypes
} from "@triliumnext/commons";
import { type HTMLElement, parse, TextNode } from "node-html-parser";

import { getLog } from "../log.js";
import options from "../options.js";

/** The most tokens that one export colors. Other requests wait while they are converted. */
const MAX_TOKENS = 5_000;

/** How long one export looks for tokens, in milliseconds. */
const MAX_TIME = 5_000;

/** How long it does so before it lets other requests run, in milliseconds. */
const PAUSE_INTERVAL = 100;

/** The longest line that a colored block can have. Some languages take seconds for longer ones. */
const MAX_LINE_LENGTH = 2_000;

/** A style such as `capitalize`, which applies to each text on its own, so also to each token. */
const TEXT_TRANSFORM = `[style*="text-transform" i]`;

/**
 * The `<pre>` elements that can be colored. A link around a code block ends at the first link in
 * the code, and `htmlToContent()` converts a footnote once for each link to it.
 */
const PRE = `pre:not(${TEXT_TRANSFORM}, ${TEXT_TRANSFORM} pre, a pre, .footnotes pre, `
    + `[role^="doc-"] pre)`;

/** The content of the `<pre>` of a code block: the start tag, content and end tag of a `<code>`. */
const CODE_BLOCK = new RegExp(String.raw`^(\s*<code(?:\s+[\w-]+(?:="[^"]*"|='[^']*')?)*\s*>)`
    + String.raw`(.*)(</code>\s*)$`, "is");

const LINE_BREAK = /\n|<br ?\/?>/gi;

/** An image in code. Other attributes can make it the target of a link, or a formula. */
const IMAGE = /<img(?: +(?:alt|class|height|src|style|title|width)="[^"\n]*")* *\/?>/gi;

/** A link in code to a note or a web page. A link inside the document can make a footnote. */
const LINK = new RegExp(String.raw`<a(?: +(?:class="reference-link"|(?:rel|target|title)="[^"\n]*"`
    + String.raw`|href="(?:#root/|[\w./])[^"\n]*"))* *>([^<]*)</a>`, "gi");

/**
 * Other markup in code, and the entities that this parser and the one of `htmlToContent()` can read
 * in different ways.
 */
const OTHER_MARKUP = /<|&(?!(?:amp|apos|gt|lt|nbsp|quot);)[a-z]/i;

/** An ID that a link to a note can go to, also with characters that `htmlToContent()` drops. */
const NOTE_PATH_ID = /\b(?:id|name)\s*=\W*r\W*o\W*o\W*t\W*\//i;

/**
 * Colors the code blocks of `html`, a text note as `prepareHtml()` returns it, in their light
 * theme. Returns the HTML with a class on each token, and the CSS of these classes. Only code in
 * the form that the text editor saves is colored, and all else stays as it is.
 */
export async function highlightCodeBlocks(html: string) {
    try {
        const root = parse(html);
        // A note stays as it is if the parser repairs its HTML, if it has a stylesheet, whose rules
        // can apply to tokens, or if a link to a note in its code can go to one of its elements.
        const isSafe = root.toString() === html && root.querySelectorAll("pre").every(isClosed)
            && !/<style\b/i.test(html)
            && !(html.includes(`"#root/`) && NOTE_PATH_ID.test(new TextNode(html).text));
        const codeBlocks = isSafe ? root.querySelectorAll(PRE).flatMap(readCodeBlock) : [];
        const css = codeBlocks.length ? await colorCodeBlocks(codeBlocks) : "";
        if (css) {
            return { html: root.toString(), css };
        }
    } catch (e: unknown) {
        getLog().error(`Unable to color the code blocks of an exported note: ${e}`);
    }
    return { html, css: "" };
}

/** Whether all elements in `pre` end there. One that does not can change what follows `pre`. */
function isClosed(pre: HTMLElement) {
    // The parser writes `<br />` as `<br>`, and drops the end tag that the sanitizer adds.
    const html = pre.innerHTML.replace(/ ?\/>/g, ">").replace(/(<wbr[^<>]*>)<\/wbr>/g, "$1");
    // Adding the missing end tags is much faster than its default, removing the elements.
    return parse(html, { parseNoneClosedTags: true }).toString() === html;
}

/**
 * Reads a code block that can be colored, or returns an empty list. As in the app, the code of a
 * colored block has the text of its links, and no images. Code with other markup stays as it is.
 */
function readCodeBlock(pre: HTMLElement) {
    const html = pre.innerHTML.replace(/\r\n?/g, "\n");
    const match = CODE_BLOCK.exec(html);
    if (!match) return [];

    const [ , start, content, end ] = match;
    const lineBreaks = content.match(LINE_BREAK) ?? [];
    // What was around a tag must not make a new one.
    const texts = content.replace(LINE_BREAK, "\n").replace(IMAGE, "\n").replace(LINK, "\n$1\n");
    if (OTHER_MARKUP.test(texts)) return [];

    const code = parse(html).querySelector(`code:not(${TEXT_TRANSFORM})`);
    if (!code) return [];

    // The parser reads a `<br>` as a line break, and decodes the text between tags separately.
    const { text } = code;
    const lines = text.split(/[\r\n]/);
    const savedLanguage = /(?:^|\s)language-(\S+)/i.exec(code.classNames)?.[1];
    // An entity can add a line break to the text.
    return lines.length === lineBreaks.length + 1 && savedLanguage !== "mermaid"
        && lines.every((line) => line.length <= MAX_LINE_LENGTH)
        ? [ { pre, start, text, lineBreaks, end, savedLanguage } ]
        : [];
}

/** Colors `codeBlocks`, up to the limit of an export. Returns the CSS, or `""` without changes. */
async function colorCodeBlocks(codeBlocks: ReturnType<typeof readCodeBlock>) {
    const {
        buildCodePreviewCss, getThemeById, highlightLines, loadPreviewLanguage, loadPreviewTheme
    } = await import("@triliumnext/codemirror/src/code_preview.js");
    const chosenThemeId = getChosenThemeId();
    const isLight = getThemeById(chosenThemeId)?.variant === "light";
    const theme = await loadPreviewTheme(isLight ? chosenThemeId : "vs-code-light");
    let css = "";
    let detectLanguage: ((code: string) => string | null) | undefined;
    let remainingTokens = MAX_TOKENS;
    const endTime = performance.now() + MAX_TIME;
    let pauseTime = performance.now() + PAUSE_INTERVAL;

    for (const { pre, start, text, lineBreaks, end, savedLanguage } of codeBlocks) {
        if (performance.now() > pauseTime) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            pauseTime = performance.now() + PAUSE_INTERVAL;
        }
        if (remainingTokens < 0 || performance.now() > endTime) break;

        let language: string | null = getCodeBlockLanguage(savedLanguage);
        if (language === MIME_TYPE_AUTO) {
            detectLanguage ??= await loadLanguageDetector();
            language = detectLanguage(text);
        }

        const mime = getMimeTypeFromCKEditorLanguage(language ?? "");
        const highlighter = mime ? await loadPreviewLanguage(mime) : null;
        if (!highlighter) continue;

        const lines = highlightLines(text, highlighter, [ { theme, key: "t" } ]);
        if (!lines) continue;

        const colored = lines.map((line, index) => line + (lineBreaks[index] ?? "")).join("");
        const tokenCount = colored.split("<span").length - 1;
        if (tokenCount > remainingTokens) {
            // The next block can be smaller. Finding tokens takes about a tenth of converting them.
            remainingTokens -= tokenCount / 10;
            continue;
        }
        if (!tokenCount) continue;
        remainingTokens -= tokenCount;

        pre.innerHTML = `${start}<span class="code-preview" data-code-theme-t="${theme.id}">`
            + `${colored}</span>${end}`;
        css ||= buildCodePreviewCss({ theme, key: "t" });
    }
    return css;
}

/** The ID of the theme that code blocks have in the light app. */
function getChosenThemeId() {
    const isMatchingApp = options.getOptionOrNull("codeBlockThemeMatchesApp") === "true";
    const value = options.getOptionOrNull(isMatchingApp ? "codeBlockThemeLight" : "codeBlockTheme");
    return (value ?? "").replace(/^default:/, "");
}

/** Loads a function that returns the language of code, among the enabled ones, or `null`. */
async function loadLanguageDetector() {
    const { detectLanguage, loadGrammars } = await import("@triliumnext/highlightjs");
    const mimeTypes = resolveEnabledMimeTypes(JSON.parse(options.getOption("codeNotesMimeTypes")))
        .filter(({ enabled }) => enabled);
    await loadGrammars(mimeTypes);
    return (code: string) => detectLanguage(code, mimeTypes);
}
