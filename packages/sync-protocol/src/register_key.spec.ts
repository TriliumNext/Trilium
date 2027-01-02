import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { computeEntityHandle, computeRegisterKey, createRegisterKeyMaker, type Hasher, getEntityHandle, getHomeHandle, isRegisterKey } from "./register_key.js";
import { TREE_REGISTER } from "./register_name.js";
import { testHasher as hasher } from "./test_encryption.js";

const nameKey = new Uint8Array(32).fill(7);
const NOTE = { home: "abc123", type: "note", id: "abc123" };
const LABEL = { home: "abc123", type: "attribute", id: "xyz789" };

describe("register keys", () => {
    it("consists of the home, the entity and the field", () => {
        const hex = (message: string, bytes: number) => createHmac("sha256", nameKey).update(message).digest("hex").slice(0, bytes * 2);
        expect(computeRegisterKey(hasher, nameKey, { entity: LABEL, field: "value" })).toBe(
            hex("note:abc123", 16) + hex("note:abc123/attribute:xyz789", 16) + hex("note:abc123/attribute:xyz789/value", 8)
        );
    });

    // The relay compares keys with those of years ago, so these values must never change.
    it("never changes", () => {
        expect(computeRegisterKey(hasher, nameKey, { entity: NOTE, field: "title" })).toBe("4060f719e9d3623d993f0173d4a304844060f719e9d3623d993f0173d4a30484b7e0604247c1df23");
        expect(computeRegisterKey(hasher, nameKey, { entity: LABEL, field: "value" })).toBe("4060f719e9d3623d993f0173d4a30484d5a4a6f71f8399239e0fde41af6cf13f2b0e71991b378f62");
        expect(computeRegisterKey(hasher, nameKey, TREE_REGISTER)).toBe("85c39471d8519c55e56b59c894ce772a85c39471d8519c55e56b59c894ce772ae2b1c70156daf313");
    });

    it("tells which registers belong together without the name key", () => {
        const title = computeRegisterKey(hasher, nameKey, { entity: NOTE, field: "title" });
        const value = computeRegisterKey(hasher, nameKey, { entity: LABEL, field: "value" });
        const noteHandle = computeEntityHandle(hasher, nameKey, NOTE);
        const labelHandle = computeEntityHandle(hasher, nameKey, LABEL);

        expect(getEntityHandle(title)).toBe(noteHandle);
        expect(getEntityHandle(value)).toBe(labelHandle);
        expect(labelHandle).not.toBe(noteHandle);
        expect(getHomeHandle(labelHandle)).toBe(noteHandle);
        expect(getHomeHandle(noteHandle)).toBe(noteHandle);
    });

    it("is the same if many are computed", () => {
        const compute = createRegisterKeyMaker(hasher, nameKey);
        for (const name of [ { entity: NOTE, field: "title" }, { entity: NOTE, field: "type" }, { entity: LABEL, field: "value" }, TREE_REGISTER, { entity: NOTE, field: "title" } ]) {
            expect(compute(name)).toBe(computeRegisterKey(hasher, nameKey, name));
        }
    });

    it("depends on the name key", () => {
        const name = { entity: NOTE, field: "title" };
        expect(computeRegisterKey(hasher, new Uint8Array(32), name)).not.toBe(computeRegisterKey(hasher, nameKey, name));
    });

    it("recognizes the form of a key", () => {
        const key = computeRegisterKey(hasher, nameKey, { entity: NOTE, field: "title" });
        expect(isRegisterKey(key)).toBe(true);
        for (const text of [ "", key.slice(1), `${key}0`, `${key}\n`, key.replace(/^./, "g"), "A".repeat(80) ]) {
            expect(isRegisterKey(text), text).toBe(false);
        }
    });

    it("refuses a hash that is not SHA-256", () => {
        const wrong: Hasher = { ...hasher, hmacSha256: () => new Uint8Array(20) };
        expect(() => computeEntityHandle(wrong, nameKey, NOTE)).toThrow("32 bytes");
    });
});
