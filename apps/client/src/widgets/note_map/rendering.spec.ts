import type ForceGraph from "force-graph";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { IconGlyph } from "../../services/icon_glyphs";
import type { NoteMapLinkObject, NoteMapNodeObject } from "./data";
import { HOVER_FADE_MS } from "./interaction";
import { type CssData, setupRendering } from "./rendering";

const CSS_DATA: CssData = {
    fontFamily: "Inter",
    textColor: "#111111",
    mutedTextColor: "#808080",
    backgroundColor: "#ffffff",
    anchorColor: "#0000aa",
    anchorIconColor: "#eeeeee",
    accentColor: "#aa0000"
};

/** What `CSS_DATA.mutedTextColor` is at rest and dimmed: the alpha is 255 and 0.15 * 255. */
const RESTING_LINK = "#808080ff";
const DIMMED_LINK = "#80808026";

describe("setupRendering", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        // happy-dom has no canvas, and the map asks one what a color name stands for.
        vi.spyOn(HTMLCanvasElement.prototype, "getContext")
            .mockReturnValue(createColorResolver({ red: "#ff0000" }));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    describe("notes", () => {
        it("fills the root, a plain note and a colored note each in their own color", () => {
            const map = setup();
            const { ops } = map.drawFrame(1);

            const radii = ops.filter((op) => op.name === "arc").map((op) => op.args[2]);
            expect(radii).toEqual([ 9.6, 6.4, 4, 4 ].map((radius) => expect.closeTo(radius)));
            expect(dotColors(ops)).toEqual([ "#aa0000", "#0000aa", "red", "#0000aa" ]);
            // Only a root that keeps a color of its own needs a ring to be told apart.
            expect(ringColors(ops)).toEqual([]);

            const coloredRoot = setup({ mapRootId: "colored" });
            const drawn = coloredRoot.drawFrame(2).ops;
            expect(dotColors(drawn)).toEqual([ "#0000aa", "#0000aa", "red", "#0000aa" ]);
            expect(ringColors(drawn)).toEqual([ "#aa0000" ]);
            const ring = drawn.filter((op) => op.name === "arc").at(3);
            // The ring is 2px wide on screen and lies outside the dot, whose radius is 4.
            expect(ring?.state.lineWidth).toBe(1);
            expect(ring?.args[2]).toBe(4.5);
        });

        it("draws squares of the same area when zoomed out, and dots from a zoom of 0.8", () => {
            const map = setup();
            const squares = map.drawFrame(0.79).ops.filter((op) => op.name === "fillRect");
            expect(squares).toHaveLength(4);
            const [ , , width, height ] = squares[0].args;
            expect(Number(width) * Number(height)).toBeCloseTo(Math.PI * 9.6 ** 2);

            const dots = map.drawFrame(0.8).ops;
            expect(dots.some((op) => op.name === "fillRect")).toBe(false);
            expect(dots.filter((op) => op.name === "arc")).toHaveLength(4);
        });

        it("shows the labels of smaller notes the further the map is zoomed in", () => {
            const map = setup();
            expect(texts(map.drawFrame(0.3).ops)).toEqual([]);
            expect(texts(map.drawFrame(1).ops)).toEqual([ "Root" ]);
            expect(texts(map.drawFrame(1.5).ops)).toEqual([ "Root", "Near" ]);
            expect(texts(map.drawFrame(2.5).ops)).toEqual([ "Root", "Near", "Colored", "Far" ]);
        });

        it("writes the label of the root in bold, over a shadow that suits the theme", () => {
            const light = setup().drawFrame(1.5).ops.filter((op) => op.name === "fillText");
            expect(light[0].state.font).toMatch(/^bold [\d.]+px Inter$/);
            expect(light[1].state.font).toMatch(/^[\d.]+px Inter$/);
            expect(light[0].state).toMatchObject({
                fillStyle: "#111111", shadowColor: "rgba(255, 255, 255, 0.9)"
            });
            // The label stands under the dot, clear of its radius.
            expect(light[0].args[1]).toBe(0);
            expect(light[0].args[2]).toBeGreaterThan(9.6);

            const dark = setup({ themeStyle: "dark" }).drawFrame(1.5).ops
                .filter((op) => op.name === "fillText");
            expect(dark[0].state.shadowColor).toBe("rgba(0, 0, 0, 0.85)");
        });

        it("draws the icon in the font of its pack, in the color that goes with the note", () => {
            const iconGlyphs = new Map<string, IconGlyph>([
                [ "bx bx-root", { fontFamily: "boxicons", content: "R" } ],
                [ "my-pack star", { fontFamily: "my-pack", content: "S" } ]
            ]);
            const nodes = createNodes();
            nodes[0].icon = "bx bx-root";
            nodes[1].icon = "my-pack star";

            const icons = (zoom: number) => setup({ nodes, iconGlyphs }).drawFrame(zoom).ops
                .filter((op) => op.name === "fillText" && /^[RS]$/.test(String(op.args[0])))
                .map((op) => [ op.args[0], op.state.font, op.state.fillStyle ]);

            expect(icons(7)).toEqual([
                [ "R", "12px boxicons", "#ffffff" ],
                [ "S", "8px my-pack", "#eeeeee" ]
            ]);
            // The dot of the smaller note is too small on screen to hold an icon, then both are.
            expect(icons(1)).toEqual([ [ "R", "12px boxicons", "#ffffff" ] ]);
            expect(icons(0.7)).toEqual([]);
        });

        it("draws a note at a coordinate of 0 but not one without a place or out of view", () => {
            const nodes = createNodes();
            nodes[1].x = undefined;
            nodes[3].x = 5000;
            const map = setup({ nodes });

            const dots = map.drawFrame(1).ops.filter((op) => op.name === "arc");
            expect(dots.map((op) => op.args[0])).toEqual([ 0, 0 ]);

            nodes[1].x = 40;
            nodes[3].x = 60;
            expect(map.drawFrame(1).ops.filter((op) => op.name === "arc")).toHaveLength(4);
        });
    });

    describe("tooltip", () => {
        it("shows an escaped title only while the label does not show it in full", () => {
            const nodes = createNodes();
            nodes[0].name = "A < B";
            nodes[1].name = "W".repeat(200);
            const map = setup({ nodes });

            // Not drawn yet, so nothing of the title is on the map.
            expect(map.graph.tooltip(nodes[0])).toBe("A &lt; B");

            const labels = texts(map.drawFrame(1.5).ops);
            expect(labels[0]).toBe("A < B");
            expect(labels[1]).toMatch(/^W+…$/);
            expect(labels[1].length).toBeLessThan(50);
            expect(map.graph.tooltip(nodes[0])).toBe("");
            expect(map.graph.tooltip(nodes[1])).toBe("W".repeat(200));

            // Zoomed out, the label is no longer drawn.
            map.graph.zoomTo(0.2);
            expect(map.graph.tooltip(nodes[0])).toBe("A &lt; B");
        });
    });

    describe("relations", () => {
        it("draws lines in the muted color, with arrowheads and names only when zoomed in", () => {
            const map = setup();
            const far = map.drawFrame(0.5).ops;
            expect(linkStrokes(far)).toEqual([ RESTING_LINK ]);
            expect(texts(far)).not.toContain("relates");

            // Each chevron is stroked as part of one path per color, a filled arrowhead on its own.
            expect(linkStrokes(map.drawFrame(1).ops)).toEqual([ RESTING_LINK, RESTING_LINK ]);

            const near = map.drawFrame(5).ops;
            expect(linkStrokes(near)).toEqual([ RESTING_LINK ]);
            expect(near.filter((op) => op.name === "fill" && op.state.fillStyle === RESTING_LINK))
                .toHaveLength(2);
            expect(texts(near)).toEqual(expect.arrayContaining([ "relates", "mentions" ]));
            expect(texts(map.drawFrame(4.9).ops)).not.toContain("relates");
        });

        it("draws no relation before the first zoom, nor a name with an end not placed yet", () => {
            const nodes = createNodes();
            const map = setup({ nodes });
            const { ctx, ops } = createContext();
            map.graph.beginFrame(ctx);
            expect(ops).toEqual([]);

            nodes[1].y = undefined;
            const names = texts(map.drawFrame(5).ops);
            expect(names).not.toContain("relates");
            expect(names).toContain("mentions");
        });

        it("keeps the name of a relation upright, whichever way the relation runs", () => {
            const nodes = createNodes();
            const map = setup({ nodes, links: [
                { id: "right", source: nodes[0], target: nodes[1], name: "right" },
                { id: "left", source: nodes[1], target: nodes[0], name: "left" },
                { id: "unresolved", source: "root", target: "near", name: "unresolved" }
            ] });
            const ops = map.drawFrame(5).ops;

            const names = ops.filter((op) => [ "right", "left" ].includes(String(op.args[0])));
            const rotations = ops.filter((op) => op.name === "rotate")
                .map((op) => Number(op.args[0]));
            expect(ops.filter((op) => op.name === "translate").map((op) => op.args))
                .toEqual([ [ 20, 0 ], [ 20, 0 ] ]);
            // A turn of 0 or of a full circle, never of half of one, which is upside down.
            expect(rotations.map((angle) => Math.cos(angle))).toEqual([ 1, 1 ]);
            // The two names ride on opposite sides of the line.
            expect(names[0].args[2]).toBe(-Number(names[1].args[2]));
            expect(texts(ops)).not.toContain("unresolved");
        });

        it("leaves out the names of relations out of view", () => {
            const nodes = createNodes();
            const map = setup({ nodes });
            expect(texts(map.drawFrame(5).ops)).toContain("mentions");
            nodes[3].x = 10_000;
            nodes[2].x = 10_000;
            expect(texts(map.drawFrame(5).ops)).not.toContain("mentions");
        });
    });

    describe("hover", () => {
        it("lights the relations of the hovered note and fades what it is not linked to", () => {
            const map = setup();
            const [ root, near ] = map.nodes;
            map.graph.hover(near);
            vi.advanceTimersByTime(HOVER_FADE_MS);

            const { ops } = map.drawFrame(1);
            expect(linkStrokes(ops)).toEqual([
                "#0000aaff", DIMMED_LINK, "#0000aaff", DIMMED_LINK
            ]);
            const lineWidths = ops.filter((op) => op.name === "stroke").slice(0, 2)
                .map((op) => op.state.lineWidth);
            expect(lineWidths).toEqual([ 3, 0.4 ]);
            expect(dotAlphas(ops)).toEqual([ 1, 1, 0.15, 0.15 ]);

            // The same relation takes the color of whichever end is hovered.
            map.graph.hover(root);
            vi.advanceTimersByTime(HOVER_FADE_MS);
            expect(linkStrokes(map.drawFrame(1).ops)[0]).toBe("#aa0000ff");

            map.graph.hover(null);
            vi.advanceTimersByTime(HOVER_FADE_MS);
            const rested = map.drawFrame(1).ops;
            expect(linkStrokes(rested)).toEqual([ RESTING_LINK, RESTING_LINK ]);
            expect(dotAlphas(rested)).toEqual([ 1, 1, 1, 1 ]);
        });

        it("passes through the colors between, resolving the name of a note's own color", () => {
            const map = setup();
            map.graph.hover(map.nodes[2]);
            vi.advanceTimersByTime(HOVER_FADE_MS / 2);

            const { ops } = map.drawFrame(1);
            // Halfway from the muted gray to red, and halfway from opaque to dimmed.
            expect(linkStrokes(ops).slice(0, 2).sort()).toEqual([ "#80808093", "#c04040ff" ]);
            expect(dotAlphas(ops)[0]).toBeCloseTo(0.575);

            vi.advanceTimersByTime(HOVER_FADE_MS);
            expect(linkStrokes(map.drawFrame(1).ops)).toContain("#ff0000ff");
        });

        it("keeps the canvas painting for the length of the fade only", () => {
            const { graph } = setup();
            graph.hover(graphNode("other"));
            expect(graph.autoPauseRedraw).toHaveBeenLastCalledWith(false);
            vi.advanceTimersByTime(HOVER_FADE_MS);
            expect(graph.autoPauseRedraw).toHaveBeenLastCalledWith(false);
            vi.advanceTimersByTime(100);
            expect(graph.autoPauseRedraw).toHaveBeenLastCalledWith(true);
        });

        it("finds a note over its whole area, and nothing for one without an ID", () => {
            const { graph, nodes } = setup();
            const { ctx, ops } = createContext();
            graph.paintPointerArea(nodes[1], "#010203", ctx);
            expect(ops.map((op) => op.name)).toEqual([ "beginPath", "arc", "fill" ]);
            expect(ops[1]).toMatchObject({
                args: [ 40, 0, 8, 0, 2 * Math.PI, false ], state: { fillStyle: "#010203" }
            });

            ops.length = 0;
            graph.paintPointerArea(graphNode(""), "#010203", ctx);
            expect(ops).toEqual([]);

            // A note not placed yet covers nothing.
            graph.paintPointerArea(graphNode("near"), "#010203", ctx);
            expect(ops.map((op) => op.name)).not.toContain("arc");
        });
    });

    describe("gestures and controls", () => {
        it("ignores the pointer while the view moves, and drops what was hovered after it", () => {
            const onZoom = vi.fn();
            const map = setup({ onZoom });
            map.graph.hover(map.nodes[1]);
            map.graph.zoomTo(1);
            expect(onZoom).toHaveBeenCalledWith(1);
            expect(map.graph.enablePointerInteraction).toHaveBeenLastCalledWith(false);

            map.graph.endZoom();
            vi.advanceTimersByTime(150);
            expect(map.graph.enablePointerInteraction).toHaveBeenLastCalledWith(true);
            vi.advanceTimersByTime(HOVER_FADE_MS);
            // The hover is gone: nothing is lit or dimmed.
            expect(linkStrokes(map.drawFrame(1).ops)).toEqual([ RESTING_LINK, RESTING_LINK ]);
        });

        it("stops following the layout on a zoom or a fit, but not on framing", () => {
            const map = setup();
            map.graph.tick();
            expect(map.graph.zoomToFit).toHaveBeenCalledTimes(1);

            map.rendering.frame();
            expect(map.graph.zoomToFit.mock.lastCall?.[0]).toBe(0);
            map.graph.tick();
            expect(map.graph.zoomToFit).toHaveBeenCalledTimes(3);

            map.graph.zoom.mockReturnValue(2);
            map.rendering.zoomBy(1.5);
            expect(map.graph.zoom).toHaveBeenLastCalledWith(3, 250);
            map.graph.tick();
            expect(map.graph.zoomToFit).toHaveBeenCalledTimes(3);

            const fitted = setup();
            fitted.rendering.fitToView();
            expect(fitted.graph.zoomToFit.mock.lastCall?.[0]).toBe(250);
            fitted.graph.tick();
            expect(fitted.graph.zoomToFit).toHaveBeenCalledTimes(1);
        });

        it("reports the mean drawing time since it was last asked, and the canvas size", () => {
            const map = setup();
            map.graph.zoom.mockReturnValue(1.25);
            expect(map.rendering.getStats()).toMatchObject({
                notes: 4, relations: 2, zoom: 1.25, drawTime: undefined, width: 0, height: 0
            });

            const canvas = document.createElement("canvas");
            canvas.width = 640;
            canvas.height = 480;
            map.container.append(canvas);
            for (const duration of [ 4, 8 ]) {
                map.drawFrame(1, () => vi.advanceTimersByTime(duration));
            }
            expect(map.rendering.getStats())
                .toMatchObject({ drawTime: 6, width: 640, height: 480 });
            expect(map.rendering.getStats().drawTime).toBeUndefined();
        });

        it("leaves the layout of a small map to the graph, and turns it off for a big one", () => {
            const small = setup();
            expect(small.graph.warmupTicks).toHaveBeenLastCalledWith(30);
            expect(small.graph.cooldownTicks).not.toHaveBeenCalled();

            const nodes = Array.from({ length: 500 }, (_, index) => graphNode(`n${index}`));
            const large = setup({ nodes, links: [] });
            expect(large.graph.warmupTicks).toHaveBeenLastCalledWith(0);
            expect(large.graph.cooldownTicks).toHaveBeenLastCalledWith(0);
        });

        it("runs no timer after the map is discarded", () => {
            const map = setup();
            map.graph.zoomTo(1);
            map.graph.endZoom();
            map.graph.hover(map.nodes[0]);
            expect(vi.getTimerCount()).toBe(2);
            map.rendering.teardown();
            expect(vi.getTimerCount()).toBe(0);
        });
    });
});

