import { fromHex, toHex } from "./bytes.js";
import { WireFormatError } from "./cbor.js";
import type { AddedKey, BaseEntry, Change, ChangeMetadata, EncryptedKey, LogPosition, ScopeChecks, Segment } from "./change.js";
import { array, bytes, type Codec, convert, decode, either, encode, field, type Field, integer, map, names, positional, struct, text, variants } from "./codec.js";
import type { DeviceEntry, DeviceRecord } from "./device_list.js";
import type { EntityHandle, Hasher, RegisterKey } from "./register_key.js";
import type { OwnEntry, PushAnswer, RegisterConflict, StreamEntry, StreamPart } from "./relay.js";
import type { SignedSnapshot } from "./snapshot.js";

/**
 * The format of the signed part. It grows only if an older version would misunderstand a change, not
 * for a field that it can ignore.
 */
export const CHANGE_FORMAT = 1;
/** The same for an entry of the list of devices. */
export const DEVICE_RECORD_FORMAT = 1;

/** A message between a device and its relay. */
export type Message =
    /** From the device: changes that the relay handles in their order, and answers one by one. */
    | { type: "push", changes: Change[] }
    /** From the device: asks for everything after its cursor. */
    | { type: "read", cursor: LogPosition }
    /** From the relay: the answer to one change of a push, with the counter that this copy of it had. */
    | { type: "answer", clientChangeId: string, counter: number, answer: PushAnswer }
    /** From the relay. */
    | { type: "stream", part: StreamPart }
    /** From the relay, as its first message. */
    | { type: "challenge", challenge: Uint8Array }
    /** From the device: its signature of the challenge, and its own entries, which the relay can lack. */
    | { type: "signIn", deviceId: string, signature: Uint8Array, entries: DeviceEntry[] }
    /** From both: entries of the list of devices that the other side can lack. */
    | { type: "devices", entries: DeviceEntry[] }
    /** From a device that has signed in: whoever names this ID can talk to it, once. */
    | { type: "invite", id: Uint8Array }
    /** From a new device, in place of `signIn`. The data is for the device that invited it. */
    | { type: "join", id: Uint8Array, data: Uint8Array }
    /** From both devices of a pairing. The relay forwards it, and can't read the data. */
    | { type: "pairing", id: Uint8Array, data: Uint8Array }
    /** From both sides: the invitation is no longer valid. */
    | { type: "pairingEnded", id: Uint8Array }
    /** From the device: asks for the current snapshots. */
    | { type: "readSnapshots" }
    /** From the relay: one for each scope that has one. The answer to both other messages about snapshots. */
    | { type: "snapshots", snapshots: SignedSnapshot[] }
    /** From the device, after it has uploaded the blocks. The answer shows whether the relay took it. */
    | { type: "publishSnapshot", snapshot: SignedSnapshot };

/** A device with a newer version of Trilium made the change or the entry, so this one must be updated first. */
export class NewerFormatError extends Error {}

const HASH_BYTES = 32;
const SIGNATURE_BYTES = 64;
const NONCE_BYTES = 12;
const PUBLIC_KEY_BYTES = 32;
export const CHALLENGE_BYTES = 32;
const INVITATION_ID_BYTES = 32;
/** A key of 32 bytes, and the tag of AES-GCM. */
const ENCRYPTED_KEY_BYTES = 48;
const REGISTER_KEY_BYTES = 40;
const ENTITY_HANDLE_BYTES = 32;

/** What the signed part holds for a write. An erasure has no segments, so its hashes are empty. */
interface WireWrite {
    base: BaseEntry;
    segmentHash: Uint8Array;
}

type WireMetadata = Omit<ChangeMetadata, "base" | "writes" | "segmentHashes"> & {
    format: number;
    /** A register is either in `writes` or in `reads`, so each write has a base and no key is sent twice. */
    writes: ReadonlyMap<RegisterKey, WireWrite>;
    reads: ReadonlyMap<RegisterKey, BaseEntry>;
};

const listField = <T>(id: number, item: Codec<T>): Field<T[]> => ({ id, codec: array(item), empty: () => [] });
const mapField = <K, V>(id: number, key: Codec<K>, value: Codec<V>): Field<ReadonlyMap<K, V>> =>
    ({ id, codec: map(key, value), empty: () => new Map() });

export const registerKey = convert(bytes(REGISTER_KEY_BYTES), (key: RegisterKey) => fromHex(key), (key) => toHex(key) as RegisterKey);
const entityHandle = convert(bytes(ENTITY_HANDLE_BYTES), (handle: EntityHandle) => fromHex(handle), (handle) => toHex(handle) as EntityHandle);
const hash = bytes(HASH_BYTES);
const baseEntry = either(integer, text, (entry): entry is number => typeof entry === "number");

