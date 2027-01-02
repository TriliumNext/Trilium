import { encodeUtf8, fromHex } from "./bytes.js";
import { array, bytes, encode, integer, positional, text } from "./codec.js";
import type { Hasher, RegisterKey } from "./register_key.js";
import type { AcceptedWrite } from "./replica.js";

/** Returns the number that a register adds to the state hash. */
export type WriteHasher = (key: RegisterKey, write: AcceptedWrite) => Uint8Array;

/** The state hash that a device had after it applied everything up to `seq`. */
export interface StateCheck {
    seq: number;
    stateHash: Uint8Array;
}

/** Another device holds other data at the same position, or its data was altered on the way. */
export class StateMismatchError extends Error {}

const STATE_KEY_LABEL = encodeUtf8("trilium-sync2/state-hash");
export const EMPTY_STATE_HASH = new Uint8Array(32);

/** The value is a list, as a register has none if the device can't read it. */
const hashedWrite = positional<{ registerKey: Uint8Array, seq: number, deviceId: string, clientChangeId: string, value: string[] }>({
    registerKey: bytes(), seq: integer, deviceId: text, clientChangeId: text, value: array(text)
});

/** The hashes cover the values, so they need a key. Without one, the relay could test guesses of short values. */
export function createWriteHasher(hasher: Hasher, nameKey: Uint8Array): WriteHasher {
    const key = hasher.hmacSha256(nameKey, STATE_KEY_LABEL);
    return (registerKey, { seq, deviceId, clientChangeId, value }) => hasher.hmacSha256(key, encode(hashedWrite, {
        registerKey: fromHex(registerKey), seq, deviceId, clientChangeId, value: value === undefined ? [] : [ value ]
    }));
}

/** Adds two numbers of 32 bytes, modulo 2^256. The order in which registers are added has no effect. */
export function addHashes(a: Uint8Array, b: Uint8Array) {
    const sum = new Uint8Array(a.length);
    let carry = 0;
    for (let index = a.length - 1; index >= 0; index--) {
        carry += a[index] + b[index];
        sum[index] = carry;
        carry >>= 8;
    }

    return sum;
}

export function subtractHashes(a: Uint8Array, b: Uint8Array) {
    const difference = new Uint8Array(a.length);
    let borrow = 0;
    for (let index = a.length - 1; index >= 0; index--) {
        const value = a[index] - b[index] - borrow;
        difference[index] = value;
        borrow = value < 0 ? 1 : 0;
    }

    return difference;
}
