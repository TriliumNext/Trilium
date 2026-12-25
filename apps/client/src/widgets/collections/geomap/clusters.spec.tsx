import type { Map as MapLibreGLMap } from "maplibre-gl";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";

import { renderInto } from "../../../test/render";
import { CLUSTER_LAYER, useClusterExpansion } from "./clusters";

it("zooms a clicked group in to where it comes apart", async () => {
    const handlers = new Map<string, (e: unknown) => Promise<void>>();
    const easeTo = vi.fn();
    const getClusterExpansionZoom = vi.fn(async (_clusterId: number) => 11);
    const map = {
        on: (event: string, layer: string, handler: (e: unknown) => Promise<void>) =>
            handlers.set(`${event}:${layer}`, handler),
        off() {},
        getSource: (id: string) => (id === "notes" ? { getClusterExpansionZoom } : undefined),
        getCanvas: () => document.createElement("canvas"),
        easeTo
    } as unknown as MapLibreGLMap;
    function Probe() {
        useClusterExpansion(map, "notes", true);
        return null;
    }
    await act(async () => { renderInto(<Probe />); });
    const click = handlers.get(`click:${CLUSTER_LAYER}`);
    const cluster = {
        properties: { cluster_id: 5 }, geometry: { type: "Point", coordinates: [ 24, 45 ] }
    };

    await click?.({ features: [] });
    expect(easeTo).not.toHaveBeenCalled();
    await click?.({ features: [ cluster ] });
    expect(getClusterExpansionZoom).toHaveBeenCalledExactlyOnceWith(5);
    expect(easeTo).toHaveBeenCalledExactlyOnceWith({ center: [ 24, 45 ], zoom: 11 });
});
