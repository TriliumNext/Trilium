import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket as NodeWebSocket } from "ws";

import type { SyncClient, SyncStatus } from "../src/index.js";
import { createDemoDevice } from "./demo_device.js";
import { startRelayServer } from "./relay_server.js";

/** Returns how the relay answers a connection that isn't from `SyncClient`. */
function probe(port: number, path: string, origin?: string) {
    return new Promise<string>((resolve) => {
        const socket = new NodeWebSocket(`ws://127.0.0.1:${port}${path}`, { origin });
        socket.on("open", () => socket.send(new Uint8Array([ 1 ])));
        socket.on("close", (_code, reason) => resolve(reason.toString()));
        socket.on("error", (error) => resolve(error.message));
    });
}

describe("the relay for development", () => {
    let server: Awaited<ReturnType<typeof startRelayServer>>;
    let clients: SyncClient[] = [];

    async function createDevice(deviceId: string) {
        const statuses: SyncStatus[] = [];
        const conflicts: string[] = [];
        const device = await createDemoDevice({
            port: server.port, deviceId, onStatus: (status) => statuses.push(status), onConflict: (text) => conflicts.push(text)
        });
        device.client.start();
        clients.push(device.client);
        await vi.waitFor(() => expect(statuses.at(-1)).toEqual({ type: "upToDate" }));
        return { ...device, conflicts };
    }

    beforeEach(async () => {
        server = await startRelayServer(0);
    });

    afterEach(async () => {
        for (const client of clients) {
            client.stop();
        }
        clients = [];
        await server.stop();
    });

    it("synchronizes devices over real sockets", async () => {
        const [ a, b ] = [ await createDevice("a"), await createDevice("b") ];
        a.setTitle("Groceries");
        a.addLine("Milk");
        await vi.waitFor(() => expect([ b.getTitle(), b.getContent() ]).toEqual([ "Groceries", "Milk" ]));

        b.client.stop();
        b.setTitle("Shopping");
        b.addLine("Bread");
        a.setTitle("Food");
        a.addLine("Eggs");
        await vi.waitFor(() => expect(server.store.getLog().end).toBe(4));
        b.client.start();

        // A device that joins later receives everything.
        const c = await createDevice("c");
        for (const device of [ a, b, c ]) {
            await vi.waitFor(() => expect([ device.getTitle(), device.getContent() ]).toEqual([ "Food", "Milk\nEggs\nBread" ]));
        }
        expect(b.conflicts).toEqual([ "Another device renamed the note to \"Food\" first. Your title was \"Shopping\"." ]);
        expect(a.conflicts).toEqual([]);
    });

    it("refuses web pages, devices without a name and invalid messages", async () => {
        expect(await probe(server.port, "/?device=a", "https://example.com")).toContain("401");
        expect(await probe(server.port, "/")).toBe("The device has no name");
        expect(await probe(server.port, "/?device=a")).toContain("Expected a value");
    });
});
