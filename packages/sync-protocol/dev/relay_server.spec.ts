import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket as NodeWebSocket } from "ws";

import { encodeMessage, type InviterStatus, type SyncClient, type SyncStatus } from "../src/index.js";
import { createDemoDevice } from "./demo_device.js";
import { createDocument, joinDocument, type Membership } from "./demo_document.js";
import { startRelayServer } from "./relay_server.js";

/** Returns why the relay closes a connection that isn't from `SyncClient`. */
function probe(port: number, data?: Uint8Array, origin?: string) {
    return new Promise<string>((resolve) => {
        const socket = new NodeWebSocket(`ws://127.0.0.1:${port}`, { origin });
        socket.on("open", () => data && socket.send(data));
        socket.on("close", (_code, reason) => resolve(reason.toString()));
        socket.on("error", (error) => resolve(error.message));
    });
}

const KEY = "1".repeat(64);
const SIGN_IN_TIMEOUT = 300;

describe("the relay for development", () => {
    let server: Awaited<ReturnType<typeof startRelayServer>>;
    let clients: SyncClient[] = [];
    let first: Awaited<ReturnType<typeof start>> | null;

    /** The first device creates the document, and lets the others join it. */
    async function createDevice(deviceId: string) {
        if (!first) {
            first = await start(await createDocument(server.port, deviceId));
            return first;
        }

        const { invite, approve, inviterStatuses } = first;
        const membership = await joinDocument(invite(), deviceId, deviceId, (status) => {
            if (status.type === "code") {
                void approve(status.code);
            }
        });
        await vi.waitFor(() => expect(inviterStatuses.at(-1)).toEqual({ type: "paired", deviceId }));
        return start(membership);
    }

    async function start(membership: Membership) {
        const statuses: SyncStatus[] = [];
        const inviterStatuses: InviterStatus[] = [];
        const conflicts: string[] = [];
        const device = await createDemoDevice(membership, {
            onStatus: (status) => statuses.push(status),
            onInviterStatus: (status) => inviterStatuses.push(status),
            onConflict: (text) => conflicts.push(text)
        });
        device.client.start();
        clients.push(device.client);
        await vi.waitFor(() => expect(statuses.at(-1)).toEqual({ type: "upToDate" }));
        return { ...device, conflicts, statuses, inviterStatuses };
    }

    beforeEach(async () => {
        server = await startRelayServer(0, SIGN_IN_TIMEOUT);
        first = null;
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

    it("refuses a revoked device, which then stops", async () => {
        const [ a, b ] = [ await createDevice("a"), await createDevice("b") ];
        await vi.waitFor(() => expect(a.getDevices()).toEqual([ "a", "b" ]));
        await a.revoke("b");
        await vi.waitFor(() => expect(b.statuses.at(-1)).toMatchObject({ type: "revoked", revocation: { author: "a" } }));
        expect(a.getDevices()).toEqual([ "a" ]);
        expect(() => b.invite()).toThrow("Only the first device");
        b.setTitle("Shopping");
        a.setTitle("Groceries");
        await vi.waitFor(() => expect(server.store.getLog().end).toBe(1));
        expect(a.getTitle()).toBe("Groceries");
    });

    it("refuses web pages, invalid messages and whoever doesn't sign in", async () => {
        expect(await probe(server.port)).toBe("The relay has no document yet");
        await createDevice("a");
        expect(await probe(server.port, undefined, "https://example.com")).toContain("401");
        expect(await probe(server.port, new Uint8Array([ 1 ]))).toContain("Expected a value");
        expect(await probe(server.port, encodeMessage({ type: "read", cursor: { log: "", seq: 0 } }))).toBe("The device must sign in first");
        expect(await probe(server.port)).toBe("The device didn't sign in");
    });

    it("holds one document, which a web page can't create", async () => {
        const create = async (body: string, headers = {}) => (await fetch(`http://127.0.0.1:${server.port}`, { method: "POST", body, headers })).status;
        expect(await create(KEY, { origin: "https://example.com" })).toBe(400);
        for (const body of [ "", "1", `${KEY}1` ]) {
            expect(await create(body)).toBe(400);
        }
        await createDevice("a");
        expect(await create(KEY)).toBe(403);
        await expect(createDocument(server.port, "b")).rejects.toThrow("already has another document");
    });
});
