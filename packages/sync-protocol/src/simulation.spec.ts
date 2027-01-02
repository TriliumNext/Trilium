import { describe, expect, it } from "vitest";

import { isSameBytes } from "./bytes.js";
import { type Content, formatContent, getChunkIds, MAX_INLINE_BYTES, parseContent } from "./content.js";
import { Contents } from "./contents.js";
import type { Crypto } from "./crypto.js";
import type { RegisterKey } from "./register_key.js";
import { addChunk, canUseChunk, publishSnapshot, pushChange, readStream } from "./relay.js";
import { type AcceptedWrite, type Conflict, Replica } from "./replica.js";
import { encodeSnapshotRecord, type Snapshot } from "./snapshot.js";
import { createNoise, createTestKey, describeTestWrite, hashTestWrite, open, seal, testCompressor, testHasher } from "./test_encryption.js";
import { createContentStore, createRelayStore, createReplicaStore, isSqlite, reopen, type TestContentStore, type TestReplicaStore } from "./test_stores.js";
import { decodeMessage, encodeMessage, type Message } from "./wire_format.js";

interface Device {
    id: string;
    store: TestReplicaStore;
    contents: TestContentStore;
    /** The snapshot that the relay last offered. */
    snapshot?: Snapshot;
}

/** What is encrypted in a snapshot. Each block has one row. */
interface SimulatedSnapshot {
    stateHash: Uint8Array;
    blocks: [ RegisterKey, AcceptedWrite ][];
}

const LOG = "L1";
/** Each one takes longer in SQLite. */
const SEEDS = isSqlite ? 500 : 1500;
const STEPS = 150;
/** In steps of the simulation. It is short, so that chunks often disappear before a change names them. */
const CHUNK_LIFETIME = 20;
const NOTES = [ "n1", "n2" ];

const NAMES = new Map(NOTES.flatMap((note) => [ "existence", "title", "content" ].map((field) => [ createTestKey(`${note}/${field}`), { note, field } ])));

const key = (note: string, field: string) => createTestKey(`${note}/${field}`);
const noteOf = (register: RegisterKey) => NAMES.get(register)?.note;
const fieldOf = (register: RegisterKey) => NAMES.get(register)?.field;
const nameOf = (register: RegisterKey) => ({ entity: { home: "n", type: "note", id: "n" }, field: String(fieldOf(register)) });

/** A value is the set of the edits that it contains, so a lost edit is a missing element. */
const toEdits = (value: string | undefined) => new Set(value ? value.split(",") : []);
const toValue = (edits: Iterable<string>) => [ ...new Set(edits) ].sort().join(",");
/** The ID of a blob is its text, which shows the edits in it without a download. */
const readContent = (value: string | undefined) => toEdits(parseContent(value ?? "")?.blobId);
const findChunks = (value: string) => getChunkIds(parseContent(value) ?? { blobId: "", size: 0, data: null, chunks: [] });
/** About half of the contents need a chunk, by the last edit in them. */
const toBlob = (text: string) => Buffer.concat([ Buffer.from(text), createNoise(text.charCodeAt(text.length - 1) % 2 ? MAX_INLINE_BYTES : 0) ]);
const isDeleted = (value: string | undefined) => value?.startsWith("deleted") ?? false;

/** Everything random comes from the seed, so a failure can be run again. */
function createRandom(seed: number) {
    let state = seed;
    const next = () => {
        state = (state + 0x6D2B79F5) | 0;
        let value = Math.imul(state ^ (state >>> 15), 1 | state);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
    return {
        below: (limit: number) => Math.floor(next() * limit),
        pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]
    };
}

class Simulation {
    readonly relay = createRelayStore(LOG);
    readonly devices: Device[] = [ "A", "B", "C" ].map((id) => ({ id, store: createReplicaStore(LOG), contents: createContentStore() }));
    /** How often the relay missed a chunk, a conflict waited for a download, and a snapshot was loaded or replaced meanwhile. */
    readonly counts = { missing: 0, waiting: 0, loaded: 0, replaced: 0 };
    /** The edits that a resolution left out, and told the user about. */
    readonly recorded = new Set<string>();
    readonly edits = new Set<string>();
    readonly random: ReturnType<typeof createRandom>;
    /** Messages on their way. The network delivers them in any order, more than once, or never. */
    private network: { deviceId: string, deliver: () => void }[] = [];
    /** By the ID in the `index` of their record. */
    private readonly snapshots: SimulatedSnapshot[] = [];
    private lastId = 0;
    private lastChunk = 0;
    private now = 0;
    private readonly joinsAt: number;

