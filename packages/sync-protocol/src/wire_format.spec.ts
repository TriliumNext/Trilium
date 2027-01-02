import { describe, expect, it } from "vitest";

import { fromHex, toHex } from "./bytes.js";
import { WireFormatError } from "./cbor.js";
import type { Change, ChangeMetadata, Segment } from "./change.js";
import type { DeviceEntry, DeviceRecord } from "./device_list.js";
import { type EntityHandle, getEntityHandle } from "./register_key.js";
import { createTestKey, testHasher } from "./test_encryption.js";
import { decodeMessage, encodeDeviceRecord, encodeMessage, encodeSignedPart, hashSegment, type Message, NewerFormatError } from "./wire_format.js";

const title = createTestKey("title");
const content = createTestKey("content");
const existence = createTestKey("existence");
const filled = (length: number, value: number) => new Uint8Array(length).fill(value);

const titleSegment: Segment = { registerKey: title, changeKey: 0, chunks: [], nonce: filled(12, 1), ciphertext: filled(20, 2) };
const contentSegment: Segment = { registerKey: content, changeKey: 0, chunks: [ "k1", "k2" ], nonce: filled(12, 3), ciphertext: filled(300, 4) };

const metadata: ChangeMetadata = {
    deviceId: "D", clientChangeId: "c1", counter: 57, log: "L1", seen: 341,
    base: new Map<typeof title, number | string>([ [ existence, 7 ], [ content, "c0" ], [ title, 118 ] ]),
    writes: [ content, title ],
    segmentHashes: new Map([ titleSegment, contentSegment ].map((segment) => [ segment.registerKey, hashSegment(testHasher, segment) ])),
    erases: [], scopes: [ "root" ], changeKeyHashes: [ filled(32, 5) ],
    checks: new Map([ [ "root", { log: filled(32, 6), state: filled(32, 7) } ] ]),
    recovers: new Map([ [ title, { log: "L0", seq: 99 } ] ]),
    dataVersion: 251
};

const erasure: ChangeMetadata = {
    ...metadata, writes: [ existence ], base: new Map([ [ existence, 7 ] ]), segmentHashes: new Map(),
    erases: [ getEntityHandle(existence) ], changeKeyHashes: [], recovers: new Map()
};

const createChange = (value: ChangeMetadata, rest: Partial<Change> = {}): Change => ({
    signedPart: encodeSignedPart(value), metadata: value, signature: filled(64, 8), segments: [], changeKeys: [], addedKeys: [], ...rest
});

const edit = createChange(metadata, {
    segments: [ titleSegment, contentSegment ],
    changeKeys: [ new Map([ [ "root", { generation: 1, ephemeralKey: filled(32, 11), key: filled(48, 9) } ] ]) ],
    addedKeys: [ { deviceId: "P", clientChangeId: "p1", changeKey: 2, keys: new Map([ [ "s2", { generation: 3, ephemeralKey: filled(32, 12), key: filled(48, 10) } ] ]) } ]
});

const createEntry = (record: DeviceRecord): DeviceEntry => ({ signedPart: encodeDeviceRecord(record), record, signature: filled(64, 13) });
const added = createEntry({ type: "added", deviceId: "D", author: "A", time: 5, signingKey: filled(32, 14), encryptionKey: filled(32, 15) });
const revoked = createEntry({ type: "revoked", deviceId: "D", author: "A", time: 6 });

