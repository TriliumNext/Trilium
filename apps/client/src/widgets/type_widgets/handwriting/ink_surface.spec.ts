import { PAGE_GAP, PAGE_HEIGHT } from "@triliumnext/commons/src/lib/handwriting.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AUTO_COLOR, createImage, createStroke, MAX_SHEETS, parseInkDocument } from "./ink_document";
import { darkenPicture, drawPicture } from "./ink_images";
import LiveStroke from "./ink_live_stroke";
import type { PdfPages } from "./ink_pdf";
import InkSurface, { isDarkColor } from "./ink_surface";

describe("ink surface input", () => {
    let container: HTMLDivElement;
    let surface: InkSurface;
    const onChange = vi.fn();
    const onStateChange = vi.fn();
    const onGesture = vi.fn();
    const onShape = vi.fn();
    /**
     * `[x, y, width, height, globalAlpha]` of each `fillRect()` call on any canvas, where the view
     * shows it: a tile is a canvas of its own, which the view shows at the place of the tile.
     */
    const fillRects: number[][] = [];
    /** The `fillStyle` of each `fillRect()` call, in the order of `fillRects`. */
    const fillRectStyles: unknown[] = [];
    /** The `fillStyle` of each `fill()` call on any canvas. */
    const fills: unknown[] = [];
    /** The `globalAlpha` and `globalCompositeOperation` of each `fill()` call on any canvas. */
    const fillPaints: unknown[][] = [];
    /** The arguments of each `drawImage()` call on any canvas. */
    const drawImages: unknown[][] = [];
    /** What `performance.now()` returns, moved on by `wait()`. */
    let now = 0;

    beforeEach(() => {
        drawImages.length = 0;
        now = 0;
        vi.spyOn(performance, "now").mockImplementation(() => now);
        vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
            return stubContext(this, fillRects, fillRectStyles, fills, drawImages, fillPaints);
        });
        vi.stubGlobal("Path2D", class { moveTo() {} quadraticCurveTo() {} closePath() {} });
        vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
        Element.prototype.setPointerCapture ??= () => {};
        container = document.createElement("div");
        document.body.append(container);
        onChange.mockReset();
        onStateChange.mockReset();
        onGesture.mockReset();
        onShape.mockReset();
        surface = new InkSurface(container, { onChange, onGesture, onStateChange, onShape });
    });

    afterEach(() => {
        surface.destroy();
        container.remove();
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("pans with a finger unless finger drawing is on", async () => {
        swipe("touch", 1, 100);
        await nextFrame();
        expect(onChange).not.toHaveBeenCalled();
        expect(surface.getView().y).toBe(40);

        surface.fingerDrawing = true;
        swipe("touch", 2, 100);
        expect(onChange).toHaveBeenCalledOnce();
    });

    it("draws with a pen over a resting palm, and puts back the view the palm moved", async () => {
        const start = surface.getView();
        pointer("pointerdown", "touch", 1, 200);
        pointer("pointermove", "touch", 1, 230);
        await nextFrame();
        expect(surface.getView().y).toBe(start.y + 30);
        swipe("pen", 2, 100);
        expect(onChange).toHaveBeenCalledOnce();
        expect(surface.getView()).toEqual(start);

        // The palm, and a finger that lands while it rests, stay ignored until all are lifted.
        wait(1000);
        pointer("pointermove", "touch", 1, 260);
        swipe("touch", 3, 100);
        pointer("pointerup", "touch", 1, 260);
        await nextFrame();
        expect(surface.getView()).toEqual(start);
        swipe("touch", 4, 100);
        await nextFrame();
        expect(surface.getView().y).toBe(start.y + 40);
    });

    it("takes fingers for a palm while a pen hovers or just lifted, and keeps a pan older than a second", async () => {
        const start = surface.getView();
        pointer("pointermove", "pen", 1, 100, 50, 0);
        wait(499);
        swipe("touch", 2, 100);
        await nextFrame();
        expect(surface.getView()).toEqual(start);
        wait(1);
        swipe("touch", 3, 100);
        await nextFrame();
        expect(surface.getView().y).toBe(start.y + 40);

        // A pen that comes near a finger panning puts the view back only in the first second.
        pointer("pointerdown", "touch", 4, 100);
        pointer("pointermove", "touch", 4, 140);
        await nextFrame();
        wait(999);
        pointer("pointermove", "pen", 1, 100, 50, 0);
        expect(surface.getView().y).toBe(start.y + 40);
        pointer("pointerup", "touch", 4, 140);
        wait(1000);
        pointer("pointerdown", "touch", 5, 100);
        pointer("pointermove", "touch", 5, 140);
        await nextFrame();
        wait(1000);
        pointer("pointermove", "pen", 1, 100, 50, 0);
        pointer("pointermove", "touch", 5, 200);
        await nextFrame();
        expect(surface.getView().y).toBe(start.y + 80);
    });

    it("pans with a pen or a mouse only past a few pixels, so that a tap of the text tool keeps the view", async () => {
        surface.tool = "pan";
        const start = surface.getView();
        for (const type of [ "pen", "mouse" ]) {
            pointer("pointerdown", type, 1, 100);
            // Farther than a finger moves before it pans, as a pen does as it lifts.
            pointer("pointermove", type, 1, 110, 58);
            pointer("pointerup", type, 1, 110, 58);
            await nextFrame();
            expect(surface.getView()).toEqual(start);
        }

        // Past them, the pan follows the pointer from where it was pressed, as a finger does.
        pointer("pointerdown", "pen", 2, 100);
        pointer("pointermove", "pen", 2, 120);
        pointer("pointermove", "pen", 2, 150);
        pointer("pointerup", "pen", 2, 150);
        await nextFrame();
        expect(surface.getView()).toEqual({ ...start, y: start.y + 50 });
    });

    it("pans with the wheel, and zooms around the pointer with Ctrl", async () => {
        const start = surface.getView();
        const wheel = async (init: WheelEventInit, modifiers: object = {}) => {
            const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
            const values = { clientX: 100, clientY: 60, ...modifiers };
            for (const [ name, value ] of Object.entries(values)) {
                Object.defineProperty(event, name, { value });
            }
            container.dispatchEvent(event);
            await nextFrame();
            expect(event.defaultPrevented).toBe(true);
            return surface.getView();
        };
        expect(await wheel({ deltaX: 5, deltaY: 30 }))
            .toEqual({ zoom: 1, x: start.x - 5, y: start.y - 30 });
        // Firefox counts in lines.
        expect(await wheel({ deltaY: -2, deltaMode: WheelEvent.DOM_DELTA_LINE }))
            .toEqual({ zoom: 1, x: start.x - 5, y: start.y + 2 });
        expect(await wheel({ deltaY: 7 }, { shiftKey: true }))
            .toEqual({ zoom: 1, x: start.x - 12, y: start.y + 2 });

        const under = surface.toWorld(100, 60);
        const { zoom } = await wheel({ deltaY: -200 }, { ctrlKey: true });
        expect(zoom).toBeCloseTo(Math.exp(0.4));
        expect(surface.toWorld(100, 60).x).toBeCloseTo(under.x, 0);
        expect(surface.toWorld(100, 60).y).toBeCloseTo(under.y, 0);
    });

    it("shows the requested view once it has a size, and keeps its middle when resized", () => {
        surface.destroy();
        let resize = () => {};
        vi.stubGlobal("ResizeObserver", class {
            constructor(callback: () => void) {
                resize = callback;
            }
            observe() {}
            disconnect() {}
        });
        const rect = vi.spyOn(container, "getBoundingClientRect");
        rect.mockReturnValue(new DOMRect(0, 0, 0, 0));
        surface = new InkSurface(container, { onChange, onGesture, onStateChange });
        const view = { x: 300, y: 200, zoom: 2 };
        surface.showView(view);
        // A note in a hidden tab saves the view that it will show.
        expect(surface.getCenterView()).toEqual(view);
        expect(surface.getView().zoom).toBe(1);

        rect.mockReturnValue(new DOMRect(0, 0, 400, 300));
        resize();
        expect(surface.getView()).toEqual({ zoom: 2, x: 200 - 600, y: 150 - 400 });
        rect.mockReturnValue(new DOMRect(0, 0, 1000, 900));
        resize();
        expect(surface.getCenterView()).toEqual(view);
        expect(surface.getView()).toEqual({ zoom: 2, x: 500 - 600, y: 450 - 400 });

        // A report of the same size draws nothing again.
        fillRects.length = 0;
        resize();
        expect(fillRects).toEqual([]);
        rect.mockReturnValue(new DOMRect(0, 0, 1000, 800));
        resize();
        expect(fillRects).not.toEqual([]);
    });

    it("describes the pen as it draws at the zoom, for the firmware of a Boox tablet", () => {
        surface.color = "#336699";
        surface.size = 4;
        surface.sensitivity = 60;
        surface.zoomBy(2);
        expect(surface.getPenStyle())
            .toEqual({ color: "#336699", width: 8, highlighter: false, pressure: true });
        surface.sensitivity = 0;
        expect(surface.getPenStyle().pressure).toBe(false);
        // The highlighter is five times as wide, whatever the pressure.
        surface.tool = "highlighter";
        surface.sensitivity = 60;
        expect(surface.getPenStyle())
            .toEqual({ color: "#336699", width: 40, highlighter: true, pressure: false });
    });

    it("drops a stroke that the browser cancels, and the points it predicted", async () => {
        const strokes = () => parseInkDocument(surface.serialize()).strokes;
        pointer("pointerdown", "pen", 1, 100);
        pointer("pointermove", "pen", 1, 140);
        pointer("pointercancel", "pen", 1, 140);
        expect(strokes()).toEqual([]);
        expect(onChange).not.toHaveBeenCalled();

        pointer("pointerdown", "pen", 2, 100);
        const move = new PointerEvent("pointermove", {
            pointerId: 2, pointerType: "pen", clientX: 50, clientY: 140, buttons: 1, pressure: 0.5,
            bubbles: true
        });
        const ahead = new PointerEvent("pointermove", { clientX: 50, clientY: 150, pressure: 0.5 });
        Object.assign(move, { getPredictedEvents: () => [ ahead ] });
        container.dispatchEvent(move);
        expect(surface.getStats().strokeDrawTime).toBeUndefined();
        await nextFrame();
        // The frame of the stroke counts once, until the statistics are read.
        expect(surface.getStats()).toMatchObject({ strokes: 0, strokeDrawTime: 0 });
        expect(surface.getStats().strokeDrawTime).toBeUndefined();
        pointer("pointerup", "pen", 2, 140);
        expect(strokes().map(({ points }) => points.filter((_, index) => index % 3 === 1)))
            .toEqual([ [ 100, 140 ] ]);
        expect(surface.getStats().strokes).toBe(1);
    });

    it("draws ahead of the pen only what is predicted on the screen", async () => {
        const reach = async (pointerId: number, pressure: number) => {
            pointer("pointerdown", "pen", pointerId, 100);
            pointer("pointermove", "pen", pointerId, 130);
            const move = new PointerEvent("pointermove", {
                pointerId, pointerType: "pen", clientX: 50, clientY: 140, buttons: 1,
                pressure: 0.5, bubbles: true
            });
            const ahead = new PointerEvent("pointermove", { clientX: 50, clientY: 148, pressure });
            Object.assign(move, { getPredictedEvents: () => [ ahead ] });
            const outline: number[] = [];
            vi.stubGlobal("Path2D", class {
                moveTo(_x: number, y: number) { outline.push(y); }
                quadraticCurveTo(...[ , , , y ]: number[]) { outline.push(y); }
                closePath() {}
            });
            container.dispatchEvent(move);
            await nextFrame();
            pointer("pointercancel", "pen", pointerId, 140);
            return Math.max(...outline);
        };
        const lifted = await reach(1, 0);
        expect(lifted).toBeGreaterThan(130);
        expect(await reach(2, 0.5)).toBeGreaterThan(lifted + 2);
    });

    it("pastes beside the original while it is in view, and in the middle once it is not", () => {
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        surface.destroy();
        surface = new InkSurface(container, { onChange, onGesture, onStateChange });
        const middle = (index: number) => {
            const { strokes } = parseInkDocument(surface.serialize());
            const { minX, minY, maxX, maxY } = strokes[index].bounds;
            return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
        };
        surface.load({
            version: 2, paper: "ruled", layout: "infinite", strokes: [ createStroke({
                tool: "pen", color: AUTO_COLOR, size: 2, simulatePressure: false, order: 0, at: 0,
                points: [ 100, 100, 0.5, 140, 120, 0.5 ]
            }) ]
        });
        surface.showView({ x: 200, y: 150, zoom: 1 });
        surface.tool = "select";
        surface.selectAll();
        const copied = surface.copySelection() ?? "";
        expect(surface.paste(copied, true)).toBe(true);
        expect(middle(1)).toEqual({ x: middle(0).x + 24, y: middle(0).y + 24 });

        surface.showView({ x: 3000, y: 2000, zoom: 1 });
        expect(surface.paste(copied, true)).toBe(true);
        expect(middle(2)).toEqual({ x: 3000, y: 2000 });
        expect(surface.paste("{}", true)).toBe(false);
        surface.readOnly = true;
        expect(surface.paste(copied, true)).toBe(false);
        expect(parseInkDocument(surface.serialize()).strokes).toHaveLength(3);
    });

    it("pans with a finger past a few pixels, and zooms with two past a larger change", async () => {
        const start = surface.getView();
        pointer("pointerdown", "touch", 1, 100);
        pointer("pointermove", "touch", 1, 105);
        pointer("pointermove", "touch", 1, 110);
        await nextFrame();
        expect(surface.getView()).toEqual(start);
        // Only the moves after the finger left the slop pan.
        pointer("pointermove", "touch", 1, 115);
        pointer("pointermove", "touch", 1, 130);
        pointer("pointerup", "touch", 1, 130);
        await nextFrame();
        expect(surface.getView().y).toBe(start.y + 20);

        // Two fingers 100 px apart that spread by 20 px pan without zooming.
        pointer("pointerdown", "touch", 2, 300, 50);
        pointer("pointerdown", "touch", 3, 300, 150);
        pointer("pointermove", "touch", 3, 300, 170);
        expect(surface.getView().zoom).toBe(1);
        pointer("pointermove", "touch", 3, 300, 200);
        expect(surface.getView().zoom).toBe(1);
        pointer("pointermove", "touch", 3, 300, 250);
        expect(surface.getView().zoom).toBeCloseTo(200 / 150);
        pointer("pointerup", "touch", 2, 300, 50);
        pointer("pointerup", "touch", 3, 300, 250);
    });

    it("takes a third finger for a palm, and a touch the browser cancels", async () => {
        const start = surface.getView();
        swipe("pen", 1, 100);
        wait(500);
        // A short tap of three fingers does not undo, as two would.
        for (const id of [ 7, 8, 9 ]) pointer("pointerdown", "touch", id, 300, id * 10);
        for (const id of [ 7, 8, 9 ]) pointer("pointerup", "touch", id, 300, id * 10);
        expect(parseInkDocument(surface.serialize()).strokes).toHaveLength(1);

        pointer("pointerdown", "touch", 2, 300, 50);
        pointer("pointerdown", "touch", 3, 300, 150);
        pointer("pointermove", "touch", 3, 340, 250);
        await nextFrame();
        expect(surface.getView()).not.toEqual(start);
        pointer("pointerdown", "touch", 4, 300, 200);
        expect(surface.getView()).toEqual(start);

        // None of the three pans or undoes once lifted.
        pointer("pointermove", "touch", 2, 400, 50);
        pointer("pointerup", "touch", 2, 400, 50);
        pointer("pointerup", "touch", 3, 340, 250);
        pointer("pointerup", "touch", 4, 300, 200);
        await nextFrame();
        expect(surface.getView()).toEqual(start);
        expect(parseInkDocument(surface.serialize()).strokes).toHaveLength(1);

        // A canceled pan puts the view back however long it lasted.
        pointer("pointerdown", "touch", 5, 100);
        pointer("pointermove", "touch", 5, 140);
        await nextFrame();
        wait(5000);
        pointer("pointercancel", "touch", 5, 140);
        expect(surface.getView()).toEqual(start);
        swipe("touch", 6, 100);
        await nextFrame();
        expect(surface.getView().y).toBe(start.y + 40);
    });

    it("keeps a pen stroke when fingers touch the screen while it is drawn", () => {
        pointer("pointerdown", "pen", 1, 100);
        pointer("pointermove", "pen", 1, 120);
        pointer("pointerdown", "touch", 2, 300);
        pointer("pointerdown", "touch", 3, 320);
        pointer("pointermove", "pen", 1, 140);
        pointer("pointerup", "pen", 1, 140);
        expect(onChange).toHaveBeenCalledOnce();
    });

    it("draws each stroke with the pressure sensitivity set when it began", () => {
        const sensitivities = () => parseInkDocument(surface.serialize()).strokes.map((stroke) => stroke.sensitivity);
        surface.sensitivity = 0;
        swipe("pen", 1, 100);
        const first = JSON.parse(surface.serialize()).objects[0];

        // A new value reaches only the strokes drawn after it, and the default is saved as none.
        surface.sensitivity = 90;
        swipe("pen", 2, 200);
        surface.sensitivity = 60;
        swipe("pen", 3, 300);
        expect(sensitivities()).toEqual([ 0, 90, undefined ]);
        expect(JSON.parse(surface.serialize()).objects[0]).toEqual(first);
    });

    it("leaves out the samples of a pen that is not touching the screen", () => {
        const sample = (y: number, x: number, pressure: number) => new PointerEvent("pointermove", {
            pointerId: 1, pointerType: "pen", clientX: x, clientY: y, buttons: pressure ? 1 : 0, pressure
        });
        pointer("pointerdown", "pen", 1, 100);
        const move = new PointerEvent("pointermove", {
            pointerId: 1, pointerType: "pen", clientX: 50, clientY: 120, button: 0, buttons: 1, pressure: 0.5, bubbles: true
        });
        const coalesced = [ sample(110, 80, 0), sample(110, 50, 0.6), sample(120, 50, 0.5) ];
        Object.assign(move, { getCoalescedEvents: () => coalesced });
        container.dispatchEvent(move);
        pointer("pointermove", "pen", 1, 140);
        pointer("pointerup", "pen", 1, 140);

        const [ stroke ] = parseInkDocument(surface.serialize()).strokes;
        expect(stroke.bounds.maxX - stroke.bounds.minX).toBe(2 * stroke.size);
        const pressures = stroke.points.filter((_, index) => index % 3 === 2).map((pressure) => Math.round(pressure * 10) / 10);
        expect(pressures).toEqual([ 0.5, 0.6, 0.5, 0.5 ]);
    });

    it("leaves out the samples of a pen leaving the screen when its stroke ends", () => {
        const press = (kind: string, y: number, pressure: number) => container.dispatchEvent(new PointerEvent(kind, {
            pointerId: 1, pointerType: "pen", clientX: 50, clientY: y, button: 0,
            buttons: kind === "pointerup" ? 0 : 1, pressure, bubbles: true
        }));
        press("pointerdown", 100, 0.5);
        for (const [ index, pressure ] of [ 0.5, 0.5, 0.5, 0.5, 0.5, 0.05, 0.04 ].entries()) {
            press("pointermove", 110 + index * 10, pressure);
        }
        press("pointerup", 170, 0);

        const [ stroke ] = parseInkDocument(surface.serialize()).strokes;
        expect(stroke.points.length / 3).toBe(6);
        expect(stroke.points[stroke.points.length - 2]).toBe(150);
    });

    it("follows a move that Safari delivers twice only once", () => {
        const move = vi.spyOn(LiveStroke.prototype, "move");
        const sample = (y: number, timeStamp: number) => {
            const event = new PointerEvent("pointermove", {
                pointerId: 1, pointerType: "pen", clientX: 50, clientY: y, button: 0, buttons: 1, pressure: 0.5, bubbles: true
            });
            Object.defineProperty(event, "timeStamp", { value: timeStamp });
            container.dispatchEvent(event);
        };
        pointer("pointerdown", "pen", 1, 100);
        sample(110, 8);
        sample(110, 8);
        expect(move).toHaveBeenCalledTimes(1);

        // A pen resting in place sends moves of its own, which still reach the stroke.
        sample(110, 16);
        sample(120, 16);
        expect(move).toHaveBeenCalledTimes(3);
        pointer("pointerup", "pen", 1, 120);
    });

    it("pans with a pen or a mouse while space is held or the pan tool is picked", async () => {
        const strokeCount = () => parseInkDocument(surface.serialize()).strokes.length;
        surface.spacePanning = true;
        swipe("pen", 1, 100);
        await nextFrame();
        swipe("mouse", 2, 100);
        await nextFrame();
        expect(strokeCount()).toBe(0);
        expect(onChange).not.toHaveBeenCalled();
        expect(surface.getView().y).toBe(80);

        surface.spacePanning = false;
        swipe("pen", 3, 100);
        expect(strokeCount()).toBe(1);

        // The pan tool does the same without the space bar, and fingers pan with it whatever the option.
        surface.tool = "pan";
        surface.fingerDrawing = true;
        swipe("pen", 4, 100);
        await nextFrame();
        wait(500);
        swipe("touch", 5, 100);
        await nextFrame();
        expect(strokeCount()).toBe(1);
        expect(surface.getView().y).toBe(160);
    });

    it("erases while the barrel button of a pen is held and pans with its middle button", async () => {
        const strokeCount = () => parseInkDocument(surface.serialize()).strokes.length;
        swipe("pen", 1, 100);
        expect(strokeCount()).toBe(1);

        // Barrel button held: buttons 1 (tip) + 2. The eraser shows as the tool while it is held.
        pointer("pointermove", "pen", 2, 100, 50, 2);
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ penErasing: true }));
        swipe("pen", 2, 100, 3);
        expect(strokeCount()).toBe(0);
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ penErasing: false }));

        // Middle button held: buttons 1 (tip) + 4.
        swipe("pen", 3, 100, 5);
        await nextFrame();
        expect(strokeCount()).toBe(0);
        expect(surface.getView().y).toBe(40);

        const contextMenu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        container.dispatchEvent(contextMenu);
        expect(contextMenu.defaultPrevented).toBe(true);
    });

    it("keeps to the pointer that draws, and draws only with the main button of a mouse", async () => {
        const strokes = () => parseInkDocument(surface.serialize()).strokes;
        const ys = () => strokes().map(({ points }) => points.filter((_, index) => index % 3 === 1));
        pointer("pointerdown", "pen", 1, 100);
        pointer("pointerdown", "mouse", 2, 300);
        pointer("pointerup", "mouse", 2, 300);
        pointer("pointermove", "pen", 1, 140);
        pointer("pointerup", "pen", 1, 140);
        expect(ys()).toEqual([ [ 100, 140 ] ]);

        for (const [ kind, y ] of [ [ "pointerdown", 200 ], [ "pointermove", 240 ], [ "pointerup", 240 ] ] as const) {
            container.dispatchEvent(new PointerEvent(kind, {
                pointerId: 3, pointerType: "mouse", clientX: 50, clientY: y, button: 2, buttons: 2, bubbles: true
            }));
        }
        expect(strokes()).toHaveLength(1);

        // A finger that lands while the mouse pans moves nothing itself.
        wait(1000);
        surface.tool = "pan";
        const start = surface.getView();
        pointer("pointerdown", "mouse", 4, 100);
        pointer("pointerdown", "touch", 5, 100);
        pointer("pointermove", "touch", 5, 300);
        pointer("pointermove", "mouse", 4, 130);
        pointer("pointerup", "mouse", 4, 130);
        pointer("pointerup", "touch", 5, 300);
        await nextFrame();
        expect(surface.getView()).toEqual({ ...start, y: start.y + 30 });
    });

    it("reports no change for an undo, a paper or a layout that changes nothing", () => {
        for (const id of [ 1, 2 ]) pointer("pointerdown", "touch", id, 300, id * 50);
        for (const id of [ 1, 2 ]) pointer("pointerup", "touch", id, 300, id * 50);
        surface.redo();
        surface.setPaper("ruled");
        surface.setLayout("pages");
        expect(onChange).not.toHaveBeenCalled();
        expect(onStateChange).not.toHaveBeenCalledWith(expect.objectContaining({ canUndo: true }));
        expect(onStateChange).not.toHaveBeenCalledWith(expect.objectContaining({ canRedo: true }));

        surface.setPaper("grid");
        expect(onChange).toHaveBeenCalledOnce();
        surface.setLayout("infinite");
        expect(onChange).toHaveBeenCalledTimes(2);
    });

    it("adds up scrolls of less than a pixel, and drops a scroll not shown yet when the view is set", async () => {
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        surface = new InkSurface(container, { onChange, onGesture, onStateChange });
        const start = surface.getView();
        const scroll = (deltaY: number) => container.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true }));
        for (const y of [ 0, 0, -1 ]) {
            scroll(0.4);
            await nextFrame();
            expect(surface.getView().y).toBe(start.y + y);
        }

        scroll(100);
        surface.showView({ x: 300, y: 200, zoom: 1 });
        const shown = surface.getView();
        await nextFrame();
        expect(surface.getView()).toEqual(shown);
        scroll(10);
        await nextFrame();
        expect(surface.getView()).toEqual({ ...shown, y: shown.y - 10 });
    });

    it("keeps the view while two fingers only tremble", async () => {
        const start = surface.getView();
        pointer("pointerdown", "touch", 1, 300, 50);
        pointer("pointerdown", "touch", 2, 300, 150);
        for (const id of [ 1, 2 ]) pointer("pointermove", "touch", id, 306, id === 1 ? 50 : 150);
        await nextFrame();
        expect(surface.getView()).toEqual(start);
        for (const id of [ 1, 2 ]) pointer("pointermove", "touch", id, 340, id === 1 ? 50 : 150);
        await nextFrame();
        expect(surface.getView().y).toBeGreaterThan(start.y + 20);
        for (const id of [ 1, 2 ]) pointer("pointerup", "touch", id, 340, id === 1 ? 50 : 150);
    });

    it("cancels the touches of an iPad on the paper, which Scribble takes otherwise", () => {
        const isPrevented = () => {
            const event = new Event("touchstart", { bubbles: true, cancelable: true });
            container.dispatchEvent(event);
            return event.defaultPrevented;
        };
        expect(isPrevented()).toBe(false);
        vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)");
        expect(isPrevented()).toBe(true);
    });

    it("draws each line of the paper where the view puts it, rounded on its own", async () => {
        // Each tile draws its part of a line, so a line that crosses tiles is drawn in pieces.
        const lines = (calls: number[][]) => [ ...new Set(clipToView(calls, 400, 300)
            .filter(([ , , , height, alpha ]) => height === 1 && alpha < 1)
            .map(([ , y ]) => y)) ].sort((a, b) => a - b);
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        surface = new InkSurface(container, { onChange, onGesture, onStateChange: () => {} });
        fillRects.length = 0;
        surface.load({ version: 2, paper: "ruled", layout: "infinite", strokes: [] });
        expect(lines(fillRects)).toEqual([ 0, 32, 64, 96, 128, 160, 192, 224, 256, 288 ]);

        // Zooming to 70% around the middle puts the origin at (60, 45) and the lines 22.4 px apart.
        surface.zoomBy(0.7);
        fillRects.length = 0;
        await new Promise((resolve) => setTimeout(resolve, 200));
        const zoomed = lines(fillRects);
        expect(zoomed.slice(0, 4)).toEqual([ 0, 23, 45, 67 ]);
        expect(zoomed).toContain(269);
        // The tiles painted once the zoom has settled draw them, each tile at the same positions.
        expect(zoomed.length).toBe(14);
    });

    it("shows a view, or the whole content, around the middle of the container", () => {
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        surface = new InkSurface(container, { onChange, onGesture, onStateChange: () => {} });
        surface.load({ version: 2, paper: "ruled", layout: "infinite", strokes: [] });

        surface.showView({ x: 10, y: 20, zoom: 2 });
        expect(surface.getView()).toEqual({ zoom: 2, x: 180, y: 110 });
        expect(surface.getCenterView()).toEqual({ x: 10, y: 20, zoom: 2 });

        // An empty note shows its origin at the top left, at 100%.
        surface.showView("content");
        expect(surface.getView()).toEqual({ zoom: 1, x: 0, y: 0 });

        // The stroke and its width of 4 on each side span 996 to 2004 across, which fits at 1/3
        // with 32 px to spare on each side, and the top of the ink at 996 lies 32 px down.
        const stroke = createStroke({
            tool: "pen", color: AUTO_COLOR, size: 4, simulatePressure: false,
            points: [ 1000, 1000, 0.5, 2000, 1500, 0.5 ], order: 0
        });
        surface.load({ version: 2, paper: "ruled", layout: "infinite", strokes: [ stroke ] });
        surface.showView("content");
        // The origin lies on a whole pixel, which is 3 world units at this zoom.
        const view = surface.getCenterView();
        expect(Math.abs(view.x - 1500)).toBeLessThanOrEqual(1.5);
        expect(Math.abs(view.y - 1350)).toBeLessThanOrEqual(1.5);
        expect(view.zoom).toBeCloseTo(336 / 1008);

        // Fitting again keeps the part of the ink on screen, as on pages.
        surface.showView({ x: 1500, y: 1400, zoom: 1 });
        surface.showView("content");
        expect(Math.abs(surface.getCenterView().y - 1700)).toBeLessThanOrEqual(1.5);

        // A small drawing is enlarged to at most 200%, from the top of its ink at -4.
        surface.load({ version: 2, paper: "ruled", layout: "infinite", strokes: [ createStroke({ ...stroke, points: [ 0, 0, 0.5, 10, 10, 0.5 ] }) ] });
        surface.showView("content");
        expect(surface.getView()).toMatchObject({ zoom: 2, y: 40 });

        // A note of text boxes alone fits them: 1000 to 2008 across, from the top of the first.
        surface.load({
            version: 2, paper: "ruled", layout: "infinite", strokes: [],
            texts: [ { id: "a", order: 0, html: "<p>a</p>", x: 1000, y: 996, width: 300 }, { id: "b", order: 1, html: "<p>b</p>", x: 1500, y: 1500, width: 508 } ]
        });
        surface.showView("content");
        expect(Math.abs(surface.getCenterView().x - 1504)).toBeLessThanOrEqual(1.5);
        expect(Math.abs(surface.getCenterView().y - 1350)).toBeLessThanOrEqual(1.5);
        expect(surface.getCenterView().zoom).toBeCloseTo(336 / 1008);

        // A box turned half around lies to the left of its corner, from 700 to 1000.
        surface.load({
            version: 3, paper: "ruled", layout: "infinite", strokes: [],
            texts: [ { id: "a", order: 0, html: "<p>a</p>", x: 1000, y: 996, width: 300, rotation: Math.PI } ]
        });
        surface.showView("content");
        expect(Math.abs(surface.getCenterView().x - 850)).toBeLessThanOrEqual(1.5);
    });

    it("shows pages up to an empty one after the last ink, and fits their width", () => {
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        surface = new InkSurface(container, { onChange, onGesture, onStateChange: () => {} });
        surface.load({ version: 2, paper: "blank", layout: "pages", strokes: [] });
        expect(surface.getPageCount()).toBe(1);

        // A new note shows the top of its first page across the width, with room on each side.
        surface.showView("content");
        expect(surface.getCenterView().zoom).toBeCloseTo(336 / 794);
        expect(surface.getView().y).toBe(32);

        // Ink on the second page, which spans 1147 to 2270, shows a third one after it.
        const onPageTwo = createStroke({
            tool: "pen", color: AUTO_COLOR, size: 3, simulatePressure: false,
            points: [ 100, 1500, 0.5, 200, 1520, 0.5 ], order: 0
        });
        surface.load({ version: 2, paper: "blank", layout: "pages", strokes: [ onPageTwo ] });
        expect(surface.getPageCount()).toBe(3);

        // Writing on the first page of an empty note adds a second, and undoing it takes it away.
        surface.load({ version: 2, paper: "blank", layout: "pages", strokes: [] });
        swipe("pen", 2, 100);
        expect(surface.getPageCount()).toBe(2);
        surface.undo();
        expect(surface.getPageCount()).toBe(1);
        surface.redo();
        expect(surface.getPageCount()).toBe(2);

        // A text box counts as well, on the page where it starts, as loaded or as typed.
        const typed = { id: "t1", order: 1, html: "<p>Typed</p>", x: 100, y: 1500, width: 200 };
        surface.load({ version: 2, paper: "blank", layout: "pages", strokes: [], texts: [ typed ] });
        expect(surface.getPageCount()).toBe(3);
        surface.editTextBox("t1", null);
        expect(surface.getPageCount()).toBe(1);
        surface.beginTextBox(typed);
        expect(surface.getPageCount()).toBe(3);
        surface.load({ version: 2, paper: "blank", layout: "pages", strokes: [] });

        // The paper's sheet is filled where the view puts the page, and nothing below the last one.
        fillRects.length = 0;
        surface.showView({ x: 397, y: 0, zoom: 0.25 });
        const sheets = fillRects.filter(([ , , width, height, alpha ]) => alpha === 1 && width === 199 && height < 300);
        // Each tile that the sheet reaches fills it whole, at the same place.
        expect([ ...new Set(sheets.map(([ x, y, , height ]) => [ x, y, height ].join()) ) ]).toEqual([ "101,150,281" ]);
    });

    it("puts the pages on the background of the note list, or on a tint of the text color", () => {
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        container.style.color = "rgb(0, 0, 0)";
        container.style.backgroundColor = "rgb(255, 255, 255)";
        container.style.setProperty("--note-list-view-content-background", "rgba(0, 0, 0, 0.2)");
        surface = new InkSurface(container, { onChange, onGesture, onStateChange });
        surface.load({ version: 2, paper: "blank", layout: "pages", strokes: [] });
        // The fills across the whole tile that covers the view, over the page's own background.
        const desk = () => fillRects
            .map(([ x, y, width, height, alpha ], index) => ({ x, y, width, height, alpha, style: fillRectStyles[index] }))
            .filter(({ x, y, width, height, style }) =>
                x === 0 && y === 0 && width >= 400 && height >= 300 && style !== "rgb(255, 255, 255)")
            .map(({ style, alpha }) => [ style, alpha ]);

        fillRects.length = 0;
        fillRectStyles.length = 0;
        surface.refreshTheme();
        expect(desk()).toEqual([ [ "rgba(0, 0, 0, 0.2)", 1 ] ]);

        // A theme without that background tints the desk with the text color.
        container.style.removeProperty("--note-list-view-content-background");
        fillRects.length = 0;
        fillRectStyles.length = 0;
        surface.refreshTheme();
        expect(desk()).toEqual([ [ "rgb(0, 0, 0)", 0.06 ] ]);
    });

    it("moves between pages at the current zoom and reports the page in view", async () => {
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        surface = new InkSurface(container, { onChange, onGesture, onStateChange });
        const onPageThree = createStroke({
            tool: "pen", color: AUTO_COLOR, size: 3, simulatePressure: false,
            points: [ 100, 2500, 0.5, 200, 2520, 0.5 ], order: 0
        });
        surface.load({ version: 2, paper: "blank", layout: "pages", strokes: [ onPageThree ] });
        surface.showView({ x: 397, y: 150, zoom: 1 });
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ page: 0, pageCount: 4 }));

        // The top of the next page goes 32 px below the top of the view, at the same zoom.
        surface.goToPage(1);
        expect(surface.getView()).toEqual({ zoom: 1, x: 200 - 397, y: 32 - 1147 });
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1 }));

        // Pages outside the note are out of reach.
        surface.goToPage(-1);
        expect(surface.getView().y).toBe(32 - 1147);
        surface.goToPage(4);
        expect(surface.getView().y).toBe(32 - 1147);

        // Scrolling to a page reports it as well.
        container.dispatchEvent(new WheelEvent("wheel", { deltaY: 1200, bubbles: true }));
        await nextFrame();
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    });

    it("undoes on a short tap with two fingers, but not after a pinch", () => {
        swipe("pen", 1, 100);
        swipe("pen", 2, 200);
        expect(onChange).toHaveBeenCalledTimes(2);

        wait(500);
        pointer("pointerdown", "touch", 3, 300);
        pointer("pointerdown", "touch", 4, 320);
        pointer("pointerup", "touch", 3, 300);
        pointer("pointerup", "touch", 4, 320);
        expect(onChange).toHaveBeenCalledTimes(3);

        pointer("pointerdown", "touch", 5, 300);
        pointer("pointerdown", "touch", 6, 320);
        pointer("pointermove", "touch", 6, 380);
        pointer("pointerup", "touch", 5, 300);
        pointer("pointerup", "touch", 6, 380);
        expect(onChange).toHaveBeenCalledTimes(3);

        // A pen that lands on two resting fingers and lifts at once draws, and undoes nothing.
        pointer("pointerdown", "touch", 7, 300);
        pointer("pointerdown", "touch", 8, 320);
        swipe("pen", 9, 400);
        pointer("pointerup", "touch", 7, 300);
        pointer("pointerup", "touch", 8, 320);
        expect(parseInkDocument(surface.serialize()).strokes).toHaveLength(2);

        // With the gesture turned off, the same short tap undoes nothing.
        surface.twoFingerUndo = false;
        wait(500);
        pointer("pointerdown", "touch", 10, 300);
        pointer("pointerdown", "touch", 11, 320);
        pointer("pointerup", "touch", 10, 300);
        pointer("pointerup", "touch", 11, 320);
        expect(parseInkDocument(surface.serialize()).strokes).toHaveLength(2);
    });

    it("shows the straightened line while the pen is still down", async () => {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
        const heights: number[] = [];
        vi.stubGlobal("Path2D", class {
            moveTo(_x: number, y: number) { heights.push(y); }
            quadraticCurveTo(_cx: number, _cy: number, _x: number, y: number) { heights.push(y); }
            closePath() {}
        });
        /** How far the outline drawn in the next frame reaches down, from a line at 100. */
        const drawnBelow = async () => {
            heights.length = 0;
            await nextFrame();
            expect(heights).not.toEqual([]);
            return Math.max(...heights) - 100;
        };
        for (const [ index, y ] of [ 100, 108, 100, 100 ].entries()) {
            pointer(index ? "pointermove" : "pointerdown", "pen", 1, y, 50 + index * 50);
        }
        expect(await drawnBelow()).toBeGreaterThan(5);
        vi.advanceTimersByTime(600);
        expect(onShape).toHaveBeenCalledOnce();
        expect(await drawnBelow()).toBeLessThan(5);
        pointer("pointercancel", "pen", 1, 100, 200);
    });

    it("straightens a line when the pen rests at its end, and moves its end with the pen", () => {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
        /** The `[x, y]` positions of each stroke of the note. */
        const drawn = () => parseInkDocument(surface.serialize()).strokes
            .map(({ points }) => points.filter((_, index) => index % 3 !== 2));
        const draw = (...positions: number[][]) => {
            for (const [ index, [ x, y ] ] of positions.entries()) {
                pointer(index ? "pointermove" : "pointerdown", "pen", 1, y, x);
            }
        };
        const wobblyLine = [ [ 50, 100 ], [ 100, 104 ], [ 150, 97 ], [ 200, 100 ] ];
        const straightLine = [ 50, 100, 150, 115, 250, 130 ];

        // Lifted without a rest, the stroke stays as drawn.
        draw(...wobblyLine);
        vi.advanceTimersByTime(400);
        pointer("pointerup", "pen", 1, 100, 200);
        expect(drawn()).toEqual([ wobblyLine.flat() ]);
        expect(onShape).not.toHaveBeenCalled();
        surface.undo();

        // After a rest the stroke is a line from its start to the pen, wherever the pen goes next.
        // The surface reports the shape while the pen is still down.
        draw(...wobblyLine);
        vi.advanceTimersByTime(600);
        expect(onShape).toHaveBeenCalledOnce();
        pointer("pointermove", "pen", 1, 130, 250);
        pointer("pointerup", "pen", 1, 130, 250);
        expect(drawn()).toEqual([ straightLine ]);

        // The first undo gives back the stroke as drawn and the second removes it.
        surface.undo();
        expect(drawn()).toEqual([ wobblyLine.flat() ]);
        surface.undo();
        expect(drawn()).toEqual([]);
        surface.redo();
        surface.redo();
        expect(drawn()).toEqual([ straightLine ]);
        surface.undo();
        surface.undo();

        // A rest at the end of a curve changes nothing.
        const curve = [ [ 50, 100 ], [ 100, 160 ], [ 150, 160 ], [ 200, 100 ] ];
        draw(...curve);
        vi.advanceTimersByTime(600);
        pointer("pointerup", "pen", 1, 100, 200);
        expect(drawn()).toEqual([ curve.flat() ]);
        expect(onShape).toHaveBeenCalledOnce();
        surface.undo();

        // A rest where a stroke around a rectangle closes puts every point on its sides, and
        // the pen leaves it there.
        const rectangle = [
            [ 50, 100 ], [ 150, 103 ], [ 250, 100 ], [ 247, 150 ], [ 250, 200 ], [ 150, 197 ], [ 50, 200 ], [ 53, 150 ], [ 50, 100 ]
        ];
        draw(...rectangle);
        vi.advanceTimersByTime(600);
        expect(onShape).toHaveBeenCalledTimes(2);
        pointer("pointermove", "pen", 1, 300, 300);
        pointer("pointerup", "pen", 1, 300, 300);
        const [ sides, ...others ] = parseInkDocument(surface.serialize()).strokes;
        expect(others).toEqual([]);
        expect(sides.points.length).toBeGreaterThan(rectangle.length * 3);
        for (let i = 0; i < sides.points.length; i += 3) {
            const [ x, y ] = sides.points.slice(i, i + 2);
            expect(x === 50 || x === 250 || y === 100 || y === 200).toBe(true);
        }
        surface.undo();
        expect(drawn()).toEqual([ rectangle.flat() ]);
        surface.undo();

        // A stroke around a triangle becomes one the same way.
        const triangle = [ [ 50, 100 ], [ 150, 103 ], [ 250, 100 ], [ 203, 180 ], [ 150, 260 ], [ 97, 180 ], [ 50, 100 ] ];
        draw(...triangle);
        vi.advanceTimersByTime(600);
        pointer("pointerup", "pen", 1, 100, 50);
        expect(drawn()[0].length).toBeGreaterThan(triangle.length * 2);
        surface.undo();
        expect(drawn()).toEqual([ triangle.flat() ]);
        surface.undo();

        // A stroke around a circle becomes a circle around the same center.
        const circle: number[][] = [];
        for (let degrees = 0; degrees <= 360; degrees += 20) {
            const radius = degrees % 40 ? 78 : 82;
            circle.push([
                Math.round(200 + radius * Math.cos(degrees * Math.PI / 180)),
                Math.round(200 + radius * Math.sin(degrees * Math.PI / 180))
            ]);
        }
        draw(...circle);
        vi.advanceTimersByTime(600);
        pointer("pointerup", "pen", 1, 200, 282);
        const [ round ] = drawn();
        expect(round.length).toBeGreaterThan(circle.length * 2);
        for (let i = 0; i < round.length; i += 2) {
            expect(Math.abs(Math.hypot(round[i] - 200, round[i + 1] - 200) - 80)).toBeLessThan(3);
        }
        surface.undo();
        surface.undo();

        // A shaft and two barbs become an arrow from the same start to the same tip.
        const arrow = [
            [ 300, 100 ], [ 250, 101 ], [ 200, 102 ], [ 150, 101 ], [ 100, 100 ],
            [ 120, 85 ], [ 140, 70 ], [ 120, 85 ], [ 100, 100 ], [ 115, 105 ], [ 130, 110 ]
        ];
        draw(...arrow);
        vi.advanceTimersByTime(600);
        pointer("pointerup", "pen", 1, 110, 130);
        const [ straight ] = drawn();
        expect(straight.slice(0, 2)).toEqual([ 300, 100 ]);
        expect(straight.length).toBeGreaterThan(arrow.length * 2);
        // The shaft is level from its start to the tip, where the stroke first turns back.
        const turn = straight.findIndex((x, index) => index % 2 === 0 && x === 100);
        expect(turn).toBeGreaterThan(0);
        expect(new Set(straight.slice(0, turn + 2).filter((_, index) => index % 2))).toEqual(new Set([ 100 ]));
    });

    it("draws the ink and the paper again in the colors of a new theme", async () => {
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        container.style.color = "rgb(0, 0, 0)";
        container.style.backgroundColor = "rgb(255, 255, 255)";
        surface = new InkSurface(container, { onChange, onGesture, onStateChange });
        const stroke = createStroke({
            tool: "pen", color: AUTO_COLOR, size: 3, simulatePressure: false,
            points: [ 10, 10, 0.5, 60, 10, 0.5 ], order: 0
        });
        surface.load({ version: 2, paper: "ruled", layout: "infinite", strokes: [ stroke ] });
        expect(fills).toContain("rgb(0, 0, 0)");

        container.style.color = "rgb(240, 240, 240)";
        container.style.backgroundColor = "rgb(20, 20, 20)";
        fills.length = 0;
        fillRects.length = 0;
        surface.refreshTheme();
        expect(fills).toEqual([ "rgb(240, 240, 240)" ]);
        expect(clipToView(fillRects, 400, 300)[0]).toEqual([ 0, 0, 400, 300, 1 ]);

        // The stroke being drawn takes the new color as well.
        surface.load({ version: 2, paper: "ruled", layout: "infinite", strokes: [] });
        pointer("pointerdown", "pen", 1, 100);
        pointer("pointermove", "pen", 1, 140);
        await nextFrame();
        container.style.color = "rgb(200, 0, 0)";
        fills.length = 0;
        surface.refreshTheme();
        await nextFrame();
        expect(fills).toContain("rgb(200, 0, 0)");
        expect(fills).not.toContain("rgb(240, 240, 240)");
    });

    it("lightens dark ink in a dark theme, and keeps the color it was saved in", async () => {
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        container.style.color = "rgb(0, 0, 0)";
        container.style.backgroundColor = "rgb(255, 255, 255)";
        surface = new InkSurface(container, { onChange, onGesture, onStateChange });
        const stroke = (color: string, order: number) => createStroke({
            tool: "pen", color, size: 3, simulatePressure: false, points: [ 10, 10 + order * 20, 0.5, 60, 10 + order * 20, 0.5 ], order
        });
        // Dark blue, and a red that reads on both.
        fills.length = 0;
        surface.load({ version: 2, paper: "ruled", layout: "infinite", strokes: [ stroke("#004f8b", 0), stroke("#e64d4d", 1) ] });
        expect(fills).toEqual([ "#004f8b", "#e64d4d" ]);

        container.style.color = "rgb(240, 240, 240)";
        container.style.backgroundColor = "rgb(20, 20, 20)";
        fills.length = 0;
        surface.refreshTheme();
        expect(fills).toEqual([ "#74c3ff", "#e64d4d" ]);
        expect(JSON.parse(surface.serialize()).objects.map(({ c }: { c?: string }) => c)).toEqual([ "#004f8b", "#e64d4d" ]);

        // The stroke being drawn takes the same color as the finished one.
        surface.load({ version: 2, paper: "ruled", layout: "infinite", strokes: [] });
        surface.color = "#004f8b";
        fills.length = 0;
        pointer("pointerdown", "pen", 1, 100);
        pointer("pointermove", "pen", 1, 140);
        await nextFrame();
        expect(fills).toContain("#74c3ff");
        expect(fills).not.toContain("#004f8b");
    });

    it("draws the note in light colors in a dark theme while its paper is always light", () => {
        const style = document.createElement("style");
        style.textContent = `div.dark { color: rgb(240, 240, 240); background-color: rgb(20, 20, 20); }
            div.dark.light-paper { color: rgb(0, 0, 0); background-color: rgb(255, 255, 255); }`;
        document.head.append(style);
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        container.classList.add("dark");
        surface = new InkSurface(container, { onChange, onGesture, onStateChange });
        const stroke = createStroke({
            tool: "pen", color: "#004f8b", size: 3, simulatePressure: false, points: [ 10, 10, 0.5, 60, 10, 0.5 ], order: 0
        });
        surface.load({ version: 2, paper: "ruled", layout: "infinite", strokes: [ stroke ] });
        fills.length = 0;
        expect(surface.setLightPaper(true)).toBe(true);
        expect(container.classList.contains("light-paper")).toBe(true);
        expect(fills).toEqual([ "#004f8b" ]);
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ lightPaper: true }));
        // The `#alwaysLight` label holds it, so the content does not change.
        expect(JSON.parse(surface.serialize())).not.toHaveProperty("lightPaper");
        expect(onChange).not.toHaveBeenCalled();
        expect(surface.setLightPaper(true)).toBe(false);

        // Another document of the same note keeps it.
        surface.load({ version: 2, paper: "ruled", layout: "infinite", strokes: [ stroke ] });
        expect(container.classList.contains("light-paper")).toBe(true);

        fills.length = 0;
        expect(surface.setLightPaper(false)).toBe(true);
        expect(container.classList.contains("light-paper")).toBe(false);
        expect(fills).toEqual([ "#74c3ff" ]);
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ lightPaper: false }));
        style.remove();
    });

    it("erases the parts of strokes the eraser covers, in one step to undo", () => {
        const strokes = () => parseInkDocument(surface.serialize()).strokes;
        const drag = (pointerId: number, fromX: number, toX: number) => {
            pointer("pointerdown", "pen", pointerId, 100, fromX);
            for (let x = fromX; x <= toX; x += 10) pointer("pointermove", "pen", pointerId, 100, x);
            pointer("pointerup", "pen", pointerId, 100, toX);
        };
        drag(1, 0, 200);
        const drawn = strokes()[0].points.length;

        // A tap cuts the line in two.
        surface.tool = "eraser";
        surface.eraserMode = "partial";
        drag(2, 100, 100);
        expect(strokes()).toHaveLength(2);
        expect(Math.max(...strokes()[0].points.filter((_, i) => i % 3 === 0))).toBeLessThan(100);
        surface.undo();
        expect(strokes().map((stroke) => stroke.points.length)).toEqual([ drawn ]);
        surface.redo();
        expect(strokes()).toHaveLength(2);
        surface.undo();

        // A drag erases the pieces it cuts as it goes, and undoing it gives back the line alone.
        drag(3, 100, 220);
        expect(strokes()).toHaveLength(1);
        surface.undo();
        expect(strokes().map((stroke) => stroke.points.length)).toEqual([ drawn ]);

        // An erase with a finger that a second finger turns into a pinch leaves the line as it was.
        surface.fingerDrawing = true;
        wait(500);
        pointer("pointerdown", "touch", 4, 100, 60);
        for (let x = 70; x <= 140; x += 10) pointer("pointermove", "touch", 4, 100, x);
        expect(strokes().length).toBeGreaterThan(1);
        pointer("pointerdown", "touch", 5, 300, 300);
        expect(strokes().map((stroke) => stroke.points.length)).toEqual([ drawn ]);
        pointer("pointerup", "touch", 5, 300, 300);
        pointer("pointerup", "touch", 4, 100, 140);

        surface.eraserMode = "stroke";
        drag(5, 100, 100);
        expect(strokes()).toHaveLength(0);

        // A stroke that bends around the eraser stays, until the eraser touches its ink.
        surface.load({
            version: 2, paper: "blank", layout: "infinite", strokes: [ createStroke({
                tool: "pen", color: AUTO_COLOR, size: 2, simulatePressure: false, order: 0,
                points: [ 100, 200, 0.5, 200, 60, 0.5, 300, 200, 0.5 ]
            }) ]
        });
        drag(6, 0, 0);
        pointer("pointerdown", "pen", 7, 180, 200);
        pointer("pointerup", "pen", 7, 180, 200);
        expect(strokes()).toHaveLength(1);
        pointer("pointerdown", "pen", 8, 62, 200);
        pointer("pointerup", "pen", 8, 62, 200);
        expect(strokes()).toHaveLength(0);
    });

    it("lays a highlighter with darken, or lighten on dark paper, live and once drawn", async () => {
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        container.style.backgroundColor = "rgb(255, 255, 255)";
        surface = new InkSurface(container, { onChange, onGesture, onStateChange });
        const layer = container.querySelector<HTMLElement>(".handwriting-live-layer");
        expect(layer).not.toBeNull();
        const highlight = async (id: number, y: number) => {
            surface.tool = "highlighter";
            pointer("pointerdown", "pen", id, y, 0);
            for (let x = 0; x <= 200; x += 10) pointer("pointermove", "pen", id, y, x);
            const live = [ layer?.style.opacity, layer?.style.mixBlendMode ];
            fillPaints.length = 0;
            pointer("pointerup", "pen", id, y, 200);
            await nextFrame();
            return { live, drawn: [ ...new Set(fillPaints.map((paint) => paint.join(" "))) ] };
        };

        surface.load({ version: 2, paper: "ruled", layout: "infinite", strokes: [] });
        expect(await highlight(1, 100)).toEqual({ live: [ "0.5", "darken" ], drawn: [ "0.5 darken" ] });

        container.style.backgroundColor = "rgb(20, 20, 20)";
        surface.refreshTheme();
        expect(await highlight(2, 150))
            .toEqual({ live: [ "0.5", "lighten" ], drawn: [ "0.5 lighten" ] });

        surface.tool = "pen";
        pointer("pointerdown", "pen", 3, 200, 0);
        expect([ layer?.style.opacity, layer?.style.mixBlendMode ]).toEqual([ "", "" ]);
        pointer("pointerup", "pen", 3, 200, 0);
    });

    it("keeps a highlighter stroke that it cuts one stroke, and saves each of its pieces", () => {
        const objects = (): { id: string, g?: string }[] => JSON.parse(surface.serialize()).objects;
        surface.tool = "highlighter";
        pointer("pointerdown", "pen", 1, 100, 0);
        for (let x = 0; x <= 200; x += 10) pointer("pointermove", "pen", 1, 100, x);
        pointer("pointerup", "pen", 1, 100, 200);

        surface.tool = "eraser";
        surface.eraserMode = "partial";
        pointer("pointerdown", "pen", 2, 100, 100);
        pointer("pointerup", "pen", 2, 100, 100);
        const [ { id } ] = objects();
        expect(objects().map(({ g }) => g)).toEqual([ id, id ]);
        expect(parseInkDocument(surface.serialize()).strokes).toHaveLength(1);

        // A copy is one stroke too, with an `id` of its own.
        surface.selectAll();
        surface.duplicateSelection();
        const copies = objects().slice(2);
        expect(copies.map(({ g }) => g)).toEqual([ copies[0].id, copies[0].id ]);
        expect(copies[0].id).not.toBe(id);

        surface.undo();
        surface.undo();
        expect(objects().map(({ g }) => g)).toEqual([ undefined ]);
    });

    it("shows the eraser at a pen while it erases, as Windows hides the cursor of a pen on the screen", () => {
        surface.tool = "eraser";
        const ring = () => container.querySelector<HTMLElement>(".handwriting-eraser-ring");
        expect(ring()?.hidden).toBe(true);

        pointer("pointerdown", "pen", 1, 100, 50);
        expect(ring()?.hidden).toBe(false);
        expect(ring()?.style.transform).toBe("translate(50px, 100px)");
        pointer("pointermove", "pen", 1, 120, 70);
        expect(ring()?.style.transform).toBe("translate(70px, 120px)");
        pointer("pointerup", "pen", 1, 120, 70);
        expect(ring()?.hidden).toBe(true);

        // The eraser end of a pen shows it too, but not a mouse, which keeps its cursor.
        pointer("pointerdown", "pen", 2, 100, 50, 32);
        expect(ring()?.hidden).toBe(false);
        pointer("pointerup", "pen", 2, 100, 50);
        pointer("pointerdown", "mouse", 4, 100, 50);
        expect(ring()?.hidden).toBe(true);
        pointer("pointerup", "mouse", 4, 100, 50);
    });

    it("lets go of the tiles left far behind", async () => {
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        surface = new InkSurface(container, { onChange, onGesture, onStateChange: () => {} });
        surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [] });
        surface.showView({ x: 200, y: 150, zoom: 1 });
        const tileOrigins = () => [ ...container.querySelectorAll<HTMLElement>(".handwriting-tile-generation canvas") ]
            .map(({ style }) => style.left);
        const start = tileOrigins();
        expect(start).toContain("0px");
        for (let i = 0; i < 10; i++) {
            container.dispatchEvent(new WheelEvent("wheel", { deltaX: 1000, bubbles: true }));
            await nextFrame();
        }
        expect(tileOrigins()).toContain(`${19 * 512}px`);
        expect(tileOrigins()).not.toContain("512px");
        expect(tileOrigins().length).toBeLessThan(start.length * 3);
    });

    it("draws the end of a stroke on a canvas just around it, which follows the pen", async () => {
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 2000, 1500));
        surface = new InkSurface(container, { onChange, onGesture, onStateChange: () => {} });
        surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [] });
        // Far down the canvas, where the screen shows world y 2000 to 3500.
        surface.showView({ x: 1000, y: 2750, zoom: 1 });
        const live = container.querySelector<HTMLCanvasElement>(".handwriting-live-layer canvas:last-child");
        if (!live) throw new Error("expected the live canvas");

        pointer("pointerdown", "pen", 1, 100, 400);
        for (let x = 420; x <= 600; x += 20) pointer("pointermove", "pen", 1, 100, x);
        await nextFrame();
        // The stroke spans 400 to 600 across at 100 down the screen, and the canvas that much and
        // 128 px around it.
        expect(live.width).toBeLessThan(500);
        expect(parseFloat(live.style.left)).toBeGreaterThan(250);
        expect(parseFloat(live.style.left)).toBeLessThan(400);
        expect(live.style.width).toBe(`${live.width}px`);
        // `left` places it in a right-to-left language too, where `right` of the stylesheet would win.
        expect(live.style.right).toBe("auto");
        expect(live.height).toBeGreaterThan(200);
        expect(parseFloat(live.style.top)).toBe(0);

        // Once the start of a long stroke has settled, the canvas covers only its end.
        for (let x = 620; x <= 1900; x += 20) pointer("pointermove", "pen", 1, 100, x);
        await nextFrame();
        expect(parseFloat(live.style.left)).toBeGreaterThan(600);
        expect(parseFloat(live.style.left) + live.width).toBeGreaterThanOrEqual(1900);
        pointer("pointerup", "pen", 1, 100, 1900);
    });

    describe("images", () => {
        const URL = "api/attachments/abc/image/exercise.png";
        const picture = document.createElement("canvas");
        const loadImage = vi.fn();
        const objects = (): Record<string, unknown>[] => JSON.parse(surface.serialize()).objects;
        /** The saved images, without what tells one object from another. */
        const images = () => objects().filter(({ o }) => o === "image").map(({ o, id, at, ...image }) => image);
        const box = () => container.querySelector<HTMLElement>(".handwriting-selection-box");
        const hasSelection = () => onStateChange.mock.lastCall?.[0].hasSelection;

        beforeEach(() => {
            loadImage.mockReset().mockResolvedValue(picture);
            surface.destroy();
            vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
            surface = new InkSurface(container, { onChange, onGesture, onStateChange, loadImage });
            surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [] });
        });

        function dragHandle(handle: string, toX: number, toY: number) {
            const element = container.querySelector(`[data-handle="${handle}"]`);
            expect(element).not.toBeNull();
            element?.dispatchEvent(new PointerEvent("pointerdown", {
                pointerId: 9, pointerType: "mouse", clientX: 0, clientY: 0, button: 0, buttons: 1, bubbles: true
            }));
            pointer("pointermove", "mouse", 9, toY, toX);
            pointer("pointerup", "mouse", 9, toY, toX);
        }

        it("adds an image to the middle of the view, under the ink, and draws its picture once loaded", async () => {
            // A picture of 1000 by 500 pixels fills 80% of the view of 400 by 300.
            surface.addImage(URL, 1000, 500);
            expect(images()).toEqual([ { url: URL, x: 40, y: 70, w: 320, h: 160 } ]);
            expect(loadImage).toHaveBeenCalledExactlyOnceWith(URL);
            expect(onChange).toHaveBeenCalledOnce();
            expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ hasSelection: true, canUndo: true }));
            expect(box()?.hidden).toBe(false);
            expect(box()?.style).toMatchObject({ left: "40px", top: "70px", width: "320px", height: "160px" });
            // Until the picture loads, a tint of the text color fills its place.
            expect(fillRects).toContainEqual([ 40, 70, 320, 160, 0.08 ]);
            expect(drawImages).toEqual([]);

            await new Promise((resolve) => setTimeout(resolve));
            expect(drawImages).toContainEqual([ picture, 40, 70, 320, 160 ]);

            // The pen writes over the image, which stays where it is.
            swipe("pen", 1, 100);
            expect(parseInkDocument(surface.serialize()).strokes).toHaveLength(1);
            expect(images()).toHaveLength(1);

            // The view follows the image, and a note reloaded asks for no picture again.
            surface.zoomBy(2);
            expect(box()?.style).toMatchObject({ width: "640px", height: "320px" });
            surface.load(parseInkDocument(surface.serialize()));
            expect(hasSelection()).toBe(false);
            expect(loadImage).toHaveBeenCalledOnce();

            // A dark theme shows the picture in its own colors, with no darkened copy made of it.
            container.style.backgroundColor = "rgb(20, 20, 20)";
            drawImages.length = 0;
            surface.refreshTheme();
            expect(drawImages).toContainEqual([ picture, 40, 70, 320, 160 ]);
            expect(drawImages).not.toContainEqual([ picture, 0, 0, 300, 150 ]);
        });

        it("saves each object with an ID and a time of its own, in drawing order", () => {
            vi.spyOn(Date, "now").mockReturnValue(1700000000000);
            swipe("pen", 1, 100);
            surface.addImage(URL, 1000, 500);
            swipe("pen", 2, 200);
            surface.addImage(URL, 100, 50);
            const boxOrder = surface.takeOrder();
            surface.beginTextBox({ id: "box", order: boxOrder, x: 0, y: 0, width: 100, html: "<p>a</p>" });

            // A new image goes under the ink and the text, and over the images already there.
            const saved = objects();
            expect(saved.map(({ o, w }) => [ o, w ])).toEqual([
                [ "image", 320 ], [ "image", 100 ], [ undefined, 3 ], [ undefined, 3 ], [ "text", 100 ]
            ]);
            const ids = saved.map(({ id }) => id);
            expect(new Set(ids).size).toBe(5);
            expect(saved.slice(0, 4).map(({ at }) => at)).toEqual([ 1700000000000, 1700000000000, 1700000000000, 1700000000000 ]);

            // Reading the note again, moving an image and undoing leave each object its ID.
            surface.load(parseInkDocument(surface.serialize()));
            expect(objects().map(({ id }) => id)).toEqual(ids);
            surface.tool = "select";
            pointer("pointerdown", "pen", 1, 100, 100);
            pointer("pointermove", "pen", 1, 130, 120);
            pointer("pointerup", "pen", 1, 130, 120);
            expect(objects().map(({ id }) => id)).toEqual(ids);

            // A stroke drawn after the note was read lies over all of them.
            surface.tool = "pen";
            swipe("pen", 3, 250);
            expect(objects().map(({ o }) => o)).toEqual([ "image", "image", undefined, undefined, "text", undefined ]);
        });

        it("writes back what a later build saved and this one does not read", () => {
            const saved = JSON.stringify({
                version: 2, paper: "blank", layout: "infinite", audio: "api/attachments/abc/open",
                objects: [ { id: "a", w: 3, p: [ 0, 0, 128, 10, 0, 0 ], tilt: 4 }, { o: "shape", id: "b" } ]
            });
            surface.load(parseInkDocument(saved));
            swipe("pen", 1, 100);
            const again = JSON.parse(surface.serialize());
            expect(again.audio).toBe("api/attachments/abc/open");
            expect(again.objects.slice(0, 2)).toEqual(JSON.parse(saved).objects);
            expect(again.objects).toHaveLength(3);
        });

        it("asks for the text of the text boxes that can reach the first page, once one changes", async () => {
            const measureTexts = vi.fn().mockReturnValue([]);
            surface.destroy();
            surface = new InkSurface(container, { onChange, onGesture, onStateChange, loadImage, measureTexts });
            surface.load({ version: 2, paper: "blank", layout: "pages", strokes: [] });
            expect(await surface.exportThumbnail()).toBeUndefined();

            const box = (id: string, x: number, y: number) => ({ id, order: surface.takeOrder(), x, y, width: 100, html: "<p>a</p>" });
            const [ onPage, above, below, beside ] = [ box("a", 10, 10), box("b", 10, -500), box("c", 10, 5000), box("d", 2000, 10) ];
            // A box on another page leaves the picture as it is.
            surface.beginTextBox(below);
            expect(await surface.exportThumbnail()).toBeUndefined();

            for (const other of [ onPage, above, beside ]) {
                surface.beginTextBox(other);
            }
            expect(await surface.exportThumbnail()).toBeDefined();
            expect(measureTexts).toHaveBeenLastCalledWith([ onPage, above ]);

            // On a canvas without bounds, every box is part of the picture.
            surface.setLayout("infinite");
            await surface.exportThumbnail();
            expect(measureTexts).toHaveBeenLastCalledWith([ onPage, above, below, beside ]);
        });

        it("moves, resizes and deletes the selected image with the select tool, each in one step to undo", async () => {
            surface.addImage(URL, 1000, 500);
            surface.tool = "select";
            onChange.mockClear();

            // A drag on the image moves it, with a pen, a mouse or a finger.
            pointer("pointerdown", "pen", 1, 100, 50);
            pointer("pointermove", "pen", 1, 130, 70);
            pointer("pointerup", "pen", 1, 130, 70);
            expect(images()).toEqual([ { url: URL, x: 60, y: 100, w: 320, h: 160 } ]);
            expect(onChange).toHaveBeenCalledOnce();
            expect(onGesture).toHaveBeenCalled();
            wait(500);
            pointer("pointerdown", "touch", 2, 150, 100);
            pointer("pointermove", "touch", 2, 140, 90);
            pointer("pointerup", "touch", 2, 140, 90);
            expect(images()[0]).toMatchObject({ x: 50, y: 90 });
            surface.undo();
            surface.undo();
            expect(images()[0]).toMatchObject({ x: 40, y: 70 });
            expect(hasSelection()).toBe(true);
            surface.redo();
            expect(images()[0]).toMatchObject({ x: 60, y: 100 });

            // A drag that ends where it started changes nothing, and the tiles draw the image again.
            onChange.mockClear();
            pointer("pointerdown", "mouse", 5, 150, 100);
            pointer("pointermove", "mouse", 5, 250, 200);
            // The frame takes the image off the tiles, onto the picture that follows the pointer.
            await nextFrame();
            drawImages.length = 0;
            pointer("pointermove", "mouse", 5, 150, 100);
            pointer("pointerup", "mouse", 5, 150, 100);
            expect(images()[0]).toMatchObject({ x: 60, y: 100 });
            expect(onChange).not.toHaveBeenCalled();
            expect(drawImages.length).toBeGreaterThan(0);

            // A press that does not move, or a drag that the pointer cancels, changes nothing.
            onChange.mockClear();
            pointer("pointerdown", "mouse", 3, 150, 100);
            pointer("pointerup", "mouse", 3, 150, 100);
            pointer("pointerdown", "mouse", 4, 150, 100);
            pointer("pointermove", "mouse", 4, 250, 200);
            pointer("pointercancel", "mouse", 4, 250, 200);
            expect(images()[0]).toMatchObject({ x: 60, y: 100 });
            expect(onChange).not.toHaveBeenCalled();

            // A handle resizes it from the opposite corner, keeping its proportions.
            dragHandle("se", 220, 180);
            expect(images()).toEqual([ { url: URL, x: 60, y: 100, w: 160, h: 80 } ]);
            dragHandle("nw", 20, 80);
            expect(images()).toEqual([ { url: URL, x: 20, y: 80, w: 200, h: 100 } ]);
            expect(box()?.style).toMatchObject({ left: "20px", top: "80px", width: "200px" });

            // The bar over the box moves the image, though the press lies outside it.
            const bar = box()?.querySelector(".handwriting-box-bar");
            expect(bar).not.toBeNull();
            const press = { pointerType: "mouse", clientX: 0, clientY: 0, button: 0, buttons: 1, bubbles: true };
            bar?.dispatchEvent(new PointerEvent("pointerdown", { ...press, pointerId: 10 }));
            pointer("pointermove", "mouse", 10, 10, 30);
            pointer("pointerup", "mouse", 10, 10, 30);
            expect(images()).toEqual([ { url: URL, x: 50, y: 90, w: 200, h: 100 } ]);
            expect(hasSelection()).toBe(true);

            // Its buttons duplicate and delete the image, and a press on a button starts no drag.
            const duplicate = bar?.querySelector("button.bx-duplicate");
            expect(duplicate).not.toBeNull();
            // A pen on an iPad gets no `click`, so the press acts on `pointerup`; the keyboard still clicks.
            duplicate?.dispatchEvent(new PointerEvent("pointerdown", { ...press, pointerId: 11 }));
            duplicate?.dispatchEvent(new PointerEvent("pointerup", { ...press, pointerId: 11, buttons: 0 }));
            expect(images()).toEqual([ { url: URL, x: 50, y: 90, w: 200, h: 100 }, { url: URL, x: 74, y: 114, w: 200, h: 100 } ]);
            // Undoing takes the selected copy away, and the original is picked again with a tap.
            surface.undo();
            expect(hasSelection()).toBe(false);
            pointer("pointerdown", "mouse", 13, 100, 150);
            pointer("pointerup", "mouse", 13, 100, 150);
            const remove = bar?.querySelector("button.bx-trash");
            expect(remove).not.toBeNull();
            remove?.dispatchEvent(new PointerEvent("pointerdown", { ...press, pointerId: 12 }));
            (remove as HTMLElement | null)?.click();
            expect(images()).toEqual([]);
            expect(hasSelection()).toBe(false);
            expect(box()?.hidden).toBe(true);
            surface.undo();
            expect(images()).toHaveLength(1);
        });

        it("crops the selected image from its bar or on a double tap, in one step to undo", async () => {
            surface.addImage(URL, 1000, 500);
            await new Promise((resolve) => setTimeout(resolve));
            surface.tool = "select";
            onChange.mockClear();
            const shown = () => container.querySelector<HTMLElement>(".handwriting-crop-shown");
            const isCropping = () => onStateChange.mock.lastCall?.[0].isCropping;
            const press = { pointerType: "mouse", clientX: 0, clientY: 0, button: 0, buttons: 1, bubbles: true };

            // The bar of an image selected alone crops it, in place of the selection.
            const cropButton = box()?.querySelector("button.bx-crop");
            expect(cropButton).not.toBeNull();
            cropButton?.dispatchEvent(new PointerEvent("pointerdown", { ...press, pointerId: 1 }));
            cropButton?.dispatchEvent(new PointerEvent("pointerup", { ...press, pointerId: 1, buttons: 0 }));
            expect(isCropping()).toBe(true);
            expect(box()?.hidden).toBe(true);
            expect(shown()?.style).toMatchObject({ left: "40px", top: "70px", width: "320px", height: "160px" });

            // The left handle moves the left side, and a drag inside slides the picture to the right.
            const left = container.querySelector(`[data-crop-handle="w"]`);
            expect(left).not.toBeNull();
            left?.dispatchEvent(new PointerEvent("pointerdown", { ...press, pointerId: 2, clientX: 40, clientY: 150 }));
            pointer("pointermove", "mouse", 2, 150, 120);
            pointer("pointerup", "mouse", 2, 150, 120);
            expect(shown()?.style).toMatchObject({ left: "120px", width: "240px" });
            pointer("pointerdown", "mouse", 3, 150, 200);
            pointer("pointermove", "mouse", 3, 150, 220);
            pointer("pointerup", "mouse", 3, 150, 220);
            expect(images()).toEqual([ { url: URL, x: 40, y: 70, w: 320, h: 160 } ]);
            expect(onChange).not.toHaveBeenCalled();

            // Done keeps the crop as one step, and selects the image.
            surface.finishCrop();
            expect(shown()).toBeNull();
            expect(images()).toEqual([ { url: URL, x: 120, y: 70, w: 240, h: 160, c: [ 0.1875, 0, 0.75, 1 ] } ]);
            expect(onChange).toHaveBeenCalledOnce();
            expect(hasSelection()).toBe(true);
            surface.undo();
            expect(images()).toEqual([ { url: URL, x: 40, y: 70, w: 320, h: 160 } ]);

            // Two taps on the image start a crop, which an undo leaves without a step.
            wait(500);
            for (const pointerId of [ 4, 5 ]) {
                pointer("pointerdown", "mouse", pointerId, 150, 200);
                pointer("pointerup", "mouse", pointerId, 150, 200);
            }
            expect(isCropping()).toBe(true);
            onChange.mockClear();
            surface.undo();
            expect(isCropping()).toBe(false);
            expect(images()).toEqual([ { url: URL, x: 40, y: 70, w: 320, h: 160 } ]);
            expect(onChange).not.toHaveBeenCalled();

            // A press outside the crop ends it, and one that changed nothing adds no step.
            wait(500);
            for (const pointerId of [ 6, 7 ]) {
                pointer("pointerdown", "mouse", pointerId, 150, 200);
                pointer("pointerup", "mouse", pointerId, 150, 200);
            }
            expect(isCropping()).toBe(true);
            pointer("pointerdown", "mouse", 8, 290, 390);
            pointer("pointerup", "mouse", 8, 290, 390);
            expect(isCropping()).toBe(false);
            expect(onChange).not.toHaveBeenCalled();
            expect(hasSelection()).toBe(true);
        });

        it("crops an image only once its picture has loaded, and leaves it alone when undone during a drag", async () => {
            let finishLoading = (_picture: HTMLCanvasElement) => {};
            loadImage.mockReturnValue(new Promise((resolve) => {
                finishLoading = resolve;
            }));
            surface.addImage(URL, 1000, 500);
            surface.tool = "select";
            const isCropping = () => onStateChange.mock.lastCall?.[0].isCropping;
            const doubleTap = () => {
                wait(500);
                for (const pointerId of [ 4, 5 ]) {
                    pointer("pointerdown", "mouse", pointerId, 150, 200);
                    pointer("pointerup", "mouse", pointerId, 150, 200);
                }
            };
            doubleTap();
            expect(isCropping()).toBe(false);
            finishLoading(picture);
            await new Promise((resolve) => setTimeout(resolve));
            doubleTap();
            expect(isCropping()).toBe(true);

            container.querySelector(`[data-crop-handle="w"]`)?.dispatchEvent(new PointerEvent("pointerdown", {
                pointerId: 6, pointerType: "mouse", clientX: 40, clientY: 150, button: 0, buttons: 1, bubbles: true
            }));
            pointer("pointermove", "mouse", 6, 150, 120);
            surface.undo();
            pointer("pointermove", "mouse", 6, 150, 160);
            pointer("pointerup", "mouse", 6, 150, 160);
            expect(isCropping()).toBe(false);
            expect(images()).toEqual([ { url: URL, x: 40, y: 70, w: 320, h: 160 } ]);
            // The drag has ended with the crop, so the next press starts one of its own.
            pointer("pointerdown", "mouse", 7, 150, 200);
            pointer("pointermove", "mouse", 7, 160, 230);
            pointer("pointerup", "mouse", 7, 160, 230);
            expect(images()).toMatchObject([ { x: 70, y: 80 } ]);
        });

        it("presses a box only with the select tool while nothing else is pressed, and takes one out with Shift", () => {
            const text = { id: "t", order: 0, x: 100, y: 100, width: 100, html: "<p>a</p>" };
            const note = { id: "n", order: 1, noteId: "other", x: 220, y: 100, width: 60, height: 40 };
            surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [], texts: [ text ], notes: [ note ] });
            const selected = () => {
                const { texts = [], notes = [] } = parseInkDocument(surface.copySelection());
                return [ ...texts, ...notes ].map(({ id }) => id);
            };
            const press = (shiftKey = false) => new PointerEvent("pointerdown", {
                pointerId: 5, pointerType: "mouse", button: 0, buttons: 1, shiftKey, bubbles: true
            });
            surface.pressBox(press(), note, false);
            expect(selected()).toEqual([]);
            surface.tool = "select";
            pointer("pointerdown", "pen", 1, 10, 10);
            surface.pressBox(press(), note, false);
            expect(selected()).toEqual([]);
            pointer("pointerup", "pen", 1, 10, 10);

            surface.pressBox(press(), note, false);
            surface.pressBox(press(true), text, false);
            expect(selected()).toEqual([ "t", "n" ]);
            surface.pressBox(press(true), note, false);
            expect(selected()).toEqual([ "t" ]);

            // A lasso around one box leaves out the other.
            pointer("pointerdown", "mouse", 2, 90, 210);
            for (const [ y, x ] of [ [ 90, 300 ], [ 160, 300 ], [ 160, 210 ] ]) {
                pointer("pointermove", "mouse", 2, y, x);
            }
            pointer("pointerup", "mouse", 2, 160, 210);
            expect(selected()).toEqual([ "n" ]);
        });

        it("gives back a text box that was emptied, in one step to undo, and selects none", () => {
            const text = { id: "t", order: 0, x: 100, y: 100, width: 100, html: "<p>a</p>" };
            surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [], texts: [ text ] });
            surface.editTextBox("t", { html: "" });
            surface.editTextBox("t", null);
            surface.commitBoxEdits("t");
            expect(surface.getTextBoxes()).toEqual([]);
            expect(hasSelection()).toBe(false);
            surface.undo();
            expect(surface.getTextBoxes()).toEqual([ text ]);
            expect(onStateChange.mock.lastCall?.[0]).toMatchObject({ canUndo: false, canRedo: true });
        });

        it("selects text boxes and note boxes with the lasso, and moves, resizes, copies and deletes them", () => {
            const onBoxDrag = vi.fn();
            const onBoxesChange = vi.fn();
            const openNote = vi.fn();
            const openTextBox = vi.fn();
            surface.destroy();
            surface = new InkSurface(container, {
                onChange, onGesture, onStateChange, loadImage, onBoxDrag, onBoxesChange, openNote, openTextBox,
                getTextBoxLayout: () => ({ height: 40, fontSize: 16 })
            });
            const text = { id: "t", order: 0, x: 100, y: 100, width: 100, html: "<p>a</p>" };
            const note = { id: "n", order: 1, noteId: "other", x: 220, y: 100, width: 60, height: 40 };
            surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [], texts: [ text ], notes: [ note ] });
            surface.tool = "select";
            const boxes = () => objects().map(({ id, at, ...box }) => box);
            const boxHandle = () => container.querySelector<HTMLElement>('[data-handle="box"]');

            // A text box is as tall as it is laid out, and a selection with a box has no rotate handle.
            pointer("pointerdown", "mouse", 1, 90, 90);
            for (const [ y, x ] of [ [ 90, 300 ], [ 160, 300 ], [ 160, 90 ] ]) {
                pointer("pointermove", "mouse", 1, y, x);
            }
            pointer("pointerup", "mouse", 1, 160, 90);
            expect(hasSelection()).toBe(true);
            expect(boxHandle()?.hidden).toBe(true);
            expect(box()?.style).toMatchObject({ left: "100px", top: "100px", width: "180px", height: "40px" });
            expect(container.querySelector<HTMLElement>('[data-handle="rotate"]')?.hidden).toBe(false);

            // The boxes follow a drag, and land in one step to undo.
            pointer("pointerdown", "mouse", 2, 120, 150);
            pointer("pointermove", "mouse", 2, 150, 170);
            pointer("pointerup", "mouse", 2, 150, 170);
            expect(onBoxDrag).toHaveBeenCalledWith([ text, note ], expect.objectContaining({ dx: 20, dy: 30 }));
            expect(onBoxDrag).toHaveBeenLastCalledWith([ text, note ], undefined);
            expect(boxes()).toEqual([
                { o: "text", x: 120, y: 130, w: 100, html: "<p>a</p>" },
                { o: "note", noteId: "other", x: 240, y: 130, w: 60, h: 40 }
            ]);
            expect(onBoxesChange).toHaveBeenCalled();
            surface.undo();
            expect(surface.getTextBoxes()).toEqual([ text ]);
            expect(surface.getNoteBoxes()).toEqual([ note ]);

            // A corner scales the boxes, and the font of a text box from the size it is shown at.
            dragHandle("se", 460, 180);
            expect(boxes()).toEqual([
                { o: "text", x: 100, y: 100, w: 200, s: 32, html: "<p>a</p>" },
                { o: "note", noteId: "other", x: 340, y: 100, w: 120, h: 80 }
            ]);
            surface.undo();

            // A copy has IDs of its own, and deleting it leaves the originals.
            surface.duplicateSelection();
            expect(boxes()).toEqual([
                { o: "text", x: 100, y: 100, w: 100, html: "<p>a</p>" },
                { o: "note", noteId: "other", x: 220, y: 100, w: 60, h: 40 },
                { o: "text", x: 124, y: 124, w: 100, html: "<p>a</p>" },
                { o: "note", noteId: "other", x: 244, y: 124, w: 60, h: 40 }
            ]);
            expect(new Set(objects().map(({ id }) => id)).size).toBe(4);
            surface.deleteSelection();
            expect(boxes()).toHaveLength(2);

            // A press on a note box selects it alone, without corners, and its bar opens its note.
            const press = (clientX: number, clientY: number, shiftKey = false) => new PointerEvent("pointerdown", {
                pointerId: 5, pointerType: "mouse", clientX, clientY, button: 0, buttons: 1, shiftKey, bubbles: true
            });
            surface.pressBox(press(250, 120), note, false);
            expect(boxHandle()?.hidden).toBe(false);
            expect(box()?.classList.contains("sole-note-box")).toBe(true);
            const open = box()?.querySelector<HTMLElement>("button.bx-link-external");
            expect(open).not.toBeNull();
            open?.click();
            expect(openNote).toHaveBeenCalledWith("other");
            expect(box()?.querySelector("button.bx-edit")).toBeNull();

            // A text box selected alone has a button that opens its editor instead.
            surface.pressBox(press(150, 120), text, false);
            expect(box()?.querySelector("button.bx-link-external")).toBeNull();
            box()?.querySelector<HTMLElement>("button.bx-edit")?.click();
            expect(openTextBox).toHaveBeenCalledExactlyOnceWith("t");
            surface.pressBox(press(250, 120), note, false);

            // Shift adds a box, and a press on a text box drags the selection.
            surface.pressBox(press(150, 120, true), text, true);
            expect(boxHandle()?.hidden).toBe(true);
            expect(box()?.classList.contains("sole-note-box")).toBe(false);
            surface.pressBox(press(150, 120), text, true);
            pointer("pointermove", "mouse", 5, 130, 160);
            pointer("pointerup", "mouse", 5, 130, 160);
            expect(boxes()).toEqual([
                { o: "text", x: 110, y: 110, w: 100, html: "<p>a</p>" },
                { o: "note", noteId: "other", x: 230, y: 110, w: 60, h: 40 }
            ]);
        });

        it("rotates text and note boxes around the middle of the selection, each around its top left corner", () => {
            surface.destroy();
            surface = new InkSurface(container, {
                onChange, onGesture, onStateChange, loadImage, getTextBoxLayout: () => ({ height: 40, fontSize: 16 })
            });
            const text = { id: "t", order: 0, x: 100, y: 100, width: 100, html: "<p>a</p>" };
            surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [], texts: [ text ] });
            surface.tool = "select";
            surface.pressBox(new PointerEvent("pointerdown", { pointerId: 1, clientX: 150, clientY: 120, button: 0 }), text, false);
            const handle = container.querySelector<HTMLElement>('[data-handle="rotate"]');
            expect(handle?.hidden).toBe(false);

            // A quarter turn around 150, 120, from below the middle to its left.
            handle?.dispatchEvent(new PointerEvent("pointerdown", {
                pointerId: 2, pointerType: "mouse", clientX: 150, clientY: 200, button: 0, buttons: 1, bubbles: true
            }));
            pointer("pointermove", "mouse", 2, 120, 70);
            pointer("pointerup", "mouse", 2, 120, 70);
            const saved = JSON.parse(surface.serialize());
            expect(saved.version).toBe(3);
            expect(saved.objects).toEqual([ { o: "text", id: "t", x: 170, y: 70, w: 100, r: 90, html: "<p>a</p>" } ]);
            // The selection goes around the box as it is turned.
            expect(box()?.style).toMatchObject({ left: "130px", top: "70px", width: "40px", height: "100px" });

            // A note box turns with a text box, here around the middle of both at 190, 120.
            const note = { id: "n", order: 1, noteId: "other", x: 220, y: 100, width: 60, height: 40 };
            surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [], texts: [ text ], notes: [ note ] });
            surface.tool = "select";
            surface.selectAll();
            handle?.dispatchEvent(new PointerEvent("pointerdown", {
                pointerId: 3, pointerType: "mouse", clientX: 190, clientY: 200, button: 0, buttons: 1, bubbles: true
            }));
            pointer("pointermove", "mouse", 3, 120, 110);
            pointer("pointerup", "mouse", 3, 120, 110);
            expect(JSON.parse(surface.serialize()).objects).toEqual([
                { o: "text", id: "t", x: 210, y: 30, w: 100, r: 90, html: "<p>a</p>" },
                { o: "note", id: "n", noteId: "other", x: 210, y: 150, w: 60, h: 40, r: 90 }
            ]);
            expect(box()?.style).toMatchObject({ left: "170px", top: "30px", width: "40px", height: "180px" });
        });

        it("resizes a box selected alone by its own handle, along its sides, in one step to undo", async () => {
            surface.destroy();
            surface = new InkSurface(container, {
                onChange, onGesture, onStateChange, loadImage, getTextBoxLayout: () => ({ height: 40, fontSize: 16 })
            });
            const text = { id: "t", order: 0, x: 100, y: 100, width: 100, html: "<p>a</p>" };
            const note = { id: "n", order: 1, noteId: "other", x: 220, y: 200, width: 160, height: 100, rotation: Math.PI / 2 };
            surface.load({ version: 3, paper: "blank", layout: "infinite", strokes: [], texts: [ text ], notes: [ note ] });
            surface.tool = "select";
            const handle = () => container.querySelector<HTMLElement>('[data-handle="box"]');
            const press = (pointerId: number, clientX: number, clientY: number) => new PointerEvent("pointerdown", {
                pointerId, pointerType: "mouse", clientX, clientY, button: 0, buttons: 1, bubbles: true
            });
            const saved = () => JSON.parse(surface.serialize()).objects.map(({ id, at, ...object }: Record<string, unknown>) => object);

            // A text box has its handle in the middle of its right side, which sets its width.
            surface.pressBox(press(1, 150, 120), text, false);
            expect(handle()?.hidden).toBe(false);
            expect(handle()?.classList.contains("width")).toBe(true);
            expect(handle()?.style).toMatchObject({ left: "100px", top: "20px" });
            handle()?.dispatchEvent(press(2, 200, 120));
            pointer("pointermove", "mouse", 2, 140, 230);
            pointer("pointerup", "mouse", 2, 140, 230);
            expect(saved()[0]).toMatchObject({ o: "text", x: 100, y: 100, w: 130 });
            // Lifting the pointer makes the resize a step to undo.
            expect(onStateChange.mock.lastCall?.[0].canUndo).toBe(true);
            expect(handle()?.style).toMatchObject({ left: "130px", top: "20px" });

            // A note box has it on its bottom right corner, here turned a quarter to 120, 360.
            surface.pressBox(press(3, 170, 280), note, false);
            expect(handle()?.classList.contains("width")).toBe(false);
            expect(handle()?.style).toMatchObject({ left: "0px", top: "160px" });
            handle()?.dispatchEvent(press(4, 120, 360));
            pointer("pointermove", "mouse", 4, 390, 100);
            pointer("pointerup", "mouse", 4, 390, 100);
            expect(saved()[1]).toMatchObject({ o: "note", x: 220, y: 200, w: 190, h: 120, r: 90 });

            surface.undo();
            expect(saved()[1]).toMatchObject({ w: 160, h: 100 });
            surface.undo();
            expect(saved()[0]).toMatchObject({ w: 100 });

            // A resize that the browser cancels stays as a step to undo.
            surface.pressBox(press(5, 150, 120), text, false);
            handle()?.dispatchEvent(press(6, 200, 120));
            pointer("pointermove", "mouse", 6, 140, 250);
            await nextFrame();
            pointer("pointercancel", "mouse", 6, 140, 250);
            expect(saved()[0]).toMatchObject({ w: 150 });
            expect(onStateChange.mock.lastCall?.[0].canUndo).toBe(true);
            surface.undo();
            expect(saved()[0]).toMatchObject({ w: 100 });
        });

        it("records the edit of one box apart from the next box it hands over to", () => {
            const canUndo = () => onStateChange.mock.lastCall?.[0].canUndo;
            surface.beginTextBox({ id: "a", order: surface.takeOrder(), x: 0, y: 0, width: 100, html: "<p>a</p>" });
            // The text tool adds the next box before the edit of the first one ends.
            surface.beginTextBox({ id: "b", order: surface.takeOrder(), x: 0, y: 50, width: 100, html: "" });
            surface.commitBoxEdits("a");
            // Left empty, the next box goes without a step.
            surface.editTextBox("b", null);
            surface.commitBoxEdits("b");
            expect(surface.getTextBoxes().map(({ id }) => id)).toEqual([ "a" ]);
            surface.undo();
            expect(surface.getTextBoxes()).toEqual([]);
            expect(canUndo()).toBe(false);
        });

        it("makes the edits of a text box one step to undo, and leaves none for a box left empty", () => {
            const typed = { id: "t", order: surface.takeOrder(), x: 0, y: 0, width: 100, html: "" };
            const canUndo = () => onStateChange.mock.lastCall?.[0].canUndo;
            surface.beginTextBox(typed);
            surface.editTextBox("t", { html: "<p>a</p>" });
            surface.editTextBox("t", { html: "<p>ab</p>" });
            expect(canUndo()).toBe(false);
            surface.commitBoxEdits();
            expect(canUndo()).toBe(true);
            surface.undo();
            expect(surface.getTextBoxes()).toEqual([]);
            surface.redo();
            expect(surface.getTextBoxes()).toMatchObject([ { html: "<p>ab</p>" } ]);

            // An undo takes back the edits not recorded yet first.
            surface.editTextBox("t", { width: 200 });
            surface.undo();
            expect(surface.getTextBoxes()).toMatchObject([ { width: 100, html: "<p>ab</p>" } ]);

            // A box added and then removed leaves the history as it was, which still redoes the width.
            surface.beginTextBox({ ...typed, id: "empty" });
            surface.editTextBox("empty", null);
            surface.commitBoxEdits();
            surface.redo();
            expect(surface.getTextBoxes()).toMatchObject([ { id: "t", width: 200 } ]);
        });

        it("selects only with the select tool, draws a lasso beside the objects, and pans with a finger", async () => {
            surface.addImage(URL, 1000, 500);
            surface.tool = "pen";
            expect(hasSelection()).toBe(false);

            surface.tool = "select";
            pointer("pointerdown", "mouse", 1, 100, 50);
            pointer("pointerup", "mouse", 1, 100, 50);
            expect(hasSelection()).toBe(true);

            // A drag of the mouse that starts beside the image draws a lasso, and lets go of the selection.
            const lassoPath = () => container.querySelector(".handwriting-lasso");
            pointer("pointerdown", "mouse", 2, 10, 10);
            pointer("pointermove", "mouse", 2, 40, 10);
            expect(lassoPath()?.hasAttribute("hidden")).toBe(false);
            expect(lassoPath()?.querySelector("path")?.getAttribute("d")).toBe("M10 10L10 40Z");
            pointer("pointerup", "mouse", 2, 40, 10);
            await nextFrame();
            expect(lassoPath()?.hasAttribute("hidden")).toBe(true);
            expect(hasSelection()).toBe(false);
            expect(surface.getView().y).toBe(0);

            // A finger pans from beside the image, unless fingers draw.
            pointer("pointerdown", "touch", 3, 10, 10);
            pointer("pointermove", "touch", 3, 40, 10);
            pointer("pointerup", "touch", 3, 40, 10);
            await nextFrame();
            expect(surface.getView().y).toBe(30);
            surface.fingerDrawing = true;
            pointer("pointerdown", "touch", 4, 10, 10);
            pointer("pointermove", "touch", 4, 40, 10);
            pointer("pointerup", "touch", 4, 40, 10);
            await nextFrame();
            expect(surface.getView().y).toBe(30);
            expect(images()[0]).toMatchObject({ x: 40, y: 70 });

            // A read-only note pans from anywhere.
            surface.readOnly = true;
            pointer("pointerdown", "mouse", 5, 150, 100);
            pointer("pointermove", "mouse", 5, 170, 100);
            pointer("pointerup", "mouse", 5, 170, 100);
            await nextFrame();
            expect(hasSelection()).toBe(false);
            expect(surface.getView().y).toBe(50);
            expect(images()[0]).toMatchObject({ x: 40, y: 70 });
        });

        describe("selection", () => {
            const strokes = () => parseInkDocument(surface.serialize()).strokes;
            /** The first point of each saved stroke, in drawing order. */
            const starts = () => strokes().map(({ points }) => [ points[0], points[1] ]);

            function press(kind: string, pointerType: string, pointerId: number, x: number, y: number, shiftKey = false) {
                container.dispatchEvent(new PointerEvent(kind, {
                    pointerId, pointerType, clientX: x, clientY: y, button: 0,
                    buttons: kind === "pointerup" ? 0 : 1, pressure: 0.5, bubbles: true, shiftKey
                }));
            }

            /** Draws a stroke of the pen down from `x, y`, 40 pixels long. */
            function drawStroke(pointerId: number, x: number, y: number) {
                surface.tool = "pen";
                press("pointerdown", "pen", pointerId, x, y);
                press("pointermove", "pen", pointerId, x, y + 20);
                press("pointermove", "pen", pointerId, x, y + 40);
                press("pointerup", "pen", pointerId, x, y + 40);
                surface.tool = "select";
            }

            /** Draws a lasso around the rectangle from `minX, minY` to `maxX, maxY`. */
            function lasso(pointerType: string, pointerId: number, [ minX, minY, maxX, maxY ]: number[], shiftKey = false) {
                press("pointerdown", pointerType, pointerId, minX, minY, shiftKey);
                press("pointermove", pointerType, pointerId, maxX, minY, shiftKey);
                press("pointermove", pointerType, pointerId, maxX, maxY, shiftKey);
                press("pointermove", pointerType, pointerId, minX, maxY, shiftKey);
                press("pointerup", pointerType, pointerId, minX, maxY, shiftKey);
            }

            it("selects what a lasso encloses, with a mouse or a pen, and adds to it with Shift", () => {
                drawStroke(1, 50, 100);
                drawStroke(2, 300, 100);
                surface.addImage(URL, 100, 50);
                surface.tool = "select";
                surface.clearSelection();

                // A move of less than 3 pixels adds no point to the lasso.
                const lassoPath = () => container.querySelector(".handwriting-lasso path")?.getAttribute("d");
                press("pointerdown", "mouse", 9, 10, 10);
                press("pointermove", "mouse", 9, 11, 12);
                expect(lassoPath()).toBe("M10 10Z");
                press("pointermove", "mouse", 9, 11, 13);
                expect(lassoPath()).toBe("M10 10L11 13Z");
                press("pointercancel", "mouse", 9, 11, 13);

                // The lasso goes around the first stroke and half of the image, which it leaves out.
                lasso("mouse", 3, [ 20, 80, 200, 170 ]);
                expect(hasSelection()).toBe(true);
                expect(box()?.style).toMatchObject({ left: "47px", top: "97px", width: "6px", height: "46px" });
                expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({
                    selectionStyle: { tool: "pen", color: "auto", size: 3 }
                }));

                // The next lasso adds the second stroke and the image, which it encloses whole.
                lasso("pen", 4, [ 140, 90, 330, 200 ], true);
                expect(box()?.style).toMatchObject({ left: "47px", top: "97px", width: "256px", height: "78px" });

                // A lasso around nothing lets go of the selection, unless Shift adds to it.
                lasso("mouse", 5, [ 0, 250, 30, 290 ], true);
                expect(hasSelection()).toBe(true);
                lasso("mouse", 6, [ 0, 250, 30, 290 ]);
                expect(hasSelection()).toBe(false);
                expect(box()?.hidden).toBe(true);

                // Ctrl+A selects all, and deleting removes the selection in one step to undo.
                surface.selectAll();
                surface.deleteSelection();
                expect(strokes()).toEqual([]);
                expect(images()).toEqual([]);
                expect(hasSelection()).toBe(false);
                surface.undo();
                expect(strokes()).toHaveLength(2);
                expect(images()).toHaveLength(1);
            });

            it("picks a stroke by its ink and not by the area around it, and drags it with the others selected", () => {
                const line = (x: number, order: number) => createStroke({
                    tool: "pen", color: AUTO_COLOR, size: 2, simulatePressure: false, order,
                    points: [ x, 100, 0.5, x + 100, 200, 0.5 ]
                });
                surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [ line(50, 0), line(250, 1) ] });
                surface.tool = "select";
                press("pointerdown", "mouse", 3, 130, 110);
                press("pointerup", "mouse", 3, 130, 110);
                expect(hasSelection()).toBe(false);
                press("pointerdown", "mouse", 4, 100, 150);
                press("pointerup", "mouse", 4, 100, 150);
                expect(hasSelection()).toBe(true);

                // The end of a selected stroke can be pressed just outside the box around them.
                surface.selectAll();
                press("pointerdown", "mouse", 5, 354, 203);
                press("pointermove", "mouse", 5, 364, 223);
                press("pointerup", "mouse", 5, 364, 223);
                expect(starts()).toEqual([ [ 60, 120 ], [ 260, 120 ] ]);
            });

            it("picks the stroke on top where two cross, also once undo puts back the one below", () => {
                const line = (color: string, order: number, points: number[]) => createStroke({
                    tool: "pen", color, size: 2, simulatePressure: false, order, points
                });
                surface.load({
                    version: 2, paper: "blank", layout: "infinite", strokes: [
                        line("#111111", 0, [ 50, 150, 0.5, 250, 150, 0.5 ]),
                        line("#222222", 1, [ 150, 50, 0.5, 150, 250, 0.5 ])
                    ]
                });
                surface.tool = "select";
                const pick = (pointerId: number, x: number, y: number) => {
                    surface.clearSelection();
                    press("pointerdown", "mouse", pointerId, x, y);
                    press("pointerup", "mouse", pointerId, x, y);
                    return onStateChange.mock.lastCall?.[0].selectionStyle?.color;
                };
                expect(pick(1, 150, 150)).toBe("#222222");
                expect(pick(2, 70, 150)).toBe("#111111");
                surface.deleteSelection();
                expect(strokes()).toHaveLength(1);
                surface.undo();
                expect(strokes()).toHaveLength(2);
                expect(pick(3, 150, 150)).toBe("#222222");
            });

            it("leaves the selection as it is during a drag, which another tool ends", () => {
                drawStroke(1, 50, 100);
                surface.selectAll();
                onChange.mockClear();
                press("pointerdown", "mouse", 3, 50, 120);
                press("pointermove", "mouse", 3, 80, 150);
                surface.deleteSelection();
                surface.duplicateSelection();
                surface.restyleSelection({ color: "#e64d4d" });
                expect(onChange).not.toHaveBeenCalled();
                press("pointerup", "mouse", 3, 80, 150);
                expect(starts()).toEqual([ [ 80, 130 ] ]);
                expect(onChange).toHaveBeenCalledOnce();

                press("pointerdown", "mouse", 4, 80, 150);
                press("pointermove", "mouse", 4, 180, 250);
                surface.tool = "pen";
                press("pointermove", "mouse", 4, 200, 250);
                press("pointerup", "mouse", 4, 200, 250);
                expect(starts()).toEqual([ [ 80, 130 ] ]);
                expect(hasSelection()).toBe(false);
                expect(onChange).toHaveBeenCalledOnce();
                surface.tool = "select";
                expect(surface.deleteSelection()).toBeUndefined();
                expect(strokes()).toHaveLength(1);
            });

            it("shows no color for strokes of several, and restyles a highlighter at its own width", () => {
                const marker = createStroke({
                    tool: "highlighter", color: "#ffff00", size: 15, simulatePressure: false, order: 0,
                    points: [ 50, 100, 0.5, 150, 100, 0.5 ]
                });
                const pen = createStroke({
                    tool: "pen", color: "#ff0000", size: 4, simulatePressure: false, order: 1,
                    points: [ 50, 200, 0.5, 150, 200, 0.5 ]
                });
                const style = () => onStateChange.mock.lastCall?.[0].selectionStyle;
                surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [ marker ] });
                surface.tool = "select";
                surface.selectAll();
                expect(style()).toEqual({ tool: "highlighter", color: "#ffff00", size: 3 });
                surface.restyleSelection({ size: 6 });
                expect(strokes()[0]).toMatchObject({ color: "#ffff00", size: 30 });
                expect(style()).toMatchObject({ size: 6 });

                surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [ marker, pen ] });
                surface.selectAll();
                expect(style()).toEqual({ tool: "pen", color: undefined, size: 4 });
            });

            it("drags the selection and resizes it from a handle, each in one step to undo", async () => {
                drawStroke(1, 50, 100);
                drawStroke(2, 300, 100);
                lasso("mouse", 3, [ 20, 80, 100, 170 ]);
                const [ id ] = strokes().map((stroke) => stroke.id);
                onChange.mockClear();

                // While the drag lasts, a picture of the selection follows the pointer and the tiles leave it out.
                fills.length = 0;
                press("pointerdown", "mouse", 4, 50, 120);
                press("pointermove", "mouse", 4, 80, 150);
                await nextFrame();
                // The stroke is drawn once, on the picture, and not on the tiles painted again under it.
                expect(fills).toHaveLength(1);
                const picture = () => container.querySelector<HTMLElement>(".handwriting-selection-picture");
                expect(picture()?.style).toMatchObject({ left: "77px", top: "127px", width: "6px", height: "46px" });
                expect(box()?.style).toMatchObject({ left: "77px", top: "127px" });
                press("pointerup", "mouse", 4, 80, 150);
                expect(picture()).toBeNull();
                expect(starts()).toEqual([ [ 80, 130 ], [ 300, 100 ] ]);
                expect(strokes()[0].id).toBe(id);
                expect(onChange).toHaveBeenCalledOnce();

                // Undoing puts the stroke back, and the selection follows it.
                surface.undo();
                expect(starts()).toEqual([ [ 50, 100 ], [ 300, 100 ] ]);
                expect(box()?.style).toMatchObject({ left: "47px", top: "97px" });
                surface.redo();
                expect(starts()).toEqual([ [ 80, 130 ], [ 300, 100 ] ]);
                surface.undo();

                // A drag that the pointer cancels changes nothing.
                onChange.mockClear();
                press("pointerdown", "mouse", 5, 50, 120);
                press("pointermove", "mouse", 5, 200, 200);
                await nextFrame();
                press("pointercancel", "mouse", 5, 200, 200);
                expect(picture()).toBeNull();
                expect(starts()).toEqual([ [ 50, 100 ], [ 300, 100 ] ]);
                expect(onChange).not.toHaveBeenCalled();

                // A handle doubles the stroke from the opposite corner, with its width.
                dragHandle("se", 59, 189);
                expect(starts()[0]).toEqual([ 53, 103 ]);
                expect(strokes()[0].size).toBe(6);
                expect(box()?.style).toMatchObject({ left: "47px", top: "97px", width: "12px", height: "92px" });
            });

            it("rotates the strokes around their middle from the handle below them, in one step to undo", async () => {
                drawStroke(1, 50, 100);
                lasso("mouse", 2, [ 20, 80, 100, 170 ]);
                const size = strokes()[0].size;
                const handle = container.querySelector<HTMLElement>('[data-handle="rotate"]');
                expect(handle).not.toBeNull();
                expect(handle?.hidden).toBe(false);
                const pressHandle = (pointerId: number) => handle?.dispatchEvent(new PointerEvent("pointerdown", {
                    pointerId, pointerType: "mouse", clientX: 50, clientY: 190, button: 0, buttons: 1, bubbles: true
                }));
                onChange.mockClear();

                // A quarter turn clockwise, from below the middle at 50, 120 to its left.
                pressHandle(3);
                press("pointermove", "mouse", 3, -20, 120);
                await nextFrame();
                // The picture and the box turn as they are, around their middle.
                const picture = () => container.querySelector<HTMLElement>(".handwriting-selection-picture");
                expect(picture()?.style).toMatchObject({ left: "47px", top: "97px", transform: "rotate(90deg)" });
                expect(box()?.style).toMatchObject({ left: "47px", top: "97px", transform: "rotate(90deg)" });
                press("pointerup", "mouse", 3, -20, 120);
                expect(starts()).toEqual([ [ 70, 120 ] ]);
                expect(strokes()[0].size).toBe(size);
                expect(onChange).toHaveBeenCalledOnce();
                // The box goes around the turned stroke.
                expect(box()?.style).toMatchObject({ left: "27px", top: "117px", width: "46px", height: "6px", transform: "" });

                surface.undo();
                expect(starts()).toEqual([ [ 50, 100 ] ]);

                // With Shift, the turn snaps to steps of 15 degrees: 83.5 degrees becomes a quarter turn.
                pressHandle(4);
                press("pointermove", "mouse", 4, -20, 128, true);
                press("pointerup", "mouse", 4, -20, 128, true);
                expect(starts()).toEqual([ [ 70, 120 ] ]);

            });

            it("rotates an image, saves its rotation, and picks it by its turned shape", () => {
                // A picture of 100 by 50 lies around the middle of the view, at 200, 150.
                surface.addImage(URL, 100, 50);
                expect(images()).toEqual([ { url: URL, x: 150, y: 125, w: 100, h: 50 } ]);
                surface.tool = "select";
                expect(JSON.parse(surface.serialize()).version).toBe(2);
                // An eighth of a turn, from below the middle to below and to its left.
                container.querySelector('[data-handle="rotate"]')?.dispatchEvent(new PointerEvent("pointerdown", {
                    pointerId: 3, pointerType: "mouse", clientX: 200, clientY: 200, button: 0, buttons: 1, bubbles: true
                }));
                press("pointermove", "mouse", 3, 150, 200);
                press("pointerup", "mouse", 3, 150, 200);
                expect(images()).toEqual([ { url: URL, x: 150, y: 125, w: 100, h: 50, r: 45 } ]);
                expect(JSON.parse(surface.serialize()).version).toBe(3);
                // The box goes around the turned picture.
                const style = box()?.style;
                expect([ style?.left, style?.top, style?.width, style?.height ].map((value) => Math.round(parseFloat(value ?? ""))))
                    .toEqual([ 147, 97, 106, 106 ]);

                // A press inside the box but off the turned picture selects nothing, and one on the picture selects it.
                surface.clearSelection();
                press("pointerdown", "mouse", 4, 240, 110);
                press("pointerup", "mouse", 4, 240, 110);
                expect(hasSelection()).toBe(false);
                press("pointerdown", "mouse", 5, 200, 150);
                press("pointerup", "mouse", 5, 200, 150);
                expect(hasSelection()).toBe(true);

                surface.undo();
                expect(images()).toEqual([ { url: URL, x: 150, y: 125, w: 100, h: 50 } ]);
                expect(JSON.parse(surface.serialize()).version).toBe(2);
            });

            it("picks a stroke with a tap, takes it out with Shift, and duplicates, copies, pastes and restyles", () => {
                drawStroke(1, 50, 100);
                drawStroke(2, 300, 100);
                const [ first, second ] = strokes().map((stroke) => stroke.id);
                const selected = () => parseInkDocument(surface.copySelection() ?? "").strokes.map(({ id }) => id);

                press("pointerdown", "mouse", 3, 52, 120);
                press("pointerup", "mouse", 3, 52, 120);
                expect(selected()).toEqual([ first ]);
                press("pointerdown", "mouse", 4, 300, 130, true);
                press("pointerup", "mouse", 4, 300, 130, true);
                expect(selected()).toEqual([ first, second ]);
                press("pointerdown", "mouse", 5, 50, 110, true);
                press("pointerup", "mouse", 5, 50, 110, true);
                expect(selected()).toEqual([ second ]);

                // A duplicate lies beside its original, on top of the note, and is selected.
                surface.duplicateSelection();
                expect(starts()).toEqual([ [ 50, 100 ], [ 300, 100 ], [ 324, 124 ] ]);
                const [ copy ] = selected();
                expect([ first, second ]).not.toContain(copy);

                // A copy pasted where its original still is lies beside it, and elsewhere in its place.
                const content = surface.copySelection() ?? "";
                expect(surface.paste(content, true)).toBe(true);
                expect(starts()).toHaveLength(4);
                expect(starts()[3]).toEqual([ 348, 148 ]);
                surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [] });
                surface.paste(content, true);
                expect(starts()).toEqual([ [ 324, 124 ] ]);
                expect(selected()).not.toEqual([ copy ]);
                expect(surface.paste("{}", true)).toBe(false);

                // The rail restyles the selected strokes in one step to undo.
                surface.restyleSelection({ color: "#e64d4d", size: 6 });
                expect(strokes()[0]).toMatchObject({ color: "#e64d4d", size: 6 });
                expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({
                    selectionStyle: { tool: "pen", color: "#e64d4d", size: 6 }
                }));
                surface.undo();
                expect(strokes()[0]).toMatchObject({ color: "auto", size: 3 });
                expect(hasSelection()).toBe(true);
            });

            it("inserts and removes space below a press of the insert space tool, in one step to undo", async () => {
                drawStroke(1, 50, 100);
                drawStroke(2, 50, 300);
                drawStroke(3, 200, 280);
                surface.tool = "insertSpace";
                const band = () => container.querySelector<HTMLElement>(".handwriting-space-band");
                onChange.mockClear();

                // Dragging down moves what lies below the press as far down, and never sideways.
                press("pointerdown", "pen", 4, 120, 200);
                press("pointermove", "pen", 4, 160, 260);
                await nextFrame();
                expect(band()?.hidden).toBe(false);
                expect(band()?.style).toMatchObject({ top: "200px", height: "60px" });
                press("pointerup", "pen", 4, 160, 260);
                expect(starts()).toEqual([ [ 50, 100 ], [ 50, 360 ], [ 200, 340 ] ]);
                expect(onChange).toHaveBeenCalledOnce();
                expect(hasSelection()).toBe(false);
                expect(band()?.hidden).toBe(true);
                surface.undo();
                expect(starts()).toEqual([ [ 50, 100 ], [ 50, 300 ], [ 200, 280 ] ]);

                // Dragging up removes the space down to the bottom of the ink above, and no further.
                press("pointerdown", "mouse", 5, 120, 200);
                press("pointermove", "mouse", 5, 120, 0);
                press("pointerup", "mouse", 5, 120, 0);
                const [ top, ...moved ] = strokes();
                expect(top.points.slice(0, 2)).toEqual([ 50, 100 ]);
                expect(moved.map(({ points }) => points[0])).toEqual([ 50, 200 ]);
                expect(Math.min(...moved.map(({ bounds }) => bounds.minY))).toBeCloseTo(top.bounds.maxY);

                // A press below the last ink changes nothing, and a finger pans unless fingers draw.
                const before = starts();
                onChange.mockClear();
                press("pointerdown", "pen", 6, 120, 500);
                press("pointermove", "pen", 6, 120, 560);
                press("pointerup", "pen", 6, 120, 560);
                wait(1000);
                const view = surface.getView();
                press("pointerdown", "touch", 7, 120, 150);
                press("pointermove", "touch", 7, 120, 250);
                press("pointerup", "touch", 7, 120, 250);
                await nextFrame();
                expect(surface.getView().y).toBe(view.y + 100);
                expect(starts()).toEqual(before);
                expect(onChange).not.toHaveBeenCalled();
            });

            it("inserts and removes space right of a press of the insert space tool when the drag starts sideways", async () => {
                drawStroke(1, 100, 50);
                drawStroke(2, 300, 50);
                drawStroke(3, 280, 200);
                surface.tool = "insertSpace";
                const band = () => container.querySelector<HTMLElement>(".handwriting-space-band");
                onChange.mockClear();

                // Dragging right moves what lies right of the press as far right, and never up or down.
                press("pointerdown", "pen", 4, 200, 120);
                press("pointermove", "pen", 4, 260, 160);
                await nextFrame();
                expect(band()?.hidden).toBe(false);
                expect(band()?.dataset.axis).toBe("x");
                expect(band()?.style).toMatchObject({ left: "200px", width: "60px" });
                press("pointerup", "pen", 4, 260, 160);
                expect(starts()).toEqual([ [ 100, 50 ], [ 360, 50 ], [ 340, 200 ] ]);
                expect(onChange).toHaveBeenCalledOnce();
                expect(hasSelection()).toBe(false);
                expect(band()?.hidden).toBe(true);
                surface.undo();
                expect(starts()).toEqual([ [ 100, 50 ], [ 300, 50 ], [ 280, 200 ] ]);

                // Dragging left removes the space up to the right side of the ink on the left, and no further.
                press("pointerdown", "mouse", 5, 200, 120);
                press("pointermove", "mouse", 5, 0, 120);
                press("pointerup", "mouse", 5, 0, 120);
                const [ left, ...moved ] = strokes();
                expect(left.points.slice(0, 2)).toEqual([ 100, 50 ]);
                expect(moved.map(({ points }) => points[1])).toEqual([ 50, 200 ]);
                expect(Math.min(...moved.map(({ bounds }) => bounds.minX))).toBeCloseTo(left.bounds.maxX);
            });

            it("moves boxes with the insert space tool, and stops them at what lies before them but not beside them", () => {
                surface.destroy();
                surface = new InkSurface(container, {
                    onChange, onGesture, onStateChange, loadImage, getTextBoxLayout: () => ({ height: 40, fontSize: 16 })
                });
                const text = { id: "t", order: 0, x: 100, y: 300, width: 100, html: "<p>a</p>" };
                const above = { id: "above", order: 1, noteId: "other", x: 100, y: 100, width: 60, height: 40 };
                const beside = { id: "beside", order: 2, noteId: "other", x: 300, y: 150, width: 60, height: 200 };
                surface.load({
                    version: 2, paper: "blank", layout: "infinite", strokes: [], texts: [ text ], notes: [ above, beside ]
                });
                surface.tool = "insertSpace";

                press("pointerdown", "mouse", 1, 50, 200);
                press("pointermove", "mouse", 1, 50, 230);
                press("pointermove", "mouse", 1, 50, 260);
                press("pointerup", "mouse", 1, 50, 260);
                expect(surface.getTextBoxes()).toEqual([ { ...text, y: 360 } ]);
                surface.undo();

                // The box stops at the bottom of the one above, and passes the one that the press crosses.
                press("pointerdown", "mouse", 2, 50, 200);
                press("pointermove", "mouse", 2, 50, 150);
                press("pointermove", "mouse", 2, 50, 0);
                press("pointerup", "mouse", 2, 50, 0);
                expect(surface.getTextBoxes()).toEqual([ { ...text, y: 140 } ]);
                expect(surface.getNoteBoxes()).toEqual([ above, beside ]);
            });

            it("cancels a drag of the insert space tool when another tool is picked", async () => {
                drawStroke(1, 50, 300);
                surface.tool = "insertSpace";
                onChange.mockClear();

                // Before the drag picks its axis, and after.
                press("pointerdown", "mouse", 4, 120, 200);
                surface.tool = "pen";
                press("pointermove", "mouse", 4, 120, 260);
                press("pointerup", "mouse", 4, 120, 260);
                await nextFrame();
                surface.tool = "insertSpace";
                press("pointerdown", "mouse", 5, 120, 200);
                press("pointermove", "mouse", 5, 120, 260);
                await nextFrame();
                surface.tool = "pen";
                press("pointermove", "mouse", 5, 120, 300);
                press("pointerup", "mouse", 5, 120, 300);
                await nextFrame();

                expect(starts()).toEqual([ [ 50, 300 ] ]);
                expect(onChange).not.toHaveBeenCalled();
                expect(container.querySelector<HTMLElement>(".handwriting-space-band")?.hidden).toBe(true);
            });

            it("shows where the insert space tool would start space on both axes under a hovering pointer", () => {
                drawStroke(1, 50, 300);
                surface.tool = "insertSpace";
                const cross = () => container.querySelector<HTMLElement>(".handwriting-space-cross");
                const at = () => [ cross()?.style.getPropertyValue("--x"), cross()?.style.getPropertyValue("--y") ];

                // A hovering mouse or pen shows the cross where it is, and a finger does not.
                press("pointermove", "mouse", 4, 120, 200);
                expect(cross()?.hidden).toBe(false);
                expect(at()).toEqual([ "120px", "200px" ]);
                press("pointermove", "pen", 5, 130, 210);
                expect(at()).toEqual([ "130px", "210px" ]);
                press("pointermove", "touch", 6, 140, 220);
                expect(cross()?.hidden).toBe(true);

                // A press keeps it where the press was until the drag picks its axis, and the band takes its place.
                press("pointermove", "pen", 5, 120, 200);
                press("pointerdown", "pen", 5, 120, 200);
                press("pointermove", "pen", 5, 122, 202);
                expect(cross()?.hidden).toBe(false);
                expect(at()).toEqual([ "120px", "200px" ]);
                press("pointermove", "pen", 5, 120, 260);
                expect(cross()?.hidden).toBe(true);
                press("pointerup", "pen", 5, 120, 260);

                // Leaving the note or picking another tool hides it.
                press("pointermove", "mouse", 4, 120, 200);
                container.dispatchEvent(new PointerEvent("pointerleave", { pointerId: 4, pointerType: "mouse" }));
                expect(cross()?.hidden).toBe(true);
                press("pointermove", "mouse", 4, 120, 200);
                surface.tool = "pen";
                expect(cross()?.hidden).toBe(true);
                press("pointermove", "mouse", 4, 120, 200);
                expect(cross()?.hidden).toBe(true);
            });
        });

        it("keeps a new image inside the page in view, and shows a page after the last image", () => {
            surface.load({ version: 2, paper: "blank", layout: "pages", strokes: [] });
            surface.showView({ x: 700, y: 1200, zoom: 1 });
            // The middle of the view is on the second page, which spans 1147 to 2270.
            surface.addImage(URL, 2000, 1000);
            expect(images()).toEqual([ { url: URL, x: 0, y: 1147, w: 794, h: 397 } ]);
            expect(surface.getPageCount()).toBe(3);
            surface.undo();
            expect(surface.getPageCount()).toBe(1);
        });

        it("turns a picture dark for a dark theme", () => {
            expect([ "rgb(30, 30, 30)", "rgba(255, 255, 255, 1)", "color(srgb 0.1 0.1 0.2)", "" ].map(isDarkColor))
                .toEqual([ true, false, true, false ]);

            // White paper turns nearly black, black print nearly white, and red a lighter red.
            const pixels = { data: new Uint8ClampedArray([ 255, 255, 255, 255, 0, 0, 0, 128, 255, 0, 0, 255 ]) };
            const putImageData = vi.fn();
            vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(
                { drawImage() {}, getImageData: () => pixels, putImageData } as unknown as CanvasRenderingContext2D);
            const source = Object.assign(document.createElement("canvas"), { width: 4096, height: 1024 });
            const dark = darkenPicture(source) as HTMLCanvasElement;
            expect(dark).not.toBe(source);
            expect([ dark.width, dark.height ]).toEqual([ 2048, 512 ]);
            expect([ ...pixels.data ]).toEqual([ 18, 18, 18, 255, 237, 237, 237, 128, 255, 144, 144, 255 ]);
            expect(putImageData).toHaveBeenCalledOnce();
        });

        it("draws only the part of a picture that a cropped image shows", () => {
            const drawImage = vi.fn();
            const ctx = { drawImage } as unknown as CanvasRenderingContext2D;
            const picture = Object.assign(document.createElement("canvas"), { width: 400, height: 200 });
            const url = "api/attachments/abc/image/a.png";
            drawPicture(ctx, picture, createImage({ order: 0, url, x: 10, y: 20, width: 100, height: 50 }));
            drawPicture(ctx, picture, createImage({
                order: 1, url, x: 10, y: 20, width: 100, height: 50, crop: { x: 0.25, y: 0.5, width: 0.5, height: 0.25 }
            }));
            expect(drawImage.mock.calls).toEqual([
                [ picture, 10, 20, 100, 50 ],
                [ picture, 100, 100, 200, 50, 10, 20, 100, 50 ]
            ]);
        });
    });

    it("puts the pages of a PDF on the sheets, under the ink, and shows a sheet for each", async () => {
        const PDF = "api/attachments/abc/open";
        const picture = document.createElement("canvas");
        const slide = { width: 1280, height: 720 };
        const pages = {
            pageCount: 3,
            sizes: [ slide, slide, slide ],
            render: vi.fn(async () => ({ picture, width: 960, height: 540 })),
            destroy: vi.fn()
        };
        const openPdf = vi.fn(async (_url: string): Promise<PdfPages | undefined> => pages);
        const settle = () => new Promise((resolve) => setTimeout(resolve));
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        surface = new InkSurface(container, { onChange, onGesture, onStateChange, openPdf });
        surface.load({ version: 2, paper: "blank", layout: "infinite", strokes: [] });

        expect(await surface.addPdf(PDF)).toBe(true);
        expect(onChange).toHaveBeenCalledOnce();
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ pdfs: [ PDF ], layout: "pages" }));
        expect(JSON.parse(surface.serialize())).toMatchObject({ pdfs: [ PDF ], layout: "pages" });
        await settle();
        expect(openPdf).toHaveBeenCalledExactlyOnceWith(PDF);
        expect(surface.getPageCount()).toBe(3);
        // The sheets take the size of the slides, each around the middle of an A4 sheet, and the
        // view fits the width of the first one.
        expect(drawImages).toContainEqual([ picture, -243, 0, 1280, 720 ]);
        expect(JSON.parse(surface.serialize()).sheets).toEqual([ [ 1280, 720, 0, 0 ], [ 1280, 720, 0, 1 ], [ 1280, 720, 0, 2 ] ]);
        surface.showView("content");
        expect(surface.getCenterView().zoom).toBe(336 / 1280);
        // The view is placed on a whole pixel, which is close to four units at this zoom.
        expect(Math.abs(surface.getCenterView().x - 397)).toBeLessThan(2);
        surface.goToPage(2);
        expect(surface.getView().y).toBe(Math.round(32 - 1488 * 336 / 1280));
        surface.goToPage(0);
        // An image fits inside the sheet in view.
        surface.addImage("api/attachments/abc/image/a.png", 4000, 1000);
        expect(JSON.parse(surface.serialize()).objects).toEqual([ expect.objectContaining({ o: "image", x: -243, w: 1280, h: 320 }) ]);
        surface.undo();
        onChange.mockClear();

        // Ink goes over the page, and a note reloaded with the same PDF does not open it again.
        swipe("pen", 1, 100);
        expect(surface.getPageCount()).toBe(3);
        surface.load(parseInkDocument(surface.serialize()));
        await settle();
        expect(openPdf).toHaveBeenCalledOnce();
        expect(surface.getPageCount()).toBe(3);

        // A second PDF goes after the last sheet in use, here the last of the first PDF, and the
        // view moves to its first page. A PDF that cannot be read adds nothing.
        const OTHER = "api/attachments/def/open";
        const BROKEN = "api/attachments/bad/open";
        const notes = {
            pageCount: 1, sizes: [ { width: 600, height: 800 } ],
            render: vi.fn(async () => ({ picture, width: 450, height: 600 })), destroy: vi.fn()
        };
        openPdf.mockImplementation(async (url: string) => (url === OTHER ? notes : url === BROKEN ? undefined : pages));
        expect(await surface.addPdf(BROKEN)).toBe(false);
        expect(await surface.addPdf(OTHER)).toBe(true);
        expect(surface.getPageCount()).toBe(4);
        expect(JSON.parse(surface.serialize())).toMatchObject({
            pdfs: [ PDF, OTHER ],
            sheets: [ [ 1280, 720, 0, 0 ], [ 1280, 720, 0, 1 ], [ 1280, 720, 0, 2 ], [ 600, 800, 1, 0 ] ]
        });
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ pdfs: [ PDF, OTHER ], page: 3 }));
        await settle();
        expect(drawImages).toContainEqual([ picture, 97, 3 * 744, 600, 800 ]);

        // Without the first PDF, the note keeps its ink, its sheets at their sizes and the pages
        // of the second PDF on theirs.
        surface.removePdf(PDF);
        expect(pages.destroy).toHaveBeenCalledOnce();
        expect(notes.destroy).not.toHaveBeenCalled();
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ pdfs: [ OTHER ], pageCount: 4 }));
        expect(JSON.parse(surface.serialize())).toMatchObject({
            pdfs: [ OTHER ],
            sheets: [ [ 1280, 720 ], [ 1280, 720 ], [ 1280, 720 ], [ 600, 800, 0, 0 ] ]
        });
        expect(parseInkDocument(surface.serialize()).strokes).toHaveLength(1);

        // On the infinite canvas, removing a PDF keeps the layout, and the sheets stay for the pages.
        surface.setLayout("infinite");
        surface.removePdf(OTHER);
        expect(notes.destroy).toHaveBeenCalledOnce();
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ pdfs: [], layout: "infinite" }));
        expect(JSON.parse(surface.serialize())).toMatchObject({
            layout: "infinite",
            sheets: [ [ 1280, 720 ], [ 1280, 720 ], [ 1280, 720 ], [ 600, 800 ] ]
        });
    });

    it("adds a PDF after the ink of a note, and not to a note loaded while it opens", async () => {
        const PDF = "api/attachments/abc/open";
        const picture = document.createElement("canvas");
        const slide = { width: 1280, height: 720 };
        const pages = {
            pageCount: 2, sizes: [ slide, slide ],
            render: vi.fn(async () => ({ picture, width: 960, height: 540 })), destroy: vi.fn()
        };
        const openPdf = vi.fn(async () => pages);
        surface.destroy();
        vi.spyOn(container, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
        surface = new InkSurface(container, { onChange, onGesture, onStateChange, openPdf });
        surface.load({ version: 2, paper: "blank", layout: "pages", strokes: [] });

        // The ink is on the first A4 sheet, which stays, and the slides follow it.
        swipe("pen", 1, 100);
        await surface.addPdf(PDF);
        expect(JSON.parse(surface.serialize()).sheets).toEqual([ [ 794, 1123 ], [ 1280, 720, 0, 0 ], [ 1280, 720, 0, 1 ] ]);
        expect(surface.getPageCount()).toBe(3);

        // A PDF that opens after another note was loaded is not added to that note.
        const adding = surface.addPdf("api/attachments/def/open");
        surface.load({ version: 2, paper: "blank", layout: "pages", strokes: [] });
        onChange.mockClear();
        expect(await adding).toBe(false);
        expect(JSON.parse(surface.serialize())).not.toHaveProperty("sheets");
        expect(JSON.parse(surface.serialize())).not.toHaveProperty("pdfs");
        expect(onChange).not.toHaveBeenCalled();

        // A PDF whose first page would lie past the last sheet a note can hold adds nothing.
        const far = { ...pages, destroy: vi.fn() };
        openPdf.mockResolvedValueOnce(far);
        const deepInk = { id: "s1", w: 3, p: [ 0, (MAX_SHEETS + 1) * (PAGE_HEIGHT + PAGE_GAP) * 10, 128 ] };
        surface.load(parseInkDocument(JSON.stringify({ version: 2, paper: "blank", layout: "infinite", objects: [ deepInk ] })));
        expect(await surface.addPdf("api/attachments/far/open")).toBe(false);
        expect(far.destroy).toHaveBeenCalledOnce();
        expect(JSON.parse(surface.serialize())).toMatchObject({ layout: "infinite" });
        expect(JSON.parse(surface.serialize())).not.toHaveProperty("sheets");
    });

    it("reports a stroke or an erase for as long as it lasts, the pen resting or not", () => {
        vi.useFakeTimers({ toFake: [ "setInterval", "clearInterval", "setTimeout", "clearTimeout" ] });
        pointer("pointerdown", "pen", 1, 100);
        expect(onGesture).toHaveBeenCalledOnce();
        vi.advanceTimersByTime(2000);
        const whileDown = onGesture.mock.calls.length;
        expect(whileDown).toBeGreaterThanOrEqual(8);
        pointer("pointerup", "pen", 1, 100);
        vi.advanceTimersByTime(2000);
        expect(onGesture).toHaveBeenCalledTimes(whileDown);

        // A pan reports nothing, and an erase that the pointer cancels stops reporting.
        swipe("touch", 2, 100);
        expect(onGesture).toHaveBeenCalledTimes(whileDown);
        pointer("pointerdown", "pen", 3, 100, 50, 32);
        pointer("pointercancel", "pen", 3, 100, 50, 0);
        const afterErase = onGesture.mock.calls.length;
        vi.advanceTimersByTime(2000);
        expect(onGesture).toHaveBeenCalledTimes(afterErase);
    });

    describe("boxes over the paper", () => {
        /** A canvas that counts the strokes filled on it since it was last cleared. */
        function makeOverlay() {
            const canvas = document.createElement("canvas");
            const drawn = { strokes: 0, clears: 0, turns: [] as string[] };
            const ctx = stubContext(canvas, [], [], [], []);
            ctx.fill = () => void drawn.strokes++;
            ctx.rotate = (angle) => void drawn.turns.push(`rotate ${angle}`);
            ctx.translate = (x, y) => void drawn.turns.push(`translate ${x} ${y}`);
            ctx.clearRect = () => {
                drawn.strokes = 0;
                drawn.clears++;
            };
            Object.defineProperty(canvas, "getContext", { value: () => ctx });
            surface.boxHost.append(canvas);
            return { canvas, drawn };
        }
        const strokes = () => parseInkDocument(surface.serialize()).strokes;

        it("shows the ink that crosses a box on the canvas over it, as the ink and the zoom change", () => {
            vi.useFakeTimers();
            swipe("pen", 1, 100);
            const { minX, minY, maxX, maxY } = strokes()[0].bounds;
            const over = makeOverlay();
            const aside = makeOverlay();
            surface.setInkOverlay(over.canvas, { x: minX - 10, y: minY - 10, width: maxX - minX + 200, height: maxY - minY + 100 });
            surface.setInkOverlay(aside.canvas, { x: maxX + 500, y: minY, width: 100, height: 50 });
            expect([ over.drawn.strokes, aside.drawn.strokes ]).toEqual([ 1, 0 ]);

            // A turned box shows the ink under it turned back, as the box turns its canvas.
            const turned = makeOverlay();
            surface.setInkOverlay(turned.canvas, { x: maxX + 20, y: minY - 10, width: 300, height: 50, rotation: Math.PI / 2 });
            expect(turned.drawn.strokes).toBe(1);
            expect(turned.drawn.turns).toEqual([ `rotate ${-Math.PI / 2}`, `translate ${-(maxX + 20)} ${-(minY - 10)}` ]);
            surface.removeInkOverlay(turned.canvas);
            // As sharp as the paper around it: a pixel of the canvas for each one of the screen.
            const { zoom } = surface.getView();
            expect(over.canvas.width).toBe(Math.round((maxX - minX + 200) * zoom));
            expect([ aside.canvas.width, aside.canvas.height ]).toEqual([ Math.round(100 * zoom), Math.round(50 * zoom) ]);

            // A stroke across the box is drawn on its canvas with the one already there, and
            // leaves the other canvas as it is.
            const clears = aside.drawn.clears;
            swipe("pen", 2, 110);
            expect(over.drawn.strokes).toBe(2);
            expect(aside.drawn.clears).toBe(clears);

            // A canvas that was removed is drawn no more.
            surface.removeInkOverlay(over.canvas);
            swipe("pen", 3, 120);
            expect(over.drawn.strokes).toBe(2);

            // Once a zoom settles, the canvas is drawn again at the new scale.
            const { width } = aside.canvas;
            surface.zoomBy(2);
            expect(aside.canvas.width).toBe(width);
            vi.runAllTimers();
            expect(aside.canvas.width).toBeGreaterThan(width);
            expect(aside.canvas.width).toBe(Math.round(100 * surface.getView().zoom));
        });

        it("leaves the strokes being dragged off the canvas over a box until they land", async () => {
            swipe("pen", 1, 100);
            const { minX, minY } = strokes()[0].bounds;
            const { canvas, drawn } = makeOverlay();
            surface.setInkOverlay(canvas, { x: minX - 10, y: minY - 10, width: 300, height: 300 });
            expect(drawn.strokes).toBe(1);
            surface.tool = "select";
            surface.selectAll();
            pointer("pointerdown", "mouse", 2, 120);
            pointer("pointermove", "mouse", 2, 140);
            await nextFrame();
            expect(drawn.strokes).toBe(0);
            pointer("pointerup", "mouse", 2, 140);
            expect(drawn.strokes).toBe(1);
        });

        it("leaves the presses and the wheel inside a box to the box", () => {
            const inBox = document.createElement("div");
            surface.boxHost.append(inBox);
            const view = surface.getView();
            for (const [ kind, y ] of [ [ "pointerdown", 100 ], [ "pointermove", 140 ], [ "pointerup", 140 ] ] as const) {
                inBox.dispatchEvent(new PointerEvent(kind, {
                    pointerId: 1, pointerType: "pen", clientX: 50, clientY: y, button: 0, buttons: 1, pressure: 0.5, bubbles: true
                }));
            }
            const wheel = new WheelEvent("wheel", { deltaY: 100, clientX: 50, clientY: 50, bubbles: true, cancelable: true });
            inBox.dispatchEvent(wheel);
            expect(onChange).not.toHaveBeenCalled();
            expect(strokes()).toHaveLength(0);
            expect(wheel.defaultPrevented).toBe(false);
            expect(surface.getView()).toEqual(view);

            // The same press on the paper draws.
            swipe("pen", 2, 100);
            expect(strokes()).toHaveLength(1);
        });
    });

    function swipe(type: string, pointerId: number, y: number, buttons = 1) {
        pointer("pointerdown", type, pointerId, y, 50, buttons);
        pointer("pointermove", type, pointerId, y + 20, 50, buttons);
        pointer("pointermove", type, pointerId, y + 40, 50, buttons);
        pointer("pointerup", type, pointerId, y + 40);
    }

    function wait(ms: number) {
        now += ms;
    }

    function pointer(kind: string, pointerType: string, pointerId: number, y: number, x = 50, buttons = 1) {
        container.dispatchEvent(new PointerEvent(kind, {
            pointerId, pointerType, clientX: x, clientY: y, button: 0,
            buttons: kind === "pointerup" ? 0 : buttons, pressure: 0.5, bubbles: true
        }));
    }
});

