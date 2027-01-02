import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { type DeviceList, signChallenge } from "./device_list.js";
import type { RegisterKey } from "./register_key.js";
import { BYTES_PER_PART, CHANGES_PER_PART, RelayHub } from "./relay_hub.js";
import { MemoryRelayStore } from "./memory_relay_store.js";
import { type SignedSnapshot, Snapshots } from "./snapshot.js";
import {
    createDeviceList, createTestDevice, createTestKey, seal, signTestRevocation, testCompressor, testCrypto, type TestDevice, testHasher, testNameKey
} from "./test_encryption.js";
import { decodeMessage, encodeMessage, type Message } from "./wire_format.js";

const LOG = "L1";
const title = createTestKey("title");

let store: MemoryRelayStore;
let hub: RelayHub;
/** What the host says about the signature of every change. */
let forgery: string | null;
let devices: DeviceList;
let known: Record<string, TestDevice>;

const createHub = (findForgery = async (_key: Uint8Array, _change: unknown) => forgery) => new RelayHub(store, { crypto: testCrypto, devices, findForgery });

/** Opens a connection that hasn't signed in. */
function open() {
    const received: Message[] = [];
    const closed: string[] = [];
    const connection = hub.connect({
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

/** Answers the challenge in `message`, as a device that claims to be `deviceId`. */
async function answer([ message ]: Message[], { signingKeys, entry }: TestDevice, deviceId: string): Promise<Message> {
    if (message?.type !== "challenge") {
        throw new Error("Expected a challenge");
    }

    return { type: "signIn", deviceId, signature: await signChallenge(testCrypto, signingKeys.privateKey, deviceId, message.challenge), entries: [ entry ] };
}

async function connect(deviceId: string) {
    const device = open();
    await device.send(await answer(device.take(), known[deviceId], deviceId));
    device.take();
    return device;
}

const connectAll = (...ids: string[]) => Promise.all(ids.map(connect));

const read = (seq: number, log = LOG): Message => ({ type: "read", cursor: { log, seq } });

/** A change that creates a register of its own, so it never conflicts. */
function change(deviceId: string, counter: number, key: RegisterKey = createTestKey(`${deviceId}${counter}`), value = "value") {
    return seal({
        metadata: { deviceId, clientChangeId: `${deviceId}${counter}`, counter, log: LOG, base: new Map([ [ key, 0 ] ]), seen: 0, writes: [ key ] },
        values: new Map([ [ key, value ] ])
    });
}

const push = (...changes: ReturnType<typeof change>[]): Message => ({ type: "push", changes });

beforeAll(async () => {
    const [ a, b, c ] = await Promise.all([ "a", "b", "c" ].map(createTestDevice));
    known = { a, b, c };
});

beforeEach(async () => {
    store = new MemoryRelayStore(LOG);
    forgery = null;
    devices = createDeviceList();
    await devices.add(Object.values(known).map(({ entry }) => entry));
    hub = createHub();
});

describe("snapshots", () => {
    const create = async (deviceId: string, signer = deviceId) => {
        const device = known[signer];
        const { publicKey } = await testCrypto.generateEncryptionKeys();
        const snapshots = new Snapshots({
            crypto: testCrypto, hasher: testHasher, compressor: testCompressor, devices, deviceId, signingKey: device.signingKeys.privateKey, nameKey: testNameKey,
            transport: { upload: async () => {}, download: async () => null }, scopeKey: { scope: "root", generation: 1, publicKey },
            getScopeKey: () => undefined, describe: () => ({ name: { entity: null, field: "tree" }, time: 0, minReaderVersion: "" }), remember: () => {}
        });
        return await snapshots.make({ cursor: { log: LOG, seq: 0 }, stateHash: new Uint8Array(32), accepted: [] }, () => false) as SignedSnapshot;
    };
    const publish = (snapshot: SignedSnapshot): Message => ({ type: "publishSnapshot", snapshot });

    it("are kept for the other devices, which ask for them", async () => {
        const [ a, b ] = await connectAll("a", "b");
        await b.send({ type: "readSnapshots" });
        expect(b.take()).toEqual([ { type: "snapshots", snapshots: [] } ]);
        const snapshot = await create("a");
        await a.send(publish(snapshot));
        expect(a.take()).toEqual([ { type: "snapshots", snapshots: [ snapshot ] } ]);
        expect(b.take()).toEqual([]);
        await b.send({ type: "readSnapshots" });
        expect(b.take()).toEqual([ { type: "snapshots", snapshots: [ snapshot ] } ]);

        // The relay doesn't understand one with a newer format, and keeps the one that it has.
        await a.send(publish({ ...snapshot, signedPart: snapshot.signedPart.map((byte, index) => index === 2 ? 2 : byte) }));
        expect(a.take()).toEqual([ { type: "snapshots", snapshots: [ snapshot ] } ]);
        expect(a.closed).toEqual([]);
    });

    it("are refused from a device that didn't make them", async () => {
        for (const snapshot of [ await create("b"), await create("a", "b"), await create("b", "a") ]) {
            const a = await connect("a");
            await a.send(publish(snapshot));
            expect(a.closed).toEqual([ "A device can publish only its own snapshots" ]);
        }
        expect(store.getSnapshots()).toEqual([]);
    });

    it("are ignored if the device leaves during the check", async () => {
        const a = await connect("a");
        const sent = a.send(publish(await create("a")));
        await Promise.resolve();
        a.connection.disconnect();
        await sent;
        expect([ a.take(), store.getSnapshots() ]).toEqual([ [], [] ]);
    });
});

describe("signing in", () => {
    it("gives the device the list of devices, and then lets it read and write", async () => {
        const a = open();
        expect(a.connection.isIdentified()).toBe(false);
        const challenge = a.take();
        expect(challenge).toEqual([ { type: "challenge", challenge: expect.any(Uint8Array) } ]);
        // The device doesn't wait for the answer before it sends the next message.
        await Promise.all([ a.send(await answer(challenge, known.a, "a")), a.send(read(0)) ]);
        expect(a.take()).toMatchObject([ { type: "devices", entries: [ known.a.entry, known.b.entry, known.c.entry ] }, { type: "stream" } ]);
        expect(a.connection.isIdentified()).toBe(true);
        expect(open().take()).not.toEqual(challenge);
    });

    it("is refused without the key of the device, which then keeps its connection", async () => {
        const a = await connect("a");
        const stranger = await createTestDevice("d");
        const replayed = await answer(open().take(), known.a, "a");
        const attempts: ((challenge: Message[]) => Promise<Message>)[] = [
            // Another device of the document, which claims to be this one.
            (challenge) => answer(challenge, known.b, "a"),
            // The answer to another challenge.
            async () => replayed,
            async (challenge) => ({ ...await answer(challenge, stranger, "d"), entries: [] })
        ];
        for (const attempt of attempts) {
            const thief = open();
            await thief.send(await attempt(thief.take()));
            expect(thief.closed).toEqual([ "The device isn't in the list, or its signature is wrong" ]);
            expect(thief.take()).toEqual([]);
            expect(thief.connection.isIdentified()).toBe(false);
        }
        expect(a.closed).toEqual([]);
        await a.send(read(0));
        expect(a.take()).toHaveLength(1);
    });

    it("comes before everything else, and only once", async () => {
        for (const message of [ read(0), push(change("a", 1)), { type: "devices", entries: [ known.a.entry ] } satisfies Message ]) {
            const a = open();
            await a.send(message);
            expect(a.closed).toEqual([ "The device must sign in first" ]);
        }
        expect(store.getLog().end).toBe(0);

        const b = open();
        const signIn = await answer(b.take(), known.b, "b");
        await b.send(signIn);
        await b.send(signIn);
        expect(b.closed).toEqual([ expect.stringContaining("the type signIn") ]);
    });

    it("adds a device that the relay doesn't know, if the owner key signed its entry", async () => {
        const a = await connect("a");
        const added = await createTestDevice("d");
        const d = open();
        await d.send(await answer(d.take(), added, "d"));
        expect(d.take()).toMatchObject([ { type: "devices", entries: { length: 4 } } ]);
        expect(a.take()).toEqual([ { type: "devices", entries: [ added.entry ] } ]);

        const forged = { ...await createTestDevice("e") };
        forged.entry = { ...forged.entry, signature: new Uint8Array(64) };
        const e = open();
        await e.send(await answer(e.take(), forged, "e"));
        expect(e.closed).toEqual([ expect.stringContaining("didn't sign the entry for the device e") ]);
        expect(devices.getSigningKey("e")).toBeUndefined();
    });

    it("has no effect if the device left in the meantime", async () => {
        const a = open();
        const signIn = a.send(await answer(a.take(), known.a, "a"));
        await Promise.resolve();
        a.connection.disconnect();
        await signIn;
        expect(a.connection.isIdentified()).toBe(false);
        expect([ a.take(), a.closed ]).toEqual([ [], [] ]);
    });
});

describe("an invitation", () => {
    const id = new Uint8Array(32).fill(1);
    const other = new Uint8Array(32).fill(2);
    const data = (value: number) => new Uint8Array([ value ]);

    it("connects a new device with the one that made it, and with nobody else", async () => {
        const [ a, b ] = await connectAll("a", "b");
        await a.send({ type: "invite", id });
        const d = open();
        d.take();
        expect(d.connection.isIdentified()).toBe(false);
        await d.send({ type: "join", id, data: data(1) });
        expect(d.connection.isIdentified()).toBe(true);
        await a.send({ type: "pairing", id, data: data(2) });
        await d.send({ type: "pairing", id, data: data(3) });
        // Another invitation, and a device without one.
        await a.send({ type: "pairing", id: other, data: data(4) });
        await a.send({ type: "pairingEnded", id: other });
        await b.send({ type: "pairing", id, data: data(5) });
        await b.send({ type: "pairingEnded", id });
        expect(a.take()).toEqual([ { type: "pairing", id, data: data(1) }, { type: "pairing", id, data: data(3) } ]);
        expect(d.take()).toEqual([ { type: "pairing", id, data: data(2) } ]);
        expect(b.take()).toEqual([]);

        // The new device can't do anything else.
        await d.send(read(0));
        expect(d.closed).toEqual([ "A device can't send a message of the type read during a pairing" ]);
        expect(a.take()).toEqual([ { type: "pairingEnded", id } ]);
        expect([ a.closed, b.closed ]).toEqual([ [], [] ]);
    });

    it("is valid once, and only while its device is connected", async () => {
        const attempt = async () => {
            const d = open();
            d.take();
            await d.send({ type: "join", id, data: data(1) });
            return d;
        };
        const ended = [ { type: "pairingEnded", id } ];
        expect((await attempt()).take()).toEqual(ended);

        const a = await connect("a");
        await a.send({ type: "invite", id });
        // Before anybody used it, there is nobody to talk to.
        await a.send({ type: "pairing", id, data: data(1) });
        const first = await attempt();
        const second = await attempt();
        expect(second.take()).toEqual(ended);
        expect(second.closed).toEqual([ "The invitation isn't valid any more" ]);
        expect([ first.take(), first.closed ]).toEqual([ [], [] ]);

        a.connection.disconnect();
        expect(first.take()).toEqual(ended);
        expect(first.closed).toEqual([ "The pairing ended" ]);

        const returned = await connect("a");
        for (const end of [ { type: "pairingEnded", id }, { type: "invite", id: other } ] satisfies Message[]) {
            await returned.send({ type: "invite", id });
            await returned.send(end);
            expect((await attempt()).take()).toEqual(ended);
        }
        returned.connection.disconnect();
    });
});

describe("a revoked device", () => {
    it("is told so and loses its connection, and the others get the entry", async () => {
        const [ a, b, c ] = await connectAll("a", "b", "c");
        const revocation = await signTestRevocation("b", "a");
        const message: Message = { type: "devices", entries: [ revocation ] };
        await a.send(message);
        expect([ a, b, c ].map((device) => device.take())).toEqual([ [], [ message ], [ message ] ]);
        expect([ a, b, c ].map((device) => device.closed)).toEqual([ [], [ "The device was revoked" ], [] ]);
        await b.send(push(change("b", 1)));
        expect(store.getLog().end).toBe(0);

        // It gets only its revocation when it returns, and nothing that came later.
        await a.send({ type: "devices", entries: [ (await createTestDevice("d")).entry, revocation ] });
        expect(c.take()).toMatchObject([ { entries: { length: 1 } } ]);
        const returned = open();
        await returned.send(await answer(returned.take(), known.b, "b"));
        expect(returned.take()).toEqual([ message ]);
        expect(returned.closed).toEqual([ "The device was revoked" ]);
        expect(returned.connection.isIdentified()).toBe(false);
    });

    it("can't finish what it began", async () => {
        const revocation = await signTestRevocation("b", "a");
        let verified = () => {};
        hub = createHub(() => new Promise((resolve) => {
            verified = () => resolve(null);
        }));
        const [ a, b ] = await connectAll("a", "b");
        const pushed = b.send(push(change("b", 1)));
        await a.send({ type: "devices", entries: [ revocation ] });
        verified();
        await pushed;
        expect(store.getLog().end).toBe(0);
    });

    it("can't be revoked without the owner key", async () => {
        const [ a, b ] = await connectAll("a", "b");
        const { signature } = await signTestRevocation("a");
        await a.send({ type: "devices", entries: [ { ...await signTestRevocation("b"), signature } ] });
        expect(a.closed).toEqual([ expect.stringContaining("didn't sign") ]);
        expect(b.closed).toEqual([]);
    });
});

describe("RelayHub", () => {

    it("answers a push, and sends the change to every device that named its cursor", async () => {
        const [ a, b, c ] = await connectAll("a", "b", "c");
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
        const [ a, b ] = await connectAll("a", "b");
        await b.send(read(0));
        await a.send(push(change("a", 1, title)));
        b.take();
        a.take();
        await a.send(push(change("a", 2, title), change("a", 1, title)));
        expect(a.take()).toMatchObject([ { clientChangeId: "a2", answer: { type: "conflict" } }, { clientChangeId: "a1", answer: { type: "accepted", seq: 1 } } ]);
        expect(b.take()).toEqual([]);
    });

    it("sends a long stream in parts", async () => {
        const a = await connect("a");
        const end = 2 * CHANGES_PER_PART + 1;
        await a.send(push(...Array.from({ length: end }, (_, index) => change("a", index + 1))));
        const b = await connect("b");
        await b.send(read(1));
        expect(b.take().map((message) => message.type === "stream" && [ message.part.from, message.part.to, message.part.end, message.part.entries.length ])).toEqual([
            [ 1, CHANGES_PER_PART + 1, end, CHANGES_PER_PART ],
            [ CHANGES_PER_PART + 1, end, end, CHANGES_PER_PART ]
        ]);
    });

    it("splits a stream by its size too", async () => {
        const a = await connect("a");
        const large = [ 1, 2, 3 ].map((counter) => change("a", counter, undefined, "x".repeat(BYTES_PER_PART * 0.4)));
        await a.send(push(...large));
        const b = await connect("b");
        await b.send(read(0));
        expect(b.take().map((message) => message.type === "stream" && message.part.entries.length)).toEqual([ 2, 1 ]);
    });

    it("replaces the connection of a device that returns", async () => {
        const old = await connect("a");
        const current = await connect("a");
        expect(old.closed).toEqual([ "The device has a new connection" ]);
        // What the old connection still does has no effect on the new one.
        await old.send(push(change("a", 1)));
        old.connection.disconnect();
        expect(store.getLog().end).toBe(0);
        await current.send(read(0));
        expect(current.take()).toHaveLength(1);
        const b = await connect("b");
        await b.send(push(change("b", 1)));
        expect(current.take()).toHaveLength(1);
    });

    it("sends nothing to a device that left", async () => {
        const [ a, b ] = await connectAll("a", "b");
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
            const a = await connect("a");
            await a.connection.receive(data);
            expect(a.closed).toEqual([ expect.stringContaining(reason) ]);
            await a.send(push(change("a", 1)));
            expect(a.take()).toEqual([]);
        }
        expect(store.getLog().end).toBe(0);
    });

    it("closes the connection of a device that sends a forged or incomplete change, and accepts nothing", async () => {
        const b = await connect("b");
        await b.send(push({ ...change("b", 1), segments: [] }));
        expect(b.closed).toEqual([ "A segment is missing" ]);

        forgery = "The signature is wrong";
        const a = await connect("a");
        await a.send(push(change("a", 1)));
        expect(a.closed).toEqual([ forgery ]);
        expect(store.getLog().end).toBe(0);
    });

    it("handles the messages of a device in their order, however long the verification takes", async () => {
        const waiting: (() => void)[] = [];
        hub = createHub(() => new Promise((resolve) => waiting.push(() => resolve(null))));
        const a = await connect("a");
        const sent = [ a.send(push(change("a", 1))), a.send(read(0)) ];
        await new Promise((resolve) => setTimeout(resolve));
        expect(a.take()).toEqual([]);
        waiting[0]();
        await Promise.all(sent);
        expect(a.take().map(({ type }) => type)).toEqual([ "answer", "stream" ]);

        // A device that returns during the verification sends the change again.
        const late = a.send(push(change("a", 2)));
        await new Promise((resolve) => setTimeout(resolve));
        await connect("a");
        waiting[1]();
        await late;
        expect(store.getLog().end).toBe(1);
    });

    it("reports an error of the host, and continues after it", async () => {
        const append = store.append.bind(store);
        store.append = () => {
            throw new Error("The disk is full");
        };
        const a = await connect("a");
        await expect(a.send(push(change("a", 1)))).rejects.toThrow("disk");
        await expect(a.connection.receive(null as unknown as Uint8Array)).rejects.toThrow("'length'");
        store.append = append;
        await a.send(push(change("a", 1)));
        expect(store.getLog().end).toBe(1);
    });
});
