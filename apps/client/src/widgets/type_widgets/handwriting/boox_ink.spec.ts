import { createElement, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type BooxInkConfig, BooxInkBridge, buildBooxInkConfig, toHexColor, useBooxInk } from "./boox_ink";
import type InkSurface from "./ink_surface";

describe("BooxInkBridge", () => {
    let frames: FrameRequestCallback[];
    /** Undoes what a test set up, even when it fails, as an owner bridge outlives its test. */
    let cleanups: (() => void)[];

    beforeEach(() => {
        frames = [];
        cleanups = [];
        vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
        vi.stubGlobal("cancelAnimationFrame", vi.fn());
    });

    afterEach(() => {
        for (const cleanup of cleanups) cleanup();
        vi.unstubAllGlobals();
        document.body.innerHTML = "";
    });

    function runFrames() {
        while (frames.length) {
            const due = frames;
            frames = [];
            for (const frame of due) frame(0);
        }
    }

    function createPlugin() {
        const configured: BooxInkConfig[] = [];
        return {
            configured,
            configure: vi.fn((config: BooxInkConfig) => {
                configured.push(config);
                return Promise.resolve();
            }),
            refresh: vi.fn(() => Promise.resolve()),
            handOverStroke: vi.fn(() => Promise.resolve()),
            stop: vi.fn(() => Promise.resolve())
        };
    }

    /** A bridge on a paper whose size `setShown()` switches, as a tab's display does. */
    function createBridge(plugin: ReturnType<typeof createPlugin>, x: number) {
        const container = document.createElement("div");
        const paper = document.createElement("div");
        container.append(paper);
        document.body.append(container);
        let shown = true;
        paper.getBoundingClientRect = () => (shown ? new DOMRect(x, 0, 500, 700) : new DOMRect(0, 0, 0, 0));
        const surface = {
            boxHost: document.createElement("div"),
            getPenStyle: () => ({ color: "#000000", width: 3, highlighter: false, pressure: true })
        } as unknown as InkSurface;
        const bridge = new BooxInkBridge(plugin, container, paper, surface);
        cleanups.push(() => bridge.destroy());
        return {
            bridge,
            setShown(value: boolean) {
                shown = value;
            }
        };
    }

    it("lets only the shown note configure the firmware, and stops it only from that note", () => {
        const plugin = createPlugin();
        const first = createBridge(plugin, 10);
        const second = createBridge(plugin, 20);
        second.setShown(false);

        // A change both notes see, such as the pen's color, wakes both bridges.
        first.bridge.update(true);
        second.bridge.update(true);
        runFrames();
        expect(plugin.configured.length).toBeGreaterThan(0);
        expect(plugin.configured.every((config) => config.limit.width > 0)).toBe(true);
        expect(plugin.configured.at(-1)?.limit.x).toBe(10);
        // A shape made in the hidden note does not reach the firmware.
        second.bridge.handOverStroke();
        first.bridge.handOverStroke();
        expect(plugin.handOverStroke).toHaveBeenCalledOnce();

        // Switching tabs: the note that was shown hides, the other one shows.
        first.setShown(false);
        second.setShown(true);
        first.bridge.update(true);
        second.bridge.update(true);
        runFrames();
        expect(plugin.configured.at(-1)?.limit.x).toBe(20);
        expect(plugin.configured.at(-1)?.enabled).toBe(true);

        // Closing the hidden note leaves the shown note's firmware ink alone.
        first.bridge.destroy();
        expect(plugin.stop).not.toHaveBeenCalled();
        second.bridge.destroy();
        expect(plugin.stop).toHaveBeenCalledOnce();
    });

    it("sends the pen's look again when it changes while the pen stays active", () => {
        const plugin = createPlugin();
        const container = document.createElement("div");
        const paper = document.createElement("div");
        container.append(paper);
        document.body.append(container);
        paper.getBoundingClientRect = () => new DOMRect(0, 0, 500, 700);
        let highlighter = false;
        const surface = {
            boxHost: document.createElement("div"),
            getPenStyle: () => ({ color: "#000000", width: 3, highlighter, pressure: !highlighter })
        } as unknown as InkSurface;
        const paperRef = { current: paper };
        function Probe({ tool }: { tool: string }) {
            useBooxInk(plugin, surface, container, paperRef, true);
            return createElement("span", { "data-tool": tool });
        }
        const host = document.createElement("div");
        cleanups.push(() => act(() => render(null, host)));
        const show = (tool: string) => act(() => {
            render(createElement(Probe, { tool }), host);
        });

        show("pen");
        runFrames();
        expect(plugin.configured.at(-1)?.style.highlighter).toBe(false);

        // Pen and highlighter both keep the firmware on, so only the look changes.
        highlighter = true;
        show("highlighter");
        runFrames();
        expect(plugin.configured.at(-1)?.style.highlighter).toBe(true);

        act(() => render(null, host));
        expect(plugin.stop).toHaveBeenCalledOnce();
    });

    it("turns the firmware off when its note hides and no other note takes it", () => {
        const plugin = createPlugin();
        const only = createBridge(plugin, 10);
        only.bridge.update(true);
        runFrames();
        expect(plugin.configured.at(-1)?.enabled).toBe(true);

        only.setShown(false);
        only.bridge.update(true);
        runFrames();
        expect(plugin.configured.at(-1)?.enabled).toBe(false);
    });
});

