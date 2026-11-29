/**
 * Records a full initial sync between two throwaway Trilium server instances and writes the
 * exchanged messages as `trace.json` plus a self-contained `index.html` viewer.
 *
 * Instance A acts as the sync server: it holds either a new document with the demo content or, with
 * `--from-db`, a snapshot of an existing database. Instance B goes through the "sync from server"
 * setup path and reaches A only through a recording HTTP proxy, so the trace holds every request of
 * the setup and of each sync round, alongside the log lines of both processes.
 *
 * Usage: pnpm dev:sync-trace [--from-db <document.db>] [--out <dir>] [--port-base <port>]
 *                            [--idle <ms>] [--timeout <s>] [--max-string <chars>]
 *                            [--throttle <bandwidth>,<rtt>] [--compress gzip|br|zstd[:<level>]]
 *                            [--cpu-prof]
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import http, { type IncomingHttpHeaders } from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import zlib from "node:zlib";

const ROOT_DIR = path.join(import.meta.dirname, "../..");
const SERVER_DIR = path.join(ROOT_DIR, "apps/server");
const VIEWER_TEMPLATE = path.join(import.meta.dirname, "viewer.html");
const PASSWORD = "sync-trace";
const HOST = "127.0.0.1";
/** Strings longer than this are shortened in the copy of the trace embedded in `index.html`. */
const EMBEDDED_STRING_LIMIT = 400;
/** Unsynced options cleared in a `--from-db` snapshot, so that it neither syncs upstream nor asks for a second factor. */
const CLEARED_OPTIONS = [ "syncServerHost", "syncProxy", "mfaMethod" ];
/** The size of the pieces a throttled link carries, which lets concurrent responses interleave. */
const LINK_CHUNK_SIZE = 256 * 1024;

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
    /** Set when `--compress` sent the response compressed; `wireBytes` is then the compressed size. */
    compression?: { encoding: string; compressMs: number; decompressMs: number };
    error?: string;
}

interface Compressor {
    encoding: "gzip" | "br" | "zstd";
    level: number;
    compress(body: Buffer): Buffer;
    decompress(body: Buffer): Buffer;
}

interface Throttle {
    bitsPerSecond: number;
    rttMs: number;
}

interface LogLine {
    t: number;
    source: "server" | "client";
    line: string;
}

interface TraceMeta {
    version: string;
    syncVersion: number | null;
    startedAt: string;
    durationMs: number;
    /** When the client was asked to set up sync; log lines before it are instance startup. */
    setupStartMs: number;
    outcome: "converged" | "timeout" | "failed";
    outcomeDetail?: string;
    /** `demo`, or the path of the database the server was snapshotted from. */
    source: string;
    /** Strings longer than this were shortened when recorded; 0 when nothing was. */
    maxString: number;
    /** The link the proxy simulated, or `null` for loopback speed. */
    throttle: Throttle | null;
    /** The encoding and level `--compress` emulated for JSON responses, such as `zstd:3`, or `null`. */
    compress: string | null;
    server: { url: string; dataDir: string };
    client: { url: string; dataDir: string };
    proxyUrl: string;
}

const { values: args } = parseArgs({
    options: {
        "from-db": { type: "string" },
        out: { type: "string" },
        "port-base": { type: "string", default: "37850" },
        idle: { type: "string", default: "8000" },
        timeout: { type: "string" },
        "max-string": { type: "string", default: "2000" },
        throttle: { type: "string" },
        compress: { type: "string" },
        "cpu-prof": { type: "boolean" }
    }
});

const fromDb = args["from-db"] ? path.resolve(args["from-db"]) : null;
const portBase = Number(args["port-base"]);
const ports = { proxy: portBase, server: portBase + 1, client: portBase + 2 };
const idleMs = Number(args.idle);
const timeoutMs = Number(args.timeout ?? (fromDb ? 3600 : 300)) * 1000;
const maxString = Number(args["max-string"]);
/** Marks a directory as the output of a trace, which a later trace into it may replace. */
const OUT_DIR_MARKER = ".sync-trace";
const outDir = path.resolve(args.out ?? path.join(tmpdir(), `trilium-sync-trace-${new Date().toISOString().replace(/[:.]/g, "-")}`));

