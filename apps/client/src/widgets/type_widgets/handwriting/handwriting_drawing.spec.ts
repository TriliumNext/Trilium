import { getHandwritingDrawingId } from "@triliumnext/commons/src/lib/notes.js";
import { describe, expect, it } from "vitest";

import options from "../../../services/options";
import { createDefaultDrawing } from "./drawing_defaults";
import { embedDrawing, extractDrawing } from "./handwriting_drawing";
import { parseInkDocument } from "./ink_document";

describe("a handwriting drawing", () => {
    it("starts empty with the defaults of the settings, or else as a canvas without bounds on grid paper", () => {
        const { content, lightPaper } = createDefaultDrawing();
        expect(lightPaper).toBe(false);
        expect(parseInkDocument(content))
            .toMatchObject({ layout: "infinite", paper: "grid", strokes: [], images: [], texts: [] });

        options.load({
            handwritingDrawingPaper: "dots", handwritingDrawingLayout: "pages", handwritingDrawingAlwaysLight: "true"
        } as never);
        const chosen = createDefaultDrawing();
        expect(chosen.lightPaper).toBe(true);
        expect(parseInkDocument(chosen.content)).toMatchObject({ layout: "pages", paper: "dots" });
    });

    it("travels inside its SVG, with the addresses of its images as the server reads them", () => {
        const content = JSON.stringify({ objects: [
            { o: "text", html: "<p>a &amp; b</p>" },
            { o: "image", url: "api/attachments/img1/image/a.png" }
        ] });
        const svg = embedDrawing(
            "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"4\" height=\"4\"><rect/></svg>",
            { content, lightPaper: true });

        expect(extractDrawing(svg)).toEqual({ content, lightPaper: true, isOutdated: false });
        // An image from before images followed the theme says nothing about its paper.
        expect(extractDrawing(svg.replace(/ data-paper="\w+"/, ""))).toEqual({ content, lightPaper: false, isOutdated: true });
        expect(svg).toContain("api/attachments/img1/image/a.png");
        expect(extractDrawing("<svg xmlns=\"http://www.w3.org/2000/svg\"/>")).toBeUndefined();
    });

    it("is told from other images by its address", () => {
        expect(getHandwritingDrawingId("api/attachments/a1/image/handwriting-drawing.svg")).toBe("a1");
        expect(getHandwritingDrawingId("https://x.org/api/attachments/a1/image/handwriting-drawing.svg?v=2")).toBe("a1");
        expect(getHandwritingDrawingId("api/attachments/a1/image/photo.svg")).toBeUndefined();
        expect(getHandwritingDrawingId(null)).toBeUndefined();
    });
});