interface SetupOptions extends Partial<Parameters<typeof setupRendering>[1]> {
    nodes?: NoteMapNodeObject[];
    links?: Parameters<typeof setupRendering>[1]["notesAndRelations"]["links"];
}

function setup({ nodes = createNodes(), links, ...options }: SetupOptions = {}) {
    const graph = createGraph();
    const container = document.createElement("div");
    const rendering = setupRendering(
        graph as unknown as ForceGraph<NoteMapNodeObject, NoteMapLinkObject>, {
            mapRootId: "root",
            mapType: "link",
            themeStyle: "light",
            widgetMode: "type",
            noteIdToSizeMap: { root: 12, near: 8, colored: 5, far: 5 },
            notesAndRelations: {
                nodes,
                links: links ?? [
                    { id: "a", source: nodes[0], target: nodes[1], name: "relates" },
                    { id: "b", source: nodes[2], target: nodes[3], name: "mentions" }
                ],
                noteIdToSizeMap: {}
            },
            cssData: CSS_DATA,
            container,
            iconGlyphs: new Map(),
            ...options
        });

    return {
        graph, rendering, container, nodes,
        /** Draws a frame as the graph does, and returns what was painted. */
        drawFrame(zoom: number, whileDrawing?: () => void) {
            const { ctx, ops } = createContext();
            graph.zoomTo(zoom);
            graph.beginFrame(ctx);
            for (const node of nodes) {
                graph.paintNode(node, ctx);
            }
            whileDrawing?.();
            graph.endFrame();
            return { ops };
        }
    };
}

