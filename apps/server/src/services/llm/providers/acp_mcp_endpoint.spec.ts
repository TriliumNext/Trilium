import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { EventEmitter } from "events";
import http from "http";
import net from "net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const infoLogMock = vi.hoisted(() => vi.fn());
const errorLogMock = vi.hoisted(() => vi.fn());
/** Whom the current scope acts for, `undefined` for the instance. */
const scope = vi.hoisted((): { userId: string | undefined } => ({ userId: undefined }));
vi.mock("@triliumnext/core", () => ({
    cls: {
        getUserId: () => scope.userId,
        isSystem: () => scope.userId === undefined,
        captureActor: () => {
            const { userId } = scope;
            return () => userId;
        }
    },
    getLog: () => ({ info: infoLogMock, error: errorLogMock })
}));

// The real factory registers every LLM tool and drags in becca/the DB. Hand back
// a bare SDK server instead, so the transport still talks to a genuine MCP peer.
const createMcpServerMock = vi.hoisted(() => vi.fn());
vi.mock("../../mcp/mcp_server.js", () => ({ createMcpServer: createMcpServerMock }));

const { getAcpHookEndpointUrl, getAcpMcpEndpointUrl, resetAcpMcpEndpointForTests } =
    await import("./acp_mcp_endpoint.js");

/** Loopback address, ephemeral port, 128-bit secret path. */
const ENDPOINT_URL = /^http:\/\/127\.0\.0\.1:\d+\/mcp-[0-9a-f]{32}$/;

/** What the Streamable HTTP transport insists on for a POST. */
const MCP_HEADERS = {
    "content-type": "application/json",
    "accept": "application/json, text/event-stream"
};

/** A stand-in for http.createServer whose listen() fails, as a taken port would. */
class UnstartableServer extends EventEmitter {
    listen() {
        setImmediate(() => this.emit("error", new Error("listen EADDRINUSE")));
        return this;
    }
}

interface HttpOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: Buffer | string;
}

interface HttpResult {
    status: number;
    body: string;
}

/** A one-off, non-keep-alive request so that `server.close()` never waits on us. */
function request(url: string, opts: HttpOptions = {}): Promise<HttpResult> {
    return new Promise<HttpResult>((resolve, reject) => {
        const req = http.request(url, {
            method: opts.method ?? "GET",
            headers: { connection: "close", ...opts.headers },
            agent: false
        }, res => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => resolve({
                status: res.statusCode ?? 0,
                body: Buffer.concat(chunks).toString()
            }));
        });
        req.on("error", reject);
        if (opts.body !== undefined) {
            req.write(opts.body);
        }
        req.end();
    });
}

/** HTTP/1.0 needs no Host header — the only way to reach the endpoint without one. */
function rawGetWithoutHost(url: string): Promise<string> {
    const { port, pathname } = new URL(url);
    return new Promise<string>((resolve, reject) => {
        const socket = net.connect(Number(port), "127.0.0.1", () => {
            socket.write(`GET ${pathname} HTTP/1.0\r\n\r\n`);
        });
        let response = "";
        socket.setEncoding("utf8");
        socket.on("data", chunk => (response += chunk));
        socket.on("end", () => resolve(response));
        socket.on("error", reject);
    });
}

