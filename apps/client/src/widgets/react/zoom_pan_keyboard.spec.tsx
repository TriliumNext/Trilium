import { render } from "preact";
import { act } from "preact/test-utils";
import type { ReactZoomPanPinchRef } from "react-zoom-pan-pinch";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { claimsKeystroke, codeToControl, getPanDelta, useZoomPanKeyboard } from "./zoom_pan_keyboard";

describe("codeToControl", () => {
    it("maps zoom/reset keys (Equal/Minus/Slash, numpad, Q/E) regardless of modifiers", () => {
        expect(codeToControl("Equal")).toBe("zoomIn");
        expect(codeToControl("NumpadAdd")).toBe("zoomIn");
        expect(codeToControl("KeyE")).toBe("zoomIn");
        expect(codeToControl("Minus")).toBe("zoomOut");
        expect(codeToControl("NumpadSubtract")).toBe("zoomOut");
        expect(codeToControl("KeyQ")).toBe("zoomOut");
        expect(codeToControl("Slash")).toBe("reset");
        expect(codeToControl("NumpadDivide")).toBe("reset");
    });

    it("maps arrows and WASD to pan controls", () => {
        expect(codeToControl("ArrowUp")).toBe("panUp");
        expect(codeToControl("KeyW")).toBe("panUp");
        expect(codeToControl("ArrowDown")).toBe("panDown");
        expect(codeToControl("KeyS")).toBe("panDown");
        expect(codeToControl("ArrowLeft")).toBe("panLeft");
        expect(codeToControl("KeyA")).toBe("panLeft");
        expect(codeToControl("ArrowRight")).toBe("panRight");
        expect(codeToControl("KeyD")).toBe("panRight");
    });

    it("ignores unrelated keys", () => {
        expect(codeToControl("KeyZ")).toBeNull();
        expect(codeToControl("Space")).toBeNull();
    });
});

describe("claimsKeystroke", () => {
    const keystroke = (code: string, modifiers: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) =>
        ({ code, ctrlKey: false, metaKey: false, altKey: false, ...modifiers });

    it("takes bare keys, which are the viewer's own", () => {
        expect(claimsKeystroke(keystroke("KeyW"))).toBe(true);
        expect(claimsKeystroke(keystroke("ArrowLeft"))).toBe(true);
        expect(claimsKeystroke(keystroke("Equal"))).toBe(true);
    });

    it("leaves chords to the application, so Ctrl+W still closes the tab", () => {
        expect(claimsKeystroke(keystroke("KeyW", { ctrlKey: true }))).toBe(false);
        expect(claimsKeystroke(keystroke("ArrowUp", { ctrlKey: true }))).toBe(false);
        expect(claimsKeystroke(keystroke("Slash", { altKey: true }))).toBe(false);
        // The letter aliases for zoom are ordinary letters as far as the app is concerned (Ctrl+Q quits).
        expect(claimsKeystroke(keystroke("KeyE", { ctrlKey: true }))).toBe(false);
        expect(claimsKeystroke(keystroke("KeyQ", { ctrlKey: true }))).toBe(false);
    });

    it("keeps the zoom gesture, where the modifier is the point", () => {
        // Looking at an image, Ctrl+= zooms the image rather than the whole UI.
        expect(claimsKeystroke(keystroke("Equal", { ctrlKey: true }))).toBe(true);
        expect(claimsKeystroke(keystroke("Minus", { metaKey: true }))).toBe(true);
        expect(claimsKeystroke(keystroke("NumpadAdd", { ctrlKey: true }))).toBe(true);
        expect(claimsKeystroke(keystroke("NumpadSubtract", { ctrlKey: true }))).toBe(true);
    });
});

describe("getPanDelta", () => {
    it("translates the content opposite the viewed direction", () => {
        expect(getPanDelta([ "panRight" ], false, 1).dx).toBeLessThan(0);
        expect(getPanDelta([ "panLeft" ], false, 1).dx).toBeGreaterThan(0);
        expect(getPanDelta([ "panUp" ], false, 1).dy).toBeGreaterThan(0);
        expect(getPanDelta([ "panDown" ], false, 1).dy).toBeLessThan(0);
    });

    it("cancels opposing keys and scales by elapsed time", () => {
        expect(getPanDelta([ "panLeft", "panRight" ], false, 1)).toEqual({ dx: 0, dy: 0 });
        const slow = getPanDelta([ "panRight" ], false, 0.5).dx;
        const fast = getPanDelta([ "panRight" ], false, 1).dx;
        expect(fast).toBe(slow * 2);
    });

    it("speeds up while Shift is held", () => {
        const normal = Math.abs(getPanDelta([ "panRight" ], false, 1).dx);
        const fast = Math.abs(getPanDelta([ "panRight" ], true, 1).dx);
        expect(fast).toBeGreaterThan(normal);
    });
});

