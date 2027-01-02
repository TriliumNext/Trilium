import type { BaseEntry, ChangeMetadata, LogPosition, SequenceNumber } from "./change.js";
import type { RegisterKey } from "./register_key.js";
import type { PushAnswer, RegisterConflict, StreamPart } from "./relay.js";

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
}

/** The data of a device for one document. */
export interface ReplicaStore {
    getCursor(): LogPosition;
    setCursor(cursor: LogPosition): void;
    /** Returns a higher counter each time, also after a restart. */
    takeCounter(): number;
    getAccepted(key: RegisterKey): AcceptedWrite | undefined;
    setAccepted(key: RegisterKey, write: AcceptedWrite): void;
    getOutbox(): readonly OutboxChange[];
    setOutbox(outbox: readonly OutboxChange[]): void;
}

/** A change to send. */
export interface OutgoingChange {
    metadata: Pick<ChangeMetadata, "deviceId" | "clientChangeId" | "counter" | "log" | "base" | "seen" | "writes">;
    values: ReadonlyMap<RegisterKey, string>;
    /** What was sent before, or `null` if the host has to encrypt the change. */
    sealed: Uint8Array | null;
}

/** A change of another device, after its signature was verified and its values were decrypted. */
export interface IncomingChange {
    seq: SequenceNumber;
    metadata: Pick<ChangeMetadata, "deviceId" | "clientChangeId" | "writes">;
    /** Without the values that the device can't read, and those that the relay has dropped. */
    values: ReadonlyMap<RegisterKey, string>;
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
 */
export type ConflictResolver = (conflict: Conflict) => ReadonlyMap<RegisterKey, string>;

export interface ReplicaOptions {
    deviceId: string;
    createId(): string;
    resolve: ConflictResolver;
}

/**
 * The device side of the protocol. It keeps everything in its store, so it can be created again at
 * any time. The host calls each method in one transaction.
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
        const outbox = this.store.getOutbox();
        this.store.setOutbox([ ...outbox, this.createChange(values, reads, outbox) ]);
    }

    /**
     * Returns the changes to send, in their order, and records that they were sent. The host sends them
     * only after the transaction, as a change that was sent must never be altered.
     *
     * @param again also returns those that were sent before, as after a lost connection.
     */
    takeOutgoing(again = false): OutgoingChange[] {
        const outgoing: OutgoingChange[] = [];
        this.store.setOutbox(this.store.getOutbox().map((change) => {
            if (change.status !== "waiting" && !(again && change.status === "sent")) {
                return change;
            }

            const counter = change.counter ?? this.store.takeCounter();
            outgoing.push(this.toOutgoing(change, counter));
            return { ...change, counter, status: "sent" };
        }));
        return outgoing;
    }

    getDeviceId() {
        return this.options.deviceId;
    }

    /** Keeps the encrypted changes, by their `clientChangeId`. The host sends them only after this. */
    keepSealed(sealed: ReadonlyMap<string, Uint8Array>) {
        this.store.setOutbox(this.store.getOutbox().map((change) => ({ ...change, sealed: sealed.get(change.clientChangeId) ?? change.sealed })));
    }

    /** Handles the answer to a push. An answer for a change that is no longer in the outbox is ignored. */
    receiveAnswer(clientChangeId: string, answer: PushAnswer) {
        this.store.setOutbox(this.store.getOutbox().map((change) => {
            if (change.clientChangeId !== clientChangeId || change.status === "accepted") {
                return change;
            }
            if (answer.type === "accepted") {
                return { ...change, status: "accepted" };
            }
            if (answer.type === "conflict") {
                return { ...change, status: "rejected", conflicts: answer.conflicts, checkedUpTo: answer.checkedUpTo };
            }
            if (answer.reason !== "counter") {
                throw new Error(`The relay refused the change ${clientChangeId}: ${answer.reason}`);
            }

            return { ...change, status: "waiting", counter: null, sealed: null };
        }));
        this.resolveConflicts();
    }

    /** Applies a part of the stream. Returns `false` if a part before it is missing. */
    receiveStream({ from, to, entries }: StreamPart<IncomingChange>): boolean {
        const { log, seq: cursor } = this.store.getCursor();
        if (from > cursor) {
            return false;
        }

        for (const entry of entries) {
            if (entry.seq > cursor) {
                this.applyEntry("clientChangeId" in entry ? this.confirmOwnChange(entry.seq, entry.clientChangeId) : entry);
            }
        }

        this.store.setCursor({ log, seq: Math.max(cursor, to) });
        this.resolveConflicts();
        return true;
    }

    private applyEntry({ seq, metadata: { deviceId, clientChangeId, writes }, values }: IncomingChange) {
        for (const key of writes) {
            this.store.setAccepted(key, { seq, deviceId, clientChangeId, value: values.get(key) });
        }
    }

    /** Removes a change from the outbox, and returns it with its values, which the stream leaves out. */
    private confirmOwnChange(seq: SequenceNumber, clientChangeId: string): IncomingChange {
        const outbox = this.store.getOutbox();
        const change = outbox.find((candidate) => candidate.clientChangeId === clientChangeId);
        if (!change) {
            throw new Error(`The stream names the change ${clientChangeId}, which isn't in the outbox`);
        }

        this.store.setOutbox(outbox.filter((candidate) => candidate !== change));
        return { seq, metadata: { deviceId: this.options.deviceId, clientChangeId, writes: [ ...change.writes.keys() ] }, values: getValues(change) };
    }

    private resolveConflicts() {
        for (;;) {
            const outbox = this.store.getOutbox();
            const change = outbox.find((candidate) => this.canResolve(candidate, outbox));
            if (!change) {
                return;
            }

            this.store.setOutbox(this.resolveChange(change, outbox));
        }
    }

    /** A rejected change waits for the stream to bring the other side, and for the changes that it builds on. */
    private canResolve(change: OutboxChange, outbox: readonly OutboxChange[]) {
        return change.status === "rejected"
            && change.checkedUpTo <= this.store.getCursor().seq
            && !outbox.some((other) => dependsOn(change, other));
    }

    private resolveChange(change: OutboxChange, outbox: readonly OutboxChange[]): OutboxChange[] {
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
        const pending = new Set<BaseEntry>(outbox.map(({ clientChangeId }) => clientChangeId));
        return new Set(changes
            .flatMap((change) => [ ...getBase(change) ])
            .filter(([ key, base ]) => !pending.has(base) && !this.isHead(key, base))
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
            writes.set(key, { base: last.base, baseValue: last.value, value });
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
        const hiding = outbox.filter((change) => {
            const changed = this.findChangedByOthers([ change ], outbox);
            return [ ...change.writes.keys() ].some((key) => changed.has(key));
        });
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
            sealed: change.sealed
        };
    }
}

function getValues({ writes }: OutboxChange) {
    return new Map([ ...writes ].map(([ key, { value } ]) => [ key, value ]));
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

function dependsOn(change: OutboxChange, other: OutboxChange) {
    return [ ...getBase(change).values() ].includes(other.clientChangeId);
}

/** Returns a change and everything in the outbox that builds on it, in order. */
function collectDependents(change: OutboxChange, outbox: readonly OutboxChange[]) {
    const collected = [ change ];
    for (const candidate of outbox.slice(outbox.indexOf(change) + 1)) {
        if (collected.some((earlier) => dependsOn(candidate, earlier))) {
            collected.push(candidate);
        }
    }

    return collected;
}