    constructor(seed: number) {
        this.random = createRandom(seed);
        this.joinsAt = this.random.below(STEPS);
    }

    /** A new object for each call, as if the app had been restarted since the last one. */
    replica(device: Device) {
        device.store = reopen(device.store);
        return new Replica(device.store, {
            deviceId: device.id,
            createId: () => `c${++this.lastId}`,
            resolve: (conflict) => this.resolve(device, conflict),
            hashWrite: hashTestWrite,
            describe: (register) => ({ ...describeTestWrite(register), name: nameOf(register) }),
            renew: (values, missing) => this.contents(device).renew(values, missing)
        });
    }

    contents({ contents }: Device) {
        // Nothing is encrypted here. The IDs of the chunks only have to differ.
        const crypto = { getRandomBytes: (length: number) => new Uint8Array(new Uint32Array(length / 4).fill(++this.lastChunk).buffer) } as Crypto;
        return new Contents(contents, {
            crypto, hasher: testHasher, compressor: testCompressor,
            getName: nameOf,
            transport: { upload: () => Promise.reject(), download: () => Promise.reject() }
        });
    }

    step() {
        this.now++;
        if (this.now >= this.joinsAt) {
            this.join();
        }
        const device = this.random.pick(this.devices);
        // A new device sends nothing before it has what the others have.
        if (device.id === "D" && device.store.getCursor().seq === 0 && this.random.below(10) > 0) {
            this.loadBlocks(device);
            return;
        }

        const action = this.random.below(27);
        if (action < 5) {
            this.edit(device);
        } else if (action < 6) {
            this.delete(device);
        } else if (action < 9) {
            this.push(device, false);
        } else if (action < 10) {
            this.push(device, true);
        } else if (action < 12) {
            this.requestStream(device);
        } else if (action < 18) {
            this.deliver();
        } else if (action < 20) {
            this.upload(device);
        } else if (action < 21) {
            this.download(device);
        } else if (action < 22) {
            this.expireChunks();
        } else if (action < 23 && this.network.length > 0) {
            this.network.splice(this.random.below(this.network.length), 1);
        } else if (action < 26) {
            this.makeSnapshot(device);
        } else {
            this.network = this.network.filter(({ deviceId }) => deviceId !== device.id);
        }
    }

    /** Lets every device finish over a network without faults. Returns whether they did. */
    settle() {
        for (let round = 0; round < 50; round++) {
            for (const device of this.devices) {
                this.requestStream(device);
                this.deliverAll();
                this.download(device);
                this.upload(device);
                this.deliverAll();
                this.push(device, true);
                this.deliverAll();
            }
            if (this.devices.every(({ store }) => store.getOutbox().length === 0 && store.getCursor().seq === this.relay.getLog().end)) {
                return true;
            }
        }
        return false;
    }

    /** A new device, which another one invited. It compares its state with that of the other one. */
    private join() {
        if (this.devices.length === 3 && this.relay.getLog().end > 0) {
            const { cursor, stateHash } = this.replica(this.random.pick(this.devices)).getPosition();
            this.devices.push({ id: "D", store: createReplicaStore(LOG, { seq: cursor.seq, stateHash }), contents: createContentStore() });
        }
    }

