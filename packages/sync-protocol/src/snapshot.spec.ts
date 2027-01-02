import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { concatBytes, encodeUtf8, toHex } from "./bytes.js";
import type { WriteDetails } from "./change_crypto.js";
import { createChunkTransport, ChunkRequestError } from "./chunk_requests.js";
import { CHUNK_BYTES, parseContent } from "./content.js";
import { type ChunkTransport, Contents } from "./contents.js";
import type { KeyPair } from "./crypto.js";
import { type DeviceList, signChallenge } from "./device_list.js";
import { computeRegisterKey, type RegisterKey } from "./register_key.js";
import { publishSnapshot } from "./relay.js";
import { MemoryChunkStorage, RelayChunks } from "./relay_chunks.js";
import { RelayHub } from "./relay_hub.js";
import { type AcceptedWrite, Replica, type ReplicaState } from "./replica.js";
import {
    BYTES_PER_BLOCK, InvalidSnapshotError, isSnapshotDue, parseSnapshot, type SignedSnapshot, type Snapshot, type SnapshotRow, Snapshots, type SnapshotsOptions
} from "./snapshot.js";
import { EMPTY_STATE_HASH, type StateCheck, StateMismatchError } from "./state_hash.js";
import { BLOCKS_AT_ONCE, type ClientSocketHandlers, SyncClient, type SyncStatus } from "./sync_client.js";
import {
    createDeviceList, createNoise, createTestDevice, hashTestWrite, openChange, seal, signTestRevocation, testCompressor, testCrypto, type TestDevice, testHasher, testNameKey
} from "./test_encryption.js";
import { createContentStore, createRelayStore, createReplicaStore, type TestRelayStore, type TestReplicaStore } from "./test_stores.js";
import { decodeMessage, encodeMessage, type Message } from "./wire_format.js";

const LOG = "L1";
const getNote = (id: string) => ({ home: id, type: "note", id });
const createDetails = (id: string, field: string): WriteDetails => ({ name: { entity: getNote(id), field }, time: 1_800_000_000_000, minReaderVersion: "0.112.0" });
const keyOf = ({ name }: WriteDetails) => computeRegisterKey(testHasher, testNameKey, name);

let identities: Map<string, TestDevice>;
let scopeKey: KeyPair;

beforeAll(async () => {
    identities = new Map(await Promise.all([ "a", "b", "c" ].map(async (id) => [ id, await createTestDevice(id) ] as const)));
    scopeKey = await testCrypto.generateEncryptionKeys();
});

function getIdentity(id: string) {
    const identity = identities.get(id);
    if (!identity) {
        throw new Error(`The device ${id} has no keys`);
    }

    return identity;
}

function createOptions(id: string, devices: DeviceList, transport: ChunkTransport): SnapshotsOptions {
    return {
        crypto: testCrypto, hasher: testHasher, compressor: testCompressor, transport, devices, deviceId: id,
        signingKey: getIdentity(id).signingKeys.privateKey, nameKey: testNameKey,
        scopeKey: { scope: "root", generation: 2, publicKey: scopeKey.publicKey },
        getScopeKey: (scope, generation) => scope === "root" && generation === 2 ? scopeKey : undefined
    };
}

