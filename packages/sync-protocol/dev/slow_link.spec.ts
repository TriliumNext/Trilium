import { once } from "node:events";
import { type AddressInfo, connect, createServer } from "node:net";

import { expect, it } from "vitest";

import { startSlowLink } from "./slow_link.js";

const MEGABYTE = 1_000_000;

it("shares its speed among all connections, and adds the time of a round trip", async () => {
    // Answers the first byte with one byte, and counts the rest.
    let received = 0;
    const server = createServer((socket) => {
        socket.once("data", () => socket.write("a"));
        socket.on("data", (data) => {
            received += data.length;
        });
    }).listen(0, "127.0.0.1");
    await once(server, "listening");
    const link = await startSlowLink((server.address() as AddressInfo).port, { up: 80, down: 80, roundTrip: 60 });

    const sockets = [ 1, 2 ].map(() => connect(link.port, "127.0.0.1"));
    const start = performance.now();
    await Promise.all(sockets.map((socket) => {
        socket.write("a");
        return once(socket, "data");
    }));
    // One round trip for the handshake, and one for the answer.
    expect(performance.now() - start).toBeGreaterThan(118);
    expect(performance.now() - start).toBeLessThan(400);

    const upload = performance.now();
    for (const socket of sockets) {
        socket.write(new Uint8Array(MEGABYTE));
    }
    await expect.poll(() => received, { interval: 5 }).toBe(2 * MEGABYTE + 2);
    // 2 MB at 10 MB/s.
    expect(performance.now() - upload).toBeGreaterThan(200);
    expect(performance.now() - upload).toBeLessThan(600);
    for (const socket of sockets) {
        socket.destroy();
    }
    link.stop();
    server.close();
});
