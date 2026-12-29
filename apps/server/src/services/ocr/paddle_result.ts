import type { RecognitionResult } from "./recognizer.js";

/** One recognized page as PaddleOCR returns it: lines in reading order, with a score per line. */
export interface PaddlePage {
    rec_texts: string[];
    rec_scores: number[];
}

/**
 * Turns PaddleOCR pages into the shared result shape, filtering lines below
 * `minConfidence` and joining lines with `\n` and pages with `\n\n`.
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
