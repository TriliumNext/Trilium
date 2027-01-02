import { webcrypto } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { concatBytes, toHex } from "./bytes.js";
import type { Change } from "./change.js";
import { findForgery, findMissingPart, InvalidChangeError, openChange, type OpenOptions, sealChange, type SealOptions, type WriteDetails } from "./change_crypto.js";
import { CHUNK_BYTES, createContent, formatContent, getChunkIds } from "./content.js";
import type { KeyPair } from "./crypto.js";
import { getPaddedBlobSize, getPaddedValueSize } from "./padding.js";
import { computeRegisterKey, type RegisterKey } from "./register_key.js";
import type { RegisterName } from "./register_name.js";
import { createNoise, testCompressor as compressor, testHasher as hasher } from "./test_encryption.js";
import { createWebCrypto, type WebCrypto } from "./web_crypto.js";
import { decodeChange, encodeChange, encodeSignedPart, hashSegment } from "./wire_format.js";

const crypto = createWebCrypto(webcrypto as unknown as WebCrypto);
const nameKey = new Uint8Array(32).fill(7);

const note = { home: "abc", type: "note", id: "abc" };
const NAMES = {
    title: { entity: note, field: "title" },
    content: { entity: note, field: "content" },
    label: { entity: { home: "abc", type: "attribute", id: "xyz" }, field: "value" },
    branch: { entity: { home: "abc", type: "branch", id: "root_abc" }, field: "position" },
    tree: { entity: null, field: "tree" }
} satisfies Record<string, RegisterName>;
const keyOf = (name: RegisterName) => computeRegisterKey(hasher, nameKey, name);
const details = new Map(Object.values(NAMES).map((name): [ RegisterKey, WriteDetails ] =>
    [ keyOf(name), { name, time: 1_800_000_000_000, minReaderVersion: "0.112.0" } ]));

let author: KeyPair;
let scopes: Record<"home" | "shared", KeyPair>;
let sealOptions: SealOptions;
let openOptions: OpenOptions;

const outgoing = (values: Partial<Record<keyof typeof NAMES, string>>, describe = (key: RegisterKey) => details.get(key) ?? { name: NAMES.title, time: 0, minReaderVersion: "" }) => {
    const entries = Object.entries(values).map(([ name, value ]): [ RegisterKey, string ] => [ keyOf(NAMES[name as keyof typeof NAMES]), value ]);
    return {
        metadata: {
            deviceId: "D", clientChangeId: "c1", counter: 1, log: "L1", seen: 0,
            base: new Map(entries.map(([ key ]) => [ key, 0 ])), writes: entries.map(([ key ]) => key).sort()
        },
        values: new Map(entries),
        details: new Map(entries.map(([ key ]) => [ key, describe(key) ]))
    };
};

/** Replaces the scopes that a device holds. */
const holding = (...held: (keyof typeof scopes)[]): OpenOptions => ({
    ...openOptions, getScopeKey: (scope, generation) => generation === 2 && held.includes(scope as "home") ? scopes[scope as "home"] : undefined
});

const readValues = async (change: Change, options: OpenOptions) => {
    const { change: { values }, faults } = await openChange(1, change, options);
    return {
        values: Object.fromEntries(Object.entries(NAMES).filter(([ , name ]) => values.has(keyOf(name))).map(([ id, name ]) => [ id, values.get(keyOf(name)) ])),
        faults: faults.map(({ registerKey, reason }) => [ Object.entries(NAMES).find(([ , name ]) => keyOf(name) === registerKey)?.[0], reason ])
    };
};

beforeAll(async () => {
    author = await crypto.generateSigningKeys();
    scopes = { home: await crypto.generateEncryptionKeys(), shared: await crypto.generateEncryptionKeys() };
    sealOptions = {
        crypto, hasher, compressor, signingKey: author.privateKey, checks: new Map(), dataVersion: 251,
        // The note is in both scopes, and its branch and the tree only in the first.
        getScopeKeys: ({ entity }) => ([ "home", "shared" ] as const)
            .filter((scope) => scope === "home" || (entity !== null && entity.type !== "branch"))
            .map((scope) => ({ scope, generation: 2, publicKey: scopes[scope].publicKey }))
    };
    openOptions = { crypto, hasher, compressor, nameKey, getSigningKey: (id) => id === "D" ? author.publicKey : undefined, getScopeKey: () => undefined };
});

