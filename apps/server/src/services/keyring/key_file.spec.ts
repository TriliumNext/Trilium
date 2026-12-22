import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    decodeBase64,
    isKdfInBounds,
    KEY_FILE_NAME,
    type KeyFile,
    newInstallation,
    parseKeyFile,
    publishKeyFile,
    randomAlphanumeric,
    readKeyFile,
    readSwapMarker,
    removeKeyFile,
    removeSwapMarker,
    replaceKeyFile,
    serializeKeyFile,
    setAsideKeyFile,
    SWAP_MARKER_NAME,
    sweepTemporaryFiles,
    tightenPermissions,
    writeSwapMarker
} from "./key_file.js";

const KEY = Buffer.alloc(32, 9).toString("base64");
const TAG = Buffer.alloc(32, 4).toString("base64");
const SALT = Buffer.alloc(16, 5).toString("base64");
const WRAPPED = Buffer.alloc(60, 6).toString("base64");
const KDF = { name: "scrypt", N: 131072, r: 8, p: 1, salt: SALT };

let dir: string;

beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "trilium-keyring-file-"));
});

afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
});

/** A valid key file of the `file` protector, as plain JSON. */
function fileOf(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        version: 1,
        keyId: "Key0Id1",
        store: "sealed-table",
        protector: "file",
        key: KEY,
        state: {
            installation: "Install0001",
            entries: [ { name: "approval.a", value: "digest", revision: 2 },
                { name: "approval.b", value: null, revision: 1 } ]
        },
        stateTag: TAG,
        ...overrides
    };
}

function parse(value: unknown) {
    return parseKeyFile(JSON.stringify(value));
}

function errorWithCode(code: string) {
    return Object.assign(new Error(`${code}: in ${dir}`), { code });
}

describe("parseKeyFile", () => {
    it("reads each protector's file", () => {
        expect(parse(fileOf())).toEqual({ kind: "valid", file: fileOf() });
        const password = fileOf({
            protector: "password", kdf: KDF, wrappedKey: WRAPPED, key: undefined
        });
        expect(parse(password))
            .toEqual({ kind: "valid", file: JSON.parse(JSON.stringify(password)) });
        const osFile = fileOf({ protector: "os", wrappedKey: WRAPPED, key: undefined });
        expect(parse(osFile)).toEqual({ kind: "valid", file: JSON.parse(JSON.stringify(osFile)) });
    });

    it("tells a later version and parameters out of bounds from a file that is not valid", () => {
        expect(parse(fileOf({ version: 2 }))).toEqual({
            kind: "unsupported", reason: "version-unsupported"
        });
        expect(parse({ version: 0 }))
            .toEqual({ kind: "unsupported", reason: "version-unsupported" });
        for (const kdf of [ { ...KDF, name: "argon2id" }, { ...KDF, N: 1048576 * 2 },
            { ...KDF, r: 7 }, { ...KDF, p: 5 }, { ...KDF, N: "131072" } ]) {
            expect(parse(fileOf({ protector: "password", kdf, wrappedKey: WRAPPED })),
                JSON.stringify(kdf)).toEqual({ kind: "unsupported", reason: "kdf-unsupported" });
        }
    });

    it("refuses every malformed field as not valid", () => {
        const invalid = [
            "{ not json", "[]", "null", "\"text\"",
            JSON.stringify(fileOf({ version: "1" })),
            JSON.stringify(fileOf({ version: undefined })),
            JSON.stringify(fileOf({ store: "elsewhere" })),
            JSON.stringify(fileOf({ keyId: "with space" })),
            JSON.stringify(fileOf({ keyId: 12 })),
            JSON.stringify(fileOf({ protector: "vault" })),
            JSON.stringify(fileOf({ key: "not base64!" })),
            JSON.stringify(fileOf({ key: Buffer.alloc(16).toString("base64") })),
            JSON.stringify(fileOf({ stateTag: "x" })),
            JSON.stringify(fileOf({ stateTag: Buffer.alloc(16).toString("base64") })),
            JSON.stringify(fileOf({ state: null })),
            JSON.stringify(fileOf({ state: { installation: "bad one", entries: [] } })),
            JSON.stringify(fileOf({ state: { installation: "Install1", entries: {} } })),
            JSON.stringify(fileOf({ state: { installation: "Install1", entries: [ "x" ] } })),
            ...[
                { name: "bad name", value: "v", revision: 1 },
                { name: "a", value: 7, revision: 1 },
                { name: "a", value: "v", revision: -1 },
                { name: "a", value: "v", revision: 1.5 }
            ].map((entry) => JSON.stringify(fileOf({
                state: { installation: "Install1", entries: [ entry ] }
            }))),
            JSON.stringify(fileOf({ state: { installation: "Install1", entries: [
                { name: "a", value: "v", revision: 1 }, { name: "a", value: null, revision: 2 }
            ] } })),
            JSON.stringify(fileOf({ protector: "password", kdf: "scrypt", wrappedKey: WRAPPED })),
            JSON.stringify(fileOf({ protector: "password", kdf: { ...KDF, salt: KEY },
                wrappedKey: WRAPPED })),
            JSON.stringify(fileOf({ protector: "password", kdf: KDF, wrappedKey: KEY })),
            JSON.stringify(fileOf({ protector: "os", wrappedKey: "" })),
            JSON.stringify(fileOf({ protector: "os", wrappedKey: "%%%" }))
        ];
        for (const text of invalid) {
            expect(parseKeyFile(text), text).toEqual({ kind: "invalid" });
        }
    });
});

