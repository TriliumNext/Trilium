import { getOcrMinConfidence, normalizeProviderBaseUrl, readOcrPositiveInt } from "./ocr_config.js";
import { normalizePaddlePages, type PaddlePage } from "./paddle_result.js";
import { QueuedOcrRecognizer, type RecognitionResult } from "./recognizer.js";

export const HOSTED_MODELS = ["PP-OCRv5", "PP-OCRv6"] as const;

interface HostedDependencies {
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_POLL_TIMEOUT_MS = 600_000;
const FIRST_POLL_DELAY_MS = 3_000;
const MAX_POLL_DELAY_MS = 15_000;
/** A single HTTP request never waits longer than this, however slow the service is. */
const REQUEST_TIMEOUT_MS = 120_000;

/**
 * PaddleOCR through the official hosted API (PaddleOCR Aistudio). Jobs are
 * asynchronous: submit the image, poll until done, then read the JSONL result.
 * One job per image, so a scanned PDF is one job per rasterized page.
 *
 * Implemented against the wire protocol directly, not `@paddleocr/api-sdk`: the
 * SDK's `submitFile()` takes a path on disk, and Trilium only ever holds a Buffer.
 * The token is sent only as a bearer header and never logged.
 */
export class PaddleHostedRecognizer extends QueuedOcrRecognizer {
    private readonly baseUrl: string;
    private readonly accessToken: string;
    private readonly model: string;
    private readonly pollTimeoutMs: number;
    private readonly fetchImpl: typeof fetch;
    private readonly sleep: (ms: number) => Promise<void>;

    constructor(baseUrl: string, accessToken: string, model: string, pollTimeoutMs?: number, dependencies: HostedDependencies = {}) {
        super();
        this.baseUrl = normalizeProviderBaseUrl(baseUrl, "hosted PaddleOCR", true);
        if (!accessToken) {
            throw new Error("The hosted PaddleOCR access token (ocrPaddleAccessToken) is not set.");
        }
        if (!HOSTED_MODELS.includes(model as typeof HOSTED_MODELS[number])) {
            throw new Error(`The hosted PaddleOCR model '${model}' is not supported; use one of ${HOSTED_MODELS.join(", ")}.`);
        }
        this.accessToken = accessToken;
        this.model = model;
        this.pollTimeoutMs = pollTimeoutMs ?? readOcrPositiveInt("ocrPaddleHostedPollTimeoutMs", DEFAULT_POLL_TIMEOUT_MS);
        this.fetchImpl = dependencies.fetchImpl ?? globalThis.fetch;
        this.sleep = dependencies.sleep ?? ((ms: number) => new Promise(resolve => setTimeout(resolve, ms)));
    }

    async recognizeNow(image: Buffer): Promise<RecognitionResult> {
        const jobId = await this.submitJob(image);
        const jsonUrl = await this.waitForJob(jobId);
        const pages = await this.fetchResultPages(jsonUrl);
        return normalizePaddlePages(pages, getOcrMinConfidence());
    }

    private async submitJob(image: Buffer): Promise<string> {
        const form = new FormData();
        form.append("model", this.model);
        form.append("optionalPayload", JSON.stringify({}));
        // The recognizer seam carries bytes only, so the file goes without a
        // claimed image type; the service sniffs the content.
        form.append("file", new Blob([Uint8Array.from(image)], { type: "application/octet-stream" }), "image");

        const payload = await this.fetchWithTimeout(`${this.baseUrl}/api/v2/ocr/jobs`, {
            method: "POST",
            headers: { Authorization: `Bearer ${this.accessToken}` },
            body: form
        }, REQUEST_TIMEOUT_MS, "Submitting a hosted PaddleOCR job", async response => {
            if (!response.ok) {
                throw httpError(response.status, "Submitting a hosted PaddleOCR job");
            }
            return await response.json() as { data?: { jobId?: string }; jobId?: string };
        });
        const jobId = payload.data?.jobId ?? payload.jobId;
        if (!jobId) {
            throw new Error("The hosted PaddleOCR service did not return a job id.");
        }
        return jobId;
    }

