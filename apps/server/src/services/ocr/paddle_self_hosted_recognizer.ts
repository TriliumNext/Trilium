import { t } from "i18next";

import { getOcrMinConfidence, normalizeProviderBaseUrl, readOcrPositiveInt } from "./ocr_config.js";
import { normalizePaddlePages, type PaddlePage } from "./paddle_result.js";
import { QueuedOcrRecognizer, type RecognitionResult } from "./recognizer.js";

interface SelfHostedResponse {
    errorCode?: number;
    errorMsg?: string;
    result?: {
        ocrResults?: Array<{ prunedResult?: PaddlePage }>;
    };
}

/**
 * PaddleOCR through a self-hosted PaddleX v3 server (`paddlex --serve --pipeline OCR`).
 * One synchronous `POST /ocr` per image; the server has no authentication, so a
 * non-localhost address belongs behind a reverse proxy.
 *
 * The request shape is PaddleX v3 Basic Serving. The v2 hubserving shape
 * (`/predict/ocr_system`, `{ images: [...] }`) is a different protocol and is not
 * supported. `visualize: false` is essential: otherwise the server returns every
 * recognized image as base64. `textRecScoreThresh` is deliberately not sent, so the
 * shared normalizer applies `ocrMinConfidence` exactly as it does for hosted results.
 */
export class PaddleSelfHostedRecognizer extends QueuedOcrRecognizer {
    private readonly baseUrl: string;
    private readonly timeoutMs: number;

    constructor(baseUrl: string, timeoutMs?: number) {
        super();
        this.baseUrl = normalizeProviderBaseUrl(baseUrl, "self-hosted PaddleX", false);
        this.timeoutMs = timeoutMs ?? readOcrPositiveInt("ocrPaddleTimeoutMs", 120_000);
    }

    async recognizeNow(image: Buffer): Promise<RecognitionResult> {
        const body = JSON.stringify({
            file: image.toString("base64"),
            fileType: 1,
            visualize: false
        });

        // One retry, for transport failures and 5xx only: a 4xx or an application
        // errorCode will fail identically, and retrying a slow-but-working server
        // doubles the wait the timeout was set to bound.
        let lastError: unknown;
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const { response, payload } = await this.postOcr(body);
                if (!response.ok) {
                    const error = new Error(t("ocr.paddle-self-hosted.http-failed", { status: response.status }));
                    if (response.status >= 500 && attempt === 0) {
                        lastError = error;
                        continue;
                    }
                    throw error;
                }
                if (payload.errorCode !== 0) {
                    throw new Error(t("ocr.paddle-self-hosted.error-code", {
                        message: payload.errorMsg ?? `errorCode ${payload.errorCode}`
                    }));
                }
                const pages = (payload.result?.ocrResults ?? [])
                    .map(entry => entry.prunedResult)
                    .filter((page): page is PaddlePage => !!page);
                return normalizePaddlePages(pages, getOcrMinConfidence());
            } catch (error) {
                if (attempt === 0 && isRetryableTransportError(error)) {
                    lastError = error;
                    continue;
                }
                throw error;
            }
        }
        throw lastError;
    }

    private async postOcr(body: string): Promise<{ response: Response; payload: SelfHostedResponse }> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
            const response = await fetch(`${this.baseUrl}/ocr`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body,
                signal: controller.signal
            });
            let payload: SelfHostedResponse;
            try {
                payload = await response.json() as SelfHostedResponse;
            } catch (error) {
                if (controller.signal.aborted || response.ok) {
                    throw error;
                }
                // A non-JSON error body still maps on its status alone.
                payload = {};
            }
            return { response, payload };
        } catch (error) {
            if (controller.signal.aborted) {
                throw new Error(t("ocr.paddle-self-hosted.timed-out", { timeoutMs: this.timeoutMs }));
            }
            throw error;
        } finally {
            clearTimeout(timer);
        }
    }
}

function isRetryableTransportError(error: unknown): boolean {
    // The abort path already throws a plain timeout error, which must not be retried:
    // the server had the full timeout and still did not answer. What remains is a
    // network failure (fetch rejects with TypeError) or a timeout error thrown by
    // postOcr, distinguished by its message.
    return error instanceof TypeError;
}
