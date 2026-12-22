import { events, getLog, getSql } from "@triliumnext/core";
import fs from "fs";
import os from "os";
import path from "path";
import {
    afterAll, afterEach, beforeEach, describe, expect, it, type MockInstance, vi
} from "vitest";

import {
    describeKeyringContract,
    expectCode
} from "@triliumnext/core/src/test/keyring_contract.js";
import { KEY_FILE_NAME, type KeyFile, readKeyFile, SWAP_MARKER_NAME } from "./key_file.js";
import type { KeyringEnvironment, OsKeyProtector } from "./protectors.js";
import { SealedTableKeyring } from "./sealed_table.js";

const FAST_KDF = { N: 16384, r: 8, p: 1 };
const PASSWORD = "correct horse battery";
const OLD_PASSWORD = "the previous password";
const directories: string[] = [];
let logs: { info: MockInstance; warn: MockInstance; error: MockInstance };

beforeEach(() => {
    getSql().execute("DELETE FROM keyring");
    logs = {
        info: vi.spyOn(getLog(), "info").mockImplementation(() => {}),
        warn: vi.spyOn(getLog(), "warn").mockImplementation(() => {}),
        error: vi.spyOn(getLog(), "error").mockImplementation(() => {})
    };
});

afterEach(() => {
    vi.restoreAllMocks();
});

afterAll(() => {
    for (const directory of directories) {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});

function newDir() {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "trilium-keyring-"));
    directories.push(directory);
    return directory;
}

function environmentOf(overrides: Partial<KeyringEnvironment> = {}): KeyringEnvironment {
    return { password: null, previousPassword: null, protector: null, reason: null, ...overrides };
}

interface StoreOptions {
    environment?: Partial<KeyringEnvironment>;
    osProtector?: OsKeyProtector;
    documentId?: string | null;
}

/** A store on `dir`, opened, with `documentA` named unless `documentId` says otherwise. */
async function openStore(
    dir: string,
    { environment, osProtector, documentId = "documentA" }: StoreOptions = {}
) {
    const keyring = new SealedTableKeyring({
        dataDir: dir, environment: environmentOf(environment), osProtector, kdf: FAST_KDF
    });
    await keyring.whenOpened();
    if (documentId !== null) {
        await keyring.setDocument(documentId);
    }
    return keyring;
}

/** A keyring of the operating system that seals by reversing and marking the text. */
function fakeOs(overrides: Partial<OsKeyProtector> = {}): OsKeyProtector {
    return {
        isAvailable: async () => true,
        seal: async (text) => Buffer.from(`os:${[ ...text ].reverse().join("")}`),
        open: async (blob) => {
            const text = blob.toString();
            if (!text.startsWith("os:")) {
                throw new Error("not this account");
            }
            return { text: [ ...text.slice(3) ].reverse().join(""), shouldReEncrypt: false };
        },
        ...overrides
    };
}

async function keyFileIn(dir: string): Promise<KeyFile> {
    const read = await readKeyFile(dir);
    if (read.kind !== "valid") {
        throw new Error(`The key file is ${read.kind}.`);
    }
    return read.file;
}

/** Every byte that the keyring wrote into its folder, as text. */
function folderBytes(dir: string) {
    return fs.readdirSync(dir)
        .map((name) => fs.readFileSync(path.join(dir, name)).toString("latin1"));
}

function rowOf(owner: string, name: string) {
    return getSql().getRowOrNull<{ keyId: string; value: Uint8Array | null; revision: number }>(
        "SELECT keyId, value, revision FROM keyring WHERE owner = ? AND name = ?", [ owner, name ]);
}

function logLines(mock: MockInstance) {
    return mock.mock.calls.map((call) => String(call[0]));
}

describeKeyringContract("sealed table", () => openStore(newDir(), { documentId: null }));