const paper = { x: 10.4, y: 20.6, width: 300.2, height: 400 };
const style = { color: "#336699", width: 4.5, highlighter: false, pressure: true };

describe("buildBooxInkConfig", () => {
    it("enables the firmware only for a writing pen on an idle or drawing surface", () => {
        const base = { paper, excluded: [], style, dpr: 2, covered: false };
        expect(buildBooxInkConfig({ ...base, active: true, mode: "idle" }).enabled).toBe(true);
        expect(buildBooxInkConfig({ ...base, active: true, mode: "draw" }).enabled).toBe(true);
        expect(buildBooxInkConfig({ ...base, active: true, mode: "pan" }).enabled).toBe(false);
        expect(buildBooxInkConfig({ ...base, active: true, mode: "erase" }).enabled).toBe(false);
        expect(buildBooxInkConfig({ ...base, active: false, mode: "idle" }).enabled).toBe(false);
        expect(buildBooxInkConfig({ ...base, active: true, mode: "idle", covered: true }).enabled).toBe(false);
    });

    it("rounds the paper outward, pads and rounds the controls, and drops empty ones", () => {
        const config = buildBooxInkConfig({
            active: true, covered: false, mode: "idle", paper, dpr: 1.5, style,
            excluded: [
                { x: 50, y: 60, width: 100, height: 40 },
                { x: 0, y: 0, width: 0, height: 20 }
            ]
        });
        expect(config.limit).toEqual({ x: 10, y: 20, width: 301, height: 401 });
        expect(config.exclude).toEqual([ { x: 42, y: 52, width: 116, height: 56 } ]);
        expect(config.dpr).toBe(1.5);
        expect(config.refreshMs).toBeGreaterThan(0);
    });

    it("describes the pen and the highlighter in opaque colors", () => {
        const base = { active: true, mode: "idle" as const, paper, excluded: [], dpr: 1, covered: false };
        const pen = buildBooxInkConfig({ ...base, style });
        expect(pen.style).toEqual({
            width: 4.5, color: "#336699", highlighter: false, pressure: true
        });
        const highlighter = buildBooxInkConfig({
            ...base,
            style: { color: "rgb(255, 200, 0)", width: 22.5, highlighter: true, pressure: false }
        });
        expect(highlighter.style).toEqual({
            width: 22.5, color: "#ffc800", highlighter: true, pressure: false
        });
    });
});

describe("toHexColor", () => {
    it("normalizes hex and rgb colors and rejects the rest", () => {
        expect(toHexColor("#ABC")).toBe("#aabbcc");
        expect(toHexColor(" #123456 ")).toBe("#123456");
        expect(toHexColor("rgb(1, 2, 3)")).toBe("#010203");
        expect(toHexColor("rgba(255 0 128 / 0.5)")).toBe("#ff0080");
        expect(toHexColor("currentColor")).toBeUndefined();
    });
});
