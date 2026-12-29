import { createHash } from "node:crypto";

import { getLog } from "@triliumnext/core";

import { readOcrBool, readOcrOption } from "./ocr_config.js";
import { PaddleHostedRecognizer } from "./paddle_hosted_recognizer.js";
import { PaddleSelfHostedRecognizer } from "./paddle_self_hosted_recognizer.js";
import type { OcrRecognizer, RecognitionResult } from "./recognizer.js";
import { OpenAiCompatibleRecognizer } from "./openai_compatible_recognizer.js";
import tesseractRecognizer from "./tesseract_recognizer.js";

export type OcrEngine = "tesseract" | "paddle-self-hosted" | "paddle-hosted" | "openai-compatible";

const ENGINES: readonly OcrEngine[] = ["tesseract", "paddle-self-hosted", "paddle-hosted", "openai-compatible"];

/** The engine named by `ocrEngine`, falling back to Tesseract for an unknown value. */
export function getOcrEngine(): OcrEngine {
    const raw = readOcrOption("ocrEngine", "tesseract");
    if ((ENGINES as readonly string[]).includes(raw)) {
        return raw as OcrEngine;
    }
    if (lastWarnedUnknownEngine !== raw) {
        lastWarnedUnknownEngine = raw;
        getLog().warn(`Unknown OCR engine '${raw}'; falling back to Tesseract.`);
    }
    return "tesseract";
}

let lastWarnedUnknownEngine: string | undefined;

/** Whether the engine sends content to a provider outside the device. */
export function isRemoteOcrEngine(engine: OcrEngine): boolean {
    return engine !== "tesseract";
}

/**
 * The recognizer for the current `ocrEngine`, read on every call so switching engines
 * in Options takes effect without a restart. Remote adapters are cached by a
 * fingerprint of their configuration (engine, URLs, model, timeouts, and a hash of
 * the token — the token itself is never logged) and rebuilt when any of it changes.
 * With `ocrFallbackToTesseract`, a remote failure — including a setup failure
 * such as a missing token or an invalid URL — retries the same image locally;
 * only a throw falls back, an empty or low-confidence result is a result.
 */
export function getOcrRecognizer(): OcrRecognizer {
    const engine = getOcrEngine();
    if (engine === "tesseract") {
        return tesseractRecognizer;
    }

    if (!readOcrBool("ocrFallbackToTesseract", false)) {
        return getCachedRemoteRecognizer(engine);
    }
    // Construction stays inside the fallback, so a setup failure retries locally
    // instead of reaching the processor.
    return new FallbackRecognizer(() => getCachedRemoteRecognizer(engine), engine);
}

interface CachedRecognizer {
    fingerprint: string;
    recognizer: OcrRecognizer;
}

let cached: CachedRecognizer | undefined;

function getCachedRemoteRecognizer(engine: Exclude<OcrEngine, "tesseract">): OcrRecognizer {
    const config = {
        engine,
        selfHostedUrl: readOcrOption("ocrPaddleSelfHostedUrl", "http://localhost:8080"),
        hostedBaseUrl: readOcrOption("ocrPaddleHostedBaseUrl", "https://paddleocr.aistudio-app.com"),
        hostedModel: readOcrOption("ocrPaddleHostedModel", "PP-OCRv6"),
        timeoutMs: readOcrOption("ocrPaddleTimeoutMs", "120000"),
        pollTimeoutMs: readOcrOption("ocrPaddleHostedPollTimeoutMs", "600000"),
        paddleTokenHash: hashToken(readOcrOption("ocrPaddleAccessToken", "")),
        openAiBaseUrl: readOcrOption("ocrOpenAiCompatibleBaseUrl", "https://api.siliconflow.cn/v1"),
        openAiModel: readOcrOption("ocrOpenAiCompatibleModel", "Qwen/Qwen3-VL-32B-Instruct"),
        openAiTimeoutMs: readOcrOption("ocrOpenAiCompatibleTimeoutMs", "120000"),
        openAiTokenHash: hashToken(readOcrOption("ocrOpenAiCompatibleAccessToken", ""))
    };
    const fingerprint = JSON.stringify(config);

    if (cached?.fingerprint === fingerprint) {
        return cached.recognizer;
    }

    let recognizer: OcrRecognizer;
    if (engine === "paddle-self-hosted") {
        recognizer = new PaddleSelfHostedRecognizer(config.selfHostedUrl, parsePositiveInt(config.timeoutMs, 120_000));
    } else if (engine === "paddle-hosted") {
        recognizer = new PaddleHostedRecognizer(config.hostedBaseUrl, readOcrOption("ocrPaddleAccessToken", ""),
            config.hostedModel, parsePositiveInt(config.pollTimeoutMs, 600_000));
    } else {
        recognizer = new OpenAiCompatibleRecognizer(config.openAiBaseUrl,
            readOcrOption("ocrOpenAiCompatibleAccessToken", ""), config.openAiModel,
            parsePositiveInt(config.openAiTimeoutMs, 120_000));
    }
    cached = { fingerprint, recognizer };
    return recognizer;
}

function hashToken(token: string): string {
    return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

function parsePositiveInt(raw: string, fallback: number): number {
    const value = parseInt(raw, 10);
    return Number.isFinite(value) && value > 0 ? value : fallback;
}

class FallbackRecognizer implements OcrRecognizer {
    constructor(private readonly createPrimary: () => OcrRecognizer, private readonly engine: OcrEngine) {}

    async recognize(image: Buffer, language?: string): Promise<RecognitionResult> {
        try {
            return await this.createPrimary().recognize(image, language);
        } catch (error) {
            getLog().warn(`OCR engine '${this.engine}' failed; retrying with Tesseract: ${error}`);
            return tesseractRecognizer.recognize(image, language);
        }
    }
}

/** Test seam: forget the cached remote adapter so a changed option takes effect at once. */
export function resetOcrRecognizerCache(): void {
    cached = undefined;
    lastWarnedUnknownEngine = undefined;
}
