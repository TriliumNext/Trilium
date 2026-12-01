import type { PluginModule, PluginNotePrinter } from "@triliumnext/plugin-sdk";
import { SvgSplitEditor, useCallback, useResource } from "@triliumnext/plugin-sdk/ui";
import { renderAbc, type TuneObject } from "abcjs";

import { usePlayback } from "./playback";
import { SAMPLES } from "./samples";

function MusicSheet() {
    // The sounds come with the plugin. Where Trilium cannot serve them, the tune cannot be played.
    const soundfont = useResource("soundfont");
    const playback = usePlayback(soundfont.status === "installed" ? soundfont.url : undefined);
    const { setTune } = playback;
    const renderSvg = useCallback((abc: string) => {
        const { picture, tune } = renderSheet(abc);
        setTune(tune);
        return picture;
    }, [ setTune ]);

    return (
        <SvgSplitEditor
            renderSvg={renderSvg}
            previewActions={[ playback.state === "stopped"
                ? { icon: "bx-play", title: "Play", onClick: playback.play, disabled: !playback.canPlay }
                : { icon: "bx-stop", title: "Stop", onClick: playback.stop, active: playback.state === "playing" }
            ]}
            followsColorScheme
            placeholder={"X:1\nT:Title\nK:C\nCDEF GABc|"}
            samples={SAMPLES}
        />
    );
}

/**
 * Draws the first tune of the ABC source, and returns the picture as SVG markup with the tune
 * that abcjs read, which the playback plays.
 */
function renderSheet(abc: string): { picture: string, tune?: TuneObject } {
    if (!abc.trim()) return { picture: "" };

    // abcjs sizes the element it draws into and measures text as it draws, so it gets an element
    // in the document for the time of the draw.
    const stage = document.createElement("div");
    stage.style.cssText = "position: absolute; visibility: hidden; left: -10000px; top: 0;";
    document.body.appendChild(stage);
    try {
        const [ tune ] = renderAbc(stage, abc);
        const svg = stage.querySelector("svg");
        if (!svg) return { picture: "" };

        // The preview scales the picture to its pane, which needs a viewBox and no fixed size.
        const { width, height } = svg.getBoundingClientRect();
        svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
        svg.removeAttribute("width");
        svg.removeAttribute("height");
        svg.removeAttribute("style");
        return { picture: new XMLSerializer().serializeToString(svg), tune };
    } finally {
        stage.remove();
    }
}

/**
 * Draws the first tune of the note for paper: one picture for the title and one per line of
 * music, each as wide as the page, so that a page break falls between two lines.
 */
const printSheet: PluginNotePrinter = ({ element, content }) => {
    if (!content.trim()) return;

    const sheet = document.createElement("div");
    element.replaceChildren(sheet);
    renderAbc(sheet, content, { oneSvgPerLine: true, responsive: "resize" });
    // abcjs makes the element it draws into an inline block that hides its overflow. A page
    // cannot break inside one, so the whole tune would start on a new page and be cut at its end.
    sheet.removeAttribute("style");
    for (const line of sheet.children) {
        if (line instanceof HTMLElement) line.style.breakInside = "avoid";
    }
};

export const noteTypes: PluginModule["noteTypes"] = {
    "text/vnd.abc": MusicSheet
};

export const print: PluginModule["print"] = {
    "text/vnd.abc": printSheet
};
