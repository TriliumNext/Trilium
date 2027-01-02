import { beforeEach, describe, expect, it } from "vitest";

import { concatBytes, encodeUtf8, toHex } from "./bytes.js";
import { type DeviceEntry, DeviceList, InvalidEntryError, MemoryDeviceStore, signChallenge, signDeviceRecord, verifyChallenge } from "./device_list.js";
import { createDeviceList, createTestDevice, ownerKeys, signTestRevocation, testCrypto as crypto, type TestDevice } from "./test_encryption.js";

let laptop: TestDevice;
let phone: TestDevice;
let list: DeviceList;

beforeEach(async () => {
    [ laptop, phone ] = [ await createTestDevice("laptop"), await createTestDevice("phone") ];
    list = createDeviceList();
});

describe("the list of devices", () => {
    it("holds what the owner key signed, and returns only what is new", async () => {
        expect(await list.add([ laptop.entry, laptop.entry ])).toEqual([ laptop.entry ]);
        expect(await list.add([ phone.entry, laptop.entry ])).toEqual([ phone.entry ]);
        expect(await list.add([ laptop.entry ])).toEqual([]);
        expect(list.getEntries()).toEqual([ laptop.entry, phone.entry ]);
        expect(list.getSigningKey("phone")).toEqual(phone.signingKeys.publicKey);
        expect(list.getSigningKey("tablet")).toBeUndefined();
        expect(list.getRevocation("phone")).toBeUndefined();
    });

    it("keeps a revocation, whatever arrives first", async () => {
        const revocation = await signTestRevocation("phone", "laptop");
        for (const entries of [ [ phone.entry, revocation ], [ revocation, phone.entry ] ]) {
            const other = createDeviceList();
            for (const entry of entries) {
                await other.add([ entry ]);
            }
            expect(other.getRevocation("phone")).toMatchObject({ type: "revoked", author: "laptop" });
            expect(other.getRevocation("laptop")).toBeUndefined();
            // Its earlier changes can still be verified.
            expect(other.getSigningKey("phone")).toEqual(phone.signingKeys.publicKey);
        }
    });

    it("refuses what somebody else signed, and then adds nothing", async () => {
        // A device signs with its own key, as it can do without the password.
        const own = await signDeviceRecord(crypto, laptop.signingKeys.privateKey, phone.entry.record);
        const altered = { ...phone.entry, signedPart: phone.entry.signedPart.map((byte, index, { length }) => index === length - 1 ? byte ^ 1 : byte) };
        // A signature of the same bytes for another purpose.
        const bare = { ...phone.entry, signature: await crypto.sign(ownerKeys.privateKey, phone.entry.signedPart) };
        for (const entry of [ own, altered, bare ]) {
            await expect(list.add([ laptop.entry, entry ])).rejects.toThrow(InvalidEntryError);
        }
        expect(list.getEntries()).toEqual([]);
    });

    it("refuses a second device with the same ID, but not the same device twice", async () => {
        const { entry: other } = await createTestDevice("laptop");
        await expect(list.add([ laptop.entry, other ])).rejects.toThrow("with another key");
        await list.add([ laptop.entry ]);
        await expect(list.add([ other ])).rejects.toThrow("with another key");

        const { record } = laptop.entry;
        if (record.type !== "added") {
            throw new Error("Expected an addition");
        }
        for (const key of [ "signingKey", "encryptionKey" ]) {
            const changed = { ...record, [key]: phone.signingKeys.publicKey };
            await expect(list.add([ await signDeviceRecord(crypto, ownerKeys.privateKey, changed) ])).rejects.toThrow("with another key");
        }
        expect(await list.add([ await signDeviceRecord(crypto, ownerKeys.privateKey, { ...record, time: 1 }) ])).toHaveLength(1);
    });

    it("adds an entry once if it arrives twice at the same time", async () => {
        const results = await Promise.all([ list.add([ laptop.entry ]), list.add([ laptop.entry ]) ]);
        expect(results.map(({ length }) => length).sort()).toEqual([ 0, 1 ]);
        expect(list.getEntries()).toHaveLength(1);
    });

    it("doesn't write to its store without a reason", async () => {
        const writes: (readonly DeviceEntry[])[] = [];
        const store = new MemoryDeviceStore();
        const add = store.addEntries.bind(store);
        store.addEntries = (entries) => {
            writes.push(entries);
            add(entries);
        };
        const counted = new DeviceList(store, crypto, ownerKeys.publicKey);
        await counted.add([ laptop.entry, phone.entry ]);
        await counted.add([ laptop.entry, phone.entry ]);
        expect(writes).toEqual([ [ laptop.entry, phone.entry ] ]);
    });
});

describe("a challenge", () => {
    const challenge = new Uint8Array(32).fill(1);

    it("is answered only by the device, and each answer is valid for one challenge", async () => {
        const signature = await signChallenge(crypto, laptop.signingKeys.privateKey, "laptop", challenge);
        const verify = (device: TestDevice, id: string, value: Uint8Array) => verifyChallenge(crypto, device.signingKeys.publicKey, id, value, signature);
        expect(await verify(laptop, "laptop", challenge)).toBe(true);
        expect(await verify(phone, "laptop", challenge)).toBe(false);
        expect(await verify(laptop, "phone", challenge)).toBe(false);
        expect(await verify(laptop, "laptop", new Uint8Array(32))).toBe(false);
    });

    it("is signed in a form that never changes, and that is valid for nothing else", async () => {
        const input = concatBytes(encodeUtf8("trilium-sync2/sign-in\0"), new Uint8Array([ 0x82, 0x61, 0x61, 0x58, 32 ]), challenge);
        const signature = await signChallenge(crypto, laptop.signingKeys.privateKey, "a", challenge);
        expect(await crypto.verify(laptop.signingKeys.publicKey, signature, input)).toBe(true);
        expect(toHex(await crypto.sign(laptop.signingKeys.privateKey, input))).toBe(toHex(signature));
        // A relay can't get another input signed, such as the signed part of a change.
        await expect(async () => signChallenge(crypto, laptop.signingKeys.privateKey, "a", new Uint8Array(200))).rejects.toThrow("Expected 32 bytes");
    });
});
