import {
    type LayerSpecification, type Map as MapLibreGLMap, MercatorCoordinate
} from "maplibre-gl";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderInto } from "../../../test/render";
import ImageRulers, { axisTicks, niceStep, rulerFeatures } from "./ImageRulers";
import { MapStyleLoaded, ParentMap } from "./map";
import { MARKER_LAYER } from "./Markers";
import { imageSpace, parseImageExtent } from "./space";

describe("niceStep", () => {
    it("rounds up to 1, 2 or 5 times a power of ten", () => {
        expect(niceStep(0.7)).toBe(1);
        expect(niceStep(1)).toBe(1);
        expect(niceStep(1.3)).toBe(2);
        expect(niceStep(3)).toBe(5);
        expect(niceStep(7)).toBe(10);
        expect(niceStep(130)).toBe(200);
        expect(niceStep(0.03)).toBeCloseTo(0.05, 12);
    });
});

describe("axisTicks", () => {
    it("spaces round values at least 90 screen pixels apart, edges included", () => {
        // 1000 units over 1000 image pixels, drawn one to one: 90 units → a step of 100.
        expect(axisTicks(0, 1000, 1000, 1).map(({ value }) => value)).toEqual([ 0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000 ]);
        // Zoomed in four times: 22.5 units → 50.
        const zoomed = axisTicks(0, 1000, 1000, 4).map(({ value }) => value);
        expect(zoomed.slice(0, 3)).toEqual([ 0, 50, 100 ]);
        expect(zoomed).toHaveLength(21);
    });

    it("works either way round, across zero, and labels without stray digits or a minus zero", () => {
        const ticks = axisTicks(512, -512, 1024, 1);
        expect(ticks.map(({ value }) => value)).toEqual([ -500, -400, -300, -200, -100, 0, 100, 200, 300, 400, 500 ]);
        expect(ticks.find(({ value }) => value === 0)?.text).toBe("0");

        // 0.09 units → a step of 0.1, which floating point would otherwise print as 0.30000000000000004.
        const fine = axisTicks(0, 1, 1000, 1);
        expect(fine.map(({ text }) => text)).toEqual([ "0", "0.1", "0.2", "0.3", "0.4", "0.5", "0.6", "0.7", "0.8", "0.9", "1" ]);
    });

    it("ends for an axis far from zero compared to its step", () => {
        // A step of 1e-7 at 1e9 puts the first tick's index past 2^53, where adding one changes nothing.
        const ticks = axisTicks(1e9, 1e9 + 1e-6, 1000, 1);
        expect(ticks.length).toBeGreaterThan(0);
        expect(ticks.length).toBeLessThanOrEqual(12);
    }, 2000);
});

describe("rulerFeatures", () => {
    it("draws a grid line, two ticks and a label per value, and the image's outline", () => {
        const space = imageSpace({ width: 1000, height: 500 }, parseImageExtent("-2000,1000 2000,-1000"));
        const { features } = rulerFeatures(space, 1);
        const byKind = (kind: string) => features.filter((feature) => feature.properties?.kind === kind);

        // A step of 500 both ways: 9 values across, 5 down.
        const labels = byKind("label");
        expect(labels.map((feature) => feature.properties?.label)).toEqual([
            "-2000", "-1500", "-1000", "-500", "0", "500", "1000", "1500", "2000",
            "-1000", "-500", "0", "500", "1000"
        ]);
        expect(byKind("grid")).toHaveLength(14);
        expect(byKind("tick")).toHaveLength(14 * 2 + 1);

        // y grows upwards: the label for 1000 stands beside the top edge, -1000 beside the bottom.
        const yLabel = (text: string) => {
            const feature = labels.find((candidate) => candidate.properties?.anchor === "right" && candidate.properties?.label === text);
            if (feature?.geometry.type !== "Point") throw new Error(`no label ${text}`);
            return feature.geometry.coordinates;
        };
        expect(yLabel("1000")[1]).toBeCloseTo(space.pixelToLngLat([ 0, 0 ])[1], 9);
        expect(yLabel("-1000")[1]).toBeCloseTo(space.pixelToLngLat([ 0, 500 ])[1], 9);
    });
});

