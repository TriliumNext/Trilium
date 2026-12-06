import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import {
    getInkFigures, getKeyboardZoom, keepFocusOnSurface, useAlwaysLightPaper, ZOOM_STEP,
    zoomOnCtrlWheel
} from "./Handwriting";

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

describe("useAlwaysLightPaper", () => {
    it("applies the label, and saves the thumbnail only when it changes on the note shown", () => {
        let lightPaper = false;
        const surface = {
            setLightPaper: vi.fn((value: boolean) => {
                const isChanged = value !== lightPaper;
                lightPaper = value;
                return isChanged;
            })
        };
        const onChange = vi.fn();
        function Probe({ noteId, isAlwaysLight }: { noteId: string, isAlwaysLight: boolean }) {
            useAlwaysLightPaper(surface, noteId, isAlwaysLight, onChange);
            return null;
        }
        const host = document.createElement("div");
        const show = (noteId: string, isAlwaysLight: boolean) => act(() => {
            render(<Probe noteId={noteId} isAlwaysLight={isAlwaysLight} />, host);
        });

        // Opening a note that has the label draws it light without a save.
        show("a", true);
        expect(lightPaper).toBe(true);
        expect(onChange).not.toHaveBeenCalled();

        // Removing the label from the note shown saves its thumbnail.
        show("a", false);
        expect(lightPaper).toBe(false);
        expect(onChange).toHaveBeenCalledExactlyOnceWith(surface);

        // Opening another note, with the label, saves nothing.
        show("b", true);
        expect(lightPaper).toBe(true);
        expect(onChange).toHaveBeenCalledOnce();
        act(() => render(null, host));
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

describe("zoomOnCtrlWheel", () => {
    it("zooms the canvas on a Ctrl or Cmd wheel the surface has not handled, and leaves other wheels alone", () => {
        const surface = { wheel: vi.fn() };
        const wheel = (modifier?: "ctrlKey" | "metaKey", handled = false) => {
            const event = new WheelEvent("wheel", { deltaY: -100, cancelable: true });
            // happy-dom ignores the modifier keys in the init dictionary.
            if (modifier) Object.defineProperty(event, modifier, { value: true });
            if (handled) event.preventDefault();
            zoomOnCtrlWheel(event, surface);
            return event;
        };

        const ctrl = wheel("ctrlKey");
        expect(surface.wheel).toHaveBeenLastCalledWith(ctrl);
        const meta = wheel("metaKey");
        expect(surface.wheel).toHaveBeenLastCalledWith(meta);
        expect(surface.wheel).toHaveBeenCalledTimes(2);

        // A plain wheel scrolls the box, and one the surface took is not zoomed twice.
        wheel();
        wheel("ctrlKey", true);
        expect(surface.wheel).toHaveBeenCalledTimes(2);
    });
});
