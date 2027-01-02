import { concatBytes } from "./bytes.js";
import type { Crypto, KeyPair } from "./crypto.js";

/** The part of WebCrypto that is used here, as `tsconfig.lib.json` leaves out its types. */
export interface WebCrypto {
    getRandomValues(bytes: Uint8Array<ArrayBuffer>): unknown;
    subtle: {
        encrypt(algorithm: object, key: object, data: Uint8Array): Promise<ArrayBuffer>;
        decrypt(algorithm: object, key: object, data: Uint8Array): Promise<ArrayBuffer>;
        generateKey(algorithm: object, extractable: boolean, usages: string[]): Promise<unknown>;
        exportKey(format: "raw", key: object): Promise<ArrayBuffer>;
        importKey(format: "raw" | "pkcs8", key: Uint8Array, algorithm: object, extractable: boolean, usages: string[]): Promise<object>;
        deriveBits(algorithm: object, key: object, length: number): Promise<ArrayBuffer>;
        sign(algorithm: object, key: object, data: Uint8Array): Promise<ArrayBuffer>;
        verify(algorithm: object, key: object, signature: Uint8Array, data: Uint8Array): Promise<boolean>;
    };
}

const AES = { name: "AES-GCM" };
const X25519 = { name: "X25519" };
const ED25519 = { name: "Ed25519" };
const SECRET_BITS = 256;
/** The last byte of the identifiers of both algorithms (RFC 8410). */
const X25519_ID = 0x6e;
const ED25519_ID = 0x70;

/** Uses WebCrypto, which needs a secure context in a browser. The private keys can't be exported. */
export function createWebCrypto(webCrypto: WebCrypto): Crypto {
    const { subtle } = webCrypto;
    const generate = async (algorithm: object, usages: string[]): Promise<KeyPair> => {
        const { publicKey, privateKey } = await subtle.generateKey(algorithm, false, usages) as { publicKey: object, privateKey: object };
        return { publicKey: new Uint8Array(await subtle.exportKey("raw", publicKey)), privateKey };
    };
    return {
        getRandomBytes(length) {
            const bytes = new Uint8Array(length);
            webCrypto.getRandomValues(bytes);
            return bytes;
        },
        async encrypt(key, iv, plaintext, additionalData) {
            const aesKey = await subtle.importKey("raw", key, AES, false, [ "encrypt" ]);
            return new Uint8Array(await subtle.encrypt({ ...AES, iv, additionalData }, aesKey, plaintext));
        },
        async decrypt(key, iv, ciphertext, additionalData) {
            const aesKey = await subtle.importKey("raw", key, AES, false, [ "decrypt" ]);
            const plaintext = await nullIfRefused(subtle.decrypt({ ...AES, iv, additionalData }, aesKey, ciphertext));
            return plaintext && new Uint8Array(plaintext);
        },
        generateEncryptionKeys: () => generate(X25519, [ "deriveBits" ]),
        async agree(privateKey, publicKey) {
            const imported = await subtle.importKey("raw", publicKey, X25519, false, []);
            const secret = await nullIfRefused(subtle.deriveBits({ ...X25519, public: imported }, privateKey, SECRET_BITS));
            return secret && new Uint8Array(secret);
        },
        generateSigningKeys: () => generate(ED25519, [ "sign", "verify" ]),
        async sign(privateKey, message) {
            return new Uint8Array(await subtle.sign(ED25519, privateKey, message));
        },
        async verify(publicKey, signature, message) {
            return subtle.verify(ED25519, await subtle.importKey("raw", publicKey, ED25519, false, [ "verify" ]), signature, message);
        }
    };
}

/** Imports the private half of a scope key, which devices receive as 32 bytes. */
export function importEncryptionKey({ subtle }: WebCrypto, privateKey: Uint8Array) {
    return subtle.importKey("pkcs8", toPkcs8(X25519_ID, privateKey), X25519, false, [ "deriveBits" ]);
}

/** Imports the private half of the owner key, which is stored as 32 bytes, encrypted. */
export function importSigningKey({ subtle }: WebCrypto, privateKey: Uint8Array) {
    return subtle.importKey("pkcs8", toPkcs8(ED25519_ID, privateKey), ED25519, false, [ "sign" ]);
}

function toPkcs8(algorithmId: number, privateKey: Uint8Array) {
    return concatBytes(new Uint8Array([ 0x30, 0x2e, 2, 1, 0, 0x30, 5, 6, 3, 0x2b, 0x65, algorithmId, 4, 0x22, 4, 0x20 ]), privateKey);
}

/** WebCrypto throws an `OperationError` for a wrong key, and others for a mistake in the program. */
async function nullIfRefused<T>(operation: Promise<T>) {
    try {
        return await operation;
    } catch (error) {
        if ((error as Error).name === "OperationError") {
            return null;
        }
        throw error;
    }
}
