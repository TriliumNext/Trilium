import { describe, expect, it } from "vitest";

import { getLabelFontSize, getNodeColors, isIconDrawn, isLabelDrawn, isNoteSquare, truncateLabel } from "./nodes";
import type { CssData } from "./rendering";

describe("getNodeColors", () => {
    it("draws a note as the badge it wears elsewhere, unless it asks for a colour of its own", () => {
        expect(getNodeColors({ color: null }, cssData)).toEqual({ fill: "#eeeeee", icon: "#333333" });

        // Its own colour is the reader's doing and stands; the icon is then cut out of it in what the
        // map is laid on, there being no badge pairing to draw on.
        expect(getNodeColors({ color: "#ff0000" }, cssData)).toEqual({ fill: "#ff0000", icon: "#ffffff" });

        // A note is free to ask for a colour CSS knows by name rather than by number.
        expect(getNodeColors({ color: "rebeccapurple" }, cssData).fill).toBe("rebeccapurple");
    });

    it("draws the map root in the accent colour, unless it asks for a colour of its own", () => {
        expect(getNodeColors({ color: null }, cssData, true)).toEqual({ fill: "#0076af", icon: "#ffffff" });
        expect(getNodeColors({ color: "#ff0000" }, cssData, true)).toEqual({ fill: "#ff0000", icon: "#ffffff" });
    });
});

describe("isNoteSquare", () => {
    it("takes the zooms below 0.8", () => {
        expect(isNoteSquare(0.1)).toBe(true);
        expect(isNoteSquare(0.79)).toBe(true);
        expect(isNoteSquare(0.8)).toBe(false);
    });
});

describe("isLabelDrawn", () => {
    it("asks more of a small note than a large one before its name is worth the clutter", () => {
        // Zoomed well in, every note is named.
        expect(isLabelDrawn(1, 3)).toBe(true);

        expect(isLabelDrawn(6, 1.5)).toBe(false);
        expect(isLabelDrawn(7, 1.5)).toBe(true);

        expect(isLabelDrawn(10, 0.5)).toBe(false);
        expect(isLabelDrawn(11, 0.5)).toBe(true);

        // Zoomed far enough out, nothing is named however large.
        expect(isLabelDrawn(100, 0.2)).toBe(false);
    });
});

describe("isIconDrawn", () => {
    it("waits until the dot is drawn large enough on screen to hold a glyph", () => {
        // The dot is drawn a little inside the size the graph holds the note at, and that is what has
        // to come out at 7px on screen.
        expect(isIconDrawn(8.75, 1)).toBe(true);
        expect(isIconDrawn(8.74, 1)).toBe(false);

        // What a note too small at one zoom is drawn with at another.
        expect(isIconDrawn(5, 1)).toBe(false);
        expect(isIconDrawn(5, 2)).toBe(true);
    });
});

describe("getLabelFontSize", () => {
    const onScreen = (screenPx: number, zoomLevel: number) => getLabelFontSize(screenPx, zoomLevel) * zoomLevel;

    it("carries a label part of the way with the zoom, rather than all of it or none", () => {
        // The canvas is scaled by the zoom, so the size asked for is divided back out of it.
        expect(getLabelFontSize(11, 1)).toBe(11);
        expect(getLabelFontSize(11, 4)).toBeCloseTo(11 * 4 ** 0.25 / 4);

        // Across the whole range of zooms the map allows, 11px comes out between 8 and 18 — the
        // titles come closer as the map is zoomed into without taking it over.
        expect(onScreen(11, 0.1)).toBeGreaterThan(5);
        expect(onScreen(11, 1)).toBe(11);
        expect(onScreen(11, 7)).toBeCloseTo(17.9, 1);
    });
});

describe("truncateLabel", () => {
    /** A font of even, 5-unit-wide characters, so that a width is a count of them. */
    const measureWidth = (text: string) => text.length * 5;

    it("cuts a title to the width allowed, the ellipsis included in what has to fit", () => {
        // 12 ems of a 10px font is 120 units, which is 24 of these characters.
        expect(truncateLabel("x".repeat(24), 10, measureWidth)).toBe("x".repeat(24));

        const cut = truncateLabel("x".repeat(40), 10, measureWidth);
        expect(cut).toBe(`${"x".repeat(23)}…`);
        expect(measureWidth(cut)).toBeLessThanOrEqual(120);

        // A font wide enough that nothing fits still leaves a character to hang the ellipsis on,
        // rather than cutting the title away to nothing.
        expect(truncateLabel("abc", 10, () => 1000)).toBe("a…");
    });
});

const cssData: CssData = {
    fontFamily: "sans-serif",
    textColor: "#000000",
    mutedTextColor: "#888888",
    backgroundColor: "#ffffff",
    anchorColor: "#eeeeee",
    anchorIconColor: "#333333",
    accentColor: "#0076af"
};
