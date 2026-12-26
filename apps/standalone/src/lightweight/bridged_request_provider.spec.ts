import type { ExecOpts } from "@triliumnext/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import BridgedRequestProvider from "./bridged_request_provider.js";

interface PostedMessage {
    type: string;
    id: string;
    request: {
        method: string;
        url: string;
        headers: Record<string, string>;
        body?: string;
        responseType?: string;
    };
}

let postSpy: ReturnType<typeof vi.spyOn>;

function lastPosted(): PostedMessage {
    return postSpy.mock.calls.at(-1)?.[0] as PostedMessage;
}

/** Decodes `trilium-cred` as `checkCredentials()` does: base64, then UTF-8. */
function decodeCredHeader(header: string) {
    return new TextDecoder().decode(Uint8Array.from(atob(header), (c) => c.charCodeAt(0)));
}

/** Deliver a worker HTTP_RESPONSE for the most recently posted request id. */
function respond(fields: Record<string, unknown>) {
    const id = lastPosted().id;
    self.dispatchEvent(new MessageEvent("message", { data: { type: "HTTP_RESPONSE", id, ...fields } }));
}

beforeEach(() => {
    postSpy = vi.spyOn(self, "postMessage").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe("BridgedRequestProvider.exec", () => {
    it("posts an HTTP_REQUEST and resolves with the parsed JSON body", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec<{ ok: boolean }>({ method: "GET", url: "http://x/api" } as ExecOpts);

        const posted = lastPosted();
        expect(posted.type).toBe("HTTP_REQUEST");
        expect(posted.request.method).toBe("GET");
        expect(posted.request.headers["Content-Type"]).toBe("application/json");

        respond({ status: 200, body: JSON.stringify({ ok: true }), headers: {} });
        await expect(promise).resolves.toEqual({ ok: true });
    });

    it("reports the request as sent once it is posted, before the response arrives", async () => {
        const provider = new BridgedRequestProvider();
        const onSent = vi.fn<() => void>();
        const promise = provider.exec<{ ok: boolean }>({ method: "GET", url: "http://x/api", proxy: null, timeout: 0, onSent });

        expect(onSent).toHaveBeenCalledTimes(1);
        expect(onSent.mock.invocationCallOrder[0]).toBeGreaterThan(postSpy.mock.invocationCallOrder[0]);
        respond({ status: 200, body: JSON.stringify({ ok: true }), headers: {} });
        await expect(promise).resolves.toEqual({ ok: true });
    });

    it("refuses a byte body without posting a request", async () => {
        const provider = new BridgedRequestProvider();
        await expect(provider.exec({ method: "PUT", url: "http://x/api", proxy: null, timeout: 0, body: new Uint8Array([ 1 ]) }))
            .rejects.toThrow(/Binary request bodies are not supported/);
        expect(postSpy).not.toHaveBeenCalled();
    });

    it("asks for a bytes response as binary and decodes it, with null for a 404 and the status of any other error", async () => {
        const provider = new BridgedRequestProvider();
        const opts = { method: "GET", url: "http://x/api/sync/blobs/b1", responseType: "bytes", proxy: null, timeout: 0 } as ExecOpts;

        const bytes = provider.exec<Uint8Array>(opts);
        expect(lastPosted().request.responseType).toBe("arraybuffer");
        respond({ status: 200, body: btoa(String.fromCharCode(0, 255, 7)) });
        expect([ ...await bytes ]).toEqual([ 0, 255, 7 ]);

        const missing = provider.exec(opts);
        respond({ status: 404, body: "" });
        await expect(missing).resolves.toBeNull();

        const failing = provider.exec(opts);
        respond({ status: 502 });
        await expect(failing).rejects.toMatchObject({ name: "RequestStatusError", status: 502 });

        const empty = provider.exec<Uint8Array>(opts);
        respond({ status: 200 });
        expect([ ...await empty ]).toEqual([]);
    });

    it("bounds a request with only an idle timeout by that timeout, as it reports no progress", async () => {
        vi.useFakeTimers();
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "GET", url: "http://x", timeout: 0, idleTimeout: 100 } as ExecOpts);
        const rejection = expect(promise).rejects.toThrow("timeout after 100ms");
        vi.advanceTimersByTime(100);
        await rejection;
    });

    it("returns null for an empty 204 body", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "GET", url: "http://x" } as ExecOpts);
        respond({ status: 204, body: "" });
        await expect(promise).resolves.toBeNull();
    });

    it("forwards the cookie jar header and captures set-cookie from the response", async () => {
        const provider = new BridgedRequestProvider();
        const cookieJar = { header: "session=abc" };
        const promise = provider.exec({ method: "GET", url: "http://x", cookieJar } as unknown as ExecOpts);

        expect(lastPosted().request.headers["Cookie"]).toBe("session=abc");

        respond({ status: 200, body: "{}", headers: { "set-cookie": "session=def" } });
        await promise;
        expect(cookieJar.header).toBe("session=def");
    });

    it("adds auth, multi-page and serialized-body fields", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({
            proxy: null,
            timeout: 0,
            method: "POST",
            url: "http://x",
            auth: { password: "pw", totpToken: "123456" },
            body: { a: 1 },
            paging: { pageCount: 2, pageIndex: 0, requestId: "r" }
        });

        const posted = lastPosted();
        expect(posted.request.headers["trilium-cred"]).toBe(btoa("dummy:pw"));
        expect(posted.request.headers["trilium-totp"]).toBe("123456");
        expect(posted.request.headers["Content-Type"]).toBe("text/plain");
        expect(posted.request.body).toBe(JSON.stringify({ a: 1 }));

        respond({ status: 200, body: "{}" });
        await promise;
    });

    it("encodes a non-ASCII password in trilium-cred as UTF-8, as the server decodes it", async () => {
        const provider = new BridgedRequestProvider();
        for (const password of [ "heslo-é", "heslo-ěšč" ]) {
            const promise = provider.exec({
                proxy: null, timeout: 0, method: "POST", url: "http://x", auth: { password }
            });
            expect(decodeCredHeader(lastPosted().request.headers["trilium-cred"])).toBe(`dummy:${password}`);
            respond({ status: 200, body: "{}" });
            await promise;
        }
    });

    it("throws with the error message from a non-2xx JSON body", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "GET", url: "http://x" } as ExecOpts);
        respond({ status: 500, body: JSON.stringify({ message: "server boom" }) });
        await expect(promise).rejects.toThrow("server boom");
    });

    it("throws with truncated raw text when the error body is not JSON", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "GET", url: "http://x" } as ExecOpts);
        respond({ status: 400, body: "not json" });
        await expect(promise).rejects.toThrow("400 GET http://x: not json");
    });

    it("passes a string body through unchanged", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "POST", url: "http://x", body: "raw-string" } as ExecOpts);
        expect(lastPosted().request.body).toBe("raw-string");
        respond({ status: 200, body: "{}" });
        await promise;
    });

    it("clears the timeout when a response resolves in time", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec<{ ok: boolean }>({ method: "GET", url: "http://x", timeout: 1000 } as ExecOpts);
        respond({ status: 200, body: JSON.stringify({ ok: true }) });
        await expect(promise).resolves.toEqual({ ok: true });
    });

    it("clears the timeout when the response carries an error", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "GET", url: "http://x", timeout: 1000 } as ExecOpts);
        respond({ error: "worker failed" });
        await expect(promise).rejects.toThrow("worker failed");
    });

    it("throws with an empty message when the error body has no message field", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "GET", url: "http://x" } as ExecOpts);
        respond({ status: 500, body: JSON.stringify({ code: "X" }) });
        await expect(promise).rejects.toThrow("500 GET");
    });

    it("handles a non-2xx response that has no body", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "GET", url: "http://x" } as ExecOpts);
        respond({ status: 500 });
        await expect(promise).rejects.toThrow("500 GET");
    });

    it("rejects when the worker reports an error", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "GET", url: "http://x" } as ExecOpts);
        respond({ error: "worker failed" });
        await expect(promise).rejects.toThrow("worker failed");
    });

    it("rejects with a timeout when no response arrives", async () => {
        vi.useFakeTimers();
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "GET", url: "http://x", timeout: 100 } as ExecOpts);
        const rejection = expect(promise).rejects.toThrow("timeout after 100ms");
        vi.advanceTimersByTime(100);
        await rejection;
    });

    it("ignores irrelevant or unknown-id messages", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec<{ ok: boolean }>({ method: "GET", url: "http://x" } as ExecOpts);

        self.dispatchEvent(new MessageEvent("message", { data: null }));
        self.dispatchEvent(new MessageEvent("message", { data: { type: "OTHER" } }));
        self.dispatchEvent(new MessageEvent("message", { data: { type: "HTTP_RESPONSE", id: "does-not-exist" } }));

        respond({ status: 200, body: JSON.stringify({ ok: true }) });
        await expect(promise).resolves.toEqual({ ok: true });
    });

    it("resolves via the structured-clone data field without re-parsing a body", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec<{ ok: boolean }>({ method: "GET", url: "http://x" } as ExecOpts);
        // Main thread delivers the already-parsed object as `data` (no `body`) — the worker
        // must use it directly rather than JSON.parse-ing a string.
        respond({ status: 201, data: { ok: true } });
        await expect(promise).resolves.toEqual({ ok: true });
    });

    it("reads the error message from a structured-clone data object on a non-2xx response", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "GET", url: "http://x" } as ExecOpts);
        respond({ status: 500, data: { message: "boom via data" } });
        await expect(promise).rejects.toThrow("500 GET http://x: boom via data");
    });

    it("falls back to an empty message when the structured-clone error data has no message field", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.exec({ method: "GET", url: "http://x" } as ExecOpts);
        respond({ status: 500, data: { code: "X" } });
        await expect(promise).rejects.toThrow("500 GET http://x:");
    });
});

