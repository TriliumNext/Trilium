import { invertColorByMatrix, ThemeService } from "@univerjs/core";
import { ColorPicker } from "@univerjs/design";
import { FontColorDoubleIcon, PaintBucketDoubleIcon } from "@univerjs/icons";
import { ICanvasColorService } from "@univerjs/preset-sheets-core";
import { defaultTheme, type FUniver } from "@univerjs/presets";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../react/hooks/options", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../react/hooks/options")>()),
    useColorScheme: () => "dark"
}));

const { addDarkModeFilter, DARK_MODE_COLOR_MATRIX, DARK_MODE_FILTER_ID, default: useDarkMode } = await import("./dark_mode");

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

describe("useDarkMode", () => {
    afterEach(() => {
        act(() => render(null, document.body));
        document.body.replaceChildren();
        document.documentElement.classList.remove("spreadsheet-dark-cells");
    });

    it("keeps the cells light with `isAlwaysLight`, and gives them back to Univer without it", () => {
        const colorService = { getRenderColor: (color: string) => `dark:${color}` };
        const themeService = {
            isValidThemeColor: (color: string) => color.includes("."),
            getColorFromTheme: (color: string) => `theme:${color}`
        };
        const toggleDarkMode = vi.fn();
        const univerAPI = {
            toggleDarkMode,
            _injector: { get: (token: unknown) => token === ThemeService ? themeService
                : token === ICanvasColorService ? colorService : undefined }
        } as unknown as FUniver;

        function Sheet({ isAlwaysLight }: { isAlwaysLight: boolean }) {
            const apiRef = useRef<FUniver | undefined>(univerAPI);
            const containerRef = useRef<HTMLDivElement>(null);
            useDarkMode(apiRef, containerRef, isAlwaysLight);
            return <div ref={containerRef} />;
        }
        const root = document.createElement("div");
        document.body.append(root);

        act(() => render(<Sheet isAlwaysLight />, root));
        expect(colorService.getRenderColor("#FFE699")).toBe("#FFE699");
        expect(colorService.getRenderColor("gray.50")).toBe("dark:gray.50");
        expect(themeService.getColorFromTheme("gray.800")).toBe(defaultTheme.gray[0]);
        expect(themeService.getColorFromTheme("gray.900")).toBe("theme:gray.900");
        expect(document.documentElement.classList.contains("spreadsheet-dark-cells")).toBe(false);
        expect(toggleDarkMode).toHaveBeenLastCalledWith(true);

        act(() => render(<Sheet isAlwaysLight={false} />, root));
        expect(colorService.getRenderColor("#FFE699")).toBe("dark:#FFE699");
        expect(themeService.getColorFromTheme("gray.800")).toBe("theme:gray.800");
        expect(document.documentElement.classList.contains("spreadsheet-dark-cells")).toBe(true);
        expect(document.getElementById(DARK_MODE_FILTER_ID)).not.toBeNull();
        expect(toggleDarkMode).toHaveBeenLastCalledWith(true);
    });
});