describe("ACP MCP endpoint", () => {
    let mcpServers: McpServer[];

    beforeEach(() => {
        mcpServers = [];
        createMcpServerMock.mockReset();
        createMcpServerMock.mockImplementation(() => {
            const server = new McpServer({ name: "trilium-notes-spec", version: "1.2.3" });
            vi.spyOn(server, "close");
            mcpServers.push(server);
            return server;
        });
    });

    afterEach(async () => {
        await resetAcpMcpEndpointForTests();
        vi.restoreAllMocks();
    });

    it("starts one loopback listener behind an unguessable path and memoizes it", async () => {
        const createServerSpy = vi.spyOn(http, "createServer");

        const url = await getAcpMcpEndpointUrl();
        expect(url).toMatch(ENDPOINT_URL);

        await expect(getAcpMcpEndpointUrl()).resolves.toBe(url);
        expect(createServerSpy).toHaveBeenCalledTimes(1);
        expect(infoLogMock).toHaveBeenCalledTimes(1);
    });

    it("logs a post-startup server error instead of taking the process down", async () => {
        const createServerSpy = vi.spyOn(http, "createServer");
        await getAcpMcpEndpointUrl();

        // An "error" event with no listener is re-thrown by EventEmitter, which
        // would crash the server — the startup listener must have been replaced.
        const server = createServerSpy.mock.results[0]?.value;
        expect(() => server?.emit("error", new Error("late boom"))).not.toThrow();
        expect(errorLogMock).toHaveBeenCalledWith(expect.stringContaining("late boom"));
    });

    it("does not cache a failed start, so a later call retries", async () => {
        const failing = new UnstartableServer() as unknown as http.Server;
        vi.spyOn(http, "createServer").mockReturnValueOnce(failing);

        await expect(getAcpMcpEndpointUrl()).rejects.toThrow(/EADDRINUSE/);
        await expect(getAcpMcpEndpointUrl()).resolves.toMatch(ENDPOINT_URL);
    });

    it("survives a reset issued while a start is still in flight", async () => {
        const failing = new UnstartableServer() as unknown as http.Server;
        vi.spyOn(http, "createServer").mockReturnValueOnce(failing);

        const pending = getAcpMcpEndpointUrl();
        const reset = resetAcpMcpEndpointForTests();

        await expect(pending).rejects.toThrow(/EADDRINUSE/);
        await expect(reset).resolves.toBeUndefined();
    });

    it("closes the listener on reset and hands out a fresh URL afterwards", async () => {
        const first = await getAcpMcpEndpointUrl();
        await expect(request(first)).resolves.toMatchObject({ status: 406 });

        await resetAcpMcpEndpointForTests();
        await expect(request(first)).rejects.toThrow(/ECONNREFUSED/);

        await expect(getAcpMcpEndpointUrl()).resolves.not.toBe(first);
    });

    it("404s every path but the secret one, without building an MCP server", async () => {
        const url = await getAcpMcpEndpointUrl();
        const base = url.slice(0, url.lastIndexOf("/"));

        await expect(request(`${base}/`)).resolves.toMatchObject({ status: 404 });
        await expect(request(`${url}x`)).resolves.toMatchObject({ status: 404 });
        expect(createMcpServerMock).not.toHaveBeenCalled();
    });

    it("answers an MCP handshake and disposes both peers on response close", async () => {
        const transportClose = vi.spyOn(StreamableHTTPServerTransport.prototype, "close");
        const url = await getAcpMcpEndpointUrl();

        const res = await request(url, {
            method: "POST",
            headers: MCP_HEADERS,
            body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "initialize",
                params: {
                    protocolVersion: "2025-06-18",
                    capabilities: {},
                    clientInfo: { name: "spec", version: "1.0.0" }
                }
            })
        });

        expect(res.status).toBe(200);
        expect(res.body).toContain("trilium-notes-spec");
        // Codex runs a tool marked read-only without asking, which would skip the chat's approvals.
        expect(createMcpServerMock).toHaveBeenCalledWith({ runAsCaller: expect.any(Function), toolHints: false });

        const mcpServer = mcpServers.at(-1);
        await vi.waitFor(() => {
            expect(transportClose).toHaveBeenCalled();
            expect(mcpServer?.close).toHaveBeenCalled();
        });
    });

    it("gives each user an address of their own, whose tools have that user's access", async () => {
        const urlOf = (userId: string | undefined) => {
            scope.userId = userId;
            return getAcpMcpEndpointUrl().finally(() => {
                scope.userId = undefined;
            });
        };
        const first = await urlOf("first");
        const second = await urlOf("second");
        const system = await urlOf(undefined);
        expect(second).not.toBe(first);
        expect(new URL(second).origin).toBe(new URL(first).origin);
        await expect(urlOf("first")).resolves.toBe(first);

        for (const [ url, userId ] of [ [ first, "first" ], [ second, "second" ], [ system, undefined ] ]) {
            await request(url ?? "");
            const [ options ] = createMcpServerMock.mock.lastCall ?? [];
            expect(options?.runAsCaller()).toBe(userId);
        }
    });

    it("rejects a rebound Host and lets the bound one through", async () => {
        const url = await getAcpMcpEndpointUrl();

        // The allowlist is pinned to the bound address, so a DNS-rebinding
        // attempt is turned away before it reaches the transport. (Derived from
        // req.headers.host it would filter to an empty list, which the SDK reads
        // as "unrestricted" — the check has to be independent of the header.)
        const rebound = await request(url, { headers: { host: "evil.example" } });
        expect(rebound.status).toBe(403);
        expect(rebound.body).toContain("Invalid Host header");

        // Host absent entirely (HTTP/1.0) is also refused, though earlier: the
        // transport cannot resolve a request URL without one, so it answers 400
        // before the allowlist is consulted.
        expect(await rawGetWithoutHost(url)).toContain("400 Bad Request");

        // The address we actually handed the agent still reaches the transport,
        // which turns a plain GET down for want of SSE.
        expect((await request(url)).status).toBe(406);
    });

    it("answers 500 when the MCP server cannot be built", async () => {
        const url = await getAcpMcpEndpointUrl();
        createMcpServerMock.mockImplementationOnce(() => {
            throw new Error("becca unavailable");
        });

        const res = await request(url);
        expect(res.status).toBe(500);
        expect(JSON.parse(res.body)).toEqual({ error: "Internal MCP error" });
        expect(errorLogMock).toHaveBeenCalledWith(expect.stringContaining("becca unavailable"));
    });

    it("leaves an already-sent response alone when the transport fails late", async () => {
        const url = await getAcpMcpEndpointUrl();
        // A failure once the transport has started writing must only be logged:
        // a second writeHead() would throw ERR_HTTP_HEADERS_SENT on top of it.
        const handle = vi.spyOn(StreamableHTTPServerTransport.prototype, "handleRequest");
        handle.mockImplementationOnce(async (_req, res) => {
            res.writeHead(204).end();
            throw new Error("late transport crash");
        });

        const res = await request(url);
        expect(res.status).toBe(204);
        expect(errorLogMock).toHaveBeenCalledWith(expect.stringContaining("late transport crash"));
    });

    it("treats an empty body as absent and refuses one over the 4 MB cap", async () => {
        const url = await getAcpMcpEndpointUrl();

        // Nothing to parse: the transport is handed no body and reports the
        // JSON-RPC parse error itself.
        const empty = await request(url, { method: "POST", headers: MCP_HEADERS });
        expect(empty.status).toBe(400);

        // The oversized upload may be reset mid-flight, so assert on what the
        // server logged rather than on what the client managed to read back.
        const overCap = Buffer.alloc(4 * 1024 * 1024 + 1, 0x20);
        await request(url, { method: "POST", headers: MCP_HEADERS, body: overCap })
            .catch(() => undefined);
        const overLimit = expect.stringContaining("4194304-byte limit");
        await vi.waitFor(() => expect(errorLogMock).toHaveBeenCalledWith(overLimit));
    });
});