describe("a change", () => {
    it("is read by the devices of its scopes, and only by them", async () => {
        const values = { title: "Groceries", label: "red", branch: "10", tree: "x" };
        const change = decodeChange(encodeChange(await sealChange(outgoing(values), sealOptions)));
        expect(change.metadata).toMatchObject({ scopes: [ "home", "shared" ], dataVersion: 251 });
        // The note shares one key with its label. The branch and the document have their own.
        expect(change.changeKeys.map((keys) => [ ...keys.keys() ])).toEqual([ [ "home", "shared" ], [ "home" ], [ "home" ] ]);
        expect(findMissingPart(change)).toBeNull();

        expect(await readValues(change, holding("home"))).toEqual({ values, faults: [] });
        expect(await readValues(change, holding("home", "shared"))).toEqual({ values, faults: [] });
        expect(await readValues(change, holding("shared"))).toEqual({
            values: { title: "Groceries", label: "red" }, faults: [ [ "branch", "key" ], [ "tree", "key" ] ]
        });
        expect(await readValues(change, holding())).toMatchObject({ values: {}, faults: { length: 4 } });
    });

    it("tells the relay which chunks a content needs, and nothing else of it", async () => {
        const content = createContent("blob1", createNoise(9 * 1024 * 1024), { crypto, hasher, compressor });
        const values = { title: "Groceries", content: formatContent(content) };
        const change = await sealChange(outgoing(values), sealOptions);
        const segment = change.segments.find(({ registerKey }) => registerKey === keyOf(NAMES.content));
        expect(change.segments.map(({ chunks }) => chunks.length)).toEqual([ 0, 3 ]);
        expect(segment?.chunks).toEqual(getChunkIds(content));
        expect(await readValues(change, holding("home"))).toEqual({ values, faults: [] });
        for (const secret of [ "blob1", toHex(content.chunks[0].chunkKey), toHex(content.chunks[0].hash) ]) {
            expect(Buffer.from(encodeChange(change)).includes(secret)).toBe(false);
        }
        await expect(sealChange(outgoing({ content: "text" }), sealOptions)).rejects.toThrow("The value of note:abc/content isn't a content");
    });

    it("refuses a content if the relay was told of other chunks", async () => {
        const content = formatContent(createContent("blob1", createNoise(5000), { crypto, hasher, compressor }));
        const change = await sealChange(outgoing({ content }), sealOptions);
        const segment = { ...change.segments[0], chunks: [ "f".repeat(32) ] };
        // The author signs the wrong list, so only the value shows that it is wrong.
        const signedPart = encodeSignedPart({ ...change.metadata, segmentHashes: new Map([ [ segment.registerKey, hashSegment(hasher, segment) ] ]) });
        const signature = await crypto.sign(author.privateKey, concatBytes(new TextEncoder().encode("trilium-sync2/change\0"), signedPart));
        const wrong = decodeChange(encodeChange({ ...change, signedPart, signature, segments: [ segment ] }));
        expect(await readValues(wrong, holding("home"))).toEqual({ values: {}, faults: [ [ "content", "chunks" ] ] });
    });

    it("passes on a content that only a newer version can read", async () => {
        const content = formatContent(createContent("blob1", createNoise(5000), { crypto, hasher, compressor }));
        const newer = { ...crypto, encrypt: (key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, data: Uint8Array) =>
            crypto.encrypt(key, nonce, new Uint8Array(Buffer.from(Buffer.from(plaintext).toString("latin1").replace("blobId", "blobID"), "latin1")), data) };
        const change = await sealChange(outgoing({ content }), { ...sealOptions, crypto: newer, compressor: { ...compressor, deflate: (data) => data } });
        expect(await readValues(change, holding("home"))).toEqual({ values: { content: content.replace("blobId", "blobID") }, faults: [] });
    });

    it("is smaller if a value can be compressed", async () => {
        const sealed = async (title: string, options = sealOptions) => {
            const change = await sealChange(outgoing({ title }), options);
            expect(await readValues(change, holding("home"))).toEqual({ values: { title }, faults: [] });
            return change.segments[0].ciphertext.length - 16;
        };
        expect(await sealed("Milk. 🍓 ".repeat(400))).toBe(128);
        expect(await sealed("a".repeat(CHUNK_BYTES))).toBeLessThan(10_000);
        // A binary content is in hexadecimal, which takes twice its size.
        const binary = formatContent(createContent("b", createNoise(4096), { crypto, hasher, compressor }));
        expect(binary.length).toBeGreaterThan(8192);
        expect(await sealed(binary)).toBeLessThan(5000);
        // The padding can hide what the compression saves. Then the value stays as it is.
        const calls: number[] = [];
        const recording = { ...sealOptions, compressor: { ...compressor, deflate: (data: Uint8Array) => {
            calls.push(data.length);
            return data;
        } } };
        expect([ await sealed("a", recording), calls ]).toEqual([ 128, [] ]);
        expect([ await sealed("a".repeat(200), recording), calls ]).toEqual([ 256, [ 200 ] ]);
        await sealed("a".repeat(CHUNK_BYTES + 1), recording);
        expect(calls).toHaveLength(1);
    });

    it("refuses a compressed value that isn't valid", async () => {
        const read = async (deflate: (data: Uint8Array) => Uint8Array, inflate = compressor.inflate, length = 1000) => {
            const change = await sealChange(outgoing({ title: "a".repeat(length) }), { ...sealOptions, compressor: { deflate, inflate } });
            return readValues(change, { ...holding("home"), compressor: { deflate, inflate } });
        };
        const fault = { values: {}, faults: [ [ "title", "value" ] ] };
        expect(await read(() => new Uint8Array([ 255 ]))).toEqual(fault);
        expect(await read((data) => compressor.deflate(data.subarray(1)))).toEqual(fault);
        expect(await read(compressor.deflate, () => new Uint8Array([ 0xff ]))).toEqual(fault);
        // A value that says that it is huge isn't even opened.
        let isHuge = false;
        const huge = { ...crypto, encrypt: (key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, data: Uint8Array) => {
            const start = Buffer.from(plaintext).indexOf(Buffer.from([ 0x1a, 0, 0x40, 0, 0 ]));
            // The change key is encrypted too.
            if (start > 0) {
                plaintext[start + 4] = 1;
                isHuge = true;
            }
            return crypto.encrypt(key, nonce, plaintext, data);
        } };
        const sizes: number[] = [];
        const change = await sealChange(outgoing({ title: "a".repeat(CHUNK_BYTES) }), { ...sealOptions, crypto: huge });
        expect(await readValues(change, { ...holding("home"), compressor: { ...compressor, inflate: (_, size) => {
            sizes.push(size);
            return null;
        } } })).toEqual(fault);
        expect([ isHuge, sizes ]).toEqual([ true, [] ]);
    });

    it("arrives with what belongs to each value", async () => {
        const migrated = { name: NAMES.title, time: 5, minReaderVersion: "0.113.0", migratedFrom: { log: "L0", seq: 9 } };
        const change = await sealChange(outgoing({ title: "Groceries" }, () => migrated), sealOptions);
        const opened = await openChange(3, change, holding("home"));
        expect(opened.change).toMatchObject({ seq: 3, metadata: { deviceId: "D", writes: [ keyOf(NAMES.title) ] } });
        expect(opened.change.details).toEqual(new Map([ [ keyOf(NAMES.title), migrated ] ]));
        expect((await openChange(3, await sealChange(outgoing({ title: "" }), sealOptions), holding("home"))).change.details).toEqual(new Map([ [ keyOf(NAMES.title), details.get(keyOf(NAMES.title)) ] ]));
        await expect(sealChange({ ...outgoing({ title: "a" }), details: new Map() }, sealOptions)).rejects.toThrow("has no name");
    });

    it("shows the relay neither values nor names, and not when a value is written twice", async () => {
        const [ first, second ] = [ await sealChange(outgoing({ title: "Groceries" }), sealOptions), await sealChange(outgoing({ title: "Groceries" }), sealOptions) ];
        for (const secret of [ "Groceries", "title", "abc", "0.112.0" ]) {
            expect(Buffer.from(encodeChange(first)).includes(secret)).toBe(false);
        }
        expect(toHex(first.segments[0].ciphertext)).not.toBe(toHex(second.segments[0].ciphertext));
        // The same size as another short title, with the tag of AES-GCM.
        expect((await sealChange(outgoing({ title: "A" }), sealOptions)).segments[0].ciphertext).toHaveLength(128 + 16);
        expect(first.segments[0].ciphertext).toHaveLength(128 + 16);
    });

    it("computes one exchange for each scope, and opens each key once", async () => {
        let exchanges = 0;
        let decryptions = 0;
        const counting = { ...crypto, decrypt: (...args: Parameters<typeof crypto.decrypt>) => {
            decryptions++;
            return crypto.decrypt(...args);
        }, agree: (...args: Parameters<typeof crypto.agree>) => {
            exchanges++;
            return crypto.agree(...args);
        } };
        const change = await sealChange(outgoing({ title: "a", label: "l", branch: "b", tree: "c" }), { ...sealOptions, crypto: counting });
        expect(exchanges).toBe(2);
        await openChange(1, change, { ...holding("home"), crypto: counting });
        expect(exchanges).toBe(3);
        // Four values, and the keys of the note, the branch and the document.
        expect(decryptions).toBe(4 + 3);
    });

    it("can still be verified after compaction dropped a segment", async () => {
        const change = await sealChange(outgoing({ title: "Groceries", label: "red" }), sealOptions);
        const compacted = { ...change, segments: change.segments.slice(1) };
        const opened = await openChange(1, compacted, holding("home"));
        expect(opened.faults).toEqual([]);
        expect(opened.change.metadata.writes).toHaveLength(2);
        expect([ ...opened.change.values.values() ]).toEqual([ "red" ]);
        expect(findMissingPart(compacted)).toBe("A segment is missing");
    });
});

