import { ensureSyntaxTree, type Language, type TagStyle } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { highlightCode, type Highlighter, tagHighlighter } from "@lezer/highlight";
import { getSyntaxHighlightEnd } from "@triliumnext/commons/src/lib/mime_type.js";

import { getThemeById } from "./color_themes.js";
import { type PreviewTheme, type PreviewThemeSlot, readPreviewTheme } from "./preview_theme.js";
import { loadLanguage } from "./syntax_highlighting.js";

export { getThemeById } from "./color_themes.js";
export {
    buildCodePreviewCss, type PreviewTheme, type PreviewThemeColors, type PreviewThemeSlot,
    readPreviewTheme
} from "./preview_theme.js";

export interface CodePreviewOptions {
    /** The themes of the preview. Every token gets a class per theme. */
    themes: readonly PreviewThemeSlot[];
    /**
     * The language that highlights the head of the code that `getSyntaxHighlightEnd()` allows, or
     * `null` to show it plain.
     */
    language: Language | null;
    isWrapped: boolean;
    /** Whether to number the lines. Defaults to true. */
    hasLineNumbers?: boolean;
}

const DEFAULT_THEME_ID = "default";

/** The time, in milliseconds, after which `highlightLines()` stops parsing. */
const PARSE_TIMEOUT = 1000;

const HTML_ESCAPES: Record<string, string> = {
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;"
};

/** The first half of an emoji that a token ends with, and the tags before the second half. */
const SPLIT_EMOJI = /([\uD800-\uDBFF])((?:<[^>]*>)+)(?=[\uDC00-\uDFFF])/g;

const themes = new Map<string, Promise<PreviewTheme>>();
const languages = new Map<string, Promise<Language | null>>();

/**
 * Renders `code` as the HTML of a code preview: a `<pre>` with an element per line, which the
 * stylesheet numbers.
 */
export function renderCodePreview(
    code: string,
    { themes, language, isWrapped, hasLineNumbers = true }: CodePreviewOptions
) {
    const text = code.replace(/\r\n?/g, "\n");
    const lines = (language && highlightLines(text, language, themes))
        ?? text.split("\n").map(escapeHtml);
    const className = [
        "code-preview",
        ...(isWrapped ? [ "code-preview-wrap" ] : []),
        ...(hasLineNumbers ? [] : [ "code-preview-no-line-numbers" ])
    ].join(" ");
    const attributes = themes
        .map(({ theme, key }) => ` data-code-theme-${key}="${escapeHtml(theme.id)}"`)
        .join("");
    const digits = String(lines.length).length;
    const content = lines
        .map((line) => `<span class="code-preview-line">${line}</span>`)
        .join("\n");

    return `<pre class="${className}"${attributes} style="--code-preview-digits: ${digits}">`
        + `<code class="code-preview-content">${content}</code></pre>`;
}

/**
 * Loads the theme of `ColorThemes` with the ID `id`, or `defaultHighlightStyle` for another ID. A
 * load that failed starts again on the next call.
 */
export function loadPreviewTheme(id: string) {
    let theme = themes.get(id);
    if (!theme) {
        const definition = getThemeById(id);
        theme = definition
            ? definition.load().then((extension) => readPreviewTheme(id, extension))
            : Promise.resolve(readPreviewTheme(DEFAULT_THEME_ID, []));
        theme.catch(() => themes.delete(id));
        themes.set(id, theme);
    }
    return theme;
}

/**
 * Loads the language that highlights `mime` in a code note, or `null` if it has none. A load that
 * failed starts again on the next call.
 */
export function loadPreviewLanguage(mime: string) {
    let language = languages.get(mime);
    if (!language) {
        language = loadLanguage(mime);
        language.catch(() => languages.delete(mime));
        languages.set(mime, language);
    }
    return language;
}

/**
 * Splits `text`, which has `\n` line breaks, into lines of HTML, and highlights the head of it
 * that `getSyntaxHighlightEnd()` allows, leaving the rest plain. Returns `null` if that head does
 * not parse.
 */
export function highlightLines(
    text: string, language: Language, slots: readonly PreviewThemeSlot[]
) {
    const end = getSyntaxHighlightEnd(text);
    const tree = parseCode(text, language, end);
    if (!tree) return null;

    const lines: string[] = [];
    let line = "";
    const getVisibleClasses = createClassFilter(slots);
    highlightCode(text, tree, slots.map(getHighlighter), (piece, classes) => {
        const escaped = escapeHtml(piece);
        const visible = getVisibleClasses(classes);
        line += visible ? `<span class="${visible}">${escaped}</span>` : escaped;
    }, () => {
        lines.push(line);
        line = "";
    }, 0, end);

    const [ restOfLine = "", ...plainLines ] = text.slice(end).split("\n");
    lines.push(line + escapeHtml(restOfLine));
    for (const plainLine of plainLines) {
        lines.push(escapeHtml(plainLine));
    }
    return lines.map((line) => line.replace(SPLIT_EMOJI, "$2$1"));
}

/** Parses `text` up to `end`, or returns `null` if the parser fails on it or runs out of time. */
function parseCode(text: string, language: Language, end: number) {
    try {
        // With `/^./`, some languages repeat a line separator without end.
        const doc = text.replace(/[\u2028\u2029]/g, " ");
        // Creating the state parses the start of the text.
        const state = EditorState.create({ doc, extensions: language });
        return ensureSyntaxTree(state, end, PARSE_TIMEOUT);
    } catch {
        return null;
    }
}

/** Classes each token with the index of its style in the theme, after `key`. */
function getHighlighter({ theme, key }: PreviewThemeSlot): Highlighter {
    return tagHighlighter(theme.styles.map((style, index) => ({
        tag: style.tag,
        class: `${key}${index}`
    })));
}

/**
 * Returns a function that takes the classes of a token and leaves out those of each theme that
 * shows the token as plain text, as themes do with most punctuation. A token without classes
 * needs no element, which about halves the elements of a script.
 */
function createClassFilter(slots: readonly PreviewThemeSlot[]) {
    const plain = new Set(slots.flatMap(({ theme, key }) => theme.styles.flatMap(
        (style, index) => (isPlainStyle(style, theme) ? [ `${key}${index}` ] : []))));
    const visibleClasses = new Map<string, string>([ [ "", "" ] ]);
    return (classes: string) => {
        let visible = visibleClasses.get(classes);
        if (visible === undefined) {
            const names = classes.split(" ");
            // A plain style still overrides another style of the same token.
            visible = slots.map(({ key }) => names.filter((name) => name.startsWith(key)))
                .filter((own) => !own.every((name) => plain.has(name)))
                .flat()
                .join(" ");
            visibleClasses.set(classes, visible);
        }
        return visible;
    };
}

/** Whether `style` shows a token in the text color of `theme`, and changes nothing else. */
function isPlainStyle(style: TagStyle, { colors }: PreviewTheme) {
    return Object.entries(style).every(([ name, value ]) =>
        name === "tag" || name === "class" || (name === "color" && value === colors.foreground));
}

function escapeHtml(text: string) {
    return text.replace(/[&<>"]/g, (c) => HTML_ESCAPES[c]);
}
