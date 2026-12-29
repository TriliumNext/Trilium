import { beforeEach, describe, expect, it, vi } from "vitest";

const mockLog = { info: vi.fn(), error: vi.fn(), warn: vi.fn() };
const optionValues: Record<string, string> = {};

vi.mock("@triliumnext/core", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@triliumnext/core")>();
    return {
        ...actual,
        options: {
            getOption: vi.fn((name: string) => {
                const value = optionValues[name];
                if (value === undefined) {
                    throw new Error(`Option '${name}' doesn't exist`);
                }
                return value;
            })
        },
        getLog: () => mockLog
    };
});

const mockTesseractRecognize = vi.fn();
vi.mock("./tesseract_recognizer.js", () => ({
    default: { recognize: mockTesseractRecognize }
}));

const mockSelfRecognize = vi.fn();
const MockSelfHosted = vi.fn(function () { return { recognize: mockSelfRecognize }; });
vi.mock("./paddle_self_hosted_recognizer.js", () => ({
    PaddleSelfHostedRecognizer: MockSelfHosted
}));

const mockHostedRecognize = vi.fn();
const MockHosted = vi.fn(function () { return { recognize: mockHostedRecognize }; });
vi.mock("./paddle_hosted_recognizer.js", () => ({
    PaddleHostedRecognizer: MockHosted
}));

const mockOpenAiRecognize = vi.fn();
const MockOpenAi = vi.fn(function () { return { recognize: mockOpenAiRecognize }; });
vi.mock("./openai_compatible_recognizer.js", () => ({
    OpenAiCompatibleRecognizer: MockOpenAi
}));

let factory: typeof import("./recognizer_factory.js");

beforeEach(async () => {
    vi.clearAllMocks();
    for (const key of Object.keys(optionValues)) {
        delete optionValues[key];
    }
    optionValues.ocrEngine = "tesseract";
    optionValues.ocrPaddleSelfHostedUrl = "http://localhost:8080";
    optionValues.ocrPaddleHostedBaseUrl = "https://paddleocr.aistudio-app.com";
    optionValues.ocrPaddleAccessToken = "";
    optionValues.ocrPaddleHostedModel = "PP-OCRv6";
    optionValues.ocrPaddleTimeoutMs = "120000";
    optionValues.ocrPaddleHostedPollTimeoutMs = "600000";
    optionValues.ocrOpenAiCompatibleBaseUrl = "https://api.siliconflow.cn/v1";
    optionValues.ocrOpenAiCompatibleAccessToken = "";
    optionValues.ocrOpenAiCompatibleModel = "Qwen/Qwen3-VL-32B-Instruct";
    optionValues.ocrOpenAiCompatibleTimeoutMs = "120000";
    optionValues.ocrFallbackToTesseract = "false";
    vi.resetModules();
    factory = await import("./recognizer_factory.js");
});

describe("getOcrEngine", () => {
    it("returns the configured engine and falls back to Tesseract for an unknown one", () => {
        optionValues.ocrEngine = "paddle-hosted";
        expect(factory.getOcrEngine()).toBe("paddle-hosted");

        optionValues.ocrEngine = "not-an-engine";
        expect(factory.getOcrEngine()).toBe("tesseract");
        expect(mockLog.warn).toHaveBeenCalledWith(expect.stringContaining("not-an-engine"));
    });

    it("falls back to Tesseract when the option is missing", () => {
        delete optionValues.ocrEngine;
        expect(factory.getOcrEngine()).toBe("tesseract");
    });
});

