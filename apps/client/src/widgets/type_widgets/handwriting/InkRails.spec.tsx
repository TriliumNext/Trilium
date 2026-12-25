import { render } from "preact";
import { act } from "preact/test-utils";
import { useEffect, useState } from "preact/hooks";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_COLOR_PALETTE } from "../../react/ColorPicker";
import type { InkTool } from "./ink_document";
import {
    DEFAULT_INK_SETTINGS, EraserRail, InkRail, type InkSettings, MAX_SIZE, parseInkSettings, useInkSettings
} from "./InkRails";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
// The bootstrap tooltip needs real layout, so the spec reads the options it would have been given.
const { staticTooltipSpy } = vi.hoisted(() => ({ staticTooltipSpy: vi.fn() }));
vi.mock("../../react/hooks/tooltip", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/tooltip")>()),
    useStaticTooltip: staticTooltipSpy
}));

/** The `handwritingInkSettings` option, shared by every note of the window as the options service is. */
const option = vi.hoisted(() => {
    const listeners = new Set<(value: string) => void>();
    const store = {
        value: "{}",
        save: vi.fn(),
        listeners,
        /** Changes the saved value for every note, as a save does. */
        set(value: string) {
            store.value = value;
            for (const listener of listeners) listener(value);
        }
    };
    return store;
});
vi.mock("../../../services/options", () => ({ default: { get: () => option.value } }));
vi.mock("../../react/hooks/options", () => ({
    useTriliumOption: () => {
        const [ value, setValue ] = useState(option.value);
        useEffect(() => {
            option.listeners.add(setValue);
            return () => void option.listeners.delete(setValue);
        }, []);
        return [ value, async (next: string) => {
            option.save(next);
            option.set(next);
        } ];
    }
}));

describe("EraserRail", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    it("offers the two ways to erase, marks the one in use and switches to the other", () => {
        const onChange = vi.fn();
        act(() => render(<EraserRail mode="stroke" hand="right" onChange={onChange} />, host));

        const buttons = [ ...host.querySelectorAll<HTMLButtonElement>(".handwriting-rail button") ];
        expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([ "handwriting.eraser_stroke", "handwriting.eraser_partial" ]);
        expect(buttons.map((button) => button.classList.contains("active"))).toEqual([ true, false ]);
        expect(buttons.every((button) => [ ...button.classList ].some((name) => name.startsWith("bx-")))).toBe(true);

        act(() => buttons[1].click());
        expect(onChange).toHaveBeenCalledExactlyOnceWith("partial");

        act(() => render(<EraserRail mode="partial" hand="right" onChange={onChange} />, host));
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

        expect(parseInkSettings(JSON.stringify({
            pen: { customColor: "#123456" },
            highlighter: { customColor: 7 }
        }))).toEqual({ pen: { ...pen, customColor: "#123456" }, highlighter });
    });
});

