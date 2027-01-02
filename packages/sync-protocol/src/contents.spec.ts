import { beforeEach, describe, expect, it } from "vitest";

import { CHUNK_BYTES, type Content, formatContent, getChunkIds, parseContent } from "./content.js";
import { Contents, InvalidChunkError } from "./contents.js";
import type { RegisterKey } from "./register_key.js";
import { createNoise, createTestKey, testCompressor, testCrypto, testHasher } from "./test_encryption.js";
import { createContentStore, type TestContentStore } from "./test_stores.js";

const noteContent = createTestKey("content");
const revisionContent = createTestKey("revision");
const title = createTestKey("title");

/** The chunks on the relay. */
let chunks: Map<string, Uint8Array>;
let uploads: string[];
let store: TestContentStore;
let contents: Contents;

const getName = (key: RegisterKey) => ({ entity: { home: "n", type: "note", id: "n" }, field: key === title ? "title" : "content" });

function createContents(contentStore: TestContentStore) {
    return new Contents(contentStore, {
        crypto: testCrypto, hasher: testHasher, compressor: testCompressor,
        getName,
        transport: {
            async upload(chunkId, data) {
                uploads.push(chunkId);
                chunks.set(chunkId, data);
            },
            download: async (chunkId) => chunks.get(chunkId) ?? null
        }
    });
}

function create(blobId: string, blob: Uint8Array, previous?: Content) {
    store.blobs.set(blobId, blob);
    return contents.create(blobId, blob, previous);
}

const toValues = (content: Content, key: RegisterKey = noteContent) => new Map([ [ key, formatContent(content) ] ]);

async function uploadAll(...changes: ReadonlyMap<RegisterKey, string>[]) {
    for (const chunk of contents.findPending(changes)) {
        await contents.upload(chunk);
    }
}

beforeEach(() => {
    chunks = new Map();
    uploads = [];
    store = createContentStore();
    contents = createContents(store);
});

describe("Contents", () => {
    it("moves a blob to another device", async () => {
        const blob = createNoise(CHUNK_BYTES + 5);
        const content = create("b", blob);
        const values = new Map([ ...toValues(content), ...toValues(content, revisionContent), [ title, formatContent(content) ] ]);
        expect(contents.areUploaded(values)).toBe(false);
        // The revision names the same chunks, and a title is never a content.
        expect(contents.findPending([ values, values ])).toHaveLength(2);
        expect(contents.findPending([ new Map([ [ title, formatContent(content) ] ]) ])).toEqual([]);
        await uploadAll(values);
        expect(contents.areUploaded(values)).toBe(true);
        expect(uploads).toEqual(getChunkIds(content));

        const received = await createContents(createContentStore()).download(content);
        expect(Buffer.from(received ?? []).equals(blob)).toBe(true);
    });

    it("needs no upload and no download for a small blob", async () => {
        const blob = new Uint8Array([ 1, 2, 3 ]);
        const values = toValues(create("b", blob));
        expect(contents.findPending([ values ])).toEqual([]);
        const otherStore = createContentStore();
        const other = createContents(otherStore);
        other.remember([ [ getName(noteContent), values.get(noteContent) ], [ getName(noteContent), undefined ] ]);
        expect(otherStore.getContent("b")).toBeUndefined();
        expect(await other.download(parseContent(values.get(noteContent) ?? "") ?? create("c", new Uint8Array()))).toEqual(blob);
        expect(uploads).toEqual([]);
        expect(store.getContent("b")).toBeUndefined();
        expect(contents.renew(values, [ "k1" ]).size).toBe(0);
    });

    it("uploads a blob once, and of a new version only what changed", async () => {
        const first = create("b1", createNoise(CHUNK_BYTES + 5));
        await uploadAll(toValues(first));
        expect(create("b1", createNoise(CHUNK_BYTES + 5))).toEqual(first);
        const second = create("b2", createNoise(CHUNK_BYTES + 6), first);
        expect(contents.findPending([ toValues(second) ]).map(({ index }) => index)).toEqual([ 1 ]);

        // The same holds for a blob of another device.
        const other = createContents(createContentStore());
        other.remember([ [ getName(noteContent), formatContent(first) ], [ getName(title), "Groceries" ] ]);
        expect(other.create("b1", createNoise(CHUNK_BYTES + 5))).toEqual(first);
        expect(other.areUploaded(toValues(first))).toBe(true);
    });

    it("continues with the next chunk after an upload failed", async () => {
        const content = create("b", new Uint8Array(2 * CHUNK_BYTES).fill(1).fill(2, CHUNK_BYTES));
        const [ first ] = contents.findPending([ toValues(content) ]);
        await contents.upload(first);
        store.blobs.clear();
        const [ second, ...others ] = contents.findPending([ toValues(content) ]);
        expect([ second.index, others ]).toEqual([ 1, [] ]);
        await expect(contents.upload(second)).rejects.toThrow("isn't on this device");
        expect(contents.areUploaded(toValues(content))).toBe(false);
    });

    it("replaces the chunks that the relay deleted, once for all changes that name them", async () => {
        const content = create("b", createNoise(CHUNK_BYTES + 5));
        await uploadAll(toValues(content));
        const [ kept, missing ] = getChunkIds(content);
        const renewed = contents.renew(new Map([ ...toValues(content), [ title, "Groceries" ] ]), [ missing ]);
        expect([ ...renewed.keys() ]).toEqual([ noteContent ]);
        const replacement = parseContent(renewed.get(noteContent) ?? "");
        expect(replacement?.chunks[0].chunkId).toBe(kept);
        expect(replacement?.chunks[1].chunkId).not.toBe(missing);
        expect(contents.findPending([ renewed ]).map(({ index }) => index)).toEqual([ 1 ]);

        expect(contents.renew(toValues(content, revisionContent), [ missing ]).get(revisionContent)).toBe(renewed.get(noteContent));
        // A late copy of the answer changes nothing.
        expect(contents.renew(renewed, [ missing ]).size).toBe(0);

        // A device that forgot the content can still replace its chunks.
        expect(createContents(createContentStore()).renew(toValues(content), [ missing ]).size).toBe(1);
    });

    it("tells a content that was replaced from one that was altered", async () => {
        const content = create("b", createNoise(5000));
        await uploadAll(toValues(content));
        chunks.set(content.chunks[0].chunkId, new Uint8Array(5136));
        await expect(contents.download(content)).rejects.toThrow(InvalidChunkError);
        chunks.clear();
        expect(await contents.download(content)).toBeNull();
    });
});
