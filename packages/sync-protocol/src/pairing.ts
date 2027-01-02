import { concatBytes, encodeUtf8 } from "./bytes.js";
import { array, bytes, type Codec, decode, encode, field, integer, positional, struct, text, variants } from "./codec.js";
import type { Crypto, KeyPair, PrivateKey } from "./crypto.js";
import type { DeviceEntry } from "./device_list.js";
import { createHpkeRecipient, createHpkeSender } from "./hpke.js";
import type { Hasher } from "./register_key.js";
import type { StateCheck } from "./state_hash.js";
import { deviceEntry, formatField } from "./wire_format.js";

/** What a device shows as a QR code, and another one scans. */
export interface Invitation {
    /** The address of the relay. */
    relay: string;
    /** Whoever knows it can ask to join, so it is valid for one device and a few minutes. */
    secret: Uint8Array;
    /** The public signing key of the device that invites. */
    inviterKey: Uint8Array;
}

/** What a device says of itself when it asks to join. */
export interface JoinRequest {
    deviceId: string;
    signingKey: Uint8Array;
    encryptionKey: Uint8Array;
    /** For the user, who compares them with the device in front of them. */
    name: string;
    platform: string;
}

/** What a new device needs to read and write the document. */
export interface DocumentKeys {
    /** The public half, with which the device checks the list of devices. */
    ownerKey: Uint8Array;
    nameKey: Uint8Array;
    scopeKeys: { scope: string, generation: number, publicKey: Uint8Array, privateKey: Uint8Array }[];
    /** The ID of the current log. */
    log: string;
    /** What the other device holds of the log, for `ReplicaStore.getExpectedState()`. */
    state: StateCheck;
}

/** What the two devices tell each other. The relay forwards it, but can't read it. */
export type PairingPart =
    /** From the new device. */
    | { type: "request", request: JoinRequest }
    /** From the other one, after it has the keys of the new device. */
    | { type: "random", random: Uint8Array, signature: Uint8Array }
    /** From the other one, after the user typed the code. */
    | { type: "keys", ephemeralKey: Uint8Array, sealed: Uint8Array, signature: Uint8Array }
    /** From the new device, after it stored the keys. */
    | { type: "done" };

export interface Algorithms {
    crypto: Crypto;
    hasher: Hasher;
}

const INVITATION_FORMAT = 1;
const SECRET_BYTES = 32;
const RANDOM_BYTES = 32;
const NONCE_BYTES = 12;
const CODE_DIGITS = 6;

const ID_LABEL = encodeUtf8("trilium-sync2/invitation-id");
const TO_INVITER_LABEL = encodeUtf8("trilium-sync2/pairing-to-inviter");
const TO_JOINER_LABEL = encodeUtf8("trilium-sync2/pairing-to-joiner");
const CODE_PREFIX = encodeUtf8("trilium-sync2/pairing-code\0");
const RANDOM_PREFIX = encodeUtf8("trilium-sync2/pairing-random\0");
const KEYS_PREFIX = encodeUtf8("trilium-sync2/pairing-keys\0");
const KEYS_LABEL = "trilium-sync2/pairing-keys";
const EMPTY = new Uint8Array();

const key = bytes(32);
const signature = bytes(64);

const invitationCodec = struct<Invitation & { format: number }>({
    format: formatField(INVITATION_FORMAT, "The invitation"),
    relay: field(1, text),
    secret: field(2, bytes(SECRET_BYTES)),
    inviterKey: field(3, key)
});

const pairingPart: Codec<PairingPart> = variants<PairingPart>({
    request: {
        id: 1,
        codec: struct({
            request: field(1, struct<JoinRequest>({
                deviceId: field(1, text),
                signingKey: field(2, key),
                encryptionKey: field(3, key),
                name: field(4, text),
                platform: field(5, text)
            }))
        })
    },
    random: { id: 2, codec: struct({ random: field(1, bytes(RANDOM_BYTES)), signature: field(2, signature) }) },
    keys: { id: 3, codec: struct({ ephemeralKey: field(1, key), sealed: field(2, bytes()), signature: field(3, signature) }) },
    done: { id: 4, codec: struct({}) }
});

const keyPackage = struct<DocumentKeys & { entry: DeviceEntry }>({
    ownerKey: field(1, key),
    nameKey: field(2, key),
    scopeKeys: field(3, array(struct<DocumentKeys["scopeKeys"][number]>({
        scope: field(1, text), generation: field(2, integer), publicKey: field(3, key), privateKey: field(4, key)
    }))),
    log: field(4, text),
    entry: field(5, deviceEntry),
    state: field(6, positional<StateCheck>({ seq: integer, stateHash: bytes(32) }))
});

/** What both the signature of the random number and the code cover. */
const exchange = positional<{ inviterKey: Uint8Array, deviceId: string, signingKey: Uint8Array, encryptionKey: Uint8Array, random: Uint8Array }>({
    inviterKey: key, deviceId: text, signingKey: key, encryptionKey: key, random: bytes(RANDOM_BYTES)
});
const keysInfo = positional<{ label: string, id: Uint8Array, deviceId: string }>({ label: text, id: key, deviceId: text });
const signedKeys = positional<{ id: Uint8Array, ephemeralKey: Uint8Array, sealed: Uint8Array }>({ id: key, ephemeralKey: key, sealed: bytes() });

export function createInvitation(crypto: Crypto, relay: string, inviterKey: Uint8Array): Invitation {
    return { relay, secret: crypto.getRandomBytes(SECRET_BYTES), inviterKey };
}

