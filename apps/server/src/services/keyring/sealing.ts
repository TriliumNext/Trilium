/**
 * @module
 *
 * The cryptography of the sealed table: subkeys of the data key, the AES-256-GCM seal of items and
 * of a wrapped key, and the tag of the device state. Every function is pure apart from the random
 * nonce, which a caller can pass.
 */
import crypto from "crypto";

export const DATA_KEY_BYTES = 32;
export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;
/** The first byte of a sealed item: its format. */
export const ITEM_FORMAT = 1;

export const ITEM_KEY_LABEL = "trilium:keyring:v1:item";
export const STATE_KEY_LABEL = "trilium:keyring:v1:state";

/** A 32-byte subkey of the data key: HKDF-SHA256 with an empty salt and the label as info. */
export function deriveSubkey(dataKey: Buffer, label: string): Buffer {
    return Buffer.from(crypto.hkdfSync("sha256", dataKey, Buffer.alloc(0), label, DATA_KEY_BYTES));
}

/** The parts of a seal's associated data, each with its length in four bytes in front. */
export function encodeParts(parts: (string | Buffer)[]): Buffer {
    const chunks: Buffer[] = [];
    for (const part of parts) {
        const bytes = typeof part === "string" ? Buffer.from(part, "utf-8") : part;
        const length = Buffer.alloc(4);
        length.writeUInt32BE(bytes.length);
        chunks.push(length, bytes);
    }
    return Buffer.concat(chunks);
}

/** Seals `plaintext` under `key` with AES-256-GCM: the nonce, the ciphertext and the tag. */
export function seal(key: Buffer, plaintext: Buffer, associatedData: Buffer,
    nonce: Buffer = crypto.randomBytes(NONCE_BYTES)): Buffer {
    const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(associatedData);
    const cipherText = Buffer.concat([ cipher.update(plaintext), cipher.final() ]);
    return Buffer.concat([ nonce, cipherText, cipher.getAuthTag() ]);
}

/** Opens what {@link seal} wrote, or answers `null` for any change to it or its data. */
export function open(key: Buffer, sealed: Buffer, associatedData: Buffer): Buffer | null {
    if (sealed.length < NONCE_BYTES + TAG_BYTES) {
        return null;
    }
    const nonce = sealed.subarray(0, NONCE_BYTES);
    const cipherText = sealed.subarray(NONCE_BYTES, sealed.length - TAG_BYTES);
    const tag = sealed.subarray(sealed.length - TAG_BYTES);
    try {
        const decipher = crypto.createDecipheriv("aes-256-gcm", key, nonce,
            { authTagLength: TAG_BYTES });
        decipher.setAAD(associatedData);
        decipher.setAuthTag(tag);
        return Buffer.concat([ decipher.update(cipherText), decipher.final() ]);
    } catch {
        return null;
    }
}

/** What an item's seal authenticates besides its value. */
export interface ItemBinding {
    keyId: string;
    documentId: string;
    owner: string;
    name: string;
}

/** The `value` of a row: the format byte, then the seal of the value under the item key. */
export function sealItem(itemKey: Buffer, binding: ItemBinding, value: string, nonce?: Buffer) {
    const format = Buffer.from([ ITEM_FORMAT ]);
    const sealed = seal(itemKey, Buffer.from(value, "utf-8"), itemData(format, binding), nonce);
    return Buffer.concat([ format, sealed ]);
}

/** The value of a row, or `null` for another format, binding or key, or any changed byte. */
export function openItem(itemKey: Buffer, binding: ItemBinding, row: Buffer): string | null {
    if (row.length < 1 || row[0] !== ITEM_FORMAT) {
        return null;
    }
    const format = row.subarray(0, 1);
    return open(itemKey, row.subarray(1), itemData(format, binding))?.toString("utf-8") ?? null;
}

/** The HMAC-SHA256 of a text under the state key, in base64. */
export function tagText(stateKey: Buffer, text: string): string {
    return crypto.createHmac("sha256", stateKey).update(text, "utf-8").digest("base64");
}

/** Whether `tag` is the tag of `text`, compared in constant time. */
export function isTagOf(stateKey: Buffer, text: string, tag: string): boolean {
    const expected = Buffer.from(tagText(stateKey, text), "base64");
    const actual = Buffer.from(tag, "base64");
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

function itemData(format: Buffer, { keyId, documentId, owner, name }: ItemBinding) {
    return encodeParts([ format, keyId, documentId, owner, name ]);
}
