import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import TechnicalInfo, { type TechnicalFigures, TechnicalInfoToggle, useTechnicalInfoShown } from "./TechnicalInfo";

vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));

describe("TechnicalInfo", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => {
        act(() => render(null, host));
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("shows the frame rate, the lines of the feature and the surface twice a second", () => {
        let tick: ((now: number) => void) | undefined;
        vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => {
            tick = callback;
            return 7;
        });
        const cancel = vi.fn();
        vi.stubGlobal("cancelAnimationFrame", cancel);
        vi.spyOn(performance, "now").mockReturnValue(0);
        let figures: TechnicalFigures | undefined;
        const getFigures = vi.fn(() => figures);

        act(() => render(<TechnicalInfo getFigures={getFigures} className="feature-info" />, host));
        const info = () => host.querySelector(".technical-info.feature-info")?.textContent;
        act(() => tick?.(250));
        expect(getFigures).not.toHaveBeenCalled();

        // Nothing is shown until the feature has figures to give.
        act(() => tick?.(500));
        expect(getFigures).toHaveBeenCalledTimes(1);
        expect(info()).toBeUndefined();

        figures = { lines: [ "Strokes: 3", false, undefined, "Tiles: 12" ], width: 800, height: 600, dpr: 2 };
        act(() => tick?.(1000));
        expect(info()).toBe([
            "technical_info.fps", "technical_info.slowest_frame", "Strokes: 3", "Tiles: 12", "technical_info.surface"
        ].join("\n"));

        // The figures of something no longer drawn are not left up.
        figures = undefined;
        act(() => tick?.(1500));
        expect(info()).toBeUndefined();

        act(() => render(null, host));
        expect(cancel).toHaveBeenCalledWith(7);
    });

    it("is shown and hidden by its menu item, and stays shown for the next one mounted", async () => {
        function Menu() {
            const [ shown, setShown ] = useTechnicalInfoShown();
            return <ul data-shown={String(shown)}><TechnicalInfoToggle shown={shown} onChange={setShown} /></ul>;
        }

        act(() => render(<Menu />, host));
        expect(host.querySelector("ul")?.dataset.shown).toBe("false");
        expect(host.textContent).toContain("technical_info.title");
        await act(async () => host.querySelector<HTMLElement>(".dropdown-item")?.click());
        expect(host.querySelector("ul")?.dataset.shown).toBe("true");

        act(() => render(null, host));
        act(() => render(<Menu />, host));
        expect(host.querySelector("ul")?.dataset.shown).toBe("true");
    });
});