/**
 * A 2D context whose methods do nothing, as happy-dom draws no canvas, except that `fillRect()`
 * calls are recorded in `fillRects` with their `fillStyle` in `fillRectStyles`, the `fillStyle`
 * of `fill()` calls in `fills` and their alpha and blend in `fillPaints`, and `globalAlpha` is kept
 * across `save()` and `restore()`.
 */
function stubContext(
    canvas: HTMLCanvasElement, fillRects: number[][], fillRectStyles: unknown[], fills: unknown[],
    drawImages: unknown[][], fillPaints: unknown[][] = []
) {
    const target: Record<string | symbol, unknown> = { globalAlpha: 1 };
    const saved: unknown[] = [];
    target.save = () => {
        saved.push(target.globalAlpha);
    };
    target.restore = () => {
        if (saved.length) target.globalAlpha = saved.pop();
    };
    target.drawImage = (...args: unknown[]) => drawImages.push(args);
    target.fillRect = (x: number, y: number, width: number, height: number) => {
        const offset = getViewOffset(canvas);
        if (!offset) return;
        fillRects.push([ x + offset.x, y + offset.y, width, height, target.globalAlpha as number ]);
        fillRectStyles.push(target.fillStyle);
    };
    target.fill = () => {
        fills.push(target.fillStyle);
        fillPaints.push([ target.globalAlpha, target.globalCompositeOperation ?? "source-over" ]);
    };
    return new Proxy(target, {
        get: (object, key) => (key in object ? object[key] : (object[key] = () => {})),
        set: (object, key, value) => {
            object[key] = value;
            return true;
        }
    }) as unknown as CanvasRenderingContext2D;
}