describe("isKdfInBounds", () => {
    it("takes N a power of two from 16384 to 1048576, r 8 to 16, p 1 to 4, at most 512 MiB", () => {
        for (const kdf of [ { N: 16384, r: 8, p: 1 }, { N: 131072, r: 8, p: 1 },
            { N: 524288, r: 8, p: 4 }, { N: 262144, r: 16, p: 1 } ]) {
            expect(isKdfInBounds(kdf), JSON.stringify(kdf)).toBe(true);
        }
        for (const kdf of [ { N: 8192, r: 8, p: 1 }, { N: 2097152, r: 8, p: 1 },
            { N: 131071, r: 8, p: 1 }, { N: 0, r: 8, p: 1 }, { N: 131072, r: 7, p: 1 },
            { N: 131072, r: 17, p: 1 }, { N: 131072, r: 8, p: 0 }, { N: 131072, r: 8, p: 5 },
            { N: 1048576, r: 8, p: 1 }, { N: 524288, r: 16, p: 1 }, { N: 131072.5, r: 8, p: 1 },
            { N: 131072, r: "8", p: 1 }, { N: 131072, r: 8, p: null } ]) {
            expect(isKdfInBounds(kdf), JSON.stringify(kdf)).toBe(false);
        }
    });
});

describe("serializeKeyFile", () => {
    it("writes the fields of each protector in a fixed order, as parseKeyFile reads them", () => {
        const files = [
            fileOf(),
            fileOf({ protector: "password", kdf: KDF, wrappedKey: WRAPPED, key: undefined }),
            fileOf({ protector: "os", wrappedKey: WRAPPED, key: undefined })
        ].map((value) => JSON.parse(JSON.stringify(value)) as KeyFile);
        for (const file of files) {
            const text = serializeKeyFile(file);
            expect(text.endsWith("}\n")).toBe(true);
            expect(parseKeyFile(text)).toEqual({ kind: "valid", file });
            expect(Object.keys(JSON.parse(text)).slice(0, 4))
                .toEqual([ "version", "keyId", "store", "protector" ]);
            expect(Object.keys(JSON.parse(text)).slice(-2)).toEqual([ "state", "stateTag" ]);
        }
    });
});

describe("readKeyFile", () => {
    it("tells an absent file from one that cannot be read", async () => {
        expect(await readKeyFile(dir)).toEqual({ kind: "absent" });
        fs.mkdirSync(path.join(dir, KEY_FILE_NAME));
        expect(await readKeyFile(dir)).toEqual({ kind: "invalid" });
        fs.rmdirSync(path.join(dir, KEY_FILE_NAME));
        fs.writeFileSync(path.join(dir, KEY_FILE_NAME), JSON.stringify(fileOf()));
        expect(await readKeyFile(dir)).toEqual({ kind: "valid", file: fileOf() });
    });
});