describe("opening the sealed table", () => {
    it("is locked without a document, uninitialized until a write creates the key", async () => {
        const dir = newDir();
        const keyring = new SealedTableKeyring({ dataDir: dir, environment: environmentOf() });
        expect(keyring.getStatus()).toMatchObject({ state: "locked", reason: "no-document" });
        await keyring.whenOpened();
        await keyring.setDocument("documentA");
        expect(keyring.getStatus()).toEqual({
            state: "uninitialized", store: "sealed-table", unreadable: 0,
            installation: expect.stringMatching(/^[A-Za-z0-9]{16}$/)
        });
        expect(await keyring.get("trilium:spec", "token")).toBeNull();
        expect(await keyring.getDeviceState("approval")).toBeNull();
        expect(fs.readdirSync(dir)).toEqual([]);

        await keyring.set("trilium:spec", "token", "value");
        expect(keyring.getStatus()).toMatchObject({ state: "unlocked", protector: "file" });
        expect((await keyFileIn(dir)).protector).toBe("file");
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
        expect(logLines(logs.info)).toContain(
            "Created the keyring's key in keyring.json, protected by file.");
    });

    it("locks a table with rows without its key file, and opens them when it returns", async () => {
        const dir = newDir();
        await (await openStore(dir)).set("trilium:spec", "token", "value");
        fs.renameSync(path.join(dir, KEY_FILE_NAME), path.join(dir, "elsewhere.json"));

        const missing = await openStore(dir);
        expect(missing.getStatus()).toMatchObject({ state: "locked", reason: "key-missing" });
        await expectCode(missing.set("trilium:spec", "other", "value"), "locked");
        await expectCode(missing.get("trilium:spec", "token"), "locked");
        expect(fs.existsSync(path.join(dir, KEY_FILE_NAME))).toBe(false);

        fs.renameSync(path.join(dir, "elsewhere.json"), path.join(dir, KEY_FILE_NAME));
        expect(await (await openStore(dir)).get("trilium:spec", "token")).toBe("value");
    });

    it("sets aside an invalid key file while the table is empty, else keeps it", async () => {
        const empty = newDir();
        fs.writeFileSync(path.join(empty, KEY_FILE_NAME), "{ not a key file");
        const keyring = await openStore(empty);
        expect(keyring.getStatus().state).toBe("uninitialized");
        const asideName = fs.readdirSync(empty)
            .find((name) => name.startsWith("keyring.unreadable-"));
        expect(asideName).toBeDefined();
        expect(logLines(logs.warn)).toContain("keyring.json could not be read, so it was renamed "
            + `to ${asideName}; the next secret creates a new key.`);
        await keyring.set("trilium:spec", "token", "value");
        expect(await keyring.get("trilium:spec", "token")).toBe("value");

        getSql().execute("DELETE FROM keyring");
        const dir = newDir();
        await (await openStore(dir)).set("trilium:spec", "token", "value");
        fs.writeFileSync(path.join(dir, KEY_FILE_NAME), "{ broken");
        const broken = await openStore(dir);
        expect(broken.getStatus()).toMatchObject({ state: "locked", reason: "key-unreadable" });
        expect(fs.readFileSync(path.join(dir, KEY_FILE_NAME), "utf-8")).toBe("{ broken");
    });

    it("locks a key file that cannot be set aside", async () => {
        const dir = newDir();
        fs.writeFileSync(path.join(dir, KEY_FILE_NAME), "{ broken");
        vi.spyOn(fs.promises, "rename").mockRejectedValueOnce(new Error("busy"));
        expect((await openStore(dir)).getStatus()).toMatchObject({ reason: "key-unreadable" });
    });

    it("locks a later version of the file and parameters of scrypt out of bounds", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        await keyring.set("trilium:spec", "token", "value");
        const file = await keyFileIn(dir);

        fs.writeFileSync(path.join(dir, KEY_FILE_NAME), JSON.stringify({ ...file, version: 2 }));
        expect((await openStore(dir)).getStatus()).toMatchObject({ reason: "version-unsupported" });

        fs.writeFileSync(path.join(dir, KEY_FILE_NAME), JSON.stringify({
            ...file, protector: "password", key: undefined,
            kdf: { name: "scrypt", N: 1 << 30, r: 8, p: 1, salt: "AAAAAAAAAAAAAAAAAAAAAA==" },
            wrappedKey: Buffer.alloc(60).toString("base64")
        }));
        expect((await openStore(dir, { environment: { password: PASSWORD } })).getStatus())
            .toMatchObject({ reason: "kdf-unsupported" });
    });

    it("moves a file key to the keyring of the operating system, and to a password", async () => {
        const dir = newDir();
        await (await openStore(dir)).set("trilium:spec", "token", "value");
        const fileKey = (await keyFileIn(dir) as Extract<KeyFile, { protector: "file" }>).key;

        const moved = await openStore(dir, { osProtector: fakeOs() });
        expect(moved.getStatus()).toMatchObject({ state: "unlocked", protector: "os" });
        expect(await moved.get("trilium:spec", "token")).toBe("value");
        expect(logLines(logs.info))
            .toContain("The keyring's key is protected by os now, instead of file.");
        expect(folderBytes(dir).some((text) => text.includes(fileKey))).toBe(false);

        const toPassword = await openStore(dir, {
            osProtector: fakeOs(), environment: { password: PASSWORD }
        });
        expect(toPassword.getStatus().protector).toBe("password");
        expect(await toPassword.get("trilium:spec", "token")).toBe("value");
        expect((await openStore(dir, { environment: { password: PASSWORD } })).getStatus().state)
            .toBe("unlocked");
    });

    it("opens an os key, and locks it when the system's keyring is gone or refuses", async () => {
        const dir = newDir();
        await (await openStore(dir, { osProtector: fakeOs() }))
            .set("trilium:spec", "token", "value");
        expect((await keyFileIn(dir)).protector).toBe("os");

        expect(await (await openStore(dir, { osProtector: fakeOs() })).get("trilium:spec", "token"))
            .toBe("value");
        for (const osProtector of [ undefined, fakeOs({ isAvailable: async () => false }),
            fakeOs({ open: () => Promise.reject(new Error("refused")) }) ]) {
            expect((await openStore(dir, { osProtector })).getStatus())
                .toMatchObject({ state: "locked", reason: "os-keyring", protector: "os" });
        }
    });

    it("opens a password key, and tells a missing password from a wrong one", async () => {
        const dir = newDir();
        const secret = "MARKER-PASSWORD-SPEC-77c1";
        await (await openStore(dir, { environment: { password: PASSWORD } }))
            .set("trilium:spec", "token", secret);
        expect((await keyFileIn(dir)).protector).toBe("password");
        expect(folderBytes(dir).some((text) => text.includes(secret) || text.includes(PASSWORD)))
            .toBe(false);

        expect(await (await openStore(dir, { environment: { password: PASSWORD } }))
            .get("trilium:spec", "token")).toBe(secret);
        expect((await openStore(dir)).getStatus()).toMatchObject({ reason: "password-missing" });
        expect((await openStore(dir, { environment: { password: "another password" } }))
            .getStatus()).toMatchObject({ reason: "password-wrong" });
        // A password that disappears never moves the key down to `file`.
        expect((await keyFileIn(dir)).protector).toBe("password");
    });

    it("wraps the key again under the new password when the previous one opens it", async () => {
        const dir = newDir();
        await (await openStore(dir, { environment: { password: OLD_PASSWORD } }))
            .set("trilium:spec", "token", "value");
        const before = await keyFileIn(dir);

        const changed = await openStore(dir, {
            environment: { password: PASSWORD, previousPassword: OLD_PASSWORD }
        });
        expect(await changed.get("trilium:spec", "token")).toBe("value");
        expect(logLines(logs.info)).toContain("The keyring's key is protected again by password.");
        const after = await keyFileIn(dir);
        expect(after.keyId).toBe(before.keyId);
        expect(after.protector === "password" && after.wrappedKey)
            .not.toBe(before.protector === "password" && before.wrappedKey);

        expect(await (await openStore(dir, { environment: { password: PASSWORD } }))
            .get("trilium:spec", "token")).toBe("value");
        expect((await openStore(dir, { environment: { password: OLD_PASSWORD } })).getStatus())
            .toMatchObject({ reason: "password-wrong" });
    });

    it("moves to the named protector, and keeps the current one if that is unusable", async () => {
        const dir = newDir();
        await (await openStore(dir, { environment: { password: PASSWORD } }))
            .set("trilium:spec", "token", "value");

        const toFile = await openStore(dir, {
            environment: { password: PASSWORD, protector: "file" }
        });
        expect(toFile.getStatus().protector).toBe("file");
        expect(await toFile.get("trilium:spec", "token")).toBe("value");

        const noOs = await openStore(dir, { environment: { protector: "os" } });
        expect(noOs.getStatus().protector).toBe("file");
        expect(logLines(logs.warn))
            .toContain("TRILIUM_KEYRING_PROTECTOR names os, which cannot be used here.");
    });

    it("locks for a configuration error or a short password, showing the protector", async () => {
        const dir = newDir();
        await (await openStore(dir)).set("trilium:spec", "token", "value");
        for (const reason of [ "configuration", "password-weak" ] as const) {
            const keyring = await openStore(dir, { environment: { reason } });
            expect(keyring.getStatus())
                .toMatchObject({ state: "locked", reason, protector: "file" });
            await expectCode(keyring.get("trilium:spec", "token"), "locked");
            await expectCode(keyring.getDeviceState("approval"), "locked");
        }
    });

    it("wraps an os key again when the operating system rotated its key", async () => {
        const dir = newDir();
        await (await openStore(dir, { osProtector: fakeOs() }))
            .set("trilium:spec", "token", "value");
        const rotated = fakeOs({
            open: async (blob) => ({ ...await fakeOs().open(blob), shouldReEncrypt: true })
        });
        const seal = vi.spyOn(rotated, "seal");
        const keyring = await openStore(dir, { osProtector: rotated });
        expect(seal).toHaveBeenCalledOnce();
        expect(await keyring.get("trilium:spec", "token")).toBe("value");
        expect(logLines(logs.info)).toContain("The keyring's key is protected again by os.");
    });

    it("keeps the protector of the file when a move to another one fails", async () => {
        const dir = newDir();
        await (await openStore(dir)).set("trilium:spec", "token", "value");
        const keyring = await openStore(dir, {
            osProtector: fakeOs({ seal: () => Promise.reject(new Error("refused by the keyring")) })
        });
        expect(keyring.getStatus()).toMatchObject({ state: "unlocked", protector: "file" });
        expect(await keyring.get("trilium:spec", "token")).toBe("value");
        expect(logLines(logs.error)).toContain("The keyring's key could not be protected by os, "
            + "so it stays protected by file: refused by the keyring.");
        expect((await keyFileIn(dir)).protector).toBe("file");
    });

    it("deletes temporary files of a crash, logging what it cannot delete or tighten", async () => {
        const dir = newDir();
        fs.writeFileSync(path.join(dir, "keyring.json.tmp-0123456789abcdef"), "left by a crash");
        await openStore(dir);
        expect(fs.readdirSync(dir)).toEqual([]);

        fs.writeFileSync(path.join(dir, "keyring.json.tmp-0123456789abcdef"), "left by a crash");
        fs.writeFileSync(path.join(dir, KEY_FILE_NAME), "{}");
        vi.spyOn(fs.promises, "rm").mockRejectedValueOnce(new Error("busy"));
        vi.spyOn(fs, "statSync").mockReturnValue({ mode: 0o100644 } as fs.Stats);
        vi.spyOn(fs, "chmodSync").mockImplementation(() => {
            throw new Error("not the owner");
        });
        // `tightenPermissions()` does nothing on Windows, so the store opens as on Linux.
        const platform = process.platform;
        Object.defineProperty(process, "platform", { value: "linux", configurable: true });
        try {
            await openStore(dir);
        } finally {
            Object.defineProperty(process, "platform", { value: platform, configurable: true });
        }
        expect(logLines(logs.error)).toContain(
            "Temporary files of the keyring could not be deleted: "
            + "keyring.json.tmp-0123456789abcdef.");
        expect(logLines(logs.warn)).toContain(
            "Other users can read keyring.json, and the keyring cannot change that.");
    });

    it("locks with key-unreadable when the opening fails", async () => {
        const dir = newDir();
        await (await openStore(dir)).set("trilium:spec", "token", "value");
        fs.writeFileSync(path.join(dir, SWAP_MARKER_NAME),
            JSON.stringify({ version: 1, installation: "Marker1" }));
        vi.spyOn(fs.promises, "rename")
            .mockRejectedValue(Object.assign(new Error("in a path"), { code: "EROFS" }));
        const keyring = await openStore(dir);
        expect(keyring.getStatus()).toMatchObject({ state: "locked", reason: "key-unreadable" });
        expect(logLines(logs.error))
            .toContain("The keyring could not be opened: keyring.json cannot be written: EROFS.");
    });
});

