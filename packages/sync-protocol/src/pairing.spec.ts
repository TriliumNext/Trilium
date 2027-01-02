import { beforeEach, describe, expect, it, vi } from "vitest";

import { fromHex, toHex } from "./bytes.js";
import { Contents } from "./contents.js";
import type { Crypto } from "./crypto.js";
import { type DeviceList, signChallenge, signDeviceRecord } from "./device_list.js";
import { INVITATION_LIFETIME, Inviter, type InviterStatus } from "./inviter.js";
import { Joiner, type JoinerOptions, type JoinerStatus, type JoinResult } from "./joiner.js";
import { MemoryContentStore } from "./memory_content_store.js";
import { MemoryRelayStore } from "./memory_relay_store.js";
import { MemoryReplicaStore } from "./memory_replica_store.js";
import { createInvitation, decodeInvitation, encodeInvitation, type Invitation, type JoinRequest, PairingChannel, type PairingPart } from "./pairing.js";
import { RelayHub } from "./relay_hub.js";
import { Replica } from "./replica.js";
import { createWriteHasher } from "./state_hash.js";
import { type ClientSocketHandlers, SyncClient, type SyncStatus } from "./sync_client.js";
import {
    createDeviceList, createTestDevice, describeTestWrite, openChange, ownerKeys, seal, signTestRevocation, testCompressor, testCrypto, type TestDevice, testHasher as hasher
} from "./test_encryption.js";
import { decodeMessage, encodeMessage, type Message, NewerFormatError } from "./wire_format.js";

const filled = (length: number, value: number) => new Uint8Array(length).fill(value);
const keys = {
    ownerKey: ownerKeys.publicKey, nameKey: filled(32, 1), log: "L1", state: { seq: 7, stateHash: filled(32, 9) },
    scopeKeys: [ { scope: "root", generation: 1, publicKey: filled(32, 2), privateKey: filled(32, 3) } ]
};

let hub: RelayHub;
let laptop: TestDevice;
let devices: DeviceList;
let client: SyncClient;
let clientStatus: SyncStatus;
let inviter: Inviter;
let invitation: Invitation;
let inviterStatuses: InviterStatus[];
let expire: (() => void) | null;
let clientHandlers: ClientSocketHandlers;
/** All messages, as the relay sees them. */
let seen: Message[];
/** Changes what the relay forwards. It returns the messages that take the place of the one given. */
let tamper: (message: Message) => Message[];

/** Connects over a relay that the test controls. */
function connect({ onMessage, onClose }: ClientSocketHandlers) {
    const connection = hub.connect({
        send(data) {
            const message = decodeMessage(data);
            seen.push(message);
            for (const changed of tamper(message)) {
                setImmediate(() => onMessage(encodeMessage(changed)));
            }
        },
        close: (reason) => setImmediate(() => onClose(reason))
    });
    return {
        send(data: Uint8Array) {
            seen.push(decodeMessage(data));
            void connection.receive(data);
        },
        close: () => connection.disconnect()
    };
}

function invite(crypto: Crypto = testCrypto) {
    const statuses: InviterStatus[] = [];
    invitation = createInvitation(crypto, "wss://relay", laptop.signingKeys.publicKey);
    inviter = new Inviter({
        crypto, hasher, invitation, deviceId: "laptop", signingKeys: laptop.signingKeys, devices, getKeys: () => keys, now: () => 5,
        schedule(callback, delay) {
            expect(delay).toBe(INVITATION_LIFETIME);
            expire = callback;
            return () => {
                expire = null;
            };
        },
        onStatus: (status) => statuses.push(status)
    });
    inviterStatuses = statuses;
    client.invite(inviter);
}

async function join(options: Partial<JoinerOptions> = {}) {
    const statuses: JoinerStatus[] = [];
    const saved: JoinResult[] = [];
    const encryptionKeys = await testCrypto.generateEncryptionKeys();
    const signingKeys = await testCrypto.generateSigningKeys();
    const joiner = new Joiner({
        crypto: testCrypto, hasher, invitation, deviceId: "phone", signingKeys, encryptionKeys, name: "My phone", platform: "android", connect,
        save: async (result) => void saved.push(result), onStatus: (status) => statuses.push(status), ...options
    });
    joiner.start();
    return { joiner, statuses, saved, signingKeys, encryptionKeys };
}

