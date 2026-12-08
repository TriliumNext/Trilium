import { describe, expect, it } from "vitest";

import { buildBooxInkConfig, toHexColor } from "./boox_ink";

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
