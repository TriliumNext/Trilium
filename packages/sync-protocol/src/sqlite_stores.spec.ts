import { beforeEach, describe, expect, it, vi } from "vitest";

import { openDatabase } from "../dev/node_database.js";
import { createContent, formatContent, getChunkIds } from "./content.js";
import { Contents } from "./contents.js";
import { signChallenge } from "./device_list.js";
import type { RegisterKey } from "./register_key.js";
import { addChunk, publishSnapshot, pushChange, readStream } from "./relay.js";
import { MemoryChunkStorage, RelayChunks, UNUSED_CHUNK_LIFETIME } from "./relay_chunks.js";
import { RelayHub } from "./relay_hub.js";
import { type AcceptedWrite, type OutboxChange, Replica } from "./replica.js";
import { encodeSnapshotRecord } from "./snapshot.js";
import type { SqlDatabase } from "./sql_database.js";
import { SqliteContentStore } from "./sqlite_content_store.js";
import { SqliteDeviceStore } from "./sqlite_device_store.js";
import { SqliteRelayStore } from "./sqlite_relay_store.js";
import { SqliteReplicaStore } from "./sqlite_replica_store.js";
import { EMPTY_STATE_HASH, StateMismatchError } from "./state_hash.js";
import { SyncClient } from "./sync_client.js";
import {
    createDeviceList, createNoise, createTestDevice, createTestKey, describeTestWrite, hashTestWrite, open, openChange, seal, signTestRevocation, testCompressor, testCrypto, testHasher
} from "./test_encryption.js";
import { decodeMessage } from "./wire_format.js";

const LOG = "L1";
const title = createTestKey("title");

let database: SqlDatabase;

beforeEach(() => {
    database = openDatabase();
});

const createWrite = (seq: number, value: string | undefined = `value ${seq}`): AcceptedWrite =>
    ({ seq, deviceId: "a", clientChangeId: `c${seq}`, value, details: describeTestWrite(title) });
const createChange = (clientChangeId: string, more: Partial<OutboxChange> = {}): OutboxChange => ({
    clientChangeId, seen: 3, writes: new Map([ [ title, { base: 2, baseValue: undefined, value: clientChangeId, details: describeTestWrite(title) } ] ]),
    reads: new Map([ [ createTestKey("existence"), "c0" ] ]), counter: null, sealed: null, status: "waiting", conflicts: [], checkedUpTo: 3, ...more
});

