import { compareBytes, concatBytes, decodeUtf8, encodeUtf8, fromHex, toHex } from "./bytes.js";
import { CborReader, WireFormatError } from "./cbor.js";
import type { Change, ChangeMetadata, EncryptedKey, LogPosition, ScopeChecks, Segment, SequenceNumber } from "./change.js";
import { array, bytes, either, encode, integer, positional, struct, text } from "./codec.js";
import { CHUNK_BYTES, type Compressor, getChunkIds, isContentRegister, parseContent } from "./content.js";
import type { Crypto, KeyPair, PrivateKey } from "./crypto.js";
import { createHpkeRecipient, createHpkeSender, type HpkeRecipient } from "./hpke.js";
import { getPaddedValueSize } from "./padding.js";
import { computeRegisterKey, getEntityHandle, getHomeHandle, type Hasher, type RegisterKey } from "./register_key.js";
import { formatRegisterName, parseRegisterName, type RegisterName } from "./register_name.js";
import type { IncomingChange, OutgoingChange } from "./replica.js";
import { encodeSignedPart, hashSegment, logPosition } from "./wire_format.js";

interface Algorithms {
    crypto: Crypto;
    hasher: Hasher;
}

/** What is encrypted together with a value. */
export interface WriteDetails {
    name: RegisterName;
    /** When the user made the edit, in milliseconds since 1970. */
    time: number;
    /** The oldest version of Trilium that can read the value and save it without losing anything. */
    minReaderVersion: string;
    /** The position of the last edit, if only a data migration changed the value since then. */
    migratedFrom?: LogPosition;
}

/** The public half of a generation of a scope key. */
export interface ScopePublicKey {
    scope: string;
    generation: number;
    publicKey: Uint8Array;
}

export interface SealOptions extends Algorithms {
    compressor: Compressor;
    signingKey: PrivateKey;
    /**
     * The current keys of all scopes that hold the entity of a register. They come from its `scopes`
     * register, never from the relay, which could otherwise name a scope of somebody else.
     */
    getScopeKeys(name: RegisterName): ScopePublicKey[];
    /** The hashes of the device at the `seen` of the change. */
    checks: ReadonlyMap<string, ScopeChecks>;
    dataVersion: number;
}

export interface OpenOptions extends Algorithms {
    compressor: Compressor;
    nameKey: Uint8Array;
    /** The public half of the signing key of a device, or `undefined` if the device isn't in the list. */
    getSigningKey(deviceId: string): Uint8Array | undefined;
    /** A scope key that the device holds, or `undefined`. */
    getScopeKey(scope: string, generation: number): KeyPair | undefined;
}

/** A value that the device can't apply. The writer is at fault, or a key is missing. */
export interface ValueFault {
    registerKey: RegisterKey;
    /**
     * - `key`: no key for a scope of the device opens, or the key isn't the one that was signed.
     * - `value`: the key doesn't open the value, or the value isn't valid.
     * - `name`: the name inside the encryption belongs to another register.
     * - `chunks`: the relay was told of other chunks than those that the value needs, so it can delete these.
     */
    reason: "key" | "value" | "name" | "chunks";
}

export interface OpenedChange {
    change: IncomingChange;
    faults: ValueFault[];
}

/** The relay or the connection altered the change, or its author isn't in the list of devices. */
export class InvalidChangeError extends Error {}

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const BRANCH = "branch";
/** The largest value that is compressed, so that a small change can't fill the memory of a device. */
const MAX_DEFLATED_SIZE = CHUNK_BYTES;

// Each use of a key or a hash starts with its own text, so that no result is valid for another use.
const SIGNATURE_PREFIX = encodeUtf8("trilium-sync2/change\0");
const SEGMENT_LABEL = "trilium-sync2/segment";
const CHANGE_KEY_LABEL = "trilium-sync2/change-key";

