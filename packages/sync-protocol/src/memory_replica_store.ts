import type { LogPosition } from "./change.js";
import type { RegisterKey } from "./register_key.js";
import type { AcceptedWrite, OutboxChange, ReplicaStore } from "./replica.js";

/** The store of a device in memory, for tests and the simulation. */
export class MemoryReplicaStore implements ReplicaStore {
    readonly accepted = new Map<RegisterKey, AcceptedWrite>();
    private cursor: LogPosition;
    private counter = 0;
    private outbox: readonly OutboxChange[] = [];

    constructor(log: string) {
        this.cursor = { log, seq: 0 };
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

    getOutbox() {
        return this.outbox;
    }

    setOutbox(outbox: readonly OutboxChange[]) {
        this.outbox = outbox;
    }
}
