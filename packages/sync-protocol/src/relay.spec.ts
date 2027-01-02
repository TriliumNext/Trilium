import { beforeEach, describe, expect, it } from "vitest";

import type { BaseEntry, Change } from "./change.js";
import { addChunk, canUseChunk, publishSnapshot, pushChange, readStream } from "./relay.js";
import { encodeSnapshotRecord } from "./snapshot.js";
import { createTestKey } from "./test_encryption.js";
import { createRelayStore, type TestRelayStore } from "./test_stores.js";
import { encodeSignedPart } from "./wire_format.js";

const LOG = "L1";
const [ title, content, existence, tree ] = [ "title", "content", "existence", "tree" ].map(createTestKey);
const [ k1, k2, k3, k9 ] = [ "01", "02", "03", "09" ].map((byte) => byte.repeat(16));

let store: TestRelayStore;
const counters = new Map<string, number>();

interface ChangeOptions {
    writes?: Record<string, BaseEntry>;
    reads?: Record<string, BaseEntry>;
    seen?: number;
    counter?: number;
    log?: string;
    /** The chunks that each written register names. */
    chunks?: Record<string, string[]>;
}

/** Builds a change of a device, with the next counter of this device unless the test gives one. */
function change(deviceId: string, clientChangeId: string, { writes = {}, reads = {}, seen = 0, counter, log = LOG, chunks = {} }: ChangeOptions): Change {
    counter ??= (counters.get(deviceId) ?? 0) + 1;
    counters.set(deviceId, counter);
    const metadata = {
        deviceId, clientChangeId, counter, log, seen,
        base: new Map(Object.entries({ ...reads, ...writes }).map(([ name, base ]) => [ createTestKey(name), base ])),
        writes: Object.keys(writes).map(createTestKey),
        segmentHashes: new Map(Object.keys(writes).map((name) => [ createTestKey(name), new Uint8Array(32) ])), erases: [], scopes: [ "root" ], changeKeyHashes: [], checks: new Map(), recovers: new Map(), dataVersion: 1
    };
    return {
        metadata,
        // Numbers that can't be encoded are refused before the change is stored.
        signedPart: [ counter, seen ].every(Number.isSafeInteger) ? encodeSignedPart(metadata) : new Uint8Array(),
        segments: Object.keys(writes).map((name) => ({
            registerKey: createTestKey(name), changeKey: 0, chunks: chunks[name] ?? [], nonce: new Uint8Array(12), ciphertext: new Uint8Array()
        })), changeKeys: [], addedKeys: [], signature: new Uint8Array(64)
    };
}

const push = (...args: Parameters<typeof change>) => pushChange(store, change(...args));
const accepted = (seq: number) => ({ type: "accepted", seq, isNew: true });

