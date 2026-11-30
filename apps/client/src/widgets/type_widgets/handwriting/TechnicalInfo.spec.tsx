import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import type InkSurface from "./ink_surface";
import TechnicalInfo from "./TechnicalInfo";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

describe("TechnicalInfo", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => {
        act(() => render(null, host));
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("shows the figures of the surface twice a second, and the stroke time only while one is drawn", () => {
        let tick: ((now: number) => void) | undefined;
        vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => {
            tick = callback;
            return 7;
        });
        const cancel = vi.fn();
        vi.stubGlobal("cancelAnimationFrame", cancel);
        vi.spyOn(performance, "now").mockReturnValue(0);
        const stats = { strokes: 3, tiles: 12, width: 800, height: 600, dpr: 2, strokeDrawTime: undefined as number | undefined };
        const getStats = vi.fn(() => stats);
        const surfaceRef = { current: { getStats } as unknown as InkSurface };

        act(() => render(<TechnicalInfo surfaceRef={surfaceRef} />, host));
        const info = () => host.querySelector(".handwriting-technical-info")?.textContent;
        act(() => tick?.(250));
        expect(getStats).not.toHaveBeenCalled();
        expect(info()).toBeUndefined();

        act(() => tick?.(500));
        expect(getStats).toHaveBeenCalledTimes(1);
        expect(info()).toBe([
            "handwriting.technical_info_fps", "handwriting.technical_info_slowest_frame",
            "handwriting.technical_info_strokes", "handwriting.technical_info_tiles",
            "handwriting.technical_info_surface"
        ].join("\n"));

        stats.strokeDrawTime = 0.4;
        act(() => tick?.(1000));
        expect(info()).toContain("handwriting.technical_info_stroke\n");

        act(() => render(null, host));
        expect(cancel).toHaveBeenCalledWith(7);
    });
});