    private async waitForJob(jobId: string): Promise<string> {
        const deadline = Date.now() + this.pollTimeoutMs;
        let delayMs = FIRST_POLL_DELAY_MS;

        for (;;) {
            const remainingMs = deadline - Date.now();
            if (remainingMs <= 0) {
                throw new Error(`Hosted PaddleOCR job ${jobId} did not finish within ${this.pollTimeoutMs} ms.`);
            }
            const payload = await this.fetchWithTimeout(
                `${this.baseUrl}/api/v2/ocr/jobs/${encodeURIComponent(jobId)}`, {
                    headers: { Authorization: `Bearer ${this.accessToken}` }
                }, remainingMs, `Polling hosted PaddleOCR job ${jobId}`, async response => {
                    if (!response.ok) {
                        throw httpError(response.status, "Polling a hosted PaddleOCR job");
                    }
                    return await response.json() as Record<string, unknown>;
                });
            const data = (payload.data ?? payload) as Record<string, unknown>;
            const state = typeof data.state === "string" ? data.state : "";

            if (state === "done") {
                const jsonUrl = extractJsonUrl(data);
                if (!jsonUrl) {
                    throw new Error(`Hosted PaddleOCR job ${jobId} finished without a result URL.`);
                }
                return jsonUrl;
            }
            if (state === "failed") {
                const message = typeof data.errorMsg === "string" ? data.errorMsg
                    : typeof data.message === "string" ? data.message
                    : "unknown error";
                throw new Error(`Hosted PaddleOCR job ${jobId} failed: ${message}`);
            }

            // pending, running, or an unrecognized state: keep waiting until the deadline.
            // The next loop iteration re-checks the deadline before polling again.
            await this.sleep(Math.min(delayMs, Math.max(deadline - Date.now(), 0)));
            delayMs = Math.min(Math.round(delayMs * 1.5), MAX_POLL_DELAY_MS);
        }
    }

    private async fetchResultPages(jsonUrl: string): Promise<PaddlePage[]> {
        // The result URL is a public download link; no authorization header.
        const text = await this.fetchWithTimeout(jsonUrl, {}, REQUEST_TIMEOUT_MS, "Downloading the hosted PaddleOCR result", async response => {
            if (!response.ok) {
                throw new Error(`Downloading the hosted PaddleOCR result failed with HTTP ${response.status}.`);
            }
            return await response.text();
        });
        const pages: PaddlePage[] = [];

        for (const line of text.split("\n")) {
            if (!line.trim()) {
                continue;
            }
            let parsed: Record<string, unknown>;
            try {
                parsed = JSON.parse(line) as Record<string, unknown>;
            } catch {
                throw new Error("The hosted PaddleOCR result contained a line that is not valid JSON.");
            }
            const result = (parsed.result ?? parsed) as Record<string, unknown>;
            const entries = (result.ocrResults ?? []) as Array<{ prunedResult?: PaddlePage }>;
            for (const entry of entries) {
                if (entry.prunedResult) {
                    pages.push(entry.prunedResult);
                }
            }
        }
        return pages;
    }

    /**
     * fetch() has no default timeout, so a stalled connection would outlive the job
     * deadline entirely. Abort at `timeoutMs` and report it as a timeout, not a
     * network error the caller might retry.
     */
    private async fetchWithTimeout<T>(url: string, init: RequestInit, timeoutMs: number, action: string,
            consume: (response: Response) => Promise<T>): Promise<T> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const response = await this.fetchImpl(url, { ...init, signal: controller.signal });
            return await consume(response);
        } catch (error) {
            if (controller.signal.aborted) {
                throw new Error(`${action} timed out after ${timeoutMs} ms.`);
            }
            throw error;
        } finally {
            clearTimeout(timer);
        }
    }
}

function extractJsonUrl(data: Record<string, unknown>): string | undefined {
    const resultUrl = data.resultUrl as Record<string, unknown> | undefined;
    if (resultUrl && typeof resultUrl.jsonUrl === "string") {
        return resultUrl.jsonUrl;
    }
    if (typeof data.jsonUrl === "string") {
        return data.jsonUrl;
    }
    return undefined;
}

function httpError(status: number, action: string): Error {
    if (status === 401 || status === 403) {
        return new Error(`${action} was rejected: the hosted PaddleOCR access token is invalid or unauthorized (HTTP ${status}).`);
    }
    if (status === 429) {
        return new Error(`${action} was rate-limited (HTTP 429); try again later.`);
    }
    return new Error(`${action} failed with HTTP ${status}.`);
}