describe("changing the protector", () => {
    it("leaves no file that holds the key in clear text after a move from file", async () => {
        const dir = newDir();
        await (await openStore(dir)).set("trilium:spec", "token", "value");
        const file = await keyFileIn(dir) as Extract<KeyFile, { protector: "file" }>;
        // A crash right after the link of a new key leaves its temporary file beside it.
        fs.writeFileSync(path.join(dir, "keyring.json.tmp-00112233445566ff"), JSON.stringify(file));

        const keyring = await openStore(dir, { environment: { password: PASSWORD } });
        expect(keyring.getStatus().protector).toBe("password");
        const keyBytes = Buffer.from(file.key, "base64").toString("latin1");
        for (const text of folderBytes(dir)) {
            expect(text.includes(file.key) || text.includes(keyBytes)).toBe(false);
        }
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
    });

    it("reports a move from file as incomplete while a temporary file has the key", async () => {
        const dir = newDir();
        await (await openStore(dir)).set("trilium:spec", "token", "value");
        const realRm = fs.promises.rm;
        // The first sweep at start succeeds; the one after the move cannot delete a new leftover.
        vi.spyOn(fs.promises, "rename").mockImplementation(async (from, to) => {
            await fs.promises.copyFile(from, `${to}.tmp-ffffffffffffffff`);
            vi.spyOn(fs.promises, "rm").mockImplementation((target, options) =>
                String(target).endsWith(".tmp-ffffffffffffffff")
                    ? Promise.reject(new Error("busy"))
                    : realRm(target, options));
            return fs.renameSync(from, to);
        });
        await openStore(dir, { environment: { password: PASSWORD } });
        expect(logLines(logs.error)).toContain("The key is protected by password now, but "
            + "temporary files that hold it in clear text could not be deleted: "
            + "keyring.json.tmp-ffffffffffffffff.");
    });
});

