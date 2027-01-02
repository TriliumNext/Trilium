import { beforeEach, describe, expect, it } from "vitest";

import type { RegisterKey } from "./register_key.js";
import { type PushAnswer, pushChange, readStream } from "./relay.js";
import { type Conflict, type ConflictResolver, type OutgoingChange, Replica } from "./replica.js";
import { addHashes, EMPTY_STATE_HASH, StateMismatchError } from "./state_hash.js";
import { createTestKey, describeTestWrite, hashTestWrite, open, seal } from "./test_encryption.js";
import { createRelayStore, createReplicaStore, type TestRelayStore } from "./test_stores.js";

const LOG = "L1";
const title = createTestKey("title");
const content = createTestKey("content");
const existence = createTestKey("existence");

let relay: TestRelayStore;

/** A device whose messages arrive only when the test says so. */
class Device {
    readonly store = createReplicaStore(LOG);
    readonly conflicts: Conflict[] = [];
    /** Pushes everything that the change wrote. */
    resolve: ConflictResolver = ({ writes }) => new Map([ ...writes ].map(([ key, { local } ]) => [ key, local ]));
    readonly replica: Replica;
    /** What replaces the values of a change whose chunks the relay misses. */
    renewed = new Map<RegisterKey, string>();
    private lastId = 0;

    constructor(readonly id: string) {
        this.replica = new Replica(this.store, {
            deviceId: id,
            createId: () => `${id}${++this.lastId}`,
            hashWrite: hashTestWrite,
            describe: describeTestWrite,
            resolve: (conflict) => {
                this.conflicts.push(conflict);
                return this.resolve(conflict);
            },
            renew: () => this.renewed
        });
    }

    write(values: Partial<Record<"title" | "content" | "existence", string>>, reads: RegisterKey[] = []) {
        this.replica.write(new Map(Object.entries(values).map(([ name, value ]) => [ createTestKey(name), value ])), reads);
    }

    /** Sends the waiting changes in the given order, and returns the answers without delivering them. */
    send(order = (outgoing: OutgoingChange[]) => outgoing) {
        return order(this.replica.takeOutgoing()).map((outgoing) => ({
            id: outgoing.metadata.clientChangeId, counter: outgoing.metadata.counter, answer: pushChange(relay, seal(outgoing))
        }));
    }

    receiveAnswers(answers: { id: string, counter: number, answer: PushAnswer }[]) {
        for (const { id, counter, answer } of answers) {
            this.replica.receiveAnswer(id, counter, answer);
        }
    }

    receiveStream(after = this.store.getCursor().seq) {
        return this.replica.receiveStream(open(readStream(relay, this.id, after)));
    }

    sync() {
        const answers = this.send();
        this.receiveAnswers(answers);
        this.receiveStream();
        return answers.map(({ answer }) => answer.type);
    }

    getOutbox() {
        return this.store.getOutbox().map(({ clientChangeId, status }) => [ clientChangeId, status ]);
    }
}

