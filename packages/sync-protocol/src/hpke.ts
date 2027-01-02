import { concatBytes, encodeUtf8 } from "./bytes.js";
import type { Crypto, KeyPair } from "./crypto.js";
import type { Hasher } from "./register_key.js";

/**
 * HPKE (RFC 9180), which encrypts something for the holder of a private key. Only the base mode is
 * here, with X25519, HKDF-SHA256 and AES-256-GCM.
 */
export interface HpkeSender {
    /** Made for this sender only. The recipient needs it to compute the same secret. */
    ephemeralKey: Uint8Array;
    /** @param index must be another one for each call, or both values could be read. */
    seal(index: number, plaintext: Uint8Array): Promise<Uint8Array>;
}

export interface HpkeRecipient {
    /** Returns `null` if the ciphertext was made with another key, `info` or index. */
    open(index: number, ciphertext: Uint8Array): Promise<Uint8Array | null>;
}

interface Algorithms {
    crypto: Crypto;
    hasher: Hasher;
}

const KEM_SUITE = concatBytes(encodeUtf8("KEM"), toUint16(0x20));
const HPKE_SUITE = concatBytes(encodeUtf8("HPKE"), toUint16(0x20), toUint16(1), toUint16(2));
const VERSION = encodeUtf8("HPKE-v1");
const BASE_MODE = new Uint8Array([ 0 ]);
const EMPTY = new Uint8Array();
/** HKDF uses zeros for a salt that is empty. */
const NO_SALT = new Uint8Array(32);
const KEY_BYTES = 32;
const NONCE_BYTES = 12;

/** @param info is what both sides know of the purpose. With another one, nothing can be opened. */
export async function createHpkeSender(algorithms: Algorithms, publicKey: Uint8Array, info: Uint8Array): Promise<HpkeSender> {
    const { crypto, hasher } = algorithms;
    const ephemeral = await crypto.generateEncryptionKeys();
    const secret = await crypto.agree(ephemeral.privateKey, publicKey);
    if (!secret) {
        throw new Error("The public key of the recipient is invalid");
    }

    const { key, baseNonce } = deriveKey(hasher, secret, ephemeral.publicKey, publicKey, info);
    return {
        ephemeralKey: ephemeral.publicKey,
        seal: (index, plaintext) => crypto.encrypt(key, getNonce(baseNonce, index), plaintext, EMPTY)
    };
}

/** Returns `null` if the ephemeral key is invalid. */
export async function createHpkeRecipient({ crypto, hasher }: Algorithms, pair: KeyPair, ephemeralKey: Uint8Array,
    info: Uint8Array): Promise<HpkeRecipient | null> {
    const secret = await crypto.agree(pair.privateKey, ephemeralKey);
    if (!secret) {
        return null;
    }

    const { key, baseNonce } = deriveKey(hasher, secret, ephemeralKey, pair.publicKey, info);
    return {
        open: (index, ciphertext) => crypto.decrypt(key, getNonce(baseNonce, index), ciphertext, EMPTY)
    };
}

/** `ExtractAndExpand()` and `KeySchedule()` of the RFC. The labels are those of the RFC too. */
function deriveKey(hasher: Hasher, agreed: Uint8Array, ephemeralKey: Uint8Array, publicKey: Uint8Array, info: Uint8Array) {
    const extract = (suite: Uint8Array, salt: Uint8Array, label: string, input: Uint8Array) =>
        hasher.hmacSha256(salt, concatBytes(VERSION, suite, encodeUtf8(label), input));
    // One block of HKDF is enough, as nothing here is longer than a hash.
    const expand = (suite: Uint8Array, secret: Uint8Array, label: string, context: Uint8Array, length: number) =>
        hasher.hmacSha256(secret, concatBytes(toUint16(length), VERSION, suite, encodeUtf8(label), context, new Uint8Array([ 1 ]))).slice(0, length);

    const extracted = extract(KEM_SUITE, NO_SALT, "eae_prk", agreed);
    const sharedSecret = expand(KEM_SUITE, extracted, "shared_secret", concatBytes(ephemeralKey, publicKey), KEY_BYTES);
    const context = concatBytes(BASE_MODE, extract(HPKE_SUITE, NO_SALT, "psk_id_hash", EMPTY), extract(HPKE_SUITE, NO_SALT, "info_hash", info));
    const secret = extract(HPKE_SUITE, sharedSecret, "secret", EMPTY);
    return {
        key: expand(HPKE_SUITE, secret, "key", context, KEY_BYTES),
        baseNonce: expand(HPKE_SUITE, secret, "base_nonce", context, NONCE_BYTES)
    };
}

function getNonce(baseNonce: Uint8Array, index: number) {
    const nonce = baseNonce.slice();
    for (let position = nonce.length - 1, rest = index; rest > 0; position--, rest = Math.floor(rest / 256)) {
        nonce[position] ^= rest % 256;
    }

    return nonce;
}

function toUint16(value: number) {
    return new Uint8Array([ value >> 8, value & 255 ]);
}