const startTime = performance.now();
const now = () => Math.round((performance.now() - startTime) * 10) / 10;
const exchanges: Exchange[] = [];
const logs: LogLine[] = [];
const pagedBodies = new Map<string, string[]>();
const children = new Set<ChildProcess>();
let inFlight = 0;
let lastActivity = 0;
let stopping = false;
let setupStartMs = 0;
/** When each direction of the throttled link is free again, in `performance.now()` time. */
const linkFreeAt = { up: 0, down: 0 };
const throttle = args.throttle ? parseThrottle(args.throttle) : null;
const compressor = args.compress ? parseCompress(args.compress) : null;

await main();

async function main() {
    if (fromDb && !existsSync(fromDb)) {
        fail(`No database at ${fromDb}.`);
    }
    for (const port of [ ports.proxy, ports.server, ports.client, ports.server + 10, ports.client + 10 ]) {
        if (!(await isPortFree(port))) {
            fail(`Port ${port} is in use. Pick another range with --port-base.`);
        }
    }

    prepareOutDir();

    const serverUrl = `http://${HOST}:${ports.server}`;
    const clientUrl = `http://${HOST}:${ports.client}`;
    const proxyUrl = `http://${HOST}:${ports.proxy}`;
    const dataDirs = { server: path.join(outDir, "server-data"), client: path.join(outDir, "client-data") };

    process.on("exit", stopChildren);
    process.on("SIGINT", () => process.exit(130));

    let outcome: TraceMeta["outcome"] = "converged";
    let outcomeDetail: string | undefined;
    let syncVersion: number | null = null;

    try {
        if (fromDb) {
            await prepareSnapshot(fromDb, dataDirs.server, serverUrl);
        } else {
            console.log(`Starting the sync server (demo document) on ${serverUrl}…`);
            startInstance("server", ports.server, dataDirs.server);
            await waitForStatus(serverUrl);
            await httpRequest(serverUrl, "POST", "/api/setup/new-document", JSON.stringify({}), { "content-type": "application/json" });
            await setPassword(serverUrl);
        }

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

    const meta: TraceMeta = {
        version: JSON.parse(readFileSync(path.join(ROOT_DIR, "package.json"), "utf-8")).version,
        syncVersion,
        startedAt: new Date(Date.now() - now()).toISOString(),
        durationMs: now(),
        setupStartMs,
        outcome,
        outcomeDetail,
        source: fromDb ?? "demo",
        maxString,
        throttle,
        compress: compressor ? `${compressor.encoding}:${compressor.level}` : null,
        server: { url: serverUrl, dataDir: dataDirs.server },
        client: { url: clientUrl, dataDir: dataDirs.client },
        proxyUrl
    };

    writeTrace(path.join(outDir, "trace.json"), meta, (ex) => JSON.stringify(ex));
    const [ viewerHead, viewerTail ] = readFileSync(VIEWER_TEMPLATE, "utf-8").split("/*TRACE_DATA*/null");
    writeTrace(path.join(outDir, "index.html"), meta, (ex) => JSON.stringify(trimStrings(ex, EMBEDDED_STRING_LIMIT)).replace(/</g, "\\u003c"),
        { head: viewerHead, tail: viewerTail });

    console.log(`\n${outcome.toUpperCase()}: ${exchanges.length} requests in ${(now() / 1000).toFixed(1)}s`);
    console.log(`  viewer: ${path.join(outDir, "index.html")}`);
    console.log(`  dump:   ${path.join(outDir, "trace.json")}`);
    console.log(`  logs:   ${path.join(outDir, "server.log")}, ${path.join(outDir, "client.log")}`);
    process.exit(outcome === "converged" ? 0 : 1);
}

/**
 * Empties `outDir` for this trace. Only a directory a previous trace created, as its marker file shows,
 * is emptied; any other one must be empty, and none may hold the `--from-db` database.
 */
function prepareOutDir() {
    if (fromDb && !path.relative(outDir, fromDb).startsWith("..")) {
        fail(`The output directory ${outDir} holds the database to trace. Pick another one with --out.`);
    }
    if (existsSync(outDir) && readdirSync(outDir).length > 0) {
        if (!existsSync(path.join(outDir, OUT_DIR_MARKER))) {
            fail(`The output directory ${outDir} is not empty and does not hold a previous trace. Pick another one with --out.`);
        }
        rmSync(outDir, { recursive: true });
    }
    mkdirSync(outDir, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(outDir, OUT_DIR_MARKER), "");
}

/**
 * Copies `source` into the server's data directory, clears the copy's sync server and second factor,
 * and gives it the tool's password, then leaves the server running on the copy.
 *
 * The password is replaced through Trilium's own reset and set-password routes, because its options
 * are synced and a direct write would leave their entity changes stale. That needs one boot with
 * authentication off; the server is then restarted with it on, so the recorded sync runs against the
 * usual checks.
 */
async function prepareSnapshot(source: string, dataDir: string, serverUrl: string) {
    mkdirSync(dataDir, { recursive: true });
    const copyPath = path.join(dataDir, "document.db");

    console.log(`Snapshotting ${source}…`);
    const original = new DatabaseSync(source, { readOnly: true });
    try {
        await backup(original, copyPath);
    } finally {
        original.close();
    }

    const copy = new DatabaseSync(copyPath);
    try {
        const clear = copy.prepare("UPDATE options SET value = '' WHERE name = ? AND isSynced = 0");
        for (const name of CLEARED_OPTIONS) {
            clear.run(name);
        }
        const left = copy.prepare(`SELECT name FROM options WHERE name IN (${CLEARED_OPTIONS.map(() => "?").join(",")}) AND value != ''`).all(...CLEARED_OPTIONS);
        if (left.length > 0) {
            throw new Error(`Could not clear ${left.map((row) => row.name).join(", ")} in the snapshot; refusing to start it.`);
        }
    } finally {
        copy.close();
    }

    console.log(`Replacing the snapshot's password on ${serverUrl}…`);
    const unlocked = startInstance("server", ports.server, dataDir, { TRILIUM_GENERAL_NOAUTHENTICATION: "true" });
    await waitForStatus(serverUrl);
    const bootstrap = await httpRequest(serverUrl, "GET", "/bootstrap");
    const cookie = cookieHeader(bootstrap.headers["set-cookie"]);
    const { csrfToken } = JSON.parse(bootstrap.body);
    const reset = await httpRequest(serverUrl, "POST",
        "/api/password/reset?really=yesIReallyWantToResetPasswordAndLoseAccessToMyProtectedNotes", "",
        { cookie, "x-csrf-token": csrfToken });
    if (reset.status >= 300) {
        throw new Error(`Password reset failed with ${reset.status}: ${reset.body}`);
    }
    await setPassword(serverUrl);
    await stopInstance(unlocked);

    console.log(`Starting the sync server (snapshot) on ${serverUrl}…`);
    startInstance("server", ports.server, dataDir);
    await waitForStatus(serverUrl);
}

async function setPassword(serverUrl: string) {
    const res = await httpRequest(serverUrl, "POST", "/set-password",
        `password1=${PASSWORD}&password2=${PASSWORD}`, { "content-type": "application/x-www-form-urlencoded" });
    if (res.status !== 302) {
        throw new Error(`Setting the password failed with ${res.status}: ${res.body}`);
    }
}

function startInstance(source: LogLine["source"], port: number, dataDir: string, env: Record<string, string> = {}) {
    const profileArgs = args["cpu-prof"]
        ? [ "--cpu-prof", "--cpu-prof-dir", path.join(outDir, "profiles", source) ]
        : [];
    const child = spawn(process.execPath, [ ...profileArgs, "--import", "tsx", "./src/main.ts" ], {
        cwd: SERVER_DIR,
        env: {
            ...process.env,
            NODE_ENV: "development",
            TRILIUM_ENV: "dev",
            TRILIUM_RESOURCE_DIR: "src",
            TRILIUM_DATA_DIR: dataDir,
            TRILIUM_PORT: String(port),
            TRILIUM_NETWORK_HOST: HOST,
            TRILIUM_GENERAL_NOBACKUP: "true",
            ...env
        },
        stdio: [ "ignore", "pipe", "pipe" ]
    });
    children.add(child);

    const logFile = createWriteStream(path.join(outDir, `${source}.log`), { flags: "a" });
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
        if (children.delete(child) && !stopping) {
            fail(`The ${source} instance exited early (code ${code}, signal ${signal}). See ${path.join(outDir, `${source}.log`)}.`);
        }
    });
    return child;
}

