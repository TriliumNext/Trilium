import { spawn } from "node:child_process";
import { once } from "node:events";
import { statSync } from "node:fs";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
    type ChunkTransport, type Content, Contents, computeRegisterKey, createWriteHasher, decodeMessage, DeviceList, formatContent, importEncryptionKey, isContentRegister, isSnapshotDue, MemoryContentStore, MemoryDeviceStore,
    MemoryReplicaStore, openChange, parseContent, type RegisterKey, type RegisterName, Replica, type ReplicaStore, sealChange, signChallenge, signDeviceRecord, Snapshots, SqliteContentStore, SqliteReplicaStore,
    SyncClient, type WriteDetails
} from "../src/index.js";
import { openDatabase } from "./node_database.js";
import { compressor, createDocument, crypto, hasher, type Membership, nodeCrypto } from "./demo_document.js";
import { readBlob, readRegisters } from "./trilium_database.js";
import { connectWebSocket, createHttpTransport } from "./web_socket.js";

/** A push holds up to 100 changes, and must stay below the largest message of the relay. */
const REGISTERS_PER_CHANGE = 200;
const TEXT_PER_CHANGE = 64 * 1024;
const CHANGES_PER_STEP = 50;
const DOWNLOADS_AT_ONCE = 6;

/** Tells when the outbox of a store is empty. */
class OutboxWatcher {
    private waiting: { resolve: () => void, reject: (error: unknown) => void } | null = null;