const messages: Message[] = [
    { type: "push", changes: [ edit, createChange(erasure) ] },
    { type: "read", cursor: { log: "L1", seq: 341 } },
    { type: "answer", clientChangeId: "c1", counter: 57, answer: { type: "accepted", seq: 342 } },
    { type: "answer", clientChangeId: "c1", counter: 57, answer: { type: "conflict", conflicts: [ { registerKey: title, head: 300, lastRead: 0 } ], checkedUpTo: 400 } },
    { type: "answer", clientChangeId: "c1", counter: 57, answer: { type: "refused", reason: "counter" } },
    { type: "stream", part: { from: 341, to: 343, end: 360, entries: [ { seq: 342, clientChangeId: "c1" }, { seq: 343, change: edit } ] } },
    { type: "stream", part: { from: 341, to: 350, end: 350, entries: [] } },
    { type: "challenge", challenge: filled(32, 16) },
    { type: "signIn", deviceId: "D", signature: filled(64, 17), entries: [ added ] },
    { type: "signIn", deviceId: "D", signature: filled(64, 17), entries: [] },
    { type: "devices", entries: [ added, revoked ] },
    { type: "invite", id: filled(32, 18) },
    { type: "join", id: filled(32, 18), data: filled(3, 19) },
    { type: "pairing", id: filled(32, 18), data: filled(3, 19) },
    { type: "pairingEnded", id: filled(32, 18) },
    { type: "answer", clientChangeId: "c1", counter: 57, answer: { type: "missingChunks", chunks: [ "k1", "k2" ] } },
    { type: "readSnapshots" },
    { type: "snapshots", snapshots: [] },
    { type: "snapshots", snapshots: [ { signedPart: filled(3, 20), signature: filled(64, 21) } ] },
    { type: "publishSnapshot", snapshot: { signedPart: filled(3, 20), signature: filled(64, 21) } }
];

/** Replaces the signed part of a change with other bytes. */
const withSignedPart = (hex: string) => encodeMessage({ type: "push", changes: [ { ...edit, signedPart: fromHex(hex) } ] });

describe("messages", () => {
    it("arrive as they were sent", () => {
        for (const message of messages) {
            expect(decodeMessage(encodeMessage(message))).toEqual(message);
        }
    });

    // Devices and relays with different versions must understand each other, so these bytes must never change.
    it("never change", () => {
        expect(messages.slice(1, 5).map((message) => toHex(encodeMessage(message)))).toEqual([
            "8202a10182624c31190155",
            "8203a30162633102" + "8201a101190156" + "031839",
            "8203a30162633102" + `8202a20181a3015828${title}0219012c030002190190` + "031839",
            "8203a30162633102" + "8203a10102" + "031839"
        ]);
        expect(toHex(encodeMessage(messages[6]))).toBe("8204a101a3011901550219015e0419015e");
        expect(toHex(encodeMessage(messages[7]))).toBe(`8205a1015820${"10".repeat(32)}`);
        expect(toHex(encodeMessage(messages[9]))).toBe(`8206a2016144025840${"11".repeat(64)}`);
        expect(toHex(added.signedPart)).toBe(`a20001018201a50161440261410305045820${"0e".repeat(32)}055820${"0f".repeat(32)}`);
        expect(toHex(revoked.signedPart)).toBe("a20001018202a3016144026141" + "0306");
        expect(toHex(encodeMessage({ type: "devices", entries: [ revoked ] }))).toBe(`8207a10181a2014f${toHex(revoked.signedPart)}025840${"0d".repeat(64)}`);
        const snapshot = `a20143141414025840${"15".repeat(64)}`;
        const id = `015820${"12".repeat(32)}`;
        expect(messages.slice(11).map((message) => toHex(encodeMessage(message)))).toEqual([
            `8208a1${id}`, `8209a2${id}0243131313`, `820aa2${id}0243131313`, `820ba1${id}`,
            "8203a30162633102" + "8204a10182626b31626b32" + "031839",
            "820ca0", "820da0", `820da10181${snapshot}`, `820ea101${snapshot}`
        ]);
        expect(toHex(hashSegment(testHasher, titleSegment))).toBe("d3ff4c832a88ff8a90a887c9dd0c7e8b57a467c23476083ee28ad583232fb42a");
        expect(toHex(encodeSignedPart(metadata))).toBe([
            "ad", "0001", "016144", "02626331", "031839", "04624c31", "05190155",
            `06a25828${content}82626330`, `5820${toHex(hashSegment(testHasher, contentSegment))}`,
            `5828${title}8218765820${toHex(hashSegment(testHasher, titleSegment))}`,
            `07a15828${existence}07`, "098164726f6f74", `0a815820${"05".repeat(32)}`,
            `0ba164726f6f74825820${"06".repeat(32)}5820${"07".repeat(32)}`,
            `0ca15828${title}82624c301863`, "0d18fb"
        ].join(""));
        expect(toHex(encodeSignedPart(erasure))).toContain(`06a15828${existence}8207400881` + `5820${getEntityHandle(existence)}`);
    });

    it("aren't written with a signature or a key of another length", () => {
        const push = (part: Partial<Change>) => () => encodeMessage({ type: "push", changes: [ { ...edit, ...part } ] });
        expect(push({ signature: filled(63, 8) })).toThrow("Expected 64 bytes");
        expect(push({ segments: [ { ...titleSegment, registerKey: title.slice(2) as typeof title } ] })).toThrow("Expected 40 bytes");
    });

    it("are refused if any part is missing", () => {
        for (const message of messages) {
            const data = encodeMessage(message);
            for (let length = 0; length < data.length; length++) {
                expect(() => decodeMessage(data.subarray(0, length))).toThrow(WireFormatError);
            }
        }
    });

    it("never fail in another way if a bit changes, and never have two meanings", { timeout: 30_000 }, () => {
        for (const message of messages) {
            const data = encodeMessage(message);
            for (let bit = 0; bit < data.length * 8; bit++) {
                const damaged = data.slice();
                damaged[bit >> 3] ^= 1 << (bit & 7);
                try {
                    const encoded = encodeMessage(decodeMessage(damaged));
                    expect(toHex(encodeMessage(decodeMessage(encoded)))).toBe(toHex(encoded));
                } catch (error) {
                    if (!(error instanceof WireFormatError || error instanceof NewerFormatError)) {
                        throw error;
                    }
                }
            }
        }
    });
});

