import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ReactZoomPanPinchRef } from "react-zoom-pan-pinch";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
    clampPan, getZoomKeyStep, panBounds, useZoomPanWheel, useZoomSteps, wheelTargetScale,
    zoomStep, zoomToPointPosition
} from "./zoom_pan";

describe("zoomStep", () => {
    it("is the increment react-zoom-pan-pinch needs for a ×1.2 step, at any scale", () => {
        // The library adds the step to the current scale, so what is asserted is where each press
        // lands rather than the increment itself.
        expect(1 + zoomStep(1, "in")).toBeCloseTo(1.2);
        expect(1 - zoomStep(1, "out")).toBeCloseTo(1 / 1.2);

        // A fixed increment would be a leap here and a crawl at the other end; these stay a fifth
        // of what is on screen apart.
        expect(0.6 + zoomStep(0.6, "in")).toBeCloseTo(0.72);
        expect(8 + zoomStep(8, "in")).toBeCloseTo(9.6);

        // A step out undoes a step in, so the readout returns to where it started.
        const zoomedIn = 3 + zoomStep(3, "in");
        expect(zoomedIn - zoomStep(zoomedIn, "out")).toBeCloseTo(3);
    });
});

describe("wheelTargetScale", () => {
    // A wheel reports deltaY down the page for a notch out, and up the page for a notch in.
    const OUT = 100;
    const IN = -100;

    it("makes a notch the same tenth of the view at any scale", () => {
        expect(wheelTargetScale(0.5, IN)).toBeCloseTo(0.55);
        expect(wheelTargetScale(8, IN)).toBeCloseTo(8.8);

        // The library's own arithmetic would have put that first notch on 2.0 — a diagram fitted at
        // 50% jumping past 200% on one scroll.
        expect(0.5 + 0.015 * 100).toBe(2);
    });

    it("returns to where it started when a notch is taken back", () => {
        // The library cannot do this: it adds or subtracts one step, so a notch each way leaves the
        // content at 1 - k² of where it was and scrubbing walks the view steadily smaller.
        expect(wheelTargetScale(wheelTargetScale(1, IN), OUT)).toBeCloseTo(1);

        let scale = 1;
        for (let i = 0; i < 20; i++) scale = wheelTargetScale(wheelTargetScale(scale, IN), OUT);
        expect(scale).toBeCloseTo(1);
    });

    it("moves the scale by the fraction of a notch a trackpad reports", () => {
        expect(wheelTargetScale(1, IN / 10)).toBeCloseTo(1.1 ** 0.1);
        // Ten of those fractions make exactly the one notch they are a tenth of.
        let scale = 1;
        for (let i = 0; i < 10; i++) scale = wheelTargetScale(scale, IN / 10);
        expect(scale).toBeCloseTo(1.1);
    });

    it("lands on the fitted view rather than stepping over it", () => {
        // Scrolling in fast and out slowly sends different totals — Firefox accelerates a fast wheel
        // — which leaves the ladder off the fitted view, and the factor then keeps it there.
        expect(wheelTargetScale(1.09, OUT)).toBe(1);
        expect(wheelTargetScale(0.99, IN)).toBe(1);
        // From there the ladder is the usual one again.
        expect(wheelTargetScale(1, IN)).toBeCloseTo(1.1);
        expect(wheelTargetScale(1, OUT)).toBeCloseTo(1 / 1.1);

        // A notch that stays on one side of the fitted view is left alone, in either direction.
        expect(wheelTargetScale(1.21, OUT)).toBeCloseTo(1.1);
        expect(wheelTargetScale(0.826, IN)).toBeCloseTo(0.9086);
    });

    it("reads deltaY in the unit deltaMode names, so a notch is a notch in Firefox too", () => {
        // Firefox reports lines on Windows and Linux, three to a notch; Chromium reports pixels.
        expect(wheelTargetScale(1, -3, WheelEvent.DOM_DELTA_LINE)).toBeCloseTo(wheelTargetScale(1, IN));
        expect(wheelTargetScale(1, 3, WheelEvent.DOM_DELTA_LINE)).toBeCloseTo(wheelTargetScale(1, OUT));
        // Taken as pixels, three units would have been a thirtieth of a notch.
        expect(wheelTargetScale(1, -3)).toBeCloseTo(1.1 ** 0.03);

        // A page is a coarser jump than a notch, and an unknown mode falls back to pixels.
        expect(wheelTargetScale(1, -1, WheelEvent.DOM_DELTA_PAGE)).toBeCloseTo(1.1 ** 3);
        expect(wheelTargetScale(1, IN, 99)).toBeCloseTo(1.1);
    });
});

