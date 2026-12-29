export interface RecognitionResult {
    /** Recognized text after per-line or per-word confidence filtering. */
    text: string;
    /** Overall confidence in the range [0, 1] of the kept text. */
    confidence: number;
}

/**
 * Turns one raster image into text. Implementations serialize their own calls where the
 * underlying engine needs it (a shared Tesseract worker, a hosted job quota), so callers
 * can invoke `recognize()` freely, one image or one PDF page at a time.
 *
 * `language` is a Tesseract code and only Tesseract reads it. PaddleOCR models are
 * multilingual, so Paddle recognizers ignore it and callers pass nothing for them.
 */
export interface OcrRecognizer {
    recognize(image: Buffer, language?: string): Promise<RecognitionResult>;
}

/**
 * Serializes recognition calls behind one promise chain, so a self-hosted server or a
 * hosted job quota sees one request at a time, the same bound Tesseract gets from its
 * shared worker. The chain survives a failed job: the caller still sees the rejection,
 * the next job still runs.
 */
export abstract class QueuedOcrRecognizer implements OcrRecognizer {
    private queue: Promise<unknown> = Promise.resolve();

    abstract recognizeNow(image: Buffer, language?: string): Promise<RecognitionResult>;

    recognize(image: Buffer, language?: string): Promise<RecognitionResult> {
        const result = this.queue.then(() => this.recognizeNow(image, language));
        this.queue = result.catch(() => {});
        return result;
    }
}
