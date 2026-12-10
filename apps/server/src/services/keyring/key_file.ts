/**
 * @module
 *
 * The files of the keyring in the data directory: `keyring.json`, which keeps the data key under a
 * protector together with the device state, and `keyring-swap.json`, which records a replacement
 * of the database without the key. Both are written through temporary files of their own names.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";

import { getErrorCode, syncFolder } from "../notifications/delivery_record_file.js";

export const KEY_FILE_NAME = "keyring.json";
export const SWAP_MARKER_NAME = "keyring-swap.json";
export const KEY_FILE_VERSION = 1;

/** The bounds of scrypt that a key file can ask for. */
export const KDF_BOUNDS = {
    minN: 16384, maxN: 1048576, minR: 8, maxR: 16, minP: 1, maxP: 4,
    maxMemoryBytes: 512 * 1024 * 1024
};

const TEMPORARY_FILE = /^keyring(-swap)?\.json\.tmp-[0-9a-f]{16}$/;
const INSTALLATION = /^[A-Za-z0-9]{1,64}$/;
const KEY_ID = /^[A-Za-z0-9]{1,64}$/;
const IDENTIFIER = /^[A-Za-z0-9_.:-]{1,128}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
/** The codes of a file system without hard links, where a key file is created with `wx`. */
const NO_HARD_LINKS = new Set([ "EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS" ]);

export interface KdfParameters {
    name: "scrypt";
    N: number;
    r: number;
    p: number;
    /** 16 bytes, in base64. */
    salt: string;
}

/** The fields of a key file that a protector writes. */
export type ProtectedKey =
    | { protector: "file"; key: string }
    | { protector: "password"; kdf: KdfParameters; wrappedKey: string }
    | { protector: "os"; wrappedKey: string };

export interface StateEntry {
    name: string;
    value: string | null;
    revision: number;
}

/** The device state: the installation and the entries, as an array so that no name is a key. */
export interface StoredState {
    installation: string;
    entries: StateEntry[];
}

/** The fields of a key file that every protector shares. */
export interface KeyFileCommon {
    version: typeof KEY_FILE_VERSION;
    keyId: string;
    store: "sealed-table";
    state: StoredState;
    /** The HMAC of the state under a subkey of the data key, in base64. */
    stateTag: string;
}

export type KeyFile = ProtectedKey & KeyFileCommon;

export type KeyFileRead =
    | { kind: "absent" }
    | { kind: "invalid" }
    | { kind: "unsupported"; reason: "version-unsupported" | "kdf-unsupported" }
    | { kind: "valid"; file: KeyFile };

/** Reads `keyring.json`. A file that cannot be read counts as not valid. */
export async function readKeyFile(dir: string): Promise<KeyFileRead> {
    let text: string;
    try {
        text = await fs.promises.readFile(path.join(dir, KEY_FILE_NAME), "utf-8");
    } catch (e) {
        return getErrorCode(e) === "ENOENT" ? { kind: "absent" } : { kind: "invalid" };
    }
    return parseKeyFile(text);
}

/** Checks the text of a key file, its version and its parameters first. */
export function parseKeyFile(text: string): KeyFileRead {
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return { kind: "invalid" };
    }
    if (!isPlainObject(value)) {
        return { kind: "invalid" };
    }
    if (value.version !== KEY_FILE_VERSION) {
        return typeof value.version === "number"
            ? { kind: "unsupported", reason: "version-unsupported" }
            : { kind: "invalid" };
    }
    if (value.store !== "sealed-table" || !isMatch(value.keyId, KEY_ID) || !isState(value.state)
        || decodeBase64(value.stateTag)?.length !== 32) {
        return { kind: "invalid" };
    }

    const common: KeyFileCommon = {
        version: KEY_FILE_VERSION,
        keyId: value.keyId as string,
        store: "sealed-table",
        state: value.state as StoredState,
        stateTag: value.stateTag as string
    };
    switch (value.protector) {
        case "file":
            return decodeBase64(value.key)?.length === 32
                ? valid({ ...common, protector: "file", key: value.key as string })
                : { kind: "invalid" };
        case "password":
            return parsePasswordKey(value, common);
        case "os":
            return decodeBase64(value.wrappedKey)?.length
                ? valid({ ...common, protector: "os", wrappedKey: value.wrappedKey as string })
                : { kind: "invalid" };
        default:
            return { kind: "invalid" };
    }
}

/** Whether scrypt with these parameters is within the bounds of a key file. */
export function isKdfInBounds({ N, r, p }: { N?: unknown; r?: unknown; p?: unknown }): boolean {
    if (!Number.isSafeInteger(N) || !Number.isSafeInteger(r) || !Number.isSafeInteger(p)) {
        return false;
    }
    const { minN, maxN, minR, maxR, minP, maxP, maxMemoryBytes } = KDF_BOUNDS;
    const [ n, blockSize, parallelism ] = [ N, r, p ] as number[];
    return isPowerOfTwo(n) && isWithin(n, minN, maxN) && isWithin(blockSize, minR, maxR)
        && isWithin(parallelism, minP, maxP) && 128 * n * blockSize <= maxMemoryBytes;
}

