/**
 * @module
 *
 * The protectors of the data key: `file` keeps it in the key file, `password` wraps it under a key
 * that scrypt derives from a password of the environment, and `os` has the keyring of the
 * operating system seal it. Also reads the keyring's variables from the environment.
 */
import {
    KEYRING_PROTECTORS,
    type KeyringLockReason,
    type KeyringProtectorName
} from "@triliumnext/commons";
import crypto from "crypto";
import fs from "fs";
import { promisify } from "util";

import {
    decodeBase64,
    KEY_FILE_VERSION,
    type KdfParameters,
    type KeyFile,
    type ProtectedKey
} from "./key_file.js";
import { DATA_KEY_BYTES, encodeParts, open, seal } from "./sealing.js";

export const PASSWORD_VARIABLE = "TRILIUM_KEYRING_PASSWORD";
export const PREVIOUS_PASSWORD_VARIABLE = "TRILIUM_KEYRING_PASSWORD_PREVIOUS";
export const PROTECTOR_VARIABLE = "TRILIUM_KEYRING_PROTECTOR";
export const MIN_PASSWORD_LENGTH = 8;

/** The parameters of scrypt for a new wrap of the key. */
export interface KdfSettings {
    N: number;
    r: number;
    p: number;
}

export const DEFAULT_KDF: KdfSettings = { N: 131072, r: 8, p: 1 };

const scrypt = promisify(crypto.scrypt) as (password: string, salt: Buffer, keyLength: number,
    options: crypto.ScryptOptions) => Promise<Buffer>;

/** The keyring's variables, read once at start. */
export interface KeyringEnvironment {
    password: string | null;
    previousPassword: string | null;
    /** The protector that `TRILIUM_KEYRING_PROTECTOR` asks to change to. */
    protector: KeyringProtectorName | null;
    /** Why the variables cannot be used, which locks the keyring. */
    reason: Extract<KeyringLockReason, "configuration" | "password-weak"> | null;
}

/** The keyring of the operating system, which the desktop app registers. */
export interface OsKeyProtector {
    isAvailable(): Promise<boolean>;
    seal(text: string): Promise<Buffer>;
    /** @throws when the blob does not open in this account. */
    open(blob: Buffer): Promise<{ text: string; shouldReEncrypt: boolean }>;
}

/** What protecting and opening a key need besides the key file. */
export interface ProtectorContext {
    environment: KeyringEnvironment;
    osProtector?: OsKeyProtector;
    kdf: KdfSettings;
}

export type OpenedKey =
    | { key: Buffer; isOpenedWithPrevious: boolean; shouldReEncrypt: boolean }
    | { reason: KeyringLockReason };

/**
 * Reads the keyring's variables, the password ones from the environment or from the file that
 * the `_FILE` variable names. Removes the two variables that hold a password from `env`, so that
 * no child process inherits them.
 */
export function readKeyringEnvironment(
    env: Record<string, string | undefined> = process.env
): KeyringEnvironment {
    const current = readPassword(env, PASSWORD_VARIABLE);
    const previous = readPassword(env, PREVIOUS_PASSWORD_VARIABLE);
    delete env[PASSWORD_VARIABLE];
    delete env[PREVIOUS_PASSWORD_VARIABLE];

    const protectorName = env[PROTECTOR_VARIABLE] || null;
    const protector = KEYRING_PROTECTORS.find((name) => name === protectorName) ?? null;

    let reason: KeyringEnvironment["reason"] = null;
    if (!current.isValid || !previous.isValid || protector !== protectorName) {
        reason = "configuration";
    } else if (current.value !== null && [ ...current.value ].length < MIN_PASSWORD_LENGTH) {
        reason = "password-weak";
    }
    return { password: current.value, previousPassword: previous.value, protector, reason };
}

/**
 * The protector of a new key, and the one that a start moves an opened key to: the one that
 * `TRILIUM_KEYRING_PROTECTOR` names where it can be used, else `password` when one is set, else
 * `os` where the operating system has a keyring, else `file`.
 */
export function chooseProtector(
    environment: KeyringEnvironment,
    isOsAvailable: boolean
): KeyringProtectorName {
    const { protector, password } = environment;
    if ((protector === "password" && password !== null) || (protector === "os" && isOsAvailable)
        || protector === "file") {
        return protector;
    }
    if (password !== null) {
        return "password";
    }
    return isOsAvailable ? "os" : "file";
}

