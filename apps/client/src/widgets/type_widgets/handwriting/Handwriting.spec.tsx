import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CustomPressureItem, EraserRail, InsertMenu, keepFocusOnSurface, TechnicalInfo } from "./Handwriting";
import type InkSurface from "./ink_surface";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

describe("CustomPressureItem", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => render(null, host));

    it("puts the focus in its box when the row is picked, as Enter does from the keyboard", () => {
        render(<CustomPressureItem value={60} onChange={() => {}} />, host);
        const row = host.querySelector<HTMLElement>(".dropdown-item");
        const input = host.querySelector<HTMLInputElement>("input");
        if (!row || !input) throw new Error("expected the row and its box");

        row.click();
        expect(document.activeElement).toBe(input);
    });
});

describe("InsertMenu", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    it("offers an image and a PDF behind one button, each opening its own file chooser", async () => {
        const onImage = vi.fn();
        const onPdf = vi.fn();
        act(() => render(<InsertMenu onInsertImage={onImage} onInsertPdf={onPdf} />, host));

        const toggle = host.querySelector<HTMLButtonElement>(".tn-overlay-control-dropdown > button");
        expect(toggle?.getAttribute("aria-label")).toBe("handwriting.insert");
        expect(toggle?.classList.contains("bx-plus")).toBe(true);

        await act(async () => toggle?.click());
        const items = await vi.waitFor(() => {
            const found = [ ...document.querySelectorAll<HTMLElement>(".tn-popup li.dropdown-item") ];
            expect(found).toHaveLength(2);
            return found;
        });
        expect(items.map((item) => item.textContent?.trim())).toEqual([ "handwriting.insert_image", "handwriting.insert_pdf" ]);
        expect(items.map((item) => item.querySelector(".bx")?.classList.contains("bx-image-add") || item.querySelector(".bx")?.classList.contains("bxs-file-pdf")))
            .toEqual([ true, true ]);

        await act(async () => items[1].click());
        expect(onPdf).toHaveBeenCalledOnce();
        expect(onImage).not.toHaveBeenCalled();
    });
});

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


describe("keepFocusOnSurface", () => {
    it("keeps a click on a control of the note from taking the focus away from the surface", () => {
        const container = document.createElement("div");
        container.innerHTML = `<div class="handwriting-surface"></div>
            <button class="tool"><span class="bx bx-pen"></span></button>
            <div class="handwriting-text-box"><button class="in-box">B</button></div>`;
        container.addEventListener("mousedown", keepFocusOnSurface);
        document.body.append(container);
        const press = (selector: string) => {
            const target = container.querySelector(selector);
            if (!target) throw new Error(`expected ${selector}`);
            const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
            target.dispatchEvent(event);
            return event.defaultPrevented;
        };

        // A tool button, also by its icon, keeps the focus where the space bar pans.
        expect(press(".tool")).toBe(true);
        expect(press(".tool .bx")).toBe(true);
        // The surface and the text boxes take the focus as usual.
        expect(press(".handwriting-surface")).toBe(false);
        expect(press(".in-box")).toBe(false);
        container.remove();
    });
});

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
