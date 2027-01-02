import {
    computeRegisterKey, type Conflict, DeviceList, type DeviceRecord, MemoryDeviceStore, MemoryReplicaStore, openChange, type RegisterKey, type RegisterName,
    Replica, sealChange, signChallenge, signDeviceRecord, SyncClient, type SyncStatus
} from "../src/index.js";
import { crypto, type DemoDocument, hasher, SCOPE } from "./demo_document.js";
import { connectWebSocket } from "./web_socket.js";

const NOTE = { home: "demo", type: "note", id: "demo" };
const TITLE: RegisterName = { entity: NOTE, field: "title" };
const CONTENT: RegisterName = { entity: NOTE, field: "content" };

export interface DemoDeviceOptions {
    port: number;
    deviceId: string;
    document: DemoDocument;
    onStatus(status: SyncStatus): void;
    /** Tells the user about a title that was replaced. */
    onConflict(text: string): void;
}

/** A device with one note in memory. */
export async function createDemoDevice({ port, deviceId, document, onStatus, onConflict }: DemoDeviceOptions) {
    const { ownerKeys } = document;
    const response = await fetch(`http://127.0.0.1:${port}`, { method: "POST", body: Buffer.from(ownerKeys.publicKey).toString("hex") });
    const log = await response.text();
    if (!response.ok) {
        throw new Error(log);
    }

    const signingKeys = await crypto.generateSigningKeys();
    const { publicKey: encryptionKey } = await crypto.generateEncryptionKeys();
    const devices = new DeviceList(new MemoryDeviceStore(), crypto, ownerKeys.publicKey);
    const addEntry = async (record: DeviceRecord) => devices.add([ await signDeviceRecord(crypto, ownerKeys.privateKey, record) ]);
    await addEntry({ type: "added", deviceId, author: deviceId, time: Date.now(), signingKey: signingKeys.publicKey, encryptionKey });

    const title = computeRegisterKey(hasher, document.nameKey, TITLE);
    const content = computeRegisterKey(hasher, document.nameKey, CONTENT);
    let lastId = 0;
    const replica = new Replica(new MemoryReplicaStore(log), {
        deviceId,
        createId: () => `${deviceId}-${++lastId}`,
        resolve: (conflict) => resolve(conflict, { title, content }, onConflict)
    });
    const client = new SyncClient(replica, {
        connect: (handlers) => connectWebSocket(`ws://127.0.0.1:${port}`, handlers),
        devices,
        signIn: (challenge) => signChallenge(crypto, signingKeys.privateKey, deviceId, challenge),
        seal: (change) => sealChange(change, {
            crypto, hasher, signingKey: signingKeys.privateKey, checks: new Map(), dataVersion: 0,
            describe: (key) => ({ name: key === title ? TITLE : CONTENT, time: Date.now(), minReaderVersion: "0" }),
            getScopeKeys: () => [ { ...SCOPE, publicKey: document.scopeKeys.publicKey } ]
        }),
        open: async (seq, change) => {
            const opened = await openChange(seq, change, {
                crypto, hasher, nameKey: document.nameKey,
                getSigningKey: (id) => devices.getSigningKey(id),
                getScopeKey: () => document.scopeKeys
            });
            return opened.change;
        },
        schedule: (callback, delay) => {
            const timer = setTimeout(callback, delay);
            return () => clearTimeout(timer);
        },
        random: Math.random,
        onStatus
    });
    const write = (key: RegisterKey, value: string) => {
        replica.write(new Map([ [ key, value ] ]));
        client.push();
    };
    return {
        client,
        getDevices: () => devices.getEntries().flatMap(({ record }) => record.type === "added" && !devices.getRevocation(record.deviceId) ? [ record.deviceId ] : []),
        async revoke(id: string) {
            await addEntry({ type: "revoked", deviceId: id, author: deviceId, time: Date.now() });
            client.push();
        },
        getTitle: () => replica.getValue(title) ?? "",
        getContent: () => replica.getValue(content) ?? "",
        setTitle: (value: string) => write(title, value),
        addLine: (line: string) => write(content, [ ...toLines(replica.getValue(content)), line ].join("\n"))
    };
}

/** The accepted title stays, and the content keeps the lines of both sides. */
function resolve({ writes }: Conflict, { title, content }: Record<"title" | "content", RegisterKey>, onConflict: DemoDeviceOptions["onConflict"]) {
    const result = new Map<RegisterKey, string>();
    const titles = writes.get(title);
    if (titles && titles.local !== titles.accepted) {
        onConflict(`Another device renamed the note to "${titles.accepted}" first. Your title was "${titles.local}".`);
    }

    const contents = writes.get(content);
    if (contents) {
        result.set(content, [ ...new Set([ ...toLines(contents.accepted), ...toLines(contents.local) ]) ].join("\n"));
    }
    return result;
}

function toLines(text: string | undefined) {
    return text ? text.split("\n") : [];
}