/** Protects a data key, for a key file of `keyId`. */
export async function protectKey(
    protector: KeyringProtectorName,
    dataKey: Buffer,
    keyId: string,
    context: ProtectorContext
): Promise<ProtectedKey> {
    switch (protector) {
        case "file":
            return { protector: "file", key: dataKey.toString("base64") };
        case "password": {
            const kdf: KdfParameters = {
                name: "scrypt", ...context.kdf, salt: crypto.randomBytes(16).toString("base64")
            };
            const wrappingKey = await derivePasswordKey(requirePassword(context), kdf);
            try {
                const wrapped = seal(wrappingKey, dataKey, passwordHeader(keyId, kdf));
                return { protector: "password", kdf, wrappedKey: wrapped.toString("base64") };
            } finally {
                wrappingKey.fill(0);
            }
        }
        case "os": {
            const osProtector = requireOsProtector(context);
            const blob = await osProtector.seal(JSON.stringify({
                keyId, key: dataKey.toString("base64")
            }));
            return { protector: "os", wrappedKey: blob.toString("base64") };
        }
    }
}

/** Opens the data key of a key file with its own protector. */
export async function openKey(file: KeyFile, context: ProtectorContext): Promise<OpenedKey> {
    switch (file.protector) {
        case "file":
            return {
                key: Buffer.from(file.key, "base64"), isOpenedWithPrevious: false,
                shouldReEncrypt: false
            };
        case "password":
            return await openWithPassword(file, context.environment);
        case "os":
            return await openWithOs(file, context.osProtector);
    }
}

/** The key that scrypt derives from a password, with a memory limit that fits the parameters. */
export async function derivePasswordKey(password: string, kdf: KdfParameters): Promise<Buffer> {
    const maxmem = Math.ceil(128 * kdf.N * kdf.r * 1.25);
    return await scrypt(password, Buffer.from(kdf.salt, "base64"), DATA_KEY_BYTES,
        { N: kdf.N, r: kdf.r, p: kdf.p, maxmem });
}

/** What the wrap of a password key authenticates: every field of the header of the file. */
export function passwordHeader(keyId: string, kdf: KdfParameters): Buffer {
    return encodeParts([
        String(KEY_FILE_VERSION), keyId, "sealed-table", "password", kdf.name, String(kdf.N),
        String(kdf.r), String(kdf.p), kdf.salt
    ]);
}

/** One line break at the end of a password file is dropped. */
function readPassword(env: Record<string, string | undefined>, variable: string) {
    const direct = env[variable] || null;
    const filePath = env[`${variable}_FILE`] || null;
    if (direct !== null && filePath !== null) {
        return { value: null, isValid: false };
    }
    if (filePath === null) {
        return { value: direct, isValid: true };
    }
    try {
        return { value: fs.readFileSync(filePath, "utf-8").replace(/\r?\n$/, ""), isValid: true };
    } catch {
        return { value: null, isValid: false };
    }
}

async function openWithPassword(
    file: Extract<KeyFile, { protector: "password" }>,
    environment: KeyringEnvironment
): Promise<OpenedKey> {
    if (environment.password === null) {
        return { reason: "password-missing" };
    }
    const current = await unwrapWithPassword(file, environment.password);
    if (current) {
        return { key: current, isOpenedWithPrevious: false, shouldReEncrypt: false };
    }
    const previous = environment.previousPassword === null
        ? null
        : await unwrapWithPassword(file, environment.previousPassword);
    return previous
        ? { key: previous, isOpenedWithPrevious: true, shouldReEncrypt: false }
        : { reason: "password-wrong" };
}

async function unwrapWithPassword(
    file: Extract<KeyFile, { protector: "password" }>,
    password: string
): Promise<Buffer | null> {
    const wrappingKey = await derivePasswordKey(password, file.kdf);
    try {
        return open(wrappingKey, Buffer.from(file.wrappedKey, "base64"),
            passwordHeader(file.keyId, file.kdf));
    } finally {
        wrappingKey.fill(0);
    }
}

async function openWithOs(
    file: Extract<KeyFile, { protector: "os" }>,
    osProtector: OsKeyProtector | undefined
): Promise<OpenedKey> {
    if (!osProtector || !await osProtector.isAvailable()) {
        return { reason: "os-keyring" };
    }
    try {
        const { text, shouldReEncrypt } = await osProtector.open(
            Buffer.from(file.wrappedKey, "base64"));
        const sealed = JSON.parse(text) as { keyId?: unknown; key?: unknown };
        const key = decodeBase64(sealed.key);
        if (sealed.keyId !== file.keyId || !key || key.length !== DATA_KEY_BYTES) {
            return { reason: "os-keyring" };
        }
        return { key, isOpenedWithPrevious: false, shouldReEncrypt };
    } catch {
        return { reason: "os-keyring" };
    }
}

function requirePassword(context: ProtectorContext): string {
    if (context.environment.password === null) {
        throw new Error("The keyring has no password to protect its key with.");
    }
    return context.environment.password;
}

function requireOsProtector(context: ProtectorContext): OsKeyProtector {
    if (!context.osProtector) {
        throw new Error("The keyring of the operating system is not registered.");
    }
    return context.osProtector;
}