function stopInstance(child: ChildProcess) {
    children.delete(child);
    return new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 10_000).unref();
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
    const deadline = Date.now() + 180_000;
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
    throw new Error(`${baseUrl} did not come up within 180 s.`);
}

/**
 * Waits until the client reports an initialized database, which `sync()` sets only after a round
 * whose content hashes matched, and then until the proxy has seen no traffic for `idleMs`, so
 * that a sync run the client's timer starts right after is recorded too.
 */
async function waitForConvergence(clientUrl: string): Promise<"converged" | "timeout"> {
    const deadline = Date.now() + timeoutMs;
    let initialized = false;
    let lastReport = 0;
    while (Date.now() < deadline) {
        if (!initialized) {
            initialized = (await waitForStatus(clientUrl)).isInitialized;
            if (initialized) {
                console.log(`Client initialized after ${(now() / 1000).toFixed(1)}s; waiting for ${idleMs} ms of silence…`);
            } else if (Date.now() - lastReport > 10_000) {
                lastReport = Date.now();
                console.log(`  ${exchanges.length} requests so far, ${(now() / 1000).toFixed(0)}s`);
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

            const forward = () => {
                const upstream = http.request({
                    host: HOST,
                    port: targetPort,
                    method: req.method,
                    path: req.url,
                    headers: { ...req.headers, host: `${HOST}:${targetPort}` }
                }, (upstreamRes) => {
                    const responseChunks: Buffer[] = [];
                    upstreamRes.on("data", (chunk: Buffer) => responseChunks.push(chunk));
                    upstreamRes.on("end", async () => {
                        const wire = Buffer.concat(responseChunks);
                        const compressed = compressForWire(wire, upstreamRes.headers);
                        await sleep((throttle?.rttMs ?? 0) / 2);
                        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
                        if (compressed) {
                            // The compressed bytes cross the link; the client receives the original body.
                            await reserveLinkInChunks(compressed.body.length);
                            const decompressStart = performance.now();
                            compressor?.decompress(compressed.body);
                            exchange.compression = {
                                encoding: compressed.encoding,
                                compressMs: compressed.compressMs,
                                decompressMs: Math.round(performance.now() - decompressStart)
                            };
                            res.end(wire);
                        } else {
                            await sendPaced(res, wire);
                        }
                        finish();
                        // Decoded only once sent: decoding an 8 MB pull response would otherwise count as transfer time.
                        exchange.response = {
                            status: upstreamRes.statusCode ?? 0,
                            headers: upstreamRes.headers,
                            wireBytes: compressed?.body.length ?? wire.length,
                            ...decodeBody(decompress(wire, upstreamRes.headers["content-encoding"]), upstreamRes.headers)
                        };
                    });
                });
                upstream.on("error", (err) => {
                    exchange.error = err.message;
                    finish();
                    res.writeHead(502);
                    res.end(`Proxy error: ${err.message}`);
                });
                upstream.end(requestBody);
            };

            if (throttle) {
                void Promise.all([ sleep(throttle.rttMs / 2), reserveLink("up", requestBody.length) ]).then(forward);
            } else {
                forward();
            }
        });
    });

    return new Promise<void>((resolve) => server.listen(listenPort, HOST, resolve));
}