export function encodeInvitation(invitation: Invitation) {
    return encode(invitationCodec, { ...invitation, format: INVITATION_FORMAT });
}

/** Throws `WireFormatError`, or `NewerFormatError`, if this version can't read the invitation. */
export function decodeInvitation(data: Uint8Array): Invitation {
    const { relay, secret, inviterKey } = decode(invitationCodec, data);
    return { relay, secret, inviterKey };
}

/**
 * The messages of one side of a pairing. All keys come from the secret of the invitation, which the
 * relay doesn't have. Somebody who photographed the QR code has it, so the keys of the document are
 * also encrypted for the new device, after the user has confirmed its keys with the code.
 */
export class PairingChannel {
    /** Names the invitation for the relay, and doesn't reveal the secret. */
    readonly id: Uint8Array;
    private readonly sendKey: Uint8Array;
    private readonly receiveKey: Uint8Array;

    constructor(private readonly algorithms: Algorithms, private readonly invitation: Invitation, side: "inviter" | "joiner") {
        const derive = (label: Uint8Array) => algorithms.hasher.hmacSha256(invitation.secret, label);
        this.id = derive(ID_LABEL);
        const [ toInviter, toJoiner ] = [ derive(TO_INVITER_LABEL), derive(TO_JOINER_LABEL) ];
        [ this.sendKey, this.receiveKey ] = side === "inviter" ? [ toJoiner, toInviter ] : [ toInviter, toJoiner ];
    }

    async seal(part: PairingPart) {
        const { crypto } = this.algorithms;
        const nonce = crypto.getRandomBytes(NONCE_BYTES);
        return concatBytes(nonce, await crypto.encrypt(this.sendKey, nonce, encode(pairingPart, part), EMPTY));
    }

    /** Returns `null` if the other side didn't send this. */
    async open(data: Uint8Array): Promise<PairingPart | null> {
        const plaintext = await this.algorithms.crypto.decrypt(this.receiveKey, data.subarray(0, NONCE_BYTES), data.subarray(NONCE_BYTES), EMPTY);
        return plaintext && decode(pairingPart, plaintext);
    }

    /** Creates the random number, which must come after the keys of the new device. */
    async createRandom(signingKey: PrivateKey, request: JoinRequest): Promise<Extract<PairingPart, { type: "random" }>> {
        const random = this.algorithms.crypto.getRandomBytes(RANDOM_BYTES);
        return { type: "random", random, signature: await this.algorithms.crypto.sign(signingKey, this.getRandomInput(request, random)) };
    }

    /** The signature also names the keys, so the new device notices if the other one received others. */
    verifyRandom({ random, signature }: Extract<PairingPart, { type: "random" }>, request: JoinRequest) {
        return this.algorithms.crypto.verify(this.invitation.inviterKey, signature, this.getRandomInput(request, random));
    }

    /** The digits that the new device shows, and the user types on the other one. */
    computeCode(request: JoinRequest, random: Uint8Array) {
        const hash = this.algorithms.hasher.hmacSha256(this.invitation.secret, concatBytes(CODE_PREFIX, this.encodeExchange(request, random)));
        // Six bytes fit into a number, and are enough to make each code equally likely.
        const value = hash.subarray(0, 6).reduce((result, byte) => result * 256 + byte, 0);
        return String(value % 10 ** CODE_DIGITS).padStart(CODE_DIGITS, "0");
    }

    /** Encrypts the keys of the document for the new device. */
    async sealKeys(signingKey: PrivateKey, { deviceId, encryptionKey }: JoinRequest, content: DocumentKeys & { entry: DeviceEntry }): Promise<PairingPart> {
        const sender = await createHpkeSender(this.algorithms, encryptionKey, this.getKeysInfo(deviceId));
        const { ephemeralKey } = sender;
        const sealed = await sender.seal(0, encode(keyPackage, content));
        return { type: "keys", ephemeralKey, sealed, signature: await this.algorithms.crypto.sign(signingKey, this.getKeysInput(ephemeralKey, sealed)) };
    }

    /** Returns `null` if the keys don't come from the device that showed the QR code, or are for another one. */
    async openKeys({ ephemeralKey, sealed, signature }: Extract<PairingPart, { type: "keys" }>, { deviceId }: JoinRequest, encryptionKeys: KeyPair) {
        if (!await this.algorithms.crypto.verify(this.invitation.inviterKey, signature, this.getKeysInput(ephemeralKey, sealed))) {
            return null;
        }

        const recipient = await createHpkeRecipient(this.algorithms, encryptionKeys, ephemeralKey, this.getKeysInfo(deviceId));
        const content = await recipient?.open(0, sealed);
        return content ? decode(keyPackage, content) : null;
    }

    private getRandomInput(request: JoinRequest, random: Uint8Array) {
        return concatBytes(RANDOM_PREFIX, this.encodeExchange(request, random));
    }

    private encodeExchange({ deviceId, signingKey, encryptionKey }: JoinRequest, random: Uint8Array) {
        return encode(exchange, { inviterKey: this.invitation.inviterKey, deviceId, signingKey, encryptionKey, random });
    }

    private getKeysInfo(deviceId: string) {
        return encode(keysInfo, { label: KEYS_LABEL, id: this.id, deviceId });
    }

    private getKeysInput(ephemeralKey: Uint8Array, sealed: Uint8Array) {
        return concatBytes(KEYS_PREFIX, encode(signedKeys, { id: this.id, ephemeralKey, sealed }));
    }
}
