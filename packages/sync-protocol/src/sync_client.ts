import { WireFormatError } from "./cbor.js";
import type { Change } from "./change.js";
import type { Content } from "./content.js";
import type { Contents, PendingChunk } from "./contents.js";
import { type DeviceEntry, type DeviceList, type DeviceRevocation, getEntryId } from "./device_list.js";
import type { Inviter } from "./inviter.js";
import type { StreamPart } from "./relay.js";
import type { IncomingChange, OutgoingChange, Replica } from "./replica.js";
import { InvalidSnapshotError, isSnapshotDue, type SignedSnapshot, type Snapshot, type SnapshotRecord, type SnapshotRow, type Snapshots } from "./snapshot.js";
import { decodeChange, decodeMessage, encodeChange, encodeMessage, type Message } from "./wire_format.js";

/** The side of the device of a connection, such as a WebSocket. It delivers messages in their order. */
export interface ClientSocket {
    send(data: Uint8Array): void;
    close(): void;
}

export interface ClientSocketHandlers {
    onMessage(data: Uint8Array): void;
    /** Called once at the end, also if the connection never opened. */
    onClose(reason: string): void;
}

export type SyncStatus =
    | { type: "connecting" }
    /** The device has applied everything that the relay had when it connected. */
    | { type: "upToDate" }
    /** The client connects again by itself. */
    | { type: "disconnected", reason: string }
    /** An error that a new connection wouldn't solve. The client doesn't connect again. */
    | { type: "failed", error: unknown }
    /** The user revoked the device on another one. Its notes stay, but it can't connect any more. */
    | { type: "revoked", revocation: DeviceRevocation }
    | { type: "stopped" };

export interface SyncClientOptions {
    connect(handlers: ClientSocketHandlers): ClientSocket;
    /** The copy of the device, which holds its own entry. */
    devices: DeviceList;
    /** Signs the challenge of the relay, by `signChallenge()`. */
    signIn(challenge: Uint8Array): Promise<Uint8Array>;
    /** Encrypts and signs a change. */
    seal(change: OutgoingChange): Promise<Change>;
    /** Verifies and decrypts a change of another device. */
    open(seq: number, change: Change): Promise<IncomingChange>;
    contents: Contents;
    /** An upload failed. The client tries it again by itself, and sends the changes that don't need it. */
    onUploadFailed(error: unknown): void;
    /** Without it, a new device reads the stream from its start. */
    snapshots?: Snapshots;
    /** Called for a snapshot that couldn't be made, or that the device can't use. It goes on without one. */
    onSnapshotFailed?(error: unknown): void;
    /** Calls a function later. Returns a function that cancels this. */
    schedule(callback: () => void, delay: number): () => void;
    /** A number from 0 up to, but not including, 1. */
    random(): number;
    onStatus(status: SyncStatus): void;
}

interface Connection {
    socket: ClientSocket;
    isUpToDate: boolean;
    /** The entries of the list of devices that the relay has, by their IDs, or `null` until it has sent them. */
    relayEntries: Set<string> | null;
    /** Whether the device has asked for the snapshots to find out whether it should make one. */
    isCheckingSnapshot: boolean;
    /** Whether the relay already lacked a block. */
    hasLostBlock: boolean;
}

interface Upload {
    chunk: PendingChunk;
    /** The changes that name the chunk. */
    changeIds: string[];
}

/** The number of changes in one push. */
export const CHANGES_PER_PUSH = 100;
/** The size of one push, as a change can hold many small contents. A larger change is sent by itself. */
export const BYTES_PER_PUSH = 1024 * 1024;
/** Most blobs are small, so the time of an upload is mostly the wait for the answer. */
export const UPLOADS_AT_ONCE = 6;
/** The blocks of a snapshot that are downloaded at once. The device holds as many in memory. */
export const BLOCKS_AT_ONCE = 4;
export const FIRST_DELAY = 1000;
export const LONGEST_DELAY = 60_000;

