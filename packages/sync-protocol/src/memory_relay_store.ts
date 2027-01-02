import type { Change, SequenceNumber } from "./change.js";
import type { RegisterKey } from "./register_key.js";
import type { RegisterState, RelayStore } from "./relay.js";

/** The store of a relay in memory, for tests and the simulation. It keeps every change. */
export class MemoryRelayStore implements RelayStore {
    readonly changes: { seq: SequenceNumber, change: Change }[] = [];
    private readonly registers = new Map<RegisterKey, RegisterState>();
    private readonly counters = new Map<string, number>();

    constructor(private readonly logId: string) {}

    getLog() {
        return { id: this.logId, end: this.changes.length };
    }

    getCounter(deviceId: string) {
        return this.counters.get(deviceId) ?? 0;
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

    getChanges(after: SequenceNumber, limit: number) {
        return this.changes.slice(after, after + limit);
    }

    append(seq: SequenceNumber, change: Change) {
        this.changes.push({ seq, change });
        this.counters.set(change.metadata.deviceId, change.metadata.counter);
    }
}