/** Parses `--throttle <bandwidth>,<rtt>`, such as `100mbit,50ms`. */
function parseThrottle(spec: string): Throttle {
    const match = /^(\d+(?:\.\d+)?)(kbit|mbit|gbit),(\d+(?:\.\d+)?)ms$/i.exec(spec.trim());
    if (!match) {
        fail(`Invalid --throttle "${spec}"; expected a bandwidth and a round-trip time, such as 100mbit,50ms.`);
    }
    const unit = { kbit: 1e3, mbit: 1e6, gbit: 1e9 }[match[2].toLowerCase() as "kbit" | "mbit" | "gbit"];
    return { bitsPerSecond: Number(match[1]) * unit, rttMs: Number(match[3]) };
}

/**
 * Waits until `bytes` have crossed one direction of the throttled link. The link is shared: every
 * transfer queues behind what was reserved before it, so concurrent requests split the bandwidth.
 */
function reserveLink(direction: keyof typeof linkFreeAt, bytes: number) {
    if (!throttle) {
        return Promise.resolve();
    }
    const start = Math.max(performance.now(), linkFreeAt[direction]);
    linkFreeAt[direction] = start + (bytes * 8 * 1000) / throttle.bitsPerSecond;
    return sleep(linkFreeAt[direction] - performance.now());
}