describe("pushChange", () => {
    beforeEach(() => {
        counters.clear();
        store = createRelayStore(LOG);
        // Seq 1: device A creates a note, and both devices receive it.
        expect(push("A", "create", { writes: { existence: 0, title: 0, content: 0 } })).toEqual(accepted(1));
    });

    it("gives accepted changes consecutive numbers", () => {
        expect(push("B", "b1", { writes: { title: 1 }, reads: { existence: 1 }, seen: 1 })).toEqual(accepted(2));
        expect(push("A", "a1", { writes: { content: 1 }, reads: { existence: 1 }, seen: 1 })).toEqual(accepted(3));
        expect(store.changes.map(({ seq, change }) => [ seq, change.metadata.clientChangeId ])).toEqual([ [ 1, "create" ], [ 2, "b1" ], [ 3, "a1" ] ]);
    });

    it("rejects a second write of the same register, and changes nothing", () => {
        push("A", "a1", { writes: { title: 1 }, seen: 1 });
        expect(push("B", "b1", { writes: { title: 1, content: 1 }, seen: 1 })).toEqual({
            type: "conflict",
            conflicts: [ { registerKey: title, head: 2, lastRead: 2 } ],
            checkedUpTo: 2
        });
        expect(store.getLog().end).toBe(2);
        expect(store.getRegister(content)?.head?.seq).toBe(1);
        // The same device merges, and pushes the result based on the new head.
        expect(push("B", "b2", { writes: { title: 2, content: 1 }, seen: 2 })).toEqual(accepted(3));
    });

    it("rejects the creation of a register that exists, and a base that never existed", () => {
        expect(push("B", "b1", { writes: { title: 0 }, seen: 1 })).toMatchObject({ type: "conflict", conflicts: [ { head: 1 } ] });
        expect(push("B", "b2", { writes: { prefix: 1 }, seen: 1 })).toMatchObject({ type: "conflict", conflicts: [ { head: 0 } ] });
    });

    describe("a deletion and an edit", () => {
        it("rejects the edit if the deletion came first", () => {
            expect(push("A", "delete", { writes: { existence: 1 }, seen: 1 })).toEqual(accepted(2));
            expect(push("B", "edit", { writes: { title: 1 }, reads: { existence: 1 }, seen: 1 })).toMatchObject({
                type: "conflict", conflicts: [ { registerKey: existence, head: 2 } ]
            });
        });

        it("rejects the deletion if the edit came first", () => {
            expect(push("B", "edit", { writes: { title: 1 }, reads: { existence: 1 }, seen: 1 })).toEqual(accepted(2));
            expect(push("A", "delete", { writes: { existence: 1 }, seen: 1 })).toEqual({
                type: "conflict", conflicts: [ { registerKey: existence, head: 1, lastRead: 2 } ], checkedUpTo: 2
            });
            expect(push("A", "delete anyway", { writes: { existence: 1 }, seen: 2 })).toEqual(accepted(3));
        });

        it("rejects a deletion that knows a restored note, but not the content restored with it", () => {
            push("A", "delete", { writes: { existence: 1 }, seen: 1 });
            expect(push("B", "restore", { writes: { existence: 2, content: 1 }, seen: 2 })).toEqual(accepted(3));
            expect(push("A", "delete again", { writes: { existence: 3 }, seen: 2 })).toEqual({
                type: "conflict", conflicts: [ { registerKey: existence, head: 3, lastRead: 3 } ], checkedUpTo: 3
            });
            expect(push("A", "delete anyway", { writes: { existence: 3 }, seen: 3 })).toEqual(accepted(4));
        });

        it("accepts a deletion after edits of the device itself", () => {
            push("A", "edit", { writes: { title: 1 }, reads: { existence: 1 }, seen: 1 });
            expect(push("A", "delete", { writes: { existence: 1 }, seen: 1 })).toEqual(accepted(3));
        });

        it("still finds the edit of another device behind a later one of the device itself", () => {
            push("B", "edit 1", { writes: { title: 1 }, reads: { existence: 1 }, seen: 1 });
            push("A", "edit 2", { writes: { content: 1 }, reads: { existence: 1 }, seen: 1 });
            push("A", "edit 3", { writes: { content: "edit 2" }, reads: { existence: 1 }, seen: 1 });
            expect(push("A", "delete", { writes: { existence: 1 }, seen: 1 })).toMatchObject({
                type: "conflict", conflicts: [ { registerKey: existence, lastRead: 2 } ]
            });
        });
    });

    it("counts the read of a register that doesn't exist yet", () => {
        push("B", "raise", { writes: { title: 1 }, reads: { erased: 0 }, seen: 1 });
        expect(push("A", "dismiss", { writes: { erased: 0 }, seen: 1 })).toMatchObject({ type: "conflict", conflicts: [ { head: 0, lastRead: 2 } ] });
    });

    it("lets moves take turns on the tree", () => {
        expect(push("A", "move 1", { writes: { tree: 0, x: 0 }, seen: 1 })).toEqual(accepted(2));
        expect(push("B", "move 2", { writes: { tree: 0, y: 0 }, seen: 1 })).toMatchObject({ type: "conflict", conflicts: [ { registerKey: tree, head: 2 } ] });
    });

    describe("changes that wait for an earlier one", () => {
        it("accepts a base that names a change of the same device", () => {
            push("B", "b1", { writes: { title: 1 }, seen: 1 });
            expect(push("B", "b2", { writes: { title: "b1" }, seen: 1 })).toEqual(accepted(3));
            expect(push("B", "b3", { writes: { title: "b1" }, seen: 1 })).toMatchObject({ type: "conflict", conflicts: [ { head: 3 } ] });
        });

        it("doesn't take the change of another device for it", () => {
            push("A", "same ID", { writes: { title: 1 }, seen: 1 });
            expect(push("B", "b1", { writes: { title: "same ID" }, seen: 1 })).toMatchObject({ type: "conflict", conflicts: [ { head: 2 } ] });
        });

        it("rejects those that name a rejected change, and accepts the others", () => {
            push("A", "a1", { writes: { title: 1 }, seen: 1 });
            expect(push("B", "b1", { writes: { title: 1 }, seen: 1 }).type).toBe("conflict");
            expect(push("B", "b2", { writes: { title: "b1" }, seen: 1 }).type).toBe("conflict");
            expect(push("B", "b3", { writes: { content: 1 }, seen: 1 })).toEqual(accepted(3));
        });
    });

    it("repeats its answer for a change that it has already accepted", () => {
        const edit = change("B", "b1", { writes: { title: 1 }, seen: 1 });
        expect(pushChange(store, edit)).toEqual(accepted(2));
        push("B", "b2", { writes: { title: "b1" }, seen: 1 });
        expect(pushChange(store, edit)).toEqual({ type: "accepted", seq: 2, isNew: false });
        expect(store.getLog().end).toBe(3);
    });

    it("refuses an old counter, also of a change that it rejected", () => {
        push("A", "a1", { writes: { title: 1 }, seen: 1 });
        const rejected = change("B", "b1", { writes: { title: 1 }, seen: 1 });
        expect(pushChange(store, rejected).type).toBe("conflict");
        push("B", "b2", { writes: { content: 1 }, seen: 1 });
        expect(pushChange(store, rejected)).toEqual({ type: "refused", reason: "counter" });
        // The last accepted change of B has the counter 2.
        expect(push("B", "b3", { writes: { content: "b2" }, seen: 1, counter: 2 })).toEqual({ type: "refused", reason: "counter" });
        expect(push("B", "b4", { writes: { content: "b2" }, seen: 1, counter: 3 })).toEqual(accepted(4));
    });

    it("refuses a change for another log", () => {
        expect(push("B", "b1", { writes: { title: 1 }, seen: 1, log: "L0" })).toEqual({ type: "refused", reason: "log" });
    });

    it("refuses a change that contradicts itself or the log", () => {
        const invalid = { type: "refused", reason: "invalid" };
        // A `seen` from the future would hide every read from the second check.
        expect(push("B", "b1", { writes: { title: 1 }, seen: 2 })).toEqual(invalid);
        expect(push("B", "b2", { writes: { title: 1 }, seen: NaN })).toEqual(invalid);
        expect(push("B", "b3", { writes: { title: 1 }, seen: 1, counter: Infinity })).toEqual(invalid);
        expect(push("B", "b4", { reads: { title: 1 }, seen: 1, counter: 4 })).toEqual(invalid);

        const withoutBase = change("B", "b5", { writes: { title: 1 }, seen: 1, counter: 5 });
        withoutBase.metadata.writes.push(content);
        expect(pushChange(store, withoutBase)).toEqual(invalid);

        expect(store.getLog().end).toBe(1);
    });

    it("accepts a content only when the relay has its chunks", () => {
        const upload = (chunkId: string, deviceId: string) => addChunk(store, chunkId, { deviceId, hash: new Uint8Array() }, 0);
        upload(k1, "A");
        const edit = { writes: { content: 1, title: 1 }, seen: 1, chunks: { content: [ k1, k2, k3, k2 ] } };
        upload(k3, "B");
        // Nobody can name the chunk of another device before this one does.
        expect(push("A", "a1", edit)).toEqual({ type: "missingChunks", chunks: [ k2, k3 ] });
        expect(store.getLog().end).toBe(1);
        upload(k2, "A");
        upload(k3, "A");
        // The device gives the content new chunks after this answer, so the relay can't accept the old ones later.
        expect(push("A", "a1", { ...edit, counter: counters.get("A") })).toEqual({ type: "refused", reason: "counter" });
        expect(push("A", "a2", { ...edit, chunks: { content: [ k1, k2 ] } })).toEqual(accepted(2));
        expect(push("B", "b1", { writes: { revision: 0 }, seen: 2, chunks: { revision: [ k1 ] } })).toEqual(accepted(3));
        // A conflict comes first, as its result can name other chunks.
        expect(push("B", "b2", { ...edit, chunks: { content: [ k9 ] } })).toMatchObject({ type: "conflict" });
    });

    it("counts the registers that name a chunk", () => {
        const pushAt = (now: number, ...args: Parameters<typeof change>) => pushChange(store, change(...args), now).type;
        const getState = (chunkId: string) => [ store.getChunk(chunkId)?.uses, store.getChunk(chunkId)?.unusedSince ];
        for (const chunkId of [ k1, k2 ]) {
            addChunk(store, chunkId, { deviceId: "A", hash: new Uint8Array() }, 5);
        }
        expect(getState(k1)).toEqual([ 0, 5 ]);
        pushAt(10, "A", "a1", { writes: { content: 1 }, seen: 1, chunks: { content: [ k1, k1, k2 ] } });
        expect([ getState(k1), getState(k2) ]).toEqual([ [ 1, null ], [ 1, null ] ]);
        // A revision keeps one chunk, and the new content the other one.
        pushAt(20, "A", "a2", { writes: { revision: 0 }, seen: 2, chunks: { revision: [ k1 ] } });
        pushAt(30, "A", "a3", { writes: { content: 2 }, seen: 3, chunks: { content: [ k2 ] } });
        expect([ getState(k1), getState(k2) ]).toEqual([ [ 1, null ], [ 1, null ] ]);
        // A change that only reads a register leaves its chunks.
        pushAt(40, "B", "b1", { writes: { title: 1 }, reads: { content: 4 }, seen: 4 });
        expect(store.getRegister(content)?.chunks).toEqual([ k2 ]);
        // The chunk moves to another register in one change, and the last use ends.
        pushAt(50, "A", "a4", { writes: { content: 4, revision: 3 }, seen: 5, chunks: { content: [ k1 ] } });
        expect([ getState(k1), getState(k2) ]).toEqual([ [ 1, null ], [ 0, 50 ] ]);
        expect([ store.getUnusedChunks(50), store.getUnusedChunks(51) ]).toEqual([ [], [ k2 ] ]);

        // An erasure has no segments, and needs no chunks.
        pushAt(55, "A", "a5", { writes: { revision: 6 }, seen: 6, chunks: { revision: [ k2 ] } });
        expect(getState(k2)).toEqual([ 1, null ]);
        expect(pushChange(store, { ...change("A", "a6", { writes: { revision: 7 }, seen: 7 }), segments: [] }, 57).type).toBe("accepted");
        expect(getState(k2)).toEqual([ 0, 57 ]);

        // The storage can have lost a chunk that a register still names.
        store.deleteChunk(k1);
        expect(pushAt(60, "A", "a7", { writes: { content: 6 }, seen: 8 })).toBe("accepted");
        expect(store.getChunk(k1)).toBeUndefined();
    });
});

