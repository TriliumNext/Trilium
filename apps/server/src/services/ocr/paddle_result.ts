import type { RecognitionResult } from "./recognizer.js";

/** One recognized page as PaddleOCR returns it: lines in reading order, with a score per line. */
export interface PaddlePage {
    rec_texts: string[];
    rec_scores: number[];
}

/**
 * Turns PaddleOCR pages into the shared result shape.
 *
 * Lines join with `\n` and pages with `\n\n`, in the order the provider returned them;
 * the provider already orders by reading position, so boxes are never consulted. The
 * `ocrMinConfidence` threshold applies per line, mirroring how Tesseract filters per word.
 * A line with no score (a `rec_scores` array shorter than `rec_texts`) is kept: a missing
 * score is not evidence against the line. Empty lines are dropped.
 *
 * When every line is filtered out the text is empty, but the confidence is the mean of
 * *all* scores, not zero. The client shows its low-confidence notice for an empty result
 * only when the confidence is above zero, and zero would hide that the provider read
 * something and the threshold rejected it.
 */
export function normalizePaddlePages(pages: PaddlePage[], minConfidence: number): RecognitionResult {
    const keptPages: string[] = [];
    const keptScores: number[] = [];
    const allScores: number[] = [];

    for (const page of pages) {
        const texts = page.rec_texts ?? [];
        const scores = page.rec_scores ?? [];
        const keptLines: string[] = [];

        for (const [index, rawText] of texts.entries()) {
            const text = rawText.trim();
            if (!text) {
                continue;
            }
            const score = scores[index];
            if (typeof score === "number" && Number.isFinite(score)) {
                allScores.push(score);
            }
            if (typeof score === "number" && Number.isFinite(score) && score < minConfidence) {
                continue;
            }
            keptLines.push(text);
            if (typeof score === "number" && Number.isFinite(score)) {
                keptScores.push(score);
            }
        }

        if (keptLines.length > 0) {
            keptPages.push(keptLines.join("\n"));
        }
    }

    if (keptPages.length === 0) {
        return {
            text: "",
            confidence: allScores.length > 0
                ? allScores.reduce((sum, score) => sum + score, 0) / allScores.length
                : 0
        };
    }

    return {
        text: keptPages.join("\n\n"),
        confidence: keptScores.length > 0
            ? keptScores.reduce((sum, score) => sum + score, 0) / keptScores.length
            : 0
    };
}