export const logPosition = positional<LogPosition>({ log: text, seq: integer });
const scopeChecks = positional<ScopeChecks>({ log: hash, state: hash });

/** This is always the first field, so it is checked before the others, which can have another meaning. */
export const formatField = (known: number, subject: string) => field(0, convert(integer, (value: number) => value, (value) => {
    if (value > known) {
        throw new NewerFormatError(`${subject} has the format ${value}, but this version knows only ${known}`);
    }

    return value;
}));

const wireWrite = positional<WireWrite>({ base: baseEntry, segmentHash: bytes() });

const wireMetadata = struct<WireMetadata>({
    format: formatField(CHANGE_FORMAT, "The change"),
    deviceId: field(1, text),
    clientChangeId: field(2, text),
    counter: field(3, integer),
    log: field(4, text),
    seen: field(5, integer),
    writes: field(6, map(registerKey, wireWrite)),
    reads: mapField(7, registerKey, baseEntry),
    erases: listField(8, entityHandle),
    scopes: field(9, array(text)),
    changeKeyHashes: listField(10, hash),
    checks: mapField(11, text, scopeChecks),
    recovers: mapField(12, registerKey, logPosition),
    dataVersion: field(13, integer)
});

const metadata = convert(wireMetadata, toWireMetadata, fromWireMetadata);

const encryptedKeys = map(text, positional<EncryptedKey>({ generation: integer, ephemeralKey: bytes(PUBLIC_KEY_BYTES), key: bytes(ENCRYPTED_KEY_BYTES) }));

const addedKey = struct<AddedKey>({
    deviceId: field(1, text),
    clientChangeId: field(2, text),
    changeKey: field(3, integer),
    keys: field(4, encryptedKeys)
});

/** By position, as a relay keeps its parts in columns, and devices compute its hash again from them. */
const segment = positional<Segment>({
    registerKey,
    changeKey: integer,
    chunks: array(text),
    nonce: bytes(NONCE_BYTES),
    ciphertext: bytes()
});

const change = convert(
    struct<Omit<Change, "metadata">>({
        signedPart: field(1, bytes()),
        signature: field(2, bytes(SIGNATURE_BYTES)),
        segments: listField(3, segment),
        changeKeys: listField(4, encryptedKeys),
        addedKeys: listField(5, addedKey)
    }),
    (value: Change) => value,
    (value) => ({ ...value, metadata: decode(metadata, value.signedPart) })
);

/** The content is the ID of a change of the device itself, or an array with a change of another one. */
const streamEntry = convert(
    positional<{ seq: number, content: string | { change: Change } }>({
        seq: integer,
        content: either(text, positional<{ change: Change }>({ change }), (content): content is string => typeof content === "string")
    }),
    (entry: OwnEntry | StreamEntry) => ({ seq: entry.seq, content: "change" in entry ? entry : entry.clientChangeId }),
    ({ seq, content }) => typeof content === "string" ? { seq, clientChangeId: content } : { seq, ...content }
);

const answer = variants<PushAnswer>({
    accepted: { id: 1, codec: struct({ seq: field(1, integer) }) },
    conflict: {
        id: 2,
        codec: struct({
            conflicts: field(1, array(struct<RegisterConflict>({
                registerKey: field(1, registerKey),
                head: field(2, integer),
                lastRead: field(3, integer)
            }))),
            checkedUpTo: field(2, integer)
        })
    },
    refused: { id: 3, codec: struct({ reason: field(1, names({ log: 1, counter: 2, invalid: 3 })) }) },
    missingChunks: { id: 4, codec: struct({ chunks: field(1, array(text)) }) }
});

const publicKey = bytes(PUBLIC_KEY_BYTES);

const deviceRecord = convert(
    struct<{ format: number, record: DeviceRecord }>({
        format: formatField(DEVICE_RECORD_FORMAT, "An entry of the list of devices"),
        record: field(1, variants<DeviceRecord>({
            added: {
                id: 1,
                codec: struct({
                    deviceId: field(1, text),
                    author: field(2, text),
                    time: field(3, integer),
                    signingKey: field(4, publicKey),
                    encryptionKey: field(5, publicKey)
                })
            },
            revoked: { id: 2, codec: struct({ deviceId: field(1, text), author: field(2, text), time: field(3, integer) }) }
        }))
    }),
    (record: DeviceRecord) => ({ format: DEVICE_RECORD_FORMAT, record }),
    ({ record }) => record
);

export const deviceEntry = convert(
    struct<Omit<DeviceEntry, "record">>({ signedPart: field(1, bytes()), signature: field(2, bytes(SIGNATURE_BYTES)) }),
    (value: DeviceEntry) => value,
    (value) => ({ ...value, record: decode(deviceRecord, value.signedPart) })
);

