import type { Change, SequenceNumber } from "./change.js";
import type { RegisterKey } from "./register_key.js";
import type { ChunkState, RegisterState, RelayStore } from "./relay.js";
import type { Snapshot } from "./snapshot.js";

/** The store of a relay in memory, for tests and the simulation. It keeps every change. */
export class MemoryRelayStore implements RelayStore {
    readonly changes: { seq: SequenceNumber, change: Change }[] = [];
    private readonly registers = new Map<RegisterKey, RegisterState>();
    private readonly chunks = new Map<string, ChunkState>();
    private readonly snapshots = new Map<string, Snapshot>();
    private readonly counters = new Map<string, number>();

    constructor(private readonly logId: string) {}

    /** It can't undo anything, so an error leaves what was written before it. */
    transaction<T>(action: () => T) {
        return action();
    }

    durableTransaction<T>(action: () => T) {
        return action();
    }

    getLog() {
        return { id: this.logId, end: this.changes.length };
    }

    getCounter(deviceId: string) {
        return this.counters.get(deviceId) ?? 0;
    }

    setCounter(deviceId: string, counter: number) {
        this.counters.set(deviceId, counter);
    }

    findAccepted(deviceId: string, clientChangeId: string) {
        return this.changes.find(({ change: { metadata } }) => metadata.deviceId === deviceId
            && metadata.clientChangeId === clientChangeId)?.seq;
    }

    getRegister(key: RegisterKey) {
        return this.registers.get(key);
    }

    setRegister(key: RegisterKey, state: RegisterState) {
        this.registers.set(key, state);
    }

    getChunk(chunkId: string) {
        return this.chunks.get(chunkId);
    }

    setChunk(chunkId: string, state: ChunkState) {
        this.chunks.set(chunkId, state);
    }

    deleteChunk(chunkId: string) {
        this.chunks.delete(chunkId);
    }

    getUnusedChunks(before: number) {
        return [ ...this.chunks ].filter(([ , { unusedSince } ]) => unusedSince !== null && unusedSince < before).map(([ chunkId ]) => chunkId);
    }

    getSnapshots() {
        return [ ...this.snapshots.values() ];
    }

    setSnapshot(snapshot: Snapshot) {
        this.snapshots.set(snapshot.record.scope, snapshot);
    }

    getChanges(after: SequenceNumber) {
        return this.changes.slice(after);
    }

    append(seq: SequenceNumber, change: Change) {
        this.changes.push({ seq, change });
    }
}
