import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockLog = { info: vi.fn(), error: vi.fn(), warn: vi.fn() };

vi.mock("@triliumnext/core", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@triliumnext/core")>();
    return {
        ...actual,
        options: { getOption: vi.fn().mockReturnValue("0") },
        getLog: () => mockLog
    };
});

import { PaddleSelfHostedRecognizer } from "./paddle_self_hosted_recognizer.js";

const image = Buffer.from("fake-image");

function jsonResponse(payload: unknown, status = 200): Response {
    return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } });
}

function ocrPayload(pages: Array<{ rec_texts: string[]; rec_scores: number[] }>) {
    return {
        errorCode: 0,
        result: { ocrResults: pages.map(prunedResult => ({ prunedResult })) }
    };
}

describe("PaddleSelfHostedRecognizer", () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("posts base64 with visualize off and normalizes the result", async () => {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse(ocrPayload([
            { rec_texts: ["Hello", "Paddle"], rec_scores: [0.99, 0.97] }
        ])));
        vi.stubGlobal("fetch", fetchMock);

        const result = await new PaddleSelfHostedRecognizer("http://localhost:8080/").recognize(image);

        expect(result.text).toBe("Hello\nPaddle");
        expect(result.confidence).toBeCloseTo(0.98);
        const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
        expect(url).toBe("http://localhost:8080/ocr");
        expect(JSON.parse(init.body as string)).toEqual({
            file: image.toString("base64"),
            fileType: 1,
            visualize: false
        });
    });

    it("throws on a non-zero errorCode without retrying", async () => {
        const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ errorCode: 1, errorMsg: "bad file" }));
        vi.stubGlobal("fetch", fetchMock);

        await expect(new PaddleSelfHostedRecognizer("http://localhost:8080").recognize(image))
            .rejects.toThrow("bad file");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("retries once on HTTP 500, then throws", async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response("oops", { status: 500 }));
        vi.stubGlobal("fetch", fetchMock);

        await expect(new PaddleSelfHostedRecognizer("http://localhost:8080").recognize(image))
            .rejects.toThrow("HTTP 500");
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("does not retry HTTP 4xx", async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response("no", { status: 400 }));
        vi.stubGlobal("fetch", fetchMock);

        await expect(new PaddleSelfHostedRecognizer("http://localhost:8080").recognize(image))
            .rejects.toThrow("HTTP 400");
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("retries once on a network failure and then succeeds", async () => {
        const fetchMock = vi.fn()
            .mockRejectedValueOnce(new TypeError("fetch failed"))
            .mockResolvedValueOnce(jsonResponse(ocrPayload([
                { rec_texts: ["recovered"], rec_scores: [0.9] }
            ])));
        vi.stubGlobal("fetch", fetchMock);

        const result = await new PaddleSelfHostedRecognizer("http://localhost:8080").recognize(image);

        expect(result.text).toBe("recovered");
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("aborts and reports a timeout instead of retrying", async () => {
        vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
            await new Promise<void>((_resolve, reject) => {
                init.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
            });
        }));

        await expect(new PaddleSelfHostedRecognizer("http://localhost:8080", 20).recognize(image))
            .rejects.toThrow(/timed out after 20 ms/);
    });

    it("aborts a stalled response body at the timeout instead of waiting on it", async () => {
        vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => Promise.resolve({
            ok: true,
            status: 200,
            json: () => new Promise((_resolve, reject) => {
                init.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
            })
        } as unknown as Response)));

        await expect(new PaddleSelfHostedRecognizer("http://localhost:8080", 20).recognize(image))
            .rejects.toThrow(/timed out after 20 ms/);
    });

    it("serializes concurrent recognitions", async () => {
        let release: () => void = () => {};
        const gate = new Promise<void>(resolve => { release = resolve; });
        let active = 0;
        let maxActive = 0;
        vi.stubGlobal("fetch", vi.fn(async () => {
            active++;
            maxActive = Math.max(maxActive, active);
            await gate;
            active--;
            return jsonResponse(ocrPayload([{ rec_texts: ["x"], rec_scores: [0.9] }]));
        }));

        const recognizer = new PaddleSelfHostedRecognizer("http://localhost:8080");
        const first = recognizer.recognize(image);
        const second = recognizer.recognize(image);
        release();
        await Promise.all([first, second]);

        expect(maxActive).toBe(1);
    });
});
