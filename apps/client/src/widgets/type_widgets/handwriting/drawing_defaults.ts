import options from "../../../services/options";
import { INK_LAYOUTS, type InkLayout, PAPER_STYLES, type PaperStyle } from "./ink_document";

/** A handwriting drawing of a text note. */
export interface Drawing {
    /** The content, in the format of a handwriting note. */
    content: string;
    /** Whether its paper is light in any theme. */
    lightPaper: boolean;
}

/** The paper that `value`, the saved option, names, or the grid of a new install. */
export function parseDrawingPaper(value: string | null | undefined): PaperStyle {
    return PAPER_STYLES.find((paper) => paper === value) ?? "grid";
}

/** The layout that `value`, the saved option, names, or the canvas without bounds of a new install. */
export function parseDrawingLayout(value: string | null | undefined): InkLayout {
    return INK_LAYOUTS.find((layout) => layout === value) ?? "infinite";
}

/** An empty drawing with the defaults chosen in the settings of the `/handwriting` command. */
export function createDefaultDrawing(): Drawing {
    return {
        content: JSON.stringify({
            version: 2,
            paper: parseDrawingPaper(options.get("handwritingDrawingPaper")),
            layout: parseDrawingLayout(options.get("handwritingDrawingLayout")),
            objects: []
        }),
        lightPaper: options.is("handwritingDrawingAlwaysLight")
    };
}
