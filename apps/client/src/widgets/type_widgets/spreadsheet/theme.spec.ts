import { ColorKit, invertColorByMatrix } from "@univerjs/core";
import { describe, expect, it } from "vitest";

import { buildDarkTheme } from "./theme";

describe("buildDarkTheme", () => {
    const theme = buildDarkTheme({
        background: "#242424",
        text: "#cccccc",
        border: "#454545",
        accent: "#95c3d9"
    });

    it("paints the chrome and the inverted canvas in Trilium's neutral grays", () => {
        expect(theme.gray[800]).toBe("#242424");
        expect(theme.gray[600]).toBe("#454545");
        expect(theme.gray[200]).toBe("#cccccc");

        for (const color of Object.values(theme.gray)) {
            const { r, g, b } = new ColorKit(color).toRgb();
            expect(r === g && g === b).toBe(true);
        }

        // Column and row headers are `gray.50`, which the canvas inverts in dark mode.
        expect(distance(canvasColor(theme.gray[50]), "#242424")).toBeLessThan(12);
    });

    it("keeps the selection color of the canvas in the hue of Trilium's links", () => {
        const selection = theme.primary[600];
        expect(distance(canvasColor(selection), selection)).toBeLessThan(24);
        expect(new ColorKit(selection).toHsl().h).toBeCloseTo(new ColorKit("#95c3d9").toHsl().h, 0);
        expect(theme.primary[400]).toBe("#95c3d9");
    });
});

function canvasColor(color: string) {
    const { r, g, b } = new ColorKit(color).toRgb();
    const [ ir, ig, ib ] = invertColorByMatrix([ r, g, b ]);
    return new ColorKit({ r: ir, g: ig, b: ib }).toHexString();
}

function distance(a: string, b: string) {
    const ca = new ColorKit(a).toRgb();
    const cb = new ColorKit(b).toRgb();
    return Math.max(Math.abs(ca.r - cb.r), Math.abs(ca.g - cb.g), Math.abs(ca.b - cb.b));
}
