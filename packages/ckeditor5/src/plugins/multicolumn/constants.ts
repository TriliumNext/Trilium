import {
    MULTICOLUMN_COLUMN_CLASS, MULTICOLUMN_LAYOUT_CLASS
} from "@triliumnext/commons/src/lib/block_reference.js";

/** Model element names of the multicolumn layout. */
export const ELEMENTS = {
    layout: "multicolumnLayout",
    column: "multicolumnColumn"
} as const;

/** Model attribute with the column weights of a layout, such as `1-3`. */
export const RATIOS_ATTRIBUTE = "columnRatios";

export const LAYOUT_CLASS = MULTICOLUMN_LAYOUT_CLASS;
export const COLUMN_CLASS = MULTICOLUMN_COLUMN_CLASS;
/** Editing-view class of a layout that holds the focused column. */
export const FOCUSED_LAYOUT_CLASS = "trilium-multicolumn-layout--focused";
export const RATIOS_DATA_ATTRIBUTE = "data-trilium-column-ratios";

/** Custom property that marks the editing-view widget element of a layout. */
export const LAYOUT_WIDGET_PROPERTY = "multicolumnLayoutWidget";

/** Class of the handle between two columns of a layout, which changes their widths. */
export const RESIZE_HANDLE_CLASS = "trilium-multicolumn-resize-handle";

/**
 * The column weights that the layout dropdown offers. The first entry of each column count is its
 * default. A resized layout has weights of its own, in thousandths of the width: `370-630`.
 */
export const COLUMN_RATIOS: readonly string[] = ["1-1", "1-3", "3-1", "1-1-1", "1-2-1", "1-1-1-1"];

export const MIN_COLUMNS = 2;
export const MAX_COLUMNS = 4;

/** Returns the number of columns that `ratios` describes. */
export function getColumnCount(ratios: string): number {
    return ratios.split("-").length;
}

/** Returns the default weights for `count` columns, or the first entry for an unsupported count. */
export function getDefaultRatios(count: number): string {
    return COLUMN_RATIOS.find(ratios => getColumnCount(ratios) === count) ?? COLUMN_RATIOS[0];
}

/** The sum of the weights of a resized layout. */
const CUSTOM_TOTAL = 1000;

/** The smallest weight of a column in a resized layout. */
const MIN_CUSTOM_WEIGHT = 50;

/** Returns the weights in `ratios` as numbers. */
export function getWeights(ratios: string): number[] {
    return ratios.split("-").map(Number);
}

function isCustomRatios(ratios: string) {
    if (!/^\d{2,3}(-\d{2,3}){1,3}$/.test(ratios)) {
        return false;
    }
    const weights = getWeights(ratios);
    return weights.every(weight => weight >= MIN_CUSTOM_WEIGHT)
        && weights.reduce((sum, weight) => sum + weight, 0) === CUSTOM_TOTAL;
}

/** Whether `ratios` are weights that a layout can have, with `count` columns if that is given. */
export function isValidRatios(ratios: unknown, count?: number): ratios is string {
    return typeof ratios === "string"
        && (COLUMN_RATIOS.includes(ratios) || isCustomRatios(ratios))
        && (count === undefined || getColumnCount(ratios) === count);
}

/**
 * Returns the ratios of columns with the given relative `weights`: an entry of `COLUMN_RATIOS` that
 * has the same widths, or else the weights in thousandths of the width.
 */
export function toRatios(weights: number[]): string {
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const shares = weights.map(weight => weight / total * CUSTOM_TOTAL);
    const preset = COLUMN_RATIOS.find(ratios => {
        const presetWeights = getWeights(ratios);
        const presetTotal = presetWeights.reduce((sum, weight) => sum + weight, 0);
        return presetWeights.length === shares.length && presetWeights.every((weight, index) =>
            Math.abs(weight / presetTotal * CUSTOM_TOTAL - shares[index]) < 1);
    });
    if (preset) {
        return preset;
    }

    const rounded = shares.map(share => Math.max(Math.round(share), MIN_CUSTOM_WEIGHT));
    // The widest column takes up what the rounding adds or leaves over.
    const widest = rounded.indexOf(Math.max(...rounded));
    rounded[widest] += CUSTOM_TOTAL - rounded.reduce((sum, weight) => sum + weight, 0);
    return rounded.join("-");
}

/**
 * Returns the `grid-template-columns` of a resized layout, such as `370fr 630fr`, or `null` for an
 * entry of `COLUMN_RATIOS`, whose widths are in `multicolumn.css`.
 */
export function getCustomColumnTracks(ratios: string): string | null {
    return COLUMN_RATIOS.includes(ratios)
        ? null
        : getWeights(ratios).map(weight => `${weight}fr`).join(" ");
}