describe("ImageRulers", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
    });

    const space = imageSpace({ width: 1000, height: 500 });

    /** The image on a map, whose `scale` is how many screen pixels one of its pixels takes. */
    function fakeMap(scale: number) {
        const listeners = new Map<string, Set<() => void>>();
        const sources = new Map<string, { data: GeoJSON.FeatureCollection }>();
        const layers: LayerSpecification[] = [
            { id: MARKER_LAYER, type: "symbol", source: "markers" }
        ];
        const container = document.createElement("div");
        container.style.setProperty("--main-text-color", "rgb(1, 2, 3)");
        // Only an attached element has a computed style.
        document.body.append(container);
        // The image fills half of the Mercator world.
        const state = { scale, worldSize: () => state.scale * 1000 * 2 };
        const setData = vi.fn();
        const map = {
            getContainer: () => container,
            project([ lng, lat ]: [number, number]) {
                const { x, y } = MercatorCoordinate.fromLngLat({ lng, lat });
                return { x: x * state.worldSize(), y: y * state.worldSize() };
            },
            getSource: (id: string) => sources.has(id) ? { setData } : undefined,
            addSource: (id: string, source: { data: GeoJSON.FeatureCollection }) =>
                sources.set(id, source),
            removeSource: (id: string) => sources.delete(id),
            getLayer: (id: string) => layers.find((layer) => layer.id === id),
            addLayer(layer: LayerSpecification, beforeId?: string) {
                const index = layers.findIndex(({ id }) => id === beforeId);
                layers.splice(index < 0 ? layers.length : index, 0, layer);
            },
            removeLayer: (id: string) => layers.splice(layers.findIndex((l) => l.id === id), 1),
            on: (event: string, listener: () => void) =>
                listeners.set(event, (listeners.get(event) ?? new Set()).add(listener)),
            off: (event: string, listener: () => void) => listeners.get(event)?.delete(listener)
        } as unknown as MapLibreGLMap;
        return {
            map, sources, layers, state, setData,
            layerIds: () => layers.map(({ id }) => id),
            fire: (event: string) => {
                for (const listener of listeners.get(event) ?? []) listener();
            },
            listenerCount: () => [ ...listeners.values() ].reduce((sum, set) => sum + set.size, 0)
        };
    }

    function renderRulers(map: MapLibreGLMap, { styleLoaded = true, isDarkTheme = false } = {}) {
        let container: HTMLElement | undefined;
        act(() => {
            container = renderInto(h(ParentMap.Provider, {
                value: map,
                children: h(MapStyleLoaded.Provider, {
                    value: styleLoaded, children: h(ImageRulers, { space, isDarkTheme })
                })
            }));
        });
        return () => act(() => { if (container) render(null, container); });
    }

    const labelsOf = (data: GeoJSON.FeatureCollection | undefined) => data?.features
        .filter(({ properties }) => properties?.anchor === "bottom")
        .map(({ properties }) => properties?.label);
    const RULER_LAYERS = [ "image-rulers-grid", "image-rulers-ticks", "image-rulers-labels" ];

    it("draws the rulers under the markers, in the colors of the page", () => {
        const { map, sources, layers, layerIds } = fakeMap(0.5);
        renderRulers(map, { isDarkTheme: true });

        // 90 screen pixels are 180 units at half size, so a step of 200.
        expect(labelsOf(sources.get("image-rulers")?.data))
            .toEqual([ "0", "200", "400", "600", "800", "1000" ]);
        expect(layerIds()).toEqual([ ...RULER_LAYERS, MARKER_LAYER ]);
        const paintOf = (id: string) => layers.find((layer) => layer.id === id)?.paint;
        expect(paintOf("image-rulers-ticks")).toMatchObject({ "line-color": "rgb(1, 2, 3)" });
        expect(paintOf("image-rulers-labels")).toMatchObject(
            { "text-color": "rgb(1, 2, 3)", "text-halo-color": "#fff" });
        expect(paintOf("image-rulers-grid")).toMatchObject(
            { "line-color": "rgba(255, 255, 255, 0.2)" });
    });

    it("waits for the style, and draws again after the style is replaced", () => {
        const waiting = fakeMap(1);
        renderRulers(waiting.map, { styleLoaded: false });
        expect(waiting.layerIds()).toEqual([ MARKER_LAYER ]);

        const { map, sources, layers, layerIds, fire } = fakeMap(1);
        renderRulers(map);
        fire("style.load");
        expect(layerIds()).toEqual([ ...RULER_LAYERS, MARKER_LAYER ]);

        // A new style drops every source and layer.
        sources.clear();
        layers.length = 0;
        fire("style.load");
        expect(layerIds()).toEqual(RULER_LAYERS);
        expect(sources.has("image-rulers")).toBe(true);
    });

    it("rebuilds once per frame while zooming, and removes everything when it goes", () => {
        const frames = new Map<number, () => void>();
        let nextFrame = 1;
        vi.stubGlobal("requestAnimationFrame", (callback: () => void) => {
            frames.set(nextFrame, callback);
            return nextFrame++;
        });
        vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));

        const { map, state, setData, sources, layerIds, fire, listenerCount } = fakeMap(0.5);
        const unmount = renderRulers(map);
        frames.clear();

        fire("zoom");
        state.scale = 0.2;
        fire("zoom");
        expect(frames.size).toBe(1);
        for (const frame of frames.values()) frame();
        expect(setData).toHaveBeenCalledTimes(1);
        expect(labelsOf(setData.mock.calls[0][0])).toEqual([ "0", "500", "1000" ]);

        fire("zoom");
        unmount();
        for (const frame of frames.values()) frame();
        expect(setData).toHaveBeenCalledTimes(1);
        expect(layerIds()).toEqual([ MARKER_LAYER ]);
        expect(sources.size).toBe(0);
        expect(listenerCount()).toBe(0);
    });
});
