import type { PluginModule } from "@triliumnext/plugin-sdk";
import { SvgSplitEditor } from "@triliumnext/plugin-sdk/ui";
import { renderAbc } from "abcjs";

import { ABC_HIGHLIGHT } from "./highlight";
import { SAMPLES } from "./samples";

function MusicSheet() {
    return <SvgSplitEditor renderSvg={renderSheet} placeholder={"X:1\nT:Title\nK:C\nCDEF GABc|"} samples={SAMPLES} highlight={ABC_HIGHLIGHT} />;
}

/** Draws the first tune of the ABC source as an SVG picture. */
function renderSheet(abc: string) {
    if (!abc.trim()) {
        return "";
    }

    // abcjs measures text as it draws, which needs an element that is in the document.
    const stage = document.createElement("div");
    stage.style.cssText = "position: absolute; visibility: hidden; left: -10000px; top: 0;";
    document.body.appendChild(stage);
    try {
        renderAbc(stage, abc);
        const svg = stage.querySelector("svg");
        if (!svg) {
            return "";
        }

        // The preview scales the picture to its pane, which needs a viewBox and no fixed size.
        const { width, height } = svg.getBoundingClientRect();
        svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
        svg.removeAttribute("width");
        svg.removeAttribute("height");
        svg.removeAttribute("style");
        return new XMLSerializer().serializeToString(svg);
    } finally {
        stage.remove();
    }
}

export const noteTypes: PluginModule["noteTypes"] = {
    "text/vnd.abc": MusicSheet
};
