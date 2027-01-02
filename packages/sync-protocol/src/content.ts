import { concatBytes, decodeUtf8, encodeUtf8, fromHex, isSameBytes, toHex } from "./bytes.js";
import { bytes, encode, positional, text } from "./codec.js";
import type { Crypto } from "./crypto.js";
import { getPaddedBlobSize } from "./padding.js";
import type { Hasher } from "./register_key.js";
import type { RegisterName } from "./register_name.js";

/** The value of a `content` register: a small blob itself, or which chunks hold the blob, and how to open them. */
export interface Content {
    /** The ID of the blob on the device. Two contents with the same one are equal, whatever chunks they name. */
    blobId: string;
    /** The size of the blob without its padding. */
    size: number;
    /** The blob itself if it is small, and otherwise `null`. */
    data: Uint8Array | null;
    /** Empty if the value holds the blob itself. */
    chunks: ContentChunk[];
}

export interface ContentChunk {
    /** Random, so that the relay can't recognize a known file. */
    chunkId: string;
    /** Encrypts this chunk only, and never other bytes. */
    chunkKey: Uint8Array;
    /** The hash of the chunk before its encryption, with its padding. */
    hash: Uint8Array;
}

/**
 * DEFLATE without a header (RFC 1951), from the host. It is synchronous, as a device creates a content
 * inside a database transaction. The results of two implementations can differ.
 */
export interface Compressor {
    deflate(data: Uint8Array): Uint8Array;
    /**
     * Returns `null` if the data isn't valid, or doesn't give exactly `size` bytes. It must stop after
     * `size` bytes, and ignore the zeros that can follow the compressed data.
     */
    inflate(data: Uint8Array, size: number): Uint8Array | null;
}

interface Algorithms {
    crypto: Crypto;
    hasher: Hasher;
    compressor: Compressor;
}

/**
 * The largest blob that a value holds itself, by its compressed size. Most notes are smaller, and a
 * request for each of them takes longer than their bytes. A reader accepts larger ones, so that this
 * limit can change.
 */
export const MAX_INLINE_BYTES = 4096;
/** A larger blob is never in a value, however well it compresses, as a device holds values in memory. */
export const MAX_INLINE_SIZE = 64 * 1024;
/** The size of each chunk but the last one. */
export const CHUNK_BYTES = 4 * 1024 * 1024;
/** The nonce, the form and the tag of AES-GCM. */
const CHUNK_OVERHEAD = 12 + 1 + 16;
/** The largest chunk that a relay stores. */
export const MAX_ENCRYPTED_CHUNK_BYTES = CHUNK_BYTES + CHUNK_OVERHEAD;
/** A chunk is compressed only if it gets smaller than this part of its size. */
const WORTHWHILE = 0.9;
/** The start of a chunk that is compressed first, as most large files are already compressed. */
const SAMPLE_BYTES = 64 * 1024;
/** The first byte inside the encryption of a chunk. */
const FORM = { plain: 0, deflated: 1 };
export const CHUNK_ID_BYTES = 16;
const KEY_BYTES = 32;
const HASH_BYTES = 32;

/** The entities whose `content` is a blob. Others, such as a notification channel, hold it in the value. */
const TYPES_WITH_BLOB = new Set([ "note", "attachment", "revision" ]);
const CHUNK_ID = new RegExp(`^[0-9a-f]{${CHUNK_ID_BYTES * 2}}$`);
const KEY = new RegExp(`^[0-9a-f]{${KEY_BYTES * 2}}$`);
const HASH = new RegExp(`^[0-9a-f]{${HASH_BYTES * 2}}$`);

const NONCE_BYTES = 12;
const NONCE_PREFIX = encodeUtf8("trilium-sync2/chunk-nonce\0");
const CHUNK_LABEL = "trilium-sync2/chunk";
const chunkContext = positional<{ label: string, chunkId: Uint8Array }>({ label: text, chunkId: bytes(CHUNK_ID_BYTES) });

/** Whether the value of a register is a `Content`. */
export function isContentRegister({ entity, field }: RegisterName) {
    return field === "content" && entity !== null && TYPES_WITH_BLOB.has(entity.type);
}

