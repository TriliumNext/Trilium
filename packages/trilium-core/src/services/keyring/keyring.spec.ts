import { describe, expect, it } from "vitest";

import { describeKeyringContract, expectCode } from "../../test/keyring_contract.js";
import { MemoryKeyring } from "../../test/memory_keyring.js";
import {
    checkIdentifier,
    checkValue,
    createUnavailableKeyring,
    getKeyring,
    initKeyring,
    KeyringError,
    MAX_VALUE_BYTES
} from "./keyring.js";

describe("the checks of the keyring", () => {
    it("takes letters, digits, '_', '.', ':' and '-', from one to 128 characters", () => {
        for (const identifier of [ "a", "script:Ab3dEf9hJk2m", "trilium:notifications", "x.y-z_1",
            "x".repeat(128) ]) {
            expect(checkIdentifier(identifier)).toBe(identifier);
        }
        for (const identifier of [ "", " ", "a b", "a/b", "a\nb", "ü", "x".repeat(129), 7, null ]) {
            expect(() => checkIdentifier(identifier)).toThrow(new KeyringError("invalid-input"));
        }
    });

    it("takes a string value of at most 64 KiB of UTF-8", () => {
        expect(checkValue("")).toBe("");
        expect(checkValue("x".repeat(MAX_VALUE_BYTES))).toHaveLength(MAX_VALUE_BYTES);
        expect(() => checkValue(undefined)).toThrow(new KeyringError("invalid-input"));
        expect(() => checkValue("x".repeat(MAX_VALUE_BYTES + 1)))
            .toThrow(new KeyringError("too-large"));
        expect(() => checkValue("\u{1F511}".repeat(MAX_VALUE_BYTES / 4 + 1)))
            .toThrow(new KeyringError("too-large"));
    });

    it("gives an error whose message is its code alone", () => {
        const error = new KeyringError("not-approved");
        expect(error).toMatchObject({ name: "KeyringError", code: "not-approved",
            message: "not-approved" });
    });
});

describe("the unavailable store", () => {
    it("is unavailable, accepts any document and refuses everything else", async () => {
        const keyring = createUnavailableKeyring();
        const status = keyring.getStatus();
        expect(status).toEqual({ state: "unavailable", store: "unavailable",
            installation: expect.any(String) });
        expect(createUnavailableKeyring().getStatus().installation).not.toBe(status.installation);

        await keyring.setDocument("documentA");
        await keyring.setDocument(null);
        for (const call of [
            keyring.get("trilium:spec", "a"), keyring.getRevision("trilium:spec", "a"),
            keyring.set("trilium:spec", "a", "value"), keyring.has("trilium:spec", "a"),
            keyring.delete("trilium:spec", "a"), keyring.getNames("trilium:spec"),
            keyring.getOwners("trilium:"), keyring.deleteOwner("trilium:spec", "x"),
            keyring.getDeviceState("a"), keyring.getDeviceStateRevision("a"),
            keyring.setDeviceState("a", "b"), keyring.reset(status.installation)
        ]) {
            await expectCode(call, "unavailable");
        }
        expect(keyring.getStatus()).toEqual(status);
    });

    it("is the keyring of a platform that sets none", () => {
        const unavailable = getKeyring();
        expect(unavailable.getStatus().state).toBe("unavailable");
        expect(getKeyring()).toBe(unavailable);

        const memory = new MemoryKeyring();
        initKeyring(memory);
        expect(getKeyring()).toBe(memory);
    });
});

describeKeyringContract("memory", () => Promise.resolve(new MemoryKeyring()));

describe("the memory store's lock", () => {
    it("locks items and device state with its reason, and still removes an owner", async () => {
        const keyring = new MemoryKeyring();
        await keyring.setDocument("documentA");
        await keyring.set("script:noteA", "token", "value");
        const { installation } = keyring.getStatus();

        keyring.lock("password-missing");
        expect(keyring.getStatus()).toMatchObject({ state: "locked", reason: "password-missing" });
        await expectCode(keyring.get("script:noteA", "token"), "locked");
        await expectCode(keyring.getDeviceState("approval"), "locked");
        await expectCode(keyring.getDeviceStateRevision("approval"), "locked");
        await expectCode(keyring.setDeviceState("approval", "digest"), "locked");
        await keyring.deleteOwner("script:noteA", installation);

        keyring.unlock();
        expect(keyring.getStatus()).toMatchObject({ state: "unlocked", unreadable: 0 });
        expect(await keyring.get("script:noteA", "token")).toBeNull();
    });

    it("lifts the lock at a reset", async () => {
        const keyring = new MemoryKeyring();
        await keyring.setDocument("documentA");
        keyring.lock("key-missing");
        await keyring.reset(keyring.getStatus().installation);
        expect(keyring.getStatus().state).toBe("unlocked");
    });
});
