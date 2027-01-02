import { beforeEach, describe, expect, it } from "vitest";

import { toHex } from "./bytes.js";
import { type ChunkRequest, ChunkRequestError, createChunkTransport, DOWNLOAD, UPLOAD } from "./chunk_requests.js";
import { MAX_ENCRYPTED_CHUNK_BYTES } from "./content.js";
import type { DeviceList } from "./device_list.js";
import { pushChange } from "./relay.js";
import { MemoryChunkStorage, RelayChunks, UNUSED_CHUNK_LIFETIME } from "./relay_chunks.js";
import { createDeviceList, createTestDevice, createTestKey, seal, signTestRevocation, testCrypto, testHasher } from "./test_encryption.js";
import { createRelayStore, type TestRelayStore } from "./test_stores.js";

const [ a, b, stranger ] = await Promise.all([ "a", "b", "stranger" ].map(createTestDevice));
const CHUNK = "1".repeat(32);
const OTHER = "2".repeat(32);
const data = new Uint8Array([ 1, 2, 3 ]);
const START = 1_800_000_000_000;

let now: number;
let store: TestRelayStore;
let storage: MemoryChunkStorage;
let devices: DeviceList;
let chunks: RelayChunks;
/** What somebody on the way does to a request. */
let tamper: (request: ChunkRequest) => ChunkRequest;

const transport = ({ id, signingKeys }: typeof a) => createChunkTransport({
    crypto: testCrypto, hasher: testHasher, deviceId: id, signingKey: signingKeys.privateKey, send: (request) => chunks.handle(tamper(request))
});

/** Pushes a change of the content, which names the given chunks. */
function push(seq: number, ...chunkIds: string[]) {
    const content = createTestKey("content");
    return pushChange(store, seal({
        metadata: { deviceId: "a", clientChangeId: `a${seq}`, counter: store.getCounter("a") + 1, log: "L1", base: new Map([ [ content, seq - 1 ] ]), seen: seq - 1, writes: [ content ] },
        values: new Map([ [ content, "" ] ])
    }, () => chunkIds), now).type;
}

beforeEach(async () => {
    now = START;
    store = createRelayStore("L1");
    storage = new MemoryChunkStorage();
    devices = createDeviceList();
    await devices.add([ a.entry, b.entry ]);
    chunks = new RelayChunks(store, { crypto: testCrypto, hasher: testHasher, devices, storage, now: () => now });
    tamper = (request) => request;
});

