import { createHash, createHmac, generateKeyPairSync, type KeyObject, randomBytes, webcrypto } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { createWebCrypto, type Hasher, importEncryptionKey, importSigningKey, type KeyPair, type WebCrypto } from "../src/index.js";

const nodeCrypto = webcrypto as unknown as WebCrypto;
export const crypto = createWebCrypto(nodeCrypto);
export const hasher: Hasher = {
    hmacSha256: (key, message) => new Uint8Array(createHmac("sha256", key).update(message).digest()),
    sha256: (message) => new Uint8Array(createHash("sha256").update(message).digest())
};

/** The single scope of the document. */
export const SCOPE = { scope: "root", generation: 1 };

/** What the devices of a document share, as hexadecimal text. The relay must never see it. */
interface DocumentFile {
    nameKey: string;
    scopePublicKey: string;
    scopePrivateKey: string;
    ownerPublicKey: string;
    /** Trilium will store it only encrypted with the password. */
    ownerPrivateKey: string;
}

export interface DemoDocument {
    nameKey: Uint8Array;
    scopeKeys: KeyPair;
    ownerKeys: KeyPair;
}

/**
 * Takes the place of pairing: each device reads the keys from a file. With the owner key, it adds
 * itself to the list of devices. Whoever can read the file can read the document.
 */
export async function openDemoDocument(path: string): Promise<DemoDocument> {
    if (!existsSync(path)) {
        writeFileSync(path, JSON.stringify(createDocument()), { mode: 0o600 });
    }

    const file: DocumentFile = JSON.parse(readFileSync(path, "utf8"));
    return {
        nameKey: fromHex(file.nameKey),
        scopeKeys: { publicKey: fromHex(file.scopePublicKey), privateKey: await importEncryptionKey(nodeCrypto, fromHex(file.scopePrivateKey)) },
        ownerKeys: { publicKey: fromHex(file.ownerPublicKey), privateKey: await importSigningKey(nodeCrypto, fromHex(file.ownerPrivateKey)) }
    };
}

function createDocument(): DocumentFile {
    const scopeKeys = generateKeyPairSync("x25519");
    const ownerKeys = generateKeyPairSync("ed25519");
    return {
        nameKey: randomBytes(32).toString("hex"),
        scopePublicKey: getLastBytes(scopeKeys.publicKey, "spki"),
        scopePrivateKey: getLastBytes(scopeKeys.privateKey, "pkcs8"),
        ownerPublicKey: getLastBytes(ownerKeys.publicKey, "spki"),
        ownerPrivateKey: getLastBytes(ownerKeys.privateKey, "pkcs8")
    };
}

/** Both formats end with the 32 bytes of the key. */
function getLastBytes(key: KeyObject, type: "spki" | "pkcs8") {
    return key.export({ format: "der", type } as { format: "der", type: "spki" }).subarray(-32).toString("hex");
}

function fromHex(hex: string) {
    return new Uint8Array(Buffer.from(hex, "hex"));
}
