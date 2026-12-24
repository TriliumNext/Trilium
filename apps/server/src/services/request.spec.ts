import dns from "node:dns";
import { EventEmitter } from "node:events";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Handler = (e: any) => void;

interface FakeResponse {
    statusCode: number;
    statusMessage: string;
    headers: Record<string, any>;
    on(event: string, cb: Handler): FakeResponse;
    emitData(chunk: Buffer): void;
    emitEnd(): void;
    emitError(err: Error): void;
}

interface FakeRequest {
    opts: any;
    endPayload: string | undefined;
    on(event: string, cb: Handler): FakeRequest;
    end(payload?: string): void;
    triggerError(err: any): void;
    triggerAbort(err: any): void;
    triggerResponse(response: FakeResponse): void;
    triggerFinish(): void;
    /** How often the provider aborted the request. */
    aborted: number;
    abort(): void;
}

/**
 * Shared mock state + fake http/https modules. Each `request()` call pushes a
 * FakeRequest whose registered handlers can be driven by the test to simulate
 * "response", "error" and "abort" events. Everything lives inside `vi.hoisted`
 * so the (hoisted) `vi.mock` factories can reference it.
 */
const { state, fakeHttp, fakeHttps, makeResponse, HttpProxyAgent, HttpsProxyAgent, getLogMock, getSyncProxyMock } =
    vi.hoisted(() => {
        const state: {
            requests: FakeRequest[];
            onEnd: ((req: FakeRequest) => void) | null;
        } = { requests: [], onEnd: null };

        /**
         * Backed by a real EventEmitter so that `emitError` reproduces Node's
         * semantics faithfully: an "error" event with no listener is rethrown.
         */
        function makeResponse(
            statusCode: number,
            statusMessage: string,
            headers: Record<string, any> = {}
        ): FakeResponse {
            const emitter = new EventEmitter();
            return {
                statusCode,
                statusMessage,
                headers,
                on(event, cb) {
                    emitter.on(event, cb);
                    return this;
                },
                emitData(chunk) {
                    emitter.emit("data", chunk);
                },
                emitEnd() {
                    emitter.emit("end", undefined);
                },
                emitError(err) {
                    emitter.emit("error", err);
                }
            };
        }

        function makeRequest(opts: any): FakeRequest {
            const handlers: Record<string, Handler> = {};
            const req: FakeRequest = {
                opts,
                endPayload: undefined,
                on(event, cb) {
                    handlers[event] = cb;
                    return req;
                },
                end(payload) {
                    req.endPayload = payload;
                    state.onEnd?.(req);
                },
                triggerError: (err) => handlers["error"]?.(err),
                triggerAbort: (err) => handlers["abort"]?.(err),
                triggerResponse: (response) => handlers["response"]?.(response),
                triggerFinish: () => handlers["finish"]?.(undefined),
                aborted: 0,
                abort() {
                    req.aborted++;
                }
            };
            state.requests.push(req);
            return req;
        }

        const fakeHttp = { request: vi.fn((opts: any) => makeRequest(opts)) };
        const fakeHttps = { request: vi.fn((opts: any) => makeRequest(opts)) };

        const HttpProxyAgent = vi.fn(function (this: any, proxy: string) {
            this.proxy = proxy;
            this.kind = "http";
        });
        const HttpsProxyAgent = vi.fn(function (this: any, proxy: string) {
            this.proxy = proxy;
            this.kind = "https";
        });

        return {
            state,
            fakeHttp,
            fakeHttps,
            makeResponse,
            HttpProxyAgent,
            HttpsProxyAgent,
            getLogMock: { error: vi.fn(), info: vi.fn() },
            getSyncProxyMock: vi.fn(() => null as string | null)
        };
    });

const safeFetch = vi.hoisted(() => vi.fn());

vi.mock("./safe_fetch.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("./safe_fetch.js")>(),
    safeFetch
}));
vi.mock("http", () => fakeHttp);
vi.mock("https", () => fakeHttps);
vi.mock("http-proxy-agent", () => ({ HttpProxyAgent }));
vi.mock("https-proxy-agent", () => ({ HttpsProxyAgent }));
vi.mock("@triliumnext/core", () => ({
    getLog: () => getLogMock,
    sync_options: { getSyncProxy: getSyncProxyMock },
    // safe_fetch, reached through getImage's address validation, raises this one.
    ValidationError: class ValidationError extends Error {}
}));

import type { ExecOpts } from "@triliumnext/core";

import NodeRequestProvider, { IMAGE_TIMEOUT_MS, MAX_IMAGE_BYTES } from "./request.js";

