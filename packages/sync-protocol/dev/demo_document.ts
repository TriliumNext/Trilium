import { createHash, createHmac, generateKeyPairSync, type KeyObject, randomBytes, webcrypto } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";

import {
    type Compressor, createWebCrypto, type DeviceEntry, type DocumentKeys, EMPTY_STATE_HASH, type Hasher, type Invitation, Joiner, type JoinerStatus, type KeyPair, type PrivateKey, signDeviceRecord,
    type WebCrypto
} from "../src/index.js";
import { connectWebSocket } from "./web_socket.js";

export const nodeCrypto = webcrypto as unknown as WebCrypto;
export const crypto = createWebCrypto(nodeCrypto);
export const hasher: Hasher = {
    hmacSha256: (key, message) => new Uint8Array(createHmac("sha256", key).update(message).digest()),
    sha256: (message) => new Uint8Array(createHash("sha256").update(message).digest())
};

export const compressor: Compressor = {
    deflate: (data) => new Uint8Array(deflateRawSync(data)),
    inflate(data, size) {
        try {
            const result = new Uint8Array(inflateRawSync(data, { maxOutputLength: Math.max(1, size) }));
            return result.length === size ? result : null;
        } catch {
            return null;
        }
    }
};

/** What a device knows of the document and of itself. */
export interface Membership {
    /** The address of the relay. */
    relay: string;
    deviceId: string;
    signingKeys: KeyPair;
    keys: DocumentKeys;
    /** The entry of the device in the list. */
    entry: DeviceEntry;
    /**
     * Only the first device has it, and can add and revoke others. In Trilium, each device will hold
     * it encrypted with the password.
     */
    ownerKey: PrivateKey | null;
}

/** Creates the document on the relay. The device is its first one. */
export async function createDocument(port: number, deviceId: string): Promise<Membership> {
    const [ signingKeys, encryptionKeys, ownerKeys ] = [
        await crypto.generateSigningKeys(), await crypto.generateEncryptionKeys(), await crypto.generateSigningKeys()
    ];
    const response = await fetch(`http://127.0.0.1:${port}`, { method: "POST", body: Buffer.from(ownerKeys.publicKey).toString("hex") });
    const log = await response.text();
    if (!response.ok) {
        throw new Error(log);
    }

    const scopeKeys = generateKeyPairSync("x25519");
    return {
        relay: `ws://127.0.0.1:${port}`,
        deviceId,
        signingKeys,
        keys: {
            ownerKey: ownerKeys.publicKey,
            nameKey: new Uint8Array(randomBytes(32)),
            scopeKeys: [ {
                scope: "root", generation: 1,
                publicKey: getLastBytes(scopeKeys.publicKey, "spki"), privateKey: getLastBytes(scopeKeys.privateKey, "pkcs8")
            } ],
            log,
            state: { seq: 0, stateHash: EMPTY_STATE_HASH }
        },
        entry: await signDeviceRecord(crypto, ownerKeys.privateKey, {
            type: "added", deviceId, author: deviceId, time: Date.now(), signingKey: signingKeys.publicKey, encryptionKey: encryptionKeys.publicKey
        }),
        ownerKey: ownerKeys.privateKey
    };
}

/** Joins the document of another device. */
export async function joinDocument(invitation: Invitation, deviceId: string, name: string, onStatus: (status: JoinerStatus) => void) {
    const [ signingKeys, encryptionKeys ] = [ await crypto.generateSigningKeys(), await crypto.generateEncryptionKeys() ];
    return new Promise<Membership>((resolve, reject) => {
        let membership: Membership | null = null;
        new Joiner({
            crypto, hasher, invitation, deviceId, signingKeys, encryptionKeys, name, platform: process.platform,
            connect: (handlers) => connectWebSocket(invitation.relay, handlers),
            async save({ entry, ...keys }) {
                membership = { relay: invitation.relay, deviceId, signingKeys, keys, entry, ownerKey: null };
            },
            onStatus(status) {
                onStatus(status);
                if (status.type === "joined" && membership) {
                    resolve(membership);
                } else if (status.type === "failed") {
                    reject(status.error ?? new Error(`The pairing failed: ${status.reason}`));
                }
            }
        }).start();
    });
}

/** Both formats end with the 32 bytes of the key. */
function getLastBytes(key: KeyObject, type: "spki" | "pkcs8") {
    return new Uint8Array(key.export({ format: "der", type } as { format: "der", type: "spki" }).subarray(-32));
}
