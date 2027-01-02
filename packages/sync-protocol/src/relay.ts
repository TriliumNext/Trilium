import type { BaseEntry, Change, ChangeMetadata, SequenceNumber } from "./change.js";
import type { RegisterKey } from "./register_key.js";

/** What a relay knows of a register. It never knows its name or its value. */
export interface RegisterState {
    /** The last accepted write, or `null` if the register was only read. */
    head: { seq: SequenceNumber, deviceId: string, clientChangeId: string } | null;
    /**
     * The last accepted change that depends on the register. This includes its writes, as a change
     * that restores a note can also write its content, which a later deletion has to know.
     */
    lastRead: { seq: SequenceNumber, deviceId: string } | null;
    /** The last read by any device other than the one of `lastRead`, or 0. */
    lastReadOther: SequenceNumber;
}

/** The data of a relay for one document. It is synchronous, like the SQLite of each host. */
export interface RelayStore {
    /** The current log and its last sequence number, which is 0 if it is empty. */
    getLog(): { id: string, end: SequenceNumber };
    /** The counter of the last accepted change of a device, or 0. */
    getCounter(deviceId: string): number;
    /** The number of a change that was already accepted. */
    findAccepted(deviceId: string, clientChangeId: string): SequenceNumber | undefined;
    getRegister(key: RegisterKey): RegisterState | undefined;
    setRegister(key: RegisterKey, state: RegisterState): void;
    /** Adds an accepted change to the end of the log, and keeps its counter and its `clientChangeId`. */
    append(seq: SequenceNumber, change: Change): void;
    /** The accepted changes after a sequence number, in their order, but not more than `limit`. */
    getChanges(after: SequenceNumber, limit: number): { seq: SequenceNumber, change: Change }[];
}

/** A part of the stream of accepted changes, which holds everything after `from` up to `to`. */
export interface StreamPart<Entry = StreamEntry> {
    from: SequenceNumber;
    to: SequenceNumber;
    /** The end of the log when the relay made this part. If it is later than `to`, more parts follow. */
    end: SequenceNumber;
    entries: (OwnEntry | Entry)[];
}

/** A change of the device that receives the stream, which has the values already. */
export interface OwnEntry {
    seq: SequenceNumber;
    clientChangeId: string;
}

export interface StreamEntry {
    seq: SequenceNumber;
    change: Change;
}

export interface RegisterConflict {
    registerKey: RegisterKey;
    /** The last write, or 0 if the register doesn't exist. */
    head: SequenceNumber;
    /** The last read by another device, or 0. */
    lastRead: SequenceNumber;
}

export type PushResult =
    /** `isNew` is false for a change that was sent again, which the other devices already receive. */
    | { type: "accepted", seq: SequenceNumber, isNew: boolean }
    | Exclude<PushAnswer, { type: "accepted" }>;

/** What the relay tells the device that pushed the change. */
export type PushAnswer =
    | { type: "accepted", seq: SequenceNumber }
    /**
     * Another device changed something that the change depends on, or depends on something it changes.
     * `checkedUpTo` is the end of the log at this moment. The answer knows nothing of later changes.
     */
    | { type: "conflict", conflicts: RegisterConflict[], checkedUpTo: SequenceNumber }
    | { type: "refused", reason: RefusalReason };

/**
 * - `log`: the change was made for another log, as the relay was restored.
 * - `counter`: the relay accepted a later change of the device.
 * - `invalid`: no correct device sends such a change.
 */
export type RefusalReason = "log" | "counter" | "invalid";

/**
 * Accepts a change and adds it to the log, or leaves the store as it is. The host verifies the
 * signature before, and calls this in one transaction.
 */
export function pushChange(store: RelayStore, change: Change): PushResult {
    const { metadata } = change;

    // The heads moved when the change was accepted, so this comes before any comparison with them.
    const acceptedAs = store.findAccepted(metadata.deviceId, metadata.clientChangeId);
    if (acceptedAs !== undefined) {
        return { type: "accepted", seq: acceptedAs, isNew: false };
    }

    const reason = findRefusal(store, metadata);
    if (reason) {
        return { type: "refused", reason };
    }

    const conflicts = findConflicts(store, metadata);
    if (conflicts.length > 0) {
        return { type: "conflict", conflicts, checkedUpTo: store.getLog().end };
    }

    const seq = store.getLog().end + 1;
    store.append(seq, change);
    updateRegisters(store, metadata, seq);
    return { type: "accepted", seq, isNew: true };
}

/** Returns what a device has to apply after its cursor, or the first part of it. */
export function readStream(store: RelayStore, deviceId: string, after: SequenceNumber, limit = Infinity): StreamPart {
    const { end } = store.getLog();
    const changes = store.getChanges(after, limit);
    return {
        from: after,
        to: changes.length < limit ? end : changes[changes.length - 1].seq,
        end,
        entries: changes.map(({ seq, change }) => change.metadata.deviceId === deviceId
            ? { seq, clientChangeId: change.metadata.clientChangeId }
            : { seq, change })
    };
}

function findRefusal(store: RelayStore, { log, counter, seen, base, writes, deviceId }: ChangeMetadata): RefusalReason | null {
    const current = store.getLog();
    if (log !== current.id) {
        return "log";
    }

    // With a `seen` after the end of the log, the change would claim to know reads that it can't know.
    const isValid = Number.isSafeInteger(counter) && Number.isSafeInteger(seen) && seen <= current.end
        && writes.length > 0 && writes.every((key) => base.has(key));
    if (!isValid) {
        return "invalid";
    }

    return counter <= store.getCounter(deviceId) ? "counter" : null;
}

function findConflicts(store: RelayStore, { base, writes, seen, deviceId }: ChangeMetadata) {
    const written = new Set(writes);
    const conflicts: RegisterConflict[] = [];
    for (const [ registerKey, entry ] of base) {
        const state = store.getRegister(registerKey);
        const lastRead = getLastReadByOthers(state, deviceId);
        if (!isHead(state, entry, deviceId) || (written.has(registerKey) && lastRead > seen)) {
            conflicts.push({ registerKey, head: state?.head?.seq ?? 0, lastRead });
        }
    }

    return conflicts;
}

function isHead(state: RegisterState | undefined, entry: BaseEntry, deviceId: string) {
    const head = state?.head;
    if (typeof entry === "number") {
        return entry === (head?.seq ?? 0);
    }

    return head?.deviceId === deviceId && head.clientChangeId === entry;
}

/** A device knows its own reads, so only those of the others can conflict with its writes. */
function getLastReadByOthers(state: RegisterState | undefined, deviceId: string): SequenceNumber {
    if (!state?.lastRead) {
        return 0;
    }

    return state.lastRead.deviceId === deviceId ? state.lastReadOther : state.lastRead.seq;
}

function updateRegisters(store: RelayStore, { base, writes, deviceId, clientChangeId }: ChangeMetadata, seq: SequenceNumber) {
    const written = new Set(writes);
    for (const key of base.keys()) {
        const state = store.getRegister(key) ?? { head: null, lastRead: null, lastReadOther: 0 };
        store.setRegister(key, {
            head: written.has(key) ? { seq, deviceId, clientChangeId } : state.head,
            lastRead: { seq, deviceId },
            lastReadOther: getLastReadByOthers(state, deviceId)
        });
    }
}