describe("getOcrRecognizer", () => {
    it("returns the Tesseract singleton for tesseract", () => {
        expect(factory.getOcrRecognizer()).toEqual({ recognize: mockTesseractRecognize });
        expect(MockSelfHosted).not.toHaveBeenCalled();
    });

    it("caches a Paddle adapter until its configuration changes", () => {
        optionValues.ocrEngine = "paddle-self-hosted";
        factory.getOcrRecognizer();
        factory.getOcrRecognizer();
        expect(MockSelfHosted).toHaveBeenCalledTimes(1);

        optionValues.ocrPaddleSelfHostedUrl = "http://ocr.internal:8080";
        factory.getOcrRecognizer();
        expect(MockSelfHosted).toHaveBeenCalledTimes(2);
        expect(MockSelfHosted).toHaveBeenLastCalledWith("http://ocr.internal:8080", 120_000);
    });

    it("rebuilds a hosted adapter when only the token changes", () => {
        optionValues.ocrEngine = "paddle-hosted";
        factory.getOcrRecognizer();
        optionValues.ocrPaddleAccessToken = "new-token";
        factory.getOcrRecognizer();
        expect(MockHosted).toHaveBeenCalledTimes(2);
        expect(MockHosted).toHaveBeenLastCalledWith(
            "https://paddleocr.aistudio-app.com", "new-token", "PP-OCRv6", 600_000);
    });

    it("caches a OpenAI-compatible adapter and rebuilds it when the token changes", () => {
        optionValues.ocrEngine = "openai-compatible";
        optionValues.ocrOpenAiCompatibleAccessToken = "sf-token";
        factory.getOcrRecognizer();
        factory.getOcrRecognizer();
        expect(MockOpenAi).toHaveBeenCalledTimes(1);
        expect(MockOpenAi).toHaveBeenLastCalledWith(
            "https://api.siliconflow.cn/v1", "sf-token", "Qwen/Qwen3-VL-32B-Instruct", 120_000);

        optionValues.ocrOpenAiCompatibleAccessToken = "sf-token-2";
        factory.getOcrRecognizer();
        expect(MockOpenAi).toHaveBeenCalledTimes(2);
    });

    it("retries with Tesseract only when fallback is on and the primary throws", async () => {
        optionValues.ocrEngine = "paddle-self-hosted";
        optionValues.ocrFallbackToTesseract = "true";
        mockSelfRecognize.mockRejectedValue(new Error("server down"));
        mockTesseractRecognize.mockResolvedValue({ text: "local", confidence: 0.7 });

        const result = await factory.getOcrRecognizer().recognize(Buffer.from("x"));

        expect(result.text).toBe("local");
        expect(mockTesseractRecognize).toHaveBeenCalledWith(Buffer.from("x"), undefined);
    });

    it("does not fall back on a successful empty result", async () => {
        optionValues.ocrEngine = "paddle-self-hosted";
        optionValues.ocrFallbackToTesseract = "true";
        mockSelfRecognize.mockResolvedValue({ text: "", confidence: 0.3 });

        const result = await factory.getOcrRecognizer().recognize(Buffer.from("x"));

        expect(result).toEqual({ text: "", confidence: 0.3 });
        expect(mockTesseractRecognize).not.toHaveBeenCalled();
    });

    it("falls back to Tesseract when the remote adapter cannot be constructed", async () => {
        optionValues.ocrEngine = "openai-compatible";
        optionValues.ocrFallbackToTesseract = "true";
        MockOpenAi.mockImplementationOnce(() => { throw new Error("token not set"); });
        mockTesseractRecognize.mockResolvedValue({ text: "local", confidence: 0.7 });

        const result = await factory.getOcrRecognizer().recognize(Buffer.from("x"));

        expect(result.text).toBe("local");
        expect(mockTesseractRecognize).toHaveBeenCalledWith(Buffer.from("x"), undefined);
    });

    it("throws when the remote adapter cannot be constructed and fallback is off", () => {
        optionValues.ocrEngine = "openai-compatible";
        MockOpenAi.mockImplementationOnce(() => { throw new Error("token not set"); });

        expect(() => factory.getOcrRecognizer()).toThrow("token not set");
    });

    it("does not fall back when fallback is off", async () => {
        optionValues.ocrEngine = "paddle-self-hosted";
        mockSelfRecognize.mockRejectedValue(new Error("server down"));

        await expect(factory.getOcrRecognizer().recognize(Buffer.from("x"))).rejects.toThrow("server down");
        expect(mockTesseractRecognize).not.toHaveBeenCalled();
    });
});
