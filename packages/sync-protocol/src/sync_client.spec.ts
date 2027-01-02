import { beforeEach, describe, expect, it } from "vitest";

import { type DeviceList, signChallenge } from "./device_list.js";
import { MemoryRelayStore } from "./memory_relay_store.js";
import { MemoryReplicaStore } from "./memory_replica_store.js";
import { RelayHub } from "./relay_hub.js";
import { type ConflictResolver, Replica } from "./replica.js";
import { CHANGES_PER_PUSH, type ClientSocketHandlers, FIRST_DELAY, LONGEST_DELAY, SyncClient, type SyncClientOptions, type SyncStatus } from "./sync_client.js";
import { createDeviceList, createTestDevice, createTestKey, openChange, seal, signTestRevocation, testCrypto } from "./test_encryption.js";
import { decodeMessage, encodeMessage, type Message } from "./wire_format.js";

const LOG = "L1";
const title = createTestKey("title");

const identities = new Map(await Promise.all([ "a", "b", "c" ].map(async (id) => [ id, await createTestDevice(id) ] as const)));

let relay: MemoryRelayStore;
let relayDevices: DeviceList;
let hub: RelayHub;

/** Starts a relay without any data, also without the devices. */
function startRelay() {
    relay = new MemoryRelayStore(LOG);
    relayDevices = createDeviceList();
    hub = new RelayHub(relay, { crypto: testCrypto, devices: relayDevices, findForgery: async () => null });
}

/** Messages in one direction, which arrive in their order until the connection breaks. */
type Pipe = (() => unknown)[];

/** A device whose connection to the relay moves only when the test says so. */
class Device {
    readonly store = new MemoryReplicaStore(LOG);
    readonly statuses: SyncStatus[] = [];
    readonly sent: Message[] = [];
    readonly replica: Replica;
    readonly client: SyncClient;
    readonly devices = createDeviceList();
    readonly delays: number[] = [];
    isReachable = true;
    /** How many changes were encrypted. */
    sealed = 0;
    openChange: SyncClientOptions["open"] = async (seq, change) => openChange(seq, change);
    /** Set while the client waits before it connects again. */
    timer: (() => void) | null = null;
    handlers: ClientSocketHandlers | null = null;
    private toRelay: Pipe = [];
    private toDevice: Pipe = [];
    private breakConnection: (() => void) | null = null;
    private lastId = 0;

    constructor(readonly id: string, resolve: ConflictResolver = ({ writes }) => new Map([ ...writes ].map(([ key, { local } ]) => [ key, local ]))) {
        this.replica = new Replica(this.store, { deviceId: id, createId: () => `${id}${++this.lastId}`, resolve });
        this.client = new SyncClient(this.replica, {
            connect: (handlers) => this.connect(handlers),
            devices: this.devices,
            signIn: async (challenge) => signChallenge(testCrypto, this.identity.signingKeys.privateKey, id, challenge),
            seal: async (change) => {
                this.sealed++;
                return seal(change);
            },
            open: (seq, change) => this.openChange(seq, change),
            schedule: (callback, delay) => {
                this.delays.push(delay);
                this.timer = callback;
                return () => {
                    this.timer = null;
                };
            },
            random: () => 0.5,
            onStatus: (status) => this.statuses.push(status)
        });
    }

    /** Starts the client with its own entry in its list, as after the pairing. */
    async start() {
        await this.devices.add([ this.identity.entry ]);
        this.client.start();
    }

    private get identity() {
        const identity = identities.get(this.id);
        if (!identity) {
            throw new Error(`The device ${this.id} has no keys`);
        }
        return identity;
    }

    private connect(handlers: ClientSocketHandlers) {
        this.handlers = handlers;
        // Each connection has its own pipes, so nothing from an old one arrives.
        const toRelay: Pipe = [];
        const toDevice: Pipe = [];
        Object.assign(this, { toRelay, toDevice });
        let isOpen = true;
        const close = (reason: string) => {
            if (isOpen) {
                isOpen = false;
                connection?.disconnect();
                handlers.onClose(reason);
            }
        };
        this.breakConnection = () => close("lost");
        const connection = this.isReachable
            ? hub.connect({ send: (data) => toDevice.push(() => handlers.onMessage(data)), close: (reason) => toDevice.push(() => close(reason)) })
            : null;
        if (!connection) {
            toDevice.push(() => close("unreachable"));
        }
        return {
            send: (data: Uint8Array) => {
                this.sent.push(decodeMessage(data));
                toRelay.push(() => connection?.receive(data));
            },
            close: () => close("closed")
        };
    }

    /** Delivers one message. Returns whether there was one. */
    async deliver(direction: "toRelay" | "toDevice") {
        const message = this[direction].shift();
        await message?.();
        await this.client.whenIdle();
        return message !== undefined;
    }

