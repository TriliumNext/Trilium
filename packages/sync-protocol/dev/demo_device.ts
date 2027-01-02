import {
    computeRegisterKey, type Conflict, createInvitation, DeviceList, importEncryptionKey, Inviter, type InviterStatus, MemoryDeviceStore, MemoryReplicaStore,
    openChange, type RegisterKey, type RegisterName, Replica, sealChange, signChallenge, signDeviceRecord, SyncClient, type SyncStatus
} from "../src/index.js";
import { crypto, hasher, type Membership, nodeCrypto } from "./demo_document.js";
import { connectWebSocket } from "./web_socket.js";

const NOTE = { home: "demo", type: "note", id: "demo" };
const TITLE: RegisterName = { entity: NOTE, field: "title" };
const CONTENT: RegisterName = { entity: NOTE, field: "content" };

export interface DemoDeviceOptions {
    onStatus(status: SyncStatus): void;
    /** The state of an invitation that the device made. */
    onInviterStatus(status: InviterStatus): void;
    /** Tells the user about a title that was replaced. */
    onConflict(text: string): void;
}

/** A device with one note in memory. */
export async function createDemoDevice({ relay, deviceId, signingKeys, keys, entry, ownerKey }: Membership, { onStatus, onInviterStatus, onConflict }: DemoDeviceOptions) {
    const devices = new DeviceList(new MemoryDeviceStore(), crypto, keys.ownerKey);
    await devices.add([ entry ]);
    const [ { scope, generation, publicKey, privateKey } ] = keys.scopeKeys;
    const scopeKeys = { publicKey, privateKey: await importEncryptionKey(nodeCrypto, privateKey) };
    const schedule = (callback: () => void, delay: number) => {
        const timer = setTimeout(callback, delay);
        return () => clearTimeout(timer);
    };

    const title = computeRegisterKey(hasher, keys.nameKey, TITLE);
    const content = computeRegisterKey(hasher, keys.nameKey, CONTENT);
    let inviter: Inviter | null = null;
    let lastId = 0;
    const replica = new Replica(new MemoryReplicaStore(keys.log), {
        deviceId,
        createId: () => `${deviceId}-${++lastId}`,
        resolve: (conflict) => resolve(conflict, { title, content }, onConflict)
    });
    const client = new SyncClient(replica, {
        connect: (handlers) => connectWebSocket(relay, handlers),
        devices,
        signIn: (challenge) => signChallenge(crypto, signingKeys.privateKey, deviceId, challenge),
        seal: (change) => sealChange(change, {
            crypto, hasher, signingKey: signingKeys.privateKey, checks: new Map(), dataVersion: 0,
            describe: (key) => ({ name: key === title ? TITLE : CONTENT, time: Date.now(), minReaderVersion: "0" }),
            getScopeKeys: () => [ { scope, generation, publicKey } ]
        }),
        open: async (seq, change) => {
            const opened = await openChange(seq, change, {
                crypto, hasher, nameKey: keys.nameKey,
                getSigningKey: (id) => devices.getSigningKey(id),
                getScopeKey: () => scopeKeys
            });
            return opened.change;
        },
        schedule,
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
            await devices.add([ await signDeviceRecord(crypto, requireOwnerKey(ownerKey), { type: "revoked", deviceId: id, author: deviceId, time: Date.now() }) ]);
            client.push();
        },
        /** Returns what the new device needs. Trilium will show it as a QR code. */
        invite() {
            requireOwnerKey(ownerKey);
            const invitation = createInvitation(crypto, relay, signingKeys.publicKey);
            inviter = new Inviter({
                crypto, hasher, invitation, deviceId, signingKeys, devices, schedule, getKeys: () => keys, now: Date.now, onStatus: onInviterStatus
            });
            client.invite(inviter);
            return invitation;
        },
        approve: async (code: string) => inviter?.approve(code, requireOwnerKey(ownerKey)),
        getTitle: () => replica.getValue(title) ?? "",
        getContent: () => replica.getValue(content) ?? "",
        setTitle: (value: string) => write(title, value),
        addLine: (line: string) => write(content, [ ...toLines(replica.getValue(content)), line ].join("\n"))
    };
}

function requireOwnerKey(ownerKey: Membership["ownerKey"]) {
    if (!ownerKey) {
        throw new Error("Only the first device can add and revoke others");
    }

    return ownerKey;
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