describe("InkRail", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => {
        act(() => render(null, host));
        vi.restoreAllMocks();
    });

    function renderRail(color: string, customColor: string | undefined) {
        const onChange = vi.fn();
        act(() => render(<InkRail tool="pen" color={color} size={4} customColor={customColor} palette={DEFAULT_COLOR_PALETTE} hand="right" onChange={onChange} />, host));
        const swatch = host.querySelector(".handwriting-swatch-custom")?.closest("button");
        const picker = host.querySelector<HTMLInputElement>("input[type=color]");
        if (!swatch || !picker) throw new Error("The custom color swatch or its picker is missing.");
        const openPicker = vi.spyOn(picker, "click").mockImplementation(() => {});
        return { onChange, swatch, picker, openPicker };
    }

    it("keeps the custom color on its swatch while another color is used, and picks it again", () => {
        const { onChange, swatch, openPicker } = renderRail(DEFAULT_INK_SETTINGS.pen.color, "#123456");
        expect(swatch.classList.contains("active")).toBe(false);
        expect(swatch.querySelector<HTMLElement>(".handwriting-swatch")?.style.getPropertyValue("--swatch-color")).toBe("#123456");

        act(() => swatch.click());
        expect(onChange).toHaveBeenCalledExactlyOnceWith({ color: "#123456" });
        expect(openPicker).not.toHaveBeenCalled();
    });

    it("opens the picker from the swatch in use or before there is a custom color, and keeps what it picks", () => {
        // A custom color that is also one of the swatches counts as in use too.
        const preset = DEFAULT_COLOR_PALETTE[0];
        const cases: [ string, string | undefined ][] = [
            [ "#123456", "#123456" ], [ preset, preset ], [ DEFAULT_INK_SETTINGS.pen.color, undefined ]
        ];
        for (const [ color, customColor ] of cases) {
            const { onChange, swatch, picker, openPicker } = renderRail(color, customColor);
            act(() => swatch.click());
            expect(openPicker).toHaveBeenCalledOnce();
            expect(onChange).not.toHaveBeenCalled();
            expect(picker.value).toBe(customColor ?? "#000000");

            picker.value = "#abcdef";
            act(() => {
                picker.dispatchEvent(new Event("input", { bubbles: true }));
            });
            expect(onChange).toHaveBeenLastCalledWith({ color: "#abcdef", customColor: "#abcdef" });
            vi.restoreAllMocks();
        }
    });

    it("steps the thickness, puts back the default, and picks a preset or a color", () => {
        const { onChange } = renderRail(DEFAULT_INK_SETTINGS.pen.color, undefined);
        const press = (label: string) => {
            onChange.mockClear();
            const button = [ ...host.querySelectorAll("button") ].find((candidate) =>
                [ candidate.getAttribute("aria-label"), candidate.textContent ].includes(label));
            if (!button) throw new Error(`expected ${label}`);
            act(() => button.click());
            return onChange.mock.calls;
        };
        expect(press("handwriting.thicker")).toEqual([ [ { size: 4.5 } ] ]);
        expect(press("handwriting.thinner")).toEqual([ [ { size: 3.5 } ] ]);
        // The value of the thickness is the button that resets it.
        expect(press("4"))
            .toEqual([ [ { size: DEFAULT_INK_SETTINGS.pen.size } ] ]);
        const presets = host.querySelectorAll<HTMLElement>("button:has(.handwriting-dot)");
        expect([ ...presets ].map((preset) => {
            onChange.mockClear();
            act(() => preset.click());
            return onChange.mock.calls[0][0].size;
        })).toEqual([ 1.5, 3, 6 ]);
        expect(press("handwriting.color_red")).toEqual([ [ { color: DEFAULT_COLOR_PALETTE[0] } ] ]);
    });

    it("offers the colors of the palette, after the text color for the pen, named or shown by their value", () => {
        const palette = [ "#123456", DEFAULT_COLOR_PALETTE[0] ];
        const labels = (tool: InkTool, colors = palette) => {
            act(() => render(
                <InkRail tool={tool} color={undefined} size={4} customColor={undefined} palette={colors} hand="right" onChange={vi.fn()} />,
                host
            ));
            return [ ...host.querySelectorAll(".handwriting-swatch:not(.handwriting-swatch-custom)") ]
                .map((swatch) => swatch.closest("button")?.getAttribute("aria-label"));
        };
        expect(labels("pen")).toEqual([ "handwriting.color_text", "#123456", "handwriting.color_red" ]);
        expect(labels("highlighter")).toEqual([ "#123456", "handwriting.color_red" ]);

        // With no colors, the pen keeps the text color and both keep the custom swatch.
        expect(labels("pen", [])).toEqual([ "handwriting.color_text" ]);
        expect(labels("highlighter", [])).toEqual([]);
        expect(host.querySelector(".handwriting-swatch-custom")).not.toBeNull();
    });
});

describe("useInkSettings", () => {
    const hosts = [ document.createElement("div"), document.createElement("div") ];
    document.body.append(...hosts);
    afterEach(() => {
        for (const host of hosts) act(() => render(null, host));
        option.save.mockReset();
        option.value = "{}";
        vi.useRealTimers();
    });

    type Update = (tool: InkTool, changes: Partial<InkSettings>) => void;
    /** Renders `useInkSettings()` in `host`, as a handwriting note would. */
    function renderNote(host: HTMLElement) {
        const note = { settings: DEFAULT_INK_SETTINGS, update: (() => {}) as Update };
        function Probe() {
            [ note.settings, note.update ] = useInkSettings();
            return null;
        }
        act(() => render(<Probe />, host));
        return note;
    }
    const settingsWith = (changes: Partial<Record<InkTool, Partial<InkSettings>>>) => JSON.stringify({
        pen: { ...DEFAULT_INK_SETTINGS.pen, ...changes.pen },
        highlighter: { ...DEFAULT_INK_SETTINGS.highlighter, ...changes.highlighter }
    });
    const advance = () => act(async () => {
        await vi.advanceTimersByTimeAsync(500);
    });

    it("shows a change at once, saves the latest one spaced out and when closed, and takes on one saved elsewhere", async () => {
        vi.useFakeTimers();
        const note = renderNote(hosts[0]);

        act(() => note.update("pen", { size: 8 }));
        expect(note.settings.pen.size).toBe(8);
        expect(option.save).not.toHaveBeenCalled();

        // The save of 8 lands after 10 was picked, and must not put 8 back.
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500);
            note.update("pen", { size: 10 });
        });
        expect(option.save).toHaveBeenCalledExactlyOnceWith(settingsWith({ pen: { size: 8 } }));
        expect(note.settings.pen.size).toBe(10);
        await advance();
        expect(option.save).toHaveBeenLastCalledWith(settingsWith({ pen: { size: 10 } }));

        act(() => option.set(settingsWith({ pen: { size: 2 } })));
        expect(note.settings.pen.size).toBe(2);

        act(() => note.update("pen", { size: 4 }));
        await act(async () => render(null, hosts[0]));
        expect(option.save).toHaveBeenLastCalledWith(settingsWith({ pen: { size: 4 } }));
    });

    it("keeps a change not saved yet when another note saves one of its own", async () => {
        vi.useFakeTimers();
        const [ first, second ] = hosts.map(renderNote);

        act(() => first.update("pen", { color: "#123456" }));
        act(() => second.update("highlighter", { size: 6 }));
        await advance();

        const both = settingsWith({ pen: { color: "#123456" }, highlighter: { size: 6 } });
        expect(option.value).toBe(both);
        expect(first.settings).toEqual(JSON.parse(both));
        expect(second.settings).toEqual(JSON.parse(both));
    });
});