const getCode = (statuses: JoinerStatus[]) => statuses.flatMap((status) => status.type === "code" ? [ status.code ] : [])[0];
const asked = { type: "asked", name: "My phone", platform: "android" };

/** Waits until both sides have the given last status. */
async function expectStatuses(joined: JoinerStatus[], joiner: object, invited: object) {
    await vi.waitFor(() => {
        expect(joined.at(-1)).toMatchObject(joiner);
        expect(inviterStatuses.at(-1)).toMatchObject(invited);
    });
}

beforeEach(async () => {
    seen = [];
    tamper = (message) => [ message ];
    laptop = await createTestDevice("laptop");
    devices = createDeviceList();
    await devices.add([ laptop.entry ]);
    hub = new RelayHub(new MemoryRelayStore("L1"), { crypto: testCrypto, devices: createDeviceList(), findForgery: async () => null });
    client = new SyncClient(new Replica(new MemoryReplicaStore("L1"), { deviceId: "laptop", createId: () => "c", resolve: () => new Map(), hashWrite: createWriteHasher(hasher, keys.nameKey), describe: describeTestWrite, renew: () => new Map() }), {
        connect(handlers) {
            clientHandlers = handlers;
            return connect(handlers);
        },
        contents: new Contents(new MemoryContentStore(), {
            crypto: testCrypto, hasher, compressor: testCompressor, getName: () => ({ entity: null, field: "tree" }), transport: { upload: async () => {}, download: async () => null }
        }),
        onUploadFailed: () => {},
        devices, seal: async (change) => seal(change), open: async (seq, change) => openChange(seq, change),
        signIn: (challenge) => signChallenge(testCrypto, laptop.signingKeys.privateKey, "laptop", challenge),
        schedule: () => () => {}, random: () => 0, onStatus: (status) => {
            clientStatus = status;
        }
    });
    client.start();
    await vi.waitFor(() => expect(clientStatus).toEqual({ type: "upToDate" }));
});