describe("clampPan", () => {
    const bounds = { minPositionX: -100, maxPositionX: 0, minPositionY: -50, maxPositionY: 0 };

    it("leaves an in-bounds position unchanged", () => {
        expect(clampPan(-40, -20, bounds)).toEqual({ x: -40, y: -20 });
    });

    it("clamps a position past either edge", () => {
        expect(clampPan(20, 20, bounds)).toEqual({ x: 0, y: 0 });
        expect(clampPan(-200, -200, bounds)).toEqual({ x: -100, y: -50 });
    });
});

describe("panBounds", () => {
    it("keeps a bounded instance to its bounds, and an unbounded one to none", () => {
        const bounds = { minPositionX: -10, maxPositionX: 0, minPositionY: -10, maxPositionY: 0 };
        const api = (limitToBounds: boolean) => ({ instance: { setup: { limitToBounds }, bounds } }) as unknown as ReactZoomPanPinchRef;

        expect(panBounds(api(true))).toBe(bounds);
        expect(panBounds(api(false))).toBeNull();
    });
});

describe("zoomToPointPosition", () => {
    it("leaves the position unchanged when the cursor sits on the content origin", () => {
        // Cursor at (posX0, posY0) → content point 0, so scaling moves nothing.
        expect(zoomToPointPosition(1, 50, 50, 3, 50, 50)).toEqual({ x: 50, y: 50 });
    });

    it("shifts the position so the cursor's content point stays under the cursor when zooming in", () => {
        // scale 1→2 at cursor (100,100) over origin: content point 100 must stay put → pos = 100 - 100*2.
        expect(zoomToPointPosition(1, 0, 0, 2, 100, 100)).toEqual({ x: -100, y: -100 });
    });

    it("shifts the other way when zooming out, from a non-zero starting transform", () => {
        // content point = (120-20)/2 = 50; new pos = 120 - 50*1 = 70 (x), (90-(-10))/2=50 → 90-50=40 (y).
        expect(zoomToPointPosition(2, 20, -10, 1, 120, 90)).toEqual({ x: 70, y: 40 });
    });

    it("keeps the cursor's content point invariant across the scale change", () => {
        const [ scale0, posX0, posY0, scale1, cursorX, cursorY ] = [ 1.5, 12, -8, 4.2, 230, 70 ];
        const { x, y } = zoomToPointPosition(scale0, posX0, posY0, scale1, cursorX, cursorY);
        expect((cursorX - x) / scale1).toBeCloseTo((cursorX - posX0) / scale0);
        expect((cursorY - y) / scale1).toBeCloseTo((cursorY - posY0) / scale0);
    });
});

