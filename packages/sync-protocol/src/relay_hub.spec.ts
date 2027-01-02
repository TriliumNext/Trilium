import { beforeEach, describe, expect, it } from "vitest";

import type { RegisterKey } from "./register_key.js";
import { CHANGES_PER_PART, RelayHub } from "./relay_hub.js";
import { MemoryRelayStore } from "./memory_relay_store.js";
import { createTestKey, seal } from "./test_encryption.js";
import { decodeMessage, encodeMessage, type Message } from "./wire_format.js";

const LOG = "L1";
const title = createTestKey("title");

let store: MemoryRelayStore;
let hub: RelayHub;
/** What the host says about the signature of every change. */
let forgery: string | null;

function connect(deviceId: string) {
    const received: Message[] = [];
    const closed: string[] = [];
    const connection = hub.connect(deviceId, {
        send: (data) => received.push(decodeMessage(data)),
        close: (reason) => closed.push(reason)
    });
    return {
        connection, closed,
        send: (message: Message) => connection.receive(encodeMessage(message)),
        /** Returns what arrived since the last call. */
        take: () => received.splice(0)
    };
}

const read = (seq: number, log = LOG): Message => ({ type: "read", cursor: { log, seq } });

/** A change that creates a register of its own, so it never conflicts. */
function change(deviceId: string, counter: number, key: RegisterKey = createTestKey(`${deviceId}${counter}`)) {
    return seal({
        metadata: { deviceId, clientChangeId: `${deviceId}${counter}`, counter, log: LOG, base: new Map([ [ key, 0 ] ]), seen: 0, writes: [ key ] },
        values: new Map([ [ key, "value" ] ])
    });
}

const push = (...changes: ReturnType<typeof change>[]): Message => ({ type: "push", changes });

describe("RelayHub", () => {
    beforeEach(() => {
        store = new MemoryRelayStore(LOG);
        forgery = null;
        hub = new RelayHub(store, async () => forgery);
    });

    it("answers a push, and sends the change to every device that named its cursor", async () => {
        const [ a, b, c ] = [ "a", "b", "c" ].map(connect);
        for (const device of [ a, b ]) {
            await device.send(read(0));
            expect(device.take()).toEqual([ { type: "stream", part: { from: 0, to: 0, end: 0, entries: [] } } ]);
        }

        const sent = change("a", 1);
        await a.send(push(sent));
        expect(a.take()).toEqual([
            { type: "answer", clientChangeId: "a1", answer: { type: "accepted", seq: 1 } },
            { type: "stream", part: { from: 0, to: 1, end: 1, entries: [ { seq: 1, clientChangeId: "a1" } ] } }
        ]);
        expect(b.take()).toEqual([ { type: "stream", part: { from: 0, to: 1, end: 1, entries: [ { seq: 1, change: sent } ] } } ]);
        expect(c.take()).toEqual([]);
    });

    it("answers each change of a push by itself, and sends nothing if none is accepted", async () => {
        const [ a, b ] = [ "a", "b" ].map(connect);
        await b.send(read(0));
        await a.send(push(change("a", 1, title)));
        b.take();
        a.take();
        await a.send(push(change("a", 2, title), change("a", 1, title)));
        expect(a.take()).toMatchObject([ { clientChangeId: "a2", answer: { type: "conflict" } }, { clientChangeId: "a1", answer: { type: "accepted", seq: 1 } } ]);
        expect(b.take()).toEqual([]);
    });

    it("sends a long stream in parts", async () => {
        const a = connect("a");
        const end = 2 * CHANGES_PER_PART + 1;
        await a.send(push(...Array.from({ length: end }, (_, index) => change("a", index + 1))));
        const b = connect("b");
        await b.send(read(1));
        expect(b.take().map((message) => message.type === "stream" && [ message.part.from, message.part.to, message.part.end, message.part.entries.length ])).toEqual([
            [ 1, CHANGES_PER_PART + 1, end, CHANGES_PER_PART ],
            [ CHANGES_PER_PART + 1, end, end, CHANGES_PER_PART ]
        ]);
    });

    it("replaces the connection of a device that returns", async () => {
        const old = connect("a");
        const current = connect("a");
        expect(old.closed).toEqual([ "The device has a new connection" ]);
        // What the old connection still does has no effect on the new one.
        await old.send(push(change("a", 1)));
        old.connection.disconnect();
        expect(store.getLog().end).toBe(0);
        await current.send(read(0));
        expect(current.take()).toHaveLength(1);
    });

    it("sends nothing to a device that left", async () => {
        const [ a, b ] = [ "a", "b" ].map(connect);
        await b.send(read(0));
        b.take();
        b.connection.disconnect();
        await a.send(push(change("a", 1)));
        expect(b.take()).toEqual([]);
        expect(b.closed).toEqual([]);
    });

    it("closes the connection of a device that breaks the rules, and accepts nothing", async () => {
        const invalid: [ Uint8Array, string ][] = [
            [ new Uint8Array([ 1 ]), "Expected a value" ],
            [ encodeMessage(push({ ...change("a", 1), signedPart: new Uint8Array([ 0xa1, 0, 2 ]) })), "the format 2" ],
            [ encodeMessage(push(change("a", 1), change("b", 1))), "only its own changes" ],
            [ encodeMessage(read(0, "L0")), "doesn't fit" ],
            [ encodeMessage(read(1)), "doesn't fit" ],
            [ encodeMessage({ type: "stream", part: { from: 0, to: 0, end: 0, entries: [] } }), "the type stream" ]
        ];
        for (const [ data, reason ] of invalid) {
            const a = connect("a");
            await a.connection.receive(data);
            expect(a.closed).toEqual([ expect.stringContaining(reason) ]);
            await a.send(push(change("a", 1)));
            expect(a.take()).toEqual([]);
        }
        expect(store.getLog().end).toBe(0);
    });

    it("closes the connection of a device that sends a forged or incomplete change, and accepts nothing", async () => {
        const b = connect("b");
        await b.send(push({ ...change("b", 1), segments: [] }));
        expect(b.closed).toEqual([ "A segment is missing" ]);

        forgery = "The signature is wrong";
        const a = connect("a");
        await a.send(push(change("a", 1)));
        expect(a.closed).toEqual([ forgery ]);
        expect(store.getLog().end).toBe(0);
    });

    it("handles the messages of a device in their order, however long the verification takes", async () => {
        const waiting: (() => void)[] = [];
        hub = new RelayHub(store, () => new Promise((resolve) => waiting.push(() => resolve(null))));
        const a = connect("a");
        const sent = [ a.send(push(change("a", 1))), a.send(read(0)) ];
        await new Promise((resolve) => setTimeout(resolve));
        expect(a.take()).toEqual([]);
        waiting[0]();
        await Promise.all(sent);
        expect(a.take().map(({ type }) => type)).toEqual([ "answer", "stream" ]);

        // A device that returns during the verification sends the change again.
        const late = a.send(push(change("a", 2)));
        await new Promise((resolve) => setTimeout(resolve));
        connect("a");
        waiting[1]();
        await late;
        expect(store.getLog().end).toBe(1);
    });

    it("reports an error of the host, and continues after it", async () => {
        const append = store.append.bind(store);
        store.append = () => {
            throw new Error("The disk is full");
        };
        const a = connect("a");
        await expect(a.send(push(change("a", 1)))).rejects.toThrow("disk");
        await expect(a.connection.receive(null as unknown as Uint8Array)).rejects.toThrow("'length'");
        store.append = append;
        await a.send(push(change("a", 1)));
        expect(store.getLog().end).toBe(1);
    });
});
