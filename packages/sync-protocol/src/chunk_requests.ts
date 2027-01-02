import { concatBytes, encodeUtf8, fromHex, toHex } from "./bytes.js";
import { bytes, decode, encode, field, positional, struct, text } from "./codec.js";
import type { ChunkTransport } from "./contents.js";
import type { Crypto, PrivateKey } from "./crypto.js";
import type { Hasher } from "./register_key.js";

/** A request for one chunk, at `<relay>/chunks/<chunkId>`. */
export interface ChunkRequest {
    method: string;
    chunkId: string;
    /** The header `Authorization`, by `authorizeChunkRequest()`. */
    authorization: string | undefined;
    /** The encrypted chunk of an upload, and otherwise empty. */
    body: Uint8Array;
}

export interface ChunkResponse {
    /** The status code of HTTP. */
    status: number;
    body: Uint8Array;
}

export interface ChunkTransportOptions {
    crypto: Crypto;
    hasher: Hasher;
    deviceId: string;
    signingKey: PrivateKey;
    /** Sends a request over HTTP. Fails if there is no response. */
    send(request: ChunkRequest): Promise<ChunkResponse>;
}

/** Who sends a request, and the proof. */
interface Authorization {
    deviceId: string;
    signature: Uint8Array;
}

/** The relay refused a request for a chunk. */
export class ChunkRequestError extends Error {
    constructor(readonly status: number, chunkId: string) {
        super(`The relay answered with the status ${status} for the chunk ${chunkId}`);
    }
}

export const UPLOAD = "PUT";
export const DOWNLOAD = "GET";
const OK = 200;
const NOT_FOUND = 404;
const CONFLICT = 409;

const SCHEME = "Trilium-Sync2 ";
const REQUEST_PREFIX = encodeUtf8("trilium-sync2/chunk-request\0");
const SIGNATURE_BYTES = 64;

const authorization = struct<Authorization>({ deviceId: field(1, text), signature: field(2, bytes(SIGNATURE_BYTES)) });
const signedRequest = positional<{ method: string, deviceId: string, chunkId: string, bodyHash: Uint8Array }>({
    method: text, deviceId: text, chunkId: text, bodyHash: bytes()
});

/** Moves the chunks of a device over HTTP. Each request is signed, so it needs no session. */
export function createChunkTransport({ send, deviceId, signingKey, ...algorithms }: ChunkTransportOptions): ChunkTransport {
    const request = async (method: string, chunkId: string, body: Uint8Array) => {
        const signature = await algorithms.crypto.sign(signingKey, getSignedInput(algorithms.hasher, { method, chunkId, body }, deviceId));
        return send({ method, chunkId, authorization: SCHEME + toHex(encode(authorization, { deviceId, signature })), body });
    };
    return {
        async upload(chunkId, data) {
            const { status } = await request(UPLOAD, chunkId, data);
            // The relay already has the chunk, compressed in another way. Each ID is random, so it is the same one.
            if (status !== OK && status !== CONFLICT) {
                throw new ChunkRequestError(status, chunkId);
            }
        },
        async download(chunkId) {
            const { status, body } = await request(DOWNLOAD, chunkId, new Uint8Array());
            if (status !== OK && status !== NOT_FOUND) {
                throw new ChunkRequestError(status, chunkId);
            }

            return status === OK ? body : null;
        }
    };
}

/** Returns the ID of the device that sent a request, or `null` if the request doesn't prove it. */
export async function findRequestAuthor({ crypto, hasher }: { crypto: Crypto, hasher: Hasher }, request: ChunkRequest,
    getSigningKey: (deviceId: string) => Uint8Array | undefined): Promise<string | null> {
    const author = parseAuthorization(request.authorization);
    const key = author && getSigningKey(author.deviceId);
    return key && await crypto.verify(key, author.signature, getSignedInput(hasher, request, author.deviceId)) ? author.deviceId : null;
}

/** The body is signed too, so that nobody can replace a chunk on its way. */
function getSignedInput(hasher: Hasher, { method, chunkId, body }: Omit<ChunkRequest, "authorization">, deviceId: string) {
    return concatBytes(REQUEST_PREFIX, encode(signedRequest, { method, deviceId, chunkId, bodyHash: hasher.sha256(body) }));
}

function parseAuthorization(header = ""): Authorization | null {
    const value = header.slice(SCHEME.length);
    if (!header.startsWith(SCHEME) || !/^([0-9a-f]{2})+$/.test(value)) {
        return null;
    }

    try {
        return decode(authorization, fromHex(value));
    } catch {
        return null;
    }
}