describe("useZoomPanWheel", () => {
    function mountWheel(isFocusRequired: boolean) {
        const element = document.createElement("div");
        element.tabIndex = 0;
        document.body.appendChild(element);
        const api = {
            instance: { state: { scale: 1, positionX: 0, positionY: 0 }, wrapperComponent: null },
            zoomIn: vi.fn(),
            zoomOut: vi.fn(),
            setTransform: vi.fn()
        };
        const apiRef = { current: api as unknown as ReactZoomPanPinchRef };
        const host = document.createElement("div");
        function Harness() {
            useZoomPanWheel(apiRef, element, isFocusRequired);
            return null;
        }
        act(() => render(h(Harness, null), host));

        const unmount = () => {
            render(null, host);
            element.remove();
        };
        return { element, api, unmount };
    }

    function wheel(element: HTMLElement) {
        const event = new WheelEvent("wheel", { deltaY: -100, cancelable: true });
        element.dispatchEvent(event);
        return event;
    }

    it("zooms on the wheel without focus by default", () => {
        const { element, api, unmount } = mountWheel(false);
        expect(wheel(element).defaultPrevented).toBe(true);
        expect(api.zoomIn).toHaveBeenCalledOnce();
        unmount();
    });

    it("zooms out at the pointer, within the bounds, and leaves a sideways turn alone", () => {
        const { element, api, unmount } = mountWheel(false);
        const { instance } = api;
        const turn = ({ deltaX, deltaY }: WheelEventInit) => {
            const event = new WheelEvent("wheel", { cancelable: true, deltaX, deltaY });
            // happy-dom's wheel events have no position.
            Object.defineProperties(event, { clientX: { value: 110 }, clientY: { value: 70 } });
            element.dispatchEvent(event);
            return event.defaultPrevented;
        };
        Object.assign(instance, {
            wrapperComponent: { getBoundingClientRect: () => new DOMRect(10, 20, 300, 200) },
            setup: { limitToBounds: false }, bounds: null
        });
        instance.state = { scale: 2, positionX: -100, positionY: -50 };
        api.zoomOut.mockImplementation((step: number) => { instance.state.scale -= step; });

        expect(turn({ deltaX: 100 })).toBe(false);
        expect(api.setTransform).not.toHaveBeenCalled();

        expect(turn({ deltaY: 100 })).toBe(true);
        expect(api.zoomIn).not.toHaveBeenCalled();
        const scale = 2 / 1.1;
        // The content point under the pointer, (100, 50) in the wrapper, is (100, 50) at scale 1.
        expect(api.setTransform).toHaveBeenLastCalledWith(
            expect.closeTo(100 - 100 * scale), expect.closeTo(50 - 50 * scale),
            expect.closeTo(scale), 0);

        instance.state = { scale: 2, positionX: -100, positionY: -50 };
        Object.assign(instance, {
            setup: { limitToBounds: true },
            bounds: { minPositionX: -40, maxPositionX: 0, minPositionY: -30, maxPositionY: 0 }
        });
        turn({ deltaY: 100 });
        expect(api.setTransform).toHaveBeenLastCalledWith(-40, -30, expect.closeTo(scale), 0);
        unmount();
    });

    it("leaves the wheel to the page until the element has focus or is fullscreen", () => {
        const { element, api, unmount } = mountWheel(true);
        expect(wheel(element).defaultPrevented).toBe(false);
        expect(api.zoomIn).not.toHaveBeenCalled();

        element.focus();
        expect(wheel(element).defaultPrevented).toBe(true);
        expect(api.zoomIn).toHaveBeenCalledOnce();

        // happy-dom has no fullscreenElement.
        element.blur();
        Object.defineProperty(document, "fullscreenElement", {
            configurable: true,
            get: () => document.body
        });
        try {
            expect(wheel(element).defaultPrevented).toBe(true);
            expect(api.zoomIn).toHaveBeenCalledTimes(2);
        } finally {
            Reflect.deleteProperty(document, "fullscreenElement");
            unmount();
        }
    });
});

