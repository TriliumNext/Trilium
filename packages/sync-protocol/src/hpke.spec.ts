import { webcrypto } from "node:crypto";

import { describe, expect, it } from "vitest";

import { fromHex, toHex } from "./bytes.js";
import { createHpkeRecipient, createHpkeSender } from "./hpke.js";
import { testHasher as hasher } from "./test_encryption.js";
import { createWebCrypto, importEncryptionKey, importSigningKey, type WebCrypto } from "./web_crypto.js";

/**
 * The official vector for the base mode with X25519, HKDF-SHA256 and AES-256-GCM, from
 * https://github.com/cfrg/draft-irtf-cfrg-hpke. Its associated data isn't empty, so only the key and
 * the nonces are compared, by opening its ciphertexts.
 */
const VECTOR = {
    info: fromHex("4f6465206f6e2061204772656369616e2055726e"),
    recipientPrivate: fromHex("497b4502664cfea5d5af0b39934dac72242a74f8480451e1aee7d6a53320333d"),
    recipientPublic: fromHex("430f4b9859665145a6b1ba274024487bd66f03a2dd577d7753c68d7d7d00c00c"),
    ephemeralPrivate: fromHex("179d4b53b6365c45b600c4163b61d95cbc2f4d9e36f1695558dce265ab8bab11"),
    ephemeralPublic: fromHex("6c93e09869df3402d7bf231bf540fadd35cd56be14f97178f0954db94b7fc256"),
    plaintext: fromHex("4265617574792069732074727574682c20747275746820626561757479"),
    key: "f50b0609186798729ed0564b36ef2ef8044f1f9d05636874d1f46c819c7a669f",
    nonces: new Map([ [ 0, "151d9929e2449747889bc923" ], [ 1, "151d9929e2449747889bc922" ], [ 255, "151d9929e2449747889bc9dc" ], [ 256, "151d9929e2449747889bc823" ] ]),
    ciphertexts: new Map([
        [ 0, "e5d84cd531cfb583096e7cfa9641bd3079cf3a91cda813c52deb5f512be9931980a41de125a925cdad859d5b7a" ],
        [ 256, "53624f4f9f173453b14e633b45390ff54cacaa4428d44baee1bff8133fab1ab3afe60f88e4634b525c54e92eda" ]
    ])
};

const crypto = createWebCrypto(webcrypto as unknown as WebCrypto);
const utf8 = (text: string) => new TextEncoder().encode(text);

describe("HPKE", () => {
    it("computes the keys and nonces of the standard, on both sides", async () => {
        const used: { key: string, nonce: string }[] = [];
        const recording: typeof crypto = {
            ...crypto,
            generateEncryptionKeys: async () => ({
                publicKey: VECTOR.ephemeralPublic, privateKey: await importEncryptionKey(webcrypto as unknown as WebCrypto, VECTOR.ephemeralPrivate)
            }),
            encrypt: (key, nonce, plaintext, associatedData) => {
                used.push({ key: toHex(key), nonce: toHex(nonce) });
                return crypto.encrypt(key, nonce, plaintext, associatedData);
            },
            // The vector has associated data, which the protocol doesn't use.
            decrypt: (key, nonce, ciphertext) => {
                const index = [ ...VECTOR.nonces ].find(([ , value ]) => value === toHex(nonce))?.[0];
                return crypto.decrypt(key, nonce, ciphertext, utf8(`Count-${index}`));
            }
        };

        const sender = await createHpkeSender({ crypto: recording, hasher }, VECTOR.recipientPublic, VECTOR.info);
        for (const index of VECTOR.nonces.keys()) {
            await sender.seal(index, VECTOR.plaintext);
        }
        expect(used).toEqual([ ...VECTOR.nonces.values() ].map((nonce) => ({ key: VECTOR.key, nonce })));

        const pair = { publicKey: VECTOR.recipientPublic, privateKey: await importEncryptionKey(webcrypto as unknown as WebCrypto, VECTOR.recipientPrivate) };
        const recipient = await createHpkeRecipient({ crypto: recording, hasher }, pair, VECTOR.ephemeralPublic, VECTOR.info);
        for (const [ index, ciphertext ] of VECTOR.ciphertexts) {
            expect(await recipient?.open(index, fromHex(ciphertext))).toEqual(VECTOR.plaintext);
        }
    });

    it("opens only with the right key, purpose and index", async () => {
        const [ alice, eve ] = [ await crypto.generateEncryptionKeys(), await crypto.generateEncryptionKeys() ];
        const sender = await createHpkeSender({ crypto, hasher }, alice.publicKey, utf8("a"));
        const sealed = await sender.seal(1, utf8("secret"));
        const open = async (pair: typeof alice, info: string, index: number) =>
            (await createHpkeRecipient({ crypto, hasher }, pair, sender.ephemeralKey, utf8(info)))?.open(index, sealed);

        expect(await open(alice, "a", 1)).toEqual(utf8("secret"));
        expect(await open(eve, "a", 1)).toBeNull();
        expect(await open(alice, "b", 1)).toBeNull();
        expect(await open(alice, "a", 0)).toBeNull();
    });

    it("refuses a public key that gives everybody the same secret", async () => {
        const zero = new Uint8Array(32);
        await expect(createHpkeSender({ crypto, hasher }, zero, zero)).rejects.toThrow("invalid");
        expect(await createHpkeRecipient({ crypto, hasher }, await crypto.generateEncryptionKeys(), zero, zero)).toBeNull();
    });
});

describe("WebCrypto", () => {
    it("signs as the standard says", async () => {
        // The second test of RFC 8032, section 7.1.
        const publicKey = fromHex("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c");
        const signature = fromHex("92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00");
        expect(await crypto.verify(publicKey, signature, new Uint8Array([ 0x72 ]))).toBe(true);
        expect(await crypto.verify(publicKey, signature, new Uint8Array([ 0x73 ]))).toBe(false);

        const pair = await crypto.generateSigningKeys();
        const message = utf8("message");
        expect(await crypto.verify(pair.publicKey, await crypto.sign(pair.privateKey, message), message)).toBe(true);
    });

    it("imports the private half of a pair", async () => {
        // The same test of RFC 8032.
        const privateKey = await importSigningKey(webcrypto as unknown as WebCrypto, fromHex("4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb"));
        expect(toHex(await crypto.sign(privateKey, new Uint8Array([ 0x72 ])))).toMatch(/^92a009a9f0d4cab8720e820b5f642540/);
    });

    it("creates private keys that can't leave the device", async () => {
        for (const { privateKey } of [ await crypto.generateSigningKeys(), await crypto.generateEncryptionKeys() ]) {
            await expect(webcrypto.subtle.exportKey("pkcs8", privateKey as webcrypto.CryptoKey)).rejects.toThrow("not extractable");
        }
    });

    it("doesn't take a mistake in the program for a wrong key", async () => {
        const nothing = new Uint8Array();
        await expect(crypto.decrypt(new Uint8Array(32), new Uint8Array(12), "text" as unknown as Uint8Array, nothing)).rejects.toThrow(TypeError);
    });
});
