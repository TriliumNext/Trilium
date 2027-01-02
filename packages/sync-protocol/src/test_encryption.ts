import { createCipheriv, createHash, createHmac, webcrypto } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";

import type { Change } from "./change.js";
import type { WriteDetails } from "./change_crypto.js";
import type { Compressor } from "./content.js";
import { DeviceList, MemoryDeviceStore, signDeviceRecord } from "./device_list.js";
import type { Hasher, RegisterKey } from "./register_key.js";
import type { StreamPart } from "./relay.js";
import type { IncomingChange, OutgoingChange } from "./replica.js";
import { createWriteHasher } from "./state_hash.js";
import { createWebCrypto, type WebCrypto } from "./web_crypto.js";
import { encodeSignedPart, hashSegment } from "./wire_format.js";

export const testCrypto = createWebCrypto(webcrypto as unknown as WebCrypto);
/** The owner key of the document in every test. */
export const ownerKeys = await testCrypto.generateSigningKeys();

export const testHasher: Hasher = {
    hmacSha256: (key, message) => new Uint8Array(createHmac("sha256", key).update(message).digest()),
    sha256: (message) => new Uint8Array(createHash("sha256").update(message).digest())
};

export const testNameKey = new Uint8Array(32).fill(7);
export const hashTestWrite = createWriteHasher(testHasher, testNameKey);

export const testCompressor: Compressor = {
    deflate: (data) => new Uint8Array(deflateRawSync(data)),
    inflate(data, size) {
        try {
            const result = new Uint8Array(inflateRawSync(data, { maxOutputLength: Math.max(1, size) }));
            return result.length === size ? result : null;
        } catch {
            return null;
        }
    }
};

/** Bytes that can't be compressed. A longer result starts with the shorter one of the same `seed`. */
export function createNoise(length: number, seed = 1) {
    return new Uint8Array(createCipheriv("aes-256-ctr", Buffer.alloc(32, seed), Buffer.alloc(16)).update(new Uint8Array(length)));
}

/** A register key with the right form, which shows its short name to whoever reads a failure. */
export function createTestKey(name: string) {
    return Buffer.from(name).toString("hex").padEnd(80, "0") as RegisterKey;
}

/** What a test device encrypts with a value if the test doesn't look at it. */
export function describeTestWrite(key: RegisterKey): WriteDetails {
    return { name: { entity: { home: "n", type: "note", id: "n" }, field: Buffer.from(key, "hex").toString().replace(/[^a-z]/g, "") || "title" }, time: 1_800_000_000_000, minReaderVersion: "0.112.0" };
}

/** Creates the keys of a device and its entry for the list. */
export async function createTestDevice(id: string) {
    const signingKeys = await testCrypto.generateSigningKeys();
    const { publicKey: encryptionKey } = await testCrypto.generateEncryptionKeys();
    const entry = await signDeviceRecord(testCrypto, ownerKeys.privateKey, {
        type: "added", deviceId: id, author: "first", time: 1_800_000_000_000, signingKey: signingKeys.publicKey, encryptionKey
    });
    return { id, signingKeys, entry };
}

export type TestDevice = Awaited<ReturnType<typeof createTestDevice>>;

export function signTestRevocation(deviceId: string, author = "first") {
    return signDeviceRecord(testCrypto, ownerKeys.privateKey, { type: "revoked", deviceId, author, time: 1_800_000_000_001 });
}

export function createDeviceList() {
    return new DeviceList(new MemoryDeviceStore(), testCrypto, ownerKeys.publicKey);
}

/**
 * Takes the place of `sealChange()` where a test needs many changes, or changes at once. Nothing is
 * encrypted, and the signature is always the same.
 *
 * @param findChunks returns the chunks that a value names.
 */
export function seal({ metadata, values, details }: Pick<OutgoingChange, "metadata" | "values"> & Partial<Pick<OutgoingChange, "details">>, findChunks: (value: string) => string[] = () => []): Change {
    const segments = [ ...values ].map(([ registerKey, value ]) => ({
        registerKey, changeKey: 0, chunks: findChunks(value), nonce: new Uint8Array(12), ciphertext: new TextEncoder().encode(JSON.stringify([ value, details?.get(registerKey) ?? describeTestWrite(registerKey) ]))
    }));
    const complete = {
        ...metadata, erases: [], scopes: [ "root" ], changeKeyHashes: [ new Uint8Array(32) ], checks: new Map(), recovers: new Map(), dataVersion: 1,
        segmentHashes: new Map(segments.map((segment) => [ segment.registerKey, hashSegment(testHasher, segment) ]))
    };
    return {
        signedPart: encodeSignedPart(complete), metadata: complete, signature: new Uint8Array(64),
        segments, changeKeys: [ new Map() ], addedKeys: []
    };
}

export function openChange(seq: number, { metadata, segments }: Change): IncomingChange {
    const opened = segments.map(({ registerKey, ciphertext }) => [ registerKey, JSON.parse(new TextDecoder().decode(ciphertext)) as [ string, WriteDetails ] ] as const);
    return {
        seq,
        metadata,
        values: new Map(opened.map(([ registerKey, [ value ] ]) => [ registerKey, value ])),
        details: new Map(opened.map(([ registerKey, [ , details ] ]) => [ registerKey, details ]))
    };
}

export function open(part: StreamPart): StreamPart<IncomingChange> {
    return { ...part, entries: part.entries.map((entry) => "change" in entry ? openChange(entry.seq, entry.change) : entry) };
}