describe("publishSnapshot", () => {
    const publish = (deviceId: string, seq: number, chunks: string[], { scope = "root", log = LOG } = {}, now = 100) => {
        const record = { deviceId, scope, generation: 1, position: { log, seq }, chunks, ephemeralKey: new Uint8Array(32), index: new Uint8Array() };
        return publishSnapshot(store, { signedPart: encodeSnapshotRecord(record), signature: new Uint8Array(64), record }, now);
    };
    const getSnapshots = () => store.getSnapshots().map(({ record: { deviceId, scope, position } }) => [ deviceId, scope, position.seq ]).sort();

    beforeEach(() => {
        counters.clear();
        store = createRelayStore(LOG);
        for (let index = 0; index < 5; index++) {
            push("A", `a${index}`, { writes: { [`r${index}`]: 0 } });
        }
        for (const chunkId of [ k1, k2, k3 ]) {
            addChunk(store, chunkId, { deviceId: "A", hash: new Uint8Array() }, 5);
        }
    });

    it("keeps the newest snapshot of each scope, and the chunks of it", () => {
        const getUses = () => [ k1, k2, k3 ].map((chunkId) => [ store.getChunk(chunkId)?.uses, store.getChunk(chunkId)?.unusedSince ]);
        expect(canUseChunk(store.getChunk(k1), "B")).toBe(false);
        expect(publish("A", 3, [ k1, k2, k2 ])).toBe(true);
        expect(getUses()).toEqual([ [ 1, null ], [ 1, null ], [ 0, 5 ] ]);
        expect(canUseChunk(store.getChunk(k1), "B")).toBe(true);
        expect(publish("A", 2, [ k3 ], { scope: "other" })).toBe(true);
        expect(publish("A", 4, [ k2 ], {}, 200)).toBe(true);
        expect(getSnapshots()).toEqual([ [ "A", "other", 2 ], [ "A", "root", 4 ] ]);
        expect(getUses()).toEqual([ [ 0, 200 ], [ 1, null ], [ 1, null ] ]);
        // Another one at the same position can replace that of a device that was revoked.
        expect(publish("A", 4, [ k3 ])).toBe(true);
        expect(getUses()).toEqual([ [ 0, 200 ], [ 0, 100 ], [ 2, null ] ]);
    });

    it("refuses one that is older, from another log, or not complete", () => {
        expect(publish("A", 5, [ k1 ])).toBe(true);
        expect([ publish("A", 4, [ k2 ]), publish("A", 6, [ k2 ]), publish("A", 5, [ k2 ], { log: "L0" }) ]).toEqual([ false, false, false ]);
        // A chunk that the relay doesn't have, and one of another device that nothing names.
        expect([ publish("A", 5, [ k2, k9 ]), publish("B", 5, [ k2 ]) ]).toEqual([ false, false ]);
        expect(getSnapshots()).toEqual([ [ "A", "root", 5 ] ]);
        expect(store.getChunk(k2)).toMatchObject({ uses: 0, unusedSince: 5 });
    });

    it("replaces a snapshot of a log that a restored relay has left", () => {
        expect(publish("A", 5, [ k1 ])).toBe(true);
        store.getLog = () => ({ id: "L2", end: 1 });
        expect(publish("A", 1, [ k2 ], { log: "L2" })).toBe(true);
        expect(getSnapshots()).toEqual([ [ "A", "root", 1 ] ]);
    });
});

describe("readStream", () => {
    it("ends a part before it gets too large", () => {
        store = createRelayStore(LOG);
        const sizes = [ 400, 400, 400, 5000, 5000, 10 ];
        for (const [ index, size ] of sizes.entries()) {
            const deviceId = index === 4 ? "B" : "A";
            const large = change(deviceId, `c${index}`, { writes: { [`r${index}`]: 0 }, counter: index + 1 });
            large.segments[0].ciphertext = new Uint8Array(size);
            pushChange(store, large);
        }
        const read = (after: number, limit?: number) => {
            const { from, to, end, entries } = readStream(store, "B", after, limit, 1500);
            return [ from, to, end, entries.length ];
        };
        expect(read(0)).toEqual([ 0, 2, 6, 2 ]);
        expect(read(2)).toEqual([ 2, 3, 6, 1 ]);
        // A change that is too large comes by itself, and one of the device itself has only its ID.
        expect(read(3)).toEqual([ 3, 4, 6, 1 ]);
        expect(read(4)).toEqual([ 4, 6, 6, 2 ]);
        expect(read(5, 1)).toEqual([ 5, 6, 6, 1 ]);
        expect(read(6)).toEqual([ 6, 6, 6, 0 ]);
    });
});