describe("a snapshot", () => {
    let chunks: Map<string, Uint8Array>;
    let accepted: [ RegisterKey, AcceptedWrite ][];
    let devices: DeviceList;
    let options: SnapshotsOptions;

    const add = (note: string, value: string | undefined, more: Partial<WriteDetails> = {}) => {
        const details = { ...createDetails(note, "title"), ...more };
        accepted.push([ keyOf(details), { seq: accepted.length + 1, deviceId: "b", clientChangeId: `c${accepted.length}`, value, details } ]);
    };
    const make = async (changed: Partial<SnapshotsOptions> = {}) => {
        const state: ReplicaState = { cursor: { log: LOG, seq: accepted.length }, stateHash: new Uint8Array(32).fill(9), accepted };
        return new Snapshots({ ...options, ...changed }).make(state, () => false) as Promise<SignedSnapshot>;
    };
    const parse = (signed: SignedSnapshot) => parseSnapshot(signed) as Snapshot;
    const load = async (signed: SignedSnapshot, changed: Partial<SnapshotsOptions> = {}) => {
        const snapshots = new Snapshots({ ...options, ...changed });
        const snapshot = parse(signed);
        const { stateHash, blocks } = await snapshots.open(snapshot);
        const rows: (SnapshotRow[] | null)[] = [];
        for (const block of blocks) {
            rows.push(await snapshots.download(snapshot.record, block));
        }
        return { stateHash, rows };
    };

    beforeEach(async () => {
        chunks = new Map();
        accepted = [];
        devices = createDeviceList();
        await devices.add([ getIdentity("a").entry ]);
        options = createOptions("a", devices, {
            upload: async (chunkId, data) => void chunks.set(chunkId, data),
            download: async (chunkId) => chunks.get(chunkId) ?? null
        });
    });

    it("holds every value with what the devices know of it", async () => {
        add("shoppingList", "Groceries", { migratedFrom: { log: "L0", seq: 99 } });
        add("n2", "");
        const signed = await make();
        expect(parse(signed).record).toMatchObject({ deviceId: "a", scope: "root", generation: 2, position: { log: LOG, seq: 2 }, chunks: [ ...chunks.keys() ] });
        const { rows, stateHash } = await load(signed);
        expect(stateHash).toEqual(new Uint8Array(32).fill(9));
        expect(rows).toEqual([ accepted.map(([ registerKey, write ]) => ({ registerKey, write })) ]);
        // The relay learns neither names nor values.
        const visible = Buffer.concat([ signed.signedPart, ...chunks.values() ]);
        for (const secret of [ "Groceries", "shoppingList", "title", accepted[0][0] ]) {
            expect(visible.includes(secret)).toBe(false);
        }
    });

    it("is empty for an empty document", async () => {
        expect((await load(await make())).rows).toEqual([]);
    });

    it("is split into blocks, also in the middle of a note", async () => {
        const value = Buffer.from(createNoise(BYTES_PER_BLOCK / 8)).toString("hex");
        for (let index = 0; index < 9; index++) {
            add(`n${index}`, value);
        }
        // A value larger than a chunk makes a block of several ones.
        add("large", "x".repeat(CHUNK_BYTES));
        const signed = await make();
        const { rows } = await load(signed);
        expect(rows.map((block) => block?.length)).toEqual([ 4, 4, 2 ]);
        expect(rows.flat().map((row) => row?.write)).toEqual(accepted.map(([ , write ]) => write));
        expect(chunks.size).toBe(4);
    });

    it("isn't made with a value that the device can't read, or after the device stopped", async () => {
        add("n1", undefined);
        await expect(make()).rejects.toThrow("can't read the value of the register");
        accepted = [];
        add("n1", "a");
        const state = { cursor: { log: LOG, seq: 1 }, stateHash: EMPTY_STATE_HASH, accepted };
        expect(await new Snapshots(options).make(state, () => true)).toBeNull();
        expect(chunks.size).toBe(0);
    });

    it("is refused if its author isn't in the list, or didn't sign it", async () => {
        add("n1", "a");
        const signed = await make();
        const altered = { ...signed, signedPart: (await make()).signedPart };
        const byStranger = await make({ deviceId: "b", signingKey: getIdentity("b").signingKeys.privateKey });
        for (const invalid of [ altered, byStranger, await make({ signingKey: getIdentity("b").signingKeys.privateKey }) ]) {
            await expect(load(invalid)).rejects.toThrow(InvalidSnapshotError);
        }
        await expect(load(signed, { getScopeKey: () => undefined })).rejects.toThrow("No key");
        const { publicKey, privateKey } = await testCrypto.generateEncryptionKeys();
        await expect(load(signed, { getScopeKey: () => ({ publicKey, privateKey }) })).rejects.toThrow("No key");
    });

    it("is found by its scope, unless its author was revoked or this version can't read it", async () => {
        add("n1", "a");
        const signed = await make();
        const other = await make({ scopeKey: { ...options.scopeKey, scope: "other" } });
        const newer = { ...signed, signedPart: signed.signedPart.map((byte, index) => index === 2 ? 2 : byte) };
        const snapshots = new Snapshots(options);
        expect(snapshots.find([ newer, other, signed ])).toEqual(parseSnapshot(signed));
        expect(snapshots.find([ newer, other, { ...signed, signedPart: new Uint8Array([ 1 ]) } ])).toBeUndefined();
        await devices.add([ await signTestRevocation("a") ]);
        expect(snapshots.find([ signed ])).toBeUndefined();
        expect(() => parseSnapshot({ ...signed, signedPart: null as unknown as Uint8Array })).toThrow(TypeError);
    });

    it("is refused if a block isn't the one that was signed", async () => {
        add("n1", "a");
        const signed = await make();
        const [ chunkId ] = chunks.keys();
        chunks.set(chunkId, createNoise(4096));
        await expect(load(signed)).rejects.toThrow(InvalidSnapshotError);
        chunks.delete(chunkId);
        expect((await load(signed)).rows).toEqual([ null ]);
        // An error of the host says nothing about the snapshot.
        const broken = { ...testCrypto, decrypt: async () => ({ length: 1, 0: 0xa1 }) as unknown as Uint8Array };
        await expect(load(signed, { crypto: broken })).rejects.toThrow(TypeError);
        await expect(load(signed, { transport: { ...options.transport, download: () => Promise.reject(new Error("offline")) } })).rejects.toThrow("offline");
    });

    it("is refused if its author made it wrongly", async () => {
        const expectInvalid = async (signed: Promise<SignedSnapshot>, message: string) => {
            const error = await load(await signed).catch((reason: unknown) => reason);
            expect(error).toBeInstanceOf(InvalidSnapshotError);
            expect(String(error)).toContain(message);
        };
        add("n1", "a");
        const [ [ key, write ] ] = accepted;
        // The name of another register, and a change after the position.
        accepted = [ [ key, { ...write, details: createDetails("n2", "title") } ] ];
        await expectInvalid(make(), "a wrong name");
        accepted = [ [ key, { ...write, seq: 2 } ] ];
        await expectInvalid(make(), "a wrong name or number");
        accepted = [ [ key, write ] ];

        /** Alters what is encrypted, as a device with a fault would. */
        const altering = (isIndex: boolean, alter: (data: Uint8Array) => Uint8Array) => make({ crypto: {
            ...testCrypto, encrypt: (chunkKey, nonce, plaintext, data) => testCrypto.encrypt(chunkKey, nonce, (data.length === 0) === isIndex ? alter(plaintext) : plaintext, data)
        } });
        expect((await load(await altering(true, (data) => data))).rows).toHaveLength(1);
        await expectInvalid(altering(true, () => new Uint8Array([ 1 ])), "Expected");
        // The size of the block, which then needs more chunks than it has.
        await expectInvalid(altering(true, (data) => {
            const position = data.findIndex((byte, index) => index > 36 && byte === 0x82) + 1;
            return concatBytes(data.subarray(0, position), new Uint8Array([ 0x1a, 1, 0, 0, 0 ]), data.subarray(position + (data[position] === 0x18 ? 2 : 1)));
        }), "can't have 1 chunks");
        // The block is CBOR, but doesn't hold rows.
        const snapshots = new Snapshots(options);
        Object.assign(snapshots, { encodeBlocks: () => [ encodeUtf8("x") ] });
        const state = { cursor: { log: LOG, seq: 1 }, stateHash: EMPTY_STATE_HASH, accepted };
        await expectInvalid(snapshots.make(state, () => false) as Promise<SignedSnapshot>, "Expected");
    });

    it("is replaced once the log has grown by a quarter", async () => {
        const at = (seq: number, log = LOG) => ({ record: { position: { log, seq } } }) as Snapshot;
        const isDue = (current: Snapshot | undefined, seq: number) => isSnapshotDue(current, { log: LOG, seq });
        expect([ isDue(undefined, 99), isDue(undefined, 100) ]).toEqual([ false, true ]);
        expect([ isDue(at(100), 199), isDue(at(100), 200) ]).toEqual([ false, true ]);
        expect([ isDue(at(4000), 4999), isDue(at(4000), 5000) ]).toEqual([ false, true ]);
        // One of a log that a restored relay has left.
        expect(isDue(at(4000, "L0"), 100)).toBe(true);
    });

    // Snapshots of another version must stay readable, so these bytes must never change.
    it("never changes", async () => {
        add("n1", "Groceries", { migratedFrom: { log: "L0", seq: 99 } });
        let calls = 0;
        const plaintexts: string[] = [];
        const signed = await make({ crypto: {
            ...testCrypto,
            getRandomBytes: (length) => new Uint8Array(length).fill(++calls),
            generateEncryptionKeys: async () => ({ ...scopeKey, publicKey: new Uint8Array(32).fill(3) }),
            agree: async () => new Uint8Array(32).fill(4),
            encrypt: async (_key, _nonce, plaintext, data) => {
                plaintexts.push(toHex(plaintext).replace(/(00)+$/, ""), toHex(data));
                return new Uint8Array([ 5 ]);
            }
        }, compressor: { ...testCompressor, deflate: (data) => data } });
        expect(toHex(testHasher.sha256(encodeUtf8(plaintexts.join())))).toBe("8073dd66c2a388f6d072c55398273fe3e15068a7e36339d6a004e90636f6565a");
        expect(toHex(signed.signedPart)).toBe([
            "a8", "0001", "016161", "0264726f6f74", "0302", "0482624c3101", `05817820${Buffer.from("01".repeat(16)).toString("hex")}`, `065820${"03".repeat(32)}`, "074105"
        ].join(""));
    });
});