/** What the signed part holds is read where it is used, as a snapshot with a newer format does no harm. */
const signedSnapshot = struct<SignedSnapshot>({ signedPart: field(1, bytes()), signature: field(2, bytes(SIGNATURE_BYTES)) });

const invitationId = bytes(INVITATION_ID_BYTES);

const message = variants<Message>({
    push: { id: 1, codec: struct({ changes: field(1, array(change)) }) },
    read: { id: 2, codec: struct({ cursor: field(1, logPosition) }) },
    answer: { id: 3, codec: struct({ clientChangeId: field(1, text), answer: field(2, answer), counter: field(3, integer) }) },
    stream: {
        id: 4,
        codec: struct({
            part: field(1, struct<StreamPart>({
                from: field(1, integer),
                to: field(2, integer),
                entries: listField(3, streamEntry),
                end: field(4, integer)
            }))
        })
    },
    challenge: { id: 5, codec: struct({ challenge: field(1, bytes(CHALLENGE_BYTES)) }) },
    signIn: {
        id: 6,
        codec: struct({ deviceId: field(1, text), signature: field(2, bytes(SIGNATURE_BYTES)), entries: listField(3, deviceEntry) })
    },
    devices: { id: 7, codec: struct({ entries: field(1, array(deviceEntry)) }) },
    invite: { id: 8, codec: struct({ id: field(1, invitationId) }) },
    join: { id: 9, codec: struct({ id: field(1, invitationId), data: field(2, bytes()) }) },
    pairing: { id: 10, codec: struct({ id: field(1, invitationId), data: field(2, bytes()) }) },
    pairingEnded: { id: 11, codec: struct({ id: field(1, invitationId) }) },
    readSnapshots: { id: 12, codec: struct({}) },
    snapshots: { id: 13, codec: struct({ snapshots: listField(1, signedSnapshot) }) },
    publishSnapshot: { id: 14, codec: struct({ snapshot: field(1, signedSnapshot) }) }
});

export function encodeMessage(value: Message): Uint8Array {
    return encode(message, value);
}

/** Throws `WireFormatError`, or `NewerFormatError`, if this version can't read the message. */
export function decodeMessage(data: Uint8Array): Message {
    return decode(message, data);
}

/** Encodes a change for the outbox, which keeps it until the relay has accepted it. */
export function encodeChange(value: Change): Uint8Array {
    return encode(change, value);
}

export function decodeChange(data: Uint8Array): Change {
    return decode(change, data);
}

/**
 * Returns the bytes that the device signs. They are kept and sent as they are, and never made again
 * from `metadata`, which lacks the fields of a newer version.
 */
export function encodeSignedPart(value: ChangeMetadata): Uint8Array {
    return encode(metadata, value);
}

/** Returns the bytes that the owner key signs. They are kept as they are, like those of a change. */
export function encodeDeviceRecord(record: DeviceRecord): Uint8Array {
    return encode(deviceRecord, record);
}

/** The hash that the signed part holds for a segment, and that outlives it after a compaction. */
export function hashSegment(hasher: Hasher, value: Segment): Uint8Array {
    return hasher.sha256(encode(segment, value));
}

function toWireMetadata({ base, writes, segmentHashes, ...rest }: ChangeMetadata): WireMetadata {
    const reads = new Map(base);
    const wireWrites = new Map<RegisterKey, WireWrite>();
    for (const key of writes) {
        const entry = base.get(key);
        if (entry === undefined) {
            throw new WireFormatError(`The write of ${key} has no base`);
        }

        reads.delete(key);
        wireWrites.set(key, { base: entry, segmentHash: segmentHashes.get(key) ?? new Uint8Array() });
    }

    return checkWireMetadata({ ...rest, format: CHANGE_FORMAT, writes: wireWrites, reads });
}

function fromWireMetadata(wire: WireMetadata): ChangeMetadata {
    const { format, writes, reads, ...rest } = checkWireMetadata(wire);
    return {
        ...rest,
        base: new Map([ ...reads, ...[ ...writes ].map(([ key, { base } ]) => [ key, base ] as const) ]),
        writes: [ ...writes.keys() ],
        segmentHashes: new Map([ ...writes ].filter(([ , { segmentHash } ]) => segmentHash.length > 0).map(([ key, { segmentHash } ]) => [ key, segmentHash ]))
    };
}

function checkWireMetadata(wire: WireMetadata) {
    const hashLength = wire.erases.length > 0 ? 0 : HASH_BYTES;
    for (const [ key, { segmentHash } ] of wire.writes) {
        if (segmentHash.length !== hashLength) {
            throw new WireFormatError(`The hash for ${key} has ${segmentHash.length} bytes, not ${hashLength}`);
        }
        if (wire.reads.has(key)) {
            throw new WireFormatError(`The register ${key} is both written and read`);
        }
    }

    return wire;
}
