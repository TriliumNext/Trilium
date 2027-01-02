import { spawn } from "node:child_process";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";

import {
    computeRegisterKey, DeviceList, importEncryptionKey, MemoryDeviceStore, MemoryReplicaStore, openChange, type OutboxChange, type RegisterKey,
    type RegisterName, Replica, sealChange, signChallenge, signDeviceRecord, SyncClient
} from "../src/index.js";
import { getPaddedBlobSize } from "../src/padding.js";
import { createDocument, crypto, hasher, type Membership, nodeCrypto } from "./demo_document.js";
import { readRegisters } from "./trilium_database.js";
import { connectWebSocket } from "./web_socket.js";

/** A push holds up to 100 changes, and must stay below the largest message of the relay. */
const REGISTERS_PER_CHANGE = 200;
const TEXT_PER_CHANGE = 64 * 1024;
const CHANGES_PER_STEP = 50;
const CHUNK_BYTES = 4 * 1024 * 1024;

/** A replica in memory that tells when its outbox is empty. */
class WaitingStore extends MemoryReplicaStore {
    private waiting: { resolve: () => void, reject: (error: unknown) => void } | null = null;

    setOutbox(outbox: readonly OutboxChange[]) {
        super.setOutbox(outbox);
        if (outbox.length === 0) {
            this.waiting?.resolve();
        }
    }

    whenSent() {
        return new Promise<void>((resolve, reject) => {
            this.waiting = { resolve, reject };
        });
    }

    fail(error: unknown) {
        this.waiting?.reject(error);
    }
}

const path = process.argv[2];
if (!path) {
    console.log("Usage: pnpm --filter sync-protocol dev:benchmark <path of a copy of document.db>");
    process.exit(1);
}

const port = Number(process.env.PORT ?? 8766);
const relay = spawn(process.execPath, [ ...process.execArgv, new URL("relay.ts", import.meta.url).pathname ], {
    env: { ...process.env, PORT: String(port) }, stdio: [ "ignore", "pipe", "inherit" ]
});
process.on("exit", () => relay.kill());
await once(relay.stdout, "data");

const database = new DatabaseSync(path, { readOnly: true });
const membership = await createDocument(port, "first");
const names = new Map<RegisterKey, RegisterName>();
const values = new Map<RegisterKey, string>();
await measure("Read the database and compute the register keys", async () => {
    for (const { name, value } of readRegisters(database)) {
        const key = computeRegisterKey(hasher, membership.keys.nameKey, name);
        names.set(key, name);
        values.set(key, value);
    }
    return `${values.size.toLocaleString("en")} registers`;
});

const first = await connectDevice(membership);
await measure("First device: encrypt, sign and push everything", async () => {
    const changes = splitIntoChanges();
    for (let start = 0; start < changes.length; start += CHANGES_PER_STEP) {
        for (const change of changes.slice(start, start + CHANGES_PER_STEP)) {
            first.replica.write(change);
        }
        first.client.push();
        await first.store.whenSent();
    }
    return `${changes.length.toLocaleString("en")} changes, ${formatSize(first.traffic.sent)} sent`;
});
first.client.stop();

const second = await measure("Second device: receive, verify and decrypt everything", async (report) => {
    const device = await connectDevice(await addDevice("second"));
    report(`${formatSize(device.traffic.received)} received`);
    return device;
});
second.client.stop();
const different = [ ...values ].filter(([ key, value ]) => second.replica.getValue(key) !== value).length;
console.log(different === 0 && second.store.accepted.size === values.size ? "Both devices have the same data." : `${different} registers differ!`);

await measure("Contents, without a network: encrypt and decrypt all blobs", async () => {
    let [ count, size, padded ] = [ 0, 0, 0 ];
    for (const { content } of database.prepare("SELECT CAST(content AS BLOB) AS content FROM blobs WHERE content IS NOT NULL").iterate()) {
        const bytes = content as Uint8Array;
        const blob = new Uint8Array(getPaddedBlobSize(bytes.length));
        blob.set(bytes);
        for (let start = 0; start < blob.length; start += CHUNK_BYTES) {
            const [ key, nonce, nothing ] = [ crypto.getRandomBytes(32), crypto.getRandomBytes(12), new Uint8Array() ];
            await crypto.decrypt(key, nonce, await crypto.encrypt(key, nonce, blob.subarray(start, start + CHUNK_BYTES), nothing), nothing);
        }
        count++;
        size += bytes.length;
        padded += blob.length;
    }
    return `${count.toLocaleString("en")} blobs, ${formatSize(size)}, ${formatSize(padded)} with padding`;
});
process.exit();