export function isChunkId(value: unknown): value is string {
    return typeof value === "string" && CHUNK_ID.test(value);
}

/**
 * Puts a small blob into the value, and splits a larger one into chunks, without encrypting them yet.
 *
 * @param previous is the content that the blob replaces. Its chunks are used again where the bytes are the same.
 */
export function createContent(blobId: string, blob: Uint8Array, { crypto, hasher, compressor }: Algorithms, previous?: Content): Content {
    if (blob.length <= MAX_INLINE_BYTES || (blob.length <= MAX_INLINE_SIZE && compressor.deflate(blob).length <= MAX_INLINE_BYTES)) {
        return { blobId, size: blob.length, data: blob, chunks: [] };
    }

    return { blobId, size: blob.length, data: null, chunks: splitIntoChunks(blob, { crypto, hasher }, previous) };
}

/** Describes the chunks of a blob, or of a block of a snapshot. */
export function splitIntoChunks(data: Uint8Array, { crypto, hasher }: Omit<Algorithms, "compressor">, previous?: Content): ContentChunk[] {
    const known = new Map(previous?.chunks.map((chunk) => [ toHex(chunk.hash), chunk ]));
    return getChunkLengths(data.length).map((length, index) => {
        const hash = hasher.sha256(padChunk(readChunk(data, index), length));
        return known.get(toHex(hash)) ?? createChunk(crypto, hash);
    });
}

/** Returns the part of the data that a chunk holds. */
export function readChunk(data: Uint8Array, index: number) {
    return data.subarray(index * CHUNK_BYTES, (index + 1) * CHUNK_BYTES);
}

/** Gives new IDs and keys to chunks that the relay no longer has. */
export function renewContent(crypto: Crypto, content: Content, missing: ReadonlySet<string>): Content {
    return { ...content, chunks: content.chunks.map((chunk) => missing.has(chunk.chunkId) ? createChunk(crypto, chunk.hash) : chunk) };
}

/** The IDs that the segment of a content names, each once. */
export function getChunkIds({ chunks }: Content) {
    return [ ...new Set(chunks.map(({ chunkId }) => chunkId)) ];
}

/** Writes a content as the value of its register. A blob that isn't text is in hexadecimal. */
export function formatContent({ blobId, size, data, chunks }: Content): string {
    if (data) {
        const content = decodeUtf8(data);
        return JSON.stringify(content === null ? { blobId, data: toHex(data) } : { blobId, text: content });
    }

    return JSON.stringify({
        blobId, size, chunks: chunks.map(({ chunkId, chunkKey, hash }) => ({ chunkId, chunkKey: toHex(chunkKey), hash: toHex(hash) }))
    });
}

/** Returns `null` if the value isn't a content, as it comes from other devices. */
export function parseContent(value: string): Content | null {
    const content = parseJson(value) as { blobId: unknown, text: unknown, data: unknown, size: unknown, chunks: unknown } | null;
    if (typeof content?.blobId !== "string") {
        return null;
    }

    const data = parseData(content);
    if (data) {
        return { blobId: content.blobId, size: data.length, data, chunks: [] };
    }
    if (!Number.isSafeInteger(content.size) || Number(content.size) < 0 || !Array.isArray(content.chunks)) {
        return null;
    }

    const size = Number(content.size);
    const chunks = content.chunks.map(parseChunk);
    return chunks.every((chunk) => chunk !== null) && chunks.length === countChunks(size) ? { blobId: content.blobId, size, data: null, chunks } : null;
}

/**
 * Encrypts one chunk. Throws if the bytes aren't those that the chunk was made for.
 *
 * Another device can compress the same bytes in another way. The nonce depends on the result, so that
 * the key never encrypts two different ones with the same nonce.
 *
 * @param part is the part of the blob at the position of the chunk, without the padding.
 */
