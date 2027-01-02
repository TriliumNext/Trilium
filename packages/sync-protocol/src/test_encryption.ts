import type { Change } from "./change.js";
import type { StreamPart } from "./relay.js";
import type { IncomingChange, OutgoingChange } from "./replica.js";

/** Takes the place of the encryption, which doesn't exist yet. */
export function seal({ metadata, values }: OutgoingChange): Change {
    return {
        metadata: { ...metadata, erases: [], scopes: [ "root" ], changeKeyHashes: [], checks: new Map(), recovers: new Map(), dataVersion: 1 },
        segments: [ ...values ].map(([ registerKey, value ]) => ({
            registerKey, changeKey: 0, chunks: [], nonce: new Uint8Array(), ciphertext: new TextEncoder().encode(value)
        })),
        changeKeys: [], addedKeys: [], signature: new Uint8Array()
    };
}

export function open(part: StreamPart): StreamPart<IncomingChange> {
    return {
        ...part,
        entries: part.entries.map((entry) => "change" in entry
            ? {
                seq: entry.seq,
                metadata: entry.change.metadata,
                values: new Map(entry.change.segments.map(({ registerKey, ciphertext }) => [ registerKey, new TextDecoder().decode(ciphertext) ]))
            }
            : entry)
    };
}
