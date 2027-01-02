import {
    computeRegisterKey, type Conflict, type Content, Contents, createInvitation, createWriteHasher, DeviceList, formatContent, importEncryptionKey, Inviter, type InviterStatus,
    MemoryContentStore, MemoryDeviceStore, MemoryReplicaStore, openChange, parseContent, type RegisterKey, type RegisterName, Replica, sealChange, signChallenge, signDeviceRecord, SyncClient, type SyncStatus
} from "../src/index.js";
import { compressor, crypto, hasher, type Membership, nodeCrypto } from "./demo_document.js";
import { connectWebSocket, createHttpTransport } from "./web_socket.js";

const NOTE = { home: "demo", type: "note", id: "demo" };
const TITLE: RegisterName = { entity: NOTE, field: "title" };
const CONTENT: RegisterName = { entity: NOTE, field: "content" };
const RETRY_DELAY = 1000;

export interface DemoDeviceOptions {
    onStatus(status: SyncStatus): void;
    /** The state of an invitation that the device made. */
    onInviterStatus(status: InviterStatus): void;
    /** Tells the user about a title that was replaced. */
    onConflict(text: string): void;
}

/** A device with one note in memory. */
export async function createDemoDevice(membership: Membership, { onStatus, onInviterStatus, onConflict }: DemoDeviceOptions) {
    const { relay, deviceId, signingKeys, keys, entry, ownerKey } = membership;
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
    const getName = (key: RegisterKey) => key === title ? TITLE : CONTENT;
    const blobs = new MemoryContentStore();
    const contents = new Contents(blobs, { crypto, hasher, compressor, getName, transport: createHttpTransport(membership) });
    /** Stores a text as a blob, and returns the value for the register. */
    const createText = (text: string, previous?: string) => {
        const blob = new Uint8Array(Buffer.from(text));
        const blobId = Buffer.from(hasher.sha256(blob)).toString("hex");
        blobs.blobs.set(blobId, blob);
        return formatContent(contents.create(blobId, blob, parseContent(previous ?? "") ?? undefined));
    };
    /** Returns `null` until the blob is downloaded. */
    const readText = (value: string | undefined) => {
        const text = parseContent(value ?? "");
        const blob = value === undefined ? new Uint8Array() : text?.data ?? blobs.blobs.get(text?.blobId ?? "");
        return blob ? Buffer.from(blob).toString() : null;
    };
    const download = async (content: Content) => {
        try {
            const blob = blobs.blobs.get(content.blobId) ?? await contents.download(content);
            if (blob) {
                blobs.blobs.set(content.blobId, blob);
                // A conflict can wait for the text of the other device.
                replica.resolveConflicts();
                client.push();
            }
        } catch (error) {
            console.error(error);
            schedule(() => void download(content), RETRY_DELAY);
        }
    };
    let inviter: Inviter | null = null;
    let lastId = 0;
    const replica = new Replica(new MemoryReplicaStore(keys.log, keys.state), {
        deviceId,
        createId: () => `${deviceId}-${++lastId}`,
        hashWrite: createWriteHasher(hasher, keys.nameKey),
        resolve: (conflict) => resolve(conflict, { title, content }, { readText, createText, onConflict }),
        renew: (values, missing) => contents.renew(values, missing)
    });
    const client = new SyncClient(replica, {
        connect: (handlers) => connectWebSocket(relay, handlers),
        devices,
        contents,
        onUploadFailed: console.error,
        signIn: (challenge) => signChallenge(crypto, signingKeys.privateKey, deviceId, challenge),
        seal: (change) => sealChange(change, {
            crypto, hasher, compressor, signingKey: signingKeys.privateKey, checks: new Map(), dataVersion: 0,
            describe: (key) => ({ name: getName(key), time: Date.now(), minReaderVersion: "0" }),
            getScopeKeys: () => [ { scope, generation, publicKey } ]
        }),
        open: async (seq, change) => {
            const opened = await openChange(seq, change, {
                crypto, hasher, compressor, nameKey: keys.nameKey,
                getSigningKey: (id) => devices.getSigningKey(id),
                getScopeKey: () => scopeKeys
            });
            const text = parseContent(opened.change.values.get(content) ?? "");
            if (text) {
                void download(text);
            }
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
                crypto, hasher, invitation, deviceId, signingKeys, devices, schedule, 
                getKeys() {
                    const { cursor, stateHash } = replica.getState();
                    return { ...keys, state: { seq: cursor.seq, stateHash } };
                },
                now: Date.now, onStatus: onInviterStatus
            });
            client.invite(inviter);
            return invitation;
        },
        approve: async (code: string) => inviter?.approve(code, requireOwnerKey(ownerKey)),
        getTitle: () => replica.getValue(title) ?? "",
        /** Returns `null` while the content is on its way. */
        getContent: () => readText(replica.getValue(content)),
        setTitle: (value: string) => write(title, value),
        addLine(line: string) {
            const value = replica.getValue(content);
            const text = readText(value);
            if (text === null) {
                throw new Error("The content is on its way");
            }
            write(content, createText([ ...toLines(text), line ].join("\n"), value));
        }
    };
}

function requireOwnerKey(ownerKey: Membership["ownerKey"]) {
    if (!ownerKey) {
        throw new Error("Only the first device can add and revoke others");
    }

    return ownerKey;
}

interface ResolveOptions extends Pick<DemoDeviceOptions, "onConflict"> {
    readText(value: string | undefined): string | null;
    createText(text: string, previous?: string): string;
}

/** The accepted title stays, and the content keeps the lines of both sides. */
function resolve({ writes }: Conflict, { title, content }: Record<"title" | "content", RegisterKey>, { readText, createText, onConflict }: ResolveOptions) {
    const result = new Map<RegisterKey, string>();
    const contents = writes.get(content);
    if (contents) {
        const [ accepted, local ] = [ readText(contents.accepted), readText(contents.local) ];
        if (accepted === null || local === null) {
            return null;
        }
        const merged = [ ...new Set([ ...toLines(accepted), ...toLines(local) ]) ].join("\n");
        if (merged !== accepted) {
            result.set(content, createText(merged, contents.accepted));
        }
    }

    const titles = writes.get(title);
    if (titles && titles.local !== titles.accepted) {
        onConflict(`Another device renamed the note to "${titles.accepted}" first. Your title was "${titles.local}".`);
    }

    return result;
}

function toLines(text: string) {
    return text ? text.split("\n") : [];
}
