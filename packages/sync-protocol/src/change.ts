import type { EntityHandle, RegisterKey } from "./register_key.js";

/** The position of an accepted change in the log. In a base, 0 stands for a register that doesn't exist. */
export type SequenceNumber = number;

/**
 * The last write of a register that the device knew: its sequence number, or the `clientChangeId` of
 * a change of the same device that isn't accepted yet.
 */
export type BaseEntry = SequenceNumber | string;

/** A group of register writes that the relay accepts or rejects as a whole. */
export interface Change {
    /**
     * The metadata as the device encoded and signed it. Everybody keeps and forwards these bytes, as
     * they can hold fields of a newer version.
     */
    signedPart: Uint8Array;
    /** What this version understands of `signedPart`. */
    metadata: ChangeMetadata;
    /** One for each write. Compaction drops those that a later write replaced. */
    segments: Segment[];
    /** One for each note and each branch that the change writes, encrypted for each scope that holds it. */
    changeKeys: EncryptedKeys[];
    /** Keys of earlier changes for the new scope of notes that this change moves. */
    addedKeys: AddedKey[];
    /** Made with the key of the device over `signedPart`, which holds the hash of each segment. */
    signature: Uint8Array;
}

/** The part of a change that its signature covers, and that compaction keeps. */
export interface ChangeMetadata {
    deviceId: string;
    clientChangeId: string;
    /** Grows with each change that the device sends, so that the relay can't send an old one as new. */
    counter: number;
    /** The ID of the log that gave the numbers of `base` and `seen`. */
    log: string;
    /** Every register that the change writes, and those that it only depends on. */
    base: ReadonlyMap<RegisterKey, BaseEntry>;
    /** The last sequence number that the device had applied when it made the change. */
    seen: SequenceNumber;
    writes: RegisterKey[];
    /** The hash of the segment of each write, by `hashSegment()`. An erasure has none. */
    segmentHashes: ReadonlyMap<RegisterKey, Uint8Array>;
    /** Only for an erasure, which has no segments. */
    erases: EntityHandle[];
    scopes: string[];
    /** The hash of each key in `changeKeys`, in the same order. */
    changeKeyHashes: Uint8Array[];
    /** The hashes of the device at `seen`, for each scope. */
    checks: ReadonlyMap<string, ScopeChecks>;
    /** Where writes were before a restored relay lost them. */
    recovers: ReadonlyMap<RegisterKey, LogPosition>;
    /** The number of the last data migration that the device had run. */
    dataVersion: number;
}

/** The encrypted value of one write. */
export interface Segment {
    registerKey: RegisterKey;
    /** The index in `changeKeys` of the key that opens it. */
    changeKey: number;
    /** The IDs of the chunks that the value needs, which only content has. */
    chunks: string[];
    nonce: Uint8Array;
    ciphertext: Uint8Array;
}

/** A change key, encrypted for each scope by its ID. */
export type EncryptedKeys = ReadonlyMap<string, EncryptedKey>;

export interface EncryptedKey {
    /** The generation of the scope key that it is encrypted for. */
    generation: number;
    /** The public half of the pair that the writer made for this scope and this change only. */
    ephemeralKey: Uint8Array;
    key: Uint8Array;
}

/** A key of an earlier change, named by its author, as sequence numbers change when a relay is restored. */
export interface AddedKey {
    deviceId: string;
    clientChangeId: string;
    /** The index in the `changeKeys` of that change. */
    changeKey: number;
    keys: EncryptedKeys;
}

export interface ScopeChecks {
    log: Uint8Array;
    state: Uint8Array;
}

export interface LogPosition {
    log: string;
    seq: SequenceNumber;
}
