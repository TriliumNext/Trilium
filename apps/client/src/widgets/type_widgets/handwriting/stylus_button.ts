import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

import { isMobileApp } from "../../../services/utils";
import type { CssRect } from "./boox_ink";

export interface StylusButtonPlugin {
    /** Sets where a pen stroke that starts with the side button held reaches the page as an eraser. */
    setPapers(options: { papers: CssRect[], dpr: number }): Promise<void>;
}

const PLUGIN_NAME = "StylusButton";

let plugin: StylusButtonPlugin | undefined | null;
/** The paper of every open handwriting note that can be erased on, hidden tabs included. */
const papers = new Set<HTMLElement>();
let frame: number | undefined;
let lastSent = "";

/** The plugin of the Android app, or `undefined` elsewhere. */
export function getStylusButtonPlugin(): StylusButtonPlugin | undefined {
    if (plugin === undefined) {
        const capacitor = window.Capacitor;
        plugin = null;
        if (capacitor && isMobileApp() && capacitor.isPluginAvailable?.(PLUGIN_NAME)) {
            const registered = capacitor.Plugins?.[PLUGIN_NAME] ?? capacitor.registerPlugin?.(PLUGIN_NAME);
            plugin = (registered as StylusButtonPlugin | undefined) ?? null;
        }
    }
    return plugin ?? undefined;
}

/**
 * Lets the side button of a pen erase on the paper while `active`. Chromium on Android keeps such a
 * stroke for text selection, so the app turns it into an eraser stroke before the WebView gets it.
 */
export function useStylusButtonEraser(
    plugin: StylusButtonPlugin | undefined, paperRef: RefObject<HTMLElement | null>, active: boolean
) {
    useEffect(() => {
        const paper = paperRef.current;
        if (!plugin || !paper || !active) return;
        const schedule = () => scheduleSend(plugin);
        const resizeObserver = new ResizeObserver(schedule);
        resizeObserver.observe(paper);
        // What opens over the note, such as the note tree or a dialog, shows by a change of class.
        const coverObserver = new MutationObserver(schedule);
        coverObserver.observe(document.body, {
            childList: true, subtree: true, attributes: true, attributeFilter: [ "class" ]
        });
        const abort = new AbortController();
        const options = { signal: abort.signal, capture: true };
        document.addEventListener("scroll", schedule, options);
        document.addEventListener("transitionend", schedule, options);
        papers.add(paper);
        schedule();
        return () => {
            resizeObserver.disconnect();
            coverObserver.disconnect();
            abort.abort();
            papers.delete(paper);
            schedule();
        };
    }, [ plugin, paperRef, active ]);
}

/** Sends the shown papers on the next animation frame, if they changed. */
function scheduleSend(plugin: StylusButtonPlugin) {
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
        frame = undefined;
        const options = {
            papers: [ ...papers ].filter(isUncovered).map((paper) => {
                const { left, top, width, height } = paper.getBoundingClientRect();
                return { x: left, y: top, width, height };
            }),
            dpr: window.devicePixelRatio || 1
        };
        const json = JSON.stringify(options);
        if (json === lastSent) return;
        lastSent = json;
        plugin.setPapers(options).catch((e: unknown) => console.warn("Stylus button: setPapers failed", e));
    });
}

/** Whether `paper` is shown with nothing over its middle. */
function isUncovered(paper: HTMLElement) {
    const { left, top, width, height } = paper.getBoundingClientRect();
    if (!width || !height) return false;
    const topmost = document.elementFromPoint(left + width / 2, top + height / 2);
    return topmost !== null && (paper.parentElement ?? paper).contains(topmost);
}