describe("the first write", () => {
    it("publishes one key for two first writes at once, and both rows open", async () => {
        const dir = newDir();
        const first = await openStore(dir);
        const second = await openStore(dir);
        await Promise.all([
            first.set("trilium:spec", "one", "first"),
            second.set("trilium:spec", "two", "second")
        ]);

        const reader = await openStore(dir);
        expect(await reader.get("trilium:spec", "one")).toBe("first");
        expect(await reader.get("trilium:spec", "two")).toBe("second");
        expect(rowOf("trilium:spec", "one")?.keyId).toBe(rowOf("trilium:spec", "two")?.keyId);
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
    });

    it("locks when the key that another writer published is not valid", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        fs.writeFileSync(path.join(dir, KEY_FILE_NAME), "{ broken");
        await expectCode(keyring.set("trilium:spec", "token", "value"), "locked");
        expect(keyring.getStatus()).toMatchObject({ reason: "key-unreadable" });
        expect(rowOf("trilium:spec", "token")).toBeNull();
    });

    it("leaves no row when the key cannot be published", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        vi.spyOn(fs.promises, "link")
            .mockRejectedValueOnce(Object.assign(new Error("x"), { code: "EIO" }));
        await expectCode(keyring.set("trilium:spec", "token", "value"), "failed");
        expect(rowOf("trilium:spec", "token")).toBeNull();
        expect(fs.readdirSync(dir)).toEqual([]);
        expect(logLines(logs.error))
            .toContain("A keyring operation failed: keyring.json cannot be written: EIO.");
        expect(keyring.getStatus().state).toBe("uninitialized");
    });
});

