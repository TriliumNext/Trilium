import { WireFormatError } from "./cbor.js";
import type { Change, LogPosition, SequenceNumber } from "./change.js";
import { findMissingPart } from "./change_crypto.js";
import type { Crypto } from "./crypto.js";
import { type DeviceEntry, type DeviceList, InvalidEntryError, verifyChallenge } from "./device_list.js";
import { pushChange, readStream, type RelayStore } from "./relay.js";
import { CHALLENGE_BYTES, decodeMessage, encodeMessage, type Message, NewerFormatError } from "./wire_format.js";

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
    /** The host closes a connection that hasn't signed in after some seconds. */
    isSignedIn(): boolean;
}

export interface RelayHubOptions {
    crypto: Crypto;
    devices: DeviceList;
    /** Verifies a change with the key of its device. Returns what is wrong, or `null`. */
    findForgery(signingKey: Uint8Array, change: Change): Promise<string | null>;
}

interface HubConnection {
    socket: RelaySocket;
    isOpen: boolean;
    challenge: Uint8Array;
    /** Who signed in, or `null` before that. */
    device: { id: string, signingKey: Uint8Array } | null;
    /** The end of what was sent of the stream, or `null` until the device has named its cursor. */
    sentUpTo: SequenceNumber | null;
}

type SignedInConnection = HubConnection & { device: NonNullable<HubConnection["device"]> };

/** The number of changes in one part of the stream. */
export const CHANGES_PER_PART = 100;

/**
 * Connects the devices of one document with its relay. A device first proves who it is. The hub then
 * answers its messages, and sends each accepted change to all devices.
 */
export class RelayHub {
    /** The connections that have signed in, by the ID of the device. */
    private readonly connections = new Map<string, SignedInConnection>();

    constructor(private readonly store: RelayStore, private readonly options: RelayHubOptions) {}

    connect(socket: RelaySocket): RelayConnection {
        const challenge = this.options.crypto.getRandomBytes(CHALLENGE_BYTES);
        const connection: HubConnection = { socket, isOpen: true, challenge, device: null, sentUpTo: null };
        send(connection, { type: "challenge", challenge });
        let last = Promise.resolve();
        return {
            receive: (data) => {
                const current = last.then(async () => {
                    if (connection.isOpen) {
                        await this.receive(connection, data);
                    }
                });
                // An error is for the host that called, and doesn't stop the messages after it.
                last = current.catch(() => {});
                return current;
            },
            disconnect: () => this.forget(connection),
            isSignedIn: () => connection.device !== null
        };
    }

    private async receive(connection: HubConnection, data: Uint8Array) {
        try {
            const message = decodeMessage(data);
            if (isSignedIn(connection)) {
                await this.handle(connection, message);
            } else if (message.type === "signIn") {
                await this.signIn(connection, message);
            } else {
                this.close(connection, "The device must sign in first");
            }
        } catch (error) {
            if (error instanceof WireFormatError || error instanceof NewerFormatError || error instanceof InvalidEntryError) {
                this.close(connection, error.message);
                return;
            }
            throw error;
        }
    }

    private async handle(connection: SignedInConnection, message: Message) {
        if (message.type === "push") {
            await this.push(connection, message.changes);
        } else if (message.type === "read") {
            this.read(connection, message.cursor);
        } else if (message.type === "devices") {
            await this.addEntries(message.entries, connection);
        } else {
            this.close(connection, `A device can't send a message of the type ${message.type}`);
        }
    }

    private async signIn(connection: HubConnection, { deviceId, signature, entries }: Extract<Message, { type: "signIn" }>) {
        const { crypto, devices } = this.options;
        // A relay that was restored from a backup can lack the entry, which proves itself.
        await this.addEntries(entries);
        const signingKey = devices.getSigningKey(deviceId);
        const isValid = signingKey && await verifyChallenge(crypto, signingKey, deviceId, connection.challenge, signature);
        // The device can have left in the meantime.
        if (!connection.isOpen) {
            return;
        }
        if (!isValid) {
            // Both cases have the same answer, as a stranger needn't know which devices exist.
            this.close(connection, "The device isn't in the list, or its signature is wrong");
            return;
        }

        const revocation = devices.getRevocation(deviceId);
        if (revocation) {
            // The signature lets the device tell the revocation from a claim of the relay.
            send(connection, { type: "devices", entries: devices.getEntries().filter(({ record }) => record === revocation) });
            this.close(connection, REVOKED);
            return;
        }

        // The devices verify the changes of each other with the list, so it comes before the stream.
        send(connection, { type: "devices", entries: [ ...devices.getEntries() ] });

        // A device that lost its connection can be back before the relay notices the loss.
        const old = this.connections.get(deviceId);
        if (old) {
            this.close(old, "The device has a new connection");
        }
        this.connections.set(deviceId, Object.assign(connection, { device: { id: deviceId, signingKey } }));
    }

    /** Adds entries to the list and sends the new ones to all devices, except the one that they come from. */
    private async addEntries(entries: DeviceEntry[], from?: HubConnection) {
        const added = await this.options.devices.add(entries);
        if (added.length === 0) {
            return;
        }

        for (const connection of [ ...this.connections.values() ]) {
            if (connection !== from) {
                send(connection, { type: "devices", entries: added });
            }
            if (this.options.devices.getRevocation(connection.device.id)) {
                this.close(connection, REVOKED);
            }
        }
    }

    private async push(connection: SignedInConnection, changes: Change[]) {
        const { id, signingKey } = connection.device;
        if (changes.some(({ metadata }) => metadata.deviceId !== id)) {
            this.close(connection, "A device can push only its own changes");
            return;
        }

        for (const change of changes) {
            const forgery = await this.options.findForgery(signingKey, change) ?? findMissingPart(change);
            // The device can have left, opened a new connection or been revoked in the meantime.
            if (!connection.isOpen) {
                return;
            }
            if (forgery) {
                this.close(connection, forgery);
                return;
            }
        }

        for (const change of changes) {
            const answer = pushChange(this.store, change);
            send(connection, { type: "answer", clientChangeId: change.metadata.clientChangeId, answer });
        }
        for (const receiver of this.connections.values()) {
            this.sendStream(receiver);
        }
    }

    private read(connection: SignedInConnection, { log, seq }: LogPosition) {
        const current = this.store.getLog();
        if (log !== current.id || seq > current.end) {
            this.close(connection, "The cursor doesn't fit the log of the relay");
            return;
        }

        // The device waits for an answer, also if there is nothing new.
        this.sendPart(connection, seq);
        this.sendStream(connection);
    }

    /** Sends what was accepted since the last part. */
    private sendStream(connection: SignedInConnection) {
        while (connection.sentUpTo !== null && connection.sentUpTo < this.store.getLog().end) {
            this.sendPart(connection, connection.sentUpTo);
        }
    }

    private sendPart(connection: SignedInConnection, after: SequenceNumber) {
        const part = readStream(this.store, connection.device.id, after, CHANGES_PER_PART);
        send(connection, { type: "stream", part });
        connection.sentUpTo = part.to;
    }

    private close(connection: HubConnection, reason: string) {
        this.forget(connection);
        connection.socket.close(reason);
    }

    private forget(connection: HubConnection) {
        connection.isOpen = false;
        if (isSignedIn(connection) && this.connections.get(connection.device.id) === connection) {
            this.connections.delete(connection.device.id);
        }
    }
}

const REVOKED = "The device was revoked";

function isSignedIn(connection: HubConnection): connection is SignedInConnection {
    return connection.device !== null;
}

function send({ socket }: HubConnection, message: Message) {
    socket.send(encodeMessage(message));
}
