import { render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_INK_SETTINGS, EraserRail, type InkSettings, MAX_SIZE, parseInkSettings, useInkSettings } from "./InkRails";
import type { InkTool } from "./ink_document";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

const option = vi.hoisted(() => ({
    save: vi.fn(),
    /** Changes the saved value, as a save elsewhere does. */
    set: undefined as ((value: string) => void) | undefined
}));
vi.mock("../../react/hooks/options", () => ({
    useTriliumOption: () => {
        const [ value, setValue ] = useState("{}");
        option.set = setValue;
        return [ value, async (next: string) => {
            option.save(next);
            setValue(next);
        } ];
    }
}));

describe("EraserRail", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    it("offers the two ways to erase, marks the one in use and switches to the other", () => {
        const onChange = vi.fn();
        act(() => render(<EraserRail mode="stroke" onChange={onChange} />, host));

        const buttons = [ ...host.querySelectorAll<HTMLButtonElement>(".handwriting-rail button") ];
        expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([ "handwriting.eraser_stroke", "handwriting.eraser_partial" ]);
        expect(buttons.map((button) => button.classList.contains("active"))).toEqual([ true, false ]);
        expect(buttons.every((button) => [ ...button.classList ].some((name) => name.startsWith("bx-")))).toBe(true);

        act(() => buttons[1].click());
        expect(onChange).toHaveBeenCalledExactlyOnceWith("partial");

        act(() => render(<EraserRail mode="partial" onChange={onChange} />, host));
        expect([ ...host.querySelectorAll(".handwriting-rail button") ].map((button) => button.classList.contains("active"))).toEqual([ false, true ]);
    });
});

describe("parseInkSettings", () => {
    it("reads the saved color and thickness of each tool, and the default for whatever is missing or unusable", () => {
        const { pen, highlighter } = DEFAULT_INK_SETTINGS;
        expect(parseInkSettings(JSON.stringify({
            pen: { color: "#ff0000", size: 2.5 },
            highlighter: { color: "#00ff00", size: 8 }
        }))).toEqual({ pen: { color: "#ff0000", size: 2.5 }, highlighter: { color: "#00ff00", size: 8 } });

        expect(parseInkSettings(JSON.stringify({ pen: { size: 8 } }))).toEqual({ pen: { color: pen.color, size: 8 }, highlighter });
        expect(parseInkSettings(JSON.stringify({
            pen: { color: "", size: MAX_SIZE + 1 },
            highlighter: { color: 42, size: "4" }
        }))).toEqual(DEFAULT_INK_SETTINGS);

        for (const raw of [ "", "{}", "not json", "null", "[]", "\"pen\"", JSON.stringify({ pen: null, highlighter: [] }) ]) {
            expect(parseInkSettings(raw)).toEqual(DEFAULT_INK_SETTINGS);
        }
    });
});

describe("useInkSettings", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => {
        act(() => render(null, host));
        option.save.mockReset();
        vi.useRealTimers();
    });

    it("shows a change at once, saves the latest one spaced out and when closed, and takes on one saved elsewhere", async () => {
        vi.useFakeTimers();
        let settings = DEFAULT_INK_SETTINGS;
        let setSettings: (next: Record<InkTool, InkSettings>) => void = () => {};
        function Probe() {
            [ settings, setSettings ] = useInkSettings();
            return null;
        }
        const withPen = (size: number) => ({ ...DEFAULT_INK_SETTINGS, pen: { ...DEFAULT_INK_SETTINGS.pen, size } });
        act(() => render(<Probe />, host));

        act(() => setSettings(withPen(8)));
        expect(settings.pen.size).toBe(8);
        expect(option.save).not.toHaveBeenCalled();

        // The save of 8 lands after 10 was picked, and must not put 8 back.
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
            setSettings(withPen(10));
        });
        expect(option.save).toHaveBeenCalledExactlyOnceWith(JSON.stringify(withPen(8)));
        expect(settings.pen.size).toBe(10);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
        });
        expect(option.save).toHaveBeenLastCalledWith(JSON.stringify(withPen(10)));

        act(() => option.set?.(JSON.stringify(withPen(2))));
        expect(settings.pen.size).toBe(2);

        act(() => setSettings(withPen(4)));
        await act(async () => render(null, host));
        expect(option.save).toHaveBeenLastCalledWith(JSON.stringify(withPen(4)));
    });
});
