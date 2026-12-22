import type { ExecOpts } from "@triliumnext/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import FetchRequestProvider from "./request_provider.js";

const provider = new FetchRequestProvider();

interface FakeResponse {
    status?: number;
    ok?: boolean;
    text?: () => Promise<string>;
    arrayBuffer?: () => Promise<ArrayBuffer>;
}

function mockFetch(response: FakeResponse | Error) {
    const impl = response instanceof Error
        ? vi.fn().mockRejectedValue(response)
        : vi.fn().mockResolvedValue(response);
    return vi.spyOn(globalThis, "fetch").mockImplementation(impl as unknown as typeof fetch);
}

function lastInit(spy: ReturnType<typeof mockFetch>): RequestInit {
    return spy.mock.calls[0][1] as RequestInit;
}

/** Decodes `trilium-cred` as `checkCredentials()` does: base64, then UTF-8. */
function decodeCredHeader(header: string) {
    return new TextDecoder().decode(Uint8Array.from(atob(header), (c) => c.charCodeAt(0)));
}

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe("FetchRequestProvider.exec", () => {
    it("sends a JSON request and parses a 200 response", async () => {
        const spy = mockFetch({ status: 200, text: async () => JSON.stringify({ value: 1 }) });

        const result = await provider.exec<{ value: number }>({ method: "GET", url: `${location.origin}/api/x` } as ExecOpts);

        expect(result).toEqual({ value: 1 });
        const init = lastInit(spy);
        const headers = init.headers as Record<string, string>;
        expect(headers["Content-Type"]).toBe("application/json");
        expect(init.credentials).toBe("include");
    });

    it("reports the request as sent once fetch() has it, before the response arrives", async () => {
        let respond = (_response: FakeResponse) => {};
        const spy = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
            new Promise((resolve) => { respond = resolve as typeof respond; }));
        const onSent = vi.fn<() => void>();

        const result = provider.exec<{ ok: boolean }>({ method: "GET", url: `${location.origin}/api/x`, proxy: null, timeout: 0, onSent });

        expect(onSent).toHaveBeenCalledTimes(1);
        expect(onSent.mock.invocationCallOrder[0]).toBeGreaterThan(spy.mock.invocationCallOrder[0]);
        respond({ status: 200, text: async () => JSON.stringify({ ok: true }) });
        await expect(result).resolves.toEqual({ ok: true });
    });

    it("sends a byte body as is, as application/octet-stream", async () => {
        const spy = mockFetch({ status: 204, text: async () => "" });
        const body = new Uint8Array([ 1, 2, 255 ]);

        await provider.exec({ method: "PUT", url: `${location.origin}/api/x`, proxy: null, timeout: 0, body, paging: { pageIndex: 0, pageCount: 2, requestId: "r1" } });

        const init = lastInit(spy);
        expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/octet-stream");
        expect(init.body).toBe(body);
    });

    it("uses text/plain and paging headers for multi-page requests", async () => {
        const spy = mockFetch({ status: 200, text: async () => "" });

        await provider.exec({
            method: "POST",
            url: `${location.origin}/api/x`,
            paging: { pageCount: 3, pageIndex: 1, requestId: "req-1" }
        } as ExecOpts);

        const headers = lastInit(spy).headers as Record<string, string>;
        expect(headers["Content-Type"]).toBe("text/plain");
        expect(headers["pageCount"]).toBe("3");
        expect(headers["pageIndex"]).toBe("1");
        expect(headers["requestId"]).toBe("req-1");
    });

    it("returns null for an empty/whitespace 204 body", async () => {
        mockFetch({ status: 204, text: async () => "   " });
        const result = await provider.exec({ method: "GET", url: `${location.origin}/api/x` } as ExecOpts);
        expect(result).toBeNull();
    });

    it("adds a trilium-cred header when auth is provided, and trilium-totp only with a token", async () => {
        const spy = mockFetch({ status: 200, text: async () => "{}" });
        await provider.exec({ method: "GET", url: `${location.origin}/x`, auth: { password: "pw" } } as ExecOpts);
        const headers = lastInit(spy).headers as Record<string, string>;
        expect(headers["trilium-cred"]).toBe(btoa("dummy:pw"));
        expect(headers).not.toHaveProperty("trilium-totp");

        spy.mockClear();
        await provider.exec({ method: "GET", url: `${location.origin}/x`, auth: { password: "pw", totpToken: "123456" } } as ExecOpts);
        expect((lastInit(spy).headers as Record<string, string>)["trilium-totp"]).toBe("123456");
    });

    it("encodes a non-ASCII password in trilium-cred as UTF-8, as the server decodes it", async () => {
        for (const password of [ "heslo-é", "heslo-ěšč" ]) {
            const spy = mockFetch({ status: 200, text: async () => "{}" });
            await provider.exec({ method: "GET", url: `${location.origin}/x`, auth: { password } } as ExecOpts);
            const headers = lastInit(spy).headers as Record<string, string>;
            expect(decodeCredHeader(headers["trilium-cred"])).toBe(`dummy:${password}`);
            spy.mockRestore();
        }
    });

    it("serializes object bodies as JSON and passes string bodies through", async () => {
        const spy = mockFetch({ status: 200, text: async () => "{}" });
        await provider.exec({ proxy: null, timeout: 0, method: "POST", url: `${location.origin}/x`, body: { a: 1 } });
        expect(lastInit(spy).body).toBe(JSON.stringify({ a: 1 }));

        spy.mockClear();
        await provider.exec({ method: "POST", url: `${location.origin}/x`, body: "raw" } as ExecOpts);
        expect(lastInit(spy).body).toBe("raw");
    });

    it("resolves raw bytes for 200 and null for 404 in bytes mode, and still throws for other statuses", async () => {
        const opts = { method: "GET", url: `${location.origin}/x`, responseType: "bytes" } as ExecOpts;

        mockFetch({ status: 200, arrayBuffer: async () => new Uint8Array([ 0, 255, 7 ]).buffer });
        expect([ ...await provider.exec<Uint8Array>(opts) ]).toEqual([ 0, 255, 7 ]);

        vi.restoreAllMocks();
        mockFetch({ status: 404, text: async () => "missing" });
        expect(await provider.exec(opts)).toBeNull();

        vi.restoreAllMocks();
        mockFetch({ status: 500, text: async () => JSON.stringify({ message: "boom" }) });
        await expect(provider.exec(opts)).rejects.toThrow("boom");
    });

    it("rejects an unwanted status with a RequestStatusError that carries it", async () => {
        mockFetch({ status: 502, text: async () => JSON.stringify({ message: "upstream down" }) });
        await expect(provider.exec({ method: "GET", url: `${location.origin}/x`, responseType: "bytes" } as ExecOpts))
            .rejects.toMatchObject({ name: "RequestStatusError", status: 502, message: expect.stringContaining("upstream down") });
    });

    describe("idleTimeout", () => {
        const opts = { method: "GET", url: `${location.origin}/x`, responseType: "bytes", idleTimeout: 1000 } as ExecOpts;

        /** A fetch whose body the test feeds chunk by chunk, and which rejects once aborted, like the real one. */
        function streamingFetch() {
            let push: ((bytes: number[]) => void) | undefined;
            let close: (() => void) | undefined;
            const stream = new ReadableStream<Uint8Array>({
                start(controller) {
                    push = (bytes) => controller.enqueue(new Uint8Array(bytes));
                    close = () => controller.close();
                }
            });
            vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(stream, { status: 200 }));
            return { push: (bytes: number[]) => push?.(bytes), close: () => close?.() };
        }

        beforeEach(() => vi.useFakeTimers());

        it("lets a body take longer than the idle timeout while data keeps arriving, as bytes or as JSON", async () => {
            let body = streamingFetch();

            const promise = provider.exec<Uint8Array>(opts);
            for (const byte of [ 1, 2, 3 ]) {
                await vi.advanceTimersByTimeAsync(900);
                body.push([ byte ]);
            }
            await vi.advanceTimersByTimeAsync(0);
            body.close();

            expect([ ...await promise ]).toEqual([ 1, 2, 3 ]);

            body = streamingFetch();
            const json = provider.exec<{ ok: boolean }>({ ...opts, responseType: undefined });
            for (const part of [ '{"ok"', ":true}" ]) {
                await vi.advanceTimersByTimeAsync(900);
                body.push([ ...new TextEncoder().encode(part) ]);
            }
            await vi.advanceTimersByTimeAsync(0);
            body.close();

            expect(await json).toEqual({ ok: true });
        });

        it("rejects with a RequestStallError once the body stops arriving", async () => {
            const body = streamingFetch();

            const rejection = expect(provider.exec(opts)).rejects.toMatchObject({ name: "RequestStallError" });
            await vi.advanceTimersByTimeAsync(500);
            body.push([ 1 ]);
            await vi.advanceTimersByTimeAsync(1001);

            await rejection;
        });

        it("reads a response that exposes no body stream whole", async () => {
            mockFetch({ status: 200, arrayBuffer: async () => new Uint8Array([ 9, 8 ]).buffer });

            expect([ ...await provider.exec<Uint8Array>(opts) ]).toEqual([ 9, 8 ]);
        });

        it("counts the wait for the response headers as a stall too", async () => {
            vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise((_resolve, reject) => {
                init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
            }));

            const rejection = expect(provider.exec(opts)).rejects.toMatchObject({ name: "RequestStallError" });
            await vi.advanceTimersByTimeAsync(1001);

            await rejection;
        });
    });

    it("throws with the JSON error message for non-2xx responses", async () => {
        mockFetch({ status: 500, text: async () => JSON.stringify({ message: "boom" }) });
        await expect(provider.exec({ method: "GET", url: `${location.origin}/x` } as ExecOpts))
            .rejects.toThrow("500 GET");
        await expect(provider.exec({ method: "GET", url: `${location.origin}/x` } as ExecOpts))
            .rejects.toThrow("boom");
    });

    it("falls back to the raw text (truncated) when the error body is not JSON", async () => {
        mockFetch({ status: 400, text: async () => "x".repeat(200) });
        await expect(provider.exec({ method: "GET", url: `${location.origin}/x` } as ExecOpts))
            .rejects.toThrow(/400 GET .*x{100}/);
    });

    it("reports a timeout when the request is aborted", async () => {
        const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
        mockFetch(abortErr);
        await expect(provider.exec({ method: "GET", url: `${location.origin}/x`, timeout: 50 } as ExecOpts))
            .rejects.toThrow("timeout after 50ms");
    });

    it("aborts the in-flight request once the timeout elapses", async () => {
        vi.useFakeTimers();
        const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
        vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise<Response>((_resolve, reject) => {
            (init?.signal as AbortSignal).addEventListener("abort", () => reject(abortErr));
        }));
        const promise = provider.exec({ method: "GET", url: `${location.origin}/x`, timeout: 50 } as ExecOpts);
        const rejection = expect(promise).rejects.toThrow("timeout after 50ms waiting for the response headers");
        await vi.advanceTimersByTimeAsync(50);
        await rejection;
    });

    it("reports a timeout while reading the body with the status and when the headers arrived", async () => {
        vi.useFakeTimers();
        const abortErr = Object.assign(new Error("aborted"), { name: "AbortError" });
        vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => ({
            status: 200,
            text: () => new Promise<string>((_resolve, reject) => {
                (init?.signal as AbortSignal).addEventListener("abort", () => reject(abortErr));
            })
        }) as unknown as Response);
        const promise = provider.exec({ method: "GET", url: `${location.origin}/x`, timeout: 50 } as ExecOpts);
        const rejection = expect(promise).rejects.toThrow(
            /timeout after 50ms while reading the response body \(status 200 received after 0ms\)$/
        );
        await vi.advanceTimersByTimeAsync(50);
        await rejection;
    });

    it("throws with an empty message when the error body has no message field", async () => {
        mockFetch({ status: 500, text: async () => JSON.stringify({ code: "X" }) });
        await expect(provider.exec({ method: "GET", url: `${location.origin}/x` } as ExecOpts)).rejects.toThrow(/500 GET/);
    });

    it("gives a CORS-specific message for cross-origin fetch failures", async () => {
        mockFetch(new TypeError("Failed to fetch"));
        await expect(provider.exec({ method: "GET", url: "https://other.example.com/x" } as ExecOpts))
            .rejects.toThrow(/blocked.*CORS/);
    });

    it("gives a generic unreachable message for same-origin fetch failures", async () => {
        mockFetch(new TypeError("Failed to fetch"));
        await expect(provider.exec({ method: "GET", url: `${location.origin}/x` } as ExecOpts))
            .rejects.toThrow(/may be unreachable/);
    });

    it("rethrows unrecognized errors", async () => {
        mockFetch(new Error("something else"));
        await expect(provider.exec({ method: "GET", url: `${location.origin}/x` } as ExecOpts))
            .rejects.toThrow("something else");
    });
});

