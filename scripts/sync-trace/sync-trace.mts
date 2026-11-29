/**
 * Records a full initial sync between two throwaway Trilium server instances and writes the
 * exchanged messages as `trace.json` plus a self-contained `index.html` viewer.
 *
 * Instance A is created with the demo document and acts as the sync server. Instance B goes through
 * the "sync from server" setup path and reaches A only through a recording HTTP proxy, so the trace
 * holds every request of the setup and of each sync round, byte for byte, alongside the log lines
 * of both processes.
 *
 * Usage: pnpm dev:sync-trace [--out <dir>] [--port-base <port>] [--idle <ms>] [--timeout <s>]
 */
import { type ChildProcess, spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http, { type IncomingHttpHeaders } from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import zlib from "node:zlib";

const ROOT_DIR = path.join(import.meta.dirname, "../..");
const SERVER_DIR = path.join(ROOT_DIR, "apps/server");
const VIEWER_TEMPLATE = path.join(import.meta.dirname, "viewer.html");
const PASSWORD = "sync-trace";
/** Strings longer than this are shortened in the copy of the trace embedded in `index.html`. */
const EMBEDDED_STRING_LIMIT = 400;

interface TraceBody {
    bytes: number;
    contentType: string | null;
    /** Parsed JSON, the raw text when it is not JSON, or `null` when empty. */
    data: unknown;
}

interface Exchange {
    id: number;
    startMs: number;
    endMs: number;
    method: string;
    url: string;
    path: string;
    query: Record<string, string>;
    request: TraceBody & {
        headers: IncomingHttpHeaders;
        paging?: { pageCount: number; pageIndex: number; requestId: string };
        /** The JSON of all pages of a paged request, set on its last page. */
        assembled?: unknown;
    };
    response?: TraceBody & {
        status: number;
        headers: IncomingHttpHeaders;
        wireBytes: number;
    };
    error?: string;
}

interface LogLine {
    t: number;
    source: "server" | "client";
    line: string;
}

interface Trace {
    meta: {
        version: string;
        syncVersion: number | null;
        startedAt: string;
        durationMs: number;
        /** When the client was asked to set up sync; log lines before it are instance startup. */
        setupStartMs: number;
        outcome: "converged" | "timeout" | "failed";
        outcomeDetail?: string;
        server: { url: string; dataDir: string };
        client: { url: string; dataDir: string };
        proxyUrl: string;
    };
    exchanges: Exchange[];
    logs: LogLine[];
}

const { values: args } = parseArgs({
    options: {
        out: { type: "string" },
        "port-base": { type: "string", default: "37850" },
        idle: { type: "string", default: "8000" },
        timeout: { type: "string", default: "300" }
    }
});

const portBase = Number(args["port-base"]);
const ports = { proxy: portBase, server: portBase + 1, client: portBase + 2 };
const idleMs = Number(args.idle);
const timeoutMs = Number(args.timeout) * 1000;
const outDir = path.resolve(args.out ?? path.join(tmpdir(), `trilium-sync-trace-${new Date().toISOString().replace(/[:.]/g, "-")}`));

const startTime = performance.now();
const now = () => Math.round((performance.now() - startTime) * 10) / 10;
const exchanges: Exchange[] = [];
const logs: LogLine[] = [];
const pagedBodies = new Map<string, string[]>();
const children: ChildProcess[] = [];
let inFlight = 0;
let lastActivity = 0;
let stopping = false;
let setupStartMs = 0;

await main();

async function main() {
    for (const port of [ports.proxy, ports.server, ports.client, ports.server + 10, ports.client + 10]) {
        if (!(await isPortFree(port))) {
            fail(`Port ${port} is in use. Pick another range with --port-base.`);
        }
    }

    if (existsSync(outDir)) {
        rmSync(outDir, { recursive: true });
    }
    mkdirSync(outDir, { recursive: true });

    const serverUrl = `http://127.0.0.1:${ports.server}`;
    const clientUrl = `http://127.0.0.1:${ports.client}`;
    const proxyUrl = `http://127.0.0.1:${ports.proxy}`;
    const dataDirs = { server: path.join(outDir, "server-data"), client: path.join(outDir, "client-data") };

    process.on("exit", stopChildren);
    process.on("SIGINT", () => process.exit(130));

    let outcome: Trace["meta"]["outcome"] = "converged";
    let outcomeDetail: string | undefined;
    let syncVersion: number | null = null;

    try {
        console.log(`Starting the sync server (demo document) on ${serverUrl}…`);
        startInstance("server", ports.server, dataDirs.server);
        await waitForStatus(serverUrl);
        await httpRequest(serverUrl, "POST", "/api/setup/new-document", JSON.stringify({}), { "content-type": "application/json" });
        await httpRequest(serverUrl, "POST", "/set-password",
            `password1=${PASSWORD}&password2=${PASSWORD}`, { "content-type": "application/x-www-form-urlencoded" });

        await startProxy(ports.proxy, ports.server);

        console.log(`Starting the sync client on ${clientUrl}…`);
        startInstance("client", ports.client, dataDirs.client);
        syncVersion = (await waitForStatus(clientUrl)).syncVersion;

        console.log("Setting up sync from server; recording…");
        setupStartMs = now();
        const setup = await httpRequest(clientUrl, "POST", "/api/setup/sync-from-server", JSON.stringify({
            syncServerHost: proxyUrl,
            syncProxy: "",
            password: PASSWORD
        }), { "content-type": "application/json" });
        const setupResult = JSON.parse(setup.body || "{}");
        if (setupResult.result !== "success") {
            throw new Error(`Setup failed: ${setup.body}`);
        }

        const waited = await waitForConvergence(clientUrl);
        if (waited !== "converged") {
            outcome = waited;
        }
    } catch (e) {
        outcome = "failed";
        outcomeDetail = e instanceof Error ? e.message : String(e);
        console.error(outcomeDetail);
    } finally {
        stopChildren();
    }

    const syncFailure = logs.find((l) => l.source === "client" && /Sync failed|did not converge|Content hash mismatch/.test(l.line));
    if (outcome === "converged" && syncFailure) {
        outcome = "failed";
        outcomeDetail = syncFailure.line;
    }

    const trace: Trace = {
        meta: {
            version: JSON.parse(readFileSync(path.join(ROOT_DIR, "package.json"), "utf-8")).version,
            syncVersion,
            startedAt: new Date(Date.now() - now()).toISOString(),
            durationMs: now(),
            setupStartMs,
            outcome,
            outcomeDetail,
            server: { url: serverUrl, dataDir: dataDirs.server },
            client: { url: clientUrl, dataDir: dataDirs.client },
            proxyUrl
        },
        exchanges,
        logs
    };

    writeFileSync(path.join(outDir, "trace.json"), JSON.stringify(trace, null, 1));
    const embedded = JSON.stringify({ ...trace, exchanges: trimStrings(exchanges) }).replace(/</g, "\\u003c");
    const viewer = readFileSync(VIEWER_TEMPLATE, "utf-8").replace("/*TRACE_DATA*/null", () => embedded);
    writeFileSync(path.join(outDir, "index.html"), viewer);

    console.log(`\n${outcome.toUpperCase()}: ${exchanges.length} requests in ${(now() / 1000).toFixed(1)}s`);
    console.log(`  viewer: ${path.join(outDir, "index.html")}`);
    console.log(`  dump:   ${path.join(outDir, "trace.json")}`);
    console.log(`  logs:   ${path.join(outDir, "server.log")}, ${path.join(outDir, "client.log")}`);
    process.exit(outcome === "converged" ? 0 : 1);
}

function startInstance(source: LogLine["source"], port: number, dataDir: string) {
    const child = spawn(process.execPath, [ "--import", "tsx", "./src/main.ts" ], {
        cwd: SERVER_DIR,
        env: {
            ...process.env,
            NODE_ENV: "development",
            TRILIUM_ENV: "dev",
            TRILIUM_RESOURCE_DIR: "src",
            TRILIUM_DATA_DIR: dataDir,
            TRILIUM_PORT: String(port)
        },
        stdio: [ "ignore", "pipe", "pipe" ]
    });
    children.push(child);

    const logFile = createWriteStream(path.join(outDir, `${source}.log`));
    let pending = "";
    const onData = (chunk: Buffer) => {
        logFile.write(chunk);
        const lines = (pending + chunk.toString("utf-8")).split("\n");
        pending = lines.pop() ?? "";
        const t = now();
        for (const line of lines) {
            if (line.trim()) {
                logs.push({ t, source, line });
            }
        }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("exit", (code, signal) => {
        logFile.end();
        if (!stopping) {
            fail(`The ${source} instance exited early (code ${code}, signal ${signal}). See ${path.join(outDir, `${source}.log`)}.`);
        }
    });
}

function stopChildren() {
    stopping = true;
    for (const child of children) {
        if (child.exitCode === null) {
            child.kill("SIGTERM");
            setTimeout(() => child.kill("SIGKILL"), 5000).unref();
        }
    }
}

async function waitForStatus(baseUrl: string): Promise<{ isInitialized: boolean; syncVersion: number }> {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
        try {
            const res = await httpRequest(baseUrl, "GET", "/api/setup/status");
            if (res.status === 200) {
                return JSON.parse(res.body);
            }
        } catch {
            // Not listening yet.
        }
        await sleep(250);
    }
    throw new Error(`${baseUrl} did not come up within 60 s.`);
}

/**
 * Waits until the client reports an initialized database, which `sync()` sets only after a round
 * whose content hashes matched, and then until the proxy has seen no traffic for `idleMs`, so
 * that a sync run the client's timer starts right after is recorded too.
 */
async function waitForConvergence(clientUrl: string): Promise<"converged" | "timeout"> {
    const deadline = Date.now() + timeoutMs;
    let initialized = false;
    while (Date.now() < deadline) {
        if (!initialized) {
            initialized = (await waitForStatus(clientUrl)).isInitialized;
            if (initialized) {
                console.log(`Client initialized after ${(now() / 1000).toFixed(1)}s; waiting for ${idleMs} ms of silence…`);
            }
        } else if (inFlight === 0 && now() - lastActivity >= idleMs) {
            return "converged";
        }
        await sleep(250);
    }
    return "timeout";
}

function startProxy(listenPort: number, targetPort: number) {
    const server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
            inFlight++;
            lastActivity = now();
            const requestBody = Buffer.concat(chunks);
            const url = new URL(req.url ?? "/", "http://proxy");
            const exchange: Exchange = {
                id: exchanges.length + 1,
                startMs: now(),
                endMs: 0,
                method: req.method ?? "GET",
                url: req.url ?? "/",
                path: url.pathname,
                query: Object.fromEntries(url.searchParams),
                request: { headers: req.headers, ...decodeBody(requestBody, req.headers) }
            };
            recordPaging(exchange, requestBody);
            exchanges.push(exchange);

            const finish = () => {
                exchange.endMs = now();
                lastActivity = exchange.endMs;
                inFlight--;
            };

            const upstream = http.request({
                host: "127.0.0.1",
                port: targetPort,
                method: req.method,
                path: req.url,
                headers: { ...req.headers, host: `127.0.0.1:${targetPort}` }
            }, (upstreamRes) => {
                const responseChunks: Buffer[] = [];
                upstreamRes.on("data", (chunk: Buffer) => responseChunks.push(chunk));
                upstreamRes.on("end", () => {
                    const wire = Buffer.concat(responseChunks);
                    exchange.response = {
                        status: upstreamRes.statusCode ?? 0,
                        headers: upstreamRes.headers,
                        wireBytes: wire.length,
                        ...decodeBody(decompress(wire, upstreamRes.headers["content-encoding"]), upstreamRes.headers)
                    };
                    finish();
                    res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
                    res.end(wire);
                });
            });
            upstream.on("error", (err) => {
                exchange.error = err.message;
                finish();
                res.writeHead(502);
                res.end(`Proxy error: ${err.message}`);
            });
            upstream.end(requestBody);
        });
    });

    return new Promise<void>((resolve) => server.listen(listenPort, "127.0.0.1", resolve));
}