/**
 * Where the view shows the origin of `canvas`, in pixels: for a tile, where its generation and its
 * place in it put it, and `undefined` for a tile scaled to the view, such as one of the underlay.
 */
function getViewOffset(canvas: HTMLCanvasElement) {
    const generation = canvas.parentElement;
    if (!generation?.classList.contains("handwriting-tile-generation")) return { x: 0, y: 0 };
    const translate = generation.style.transform.match(/^translate\((-?[\d.]+)px, (-?[\d.]+)px\)$/);
    if (!translate) return undefined;
    return {
        x: parseFloat(canvas.style.left) + Number(translate[1]),
        y: parseFloat(canvas.style.top) + Number(translate[2])
    };
}

/** The part of each of `rects` inside a view of `width` by `height`, without those outside it. */
function clipToView(rects: number[][], width: number, height: number) {
    const clipped: number[][] = [];
    for (const [ x, y, rectWidth, rectHeight, ...rest ] of rects) {
        const left = Math.max(0, x);
        const top = Math.max(0, y);
        const right = Math.min(width, x + rectWidth);
        const bottom = Math.min(height, y + rectHeight);
        if (right > left && bottom > top) clipped.push([ left, top, right - left, bottom - top, ...rest ]);
    }
    return clipped;
}

function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(resolve));
}
