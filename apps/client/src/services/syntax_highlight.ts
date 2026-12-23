import type { MimeType } from "@triliumnext/commons";
import {
    getSyntaxHighlightEnd, normalizeMimeTypeForCKEditor, shouldSyntaxHighlight
} from "@triliumnext/commons/src/lib/mime_type.js";
// highlight.js is heavy and this module is reachable from the startup graph (note tooltips →
// content renderer), so the library itself is only imported dynamically when highlighting runs.
import type { AutoHighlightResult, HighlightResult } from "@triliumnext/highlightjs";

import {
    CODE_BLOCK_OPTIONS, CODE_THEME_DEFAULT_PREFIX
} from "../widgets/type_widgets/constants.js";
import { copyText, copyTextWithToast } from "./clipboard_ext.js";
import { t } from "./i18n.js";
import mime_types from "./mime_types.js";
import options from "./options.js";
import { getEffectiveThemeStyle, onEffectiveThemeStyleChange } from "./theme.js";
import { isShare } from "./utils.js";

let themeLoaded = false;
let allMimeTypesLoaded = false;

/** The option value that names the theme of code blocks, or `""` until the options have loaded. */
export function getEffectiveCodeBlockTheme(): string {
    const { theme, themeMatchesApp, lightTheme, darkTheme } = CODE_BLOCK_OPTIONS;
    if (options.get(themeMatchesApp) !== "true") return options.get(theme) ?? "";
    return options.get(getEffectiveThemeStyle() === "dark" ? darkTheme : lightTheme) ?? "";
}

// Re-apply the highlight.js theme when the effective color scheme changes, so that
// "match app appearance" reacts in real time.
let colorSchemeListenerRegistered = false;
export function ensureColorSchemeListener() {
    if (colorSchemeListenerRegistered) return;
    colorSchemeListenerRegistered = true;

    onEffectiveThemeStyleChange(() => {
        if (options.is(CODE_BLOCK_OPTIONS.themeMatchesApp)) {
            void refreshHighlightingTheme();
        }
    });
}

/** Applies a new theme of code blocks to the code that highlight.js has highlighted, if any. */
export async function refreshHighlightingTheme() {
    if (themeLoaded) {
        await loadHighlightingTheme(getEffectiveCodeBlockTheme());
    }
}

// Highlight.js can spend tens of milliseconds per block (php/c# are especially slow).
// The Markdown live preview replaces the entire rendered DOM on every keystroke, so the
// same unchanged code blocks would otherwise be re-highlighted continuously. Cache the
// output keyed by (language, text) so repeat renders short-circuit to a plain innerHTML
// assignment. FIFO eviction keeps memory bounded without needing an LRU.
const HIGHLIGHT_CACHE_MAX = 256;
const highlightCache = new Map<string, string>();

function getCachedHighlight(language: string, text: string) {
    return highlightCache.get(`${language}\x00${text}`);
}

function setCachedHighlight(language: string, text: string, value: string) {
    const key = `${language}\x00${text}`;
    if (highlightCache.size >= HIGHLIGHT_CACHE_MAX) {
        const oldest = highlightCache.keys().next().value;
        /* v8 ignore next -- size>=MAX guarantees a key exists; the undefined guard is defensive */
        if (oldest !== undefined) highlightCache.delete(oldest);
    }
    highlightCache.set(key, value);
}

/**
 * Identifies all the code blocks (as `pre code`) under the specified hierarchy and uses the highlight.js library to obtain the highlighted text which is then applied on to the code blocks.
 * Additionally, adds a "Copy to clipboard" button.
 *
 * @param $container the container under which to look for code blocks and to apply syntax highlighting to them.
 */
export async function formatCodeBlocks($container: JQuery<HTMLElement>) {
    const syntaxHighlightingEnabled = isSyntaxHighlightEnabled();

    // `renderCodeBlockPreviews()` has highlighted a block that shows a static code preview.
    const codeBlocks = $container.find("pre code:not(.code-preview-content)");
    for (const codeBlock of codeBlocks) {
        const normalizedMimeType = extractLanguageFromClassList(codeBlock);
        if (!normalizedMimeType) {
            continue;
        }

        if (glob.device !== "print") {
            applyCopyToClipboardButton($(codeBlock));
        }

        if (syntaxHighlightingEnabled) {
            await applySingleBlockSyntaxHighlight($(codeBlock), normalizedMimeType);
        }
    }

    // Add click-to-copy for inline code (code elements not inside pre)
    if (glob.device !== "print") {
        const inlineCodeElements = $container.find("code:not(pre code)");
        for (const inlineCode of inlineCodeElements) {
            applyInlineCodeCopy($(inlineCode));
        }
    }
}

export function applyCopyToClipboardButton($codeBlock: JQuery<HTMLElement>) {
    const $copyButton = $("<button>")
        .addClass("bx component icon-action tn-tool-button bx-copy copy-button")
        .attr("title", t("code_block.copy_title"))
        .on("click", (e) => {
            e.stopPropagation();

            if (!isShare) {
                copyTextWithToast($codeBlock.text());
            } else {
                copyText($codeBlock.text());
            }
        });
    $codeBlock.parent().append($copyButton);
}