describe("the rows", () => {
    it("opens no row that moved owner or name, or whose key ID or a byte changed", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        await keyring.set("script:noteA", "token", "secret of A");
        const row = rowOf("script:noteA", "token");
        const copy = (owner: string, name: string, keyId: string, value: Uint8Array) =>
            getSql().execute(
                "INSERT INTO keyring (owner, name, keyId, value, revision, utcDateModified) "
                + "VALUES (?, ?, ?, ?, 1, '')",
                [ owner, name, keyId, value ]);
        const value = Buffer.from(row?.value ?? []);
        const flipped = Buffer.from(value);
        flipped[flipped.length - 1] ^= 1;
        copy("script:noteB", "token", String(row?.keyId), value);
        copy("script:noteA", "other", String(row?.keyId), value);
        copy("script:noteA", "changedKeyId", "AnotherKey01", value);
        copy("script:noteA", "flipped", String(row?.keyId), flipped);

        for (const [ owner, name ] of [ [ "script:noteB", "token" ], [ "script:noteA", "other" ],
            [ "script:noteA", "changedKeyId" ], [ "script:noteA", "flipped" ] ]) {
            expect(await keyring.get(owner, name), `${owner} ${name}`).toBeNull();
        }
        await keyring.setDocument("documentA");
        expect(keyring.getStatus().unreadable).toBe(4);
        expect(await keyring.getNames("script:noteA")).toEqual([ "token" ]);
        expect(await keyring.getOwners("script:")).toEqual([ "script:noteA" ]);
    });

    it("keeps an unreadable row at a delete, and replaces it at a set", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        await keyring.set("trilium:spec", "kept", "value");
        getSql().execute("UPDATE keyring SET keyId = 'Elsewhere01', revision = 4");
        await keyring.setDocument("documentA");
        expect(keyring.getStatus().unreadable).toBe(1);

        expect(await keyring.delete("trilium:spec", "kept")).toBe(false);
        expect(rowOf("trilium:spec", "kept")?.revision).toBe(4);
        expect(keyring.getStatus().unreadable).toBe(1);

        await keyring.set("trilium:spec", "kept", "new", { revision: 4 });
        expect(await keyring.get("trilium:spec", "kept")).toBe("new");
        expect(keyring.getStatus().unreadable).toBe(0);
    });

    it("seals two writes of a value differently, keeping it out of files and the log", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        const canary = "MARKER-CANARY-VALUE-1d9a";
        await keyring.set("trilium:spec", "one", canary);
        await keyring.set("trilium:spec", "two", canary);
        const first = Buffer.from(rowOf("trilium:spec", "one")?.value ?? []);
        expect(first.equals(Buffer.from(rowOf("trilium:spec", "two")?.value ?? []))).toBe(false);
        // One format byte, a nonce of 12, the ciphertext and a tag of 16.
        expect(first).toHaveLength(1 + 12 + canary.length + 16);

        const database = Buffer.from(getSql().serialize()).toString("latin1");
        expect(database.includes(canary)).toBe(false);
        expect(database.includes("trilium:spec")).toBe(true);
        expect(folderBytes(dir).some((text) => text.includes(canary))).toBe(false);
        for (const mock of Object.values(logs)) {
            expect(mock.mock.calls.flat().map(String).some((text) => text.includes(canary)))
                .toBe(false);
        }
    });
});

