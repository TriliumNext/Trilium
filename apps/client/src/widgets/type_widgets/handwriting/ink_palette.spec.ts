import { describe, expect, it } from "vitest";

import { DEFAULT_COLOR_PALETTE } from "../../react/ColorPicker";
import { parseInkPalette } from "./ink_palette";

describe("parseInkPalette", () => {
    it("reads the saved colors, and falls back to the colors of notes when there are none to use", () => {
        expect(parseInkPalette(JSON.stringify([ "#123456", "#ABCDEF" ]))).toEqual([ "#123456", "#abcdef" ]);
        // Values that are not colors, and repeats, are left out.
        expect(parseInkPalette(JSON.stringify([ "#123456", "red", 7, "#123456", "#abc" ]))).toEqual([ "#123456" ]);
        // Unset, damaged or holding nothing usable, the option gives the colors of notes.
        for (const raw of [ "", "{}", "not json", JSON.stringify([ "red" ]) ]) {
            expect(parseInkPalette(raw)).toEqual(DEFAULT_COLOR_PALETTE);
        }
        // A palette emptied on purpose stays empty.
        expect(parseInkPalette("[]")).toEqual([]);
    });
});
