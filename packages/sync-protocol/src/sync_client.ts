import { WireFormatError } from "./cbor.js";
import type { Change } from "./change.js";
import { type DeviceEntry, type DeviceList, type DeviceRevocation, getEntryId } from "./device_list.js";
import type { Inviter } from "./inviter.js";
import type { StreamPart } from "./relay.js";
import type { IncomingChange, OutgoingChange, Replica } from "./replica.js";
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
}

/** The number of changes in one push. */
export const CHANGES_PER_PUSH = 100;
export const FIRST_DELAY = 1000;
export const LONGEST_DELAY = 60_000;

/** Keeps a device connected to its relay, and its replica synchronized. */
export class SyncClient {
    private connection: Connection | null = null;
    private cancelReconnect: (() => void) | null = null;
    private isRunning = false;
    private attempts = 0;
    private inviter: Inviter | null = null;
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

    /** Resolves once everything that was received so far is handled. */
    async whenIdle() {
        let last: Promise<void> | undefined;
        while (last !== this.queue) {
            last = this.queue;
            await last;
        }
    }

    private connect() {
        this.cancelReconnect = null;
        this.options.onStatus({ type: "connecting" });
        // The handlers only use `connection` once it exists, as the host calls them later.
        const connection: Connection = {
            isUpToDate: false,
            relayEntries: null,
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
        // The random part keeps the devices from returning all at once after the relay was restarted.
        const delay = Math.min(LONGEST_DELAY, FIRST_DELAY * 2 ** this.attempts) * (0.5 + this.options.random() / 2);
        this.attempts++;
        this.cancelReconnect = this.options.schedule(() => this.connect(), delay);
        this.options.onStatus({ type: "disconnected", reason });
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
            this.replica.receiveAnswer(message.clientChangeId, message.answer);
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
        this.requestStream(connection);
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

        if (!this.replica.receiveStream({ ...part, entries })) {
            this.requestStream(connection);
            return;
        }

        if (!connection.isUpToDate && part.to === part.end && this.connection === connection) {
            connection.isUpToDate = true;
            this.attempts = 0;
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

        const outgoing = this.replica.takeOutgoing(again);
        for (let start = 0; start < outgoing.length; start += CHANGES_PER_PUSH) {
            const changes: Change[] = [];
            const sealed = new Map<string, Uint8Array>();
            for (const change of outgoing.slice(start, start + CHANGES_PER_PUSH)) {
                if (change.sealed) {
                    changes.push(decodeChange(change.sealed));
                } else {
                    const result = await this.options.seal(change);
                    sealed.set(change.metadata.clientChangeId, encodeChange(result));
                    changes.push(result);
                }
            }
            this.replica.keepSealed(sealed);
            this.send(connection, { type: "push", changes });
        }
    }

    private send(connection: Connection, message: Message) {
        if (this.connection === connection) {
            connection.socket.send(encodeMessage(message));
        }
    }
}