describe("the device state", () => {
    it("keeps device state in the key file under a tag, and withdraws changed state", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        await keyring.setDeviceState("approval.one", "digest");
        const file = await keyFileIn(dir);
        expect(file.state.entries)
            .toEqual([ { name: "approval.one", value: "digest", revision: 1 } ]);

        const reopened = await openStore(dir);
        expect(await reopened.getDeviceState("approval.one")).toBe("digest");
        expect(reopened.getStatus().installation).toBe(keyring.getStatus().installation);

        fs.writeFileSync(path.join(dir, KEY_FILE_NAME), JSON.stringify({
            ...file,
            state: {
                ...file.state,
                entries: [ { name: "approval.one", value: "planted", revision: 1 } ]
            }
        }));
        const tampered = await openStore(dir);
        expect(await tampered.getDeviceState("approval.one")).toBeNull();
        expect(tampered.getStatus().installation).not.toBe(keyring.getStatus().installation);
        expect(logLines(logs.warn)).toContain("The device state in keyring.json does not match "
            + "its tag, so every approval is withdrawn.");
        expect((await openStore(dir)).getStatus().installation)
            .toBe(tampered.getStatus().installation);
    });

    it("stores the entries in the order of their names, which the tag covers", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        for (const name of [ "approval.b", "approval.a", "approval.c" ]) {
            await keyring.setDeviceState(name, `digest of ${name}`);
        }
        const { state, stateTag } = await keyFileIn(dir);
        expect(state.entries.map(({ name }) => name))
            .toEqual([ "approval.a", "approval.b", "approval.c" ]);

        // The same entries in another order give the same text, so the tag still matches.
        fs.writeFileSync(path.join(dir, KEY_FILE_NAME), JSON.stringify({
            ...await keyFileIn(dir), state: { ...state, entries: [ ...state.entries ].reverse() }
        }));
        const reopened = await openStore(dir);
        expect(await reopened.getDeviceState("approval.b")).toBe("digest of approval.b");
        expect((await keyFileIn(dir)).stateTag).toBe(stateTag);
    });

    it("is empty without a key, creates the key at a write, and refuses while locked", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        expect(await keyring.getDeviceStateRevision("approval.one")).toBe(0);
        await keyring.setDeviceState("approval.one", "digest");
        expect(keyring.getStatus().state).toBe("unlocked");
        expect((await keyFileIn(dir)).state.entries).toHaveLength(1);

        const noDocument = await openStore(newDir(), { documentId: null });
        expect(await noDocument.getDeviceState("approval.one")).toBeNull();
        await expectCode(noDocument.setDeviceState("approval.one", "digest"), "locked");

        const passwordDir = newDir();
        await (await openStore(passwordDir, { environment: { password: PASSWORD } }))
            .setDeviceState("a", "b");
        const locked = await openStore(passwordDir);
        await expectCode(locked.getDeviceState("a"), "locked");
        await expectCode(locked.getDeviceStateRevision("a"), "locked");
        await expectCode(locked.setDeviceState("a", null), "locked");
    });
});

