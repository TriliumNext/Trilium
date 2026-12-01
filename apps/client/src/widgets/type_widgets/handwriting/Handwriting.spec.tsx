import { describe, expect, it, vi } from "vitest";

import { getInkFigures, getKeyboardZoom, keepFocusOnSurface, ZOOM_STEP } from "./Handwriting";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));

describe("getInkFigures", () => {
    it("gives the lines and the size of the surface, with the stroke time only while one is drawn", () => {
        const stats = { strokes: 3, tiles: 12, width: 800, height: 600, dpr: 2, strokeDrawTime: undefined as number | undefined };
        const surface = { getStats: () => stats };

        expect(getInkFigures(undefined)).toBeUndefined();
        expect(getInkFigures(surface)).toEqual({
            width: 800, height: 600, dpr: 2,
            lines: [ false, "handwriting.technical_info_strokes", "handwriting.technical_info_tiles" ]
        });
        stats.strokeDrawTime = 0.4;
        expect(getInkFigures(surface)?.lines[0]).toBe("handwriting.technical_info_stroke");
    });
});

describe("getKeyboardZoom", () => {
    it("zooms the note with the zoom chords of the application, and leaves every other key alone", () => {
        const press = (key: string, modifiers: { ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean } = {}) =>
            getKeyboardZoom({ key, ctrlKey: false, metaKey: false, altKey: false, ...modifiers });

        expect(press("=", { ctrlKey: true })).toBe(ZOOM_STEP);
        expect(press("+", { ctrlKey: true })).toBe(ZOOM_STEP);
        expect(press("-", { metaKey: true })).toBe(1 / ZOOM_STEP);
        expect(press("0", { ctrlKey: true })).toBe("reset");

        expect(press("=")).toBeUndefined();
        expect(press("-", { ctrlKey: true, altKey: true })).toBeUndefined();
        expect(press("z", { ctrlKey: true })).toBeUndefined();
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
