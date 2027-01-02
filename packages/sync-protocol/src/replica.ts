import { isSameBytes } from "./bytes.js";
import type { BaseEntry, ChangeMetadata, LogPosition, SequenceNumber } from "./change.js";
import type { WriteDetails } from "./change_crypto.js";
import type { RegisterKey } from "./register_key.js";
import type { PushAnswer, RegisterConflict, StreamPart } from "./relay.js";
import { InvalidSnapshotError } from "./snapshot.js";
import { addHashes, EMPTY_STATE_HASH, type StateCheck, StateMismatchError, subtractHashes, type WriteHasher } from "./state_hash.js";

/** The last accepted write of a register. */
export interface AcceptedWrite {
    seq: SequenceNumber;
    deviceId: string;
    clientChangeId: string;
    /**
     * The value as text, without the time at which it was written. It is `undefined` if the device
     * can't read it, or if the relay had already dropped it for a later one.
     */
    value: string | undefined;
    /** What was encrypted together with the value. Unlike the value, a snapshot needs it, but no check covers it. */
    details: WriteDetails | undefined;
}

/** A change that the stream hasn't confirmed yet. */
export interface OutboxChange {
    clientChangeId: string;
    /**
     * The point up to which the user saw the changes of other devices when they made this one. It is
     * the cursor at that time, or lower if a pending write hid the write of another device.
     */
    seen: SequenceNumber;
    writes: ReadonlyMap<RegisterKey, PendingWrite>;
    /** The registers that the change depends on without writing them. */
    reads: ReadonlyMap<RegisterKey, BaseEntry>;
    /** Given when the change is first sent. Each copy has the same one, unless the relay refused it. */
    counter: number | null;
    /**
     * The encrypted and signed change, by `encodeChange()`. Each copy with the same `counter` must
     * have the same bytes, as the device couldn't tell which one the relay accepted.
     */
    sealed: Uint8Array | null;
    status: "waiting" | "sent" | "accepted" | "rejected";
    /** What the relay answered to a rejected change. */
    conflicts: readonly RegisterConflict[];
    /** The end of the log when the relay rejected the change, or `seen`. Later reads by others aren't known. */
    checkedUpTo: SequenceNumber;
}

export interface PendingWrite {
    base: BaseEntry;
    /** The value that the write replaced, for a merge. */
    baseValue: string | undefined;
    value: string;
    details: WriteDetails;
}

/** The data of a device for one document. */
export interface ReplicaStore {
    /** Keeps everything that the action writes, or nothing if it throws. Inside another transaction, it is a part of that one. */
    transaction<T>(action: () => T): T;
    /** A power loss after its end undoes neither this transaction nor one before it. */
    durableTransaction<T>(action: () => T): T;
    getCursor(): LogPosition;
    setCursor(cursor: LogPosition): void;
    /** Returns a higher counter each time, also after a restart. */
    takeCounter(): number;
    getAccepted(key: RegisterKey): AcceptedWrite | undefined;
    setAccepted(key: RegisterKey, write: AcceptedWrite): void;
    /**
     * Returns all accepted writes as they are now. The result is read later, and writes in the meantime
     * don't change it. The registers of an entity should follow each other, which makes a snapshot smaller.
     */
    readAccepted(): Iterable<[ RegisterKey, AcceptedWrite ]>;
    clearAccepted(): void;
    /** The state hash of the accepted writes, and `EMPTY_STATE_HASH` at first. */
    getStateHash(): Uint8Array;
    setStateHash(hash: Uint8Array): void;
    /** What the device that invited this one had, until this one has compared it. */
    getExpectedState(): StateCheck | null;
    setExpectedState(expected: StateCheck | null): void;
    /** The snapshot that is being loaded, or `null`. */
    getLoading(): SnapshotLoading | null;
    setLoading(loading: SnapshotLoading | null): void;
    getOutbox(): readonly OutboxChange[];
    setOutbox(outbox: readonly OutboxChange[]): void;
}

/** How far a device has loaded a snapshot. The rows of these blocks are in its store. */
export interface SnapshotLoading {
    /** Names the snapshot, by its `signedPart`. */
    signedPart: Uint8Array;
    /** The number of blocks that were stored. */
    blocks: number;
}