    disconnect() {
        this.breakConnection?.();
    }

    elapse() {
        const callback = this.timer;
        this.timer = null;
        callback?.();
    }

    write(value: string) {
        this.replica.write(new Map([ [ title, value ] ]));
        this.client.push();
    }

    takeSent() {
        return this.sent.splice(0);
    }

    get status() {
        return this.statuses.at(-1);
    }
}

async function deliverAll(...devices: Device[]) {
    for (let moved = true; moved;) {
        moved = false;
        for (const device of devices) {
            await device.client.whenIdle();
            moved = await device.deliver("toRelay") || moved;
            moved = await device.deliver("toDevice") || moved;
        }
    }
}

describe("SyncClient", () => {
    let a: Device;
    let b: Device;

    beforeEach(async () => {
        startRelay();
        a = new Device("a");
        b = new Device("b");
        await a.start();
        await b.start();
        await deliverAll(a, b);
    });

    it("sends a change to the other device", async () => {
        expect(a.statuses).toEqual([ { type: "connecting" }, { type: "upToDate" } ]);
        a.write("Groceries");
        await deliverAll(a, b);
        expect(b.replica.getValue(title)).toBe("Groceries");
        expect(a.store.getOutbox()).toEqual([]);
        // An hour without changes needs no messages.
        a.takeSent();
        a.client.push();
        await deliverAll(a, b);
        expect(a.sent).toEqual([]);
    });

    it("sends the result of a conflict by itself", async () => {
        a.write("Groceries");
        b.write("Shopping");
        await deliverAll(a, b);
        expect(a.replica.getValue(title)).toBe(b.replica.getValue(title));
        expect(relay.changes).toHaveLength(2);
    });

    it("sends what was written offline, after it has received what it missed", async () => {
        b.disconnect();
        expect(b.status).toEqual({ type: "disconnected", reason: "lost" });
        b.write("Shopping");
        a.write("Groceries");
        await deliverAll(a, b);
        b.takeSent();
        b.elapse();
        await b.client.whenIdle();
        expect(b.sent).toEqual([]);
        await b.deliver("toDevice");
        b.client.push();
        await b.client.whenIdle();
        expect(b.sent.map(({ type }) => type)).toEqual([ "signIn", "read" ]);
        await deliverAll(a, b);
        expect(b.sent.map(({ type }) => type)).toEqual([ "signIn", "read", "push", "push" ]);
        expect(a.replica.getValue(title)).toBe("Shopping");
    });

    it("sends a change again if the answer was lost, and the relay accepts it once", async () => {
        a.write("Groceries");
        await a.client.whenIdle();
        // The relay never receives the first copy, and the device never receives the answer to the second.
        a.disconnect();
        a.elapse();
        // The challenge, the answer with the request of the stream, the list with the stream, and the push.
        await a.deliver("toDevice");
        await a.deliver("toRelay");
        await a.deliver("toRelay");
        await a.deliver("toDevice");
        await a.deliver("toDevice");
        await a.deliver("toRelay");
        expect(relay.changes).toHaveLength(1);
        a.disconnect();
        a.elapse();
        await deliverAll(a, b);
        expect(relay.changes).toHaveLength(1);
        expect(a.store.getOutbox()).toEqual([]);
        expect(b.replica.getValue(title)).toBe("Groceries");
        // Each copy had the same bytes.
        expect(a.sealed).toBe(1);
    });

    it("splits a large push", async () => {
        a.disconnect();
        for (let index = 0; index <= CHANGES_PER_PUSH; index++) {
            a.replica.write(new Map([ [ createTestKey(`note${index}`), "value" ] ]));
        }
        a.elapse();
        await deliverAll(a, b);
        expect(a.sent.flatMap((message) => message.type === "push" ? [ message.changes.length ] : [])).toEqual([ CHANGES_PER_PUSH, 1 ]);
        expect(b.store.accepted.size).toBe(CHANGES_PER_PUSH + 1);
    });

    it("waits for all parts of a long stream before it is up to date", async () => {
        const c = new Device("c");
        c.client.start();
        c.write("Shopping");
        const part = (from: number, to: number): Message => ({ type: "stream", part: { from, to, end: 2, entries: [] } });
        c.handlers?.onMessage(encodeMessage(part(0, 1)));
        await c.client.whenIdle();
        expect(c.status).toEqual({ type: "connecting" });
        expect(c.sent).toEqual([]);
        c.handlers?.onMessage(encodeMessage(part(1, 2)));
        await c.client.whenIdle();
        expect(c.status).toEqual({ type: "upToDate" });
        expect(c.sent).toHaveLength(1);
    });

    it("asks again if a part of the stream is missing", async () => {
        a.takeSent();
        a.handlers?.onMessage(encodeMessage({ type: "stream", part: { from: 5, to: 6, end: 6, entries: [] } }));
        await a.client.whenIdle();
        expect(a.sent).toEqual([ { type: "read", cursor: { log: LOG, seq: 0 } } ]);
    });

    it("waits longer after each failed connection, and starts again after a good one", async () => {
        a.isReachable = false;
        a.disconnect();
        for (let attempt = 0; attempt < 8; attempt++) {
            a.elapse();
            await a.deliver("toDevice");
        }
        expect(a.status).toEqual({ type: "disconnected", reason: "unreachable" });
        expect(a.delays).toEqual([ 1, 2, 4, 8, 16, 32, 60, 60, 60 ].map((seconds) => seconds * 750));
        expect([ FIRST_DELAY, LONGEST_DELAY ]).toEqual([ 1000, 60_000 ]);

        a.isReachable = true;
        a.elapse();
        await deliverAll(a);
        a.disconnect();
        expect(a.delays.at(-1)).toBe(750);

        a.isReachable = false;
        a.elapse();
        await a.deliver("toDevice");
        expect(a.delays.at(-1)).toBe(1500);
        a.client.stop();
        a.client.start();
        await a.deliver("toDevice");
        expect(a.delays.at(-1)).toBe(750);
    });

    it("stops, also while it waits, and can start again", async () => {
        a.disconnect();
        a.client.stop();
        expect(a.timer).toBeNull();
        expect(a.status).toEqual({ type: "stopped" });
        a.client.stop();
        a.write("Groceries");
        expect(a.statuses.filter(({ type }) => type === "stopped")).toHaveLength(1);

        a.client.start();
        a.client.start();
        expect(a.statuses.slice(-2).map(({ type }) => type)).toEqual([ "stopped", "connecting" ]);
        await deliverAll(a, b);
        expect(b.replica.getValue(title)).toBe("Groceries");

        // The close that follows isn't a lost connection.
        a.client.stop();
        expect(a.status).toEqual({ type: "stopped" });
        expect(a.timer).toBeNull();
        b.write("Shopping");
        await deliverAll(b);
        expect(await a.deliver("toDevice")).toBe(false);
    });

    it("ignores what is left of a lost connection", async () => {
        a.handlers?.onMessage(new Uint8Array([ 1 ]));
        a.disconnect();
        await a.client.whenIdle();
        expect(a.status).toEqual({ type: "disconnected", reason: "lost" });

        b.write("Groceries");
        await deliverAll(b);
        a.elapse();
        a.openChange = async (seq, change) => {
            a.disconnect();
            return openChange(seq, change);
        };
        await deliverAll(a);
        expect(a.status).toEqual({ type: "disconnected", reason: "lost" });
        // What it has already received still counts.
        expect(a.replica.getValue(title)).toBe("Groceries");
    });

    it("drops what it was doing if the connection is lost in between", async () => {
        a.takeSent();
        a.write("Groceries");
        a.handlers?.onMessage(encodeMessage({ type: "stream", part: { from: 0, to: 0, end: 0, entries: [] } }));
        // Lets the push begin, which then waits for `seal()`.
        await Promise.resolve();
        a.disconnect();
        await a.client.whenIdle();
        expect(a.sent).toEqual([]);
        a.elapse();
        await deliverAll(a, b);
        expect(b.replica.getValue(title)).toBe("Groceries");
    });

    it("gives up on an error that a new connection wouldn't solve", async () => {
        const messages: Uint8Array[] = [
            new Uint8Array([ 1 ]),
            encodeMessage({ type: "read", cursor: { log: LOG, seq: 0 } }),
            encodeMessage({ type: "stream", part: { from: 0, to: 1, end: 1, entries: [ { seq: 1, clientChangeId: "unknown" } ] } })
        ];
        for (const message of messages) {
            const device = new Device("c");
            device.client.start();
            device.handlers?.onMessage(message);
            await device.client.whenIdle();
            expect(device.status).toEqual({ type: "failed", error: expect.any(Error) });
            expect(device.timer).toBeNull();
        }
    });

    it("doesn't report an error after it was stopped", async () => {
        b.write("Groceries");
        await b.client.whenIdle();
        await b.deliver("toRelay");
        // The stop happens while the device verifies the change, which then turns out to be invalid.
        a.openChange = async () => {
            a.client.stop();
            throw new Error("Invalid signature");
        };
        await deliverAll(a, b);
        expect(a.status).toEqual({ type: "stopped" });

        a.openChange = async () => {
            throw new Error("Invalid signature");
        };
        a.client.start();
        await deliverAll(a, b);
        expect(a.status).toEqual({ type: "failed", error: new Error("Invalid signature") });
    });

    it("learns of the other devices, and sends an entry that is made while it is connected", async () => {
        expect(a.devices.getSigningKey("b")).toBeDefined();
        expect(b.devices.getSigningKey("a")).toBeDefined();
        const { entry } = await createTestDevice("d");
        await a.devices.add([ entry ]);
        a.takeSent();
        b.takeSent();
        a.client.push();
        a.client.push();
        await deliverAll(a, b);
        expect(a.sent).toEqual([ { type: "devices", entries: [ entry ] } ]);
        expect(b.sent).toEqual([]);

        // A device presents only its own entry when it returns.
        b.disconnect();
        b.elapse();
        await deliverAll(b);
        expect(b.sent).toMatchObject([ { type: "signIn", entries: [ { record: { deviceId: "b" } } ] }, { type: "read" } ]);
        expect(b.devices.getSigningKey("d")).toBeDefined();
    });

    it("brings back the entries that a restored relay lost", async () => {
        a.disconnect();
        b.disconnect();
        const revocation = await signTestRevocation("b", "a");
        await a.devices.add([ revocation ]);
        startRelay();
        a.elapse();
        await deliverAll(a);
        expect(relayDevices.getEntries()).toHaveLength(3);
        expect(relayDevices.getRevocation("b")).toBeDefined();
    });

    it("stops for good if the device was revoked", async () => {
        const revocation = await signTestRevocation("b", "a");
        await a.devices.add([ revocation ]);
        a.client.push();
        await deliverAll(a, b);
        expect(b.status).toEqual({ type: "revoked", revocation: revocation.record });
        expect(b.timer).toBeNull();
        expect(a.status).toEqual({ type: "upToDate" });

        // The connection ends while the device verifies the entry.
        b = new Device("b");
        await b.start();
        await b.deliver("toDevice");
        await b.deliver("toRelay");
        b.handlers?.onMessage(encodeMessage({ type: "devices", entries: [ revocation ] }));
        await Promise.resolve();
        b.disconnect();
        expect(b.timer).not.toBeNull();
        await b.client.whenIdle();
        expect(b.status).toMatchObject({ type: "revoked" });
        expect(b.timer).toBeNull();

        // The user stops it during the verification.
        b = new Device("b");
        await b.start();
        b.handlers?.onMessage(encodeMessage({ type: "devices", entries: [ revocation ] }));
        await Promise.resolve();
        b.client.stop();
        await b.client.whenIdle();
        expect(b.status).toEqual({ type: "stopped" });
    });

    it("doesn't believe a relay that only claims a revocation", async () => {
        const revocation = { ...await signTestRevocation("a"), signature: new Uint8Array(64) };
        a.handlers?.onMessage(encodeMessage({ type: "devices", entries: [ revocation ] }));
        await a.client.whenIdle();
        expect(a.status).toMatchObject({ type: "failed" });
        expect(a.devices.getRevocation("a")).toBeUndefined();
    });

    it("loses nothing when connections break at any point", { timeout: 60_000 }, async () => {
        for (let seed = 1; seed <= 200; seed++) {
            startRelay();
            let state = seed;
            const below = (limit: number) => {
                state = Math.imul(state ^ (state >>> 15), 0x2C1B3C6D) + 0x9E3779B9 | 0;
                return ((state ^ (state >>> 13)) >>> 0) % limit;
            };

            // A value is a set of edits, and a conflict keeps those of both sides.
            const join = (...values: (string | undefined)[]) => [ ...new Set(values.flatMap((value) => value ? value.split(",") : [])) ].sort().join(",");
            const devices = [ "a", "b", "c" ].map((id) => new Device(id, ({ writes }) =>
                new Map([ ...writes ].map(([ key, { accepted, local } ]) => [ key, join(accepted, local) ]))));
            const edits: string[] = [];
            for (const device of devices) {
                await device.start();
            }
            for (let step = 0; step < 120; step++) {
                const device = devices[below(3)];
                const action = below(20);
                if (action < 3) {
                    const edit = `e${edits.length}`;
                    edits.push(edit);
                    device.write(join(device.replica.getValue(title), edit));
                } else if (action < 5) {
                    device.isReachable = below(4) > 0;
                    device.disconnect();
                } else if (action < 8) {
                    device.elapse();
                } else {
                    await device.deliver(action < 14 ? "toDevice" : "toRelay");
                }
            }

            for (const device of devices) {
                device.isReachable = true;
                device.disconnect();
                device.elapse();
            }
            await deliverAll(...devices);
            for (const device of devices) {
                expect(device.status, `seed ${seed}`).toEqual({ type: "upToDate" });
                expect(device.store.getOutbox(), `seed ${seed}`).toEqual([]);
                expect(device.replica.getValue(title) ?? "", `seed ${seed}`).toBe(join(...edits));
            }
        }
    });
});
