import { invertColorByMatrix } from "@univerjs/core";
import { ColorPicker } from "@univerjs/design";
import { FontColorDoubleIcon, PaintBucketDoubleIcon } from "@univerjs/icons";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";

import { addDarkModeFilter, DARK_MODE_COLOR_MATRIX, DARK_MODE_FILTER_ID } from "./dark_mode";

describe("dark mode color filter", () => {
    afterEach(() => {
        act(() => render(null, document.body));
        document.body.replaceChildren();
    });

    it("darkens a color the way Univer darkens a cell", () => {
        let seed = 0x2f6e2b1;
        const next = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 256;
        const colors: [number, number, number][] = [
            [255, 255, 255], [0, 0, 0], [127, 127, 127], [249, 168, 212], [255, 230, 153], [5, 99, 193]
        ];
        for (let i = 0; i < 300; i++) colors.push([next(), next(), next()]);

        for (const color of colors) {
            expect(applyColorMatrix(color)).toEqual(invertColorByMatrix(color));
        }
    });

    it("adds one filter to the document, in sRGB and out of the layout", () => {
        addDarkModeFilter(document);
        addDarkModeFilter(document);

        const filters = document.querySelectorAll(`filter#${DARK_MODE_FILTER_ID}`);
        expect(filters).toHaveLength(1);
        const filter = filters[0];
        expect(filter.getAttribute("color-interpolation-filters")).toBe("sRGB");
        expect(filter.querySelector("feColorMatrix")?.getAttribute("values"))
            .toBe(DARK_MODE_COLOR_MATRIX.flat().join(" "));
        expect(filter.closest("svg")?.classList.contains("spreadsheet-dark-mode-filter")).toBe(true);
    });

    it("finds the swatches Univer draws in its markup", () => {
        const container = document.createElement("div");
        document.body.append(container);
        act(() => render(<>
            <ColorPicker value="#F9A8D4" onChange={() => {}} />
            <PaintBucketDoubleIcon extend={{ colorChannel1: "#F9A8D4" }} />
            <FontColorDoubleIcon extend={{ colorChannel1: "var(--univer-primary-600)" }} />
        </>, container));

        // The selectors of `Spreadsheet.css`, which apply the filter in dark mode.
        const presets = container.querySelectorAll("button[aria-pressed] > span[style*='background-color']");
        const pickerSwatches = container.querySelectorAll("[data-u-comp='color-picker'] span[style*='background-color']");
        const iconBars = container.querySelectorAll(
            ":is(.univerjs-icon-paint-bucket-double-icon, .univerjs-icon-font-color-double-icon) rect:not([fill^='var']):not([fill='colorChannel1'])"
        );

        expect(presets.length).toBeGreaterThanOrEqual(45);
        expect(pickerSwatches.length).toBe(presets.length + 1);
        expect([...iconBars].map((rect) => rect.getAttribute("fill"))).toEqual(["#F9A8D4"]);
    });
});

/** What an SVG `feColorMatrix` in sRGB does to an opaque color. */
function applyColorMatrix(color: [number, number, number]) {
    const normalized = [...color.map((channel) => channel / 255), 1, 1];
    return DARK_MODE_COLOR_MATRIX.slice(0, 3).map((row) => {
        const value = row.reduce((sum, coefficient, index) => sum + coefficient * normalized[index], 0);
        return Math.round(Math.min(1, Math.max(0, value)) * 255);
    });
}