export interface ReplicaPosition {
    cursor: LogPosition;
    stateHash: Uint8Array;
}

/** Everything that the relay has accepted up to the cursor. */
export interface ReplicaState extends ReplicaPosition {
    accepted: Iterable<[ RegisterKey, AcceptedWrite ]>;
}

/** A change that wasn't sent yet. */
export interface WaitingChange {
    clientChangeId: string;
    values: ReadonlyMap<RegisterKey, string>;
}

/** A change to send. */
export interface OutgoingChange {
    metadata: Pick<ChangeMetadata, "deviceId" | "clientChangeId" | "counter" | "log" | "base" | "seen" | "writes">;
    values: ReadonlyMap<RegisterKey, string>;
    /** One for each value. */
    details: ReadonlyMap<RegisterKey, WriteDetails>;
    /** What was sent before, or `null` if the host has to encrypt the change. */
    sealed: Uint8Array | null;
}

/** A change of another device, after its signature was verified and its values were decrypted. */
export interface IncomingChange {
    seq: SequenceNumber;
    metadata: Pick<ChangeMetadata, "deviceId" | "clientChangeId" | "writes">;
    /** Without the values that the device can't read, and those that the relay has dropped. */
    values: ReadonlyMap<RegisterKey, string>;
    /** One for each value. */
    details: ReadonlyMap<RegisterKey, WriteDetails>;
}

/** A rejected change, together with the changes that depend on it. */
export interface Conflict {
    writes: ReadonlyMap<RegisterKey, ConflictingWrite>;
    /** Registers of the change, written or read, that another device wrote. */
    changedByOthers: ReadonlySet<RegisterKey>;
    /** Registers that the change writes, and that a change of another device depends on. */
    readByOthers: ReadonlySet<RegisterKey>;
}

export interface ConflictingWrite {
    base: string | undefined;
    accepted: string | undefined;
    local: string;
}

/**
 * Decides what is left of a rejected change: the values to push, which can name other registers than
 * the change did. Whatever it leaves out is dropped, so it has to keep a record of edits that it
 * leaves out.
 *
 * It returns `null` if it needs a content that the device hasn't downloaded yet. The conflict then waits
 * until `resolveConflicts()` or the next part of the stream. Two contents with the same blob are equal,
 * also if their values differ.
 */
export type ConflictResolver = (conflict: Conflict) => ReadonlyMap<RegisterKey, string> | null;

export interface ReplicaOptions {
    deviceId: string;
    createId(): string;
    resolve: ConflictResolver;
    /** What is encrypted together with a value that the device writes now. */
    describe(key: RegisterKey): WriteDetails;
    /** By `createWriteHasher()`. */
    hashWrite: WriteHasher;
    /** Replaces chunks that the relay doesn't have, by `Contents.renew()`. Returns the values that changed. */
    renew(values: ReadonlyMap<RegisterKey, string>, missingChunks: readonly string[]): ReadonlyMap<RegisterKey, string>;
}

/**
 * The device side of the protocol. It keeps everything in its store, so it can be created again at
 * any time. Each method is one transaction, and a part of that of the host if there is one.
 */
export class Replica {
    constructor(private readonly store: ReplicaStore, private readonly options: ReplicaOptions) {}

    getCursor() {
        return this.store.getCursor();
    }

    /** The value that the user sees, which includes the changes that aren't accepted yet. */
    getValue(key: RegisterKey): string | undefined {
        return this.findLastWrite(key, this.store.getOutbox()).value;
    }

    write(values: ReadonlyMap<RegisterKey, string>, reads: Iterable<RegisterKey> = []) {
        this.store.transaction(() => {
            const outbox = this.store.getOutbox();
            this.store.setOutbox([ ...outbox, this.createChange(values, reads, outbox) ]);
        });
    }

