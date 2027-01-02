import { beforeEach, describe, expect, it } from "vitest";

import { createChunkTransport } from "./chunk_requests.js";
import { CHUNK_BYTES, formatContent, getChunkIds, MAX_INLINE_BYTES, parseContent } from "./content.js";
import { Contents } from "./contents.js";
import { type DeviceList, signChallenge } from "./device_list.js";
import { MemoryContentStore } from "./memory_content_store.js";
import { MemoryRelayStore } from "./memory_relay_store.js";
import { MemoryReplicaStore } from "./memory_replica_store.js";
import { MemoryChunkStorage, RelayChunks, UNUSED_CHUNK_LIFETIME } from "./relay_chunks.js";
import { RelayHub } from "./relay_hub.js";
import { type ConflictResolver, Replica } from "./replica.js";
import { BYTES_PER_PUSH, CHANGES_PER_PUSH, type ClientSocketHandlers, FIRST_DELAY, LONGEST_DELAY, SyncClient, type SyncClientOptions, type SyncStatus, UPLOADS_AT_ONCE } from "./sync_client.js";
import { createDeviceList, createNoise, createTestDevice, createTestKey, hashTestWrite, openChange, seal, signTestRevocation, testCompressor, testCrypto, testHasher } from "./test_encryption.js";
import { decodeMessage, encodeMessage, type Message } from "./wire_format.js";

const LOG = "L1";
const title = createTestKey("title");
const content = createTestKey("content");
const revision = createTestKey("revision");

const identities = new Map(await Promise.all([ "a", "b", "c" ].map(async (id) => [ id, await createTestDevice(id) ] as const)));

let relay: MemoryRelayStore;
let relayDevices: DeviceList;
let hub: RelayHub;
let relayChunks: RelayChunks;
let now: number;

/** Starts a relay without any data, also without the devices. */
function startRelay() {
    relay = new MemoryRelayStore(LOG);
    relayDevices = createDeviceList();
    hub = new RelayHub(relay, { crypto: testCrypto, devices: relayDevices, findForgery: async () => null });
    now = Date.now();
    relayChunks = new RelayChunks(relay, { crypto: testCrypto, hasher: testHasher, devices: relayDevices, storage: new MemoryChunkStorage(), now: () => now });
}

/** Messages in one direction, which arrive in their order until the connection breaks. */
type Pipe = (() => unknown)[];

/** A device whose connection to the relay moves only when the test says so. */
class Device {
    readonly store = new MemoryReplicaStore(LOG);
    readonly statuses: SyncStatus[] = [];
    readonly sent: Message[] = [];
    readonly blobs = new MemoryContentStore();
    readonly contents: Contents;
    readonly uploadErrors: unknown[] = [];
    /** Runs before each upload, which fails if this does. */
    beforeUpload: (chunkId: string) => Promise<void> = async () => {};
    readonly replica: Replica;
    readonly client: SyncClient;
    readonly devices = createDeviceList();
    readonly delays: number[] = [];
    isReachable = true;
    /** How many changes were encrypted. */
    sealed = 0;
    openChange: SyncClientOptions["open"] = async (seq, change) => openChange(seq, change);
    /** Set while the client waits before it connects again. */
    timer: (() => void) | null = null;
    handlers: ClientSocketHandlers | null = null;
    private toRelay: Pipe = [];
    private toDevice: Pipe = [];
    private breakConnection: (() => void) | null = null;
    private lastId = 0;