/** Joins the pages `syncRequest()` splits a large body into, keyed by its `requestId` header. */
function recordPaging(exchange: Exchange, body: Buffer) {
    const pageCount = Number(exchange.request.headers.pagecount ?? 1);
    if (pageCount <= 1) {
        return;
    }
    const pageIndex = Number(exchange.request.headers.pageindex ?? 0);
    const requestId = String(exchange.request.headers.requestid ?? "");
    exchange.request.paging = { pageCount, pageIndex, requestId };

    const pages = pagedBodies.get(requestId) ?? [];
    pages[pageIndex] = body.toString("utf-8");
    pagedBodies.set(requestId, pages);

    if (pageIndex === pageCount - 1) {
        const joined = pages.join("");
        try {
            exchange.request.assembled = JSON.parse(joined);
        } catch {
            exchange.request.assembled = joined;
        }
        pagedBodies.delete(requestId);
    }
}

function decodeBody(body: Buffer, headers: IncomingHttpHeaders): TraceBody {
    const contentType = headers["content-type"] ?? null;
    if (body.length === 0) {
        return { bytes: 0, contentType, data: null };
    }
    const text = body.toString("utf-8");
    try {
        return { bytes: body.length, contentType, data: JSON.parse(text) };
    } catch {
        return { bytes: body.length, contentType, data: text };
    }
}