describe("useZoomPanKeyboard", () => {
    let frames: Map<number, FrameRequestCallback>;
    let element: HTMLElement;
    let container: HTMLElement;
    let api: ReturnType<typeof buildApi>;

    beforeEach(() => {
        frames = new Map();
        element = document.createElement("div");
        element.tabIndex = 0;
        container = document.createElement("div");
        document.body.append(element, container);
        api = buildApi();
        const apiRef = { current: api as unknown as ReactZoomPanPinchRef };
        function Probe() {
            useZoomPanKeyboard(apiRef, element);
            return null;
        }
        act(() => render(<Probe />, container));

        let lastId = 0;
        vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
            frames.set(++lastId, callback);
            return lastId;
        });
        vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        act(() => render(null, container));
        element.remove();
        container.remove();
    });

    /** A stand-in for the library, which applies the transforms it is given to its state. */
    function buildApi() {
        const state = { scale: 1, positionX: 0, positionY: 0 };
        const instance = {
            state,
            setup: { limitToBounds: false },
            bounds: null as object | null,
            isPanning: false,
            startCoords: null as { x: number; y: number } | null,
            wrapperComponent: { getBoundingClientRect: () => ({ left: 10, top: 10 }) }
        };
        return {
            instance,
            zoomIn: vi.fn(() => { state.scale *= 2; }),
            zoomOut: vi.fn(() => { state.scale /= 2; }),
            resetTransform: vi.fn(),
            setTransform: vi.fn((positionX: number, positionY: number, scale: number) => {
                Object.assign(state, { positionX, positionY, scale });
            })
        };
    }

    function press(type: "keydown" | "keyup", code: string, init: KeyboardEventInit = {}) {
        const e = new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...init });
        element.dispatchEvent(e);
        return e;
    }

    /** Runs the frames asked for so far, at `time` milliseconds. */
    function runFrame(time: number) {
        const callbacks = [ ...frames.values() ];
        frames.clear();
        for (const callback of callbacks) callback(time);
    }

    const position = () => [ api.instance.state.positionX, api.instance.state.positionY ].map(Math.round);

    it("pans by the time between frames while a key is held, faster with Shift", () => {
        press("keydown", "ArrowRight");
        press("keydown", "ArrowRight", { repeat: true });
        expect(frames.size).toBe(1);
        runFrame(1000);
        expect(api.setTransform).not.toHaveBeenCalled();
        runFrame(1010);
        expect(position()).toEqual([ -12, 0 ]);

        press("keydown", "KeyS", { shiftKey: true });
        runFrame(1020);
        expect(position()).toEqual([ -42, -30 ]);

        // A long pause between frames does not make the view jump.
        press("keyup", "KeyS");
        runFrame(9000);
        expect(position()).toEqual([ -102, -30 ]);

        press("keyup", "ArrowRight");
        runFrame(9010);
        expect(position()).toEqual([ -102, -30 ]);
        expect(frames.size).toBe(0);
    });

    it("stays within the bounds of the library, and waits for them", () => {
        api.instance.setup.limitToBounds = true;
        press("keydown", "ArrowRight");
        runFrame(1000);
        runFrame(1010);
        expect(api.setTransform).not.toHaveBeenCalled();

        api.instance.bounds = { minPositionX: -5, maxPositionX: 0, minPositionY: 0, maxPositionY: 0 };
        runFrame(1020);
        expect(position()).toEqual([ -5, 0 ]);
    });

    it("zooms while a zoom key is held, without panning", () => {
        press("keydown", "Equal", { ctrlKey: true });
        runFrame(1000);
        runFrame(1010);
        expect(api.zoomIn).toHaveBeenCalledExactlyOnceWith(expect.closeTo(0.025), 0);
        press("keyup", "Equal");
        press("keydown", "KeyQ");
        runFrame(1020);
        expect(api.zoomOut).toHaveBeenCalledExactlyOnceWith(expect.closeTo(0.025), 0);
        expect(api.zoomIn).toHaveBeenCalledOnce();
        expect(api.setTransform).not.toHaveBeenCalled();
    });

    it("keeps the point under the cursor of a drag in place, zooming or panning", () => {
        api.instance.isPanning = true;
        api.instance.startCoords = { x: 110, y: 60 };
        press("keydown", "Equal");
        runFrame(1000);
        runFrame(1010);
        // The cursor is at (100, 50) in the wrapper, where the content point (100, 50) stays at scale 2.
        expect(api.setTransform).toHaveBeenCalledExactlyOnceWith(-100, -50, 2, 0);
        expect(api.instance.startCoords).toEqual({ x: 210, y: 110 });

        press("keyup", "Equal");
        press("keydown", "ArrowLeft");
        runFrame(1020);
        expect(position()).toEqual([ -88, -50 ]);
        expect(api.instance.startCoords).toEqual({ x: 198, y: 110 });
    });

    it("claims only its own keys, and resets at once", () => {
        const onParentKeyDown = vi.fn();
        document.body.addEventListener("keydown", onParentKeyDown);
        try {
            expect(press("keydown", "Slash").defaultPrevented).toBe(true);
            expect(api.resetTransform).toHaveBeenCalledOnce();
            expect(onParentKeyDown).not.toHaveBeenCalled();

            expect(press("keydown", "KeyW", { ctrlKey: true }).defaultPrevented).toBe(false);
            expect(press("keydown", "KeyZ").defaultPrevented).toBe(false);
            expect(onParentKeyDown).toHaveBeenCalledTimes(2);
            expect(frames.size).toBe(0);
        } finally {
            document.body.removeEventListener("keydown", onParentKeyDown);
        }
    });

    it("takes the focus when pressed, and stops on blur and on unmount", () => {
        element.dispatchEvent(new Event("pointerup"));
        expect(document.activeElement).toBe(element);

        press("keydown", "ArrowUp");
        expect(frames.size).toBe(1);
        element.dispatchEvent(new FocusEvent("blur"));
        expect(frames.size).toBe(0);

        press("keydown", "ArrowUp");
        expect(frames.size).toBe(1);
        act(() => render(null, container));
        expect(frames.size).toBe(0);
        press("keydown", "ArrowUp");
        expect(frames.size).toBe(0);
    });
});
