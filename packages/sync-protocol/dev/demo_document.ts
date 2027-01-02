import { createHash, createHmac, generateKeyPairSync, type KeyObject, randomBytes, webcrypto } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { createWebCrypto, type Hasher, importEncryptionKey, type KeyPair, type WebCrypto } from "../src/index.js";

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
    /** The public half of the signing key of each device. */
    devices: Record<string, string>;
}

export interface DemoDocument {
    nameKey: Uint8Array;
    scopeKeys: KeyPair;
    addDevice(deviceId: string, signingKey: Uint8Array): void;
    getSigningKey(deviceId: string): Uint8Array | undefined;
}

/**
 * Takes the place of pairing: each device reads the keys from a file, and adds itself to it. Whoever
 * can read the file can read the document.
 */
export async function openDemoDocument(path: string): Promise<DemoDocument> {
    if (!existsSync(path)) {
        write(path, createDocument());
    }

    const { nameKey, scopePublicKey, scopePrivateKey } = read(path);
    return {
        nameKey: fromHex(nameKey),
        scopeKeys: { publicKey: fromHex(scopePublicKey), privateKey: await importEncryptionKey(nodeCrypto, fromHex(scopePrivateKey)) },
        addDevice(deviceId, signingKey) {
            const file = read(path);
            write(path, { ...file, devices: { ...file.devices, [deviceId]: Buffer.from(signingKey).toString("hex") } });
        },
        getSigningKey(deviceId) {
            const key = read(path).devices[deviceId];
            return key === undefined ? undefined : fromHex(key);
        }
    };
}

function createDocument(): DocumentFile {
    const { publicKey, privateKey } = generateKeyPairSync("x25519");
    return {
        nameKey: randomBytes(32).toString("hex"),
        scopePublicKey: getLastBytes(publicKey, "spki"),
        scopePrivateKey: getLastBytes(privateKey, "pkcs8"),
        devices: {}
    };
}

/** Both formats end with the 32 bytes of the key. */
function getLastBytes(key: KeyObject, type: "spki" | "pkcs8") {
    return key.export({ format: "der", type } as { format: "der", type: "spki" }).subarray(-32).toString("hex");
}

function read(path: string): DocumentFile {
    return JSON.parse(readFileSync(path, "utf8"));
}

function write(path: string, file: DocumentFile) {
    writeFileSync(path, JSON.stringify(file), { mode: 0o600 });
}

function fromHex(hex: string) {
    return new Uint8Array(Buffer.from(hex, "hex"));
}
