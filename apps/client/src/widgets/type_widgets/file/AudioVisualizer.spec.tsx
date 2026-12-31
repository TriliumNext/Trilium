import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import { ParentComponent } from "../../react/react_utils";
import { AudioVisualizer } from "./AudioVisualizer";

const spectrum = vi.hoisted(() => ({ current: null as Uint8Array | null }));
vi.mock("./useAudioAnalyser", () => ({ useAudioAnalyser: () => () => spectrum.current }));

const LOW = "rgb(10, 10, 10)";
const HIGH = "rgb(110, 110, 110)";

describe("AudioVisualizer", () => {
    let container: HTMLElement;
    let parent: Component;
    let size: { width: number; height: number };
    let frames: Map<number, FrameRequestCallback>;
    let resize: (() => void) | undefined;
    let cells: { x: number; y: number; size: number; color: string; alpha: number }[];
    let draws: number;

    beforeEach(() => {
        parent = new Component();
        container = document.createElement("div");
        container.style.setProperty("--audio-visualizer-low-color", LOW);
        container.style.setProperty("--audio-visualizer-high-color", HIGH);
        document.body.append(container);
        // Room for 2 columns and 2 rows of 8 pixel cells with 2 pixel gaps, and 2 pixels to spare.
        size = { width: 20, height: 18 };
        frames = new Map();
        cells = [];
        draws = 0;
        spectrum.current = null;
        let lastFrame = 0;
        vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => {
            frames.set(++lastFrame, frame);
            return lastFrame;
        });
        vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
        vi.stubGlobal("devicePixelRatio", 2);
        vi.stubGlobal("ResizeObserver", class {
            constructor(callback: () => void) { resize = callback; }
            observe() {}
            disconnect() { resize = undefined; }
        });
        vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => size.width);
        vi.spyOn(HTMLElement.prototype, "clientHeight", "get")
            .mockImplementation(() => size.height);
        const context = {
            fillStyle: "",
            globalAlpha: 1,
            setTransform() {},
            clearRect() {
                cells = [];
                draws++;
            },
            fillRect(x: number, y: number, width: number) {
                cells.push({
                    x, y, size: width, color: context.fillStyle, alpha: context.globalAlpha
                });
            }
        };
        vi.spyOn(HTMLCanvasElement.prototype, "getContext")
            .mockReturnValue(context as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
    });

    afterEach(() => {
        act(() => render(null, container));
        container.remove();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it("draws one resting frame while nothing plays", () => {
        show({ isPlaying: false });
        expect(draws).toBeGreaterThan(0);
        expect(cells).toEqual([]);
        expect(frames.size).toBe(0);
        const canvas = container.querySelector("canvas");
        expect([ canvas?.width, canvas?.height ]).toEqual([ 40, 36 ]);
    });

    it("raises the bar of each frequency from the bottom, colored by row", () => {
        // The bars cover the lower three quarters of the spectrum, so the last bin shows nowhere.
        spectrum.current = new Uint8Array([ 255, 0, 0, 255 ]);
        show({ isPlaying: true });
        playUntilSteady();

        // The first of the two columns, as the 2 spare pixels are split over both sides.
        expect(cells).toEqual([
            { x: 1, y: 10, size: 8, color: LOW, alpha: 1 },
            { x: 1, y: 0, size: 8, color: HIGH, alpha: 1 }
        ]);
        expect(frames.size).toBe(1);
    });

    it("fades the cell that the bar partly fills", () => {
        spectrum.current = new Uint8Array(4).fill(255 * 0.75);
        show({ isPlaying: true });
        playUntilSteady();
        expect(cells.filter(({ x }) => x === 1)
            .map(({ y, alpha }) => [ y, Math.round(alpha * 10) / 10 ]))
            .toEqual([ [ 10, 1 ], [ 0, 0.5 ] ]);
    });

    it("lets the bars fall after a pause, then stops drawing until the next play", () => {
        spectrum.current = new Uint8Array(4).fill(255);
        show({ isPlaying: true });
        playUntilSteady();
        show({ isPlaying: false });
        nextFrame();
        const falling = cells.at(-1)?.alpha ?? 0;
        expect(falling).toBeGreaterThan(0);
        expect(falling).toBeLessThan(1);

        for (let frame = 0; frame < 200 && frames.size; frame++) nextFrame();
        expect(cells).toEqual([]);
        expect(frames.size).toBe(0);
        show({ isPlaying: true });
        expect(frames.size).toBe(1);
    });

    it("draws again at rest after a resize or a theme change, but nothing without a size", () => {
        size = { width: 0, height: 0 };
        show({ isPlaying: false });
        expect(draws).toBe(0);
        size = { width: 20, height: 18 };
        act(() => resize?.());
        expect(draws).toBe(1);

        container.style.setProperty("--audio-visualizer-low-color", "rgb(1, 2, 3)");
        act(() => { void parent.handleEvent("themeChanged", { themeStyle: "dark" }); });
        expect(draws).toBe(2);
        spectrum.current = new Uint8Array(4).fill(255);
        show({ isPlaying: true });
        nextFrame();
        expect(cells[0].color).toBe("rgb(1, 2, 3)");
    });

    it("halves its cells in the compact player", () => {
        spectrum.current = new Uint8Array(4).fill(255);
        show({ isPlaying: true, compact: true });
        playUntilSteady();
        // 20 by 18 pixels hold 4 columns and 3 rows of 4 pixel cells with 1 pixel gaps.
        expect(cells).toHaveLength(12);
        expect(new Set(cells.map((cell) => cell.size))).toEqual(new Set([ 4 ]));
    });

    it("cancels its frame when it closes", () => {
        show({ isPlaying: true });
        expect(frames.size).toBe(1);
        act(() => render(null, container));
        expect(frames.size).toBe(0);
    });

    function show(props: { isPlaying: boolean; compact?: boolean }) {
        act(() => render(<ParentComponent.Provider value={parent}>
            <AudioVisualizer mediaRef={MEDIA_REF} {...props} />
        </ParentComponent.Provider>, container));
    }

    function nextFrame() {
        const [ [ id, frame ] = [] ] = frames;
        if (id === undefined || !frame) throw new Error("no frame was requested");
        frames.delete(id);
        act(() => frame(0));
    }

    function playUntilSteady() {
        for (let frame = 0; frame < 30; frame++) nextFrame();
    }
});

const MEDIA_REF = { current: null };
