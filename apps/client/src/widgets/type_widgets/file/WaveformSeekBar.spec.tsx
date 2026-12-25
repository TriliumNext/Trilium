import { RefObject, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import { ParentComponent } from "../../react/react_utils";
import { WaveformSeekBar } from "./WaveformSeekBar";

/** Canvas width the scrub tests work in: happy-dom lays nothing out, so the box is stated outright. */
const CANVAS_WIDTH = 200;

describe("WaveformSeekBar", () => {
    let container: HTMLElement;

    beforeEach(() => {
        container = document.createElement("div");
        document.body.appendChild(container);
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
    });

    function fakeMedia({ duration = 100, currentTime = 0 } = {}) {
        const media = document.createElement("audio");
        Object.defineProperty(media, "duration", { value: duration, writable: true, configurable: true });
        media.currentTime = currentTime;
        return { current: media } as RefObject<HTMLAudioElement | null>;
    }

    function renderSeekBar(mediaRef = fakeMedia(), peaks: number[] | null = null) {
        act(() => render(<WaveformSeekBar mediaRef={mediaRef} peaks={peaks} />, container));
        const canvas = container.querySelector("canvas");
        if (!canvas) throw new Error("no canvas rendered");
        // The scrub maths reads the canvas' box, which happy-dom reports as zero-sized.
        canvas.getBoundingClientRect = () => ({ left: 0, width: CANVAS_WIDTH, right: CANVAS_WIDTH, top: 0, bottom: 20, height: 20, x: 0, y: 0, toJSON: () => ({}) });
        canvas.setPointerCapture = vi.fn();
        canvas.releasePointerCapture = vi.fn();
        canvas.hasPointerCapture = vi.fn(() => false);
        return { mediaRef, canvas };
    }

    const times = () => Array.from(container.querySelectorAll(".media-time")).map(el => el.textContent);

    const press = (canvas: HTMLCanvasElement, key: string) =>
        act(() => { canvas.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });

    const pointer = (canvas: HTMLCanvasElement, type: "pointerdown" | "pointermove", clientX: number) =>
        act(() => { canvas.dispatchEvent(new PointerEvent(type, { clientX, pointerId: 1, bubbles: true })); });

    it("mirrors the element's clock, seeded from one whose metadata already loaded", () => {
        const mediaRef = fakeMedia({ duration: 200, currentTime: 50 });
        renderSeekBar(mediaRef);

        expect(times()).toEqual([ "0:50", "-2:30" ]);

        const media = mediaRef.current;
        if (!media) throw new Error("no media");
        act(() => {
            media.currentTime = 100;
            media.dispatchEvent(new Event("timeupdate"));
        });
        expect(times()).toEqual([ "1:40", "-1:40" ]);
    });

    it("exposes the position to assistive technology as a slider", () => {
        const { canvas } = renderSeekBar(fakeMedia({ duration: 100, currentTime: 25 }));

        expect(canvas.getAttribute("role")).toBe("slider");
        expect(canvas.getAttribute("aria-valuenow")).toBe("25");
        expect(canvas.getAttribute("aria-valuetext")).toBe("0:25 / 1:40");
    });

    describe("scrubbing with a pointer", () => {
        it("seeks to the pressed position", () => {
            const { mediaRef, canvas } = renderSeekBar(fakeMedia({ duration: 100 }));

            pointer(canvas, "pointerdown", CANVAS_WIDTH * 0.25);

            expect(mediaRef.current?.currentTime).toBe(25);
            // Focus follows the press, since the default focus-on-click was suppressed to start the drag.
            expect(canvas.setPointerCapture).toHaveBeenCalledWith(1);
        });

        it("ignores presses of the secondary and middle buttons", () => {
            const { mediaRef, canvas } = renderSeekBar(fakeMedia({ duration: 100 }));
            const presses = [ 1, 2 ].map(button => new PointerEvent("pointerdown", {
                clientX: CANVAS_WIDTH * 0.5, pointerId: 1, button, bubbles: true, cancelable: true
            }));

            for (const press of presses) {
                act(() => { canvas.dispatchEvent(press); });
            }

            expect(mediaRef.current?.currentTime).toBe(0);
            expect(canvas.setPointerCapture).not.toHaveBeenCalled();
            // The default stays, so a right-click still opens the context menu.
            expect(presses.map(press => press.defaultPrevented)).toEqual([ false, false ]);
        });

        it("keeps seeking while dragging, and ignores movement that isn't a drag", () => {
            const { mediaRef, canvas } = renderSeekBar(fakeMedia({ duration: 100 }));

            // A hover with no button held must not scrub.
            pointer(canvas, "pointermove", CANVAS_WIDTH * 0.9);
            expect(mediaRef.current?.currentTime).toBe(0);

            canvas.hasPointerCapture = vi.fn(() => true);
            pointer(canvas, "pointermove", CANVAS_WIDTH * 0.5);
            expect(mediaRef.current?.currentTime).toBe(50);
        });

        it("clamps a drag that strays outside the bar", () => {
            const { mediaRef, canvas } = renderSeekBar(fakeMedia({ duration: 100 }));
            canvas.hasPointerCapture = vi.fn(() => true);

            pointer(canvas, "pointermove", -50);
            expect(mediaRef.current?.currentTime).toBe(0);

            pointer(canvas, "pointermove", CANVAS_WIDTH + 50);
            expect(mediaRef.current?.currentTime).toBe(100);
        });
    });

    describe("scrubbing with the keyboard", () => {
        it("steps by 5% and jumps to either end", () => {
            const mediaRef = fakeMedia({ duration: 100, currentTime: 50 });
            const { canvas } = renderSeekBar(mediaRef);
            const media = mediaRef.current;
            if (!media) throw new Error("no media");
            const seek = (key: string) => {
                press(canvas, key);
                // The bar steps from its rendered position, which follows the element's clock.
                act(() => { media.dispatchEvent(new Event("timeupdate")); });
            };

            seek("ArrowRight");
            expect(media.currentTime).toBeCloseTo(55);
            seek("ArrowLeft");
            expect(media.currentTime).toBeCloseTo(50);

            seek("End");
            expect(media.currentTime).toBe(100);
            // At the end, stepping further is clamped rather than overrunning.
            seek("ArrowRight");
            expect(media.currentTime).toBe(100);

            seek("Home");
            expect(media.currentTime).toBe(0);
            seek("ArrowLeft");
            expect(media.currentTime).toBe(0);
        });

        it("leaves other keys to the player", () => {
            const { mediaRef, canvas } = renderSeekBar(fakeMedia({ duration: 100, currentTime: 30 }));

            press(canvas, " ");
            expect(mediaRef.current?.currentTime).toBe(30);
        });
    });

    describe("drawing the bars", () => {
        const COLORS = {
            played: "rgb(1, 1, 1)", unplayed: "rgb(2, 2, 2)", silence: "rgb(3, 3, 3)"
        };
        const frames: FrameRequestCallback[] = [];
        let size = { width: 16, height: 22 };

        beforeEach(() => {
            frames.length = 0;
            size = { width: 16, height: 22 };
            vi.spyOn(HTMLElement.prototype, "clientWidth", "get")
                .mockImplementation(() => size.width);
            vi.spyOn(HTMLElement.prototype, "clientHeight", "get")
                .mockImplementation(() => size.height);
            vi.stubGlobal("requestAnimationFrame",
                (frame: FrameRequestCallback) => frames.push(frame));
            vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.splice(id - 1, 1); });
            vi.stubGlobal("devicePixelRatio", 2);
            for (const [ name, color ] of Object.entries(COLORS)) {
                container.style.setProperty(`--waveform-${name}-color`, color);
            }
        });

        afterEach(() => {
            act(() => render(null, container));
            vi.unstubAllGlobals();
            vi.restoreAllMocks();
        });

        it("holds a flat band until the envelope arrives, then grows to its peaks", () => {
            const bars = recordBars();
            const mediaRef = fakeMedia({ duration: 100 });
            const { canvas } = renderSeekBar(mediaRef);
            // 16 pixels hold 4 bars of 2 pixels, centered on the middle of the canvas.
            expect(bars.all).toHaveLength(4);
            expect(bars.all.map(({ x, width }) => [ x, width ]))
                .toEqual([ [ 0, 2 ], [ 4, 2 ], [ 8, 2 ], [ 12, 2 ] ]);
            expect(new Set(bars.all.map(({ height, color }) => `${height} ${color}`)))
                .toEqual(new Set([ `2 ${COLORS.unplayed}` ]));
            expect([ canvas.width, canvas.height ]).toEqual([ 32, 44 ]);
            expect(bars.scale).toEqual([ 2, 0, 0, 2, 0, 0 ]);
            expect(frames).toHaveLength(0);

            act(() => render(<WaveformSeekBar mediaRef={mediaRef}
                peaks={[ 0.2, 1, 0, 0.05, 0.5, 0.4, 0, 0 ]} />, container));
            nextFrame(1000);
            nextFrame(1500);
            const halfway = bars.all[0].height;
            nextFrame(2000);
            expect(halfway).toBeGreaterThan(2);
            expect(halfway).toBeLessThan(20);
            expect(bars.all.map(({ height }) => height)).toEqual([ 20, 2, 10, 2 ]);
            expect(bars.all.map(({ y }) => y)).toEqual([ 1, 10, 6, 10 ]);
            expect(bars.all.map(({ color }) => color)).toEqual([
                COLORS.unplayed, COLORS.silence, COLORS.unplayed, COLORS.silence
            ]);
            // The animation ends there.
            expect(frames).toHaveLength(0);
        });

        it("fills the bars behind the playhead, the silent ones too", () => {
            const bars = recordBars();
            renderSeekBar(fakeMedia({ duration: 100, currentTime: 50 }), [ 1, 0, 1, 0 ]);
            expect(bars.all.map(({ color }) => color)).toEqual([
                COLORS.played, COLORS.played, COLORS.unplayed, COLORS.silence
            ]);
        });

        it("draws again when it is resized and when the theme changes", () => {
            let resize: (() => void) | undefined;
            const disconnect = vi.fn();
            vi.stubGlobal("ResizeObserver", class {
                constructor(callback: () => void) { resize = callback; }
                observe() {}
                disconnect = disconnect;
            });
            size = { width: 0, height: 0 };
            const bars = recordBars();
            const parent = new Component();
            act(() => render(<ParentComponent.Provider value={parent}>
                <WaveformSeekBar mediaRef={fakeMedia()} peaks={null} />
            </ParentComponent.Provider>, container));
            expect(bars.all).toHaveLength(0);

            size = { width: 8, height: 22 };
            act(() => resize?.());
            expect(bars.all.map(({ color }) => color))
                .toEqual([ COLORS.unplayed, COLORS.unplayed ]);

            container.style.setProperty("--waveform-unplayed-color", "rgb(9, 9, 9)");
            act(() => { void parent.handleEvent("themeChanged", { themeStyle: "dark" }); });
            expect(bars.all.map(({ color }) => color)).toEqual([ "rgb(9, 9, 9)", "rgb(9, 9, 9)" ]);

            act(() => render(null, container));
            expect(disconnect).toHaveBeenCalledOnce();
        });

        it("stops the animation when it closes", () => {
            recordBars();
            renderSeekBar(fakeMedia(), [ 1, 1 ]);
            expect(frames).toHaveLength(1);
            act(() => render(null, container));
            expect(frames).toHaveLength(0);
        });

        function nextFrame(timestamp: number) {
            const frame = frames.shift();
            act(() => frame?.(timestamp));
        }

        /** The bars that the last drawing left on the canvas. */
        function recordBars() {
            const bars = {
                all: [] as { x: number; y: number; width: number; height: number; color: string }[],
                scale: [] as number[]
            };
            const context = {
                fillStyle: "",
                clearRect: () => { bars.all = []; },
                setTransform: (...scale: number[]) => { bars.scale = scale; },
                fillRect(x: number, y: number, width: number, height: number) {
                    bars.all.push({ x, y, width, height, color: context.fillStyle });
                }
            };
            vi.spyOn(HTMLCanvasElement.prototype, "getContext")
                .mockReturnValue(context as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
            return bars;
        }
    });

    it("does nothing until the media has a duration to seek within", () => {
        const { mediaRef, canvas } = renderSeekBar(fakeMedia({ duration: NaN }));

        pointer(canvas, "pointerdown", CANVAS_WIDTH * 0.5);
        press(canvas, "End");

        expect(mediaRef.current?.currentTime).toBe(0);
        expect(times()).toEqual([ "0:00", "--:--" ]);
        expect(canvas.getAttribute("aria-valuetext")).toBe("0:00 / --:--");
    });
});
