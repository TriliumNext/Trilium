import type { PluginModule, PluginNotePrinter } from "@triliumnext/plugin-sdk";
import { SvgSplitEditor, useCallback, useRef, useResource, useState } from "@triliumnext/plugin-sdk/ui";
import { renderAbc, type TuneObject } from "abcjs";

import { usePlayback } from "./playback";
import { SAMPLES } from "./samples";

function MusicSheet() {
    // The sounds come with the plugin. Where Trilium cannot serve them, the tune cannot be played.
    const soundfont = useResource("soundfont");
    // The sheet with the notes that sound marked, while a tune plays. Trilium shows it in place
    // of the picture, and never saves it.
    const [ liveSvg, setLiveSvg ] = useState<string>();
    const sheetRef = useRef<SVGSVGElement | undefined>(undefined);
    const markedRef = useRef<HTMLElement[]>([]);
    const markNotes = useCallback((elements: HTMLElement[] | null) => {
        for (const element of markedRef.current) element.style.color = "";
        markedRef.current = elements ?? [];
        // abcjs draws in `currentColor`. A picture knows no variable of the theme, so the color is read here.
        const color = getComputedStyle(document.documentElement).getPropertyValue("--link-color").trim() || "#d33";
        for (const element of markedRef.current) element.style.color = color;
        const sheet = sheetRef.current;
        setLiveSvg(elements && sheet ? new XMLSerializer().serializeToString(sheet) : undefined);
    }, []);
    const playback = usePlayback(soundfont.status === "installed" ? soundfont.url : undefined, markNotes);
    const { setTune } = playback;
    const renderSvg = useCallback((abc: string) => {
        const { picture, sheet, tune } = renderSheet(abc);
        setTune(tune);
        sheetRef.current = sheet;
        return picture;
    }, [ setTune ]);

    return (
        <SvgSplitEditor
            renderSvg={renderSvg}
            liveSvg={liveSvg}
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
 * that abcjs read, which the playback plays, and the element of the picture, whose notes the
 * tune refers to: it is in no document, and is what the notes that sound are marked in.
 */
function renderSheet(abc: string): { picture: string, sheet?: SVGSVGElement, tune?: TuneObject } {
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
        return { picture: new XMLSerializer().serializeToString(svg), sheet: svg, tune };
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