describe("pairing", () => {
    it("gives a new device the keys after the user typed the code", async () => {
        invite();
        expect(inviterStatuses).toEqual([ { type: "waiting" } ]);
        const { statuses, saved, signingKeys, encryptionKeys } = await join();
        await expectStatuses(statuses, { type: "code" }, asked);
        const code = getCode(statuses);
        expect(code).toMatch(/^\d{6}$/);
        expect(devices.getEntries()).toHaveLength(1);

        await inviter.approve(` ${code.slice(0, 3)} ${code.slice(3)}`, ownerKeys.privateKey);
        await expectStatuses(statuses, { type: "joined" }, { type: "paired", deviceId: "phone" });
        const [ , entry ] = devices.getEntries();
        expect(entry.record).toEqual({
            type: "added", deviceId: "phone", author: "laptop", time: 5, signingKey: signingKeys.publicKey, encryptionKey: encryptionKeys.publicKey
        });
        expect(saved).toEqual([ { ...keys, entry } ]);
        expect(statuses.map(({ type }) => type)).toEqual([ "connecting", "code", "joined" ]);

        // The relay knows the entry already, and learned nothing else.
        expect(seen).toContainEqual({ type: "devices", entries: [ entry ] });
        const traffic = Buffer.concat(seen.map(encodeMessage));
        for (const secret of [ invitation.secret, Buffer.from("My phone"), Buffer.from(code), keys.nameKey, keys.scopeKeys[0].privateKey ]) {
            expect(traffic.includes(Buffer.from(secret))).toBe(false);
        }

        // The timer and the connection of the invitation are gone.
        expect(expire).toBeNull();
        client.stop();
        expect(inviterStatuses.at(-1)).toMatchObject({ type: "paired" });
    });

    it("adds nothing if the user types another code", async () => {
        invite();
        const { statuses, saved } = await join();
        await expectStatuses(statuses, { type: "code" }, asked);
        const code = getCode(statuses);
        await inviter.approve(code === "000000" ? "000001" : "000000", ownerKeys.privateKey);
        await expectStatuses(statuses, { type: "failed", reason: "ended" }, { type: "failed", reason: "wrongCode" });
        await expect(inviter.approve(code, ownerKeys.privateKey)).rejects.toThrow("No device waits");
        expect(devices.getEntries()).toHaveLength(1);
        expect(saved).toEqual([]);
    });

    it("lets only one device use an invitation", async () => {
        invite();
        await expect(inviter.approve("000000", ownerKeys.privateKey)).rejects.toThrow("No device waits");
        const photographer = await join({ deviceId: "thief", name: "My phone" });
        await expectStatuses(photographer.statuses, { type: "code" }, asked);
        // The device of the user has no code to show, so the user can't confirm the other one by mistake.
        const phone = await join();
        await expectStatuses(phone.statuses, { type: "failed", reason: "ended" }, asked);
        expect(getCode(phone.statuses)).toBeUndefined();
    });

    it("shows no code if a relay that knows the secret swaps the keys", async () => {
        invite();
        const thief = await testCrypto.generateSigningKeys();
        const channel = new PairingChannel({ crypto: testCrypto, hasher }, invitation, "joiner");
        const request = { deviceId: "phone", signingKey: thief.publicKey, encryptionKey: thief.publicKey, name: "My phone", platform: "android" };
        const swapped = await channel.seal({ type: "request", request });
        let isFirst = true;
        tamper = (message) => {
            if (message.type !== "pairing" || !isFirst) {
                return [ message ];
            }
            isFirst = false;
            return [ { ...message, data: swapped } ];
        };
        const { statuses } = await join();
        await expectStatuses(statuses, { type: "failed", reason: "invalid" }, { type: "failed", reason: "left" });
        expect(getCode(statuses)).toBeUndefined();
    });

    it("ends if somebody changes a message", async () => {
        for (let changed = 0; changed < 4; changed++) {
            await vi.waitFor(() => expect(clientStatus).toEqual({ type: "upToDate" }));
            let count = 0;
            tamper = (message) => {
                if (message.type !== "pairing" || count++ !== changed) {
                    return [ message ];
                }
                return [ { ...message, data: message.data.map((byte, index, { length }) => index === length - 1 ? byte ^ 1 : byte) } ];
            };
            invite();
            const { statuses } = await join({ deviceId: `phone${changed}` });
            if (changed > 1) {
                await expectStatuses(statuses, { type: "code" }, asked);
                await inviter.approve(getCode(statuses), ownerKeys.privateKey);
            }
            const expected = [
                [ { reason: "ended" }, { reason: "invalid" } ],
                [ { reason: "invalid" }, { reason: "left" } ],
                // The device is in the list, but the user learns that it might not have its keys.
                [ { reason: "invalid" }, { reason: "unconfirmed" } ],
                [ { type: "joined" }, { reason: "unconfirmed" } ]
            ][changed];
            await expectStatuses(statuses, expected[0], expected[1]);
        }
    });

    it("refuses messages that are too short, that come in another order, or that have another format", async () => {
        const channel = () => new PairingChannel({ crypto: testCrypto, hasher }, invitation, "joiner");
        const contents = [
            async () => filled(3, 0),
            () => channel().seal({ type: "done" }),
            // Encrypted with the right key, but not a part of a pairing.
            async () => {
                const broken = { ...testCrypto, encrypt: (key: Uint8Array, nonce: Uint8Array, _: Uint8Array, data: Uint8Array) => testCrypto.encrypt(key, nonce, filled(3, 0), data) };
                return new PairingChannel({ crypto: broken, hasher }, invitation, "joiner").seal({ type: "done" });
            }
        ];
        for (const create of contents) {
            invite();
            await inviter.receive({ type: "pairing", id: channel().id, data: await create() });
            expect(inviterStatuses.at(-1)).toEqual({ type: "failed", reason: "invalid" });
        }

        invite();
        let handlers: ClientSocketHandlers | undefined;
        for (const message of [ { type: "devices", entries: [] }, { type: "pairing", id: filled(32, 0), data: filled(3, 0) } ] satisfies Message[]) {
            const { statuses } = await join({ connect: (given) => {
                handlers = given;
                return { send: () => {}, close: () => {} };
            } });
            handlers?.onMessage(encodeMessage(message));
            handlers?.onMessage(new Uint8Array([ 1 ]));
            await vi.waitFor(() => expect(statuses.at(-1)).toEqual({ type: "failed", reason: "invalid" }));
            expect(statuses).toHaveLength(2);
        }
        const { statuses } = await join({ connect: (given) => {
            handlers = given;
            return { send: () => {}, close: () => {} };
        } });
        handlers?.onMessage(new Uint8Array([ 1 ]));
        await vi.waitFor(() => expect(statuses.at(-1)).toMatchObject({ type: "failed", reason: "invalid", error: expect.any(Error) }));
    });

    it("answers only one request, so that nobody can try keys until the code fits", async () => {
        const request = { deviceId: "phone", signingKey: filled(32, 1), encryptionKey: filled(32, 2), name: "", platform: "" };
        for (const second of [ { type: "request", request }, { type: "done" } ] satisfies PairingPart[]) {
            invite();
            const channel = new PairingChannel({ crypto: testCrypto, hasher }, invitation, "joiner");
            await inviter.receive({ type: "pairing", id: channel.id, data: await channel.seal({ type: "request", request }) });
            expect(inviterStatuses.at(-1)).toMatchObject({ type: "asked" });
            await inviter.receive({ type: "pairing", id: channel.id, data: await channel.seal(second) });
            expect(inviterStatuses.at(-1)).toEqual({ type: "failed", reason: "invalid" });
        }
        expect(devices.getEntries()).toHaveLength(1);
    });

    it("expects the messages of the other device in their order", async () => {
        const run = async (create: (channel: PairingChannel, request: JoinRequest) => Promise<PairingPart[]>) => {
            invite();
            const sent: Message[] = [];
            let handlers: ClientSocketHandlers | undefined;
            const { statuses, signingKeys, encryptionKeys } = await join({ connect: (given) => {
                handlers = given;
                return { send: (data) => sent.push(decodeMessage(data)), close: () => {} };
            } });
            const challenge = encodeMessage({ type: "challenge", challenge: filled(32, 0) });
            handlers?.onMessage(challenge);
            const channel = new PairingChannel({ crypto: testCrypto, hasher }, invitation, "inviter");
            const request = { deviceId: "phone", signingKey: signingKeys.publicKey, encryptionKey: encryptionKeys.publicKey, name: "", platform: "" };
            const parts = await create(channel, request);
            for (const part of parts) {
                handlers?.onMessage(encodeMessage({ type: "pairing", id: channel.id, data: await channel.seal(part) }));
            }
            if (parts.length === 0) {
                handlers?.onMessage(challenge);
            }
            await vi.waitFor(() => expect(statuses.at(-1)).toMatchObject({ type: "failed", reason: "invalid" }));
            expect(sent).toHaveLength(1);
            return statuses.map(({ type }) => type);
        };
        const createKeys = async (channel: PairingChannel, { deviceId, signingKey, encryptionKey, ...rest }: JoinRequest) => {
            const entry = await signDeviceRecord(testCrypto, ownerKeys.privateKey, { type: "added", deviceId, author: "laptop", time: 5, signingKey, encryptionKey });
            return channel.sealKeys(laptop.signingKeys.privateKey, { deviceId, signingKey, encryptionKey, ...rest }, { ...keys, entry });
        };

        expect(await run(async () => [])).toEqual([ "connecting", "failed" ]);
        // The keys before the user confirmed anything.
        expect(await run(async (channel, request) => [ await createKeys(channel, request) ])).toEqual([ "connecting", "failed" ]);
        expect(await run(async (channel, request) => {
            const random = await channel.createRandom(laptop.signingKeys.privateKey, request);
            return [ random, random ];
        })).toEqual([ "connecting", "code", "failed" ]);
    });

    it("can't be answered with its own messages", async () => {
        invite();
        for (const side of [ "inviter", "joiner" ] as const) {
            const channel = new PairingChannel({ crypto: testCrypto, hasher }, invitation, side);
            expect(await channel.open(await channel.seal({ type: "done" }))).toBeNull();
        }
    });

    it("refuses a device that takes the ID of another one", async () => {
        await devices.add([ await signTestRevocation("old") ]);
        for (const deviceId of [ "laptop", "old" ]) {
            invite();
            const { statuses } = await join({ deviceId });
            await expectStatuses(statuses, { type: "failed", reason: "ended" }, { type: "failed", reason: "invalid" });
        }
    });

    it("refuses keys with an entry that isn't for this device", async () => {
        const other = await createTestDevice("phone");
        const wrongEntries = [
            // Signed by another key than the one that the device is told to trust.
            async ({ deviceId, signingKey, encryptionKey }: JoinRequest) => signDeviceRecord(testCrypto, other.signingKeys.privateKey, { type: "added", deviceId, author: "laptop", time: 5, signingKey, encryptionKey }),
            async ({ deviceId, signingKey }: JoinRequest) => signDeviceRecord(testCrypto, ownerKeys.privateKey, { type: "added", deviceId, author: "laptop", time: 5, signingKey, encryptionKey: signingKey }),
            async ({ deviceId, encryptionKey }: JoinRequest) => signDeviceRecord(testCrypto, ownerKeys.privateKey, { type: "added", deviceId, author: "laptop", time: 5, signingKey: encryptionKey, encryptionKey }),
            async ({ signingKey, encryptionKey }: JoinRequest) => signDeviceRecord(testCrypto, ownerKeys.privateKey, { type: "added", deviceId: "tablet", author: "laptop", time: 5, signingKey, encryptionKey }),
            async () => signTestRevocation("phone")
        ];
        for (const createEntry of wrongEntries) {
            invite();
            const { statuses, saved, signingKeys, encryptionKeys } = await join();
            await expectStatuses(statuses, { type: "code" }, asked);
            const request = { deviceId: "phone", signingKey: signingKeys.publicKey, encryptionKey: encryptionKeys.publicKey, name: "", platform: "" };
            const channel = new PairingChannel({ crypto: testCrypto, hasher }, invitation, "inviter");
            const part = await channel.sealKeys(laptop.signingKeys.privateKey, request, { ...keys, entry: await createEntry(request) });
            await sendToJoiner(channel, part);
            await expectStatuses(statuses, { type: "failed", reason: "invalid" }, { type: "failed", reason: "left" });
            expect(saved).toEqual([]);
        }
    });

    it("takes keys only from the device that showed the invitation, and only its own", async () => {
        const other = await createTestDevice("phone");
        for (const isForged of [ true, false ]) {
            invite();
            const { statuses, signingKeys, encryptionKeys } = await join();
            await expectStatuses(statuses, { type: "code" }, asked);
            const request = { deviceId: "phone", signingKey: signingKeys.publicKey, encryptionKey: encryptionKeys.publicKey, name: "", platform: "" };
            const channel = new PairingChannel({ crypto: testCrypto, hasher }, invitation, "inviter");
            const entry = await signDeviceRecord(testCrypto, ownerKeys.privateKey, { type: "added", deviceId: "phone", author: "", time: 5, signingKey: request.signingKey, encryptionKey: request.encryptionKey });
            // The second one is encrypted for another device.
            const part = isForged
                ? await channel.sealKeys(other.signingKeys.privateKey, request, { ...keys, entry })
                : await channel.sealKeys(laptop.signingKeys.privateKey, { ...request, encryptionKey: (await testCrypto.generateEncryptionKeys()).publicKey }, { ...keys, entry });
            await sendToJoiner(channel, part);
            await expectStatuses(statuses, { type: "failed", reason: "invalid" }, { type: "failed", reason: "left" });
        }
    });

    async function sendToJoiner(channel: PairingChannel, part: Parameters<PairingChannel["seal"]>[0]) {
        const data = await channel.seal(part);
        // The inviting device itself sends it, as the relay would forward nothing else.
        const { send } = (inviter as unknown as { connection: { send(message: Message): void } }).connection;
        send({ type: "pairing", id: channel.id, data });
    }
});