export async function encryptChunk({ crypto, hasher, compressor }: Algorithms, { size, chunks }: Content, index: number, part: Uint8Array): Promise<Uint8Array> {
    const { chunkId, chunkKey, hash } = chunks[index];
    const padded = padChunk(part, getChunkLengths(size)[index]);
    if (!isSameBytes(hasher.sha256(padded), hash)) {
        throw new Error(`The blob isn't the one for which the chunk ${chunkId} was made`);
    }

    // The chunks of a larger blob stay as they are, as the relay could recognize a known file by their sizes.
    const deflated = chunks.length === 1 ? deflateIfWorthwhile(compressor, padded) : null;
    const plaintext = deflated
        ? concatBytes(new Uint8Array([ FORM.deflated ]), padChunk(deflated, getPaddedBlobSize(deflated.length)))
        : concatBytes(new Uint8Array([ FORM.plain ]), padded);
    const nonce = hasher.hmacSha256(chunkKey, concatBytes(NONCE_PREFIX, plaintext)).slice(0, NONCE_BYTES);
    return concatBytes(nonce, await crypto.encrypt(chunkKey, nonce, plaintext, getChunkContext(chunkId)));
}

/** Returns the part of the blob that the chunk holds, or `null` if the chunk isn't the one that was written. */
export async function decryptChunk({ crypto, hasher, compressor }: Algorithms, { size, chunks }: Content, index: number, data: Uint8Array): Promise<Uint8Array | null> {
    const { chunkId, chunkKey, hash } = chunks[index];
    const plaintext = await crypto.decrypt(chunkKey, data.subarray(0, NONCE_BYTES), data.subarray(NONCE_BYTES), getChunkContext(chunkId));
    if (!plaintext) {
        return null;
    }

    const body = plaintext.subarray(1);
    const padded = plaintext[0] === FORM.deflated ? compressor.inflate(body, getChunkLengths(size)[index]) : body;
    return padded && isSameBytes(hasher.sha256(padded), hash) ? padded.subarray(0, Math.max(0, size - index * CHUNK_BYTES)) : null;
}

function deflateIfWorthwhile(compressor: Compressor, data: Uint8Array) {
    const isWorthwhile = (part: Uint8Array, deflated: Uint8Array) => deflated.length < part.length * WORTHWHILE;
    const sample = data.subarray(0, SAMPLE_BYTES);
    const start = compressor.deflate(sample);
    if (!isWorthwhile(sample, start)) {
        return null;
    }

    const deflated = sample.length === data.length ? start : compressor.deflate(data);
    return isWorthwhile(data, deflated) ? deflated : null;
}

/** The number of chunks for a blob of this size. */
export function countChunks(size: number) {
    return Math.ceil(getPaddedBlobSize(size) / CHUNK_BYTES);
}

function getChunkLengths(size: number) {
    const padded = getPaddedBlobSize(size);
    return Array.from({ length: countChunks(size) }, (_, index) => Math.min(CHUNK_BYTES, padded - index * CHUNK_BYTES));
}

function padChunk(part: Uint8Array, length: number) {
    return part.length === length ? part : concatBytes(part, new Uint8Array(length - part.length));
}

function createChunk(crypto: Crypto, hash: Uint8Array): ContentChunk {
    return { chunkId: toHex(crypto.getRandomBytes(CHUNK_ID_BYTES)), chunkKey: crypto.getRandomBytes(KEY_BYTES), hash };
}

function getChunkContext(chunkId: string) {
    return encode(chunkContext, { label: CHUNK_LABEL, chunkId: fromHex(chunkId) });
}

function parseJson(value: string): unknown {
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

function parseData({ text: content, data }: { text: unknown, data: unknown }) {
    if (typeof content === "string") {
        return encodeUtf8(content);
    }

    return isHex(data, /^([0-9a-f]{2})*$/) ? fromHex(data) : null;
}

function parseChunk(value: { chunkId?: unknown, chunkKey?: unknown, hash?: unknown } | null): ContentChunk | null {
    const { chunkId, chunkKey, hash } = value ?? {};
    return isChunkId(chunkId) && isHex(chunkKey, KEY) && isHex(hash, HASH) ? { chunkId, chunkKey: fromHex(chunkKey), hash: fromHex(hash) } : null;
}

function isHex(value: unknown, form: RegExp): value is string {
    return typeof value === "string" && form.test(value);
}