function graphNode(id: string, props: Partial<NoteMapNodeObject> = {}): NoteMapNodeObject {
    return { id, name: id, type: "text", color: null, icon: "bx bx-file", ...props };
}

function createNodes() {
    return [
        graphNode("root", { name: "Root", x: 0, y: 0 }),
        graphNode("near", { name: "Near", x: 40, y: 0 }),
        graphNode("colored", { name: "Colored", x: 0, y: 100, color: "red" }),
        graphNode("far", { name: "Far", x: 100, y: 100 })
    ];
}

/**
 * Stands in for the graph: keeps the callbacks it is given, so that a test can call them as the
 * graph would. Its view is 800 by 600 units around the origin.
 */
function createGraph() {
    type PaintNode = (node: NoteMapNodeObject, ctx: CanvasRenderingContext2D) => void;
    type PaintArea = (
        node: NoteMapNodeObject, color: string, ctx: CanvasRenderingContext2D
    ) => void;
    const callbacks = new Map<string, unknown>();
    const call = <T>(name: string) => callbacks.get(name) as T;
    const keep = (name: string) => (callback: unknown): unknown => {
        callbacks.set(name, callback);
        return graph;
    };
    const chain = (): unknown => graph;
    const force = { strength: vi.fn(), distanceMax: vi.fn() };

    const graph = {
        autoPauseRedraw: vi.fn(),
        enablePointerInteraction: vi.fn(),
        d3Force: () => force,
        d3AlphaDecay: chain,
        d3VelocityDecay: chain,
        maxZoom: chain,
        warmupTicks: vi.fn((_ticks: number) => chain()),
        cooldownTicks: vi.fn(),
        linkVisibility: chain,
        width: () => 800,
        height: () => 600,
        screen2GraphCoords: (x: number, y: number) => ({ x: x - 400, y: y - 300 }),
        zoom: vi.fn((_zoom?: number, _duration?: number) => 1),
        zoomToFit: vi.fn((_duration: number) => {}),
        nodeCanvasObject: keep("nodeCanvasObject"),
        nodePointerAreaPaint: keep("nodePointerAreaPaint"),
        nodeLabel: keep("nodeLabel"),
        onNodeHover: keep("onNodeHover"),
        onZoom: keep("onZoom"),
        onZoomEnd: keep("onZoomEnd"),
        onRenderFramePre: keep("onRenderFramePre"),
        onRenderFramePost: keep("onRenderFramePost"),
        onEngineTick: keep("onEngineTick"),

        paintNode: (...args: Parameters<PaintNode>) => call<PaintNode>("nodeCanvasObject")(...args),
        paintPointerArea: (...args: Parameters<PaintArea>) =>
            call<PaintArea>("nodePointerAreaPaint")(...args),
        tooltip: (node: NoteMapNodeObject) =>
            call<(node: NoteMapNodeObject) => string>("nodeLabel")(node),
        hover: (node: NoteMapNodeObject | null) =>
            call<(node: NoteMapNodeObject | null) => void>("onNodeHover")(node),
        zoomTo: (k: number) => call<(zoom: { k: number }) => void>("onZoom")({ k }),
        endZoom: () => call<() => void>("onZoomEnd")(),
        beginFrame: (ctx: CanvasRenderingContext2D) =>
            call<(ctx: CanvasRenderingContext2D) => void>("onRenderFramePre")(ctx),
        endFrame: () => call<() => void>("onRenderFramePost")(),
        tick: () => call<() => void>("onEngineTick")()
    };
    return graph;
}

