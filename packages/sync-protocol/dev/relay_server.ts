import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

import { WebSocketServer } from "ws";

import { DeviceList, findForgery, MemoryDeviceStore, MemoryRelayStore, RelayHub } from "../src/index.js";
import { crypto, hasher } from "./demo_document.js";

/** Close code for a device that broke the protocol, from the range for applications. */
const REFUSED = 4000;
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
const SIGN_IN_TIMEOUT = 10_000;
const OWNER_KEY_LENGTH = 64;
/** The longest reason that fits into a close frame. */
const MAX_REASON_BYTES = 123;

/**
 * Starts a relay for development. It keeps its data in memory. The first device that comes creates
 * the document, without a secret, so the relay accepts only connections from this computer, and none
 * from a web page.
 */
export async function startRelayServer(port: number, signInTimeout = SIGN_IN_TIMEOUT) {
    const store = new MemoryRelayStore(randomBytes(6).toString("hex"));
    let document: { ownerKey: string, hub: RelayHub } | null = null;
    // A device sends the public half of the owner key. It gets the ID of the log, which a snapshot will hold later.
    const server = createServer(async (request, response) => {
        const ownerKey = isFromWebPage(request) ? null : await readOwnerKey(request);
        if (!ownerKey) {
            response.writeHead(400).end("Expected an owner key");
            return;
        }

        document ??= { ownerKey, hub: createHub(store, ownerKey) };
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
            await new Promise((resolve) => server.close(resolve));
        }
    };
}

function createHub(store: MemoryRelayStore, ownerKey: string) {
    return new RelayHub(store, {
        crypto,
        devices: new DeviceList(new MemoryDeviceStore(), crypto, new Uint8Array(Buffer.from(ownerKey, "hex"))),
        findForgery: (signingKey, change) => findForgery({ crypto, hasher }, signingKey, change)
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