// Devices read changes from years ago, so with the same keys, this result must never change.
it("always has the same form", async () => {
    const subtle = webcrypto.subtle;
    const pkcs8 = (algorithm: number, byte: number) => concatBytes(new Uint8Array([ 0x30, 0x2e, 2, 1, 0, 0x30, 5, 6, 3, 0x2b, 0x65, algorithm, 4, 0x22, 4, 0x20 ]), new Uint8Array(32).fill(byte));
    const signingKey = await subtle.importKey("pkcs8", pkcs8(0x70, 1), "Ed25519", false, [ "sign" ]);
    const fixedPair = async (byte: number) => {
        const key = await subtle.importKey("pkcs8", pkcs8(0x6e, byte), "X25519", true, [ "deriveBits" ]);
        const { x } = await subtle.exportKey("jwk", key);
        return { privateKey: key, publicKey: new Uint8Array(Buffer.from(x ?? "", "base64url")) };
    };
    const ephemeral = await fixedPair(2);
    const { publicKey } = await fixedPair(3);
    let calls = 0;
    const fixed = { ...crypto, generateEncryptionKeys: async () => ephemeral, getRandomBytes: (length: number) => new Uint8Array(length).fill(++calls) };
    const change = await sealChange(outgoing({ title: "Groceries", branch: "10" }), {
        ...sealOptions, crypto: fixed, signingKey, getScopeKeys: () => [ { scope: "home", generation: 2, publicKey } ]
    });
    expect(toHex(hasher.sha256(encodeChange(change)))).toBe("1937bc369debf5efbba31061fd9341cb78170d8ebb8e19faad703f134ce03d62");
});