    /**
     * Returns the changes to send, in their order, and records that they were sent. The host sends them
     * only after the transaction, as a change that was sent must never be altered.
     *
     * @param again also returns those that were sent before, as after a lost connection.
     * @param held are the IDs of changes whose chunks the relay doesn't have yet. Changes that build on
     * them wait too, and the others overtake them.
     */
    takeOutgoing(again = false, held: ReadonlySet<string> = new Set()): OutgoingChange[] {
        const outgoing: OutgoingChange[] = [];
        const skipped = new Set<BaseEntry>(held);
        this.updateOutbox((change) => {
            if (change.status !== "waiting" && !(again && change.status === "sent")) {
                return change;
            }
            if (skipped.has(change.clientChangeId) || dependsOn(change, skipped)) {
                skipped.add(change.clientChangeId);
                return change;
            }

            const counter = change.counter ?? this.store.takeCounter();
            outgoing.push(this.toOutgoing(change, counter));
            return change.status === "sent" ? change : { ...change, counter, status: "sent" };
        });
        return outgoing;
    }

    /** Returns the changes that weren't sent yet, except those with the given IDs. */
    getWaiting(except: ReadonlySet<string> = new Set()): WaitingChange[] {
        return this.store.getOutbox()
            .filter(({ status, clientChangeId }) => status === "waiting" && !except.has(clientChangeId))
            .map((change) => ({ clientChangeId: change.clientChangeId, values: getValues(change) }));
    }

    getDeviceId() {
        return this.options.deviceId;
    }

    /**
     * Keeps the encrypted changes, by their `clientChangeId`. The host sends them only after this. If the
     * device forgot them, it would use their counters again for something else.
     */
    keepSealed(sealed: ReadonlyMap<string, Uint8Array>) {
        this.store.durableTransaction(() => this.updateOutbox((change) => {
            const bytes = sealed.get(change.clientChangeId);
            return bytes && !change.sealed ? { ...change, sealed: bytes } : change;
        }));
    }

    /** Handles the answer to a push. An answer for a change that is no longer in the outbox is ignored. */
    receiveAnswer(clientChangeId: string, counter: number, answer: PushAnswer) {
        this.store.transaction(() => {
            this.updateOutbox((change) => change.clientChangeId === clientChangeId ? this.applyAnswer(change, counter, answer) : change);
            this.resolveConflicts();
        });
    }

    /** Applies a part of the stream. Returns `false` if a part before it is missing. */
    receiveStream({ from, to, entries }: StreamPart<IncomingChange>): boolean {
        return this.store.transaction(() => {
            const { log, seq: cursor } = this.store.getCursor();
            if (from > cursor) {
                return false;
            }

            this.cancelSnapshot();
            for (const entry of entries) {
                if (entry.seq > cursor) {
                    this.checkState(entry.seq - 1);
                    this.applyEntry("clientChangeId" in entry ? this.confirmOwnChange(entry.seq, entry.clientChangeId) : entry);
                }
            }

            this.checkState(to);
            this.store.setCursor({ log, seq: Math.max(cursor, to) });
            this.resolveConflicts();
            return true;
        });
    }

    /**
     * Whether the device can start from a snapshot, which replaces everything that was accepted. The relay
     * can have accepted a change that was sent, and only the stream tells this.
     */
    canLoadSnapshot() {
        return this.store.getCursor().seq === 0 && this.store.getOutbox().every(({ counter }) => counter === null);
    }

    /** Returns the number of blocks that the device already has of this snapshot. What it has of another one is deleted. */
    startSnapshot(signedPart: Uint8Array): number {
        return this.store.transaction(() => {
            const loading = this.store.getLoading();
            if (loading && isSameBytes(loading.signedPart, signedPart)) {
                return loading.blocks;
            }

            this.cancelSnapshot();
            this.store.setLoading({ signedPart, blocks: 0 });
            return 0;
        });
    }

    /** Stores the next block. The values aren't complete until the end, so the host doesn't show them yet. */
    addSnapshotBlock(writes: Iterable<[ RegisterKey, AcceptedWrite ]>) {
        this.store.transaction(() => {
            const loading = this.store.getLoading();
            if (!loading) {
                throw new Error("No snapshot is being loaded");
            }

            this.accept(writes);
            this.store.setLoading({ ...loading, blocks: loading.blocks + 1 });
        });
    }

