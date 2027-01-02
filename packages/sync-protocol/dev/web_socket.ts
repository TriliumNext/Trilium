import { type ClientSocket, type ClientSocketHandlers, createChunkTransport, UPLOAD } from "../src/index.js";
import { crypto, hasher, type Membership } from "./demo_document.js";

/** Moves chunks through `fetch()`, to the same address as the WebSocket. */
export function createHttpTransport({ relay, deviceId, signingKeys }: Membership) {
    return createChunkTransport({
        crypto, hasher, deviceId, signingKey: signingKeys.privateKey,
        async send({ method, chunkId, authorization = "", body }) {
            const response = await fetch(`${relay.replace(/^ws/, "http")}/chunks/${chunkId}`, {
                method, headers: { authorization }, body: method === UPLOAD ? body as Uint8Array<ArrayBuffer> : undefined
            });
            return { status: response.status, body: new Uint8Array(await response.arrayBuffer()) };
        }
    });
}

/** Connects through the `WebSocket` that browsers and Node have. */
export function connectWebSocket(url: string, { onMessage, onClose }: ClientSocketHandlers): ClientSocket {
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    socket.addEventListener("message", ({ data }) => onMessage(new Uint8Array(data as ArrayBuffer)));
    socket.addEventListener("close", ({ code, reason }) => onClose(reason || `The connection ended with the code ${code}`));
    return {
        send: (data) => socket.send(data as Uint8Array<ArrayBuffer>),
        close: () => socket.close()
    };
}