/** Keeps a device connected to its relay, and its replica synchronized. */
export class SyncClient {
    private connection: Connection | null = null;
    private cancelReconnect: (() => void) | null = null;
    private isRunning = false;
    private attempts = 0;
    /** The current uploads, or `null`. They don't hold up the messages. */
    private uploads: Promise<void> | null = null;
    /** The IDs of changes whose chunks aren't uploaded yet, so that they aren't checked again for each message. */
    private readonly held = new Set<string>();
    private uploadAttempts = 0;
    private cancelUploadRetry: (() => void) | null = null;
    private inviter: Inviter | null = null;
    /** The snapshot that the device is making, or `null`. It doesn't hold up the messages either. */
    private making: Promise<void> | null = null;
    /** The tasks run one after the other, as messages must be handled and sent in their order. */
    private queue: Promise<void> = Promise.resolve();

    constructor(private readonly replica: Replica, private readonly options: SyncClientOptions) {}

    start() {
        if (!this.isRunning) {
            this.isRunning = true;
            this.attempts = 0;
            this.connect();
        }
    }

    stop() {
        if (this.isRunning) {
            this.end({ type: "stopped" });
        }
    }

    /** Sends the changes that wait, and new entries of the list of devices. Without a connection, they are sent once there is one. */
    push() {
        const { connection } = this;
        if (connection) {
            this.enqueue(connection, async () => {
                this.sendEntries(connection);
                await this.sendOutgoing(connection);
            });
        }
    }

    /** Lets another device join, in place of an earlier invitation. It needs a connection until it ends. */
    invite(inviter: Inviter) {
        const { connection } = this;
        this.inviter?.cancel();
        if (!connection?.isUpToDate) {
            this.inviter = null;
            inviter.disconnect();
            return;
        }

        this.inviter = inviter;
        inviter.start({ send: (message) => this.send(connection, message), sendEntries: () => this.sendEntries(connection) });
    }

    /**
     * Makes a snapshot for new devices, if the current one is missing or old. The host calls this from time
     * to time on a desktop or a server, and not at the same time on all of them.
     */
    updateSnapshot() {
        const { connection } = this;
        if (connection?.isUpToDate && this.options.snapshots && !this.making) {
            connection.isCheckingSnapshot = true;
            this.send(connection, { type: "readSnapshots" });
        }
    }

    /** Resolves once everything that was received so far is handled. */
    async whenIdle() {
        let last: Promise<void> | undefined;
        while (last !== this.queue || this.uploads || this.making) {
            last = this.queue;
            await last;
            await this.uploads;
            await this.making;
        }
    }

    private connect() {
        this.cancelReconnect = null;
        this.options.onStatus({ type: "connecting" });
        // The handlers only use `connection` once it exists, as the host calls them later.
        const connection: Connection = {
            isUpToDate: false,
            relayEntries: null,
            isCheckingSnapshot: false,
            hasLostBlock: false,
            socket: this.options.connect({
                onMessage: (data) => this.enqueue(connection, () => this.receive(connection, decodeMessage(data))),
                onClose: (reason) => this.reconnectLater(connection, reason)
            })
        };
        this.connection = connection;
    }

    private reconnectLater(connection: Connection, reason: string) {
        if (this.connection !== connection) {
            return;
        }

        this.connection = null;
        this.endInvitation();
        this.cancelReconnect = this.options.schedule(() => this.connect(), this.getDelay(this.attempts++));
        this.options.onStatus({ type: "disconnected", reason });
    }

    /** The random part keeps the devices from returning all at once after the relay was restarted. */
    private getDelay(attempts: number) {
        return Math.min(LONGEST_DELAY, FIRST_DELAY * 2 ** attempts) * (0.5 + this.options.random() / 2);
    }

