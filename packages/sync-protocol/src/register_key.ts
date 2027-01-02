import { toHex } from "./bytes.js";
import { type EntityName, formatEntityName, formatRegisterName, type RegisterName } from "./register_name.js";

/** Names an entity for the relay: its home and the entity, 16 bytes each, as lowercase hexadecimal. */
export type EntityHandle = string & { readonly __brand: "EntityHandle" };

/** Names a register for the relay: the handle of its entity and 8 bytes for the field. */
export type RegisterKey = string & { readonly __brand: "RegisterKey" };

/**
 * The hash functions of the host. They are synchronous, unlike encryption and signatures, as a device
 * needs register keys inside database transactions.
 */
export interface Hasher {
    /** @param message is hashed as UTF-8. */
    hmacSha256(key: Uint8Array, message: string): Uint8Array;
    sha256(message: Uint8Array): Uint8Array;
}

const SHA256_BYTES = 32;
const ENTITY_BYTES = 16;
const FIELD_BYTES = 8;
const HEX_PER_BYTE = 2;
const HOME_LENGTH = ENTITY_BYTES * HEX_PER_BYTE;
const HANDLE_LENGTH = 2 * HOME_LENGTH;
const KEY_LENGTH = HANDLE_LENGTH + FIELD_BYTES * HEX_PER_BYTE;

export function computeEntityHandle(hasher: Hasher, nameKey: Uint8Array, entity: EntityName | null): EntityHandle {
    const home = entity && { home: entity.home, type: "note", id: entity.home };
    return (hashName(hasher, nameKey, formatEntityName(home), ENTITY_BYTES)
        + hashName(hasher, nameKey, formatEntityName(entity), ENTITY_BYTES)) as EntityHandle;
}

export function computeRegisterKey(hasher: Hasher, nameKey: Uint8Array, name: RegisterName): RegisterKey {
    return (computeEntityHandle(hasher, nameKey, name.entity)
        + hashName(hasher, nameKey, formatRegisterName(name), FIELD_BYTES)) as RegisterKey;
}

/** Checks the form of a key from another device. Whether it was made from the right name needs the name key. */
export function isRegisterKey(text: string): text is RegisterKey {
    return text.length === KEY_LENGTH && /^[0-9a-f]+$/.test(text);
}

export function getEntityHandle(key: RegisterKey): EntityHandle {
    return key.slice(0, HANDLE_LENGTH) as EntityHandle;
}

/** Returns the handle of the home, which is the handle itself for a note that is its own home. */
export function getHomeHandle(handle: EntityHandle): EntityHandle {
    return handle.slice(0, HOME_LENGTH).repeat(2) as EntityHandle;
}

function hashName(hasher: Hasher, nameKey: Uint8Array, name: string, bytes: number) {
    const hash = hasher.hmacSha256(nameKey, name);
    if (hash.length !== SHA256_BYTES) {
        throw new Error(`An HMAC with SHA-256 has ${SHA256_BYTES} bytes, not ${hash.length}`);
    }

    return toHex(hash.subarray(0, bytes));
}