    constructor(readonly id: string, resolve: ConflictResolver = ({ writes }) => new Map([ ...writes ].map(([ key, { local } ]) => [ key, local ]))) {
        const transport = createChunkTransport({
            crypto: testCrypto, hasher: testHasher, deviceId: id, signingKey: this.identity.signingKeys.privateKey, send: (request) => relayChunks.handle(request)
        });
        this.contents = new Contents(this.blobs, {
            crypto: testCrypto, hasher: testHasher, compressor: testCompressor,
            getName: (key) => ({ entity: { home: "n", type: "note", id: "n" }, field: key === title ? "title" : "content" }),
            transport: {
                ...transport,
                upload: async (chunkId, data) => {
                    await this.beforeUpload(chunkId);
                    await transport.upload(chunkId, data);
                }
            }
        });
        this.replica = new Replica(this.store, {
            deviceId: id, createId: () => `${id}${++this.lastId}`, resolve, hashWrite: hashTestWrite, renew: (values, missing) => this.contents.renew(values, missing)
        });
        this.client = new SyncClient(this.replica, {
            connect: (handlers) => this.connect(handlers),
            devices: this.devices,
            contents: this.contents,
            onUploadFailed: (error) => this.uploadErrors.push(error),
            signIn: async (challenge) => signChallenge(testCrypto, this.identity.signingKeys.privateKey, id, challenge),
            seal: async (change) => {
                this.sealed++;
                return seal(change, (value) => getChunkIds(parseContent(value) ?? { blobId: "", size: 0, data: null, chunks: [] }));
            },
            open: (seq, change) => this.openChange(seq, change),
            schedule: (callback, delay) => {
                this.delays.push(delay);
                this.timer = callback;
                return () => {
                    this.timer = null;
                };
            },
            random: () => 0.5,
            onStatus: (status) => this.statuses.push(status)
        });
    }

    /** Starts the client with its own entry in its list, as after the pairing. */
    async start() {
        await this.devices.add([ this.identity.entry ]);
        this.client.start();
    }

    private get identity() {
        const identity = identities.get(this.id);
        if (!identity) {
            throw new Error(`The device ${this.id} has no keys`);
        }
        return identity;
    }

    private connect(handlers: ClientSocketHandlers) {
        this.handlers = handlers;
        // Each connection has its own pipes, so nothing from an old one arrives.
        const toRelay: Pipe = [];
        const toDevice: Pipe = [];
        Object.assign(this, { toRelay, toDevice });
        let isOpen = true;
        const close = (reason: string) => {
            if (isOpen) {
                isOpen = false;
                connection?.disconnect();
                handlers.onClose(reason);
            }
        };
        this.breakConnection = () => close("lost");
        const connection = this.isReachable
            ? hub.connect({ send: (data) => toDevice.push(() => handlers.onMessage(data)), close: (reason) => toDevice.push(() => close(reason)) })
            : null;
        if (!connection) {
            toDevice.push(() => close("unreachable"));
        }
        return {
            send: (data: Uint8Array) => {
                this.sent.push(decodeMessage(data));
                toRelay.push(() => connection?.receive(data));
            },
            close: () => close("closed")
        };
    }

    /** Delivers one message. Returns whether there was one. */
    async deliver(direction: "toRelay" | "toDevice") {
        const message = this[direction].shift();
        await message?.();
        await this.client.whenIdle();
        return message !== undefined;
    }

    disconnect() {
        this.breakConnection?.();
    }

    elapse() {
        const callback = this.timer;
        this.timer = null;
        callback?.();
    }

    write(value: string) {
        this.replica.write(new Map([ [ title, value ] ]));
        this.client.push();
    }

    /** Writes a blob, whose ID is its text. It is large enough to need a chunk, unless the test says otherwise. */
    writeContent(text: string, key = content, length = MAX_INLINE_BYTES + 1) {
        const blob = Buffer.concat([ Buffer.from(`${text}\0`), createNoise(length) ], length);
        this.blobs.blobs.set(text, blob);
        this.replica.write(new Map([ [ key, formatContent(this.contents.create(text, blob)) ] ]));
        this.client.push();
    }

    async readContent(key = content) {
        const value = parseContent(this.replica.getValue(key) ?? "");
        const blob = value && await this.contents.download(value);
        return blob && new TextDecoder().decode(blob).split("\0")[0];
    }

    takeSent() {
        return this.sent.splice(0);
    }

    get status() {
        return this.statuses.at(-1);
    }
}