/** The text of a key file, with its fields in a fixed order. */
export function serializeKeyFile(file: KeyFile): string {
    const header = {
        version: file.version, keyId: file.keyId, store: file.store, protector: file.protector
    };
    let protectorFields: object;
    switch (file.protector) {
        case "file":
            protectorFields = { key: file.key };
            break;
        case "password":
            protectorFields = { kdf: file.kdf, wrappedKey: file.wrappedKey };
            break;
        case "os":
            protectorFields = { wrappedKey: file.wrappedKey };
            break;
    }
    const text = JSON.stringify({
        ...header, ...protectorFields, state: file.state, stateTag: file.stateTag
    }, null, 4);
    return `${text}\n`;
}

/**
 * Publishes a new key file under its final name only when none exists there: a temporary file,
 * flushed, then a hard link, or a file created with `wx` where the file system has no hard links.
 *
 * @returns `false` when a key file exists already, which then stays as it is.
 */
export async function publishKeyFile(dir: string, file: KeyFile): Promise<boolean> {
    const text = serializeKeyFile(file);
    const temporary = await writeTemporaryFile(dir, KEY_FILE_NAME, text);
    let isPublished: boolean;
    try {
        isPublished = await linkExclusively(temporary, path.join(dir, KEY_FILE_NAME), text);
    } finally {
        await fs.promises.rm(temporary, { force: true });
    }
    await syncFolder(dir);
    return isPublished;
}

/** Replaces the key file: a temporary file, flushed, then renamed over it. */
export async function replaceKeyFile(dir: string, file: KeyFile): Promise<void> {
    await replaceFile(dir, KEY_FILE_NAME, serializeKeyFile(file));
}

/** Removes the key file, if there is one. */
export async function removeKeyFile(dir: string): Promise<void> {
    await removeFile(dir, KEY_FILE_NAME);
}

/**
 * Renames a key file that is not valid, for a table without rows.
 *
 * @returns the new name, or `null` when the file cannot be renamed.
 */
export async function setAsideKeyFile(dir: string): Promise<string | null> {
    const asideName = `keyring.unreadable-${Date.now()}.json`;
    try {
        await fs.promises.rename(path.join(dir, KEY_FILE_NAME), path.join(dir, asideName));
    } catch {
        return null;
    }
    await syncFolder(dir);
    return asideName;
}

/**
 * Reads the swap marker.
 *
 * @returns the installation that it records, a new one for a marker that is not valid, or `null`
 *          when there is no marker.
 */
export async function readSwapMarker(dir: string): Promise<string | null> {
    let text: string;
    try {
        text = await fs.promises.readFile(path.join(dir, SWAP_MARKER_NAME), "utf-8");
    } catch (e) {
        return getErrorCode(e) === "ENOENT" ? null : newInstallation();
    }
    let marker: unknown;
    try {
        marker = JSON.parse(text);
    } catch {
        return newInstallation();
    }
    return isPlainObject(marker) && marker.version === KEY_FILE_VERSION
        && isMatch(marker.installation, INSTALLATION)
        ? marker.installation as string
        : newInstallation();
}

/** Writes the swap marker of a replacement: a temporary file, flushed, then renamed. */
export async function writeSwapMarker(dir: string, installation: string): Promise<void> {
    await replaceFile(dir, SWAP_MARKER_NAME,
        `${JSON.stringify({ version: KEY_FILE_VERSION, installation })}\n`);
}

export async function removeSwapMarker(dir: string): Promise<void> {
    await removeFile(dir, SWAP_MARKER_NAME);
}

/**
 * Deletes every temporary file of the key file and of the marker, which a crash can leave, then
 * flushes the folder.
 *
 * @returns the names of the temporary files that could not be deleted.
 */
export async function sweepTemporaryFiles(dir: string): Promise<string[]> {
    const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
    const remaining: string[] = [];
    for (const name of names.filter((candidate) => TEMPORARY_FILE.test(candidate))) {
        try {
            await fs.promises.rm(path.join(dir, name), { force: true });
        } catch {
            remaining.push(name);
        }
    }
    await syncFolder(dir);
    return remaining;
}

/**
 * Takes the permissions of others from the files of the keyring. Windows keeps no such bits.
 *
 * @returns the names of the files that others can read and that the process cannot tighten.
 */
export function tightenPermissions(dir: string, platform: string = process.platform): string[] {
    if (platform === "win32") {
        return [];
    }
    const untightened: string[] = [];
    for (const name of [ KEY_FILE_NAME, SWAP_MARKER_NAME ]) {
        const filePath = path.join(dir, name);
        const stat = fs.statSync(filePath, { throwIfNoEntry: false });
        if (!stat || (stat.mode & 0o077) === 0) {
            continue;
        }
        try {
            fs.chmodSync(filePath, 0o600);
        } catch {
            untightened.push(name);
        }
    }
    return untightened;
}

