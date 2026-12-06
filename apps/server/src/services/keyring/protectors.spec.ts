import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, describe, expect, it, vi } from "vitest";

import { KEY_FILE_VERSION, type KdfParameters, type KeyFile } from "./key_file.js";
import {
    chooseProtector,
    DEFAULT_KDF,
    derivePasswordKey,
    type KeyringEnvironment,
    openKey,
    type OsKeyProtector,
    passwordHeader,
    protectKey,
    type ProtectorContext,
    readKeyringEnvironment
} from "./protectors.js";

const FAST_KDF = { N: 16384, r: 8, p: 1 };
const DATA_KEY = Buffer.alloc(32, 0x42);
const PASSWORD = "correct horse battery";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trilium-keyring-protectors-"));

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

function environmentOf(overrides: Partial<KeyringEnvironment> = {}): KeyringEnvironment {
    return { password: null, previousPassword: null, protector: null, reason: null, ...overrides };
}

function contextOf(environment: Partial<KeyringEnvironment>, osProtector?: OsKeyProtector) {
    return { environment: environmentOf(environment), osProtector, kdf: FAST_KDF };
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

/** A key file around protected fields, with the header fields that a protector reads. */
async function keyFileOf(protector: "file" | "password" | "os", context: ProtectorContext) {
    const fields = await protectKey(protector, DATA_KEY, "KeyId01", context);
    return {
        ...fields, version: KEY_FILE_VERSION, keyId: "KeyId01", store: "sealed-table",
        state: { installation: "Install1", entries: [] }, stateTag: ""
    } as KeyFile;
}

describe("readKeyringEnvironment", () => {
    it("reads nothing from an empty environment", () => {
        expect(readKeyringEnvironment({})).toEqual(environmentOf());
        expect(readKeyringEnvironment({
            TRILIUM_KEYRING_PASSWORD: "", TRILIUM_KEYRING_PROTECTOR: ""
        })).toEqual(environmentOf());
    });

    it("reads the passwords and the protector, removing the passwords from the environment", () => {
        const env: Record<string, string | undefined> = {
            TRILIUM_KEYRING_PASSWORD: PASSWORD,
            TRILIUM_KEYRING_PASSWORD_PREVIOUS: "the old password",
            TRILIUM_KEYRING_PROTECTOR: "password",
            OTHER: "kept"
        };
        expect(readKeyringEnvironment(env)).toEqual(environmentOf({
            password: PASSWORD, previousPassword: "the old password", protector: "password"
        }));
        expect(env).toEqual({ TRILIUM_KEYRING_PROTECTOR: "password", OTHER: "kept" });
    });

    it("reads a password file without one line break at its end, and keeps the path", () => {
        for (const [ text, expected ] of [
            [ `${PASSWORD}\n`, PASSWORD ], [ `${PASSWORD}\r\n`, PASSWORD ],
            [ `${PASSWORD}\n\n`, `${PASSWORD}\n` ], [ PASSWORD, PASSWORD ]
        ]) {
            const filePath = path.join(dir, "password.txt");
            fs.writeFileSync(filePath, text);
            const env = { TRILIUM_KEYRING_PASSWORD_FILE: filePath };
            expect(readKeyringEnvironment(env).password, JSON.stringify(text)).toBe(expected);
            expect(env).toEqual({ TRILIUM_KEYRING_PASSWORD_FILE: filePath });
        }
        const previousPath = path.join(dir, "previous.txt");
        fs.writeFileSync(previousPath, "the old password\n");
        expect(readKeyringEnvironment({ TRILIUM_KEYRING_PASSWORD_PREVIOUS_FILE: previousPath }))
            .toEqual(environmentOf({ previousPassword: "the old password" }));
    });

    it("locks with configuration: a doubled variable, a missing file, an unknown protector", () => {
        const filePath = path.join(dir, "password.txt");
        fs.writeFileSync(filePath, PASSWORD);
        for (const env of [
            { TRILIUM_KEYRING_PASSWORD: PASSWORD, TRILIUM_KEYRING_PASSWORD_FILE: filePath },
            {
                TRILIUM_KEYRING_PASSWORD_PREVIOUS: PASSWORD,
                TRILIUM_KEYRING_PASSWORD_PREVIOUS_FILE: filePath
            },
            { TRILIUM_KEYRING_PASSWORD_FILE: path.join(dir, "missing.txt") },
            { TRILIUM_KEYRING_PROTECTOR: "vault" }
        ]) {
            expect(readKeyringEnvironment({ ...env }).reason, JSON.stringify(env))
                .toBe("configuration");
        }
    });

    it("locks with password-weak for a password of fewer than 8 characters", () => {
        expect(readKeyringEnvironment({ TRILIUM_KEYRING_PASSWORD: "1234567" }).reason)
            .toBe("password-weak");
        expect(readKeyringEnvironment({ TRILIUM_KEYRING_PASSWORD: "12345678" }).reason).toBeNull();
        // Counted in characters, not in UTF-16 units: seven keys are 14 units.
        expect(readKeyringEnvironment({ TRILIUM_KEYRING_PASSWORD: "\u{1F511}".repeat(7) }).reason)
            .toBe("password-weak");
        expect(readKeyringEnvironment({
            TRILIUM_KEYRING_PASSWORD: PASSWORD, TRILIUM_KEYRING_PASSWORD_PREVIOUS: "short"
        }).reason).toBeNull();
    });
});

describe("chooseProtector", () => {
    it("takes the named protector where it can be used, else password, os and file", () => {
        const cases: [ Partial<KeyringEnvironment>, boolean, string ][] = [
            [ {}, false, "file" ],
            [ {}, true, "os" ],
            [ { password: PASSWORD }, true, "password" ],
            [ { protector: "file", password: PASSWORD }, true, "file" ],
            [ { protector: "os", password: PASSWORD }, true, "os" ],
            [ { protector: "os", password: PASSWORD }, false, "password" ],
            [ { protector: "os" }, false, "file" ],
            [ { protector: "password" }, true, "os" ],
            [ { protector: "password", password: PASSWORD }, false, "password" ]
        ];
        for (const [ environment, isOsAvailable, expected ] of cases) {
            expect(chooseProtector(environmentOf(environment), isOsAvailable),
                `${JSON.stringify(environment)} ${isOsAvailable}`).toBe(expected);
        }
    });
});

describe("the file protector", () => {
    it("keeps the data key in the file", async () => {
        const context = contextOf({});
        const file = await keyFileOf("file", context);
        expect(file).toMatchObject({ protector: "file", key: DATA_KEY.toString("base64") });
        expect(await openKey(file, context)).toEqual({
            key: DATA_KEY, isOpenedWithPrevious: false, shouldReEncrypt: false
        });
    });
});

describe("the password protector", () => {
    it("wraps the key under the password, with a new salt at every wrap", async () => {
        const context = contextOf({ password: PASSWORD });
        const file = await keyFileOf("password", context);
        expect(file).toMatchObject({ protector: "password", kdf: { name: "scrypt", ...FAST_KDF } });
        expect(file.protector === "password" && Buffer.from(file.kdf.salt, "base64"))
            .toHaveLength(16);
        expect(JSON.stringify(file)).not.toContain(DATA_KEY.toString("base64"));
        expect(await openKey(file, context)).toEqual({
            key: DATA_KEY, isOpenedWithPrevious: false, shouldReEncrypt: false
        });
        const again = await keyFileOf("password", context);
        expect(again.protector === "password" && again.kdf.salt)
            .not.toBe(file.protector === "password" && file.kdf.salt);
    });

    it("opens with the previous password, and tells a missing from a wrong password", async () => {
        const file = await keyFileOf("password", contextOf({ password: "the old password" }));
        expect(await openKey(file, contextOf({
            password: PASSWORD, previousPassword: "the old password"
        }))).toEqual({ key: DATA_KEY, isOpenedWithPrevious: true, shouldReEncrypt: false });
        expect(await openKey(file, contextOf({}))).toEqual({ reason: "password-missing" });
        expect(await openKey(file, contextOf({ previousPassword: "the old password" })))
            .toEqual({ reason: "password-missing" });
        expect(await openKey(file, contextOf({ password: PASSWORD })))
            .toEqual({ reason: "password-wrong" });
        expect(await openKey(file, contextOf({
            password: PASSWORD, previousPassword: "another one"
        }))).toEqual({ reason: "password-wrong" });
    });

    it("authenticates every field of the header with the wrapped key", async () => {
        const context = contextOf({ password: PASSWORD });
        const file = await keyFileOf("password", context) as
            Extract<KeyFile, { protector: "password" }>;
        const changed: KeyFile[] = [
            { ...file, keyId: "KeyId02" },
            { ...file, kdf: { ...file.kdf, N: 32768 } },
            { ...file, kdf: { ...file.kdf, r: 9 } },
            { ...file, kdf: { ...file.kdf, p: 2 } },
            { ...file, kdf: { ...file.kdf, salt: Buffer.alloc(16, 1).toString("base64") } }
        ];
        for (const tampered of changed) {
            expect(await openKey(tampered, context)).toEqual({ reason: "password-wrong" });
        }
        const header = passwordHeader("KeyId01", file.kdf);
        expect(passwordHeader("KeyId01", { ...file.kdf, N: 32768 }).equals(header)).toBe(false);
    });

    it("refuses to wrap without a password", async () => {
        await expect(protectKey("password", DATA_KEY, "KeyId01", contextOf({})))
            .rejects.toThrow("no password");
    });

    it("derives a key with the default parameters, which exceed Node's memory limit", async () => {
        const kdf: KdfParameters = {
            name: "scrypt", ...DEFAULT_KDF, salt: Buffer.alloc(16, 2).toString("base64")
        };
        expect(DEFAULT_KDF).toEqual({ N: 131072, r: 8, p: 1 });
        const key = await derivePasswordKey(PASSWORD, kdf);
        expect(key).toHaveLength(32);
        expect((await derivePasswordKey(PASSWORD, kdf)).equals(key)).toBe(true);
        expect((await derivePasswordKey(`${PASSWORD}!`, kdf)).equals(key)).toBe(false);
    }, 20_000);

    it("rejects a derivation that scrypt refuses", async () => {
        await expect(derivePasswordKey(PASSWORD, {
            name: "scrypt", N: 3, r: 8, p: 1, salt: ""
        })).rejects.toThrow();
    });
});

describe("the os protector", () => {
    it("has the operating system seal the key ID and the key", async () => {
        const osProtector = fakeOs();
        const seal = vi.spyOn(osProtector, "seal");
        const context = contextOf({}, osProtector);
        const file = await keyFileOf("os", context);
        expect(seal).toHaveBeenCalledWith(JSON.stringify({
            keyId: "KeyId01", key: DATA_KEY.toString("base64")
        }));
        expect(await openKey(file, context)).toEqual({
            key: DATA_KEY, isOpenedWithPrevious: false, shouldReEncrypt: false
        });

        const rotated = fakeOs({
            open: async (blob) => ({ ...await fakeOs().open(blob), shouldReEncrypt: true })
        });
        expect(await openKey(file, contextOf({}, rotated)))
            .toMatchObject({ shouldReEncrypt: true });
    });

    it("locks with os-keyring when the keyring is gone, refuses or gives another key", async () => {
        const file = await keyFileOf("os", contextOf({}, fakeOs()));
        const refusals: (OsKeyProtector | undefined)[] = [
            undefined,
            fakeOs({ isAvailable: async () => false }),
            fakeOs({ open: async () => Promise.reject(new Error("locked")) }),
            fakeOs({ open: async () => ({ text: "not json", shouldReEncrypt: false }) }),
            fakeOs({ open: async () => ({ text: JSON.stringify({ keyId: "KeyId99",
                key: DATA_KEY.toString("base64") }), shouldReEncrypt: false }) }),
            fakeOs({ open: async () => ({ text: JSON.stringify({ keyId: "KeyId01",
                key: Buffer.alloc(16).toString("base64") }), shouldReEncrypt: false }) }),
            fakeOs({ open: async () => ({ text: JSON.stringify({ keyId: "KeyId01", key: "%" }),
                shouldReEncrypt: false }) })
        ];
        for (const [ index, osProtector ] of refusals.entries()) {
            expect(await openKey(file, contextOf({}, osProtector)), String(index))
                .toEqual({ reason: "os-keyring" });
        }
    });

    it("refuses to seal without a registered keyring", async () => {
        await expect(protectKey("os", DATA_KEY, "KeyId01", contextOf({})))
            .rejects.toThrow("not registered");
    });
});
