"use strict";

import dataEncryptionService from "./encryption/data_encryption";

let dataKey: Uint8Array | null = null;
/** Incremented by every lock, so that an unlock started before one can tell. */
let lockGeneration = 0;

function setDataKey(decryptedDataKey: Uint8Array) {
    dataKey = Uint8Array.from(decryptedDataKey);
}

export function getDataKey() {
    return dataKey;
}

export function resetDataKey() {
    dataKey = null;
    lockGeneration++;
}

/**
 * Identifies the locks so far. An unlock reads it before deriving the key and installs the key
 * only if it is unchanged, so a lock during the derivation is not undone.
 */
export function getLockGeneration() {
    return lockGeneration;
}

export function isProtectedSessionAvailable() {
    return !!dataKey;
}

function encrypt(plainText: string | Uint8Array) {
    const dataKey = getDataKey();
    if (plainText === null || dataKey === null) {
        return null;
    }

    return dataEncryptionService.encrypt(dataKey, plainText);
}

function decrypt(cipherText: string | Uint8Array): Uint8Array | null {
    const dataKey = getDataKey();
    if (cipherText === null || dataKey === null) {
        return null;
    }

    return dataEncryptionService.decrypt(dataKey, cipherText) || null;
}

function decryptString(cipherText: string | Uint8Array): string | null {
    const dataKey = getDataKey();
    if (dataKey === null) {
        return null;
    }
    return dataEncryptionService.decryptString(dataKey, cipherText);
}

let lastProtectedSessionOperationDate: number | null = null;

function touchProtectedSession() {
    if (isProtectedSessionAvailable()) {
        lastProtectedSessionOperationDate = Date.now();
    }
}

export function getLastProtectedSessionOperationDate() {
    return lastProtectedSessionOperationDate;
}

export default {
    setDataKey,
    resetDataKey,
    getLockGeneration,
    isProtectedSessionAvailable,
    encrypt,
    decrypt,
    decryptString,
    touchProtectedSession,
    getLastProtectedSessionOperationDate
};