describe("RelayChunks", () => {
    it("lets others download a chunk while a value names it", async () => {
        await transport(a).upload(CHUNK, data);
        expect(await transport(a).download(CHUNK)).toEqual(data);
        expect(await transport(b).download(CHUNK)).toBeNull();
        expect(push(1, CHUNK)).toBe("accepted");
        expect(await transport(b).download(CHUNK)).toEqual(data);
        expect(push(2)).toBe("accepted");
        expect(await transport(b).download(CHUNK)).toBeNull();
        expect(await transport(b).download(OTHER)).toBeNull();
    });

    it("accepts an upload that is sent again, but never other bytes", async () => {
        await transport(a).upload(CHUNK, data);
        now += 5;
        await transport(a).upload(CHUNK, data);
        // The day starts again.
        expect(store.getChunk(CHUNK)).toMatchObject({ uses: 0, unusedSince: START + 5 });
        await expect(transport(a).upload(CHUNK, new Uint8Array([ 4 ]))).resolves.toBeUndefined();
        await transport(b).upload(CHUNK, data);
        expect(storage.chunks.get(CHUNK)).toEqual(data);

        // Two copies at once, and a change that names the chunk before the second one is stored.
        let finish = () => {};
        const write = storage.write.bind(storage);
        storage.write = async (...args) => {
            storage.write = write;
            await new Promise<void>((resolve) => {
                finish = resolve;
            });
            await write(...args);
        };
        const late = transport(a).upload(OTHER, data);
        await expect.poll(() => storage.write).toBe(write);
        await transport(a).upload(OTHER, data);
        expect(push(1, OTHER)).toBe("accepted");
        finish();
        await late;
        expect(store.getChunk(OTHER)).toMatchObject({ uses: 1, unusedSince: null });
    });

    it("deletes a chunk that wasn't named for a day", async () => {
        await transport(a).upload(CHUNK, data);
        await transport(a).upload(OTHER, data);
        push(1, CHUNK);
        now += UNUSED_CHUNK_LIFETIME;
        await chunks.deleteUnused();
        expect([ ...storage.chunks.keys() ]).toEqual([ CHUNK, OTHER ]);
        now++;
        await chunks.deleteUnused();
        expect([ ...storage.chunks.keys() ]).toEqual([ CHUNK ]);
        expect(push(2, CHUNK, OTHER)).toBe("missingChunks");
        push(2);
        now += UNUSED_CHUNK_LIFETIME + 1;
        await chunks.deleteUnused();
        expect(storage.chunks.size).toBe(0);
        expect(store.getChunk(CHUNK)).toBeUndefined();
    });

    it("doesn't lose an upload that arrives during the deletion of the same chunk", async () => {
        await transport(a).upload(CHUNK, data);
        now += UNUSED_CHUNK_LIFETIME + 1;
        let finish = () => {};
        storage.delete = async (chunkId) => {
            await new Promise<void>((resolve) => {
                finish = resolve;
            });
            storage.chunks.delete(chunkId);
            throw new Error("The disk failed");
        };
        const deletion = chunks.deleteUnused();
        let isStored = false;
        const upload = transport(a).upload(CHUNK, data).then(() => {
            isStored = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(isStored).toBe(false);
        finish();
        await expect(deletion).rejects.toThrow("The disk failed");
        await upload;
        expect(storage.chunks.get(CHUNK)).toEqual(data);
        // Bytes that the host lost are as good as a chunk that was never uploaded.
        storage.chunks.clear();
        expect(await transport(a).download(CHUNK)).toBeNull();
    });

    it("waits for the deletion of a chunk, also if another cleanup starts meanwhile", async () => {
        await transport(a).upload(CHUNK, data);
        now += UNUSED_CHUNK_LIFETIME + 1;
        let finish = () => {};
        storage.delete = async (chunkId) => {
            await new Promise<void>((resolve) => {
                finish = resolve;
            });
            storage.chunks.delete(chunkId);
        };
        const deletion = chunks.deleteUnused();
        await chunks.deleteUnused();
        let isStored = false;
        const upload = transport(a).upload(CHUNK, data).then(() => {
            isStored = true;
        });
        // Another chunk needn't wait.
        await transport(a).upload(OTHER, data);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(isStored).toBe(false);
        finish();
        await Promise.all([ deletion, upload ]);
        expect([ ...storage.chunks.keys() ]).toEqual([ OTHER, CHUNK ]);
    });

    it("serves only devices of the document, which sign each request", async () => {
        await transport(a).upload(CHUNK, data);
        await expect(transport(stranger).download(CHUNK)).rejects.toThrow("status 403");
        await expect(transport({ ...stranger, id: "a" }).upload(OTHER, data)).rejects.toThrow("status 403");

        let captured: ChunkRequest | undefined;
        tamper = (request) => {
            captured = request;
            return request;
        };
        await transport(a).download(CHUNK);
        const authorization = captured?.authorization ?? "";
        const handle = async (change: Partial<ChunkRequest>) => (await chunks.handle({ method: DOWNLOAD, chunkId: CHUNK, authorization, body: new Uint8Array(), ...change })).status;
        expect(await handle({})).toBe(200);
        // The signature holds for this method, this chunk and this body only.
        for (const change of [ { method: UPLOAD }, { chunkId: OTHER }, { body: data } ]) {
            expect(await handle(change)).toBe(403);
        }
        for (const header of [ undefined, "", "Basic abcd", "Trilium-Sync2 ", "Trilium-Sync2 abc", "Trilium-Sync2 zz", "Trilium-Sync2 01", authorization.slice(0, -2), authorization.replace("Trilium", "trilium") ]) {
            expect(await handle({ authorization: header }), header).toBe(403);
        }
        expect(await handle({ method: "POST" })).toBe(405);
        expect(await handle({ chunkId: "../document.db" })).toBe(404);
        expect(await handle({ body: new Uint8Array(MAX_ENCRYPTED_CHUNK_BYTES) })).toBe(403);
        expect(await handle({ body: new Uint8Array(MAX_ENCRYPTED_CHUNK_BYTES + 1) })).toBe(413);

        await devices.add([ await signTestRevocation("a") ]);
        expect(await handle({})).toBe(403);
    });

    it("has a fixed form of the header, and of what is signed", async () => {
        let authorization: string | undefined;
        let signed: Uint8Array | undefined;
        const crypto = { ...testCrypto, sign: async (_key: object, message: Uint8Array) => {
            signed = message;
            return new Uint8Array(64).fill(5);
        } };
        await createChunkTransport({ crypto, hasher: testHasher, deviceId: "D", signingKey: {}, send: async (request) => {
            ({ authorization } = request);
            return { status: 200, body: new Uint8Array() };
        } }).download(CHUNK);
        expect(authorization).toBe(`Trilium-Sync2 a2016144025840${"05".repeat(64)}`);
        const text = (value: string) => Buffer.from(value).toString("hex");
        expect(toHex(signed ?? new Uint8Array())).toBe(
            `${text("trilium-sync2/chunk-request\0")}8463${text("GET")}61${text("D")}7820${text(CHUNK)}5820${toHex(testHasher.sha256(new Uint8Array()))}`
        );
    });

    it("passes on an error that it doesn't know", async () => {
        const failing = createChunkTransport({
            crypto: testCrypto, hasher: testHasher, deviceId: "a", signingKey: a.signingKeys.privateKey, send: async () => ({ status: 502, body: new Uint8Array() })
        });
        await expect(failing.download(CHUNK)).rejects.toMatchObject({ status: 502 });
        await expect(failing.upload(CHUNK, data)).rejects.toMatchObject({ status: 502 });
    });
});