describe("a replacement of the database", () => {
    it("commits the replacement at once while the key is open", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        await keyring.setDeviceState("approval.one", "digest");
        const before = keyring.getStatus().installation;

        await keyring.setDocument(null);
        const { installation } = keyring.getStatus();
        expect(installation).not.toBe(before);
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
        expect((await keyFileIn(dir)).state).toEqual({
            installation, entries: [ { name: "approval.one", value: null, revision: 2 } ]
        });
    });

    it("records a replacement in a marker while locked, and commits it at the unlock", async () => {
        const dir = newDir();
        const unlocked = await openStore(dir, { environment: { password: PASSWORD } });
        await unlocked.set("trilium:spec", "token", "value");
        await unlocked.setDeviceState("approval.one", "digest");

        const locked = await openStore(dir);
        expect(locked.getStatus().reason).toBe("password-missing");
        await locked.setDocument(null);
        const { installation } = locked.getStatus();
        expect(JSON.parse(fs.readFileSync(path.join(dir, SWAP_MARKER_NAME), "utf-8")))
            .toEqual({ version: 1, installation });
        expect((await keyFileIn(dir)).state.entries[0].value).toBe("digest");

        // A restart without the password resumes the marker and writes nothing.
        const stillLocked = await openStore(dir);
        expect(stillLocked.getStatus().installation).toBe(installation);
        expect((await keyFileIn(dir)).state.entries[0].value).toBe("digest");

        const reopened = await openStore(dir, { environment: { password: PASSWORD } });
        expect(reopened.getStatus().installation).toBe(installation);
        expect(await reopened.getDeviceState("approval.one")).toBeNull();
        expect(await reopened.getDeviceStateRevision("approval.one")).toBe(2);
        expect(await reopened.get("trilium:spec", "token")).toBe("value");
        expect(fs.existsSync(path.join(dir, SWAP_MARKER_NAME))).toBe(false);
    });

    it("replaces an earlier marker, so a guard of the first replacement is stale", async () => {
        const dir = newDir();
        await (await openStore(dir, { environment: { password: PASSWORD } }))
            .setDeviceState("a", "b");
        const locked = await openStore(dir);
        await locked.setDocument(null);
        const first = locked.getStatus().installation;
        await locked.setDocument("documentA");
        await locked.setDocument(null);
        await locked.setDocument("documentA");
        const second = locked.getStatus().installation;
        expect(second).not.toBe(first);
        await expectCode(locked.deleteOwner("trilium:spec", first), "stale");
        await locked.deleteOwner("trilium:spec", second);

        const reopened = await openStore(dir, { environment: { password: PASSWORD } });
        expect(reopened.getStatus().installation).toBe(second);
        expect((await keyFileIn(dir)).state.installation).toBe(second);
    });

    it("keeps the earlier state when a start finds only a marker's temporary file", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        await keyring.setDeviceState("approval.one", "digest");
        fs.writeFileSync(path.join(dir, "keyring-swap.json.tmp-0123456789abcdef"),
            JSON.stringify({ version: 1, installation: "Interrupted1" }));

        const reopened = await openStore(dir);
        expect(reopened.getStatus().installation).toBe(keyring.getStatus().installation);
        expect(await reopened.getDeviceState("approval.one")).toBe("digest");
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
    });

    it("only deletes a marker whose installation the key file holds already", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        await keyring.setDeviceState("approval.one", "digest");
        const { installation } = keyring.getStatus();
        fs.writeFileSync(path.join(dir, SWAP_MARKER_NAME),
            JSON.stringify({ version: 1, installation }));

        const reopened = await openStore(dir);
        expect(await reopened.getDeviceState("approval.one")).toBe("digest");
        expect(await reopened.getDeviceStateRevision("approval.one")).toBe(1);
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
    });

    it("waits with the marker for the first key, which takes its installation", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        await keyring.setDocument(null);
        const { installation } = keyring.getStatus();
        await keyring.setDocument("documentA");
        expect(fs.readdirSync(dir)).toEqual([ SWAP_MARKER_NAME ]);

        await keyring.set("trilium:spec", "token", "value");
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
        expect((await keyFileIn(dir)).state.installation).toBe(installation);
        expect(keyring.getStatus().installation).toBe(installation);
    });
});

