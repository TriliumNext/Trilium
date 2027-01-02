import { type Conflict, MemoryReplicaStore, type RegisterKey, Replica, SyncClient, type SyncStatus } from "../src/index.js";
import { createTestKey, openChange, seal } from "../src/test_encryption.js";
import { connectWebSocket } from "./web_socket.js";

const title = createTestKey("title");
const content = createTestKey("content");

export interface DemoDeviceOptions {
    port: number;
    deviceId: string;
    onStatus(status: SyncStatus): void;
    /** Tells the user about a title that was replaced. */
    onConflict(text: string): void;
}

/** A device with one note in memory. Its changes are neither encrypted nor signed. */
export async function createDemoDevice({ port, deviceId, onStatus, onConflict }: DemoDeviceOptions) {
    const log = await (await fetch(`http://127.0.0.1:${port}`)).text();
    let lastId = 0;
    const replica = new Replica(new MemoryReplicaStore(log), {
        deviceId,
        createId: () => `${deviceId}-${++lastId}`,
        resolve: (conflict) => resolve(conflict, onConflict)
    });
    const client = new SyncClient(replica, {
        connect: (handlers) => connectWebSocket(`ws://127.0.0.1:${port}/?device=${encodeURIComponent(deviceId)}`, handlers),
        seal: async (change) => seal(change),
        open: async (seq, change) => openChange(seq, change),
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
        getTitle: () => replica.getValue(title) ?? "",
        getContent: () => replica.getValue(content) ?? "",
        setTitle: (value: string) => write(title, value),
        addLine: (line: string) => write(content, [ ...toLines(replica.getValue(content)), line ].join("\n"))
    };
}

/** The accepted title stays, and the content keeps the lines of both sides. */
function resolve({ writes }: Conflict, onConflict: DemoDeviceOptions["onConflict"]) {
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