    /** Ends the loading, if the device now has the state that the snapshot promises. Throws `InvalidSnapshotError` otherwise. */
    finishSnapshot({ log, seq }: LogPosition, stateHash: Uint8Array) {
        this.store.transaction(() => {
            if (log !== this.store.getCursor().log || !isSameBytes(this.store.getStateHash(), stateHash)) {
                throw new InvalidSnapshotError("The snapshot isn't complete, or belongs to another log");
            }

            const expected = this.store.getExpectedState();
            if (expected && expected.seq < seq) {
                // The device never had the state that the other one knew. Later changes can still reveal a difference.
                this.store.setExpectedState(null);
            }
            this.checkState(seq);
            this.store.setLoading(null);
            this.store.setCursor({ log, seq });
        });
    }

    /** Deletes what was loaded, as the stream or another snapshot takes its place. */
    private cancelSnapshot() {
        if (this.store.getLoading()) {
            this.store.clearAccepted();
            this.store.setStateHash(EMPTY_STATE_HASH);
            this.store.setLoading(null);
        }
    }

    /** Returns what a device compares that this one invites. */
    getPosition(): ReplicaPosition {
        return { cursor: this.store.getCursor(), stateHash: this.store.getStateHash() };
    }

    /** Returns everything that the device holds, for a snapshot. */
    readState(): ReplicaState {
        return { ...this.getPosition(), accepted: this.store.readAccepted() };
    }

    private updateOutbox(update: (change: OutboxChange) => OutboxChange) {
        this.store.transaction(() => this.store.setOutbox(this.store.getOutbox().map(update)));
    }

    private applyAnswer(change: OutboxChange, counter: number, answer: PushAnswer): OutboxChange {
        if (change.status === "accepted") {
            return change;
        }
        if (answer.type === "accepted") {
            return { ...change, status: "accepted" };
        }
        if (counter !== change.counter) {
            // This is a late answer to an earlier copy, and the relay can have accepted the current one.
            return change;
        }
        if (answer.type === "conflict") {
            return { ...change, status: "rejected", conflicts: answer.conflicts, checkedUpTo: answer.checkedUpTo };
        }
        if (answer.type === "missingChunks") {
            return this.renewChange(change, answer.chunks);
        }
        if (answer.reason !== "counter") {
            throw new Error(`The relay refused the change ${change.clientChangeId}: ${answer.reason}`);
        }

        return { ...change, status: "waiting", counter: null, sealed: null };
    }

    private applyEntry({ seq, metadata: { deviceId, clientChangeId, writes }, values, details }: IncomingChange) {
        this.accept(writes.map((key) => [ key, { seq, deviceId, clientChangeId, value: values.get(key), details: details.get(key) } ]));
    }

    private accept(writes: Iterable<[ RegisterKey, AcceptedWrite ]>) {
        const { hashWrite } = this.options;
        let hash = this.store.getStateHash();
        for (const [ key, write ] of writes) {
            const replaced = this.store.getAccepted(key);
            if (replaced) {
                hash = subtractHashes(hash, hashWrite(key, replaced));
            }
            hash = addHashes(hash, hashWrite(key, write));
            this.store.setAccepted(key, write);
        }
        this.store.setStateHash(hash);
    }

    /** Compares the state with that of the device that invited this one, once everything up to `seq` is applied. */
    private checkState(seq: SequenceNumber) {
        const expected = this.store.getExpectedState();
        if (!expected || expected.seq > seq) {
            return;
        }
        if (!isSameBytes(expected.stateHash, this.store.getStateHash())) {
            throw new StateMismatchError("The device that invited this one holds other data");
        }

        this.store.setExpectedState(null);
    }

    /** Removes a change from the outbox, and returns it with its values, which the stream leaves out. */
    private confirmOwnChange(seq: SequenceNumber, clientChangeId: string): IncomingChange {
        const outbox = this.store.getOutbox();
        const change = outbox.find((candidate) => candidate.clientChangeId === clientChangeId);
        if (!change) {
            throw new Error(`The stream names the change ${clientChangeId}, which isn't in the outbox`);
        }

        this.store.setOutbox(outbox.filter((candidate) => candidate !== change));
        return { seq, metadata: { deviceId: this.options.deviceId, clientChangeId, writes: [ ...change.writes.keys() ] }, values: getValues(change), details: getDetails(change) };
    }