    private makeSnapshot(device: Device) {
        const { cursor, stateHash, accepted } = this.replica(device).readState();
        const blocks = [ ...accepted ];
        const id = this.snapshots.push({ stateHash, blocks }) - 1;
        const chunks = blocks.map((_, index) => `s${id}-${index}`);
        const record = { deviceId: device.id, scope: "root", generation: 1, position: cursor, chunks, ephemeralKey: new Uint8Array(32), index: new Uint8Array([ id >> 8, id ]) };
        const snapshot: Snapshot = { signedPart: encodeSnapshotRecord(record), signature: new Uint8Array(64), record };
        this.network.push({ deviceId: device.id, deliver: () => {
            for (const chunkId of chunks) {
                addChunk(this.relay, chunkId, { deviceId: device.id, hash: new Uint8Array() }, this.now);
            }
            publishSnapshot(this.relay, snapshot, this.now);
        } });
    }

    /** Takes the next step of a device that starts from a snapshot. Parts of the stream can arrive in between. */
    private loadBlocks(device: Device) {
        const replica = this.replica(device);
        device.snapshot ??= this.relay.getSnapshots()[0];
        if (!device.snapshot || !replica.canLoadSnapshot()) {
            return;
        }

        const { signedPart, record } = device.snapshot;
        const loading = device.store.getLoading();
        this.counts.replaced += Number(loading !== null && !isSameBytes(loading.signedPart, signedPart));
        const { stateHash, blocks } = this.snapshots[record.index[0] * 256 + record.index[1]];
        const first = replica.startSnapshot(signedPart);
        for (const [ index, row ] of blocks.slice(first, first + this.random.below(3)).entries()) {
            if (!canUseChunk(this.relay.getChunk(record.chunks[first + index]), device.id)) {
                device.snapshot = undefined;
                return;
            }
            this.contents(device).remember([ [ nameOf(row[0]), row[1].value ?? "" ] ]);
            replica.addSnapshotBlock([ row ]);
        }
        if (device.store.getLoading()?.blocks === blocks.length) {
            replica.finishSnapshot(record.position, stateHash);
            this.counts.loaded += Number(record.position.seq > 0);
        }
    }

    private edit(device: Device) {
        const replica = this.replica(device);
        const note = this.random.pick(NOTES);
        const existence = key(note, "existence");
        if (isDeleted(replica.getValue(existence))) {
            return;
        }

        const register = key(note, this.random.pick([ "title", "content" ]));
        const edit = `e${this.edits.size + 1}`;
        this.edits.add(edit);
        const value = replica.getValue(register);
        const isContent = fieldOf(register) === "content";
        const edits = toValue([ ...isContent ? readContent(value) : toEdits(value), edit ]);
        replica.write(new Map([ [ register, isContent ? this.createContent(device, edits, value) : edits ] ]), [ existence ]);
    }

    private createContent(device: Device, text: string, previous?: string) {
        device.contents.blobs.set(text, toBlob(text));
        return formatContent(this.contents(device).create(text, toBlob(text), parseContent(previous ?? "") ?? undefined));
    }

    private upload(device: Device) {
        for (const { chunkId } of this.contents(device).findPending(this.replica(device).getWaiting().map(({ values }) => values))) {
            this.network.push({ deviceId: device.id, deliver: () => {
                addChunk(this.relay, chunkId, { deviceId: device.id, hash: new Uint8Array() }, this.now);
                this.network.push({ deviceId: device.id, deliver: () => device.contents.setPending(chunkId, false) });
            } });
        }
    }

    private download(device: Device) {
        for (const content of this.getAcceptedContents(device)) {
            if (!content.data && !device.contents.blobs.has(content.blobId)) {
                this.network.push({ deviceId: device.id, deliver: () => {
                    if (this.canDownload(device, content)) {
                        this.network.push({ deviceId: device.id, deliver: () => {
                            device.contents.blobs.set(content.blobId, toBlob(content.blobId));
                            this.replica(device).resolveConflicts();
                        } });
                    }
                } });
            }
        }
    }

    getAcceptedContents({ store }: Device) {
        return NOTES.map((note) => parseContent(store.getAccepted(key(note, "content"))?.value ?? "")).filter((content) => content !== null);
    }

    canDownload(device: Device, content: Content) {
        return getChunkIds(content).every((chunkId) => canUseChunk(this.relay.getChunk(chunkId), device.id));
    }

    private expireChunks() {
        for (const chunkId of this.relay.getUnusedChunks(this.now - CHUNK_LIFETIME)) {
            this.relay.deleteChunk(chunkId);
        }
    }