describe("FetchRequestProvider.getImage", () => {
    it("returns the image bytes for a successful response", async () => {
        const buf = new Uint8Array([1, 2, 3]).buffer;
        mockFetch({ ok: true, status: 200, arrayBuffer: async () => buf });
        const result = await provider.getImage(`${location.origin}/img.png`);
        expect(result).toBe(buf);
    });

    it("throws when the image response is not ok", async () => {
        mockFetch({ ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) });
        await expect(provider.getImage(`${location.origin}/missing.png`)).rejects.toThrow("404 GET");
    });
});

describe("FetchRequestProvider.fetchResource", () => {
    it("reads a capped body and the type it came under", async () => {
        const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
            new Response("<html/>", { headers: { "content-type": "text/html; charset=utf-8" } })
        );

        const read = await provider.fetchResource("https://example.com/p", {
            maxBytes: 1000,
            headers: { "user-agent": "TriliumNotes" }
        });

        expect(read).toEqual({
            status: 200,
            ok: true,
            contentType: "text/html",
            bytes: new TextEncoder().encode("<html/>")
        });
        expect(spy.mock.calls[0][1]).toMatchObject({ headers: { "user-agent": "TriliumNotes" } });
    });

    it("asks with the method it is given", async () => {
        const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null));

        await provider.fetchResource("https://example.com/clip.mp4", {
            method: "HEAD", maxBytes: 0
        });

        expect(spy.mock.calls[0][1]).toMatchObject({ method: "HEAD" });
    });

    it("refuses an address before a request is made of it", async () => {
        const spy = vi.spyOn(globalThis, "fetch");

        await expect(provider.fetchResource("file:///etc/passwd", { maxBytes: 10 })).rejects.toThrow(/http and https/);
        await expect(provider.fetchResource("https://u:p@example.com/", { maxBytes: 10 })).rejects.toThrow(/credentials/);
        expect(spy).not.toHaveBeenCalled();
    });

    it("refuses a body over the ceiling", async () => {
        vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("x".repeat(50)));

        await expect(provider.fetchResource("https://example.com/big", { maxBytes: 10 }))
            .rejects.toThrow(/exceeds the 10 byte limit/);
    });

    /**
     * The case with no server behind it: a site that sends no CORS headers fails the fetch itself,
     * however healthy the response was. Nothing here can fix that — what matters is that it surfaces
     * as a rejection the caller can degrade on, rather than as an empty preview.
     */
    it("propagates the failure a cross-origin refusal shows up as", async () => {
        vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

        await expect(provider.fetchResource("https://example.com/p", { maxBytes: 10 }))
            .rejects.toThrow(/Failed to fetch/);
    });

    it("aborts a request still waiting after five seconds", async () => {
        vi.useFakeTimers();
        let signal: AbortSignal | undefined;
        vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise<Response>((_resolve, reject) => {
            signal = init?.signal ?? undefined;
            signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }));

        const rejection = expect(provider.fetchResource("https://example.com/slow", { maxBytes: 10 }))
            .rejects.toThrow("aborted");
        await vi.advanceTimersByTimeAsync(4999);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await rejection;
        expect(signal?.aborted).toBe(true);
    });
});

describe("FetchRequestProvider.fetchApi", () => {
    it("calls the validated URL with the init it is given, and refuses a bad one", async () => {
        const response = new Response("{}");
        const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
        const init = { method: "POST", body: "{}" };

        await expect(provider.fetchApi("https://api.example.com/v1/chat", init, { allowPrivateNetwork: false }))
            .resolves.toBe(response);
        expect(spy).toHaveBeenCalledWith("https://api.example.com/v1/chat", init);

        await expect(provider.fetchApi("file:///etc/passwd", {}, { allowPrivateNetwork: false }))
            .rejects.toThrow(/http and https/);
        expect(spy).toHaveBeenCalledTimes(1);
    });
});