async function deliverAll(...devices: Device[]) {
    for (let moved = true; moved;) {
        moved = false;
        for (const device of devices) {
            await device.client.whenIdle();
            moved = await device.deliver("toRelay") || moved;
            moved = await device.deliver("toDevice") || moved;
        }
    }
}

describe("SyncClient", () => {
    let a: Device;
    let b: Device;

    beforeEach(async () => {
        startRelay();
        a = new Device("a");
        b = new Device("b");
        await a.start();
        await b.start();
        await deliverAll(a, b);
    });

    it("sends a change to the other device", async () => {
        expect(a.statuses).toEqual([ { type: "connecting" }, { type: "upToDate" } ]);
        a.write("Groceries");
        await deliverAll(a, b);
        expect(b.replica.getValue(title)).toBe("Groceries");
        expect(a.store.getOutbox()).toEqual([]);
        // An hour without changes needs no messages.
        a.takeSent();
        a.client.push();
        await deliverAll(a, b);
        expect(a.sent).toEqual([]);
    });

    it("sends the result of a conflict by itself", async () => {
        a.write("Groceries");
        b.write("Shopping");
        await deliverAll(a, b);
        expect(a.replica.getValue(title)).toBe(b.replica.getValue(title));
        expect(relay.changes).toHaveLength(2);
    });

    it("sends what was written offline, after it has received what it missed", async () => {
        b.disconnect();
        expect(b.status).toEqual({ type: "disconnected", reason: "lost" });
        b.write("Shopping");
        a.write("Groceries");
        await deliverAll(a, b);
        b.takeSent();
        b.elapse();
        await b.client.whenIdle();
        expect(b.sent).toEqual([]);
        await b.deliver("toDevice");
        b.client.push();
        await b.client.whenIdle();
        expect(b.sent.map(({ type }) => type)).toEqual([ "signIn", "read" ]);
        await deliverAll(a, b);
        expect(b.sent.map(({ type }) => type)).toEqual([ "signIn", "read", "push", "push" ]);
        expect(a.replica.getValue(title)).toBe("Shopping");
    });

    it("sends a change again if the answer was lost, and the relay accepts it once", async () => {
        a.write("Groceries");
        await a.client.whenIdle();
        // The relay never receives the first copy, and the device never receives the answer to the second.
        a.disconnect();
        a.elapse();
        // The challenge, the answer with the request of the stream, the list with the stream, and the push.
        await a.deliver("toDevice");
        await a.deliver("toRelay");
        await a.deliver("toRelay");
        await a.deliver("toDevice");
        await a.deliver("toDevice");
        await a.deliver("toRelay");
        expect(relay.changes).toHaveLength(1);
        a.disconnect();
        a.elapse();
        await deliverAll(a, b);
        expect(relay.changes).toHaveLength(1);
        expect(a.store.getOutbox()).toEqual([]);
        expect(b.replica.getValue(title)).toBe("Groceries");
        // Each copy had the same bytes.
        expect(a.sealed).toBe(1);
    });

    it("splits a large push", async () => {
        a.disconnect();
        for (let index = 0; index <= CHANGES_PER_PUSH; index++) {
            a.replica.write(new Map([ [ createTestKey(`note${index}`), "value" ] ]));
        }
        a.elapse();
        await deliverAll(a, b);
        expect(a.sent.flatMap((message) => message.type === "push" ? [ message.changes.length ] : [])).toEqual([ CHANGES_PER_PUSH, 1 ]);
        expect(b.store.accepted.size).toBe(CHANGES_PER_PUSH + 1);
    });

    it("limits the size of a push, and sends a larger change by itself", async () => {
        a.disconnect();
        for (const [ index, size ] of [ 1.5, 0.4, 0.4, 0.4, 0.1, 0.1 ].entries()) {
            a.replica.write(new Map([ [ createTestKey(`note${index}`), "x".repeat(size * BYTES_PER_PUSH) ] ]));
        }
        a.takeSent();
        a.elapse();
        await deliverAll(a, b);
        expect(a.sent.flatMap((message) => message.type === "push" ? [ message.changes.length ] : [])).toEqual([ 1, 2, 3 ]);
        expect(b.store.accepted.size).toBe(6);
    });

    it("waits for all parts of a long stream before it is up to date", async () => {
        const c = new Device("c");
        c.client.start();
        c.write("Shopping");
        const part = (from: number, to: number): Message => ({ type: "stream", part: { from, to, end: 2, entries: [] } });
        c.handlers?.onMessage(encodeMessage(part(0, 1)));
        await c.client.whenIdle();
        expect(c.status).toEqual({ type: "connecting" });
        expect(c.sent).toEqual([]);
        c.handlers?.onMessage(encodeMessage(part(1, 2)));
        await c.client.whenIdle();
        expect(c.status).toEqual({ type: "upToDate" });
        expect(c.sent).toHaveLength(1);
    });

    it("asks again if a part of the stream is missing", async () => {
        a.takeSent();
        a.handlers?.onMessage(encodeMessage({ type: "stream", part: { from: 5, to: 6, end: 6, entries: [] } }));
        await a.client.whenIdle();
        expect(a.sent).toEqual([ { type: "read", cursor: { log: LOG, seq: 0 } } ]);
    });

    it("waits longer after each failed connection, and starts again after a good one", async () => {
        a.isReachable = false;
        a.disconnect();
        for (let attempt = 0; attempt < 8; attempt++) {
            a.elapse();
            await a.deliver("toDevice");
        }
        expect(a.status).toEqual({ type: "disconnected", reason: "unreachable" });
        expect(a.delays).toEqual([ 1, 2, 4, 8, 16, 32, 60, 60, 60 ].map((seconds) => seconds * 750));
        expect([ FIRST_DELAY, LONGEST_DELAY ]).toEqual([ 1000, 60_000 ]);

        a.isReachable = true;
        a.elapse();
        await deliverAll(a);
        a.disconnect();
        expect(a.delays.at(-1)).toBe(750);

        a.isReachable = false;
        a.elapse();
        await a.deliver("toDevice");
        expect(a.delays.at(-1)).toBe(1500);
        a.client.stop();
        a.client.start();
        await a.deliver("toDevice");
        expect(a.delays.at(-1)).toBe(750);
    });

    it("stops, also while it waits, and can start again", async () => {
        a.disconnect();
        a.client.stop();
        expect(a.timer).toBeNull();
        expect(a.status).toEqual({ type: "stopped" });
        a.client.stop();
        a.write("Groceries");
        expect(a.statuses.filter(({ type }) => type === "stopped")).toHaveLength(1);

        a.client.start();
        a.client.start();
        expect(a.statuses.slice(-2).map(({ type }) => type)).toEqual([ "stopped", "connecting" ]);
        await deliverAll(a, b);
        expect(b.replica.getValue(title)).toBe("Groceries");

        // The close that follows isn't a lost connection.
        a.client.stop();
        expect(a.status).toEqual({ type: "stopped" });
        expect(a.timer).toBeNull();
        b.write("Shopping");
        await deliverAll(b);
        expect(await a.deliver("toDevice")).toBe(false);
    });

    it("ignores what is left of a lost connection", async () => {
        a.handlers?.onMessage(new Uint8Array([ 1 ]));
        a.disconnect();
        await a.client.whenIdle();
        expect(a.status).toEqual({ type: "disconnected", reason: "lost" });

        b.write("Groceries");
        await deliverAll(b);
        a.elapse();
        a.openChange = async (seq, change) => {
            a.disconnect();
            return openChange(seq, change);
        };
        await deliverAll(a);
        expect(a.status).toEqual({ type: "disconnected", reason: "lost" });
        // What it has already received still counts.
        expect(a.replica.getValue(title)).toBe("Groceries");
    });

    it("drops what it was doing if the connection is lost in between", async () => {
        a.takeSent();
        a.write("Groceries");
        a.handlers?.onMessage(encodeMessage({ type: "stream", part: { from: 0, to: 0, end: 0, entries: [] } }));
        // Lets the push begin, which then waits for `seal()`.
        await Promise.resolve();
        a.disconnect();
        await a.client.whenIdle();
        expect(a.sent).toEqual([]);
        a.elapse();
        await deliverAll(a, b);
        expect(b.replica.getValue(title)).toBe("Groceries");
    });

    it("gives up on an error that a new connection wouldn't solve", async () => {
        const messages: Uint8Array[] = [
            new Uint8Array([ 1 ]),
            encodeMessage({ type: "read", cursor: { log: LOG, seq: 0 } }),
            encodeMessage({ type: "stream", part: { from: 0, to: 1, end: 1, entries: [ { seq: 1, clientChangeId: "unknown" } ] } })
        ];
        for (const message of messages) {
            const device = new Device("c");
            device.client.start();
            device.handlers?.onMessage(message);
            await device.client.whenIdle();
            expect(device.status).toEqual({ type: "failed", error: expect.any(Error) });
            expect(device.timer).toBeNull();
        }
    });

    it("doesn't report an error after it was stopped", async () => {
        b.write("Groceries");
        await b.client.whenIdle();
        await b.deliver("toRelay");
        // The stop happens while the device verifies the change, which then turns out to be invalid.
        a.openChange = async () => {
            a.client.stop();
            throw new Error("Invalid signature");
        };
        await deliverAll(a, b);
        expect(a.status).toEqual({ type: "stopped" });

        a.openChange = async () => {
            throw new Error("Invalid signature");
        };
        a.client.start();
        await deliverAll(a, b);
        expect(a.status).toEqual({ type: "failed", error: new Error("Invalid signature") });
    });

    it("learns of the other devices, and sends an entry that is made while it is connected", async () => {
        expect(a.devices.getSigningKey("b")).toBeDefined();
        expect(b.devices.getSigningKey("a")).toBeDefined();
        const { entry } = await createTestDevice("d");
        await a.devices.add([ entry ]);
        a.takeSent();
        b.takeSent();
        a.client.push();
        a.client.push();
        await deliverAll(a, b);
        expect(a.sent).toEqual([ { type: "devices", entries: [ entry ] } ]);
        expect(b.sent).toEqual([]);

        // A device presents only its own entry when it returns.
        b.disconnect();
        b.elapse();
        await deliverAll(b);
        expect(b.sent).toMatchObject([ { type: "signIn", entries: [ { record: { deviceId: "b" } } ] }, { type: "read" } ]);
        expect(b.devices.getSigningKey("d")).toBeDefined();
    });

    it("brings back the entries that a restored relay lost", async () => {
        a.disconnect();
        b.disconnect();
        const revocation = await signTestRevocation("b", "a");
        await a.devices.add([ revocation ]);
        startRelay();
        a.elapse();
        await deliverAll(a);
        expect(relayDevices.getEntries()).toHaveLength(3);
        expect(relayDevices.getRevocation("b")).toBeDefined();
    });

    it("stops for good if the device was revoked", async () => {
        const revocation = await signTestRevocation("b", "a");
        await a.devices.add([ revocation ]);
        a.client.push();
        await deliverAll(a, b);
        expect(b.status).toEqual({ type: "revoked", revocation: revocation.record });
        expect(b.timer).toBeNull();
        expect(a.status).toEqual({ type: "upToDate" });

        // The connection ends while the device verifies the entry.
        b = new Device("b");
        await b.start();
        await b.deliver("toDevice");
        await b.deliver("toRelay");
        b.handlers?.onMessage(encodeMessage({ type: "devices", entries: [ revocation ] }));
        await Promise.resolve();
        b.disconnect();
        expect(b.timer).not.toBeNull();
        await b.client.whenIdle();
        expect(b.status).toMatchObject({ type: "revoked" });
        expect(b.timer).toBeNull();

        // The user stops it during the verification.
        b = new Device("b");
        await b.start();
        b.handlers?.onMessage(encodeMessage({ type: "devices", entries: [ revocation ] }));
        await Promise.resolve();
        b.client.stop();
        await b.client.whenIdle();
        expect(b.status).toEqual({ type: "stopped" });
    });

    it("doesn't believe a relay that only claims a revocation", async () => {
        const revocation = { ...await signTestRevocation("a"), signature: new Uint8Array(64) };
        a.handlers?.onMessage(encodeMessage({ type: "devices", entries: [ revocation ] }));
        await a.client.whenIdle();
        expect(a.status).toMatchObject({ type: "failed" });
        expect(a.devices.getRevocation("a")).toBeUndefined();
    });

    it("uploads a content before the change that names it", async () => {
        let areSent = true;
        a.takeSent();
        a.beforeUpload = async () => {
            areSent = a.sent.length > 0;
        };
        a.writeContent("milk");
        await deliverAll(a, b);
        expect(areSent).toBe(false);
        expect(a.sent).toHaveLength(1);
        expect(await b.readContent()).toBe("milk");

        // The other device knows the blob now, so its copy needs no upload.
        b.beforeUpload = async () => {
            throw new Error("There is nothing to upload");
        };
        b.writeContent("milk", revision);
        await deliverAll(a, b);
        expect(b.uploadErrors).toEqual([]);
        expect(await a.readContent(revision)).toBe("milk");
    });

    it("sends a small content inside the change", async () => {
        a.beforeUpload = async () => {
            throw new Error("There is nothing to upload");
        };
        a.writeContent("milk", content, 4);
        await deliverAll(a, b);
        expect(a.uploadErrors).toEqual([]);
        expect(await b.readContent()).toBe("milk");
    });

    it("sends other changes while an upload runs, and what was written meanwhile after it", async () => {
        let finish = () => {};
        a.beforeUpload = () => new Promise((resolve) => {
            finish = resolve;
        });
        a.writeContent("milk");
        a.write("Groceries");
        await expect.poll(() => a.store.getOutbox().map(({ status }) => status)).toEqual([ "waiting", "sent" ]);
        a.writeContent("bread", revision);
        a.beforeUpload = async () => {};
        finish();
        await deliverAll(a, b);
        expect(b.replica.getValue(title)).toBe("Groceries");
        expect([ await b.readContent(), await b.readContent(revision) ]).toEqual([ "milk", "bread" ]);
    });

    it("sends an edit that needs a chunk which is already on its way", async () => {
        let finish = () => {};
        a.beforeUpload = () => new Promise((resolve) => {
            finish = resolve;
        });
        a.writeContent("milk");
        await expect.poll(() => a.contents.findPending(a.replica.getWaiting().map(({ values }) => values)).length).toBe(1);
        a.writeContent("milk", revision);
        // Lets the client see that the second change has to wait too.
        await new Promise((resolve) => setTimeout(resolve, 20));
        finish();
        await deliverAll(a, b);
        expect(a.store.getOutbox()).toEqual([]);
        expect(await b.readContent(revision)).toBe("milk");
    });

    it("sends each change as soon as its own chunks are uploaded", async () => {
        let finish = () => {};
        a.writeContent("large");
        const large = parseContent(a.replica.getValue(content) ?? "")?.chunks[0].chunkId;
        a.beforeUpload = async (chunkId) => {
            if (chunkId === large) {
                await new Promise<void>((resolve) => {
                    finish = resolve;
                });
            }
        };
        a.writeContent("milk", revision);
        await expect.poll(() => a.store.getOutbox().map(({ status }) => status)).toEqual([ "waiting", "sent" ]);
        finish();
        await deliverAll(a, b);
        expect([ await b.readContent(), await b.readContent(revision) ]).toEqual([ "large", "milk" ]);
    });

    it("uploads several chunks at once", async () => {
        let [ running, most ] = [ 0, 0 ];
        a.beforeUpload = async () => {
            most = Math.max(most, ++running);
            await new Promise((resolve) => setTimeout(resolve, 5));
            running--;
        };
        a.disconnect();
        for (let index = 0; index < UPLOADS_AT_ONCE; index++) {
            a.writeContent(`line ${index}`, index ? createTestKey(`note${index}`) : content);
        }
        a.writeContent("large", revision, UPLOADS_AT_ONCE * CHUNK_BYTES);
        a.elapse();
        await deliverAll(a, b);
        expect(most).toBe(UPLOADS_AT_ONCE);
        expect(a.store.getOutbox()).toEqual([]);
        expect(parseContent(b.replica.getValue(revision) ?? "")?.size).toBe(UPLOADS_AT_ONCE * CHUNK_BYTES);
        expect(await b.readContent(revision)).toBe("large");
    });

    it("sends one push for the uploads that end while it is busy", async () => {
        let finish = () => {};
        a.openChange = async (seq, change) => {
            await new Promise<void>((resolve) => {
                finish = resolve;
            });
            return openChange(seq, change);
        };
        for (const key of [ "x", "y", "z" ]) {
            a.writeContent(key, createTestKey(key));
        }
        a.takeSent();
        a.beforeUpload = () => new Promise((resolve) => {
            setTimeout(resolve, 20);
        });
        b.write("Groceries");
        await b.client.whenIdle();
        await b.deliver("toRelay");
        void a.deliver("toDevice");
        const waiting = () => a.contents.findPending(a.replica.getWaiting().map(({ values }) => values)).length;
        await expect.poll(waiting).toBe(0);
        finish();
        await deliverAll(a, b);
        expect(a.sent.map((message) => message.type === "push" && message.changes.length)).toEqual([ 3 ]);
    });

    it("tries a failed upload again, each time later, without holding up other changes", async () => {
        const error = new Error("The network is down");
        let attempts = 0;
        a.beforeUpload = async () => {
            attempts++;
            throw error;
        };
        a.writeContent("milk");
        await deliverAll(a, b);
        a.write("Groceries");
        await deliverAll(a, b);
        expect(b.replica.getValue(title)).toBe("Groceries");
        expect([ attempts, a.uploadErrors, a.delays, a.status ]).toEqual([ 1, [ error ], [ 750 ], { type: "upToDate" } ]);
        a.elapse();
        await a.client.whenIdle();
        expect([ attempts, a.delays ]).toEqual([ 2, [ 750, 1500 ] ]);

        // One that always fails doesn't stop the others.
        const milk = parseContent(a.replica.getValue(content) ?? "")?.chunks[0].chunkId;
        a.beforeUpload = async (chunkId) => {
            if (chunkId === milk) {
                throw error;
            }
        };
        a.writeContent("bread", revision);
        a.elapse();
        await deliverAll(a, b);
        expect(await b.readContent(revision)).toBe("bread");
        expect(a.uploadErrors).toHaveLength(3);
        expect(b.replica.getValue(content)).toBeUndefined();

        // A new connection doesn't wait, and a success starts the delays from the beginning.
        a.beforeUpload = async () => {};
        a.disconnect();
        a.elapse();
        await deliverAll(a, b);
        expect(await b.readContent()).toBe("milk");
        expect(a.timer).toBeNull();
        a.beforeUpload = async () => {
            throw error;
        };
        a.writeContent("eggs");
        await a.client.whenIdle();
        expect(a.delays.at(-1)).toBe(750);
        a.beforeUpload = async () => {};
        a.elapse();
        await a.client.whenIdle();
        a.beforeUpload = async () => {
            throw error;
        };
        a.writeContent("flour");
        await a.client.whenIdle();
        expect(a.delays.at(-1)).toBe(750);
        a.client.stop();
        expect(a.timer).toBeNull();
    });

    it("stops the uploads with the connection, and continues after the next one", async () => {
        const uploaded: number[] = [];
        a.beforeUpload = async () => {
            uploaded.push(uploaded.length);
            if (uploaded.length === UPLOADS_AT_ONCE) {
                a.disconnect();
            }
            await Promise.resolve();
        };
        a.writeContent("large", content, 2 * UPLOADS_AT_ONCE * CHUNK_BYTES);
        for (const key of [ "x", "y" ]) {
            a.writeContent(key, revision);
        }
        // The chunks have the same bytes, but each has its own upload.
        await a.client.whenIdle();
        expect(uploaded).toHaveLength(UPLOADS_AT_ONCE);
        a.elapse();
        await deliverAll(a, b);
        expect(a.store.getOutbox()).toEqual([]);
        expect(await b.readContent(revision)).toBe("y");

        // An upload that fails with the connection needs no timer of its own.
        a.beforeUpload = async () => {
            a.disconnect();
            throw new Error("The connection is lost");
        };
        a.delays.length = 0;
        a.writeContent("z", revision);
        await a.client.whenIdle();
        expect(a.delays).toEqual([ 750 ]);
    });

    it("uploads a content again if the relay deleted it before the change arrived", async () => {
        a.writeContent("milk");
        await a.client.whenIdle();
        // The push is on its way for more than a day.
        now += 2 * UNUSED_CHUNK_LIFETIME;
        await relayChunks.deleteUnused();
        await deliverAll(a, b);
        expect(a.store.getOutbox()).toEqual([]);
        expect(await b.readContent()).toBe("milk");
        expect(relay.changes.map(({ change }) => change.metadata.counter)).toEqual([ 2 ]);
    });

    it("gives up if the store fails during the uploads", async () => {
        const error = new Error("The disk is full");
        const fail = () => {
            throw error;
        };
        a.beforeUpload = async () => {
            a.replica.getWaiting = (except) => except ? [] : fail();
        };
        a.writeContent("milk");
        await a.client.whenIdle();
        expect(a.status).toEqual({ type: "failed", error });
    });

    it("loses nothing when connections break at any point", { timeout: 60_000 }, async () => {
        for (let seed = 1; seed <= 200; seed++) {
            startRelay();
            let state = seed;
            const below = (limit: number) => {
                state = Math.imul(state ^ (state >>> 15), 0x2C1B3C6D) + 0x9E3779B9 | 0;
                return ((state ^ (state >>> 13)) >>> 0) % limit;
            };

            // A value is a set of edits, and a conflict keeps those of both sides.
            const join = (...values: (string | undefined)[]) => [ ...new Set(values.flatMap((value) => value ? value.split(",") : [])) ].sort().join(",");
            const devices = [ "a", "b", "c" ].map((id) => new Device(id, ({ writes }) =>
                new Map([ ...writes ].map(([ key, { accepted, local } ]) => [ key, join(accepted, local) ]))));
            const edits: string[] = [];
            for (const device of devices) {
                await device.start();
            }
            for (let step = 0; step < 120; step++) {
                const device = devices[below(3)];
                const action = below(20);
                if (action < 3) {
                    const edit = `e${edits.length}`;
                    edits.push(edit);
                    device.write(join(device.replica.getValue(title), edit));
                } else if (action < 5) {
                    device.isReachable = below(4) > 0;
                    device.disconnect();
                } else if (action < 8) {
                    device.elapse();
                } else {
                    await device.deliver(action < 14 ? "toDevice" : "toRelay");
                }
            }

            for (const device of devices) {
                device.isReachable = true;
                device.disconnect();
                device.elapse();
            }
            await deliverAll(...devices);
            for (const device of devices) {
                expect(device.status, `seed ${seed}`).toEqual({ type: "upToDate" });
                expect(device.store.getOutbox(), `seed ${seed}`).toEqual([]);
                expect(device.replica.getValue(title) ?? "", `seed ${seed}`).toBe(join(...edits));
            }
        }
    });
});
