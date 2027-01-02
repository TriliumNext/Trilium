import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@triliumnext/core", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@triliumnext/core")>();
    return {
        ...actual,
        options: { getOption: vi.fn().mockReturnValue("0") },
        getLog: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() })
    };
});

import { OpenAiCompatibleRecognizer } from "./openai_compatible_recognizer.js";

const BASE = "https://api.siliconflow.cn/v1";
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

function jsonResponse(payload: unknown, status = 200): Response {
    return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

function completion(content: unknown) {
    return { id: "chat-1", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content } }] };
}

function makeRecognizer(fetchImpl: typeof fetch, timeoutMs = 60_000) {
    return new OpenAiCompatibleRecognizer(BASE, "test-key", "Qwen/Qwen3-VL-32B-Instruct", timeoutMs, { fetchImpl });
}

describe("OpenAiCompatibleRecognizer", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("posts a chat completion with a base64 image data URL and returns the transcription", async () => {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(completion("Hello\nworld")));

        const result = await makeRecognizer(fetchMock as typeof fetch).recognize(jpeg);

        expect(result).toEqual({ text: "Hello\nworld", confidence: 1 });
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe(`${BASE}/chat/completions`);
        expect(init.headers).toMatchObject({ Authorization: "Bearer test-key", "Content-Type": "application/json" });
        const body = JSON.parse(init.body as string);
        expect(body.model).toBe("Qwen/Qwen3-VL-32B-Instruct");
        expect(body.temperature).toBe(0);
        expect(body.stream).toBe(false);
        const [textPart, imagePart] = body.messages[0].content;
        expect(textPart.type).toBe("text");
        expect(imagePart).toEqual({
            type: "image_url",
            image_url: { url: `data:image/jpeg;base64,${jpeg.toString("base64")}` }
        });
    });

    it("sniffs PNG images as image/png", async () => {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(completion("x")));

        await makeRecognizer(fetchMock as typeof fetch).recognize(png);

        const body = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string);
        expect(body.messages[0].content[1].image_url.url).toBe(`data:image/png;base64,${png.toString("base64")}`);
    });

    it("unwraps a whole-text code fence and reports empty results with zero confidence", async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse(completion("```\nhello\n```")))
            .mockResolvedValueOnce(jsonResponse(completion("  ")));

        const recognizer = makeRecognizer(fetchMock as typeof fetch);
        expect(await recognizer.recognize(png)).toEqual({ text: "hello", confidence: 1 });
        expect(await recognizer.recognize(png)).toEqual({ text: "", confidence: 0 });
    });

    it("maps 401 and 429 and includes the provider message", async () => {
        await expect(makeRecognizer(vi.fn().mockResolvedValue(jsonResponse({ code: 30001, message: "Invalid token" }, 401)) as typeof fetch).recognize(png))
            .rejects.toThrow(/token is invalid or unauthorized.*Invalid token/);
        await expect(makeRecognizer(vi.fn().mockResolvedValue(jsonResponse({ message: "TPM limit reached" }, 429)) as typeof fetch).recognize(png))
            .rejects.toThrow(/rate-limited.*TPM limit reached/);
    });

    it("retries once on HTTP 500 and then succeeds", async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(new Response("overloaded", { status: 500 }))
            .mockResolvedValueOnce(jsonResponse(completion("recovered")));

        const result = await makeRecognizer(fetchMock as typeof fetch).recognize(png);

        expect(result.text).toBe("recovered");
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("does not retry HTTP 4xx", async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response("bad model", { status: 400 }));

        await expect(makeRecognizer(fetchMock as typeof fetch).recognize(png)).rejects.toThrow("HTTP 400");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("aborts and reports a timeout instead of retrying", async () => {
        const fetchMock = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        }));

        await expect(makeRecognizer(fetchMock as typeof fetch, 20).recognize(png))
            .rejects.toThrow(/timed out after 20 ms/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("aborts a stalled response body at the timeout instead of waiting on it", async () => {
        const fetchMock = vi.fn((_url: string, init: RequestInit) => Promise.resolve({
            ok: true,
            status: 200,
            json: () => new Promise((_resolve, reject) => {
                init.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
            })
        } as unknown as Response));

        await expect(makeRecognizer(fetchMock as typeof fetch, 20).recognize(png))
            .rejects.toThrow(/timed out after 20 ms/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("throws when the transcription is truncated at the token limit", async () => {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
            choices: [{ index: 0, message: { role: "assistant", content: "partial text" }, finish_reason: "length" }]
        }));

        await expect(makeRecognizer(fetchMock as typeof fetch).recognize(png))
            .rejects.toThrow(/truncated/);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("throws when the response has no choice", async () => {
        await expect(makeRecognizer(vi.fn().mockResolvedValue(jsonResponse({ choices: [] })) as typeof fetch).recognize(png))
            .rejects.toThrow("no completion choice");
    });

    it("accepts http for a LAN vLLM server as well as https, and rejects other schemes", () => {
        expect(() => new OpenAiCompatibleRecognizer("http://192.168.1.10:8000/v1", "key", "model"))
            .not.toThrow();
        expect(() => new OpenAiCompatibleRecognizer("http://localhost:8000/v1", "key", "model"))
            .not.toThrow();
        expect(() => new OpenAiCompatibleRecognizer("https://api.siliconflow.cn/v1/", "key", "model"))
            .not.toThrow();
        expect(() => new OpenAiCompatibleRecognizer("ftp://example.com/v1", "key", "model"))
            .toThrow(/must use http/);
        expect(() => new OpenAiCompatibleRecognizer(BASE, "", "model")).toThrow(/not set/);
    });

    it("serializes concurrent recognitions", async () => {
        let release: () => void = () => {};
        const gate = new Promise<void>(resolve => { release = resolve; });
        let active = 0;
        let maxActive = 0;
        const fetchMock = vi.fn(async () => {
            active++;
            maxActive = Math.max(maxActive, active);
            await gate;
            active--;
            return jsonResponse(completion("x"));
        });

        const recognizer = makeRecognizer(fetchMock as typeof fetch);
        const first = recognizer.recognize(png);
        const second = recognizer.recognize(png);
        release();
        await Promise.all([first, second]);

        expect(maxActive).toBe(1);
    });
});
