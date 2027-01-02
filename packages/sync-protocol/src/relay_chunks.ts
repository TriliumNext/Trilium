import { isSameBytes } from "./bytes.js";
import { type ChunkRequest, type ChunkResponse, DOWNLOAD, findRequestAuthor, UPLOAD } from "./chunk_requests.js";
import { isChunkId, MAX_ENCRYPTED_CHUNK_BYTES } from "./content.js";
import type { Crypto } from "./crypto.js";
import type { DeviceList } from "./device_list.js";
import type { Hasher } from "./register_key.js";
import { addChunk, canUseChunk, type RelayStore } from "./relay.js";

/** Where a relay keeps the bytes of the chunks, such as a folder or R2. */
export interface ChunkStorage {
    /** A power loss after its end must not undo it, as the relay then accepts changes that name the chunk. */
    write(chunkId: string, data: Uint8Array): Promise<void>;
    read(chunkId: string): Promise<Uint8Array | null>;
    delete(chunkId: string): Promise<void>;
}

export interface RelayChunksOptions {
    crypto: Crypto;
    hasher: Hasher;
    devices: DeviceList;
    storage: ChunkStorage;
    /** The time in milliseconds since 1970. */
    now(): number;
}

/** How long a chunk stays that no current value names. A change that names it can still be on its way. */
export const UNUSED_CHUNK_LIFETIME = 24 * 60 * 60 * 1000;

const respond = (status: number, body: Uint8Array = new Uint8Array()): ChunkResponse => ({ status, body });

/** Stores the chunks of one document, and answers the requests for them. */
export class RelayChunks {
    /** The chunks whose bytes are being deleted. Each promise ends with its cleanup, also if that fails. */
    private readonly deletions = new Map<string, Promise<void>>();

    constructor(private readonly store: RelayStore, private readonly options: RelayChunksOptions) {}

    async handle(request: ChunkRequest): Promise<ChunkResponse> {
        const { method, chunkId, body } = request;
        if (method !== UPLOAD && method !== DOWNLOAD) {
            return respond(405);
        }
        if (!isChunkId(chunkId)) {
            return respond(404);
        }
        if (body.length > MAX_ENCRYPTED_CHUNK_BYTES) {
            return respond(413);
        }

        const { devices } = this.options;
        const deviceId = await findRequestAuthor(this.options, request, (id) => devices.getRevocation(id) ? undefined : devices.getSigningKey(id));
        if (!deviceId) {
            return respond(403);
        }

        return method === UPLOAD ? this.upload(deviceId, chunkId, body) : this.download(deviceId, chunkId);
    }

    /**
     * Deletes the chunks that weren't named for a day. The host calls this from time to time. If it fails,
     * the storage can keep a chunk that the store no longer knows.
     */
    async deleteUnused() {
        const unused = this.store.getUnusedChunks(this.options.now() - UNUSED_CHUNK_LIFETIME);
        // From here on, no change can name them. If a power loss brought one back without its bytes, an upload would not store them again.
        this.store.durableTransaction(() => {
            for (const chunkId of unused) {
                this.store.deleteChunk(chunkId);
            }
        });

        const deletion = (async () => {
            for (const chunkId of unused) {
                await this.options.storage.delete(chunkId);
            }
        })();
        const end = deletion.catch(() => {});
        for (const chunkId of unused) {
            this.deletions.set(chunkId, end);
        }

        try {
            await deletion;
        } finally {
            for (const chunkId of unused) {
                this.deletions.delete(chunkId);
            }
        }
    }

    private async upload(deviceId: string, chunkId: string, data: Uint8Array) {
        // Otherwise, a late copy of an upload could be deleted right after it was stored.
        await this.deletions.get(chunkId);

        const hash = this.options.hasher.sha256(data);
        const known = this.store.getChunk(chunkId);
        if (known && (known.deviceId !== deviceId || !isSameBytes(known.hash, hash))) {
            return respond(409);
        }

        if (!known) {
            await this.options.storage.write(chunkId, data);
        }

        addChunk(this.store, chunkId, { deviceId, hash }, this.options.now());
        return respond(200);
    }

    private async download(deviceId: string, chunkId: string) {
        // Both cases have the same answer, as a device needn't know of chunks that it can't read.
        const data = canUseChunk(this.store.getChunk(chunkId), deviceId) ? await this.options.storage.read(chunkId) : null;
        return data ? respond(200, data) : respond(404);
    }
}

/** The chunks of a relay in memory, for tests. */
export class MemoryChunkStorage implements ChunkStorage {
    readonly chunks = new Map<string, Uint8Array>();

    async write(chunkId: string, data: Uint8Array) {
        this.chunks.set(chunkId, data);
    }

    async read(chunkId: string) {
        return this.chunks.get(chunkId) ?? null;
    }

    async delete(chunkId: string) {
        this.chunks.delete(chunkId);
    }
}
