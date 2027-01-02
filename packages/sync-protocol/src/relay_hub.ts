import { isSameBytes, toHex } from "./bytes.js";
import { WireFormatError } from "./cbor.js";
import type { Change, LogPosition, SequenceNumber } from "./change.js";
import { findMissingPart } from "./change_crypto.js";
import type { Crypto } from "./crypto.js";
import { type DeviceEntry, type DeviceList, InvalidEntryError, verifyChallenge } from "./device_list.js";
import { publishSnapshot, pushChange, readStream, type RelayStore } from "./relay.js";
import { parseSnapshot, type SignedSnapshot, verifySnapshot } from "./snapshot.js";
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
    /** Whether the device has signed in, or has used an invitation. The host closes others after some seconds. */
    isIdentified(): boolean;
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
    pairing: Pairing | null;
}

/** An invitation, which ends with the connection of the device that made it. */
interface Pairing {
    id: Uint8Array;
    inviter: HubConnection;
    /** The device that used the invitation, or `null` while it is open. */
    joiner: HubConnection | null;
}

type SignedInConnection = HubConnection & { device: NonNullable<HubConnection["device"]> };

/** The number of changes in one part of the stream. */
export const CHANGES_PER_PART = 100;
/** The approximate size of one part, as a change can hold many small contents. */
export const BYTES_PER_PART = 1024 * 1024;

/**
 * Connects the devices of one document with its relay. A device first proves who it is. The hub then
 * answers its messages, and sends each accepted change to all devices.
 */
export class RelayHub {
    /** The connections that have signed in, by the ID of the device. */
    private readonly connections = new Map<string, SignedInConnection>();
    /** The invitations that nobody has used yet, by their ID. */
    private readonly invitations = new Map<string, Pairing>();

    constructor(private readonly store: RelayStore, private readonly options: RelayHubOptions) {}

    connect(socket: RelaySocket): RelayConnection {
        const challenge = this.options.crypto.getRandomBytes(CHALLENGE_BYTES);
        const connection: HubConnection = { socket, isOpen: true, challenge, device: null, sentUpTo: null, pairing: null };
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
            isIdentified: () => connection.device !== null || connection.pairing !== null
        };
    }

    private async receive(connection: HubConnection, data: Uint8Array) {
        try {
            const message = decodeMessage(data);
            if (isSignedIn(connection)) {
                await this.handle(connection, message);
            } else if (connection.pairing) {
                this.forward(connection, message);
            } else if (message.type === "join") {
                this.join(connection, message);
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
        } else if (message.type === "invite") {
            this.invite(connection, message.id);
        } else if (message.type === "pairing" || message.type === "pairingEnded") {
            this.forward(connection, message);
        } else if (message.type === "readSnapshots") {
            this.sendSnapshots(connection);
        } else if (message.type === "publishSnapshot") {
            await this.publish(connection, message.snapshot);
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

    private invite(connection: HubConnection, id: Uint8Array) {
        this.endPairing(connection);
        connection.pairing = { id, inviter: connection, joiner: null };
        this.invitations.set(toHex(id), connection.pairing);
    }

    private join(connection: HubConnection, { id, data }: Extract<Message, { type: "join" }>) {
        const pairing = this.invitations.get(toHex(id));
        if (!pairing) {
            // Another device can have used it. The user must learn of this, and not only of a lost connection.
            send(connection, { type: "pairingEnded", id });
            this.close(connection, "The invitation isn't valid any more");
            return;
        }

        this.invitations.delete(toHex(id));
        pairing.joiner = connection;
        connection.pairing = pairing;
        send(pairing.inviter, { type: "pairing", id, data });
    }

    /** Passes a message to the other device of a pairing. One that arrives after its end has no effect. */
    private forward(connection: HubConnection, message: Message) {
        const { pairing } = connection;
        if (message.type === "pairing") {
            const receiver = pairing?.inviter === connection ? pairing.joiner : pairing?.inviter;
            if (pairing && receiver && isSameBytes(pairing.id, message.id)) {
                send(receiver, message);
            }
        } else if (message.type === "pairingEnded") {
            if (pairing && isSameBytes(pairing.id, message.id)) {
                this.endPairing(connection);
            }
        } else {
            this.close(connection, `A device can't send a message of the type ${message.type} during a pairing`);
        }
    }

    /** Ends the pairing of a connection, and tells the other device. */
    private endPairing(connection: HubConnection) {
        const { pairing } = connection;
        if (!pairing) {
            return;
        }

        const { id, inviter, joiner } = pairing;
        this.invitations.delete(toHex(id));
        inviter.pairing = null;
        if (joiner) {
            joiner.pairing = null;
            send(joiner === connection ? inviter : joiner, { type: "pairingEnded", id });
            if (joiner !== connection) {
                this.close(joiner, "The pairing ended");
            }
        }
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

        // A device forgets a change that was accepted, so the relay must never lose it after the answer.
        const answers = this.store.durableTransaction(() => changes.map((change) => ({ change, answer: pushChange(this.store, change) })));
        for (const { change: { metadata: { clientChangeId, counter } }, answer } of answers) {
            send(connection, { type: "answer", clientChangeId, counter, answer });
        }
        for (const receiver of this.connections.values()) {
            this.sendStream(receiver);
        }
    }

    private async publish(connection: SignedInConnection, signed: SignedSnapshot) {
        const { id, signingKey } = connection.device;
        const snapshot = parseSnapshot(signed);
        // One with a newer format isn't kept, as the relay doesn't know its chunks.
        if (snapshot) {
            const isValid = snapshot.record.deviceId === id && await verifySnapshot(this.options.crypto, signingKey, snapshot);
            if (!connection.isOpen) {
                return;
            }
            if (!isValid) {
                this.close(connection, "A device can publish only its own snapshots");
                return;
            }
            publishSnapshot(this.store, snapshot, Date.now());
        }

        this.sendSnapshots(connection);
    }

    private sendSnapshots(connection: SignedInConnection) {
        send(connection, { type: "snapshots", snapshots: this.store.getSnapshots() });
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
        const part = readStream(this.store, connection.device.id, after, CHANGES_PER_PART, BYTES_PER_PART);
        send(connection, { type: "stream", part });
        connection.sentUpTo = part.to;
    }

    private close(connection: HubConnection, reason: string) {
        this.forget(connection);
        connection.socket.close(reason);
    }

    private forget(connection: HubConnection) {
        connection.isOpen = false;
        this.endPairing(connection);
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
