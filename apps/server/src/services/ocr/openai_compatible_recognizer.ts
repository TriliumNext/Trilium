import { normalizeOpenAiCompatibleBaseUrl, readOcrPositiveInt } from "./ocr_config.js";
import { QueuedOcrRecognizer, type RecognitionResult } from "./recognizer.js";

interface OpenAiCompatibleDependencies {
    fetchImpl?: typeof fetch;
}

const OCR_PROMPT = "Transcribe all text in this image exactly as written, preserving line breaks and reading order. Output only the transcription, with no commentary and no markdown fences.";
const MAX_TOKENS = 8192;

/**
 * OCR through any OpenAI-compatible chat API (SiliconFlow, OpenRouter, a local
 * vLLM server, …): a vision-language model transcribes the image from a base64
 * data URL. This is transcription by a general VLM, not a dedicated OCR engine;
 * it can hallucinate on handwriting or dense pages, and it reports no
 * confidence. A non-empty result is therefore trusted as-is (confidence 1) and
 * an empty one reports 0, which also means `ocrMinConfidence` does not apply.
 *
 * The only vendor-specific values are the base URL, token and model the user
 * brings; the request is the standard `POST /chat/completions` shape. The token
 * is sent only as a bearer header and never logged. One retry, for transport
 * failures and 5xx only, mirroring the self-hosted PaddleX adapter.
 */
export class OpenAiCompatibleRecognizer extends QueuedOcrRecognizer {
    private readonly baseUrl: string;
    private readonly accessToken: string;
    private readonly model: string;
    private readonly timeoutMs: number;
    private readonly fetchImpl: typeof fetch;

    constructor(baseUrl: string, accessToken: string, model: string, timeoutMs?: number, dependencies: OpenAiCompatibleDependencies = {}) {
        super();
        this.baseUrl = normalizeOpenAiCompatibleBaseUrl(baseUrl);
        if (!accessToken) {
            throw new Error("The OpenAI-compatible access token (ocrOpenAiCompatibleAccessToken) is not set.");
        }
        if (!model) {
            throw new Error("The OpenAI-compatible model (ocrOpenAiCompatibleModel) is not set.");
        }
        this.accessToken = accessToken;
        this.model = model;
        this.timeoutMs = timeoutMs ?? readOcrPositiveInt("ocrOpenAiCompatibleTimeoutMs", 120_000);
        this.fetchImpl = dependencies.fetchImpl ?? globalThis.fetch;
    }

    async recognizeNow(image: Buffer): Promise<RecognitionResult> {
        const body = JSON.stringify({
            model: this.model,
            stream: false,
            temperature: 0,
            max_tokens: MAX_TOKENS,
            messages: [{
                role: "user",
                content: [
                    { type: "text", text: OCR_PROMPT },
                    { type: "image_url", image_url: { url: toDataUrl(image) } }
                ]
            }]
        });

        let lastError: unknown;
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const { response, payload } = await this.postChat(body);
                if (!response.ok) {
                    const error = httpError(response.status, payload, "OpenAI-compatible OCR");
                    if (response.status >= 500 && attempt === 0) {
                        lastError = error;
                        continue;
                    }
                    throw error;
                }
                const typedPayload = payload as { choices?: Array<{ message?: { content?: unknown }; finish_reason?: string }> };
                const choice = typedPayload.choices?.[0];
                if (!choice) {
                    throw new Error("The OpenAI-compatible service returned no completion choice.");
                }
                if (choice.finish_reason === "length") {
                    throw new Error(`The OpenAI-compatible transcription was truncated at the ${MAX_TOKENS}-token limit.`);
                }
                const text = stripCodeFences(extractContent(choice.message?.content)).trim();
                return { text, confidence: text ? 1 : 0 };
            } catch (error) {
                if (attempt === 0 && error instanceof TypeError) {
                    lastError = error;
                    continue;
                }
                throw error;
            }
        }
        throw lastError;
    }

    private async postChat(body: string): Promise<{ response: Response; payload: unknown }> {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
            const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${this.accessToken}`,
                    "Content-Type": "application/json"
                },
                body,
                signal: controller.signal
            });
            let payload: unknown;
            try {
                payload = await response.json();
            } catch (error) {
                if (controller.signal.aborted || response.ok) {
                    throw error;
                }
                // A non-JSON error body still maps on its status alone.
            }
            return { response, payload };
        } catch (error) {
            if (controller.signal.aborted) {
                throw new Error(`OpenAI-compatible OCR timed out after ${this.timeoutMs} ms.`);
            }
            throw error;
        } finally {
            clearTimeout(timer);
        }
    }
}

/** The MIME type from the image magic bytes, so the data URL never claims the wrong format. */
function toDataUrl(image: Buffer): string {
    let mime = "image/png";
    if (image.length >= 3 && image[0] === 0xff && image[1] === 0xd8 && image[2] === 0xff) {
        mime = "image/jpeg";
    } else if (image.length >= 6 && (image.toString("ascii", 0, 6) === "GIF89a" || image.toString("ascii", 0, 6) === "GIF87a")) {
        mime = "image/gif";
    } else if (image.length >= 2 && image.toString("ascii", 0, 2) === "BM") {
        mime = "image/bmp";
    } else if (image.length >= 12 && image.toString("ascii", 0, 4) === "RIFF" && image.toString("ascii", 8, 12) === "WEBP") {
        mime = "image/webp";
    }
    return `data:${mime};base64,${image.toString("base64")}`;
}

function extractContent(content: unknown): string {
    if (typeof content === "string") {
        return content;
    }
    if (Array.isArray(content)) {
        return content
            .map(part => typeof part === "object" && part !== null && typeof (part as { text?: unknown }).text === "string"
                ? (part as { text: string }).text : "")
            .join("");
    }
    return "";
}

/** Some models wrap the transcription in a fence despite the prompt; unwrap only a whole-text fence. */
function stripCodeFences(text: string): string {
    const lines = text.trim().split("\n");
    if (lines.length >= 2 && lines[0].startsWith("```") && lines[lines.length - 1].trim() === "```") {
        return lines.slice(1, -1).join("\n");
    }
    return text;
}

function httpError(status: number, payload: unknown, action: string): Error {
    let detail = "";
    if (payload && typeof payload === "object") {
        const record = payload as { message?: unknown; error?: { message?: unknown } };
        const message = typeof record.message === "string" ? record.message : record.error?.message;
        if (typeof message === "string" && message) {
            detail = `: ${message}`;
        }
    }
    if (status === 401 || status === 403) {
        return new Error(`${action} was rejected: the access token is invalid or unauthorized (HTTP ${status})${detail}.`);
    }
    if (status === 429) {
        return new Error(`${action} was rate-limited (HTTP 429)${detail}.`);
    }
    if (status === 402) {
        return new Error(`${action} was refused: the provider account balance is insufficient (HTTP 402)${detail}.`);
    }
    return new Error(`${action} failed with HTTP ${status}${detail}.`);
}
