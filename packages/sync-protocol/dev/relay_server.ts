import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { WebSocketServer } from "ws";

import { MemoryRelayStore, RelayHub } from "../src/index.js";

/** Close code for a device that broke the protocol, from the range for applications. */
const REFUSED = 4000;
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;
/** The longest reason that fits into a close frame. */
const MAX_REASON_BYTES = 123;

/**
 * Starts a relay for development. It keeps its data in memory and believes each device its name, so
 * it accepts only connections from this computer, and none from a web page.
 */
export async function startRelayServer(port: number) {
    const store = new MemoryRelayStore(randomBytes(6).toString("hex"));
    const hub = new RelayHub(store);
    // A new device needs the ID of the log, which a snapshot will hold later.
    const server = createServer((_request, response) => response.end(store.getLog().id));
    const sockets = new WebSocketServer({
        server,
        maxPayload: MAX_MESSAGE_BYTES,
        // Each web page can open a WebSocket to this computer, and a browser then names the page.
        verifyClient: ({ req }: { req: { headers: { origin?: string } } }) => req.headers.origin === undefined
    });

    sockets.on("connection", (socket, request) => {
        const deviceId = new URL(request.url ?? "", "ws://localhost").searchParams.get("device");
        if (!deviceId) {
            socket.close(REFUSED, "The device has no name");
            return;
        }

        const connection = hub.connect(deviceId, {
            send: (data) => socket.send(data),
            close: (reason) => socket.close(REFUSED, Buffer.from(reason).subarray(0, MAX_REASON_BYTES))
        });
        socket.on("message", (data: Buffer) => connection.receive(data));
        socket.on("close", () => connection.disconnect());
        // An error is always followed by `close`.
        socket.on("error", (error) => console.error(`${deviceId}: ${error.message}`));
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