describe("a change that somebody altered", () => {
    let change: Change;

    beforeAll(async () => {
        change = await sealChange(outgoing({ title: "Groceries", label: "red", branch: "10" }), sealOptions);
    });

    const check = (altered: Partial<Change>) => findForgery({ crypto, hasher }, author.publicKey, { ...change, ...altered });

    it("is refused", async () => {
        const [ title, label ] = change.segments;
        const signedPart = change.signedPart.slice();
        signedPart[signedPart.length - 1] ^= 1;
        expect(await check({})).toBeNull();
        expect(await check({ signedPart })).toContain("signature");
        expect(await check({ signature: new Uint8Array(64) })).toContain("signature");
        // A signature of the same bytes for another purpose.
        expect(await check({ signature: await crypto.sign(author.privateKey, change.signedPart) })).toContain("signature");
        expect(await check({ segments: [ { ...title, ciphertext: label.ciphertext }, label ] })).toContain("isn't the one");
        expect(await check({ segments: [ title, title ] })).toContain("isn't the one");
        expect(await check({ segments: [ { ...title, registerKey: keyOf(NAMES.tree) } ] })).toContain("isn't the one");

        await expect(openChange(1, { ...change, signedPart }, holding("home"))).rejects.toThrow(InvalidChangeError);
        await expect(openChange(1, change, { ...holding("home"), getSigningKey: () => undefined })).rejects.toThrow("isn't in the list");
    });

    it("is refused by the relay if a key is missing", () => {
        expect(findMissingPart({ ...change, changeKeys: change.changeKeys.slice(1) })).toBe("A change key is missing");
        // Without a hash, the devices couldn't check the key.
        expect(findMissingPart({ ...change, changeKeys: [ ...change.changeKeys, new Map() ] })).toBe("A change key is missing");
        expect(findMissingPart({ ...change, segments: change.segments.map((segment) => ({ ...segment, changeKey: 2 })) })).toBe("A change key is missing");
    });

    it("doesn't open with a change key that isn't the signed one", async () => {
        // Anybody can encrypt another key for the scope, so the relay can too.
        const other = await sealChange(outgoing({ title: "Groceries", label: "red", branch: "10" }), sealOptions);
        const replaced = { ...change, changeKeys: other.changeKeys };
        expect(await readValues(replaced, holding("home"))).toMatchObject({ values: {}, faults: [ [ "title", "key" ], [ "label", "key" ], [ "branch", "key" ] ] });

        // With the key of one scope replaced, the other one still opens.
        const [ first, ...rest ] = change.changeKeys;
        const mixed = new Map([ ...first ].map(([ scope, key ]) => [ scope, scope === "home" ? { ...key, key: new Uint8Array(48) } : key ]));
        expect((await readValues({ ...change, changeKeys: [ mixed, ...rest ] }, holding("home", "shared"))).faults).toEqual([]);

        const invalid = new Map([ [ "home", { generation: 2, ephemeralKey: new Uint8Array(32), key: new Uint8Array(48) } ] ]);
        expect((await readValues({ ...change, changeKeys: [ invalid ] }, holding("home"))).faults).toHaveLength(3);
    });
});

