import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { WebSocketServer } from "ws";

import { type ChunkStorage, DeviceList, findForgery, MAX_ENCRYPTED_CHUNK_BYTES, MemoryDeviceStore, MemoryRelayStore, RelayChunks, RelayHub, type RelayStore, SqliteRelayStore } from "../src/index.js";
import { crypto, hasher } from "./demo_document.js";
import { openDatabase } from "./node_database.js";

/** Close code for a device that broke the protocol, from the range for applications. */
const REFUSED = 4000;
const KEEP_ALIVE = 60_000;
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
const SIGN_IN_TIMEOUT = 10_000;
const OWNER_KEY_LENGTH = 64;
const CLEANUP_INTERVAL = 60 * 60 * 1000;
const CHUNKS = "/chunks/";
/** The longest reason that fits into a close frame. */
const MAX_REASON_BYTES = 123;

/**
 * Starts a relay for development. It keeps its data in memory or in a new database, and the chunks in a
 * folder that it deletes at the end. The first device that comes creates the document, without a secret, so
 * the relay accepts only connections from this computer, and none from a web page.
 */
export async function startRelayServer(port: number, signInTimeout = SIGN_IN_TIMEOUT, databasePath?: string) {
    const log = randomBytes(6).toString("hex");
    const store = databasePath ? new SqliteRelayStore(openDatabase(databasePath), log) : new MemoryRelayStore(log);
    const folder = await mkdtemp(join(tmpdir(), "sync-relay-"));
    let document: ReturnType<typeof createRelay> | null = null;
    // A device sends the public half of the owner key. It gets the ID of the log, which a snapshot will hold later.
    const server = createServer(async (request, response) => {
        if (request.url?.startsWith(CHUNKS)) {
            const { status, body } = document && !isFromWebPage(request) ? await handleChunk(document.chunks, request) : REFUSAL;
            response.writeHead(status).end(body);
            return;
        }

        const ownerKey = isFromWebPage(request) ? null : await readOwnerKey(request);
        if (!ownerKey) {
            response.writeHead(400).end("Expected an owner key");
            return;
        }

        document ??= createRelay(store, ownerKey, createFolderStorage(folder));
        if (document.ownerKey === ownerKey) {
            response.end(store.getLog().id);
        } else {
            response.writeHead(403).end("The relay already has another document");
        }
    });
    const sockets = new WebSocketServer({
        server,
        maxPayload: MAX_MESSAGE_BYTES,
        verifyClient: ({ req }: { req: IncomingMessage }) => !isFromWebPage(req)
    });

    sockets.on("connection", (socket) => {
        if (!document) {
            socket.close(REFUSED, "The relay has no document yet");
            return;
        }

        const connection = document.hub.connect({
            send: (data) => socket.send(data),
            close: (reason) => socket.close(REFUSED, Buffer.from(reason).subarray(0, MAX_REASON_BYTES))
        });
        socket.on("message", (data: Buffer) => void connection.receive(data).catch((error) => {
            console.error(error);
            socket.terminate();
        }));
        const timer = setTimeout(() => {
            if (!connection.isIdentified()) {
                socket.close(REFUSED, "The device didn't sign in");
            }
        }, signInTimeout);
        socket.on("close", () => {
            clearTimeout(timer);
            connection.disconnect();
        });
        // An error is always followed by `close`.
        socket.on("error", (error) => console.error(error.message));
    });

    const cleanup = setInterval(() => void document?.chunks.deleteUnused().catch(console.error), CLEANUP_INTERVAL);

    // Otherwise, a request over a slow connection can arrive just after the relay closed it.
    server.keepAliveTimeout = KEEP_ALIVE;
    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, "127.0.0.1", resolve);
    });
    return {
        store,
        port: (server.address() as AddressInfo).port,
        async stop() {
            for (const socket of sockets.clients) {
                socket.terminate();
            }
            clearInterval(cleanup);
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
            await rm(folder, { recursive: true });
        }
    };
}

const REFUSAL = { status: 403, body: new Uint8Array() };

function createRelay(store: RelayStore, ownerKey: string, storage: ChunkStorage) {
    const devices = new DeviceList(new MemoryDeviceStore(), crypto, new Uint8Array(Buffer.from(ownerKey, "hex")));
    return {
        ownerKey,
        hub: new RelayHub(store, { crypto, devices, findForgery: (signingKey, change) => findForgery({ crypto, hasher }, signingKey, change) }),
        chunks: new RelayChunks(store, { crypto, hasher, devices, storage, now: Date.now })
    };
}

/** The names of the files are safe, as `RelayChunks` checks the form of each ID. */
function createFolderStorage(folder: string): ChunkStorage {
    return {
        write: (chunkId, data) => writeFile(join(folder, chunkId), data),
        read: async (chunkId) => new Uint8Array(await readFile(join(folder, chunkId))),
        delete: (chunkId) => rm(join(folder, chunkId))
    };
}

async function handleChunk(chunks: RelayChunks, request: IncomingMessage) {
    const parts: Buffer[] = [];
    let length = 0;
    for await (const part of request) {
        parts.push(part);
        length += part.length;
        if (length > MAX_ENCRYPTED_CHUNK_BYTES) {
            return { ...REFUSAL, status: 413 };
        }
    }

    return chunks.handle({
        method: String(request.method),
        chunkId: String(request.url).slice(CHUNKS.length),
        authorization: request.headers.authorization,
        body: new Uint8Array(Buffer.concat(parts))
    });
}

/** Each web page can send requests to this computer, and a browser then names the page. */
function isFromWebPage({ headers }: IncomingMessage) {
    return headers.origin !== undefined;
}

/** Returns `null` if the request holds anything else. */
async function readOwnerKey(request: IncomingMessage) {
    let text = "";
    for await (const chunk of request) {
        text += chunk;
        if (text.length > OWNER_KEY_LENGTH) {
            return null;
        }
    }

    return /^[0-9a-f]{64}$/.test(text) ? text : null;
}
