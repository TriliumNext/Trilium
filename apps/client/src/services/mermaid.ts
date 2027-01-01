import {
    getMermaidConfig as getSharedMermaidConfig, type MermaidTheme, parseMermaidTheme
} from "@triliumnext/commons/src/lib/mermaid_config.js";
import type { InitializeConfig } from "@mermaid-js/mermaid-max";

/** The Mermaid configuration in `theme`, or else in the `--mermaid-theme` of the page. */
export function getMermaidConfig(
    theme = getMermaidTheme(document.documentElement)
): InitializeConfig {
    return getSharedMermaidConfig(theme);
}

/**
 * The `--mermaid-theme` that applies at `element`, such as the one a presentation sets on its
 * shadow host, or the page's one for a detached element.
 */
export function getMermaidTheme(element: Element) {
    const styledElement = element.isConnected ? element : document.documentElement;
    const style = window.getComputedStyle(styledElement);
    return parseMermaidTheme(style.getPropertyValue("--mermaid-theme"));
}

/** Loads Mermaid with the Font Awesome icons that labels name, as in `fa:fa-car`. */
export async function loadMermaid() {
    const { default: mermaid } = await import("@mermaid-js/mermaid-max");
    const loader = async () => (await import("@iconify-json/fa-solid/icons.json")).default;
    mermaid.registerIconPacks([ { name: "fa", loader }, { name: "fas", loader } ]);
    return mermaid;
}

let renderId = 0;

/**
 * Renders the Mermaid `source` to an SVG string in `theme` (by default the page's), or `""` for
 * empty source. Throws on bad syntax.
 */
export async function renderMermaidSvg(source: string, theme?: MermaidTheme) {
    if (!source.trim()) {
        return "";
    }

    const mermaid = await loadMermaid();
    mermaid.initialize({ ...getMermaidConfig(theme), startOnLoad: false });

    renderId++;
    const { svg } = await mermaid.render(`mermaid-graph-${renderId}`, source);
    return postprocessMermaidSvg(svg);
}

/**
 * Processes the output of a Mermaid SVG render before it should be delivered to the user.
 *
 * <p>
 * Currently this fixes <br> to <br/> and replaces named HTML entities like &nbsp; with their
 * numeric equivalents, both of which would otherwise cause invalid XML when the SVG is saved
 * as an attachment.
 *
 * @param svg the Mermaid SVG to process.
 * @returns the processed SVG.
 */
export function postprocessMermaidSvg(svg: string) {
    return svg
        .replaceAll(/<br\s*>/ig, "<br/>")
        .replaceAll(/&nbsp;/g, "&#160;");
}
