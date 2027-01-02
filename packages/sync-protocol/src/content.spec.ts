import { describe, expect, it } from "vitest";

import { toHex } from "./bytes.js";
import {
    CHUNK_BYTES, type Content, createContent, decryptChunk, encryptChunk, formatContent, getChunkIds, isContentRegister, MAX_ENCRYPTED_CHUNK_BYTES,
    MAX_INLINE_BYTES, parseContent, renewContent
} from "./content.js";
import { testCrypto, testHasher } from "./test_encryption.js";

const options = { crypto: testCrypto, hasher: testHasher };
const filled = (length: number, value: number) => new Uint8Array(length).fill(value);

const partOf = (blob: Uint8Array, index: number) => blob.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES);

/** Two full chunks with different bytes, and a part of a third one. */
const large = filled(2 * CHUNK_BYTES + 1000, 1);
large.fill(2, CHUNK_BYTES);

describe("a content", () => {
    it("holds a small blob itself", () => {
        for (const blob of [ new Uint8Array(), new TextEncoder().encode("\uFEFF<p>\"Căpșuni\" 🍓\u0000</p>"), filled(MAX_INLINE_BYTES, 200) ]) {
            const content = createContent("b", blob, options);
            expect(content).toEqual({ blobId: "b", size: blob.length, data: blob, chunks: [] });
            expect(parseContent(formatContent(content))).toEqual(content);
        }
        expect(createContent("b", filled(MAX_INLINE_BYTES + 1, 1), options)).toMatchObject({ data: null, chunks: { length: 1 } });
    });

    it("has one chunk up to 4 MB, and hides the exact size of the blob", async () => {
        for (const [ size, padded ] of [ [ 4097, 4352 ], [ 4352, 4352 ], [ 5000, 5120 ] ]) {
            const blob = filled(size, 1);
            const content = createContent("b", blob, options);
            expect(content).toMatchObject({ blobId: "b", size, chunks: [ { chunkId: expect.stringMatching(/^[0-9a-f]{32}$/) } ] });
            const data = await encryptChunk(options, content, 0, blob);
            expect(data).toHaveLength(padded + 16);
            expect(await decryptChunk(options, content, 0, data)).toEqual(blob);
        }
        expect(createContent("b", filled(CHUNK_BYTES, 1), options).chunks).toHaveLength(1);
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
        const repeated = createContent("b3", filled(2 * CHUNK_BYTES, 1), options, first);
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
        const content = createContent("b", filled(5000, 1), options);
        expect(await encryptChunk(options, content, 0, filled(5000, 1))).toEqual(await encryptChunk(options, content, 0, filled(5000, 1)));
        await expect(encryptChunk(options, content, 0, filled(5000, 2))).rejects.toThrow("isn't the one for which the chunk");
        await expect(encryptChunk(options, content, 0, filled(4999, 1))).rejects.toThrow("isn't the one for which the chunk");
    });

    it("can't be opened if the relay returns something else", async () => {
        const [ content, other ] = [ createContent("b", filled(5000, 1), options), createContent("b", filled(5000, 1), options) ];
        const data = await encryptChunk(options, content, 0, filled(5000, 1));
        expect(await decryptChunk(options, other, 0, data)).toBeNull();
        // The ID of the chunk is part of the encryption, and the hash belongs to the value.
        const withChunk = (chunk: object): Content => ({ ...content, chunks: [ { ...content.chunks[0], ...chunk } ] });
        expect(await decryptChunk(options, withChunk({ chunkId: "0".repeat(32) }), 0, data)).toBeNull();
        expect(await decryptChunk(options, withChunk({ hash: filled(32, 0) }), 0, data)).toBeNull();
        data[0] ^= 1;
        expect(await decryptChunk(options, content, 0, data)).toBeNull();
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
        expect(toHex(testHasher.sha256(await encryptChunk(options, content, 0, blob)))).toBe("69ab5f07e1a3076a68489f18bf7f3d2374da09b01be7d85486351c35ca06c6a4");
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
