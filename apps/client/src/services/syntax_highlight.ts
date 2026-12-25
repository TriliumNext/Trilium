import {
    EXTENDED_CODE_BLOCK_DEFAULT_LANGUAGE
} from "@triliumnext/commons/src/lib/content_embeds.js";
import {
    getCodeBlockLanguage, getMimeTypeFromCKEditorLanguage, MIME_TYPE_AUTO
} from "@triliumnext/commons/src/lib/mime_type.js";

import { CODE_BLOCK_OPTIONS } from "../widgets/type_widgets/constants.js";
import { getContentEmbedFlag } from "../widgets/type_widgets/text/content_embed_tools.js";
import { copyText, copyTextWithToast } from "./clipboard_ext.js";
import type { CodePreviewLines } from "./code_note_preview.js";
import { t } from "./i18n.js";
import mime_types, { PLAIN_TEXT_MIME } from "./mime_types.js";
import options from "./options.js";
import { getSourceEmbedTypeByLanguage } from "./source_embeds.js";
import { getEffectiveThemeStyle } from "./theme.js";
import { isShare } from "./utils.js";

/** The option value that names the theme of code blocks, or `""` until the options have loaded. */
export function getEffectiveCodeBlockTheme(): string {
    const { theme, themeMatchesApp, lightTheme, darkTheme } = CODE_BLOCK_OPTIONS;
    if (options.get(themeMatchesApp) !== "true") return options.get(theme) ?? "";
    return options.get(getEffectiveThemeStyle() === "dark" ? darkTheme : lightTheme) ?? "";
}

/**
 * Shows each code block of `container`, rendered text, as a static code preview. On screen, a
 * button copies the code of each, and inline code is copied by a click.
 *
 * @param isChanging whether the content changes as it is typed or streamed. A code block without a
 *     language then stays plain, rather than having one detected on every change.
 */
export async function formatCodeBlocks(container: HTMLElement, isChanging = false) {
    const isPrint = glob.device === "print";
    const previews: Promise<void>[] = [];
    const codeBlocks = container.querySelectorAll<HTMLElement>(
        "pre > code:not(.code-preview-content)");
    for (const code of codeBlocks) {
        const savedLanguage = extractLanguageFromClassList(code);
        // The source of an embed, such as a diagram.
        if (savedLanguage && getSourceEmbedTypeByLanguage(savedLanguage)) continue;

        if (!isPrint) {
            applyCopyToClipboardButton($(code));
        }
        previews.push(showSavedCodeBlock(code, savedLanguage, isChanging));
    }

    if (!isPrint) {
        for (const code of container.querySelectorAll<HTMLElement>("code")) {
            if (!code.closest("pre")) {
                applyInlineCodeCopy($(code));
            }
        }
    }
    await Promise.all(previews);
}

/** Shows `code`, a code block of a note, with the settings that its `<pre>` is saved with. */
async function showSavedCodeBlock(
    code: HTMLElement, savedLanguage: string | null, isChanging: boolean
) {
    normalizeLineBreaks(code);
    const pre = code.parentElement;
    const language = getCodeBlockLanguage(savedLanguage);
    const mime = getMimeTypeFromCKEditorLanguage(language) ?? PLAIN_TEXT_MIME;
    const keepsContent = !!code.firstElementChild
        && (mime === PLAIN_TEXT_MIME || !await hasHighlighter(mime));
    const show = (language: string) => showCodeBlock(code, {
        mime: getMimeTypeFromCKEditorLanguage(language) ?? PLAIN_TEXT_MIME,
        lines: {
            isWrapped: getContentEmbedFlag(pre, "data-code-wrap-lines"),
            hasLineNumbers: getContentEmbedFlag(pre, "data-code-line-numbers")
        },
        keepsContent
    });

    await show(language);
    if (language === MIME_TYPE_AUTO && !keepsContent && !isChanging) {
        // The first detection loads the grammars, and the block shows plain until then.
        const detected = await detectCodeLanguage(code.textContent);
        if (detected) {
            await show(detected);
        }
    }
}

/** Whether CodeMirror has a language that colors code of the MIME type `mime`. */
async function hasHighlighter(mime: string) {
    const { loadPreviewLanguage } = await import("@triliumnext/codemirror/src/code_preview.js");
    return !!await loadPreviewLanguage(mime);
}

/** Replaces each `<br>` in `code`, such as code from a web page, by a line break in its text. */
export function normalizeLineBreaks(code: HTMLElement) {
    for (const lineBreak of code.querySelectorAll("br")) {
        lineBreak.replaceWith("\n");
    }
}

