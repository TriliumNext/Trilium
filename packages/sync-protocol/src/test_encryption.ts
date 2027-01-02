import { createHash, createHmac } from "node:crypto";

import type { Change } from "./change.js";
import type { Hasher, RegisterKey } from "./register_key.js";
import type { StreamPart } from "./relay.js";
import type { IncomingChange, OutgoingChange } from "./replica.js";
import { encodeSignedPart, hashSegment } from "./wire_format.js";

export const testHasher: Hasher = {
    hmacSha256: (key, message) => new Uint8Array(createHmac("sha256", key).update(message, "utf8").digest()),
    sha256: (message) => new Uint8Array(createHash("sha256").update(message).digest())
};

/** A register key with the right form, which shows its short name to whoever reads a failure. */
export function createTestKey(name: string) {
    return Buffer.from(name).toString("hex").padEnd(80, "0") as RegisterKey;
}

/** Takes the place of the encryption and the signature, which don't exist yet. */
export function seal({ metadata, values }: OutgoingChange): Change {
    const segments = [ ...values ].map(([ registerKey, value ]) => ({
        registerKey, changeKey: 0, chunks: [], nonce: new Uint8Array(), ciphertext: new TextEncoder().encode(value)
    }));
    const complete = {
        ...metadata, erases: [], scopes: [ "root" ], changeKeyHashes: [], checks: new Map(), recovers: new Map(), dataVersion: 1,
        segmentHashes: new Map(segments.map((segment) => [ segment.registerKey, hashSegment(testHasher, segment) ]))
    };
    return {
        signedPart: encodeSignedPart(complete), metadata: complete, signature: new Uint8Array(64),
        segments, changeKeys: [], addedKeys: []
    };
}

export function openChange(seq: number, { metadata, segments }: Change): IncomingChange {
    return {
        seq,
        metadata,
        values: new Map(segments.map(({ registerKey, ciphertext }) => [ registerKey, new TextDecoder().decode(ciphertext) ]))
    };
}

export function open(part: StreamPart): StreamPart<IncomingChange> {
    return { ...part, entries: part.entries.map((entry) => "change" in entry ? openChange(entry.seq, entry.change) : entry) };
}
