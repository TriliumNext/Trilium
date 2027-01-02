import { deflateRawSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { concatBytes, toHex } from "./bytes.js";
import {
    CHUNK_BYTES, type Content, createContent, decryptChunk, encryptChunk, formatContent, getChunkIds, isContentRegister, MAX_ENCRYPTED_CHUNK_BYTES,
    MAX_INLINE_BYTES, MAX_INLINE_SIZE, parseContent, renewContent
} from "./content.js";
import { getPaddedBlobSize } from "./padding.js";
import { createNoise, testCompressor, testCrypto, testHasher } from "./test_encryption.js";

const options = { crypto: testCrypto, hasher: testHasher, compressor: testCompressor };
/** Takes the place of another implementation, whose results differ. */
const otherCompressor = { ...testCompressor, deflate: (data: Uint8Array) => new Uint8Array(deflateRawSync(data, { level: 1 })) };
const filled = (length: number, value: number) => new Uint8Array(length).fill(value);

const partOf = (blob: Uint8Array, index: number) => blob.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES);

/** Two full chunks with different bytes, and a part of a third one. */
const large = createNoise(2 * CHUNK_BYTES + 1000);

describe("a content", () => {
    it("holds a small blob itself", () => {
        for (const blob of [ new Uint8Array(), new TextEncoder().encode("\uFEFF<p>\"Căpșuni\" 🍓\u0000</p>"), filled(MAX_INLINE_BYTES, 200) ]) {
            const content = createContent("b", blob, options);
            expect(content).toEqual({ blobId: "b", size: blob.length, data: blob, chunks: [] });
            expect(parseContent(formatContent(content))).toEqual(content);
        }
        expect(createContent("b", createNoise(MAX_INLINE_BYTES + 1), options)).toMatchObject({ data: null, chunks: { length: 1 } });
    });

    it("has one chunk up to 4 MB, and hides the exact size of the blob", async () => {
        for (const [ size, padded ] of [ [ 4097, 4352 ], [ 4352, 4352 ], [ 5000, 5120 ] ]) {
            const blob = createNoise(size);
            const content = createContent("b", blob, options);
            expect(content).toMatchObject({ blobId: "b", size, chunks: [ { chunkId: expect.stringMatching(/^[0-9a-f]{32}$/) } ] });
            const data = await encryptChunk(options, content, 0, blob);
            expect(data).toHaveLength(padded + 29);
            expect(await decryptChunk(options, content, 0, data)).toEqual(blob);
        }
        expect(createContent("b", createNoise(CHUNK_BYTES), options).chunks).toHaveLength(1);
    });

    it("holds a larger blob itself if it compresses well", () => {
        const text = (length: number) => new TextEncoder().encode("Milk, eggs. ".repeat(length / 12 + 1)).subarray(0, length);
        for (const [ size, isInline ] of [ [ MAX_INLINE_BYTES + 1, true ], [ MAX_INLINE_SIZE, true ], [ MAX_INLINE_SIZE + 1, false ] ] as const) {
            const content = createContent("b", text(size), options);
            expect(content).toMatchObject({ size, chunks: { length: isInline ? 0 : 1 } });
            expect(parseContent(formatContent(content))).toEqual(content);
        }
        const withSize = (length: number) => createContent("b", createNoise(5000), { ...options, compressor: { ...testCompressor, deflate: () => new Uint8Array(length) } });
        expect([ withSize(MAX_INLINE_BYTES).data, withSize(MAX_INLINE_BYTES + 1).data ]).toEqual([ createNoise(5000), null ]);
    });

    it("compresses a chunk if that is worthwhile, and the implementations can differ", async () => {
        // A third of the blob can't be compressed.
        const blob = concatBytes(new TextEncoder().encode("Milk, eggs and milk. ".repeat(10_000)), createNoise(100_000));
        const content = createContent("b", blob, options);
        const [ first, second ] = await Promise.all([ options, { ...options, compressor: otherCompressor } ].map((device) => encryptChunk(device, content, 0, blob)));
        expect(first.length).toBeLessThan(blob.length / 2);
        // Each size has the steps of the padding.
        expect((first.length - 29) % 2048).toBe(0);
        // The results differ, so the nonce must too.
        expect(first.subarray(12)).not.toEqual(second.subarray(12));
        expect(first.subarray(0, 12)).not.toEqual(second.subarray(0, 12));
        for (const data of [ first, second ]) {
            expect(await decryptChunk(options, content, 0, data)).toEqual(blob);
        }

        const sizes = await Promise.all([ 0.89, 0.91 ].map(async (ratio) =>
            (await encryptChunk({ ...options, compressor: { ...testCompressor, deflate: (data) => new Uint8Array(data.length * ratio) } }, content, 0, blob)).length));
        expect(sizes[0]).toBeLessThan(blob.length);
        expect(sizes[1]).toBeGreaterThan(blob.length);

        // Only the start of a chunk that can't be compressed is tried, and a short chunk is compressed once.
        const calls: number[] = [];
        const recording = { ...options, compressor: { ...testCompressor, deflate: (data: Uint8Array) => {
            calls.push(data.length);
            return testCompressor.deflate(data);
        } } };
        const short = concatBytes(new Uint8Array(40_000), createNoise(20_000));
        for (const data of [ createNoise(200_000), short, blob, concatBytes(new Uint8Array(65_536), createNoise(1_000_000)) ]) {
            const length = (await encryptChunk(recording, createContent("b", data, options), 0, data)).length;
            expect(length < data.length, `${data.length} bytes`).toBe(data === short || data === blob);
        }
        expect(calls).toEqual([ 65_536, getPaddedBlobSize(short.length), 65_536, getPaddedBlobSize(blob.length), 65_536, getPaddedBlobSize(1_065_536) ]);
    });

    it("isn't compressed if it has several chunks, as their sizes could reveal a known file", async () => {
        const blob = filled(CHUNK_BYTES + 1, 1);
        const content = createContent("b", blob, options);
        expect((await encryptChunk(options, content, 0, partOf(blob, 0))).length).toBe(MAX_ENCRYPTED_CHUNK_BYTES);
    });

    it("is split into several chunks if it is larger", async () => {
        const content = createContent("b", large, options);
        expect(getChunkIds(content)).toHaveLength(3);
        const parts: Uint8Array[] = [];
        for (const index of [ 0, 1, 2 ]) {
            const data = await encryptChunk(options, content, index, partOf(large, index));
            expect(data.length).toBeLessThanOrEqual(MAX_ENCRYPTED_CHUNK_BYTES);
            parts.push(await decryptChunk(options, content, index, data) ?? new Uint8Array());
        }
        expect(parts.map(({ length }) => length)).toEqual([ CHUNK_BYTES, CHUNK_BYTES, 1000 ]);
        expect(Buffer.concat(parts).equals(large)).toBe(true);
    });

    it("uses the chunks of the last version again where nothing changed", () => {
        const first = createContent("b1", large, options);
        const longer = new Uint8Array(large.length + 10);
        longer.set(large);
        longer.fill(3, large.length);
        const second = createContent("b2", longer, options, first);
        expect(second.chunks.slice(0, 2)).toEqual(first.chunks.slice(0, 2));
        expect(second.chunks[2].chunkId).not.toBe(first.chunks[2].chunkId);

        // The two halves are the same now, and the relay needs the ID of their chunk once.
        const repeated = createContent("b3", concatBytes(partOf(large, 0), partOf(large, 0)), options, first);
        expect(repeated.chunks).toEqual([ first.chunks[0], first.chunks[0] ]);
        expect(getChunkIds(repeated)).toEqual([ first.chunks[0].chunkId ]);
    });

    it("gives new IDs and keys only to the chunks that are missing", () => {
        const content = createContent("b", large, options);
        const renewed = renewContent(testCrypto, content, new Set([ content.chunks[1].chunkId ]));
        expect([ renewed.chunks[0], renewed.chunks[2] ]).toEqual([ content.chunks[0], content.chunks[2] ]);
        expect(renewed.chunks[1].hash).toEqual(content.chunks[1].hash);
        expect(renewed.chunks[1].chunkId).not.toBe(content.chunks[1].chunkId);
        expect(renewed.chunks[1].chunkKey).not.toEqual(content.chunks[1].chunkKey);
    });

    it("encrypts each time to the same bytes, and never another blob with the same key", async () => {
        const content = createContent("b", createNoise(5000), options);
        expect(await encryptChunk(options, content, 0, createNoise(5000))).toEqual(await encryptChunk(options, content, 0, createNoise(5000)));
        await expect(encryptChunk(options, content, 0, createNoise(5000, 2))).rejects.toThrow("isn't the one for which the chunk");
        await expect(encryptChunk(options, content, 0, createNoise(4999))).rejects.toThrow("isn't the one for which the chunk");
    });

    it("can't be opened if the relay returns something else", async () => {
        const [ content, other ] = [ createContent("b", createNoise(5000), options), createContent("b", createNoise(5000), options) ];
        const data = await encryptChunk(options, content, 0, createNoise(5000));
        expect(await decryptChunk(options, other, 0, data)).toBeNull();
        // The ID of the chunk is part of the encryption, and the hash belongs to the value.
        const withChunk = (chunk: object): Content => ({ ...content, chunks: [ { ...content.chunks[0], ...chunk } ] });
        expect(await decryptChunk(options, withChunk({ chunkId: "0".repeat(32) }), 0, data)).toBeNull();
        expect(await decryptChunk(options, withChunk({ hash: filled(32, 0) }), 0, data)).toBeNull();
        for (const position of [ 0, 12, data.length - 1 ]) {
            const altered = data.slice();
            altered[position] ^= 1;
            expect(await decryptChunk(options, content, 0, altered)).toBeNull();
        }
    });

    // Other versions must be able to open the chunks, so these bytes must never change.
    it("never changes its format", async () => {
        const blob = filled(3, 7);
        const content: Content = { blobId: "b", size: 3, data: null, chunks: [ { chunkId: "01".repeat(16), chunkKey: filled(32, 2), hash: testHasher.sha256(Buffer.concat([ blob ], 4096)) } ] };
        const value = `{"blobId":"b","size":3,"chunks":[{"chunkId":"${"01".repeat(16)}","chunkKey":"${"02".repeat(32)}","hash":"${toHex(content.chunks[0].hash)}"}]}`;
        expect(formatContent(content)).toBe(value);
        expect(parseContent(value)).toEqual(content);
        const inline = (...data: number[]) => formatContent({ blobId: "b", size: data.length, data: new Uint8Array(data), chunks: [] });
        expect([ inline(0x68, 0x69), inline(0xff, 0) ]).toEqual([ `{"blobId":"b","text":"hi"}`, `{"blobId":"b","data":"ff00"}` ]);
        const hashes = [ (data: Uint8Array) => data, () => new Uint8Array([ 1, 2, 3 ]) ].map(async (deflate) =>
            toHex(testHasher.sha256(await encryptChunk({ ...options, compressor: { ...testCompressor, deflate } }, content, 0, blob))));
        expect(await Promise.all(hashes)).toEqual([ "f215438b57a55ae86b959e8e79cdfcb8f9acb489c08e2a1a9cb4e0003c1c8c2b", "8b6b4174c7024daab4b86f0d71ee5b333699465d097990c05ef6b06d43c0cd57" ]);
    });

    it("refuses a value with another form", () => {
        const chunk = { chunkId: "a".repeat(32), chunkKey: "b".repeat(64), hash: "c".repeat(64) };
        const valid = { blobId: "b", size: 3, chunks: [ chunk ] };
        expect(parseContent(JSON.stringify(valid))).not.toBeNull();
        const invalid: unknown[] = [
            null, 5, "text", [], {}, { text: "a" }, { blobId: "b", text: 5 }, { blobId: "b", data: "f" }, { blobId: "b", data: "FF" }, { blobId: "b", data: null }, { ...valid, blobId: 1 }, { ...valid, size: "3" }, { ...valid, size: 1.5 }, { ...valid, size: -1 }, { ...valid, chunks: {} },
            { ...valid, chunks: [] }, { ...valid, chunks: [ chunk, chunk ] }, { ...valid, chunks: [ null ] }, { ...valid, size: CHUNK_BYTES + 1 },
            { ...valid, chunks: [ { ...chunk, chunkId: "../secret" } ] }, { ...valid, chunks: [ { ...chunk, chunkId: 5 } ] },
            { ...valid, chunks: [ { ...chunk, chunkKey: "bb" } ] }, { ...valid, chunks: [ { ...chunk, chunkKey: 1 } ] }, { ...valid, chunks: [ { ...chunk, hash: "C".repeat(64) } ] }
        ];
        for (const value of invalid) {
            expect(parseContent(JSON.stringify(value)), JSON.stringify(value)).toBeNull();
        }
        expect(parseContent("{")).toBeNull();
    });

    it("belongs to notes, attachments and revisions", () => {
        const name = (type: string, field = "content") => ({ entity: { home: "n", type, id: "x" }, field });
        expect([ "note", "attachment", "revision", "notificationChannel" ].map((type) => isContentRegister(name(type)))).toEqual([ true, true, true, false ]);
        expect(isContentRegister(name("note", "title"))).toBe(false);
        expect(isContentRegister({ entity: null, field: "content" })).toBe(false);
    });
});