const segmentContext = positional<{ label: string, registerKey: Uint8Array, deviceId: string, clientChangeId: string }>({
    label: text, registerKey: bytes(), deviceId: text, clientChangeId: text
});
const scopeContext = positional<{ label: string, scope: string, generation: number, deviceId: string, clientChangeId: string }>({
    label: text, scope: text, generation: integer, deviceId: text, clientChangeId: text
});
const changeKeyHash = positional<{ label: string, key: Uint8Array }>({ label: text, key: bytes() });

/** A text that is compressed, with the number of its bytes before that. */
interface DeflatedText {
    size: number;
    data: Uint8Array;
}

const deflatedText = positional<DeflatedText>({ size: integer, data: bytes() });
const sealedValue = struct<Omit<WriteDetails, "name" | "migratedFrom"> & { name: string, value: string | DeflatedText, migratedFrom: LogPosition[] }>({
    name: { id: 1, codec: text },
    value: { id: 2, codec: either(text, deflatedText, (value) => typeof value === "string") },
    time: { id: 3, codec: integer },
    minReaderVersion: { id: 4, codec: text },
    migratedFrom: { id: 5, codec: array(logPosition), empty: () => [] }
});

/** Encrypts the values of a change for its scopes, and signs it. Each call gives another result. */
export async function sealChange({ metadata, values, details }: Omit<OutgoingChange, "sealed">, options: SealOptions): Promise<Change> {
    const { crypto, hasher, compressor } = options;
    const groups = new Map<string, { key: Uint8Array, index: number, scopeKeys: ScopePublicKey[] }>();
    const segments: Segment[] = [];
    for (const [ registerKey, value ] of values) {
        const described = details.get(registerKey);
        if (!described) {
            throw new Error(`The write of the register ${registerKey} has no name`);
        }

        const groupId = getKeyGroup(registerKey, described.name);
        const group = groups.get(groupId)
            ?? { key: crypto.getRandomBytes(KEY_BYTES), index: groups.size, scopeKeys: options.getScopeKeys(described.name) };
        groups.set(groupId, group);

        const nonce = crypto.getRandomBytes(NONCE_BYTES);
        const ciphertext = await crypto.encrypt(group.key, nonce, encodeValue(value, described, compressor), getSegmentContext(registerKey, metadata));
        segments.push({ registerKey, changeKey: group.index, chunks: findChunks(value, described), nonce, ciphertext });
    }

    const complete: ChangeMetadata = {
        ...metadata,
        segmentHashes: new Map(segments.map((segment) => [ segment.registerKey, hashSegment(hasher, segment) ])),
        erases: [],
        scopes: [ ...new Set([ ...groups.values() ].flatMap(({ scopeKeys }) => scopeKeys.map(({ scope }) => scope))) ].sort(),
        changeKeyHashes: [ ...groups.values() ].map(({ key }) => hashChangeKey(hasher, key)),
        checks: options.checks,
        recovers: new Map(),
        dataVersion: options.dataVersion
    };
    const signedPart = encodeSignedPart(complete);
    return {
        signedPart,
        metadata: complete,
        signature: await crypto.sign(options.signingKey, concatBytes(SIGNATURE_PREFIX, signedPart)),
        segments,
        changeKeys: await encryptChangeKeys([ ...groups.values() ], metadata, options),
        addedKeys: []
    };
}

/**
 * Checks the signature of a change, and that its segments are those that were signed. Returns what is
 * wrong, or `null`. A segment can be missing, as compaction drops those that were replaced.
 */
export async function findForgery({ crypto, hasher }: Algorithms, publicKey: Uint8Array, change: Change): Promise<string | null> {
    if (!await crypto.verify(publicKey, change.signature, concatBytes(SIGNATURE_PREFIX, change.signedPart))) {
        return "The signature is wrong";
    }

    const found = new Set<RegisterKey>();
    for (const segment of change.segments) {
        const hash = change.metadata.segmentHashes.get(segment.registerKey);
        if (!hash || compareBytes(hash, hashSegment(hasher, segment)) !== 0 || found.has(segment.registerKey)) {
            return `The segment of ${segment.registerKey} isn't the one that was signed`;
        }
        found.add(segment.registerKey);
    }

    return null;
}