describe("SqliteReplicaStore", () => {
    let store: SqliteReplicaStore;
    const restart = () => new SqliteReplicaStore(database, "another log", { seq: 99, stateHash: new Uint8Array(32) });

    beforeEach(() => {
        store = new SqliteReplicaStore(database, LOG, { seq: 7, stateHash: new Uint8Array(32).fill(1) });
    });

    it("continues after a restart with everything that it had", () => {
        expect(store.getCursor()).toEqual({ log: LOG, seq: 0 });
        expect([ store.getStateHash(), store.getLoading(), store.getOutbox() ]).toEqual([ EMPTY_STATE_HASH, null, [] ]);
        expect([ store.takeCounter(), store.takeCounter() ]).toEqual([ 1, 2 ]);
        store.setCursor({ log: LOG, seq: 5 });
        store.setStateHash(new Uint8Array(32).fill(2));
        store.setLoading({ signedPart: new Uint8Array([ 1, 2 ]), blocks: 3 });
        const migrated = { ...createWrite(4), details: { ...describeTestWrite(title), migratedFrom: { log: "L0", seq: 9 } } };
        const unreadable = { ...createWrite(5), value: undefined, details: undefined };
        store.setAccepted(title, createWrite(1));
        store.setAccepted(title, migrated);
        store.setAccepted(createTestKey("unreadable"), unreadable);
        const conflicts = [ { registerKey: title, head: 4, lastRead: 2 } ];
        const outbox = [ createChange("c1", { counter: 2, sealed: new Uint8Array([ 9 ]), status: "rejected", conflicts, checkedUpTo: 5 }), createChange("c2") ];
        store.setOutbox(outbox);

        const restarted = restart();
        expect(restarted.getCursor()).toEqual({ log: LOG, seq: 5 });
        expect(restarted.takeCounter()).toBe(3);
        expect(restarted.getStateHash()).toEqual(new Uint8Array(32).fill(2));
        expect(restarted.getExpectedState()).toEqual({ seq: 7, stateHash: new Uint8Array(32).fill(1) });
        expect(restarted.getLoading()).toEqual({ signedPart: new Uint8Array([ 1, 2 ]), blocks: 3 });
        expect(restarted.getAccepted(title)).toEqual(migrated);
        expect(new Map(restarted.readAccepted())).toEqual(new Map<RegisterKey, AcceptedWrite>([ [ title, migrated ], [ createTestKey("unreadable"), unreadable ] ]));
        expect(restarted.getOutbox()).toEqual(outbox);

        restarted.setExpectedState(null);
        restarted.setLoading(null);
        restarted.clearAccepted();
        expect([ restart().getExpectedState(), restart().getLoading(), [ ...restart().readAccepted() ] ]).toEqual([ null, null, [] ]);
    });

    it("keeps the order of the outbox, also if a change takes the place of others", () => {
        const [ one, two, three, four ] = [ "c1", "c2", "c3", "c4" ].map((id) => createChange(id));
        const expectOutbox = (...outbox: OutboxChange[]) => {
            store.setOutbox(outbox);
            expect(store.getOutbox()).toEqual(outbox);
            expect(restart().getOutbox()).toEqual(outbox);
        };
        expectOutbox(one, two, three, four);
        // The others keep their positions, as a long outbox would otherwise be written again with each confirmed change.
        const run = vi.spyOn(database, "run");
        store.setOutbox([ two, three, four ]);
        expect(run.mock.calls.filter(([ sql ]) => sql.startsWith("INSERT"))).toEqual([]);
        run.mockRestore();
        expectOutbox(one, two, three, four);
        expectOutbox(one, createChange("merged"), four);
        // There is no free position between these.
        expectOutbox(one, createChange("x"), createChange("y"), createChange("z"), four);
        const sealed = { ...one, sealed: new Uint8Array([ 1 ]), counter: 1, status: "sent" as const };
        expectOutbox(sealed, four);
        expectOutbox({ ...sealed, sealed: new Uint8Array([ 2 ]) }, four);
        expectOutbox({ ...sealed, sealed: null, writes: new Map(two.writes) }, { ...four, reads: new Map() });
        expectOutbox();
        for (const table of [ "sync2_outbox", "sync2_outbox_registers", "sync2_outbox_sealed" ]) {
            expect(database.all(`SELECT * FROM ${table}`)).toEqual([]);
        }
    });

    it("forgets what it wrote in a transaction that the host undid", () => {
        const replica = new Replica(store, {
            deviceId: "a", createId: () => "c1", hashWrite: hashTestWrite, describe: describeTestWrite, resolve: () => new Map(), renew: () => new Map()
        });
        const failing = (value: string) => () => database.transaction(() => {
            replica.write(new Map([ [ title, value ] ]));
            expect(replica.getValue(title)).toBe(value);
            throw new Error("The note can't be saved");
        });
        expect(failing("Groceries")).toThrow("can't be saved");
        expect(replica.getValue(title)).toBeUndefined();
        // The next write has the same ID, and must not be taken for the one that was undone.
        replica.write(new Map([ [ title, "Shopping" ] ]));
        expect(failing("Food")).toThrow("can't be saved");
        expect([ replica.getValue(title), store.getOutbox().length ]).toEqual([ "Shopping", 1 ]);
        expect(failing("Bread")).toThrow("can't be saved");
        const other = createChange("other");
        restart().setOutbox([ other ]);
        expect(store.getOutbox()).toEqual([ other ]);
    });

    it("applies a part of the stream as a whole, or not at all", () => {
        const relay = new SqliteRelayStore(openDatabase(), LOG);
        const author = new Replica(new SqliteReplicaStore(openDatabase(), LOG), {
            deviceId: "b", createId: () => `b${relay.getLog().end}`, hashWrite: hashTestWrite, describe: describeTestWrite, resolve: () => new Map(), renew: () => new Map()
        });
        for (const value of [ "one", "two", "three" ]) {
            author.write(new Map([ [ title, value ] ]));
            pushChange(relay, seal(author.takeOutgoing()[0]));
        }
        const reader = new SqliteReplicaStore(database, LOG);
        reader.setExpectedState({ seq: 2, stateHash: new Uint8Array(32).fill(3) });
        const replica = new Replica(reader, {
            deviceId: "a", createId: () => "c1", hashWrite: hashTestWrite, describe: describeTestWrite, resolve: () => new Map(), renew: () => new Map()
        });
        // The state is compared after the second change, when the first two are already written.
        expect(() => replica.receiveStream(open(readStream(relay, "a", 0)))).toThrow(StateMismatchError);
        expect([ replica.getValue(title), replica.getPosition() ]).toEqual([ undefined, { cursor: { log: LOG, seq: 0 }, stateHash: EMPTY_STATE_HASH } ]);
    });

    it("reads all registers as they were, while others are written", () => {
        const COUNT = 1000;
        // The numbers are spread over the keys, so each write can hit a part that was read or one that wasn't.
        const keyAt = (index: number) => createTestKey(String((index * 7919) % 10_007).padStart(5, "0"));
        for (let index = 0; index < COUNT; index++) {
            store.setAccepted(keyAt(index), createWrite(index + 1));
        }
        const expected = new Map(store.readAccepted());
        expect(expected.size).toBe(COUNT);
        const first = store.readAccepted();
        const second = store.readAccepted();
        const read = new Map<RegisterKey, AcceptedWrite>();
        let seq = COUNT;
        const write = (index: number) => store.setAccepted(keyAt(index), createWrite(++seq));
        // Before the first row is read, more new registers than fit into a page.
        for (let index = 0; index < 500; index++) {
            write(index % 2 === 0 ? index : COUNT + index);
        }
        // A whole page of new registers must not look like the end.
        for (let index = 0; index < 500; index++) {
            store.setAccepted(createTestKey(`00000-${index}`), createWrite(++seq));
        }
        for (const [ key, accepted ] of first) {
            read.set(key, accepted);
            write(seq % (3 * COUNT));
            if (read.size === 300) {
                expect(() => database.transaction(() => {
                    for (let index = 0; index < COUNT; index++) {
                        write(index);
                    }
                    throw new Error("undone");
                })).toThrow("undone");
            }
        }
        expect(read).toEqual(expected);
        expect([ ...read.keys() ]).toEqual([ ...read.keys() ].sort());
        expect(() => store.clearAccepted()).toThrow("while a snapshot is made");
        expect(new Map(second)).toEqual(expected);
        // A reader that stops early ends too.
        for (const _ of store.readAccepted()) {
            break;
        }
        store.clearAccepted();
        expect([ ...store.readAccepted() ]).toEqual([]);
    });

    it("fails if its state is gone", () => {
        database.run("DELETE FROM sync2_replica");
        expect(() => store.getCursor()).toThrow("has lost the state");
    });
});