    /** Resolves the conflicts whose other side has arrived. The host calls this after it has downloaded a content. */
    resolveConflicts() {
        this.store.transaction(() => {
            while (this.resolveNext()) {
                // Each resolution can make another one possible.
            }
        });
    }

    private resolveNext() {
        const outbox = this.store.getOutbox();
        for (const change of outbox.filter((candidate) => this.canResolve(candidate, outbox))) {
            const resolved = this.resolveChange(change, outbox);
            if (resolved) {
                this.store.setOutbox(resolved);
                return true;
            }
        }

        return false;
    }

    private renewChange(change: OutboxChange, missingChunks: readonly string[]): OutboxChange {
        const renewed = this.options.renew(getValues(change), missingChunks);
        const writes = new Map([ ...change.writes ].map(([ key, write ]) => [ key, { ...write, value: renewed.get(key) ?? write.value } ]));
        // The new values need new bytes, and so a new counter.
        return { ...change, writes, status: "waiting", counter: null, sealed: null };
    }

    /** A rejected change waits for the stream to bring the other side, and for the changes that it builds on. */
    private canResolve(change: OutboxChange, outbox: readonly OutboxChange[]) {
        return change.status === "rejected"
            && change.checkedUpTo <= this.store.getCursor().seq
            && !dependsOn(change, getIds(outbox));
    }

    private resolveChange(change: OutboxChange, outbox: readonly OutboxChange[]): OutboxChange[] | null {
        // The change overtook one that it builds on. A copy of it can still be accepted, so it keeps its ID.
        if (this.findChangedByOthers([ change ], outbox).size === 0 && findReadByOthers([ change ]).size === 0) {
            return outbox.map((candidate) => candidate === change
                ? { ...change, status: "waiting", conflicts: [], checkedUpTo: change.seen }
                : candidate);
        }

        const joined = collectDependents(change, outbox);
        const last = joined[joined.length - 1];
        const before = outbox.slice(0, outbox.indexOf(last)).filter((candidate) => !joined.includes(candidate));
        const after = outbox.slice(outbox.indexOf(last) + 1);

        const writes = this.joinWrites(joined, before);
        const values = this.options.resolve({
            writes,
            changedByOthers: this.findChangedByOthers(joined, outbox),
            readByOthers: findReadByOthers(joined)
        });
        if (!values) {
            return null;
        }

        const remaining = new Map([ ...values ].filter(([ key, value ]) => value !== this.findLastWrite(key, before).value));
        if (remaining.size === 0) {
            return [ ...before, ...after ];
        }

        // A write that the resolver left out stays a dependency: what remains was made with it in mind.
        const reads = new Set(joined.flatMap((candidate) => [ ...getBase(candidate).keys() ]));
        // The new change can only claim to have seen what was checked for each of its registers.
        const areChecked = [ ...remaining.keys() ].every((key) => writes.has(key));
        const seen = Math.min(...joined.map((candidate) => areChecked ? candidate.checkedUpTo : candidate.seen));
        return [ ...before, this.createChange(remaining, reads, before, seen), ...after ];
    }

    private findChangedByOthers(changes: readonly OutboxChange[], outbox: readonly OutboxChange[]) {
        const pending = getIds(outbox);
        return new Set(changes
            .flatMap((change) => [ ...getBase(change) ])
            .filter(([ key, base ]) => this.isChangedByOthers(key, base, pending))
            .map(([ key ]) => key));
    }

    /** Joins the writes of a chain, so that the user isn't told about each step in between. */
    private joinWrites(chain: readonly OutboxChange[], before: readonly OutboxChange[]) {
        const writes = new Map<RegisterKey, ConflictingWrite>();
        for (const change of chain) {
            for (const [ key, { baseValue, value } ] of change.writes) {
                const first = writes.get(key) ?? { base: baseValue, accepted: this.findLastWrite(key, before).value };
                writes.set(key, { ...first, local: value });
            }
        }

        return writes;
    }