/** How {@link showCodeBlock} shows a code block. */
export interface CodeBlockView {
    /** The MIME type of the language that colors the code. */
    mime: string;
    /** How the block shows its lines, over the options of code blocks. */
    lines?: CodePreviewLines;
    /**
     * Whether the `<code>` keeps its content, such as links and icons, which a preview has no
     * place for, and only gets the look of a preview. Its lines have no numbers then.
     */
    keepsContent?: boolean;
    /** Runs each time the preview replaces the content of the `<code>`. */
    onShown?: () => void;
}

const shownViews = new WeakMap<HTMLElement, CodeBlockView>();
let previewModule: typeof import("./code_note_preview.js") | undefined;

/**
 * Shows the text of `code`, the `<code>` of a code block, as a static code preview: colored by
 * CodeMirror, as the options of code blocks set. The `<pre>` and the `<code>` stay, with their
 * attributes.
 */
export async function showCodeBlock(code: HTMLElement, view: CodeBlockView) {
    const pre = code.parentElement;
    if (!pre) return;

    shownViews.set(code, view);
    const lines = {
        isWrapped: view.lines?.isWrapped ?? options.is(CODE_BLOCK_OPTIONS.wrapLines),
        hasLineNumbers: !view.keepsContent
            && (view.lines?.hasLineNumbers ?? options.is(CODE_BLOCK_OPTIONS.lineNumbers))
    };
    // Before anything waits: what measures the page meanwhile, such as `applyTableScroll()`, has
    // to find the plain code in the place of its preview, or the page scrolls by the difference.
    layOutCode(pre, code, lines);

    // Nothing waits for a task once this has loaded, so a block that shows again, as the preview of
    // a Markdown note does on every key, is there in the next frame.
    previewModule ??= await import("./code_note_preview.js");
    const preview = await previewModule.renderCodeNotePreview(
        code.textContent, view.mime, null, lines, CODE_BLOCK_OPTIONS);
    const content = preview.firstElementChild;
    // A later call can show other code in the same element.
    if (!content || shownViews.get(code) !== view) return;

    for (const { name } of [ ...pre.attributes ]) {
        if (name.startsWith("data-code-theme-")) {
            pre.removeAttribute(name);
        }
    }
    for (const [ name, value ] of Object.entries(preview.dataset)) {
        pre.dataset[name] = value;
    }
    if (!view.keepsContent) {
        code.replaceChildren(...content.childNodes);
    }
    view.onShown?.();
}

/** Gives the plain `code` the lines and the size of its preview, as `renderCodePreview()` does. */
function layOutCode(
    pre: HTMLElement, code: HTMLElement,
    { isWrapped, hasLineNumbers }: Required<CodePreviewLines>
) {
    pre.classList.add("code-preview", CODE_BLOCK_PREVIEW_CLASS);
    pre.classList.toggle("code-preview-wrap", isWrapped);
    pre.classList.toggle("code-preview-no-line-numbers", !hasLineNumbers);
    const lineCount = code.textContent.split("\n").length;
    pre.style.setProperty("--code-preview-digits", String(String(lineCount).length));
    code.classList.add("code-preview-content");
    code.style.tabSize = pre.dataset.codeTabWidth || options.get(CODE_BLOCK_OPTIONS.tabWidth);
}

/** The class of the `<pre>` of a code block that shows a static code preview. */
const CODE_BLOCK_PREVIEW_CLASS = "code-block-preview";

/** Shows the code blocks on the page again, after a change of the options of code blocks. */
export async function refreshCodeBlocks() {
    const codeBlocks = document.querySelectorAll<HTMLElement>(
        `pre.${CODE_BLOCK_PREVIEW_CLASS} > code`);
    await Promise.all([ ...codeBlocks ].map(async (code) => {
        const view = shownViews.get(code);
        if (view) {
            // A copy, which tells this call apart from that of an earlier change.
            await showCodeBlock(code, { ...view });
        }
    }));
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
 * The language that a read-only rendering shows the code block of `source` in: the one that the
 * block is saved with, or one detected in the source, which only the editor can save on the
 * block. Both are CKEditor code block languages.
 */
export async function getShownCodeLanguage(
    savedLanguage: string | null | undefined, source: string
) {
    const language = getCodeBlockLanguage(savedLanguage);
    if (language !== MIME_TYPE_AUTO) {
        return language;
    }
    return await detectCodeLanguage(source) ?? EXTENDED_CODE_BLOCK_DEFAULT_LANGUAGE;
}

/**
 * The language that `code` reads as, among those that a code block of a text note offers, as a
 * CKEditor code block language such as `text-x-python`. `null` for code that reads as no language.
 */
export async function detectCodeLanguage(code: string): Promise<string | null> {
    if (!code.trim()) {
        return null;
    }

    const mimeTypes = mime_types.getCodeBlockMimeTypes();
    const { detectLanguage, loadGrammars } = await import("@triliumnext/highlightjs");
    await loadGrammars(mimeTypes);
    return detectLanguage(code, mimeTypes);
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
