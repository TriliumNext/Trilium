import { expect, it } from "vitest";

import { toHex } from "./bytes.js";
import { addHashes, createWriteHasher, EMPTY_STATE_HASH, subtractHashes } from "./state_hash.js";
import { createTestKey, hashTestWrite, testHasher } from "./test_encryption.js";

const title = createTestKey("title");
const write = { seq: 118, deviceId: "D", clientChangeId: "c1", value: "Groceries", details: undefined };

it("depends on everything that a device applied, and on the name key", () => {
    const hashes = [
        hashTestWrite(title, write),
        hashTestWrite(createTestKey("content"), write),
        ...[ { seq: 119 }, { deviceId: "E" }, { clientChangeId: "c2" }, { value: "Shopping" }, { value: "" }, { value: undefined } ]
            .map((part) => hashTestWrite(title, { ...write, ...part })),
        createWriteHasher(testHasher, new Uint8Array(32))(title, write)
    ];
    expect(new Set(hashes.map(toHex)).size).toBe(hashes.length);
});

// Devices compare their hashes, so these values must never change.
it("never changes", () => {
    expect(toHex(hashTestWrite(title, write))).toBe("e2868408ce80f157cb4631443c04eaac67fb181e22152420e1dfe387b0e08512");
});

it("adds and subtracts in any order", () => {
    const toNumber = (hash: Uint8Array) => BigInt(`0x${toHex(hash)}`);
    const limit = 2n ** 256n;
    const numbers = [ 1, 2, 3, 4 ].map((seq) => hashTestWrite(title, { ...write, seq })).concat(new Uint8Array(32).fill(255), EMPTY_STATE_HASH);
    for (const a of numbers) {
        for (const b of numbers) {
            expect(toNumber(addHashes(a, b))).toBe((toNumber(a) + toNumber(b)) % limit);
            expect(toNumber(subtractHashes(a, b))).toBe((toNumber(a) - toNumber(b) + limit) % limit);
        }
    }
    expect(toNumber(EMPTY_STATE_HASH)).toBe(0n);
});