/** Returns the result of `task`, and prints its time. A text describes what was done. */
async function measure<T>(title: string, task: (report: (text: string) => void) => Promise<T>) {
    let details = "";
    const start = performance.now();
    const result = await task((text) => {
        details = text;
    });
    const seconds = (performance.now() - start) / 1000;
    console.log(`${title}: ${seconds.toFixed(2)} s (${typeof result === "string" ? result : details})`);
    return result;
}

/** Adds a device without the pairing, which waits for the user. */
async function addDevice(deviceId: string): Promise<Membership> {
    const signingKeys = await crypto.generateSigningKeys();
    const { publicKey: encryptionKey } = await crypto.generateEncryptionKeys();
    if (!membership.ownerKey) {
        throw new Error("The first device has no owner key");
    }

    return {
        ...membership, deviceId, signingKeys, ownerKey: null,
        entry: await signDeviceRecord(crypto, membership.ownerKey, {
            type: "added", deviceId, author: membership.deviceId, time: Date.now(), signingKey: signingKeys.publicKey, encryptionKey
        })
    };
}

/** Connects a device with an empty replica, and waits until it is up to date. */
async function connectDevice({ relay, deviceId, signingKeys, keys, entry }: Membership) {
    const devices = new DeviceList(new MemoryDeviceStore(), crypto, keys.ownerKey);
    await devices.add([ entry ]);
    const [ { scope, generation, publicKey, privateKey } ] = keys.scopeKeys;
    const scopeKeys = { publicKey, privateKey: await importEncryptionKey(nodeCrypto, privateKey) };
    const store = new WaitingStore(keys.log);
    const traffic = { sent: 0, received: 0 };
    let lastId = 0;
    const replica = new Replica(store, {
        deviceId,
        createId: () => `${deviceId}-${++lastId}`,
        resolve: () => {
            throw new Error("There can't be a conflict");
        }
    });
    const client = await new Promise<SyncClient>((resolve, reject) => {
        const client = new SyncClient(replica, {
            connect({ onMessage, onClose }) {
                const socket = connectWebSocket(relay, {
                    onMessage(data) {
                        traffic.received += data.length;
                        onMessage(data);
                    },
                    onClose
                });
                return {
                    ...socket,
                    send(data) {
                        traffic.sent += data.length;
                        socket.send(data);
                    }
                };
            },
            devices,
            signIn: (challenge) => signChallenge(crypto, signingKeys.privateKey, deviceId, challenge),
            seal: (change) => sealChange(change, {
                crypto, hasher, signingKey: signingKeys.privateKey, checks: new Map(), dataVersion: 0,
                describe: (key) => ({ name: getName(key), time: Date.now(), minReaderVersion: "0.112.0" }),
                getScopeKeys: () => [ { scope, generation, publicKey } ]
            }),
            async open(seq, change) {
                const { change: opened, faults } = await openChange(seq, change, {
                    crypto, hasher, nameKey: keys.nameKey, getSigningKey: (id) => devices.getSigningKey(id), getScopeKey: () => scopeKeys
                });
                if (faults.length > 0) {
                    throw new Error(`${faults.length} values can't be read`);
                }
                return opened;
            },
            schedule: () => () => {},
            random: Math.random,
            onStatus(status) {
                if (status.type === "upToDate") {
                    resolve(client);
                } else if (status.type === "failed" || status.type === "disconnected") {
                    const error = status.type === "failed" ? status.error : new Error(status.reason);
                    reject(error);
                    store.fail(error);
                }
            }
        });
        client.start();
    });
    return { client, replica, store, traffic };
}

function getName(key: RegisterKey) {
    const name = names.get(key);
    if (!name) {
        throw new Error(`The register ${key} has no name`);
    }

    return name;
}

function splitIntoChanges() {
    const changes: Map<RegisterKey, string>[] = [];
    let length = Infinity;
    for (const [ key, value ] of values) {
        if (length + value.length > TEXT_PER_CHANGE || changes[changes.length - 1].size >= REGISTERS_PER_CHANGE) {
            changes.push(new Map());
            length = 0;
        }
        changes[changes.length - 1].set(key, value);
        length += value.length;
    }

    return changes;
}

function formatSize(bytes: number) {
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
