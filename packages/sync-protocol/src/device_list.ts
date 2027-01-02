import { compareBytes, concatBytes, encodeUtf8, toHex } from "./bytes.js";
import { bytes, encode, positional, text } from "./codec.js";
import type { Crypto, PrivateKey } from "./crypto.js";
import { CHALLENGE_BYTES, encodeDeviceRecord } from "./wire_format.js";

/** What an entry of the list of devices says. */
export type DeviceRecord = DeviceAddition | DeviceRevocation;

interface DeviceAction {
    deviceId: string;
    /** The device on which the user did this. */
    author: string;
    /** In milliseconds since 1970. */
    time: number;
}

export interface DeviceAddition extends DeviceAction {
    type: "added";
    /** Ed25519, for the changes of the device and for signing in. */
    signingKey: Uint8Array;
    /** X25519, for the keys that other devices send to it. */
    encryptionKey: Uint8Array;
}

/** It is final, as a device that returns gets a new ID. */
export interface DeviceRevocation extends DeviceAction {
    type: "revoked";
}

/** A record with the signature of the owner key. */
export interface DeviceEntry {
    /** The bytes that were signed. They are kept as they are, like those of a change. */
    signedPart: Uint8Array;
    record: DeviceRecord;
    signature: Uint8Array;
}

/** Keeps the entries of a document. The `DeviceList` has checked each one. */
export interface DeviceStore {
    getEntries(): readonly DeviceEntry[];
    /** Adds all entries, or none. */
    addEntries(entries: readonly DeviceEntry[]): void;
}

/** The owner key didn't sign the entry, or the entry contradicts another one. */
export class InvalidEntryError extends Error {}

/**
 * The devices of a document. The relay and each device have a copy, and none of them trusts that of
 * another: an entry counts only if the owner key signed it. The entries are a set without an order, so
 * that two copies can always be merged, also after a relay was restored from a backup.
 */
export class DeviceList {
    /** @param ownerKey is the public half. */
    constructor(private readonly store: DeviceStore, private readonly crypto: Crypto, private readonly ownerKey: Uint8Array) {}

    getEntries() {
        return this.store.getEntries();
    }

    /** Returns the key also for a revoked device, as its earlier changes stay valid. */
    getSigningKey(deviceId: string) {
        return findAddition(this.store.getEntries(), deviceId)?.signingKey;
    }

    getRevocation(deviceId: string) {
        return this.store.getEntries().map(({ record }) => record)
            .find((record): record is DeviceRevocation => record.type === "revoked" && record.deviceId === deviceId);
    }

    /** Adds entries of others, and returns those that are new. Throws `InvalidEntryError`, and adds none, if one is invalid. */
    async add(entries: readonly DeviceEntry[]): Promise<DeviceEntry[]> {
        for (const { signedPart, signature, record } of this.findUnknown(entries)) {
            if (!await this.crypto.verify(this.ownerKey, signature, concatBytes(ENTRY_PREFIX, signedPart))) {
                throw new InvalidEntryError(`The owner key didn't sign the entry for the device ${record.deviceId}`);
            }
        }

        // Another call can have added some of them during the verification.
        const added = this.findUnknown(entries);
        const all = [ ...this.store.getEntries(), ...added ];
        for (const { record } of added) {
            if (record.type === "added" && !hasSameKeys(record, findAddition(all, record.deviceId))) {
                throw new InvalidEntryError(`The device ${record.deviceId} is already in the list with another key`);
            }
        }

        if (added.length > 0) {
            this.store.addEntries(added);
        }
        return added;
    }

    private findUnknown(entries: readonly DeviceEntry[]) {
        const known = new Set(this.store.getEntries().map(getEntryId));
        return entries.filter((entry) => {
            const id = getEntryId(entry);
            const isNew = !known.has(id);
            known.add(id);
            return isNew;
        });
    }
}

/** The store of a list in memory, for tests and development. */
export class MemoryDeviceStore implements DeviceStore {
    private readonly entries: DeviceEntry[] = [];

    getEntries() {
        return this.entries;
    }

    addEntries(entries: readonly DeviceEntry[]) {
        this.entries.push(...entries);
    }
}

/** Creates an entry of the list. The user approves it by opening the owner key. */
export async function signDeviceRecord(crypto: Crypto, ownerKey: PrivateKey, record: DeviceRecord): Promise<DeviceEntry> {
    const signedPart = encodeDeviceRecord(record);
    return { signedPart, record, signature: await crypto.sign(ownerKey, concatBytes(ENTRY_PREFIX, signedPart)) };
}

/** Identifies an entry. Two entries with the same meaning are different if they were signed separately. */
export function getEntryId({ signedPart }: DeviceEntry) {
    return toHex(signedPart);
}

/** Proves to a relay that a device holds the key of its entry in the list. */
export function signChallenge(crypto: Crypto, signingKey: PrivateKey, deviceId: string, challenge: Uint8Array) {
    return crypto.sign(signingKey, getSignInInput(deviceId, challenge));
}

export function verifyChallenge(crypto: Crypto, signingKey: Uint8Array, deviceId: string, challenge: Uint8Array, signature: Uint8Array) {
    return crypto.verify(signingKey, signature, getSignInInput(deviceId, challenge));
}

const ENTRY_PREFIX = encodeUtf8("trilium-sync2/device\0");
const SIGN_IN_PREFIX = encodeUtf8("trilium-sync2/sign-in\0");

const signInInput = positional<{ deviceId: string, challenge: Uint8Array }>({ deviceId: text, challenge: bytes(CHALLENGE_BYTES) });

function getSignInInput(deviceId: string, challenge: Uint8Array) {
    return concatBytes(SIGN_IN_PREFIX, encode(signInInput, { deviceId, challenge }));
}

function findAddition(entries: readonly DeviceEntry[], deviceId: string) {
    return entries.map(({ record }) => record)
        .find((record): record is DeviceAddition => record.type === "added" && record.deviceId === deviceId);
}

function hasSameKeys(a: DeviceAddition, b: DeviceAddition | undefined) {
    return b !== undefined && compareBytes(a.signingKey, b.signingKey) === 0 && compareBytes(a.encryptionKey, b.encryptionKey) === 0;
}
