import type { PluginModule, PluginNotePrinter } from "@triliumnext/plugin-sdk";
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
        ignoreDrags(svg, tune);
        // Moved, not copied, so that the elements of the tune are the ones on screen.
        element.replaceChildren(svg);
        return tune;
    } finally {
        stage.remove();
    }
}

/** How far the pointer moves, in pixels, before a press counts as a drag of the preview and not a click. */
const DRAG_THRESHOLD = 4;

/**
 * Keeps a drag that starts on a note, which pans the preview, from selecting and playing the note.
 *
 * abcjs remembers the note under a press in `dragTarget` of its engraver and selects it on release,
 * however far the pointer moved in between. The listeners here run in the capture phase, so before
 * those of abcjs, and let the events through, as the preview listens for them to pan.
 */
function ignoreDrags(svg: SVGSVGElement, tune: TuneObject) {
    const engraver = tune.engraver as { dragTarget?: unknown } | undefined;
    let pressedAt: { x: number, y: number } | undefined;
    const position = (event: MouseEvent | TouchEvent) => {
        const point = "touches" in event ? event.touches[0] : event;
        return point && { x: point.clientX, y: point.clientY };
    };

    const onPress = (event: MouseEvent | TouchEvent) => {
        pressedAt = position(event);
        // A release outside the picture leaves the note of the previous press behind.
        if (engraver) engraver.dragTarget = null;
    };
    const onMove = (event: MouseEvent | TouchEvent) => {
        const at = position(event);
        if (!engraver || !pressedAt || !at) return;
        if (Math.hypot(at.x - pressedAt.x, at.y - pressedAt.y) > DRAG_THRESHOLD) {
            engraver.dragTarget = null;
            pressedAt = undefined;
        }
    };

    const options = { capture: true, passive: true };
    svg.addEventListener("mousedown", onPress, options);
    svg.addEventListener("touchstart", onPress, options);
    svg.addEventListener("mousemove", onMove, options);
    svg.addEventListener("touchmove", onMove, options);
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