/** One call made on the canvas, and what the canvas was set to when it was made. */
interface CanvasOperation {
    name: string;
    args: unknown[];
    state: Record<string, unknown>;
}

/** A 2D context that records its calls. A character is half as wide as the font is tall. */
function createContext() {
    const ops: CanvasOperation[] = [];
    const saved: Record<string, unknown>[] = [];
    let state: Record<string, unknown> = {};
    const ctx = new Proxy({}, {
        set(_target, key, value) {
            state[String(key)] = value;
            return true;
        },
        get(_target, key) {
            const name = String(key);
            return (...args: unknown[]) => {
                if (name === "measureText") {
                    const fontSize = Number(/([\d.]+)px/.exec(String(state.font))?.[1]);
                    return { width: String(args[0]).length * fontSize / 2 };
                } else if (name === "save") {
                    saved.push({ ...state });
                } else if (name === "restore") {
                    state = saved.pop() ?? {};
                } else {
                    ops.push({ name, args, state: { ...state } });
                }
                return undefined;
            };
        }
    });
    return { ctx: ctx as CanvasRenderingContext2D, ops };
}

/** A context that keeps a fill color as `#rrggbb`, as a canvas does, for the given color names. */
function createColorResolver(names: Record<string, string>) {
    let fillStyle = "";
    return {
        get fillStyle() { return fillStyle; },
        set fillStyle(color: string) { fillStyle = names[color] ?? color; }
    } as unknown as CanvasRenderingContext2D;
}

function texts(ops: CanvasOperation[]) {
    return ops.filter((op) => op.name === "fillText").map((op) => String(op.args[0]));
}

function linkStrokes(ops: CanvasOperation[]) {
    return ops.filter((op) => op.name === "stroke").map((op) => op.state.strokeStyle);
}

function getDotFills(ops: CanvasOperation[]) {
    return ops.filter((op, index) => op.name === "fill" && ops[index - 1]?.name === "arc");
}

function dotColors(ops: CanvasOperation[]) {
    return getDotFills(ops).map((op) => op.state.fillStyle);
}

function dotAlphas(ops: CanvasOperation[]) {
    return getDotFills(ops).map((op) => op.state.globalAlpha);
}

function ringColors(ops: CanvasOperation[]) {
    return ops.filter((op, index) => op.name === "stroke" && ops[index - 1]?.name === "arc")
        .map((op) => op.state.strokeStyle);
}