export function applyInlineCodeCopy($inlineCode: JQuery<HTMLElement>) {
    $inlineCode
        .addClass("copyable-inline-code")
        .attr("title", t("code_block.click_to_copy"))
        .off("click")
        .on("click", (e) => {
            e.stopPropagation();

            const text = $inlineCode.text();
            if (!isShare) {
                copyTextWithToast(text);
            } else {
                copyText(text);
            }
        });
}

/**
 * Applies syntax highlight to the given code block (assumed to be <pre><code>), using highlight.js.
 */
export async function applySingleBlockSyntaxHighlight($codeBlock: JQuery<HTMLElement>, normalizedMimeType: string) {
    $codeBlock.parent().toggleClass("hljs");
    const text = $codeBlock.text();
    if (!shouldSyntaxHighlight(text)) {
        return;
    }

    const cached = getCachedHighlight(normalizedMimeType, text);
    if (cached !== undefined) {
        $codeBlock.html(cached);
        return;
    }

    let highlightedText: HighlightResult | AutoHighlightResult | null = null;
    if (normalizedMimeType === mime_types.MIME_TYPE_AUTO && !isShare) {
        await ensureMimeTypesForHighlighting();
        const { highlightAuto } = await import("@triliumnext/highlightjs");
        highlightedText = highlightAuto(text);
    } else if (normalizedMimeType) {
        await ensureMimeTypesForHighlighting(normalizedMimeType);
        const { highlight } = await import("@triliumnext/highlightjs");
        try {
            highlightedText = highlight(text, { language: normalizedMimeType });
        } catch (e) {
            console.warn("Unable to apply syntax highlight.", e);
        }
    }

    if (highlightedText) {
        setCachedHighlight(normalizedMimeType, text, highlightedText.value);
        $codeBlock.html(highlightedText.value);
    }
}

export async function ensureMimeTypesForHighlighting(mimeTypeHint?: string) {
    if (!mimeTypeHint && allMimeTypesLoaded) {
        return;
    }

    // Load theme.
    if (!themeLoaded) {
        await loadHighlightingTheme(getEffectiveCodeBlockTheme());
        ensureColorSchemeListener();
        themeLoaded = true;
    }

    // Load mime types.
    let mimeTypes: MimeType[];

    if (mimeTypeHint) {
        mimeTypes = [
            {
                title: mimeTypeHint,
                enabled: true,
                mime: mimeTypeHint.replace("-", "/")
            }
        ];
    } else {
        mimeTypes = mime_types.getMimeTypes();
    }

    const { ensureMimeTypes } = await import("@triliumnext/highlightjs");
    await ensureMimeTypes(mimeTypes);

    if (!mimeTypeHint) {
        allMimeTypesLoaded = true;
    }
}

/**
 * The language that highlight.js reads `code` as, among those that a code block of a text note
 * offers, as a CKEditor code block language such as `text-x-python`. `null` for code that reads
 * as no language. Of long code, only the head that `getSyntaxHighlightEnd()` allows is read.
 */
export async function detectCodeLanguage(code: string): Promise<string | null> {
    if (!code.trim()) {
        return null;
    }

    const mimeTypes = mime_types.getCodeBlockMimeTypes();
    const { ensureMimeTypes, highlightAuto } = await import("@triliumnext/highlightjs");
    await ensureMimeTypes(mimeTypes);
    // Languages that share a grammar tie, and the first of them in the list wins.
    const languages = mimeTypes.map((mimeType) => normalizeMimeTypeForCKEditor(mimeType.mime));
    return highlightAuto(code.slice(0, getSyntaxHighlightEnd(code)), languages).language ?? null;
}

/**
 * Colors the code that highlight.js highlights as CodeMirror colors it in the theme that
 * `themeName`, an option value, names. Print has a theme of its own, on white.
 */
export async function loadHighlightingTheme(themeName: string) {
    const { applyThemeCss, loadPrintThemeCss } = await import("@triliumnext/highlightjs");
    if (glob.device === "print") {
        applyThemeCss(await loadPrintThemeCss());
        return;
    }

    const [ { loadPreviewTheme }, { buildHighlightJsCss } ] = await Promise.all([
        import("@triliumnext/codemirror/src/code_preview.js"),
        import("@triliumnext/codemirror/src/highlightjs_theme.js")
    ]);
    const theme = await loadPreviewTheme(themeName.slice(CODE_THEME_DEFAULT_PREFIX.length));
    applyThemeCss(buildHighlightJsCss(theme));
}

/** Whether code can be highlighted: its theme is not known until the options have loaded. */
export function isSyntaxHighlightEnabled() {
    return isShare || !!getEffectiveCodeBlockTheme();
}

/**
 * Given a HTML element, tries to extract the `language-` class name out of it.
 *
 * @param el the HTML element from which to extract the language tag.
 * @returns the normalized MIME type (e.g. `text-css` instead of `language-text-css`).
 */
export function extractLanguageFromClassList(el: HTMLElement) {
    const prefix = "language-";
    for (const className of el.classList) {
        if (className.startsWith(prefix)) {
            return className.substring(prefix.length);
        }
    }

    return null;
}