describe("SqliteRelayStore", () => {
    it("continues after a restart with everything that it had", () => {
        const store = new SqliteRelayStore(database, LOG);
        const chunkId = "01".repeat(16);
        addChunk(store, chunkId, { deviceId: "a", hash: new Uint8Array([ 1 ]) }, 5);
        addChunk(store, "02".repeat(16), { deviceId: "a", hash: new Uint8Array([ 2 ]) }, 6);
        const metadata = { deviceId: "a", clientChangeId: "c1", counter: 4, log: LOG, base: new Map([ [ title, 0 ], [ createTestKey("read"), 0 ] ]), seen: 0, writes: [ title ] };
        const change = seal({ metadata, values: new Map([ [ title, "x" ] ]) }, () => [ chunkId ]);
        expect(pushChange(store, change).type).toBe("accepted");
        const record = { deviceId: "a", scope: "root", generation: 1, position: { log: LOG, seq: 1 }, chunks: [ chunkId ], ephemeralKey: new Uint8Array(32), index: new Uint8Array() };
        expect(publishSnapshot(store, { signedPart: encodeSnapshotRecord(record), signature: new Uint8Array(64), record }, 7)).toBe(true);

        const restarted = new SqliteRelayStore(database, "L2");
        expect(restarted.getLog()).toEqual({ id: LOG, end: 1 });
        expect([ restarted.getCounter("a"), restarted.getCounter("b"), restarted.findAccepted("a", "c1"), restarted.findAccepted("b", "c1") ]).toEqual([ 4, 0, 1, undefined ]);
        expect(restarted.getRegister(title)).toEqual({
            head: { seq: 1, deviceId: "a", clientChangeId: "c1" }, lastRead: { seq: 1, deviceId: "a" }, lastReadOther: 0, chunks: [ chunkId ]
        });
        expect(restarted.getRegister(createTestKey("read"))).toEqual({ head: null, lastRead: { seq: 1, deviceId: "a" }, lastReadOther: 0, chunks: [] });
        expect(restarted.getRegister(createTestKey("other"))).toBeUndefined();
        const unused = { head: null, lastRead: null, lastReadOther: 0, chunks: [] };
        restarted.setRegister(createTestKey("other"), unused);
        expect(restarted.getRegister(createTestKey("other"))).toEqual(unused);
        expect(restarted.getChunk(chunkId)).toEqual({ deviceId: "a", hash: new Uint8Array([ 1 ]), uses: 2, unusedSince: null });
        expect([ restarted.getUnusedChunks(6), restarted.getUnusedChunks(7) ]).toEqual([ [], [ "02".repeat(16) ] ]);
        expect([ ...restarted.getChanges(0) ]).toEqual([ { seq: 1, change } ]);
        expect(restarted.getSnapshots().map((snapshot) => snapshot.record)).toEqual([ record ]);
        // After a downgrade, the relay can have one that it can't read.
        database.run("UPDATE sync2_relay_snapshots SET signedPart = x'a10002'");
        expect(restarted.getSnapshots()).toEqual([]);
    });

    it("stores a change as a whole, or not at all", () => {
        const store = new SqliteRelayStore(database, LOG);
        store.setRegister = () => {
            throw new Error("The disk is full");
        };
        const metadata = { deviceId: "a", clientChangeId: "c1", counter: 1, log: LOG, base: new Map([ [ title, 0 ] ]), seen: 0, writes: [ title ] };
        expect(() => pushChange(store, seal({ metadata, values: new Map([ [ title, "x" ] ]) }))).toThrow("disk is full");
        expect([ store.getLog().end, store.getCounter("a") ]).toEqual([ 0, 0 ]);
    });

    it("fails if its log is gone", () => {
        const store = new SqliteRelayStore(database, LOG);
        database.run("DELETE FROM sync2_relay_log");
        expect(() => store.getLog()).toThrow("has lost the log");
    });
});