describe("ACP hook endpoint", () => {
    afterEach(async () => {
        await resetAcpMcpEndpointForTests();
        vi.restoreAllMocks();
    });

    it("shares the MCP listener under a secret path of its own and answers with the handler's decision", async () => {
        const createServerSpy = vi.spyOn(http, "createServer");
        const handler = vi.fn((_payload: unknown) => ({ decision: "deny", reason: "no" }));

        const hookUrl = await getAcpHookEndpointUrl("agent", handler);
        const mcpUrl = await getAcpMcpEndpointUrl();
        expect(hookUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/hook-[0-9a-f]{32}\/agent$/);
        expect(new URL(hookUrl).port).toBe(new URL(mcpUrl).port);
        expect(createServerSpy).toHaveBeenCalledTimes(1);

        const payload = { toolCall: { name: "view_file", args: { AbsolutePath: "/x" } } };
        const answer = await request(hookUrl, { method: "POST", body: JSON.stringify(payload) });
        expect(answer).toEqual({ status: 200, body: JSON.stringify({ decision: "deny", reason: "no" }) });
        expect(handler).toHaveBeenCalledWith(payload);
    });

    it("refuses anything but a POST from the bound host, so a failing hook denies the call", async () => {
        const handler = vi.fn(() => ({ decision: "allow" }));
        const hookUrl = await getAcpHookEndpointUrl("agent", handler);
        const { port } = new URL(hookUrl);

        await expect(request(hookUrl)).resolves.toMatchObject({ status: 405 });
        await expect(request(hookUrl, { method: "POST", headers: { host: `localhost:${port}` }, body: "{}" }))
            .resolves.toMatchObject({ status: 403 });
        await expect(request(hookUrl, { method: "POST", body: "not json" })).resolves.toMatchObject({ status: 500 });
        expect(errorLogMock).toHaveBeenCalledWith(expect.stringContaining("hook"));
        expect(handler).not.toHaveBeenCalled();
    });
});

describe("ACP hook endpoint, several providers", () => {
    afterEach(async () => {
        await resetAcpMcpEndpointForTests();
    });

    it("answers each provider's hook with its own handler, awaiting an async one, and no unregistered name", async () => {
        const first = await getAcpHookEndpointUrl("first", () => ({ from: "first" }));
        const second = await getAcpHookEndpointUrl("second", async () => ({ from: "second" }));
        const { origin, pathname } = new URL(first);

        await expect(request(first, { method: "POST", body: "{}" })).resolves.toEqual({ status: 200, body: JSON.stringify({ from: "first" }) });
        await expect(request(second, { method: "POST", body: "{}" })).resolves.toEqual({ status: 200, body: JSON.stringify({ from: "second" }) });
        const unknown = `${origin}${pathname.replace(/\/first$/, "/third")}`;
        await expect(request(unknown, { method: "POST", body: "{}" })).resolves.toMatchObject({ status: 404 });
    });
});