function decompress(body: Buffer, encoding: string | undefined) {
    switch (encoding) {
        case "gzip": return zlib.gunzipSync(body);
        case "deflate": return zlib.inflateSync(body);
        case "br": return zlib.brotliDecompressSync(body);
        default: return body;
    }
}

/** Copies `value`, replacing long strings with a marker the viewer shows as a preview. */
function trimStrings(value: unknown): unknown {
    if (typeof value === "string") {
        return value.length > EMBEDDED_STRING_LIMIT
            ? { __truncated: value.length, preview: value.slice(0, EMBEDDED_STRING_LIMIT) }
            : value;
    }
    if (Array.isArray(value)) {
        return value.map(trimStrings);
    }
    if (value && typeof value === "object") {
        return Object.fromEntries(Object.entries(value).map(([ key, child ]) => [ key, trimStrings(child) ]));
    }
    return value;
}

function httpRequest(baseUrl: string, method: string, requestPath: string, body?: string, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = http.request(`${baseUrl}${requestPath}`, { method, headers }, (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf-8") }));
        });
        req.on("error", reject);
        req.end(body);
    });
}

function isPortFree(port: number) {
    return new Promise<boolean>((resolve) => {
        const probe = net.createServer();
        probe.once("error", () => resolve(false));
        probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
    });
}

function sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function fail(message: string): never {
    console.error(message);
    stopChildren();
    process.exit(1);
}