    private enqueue(connection: Connection, task: () => Promise<void>) {
        this.queue = this.queue.then(async () => {
            // What an old connection left behind is sent again over the new one.
            if (this.connection !== connection) {
                return;
            }

            try {
                await task();
            } catch (error) {
                if (this.isRunning) {
                    this.end({ type: "failed", error });
                }
            }
        });
    }

    private end(status: SyncStatus) {
        const { connection } = this;
        this.isRunning = false;
        this.connection = null;
        this.cancelReconnect?.();
        this.cancelReconnect = null;
        this.stopWaitingForUpload();
        this.endInvitation();
        connection?.socket.close();
        this.options.onStatus(status);
    }

    private endInvitation() {
        this.inviter?.disconnect();
        this.inviter = null;
    }

    private async receive(connection: Connection, message: Message) {
        if (message.type === "challenge") {
            await this.signIn(connection, message.challenge);
        } else if (message.type === "devices") {
            await this.receiveEntries(connection, message.entries);
        } else if (message.type === "stream") {
            await this.receiveStream(connection, message.part);
        } else if (message.type === "answer") {
            this.replica.receiveAnswer(message.clientChangeId, message.counter, message.answer);
        } else if (message.type === "snapshots") {
            await this.receiveSnapshots(connection, message.snapshots);
        } else if (message.type === "pairing" || message.type === "pairingEnded") {
            await this.inviter?.receive(message);
        } else {
            throw new WireFormatError(`A relay can't send a message of the type ${message.type}`);
        }

        // An answer or the stream can have resolved a conflict, which leaves a new change to send.
        await this.sendOutgoing(connection);
    }

    private async signIn(connection: Connection, challenge: Uint8Array) {
        const deviceId = this.replica.getDeviceId();
        const signature = await this.options.signIn(challenge);
        const entries = this.options.devices.getEntries().filter(({ record }) => record.type === "added" && record.deviceId === deviceId);
        this.send(connection, { type: "signIn", deviceId, signature, entries });
        // The relay handles this only if it accepts the signature.
        if (this.options.snapshots && this.replica.canLoadSnapshot()) {
            this.send(connection, { type: "readSnapshots" });
        } else {
            this.requestStream(connection);
        }
    }

    private async receiveSnapshots(connection: Connection, signed: SignedSnapshot[]) {
        const { snapshots } = this.options;
        if (!snapshots) {
            return;
        }

        const snapshot = snapshots.find(signed);
        if (!connection.isUpToDate) {
            await this.startFromSnapshot(connection, snapshots, snapshot);
        } else if (connection.isCheckingSnapshot) {
            connection.isCheckingSnapshot = false;
            if (isSnapshotDue(snapshot, this.replica.getCursor())) {
                this.making = this.makeSnapshot(snapshots);
            }
        }
    }

    /** Loads the snapshot, if there is one, and then reads the stream from the cursor. */
    private async startFromSnapshot(connection: Connection, snapshots: Snapshots, snapshot: Snapshot | undefined) {
        try {
            if (snapshot && this.replica.canLoadSnapshot() && !await this.loadSnapshot(connection, snapshots, snapshot)) {
                return;
            }
        } catch (error) {
            if (!(error instanceof InvalidSnapshotError)) {
                throw error;
            }
            this.options.onSnapshotFailed?.(error);
        }

        this.requestStream(connection);
    }

