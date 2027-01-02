import { concatBytes } from "./bytes.js";
import { CHUNK_BYTES, type Compressor, type Content, createContent, decryptChunk, encryptChunk, formatContent, getChunkIds, isContentRegister, parseContent, renewContent } from "./content.js";
import type { Crypto } from "./crypto.js";
import type { Hasher, RegisterKey } from "./register_key.js";
import type { RegisterName } from "./register_name.js";

/** The blobs of a device, and what it knows of their chunks. */
export interface ContentStore {
    /** Keeps everything that the action writes, or nothing if it throws. Inside another transaction, it is a part of that one. */
    transaction<T>(action: () => T): T;
    /** The content that the device last saw for a blob. */
    getContent(blobId: string): Content | undefined;
    setContent(content: Content): void;
    /** Whether the device made the chunk, and hasn't uploaded it yet. */
    isPending(chunkId: string): boolean;
    setPending(chunkId: string, isPending: boolean): void;
    /** Returns the bytes from `start` up to `end`, or up to the end of the blob. */
    readBlob(blobId: string, start: number, end: number): Promise<Uint8Array>;
}

/** Carries encrypted chunks to the relay and back. */
export interface ChunkTransport {
    /** Fails if the relay doesn't store the chunk. */
    upload(chunkId: string, data: Uint8Array): Promise<void>;
    /** Returns `null` if the relay has no such chunk, or no current value names it. */
    download(chunkId: string): Promise<Uint8Array | null>;
}

export interface ContentsOptions {
    crypto: Crypto;
    hasher: Hasher;
    compressor: Compressor;
    transport: ChunkTransport;
    /** Names a register that the device has written. */
    getName(key: RegisterKey): RegisterName;
}

/** A chunk that must be uploaded before the change that names it. */
export interface PendingChunk {
    chunkId: string;
    content: Content;
    index: number;
}

type Values = ReadonlyMap<RegisterKey, string>;

/** The relay returned a chunk that isn't the one that a device wrote. */
export class InvalidChunkError extends Error {}

/** The contents of a device: it makes their chunks, and moves them to and from the relay. */
export class Contents {
    constructor(private readonly store: ContentStore, private readonly options: ContentsOptions) {}

    /**
     * Returns the content for a blob. The host calls this in the transaction that writes the value, and
     * keeps the blob until the change is accepted. A blob that the relay already has isn't uploaded again,
     * and a small one is part of the value.
     *
     * @param previous is the content that the blob replaces.
     */
    create(blobId: string, blob: Uint8Array, previous?: Content): Content {
        const known = this.store.getContent(blobId);
        if (known) {
            return known;
        }

        const content = createContent(blobId, blob, this.options, previous);
        return content.data ? content : this.keep(content, new Set(previous && getChunkIds(previous)));
    }

    /** Remembers the contents of other devices, so that a copy of a note names the same chunks. */
    remember(written: Iterable<readonly [ RegisterName, string | undefined ]>) {
        this.store.transaction(() => {
            for (const [ name, value ] of written) {
                const content = value !== undefined && isContentRegister(name) ? parseContent(value) : null;
                if (content && !content.data) {
                    this.store.setContent(content);
                }
            }
        });
    }

    /** Whether the relay has all chunks that the values name, as far as the device knows. */
    areUploaded(values: Values) {
        return this.findPending([ values ]).length === 0;
    }

    /** Returns the chunks that the values of some changes still need, each once. */
    findPending(changes: Iterable<Values>): PendingChunk[] {
        const pending = new Map<string, PendingChunk>();
        for (const values of changes) {
            for (const content of this.getContents(values)) {
                for (const [ index, { chunkId } ] of content.chunks.entries()) {
                    if (this.store.isPending(chunkId)) {
                        pending.set(chunkId, { chunkId, content, index });
                    }
                }
            }
        }

        return [ ...pending.values() ];
    }

    async upload({ chunkId, content, index }: PendingChunk) {
        const part = await this.store.readBlob(content.blobId, index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES);
        await this.options.transport.upload(chunkId, await encryptChunk(this.options, content, index, part));
        this.store.setPending(chunkId, false);
    }

    /** Replaces chunks that the relay no longer has with new ones. Returns the values that changed. */
    renew(values: Values, missing: readonly string[]): Map<RegisterKey, string> {
        const ids = new Set(missing);
        const renewed = new Map<RegisterKey, string>();
        for (const [ key, value ] of values) {
            const content = this.parse(key, value);
            if (content && isMissing(content, ids)) {
                // Another change with the same blob can already have replaced them.
                const known = this.store.getContent(content.blobId);
                const replacement = known && !isMissing(known, ids) ? known : this.keep(renewContent(this.options.crypto, content, ids), new Set(getChunkIds(content)));
                renewed.set(key, formatContent(replacement));
            }
        }

        return renewed;
    }

    /**
     * Returns the blob, or `null` if it is no longer current. The change that replaced it is then on its
     * way to the device. Throws `InvalidChunkError` if the relay altered a chunk.
     */
    async download(content: Content): Promise<Uint8Array | null> {
        return content.data ?? downloadContent(this.options, content);
    }

    /** Stores a content, and marks the chunks that are new in it for the upload. */
    private keep(content: Content, old: ReadonlySet<string>) {
        this.store.transaction(() => {
            this.store.setContent(content);
            for (const chunkId of getChunkIds(content)) {
                if (!old.has(chunkId)) {
                    this.store.setPending(chunkId, true);
                }
            }
        });
        return content;
    }

    private getContents(values: Values) {
        return [ ...values ].map(([ key, value ]) => this.parse(key, value)).filter((content) => content !== null);
    }

    private parse(key: RegisterKey, value: string) {
        return isContentRegister(this.options.getName(key)) ? parseContent(value) : null;
    }
}

/** Downloads and joins the chunks of a content. Returns `null` if the relay lacks one of them. */
export async function downloadContent(options: Omit<ContentsOptions, "getName">, content: Content): Promise<Uint8Array | null> {
    const parts: Uint8Array[] = [];
    for (const [ index, { chunkId } ] of content.chunks.entries()) {
        const data = await options.transport.download(chunkId);
        if (!data) {
            return null;
        }

        const part = await decryptChunk(options, content, index, data);
        if (!part) {
            throw new InvalidChunkError(`The relay returned something else for the chunk ${chunkId}`);
        }
        parts.push(part);
    }

    return concatBytes(...parts);
}

function isMissing(content: Content, missing: ReadonlySet<string>) {
    return content.chunks.some(({ chunkId }) => missing.has(chunkId));
}
