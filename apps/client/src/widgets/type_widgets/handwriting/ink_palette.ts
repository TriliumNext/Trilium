import { useMemo } from "preact/hooks";

import { DEFAULT_COLOR_PALETTE } from "../../react/ColorPicker";
import { useTriliumOption } from "../../react/hooks/options";

/** The colors to pick from for the pen and the highlighter, from the `handwritingColors` option. */
export function useInkPalette() {
    const [ saved ] = useTriliumOption("handwritingColors");
    return useMemo(() => parseInkPalette(saved), [ saved ]);
}

/**
 * Reads the `handwritingColors` option: a JSON list of `#rrggbb` colors, in lower case and without
 * repeats. An empty list gives no colors. An unset or unreadable option, or a list without a single
 * usable color, gives the colors of notes, `DEFAULT_COLOR_PALETTE`.
 */
export function parseInkPalette(raw: string): string[] {
    let saved: unknown;
    try {
        saved = JSON.parse(raw);
    } catch {
        saved = undefined;
    }
    if (!Array.isArray(saved)) return DEFAULT_COLOR_PALETTE;
    if (!saved.length) return [];
    const colors = saved.filter((color): color is string =>
        typeof color === "string" && HEX_COLOR.test(color));
    const palette = [ ...new Set(colors.map((color) => color.toLowerCase())) ];
    return palette.length ? palette : DEFAULT_COLOR_PALETTE;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
