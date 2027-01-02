import { WireFormatError } from "./cbor.js";
import type { Change, LogPosition, SequenceNumber } from "./change.js";
import { findMissingPart } from "./change_crypto.js";
import { pushChange, readStream, type RelayStore } from "./relay.js";
import { decodeMessage, encodeMessage, type Message, NewerFormatError } from "./wire_format.js";

/** The side of the relay of a connection, such as a WebSocket. It delivers messages in their order. */
export interface RelaySocket {
    send(data: Uint8Array): void;
    /** @param reason is for the log of the device. */
    close(reason: string): void;
}

/** What the host of a relay calls for a connection. */
export interface RelayConnection {
    /**
     * Handles a message after those before it. Calls after the connection was closed have no effect.
     * Fails only for an error of the host, such as a full disk.
     */
    receive(data: Uint8Array): Promise<void>;
    /** The device closed the connection, or it was lost. */
    disconnect(): void;
}

interface HubConnection {
    socket: RelaySocket;
    /** The end of what was sent of the stream, or `null` until the device has named its cursor. */
    sentUpTo: SequenceNumber | null;
}

/** The number of changes in one part of the stream. */
export const CHANGES_PER_PART = 100;

/**
 * Connects the devices of one document with its relay. It answers their messages, and sends each
 * accepted change to all of them. The host authenticates a device before it calls `connect()`.
 */
export class RelayHub {
    private readonly connections = new Map<string, HubConnection>();

    /** @param findForgery verifies a change of a device. Returns what is wrong, or `null`. */
    constructor(private readonly store: RelayStore, private readonly findForgery: (deviceId: string, change: Change) => Promise<string | null>) {}

    connect(deviceId: string, socket: RelaySocket): RelayConnection {
        // A device that lost its connection can be back before the relay notices the loss.
        this.close(deviceId, "The device has a new connection");

        const connection: HubConnection = { socket, sentUpTo: null };
        this.connections.set(deviceId, connection);
        const isCurrent = () => this.connections.get(deviceId) === connection;
        let last = Promise.resolve();
        return {
            receive: (data) => {
                const current = last.then(async () => {
                    if (isCurrent()) {
                        await this.receive(deviceId, connection, data, isCurrent);
                    }
                });
                // An error is for the host that called, and doesn't stop the messages after it.
                last = current.catch(() => {});
                return current;
            },
            disconnect: () => {
                if (isCurrent()) {
                    this.connections.delete(deviceId);
                }
            }
        };
    }

    private async receive(deviceId: string, connection: HubConnection, data: Uint8Array, isCurrent: () => boolean) {
        let message: Message;
        try {
            message = decodeMessage(data);
        } catch (error) {
            if (error instanceof WireFormatError || error instanceof NewerFormatError) {
                this.close(deviceId, error.message);
                return;
            }
            throw error;
        }

        if (message.type === "push") {
            await this.push(deviceId, connection, message.changes, isCurrent);
        } else if (message.type === "read") {
            this.read(deviceId, connection, message.cursor);
        } else {
            this.close(deviceId, `A device can't send a message of the type ${message.type}`);
        }
    }

    private async push(deviceId: string, connection: HubConnection, changes: Change[], isCurrent: () => boolean) {
        if (changes.some(({ metadata }) => metadata.deviceId !== deviceId)) {
            this.close(deviceId, "A device can push only its own changes");
            return;
        }

        for (const change of changes) {
            const forgery = await this.findForgery(deviceId, change) ?? findMissingPart(change);
            // The device can have left, or opened a new connection, in the meantime.
            if (!isCurrent()) {
                return;
            }
            if (forgery) {
                this.close(deviceId, forgery);
                return;
            }
        }

        for (const change of changes) {
            const answer = pushChange(this.store, change);
            connection.socket.send(encodeMessage({ type: "answer", clientChangeId: change.metadata.clientChangeId, answer }));
        }
        for (const [ receiverId, receiver ] of this.connections) {
            this.sendStream(receiverId, receiver);
        }
    }

    private read(deviceId: string, connection: HubConnection, { log, seq }: LogPosition) {
        const current = this.store.getLog();
        if (log !== current.id || seq > current.end) {
            this.close(deviceId, "The cursor doesn't fit the log of the relay");
            return;
        }

        connection.sentUpTo = seq;
        // The device waits for an answer, also if there is nothing new.
        this.sendPart(deviceId, connection, seq);
        this.sendStream(deviceId, connection);
    }

    /** Sends what was accepted since the last part. */
    private sendStream(deviceId: string, connection: HubConnection) {
        while (connection.sentUpTo !== null && connection.sentUpTo < this.store.getLog().end) {
            this.sendPart(deviceId, connection, connection.sentUpTo);
        }
    }

    private sendPart(deviceId: string, connection: HubConnection, after: SequenceNumber) {
        const part = readStream(this.store, deviceId, after, CHANGES_PER_PART);
        connection.socket.send(encodeMessage({ type: "stream", part }));
        connection.sentUpTo = part.to;
    }

    private close(deviceId: string, reason: string) {
        const connection = this.connections.get(deviceId);
        this.connections.delete(deviceId);
        connection?.socket.close(reason);
    }
}
