/**
 * @module
 *
 * The keyring: the interface that every store of secrets implements, the store of a platform
 * that has none, and the checks of owners, names and values. Consumers use `getKeyring()` and
 * never look behind it.
 */
import type { KeyringErrorCode, KeyringStatus } from "@triliumnext/commons";

import { encodeUtf8 } from "../utils/binary.js";
import { randomString } from "../utils/index.js";

/** What a write expects to find. A write that finds something else changes nothing. */
export interface WriteGuard {
    /**
     * The revision of the item or of the entry of device state: 0 for one that never existed.
     * For an item, 0 also matches one that was removed or does not open.
     */
    revision?: number;
    installation?: string;
}

/**
 * A store of secrets. Every method is asynchronous and runs outside the caller's database
 * transaction. An item is named by an owner and a name, and belongs to the document that
 * `setDocument()` named last.
 */
export interface KeyringProvider {
    getStatus(): KeyringStatus;
    /** Names the document of the open database. `null` announces a replacement of the database. */
    setDocument(documentId: string | null): Promise<void>;
    /** The value, or `null` for an item that does not exist or does not open. */
    get(owner: string, name: string): Promise<string | null>;
    /** The number of writes of the item, 0 for one that never existed. */
    getRevision(owner: string, name: string): Promise<number>;
    set(owner: string, name: string, value: string, guard?: WriteGuard): Promise<void>;
    has(owner: string, name: string): Promise<boolean>;
    /** Removes an item. Answers whether one was there. */
    delete(owner: string, name: string, guard?: WriteGuard): Promise<boolean>;
    getNames(owner: string): Promise<string[]>;
    /** The owners that start with `prefix` and have an item that opens. */
    getOwners(prefix: string): Promise<string[]>;
    /** Removes every item of an owner, in the installation that the caller names. */
    deleteOwner(owner: string, installation: string): Promise<void>;
    /** A small value of the device that belongs to no document, or `null`. */
    getDeviceState(name: string): Promise<string | null>;
    getDeviceStateRevision(name: string): Promise<number>;
    /** Sets an entry of device state, or removes it with `null`. */
    setDeviceState(name: string, value: string | null, guard?: WriteGuard): Promise<void>;
    /**
     * Removes everything, in the installation that the caller names, and starts another one. Then
     * raises `KEYRING_INSTALLATION_CHANGED`, since no database opens after a reset.
     */
    reset(installation: string): Promise<void>;
}

/** An error of the keyring. Its message is the code alone, never a value, a path or a name. */
export class KeyringError extends Error {

    constructor(readonly code: KeyringErrorCode) {
        super(code);
        this.name = "KeyringError";
    }

}

/** The largest value of an item, in bytes of UTF-8. */
export const MAX_VALUE_BYTES = 64 * 1024;

/** Letters, digits, `_`, `.`, `:` and `-`, up to 128 characters. */
const OWNER_OR_NAME = /^[A-Za-z0-9_.:-]{1,128}$/;

/** Whether a text can be an owner, a name or the name of an entry of device state. */
export function isIdentifier(text: unknown): text is string {
    return typeof text === "string" && OWNER_OR_NAME.test(text);
}

/**
 * Checks an owner, a name or the name of an entry of device state.
 *
 * @throws KeyringError `invalid-input`.
 */
export function checkIdentifier(text: unknown): string {
    if (!isIdentifier(text)) {
        throw new KeyringError("invalid-input");
    }
    return text;
}

/**
 * Checks the value of an item.
 *
 * @throws KeyringError `invalid-input` for a value that is not a string, `too-large` above
 *         {@link MAX_VALUE_BYTES}.
 */
export function checkValue(value: unknown): string {
    if (typeof value !== "string") {
        throw new KeyringError("invalid-input");
    }
    if (value.length > MAX_VALUE_BYTES || encodeUtf8(value).length > MAX_VALUE_BYTES) {
        throw new KeyringError("too-large");
    }
    return value;
}

/**
 * The store of a platform without a keyring, such as standalone and mobile. `setDocument()` accepts
 * any document; every other method rejects with `unavailable`.
 */
export function createUnavailableKeyring(): KeyringProvider {
    const installation = randomString(16);
    const refuse = () => Promise.reject(new KeyringError("unavailable"));
    return {
        getStatus: () => ({ state: "unavailable", store: "unavailable", installation }),
        setDocument: () => Promise.resolve(),
        get: refuse,
        getRevision: refuse,
        set: refuse,
        has: refuse,
        delete: refuse,
        getNames: refuse,
        getOwners: refuse,
        deleteOwner: refuse,
        getDeviceState: refuse,
        getDeviceStateRevision: refuse,
        setDeviceState: refuse,
        reset: refuse
    };
}

let keyring: KeyringProvider | null = null;

/** Sets the store of this platform. Without a call, the keyring is the unavailable store. */
export function initKeyring(provider: KeyringProvider) {
    keyring = provider;
}

export function getKeyring(): KeyringProvider {
    keyring ??= createUnavailableKeyring();
    return keyring;
}