it("undoes a step as a whole when one of its writes fails", () => {
    let writesLeft = Infinity;
    const failing: SqlDatabase = {
        ...database,
        run: (...args) => {
            if (writesLeft-- === 0) {
                throw new Error("The disk is full");
            }
            database.run(...args);
        }
    };
    const readAll = () => database.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .map(({ name }) => [ name, database.all(`SELECT * FROM ${name}`) ]);
    /** Lets each write of the step fail once, until all of them succeed. */
    const run = <T>(writes: number, step: () => T): T => {
        for (let successful = 0; successful < writes; successful++) {
            const before = readAll();
            writesLeft = successful;
            expect(step, `after ${successful} writes`).toThrow("disk is full");
            expect(readAll()).toEqual(before);
        }
        writesLeft = writes;
        const result = step();
        expect(writesLeft, "the number of writes").toBe(0);
        writesLeft = Infinity;
        return result;
    };

    const relay = new SqliteRelayStore(failing, LOG);
    const options = { hashWrite: hashTestWrite, describe: describeTestWrite, renew: () => new Map<RegisterKey, string>() };
    const author = new Replica(new SqliteReplicaStore(openDatabase(), LOG), { ...options, deviceId: "b", createId: () => `b${relay.getLog().end}`, resolve: () => new Map() });
    const pushNext = (value: string) => {
        author.write(new Map([ [ title, value ] ]));
        const change = seal(author.takeOutgoing()[0]);
        expect(run(3, () => pushChange(relay, change)).type).toBe("accepted");
        author.receiveStream(open(readStream(relay, "b", 0)));
    };
    pushNext("one");

    let lastId = 0;
    const device = new Replica(new SqliteReplicaStore(failing, LOG), {
        ...options, deviceId: "a", createId: () => `a${++lastId}`, resolve: () => new Map([ [ title, "merged" ] ])
    });
    const { cursor, stateHash, accepted } = author.readState();
    const block = [ ...accepted ];
    run(1, () => device.startSnapshot(new Uint8Array([ 1 ])));
    run(3, () => device.addSnapshotBlock(block));
    run(4, () => device.startSnapshot(new Uint8Array([ 2 ])));
    run(3, () => device.addSnapshotBlock(block));
    run(2, () => device.finishSnapshot(cursor, stateHash));

    run(3, () => device.write(new Map([ [ title, "mine" ] ])));
    const [ outgoing ] = run(2, () => device.takeOutgoing());
    pushNext("two");
    run(3, () => device.receiveStream(open(readStream(relay, "a", 1))));
    run(8, () => device.receiveAnswer(outgoing.metadata.clientChangeId, outgoing.metadata.counter, pushChange(relay, seal(outgoing))));
    expect(device.getValue(title)).toBe("merged");

    const contents = new Contents(new SqliteContentStore(failing, async () => new Uint8Array()), {
        crypto: testCrypto, hasher: testHasher, compressor: testCompressor, getName: (key) => describeTestWrite(key).name,
        transport: { upload: async () => {}, download: async () => null }
    });
    const content = run(2, () => contents.create("b1", createNoise(5000)));
    const { name } = describeTestWrite(createTestKey("content"));
    run(2, () => contents.remember([ "b2", "b3" ].map((blobId) => [ name, formatContent({ ...content, blobId }) ] as const)));

    const chunks = getChunkIds(content);
    for (const chunkId of chunks) {
        run(1, () => addChunk(relay, chunkId, { deviceId: "a", hash: new Uint8Array() }, 1));
    }
    const record = { deviceId: "a", scope: "root", generation: 1, position: cursor, chunks, ephemeralKey: new Uint8Array(32), index: new Uint8Array() };
    expect(run(2, () => publishSnapshot(relay, { signedPart: encodeSnapshotRecord(record), signature: new Uint8Array(64), record }, 2))).toBe(true);
});

