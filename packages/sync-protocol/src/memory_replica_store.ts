import type { LogPosition } from "./change.js";
import type { RegisterKey } from "./register_key.js";
import type { AcceptedWrite, OutboxChange, ReplicaStore, SnapshotLoading } from "./replica.js";
import { EMPTY_STATE_HASH, type StateCheck } from "./state_hash.js";

/** The store of a device in memory, for tests and the simulation. */
export class MemoryReplicaStore implements ReplicaStore {
    readonly accepted = new Map<RegisterKey, AcceptedWrite>();
    private cursor: LogPosition;
    private counter = 0;
    private outbox: readonly OutboxChange[] = [];
    private stateHash: Uint8Array = EMPTY_STATE_HASH;
    private loading: SnapshotLoading | null = null;

    /** @param expectedState is what the device that invited this one sent together with the keys. */
    constructor(log: string, private expectedState: StateCheck | null = null) {
        this.cursor = { log, seq: 0 };
    }

    /** It can't undo anything, so an error leaves what was written before it. */
    transaction<T>(action: () => T) {
        return action();
    }

    durableTransaction<T>(action: () => T) {
        return action();
    }

    getCursor() {
        return this.cursor;
    }

    setCursor(cursor: LogPosition) {
        this.cursor = cursor;
    }

    takeCounter() {
        return ++this.counter;
    }

    getAccepted(key: RegisterKey) {
        return this.accepted.get(key);
    }

    setAccepted(key: RegisterKey, write: AcceptedWrite) {
        this.accepted.set(key, write);
    }

    readAccepted() {
        return [ ...this.accepted ];
    }

    clearAccepted() {
        this.accepted.clear();
    }

    getStateHash() {
        return this.stateHash;
    }

    setStateHash(hash: Uint8Array) {
        this.stateHash = hash;
    }

    getExpectedState() {
        return this.expectedState;
    }

    setExpectedState(expected: StateCheck | null) {
        this.expectedState = expected;
    }

    getLoading() {
        return this.loading;
    }

    setLoading(loading: SnapshotLoading | null) {
        this.loading = loading;
    }

    getOutbox() {
        return this.outbox;
    }

    setOutbox(outbox: readonly OutboxChange[]) {
        this.outbox = outbox;
    }
}
