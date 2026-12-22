import { describe, expect, it } from "vitest";

import {
    deriveSubkey,
    encodeParts,
    isTagOf,
    ITEM_KEY_LABEL,
    open,
    openItem,
    seal,
    sealItem,
    STATE_KEY_LABEL,
    tagText
} from "./sealing.js";

const DATA_KEY = Buffer.from(Array.from({ length: 32 }, (_, index) => index));
const NONCE = Buffer.from(Array.from({ length: 12 }, (_, index) => 0xa0 + index));
const BINDING = {
    keyId: "KEYID0000001", documentId: "documentA", owner: "trilium:spec", name: "token"
};
const VALUE = "correct horse battery staple";
// Computed with WebCrypto, independently of sealing.ts: HKDF-SHA256 and AES-256-GCM.
const ITEM_KEY_HEX = "af4b2ba1d5821ff628cad9664d3e08c2a051b06f0a501640e46c5a9f0de79264";
const ROW_HEX = "01a0a1a2a3a4a5a6a7a8a9aaabf92aff0d46d2d9bc8471dcc40ad1e0a3ddd3a3f3c06e2c0e33b789"
    + "c24cdf546a3f1efd8d65381812e7a4be50";

describe("the subkeys of the data key", () => {
    it("derives 32 bytes per label, the item key matching HKDF-SHA256", () => {
        const itemKey = deriveSubkey(DATA_KEY, ITEM_KEY_LABEL);
        expect(itemKey.toString("hex")).toBe(ITEM_KEY_HEX);
        expect(deriveSubkey(DATA_KEY, STATE_KEY_LABEL)).toHaveLength(32);
        expect(deriveSubkey(DATA_KEY, STATE_KEY_LABEL).equals(itemKey)).toBe(false);
        expect(deriveSubkey(Buffer.alloc(32, 1), ITEM_KEY_LABEL).equals(itemKey)).toBe(false);
    });
});

describe("a sealed item", () => {
    const itemKey = deriveSubkey(DATA_KEY, ITEM_KEY_LABEL);

    it("has the known bytes of format 1 for a fixed key, nonce and value", () => {
        const row = sealItem(itemKey, BINDING, VALUE, NONCE);
        expect(row.toString("hex")).toBe(ROW_HEX);
        expect(openItem(itemKey, BINDING, Buffer.from(ROW_HEX, "hex"))).toBe(VALUE);
    });

    it("differs at every seal of one value, and opens each time", () => {
        const first = sealItem(itemKey, BINDING, VALUE);
        const second = sealItem(itemKey, BINDING, VALUE);
        expect(first.equals(second)).toBe(false);
        expect(openItem(itemKey, BINDING, first)).toBe(VALUE);
        expect(openItem(itemKey, BINDING, second)).toBe(VALUE);
        expect(openItem(itemKey, BINDING, sealItem(itemKey, BINDING, ""))).toBe("");
    });

    it("does not open for another key, owner, name, document or key ID", () => {
        const row = sealItem(itemKey, BINDING, VALUE);
        for (const field of [ "keyId", "documentId", "owner", "name" ] as const) {
            expect(openItem(itemKey, { ...BINDING, [field]: `${BINDING[field]}x` }, row), field)
                .toBeNull();
        }
        expect(openItem(deriveSubkey(Buffer.alloc(32, 7), ITEM_KEY_LABEL), BINDING, row))
            .toBeNull();
    });

    it("does not open with a flipped bit, a shortened tag or another format byte", () => {
        const row = sealItem(itemKey, BINDING, VALUE);
        for (let index = 0; index < row.length; index++) {
            const flipped = Buffer.from(row);
            flipped[index] ^= 0x01;
            expect(openItem(itemKey, BINDING, flipped), `byte ${index}`).toBeNull();
        }
        expect(openItem(itemKey, BINDING, row.subarray(0, row.length - 4))).toBeNull();
        expect(openItem(itemKey, BINDING, row.subarray(0, 20))).toBeNull();
        expect(openItem(itemKey, BINDING, Buffer.alloc(0))).toBeNull();
        expect(openItem(itemKey, BINDING, Buffer.concat([ Buffer.from([ 2 ]), row.subarray(1) ])))
            .toBeNull();
    });
});

describe("the seal of a wrapped key", () => {
    it("authenticates its associated data, and refuses a seal too short for a tag", () => {
        const key = Buffer.alloc(32, 3);
        const sealed = seal(key, Buffer.from("data key"), Buffer.from("header"));
        expect(open(key, sealed, Buffer.from("header"))?.toString()).toBe("data key");
        expect(open(key, sealed, Buffer.from("headers"))).toBeNull();
        expect(open(key, sealed.subarray(0, 27), Buffer.from("header"))).toBeNull();
    });

    it("prefixes each part with its length, so that no two lists give one text", () => {
        expect(encodeParts([ "ab", "c" ]).equals(encodeParts([ "a", "bc" ]))).toBe(false);
        expect(encodeParts([ "", "" ]).equals(encodeParts([ "" ]))).toBe(false);
        expect(encodeParts([ "é", Buffer.from([ 1, 2 ]) ]).toString("hex"))
            .toBe("00000002c3a9000000020102");
    });
});

describe("the tag of the device state", () => {
    it("matches its own text and key only", () => {
        const stateKey = deriveSubkey(DATA_KEY, STATE_KEY_LABEL);
        const tag = tagText(stateKey, "state");
        expect(isTagOf(stateKey, "state", tag)).toBe(true);
        expect(isTagOf(stateKey, "state!", tag)).toBe(false);
        expect(isTagOf(Buffer.alloc(32), "state", tag)).toBe(false);
        expect(isTagOf(stateKey, "state", tag.slice(0, 8))).toBe(false);
        expect(isTagOf(stateKey, "state", "")).toBe(false);
    });
});