describe("a power loss", () => {
    /** Names what happened in the order in which it did. */
    const watch = (events: string[]): SqlDatabase => ({
        ...database,
        durableTransaction: (action) => {
            const result = database.durableTransaction(action);
            events.push("on disk");
            return result;
        }
    });

    it("can't undo a change that the device sent, or that the relay accepted", async () => {
        const events: string[] = [];
        const device = await createTestDevice("a");
        const devices = createDeviceList();
        await devices.add([ device.entry ]);
        const hub = new RelayHub(new SqliteRelayStore(watch(events), LOG), { crypto: testCrypto, devices, findForgery: async () => null });
        const replica = new Replica(new SqliteReplicaStore(watch(events), LOG), {
            deviceId: "a", createId: () => "c1", hashWrite: hashTestWrite, describe: describeTestWrite, resolve: () => new Map(), renew: () => new Map()
        });
        const client = new SyncClient(replica, {
            connect: (handlers) => {
                const connection = hub.connect({
                    send: (data) => setImmediate(() => handlers.onMessage(data)),
                    close: (reason) => setImmediate(() => handlers.onClose(reason))
                });
                return {
                    send: (data) => {
                        events.push(decodeMessage(data).type);
                        void connection.receive(data).then(() => events.push("answered"));
                    },
                    close: () => connection.disconnect()
                };
            },
            devices,
            contents: new Contents(new SqliteContentStore(database, async () => new Uint8Array()), {
                crypto: testCrypto, hasher: testHasher, compressor: testCompressor, getName: (key) => describeTestWrite(key).name,
                transport: { upload: async () => {}, download: async () => null }
            }),
            onUploadFailed: () => {},
            signIn: (challenge) => signChallenge(testCrypto, device.signingKeys.privateKey, "a", challenge),
            seal: async (change) => seal(change),
            open: async (seq, change) => openChange(seq, change),
            schedule: () => () => {},
            random: () => 0,
            onStatus: () => {}
        });
        replica.write(new Map([ [ title, "Groceries" ] ]));
        client.start();
        await vi.waitFor(() => expect(replica.getPosition().cursor.seq).toBe(1));
        client.stop();
        expect(events.slice(events.indexOf("on disk"))).toEqual([ "on disk", "push", "on disk", "answered" ]);
    });

    it("can't bring back a chunk whose bytes are deleted", async () => {
        const events: string[] = [];
        const store = new SqliteRelayStore(watch(events), LOG);
        const storage = new MemoryChunkStorage();
        storage.delete = async () => {
            events.push("deleted");
        };
        addChunk(store, "01".repeat(16), { deviceId: "a", hash: new Uint8Array() }, 0);
        await new RelayChunks(store, { crypto: testCrypto, hasher: testHasher, devices: createDeviceList(), storage, now: () => UNUSED_CHUNK_LIFETIME + 1 }).deleteUnused();
        expect(events).toEqual([ "on disk", "deleted" ]);
    });
});