describe("a pairing that stops", () => {
    it("ends on both sides, whoever stops it", async () => {
        const stops: [ (joiner: Joiner) => void, object, object ][] = [
            [ () => inviter.cancel(), { reason: "ended" }, { reason: "cancelled" } ],
            [ () => expire?.(), { reason: "ended" }, { reason: "expired" } ],
            [ (joiner) => joiner.cancel(), { reason: "cancelled" }, { reason: "left" } ],
            // The relay notices the loss later.
            [ () => clientHandlers.onClose("lost"), { type: "code" }, { reason: "connection" } ]
        ];
        for (const [ stop, expectedJoiner, expectedInviter ] of stops) {
            invite();
            const { joiner, statuses } = await join();
            await expectStatuses(statuses, { type: "code" }, asked);
            stop(joiner);
            stop(joiner);
            await expectStatuses(statuses, expectedJoiner, expectedInviter);
            expect(inviterStatuses).toHaveLength(3);
        }
        expect(devices.getEntries()).toHaveLength(1);
    });

    it("needs a connection that is ready", async () => {
        client.stop();
        invite();
        expect(inviterStatuses).toEqual([ { type: "failed", reason: "connection" } ]);
        client.start();
        invite();
        expect(inviterStatuses).toEqual([ { type: "failed", reason: "connection" } ]);
        await vi.waitFor(() => expect(clientStatus).toEqual({ type: "upToDate" }));
        invite();
        client.stop();
        expect(inviterStatuses).toEqual([ { type: "waiting" }, { type: "failed", reason: "connection" } ]);

        let handlers: ClientSocketHandlers | undefined;
        const { statuses } = await join({ connect: (given) => {
            handlers = given;
            return { send: () => {}, close: () => {} };
        } });
        handlers?.onClose("unreachable");
        expect(statuses).toEqual([ { type: "connecting" }, { type: "failed", reason: "connection" } ]);
    });

    it("is replaced by a new invitation, and its late messages have no effect", async () => {
        invite();
        const [ first, firstStatuses ] = [ invitation, inviterStatuses ];
        const old = await join();
        await expectStatuses(old.statuses, { type: "code" }, asked);
        invite();
        expect(firstStatuses.at(-1)).toEqual({ type: "failed", reason: "cancelled" });
        const { id } = new PairingChannel({ crypto: testCrypto, hasher }, first, "joiner");
        await inviter.receive({ type: "pairingEnded", id });
        await inviter.receive({ type: "pairing", id, data: filled(50, 0) });
        expect(inviterStatuses).toEqual([ { type: "waiting" } ]);
        const { statuses } = await join();
        await expectStatuses(statuses, { type: "code" }, asked);
    });

    it("tells the user if the new device couldn't store its keys", async () => {
        invite();
        const { statuses } = await join({ save: async () => {
            throw new Error("The disk is full");
        } });
        await expectStatuses(statuses, { type: "code" }, asked);
        await inviter.approve(getCode(statuses), ownerKeys.privateKey);
        await expectStatuses(statuses, { type: "failed", reason: "error", error: new Error("The disk is full") }, { type: "failed", reason: "unconfirmed" });
        expect(devices.getSigningKey("phone")).toBeDefined();
    });

    it("has no effect if it stops during a step", async () => {
        // While the user approves it.
        invite();
        const { statuses } = await join();
        await expectStatuses(statuses, { type: "code" }, asked);
        const approval = inviter.approve(getCode(statuses), ownerKeys.privateKey);
        inviter.cancel();
        await approval;
        expect(devices.getEntries()).toHaveLength(1);

        // While the device that invites decrypts and answers the request.
        for (const step of [ "decrypt", "sign" ] as const) {
            invite({ ...testCrypto, [step]: async (...args: [ never, never, never, never ]) => {
                inviter.cancel();
                return testCrypto[step](...args);
            } });
            const device = await join();
            await expectStatuses(device.statuses, { type: "failed", reason: "ended" }, { type: "failed", reason: "cancelled" });
        }

        // While the new device verifies the random number, and then its entry.
        for (const last of [ 1, 3 ]) {
            invite();
            let verifications = 0;
            const device = await join({ crypto: { ...testCrypto, verify: async (...args) => {
                if (++verifications === last) {
                    device.joiner.cancel();
                }
                return testCrypto.verify(...args);
            } } });
            if (last === 3) {
                await expectStatuses(device.statuses, { type: "code" }, asked);
                await inviter.approve(getCode(device.statuses), ownerKeys.privateKey);
            }
            await expectStatuses(device.statuses, { type: "failed", reason: "cancelled" }, { type: "failed", reason: last === 3 ? "unconfirmed" : "left" });
            expect(device.saved).toEqual([]);
        }
    });

    it("can't be cancelled once the new device stores its keys", async () => {
        for (const stop of [ (joiner: Joiner) => joiner.cancel(), () => inviter.cancel() ]) {
            invite();
            const deviceId = `phone${devices.getEntries().length}`;
            const device = await join({ deviceId, save: async () => {
                stop(device.joiner);
                // Lets the relay close the connection.
                await new Promise((resolve) => setTimeout(resolve, 20));
            } });
            await expectStatuses(device.statuses, { type: "code" }, asked);
            await inviter.approve(getCode(device.statuses), ownerKeys.privateKey);
            await vi.waitFor(() => expect(device.statuses.map(({ type }) => type)).toEqual([ "connecting", "code", "joined" ]));
        }
    });

    it("sends nothing after it was cancelled", async () => {
        invite();
        const { joiner, statuses } = await join({ crypto: { ...testCrypto, encrypt: async (...args) => {
            joiner.cancel();
            return testCrypto.encrypt(...args);
        } } });
        await vi.waitFor(() => expect(statuses.at(-1)).toMatchObject({ reason: "cancelled" }));
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(seen.some(({ type }) => type === "join")).toBe(false);
    });

    it("reports an error of the host", async () => {
        invite({ ...testCrypto, sign: async () => {
            throw new Error("No key");
        } });
        await join();
        await vi.waitFor(() => expect(clientStatus).toEqual({ type: "failed", error: new Error("No key") }));
        expect(inviterStatuses.at(-1)).toEqual({ type: "failed", reason: "connection" });
    });
});

