export interface RecognitionResult {
    /** Recognized text after per-line or per-word confidence filtering. */
    text: string;
    /** Overall confidence in the range [0, 1] of the kept text. */
    confidence: number;
}

/**
 * Turns one raster image into text. Implementations serialize their own calls
 * where the engine needs it, so callers can invoke `recognize()` freely.
 * `language` is a Tesseract code; only Tesseract reads it.
 */
export interface OcrRecognizer {
    recognize(image: Buffer, language?: string): Promise<RecognitionResult>;
}

/**
 * Serializes recognition calls behind one promise chain, one request at a
 * time, the same bound Tesseract gets from its shared worker. A failed job
 * rejects for its caller but does not break the chain.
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