describe("a palm on a rail", () => {
    const host = document.createElement("div");
    const surface = document.createElement("div");
    document.body.append(surface, host);
    afterEach(() => {
        act(() => render(null, host));
        vi.restoreAllMocks();
    });

    it("presses nothing while a pen is near, and a finger presses again once the pen has gone", () => {
        let now = 1000;
        vi.spyOn(performance, "now").mockImplementation(() => now);
        const onChange = vi.fn();
        act(() => render(<EraserRail mode="stroke" hand="right" onChange={onChange} />, host));
        const button = host.querySelectorAll<HTMLButtonElement>(".handwriting-rail button")[1];
        expect(button).toBeDefined();
        const touch = (type: string, pointerId: number) =>
            button.dispatchEvent(new PointerEvent(type, { pointerType: "touch", pointerId, bubbles: true }));
        const hoverPen = () =>
            surface.dispatchEvent(new PointerEvent("pointermove", { pointerType: "pen", pointerId: 9, bubbles: true }));

        // The pen writes on the surface while the palm lands on the rail.
        hoverPen();
        now += 100;
        touch("pointerdown", 1);
        touch("pointerup", 1);
        act(() => button.click());
        expect(onChange).not.toHaveBeenCalled();

        // The palm lands first and the pen comes near before it is lifted.
        now += 1000;
        touch("pointerdown", 2);
        hoverPen();
        touch("pointerup", 2);
        act(() => button.click());
        expect(onChange).not.toHaveBeenCalled();

        // With the pen away, a finger presses the button.
        now += 1000;
        touch("pointerdown", 3);
        touch("pointerup", 3);
        act(() => button.click());
        expect(onChange).toHaveBeenCalledExactlyOnceWith("partial");

        // A mouse and the pen itself press the button, however near the pen is.
        for (const pointerType of [ "mouse", "pen" ]) {
            hoverPen();
            for (const type of [ "pointerdown", "pointerup" ]) {
                button.dispatchEvent(new PointerEvent(type, { pointerType, pointerId: 9, bubbles: true }));
            }
            act(() => button.click());
        }
        expect(onChange).toHaveBeenCalledTimes(3);
        now += 1000;
        touch("pointerdown", 4);
        touch("pointerup", 4);
        act(() => button.click());
        expect(onChange).toHaveBeenCalledTimes(4);
    });
});

describe("the side of a rail", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => {
        act(() => render(null, host));
        staticTooltipSpy.mockClear();
    });

    it("opens the tooltips of its buttons away from the edge it sits on", () => {
        const placements = () => new Set(staticTooltipSpy.mock.calls.map(([ , options ]) => (options as { placement: string }).placement));
        for (const [ hand, placement ] of [ [ "right", "right" ], [ "left", "left" ] ] as const) {
            staticTooltipSpy.mockClear();
            act(() => render(<>
                <InkRail tool="pen" color={undefined} size={4} customColor={undefined} palette={DEFAULT_COLOR_PALETTE} hand={hand} onChange={vi.fn()} />
                <EraserRail mode="stroke" hand={hand} onChange={vi.fn()} />
            </>, host));
            expect(staticTooltipSpy).toHaveBeenCalled();
            expect(placements()).toEqual(new Set([ placement ]));
        }
    });

    it("names the color and size presets without a tooltip, as each shows what it picks", () => {
        act(() => render(<InkRail tool="pen" color={undefined} size={4} customColor={undefined} palette={DEFAULT_COLOR_PALETTE} hand="right" onChange={vi.fn()} />, host));
        const titled = new Set(staticTooltipSpy.mock.calls
            .filter(([ , options ]) => (options as { title?: string }).title)
            .map(([ ref ]) => (ref as { current: HTMLElement | null }).current));
        const swatches = [ ...host.querySelectorAll(".handwriting-swatch:not(.handwriting-swatch-custom), .handwriting-dot") ]
            .map((face) => face.closest("button"));
        expect(swatches).toHaveLength(DEFAULT_COLOR_PALETTE.length + 1 + 3);
        for (const button of swatches) {
            expect(button?.getAttribute("aria-label")).toMatch(/^handwriting\.(color|size)_/);
            expect(titled.has(button)).toBe(false);
        }
        const custom = host.querySelector(".handwriting-swatch-custom")?.closest("button");
        expect(titled.has(custom ?? null)).toBe(true);
    });
});