    /** Returns `false` if the device has to connect again, or if the relay is asked for a newer snapshot. */
    private async loadSnapshot(connection: Connection, snapshots: Snapshots, { signedPart, signature, record }: Snapshot) {
        const { stateHash, blocks } = await snapshots.open({ signedPart, signature, record });
        const first = this.replica.startSnapshot(signedPart);
        const waiting = blocks.slice(first);
        const downloads: ReturnType<typeof this.downloadBlock>[] = [];
        const startNext = () => {
            const block = waiting.shift();
            if (block) {
                downloads.push(this.downloadBlock(snapshots, record, block));
            }
        };
        for (let count = 0; count < BLOCKS_AT_ONCE; count++) {
            startNext();
        }
        for (let download = downloads.shift(); download; download = downloads.shift()) {
            const { rows, error } = await download;
            if (this.connection !== connection) {
                return false;
            }
            if (error instanceof InvalidSnapshotError) {
                throw error;
            }
            if (error) {
                // The next connection continues with this block.
                this.reconnectLater(connection, String(error));
                connection.socket.close();
                return false;
            }
            if (!rows) {
                if (connection.hasLostBlock) {
                    throw new InvalidSnapshotError("The relay doesn't have all blocks of its snapshot");
                }
                connection.hasLostBlock = true;
                this.send(connection, { type: "readSnapshots" });
                return false;
            }

            this.options.contents.remember(rows.map(({ write: { details, value } }) => [ details.name, value ]));
            this.replica.addSnapshotBlock(rows.map(({ registerKey, write }) => [ registerKey, write ]));
            startNext();
        }

        this.replica.finishSnapshot(record.position, stateHash);
        return true;
    }

    /** Never fails, as an error counts only once the blocks before this one are stored. */
    private async downloadBlock(snapshots: Snapshots, record: SnapshotRecord, block: Content): Promise<{ rows: SnapshotRow[] | null, error?: unknown }> {
        try {
            return { rows: await snapshots.download(record, block) };
        } catch (error) {
            return { rows: null, error };
        }
    }

    private async makeSnapshot(snapshots: Snapshots) {
        try {
            const snapshot = await snapshots.make(this.replica.readState(), () => !this.isRunning);
            const { connection } = this;
            if (snapshot && connection?.isUpToDate) {
                this.send(connection, { type: "publishSnapshot", snapshot });
            }
        } catch (error) {
            this.options.onSnapshotFailed?.(error);
        }

        this.making = null;
    }

    private async receiveEntries(connection: Connection, entries: DeviceEntry[]) {
        const { devices } = this.options;
        await devices.add(entries);
        connection.relayEntries = new Set([ ...connection.relayEntries ?? [], ...entries.map(getEntryId) ]);

        // The relay closes the connection of a revoked device, which must not connect again.
        const revocation = devices.getRevocation(this.replica.getDeviceId());
        if (revocation && this.isRunning) {
            this.end({ type: "revoked", revocation });
            return;
        }

        this.sendEntries(connection);
    }

    /** Sends the entries that the relay lacks: new ones, and those that it lost when it was restored. */
    private sendEntries(connection: Connection) {
        const { relayEntries } = connection;
        if (!relayEntries) {
            return;
        }

        const entries = this.options.devices.getEntries().filter((entry) => !relayEntries.has(getEntryId(entry)));
        if (entries.length > 0) {
            this.send(connection, { type: "devices", entries });
            connection.relayEntries = new Set([ ...relayEntries, ...entries.map(getEntryId) ]);
        }
    }

    private async receiveStream(connection: Connection, part: StreamPart) {
        const entries: StreamPart<IncomingChange>["entries"] = [];
        for (const entry of part.entries) {
            entries.push("change" in entry ? await this.options.open(entry.seq, entry.change) : entry);
        }

        for (const entry of entries) {
            if ("values" in entry) {
                const { values } = entry;
                this.options.contents.remember([ ...entry.details ].map(([ key, { name } ]) => [ name, values.get(key) ]));
            }
        }

        if (!this.replica.receiveStream({ ...part, entries })) {
            this.requestStream(connection);
            return;
        }

        if (!connection.isUpToDate && part.to === part.end && this.connection === connection) {
            connection.isUpToDate = true;
            this.attempts = 0;
            this.stopWaitingForUpload();
            this.options.onStatus({ type: "upToDate" });
            // The stream has confirmed what the relay accepted. The answers to the rest were lost.
            await this.sendOutgoing(connection, true);
        }
    }

    private requestStream(connection: Connection) {
        this.send(connection, { type: "read", cursor: this.replica.getCursor() });
    }