describe("Replica", () => {
    let a: Device;
    let b: Device;

    beforeEach(() => {
        relay = createRelayStore(LOG);
        a = new Device("a");
        b = new Device("b");
        // Seq 1: both devices know a note.
        a.write({ existence: "exists", title: "Groceries", content: "Milk" });
        expect(a.sync()).toEqual([ "accepted" ]);
        b.receiveStream();
    });

    it("starts from a snapshot only if the relay can't have a change of it", () => {
        expect(a.replica.canLoadSnapshot()).toBe(false);
        const c = new Device("c");
        expect(c.replica.canLoadSnapshot()).toBe(true);
        c.write({ title: "Mine" });
        expect(c.replica.canLoadSnapshot()).toBe(true);
        c.send();
        expect(c.replica.canLoadSnapshot()).toBe(false);
    });

    it("loads a snapshot in steps, and starts again with another one", () => {
        const { cursor, stateHash, accepted } = a.replica.readState();
        const [ first, ...others ] = accepted;
        const c = new Device("c");
        expect(() => c.replica.addSnapshotBlock([])).toThrow("No snapshot is being loaded");
        const [ one, two ] = [ new Uint8Array([ 1 ]), new Uint8Array([ 2 ]) ];
        expect(c.replica.startSnapshot(one)).toBe(0);
        c.replica.addSnapshotBlock([ [ createTestKey("old"), first[1] ] ]);
        expect(c.replica.startSnapshot(one)).toBe(1);
        expect(c.replica.startSnapshot(two)).toBe(0);
        expect(c.store.accepted.size).toBe(0);
        c.replica.addSnapshotBlock([ first ]);
        expect(() => c.replica.finishSnapshot(cursor, stateHash)).toThrow("isn't complete");
        c.replica.addSnapshotBlock(others);
        expect(() => c.replica.finishSnapshot({ ...cursor, log: "L0" }, stateHash)).toThrow("another log");
        expect(c.store.getLoading()).toEqual({ signedPart: two, blocks: 2 });
        c.replica.finishSnapshot(cursor, stateHash);
        expect(c.replica.readState()).toEqual(a.replica.readState());
        expect(c.store.getLoading()).toBeNull();
        // Nothing is deleted once the snapshot is complete.
        c.receiveStream();
        expect(c.replica.getValue(title)).toBe("Groceries");
    });

    it("forgets a part of a snapshot when it reads the stream", () => {
        const c = new Device("c");
        c.replica.startSnapshot(new Uint8Array([ 1 ]));
        c.replica.addSnapshotBlock([ [ createTestKey("old"), { seq: 1, deviceId: "a", clientChangeId: "a1", value: "x", details: undefined } ] ]);
        expect(c.replica.receiveStream({ from: 1, to: 1, end: 1, entries: [] })).toBe(false);
        expect(c.store.getLoading()).not.toBeNull();
        c.receiveStream();
        expect(c.replica.readState()).toEqual(a.replica.readState());
        expect(c.store.getLoading()).toBeNull();
    });

    it("keeps the state hash of what is accepted, however it got there", () => {
        const before = a.store.getStateHash();
        a.write({ title: "Shopping" });
        expect(a.store.getStateHash()).toEqual(before);
        a.sync();
        b.receiveStream();
        expect(b.store.getStateHash()).toEqual(a.store.getStateHash());
        expect(a.store.getStateHash()).not.toEqual(before);
        const sum = [ ...a.store.accepted ].reduce((hash, [ key, write ]) => addHashes(hash, hashTestWrite(key, write)), EMPTY_STATE_HASH);
        expect(a.store.getStateHash()).toEqual(sum);
        // A view of the state doesn't change with later writes.
        const { accepted } = a.replica.readState();
        a.write({ title: "Later" });
        a.sync();
        expect(new Map(accepted).get(title)?.value).toBe("Shopping");
    });

    it("compares its state with that of the device that invited it, at the same position", () => {
        const expected = { seq: 1, stateHash: a.store.getStateHash() };
        a.write({ title: "Shopping" });
        a.sync();
        const c = new Device("c");
        c.store.setExpectedState({ ...expected, seq: 3 });
        c.receiveStream();
        expect(c.store.getExpectedState()).not.toBeNull();

        const d = new Device("d");
        d.store.setExpectedState(expected);
        d.receiveStream();
        expect(d.store.getExpectedState()).toBeNull();

        const e = new Device("e");
        e.store.setExpectedState({ seq: 1, stateHash: a.store.getStateHash() });
        expect(() => e.receiveStream()).toThrow(StateMismatchError);
        expect(e.store.getCursor().seq).toBe(0);
    });

    it("shows a local change at once, and keeps it in the outbox until the stream confirms it", () => {
        b.write({ title: "Shopping" }, [ existence ]);
        expect(b.replica.getValue(title)).toBe("Shopping");
        expect(b.store.getAccepted(title)?.value).toBe("Groceries");

        const answers = b.send();
        expect(b.getOutbox()).toEqual([ [ "b1", "sent" ] ]);
        b.receiveAnswers(answers);
        expect(b.getOutbox()).toEqual([ [ "b1", "accepted" ] ]);
        expect(b.store.getCursor().seq).toBe(1);

        b.receiveStream();
        expect(b.getOutbox()).toEqual([]);
        expect(b.store.getCursor().seq).toBe(2);
        expect(b.store.getAccepted(title)).toEqual({ seq: 2, deviceId: "b", clientChangeId: "b1", value: "Shopping", details: describeTestWrite(title) });

        a.receiveStream();
        expect(a.replica.getValue(title)).toBe("Shopping");
    });

    it("resolves two different titles", () => {
        a.write({ title: "Shopping" }, [ existence ]);
        b.write({ title: "Food" }, [ existence ]);
        b.resolve = ({ writes }) => new Map([ [ title, `${writes.get(title)?.accepted} (${writes.get(title)?.local})` ] ]);
        a.sync();

        expect(b.sync()).toEqual([ "conflict" ]);
        expect(b.conflicts).toEqual([ {
            writes: new Map([ [ title, { base: "Groceries", accepted: "Shopping", local: "Food" } ] ]),
            changedByOthers: new Set([ title ]),
            readByOthers: new Set([ title ])
        } ]);
        expect(b.sync()).toEqual([ "accepted" ]);
        a.receiveStream();
        expect([ a, b ].map(({ replica }) => replica.getValue(title))).toEqual([ "Shopping (Food)", "Shopping (Food)" ]);
    });

    it("pushes nothing if the resolution keeps what was accepted", () => {
        a.write({ title: "Shopping" });
        b.write({ title: "Food" });
        b.resolve = ({ writes }) => new Map([ [ title, writes.get(title)?.accepted ?? "" ] ]);
        a.sync();
        b.sync();
        expect(b.getOutbox()).toEqual([]);
        expect(b.replica.getValue(title)).toBe("Shopping");
    });

    it("merges a chain of changes once, and leaves the others alone", () => {
        b.write({ title: "Food" });
        b.write({ content: "Bread" });
        b.write({ title: "Food and drinks" });
        b.write({ existence: "exists, shared" });
        a.write({ title: "Shopping" });
        a.sync();

        expect(b.sync()).toEqual([ "conflict", "accepted", "conflict", "accepted" ]);
        expect(b.conflicts.map(({ writes }) => writes)).toEqual([
            new Map([ [ title, { base: "Groceries", accepted: "Shopping", local: "Food and drinks" } ] ])
        ]);
        expect(b.getOutbox()).toEqual([ [ "b5", "waiting" ] ]);
    });

    it("tells the resolver what others changed or read, for the whole chain", () => {
        b.write({ title: "Food" });
        b.write({ title: "Food and drinks", existence: "deleted" }, [ content ]);
        a.write({ title: "Shopping", content: "Bread" }, [ existence ]);
        a.sync();
        b.sync();
        expect(b.conflicts).toMatchObject([ {
            changedByOthers: new Set([ title, content ]),
            readByOthers: new Set([ title, existence ])
        } ]);
    });

    it("doesn't tell the resolver that others changed or read what only the device itself wrote", () => {
        b.write({ title: "Food" }, [ existence ]);
        b.write({ title: "Food and drinks" }, [ existence ]);
        a.write({ existence: "deleted" });
        a.sync();
        b.sync();
        expect(b.conflicts).toMatchObject([ { changedByOthers: new Set([ existence ]), readByOthers: new Set() } ]);
    });

    it("keeps a write that the resolution drops as a dependency", () => {
        a.write({ existence: "deleted" });
        a.sync();
        b.write({ existence: "restored", content: "Bread" });
        b.write({ existence: "deleted again" });
        b.resolve = ({ writes }) => new Map([ [ content, writes.get(content)?.local ?? "" ] ]);

        b.sync();
        const [ change ] = b.store.getOutbox();
        expect([ ...change.writes.keys() ]).toEqual([ content ]);
        expect(change.reads).toEqual(new Map([ [ existence, 2 ] ]));
    });

    describe("what a change has seen", () => {
        it("doesn't include a change that a pending write hides", () => {
            b.write({ title: "Food" }, [ existence ]);
            a.write({ title: "Shopping" }, [ existence ]);
            a.sync();
            b.receiveStream();
            // The user still sees their own title, so the deletion must not claim to know the other one.
            expect(b.replica.getValue(title)).toBe("Food");
            b.write({ existence: "deleted" });
            expect(b.store.getOutbox().map(({ seen }) => seen)).toEqual([ 1, 1 ]);
            expect(b.sync()).toEqual([ "conflict", "conflict" ]);
            expect(b.conflicts[1]).toMatchObject({ changedByOthers: new Set(), readByOthers: new Set([ existence ]) });
        });

        it("isn't limited by a pending write that hides nothing", () => {
            b.write({ content: "Bread" }, [ existence ]);
            a.write({ title: "Shopping" }, [ existence ]);
            a.sync();
            b.receiveStream();
            b.write({ existence: "deleted" });
            expect(b.store.getOutbox().map(({ seen }) => seen)).toEqual([ 1, 2 ]);
            expect(b.sync()).toEqual([ "accepted", "accepted" ]);
        });

        it("isn't limited by a pending write that only depends on what others changed", () => {
            b.write({ content: "Bread" }, [ existence ]);
            a.write({ existence: "deleted" });
            a.sync();
            b.receiveStream();
            // The user sees that the note was deleted.
            b.write({ title: "Food" });
            expect(b.store.getOutbox().map(({ seen }) => seen)).toEqual([ 1, 2 ]);
        });

        it("ends where the relay looked, if a resolution is pushed", () => {
            a.write({ title: "Shopping" }, [ existence ]);
            a.sync();
            b.write({ existence: "deleted" });
            const answers = b.send();
            a.write({ content: "Bread" }, [ existence ]);
            a.sync();
            b.receiveStream();
            b.receiveAnswers(answers);
            // The relay knew nothing of the new content when it answered, so neither did the resolution.
            expect(b.store.getCursor().seq).toBe(3);
            expect(b.store.getOutbox()).toMatchObject([ { seen: 2, status: "waiting" } ]);
            expect(b.sync()).toEqual([ "conflict" ]);
        });

        it("is that of the rejected change, if the resolution writes other registers", () => {
            a.write({ existence: "deleted" });
            a.sync();
            b.write({ title: "Food" }, [ existence ]);
            b.resolve = () => new Map([ [ title, "Food" ], [ existence, "restored" ] ]);
            b.sync();
            expect(b.store.getOutbox()).toMatchObject([ { seen: 1, status: "waiting" } ]);
        });
    });

    it("waits for the stream before it resolves a conflict", () => {
        a.write({ title: "Shopping" });
        a.sync();
        b.write({ title: "Food" });
        b.receiveAnswers(b.send());
        expect(b.getOutbox()).toEqual([ [ "b1", "rejected" ] ]);
        expect(b.conflicts).toEqual([]);
        b.receiveStream();
        expect(b.conflicts).toHaveLength(1);
    });

    it("sends a change with the same ID again if it only overtook the one before it", () => {
        b.write({ title: "Food" });
        b.write({ title: "Food and drinks" });
        const answers = b.send((outgoing) => outgoing.toReversed());
        expect(answers.map(({ id, answer }) => [ id, answer.type ])).toEqual([ [ "b2", "conflict" ], [ "b1", "accepted" ] ]);
        b.receiveAnswers(answers);
        expect(b.getOutbox()).toEqual([ [ "b1", "accepted" ], [ "b2", "rejected" ] ]);
        b.receiveStream();
        expect(b.conflicts).toEqual([]);
        expect(b.getOutbox()).toEqual([ [ "b2", "waiting" ] ]);
        expect(b.sync()).toEqual([ "accepted" ]);
        expect(b.replica.getValue(title)).toBe("Food and drinks");
    });

    it("gives a change that was overtaken a new counter", () => {
        b.write({ title: "Food" });
        b.write({ content: "Bread" });
        const answers = b.send((outgoing) => outgoing.toReversed());
        b.replica.keepSealed(new Map([ [ "b1", new Uint8Array([ 1 ]) ] ]));
        expect(answers[1]).toEqual({ id: "b1", counter: 1, answer: { type: "refused", reason: "counter" } });
        b.receiveAnswers(answers);
        const [ outgoing ] = b.replica.takeOutgoing();
        expect(outgoing.metadata).toMatchObject({ clientChangeId: "b1", counter: 3 });
        // The counter is part of what is signed, so the change has to be signed again.
        expect(outgoing.sealed).toBeNull();
        expect(pushChange(relay, seal(outgoing)).type).toBe("accepted");
    });

    it("sends the same change again after a lost connection", () => {
        b.write({ title: "Food" });
        const first = b.replica.takeOutgoing();
        expect(b.replica.takeOutgoing()).toEqual([]);
        // An edit in between has no influence on the change that was sent.
        b.write({ title: "Food and drinks" });
        expect(b.replica.takeOutgoing(true)[0]).toEqual(first[0]);

        const sealed = new Uint8Array([ 1 ]);
        b.replica.keepSealed(new Map([ [ "b1", sealed ] ]));
        expect(b.replica.takeOutgoing(true).map((outgoing) => outgoing.sealed)).toEqual([ sealed, null ]);
    });

    it("records a write whose value it can't read", () => {
        b.replica.receiveStream({
            from: 1, to: 2, end: 2, entries: [ { seq: 2, metadata: { deviceId: "a", clientChangeId: "a9", writes: [ title ] }, values: new Map(), details: new Map() } ]
        });
        expect(b.store.getAccepted(title)).toEqual({ seq: 2, deviceId: "a", clientChangeId: "a9", value: undefined, details: undefined });
        b.write({ title: "Food" });
        expect(b.replica.takeOutgoing()[0].metadata.base).toEqual(new Map([ [ title, 2 ] ]));
    });

    it("ignores an answer that comes too late", () => {
        b.write({ title: "Food" });
        const answers = b.send();
        b.receiveAnswers(answers);
        b.receiveAnswers([ { id: "b1", counter: 1, answer: { type: "refused", reason: "counter" } } ]);
        expect(b.getOutbox()).toEqual([ [ "b1", "accepted" ] ]);
        b.receiveStream();
        b.receiveAnswers(answers);
        expect(b.getOutbox()).toEqual([]);
    });

    it("applies each part of the stream once, and none after a gap", () => {
        a.write({ title: "Shopping" });
        a.sync();
        a.write({ title: "Food" });
        a.sync();
        expect(b.receiveStream(2)).toBe(false);
        expect(b.store.getCursor().seq).toBe(1);
        expect(b.replica.getValue(title)).toBe("Groceries");

        expect(b.receiveStream(0)).toBe(true);
        expect(b.store.getCursor().seq).toBe(3);
        const old = open({ ...readStream(relay, "b", 0), to: 2, entries: readStream(relay, "b", 0).entries.slice(0, 2) });
        expect(b.replica.receiveStream(old)).toBe(true);
        expect(b.store.getCursor().seq).toBe(3);
        expect(b.replica.getValue(title)).toBe("Food");
    });

    it("stops if the relay refuses a change for good, or names one that the device doesn't have", () => {
        b.write({ title: "Food" });
        b.replica.takeOutgoing();
        expect(() => b.replica.receiveAnswer("b1", 1, { type: "refused", reason: "invalid" })).toThrow("b1: invalid");
        expect(() => b.replica.receiveStream({ from: 1, to: 2, end: 2, entries: [ { seq: 2, clientChangeId: "b9" } ] })).toThrow("b9");
        expect(b.store.getCursor().seq).toBe(1);
    });

    it("holds back a change without its chunks, and what builds on it", () => {
        a.write({ content: "large" });
        a.write({ title: "Groceries" });
        a.write({ content: "larger" });
        a.write({ existence: "exists" }, [ content ]);
        const held = new Set([ "a2" ]);
        const ids = (outgoing: OutgoingChange[]) => outgoing.map(({ metadata }) => metadata.clientChangeId);
        expect(ids(a.replica.takeOutgoing(false, held))).toEqual([ "a3" ]);
        expect(a.replica.getWaiting().map(({ values }) => [ ...values.values() ])).toEqual([ [ "large" ], [ "larger" ], [ "exists" ] ]);
        expect(a.replica.getWaiting(held).map(({ clientChangeId }) => clientChangeId)).toEqual([ "a4", "a5" ]);
        expect(ids(a.replica.takeOutgoing())).toEqual([ "a2", "a4", "a5" ]);
        expect(a.replica.getWaiting()).toEqual([]);
    });

    it("sends a change with new chunks if the relay misses the old ones", () => {
        a.write({ content: "old", title: "Groceries" });
        const [ first ] = a.replica.takeOutgoing();
        a.replica.keepSealed(new Map([ [ "a2", new Uint8Array(1) ] ]));
        const answer: PushAnswer = { type: "missingChunks", chunks: [ "k1" ] };
        a.renewed.set(content, "new");
        a.replica.receiveAnswer("a2", first.metadata.counter, answer);
        const [ second ] = a.replica.takeOutgoing();
        expect([ ...second.values ]).toEqual([ [ content, "new" ], [ title, "Groceries" ] ]);
        expect(second.sealed).toBeNull();
        expect(second.metadata.counter).toBeGreaterThan(first.metadata.counter);

        // The relay can have accepted the second copy when another answer to the first one arrives.
        a.renewed.set(content, "newer");
        a.replica.receiveAnswer("a2", first.metadata.counter, answer);
        expect(a.getOutbox()).toEqual([ [ "a2", "sent" ] ]);
        expect(a.replica.getValue(content)).toBe("new");

        // The relay no longer compares the counter of a change that it has accepted.
        a.replica.receiveAnswer("a2", first.metadata.counter, { type: "accepted", seq: 2 });
        expect(a.getOutbox()).toEqual([ [ "a2", "accepted" ] ]);
    });

    it("lets a conflict wait for a content, and resolves others meanwhile", () => {
        a.write({ content: "a", title: "a" });
        a.sync();
        b.write({ content: "b" });
        b.write({ title: "b" });
        let isDownloaded = false;
        b.resolve = ({ writes }) => writes.has(content) && !isDownloaded ? null : new Map([ ...writes ].map(([ key, { local } ]) => [ key, `${local}+` ]));
        b.sync();
        expect(b.getOutbox()).toEqual([ [ "b1", "rejected" ], [ "b3", "waiting" ] ]);
        b.replica.resolveConflicts();
        expect(b.getOutbox()).toEqual([ [ "b1", "rejected" ], [ "b3", "waiting" ] ]);
        isDownloaded = true;
        b.replica.resolveConflicts();
        expect([ b.replica.getValue(content), b.replica.getValue(title) ]).toEqual([ "b+", "b+" ]);
        expect(b.sync()).toEqual([ "accepted", "accepted" ]);
    });
});