    private createChange(values: ReadonlyMap<RegisterKey, string>, reads: Iterable<RegisterKey>, outbox: readonly OutboxChange[],
        seen = this.findSeen(outbox)): OutboxChange {
        const writes = new Map<RegisterKey, PendingWrite>();
        for (const [ key, value ] of values) {
            const last = this.findLastWrite(key, outbox);
            writes.set(key, { base: last.base, baseValue: last.value, value, details: this.options.describe(key) });
        }

        return {
            clientChangeId: this.options.createId(),
            seen,
            writes,
            reads: new Map([ ...reads ].filter((key) => !writes.has(key)).map((key) => [ key, this.findLastWrite(key, outbox).base ])),
            counter: null,
            sealed: null,
            status: "waiting",
            conflicts: [],
            checkedUpTo: seen
        };
    }

    private findSeen(outbox: readonly OutboxChange[]) {
        const pending = getIds(outbox);
        const hiding = outbox.filter(({ writes }) => [ ...writes ].some(([ key, { base } ]) => this.isChangedByOthers(key, base, pending)));
        return Math.min(this.store.getCursor().seq, ...hiding.map(({ seen }) => seen));
    }

    private findLastWrite(key: RegisterKey, outbox: readonly OutboxChange[]): { base: BaseEntry, value: string | undefined } {
        const pending = outbox.findLast(({ writes }) => writes.has(key));
        if (pending) {
            return { base: pending.clientChangeId, value: pending.writes.get(key)?.value };
        }

        const accepted = this.store.getAccepted(key);
        return { base: accepted?.seq ?? 0, value: accepted?.value };
    }

    private isChangedByOthers(key: RegisterKey, base: BaseEntry, pending: ReadonlySet<BaseEntry>) {
        return !pending.has(base) && !this.isHead(key, base);
    }

    private isHead(key: RegisterKey, base: BaseEntry) {
        const accepted = this.store.getAccepted(key);
        return typeof base === "number"
            ? base === (accepted?.seq ?? 0)
            : accepted?.deviceId === this.options.deviceId && accepted.clientChangeId === base;
    }

    private toOutgoing(change: OutboxChange, counter: number): OutgoingChange {
        return {
            metadata: {
                deviceId: this.options.deviceId,
                clientChangeId: change.clientChangeId,
                counter,
                log: this.store.getCursor().log,
                base: getBase(change),
                seen: change.seen,
                writes: [ ...change.writes.keys() ]
            },
            values: getValues(change),
            details: getDetails(change),
            sealed: change.sealed
        };
    }
}

function getIds(changes: readonly OutboxChange[]) {
    return new Set<BaseEntry>(changes.map(({ clientChangeId }) => clientChangeId));
}

function getValues({ writes }: OutboxChange) {
    return new Map([ ...writes ].map(([ key, { value } ]) => [ key, value ]));
}

function getDetails({ writes }: OutboxChange) {
    return new Map([ ...writes ].map(([ key, { details } ]) => [ key, details ]));
}

function getBase({ writes, reads }: OutboxChange) {
    return new Map<RegisterKey, BaseEntry>([ ...reads, ...[ ...writes ].map(([ key, { base } ]) => [ key, base ] as const) ]);
}

/** Finds the writes of registers on which another device built something that the change didn't know. */
function findReadByOthers(changes: readonly OutboxChange[]) {
    return new Set(changes.flatMap(({ conflicts, writes, seen }) => conflicts
        .filter(({ registerKey, lastRead }) => writes.has(registerKey) && lastRead > seen)
        .map(({ registerKey }) => registerKey)));
}

function dependsOn({ writes, reads }: OutboxChange, clientChangeIds: ReadonlySet<BaseEntry>) {
    for (const { base } of writes.values()) {
        if (clientChangeIds.has(base)) {
            return true;
        }
    }
    for (const base of reads.values()) {
        if (clientChangeIds.has(base)) {
            return true;
        }
    }

    return false;
}

/** Returns a change and everything in the outbox that builds on it, in order. */
function collectDependents(change: OutboxChange, outbox: readonly OutboxChange[]) {
    const collected = [ change ];
    const ids = new Set<BaseEntry>([ change.clientChangeId ]);
    for (const candidate of outbox.slice(outbox.indexOf(change) + 1)) {
        if (dependsOn(candidate, ids)) {
            collected.push(candidate);
            ids.add(candidate.clientChangeId);
        }
    }

    return collected;
}