/** Writes `body` in chunks paced by the downlink, so that a large response interleaves with others. */
async function sendPaced(res: http.ServerResponse, body: Buffer) {
    for (let offset = 0; offset < body.length; offset += LINK_CHUNK_SIZE) {
        const chunk = body.subarray(offset, offset + LINK_CHUNK_SIZE);
        await reserveLink("down", chunk.length);
        res.write(chunk);
    }
    res.end();
}

/** Waits for `bytes` to cross the downlink in the same chunks {@link sendPaced} uses, writing nothing. */
async function reserveLinkInChunks(bytes: number) {
    for (let offset = 0; offset < bytes; offset += LINK_CHUNK_SIZE) {
        await reserveLink("down", Math.min(LINK_CHUNK_SIZE, bytes - offset));
    }
}

/** Parses `--compress <encoding>[:<level>]`, such as `zstd:3`. */
function parseCompress(spec: string): Compressor {
    const match = /^(gzip|br|zstd)(?::(\d+))?$/.exec(spec.trim());
    if (!match) {
        fail(`Invalid --compress "${spec}"; expected gzip, br or zstd, optionally with a level, such as zstd:3.`);
    }
    const encoding = match[1] as Compressor["encoding"];
    const level = match[2] !== undefined ? Number(match[2]) : { gzip: 6, br: 4, zstd: 3 }[encoding];
    const { constants } = zlib;
    switch (encoding) {
        case "gzip":
            return { encoding, level, compress: (b) => zlib.gzipSync(b, { level }), decompress: (b) => zlib.gunzipSync(b) };
        case "br":
            return {
                encoding, level,
                compress: (b) => zlib.brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: level } }),
                decompress: (b) => zlib.brotliDecompressSync(b)
            };
        case "zstd":
            return {
                encoding, level,
                compress: (b) => zlib.zstdCompressSync(b, { params: { [constants.ZSTD_c_compressionLevel]: level } }),
                decompress: (b) => zlib.zstdDecompressSync(b)
            };
    }
}

/**
 * Compresses a response the way the server's `compression` middleware would pick it: JSON only, at
 * least 1 KB, and not already encoded. Blobs (`application/octet-stream`) stay as they are.
 */
