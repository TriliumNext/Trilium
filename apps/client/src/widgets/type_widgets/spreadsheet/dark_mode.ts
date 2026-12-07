import { type Injector, ThemeService } from "@univerjs/core";
import { ICanvasColorService } from "@univerjs/preset-sheets-core";
import { defaultTheme, type FUniver } from "@univerjs/presets";
import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

import { useColorScheme } from "../../react/hooks/options";

export const DARK_MODE_FILTER_ID = "spreadsheet-dark-mode-colors";

/**
 * The matrix of `invertColorByMatrix()` from `@univerjs/core`, which Univer applies to every color
 * it paints on the canvas in dark mode, as the rows of an SVG `feColorMatrix`.
 */
export const DARK_MODE_COLOR_MATRIX = [
    [ 0.333, -0.667, -0.667, 0, 1 ],
    [ -0.667, 0.333, -0.667, 0, 1 ],
    [ -0.667, -0.667, 0.333, 0, 1 ],
    [ 0, 0, 0, 1, 0 ]
];

/**
 * Switches Univer to the dark mode of the app, keeping the cells light with `isAlwaysLight`. When
 * the cells darken, `Spreadsheet.css` passes the color swatches of Univer's pickers and toolbar
 * through the filter of `addDarkModeFilter()`, so they show a color as the cells show it. The
 * toolbar's swatches follow the `always-light` class of their spreadsheet. The pickers open under
 * `body`, so for them the `spreadsheet-dark-cells` class on the root follows the spreadsheet that
 * last received the focus.
 */
export default function useDarkMode(
    apiRef: RefObject<FUniver | undefined>,
    containerRef: RefObject<HTMLElement | null>,
    isAlwaysLight: boolean
) {
    const colorScheme = useColorScheme();

    useEffect(() => {
        const univerAPI = apiRef.current;
        const container = containerRef.current;
        if (!univerAPI || !container) return;

        const isDark = colorScheme === "dark";
        const darkCells = isDark && !isAlwaysLight;
        setCellsLight(univerAPI, isDark && isAlwaysLight);
        if (darkCells) addDarkModeFilter(document);
        const markSwatches = () => {
            document.documentElement.classList.toggle("spreadsheet-dark-cells", darkCells);
        };
        markSwatches();
        univerAPI.toggleDarkMode(isDark);

        container.addEventListener("focusin", markSwatches);
        return () => container.removeEventListener("focusin", markSwatches);
    }, [ colorScheme, isAlwaysLight, apiRef, containerRef ]);
}

/**
 * Makes Univer's `CanvasColorService` paint the colors of the cells as stored while `light` is on.
 * The canvas draws its chrome (headers, selection, handles) with theme tokens such as `gray.50`,
 * which still go through Univer's dark mode, and the cells with literal colors, which no longer do.
 * `createUniver()` cannot override the service, which the render engine registers itself, so its
 * method is wrapped on the instance, once, and the wrapper reads `light` on each call.
 *
 * The cell editor of an unfilled cell asks `ThemeService` for `gray.800` in dark mode, the only
 * reader of that token in Univer's code, so that token resolves to the light cell surface.
 */
function setCellsLight(univerAPI: FUniver, light: boolean) {
    const existing = lightCells.get(univerAPI);
    if (existing) {
        existing.light = light;
        return;
    }
    if (!light) return;

    const state = { light };
    lightCells.set(univerAPI, state);

    const injector = (univerAPI as unknown as { _injector: Injector })._injector;
    const themeService = injector.get(ThemeService);

    const colorService = injector.get(ICanvasColorService);
    const getRenderColor = colorService.getRenderColor.bind(colorService);
    colorService.getRenderColor = (color) => state.light && !themeService.isValidThemeColor(color)
        ? color
        : getRenderColor(color);

    const getColorFromTheme = themeService.getColorFromTheme.bind(themeService);
    themeService.getColorFromTheme = ((color: string) =>
        state.light && color === CELL_EDITOR_DARK_SURFACE
            ? defaultTheme.gray[0]
            : getColorFromTheme(color)) as typeof themeService.getColorFromTheme;
}

const lightCells = new WeakMap<FUniver, { light: boolean }>();
const CELL_EDITOR_DARK_SURFACE = "gray.800";

/**
 * Adds the SVG filter that applies `DARK_MODE_COLOR_MATRIX` to `doc.body`, once. Univer's pickers
 * open in portals under `body`, so the filter lives there too, outside any note that can be hidden.
 */
export function addDarkModeFilter(doc: Document) {
    if (doc.getElementById(DARK_MODE_FILTER_ID)) return;

    const svg = doc.createElementNS(SVG_NS, "svg");
    svg.classList.add("spreadsheet-dark-mode-filter");
    svg.setAttribute("aria-hidden", "true");

    const filter = doc.createElementNS(SVG_NS, "filter");
    filter.id = DARK_MODE_FILTER_ID;
    filter.setAttribute("color-interpolation-filters", "sRGB");

    const matrix = doc.createElementNS(SVG_NS, "feColorMatrix");
    matrix.setAttribute("type", "matrix");
    matrix.setAttribute("values", DARK_MODE_COLOR_MATRIX.flat().join(" "));

    filter.append(matrix);
    svg.append(filter);
    doc.body.append(svg);
}

const SVG_NS = "http://www.w3.org/2000/svg";
