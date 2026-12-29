import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@triliumnext/core", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@triliumnext/core")>();
    return {
        ...actual,
        options: { getOption: vi.fn().mockReturnValue("0") },
        getLog: () => ({ info: vi.fn(), error: vi.fn(), warn: vi.fn() })
    };
});

import { PaddleHostedRecognizer } from "./paddle_hosted_recognizer.js";

const image = Buffer.from("fake-image");
const BASE = "https://paddleocr.aistudio-app.com";

function jsonResponse(payload: unknown, status = 200): Response {
    return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

const jsonl = (pages: Array<{ rec_texts: string[]; rec_scores: number[] }>) =>
    pages.map(page => JSON.stringify({
        result: { ocrResults: [{ prunedResult: page }] }
    })).join("\n");

function makeRecognizer(fetchImpl: typeof fetch, extra: Record<string, unknown> = {}) {
    return new PaddleHostedRecognizer(BASE, "test-token", "PP-OCRv6", 60_000, {
        fetchImpl,
        sleep: () => Promise.resolve(),
        ...extra
    });
}

describe("PaddleHostedRecognizer", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("submits, polls to done, and reads the JSONL result", async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: { jobId: "job-1" } }))
            .mockResolvedValueOnce(jsonResponse({ data: { state: "pending" } }))
            .mockResolvedValueOnce(jsonResponse({ data: { state: "running" } }))
            .mockResolvedValueOnce(jsonResponse({
                data: { state: "done", resultUrl: { jsonUrl: "https://results.example/job-1.jsonl" } }
            }))
            .mockResolvedValueOnce(new Response(jsonl([
                { rec_texts: ["Hosted", "text"], rec_scores: [0.99, 0.9] }
            ]), { status: 200, headers: { "Content-Type": "application/x-ndjson" } }));

        const result = await makeRecognizer(fetchMock as typeof fetch).recognize(image);

        expect(result.text).toBe("Hosted\ntext");
        expect(result.confidence).toBeCloseTo((0.99 + 0.9) / 2);

        const [submitUrl, submitInit] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(submitUrl).toBe(`${BASE}/api/v2/ocr/jobs`);
        expect(submitInit.headers).toMatchObject({ Authorization: "Bearer test-token" });
        expect(submitInit.body).toBeInstanceOf(FormData);
        const form = submitInit.body as FormData;
        expect(form.get("model")).toBe("PP-OCRv6");
        expect(form.get("optionalPayload")).toBe("{}");
        expect(form.get("file")).toBeInstanceOf(Blob);

        const [pollUrl, pollInit] = fetchMock.mock.calls[1] as [string, RequestInit];
        expect(pollUrl).toBe(`${BASE}/api/v2/ocr/jobs/job-1`);
        expect(pollInit.headers).toMatchObject({ Authorization: "Bearer test-token" });

        const [resultUrl, resultInit] = fetchMock.mock.calls[4] as [string, RequestInit | undefined];
        expect(resultUrl).toBe("https://results.example/job-1.jsonl");
        expect(resultInit?.headers).toBeUndefined();
    });

    it("throws on a failed job", async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: { jobId: "job-2" } }))
            .mockResolvedValueOnce(jsonResponse({ data: { state: "failed", errorMsg: "model exploded" } }));

        await expect(makeRecognizer(fetchMock as typeof fetch).recognize(image))
            .rejects.toThrow("model exploded");
    });

    it("throws when done arrives without a jsonUrl", async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: { jobId: "job-3" } }))
            .mockResolvedValueOnce(jsonResponse({ data: { state: "done" } }));

        await expect(makeRecognizer(fetchMock as typeof fetch).recognize(image))
            .rejects.toThrow("without a result URL");
    });

    it("maps 401 and 429 on submit", async () => {
        await expect(makeRecognizer(vi.fn().mockResolvedValue(new Response("", { status: 401 })) as typeof fetch).recognize(image))
            .rejects.toThrow(/token is invalid or unauthorized/);
        await expect(makeRecognizer(vi.fn().mockResolvedValue(new Response("", { status: 429 })) as typeof fetch).recognize(image))
            .rejects.toThrow(/rate-limited/);
    });

    it("gives up once the poll deadline passes", async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: { jobId: "job-4" } }))
            .mockResolvedValue(jsonResponse({ data: { state: "running" } }));

        const recognizer = new PaddleHostedRecognizer(BASE, "test-token", "PP-OCRv6", 0, {
            fetchImpl: fetchMock as typeof fetch,
            sleep: () => Promise.resolve()
        });

        await expect(recognizer.recognize(image)).rejects.toThrow(/did not finish/);
    });

    it("aborts a stalled poll at the job deadline instead of waiting on the connection", async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: { jobId: "job-stalled" } }))
            .mockImplementation((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
                init.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
            }));

        const recognizer = new PaddleHostedRecognizer(BASE, "test-token", "PP-OCRv6", 50, {
            fetchImpl: fetchMock as typeof fetch,
            sleep: () => Promise.resolve()
        });

        await expect(recognizer.recognize(image)).rejects.toThrow(/timed out/);
    });

    it("aborts a stalled poll body at the job deadline instead of waiting on it", async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: { jobId: "job-stalled-body" } }))
            .mockImplementation((_url: string, init: RequestInit) => Promise.resolve({
                ok: true,
                status: 200,
                json: () => new Promise((_resolve, reject) => {
                    init.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
                })
            } as unknown as Response));

        const recognizer = new PaddleHostedRecognizer(BASE, "test-token", "PP-OCRv6", 50, {
            fetchImpl: fetchMock as typeof fetch,
            sleep: () => Promise.resolve()
        });

        await expect(recognizer.recognize(image)).rejects.toThrow(/timed out/);
    });

    it("rejects an http base URL and an unsupported model at construction", () => {
        expect(() => new PaddleHostedRecognizer("http://paddleocr.aistudio-app.com", "token", "PP-OCRv6"))
            .toThrow(/must use https/);
        expect(() => new PaddleHostedRecognizer(BASE, "token", "PP-OCRv4"))
            .toThrow(/not supported/);
        expect(() => new PaddleHostedRecognizer(BASE, "", "PP-OCRv6"))
            .toThrow(/not set/);
    });

    it("collects pages from every JSONL line, in order", async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: { jobId: "job-5" } }))
            .mockResolvedValueOnce(jsonResponse({
                data: { state: "done", resultUrl: { jsonUrl: "https://results.example/job-5.jsonl" } }
            }))
            .mockResolvedValueOnce(new Response(jsonl([
                { rec_texts: ["first"], rec_scores: [0.9] },
                { rec_texts: ["second"], rec_scores: [0.8] }
            ]), { status: 200 }));

        const result = await makeRecognizer(fetchMock as typeof fetch).recognize(image);

        expect(result.text).toBe("first\n\nsecond");
    });
});