function compressForWire(body: Buffer, headers: IncomingHttpHeaders) {
    if (!compressor || headers["content-encoding"] || !headers["content-type"]?.startsWith("application/json") || body.length < 1024) {
        return null;
    }
    const start = performance.now();
    const compressed = compressor.compress(body);
    return { encoding: `${compressor.encoding}:${compressor.level}`, body: compressed, compressMs: Math.round(performance.now() - start) };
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
        let assembled: unknown;
        try {
            assembled = JSON.parse(joined);
        } catch {
            assembled = joined;
        }
        exchange.request.assembled = maxString ? trimStrings(assembled, maxString) : assembled;
        pagedBodies.delete(requestId);
    }
}

function decodeBody(body: Buffer, headers: IncomingHttpHeaders): TraceBody {
    const contentType = headers["content-type"] ?? null;
    if (body.length === 0 || contentType?.startsWith("application/octet-stream")) {
        return { bytes: body.length, contentType, data: null };
    }
    const text = body.toString("utf-8");
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        data = text;
    }
    return { bytes: body.length, contentType, data: maxString ? trimStrings(data, maxString) : data };
}

function decompress(body: Buffer, encoding: string | undefined) {
    switch (encoding) {
        case "gzip": return zlib.gunzipSync(body);
        case "deflate": return zlib.inflateSync(body);
        case "br": return zlib.brotliDecompressSync(body);
        default: return body;
    }
}

/** Copies `value`, replacing strings longer than `limit` with a marker the viewer shows as a preview. */
function trimStrings(value: unknown, limit: number): unknown {
    if (typeof value === "string") {
        return value.length > limit ? { __truncated: value.length, preview: value.slice(0, limit) } : value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => trimStrings(item, limit));
    }
    if (value && typeof value === "object") {
        if ("__truncated" in value && "preview" in value && typeof value.preview === "string") {
            return { __truncated: value.__truncated, preview: value.preview.slice(0, limit) };
        }
        return Object.fromEntries(Object.entries(value).map(([ key, child ]) => [ key, trimStrings(child, limit) ]));
    }
    return value;
}

/**
 * Writes the trace one exchange at a time: a trace of a large database is too long for a single
 * `JSON.stringify()` result.
 */
function writeTrace(file: string, meta: TraceMeta, serialize: (ex: Exchange) => string, wrap = { head: "", tail: "" }) {
    const fd = openSync(file, "w", 0o600);
    try {
        writeSync(fd, `${wrap.head}{"meta":${JSON.stringify(meta)},"exchanges":[\n`);
        for (const [ index, ex ] of exchanges.entries()) {
            writeSync(fd, `${index > 0 ? ",\n" : ""}${serialize(ex)}`);
        }
        const logJson = wrap.head ? JSON.stringify(logs).replace(/</g, "\\u003c") : JSON.stringify(logs);
        writeSync(fd, `\n],"logs":${logJson}}${wrap.tail}`);
    } finally {
        closeSync(fd);
    }
}

function cookieHeader(setCookie: string[] | undefined) {
    return (setCookie ?? []).map((cookie) => cookie.split(";")[0]).join("; ");
}

function httpRequest(baseUrl: string, method: string, requestPath: string, body?: string, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
        const req = http.request(`${baseUrl}${requestPath}`, { method, headers }, (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (chunk: Buffer) => chunks.push(chunk));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf-8") }));
        });
        req.on("error", reject);
        req.end(body);
    });
}

function isPortFree(port: number) {
    return new Promise<boolean>((resolve) => {
        const probe = net.createServer();
        probe.once("error", () => resolve(false));
        probe.listen(port, HOST, () => probe.close(() => resolve(true)));
    });
}

function sleep(ms: number) {
    return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function fail(message: string): never {
    console.error(message);
    stopChildren();
    process.exit(1);
}
