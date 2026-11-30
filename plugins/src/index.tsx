import type { PluginModule } from "@triliumnext/plugin-sdk";
import { SvgSplitEditor, useCallback } from "@triliumnext/plugin-sdk/ui";
import { type ClickListener, renderAbc, synth, type TuneObject } from "abcjs";

import { ABC_HIGHLIGHT } from "./highlight";
import { usePlayback } from "./playback";
import { SAMPLES } from "./samples";

function MusicSheet() {
    const playback = usePlayback();
    const { setTune } = playback;
    const renderPreview = useCallback((element: HTMLElement, abc: string) => {
        setTune(renderSheet(element, abc));
    }, [ setTune ]);

    return (
        <SvgSplitEditor
            renderPreview={renderPreview}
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

/**
 * Draws the first tune of the ABC source into `element`, and returns the tune that abcjs read.
 * The tune refers to the elements drawn, which is how the playback marks the notes it plays.
 */
function renderSheet(element: HTMLElement, abc: string): TuneObject | undefined {
    if (!abc.trim()) {
        element.replaceChildren();
        return undefined;
    }

    // abcjs sizes the element it draws into and measures text as it draws, so it gets an element
    // of its own in the document, outside the zoom of the preview.
    const stage = document.createElement("div");
    stage.style.cssText = "position: absolute; visibility: hidden; left: -10000px; top: 0;";
    document.body.appendChild(stage);
    try {
        // A click on a note selects it, which abcjs draws, and plays it.
        const playNote: ClickListener = (note) => {
            if (!note.midiPitches) return;
            synth.playEvent(note.midiPitches, note.midiGraceNotePitches, tune.millisecondsPerMeasure())
                .catch((e) => console.error("The note could not be played", e));
        };
        const [ tune ] = renderAbc(stage, abc, { clickListener: playNote });
        // Gives each note the pitches that `playNote` reads.
        tune.setUpAudio({});
        const svg = stage.querySelector("svg");
        if (!svg) {
            element.replaceChildren();
            return undefined;
        }

        // The preview scales the picture to its pane, which needs a viewBox and no fixed size.
        const { width, height } = svg.getBoundingClientRect();
        svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
        svg.removeAttribute("width");
        svg.removeAttribute("height");
        svg.removeAttribute("style");
        // Moved, not copied, so that the elements of the tune are the ones on screen.
        element.replaceChildren(svg);
        return tune;
    } finally {
        stage.remove();
    }
}

export const noteTypes: PluginModule["noteTypes"] = {
    "text/vnd.abc": MusicSheet
};