describe("a reset", () => {
    it("removes rows, device state and key file, then a write creates a new key", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        await keyring.set("trilium:spec", "token", "value");
        await keyring.setDeviceState("approval.one", "digest");
        const { keyId } = await keyFileIn(dir);

        await keyring.reset(keyring.getStatus().installation);
        expect(keyring.getStatus()).toMatchObject({ state: "uninitialized", unreadable: 0 });
        expect(keyring.getStatus().protector).toBeUndefined();
        expect(fs.readdirSync(dir)).toEqual([ SWAP_MARKER_NAME ]);
        expect(getSql().getValue("SELECT COUNT(*) FROM keyring")).toBe(0);
        expect(logLines(logs.info))
            .toContain("The keyring was reset: its items, its device state and its key are gone.");

        await keyring.set("trilium:spec", "token", "after");
        expect((await keyFileIn(dir)).keyId).not.toBe(keyId);
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
    });

    it("resets a keyring whose protector is gone, which then takes the current one", async () => {
        const dir = newDir();
        await (await openStore(dir, { environment: { password: OLD_PASSWORD } }))
            .set("trilium:spec", "token", "value");
        const locked = await openStore(dir, { environment: { password: PASSWORD } });
        expect(locked.getStatus().reason).toBe("password-wrong");

        await locked.reset(locked.getStatus().installation);
        await locked.set("trilium:spec", "token", "new");
        expect(await (await openStore(dir, { environment: { password: PASSWORD } }))
            .get("trilium:spec", "token")).toBe("new");
    });

    it("drops the key and approvals and locks when a reset keeps the rows", async () => {
        const dir = newDir();
        const keyring = await openStore(dir);
        await keyring.set("trilium:spec", "token", "value");
        await keyring.setDeviceState("approval.one", "digest");
        const before = keyring.getStatus().installation;
        const raised: string[] = [];
        events.subscribe(events.KEYRING_INSTALLATION_CHANGED,
            () => raised.push(keyring.getStatus().installation));
        vi.spyOn(getSql(), "execute").mockImplementationOnce(() => {
            throw Object.assign(new Error("disk I/O error"), { code: "SQLITE_IOERR" });
        });

        await expectCode(keyring.reset(before), "failed");
        const { installation } = keyring.getStatus();
        expect(installation).not.toBe(before);
        // The installation changed, so the event is raised.
        expect(raised).toEqual([ installation ]);
        expect(keyring.getStatus()).toMatchObject({ state: "locked", reason: "key-missing" });
        expect(await keyring.getDeviceState("approval.one")).toBeNull();
        await expectCode(keyring.set("trilium:spec", "token", "after"), "locked");
        await expectCode(keyring.setDeviceState("approval.one", "digest"), "locked");
        expect(fs.readdirSync(dir)).toEqual([ SWAP_MARKER_NAME ]);

        await keyring.reset(installation);
        expect(keyring.getStatus()).toMatchObject({ state: "uninitialized" });
        await keyring.set("trilium:spec", "token", "after");
        expect(await keyring.get("trilium:spec", "token")).toBe("after");
    });

    it("keeps a lock of the environment through a reset", async () => {
        const keyring = await openStore(newDir(), { environment: { reason: "configuration" } });
        await keyring.reset(keyring.getStatus().installation);
        expect(keyring.getStatus()).toMatchObject({ state: "locked", reason: "configuration" });
    });
});

describe("failures", () => {
    it("answers failed for an error of the database, and logs its code", async () => {
        const keyring = await openStore(newDir());
        vi.spyOn(getSql(), "getRowOrNull").mockImplementationOnce(() => {
            throw Object.assign(new Error("attempt to write a readonly database"),
                { code: "SQLITE_READONLY" });
        });
        await expectCode(keyring.get("trilium:spec", "token"), "failed");
        expect(logLines(logs.error)).toContain("A keyring operation failed: SQLITE_READONLY.");
        expect(await keyring.get("trilium:spec", "token")).toBeNull();
    });

    it("logs the message of an error without a code, or the text of a thrown value", async () => {
        const keyring = await openStore(newDir(), {
            osProtector: fakeOs({ isAvailable: () => Promise.reject("the keyring hung up") })
        });
        await expectCode(keyring.set("trilium:spec", "token", "value"), "failed");
        expect(logLines(logs.error)).toContain("A keyring operation failed: the keyring hung up.");

        const other = await openStore(newDir(), {
            osProtector: fakeOs({
                isAvailable: () => Promise.reject(new Error("no keyring daemon"))
            })
        });
        await expectCode(other.set("trilium:spec", "token", "value"), "failed");
        expect(logLines(logs.error)).toContain("A keyring operation failed: no keyring daemon.");
    });
});