    /** The deletion names the edits that its device knew, to find out whether it removed others. */
    private delete(device: Device) {
        const replica = this.replica(device);
        const note = this.random.pick(NOTES);
        const existence = key(note, "existence");
        if (!isDeleted(replica.getValue(existence))) {
            const known = [ ...toEdits(replica.getValue(key(note, "title"))), ...readContent(replica.getValue(key(note, "content"))) ];
            replica.write(new Map([ [ existence, `deleted:${toValue(known)}` ] ]));
        }
    }

    private resolve(device: Device, { writes, changedByOthers, readByOthers }: Conflict) {
        for (const register of changedByOthers) {
            const accepted = fieldOf(register) === "content" ? parseContent(writes.get(register)?.accepted ?? "") : null;
            if (accepted && !accepted.data && !device.contents.blobs.has(accepted.blobId)) {
                this.counts.waiting++;
                return null;
            }
        }

        const result = new Map<RegisterKey, string>();
        for (const [ register, { accepted, local } ] of writes) {
            if (fieldOf(register) === "existence") {
                // The edit wins, and a deletion that was accepted first stays.
                if (isDeleted(local) && (readByOthers.has(register) || changedByOthers.has(register))) {
                    continue;
                }
                result.set(register, local);
            } else if (!changedByOthers.has(register)) {
                result.set(register, local);
            } else if (fieldOf(register) === "content") {
                const merged = toValue([ ...readContent(accepted), ...readContent(local) ]);
                result.set(register, merged === parseContent(accepted ?? "")?.blobId ? accepted ?? "" : this.createContent(device, merged, accepted));
            } else {
                // The accepted title stays, and the other one is recorded.
                this.record(local);
            }
        }

        for (const note of NOTES) {
            const existence = key(note, "existence");
            const own = writes.get(existence);
            if (own) {
                // Both devices deleted the note, so the edits that the chain made in between go too.
                if (isDeleted(own.accepted) && !result.has(existence)) {
                    this.discard(note, writes, result);
                }
            } else if (changedByOthers.has(existence)) {
                // An edit of a note that another device deleted brings it back, or is discarded.
                if (this.random.below(2) === 0) {
                    result.set(existence, "exists");
                } else {
                    this.discard(note, writes, result);
                }
            }
        }
        return result;
    }

    private discard(note: string, writes: Conflict["writes"], result: Map<RegisterKey, string>) {
        for (const [ register, { local } ] of writes) {
            if (noteOf(register) === note && fieldOf(register) !== "existence") {
                this.record(fieldOf(register) === "content" ? toValue(readContent(local)) : local);
                result.delete(register);
            }
        }
    }

    private record(value: string) {
        for (const edit of toEdits(value)) {
            this.recorded.add(edit);
        }
    }

    private push(device: Device, again: boolean) {
        const replica = this.replica(device);
        const held = replica.getWaiting().filter(({ values }) => !this.contents(device).areUploaded(values));
        for (const outgoing of replica.takeOutgoing(again, new Set(held.map(({ clientChangeId }) => clientChangeId)))) {
            this.sendToRelay(device, { type: "push", changes: [ seal(outgoing, findChunks) ] });
        }
    }

    private requestStream(device: Device) {
        this.sendToRelay(device, { type: "read", cursor: device.store.getCursor() });
    }

    private handleOnRelay(sender: Device, message: Message) {
        if (message.type === "read") {
            this.sendStream(sender, message.cursor.seq);
        } else if (message.type === "push") {
            for (const change of message.changes) {
                const answer = pushChange(this.relay, change, this.now);
                this.counts.missing += Number(answer.type === "missingChunks");
                this.sendToDevice(sender, { type: "answer", clientChangeId: change.metadata.clientChangeId, counter: change.metadata.counter, answer });
                if (answer.type === "accepted" && answer.isNew) {
                    for (const receiver of this.devices) {
                        this.sendStream(receiver, answer.seq - 1);
                    }
                }
            }
        }
    }

