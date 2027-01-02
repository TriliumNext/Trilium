import type { ClientSocket, ClientSocketHandlers } from "../src/index.js";

/** Connects through the `WebSocket` that browsers and Node have. */
export function connectWebSocket(url: string, { onOpen, onMessage, onClose }: ClientSocketHandlers): ClientSocket {
    const socket = new WebSocket(url);
    socket.binaryType = "arraybuffer";
    socket.addEventListener("open", onOpen);
    socket.addEventListener("message", ({ data }) => onMessage(new Uint8Array(data as ArrayBuffer)));
    socket.addEventListener("close", ({ code, reason }) => onClose(reason || `The connection ended with the code ${code}`));
    return {
        send: (data) => socket.send(data as Uint8Array<ArrayBuffer>),
        close: () => socket.close()
    };
}
