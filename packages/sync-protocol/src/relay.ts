import type { BaseEntry, Change, ChangeMetadata, SequenceNumber } from "./change.js";
import type { RegisterKey } from "./register_key.js";
import type { Snapshot } from "./snapshot.js";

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
    /** The chunks that the last accepted write names. */
    chunks: readonly string[];
}

/** What a relay knows of a stored chunk. */
export interface ChunkState {
    /** The device that uploaded it. */
    deviceId: string;
    /** The hash of the encrypted bytes, to recognize an upload that is sent again. */
    hash: Uint8Array;
    /** The number of registers whose last write names it, and of snapshots with it. */
    uses: number;
    /** When it was uploaded or last named, in milliseconds since 1970, or `null` while something names it. */
    unusedSince: number | null;
}

/** The data of a relay for one document. It is synchronous, like the SQLite of each host. */
export interface RelayStore {
    /** Keeps everything that the action writes, or nothing if it throws. Inside another transaction, it is a part of that one. */
    transaction<T>(action: () => T): T;
    /** A power loss after its end undoes neither this transaction nor one before it. */
    durableTransaction<T>(action: () => T): T;
    /** The current log and its last sequence number, which is 0 if it is empty. */
    getLog(): { id: string, end: SequenceNumber };
    /** The counter of the last change of a device that was accepted or had missing chunks, or 0. */
    getCounter(deviceId: string): number;
    setCounter(deviceId: string, counter: number): void;
    /** The number of a change that was already accepted. */
    findAccepted(deviceId: string, clientChangeId: string): SequenceNumber | undefined;
    getRegister(key: RegisterKey): RegisterState | undefined;
    setRegister(key: RegisterKey, state: RegisterState): void;
    getChunk(chunkId: string): ChunkState | undefined;
    setChunk(chunkId: string, state: ChunkState): void;
    deleteChunk(chunkId: string): void;
    /** The chunks whose `unusedSince` is before the given time. */
    getUnusedChunks(before: number): string[];
    /** The current snapshots, one for each scope that has one. */
    getSnapshots(): Snapshot[];
    /** Replaces the snapshot of the same scope. */
    setSnapshot(snapshot: Snapshot): void;
    /** Adds an accepted change to the end of the log, and keeps its counter and its `clientChangeId`. */
    append(seq: SequenceNumber, change: Change): void;
    /** The accepted changes after a sequence number, in their order. The caller reads only as many as it needs. */
    getChanges(after: SequenceNumber): Iterable<StreamEntry>;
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
    | { type: "refused", reason: RefusalReason }
    /**
     * The relay doesn't have these chunks, or the device can't name them. They can have been deleted after
     * another device replaced the content. The device uploads the content again, as new chunks.
     */
    | { type: "missingChunks", chunks: string[] };

/**
 * - `log`: the change was made for another log, as the relay was restored.
 * - `counter`: the relay accepted a later change of the device.
 * - `invalid`: no correct device sends such a change.
 */
export type RefusalReason = "log" | "counter" | "invalid";

/**
 * Accepts a change and adds it to the log, or leaves the store as it is. The caller verifies the
 * signature before, and sends the answer only after a durable transaction around this call has ended.
 *
 * @param now is the time in milliseconds since 1970.
 */
export function pushChange(store: RelayStore, change: Change, now = Date.now()): PushResult {
    return store.transaction(() => acceptChange(store, change, now));
}

/**
 * Returns what a device has to apply after its cursor, or the first part of it.
 *
 * @param limit is the largest number of changes, and `maxBytes` their approximate size. One change is
 * always returned, also if it is larger.
 */
export function readStream(store: RelayStore, deviceId: string, after: SequenceNumber, limit = Infinity, maxBytes = Infinity): StreamPart {
    const { end } = store.getLog();
    const part: StreamPart = { from: after, to: end, end, entries: [] };
    let bytes = 0;
    for (const entry of store.getChanges(after)) {
        const { deviceId: author, clientChangeId } = entry.change.metadata;
        // The device gets only the IDs of its own changes.
        bytes += author === deviceId ? 0 : getSize(entry.change);
        const { length } = part.entries;
        if (length === limit || (length > 0 && bytes > maxBytes)) {
            return { ...part, to: part.entries[length - 1].seq };
        }
        part.entries.push(author === deviceId ? { seq: entry.seq, clientChangeId } : entry);
    }

    return part;
}

/**
 * Keeps a snapshot in place of the one that the scope had. Returns `false`, and changes nothing, if it
 * is older, belongs to another log, or names a chunk that the device didn't upload. The host verifies
 * the signature before.
 */
export function publishSnapshot(store: RelayStore, snapshot: Snapshot, now: number): boolean {
    return store.transaction(() => replaceSnapshot(store, snapshot, now));
}

/** Records a chunk after its bytes were stored. */
export function addChunk(store: RelayStore, chunkId: string, chunk: Pick<ChunkState, "deviceId" | "hash">, now: number) {
    store.transaction(() => {
        // Another copy of the upload can have been faster, and a change can already name the chunk.
        const uses = store.getChunk(chunkId)?.uses ?? 0;
        store.setChunk(chunkId, { ...chunk, uses, unusedSince: uses > 0 ? null : now });
    });
}

/** Whether a device can download a chunk, or name it in a change. Nobody else can use one that isn't named yet. */
export function canUseChunk(state: ChunkState | undefined, deviceId: string) {
    return state !== undefined && (state.uses > 0 || state.deviceId === deviceId);
}

function acceptChange(store: RelayStore, change: Change, now: number): PushResult {
    const { metadata, segments } = change;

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

    // Every device can download the content of an accepted change, so its chunks must come first.
    const missing = new Set(segments.flatMap(({ chunks }) => chunks).filter((chunkId) => !canUseChunk(store.getChunk(chunkId), metadata.deviceId)));
    if (missing.size > 0) {
        // The device now gives the content new chunks, so another copy with the old ones must not be accepted.
        store.setCounter(metadata.deviceId, metadata.counter);
        return { type: "missingChunks", chunks: [ ...missing ] };
    }

    const seq = store.getLog().end + 1;
    store.append(seq, change);
    store.setCounter(metadata.deviceId, metadata.counter);
    updateRegisters(store, change, seq, now);
    return { type: "accepted", seq, isNew: true };
}

function replaceSnapshot(store: RelayStore, snapshot: Snapshot, now: number): boolean {
    const { deviceId, scope, position, chunks } = snapshot.record;
    const { id, end } = store.getLog();
    const current = store.getSnapshots().find(({ record }) => record.scope === scope);
    const isCurrent = position.log === id && position.seq <= end
        && !(current?.record.position.log === id && current.record.position.seq > position.seq);
    if (!isCurrent || !chunks.every((chunkId) => canUseChunk(store.getChunk(chunkId), deviceId))) {
        return false;
    }

    store.setSnapshot(snapshot);
    for (const chunkId of new Set(chunks)) {
        addUses(store, chunkId, 1, now);
    }
    for (const chunkId of new Set(current?.record.chunks)) {
        addUses(store, chunkId, -1, now);
    }
    return true;
}

function getSize({ signedPart, segments }: Change) {
    return segments.reduce((sum, { ciphertext }) => sum + ciphertext.length, signedPart.length);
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

function updateRegisters(store: RelayStore, { metadata: { base, writes, deviceId, clientChangeId }, segments }: Change, seq: SequenceNumber, now: number) {
    const written = new Set(writes);
    const chunks = new Map(segments.map((segment) => [ segment.registerKey, [ ...new Set(segment.chunks) ] ]));
    const replaced: string[] = [];
    for (const key of base.keys()) {
        const state = store.getRegister(key) ?? { head: null, lastRead: null, lastReadOther: 0, chunks: [] };
        const isWritten = written.has(key);
        if (isWritten) {
            replaced.push(...state.chunks);
        }
        store.setRegister(key, {
            head: isWritten ? { seq, deviceId, clientChangeId } : state.head,
            lastRead: { seq, deviceId },
            lastReadOther: getLastReadByOthers(state, deviceId),
            chunks: isWritten ? chunks.get(key) ?? [] : state.chunks
        });
    }

    // The new uses come first, so that a chunk that moves to another register never looks unused.
    for (const chunkId of [ ...chunks.values() ].flat()) {
        addUses(store, chunkId, 1, now);
    }
    for (const chunkId of replaced) {
        addUses(store, chunkId, -1, now);
    }
}

function addUses(store: RelayStore, chunkId: string, count: number, now: number) {
    const state = store.getChunk(chunkId);
    if (state) {
        const uses = state.uses + count;
        store.setChunk(chunkId, { ...state, uses, unusedSince: uses > 0 ? null : now });
    }
}