/** Checks what a relay requires of a new change in addition: that every segment and every key is there. */
export function findMissingPart({ metadata, segments, changeKeys }: Change): string | null {
    if (segments.length !== metadata.segmentHashes.size) {
        return "A segment is missing";
    }

    const hasKeys = changeKeys.length === metadata.changeKeyHashes.length && segments.every(({ changeKey }) => changeKey < changeKeys.length);
    return hasKeys ? null : "A change key is missing";
}

/**
 * Verifies a change of another device and decrypts what the device can read. Throws
 * `InvalidChangeError` if it isn't what its author signed.
 */
export async function openChange(seq: SequenceNumber, change: Change, options: OpenOptions): Promise<OpenedChange> {
    const { metadata, segments } = change;
    const publicKey = options.getSigningKey(metadata.deviceId);
    const forgery = publicKey ? await findForgery(options, publicKey, change) : "Its author isn't in the list of devices";
    if (forgery) {
        throw new InvalidChangeError(`The change ${metadata.clientChangeId} of ${metadata.deviceId} is invalid: ${forgery}`);
    }

    const values = new Map<RegisterKey, string>();
    const details = new Map<RegisterKey, WriteDetails>();
    const faults: ValueFault[] = [];
    const findChangeKey = createKeyFinder(change, options);
    for (const segment of segments) {
        const { registerKey } = segment;
        const key = await findChangeKey(segment.changeKey);
        const plaintext = key && await options.crypto.decrypt(key, segment.nonce, segment.ciphertext, getSegmentContext(registerKey, metadata));
        const content = plaintext && decodeValue(plaintext, options.compressor);
        if (!content) {
            faults.push({ registerKey, reason: key ? "value" : "key" });
        } else if (computeRegisterKey(options.hasher, options.nameKey, content.details.name) !== registerKey) {
            faults.push({ registerKey, reason: "name" });
        } else if (!namesItsChunks(segment, content)) {
            faults.push({ registerKey, reason: "chunks" });
        } else {
            values.set(registerKey, content.value);
            details.set(registerKey, content.details);
        }
    }

    return { change: { seq, metadata, values, details }, faults };
}

/**
 * The registers of a note, its attributes and its attachments share a change key, as they are always in
 * the same scopes. A branch has its own, as it is in the scopes of its parent.
 */
function getKeyGroup(key: RegisterKey, { entity }: RegisterName) {
    const handle = getEntityHandle(key);
    return entity?.type === BRANCH ? handle : getHomeHandle(handle);
}

async function encryptChangeKeys(groups: { key: Uint8Array, index: number, scopeKeys: ScopePublicKey[] }[],
    metadata: OutgoingChange["metadata"], algorithms: Algorithms) {
    const senders = new Map<string, ReturnType<typeof createHpkeSender>>();
    const changeKeys: Map<string, EncryptedKey>[] = [];
    for (const { key, index, scopeKeys } of groups) {
        const encrypted = new Map<string, EncryptedKey>();
        for (const { scope, generation, publicKey } of scopeKeys) {
            // The change keys for one scope share an exchange, which costs more than the encryption.
            const pending = senders.get(scope) ?? createHpkeSender(algorithms, publicKey, getScopeContext(scope, generation, metadata));
            senders.set(scope, pending);
            const sender = await pending;
            encrypted.set(scope, { generation, ephemeralKey: sender.ephemeralKey, key: await sender.seal(index, key) });
        }
        changeKeys.push(encrypted);
    }

    return changeKeys;
}

