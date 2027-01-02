import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket as NodeWebSocket } from "ws";

import { encodeMessage, type SyncClient, type SyncStatus } from "../src/index.js";
import { createDemoDevice } from "./demo_device.js";
import { type DemoDocument, openDemoDocument } from "./demo_document.js";
import { startRelayServer } from "./relay_server.js";

/** Returns how the relay answers a connection that isn't from `SyncClient`. */
function probe(port: number, path: string, origin?: string, data: Uint8Array = new Uint8Array([ 1 ])) {
    return new Promise<string>((resolve) => {
        const socket = new NodeWebSocket(`ws://127.0.0.1:${port}${path}`, { origin });
        socket.on("open", () => socket.send(data));
        socket.on("close", (_code, reason) => resolve(reason.toString()));
        socket.on("error", (error) => resolve(error.message));
    });
}

const KEY = "1".repeat(64);

describe("the relay for development", () => {
    let server: Awaited<ReturnType<typeof startRelayServer>>;
    let clients: SyncClient[] = [];
    let document: DemoDocument;
    let path: string;

    async function createDevice(deviceId: string) {
        const statuses: SyncStatus[] = [];
        const conflicts: string[] = [];
        const device = await createDemoDevice({
            port: server.port, deviceId, document, onStatus: (status) => statuses.push(status), onConflict: (text) => conflicts.push(text)
        });
        device.client.start();
        clients.push(device.client);
        await vi.waitFor(() => expect(statuses.at(-1)).toEqual({ type: "upToDate" }));
        return { ...device, conflicts };
    }

    beforeEach(async () => {
        server = await startRelayServer(0);
        path = join(tmpdir(), `trilium-sync2-${randomUUID()}.json`);
        document = await openDemoDocument(path);
    });

    afterEach(async () => {
        for (const client of clients) {
            client.stop();
        }
        clients = [];
        await server.stop();
        rmSync(path);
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

    it("can't read what it stores", async () => {
        const [ a, b ] = [ await createDevice("a"), await createDevice("b") ];
        a.setTitle("Groceries");
        await vi.waitFor(() => expect(b.getTitle()).toBe("Groceries"));
        const [ { change } ] = server.store.changes;
        const stored = Buffer.from(encodeMessage({ type: "push", changes: [ change ] }));
        expect(stored.length).toBeGreaterThan(500);
        for (const secret of [ "Groceries", "title", "demo" ]) {
            expect(stored.includes(secret)).toBe(false);
        }
    });

    it("refuses a change that another device signed", async () => {
        const a = await createDevice("a");
        a.setTitle("Groceries");
        await vi.waitFor(() => expect(server.store.getLog().end).toBe(1));
        a.client.stop();
        const { change } = server.store.changes[0];
        const forged = encodeMessage({ type: "push", changes: [ change ] });
        expect(await probe(server.port, `/?device=a&key=${KEY}`, undefined, forged)).toBe("The signature is wrong");
    });

    it("refuses web pages, devices without a name and invalid messages", async () => {
        expect(await probe(server.port, `/?device=a&key=${KEY}`, "https://example.com")).toContain("401");
        for (const path of [ "/", "/?device=a", "/?device=a&key=1", `/?key=${KEY}` ]) {
            expect(await probe(server.port, path)).toBe("The device has no name or no key");
        }
        expect(await probe(server.port, `/?device=a&key=${KEY}`)).toContain("Expected a value");
    });
});