it("refuses an entry of the list of devices with a newer format", () => {
    const entry = { ...revoked, signedPart: fromHex("a2000201f5") };
    expect(() => decodeMessage(encodeMessage({ type: "devices", entries: [ entry ] }))).toThrow(NewerFormatError);
});

describe("the signed part", () => {
    it("doesn't depend on the order in memory", () => {
        const reordered = {
            ...metadata, writes: metadata.writes.toReversed(),
            base: new Map([ ...metadata.base ].toReversed()),
            segmentHashes: new Map([ ...metadata.segmentHashes ].toReversed())
        };
        expect(encodeSignedPart(reordered)).toEqual(encodeSignedPart(metadata));
    });

    it("is forwarded as it is, with the fields of a newer version", () => {
        // One more field, with the number 14.
        const signedPart = `ae${toHex(edit.signedPart).slice(2)}0e6161`;
        const received = decodeMessage(withSignedPart(signedPart));
        expect(received).toMatchObject({ changes: [ { metadata } ] });
        expect(toHex(encodeMessage(received))).toContain(signedPart);
    });

    it("is refused before anything else is read, if it has a newer format", () => {
        expect(() => decodeMessage(withSignedPart("a2000201f5"))).toThrow(NewerFormatError);
    });

    it("isn't written or read if its parts contradict each other", () => {
        const invalid: Partial<ChangeMetadata>[] = [
            { base: new Map([ [ title, 118 ] ]) },
            { segmentHashes: new Map([ [ title, filled(32, 1) ] ]) },
            { segmentHashes: new Map([ [ title, filled(32, 1) ], [ content, filled(31, 1) ] ]) },
            { erases: [ getEntityHandle(title) ] },
            { erases: [ "00" as EntityHandle ], segmentHashes: new Map() }
        ];
        for (const part of invalid) {
            expect(() => encodeSignedPart({ ...metadata, ...part })).toThrow(WireFormatError);
        }

        // The title is read and written.
        const both = toHex(edit.signedPart).replace(`07a15828${existence}07`, `07a15828${title}07`);
        expect(() => decodeMessage(withSignedPart(both))).toThrow("both written and read");
    });
});

it("gives a segment another hash if any part of it changes", () => {
    const variants: Partial<Segment>[] = [
        {}, { registerKey: content }, { changeKey: 1 }, { chunks: [ "k1" ] }, { chunks: [ "k", "1" ] }, { nonce: filled(12, 2) }, { ciphertext: filled(20, 3) }
    ];
    expect(new Set(variants.map((part) => toHex(hashSegment(testHasher, { ...titleSegment, ...part }))))).toHaveLength(variants.length);
});
