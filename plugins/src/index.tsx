import type { PluginModule } from "@triliumnext/plugin-sdk";
import { SvgSplitEditor, useCallback } from "@triliumnext/plugin-sdk/ui";
import { renderAbc, type TuneObject } from "abcjs";

import { ABC_HIGHLIGHT } from "./highlight";
import { usePlayback } from "./playback";
import { SAMPLES } from "./samples";

function MusicSheet() {
    const playback = usePlayback();
    const { setTune } = playback;
    const renderSvg = useCallback((abc: string) => {
        const { svg, tune } = renderSheet(abc);
        setTune(tune);
        return svg;
    }, [ setTune ]);

    return (
        <SvgSplitEditor
            renderSvg={renderSvg}
            previewActions={[ playback.state === "stopped"
                ? { icon: "bx-play", title: "Play", onClick: playback.play }
                : { icon: "bx-stop", title: "Stop", onClick: playback.stop, active: playback.state === "playing" }
            ]}
            followsColorScheme
            placeholder={"X:1\nT:Title\nK:C\nCDEF GABc|"}
            samples={SAMPLES}
            highlight={ABC_HIGHLIGHT}
        />
    );
}

/** Draws the first tune of the ABC source as an SVG picture, and returns it with the tune that abcjs read. */
function renderSheet(abc: string): { svg: string, tune?: TuneObject } {
    if (!abc.trim()) {
        return { svg: "" };
    }

    // abcjs measures text as it draws, which needs an element that is in the document.
    const stage = document.createElement("div");
    stage.style.cssText = "position: absolute; visibility: hidden; left: -10000px; top: 0;";
    document.body.appendChild(stage);
    try {
        const [ tune ] = renderAbc(stage, abc);
        const svg = stage.querySelector("svg");
        if (!svg) {
            return { svg: "" };
        }

        // The preview scales the picture to its pane, which needs a viewBox and no fixed size.
        const { width, height } = svg.getBoundingClientRect();
        svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
        svg.removeAttribute("width");
        svg.removeAttribute("height");
        svg.removeAttribute("style");
        return { svg: new XMLSerializer().serializeToString(svg), tune };
    } finally {
        stage.remove();
    }
}

export const noteTypes: PluginModule["noteTypes"] = {
    "text/vnd.abc": MusicSheet
};
