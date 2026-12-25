import "katex/contrib/mhchem";
import "./katex.scss";

import { KATEX_MACROS } from "@triliumnext/commons/src/lib/katex_macros.js";
import katex, { type KatexOptions, type TrustContext } from "katex";
import autoRender, { type RenderMathInElementOptions } from "katex/contrib/auto-render";

import { canOpenUrl } from "../utils/url.js";
import { isAllowedDataAttribute, sanitizeClassNames, sanitizeStyle } from "./sanitize_content.js";

/**
 * KaTeX that renders HTML only. A `<math>` element makes Chromium load its MathML stylesheet, and
 * with the sibling rules in it, Chromium restyles the whole note on every inserted block.
 */
const math: typeof katex = { ...katex, render };
export default math;

/** KaTeX's `renderMathInElement()`, with HTML output and each `span.math-tex` labelled. */
export function renderMathInElement(container: HTMLElement, options?: RenderMathInElementOptions) {
    const formulas = [ container, ...container.querySelectorAll<HTMLElement>("span.math-tex") ]
        .filter((element) => element.matches("span.math-tex") && !element.querySelector(".katex"))
        .map((element) => ({ element, tex: stripDelimiters(element.textContent) }));
    autoRender(container, { ...options, output: "html" });
    for (const { element, tex } of formulas) {
        labelFormula(element, tex);
    }
}

/**
 * Renders the formulas of rendered note content, with Trilium's macros. An invalid formula shows
 * as an inline red error, with the parse message as its tooltip, as in the editor.
 */
export function renderFormulas(container: HTMLElement) {
    // KaTeX can change the macros it is given (`\gdef`), so it gets a copy.
    renderMathInElement(container, {
        trust: isTrustedCommand, throwOnError: false, macros: { ...KATEX_MACROS }
    });
}

/**
 * Whether a formula of a note can use a command that KaTeX asks about, such as `\href` or
 * `\htmlStyle`. Formulas render after `sanitizeNoteContentHtml()`, so its rules apply here too.
 */
export function isTrustedCommand(context: TrustContext): boolean {
    switch (context.command) {
        case "\\href":
        case "\\url":
        case "\\includegraphics":
            return canOpenUrl(context.url);
        case "\\htmlClass":
            return sanitizeClassNames(context.class) === context.class;
        case "\\htmlStyle":
            return sanitizeStyle(context.style) === context.style;
        case "\\htmlData":
            return Object.keys(context.attributes).every(isAllowedDataAttribute);
        case "\\htmlId":
            return true;
        default:
            return false;
    }
}

function render(tex: string, element: HTMLElement, options?: KatexOptions) {
    katex.render(tex, element, { ...options, output: "html" });
    labelFormula(element, tex);
}

/** KaTeX marks its HTML output `aria-hidden`, so the formula is labelled with its TeX source. */
function labelFormula(element: Element, tex: string) {
    const formula = element.querySelector(".katex");
    formula?.setAttribute("role", "img");
    formula?.setAttribute("aria-label", tex);
}

/** The TeX of a formula stored as `\(…\)` or `\[…\]`. */
function stripDelimiters(source: string) {
    return source.trim().replace(/^\\[([]|\\[)\]]$/g, "").trim();
}