    private async sendOutgoing(connection: Connection, again = false) {
        if (!connection.isUpToDate) {
            return;
        }

        for (const { clientChangeId, values } of this.replica.getWaiting(this.held)) {
            if (!this.options.contents.areUploaded(values)) {
                this.held.add(clientChangeId);
            }
        }

        const outgoing = this.replica.takeOutgoing(again, this.held);
        let changes: Change[] = [];
        let sealed = new Map<string, Uint8Array>();
        let size = 0;
        const send = () => {
            this.replica.keepSealed(sealed);
            this.send(connection, { type: "push", changes });
            [ changes, sealed, size ] = [ [], new Map(), 0 ];
        };
        for (const outgoingChange of outgoing) {
            const change = outgoingChange.sealed ? decodeChange(outgoingChange.sealed) : await this.options.seal(outgoingChange);
            const bytes = outgoingChange.sealed ?? encodeChange(change);
            if (changes.length === CHANGES_PER_PUSH || (changes.length > 0 && size + bytes.length > BYTES_PER_PUSH)) {
                send();
            }
            changes.push(change);
            sealed.set(outgoingChange.metadata.clientChangeId, bytes);
            size += bytes.length;
        }
        if (changes.length > 0) {
            send();
        }

        this.startUploads();
    }

    /** Uploads the chunks of the changes that wait for them. */
    private startUploads() {
        if (this.uploads || this.cancelUploadRetry) {
            return;
        }

        const pending = this.findPendingChunks();
        if (pending.length > 0) {
            this.uploads = this.uploadAll(pending);
        }
    }

    private findPendingChunks(failed: ReadonlySet<string> = new Set()): Upload[] {
        const uploads = new Map<string, Upload>();
        for (const { clientChangeId, values } of this.connection?.isUpToDate ? this.replica.getWaiting() : []) {
            for (const chunk of this.options.contents.findPending([ values ])) {
                const upload = uploads.get(chunk.chunkId) ?? { chunk, changeIds: [] };
                upload.changeIds.push(clientChangeId);
                uploads.set(chunk.chunkId, upload);
            }
        }

        return [ ...uploads.values() ].filter(({ chunk }) => !failed.has(chunk.chunkId));
    }

    private async uploadAll(pending: Upload[]) {
        const failed = new Set<string>();
        try {
            // An edit can add chunks at any time, and a new connection continues the uploads of the last one.
            for (let uploads = pending; uploads.length > 0; uploads = this.findPendingChunks(failed)) {
                const next = uploads.values();
                await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, async () => {
                    for (const upload of next) {
                        if (this.connection?.isUpToDate) {
                            await this.upload(upload, failed);
                        }
                    }
                }));
            }
        } catch (error) {
            this.end({ type: "failed", error });
        }

        this.uploads = null;
        // A change can name a chunk that was already on its way, so all are checked again at the end.
        if (this.held.size > 0) {
            this.held.clear();
            this.push();
        }
        if (failed.size === 0) {
            this.uploadAttempts = 0;
        } else if (this.connection?.isUpToDate) {
            this.cancelUploadRetry = this.options.schedule(() => {
                this.cancelUploadRetry = null;
                this.startUploads();
            }, this.getDelay(this.uploadAttempts++));
        }
    }

    private async upload({ chunk, changeIds }: Upload, failed: Set<string>) {
        try {
            await this.options.contents.upload(chunk);
        } catch (error) {
            failed.add(chunk.chunkId);
            this.options.onUploadFailed(error);
            return;
        }

        for (const changeId of changeIds) {
            this.held.delete(changeId);
        }
        // The uploads that end while the queue is busy share one push.
        this.push();
    }

    private stopWaitingForUpload() {
        this.cancelUploadRetry?.();
        this.cancelUploadRetry = null;
        this.uploadAttempts = 0;
    }

    private send(connection: Connection, message: Message) {
        if (this.connection === connection) {
            connection.socket.send(encodeMessage(message));
        }
    }
}