    constructor(store: ReplicaStore) {
        const setOutbox = store.setOutbox.bind(store);
        store.setOutbox = (outbox) => {
            setOutbox(outbox);
            if (outbox.length === 0) {
                this.waiting?.resolve();
            }
        };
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

/** Reads the blobs from the database, as Trilium does. */
class DatabaseContentStore extends MemoryContentStore {
    async readBlob(blobId: string, start: number, end: number) {
        return readBlob(database, blobId, start, end);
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

/** The speed up and down in Mbit/s and the round trip in milliseconds, such as `20,100,30`. */
const linkSpeed = process.env.LINK?.split(",");
const relayPort = linkSpeed ? await startLink(linkSpeed) : port;
/** An empty folder for the databases of the relay and the devices. Without it, they are in memory. */
const storage = process.env.STORAGE;
/** Takes only one of so many notes, always the same ones. */
const sample = Number(process.env.SAMPLE ?? 1);

const database = new DatabaseSync(path, { readOnly: true });
const membership = await createDocument(relayPort, "first");
const names = new Map<RegisterKey, RegisterName>();
const values = new Map<RegisterKey, string>();
const first = await connectDevice(membership);
const blobs = new Map<string, Content>();
await measure("Read the database and compute the register keys", async () => {
    for (const { name, value } of readRegisters(database)) {
        if (!isInSample(name)) {
            continue;
        }
        const key = computeRegisterKey(hasher, membership.keys.nameKey, name);
        names.set(key, name);
        values.set(key, value);
    }
    return `${values.size.toLocaleString("en")} registers`;
});

await measure("Hash all blobs and split them into chunks", async () => {
    for (const [ key, value ] of values) {
        if (isContentRegister(getName(key))) {
            const [ blobId ] = JSON.parse(value) as [ string ];
            const content = first.contents.create(blobId, readBlob(database, blobId));
            blobs.set(blobId, content);
            values.set(key, formatContent(content));
        }
    }
    const size = [ ...blobs.values() ].reduce((total, content) => total + content.size, 0);
    const inline = [ ...blobs.values() ].filter(({ data }) => data).length;
    return `${blobs.size.toLocaleString("en")} blobs, ${formatSize(size)}, ${inline.toLocaleString("en")} of them inside the changes`;
});
await measure("First device: encrypt and upload all blobs, sign and push all changes", async () => {
    const changes = splitIntoChanges();
    for (let start = 0; start < changes.length; start += CHANGES_PER_STEP) {
        for (const change of changes.slice(start, start + CHANGES_PER_STEP)) {
            first.replica.write(change);
        }
        first.client.push();
        await first.outbox.whenSent();
    }
    return `${changes.length.toLocaleString("en")} changes, ${formatSize(first.traffic.sent)} of changes, ${formatSize(first.traffic.uploaded)} of chunks`;
});
const makesSnapshot = isSnapshotDue(undefined, first.replica.getCursor());
if (makesSnapshot) {
    await measure("First device: make a snapshot and upload it", async () => {
        const before = first.traffic.uploaded;
        first.client.updateSnapshot();
        await first.snapshotMade;
        return `${formatSize(first.traffic.uploaded - before)}`;
    });
} else {
    console.log("There are too few changes for a snapshot, so no device starts from one.");
}
first.client.stop();

const second = await measure("Second device: receive, verify and decrypt all changes", async (report) => {
    const device = await connectDevice(await addDevice("second"));
    report(`${formatSize(device.traffic.received)} received`);
    return device;
});
const third = makesSnapshot ? await measure("Third device: start from the snapshot", async (report) => {
    const device = await connectDevice(await addDevice("third"), { usesSnapshots: true });
    report(`${formatSize(device.traffic.downloaded)} of blocks, ${formatSize(device.traffic.received)} received`);
    return device;
}) : null;
third?.client.stop();
await measure("Second device: download, decrypt and check all blobs", async () => {
    const waiting = new Map([ ...second.store.readAccepted() ].filter(([ key ]) => isContentRegister(getName(key)))
        .map(([ , { value } ]) => parseContent(value ?? "")).map((content) => [ content?.blobId, content ])).values();
    let [ count, size ] = [ 0, 0 ];
    await Promise.all(Array.from({ length: DOWNLOADS_AT_ONCE }, async () => {
        for (const content of waiting) {
            const blob = content && await second.contents.download(content);
            if (!blob || Buffer.compare(blob, readBlob(database, content.blobId)) !== 0) {
                throw new Error(`The blob ${content?.blobId} didn't arrive`);
            }
            count++;
            size += blob.length;
        }
    }));
    return `${count.toLocaleString("en")} blobs, ${formatSize(size)}`;
});
second.client.stop();
const receivers = third ? [ second, third ] : [ second ];
const different = receivers.flatMap(({ replica }) => [ ...values ].filter(([ key, value ]) => replica.getValue(key) !== value)).length;
console.log(different === 0 && receivers.every(({ store }) => [ ...store.readAccepted() ].length === values.size) ? "All devices have the same data." : `${different} registers differ!`);
for (const { file } of [ first, ...receivers ]) {
    if (file) {
        // The part that is still in the WAL counts too.
        const size = [ file, `${file}-wal` ].reduce((total, path) => total + statSync(path).size, 0);
        console.log(`${basename(file)}: ${formatSize(size)}`);
        const copy = openDatabase(file);
        for (const row of copy.all<{ name: string, size: number }>("SELECT name, SUM(pgsize) AS size FROM dbstat GROUP BY name ORDER BY size DESC LIMIT 4")) {
            console.log(`    ${row.name}: ${formatSize(row.size)}`);
        }
    }
}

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

/** Puts a slower network between the devices and the relay, and returns the port of its near end. */
async function startLink(speed: string[]) {
    const link = spawn(process.execPath, [ ...process.execArgv, new URL("slow_link.ts", import.meta.url).pathname, String(port), ...speed ], {
        stdio: [ "ignore", "pipe", "inherit" ]
    });
    process.on("exit", () => link.kill());
    const [ output ] = await once(link.stdout, "data") as [ Buffer ];
    return Number(output.toString());
}

function isInSample({ entity }: RegisterName) {
    return sample === 1 || Buffer.from(hasher.sha256(Buffer.from(entity?.home ?? ""))).readUInt32LE() % sample === 0;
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
async function connectDevice(membership: Membership, { usesSnapshots = false } = {}) {
    const { relay, deviceId, signingKeys, keys, entry } = membership;
    const devices = new DeviceList(new MemoryDeviceStore(), crypto, keys.ownerKey);
    await devices.add([ entry ]);
    const [ { scope, generation, publicKey, privateKey } ] = keys.scopeKeys;
    const scopeKeys = { publicKey, privateKey: await importEncryptionKey(nodeCrypto, privateKey) };
    const file = storage ? join(storage, `${deviceId}.db`) : null;
    const ownDatabase = file ? openDatabase(file) : null;
    const store = ownDatabase ? new SqliteReplicaStore(ownDatabase, keys.log) : new MemoryReplicaStore(keys.log);
    const outbox = new OutboxWatcher(store);
    const traffic = { sent: 0, received: 0, uploaded: 0, downloaded: 0 };
    const httpTransport = createHttpTransport(membership);
    const transport: ChunkTransport = {
        async upload(chunkId, data) {
            await httpTransport.upload(chunkId, data);
            traffic.uploaded += data.length;
        },
        async download(chunkId) {
            const data = await httpTransport.download(chunkId);
            traffic.downloaded += data?.length ?? 0;
            return data;
        }
    };
    const snapshots = new Snapshots({
        crypto, hasher, compressor, transport, devices, deviceId, signingKey: signingKeys.privateKey, nameKey: keys.nameKey,
        scopeKey: { scope, generation, publicKey }, getScopeKey: () => scopeKeys
    });
    let onSnapshotEnd = (_error?: unknown) => {};
    const snapshotMade = new Promise<void>((resolve, reject) => {
        onSnapshotEnd = (error) => error ? reject(error) : resolve();
    });
    snapshotMade.catch(() => {});
    const contents = new Contents(ownDatabase ? new SqliteContentStore(ownDatabase, async (...part) => readBlob(database, ...part)) : new DatabaseContentStore(), {
        crypto, hasher, compressor, getName, transport
    });
    let lastId = 0;
    let isPublished = false;
    const replica = new Replica(store, {
        deviceId,
        createId: () => `${deviceId}-${++lastId}`,
        hashWrite: createWriteHasher(hasher, keys.nameKey),
        describe,
        resolve: () => {
            throw new Error("There can't be a conflict");
        },
        renew: (values, missing) => contents.renew(values, missing)
    });
    const client = await new Promise<SyncClient>((resolve, reject) => {
        const client = new SyncClient(replica, {
            connect({ onMessage, onClose }) {
                const socket = connectWebSocket(relay, {
                    onMessage(data) {
                        traffic.received += data.length;
                        onMessage(data);
                        // The relay answers in this way to a snapshot that it got.
                        if (isPublished && decodeMessage(data).type === "snapshots") {
                            onSnapshotEnd();
                        }
                    },
                    onClose
                });
                return {
                    ...socket,
                    send(data) {
                        traffic.sent += data.length;
                        isPublished ||= decodeMessage(data).type === "publishSnapshot";
                        socket.send(data);
                    }
                };
            },
            devices,
            contents,
            onUploadFailed: (error) => outbox.fail(error),
            ...((usesSnapshots || membership.ownerKey) && { snapshots, onSnapshotFailed: onSnapshotEnd }),
            signIn: (challenge) => signChallenge(crypto, signingKeys.privateKey, deviceId, challenge),
            seal: (change) => sealChange(change, {
                crypto, hasher, compressor, signingKey: signingKeys.privateKey, checks: new Map(), dataVersion: 0,
                getScopeKeys: () => [ { scope, generation, publicKey } ]
            }),
            async open(seq, change) {
                const { change: opened, faults } = await openChange(seq, change, {
                    crypto, hasher, compressor, nameKey: keys.nameKey, getSigningKey: (id) => devices.getSigningKey(id), getScopeKey: () => scopeKeys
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
                    outbox.fail(error);
                }
            }
        });
        client.start();
    });
    return { client, replica, contents, store, outbox, traffic, snapshotMade, file };
}

function describe(key: RegisterKey): WriteDetails {
    return { name: getName(key), time: Date.now(), minReaderVersion: "0.112.0" };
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