describe("a device that starts from a snapshot", () => {
    let relay: TestRelayStore;
    let hub: RelayHub;
    let storage: MemoryChunkStorage;
    let relayChunks: RelayChunks;

    /** A device whose messages arrive by themselves, in their order. */
    class Device {
        readonly store: TestReplicaStore;
        readonly replica: Replica;
        readonly client: SyncClient;
        readonly snapshots: Snapshots;
        readonly devices = createDeviceList();
        readonly statuses: SyncStatus[] = [];
        readonly errors: unknown[] = [];
        readonly sent: Message[] = [];
        readonly received: Message[] = [];
        readonly details = new Map<RegisterKey, WriteDetails>();
        readonly downloads: string[] = [];
        readonly blobs = createContentStore();
        /** Runs before each download of a block, which fails if this does. */
        beforeDownload: (count: number) => void | Promise<void> = () => {};
        /** Runs after the device has signed in, before the relay answers. */
        afterSignIn = () => {};
        retry: (() => void) | null = null;
        private lastId = 0;
        private handlers: ClientSocketHandlers | null = null;

        constructor(readonly id: string, { expected, hasSnapshots = true }: { expected?: StateCheck, hasSnapshots?: boolean } = {}) {
            this.store = createReplicaStore(LOG, expected);
            const transport = createChunkTransport({
                crypto: testCrypto, hasher: testHasher, deviceId: id, signingKey: getIdentity(id).signingKeys.privateKey, send: (request) => relayChunks.handle(request)
            });
            const contents = new Contents(this.blobs, {
                crypto: testCrypto, hasher: testHasher, compressor: testCompressor, transport, getName: (key) => this.describe(key).name
            });
            this.replica = new Replica(this.store, {
                deviceId: id, createId: () => `${id}${++this.lastId}`, hashWrite: hashTestWrite,
                resolve: ({ writes }) => new Map([ ...writes ].map(([ key, { local } ]) => [ key, local ])),
                describe: (key) => this.describe(key),
                renew: () => new Map()
            });
            this.snapshots = new Snapshots(createOptions(id, this.devices, {
                ...transport,
                download: async (chunkId) => {
                    this.downloads.push(chunkId);
                    await this.beforeDownload(this.downloads.length);
                    return transport.download(chunkId);
                }
            }));
            this.client = new SyncClient(this.replica, {
                connect: (handlers) => this.connect(handlers),
                devices: this.devices,
                contents,
                onUploadFailed: (error) => this.errors.push(error),
                ...(hasSnapshots && { snapshots: this.snapshots, onSnapshotFailed: (error: unknown) => this.errors.push(error) }),
                signIn: (challenge) => signChallenge(testCrypto, getIdentity(id).signingKeys.privateKey, id, challenge),
                seal: async (change) => seal(change),
                open: async (seq, change) => openChange(seq, change),
                schedule: (callback) => {
                    this.retry = callback;
                    return () => {
                        this.retry = null;
                    };
                },
                random: () => 0,
                onStatus: (status) => this.statuses.push(status)
            });
        }

        describe(key: RegisterKey) {
            return this.details.get(key) ?? createDetails("unknown", "title");
        }

        private connect(handlers: ClientSocketHandlers) {
            this.handlers = handlers;
            const connection = hub.connect({
                send: (data) => setImmediate(() => {
                    this.received.push(decodeMessage(data));
                    handlers.onMessage(data);
                }),
                close: (reason) => setImmediate(() => handlers.onClose(reason))
            });
            return {
                send: (data: Uint8Array) => {
                    this.sent.push(decodeMessage(data));
                    void connection.receive(data);
                    if (this.sent.at(-1)?.type === "signIn") {
                        this.afterSignIn();
                    }
                },
                close: () => connection.disconnect()
            };
        }

        /** Delivers a message that the relay never sent. */
        receive(message: Message) {
            this.handlers?.onMessage(encodeMessage(message));
        }

        loseConnection() {
            this.handlers?.onClose("lost");
        }

        async start(status: SyncStatus["type"] = "upToDate") {
            await this.devices.add([ ...identities.values() ].map(({ entry }) => entry));
            this.client.start();
            await this.expectStatus(status);
            return this;
        }

        async expectStatus(type: SyncStatus["type"]) {
            await vi.waitFor(() => expect(this.statuses.at(-1)?.type).toBe(type));
            await this.client.whenIdle();
        }

        write(note: string, value: string, field = "title") {
            const details = createDetails(note, field);
            this.details.set(keyOf(details), details);
            this.replica.write(new Map([ [ keyOf(details), value ] ]));
        }

        /** Writes many notes, one change for each. */
        async fill(count: number, prefix = "n") {
            for (let index = 0; index < count; index++) {
                this.write(`${prefix}${index}`, `${prefix}${index}`);
            }
            this.client.push();
            await vi.waitFor(() => expect(this.store.getOutbox()).toEqual([]));
        }

        async updateSnapshot() {
            const before = this.received.length;
            this.client.updateSnapshot();
            await vi.waitFor(() => expect(this.received.slice(before).some(({ type }) => type === "snapshots")).toBe(true));
            await this.client.whenIdle();
        }

        getTypes() {
            return this.sent.map(({ type }) => type);
        }

        /** Checks that two devices hold the same. */
        expectSame(other: Device) {
            expect([ ...this.store.accepted ].sort()).toEqual([ ...other.store.accepted ].sort());
            expect(this.store.getStateHash()).toEqual(other.store.getStateHash());
            expect(this.store.getCursor()).toEqual(other.store.getCursor());
        }
    }

    const getSnapshotSeq = () => relay.getSnapshots().map(({ record }) => record.position.seq);
    /** Makes blocks of one row, so that a test has several of them. */
    const useSmallBlocks = (device: Device) => {
        const snapshots = device.snapshots as unknown as { encodeBlocks(accepted: ReplicaState["accepted"]): Generator<Uint8Array> };
        const encodeBlocks = snapshots.encodeBlocks.bind(snapshots);
        snapshots.encodeBlocks = function* (accepted) {
            const all = [ ...accepted ];
            for (let start = 0; start < all.length; start += 10) {
                yield* encodeBlocks(all.slice(start, start + 10));
            }
        };
    };

    beforeEach(() => {
        relay = createRelayStore(LOG);
        storage = new MemoryChunkStorage();
        const devices = createDeviceList();
        hub = new RelayHub(relay, { crypto: testCrypto, devices, findForgery: async () => null });
        relayChunks = new RelayChunks(relay, { crypto: testCrypto, hasher: testHasher, devices, storage, now: Date.now });
    });

    it("gets the same data, and only the later changes from the stream", async () => {
        const a = await new Device("a").start();
        const blob = { blobId: "b1", size: 5000, chunks: [ { chunkId: "01".repeat(16), chunkKey: "02".repeat(32), hash: "03".repeat(32) } ] };
        a.write("file", JSON.stringify(blob), "content");
        await a.fill(99);
        await a.updateSnapshot();
        expect(getSnapshotSeq()).toEqual([ 100 ]);
        await a.fill(3, "late");

        const { seq } = a.store.getCursor();
        const b = await new Device("b", { expected: { seq, stateHash: a.store.getStateHash() } }).start();
        b.expectSame(a);
        expect(b.getTypes()).toEqual([ "signIn", "readSnapshots", "read" ]);
        expect(b.received.flatMap((message) => message.type === "stream" ? [ message.part.from, message.part.entries.length ] : [])).toEqual([ 100, 3 ]);
        expect([ b.store.getExpectedState(), b.store.getLoading(), b.errors ]).toEqual([ null, null, [] ]);
        expect(b.store.getAccepted(keyOf(createDetails("n7", "title")))?.details).toEqual(createDetails("n7", "title"));
        expect(b.blobs.getContent("b1")).toEqual(parseContent(JSON.stringify(blob)));

        // From here on, it is a device like any other.
        b.write("n7", "Renamed");
        b.client.push();
        await vi.waitFor(() => a.expectSame(b));
    });

    it("reads the stream if there is no snapshot, or if it doesn't use them", async () => {
        const a = await new Device("a").start();
        await a.fill(100);
        const b = await new Device("b").start();
        expect(b.getTypes()).toEqual([ "signIn", "readSnapshots", "read" ]);
        b.expectSame(a);
        await a.updateSnapshot();
        const c = await new Device("c", { hasSnapshots: false }).start();
        expect(c.getTypes()).toEqual([ "signIn", "read" ]);
        c.expectSame(a);
        // A relay with a fault can send them to it.
        c.client.updateSnapshot();
        c.receive({ type: "snapshots", snapshots: relay.getSnapshots() });
        await c.client.whenIdle();
        expect(c.statuses.at(-1)).toEqual({ type: "upToDate" });
    });

    it("keeps what the user wrote before, and sends it after the snapshot", async () => {
        const a = await new Device("a").start();
        await a.fill(100);
        await a.updateSnapshot();
        const b = new Device("b");
        b.write("n1", "Mine");
        b.write("new", "Mine");
        await b.start();
        await vi.waitFor(() => a.expectSame(b));
        expect(b.store.getCursor().seq).toBe(102);
        expect(a.replica.getValue(keyOf(createDetails("n1", "title")))).toBe("Mine");
    });

    it("reads the stream if the relay can already have a change of it", async () => {
        const a = await new Device("a").start();
        await a.fill(100);
        await a.updateSnapshot();
        const b = new Device("b");
        b.write("new", "Mine");
        b.replica.takeOutgoing();
        await b.start();
        expect(b.getTypes()).toEqual([ "signIn", "read", "push" ]);
    });

    it("doesn't load a snapshot that the relay sends unasked, as it would replace what the device has", async () => {
        const a = await new Device("a").start();
        await a.fill(100);
        await a.updateSnapshot();
        await a.fill(5, "late");
        a.loseConnection();
        a.write("n1", "Mine");
        a.afterSignIn = () => a.receive({ type: "snapshots", snapshots: relay.getSnapshots() });
        a.retry?.();
        await a.expectStatus("upToDate");
        await vi.waitFor(() => expect(a.store.getCursor().seq).toBe(106));
        expect([ a.downloads, a.store.accepted.size ]).toEqual([ [], 105 ]);
    });

    it("continues with the next block after the connection was lost or a download failed", async () => {
        const a = await new Device("a").start();
        useSmallBlocks(a);
        await a.fill(100);
        await a.updateSnapshot();
        const b = new Device("b");
        b.beforeDownload = (count) => {
            if (count === 6) {
                throw new ChunkRequestError(500, "x");
            }
            if (count === 11) {
                b.loseConnection();
            }
        };
        await b.start("disconnected");
        expect(b.statuses.at(-1)).toEqual({ type: "disconnected", reason: expect.stringContaining("the status 500") });
        expect(b.store.getLoading()?.blocks).toBe(5);
        expect(b.store.getCursor().seq).toBe(0);

        b.retry?.();
        await b.expectStatus("disconnected");
        expect(b.statuses.at(-1)).toEqual({ type: "disconnected", reason: "lost" });
        const loaded = b.store.getLoading()?.blocks ?? 0;
        expect(loaded).toBeGreaterThanOrEqual(5);
        expect(loaded).toBeLessThan(10);
        const before = b.downloads.length;
        b.retry?.();
        await b.expectStatus("upToDate");
        expect(b.downloads.length - before).toBe(10 - loaded);
        b.expectSame(a);
        expect(b.errors).toEqual([]);
    });

    it("downloads a few blocks at once", async () => {
        const a = await new Device("a").start();
        useSmallBlocks(a);
        await a.fill(100);
        await a.updateSnapshot();
        const b = new Device("b");
        let [ running, most ] = [ 0, 0 ];
        b.beforeDownload = async () => {
            most = Math.max(most, ++running);
            await new Promise((resolve) => setTimeout(resolve, 2));
            running--;
        };
        await b.start();
        expect(most).toBe(BLOCKS_AT_ONCE);
        b.expectSame(a);
    });

    it("starts again with a newer snapshot that replaced this one", async () => {
        const a = await new Device("a").start();
        useSmallBlocks(a);
        await a.fill(100);
        await a.updateSnapshot();
        const b = new Device("b");
        b.beforeDownload = async (count) => {
            if (count === 5) {
                await a.fill(100, "late");
                await a.updateSnapshot();
            }
        };
        await b.start();
        expect(getSnapshotSeq()).toEqual([ 200 ]);
        expect(b.getTypes()).toEqual([ "signIn", "readSnapshots", "readSnapshots", "read" ]);
        b.expectSame(a);
    });

    it("reads the stream if the snapshot isn't complete or was altered", async () => {
        const a = await new Device("a").start();
        useSmallBlocks(a);
        await a.fill(100);
        await a.updateSnapshot();
        const [ first ] = relay.getSnapshots();
        const last = first.record.chunks[9];
        const original = storage.chunks.get(last);
        const expectFallback = async (error: RegExp) => {
            const b = await new Device("b").start();
            expect(b.errors).toEqual([ expect.any(InvalidSnapshotError) ]);
            expect(String(b.errors[0])).toMatch(error);
            expect(b.getTypes().at(-1)).toBe("read");
            b.expectSame(a);
            expect(b.store.getLoading()).toBeNull();
            b.client.stop();
        };
        storage.chunks.delete(last);
        await expectFallback(/doesn't have all blocks/);
        storage.chunks.set(last, createNoise(4096));
        await expectFallback(/something else for the chunk/);
        if (original) {
            storage.chunks.set(last, original);
        }

        // The author left out a value.
        const snapshot = await a.snapshots.make({ ...a.replica.readState(), accepted: [ ...a.store.accepted ].slice(1) }, () => false);
        expect(publishSnapshot(relay, parseSnapshot(snapshot as SignedSnapshot) as Snapshot, 0)).toBe(true);
        await expectFallback(/isn't complete/);
    });

    it("stops if the device that invited it had other data", async () => {
        const a = await new Device("a").start();
        await a.fill(100);
        await a.updateSnapshot();
        await a.fill(5, "late");
        const other = new Uint8Array(32).fill(1);
        for (const seq of [ 100, 103, 105 ]) {
            const b = await new Device("b", { expected: { seq, stateHash: other } }).start("failed");
            expect(b.statuses.at(-1)).toEqual({ type: "failed", error: expect.any(StateMismatchError) });
        }
        // The device never had the state from before the snapshot.
        const b = await new Device("b", { expected: { seq: 99, stateHash: other } }).start();
        expect(b.store.getExpectedState()).toBeNull();
    });

    it("makes a snapshot only if one is needed, and one at a time", async () => {
        const a = new Device("a");
        a.client.updateSnapshot();
        await a.start();
        await a.fill(99);
        await a.updateSnapshot();
        expect(getSnapshotSeq()).toEqual([]);
        await a.fill(1, "late");
        a.client.updateSnapshot();
        a.client.updateSnapshot();
        await a.updateSnapshot();
        await a.client.whenIdle();
        expect(getSnapshotSeq()).toEqual([ 100 ]);
        expect(a.getTypes().filter((type) => type === "publishSnapshot")).toHaveLength(1);
        await a.updateSnapshot();
        expect(getSnapshotSeq()).toEqual([ 100 ]);
        expect(a.errors).toEqual([]);
    });

    it("doesn't hold up the changes while it makes a snapshot, which doesn't get them", async () => {
        const a = await new Device("a").start();
        useSmallBlocks(a);
        await a.fill(100);
        const write = storage.write.bind(storage);
        let release = () => {};
        const waiting = new Promise<void>((resolve) => {
            release = resolve;
        });
        storage.write = async (...args) => {
            await waiting;
            await write(...args);
        };
        a.client.updateSnapshot();
        await vi.waitFor(() => expect(a.received.at(-1)?.type).toBe("snapshots"));
        await a.fill(1, "late");
        a.client.updateSnapshot();
        const original = new Map(a.details);
        const keys = Array.from({ length: 100 }, (_, index) => keyOf(createDetails(`n${index}`, "title")));
        for (const key of keys) {
            a.details.set(key, { ...a.describe(key), time: 5, minReaderVersion: "9.0.0" });
        }
        a.replica.write(new Map(keys.map((key) => [ key, "Renamed" ])));
        a.client.push();
        await vi.waitFor(() => expect(a.store.getCursor().seq).toBe(102));
        release();
        await a.client.whenIdle();
        await vi.waitFor(() => expect(getSnapshotSeq()).toEqual([ 100 ]));
        expect(a.getTypes().filter((type) => type === "publishSnapshot")).toHaveLength(1);
        // Each value is there with its own details, not with those of the later one.
        const [ snapshot ] = relay.getSnapshots();
        const { blocks } = await a.snapshots.open(snapshot);
        const rows = (await Promise.all(blocks.map((block) => a.snapshots.download(snapshot.record, block)))).flatMap((block) => block ?? []);
        expect(rows.map(({ registerKey }) => registerKey).sort()).toEqual(keys.toSorted());
        for (const { registerKey, write } of rows) {
            expect(write.value).not.toBe("Renamed");
            expect(write.details).toEqual(original.get(registerKey));
        }
        (await new Device("b").start()).expectSame(a);
    });

    it("doesn't publish a snapshot over a connection that hasn't signed in", async () => {
        const a = await new Device("a").start();
        await a.fill(100);
        const write = storage.write.bind(storage);
        storage.write = async (...args) => {
            a.loseConnection();
            // This relay never answers.
            hub.connect = () => ({ receive: async () => {}, disconnect: () => {}, isIdentified: () => false });
            a.retry?.();
            await write(...args);
        };
        await a.updateSnapshot();
        expect(a.statuses.at(-1)).toEqual({ type: "connecting" });
        expect(a.getTypes()).not.toContain("publishSnapshot");
    });

    it("goes on if a snapshot can't be made, and publishes none after it stopped or lost its connection", async () => {
        const a = await new Device("a").start();
        await a.fill(100);
        const write = storage.write.bind(storage);
        storage.write = () => Promise.reject(new Error("The disk is full"));
        await a.updateSnapshot();
        expect(a.errors).toEqual([ expect.objectContaining({ message: "The disk is full" }) ]);

        storage.write = async (...args) => {
            a.loseConnection();
            await write(...args);
        };
        await a.updateSnapshot();
        expect(getSnapshotSeq()).toEqual([]);
        storage.write = write;
        a.retry?.();
        await a.expectStatus("upToDate");
        useSmallBlocks(a);
        storage.write = async (...args) => {
            a.client.stop();
            await write(...args);
        };
        const before = storage.chunks.size;
        await a.updateSnapshot();
        expect(storage.chunks.size).toBe(before + 1);
        expect(getSnapshotSeq()).toEqual([]);
    });
});