describe("useZoomSteps", () => {
    function mountSteps(getPinchDistance?: () => number) {
        const element = document.createElement("div");
        document.body.appendChild(element);
        const onStep = vi.fn();
        const host = document.createElement("div");
        function Harness({ target }: { target: HTMLElement }) {
            useZoomSteps(() => target, onStep, getPinchDistance);
            return null;
        }
        const listenTo = (target: HTMLElement) =>
            act(() => render(h(Harness, { target }), host));
        listenTo(element);
        const unmount = () => {
            act(() => render(null, host));
            element.remove();
        };
        return { element, onStep, listenTo, unmount };
    }

    function touch(element: HTMLElement, type: string, points: [ number, number ][]) {
        const touches = points.map(([ clientX, clientY ], identifier) =>
            new Touch({ identifier, target: element, clientX, clientY }));
        element.dispatchEvent(new TouchEvent(type, { touches }));
    }

    it("steps at once and then per notch of a turn of the wheel with Ctrl", () => {
        const { element, onStep, unmount } = mountSteps();
        const wheel = (deltaY: number, timeStamp: number, ctrlKey = true) => {
            const event = new WheelEvent("wheel", { deltaY, cancelable: true });
            // happy-dom's WheelEvent extends UIEvent, without `ctrlKey`, `clientX` or `clientY`.
            Object.defineProperties(event, {
                timeStamp: { value: timeStamp }, ctrlKey: { value: ctrlKey },
                clientX: { value: 5 }, clientY: { value: 7 }
            });
            element.dispatchEvent(event);
            return event.defaultPrevented;
        };
        expect(wheel(100, 0, false)).toBe(false);
        expect([ wheel(30, 1000), wheel(30, 1010), wheel(30, 1020) ]).toEqual([ true, true, true ]);
        expect(onStep.mock.calls).toEqual([ [ 1, 5, 7 ] ]);
        // 110 px after the first event of the turn make a notch, and a turn up zooms in.
        wheel(50, 1030);
        wheel(-10, 1040);
        expect(onStep.mock.calls).toEqual([ [ 1, 5, 7 ], [ 1, 5, 7 ], [ -1, 5, 7 ] ]);
        unmount();
    });

    it("steps for each quarter that two fingers close or spread, and not for three", () => {
        const { element, onStep, unmount } = mountSteps();
        touch(element, "touchstart", [ [ 0, 0 ], [ 0, 100 ] ]);
        touch(element, "touchmove", [ [ 0, 0 ], [ 0, 90 ] ]);
        touch(element, "touchmove", [ [ 0, 0 ], [ 0, 60 ] ]);
        touch(element, "touchmove", [ [ 0, 0 ], [ 0, 100 ] ]);
        expect(onStep.mock.calls).toEqual([ [ 1, 0, 30 ], [ -1, 0, 50 ] ]);

        touch(element, "touchstart", [ [ 0, 0 ], [ 0, 100 ], [ 50, 50 ] ]);
        touch(element, "touchmove", [ [ 0, 0 ], [ 0, 20 ] ]);
        touch(element, "touchend", []);
        unmount();
        touch(element, "touchstart", [ [ 0, 0 ], [ 0, 100 ] ]);
        touch(element, "touchmove", [ [ 0, 0 ], [ 0, 20 ] ]);
        expect(onStep).toHaveBeenCalledTimes(2);
    });

    it("ignores a finger outside, and measures from where two that landed together part", () => {
        const { element, onStep, unmount } = mountSteps();
        touch(element, "touchstart", [ [ 0, 0 ], [ 0, 100 ] ]);
        touch(element, "touchmove", [ [ 0, 0 ], [ 0, 20 ], [ 300, 300 ] ]);
        expect(onStep).not.toHaveBeenCalled();

        touch(element, "touchstart", [ [ 0, 50 ], [ 0, 50 ] ]);
        touch(element, "touchmove", [ [ 0, 0 ], [ 0, 100 ] ]);
        expect(onStep).not.toHaveBeenCalled();
        touch(element, "touchmove", [ [ 0, 0 ], [ 0, 200 ] ]);
        expect(onStep.mock.calls).toEqual([ [ -1, 0, 100 ] ]);
        unmount();
    });

    it("steps per distance that two fingers travel if given, one step per event", () => {
        const { element, onStep, unmount } = mountSteps(() => 40);
        const directions = () => onStep.mock.calls.map(([ direction ]) => direction);
        const moveTo = (y: number) => touch(element, "touchmove", [ [ 0, 0 ], [ 0, y ] ]);
        touch(element, "touchstart", [ [ 0, 0 ], [ 0, 300 ] ]);
        moveTo(261);
        expect(directions()).toEqual([]);
        moveTo(255);
        expect(onStep.mock.calls).toEqual([ [ 1, 0, 127.5 ] ]);
        // The second step is 40 px after the first one, not after the event that made it.
        moveTo(220);
        expect(directions()).toEqual([ 1, 1 ]);
        // What a fast move leaves counts for the next event.
        moveTo(140);
        moveTo(139);
        moveTo(138);
        expect(directions()).toEqual([ 1, 1, 1, 1 ]);
        moveTo(179);
        moveTo(180);
        expect(directions()).toEqual([ 1, 1, 1, 1, -1 ]);
        unmount();
    });

    it("follows the fingers after the elements they touch are removed", () => {
        const { element, onStep, unmount } = mountSteps(() => 40);
        const cells = [ document.createElement("a"), document.createElement("a") ];
        element.append(...cells);
        const send = (type: string, target: HTMLElement, ...ys: number[]) => {
            const touches = ys.map((clientY, identifier) => new Touch({
                identifier, target: cells[identifier], clientX: 0, clientY
            }));
            target.dispatchEvent(new TouchEvent(type, { touches, bubbles: true }));
        };
        send("touchstart", cells[0], 0);
        send("touchstart", cells[1], 0, 200);
        element.replaceChildren();
        // Each finger reports its moves to the element it touched, also the one that stays.
        send("touchmove", cells[1], 0, 160);
        send("touchmove", cells[0], 40, 160);
        expect(onStep).toHaveBeenCalledTimes(2);

        send("touchend", cells[1], 40);
        send("touchmove", cells[0], 100, 110);
        expect(onStep).toHaveBeenCalledTimes(2);
        unmount();
    });

    it("cancels the pinch events of Safari, and steps for those of a trackpad", () => {
        Object.defineProperty(window, "ongesturestart", { configurable: true, value: null });
        onTestFinished(() => {
            Reflect.deleteProperty(window, "ongesturestart");
        });
        const { element, onStep, unmount } = mountSteps(() => 40);
        const gesture = (type: string, scale: number) => {
            const event = new Event(type, { cancelable: true });
            Object.assign(event, { scale, clientX: 3, clientY: 4 });
            element.dispatchEvent(event);
            return event.defaultPrevented;
        };
        expect([ gesture("gesturestart", 1), gesture("gesturechange", 0.9) ])
            .toEqual([ true, true ]);
        gesture("gesturechange", 0.7);
        gesture("gesturechange", 1);
        expect(onStep.mock.calls).toEqual([ [ 1, 3, 4 ], [ -1, 3, 4 ] ]);

        // On a touch screen, the same pinch also reports the fingers, which count alone.
        touch(element, "touchstart", [ [ 0, 0 ], [ 0, 200 ] ]);
        gesture("gesturestart", 1);
        touch(element, "touchmove", [ [ 0, 0 ], [ 0, 150 ] ]);
        expect(gesture("gesturechange", 0.75)).toBe(true);
        expect(onStep).toHaveBeenCalledTimes(3);
        touch(element, "touchend", []);
        gesture("gesturestart", 1);
        gesture("gesturechange", 0.7);
        expect(onStep).toHaveBeenCalledTimes(4);
        unmount();
        expect(gesture("gesturechange", 0.4)).toBe(false);
    });

    it("moves on to the element that the host renders next", () => {
        const { element, onStep, listenTo, unmount } = mountSteps(() => 40);
        const next = document.createElement("div");
        const pinch = (target: HTMLElement) => {
            touch(target, "touchstart", [ [ 0, 0 ], [ 0, 200 ] ]);
            touch(target, "touchmove", [ [ 0, 0 ], [ 0, 150 ] ]);
            touch(target, "touchend", []);
        };
        listenTo(next);
        pinch(element);
        expect(onStep).not.toHaveBeenCalled();
        pinch(next);
        expect(onStep).toHaveBeenCalledTimes(1);
        unmount();
        pinch(next);
        expect(onStep).toHaveBeenCalledTimes(1);
    });
});

describe("getZoomKeyStep", () => {
    it("is a step in for Ctrl+Plus, out for Ctrl+Minus, and none for other keys", () => {
        const stepOf = (key: string, init: KeyboardEventInit = { ctrlKey: true }) =>
            getZoomKeyStep(new KeyboardEvent("keydown", { key, ...init }));
        // "=" is the key of "+" on a US keyboard.
        expect([ stepOf("+"), stepOf("="), stepOf("-") ]).toEqual([ -1, -1, 1 ]);
        expect(stepOf("-", { metaKey: true })).toBe(1);
        expect([ stepOf("0"), stepOf("-", {}), stepOf("-", { ctrlKey: true, altKey: true }) ])
            .toEqual([ 0, 0, 0 ]);
    });
});