function baseOpts(overrides: Partial<ExecOpts> = {}): any {
    return {
        method: "GET",
        url: "http://sync.example.com:8080/api/sync",
        proxy: null,
        timeout: 1000,
        ...overrides
    };
}

describe("NodeRequestProvider.exec", () => {
    let provider: NodeRequestProvider;

    beforeEach(() => {
        provider = new NodeRequestProvider();
        state.requests = [];
        state.onEnd = null;
        fakeHttp.request.mockClear();
        fakeHttps.request.mockClear();
        HttpProxyAgent.mockClear();
        HttpsProxyAgent.mockClear();
        getLogMock.error.mockClear();
        getLogMock.info.mockClear();
        getSyncProxyMock.mockReturnValue(null);
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    it("selects the http client and resolves parsed JSON on 200", async () => {
        state.onEnd = (req) => {
            const res = makeResponse(200, "OK");
            req.triggerResponse(res);
            res.emitData(Buffer.from('{"foo":'));
            res.emitData(Buffer.from('"bar"}'));
            res.emitEnd();
        };

        const result = await provider.exec<{ foo: string }>(baseOpts());
        expect(result).toEqual({ foo: "bar" });
        expect(fakeHttp.request).toHaveBeenCalledTimes(1);
        const sent = fakeHttp.request.mock.calls[0][0] as any;
        expect(sent.host).toBe("sync.example.com");
        expect(sent.port).toBe("8080");
        expect(sent.headers["Content-Type"]).toBe("application/json");
        expect(sent.cache).toBe("no-store");
    });

    it("reports the request as sent once it has been written, not when it is ended", async () => {
        const onSent = vi.fn();
        let ended = 0;
        state.onEnd = () => { ended++; };
        const result = provider.exec<{ ok: boolean }>(baseOpts({ onSent }));
        await vi.waitFor(() => expect(ended).toBe(1));
        const [ req ] = state.requests;
        expect(onSent).not.toHaveBeenCalled();

        req.triggerFinish();
        expect(onSent).toHaveBeenCalledTimes(1);

        const res = makeResponse(200, "OK");
        req.triggerResponse(res);
        res.emitData(Buffer.from('{"ok":true}'));
        res.emitEnd();
        await expect(result).resolves.toEqual({ ok: true });
    });

    it("sends a byte body as is, as application/octet-stream, on any page", async () => {
        state.onEnd = (req) => {
            const res = makeResponse(204, "No Content");
            req.triggerResponse(res);
            res.emitEnd();
        };

        await provider.exec(baseOpts({ method: "PUT", body: new Uint8Array([ 1, 2, 255 ]), paging: { pageIndex: 1, pageCount: 3, requestId: "r1" } }));

        const [ req ] = state.requests;
        expect(req.opts.headers["Content-Type"]).toBe("application/octet-stream");
        expect([ ...(req.endPayload as unknown as Uint8Array) ]).toEqual([ 1, 2, 255 ]);
    });

    it("selects the https client based on the URL scheme", async () => {
        state.onEnd = (req) => {
            const res = makeResponse(204, "No Content");
            req.triggerResponse(res);
            res.emitEnd();
        };

        const result = await provider.exec(baseOpts({ url: "https://sync.example.com/x" }));
        expect(result).toBeNull(); // empty body → null
        expect(fakeHttps.request).toHaveBeenCalledTimes(1);
    });

    it("throws for an unrecognized protocol", async () => {
        await expect(provider.exec(baseOpts({ url: "ftp://example.com/x" }))).rejects.toThrow(
            /Unrecognized protocol/
        );
    });

    it("sends paging headers (text/plain) when pageCount > 1 and stores response cookies", async () => {
        const cookieJar = { header: "sid=1" };
        state.onEnd = (req) => {
            const res = makeResponse(201, "Created", { "set-cookie": "sid=2" });
            req.triggerResponse(res);
            res.emitData(Buffer.from("null"));
            res.emitEnd();
        };

        await provider.exec(
            baseOpts({
                method: "POST",
                body: { a: 1 },
                cookieJar,
                auth: { password: "secret", totpToken: "123456" },
                paging: { pageCount: 3, pageIndex: 1, requestId: "req-1" }
            })
        );

        const sent = state.requests[0].opts;
        expect(sent.headers["Content-Type"]).toBe("text/plain");
        expect(sent.headers["pageCount"]).toBe(3);
        expect(sent.headers["Cookie"]).toBe("sid=1");
        // auth header is base64 of dummy:secret
        expect(sent.headers["trilium-cred"]).toBe(Buffer.from("dummy:secret").toString("base64"));
        expect(sent.headers["trilium-totp"]).toBe("123456");
        // body object serialized
        expect(state.requests[0].endPayload).toBe(JSON.stringify({ a: 1 }));
        // response set-cookie stored back into the jar
        expect(cookieJar.header).toBe("sid=2");
    });

    it("passes a string body through unchanged and defaults the cookie header to empty", async () => {
        state.onEnd = (req) => {
            const res = makeResponse(200, "OK");
            req.triggerResponse(res);
            res.emitData(Buffer.from(""));
            res.emitEnd();
        };

        await provider.exec(baseOpts({ method: "POST", body: "raw-string", auth: { password: "secret" } }));
        expect(state.requests[0].endPayload).toBe("raw-string");
        expect(state.requests[0].opts.headers["Cookie"]).toBe("");
        // Credentials without a TOTP token send no trilium-totp header.
        expect(state.requests[0].opts.headers["trilium-cred"]).toBe(Buffer.from("dummy:secret").toString("base64"));
        expect(state.requests[0].opts.headers).not.toHaveProperty("trilium-totp");
    });

    it("rejects on a request error", async () => {
        state.onEnd = (req) => req.triggerError(new Error("ECONNRESET"));
        await expect(provider.exec(baseOpts())).rejects.toThrow(/ECONNRESET/);
    });

    it("rejects and logs when a successful response body is not valid JSON", async () => {
        state.onEnd = (req) => {
            const res = makeResponse(200, "OK");
            req.triggerResponse(res);
            res.emitData(Buffer.from("not json"));
            res.emitEnd();
        };

        await expect(provider.exec(baseOpts())).rejects.toThrow(/failed/);
        expect(getLogMock.error).toHaveBeenCalled();
    });

    it("asks for brotli or gzip and decodes either, for JSON and for bytes", async () => {
        const json = Buffer.from(JSON.stringify({ hello: "x".repeat(2000) }));
        const binary = Buffer.from([ 0, 255, 1, 254 ]);
        const answer = (encoding: string, body: Buffer) => {
            state.onEnd = (req) => {
                const res = makeResponse(200, "OK", { "content-encoding": encoding });
                req.triggerResponse(res);
                res.emitData(body);
                res.emitEnd();
            };
        };

        answer("br", zlib.brotliCompressSync(json));
        expect(await provider.exec(baseOpts())).toEqual({ hello: "x".repeat(2000) });
        expect((fakeHttp.request.mock.calls[0][0] as any).headers["Accept-Encoding"]).toBe("br, gzip");

        answer("gzip", zlib.gzipSync(json));
        expect(await provider.exec(baseOpts())).toEqual({ hello: "x".repeat(2000) });

        answer("br", zlib.brotliCompressSync(binary));
        expect([ ...await provider.exec<Uint8Array>(baseOpts({ responseType: "bytes" })) ]).toEqual([ ...binary ]);

        answer("compress", json);
        await expect(provider.exec(baseOpts())).rejects.toThrow(/Unsupported Content-Encoding 'compress'/);
    });

    it("leaves the body to a client that decodes it itself, and asks for no encoding", async () => {
        class DecodingProvider extends NodeRequestProvider {
            protected override decodesContentEncoding() {
                return true;
            }
        }
        state.onEnd = (req) => {
            const res = makeResponse(200, "OK", { "content-encoding": "br" });
            req.triggerResponse(res);
            res.emitData(Buffer.from('{"decoded":true}'));
            res.emitEnd();
        };

        expect(await new DecodingProvider().exec(baseOpts())).toEqual({ decoded: true });
        expect((fakeHttp.request.mock.calls[0][0] as any).headers).not.toHaveProperty("Accept-Encoding");
    });

    it("decompresses the body on the thread pool as it arrives, and rejects a corrupt one", async () => {
        const json = Buffer.from(JSON.stringify({ hello: "x".repeat(20_000) }));
        const answer = (encoding: string, body: Buffer) => {
            state.onEnd = (req) => {
                const res = makeResponse(200, "OK", { "content-encoding": encoding });
                req.triggerResponse(res);
                const third = Math.ceil(body.length / 3);
                for (let start = 0; start < body.length; start += third) {
                    res.emitData(body.subarray(start, start + third));
                }
                res.emitEnd();
            };
        };
        const syncDecoders = [ vi.spyOn(zlib, "brotliDecompressSync"), vi.spyOn(zlib, "gunzipSync"), vi.spyOn(zlib, "inflateSync") ];

        for (const [ encoding, body ] of [ [ "br", zlib.brotliCompressSync(json) ], [ "gzip", zlib.gzipSync(json) ], [ "deflate", zlib.deflateSync(json) ] ] as const) {
            answer(encoding, body);
            expect(await provider.exec(baseOpts())).toEqual({ hello: "x".repeat(20_000) });
        }
        for (const decoder of syncDecoders) {
            expect(decoder).not.toHaveBeenCalled();
        }

        answer("br", Buffer.from("not brotli"));
        await expect(provider.exec(baseOpts())).rejects.toThrow(/^Request to GET http:\/\/sync\.example\.com:8080\/api\/sync failed/);
    });

    it("resolves raw bytes for 200 and null for 404 in bytes mode, and still rejects other statuses", async () => {
        const answer = (status: number, message: string, body: Buffer) => {
            state.onEnd = (req) => {
                const res = makeResponse(status, message);
                req.triggerResponse(res);
                res.emitData(body.subarray(0, 2));
                res.emitData(body.subarray(2));
                res.emitEnd();
            };
        };

        answer(200, "OK", Buffer.from([ 0, 255, 123, 34 ]));
        const bytes = await provider.exec<Uint8Array>(baseOpts({ responseType: "bytes" }));
        expect([ ...bytes ]).toEqual([ 0, 255, 123, 34 ]);

        answer(404, "Not Found", Buffer.from("missing"));
        expect(await provider.exec(baseOpts({ responseType: "bytes" }))).toBeNull();

        answer(500, "Internal Server Error", Buffer.from('{"message":"boom"}'));
        await expect(provider.exec(baseOpts({ responseType: "bytes" }))).rejects.toThrow(/500 Internal Server Error boom/);
    });

    it("rejects an unwanted status with a RequestStatusError that carries it", async () => {
        state.onEnd = (req) => {
            const res = makeResponse(502, "Bad Gateway");
            req.triggerResponse(res);
            res.emitData(Buffer.from('{"message":"upstream down"}'));
            res.emitEnd();
        };

        await expect(provider.exec(baseOpts({ responseType: "bytes" }))).rejects.toMatchObject({
            name: "RequestStatusError",
            status: 502,
            message: expect.stringMatching(/502 Bad Gateway upstream down/)
        });
    });

    describe("idleTimeout", () => {
        beforeEach(() => vi.useFakeTimers());
        afterEach(() => vi.useRealTimers());

        it("lets a body take longer than the idle timeout while data keeps arriving", async () => {
            let res: FakeResponse | undefined;
            state.onEnd = (req) => {
                res = makeResponse(200, "OK");
                req.triggerResponse(res);
            };

            const promise = provider.exec<Uint8Array>(baseOpts({ responseType: "bytes", idleTimeout: 1000 }));
            await vi.advanceTimersByTimeAsync(0);
            for (const byte of [ 1, 2, 3 ]) {
                await vi.advanceTimersByTimeAsync(900);
                res?.emitData(Buffer.from([ byte ]));
            }
            res?.emitEnd();

            expect([ ...await promise ]).toEqual([ 1, 2, 3 ]);
            expect(state.requests[0].aborted).toBe(0);
        });

        it("rejects with a RequestStallError and tears the request down once the body stops arriving", async () => {
            let res: FakeResponse | undefined;
            state.onEnd = (req) => {
                res = makeResponse(200, "OK");
                req.triggerResponse(res);
            };

            const promise = provider.exec(baseOpts({ responseType: "bytes", idleTimeout: 1000 }));
            const rejection = expect(promise).rejects.toMatchObject({ name: "RequestStallError" });
            await vi.advanceTimersByTimeAsync(500);
            res?.emitData(Buffer.from([ 1 ]));
            await vi.advanceTimersByTimeAsync(1001);

            await rejection;
            expect(state.requests[0].aborted).toBe(1);
        });

        it("counts the wait for the response headers as a stall too", async () => {
            state.onEnd = () => {};

            const promise = provider.exec(baseOpts({ idleTimeout: 1000 }));
            const rejection = expect(promise).rejects.toMatchObject({ name: "RequestStallError" });
            await vi.advanceTimersByTimeAsync(1001);

            await rejection;
            expect(state.requests[0].aborted).toBe(1);
        });

        it("destroys a stalled request that has no abort(), as Node's ClientRequest prefers", async () => {
            const destroy = vi.fn();
            state.onEnd = (req) => Object.assign(req, { abort: undefined, destroy });

            const promise = provider.exec(baseOpts({ idleTimeout: 1000 }));
            const rejection = expect(promise).rejects.toMatchObject({ name: "RequestStallError" });
            await vi.advanceTimersByTimeAsync(1001);

            await rejection;
            expect(destroy).toHaveBeenCalledOnce();
        });
    });

    it("rejects non-2xx responses using the JSON error message", async () => {
        state.onEnd = (req) => {
            const res = makeResponse(400, "Bad Request");
            req.triggerResponse(res);
            res.emitData(Buffer.from('{"message":"nope"}'));
            res.emitEnd();
        };

        await expect(provider.exec(baseOpts())).rejects.toThrow(/400 Bad Request nope/);
    });

    it("rejects non-2xx responses with an empty message when JSON has no message field", async () => {
        state.onEnd = (req) => {
            const res = makeResponse(403, "Forbidden");
            req.triggerResponse(res);
            res.emitData(Buffer.from("{}"));
            res.emitEnd();
        };

        const err = await provider.exec(baseOpts()).catch((e: Error) => e);
        // trailing space because the empty error message is appended
        expect((err as Error).message).toContain("403 Forbidden ");
    });

    it("rejects non-2xx responses falling back to a truncated body when not JSON", async () => {
        const longBody = "x".repeat(200);
        state.onEnd = (req) => {
            const res = makeResponse(500, "Server Error");
            req.triggerResponse(res);
            res.emitData(Buffer.from(longBody));
            res.emitEnd();
        };

        const err = await provider.exec(baseOpts()).catch((e: Error) => e);
        expect((err as Error).message).toContain("500 Server Error");
        expect((err as Error).message).toContain("x".repeat(100));
        expect((err as Error).message).not.toContain("x".repeat(101));
    });

    it("does not store cookies when the response has no set-cookie header", async () => {
        const cookieJar = { header: "sid=keep" };
        state.onEnd = (req) => {
            const res = makeResponse(200, "OK");
            req.triggerResponse(res);
            res.emitData(Buffer.from("null"));
            res.emitEnd();
        };
        await provider.exec(baseOpts({ cookieJar }));
        expect(cookieJar.header).toBe("sid=keep");
    });

    describe("proxy handling", () => {
        it("builds an HttpProxyAgent for http URLs with a proxy", async () => {
            state.onEnd = (req) => {
                const res = makeResponse(200, "OK");
                req.triggerResponse(res);
                res.emitData(Buffer.from("null"));
                res.emitEnd();
            };
            await provider.exec(baseOpts({ proxy: "http://proxy:3128" }));
            expect(HttpProxyAgent).toHaveBeenCalledWith("http://proxy:3128");
            expect(state.requests[0].opts.agent).toBeInstanceOf(HttpProxyAgent);
        });

        it("builds an HttpsProxyAgent for https URLs with a proxy", async () => {
            state.onEnd = (req) => {
                const res = makeResponse(200, "OK");
                req.triggerResponse(res);
                res.emitData(Buffer.from("null"));
                res.emitEnd();
            };
            await provider.exec(
                baseOpts({ url: "https://sync.example.com/x", proxy: "http://proxy:3128" })
            );
            expect(HttpsProxyAgent).toHaveBeenCalledWith("http://proxy:3128");
        });

        it("resets the special 'noproxy' value to no proxy agent", async () => {
            state.onEnd = (req) => {
                const res = makeResponse(200, "OK");
                req.triggerResponse(res);
                res.emitData(Buffer.from("null"));
                res.emitEnd();
            };
            await provider.exec(baseOpts({ proxy: "noproxy" }));
            expect(HttpProxyAgent).not.toHaveBeenCalled();
            expect(state.requests[0].opts.agent).toBeNull();
        });

        it("ignores a proxy when the target URL protocol is unsupported", async () => {
            // getProxyAgent parses the url; a non-http(s) protocol yields no agent.
            // getClient runs first and rejects unsupported protocols, so assert there.
            await expect(
                provider.exec(baseOpts({ url: "ftp://example.com/x", proxy: "http://proxy:3128" }))
            ).rejects.toThrow(/Unrecognized protocol/);
        });
    });

    describe("cookie jar handling (#10548)", () => {
        it("replays a multi-Set-Cookie response as a single string of name=value pairs", async () => {
            // A reverse proxy (LB affinity, CDN) can add its own cookie next to trilium.sid.
            state.onEnd = (req) => {
                const first = state.requests.length === 1;
                const headers = first ? {
                    "set-cookie": [
                        "ws-server=affinity|123; Expires=Sun, 19-Jul-26 15:08:52 GMT; Max-Age=86400; Path=/; Secure; HttpOnly",
                        "trilium.sid=s%3Aabc.def; Path=/; Expires=Sat, 08 Aug 2026 13:18:40 GMT; HttpOnly; SameSite=Lax"
                    ]
                } : {};
                const res = makeResponse(200, "OK", headers);
                req.triggerResponse(res);
                res.emitData(Buffer.from("null"));
                res.emitEnd();
            };

            const cookieJar = {};
            await provider.exec(baseOpts({ cookieJar }));
            await provider.exec(baseOpts({ cookieJar }));

            // The jar must hold ONE plain string of name=value pairs. Replaying the raw
            // Set-Cookie array breaks the desktop: Electron's `net` joins array header
            // values with a bare comma, merging "…HttpOnly,trilium.sid=…" into a junk
            // cookie name, so the sync server loses the session ("Logged in session not
            // found"). Attributes (Path, Expires, …) must be stripped — the server would
            // otherwise parse them as bogus cookies.
            expect(state.requests[1].opts.headers["Cookie"]).toBe(
                "ws-server=affinity|123; trilium.sid=s%3Aabc.def"
            );
        });

        it("merges newly set cookies into the jar instead of replacing it", async () => {
            // First response establishes the session; a later response that sets only the
            // proxy's cookie must not wipe trilium.sid from the jar.
            state.onEnd = (req) => {
                const perCall: (string[] | undefined)[] = [
                    ["trilium.sid=s%3Aabc.def; Path=/; HttpOnly; SameSite=Lax"],
                    ["ws-server=affinity|123; Path=/; Secure; HttpOnly"],
                    undefined
                ];
                const setCookie = perCall[state.requests.length - 1];
                const res = makeResponse(200, "OK", setCookie ? { "set-cookie": setCookie } : {});
                req.triggerResponse(res);
                res.emitData(Buffer.from("null"));
                res.emitEnd();
            };

            const cookieJar = {};
            await provider.exec(baseOpts({ cookieJar }));
            await provider.exec(baseOpts({ cookieJar }));
            await provider.exec(baseOpts({ cookieJar }));

            expect(state.requests[2].opts.headers["Cookie"]).toBe(
                "trilium.sid=s%3Aabc.def; ws-server=affinity|123"
            );
        });

        it("updates an existing cookie's value in place", async () => {
            // e.g. express-session regenerating the session id must replace, not duplicate.
            state.onEnd = (req) => {
                const perCall: (string[] | undefined)[] = [
                    ["trilium.sid=s%3Aold.sig; Path=/; HttpOnly"],
                    ["trilium.sid=s%3Anew.sig; Path=/; HttpOnly"],
                    undefined
                ];
                const setCookie = perCall[state.requests.length - 1];
                const res = makeResponse(200, "OK", setCookie ? { "set-cookie": setCookie } : {});
                req.triggerResponse(res);
                res.emitData(Buffer.from("null"));
                res.emitEnd();
            };

            const cookieJar = {};
            await provider.exec(baseOpts({ cookieJar }));
            await provider.exec(baseOpts({ cookieJar }));
            await provider.exec(baseOpts({ cookieJar }));

            expect(state.requests[2].opts.headers["Cookie"]).toBe("trilium.sid=s%3Anew.sig");
        });
    });

    it("rejects if the client throws synchronously while preparing the request", async () => {
        fakeHttp.request.mockImplementationOnce(() => {
            throw new Error("boom-prepare");
        });
        await expect(provider.exec(baseOpts())).rejects.toThrow(/boom-prepare/);
    });

    it("rejects rather than rethrowing when the response stream fails mid-body", async () => {
        let delivered: FakeResponse | undefined;
        state.onEnd = (req) => {
            const res = makeResponse(200, "OK");
            delivered = res;
            req.triggerResponse(res);
            res.emitData(Buffer.from('{"partial":'));
        };

        const promise = provider.exec(baseOpts());
        await vi.waitFor(() => expect(delivered).toBeDefined());
        const response = delivered;
        if (!response) throw new Error("the response was never delivered");

        // Electron's `net` reports a mid-body failure (a connection reset, an HTTP/3
        // stream error) by destroying the response stream, which emits "error" on it.
        // With no listener, Node rethrows — surfacing in the Electron main process as
        // "A JavaScript error occurred in the main process".
        expect(() => response.emitError(new Error("net::ERR_CONNECTION_RESET"))).not.toThrow();
        await expect(promise).rejects.toThrow(/ERR_CONNECTION_RESET/);
    });
});

describe("NodeRequestProvider.getImage", () => {
    let provider: NodeRequestProvider;

    beforeEach(() => {
        provider = new NodeRequestProvider();
        state.requests = [];
        state.onEnd = null;
        fakeHttp.request.mockClear();
        getSyncProxyMock.mockReturnValue(null);
        // Every image URL is resolved before it is fetched, so the hostnames used throughout have
        // to resolve to something — and to something public, or the download is refused.
        vi.spyOn(dns.promises, "lookup").mockResolvedValue([
            { address: "93.184.216.34", family: 4 }
        ] as unknown as dns.LookupAddress);
    });

    describe("address validation", () => {
        /** The bytes an allowed download would have produced, so a leak would be visible. */
        const respondWithBytes = (req: FakeRequest) => {
            const res = makeResponse(200, "OK");
            req.triggerResponse(res);
            res.emitData(Buffer.from([1, 2, 3]));
            res.emitEnd();
        };

        it("refuses an address inside the network the server itself sits on", async () => {
            state.onEnd = respondWithBytes;

            for (const imageUrl of [
                "http://127.0.0.1/pic.png",
                "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
                "http://10.0.0.1/pic.png",
                "http://192.168.1.1/pic.png",
                "http://172.16.0.1/pic.png",
                "http://[::1]/pic.png"
            ]) {
                await expect(provider.getImage(imageUrl)).rejects.toThrow(/private\/internal/);
            }

            // Refused before anything is sent: the request must not be what discovers the problem.
            expect(state.requests).toHaveLength(0);
        });

        it("refuses a hostname that resolves into that network, however public it looks", async () => {
            vi.spyOn(dns.promises, "lookup").mockResolvedValue([
                { address: "127.0.0.1", family: 4 }
            ] as unknown as dns.LookupAddress);
            state.onEnd = respondWithBytes;

            await expect(provider.getImage("http://images.example.com/pic.png"))
                .rejects.toThrow(/private\/internal/);
            expect(state.requests).toHaveLength(0);
        });

        it("connects only to the address it validated, so a second lookup cannot redirect it", async () => {
            state.onEnd = respondWithBytes;
            await provider.getImage("http://images.example.com/pic.png");

            // The connection resolves the hostname through this, rather than asking DNS again —
            // which is what a rebinding answer would otherwise get to reply to.
            const lookup = state.requests[0].opts.lookup;
            expect(typeof lookup).toBe("function");

            const resolved = await new Promise((resolve, reject) => {
                lookup("images.example.com", { all: true }, (err: Error | null, addresses: unknown) =>
                    err ? reject(err) : resolve(addresses));
            });
            expect(resolved).toEqual([{ address: "93.184.216.34", family: 4 }]);
        });

        it("refuses a URL that is not http(s), or that carries credentials", async () => {
            state.onEnd = respondWithBytes;

            await expect(provider.getImage("file:///etc/passwd")).rejects.toThrow(/http and https/);
            await expect(provider.getImage("ftp://example.com/pic.png")).rejects.toThrow(/http and https/);
            await expect(provider.getImage("not-a-url")).rejects.toThrow(/Invalid URL/);
            await expect(provider.getImage("http://user:secret@example.com/pic.png"))
                .rejects.toThrow(/credentials/);
            expect(state.requests).toHaveLength(0);
        });
    });

    it("downloads image bytes and resolves an ArrayBuffer", async () => {
        const bytes = Buffer.from([1, 2, 3, 4]);
        state.onEnd = (req) => {
            const res = makeResponse(200, "OK");
            req.triggerResponse(res);
            res.emitData(bytes);
            res.emitEnd();
        };

        const result = await provider.getImage("http://img.example.com/pic.png");
        expect(Buffer.from(result)).toEqual(bytes);
    });

    it("uses the configured sync proxy", async () => {
        getSyncProxyMock.mockReturnValue("http://proxy:3128");
        state.onEnd = (req) => {
            const res = makeResponse(200, "OK");
            req.triggerResponse(res);
            res.emitData(Buffer.from([0]));
            res.emitEnd();
        };
        await provider.getImage("http://img.example.com/pic.png");
        expect(HttpProxyAgent).toHaveBeenCalledWith("http://proxy:3128");
    });

    it("treats the 'noproxy' sync proxy value as no proxy", async () => {
        getSyncProxyMock.mockReturnValue("noproxy");
        state.onEnd = (req) => {
            const res = makeResponse(200, "OK");
            req.triggerResponse(res);
            res.emitData(Buffer.from([0]));
            res.emitEnd();
        };
        await provider.getImage("http://img.example.com/pic.png");
        expect(state.requests[0].opts.agent).toBeNull();
    });

    it("rejects non-2xx image responses, and cancels the rest of them", async () => {
        state.onEnd = (req) => {
            const res = makeResponse(404, "Not Found");
            req.triggerResponse(res);
            res.emitData(Buffer.from([1, 2, 3]));
            res.emitEnd();
        };
        await expect(provider.getImage("http://img.example.com/missing.png")).rejects.toThrow(
            /404 Not Found/
        );
        expect(state.requests[0].aborted).toBe(1);
    });

    it("cancels a picture that is larger than the limit, announced or not", async () => {
        const half = Buffer.alloc(MAX_IMAGE_BYTES / 2);
        const respond = (headers: Record<string, string>, chunks: Buffer[]) => (req: FakeRequest) => {
            const res = makeResponse(200, "OK", headers);
            req.triggerResponse(res);
            for (const chunk of chunks) res.emitData(chunk);
            res.emitEnd();
        };

        state.onEnd = respond({ "content-length": String(MAX_IMAGE_BYTES + 1) }, [ Buffer.from([ 1 ]) ]);
        await expect(provider.getImage("http://img.example.com/announced.png")).rejects.toThrow(/too large/);
        state.onEnd = respond({}, [ half, half, Buffer.from([ 1 ]) ]);
        await expect(provider.getImage("http://img.example.com/endless.png")).rejects.toThrow(/too large/);
        expect(state.requests.map(({ aborted }) => aborted)).toEqual([ 1, 1 ]);

        state.onEnd = respond({ "content-length": String(MAX_IMAGE_BYTES) }, [ half, half ]);
        expect((await provider.getImage("http://img.example.com/limit.png")).byteLength).toBe(MAX_IMAGE_BYTES);
        expect(state.requests[2].aborted).toBe(0);
    });

    it("cancels a picture that takes too long, even one that keeps sending", async () => {
        vi.useFakeTimers();
        try {
            const responses: FakeResponse[] = [];
            state.onEnd = (req) => {
                const res = makeResponse(200, "OK");
                responses.push(res);
                req.triggerResponse(res);
            };
            const rejected = expect(provider.getImage("http://img.example.com/slow.png")).rejects.toThrow(/took longer/);
            await vi.advanceTimersByTimeAsync(IMAGE_TIMEOUT_MS - 1);
            responses[0].emitData(Buffer.from([ 1 ]));
            expect(state.requests[0].aborted).toBe(0);
            await vi.advanceTimersByTimeAsync(1);
            expect(state.requests[0].aborted).toBe(1);
            await rejected;

            const inTime = provider.getImage("http://img.example.com/quick.png");
            await vi.advanceTimersByTimeAsync(0);
            responses[1].emitEnd();
            await inTime;
            expect(vi.getTimerCount()).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    }, 5_000);

    it("rejects on a request error", async () => {
        state.onEnd = (req) => req.triggerError(new Error("img-error"));
        await expect(provider.getImage("http://img.example.com/pic.png")).rejects.toThrow(
            /img-error/
        );
    });

    it("rejects on a request abort", async () => {
        state.onEnd = (req) => req.triggerAbort(new Error("img-abort"));
        await expect(provider.getImage("http://img.example.com/pic.png")).rejects.toThrow(
            /img-abort/
        );
    });

    it("rejects if the client throws synchronously", async () => {
        fakeHttp.request.mockImplementationOnce(() => {
            throw new Error("img-prepare");
        });
        await expect(provider.getImage("http://img.example.com/pic.png")).rejects.toThrow(
            /img-prepare/
        );
    });

    it("rejects rather than rethrowing when the response stream fails mid-body", async () => {
        let delivered: FakeResponse | undefined;
        state.onEnd = (req) => {
            const res = makeResponse(200, "OK");
            delivered = res;
            req.triggerResponse(res);
            res.emitData(Buffer.from([1, 2]));
        };

        const promise = provider.getImage("http://img.example.com/pic.png");
        await vi.waitFor(() => expect(delivered).toBeDefined());
        const response = delivered;
        if (!response) throw new Error("the response was never delivered");

        expect(() => response.emitError(new Error("net::ERR_CONNECTION_RESET"))).not.toThrow();
        await expect(promise).rejects.toThrow(/ERR_CONNECTION_RESET/);
    });
});

describe("NodeRequestProvider.fetchResource", () => {
    it("asks with the method and headers it is given", async () => {
        const url = "https://example.com/clip.mp4";
        const headers = { "User-Agent": "TriliumNotes" };
        safeFetch.mockResolvedValue(new Response(null));

        await new NodeRequestProvider().fetchResource(url, {
            method: "HEAD", maxBytes: 0, headers
        });

        expect(safeFetch).toHaveBeenCalledExactlyOnceWith(url, { method: "HEAD", headers });
    });
});

describe("NodeRequestProvider.fetchApi", () => {
    it("allows private addresses only when asked, with no deadline and no redirects", async () => {
        const response = new Response("{}");
        safeFetch.mockResolvedValue(response);
        const init = { method: "POST", body: "{}" };

        const result = await new NodeRequestProvider()
            .fetchApi("http://localhost:11434/api/chat", init, { allowPrivateNetwork: true });
        expect(result).toBe(response);
        expect(safeFetch).toHaveBeenLastCalledWith("http://localhost:11434/api/chat", init, {
            allowPrivateNetwork: true,
            timeoutMs: null,
            maxRedirects: 0
        });
    });
});