/** Returns a function that opens a change key by its index, with any scope key that the device holds. */
function createKeyFinder({ metadata, changeKeys }: Change, { getScopeKey, ...algorithms }: OpenOptions) {
    const recipients = new Map<string, Promise<HpkeRecipient | null>>();
    const openKey = async (index: number, scope: string, { generation, ephemeralKey, key }: EncryptedKey) => {
        const pair = getScopeKey(scope, generation);
        if (!pair) {
            return null;
        }

        const id = `${generation}/${toHex(ephemeralKey)}/${scope}`;
        const pending = recipients.get(id) ?? createHpkeRecipient(algorithms, pair, ephemeralKey, getScopeContext(scope, generation, metadata));
        recipients.set(id, pending);
        return await (await pending)?.open(index, key) ?? null;
    };
    const find = async (index: number) => {
        const expected = metadata.changeKeyHashes[index];
        for (const [ scope, encrypted ] of changeKeys[index] ?? []) {
            const key = await openKey(index, scope, encrypted);
            if (key && expected && compareBytes(hashChangeKey(algorithms.hasher, key), expected) === 0) {
                return key;
            }
        }

        return null;
    };

    const found = new Map<number, Promise<Uint8Array | null>>();
    return (index: number) => {
        const pending = found.get(index) ?? find(index);
        found.set(index, pending);
        return pending;
    };
}

/** Returns what the relay has to know of a content. It learns nothing else of the value. */
function findChunks(value: string, { name }: WriteDetails) {
    if (!isContentRegister(name)) {
        return [];
    }

    const content = parseContent(value);
    if (!content) {
        throw new Error(`The value of ${formatRegisterName(name)} isn't a content`);
    }

    return getChunkIds(content);
}

/** A content that this version can't read can come from a newer one, so it isn't a fault. */
function namesItsChunks({ chunks }: Segment, { value, details: { name } }: { value: string, details: WriteDetails }) {
    const content = isContentRegister(name) ? parseContent(value) : null;
    return !content || getChunkIds(content).join() === chunks.join();
}

/** Compresses the value if the result is smaller with its padding. */
function encodeValue(value: string, { name, migratedFrom, ...details }: WriteDetails, compressor: Compressor) {
    const fields = { ...details, name: formatRegisterName(name), migratedFrom: migratedFrom ? [ migratedFrom ] : [] };
    const plain = pad(encode(sealedValue, { ...fields, value }));
    const bytes = encodeUtf8(value);
    if (plain.length === getPaddedValueSize(0) || bytes.length > MAX_DEFLATED_SIZE) {
        return plain;
    }

    const deflated = pad(encode(sealedValue, { ...fields, value: { size: bytes.length, data: compressor.deflate(bytes) } }));
    return deflated.length < plain.length ? deflated : plain;
}

function pad(encoded: Uint8Array) {
    const padded = new Uint8Array(getPaddedValueSize(encoded.length));
    padded.set(encoded);
    return padded;
}

function inflateValue({ size, data }: DeflatedText, compressor: Compressor) {
    const bytes = size <= MAX_DEFLATED_SIZE ? compressor.inflate(data, size) : null;
    return bytes && decodeUtf8(bytes);
}

/** Returns `null` if the content isn't valid. */
function decodeValue(padded: Uint8Array, compressor: Compressor) {
    try {
        const reader = new CborReader(padded);
        const { name: nameText, value: sealed, migratedFrom: [ migratedFrom ], ...details } = sealedValue.read(reader);
        const name = parseRegisterName(nameText);
        const value = typeof sealed === "string" ? sealed : inflateValue(sealed, compressor);
        const isPadding = padded.subarray(reader.getPosition()).every((byte) => byte === 0);
        return name && isPadding && value !== null ? { value, details: { ...details, name, ...(migratedFrom && { migratedFrom }) } } : null;
    } catch (error) {
        if (error instanceof WireFormatError) {
            return null;
        }
        throw error;
    }
}

function getSegmentContext(registerKey: RegisterKey, { deviceId, clientChangeId }: OutgoingChange["metadata"]) {
    return encode(segmentContext, { label: SEGMENT_LABEL, registerKey: fromHex(registerKey), deviceId, clientChangeId });
}

function getScopeContext(scope: string, generation: number, { deviceId, clientChangeId }: OutgoingChange["metadata"]) {
    return encode(scopeContext, { label: CHANGE_KEY_LABEL, scope, generation, deviceId, clientChangeId });
}

function hashChangeKey(hasher: Hasher, key: Uint8Array) {
    return hasher.sha256(encode(changeKeyHash, { label: CHANGE_KEY_LABEL, key }));
}