describe("an invitation", () => {
    const fixed: Invitation = { relay: "wss://relay", secret: filled(32, 4), inviterKey: filled(32, 5) };
    const request: JoinRequest = { deviceId: "D", signingKey: filled(32, 6), encryptionKey: filled(32, 7), name: "", platform: "" };

    // Both devices can have different versions, so these results must never change.
    it("always has the same form, ID and code", () => {
        const encoded = `a40001016b7773733a2f2f72656c6179025820${"04".repeat(32)}035820${"05".repeat(32)}`;
        expect(toHex(encodeInvitation(fixed))).toBe(encoded);
        expect(decodeInvitation(fromHex(encoded))).toEqual(fixed);
        const [ a, b ] = ([ "inviter", "joiner" ] as const).map((side) => new PairingChannel({ crypto: testCrypto, hasher }, fixed, side));
        expect(toHex(a.id)).toBe(toHex(b.id));
        expect(toHex(a.id)).toBe("508954eaff94230bf03e682d70919a5b4355fd40c2a6d64e0926459c2077b728");
        expect(a.computeCode(request, filled(32, 8))).toBe("815975");
    });

    it("asks for an update if it is from a newer version", () => {
        expect(() => decodeInvitation(fromHex("a10002"))).toThrow(NewerFormatError);
    });

    it("has a code that depends on everything that both devices must agree on", () => {
        const compute = (changes: Partial<JoinRequest & Invitation>, random = 8) =>
            new PairingChannel({ crypto: testCrypto, hasher }, { ...fixed, ...changes }, "joiner").computeCode({ ...request, ...changes }, filled(32, random));
        const codes = [
            compute({}), compute({}, 9), compute({ secret: filled(32, 9) }), compute({ inviterKey: filled(32, 9) }), compute({ deviceId: "E" }),
            compute({ signingKey: filled(32, 9) }), compute({ encryptionKey: filled(32, 9) })
        ];
        expect(new Set(codes)).toHaveLength(codes.length);
        // Short numbers keep their zeros.
        expect(Array.from({ length: 200 }, (_, random) => compute({}, random)).every((code) => /^\d{6}$/.test(code))).toBe(true);
    });
});