it("keeps the chunks of contents and the uploads that wait", () => {
    const create = () => new SqliteContentStore(database, async () => new Uint8Array([ 1 ]));
    const content = createContent("b1", createNoise(5000), { crypto: testCrypto, hasher: testHasher, compressor: testCompressor });
    const [ chunkId ] = getChunkIds(content);
    create().setContent(content);
    create().setPending(chunkId, true);
    create().setPending(chunkId, true);
    expect([ create().getContent("b1"), create().getContent("b2"), create().isPending(chunkId) ]).toEqual([ content, undefined, true ]);
    create().setPending(chunkId, false);
    expect(create().isPending(chunkId)).toBe(false);
});

it("keeps the list of devices in its order", async () => {
    const entries = [ (await createTestDevice("b")).entry, (await createTestDevice("a")).entry, await signTestRevocation("b") ];
    const store = new SqliteDeviceStore(database);
    store.addEntries(entries.slice(0, 1));
    store.addEntries(entries.slice(1));
    expect(store.getEntries()).toEqual(entries);
    expect(new SqliteDeviceStore(database).getEntries()).toEqual(entries);
    expect(store.getEntries(), "isn't read again").toBe(store.getEntries());

    // The host undoes its transaction, so a retry must find that the entries are missing.
    const [ undone, next ] = [ (await createTestDevice("c")).entry, (await createTestDevice("d")).entry ];
    const fail = () => database.transaction(() => {
        store.addEntries([ undone ]);
        expect(store.getEntries()).toEqual([ ...entries, undone ]);
        throw new Error("The pairing failed");
    });
    expect(fail).toThrow("pairing failed");
    expect(store.getEntries()).toEqual(entries);
    expect(fail).toThrow("pairing failed");
    store.addEntries([ next ]);
    expect(store.getEntries()).toEqual([ ...entries, next ]);
});