describe("BridgedRequestProvider.getImage", () => {
    it("decodes a base64 body into an ArrayBuffer", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.getImage("http://x/img.png");

        expect(lastPosted().request.responseType).toBe("arraybuffer");

        respond({ status: 200, body: btoa("ABC") });
        const buffer = await promise;
        expect(Array.from(new Uint8Array(buffer))).toEqual([65, 66, 67]);
    });

    it("throws for a non-2xx image response", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.getImage("http://x/missing.png");
        respond({ status: 404, body: "" });
        await expect(promise).rejects.toThrow("404 GET");
    });
});

describe("BridgedRequestProvider.fetchResource", () => {
    it("asks the native side for the bytes and reports what they came under", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.fetchResource("https://example.com/p", {
            maxBytes: 1000,
            headers: { "user-agent": "TriliumNotes" }
        });

        expect(lastPosted().request).toMatchObject({
            method: "GET",
            url: "https://example.com/p",
            headers: { Range: "bytes=0-1000", "user-agent": "TriliumNotes" },
            responseType: "arraybuffer"
        });

        respond({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body: btoa("<html/>") });

        await expect(promise).resolves.toEqual({
            status: 200,
            ok: true,
            contentType: "text/html",
            bytes: new TextEncoder().encode("<html/>")
        });
    });

    it("asks the host for at most one byte past the ceiling, even for a media file", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.fetchResource("https://example.com/clip.mp4", {
            maxBytes: 10,
            headers: { Accept: "*/*" },
            prefixLength: () => 5
        });

        expect(lastPosted().request.headers).toEqual({ Range: "bytes=0-10", Accept: "*/*" });

        respond({
            status: 206, headers: { "content-type": "video/mp4" }, body: btoa("0123456789A")
        });
        await expect(promise).resolves.toMatchObject({
            status: 206, ok: true, bytes: new TextEncoder().encode("01234")
        });
    });

    it("asks with the method it is given", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.fetchResource("https://example.com/clip.mp4", {
            method: "HEAD", maxBytes: 0
        });

        expect(lastPosted().request.method).toBe("HEAD");
        respond({ status: 200, headers: {}, body: "" });
        await promise;
    });

    it("answers a non-2xx rather than throwing, the page having said something", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.fetchResource("https://example.com/gone", { maxBytes: 1000 });

        respond({ status: 404, headers: {}, body: btoa("nope") });

        await expect(promise).resolves.toMatchObject({ status: 404, ok: false, contentType: "" });
    });

    it("refuses an address before anything is posted for it", async () => {
        const provider = new BridgedRequestProvider();
        const posted = postSpy.mock.calls.length;

        await expect(provider.fetchResource("file:///etc/passwd", { maxBytes: 10 })).rejects.toThrow(/http and https/);
        expect(postSpy.mock.calls.length).toBe(posted);
    });

    it("cuts a body of a type read by its prefix, decoding only the start of it", async () => {
        const decode = vi.spyOn(globalThis, "atob");
        const provider = new BridgedRequestProvider();
        const promise = provider.fetchResource("https://example.com/clip.mp4", {
            maxBytes: 10,
            prefixLength: (contentType) => contentType === "video/mp4" ? 5 : undefined
        });

        respond({
            status: 200, headers: { "content-type": "video/mp4" }, body: btoa("0123456789".repeat(100))
        });

        await expect(promise).resolves.toMatchObject({
            contentType: "video/mp4", bytes: new TextEncoder().encode("01234")
        });
        expect(decode).toHaveBeenCalledExactlyOnceWith(btoa("012345"));
    });

    /**
     * The ceiling is checked on what arrived rather than on what is arriving — a native transport
     * hands over a whole response, so there is no stream to abandon. It still has to hold.
     */
    it("refuses a body over the ceiling once it is back", async () => {
        const provider = new BridgedRequestProvider();
        const promise = provider.fetchResource("https://example.com/big", { maxBytes: 10 });

        respond({ status: 200, headers: {}, body: btoa("x".repeat(50)) });

        await expect(promise).rejects.toThrow(/exceeds the 10 byte limit/);
    });

    /**
     * And refuses it *before* decoding, which is the part that matters. Decoding is where an
     * oversized body multiplies — atob builds a binary string and Uint8Array.from copies that again
     * — so a check running afterwards has already paid for what it is about to refuse.
     */
    it("refuses an oversized body without decoding it", async () => {
        const decode = vi.spyOn(globalThis, "atob");
        const provider = new BridgedRequestProvider();
        const promise = provider.fetchResource("https://example.com/big", { maxBytes: 10 });

        respond({ status: 200, headers: {}, body: btoa("x".repeat(5000)) });

        await expect(promise).rejects.toThrow(/exceeds the 10 byte limit/);
        expect(decode).not.toHaveBeenCalled();
    });

    it("measures the decoded size rather than the encoded one, at every padding", async () => {
        // Base64 runs 4/3 the size of what it carries, so measuring the encoded string would refuse
        // a 30-byte body against a 30-byte ceiling. The three lengths cover the three paddings.
        for (const length of [ 30, 29, 28 ]) {
            const provider = new BridgedRequestProvider();
            const promise = provider.fetchResource("https://example.com/exact", { maxBytes: 30 });

            respond({ status: 200, headers: {}, body: btoa("x".repeat(length)) });

            await expect(promise).resolves.toMatchObject({
                bytes: new Uint8Array(length).fill("x".charCodeAt(0))
            });
        }
    });
});

describe("BridgedRequestProvider.fetchResource without a body", () => {
    it("answers empty bytes whether or not the type is read by its prefix", async () => {
        for (const prefixLength of [ undefined, () => 5 ]) {
            const provider = new BridgedRequestProvider();
            const promise = provider.fetchResource("https://example.com/empty", { maxBytes: 10, prefixLength });

            respond({ status: 204, headers: {} });

            await expect(promise).resolves.toEqual({ status: 204, ok: true, contentType: "", bytes: new Uint8Array(0) });
        }
    });
});

describe("BridgedRequestProvider.fetchApi", () => {
    it("goes around the bridge to the WebView's fetch, after validating the URL", async () => {
        const response = new Response("{}");
        const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
        const provider = new BridgedRequestProvider();
        const init = { method: "POST", body: "{}" };

        await expect(provider.fetchApi("https://api.example.com/v1/chat", init, { allowPrivateNetwork: true }))
            .resolves.toBe(response);
        expect(fetchSpy).toHaveBeenCalledWith("https://api.example.com/v1/chat", init);
        expect(postSpy).not.toHaveBeenCalled();

        await expect(provider.fetchApi("file:///etc/passwd", {}, { allowPrivateNetwork: true }))
            .rejects.toThrow(/http and https/);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
});
