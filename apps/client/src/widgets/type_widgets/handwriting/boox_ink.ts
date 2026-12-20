import type { RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

import { isMobileApp } from "../../../services/utils";
import type InkSurface from "./ink_surface";
import type { PenStyle, SurfaceMode } from "./ink_surface";

/** A rectangle in CSS pixels of the viewport. */
export interface CssRect {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** What `BooxInkPlugin.configure()` takes. */
export interface BooxInkConfig {
    /** Whether the firmware draws the pen right now. */
    enabled: boolean;
    /** The paper, where the firmware draws. */
    limit: CssRect;
    /** The controls over the paper, where the pen presses instead of writing. */
    exclude: CssRect[];
    style: {
        /** The width of the stroke at the current zoom, in CSS pixels. */
        width: number;
        /**
         * The color as `#rrggbb`, opaque: the firmware draws a translucent one as nothing, and
         * blends a highlighter's itself.
         */
        color: string;
        highlighter: boolean;
        /** Whether the width follows the pressure. */
        pressure: boolean;
    };
    dpr: number;
    /** How long after the pen lifts the firmware ink gives way to the page's stroke, in ms. */
    refreshMs: number;
}

export interface BooxInkPlugin {
    configure(config: BooxInkConfig): Promise<void>;
    refresh(options: { rect?: CssRect, dpr: number }): Promise<void>;
    /** Shows the page's version of the stroke being written and leaves the rest of it to the page. */
    handOverStroke(): Promise<void>;
    stop(): Promise<void>;
}

const PLUGIN_NAME = "BooxInk";
const PEN_UP_REFRESH_MS = 600;
/** The room kept around a control over the paper, in CSS pixels. */
const EXCLUDE_MARGIN = 8;
/** The controls over the paper that the pen operates rather than writes on. */
const EXCLUDED_SELECTORS = ".handwriting-toolbar, .handwriting-rail, .handwriting-box-bar,"
    + " .handwriting-bottom-start, .handwriting-zoom, .handwriting-technical-info";

/** What opens over the note and takes the pen: a menu or panel of a dropdown, or a dialog. */
const COVER_SELECTORS = ".tn-dropdown-portal, .dropdown-menu.show, .modal.show";

let plugin: BooxInkPlugin | undefined | null;
/** Every bridge of an open handwriting note, shown or hidden in another tab. */
const bridges = new Set<BooxInkBridge>();
/** The bridge that configures the plugin, which has one region and one pen for the whole app. */
let owner: BooxInkBridge | undefined;

/**
 * The firmware ink plugin of the mobile app, which the shell registers on an Onyx
 * device only, or `undefined` elsewhere.
 */
export function getBooxInkPlugin(): BooxInkPlugin | undefined {
    if (plugin === undefined) {
        const capacitor = window.Capacitor;
        plugin = null;
        if (capacitor && isMobileApp() && capacitor.isPluginAvailable?.(PLUGIN_NAME)) {
            const registered = capacitor.Plugins?.[PLUGIN_NAME]
                ?? capacitor.registerPlugin?.(PLUGIN_NAME);
            plugin = (registered as BooxInkPlugin | undefined) ?? null;
        }
    }
    return plugin ?? undefined;
}

/**
 * Connects the shown surface of a handwriting note to the Boox firmware ink, when `plugin` is
 * there. Returns the bridge, for the surface's mode and the theme to reach it.
 */
export function useBooxInk(
    plugin: BooxInkPlugin | undefined, surface: InkSurface | undefined,
    container: HTMLElement | null, paperRef: RefObject<HTMLElement | null>, active: boolean
): RefObject<BooxInkBridge | undefined> {
    const bridgeRef = useRef<BooxInkBridge | undefined>(undefined);
    useEffect(() => {
        const paper = paperRef.current;
        if (!plugin || !surface || !container || !paper) return;
        const bridge = new BooxInkBridge(plugin, container, paper, surface);
        bridgeRef.current = bridge;
        return () => {
            bridge.destroy();
            bridgeRef.current = undefined;
        };
    }, [ plugin, surface, container, paperRef ]);
    // The pen's look, the zoom and the controls over the paper follow every render of the note,
    // and the bridge sends only what changed.
    useEffect(() => bridgeRef.current?.update(active));
    return bridgeRef;
}

/**
 * Keeps `BooxInkPlugin` told where and how the pen writes on a handwriting note: the paper's place,
 * the controls over it, the pen's look, and whether a stroke is what the pen does right now. Each
 * change is sent once per animation frame, and only when something differs from the last one.
 *
 * Each open handwriting note has a bridge, hidden tabs included. Only the owner, a bridge whose
 * paper is shown, configures or stops the plugin; a hidden paper has no size.
 */
export class BooxInkBridge {

    private mode: SurfaceMode = "idle";
    private active = false;
    private frame: number | undefined;
    private lastSent = "";
    private readonly resizeObserver: ResizeObserver;
    private readonly coverObserver: MutationObserver;
    private readonly abort = new AbortController();

    /**
     * @param container the widget, which holds the controls over the paper.
     * @param paper the element of `surface`, where the firmware draws.
     */
    constructor(
        private plugin: BooxInkPlugin, private container: HTMLElement, private paper: HTMLElement,
        private surface: InkSurface
    ) {
        this.resizeObserver = new ResizeObserver(() => this.schedule());
        this.resizeObserver.observe(paper);
        this.coverObserver = new MutationObserver(() => this.schedule());
        this.coverObserver.observe(document.body, {
            childList: true, subtree: true, attributes: true, attributeFilter: [ "class" ]
        });
        const { signal } = this.abort;
        document.addEventListener("visibilitychange", () => this.schedule(), { signal });
        window.addEventListener("scroll", () => this.schedule(), { signal, capture: true });
        bridges.add(this);
    }

    /** Sets whether the pen writes: the pen or highlighter is the tool and the note is editable. */
    update(active: boolean) {
        this.active = active;
        this.schedule();
    }

    setMode(mode: SurfaceMode) {
        this.mode = mode;
        this.schedule();
    }

    /**
     * Hands the stroke being written over to the page, as when a hold makes a shape of it: the
     * firmware's ink of it gives way to the shape while the pen is still down.
     */
    handOverStroke() {
        if (owner !== this) return;
        this.plugin.handOverStroke()
            .catch((e: unknown) => console.warn("Boox ink: handOverStroke failed", e));
    }

    destroy() {
        if (this.frame !== undefined) cancelAnimationFrame(this.frame);
        this.resizeObserver.disconnect();
        this.coverObserver.disconnect();
        this.abort.abort();
        bridges.delete(this);
        if (owner !== this) return;
        owner = undefined;
        this.plugin.stop().catch((e: unknown) => console.warn("Boox ink: stop failed", e));
        scheduleOthers(this);
    }

    /** Sends the configuration on the next animation frame, if it changed. */
    schedule() {
        if (this.frame !== undefined) return;
        this.frame = requestAnimationFrame(() => {
            this.frame = undefined;
            this.send();
        });
    }

    private send() {
        const paper = toCssRect(this.paper.getBoundingClientRect());
        const shown = paper.width > 0 && paper.height > 0;
        if (owner !== this) {
            if (!shown || isShown(owner)) return;
            // Another bridge configured the plugin since this one last did.
            owner = this;
            this.lastSent = "";
        }
        const visible = document.visibilityState === "visible";
        const cover = document.querySelector(COVER_SELECTORS);
        const config = buildBooxInkConfig({
            active: this.active && visible && shown,
            covered: cover !== null,
            mode: this.mode,
            paper,
            excluded: collectExcludedRects(this.container, this.surface.boxHost),
            style: this.surface.getPenStyle(),
            dpr: window.devicePixelRatio || 1
        });
        const json = JSON.stringify(config);
        if (json === this.lastSent) return;
        this.lastSent = json;
        const { limit, style } = config;
        console.info(`Boox ink: configure enabled=${config.enabled} active=${this.active}`
            + ` visible=${visible} mode=${this.mode} cover=${cover ? cover.className : "none"}`
            + ` paper=${limit.x},${limit.y} ${limit.width}x${limit.height} exclude=${config.exclude.length}`
            + ` width=${style.width} color=${style.color} highlighter=${style.highlighter}`);
        this.plugin.configure(config)
            .catch((e: unknown) => console.warn("Boox ink: configure failed", e));
        if (!shown) {
            // The firmware is off; a note shown in another tab takes the plugin.
            owner = undefined;
            this.lastSent = "";
            scheduleOthers(this);
        }
    }

    get isPaperShown() {
        const rect = this.paper.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
    }

}

function isShown(bridge: BooxInkBridge | undefined) {
    return bridge?.isPaperShown ?? false;
}

function scheduleOthers(except: BooxInkBridge) {
    for (const bridge of bridges) {
        if (bridge !== except) bridge.schedule();
    }
}

interface BooxInkInput {
    active: boolean;
    /** Whether a menu or a dialog is open over the note. */
    covered: boolean;
    mode: SurfaceMode;
    paper: CssRect;
    excluded: CssRect[];
    style: PenStyle;
    dpr: number;
}

/** The configuration the plugin takes for the state `input` of the surface. */
export function buildBooxInkConfig(input: BooxInkInput): BooxInkConfig {
    const { style } = input;
    return {
        enabled: input.active && !input.covered && (input.mode === "idle" || input.mode === "draw"),
        limit: roundRect(input.paper),
        exclude: input.excluded
            .filter((rect) => rect.width > 0 && rect.height > 0)
            .map((rect) => roundRect(inflateRect(rect, EXCLUDE_MARGIN))),
        style: {
            width: Math.round(style.width * 100) / 100,
            color: toHexColor(style.color) ?? "#000000",
            highlighter: style.highlighter,
            pressure: style.pressure
        },
        dpr: input.dpr,
        refreshMs: PEN_UP_REFRESH_MS
    };
}

/** The rectangles of the controls over the paper in `container` and of the boxes in `boxHost`. */
export function collectExcludedRects(container: HTMLElement, boxHost: HTMLElement): CssRect[] {
    const controls = container.querySelectorAll<HTMLElement>(EXCLUDED_SELECTORS);
    const elements = [ ...controls, ...boxHost.children ];
    return elements
        .map((element) => element.getBoundingClientRect())
        .filter((rect) => rect.width > 0 && rect.height > 0)
        .map(toCssRect);
}

/** `color` as `#rrggbb`, from a hex or an `rgb()` CSS color, or `undefined` for another form. */
export function toHexColor(color: string): string | undefined {
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
    if (hex) {
        const digits = hex[1].length === 3 ? [ ...hex[1] ].map((d) => d + d).join("") : hex[1];
        return `#${digits.toLowerCase()}`;
    }
    const rgb = /^rgba?\(\s*(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)/i.exec(color.trim());
    if (!rgb) return undefined;
    const channels = rgb.slice(1, 4).map((channel) => Math.min(255, Number(channel)));
    return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}

function toCssRect(rect: DOMRect): CssRect {
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
}

function inflateRect(rect: CssRect, margin: number): CssRect {
    return {
        x: rect.x - margin, y: rect.y - margin,
        width: rect.width + 2 * margin, height: rect.height + 2 * margin
    };
}

function roundRect(rect: CssRect): CssRect {
    const x = Math.floor(rect.x);
    const y = Math.floor(rect.y);
    const width = Math.ceil(rect.x + rect.width) - x;
    const height = Math.ceil(rect.y + rect.height) - y;
    return { x, y, width, height };
}