describe("a value that its author wrote wrongly", () => {
    /** Signs a change after its segments were replaced, as a faulty device would. */
    async function signAgain(change: Change, alter: (segments: Change["segments"]) => Change["segments"]): Promise<Change> {
        const segments = alter(change.segments);
        const metadata = { ...change.metadata, segmentHashes: new Map(segments.map((segment) => [ segment.registerKey, hashSegment(hasher, segment) ])) };
        const signedPart = encodeSignedPart(metadata);
        const signature = await crypto.sign(author.privateKey, concatBytes(new TextEncoder().encode("trilium-sync2/change\0"), signedPart));
        return { ...change, metadata, signedPart, signature, segments };
    }

    it("is a fault of this value only", async () => {
        const wrongName = (key: RegisterKey) => ({ name: key === keyOf(NAMES.label) ? NAMES.title : NAMES.label, time: 0, minReaderVersion: "" });
        const renamed = await sealChange(outgoing({ title: "a", label: "b" }, wrongName), sealOptions);
        expect(await readValues(renamed, holding("home"))).toEqual({ values: {}, faults: [ [ "title", "name" ], [ "label", "name" ] ] });

        const change = await sealChange(outgoing({ title: "Groceries", label: "red" }), sealOptions);
        const swapped = await signAgain(change, ([ title, label ]) => [
            { ...title, nonce: label.nonce, ciphertext: label.ciphertext }, label
        ]);
        expect(await readValues(swapped, holding("home"))).toEqual({ values: { label: "red" }, faults: [ [ "title", "value" ] ] });

        const withoutKey = await signAgain(change, ([ title, label ]) => [ { ...title, changeKey: 5 }, label ]);
        expect(await readValues(withoutKey, holding("home"))).toEqual({ values: { label: "red" }, faults: [ [ "title", "key" ] ] });
    });

    it("is refused if its content or its padding isn't valid", async () => {
        const alterPlaintext = async (alter: (plaintext: Uint8Array) => Uint8Array) => {
            const altering = { ...crypto, encrypt: (...[ key, nonce, plaintext, data ]: Parameters<typeof crypto.encrypt>) =>
                crypto.encrypt(key, nonce, data.length > 0 ? alter(plaintext) : plaintext, data) };
            return readValues(await sealChange(outgoing({ title: "Groceries" }), { ...sealOptions, crypto: altering }), holding("home"));
        };
        const fault = { values: {}, faults: [ [ "title", "value" ] ] };
        expect(await alterPlaintext((plaintext) => plaintext)).toEqual({ values: { title: "Groceries" }, faults: [] });
        expect(await alterPlaintext(() => new Uint8Array([ 1 ]))).toEqual(fault);
        expect(await alterPlaintext((plaintext) => concatBytes(plaintext, new Uint8Array([ 1 ])))).toEqual(fault);
        // The name of a register that can't exist.
        expect(await alterPlaintext((plaintext) => plaintext.map((byte, index) => index === 4 ? 0x2f : byte))).toEqual(fault);
    });

    it("isn't confused with an error of the host", async () => {
        const change = await sealChange(outgoing({ title: "Groceries" }), sealOptions);
        const broken = { ...crypto, decrypt: async () => null as unknown as Uint8Array };
        expect((await openChange(1, change, { ...holding("home"), crypto: broken })).faults).toHaveLength(1);
        const wrongType = { ...crypto, decrypt: async (...args: Parameters<typeof crypto.decrypt>) => args[3].length > 0 ? { length: 1, 0: 0xa1 } as unknown as Uint8Array : crypto.decrypt(...args) };
        await expect(openChange(1, change, { ...holding("home"), crypto: wrongType })).rejects.toThrow(TypeError);
    });
});

it("pads values and blobs to sizes that many others have too", () => {
    expect([ 0, 128, 129, 1000, 4096 ].map(getPaddedValueSize)).toEqual([ 128, 128, 256, 1024, 4096 ]);
    expect(getPaddedValueSize(10_000)).toBe(getPaddedBlobSize(10_000));

    const [ KB, MB ] = [ 1024, 1024 * 1024 ];
    // The steps in the table of "Encryption and devices".
    expect([ 0, 4 * KB, 4 * KB + 1, 10 * KB + 1, 3_481_223, 3 * MB + 1 ].map(getPaddedBlobSize)).toEqual([
        4 * KB, 4 * KB, 4 * KB + 256, 10.5 * KB, 3_538_944, 3 * MB + 64 * KB
    ]);
    expect(getPaddedBlobSize(1024 * MB + 1)).toBe(1028 * MB);
    for (let size = 4 * KB; size < 100 * MB; size = Math.floor(size * 1.37) + 1) {
        const extra = getPaddedBlobSize(size) - size;
        expect(extra).toBeGreaterThanOrEqual(0);
        expect(extra / size).toBeLessThanOrEqual(size < 64 * KB ? 0.063 : 0.032);
    }
});