describe("publishKeyFile", () => {
    const file = fileOf() as unknown as KeyFile;

    it("publishes a new file readable by its owner alone, leaving no temporary file", async () => {
        expect(await publishKeyFile(dir, file)).toBe(true);
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
        expect(await readKeyFile(dir)).toEqual({ kind: "valid", file });
        if (process.platform !== "win32") {
            expect(fs.statSync(path.join(dir, KEY_FILE_NAME)).mode & 0o777).toBe(0o600);
        }
    });

    it("keeps a file that another writer published first", async () => {
        const first = { ...file, keyId: "First1" };
        expect(await publishKeyFile(dir, first)).toBe(true);
        expect(await publishKeyFile(dir, { ...file, keyId: "Second2" })).toBe(false);
        expect(await readKeyFile(dir)).toEqual({ kind: "valid", file: first });
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
    });

    it("creates the file with wx where the file system has no hard links", async () => {
        const link = vi.spyOn(fs.promises, "link").mockRejectedValue(errorWithCode("EPERM"));
        expect(await publishKeyFile(dir, file)).toBe(true);
        expect(link).toHaveBeenCalledOnce();
        expect(await readKeyFile(dir)).toEqual({ kind: "valid", file });
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);

        link.mockRejectedValue(errorWithCode("ENOTSUP"));
        expect(await publishKeyFile(dir, { ...file, keyId: "Second2" })).toBe(false);
        expect(await readKeyFile(dir)).toEqual({ kind: "valid", file });
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
    });

    it("fails without a trace when the link or the file cannot be written", async () => {
        vi.spyOn(fs.promises, "link").mockRejectedValueOnce(errorWithCode("EIO"));
        await expect(publishKeyFile(dir, file))
            .rejects.toThrow("keyring.json cannot be written: EIO");
        expect(fs.readdirSync(dir)).toEqual([]);

        vi.spyOn(fs.promises, "link").mockRejectedValueOnce(new Error("no code"));
        await expect(publishKeyFile(dir, file)).rejects.toThrow("cannot be written: undefined");
        expect(fs.readdirSync(dir)).toEqual([]);

        const target = path.join(dir, KEY_FILE_NAME);
        const realOpen = fs.promises.open;
        vi.spyOn(fs.promises, "link").mockRejectedValueOnce(errorWithCode("EPERM"));
        vi.spyOn(fs.promises, "open").mockImplementation((filePath, ...rest) => filePath === target
            ? Promise.reject(errorWithCode("EACCES"))
            : realOpen(filePath, ...rest));
        await expect(publishKeyFile(dir, file)).rejects.toThrow("cannot be written: EACCES");
        expect(fs.readdirSync(dir)).toEqual([]);

        await expect(publishKeyFile(path.join(dir, "missing"), file))
            .rejects.toThrow("keyring.json cannot be written: ENOENT");
    });
});

describe("replacing and removing the key file", () => {
    const file = fileOf() as unknown as KeyFile;

    it("replaces the file whole through a temporary file", async () => {
        await replaceKeyFile(dir, file);
        await replaceKeyFile(dir, { ...file, keyId: "Next2" });
        expect(await readKeyFile(dir))
            .toEqual({ kind: "valid", file: { ...file, keyId: "Next2" } });
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);

        vi.spyOn(fs.promises, "rename").mockRejectedValueOnce(errorWithCode("EBUSY"));
        await expect(replaceKeyFile(dir, file))
            .rejects.toThrow("keyring.json cannot be written: EBUSY");
        expect(fs.readdirSync(dir)).toEqual([ KEY_FILE_NAME ]);
        expect(await readKeyFile(dir))
            .toEqual({ kind: "valid", file: { ...file, keyId: "Next2" } });
    });

    it("removes the file, and refuses only a removal that fails", async () => {
        await removeKeyFile(dir);
        await replaceKeyFile(dir, file);
        await removeKeyFile(dir);
        expect(fs.readdirSync(dir)).toEqual([]);

        vi.spyOn(fs.promises, "rm").mockRejectedValueOnce(errorWithCode("EPERM"));
        await expect(removeKeyFile(dir)).rejects.toThrow("keyring.json cannot be removed: EPERM");
    });

    it("sets a file that is not valid aside under a name that is never read", async () => {
        expect(await setAsideKeyFile(dir)).toBeNull();
        fs.writeFileSync(path.join(dir, KEY_FILE_NAME), "garbage");
        const asideName = await setAsideKeyFile(dir);
        expect(asideName).toMatch(/^keyring\.unreadable-\d+\.json$/);
        expect(fs.readdirSync(dir)).toEqual([ asideName ]);
        expect(await readKeyFile(dir)).toEqual({ kind: "absent" });
    });
});

describe("the swap marker", () => {
    it("records the installation of a replacement", async () => {
        expect(await readSwapMarker(dir)).toBeNull();
        await writeSwapMarker(dir, "Marker0001");
        expect(await readSwapMarker(dir)).toBe("Marker0001");
        await writeSwapMarker(dir, "Marker0002");
        expect(await readSwapMarker(dir)).toBe("Marker0002");
        expect(fs.readdirSync(dir)).toEqual([ SWAP_MARKER_NAME ]);
        await removeSwapMarker(dir);
        expect(await readSwapMarker(dir)).toBeNull();
    });

    it("gives an invalid marker a new installation, since it still records a swap", async () => {
        const markerPath = path.join(dir, SWAP_MARKER_NAME);
        for (const text of [ "{ broken", "[]", JSON.stringify({ version: 2, installation: "A1" }),
            JSON.stringify({ version: 1, installation: "with space" }) ]) {
            fs.writeFileSync(markerPath, text);
            const installation = await readSwapMarker(dir);
            expect(installation, text).toMatch(/^[A-Za-z0-9]{16}$/);
            expect(await readSwapMarker(dir)).not.toBe(installation);
        }
        fs.rmSync(markerPath);
        fs.mkdirSync(markerPath);
        expect(await readSwapMarker(dir)).toMatch(/^[A-Za-z0-9]{16}$/);
    });
});

