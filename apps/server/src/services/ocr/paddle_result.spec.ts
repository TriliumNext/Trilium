import { describe, expect, it } from "vitest";

import { normalizePaddlePages } from "./paddle_result.js";

describe("normalizePaddlePages", () => {
    it("joins lines and pages in returned order", () => {
        const result = normalizePaddlePages([
            { rec_texts: ["Hello", "world"], rec_scores: [0.99, 0.98] },
            { rec_texts: ["Second page"], rec_scores: [0.95] }
        ], 0);

        expect(result.text).toBe("Hello\nworld\n\nSecond page");
        expect(result.confidence).toBeCloseTo((0.99 + 0.98 + 0.95) / 3);
    });

    it("filters lines below the minimum confidence and drops empty lines", () => {
        const result = normalizePaddlePages([
            { rec_texts: ["kept", "  ", "dropped", "also kept"], rec_scores: [0.9, 0.99, 0.4, 0.8] }
        ], 0.75);

        expect(result.text).toBe("kept\nalso kept");
        expect(result.confidence).toBeCloseTo((0.9 + 0.8) / 2);
    });

    it("reports the mean of all scores when every line is filtered out", () => {
        const result = normalizePaddlePages([
            { rec_texts: ["weak", "weaker"], rec_scores: [0.4, 0.2] }
        ], 0.75);

        expect(result.text).toBe("");
        expect(result.confidence).toBeCloseTo(0.3);
    });

    it("keeps a line whose score is missing from a shorter scores array", () => {
        const result = normalizePaddlePages([
            { rec_texts: ["scored", "unscored"], rec_scores: [0.9] }
        ], 0.75);

        expect(result.text).toBe("scored\nunscored");
        expect(result.confidence).toBeCloseTo(0.9);
    });

    it("returns empty text and zero confidence for no pages or no lines", () => {
        expect(normalizePaddlePages([], 0.75)).toEqual({ text: "", confidence: 0 });
        expect(normalizePaddlePages([{ rec_texts: [], rec_scores: [] }], 0.75))
            .toEqual({ text: "", confidence: 0 });
        expect(normalizePaddlePages([{ rec_texts: ["", "  "], rec_scores: [0.9, 0.9] }], 0.75))
            .toEqual({ text: "", confidence: 0 });
    });

    it("skips a page whose lines are all filtered, leaving no blank page behind", () => {
        const result = normalizePaddlePages([
            { rec_texts: ["kept"], rec_scores: [0.9] },
            { rec_texts: ["dropped"], rec_scores: [0.1] },
            { rec_texts: ["kept again"], rec_scores: [0.8] }
        ], 0.75);

        expect(result.text).toBe("kept\n\nkept again");
    });
});
