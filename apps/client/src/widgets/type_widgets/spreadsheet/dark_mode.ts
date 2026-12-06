import type { FUniver } from "@univerjs/presets";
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
 * Switches Univer to the dark mode of the app. In dark mode, `Spreadsheet.css` passes the color
 * swatches of Univer's pickers and toolbar through the filter of `addDarkModeFilter()`, so they
 * show a color as the cells show it.
 */
export default function useDarkMode(apiRef: RefObject<FUniver | undefined>) {
    const colorScheme = useColorScheme();

    useEffect(() => {
        const univerAPI = apiRef.current;
        if (!univerAPI) return;

        const isDark = colorScheme === "dark";
        if (isDark) addDarkModeFilter(document);
        univerAPI.toggleDarkMode(isDark);
    }, [ colorScheme, apiRef ]);
}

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