describe("sweepTemporaryFiles", () => {
    it("deletes the temporary files of the key file and the marker, and nothing else", async () => {
        const temporary = [
            "keyring.json.tmp-0123456789abcdef", "keyring-swap.json.tmp-fedcba9876543210"
        ];
        const kept = [ KEY_FILE_NAME, "keyring.json.tmp-short", "keyring.json.tmp-0123456789abcdeg",
            "notification-deliveries.json.tmp", "other.txt" ];
        for (const name of [ ...temporary, ...kept ]) {
            fs.writeFileSync(path.join(dir, name), "x");
        }
        expect(await sweepTemporaryFiles(dir)).toEqual([]);
        expect(fs.readdirSync(dir).sort()).toEqual([ ...kept ].sort());
        expect(await sweepTemporaryFiles(path.join(dir, "missing"))).toEqual([]);
    });

    it("names the temporary files that it cannot delete", async () => {
        fs.writeFileSync(path.join(dir, "keyring.json.tmp-0123456789abcdef"), "x");
        vi.spyOn(fs.promises, "rm").mockRejectedValueOnce(errorWithCode("EBUSY"));
        expect(await sweepTemporaryFiles(dir)).toEqual([ "keyring.json.tmp-0123456789abcdef" ]);
    });
});

describe("tightenPermissions", () => {
    it("does nothing on Windows, which keeps no such bits", () => {
        const stat = vi.spyOn(fs, "statSync");
        expect(tightenPermissions(dir, "win32")).toEqual([]);
        expect(stat).not.toHaveBeenCalled();
    });

    it("takes the bits of others away, and names a file that it cannot change", () => {
        fs.writeFileSync(path.join(dir, KEY_FILE_NAME), "{}");
        fs.writeFileSync(path.join(dir, SWAP_MARKER_NAME), "{}");
        const modes = new Map([ [ KEY_FILE_NAME, 0o100644 ], [ SWAP_MARKER_NAME, 0o100600 ] ]);
        vi.spyOn(fs, "statSync").mockImplementation(((filePath: string) =>
            ({ mode: modes.get(path.basename(filePath)) })) as unknown as typeof fs.statSync);
        const chmod = vi.spyOn(fs, "chmodSync").mockImplementation(() => {});
        expect(tightenPermissions(dir, "linux")).toEqual([]);
        expect(chmod).toHaveBeenCalledExactlyOnceWith(path.join(dir, KEY_FILE_NAME), 0o600);

        chmod.mockImplementation(() => {
            throw errorWithCode("EPERM");
        });
        expect(tightenPermissions(dir, "linux")).toEqual([ KEY_FILE_NAME ]);
    });

    it("skips the files that do not exist, and tightens for real on this system", () => {
        expect(tightenPermissions(dir, "linux")).toEqual([]);
        if (process.platform !== "win32") {
            const keyPath = path.join(dir, KEY_FILE_NAME);
            fs.writeFileSync(keyPath, "{}", { mode: 0o644 });
            fs.chmodSync(keyPath, 0o644);
            expect(tightenPermissions(dir)).toEqual([]);
            expect(fs.statSync(keyPath).mode & 0o777).toBe(0o600);
        }
    });
});

describe("the helpers", () => {
    it("makes random texts of letters and digits", () => {
        expect(newInstallation()).toMatch(/^[A-Za-z0-9]{16}$/);
        expect(newInstallation()).not.toBe(newInstallation());
        expect(randomAlphanumeric(40)).toMatch(/^[A-Za-z0-9]{40}$/);
    });

    it("decodes canonical base64 only", () => {
        expect(decodeBase64("AAEC")?.toString("hex")).toBe("000102");
        expect(decodeBase64("AAE=")?.toString("hex")).toBe("0001");
        expect(decodeBase64("")?.length).toBe(0);
        for (const value of [ "AAE", "AA=C", "A!==", " AAEC", 5, null ]) {
            expect(decodeBase64(value), String(value)).toBeNull();
        }
    });
});