/** A new random installation of 16 letters and digits. */
export function newInstallation(): string {
    return randomAlphanumeric(16);
}

/** A random text of letters and digits. */
export function randomAlphanumeric(length: number): string {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    return Array.from(crypto.randomBytes(length), (byte) => alphabet[byte % alphabet.length])
        .join("");
}

/** Decodes base64 written in its canonical form, or answers `null`. */
export function decodeBase64(value: unknown): Buffer | null {
    if (typeof value !== "string" || !BASE64.test(value)) {
        return null;
    }
    return Buffer.from(value, "base64");
}

function parsePasswordKey(value: Record<string, unknown>, common: KeyFileCommon): KeyFileRead {
    const kdf = value.kdf;
    if (!isPlainObject(kdf)) {
        return { kind: "invalid" };
    }
    if (kdf.name !== "scrypt" || !isKdfInBounds(kdf)) {
        return { kind: "unsupported", reason: "kdf-unsupported" };
    }
    // The wrapped key is the nonce, the 32 bytes of the data key and the tag.
    if (decodeBase64(kdf.salt)?.length !== 16 || decodeBase64(value.wrappedKey)?.length !== 60) {
        return { kind: "invalid" };
    }
    return valid({
        ...common,
        protector: "password",
        kdf: {
            name: "scrypt", N: kdf.N as number, r: kdf.r as number, p: kdf.p as number,
            salt: kdf.salt as string
        },
        wrappedKey: value.wrappedKey as string
    });
}

function valid(file: KeyFile): KeyFileRead {
    return { kind: "valid", file };
}

function isState(value: unknown): value is StoredState {
    if (!isPlainObject(value) || !isMatch(value.installation, INSTALLATION)
        || !Array.isArray(value.entries)) {
        return false;
    }
    const names = new Set<unknown>();
    for (const entry of value.entries as unknown[]) {
        if (!isPlainObject(entry) || !isMatch(entry.name, IDENTIFIER) || names.has(entry.name)
            || (entry.value !== null && typeof entry.value !== "string")
            || !Number.isSafeInteger(entry.revision) || (entry.revision as number) < 0) {
            return false;
        }
        names.add(entry.name);
    }
    return true;
}

function isPowerOfTwo(value: number) {
    return value > 0 && (value & (value - 1)) === 0;
}

function isWithin(value: number, min: number, max: number) {
    return value >= min && value <= max;
}

function isMatch(value: unknown, pattern: RegExp): boolean {
    return typeof value === "string" && pattern.test(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Links `temporary` to `target`, or creates `target` with `wx` where there are no hard links. */
async function linkExclusively(temporary: string, target: string, text: string) {
    try {
        await fs.promises.link(temporary, target);
        return true;
    } catch (e) {
        const code = String(getErrorCode(e));
        if (code === "EEXIST") {
            return false;
        }
        if (!NO_HARD_LINKS.has(code)) {
            throw new Error(`${KEY_FILE_NAME} cannot be written: ${code}`);
        }
    }
    return await createExclusively(target, text);
}

/** Creates `target` with `wx` and flushes it. Answers `false` when it exists. */
async function createExclusively(target: string, text: string): Promise<boolean> {
    let handle: fs.promises.FileHandle;
    try {
        handle = await fs.promises.open(target, "wx", 0o600);
    } catch (e) {
        if (getErrorCode(e) === "EEXIST") {
            return false;
        }
        throw new Error(`${KEY_FILE_NAME} cannot be written: ${getErrorCode(e)}`);
    }
    try {
        await handle.writeFile(text, "utf-8");
        await handle.sync();
    } finally {
        await handle.close();
    }
    return true;
}

/** Writes a temporary file of `name` with mode `0600`, flushed. Returns its path. */
async function writeTemporaryFile(dir: string, name: string, text: string): Promise<string> {
    const temporary = path.join(dir, `${name}.tmp-${crypto.randomBytes(8).toString("hex")}`);
    try {
        const handle = await fs.promises.open(temporary, "wx", 0o600);
        try {
            await handle.writeFile(text, "utf-8");
            await handle.sync();
        } finally {
            await handle.close();
        }
    } catch (e) {
        await fs.promises.rm(temporary, { force: true });
        throw new Error(`${name} cannot be written: ${getErrorCode(e)}`);
    }
    return temporary;
}

async function replaceFile(dir: string, name: string, text: string): Promise<void> {
    const temporary = await writeTemporaryFile(dir, name, text);
    try {
        await fs.promises.rename(temporary, path.join(dir, name));
    } catch (e) {
        await fs.promises.rm(temporary, { force: true });
        throw new Error(`${name} cannot be written: ${getErrorCode(e)}`);
    }
    await syncFolder(dir);
}

async function removeFile(dir: string, name: string): Promise<void> {
    try {
        await fs.promises.rm(path.join(dir, name), { force: true });
    } catch (e) {
        throw new Error(`${name} cannot be removed: ${getErrorCode(e)}`);
    }
    await syncFolder(dir);
}