    private handleOnDevice(device: Device, message: Message) {
        if (message.type === "answer") {
            this.replica(device).receiveAnswer(message.clientChangeId, message.counter, message.answer);
        } else if (message.type === "stream") {
            const part = open(message.part);
            for (const entry of part.entries) {
                if ("values" in entry) {
                    this.contents(device).remember([ ...entry.values ].map(([ register, value ]) => [ nameOf(register), value ]));
                }
            }
            this.replica(device).receiveStream(part);
        }
    }

    private sendStream(device: Device, after: number) {
        this.sendToDevice(device, { type: "stream", part: readStream(this.relay, device.id, after) });
    }

    private sendToRelay(device: Device, message: Message) {
        const data = encodeMessage(message);
        this.network.push({ deviceId: device.id, deliver: () => this.handleOnRelay(device, decodeMessage(data)) });
    }

    private sendToDevice(device: Device, message: Message) {
        const data = encodeMessage(message);
        this.network.push({ deviceId: device.id, deliver: () => this.handleOnDevice(device, decodeMessage(data)) });
    }

    private deliver() {
        if (this.network.length > 0) {
            const index = this.random.below(this.network.length);
            const message = this.network[index];
            // Some messages stay in the network, and arrive again later.
            if (this.random.below(5) > 0) {
                this.network.splice(index, 1);
            }
            message.deliver();
        }
    }

    private deliverAll() {
        for (let message = this.network.shift(); message; message = this.network.shift()) {
            message.deliver();
        }
    }
}

function check(simulation: Simulation) {
    for (const { store } of simulation.devices) {
        expect(store.getStateHash(), "the devices have the same state hash").toEqual(simulation.devices[0].store.getStateHash());
        expect([ store.getLoading(), store.getExpectedState() ]).toEqual([ null, null ]);
    }

    const [ first, ...others ] = simulation.devices.map(({ store }) => store.accepted);
    for (const other of others) {
        expect([ ...other ].sort()).toEqual([ ...first ].sort());
    }

    const value = (note: string, field: string) => first.get(key(note, field))?.value;
    const kept = new Set<string>();
    for (const note of NOTES) {
        const edits = [ ...toEdits(value(note, "title")), ...readContent(value(note, "content")) ];
        for (const edit of edits) {
            kept.add(edit);
        }
        const existence = value(note, "existence");
        if (isDeleted(existence)) {
            const known = toEdits(existence?.slice("deleted:".length));
            expect(edits.filter((edit) => !known.has(edit)), "edits deleted without being known").toEqual([]);
        }
    }

    for (const device of simulation.devices) {
        for (const content of simulation.getAcceptedContents(device)) {
            expect(simulation.canDownload(device, content), "an accepted content can be downloaded").toBe(true);
        }
    }

    const lost = [ ...simulation.edits ].filter((edit) => !kept.has(edit) && !simulation.recorded.has(edit));
    expect(lost, "edits lost without a record").toEqual([]);
}

describe("simulation", () => {
    it("ends with the same data on all devices, and loses no edit silently", { timeout: 180_000 }, () => {
        let conflicts = 0;
        const counts = { missing: 0, waiting: 0, loaded: 0, replaced: 0 };
        for (let seed = 1; seed <= SEEDS; seed++) {
            try {
                const simulation = new Simulation(seed);
                for (let step = 0; step < STEPS; step++) {
                    simulation.step();
                }
                expect(simulation.settle(), "the devices finish").toBe(true);
                check(simulation);
                conflicts += simulation.recorded.size;
                counts.missing += simulation.counts.missing;
                counts.waiting += simulation.counts.waiting;
                counts.loaded += simulation.counts.loaded;
                counts.replaced += simulation.counts.replaced;
            } catch (error) {
                throw new Error(`Seed ${seed} fails: ${error}`, { cause: error });
            }
        }

        // Without conflicts, the simulation would prove nothing.
        expect(conflicts).toBeGreaterThan(SEEDS);
        const { replaced, ...frequent } = counts;
        expect(Math.min(...Object.values(frequent))).toBeGreaterThan(SEEDS / 20);
        expect(replaced).toBeGreaterThan(0);
    });
});
