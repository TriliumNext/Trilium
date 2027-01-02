import { isSameBytes } from "./bytes.js";
import { WireFormatError } from "./cbor.js";
import type { KeyPair, PrivateKey } from "./crypto.js";
import { type DeviceList, signDeviceRecord } from "./device_list.js";
import { type Algorithms, type DocumentKeys, type Invitation, type JoinRequest, PairingChannel } from "./pairing.js";
import { type Message, NewerFormatError } from "./wire_format.js";

export type InviterStatus =
    /** The invitation can be shown. */
    | { type: "waiting" }
    /** A device wants to join. The user types the code that it shows, and the password. */
    | { type: "asked", name: string, platform: string }
    | { type: "paired", deviceId: string }
    /** The invitation has ended, and a new one is needed. */
    | { type: "failed", reason: InviterFailure };

/**
 * - `expired`: nobody finished the pairing in time.
 * - `cancelled`: the user stopped it on this device.
 * - `wrongCode`: the user typed another code, so another device might have used the invitation.
 * - `left`: the new device stopped.
 * - `connection`: this device has no connection to its relay.
 * - `invalid`: somebody changed a message, or the other device has a newer version.
 * - `unconfirmed`: the device is in the list, but didn't say whether it got its keys.
 */
export type InviterFailure = "expired" | "cancelled" | "wrongCode" | "left" | "connection" | "invalid" | "unconfirmed";

export interface InviterOptions extends Algorithms {
    invitation: Invitation;
    deviceId: string;
    signingKeys: KeyPair;
    devices: DeviceList;
    /** Returns what the new device gets. */
    getKeys(): DocumentKeys;
    now(): number;
    /** Calls a function later. Returns a function that cancels this. */
    schedule(callback: () => void, delay: number): () => void;
    onStatus(status: InviterStatus): void;
}

/** The connection of a device that has signed in. */
export interface InviterConnection {
    send(message: Message): void;
    /** Sends new entries of the list of devices. */
    sendEntries(): void;
}

/** The time in which a pairing must be finished. */
export const INVITATION_LIFETIME = 5 * 60_000;

/** The side of a pairing that is already a device of the document. `SyncClient.invite()` starts it. */
export class Inviter {
    private readonly channel: PairingChannel;
    private connection: InviterConnection | null = null;
    private cancelExpiry: (() => void) | null = null;
    private state: "new" | "waiting" | "checking" | "asked" | "approving" | "sent" | "ended" = "new";
    private request: { details: JoinRequest, code: string } | null = null;

    constructor(private readonly options: InviterOptions) {
        this.channel = new PairingChannel(options, options.invitation, "inviter");
    }

    start(connection: InviterConnection) {
        this.connection = connection;
        this.state = "waiting";
        this.cancelExpiry = this.options.schedule(() => this.fail("expired"), INVITATION_LIFETIME);
        connection.send({ type: "invite", id: this.channel.id });
        this.options.onStatus({ type: "waiting" });
    }

    cancel() {
        this.fail("cancelled");
    }

    /** The connection was lost, or there is none. */
    disconnect() {
        this.connection = null;
        this.fail("connection");
    }

    /** Handles a message of the relay, which can also belong to an earlier invitation. */
    async receive(message: Extract<Message, { type: "pairing" | "pairingEnded" }>) {
        if (this.isEnded() || !isSameBytes(message.id, this.channel.id)) {
            return;
        }
        if (message.type === "pairingEnded") {
            this.fail("left");
            return;
        }

        try {
            await this.receivePart(message.data);
        } catch (error) {
            if (!(error instanceof WireFormatError || error instanceof NewerFormatError)) {
                throw error;
            }
            this.fail("invalid");
        }
    }

    /**
     * Adds the device and sends the keys to it, if the code is right. There is only one try, as
     * somebody else could have used the invitation.
     *
     * @param ownerKey was opened with the password of the user.
     */
    async approve(code: string, ownerKey: PrivateKey) {
        if (this.state !== "asked" || !this.request) {
            throw new Error("No device waits for an approval");
        }
        if (code.replace(/\s/g, "") !== this.request.code) {
            this.fail("wrongCode");
            return;
        }

        this.state = "approving";
        const { crypto, devices, deviceId, signingKeys, getKeys, now } = this.options;
        const { details } = this.request;
        const entry = await signDeviceRecord(crypto, ownerKey, {
            type: "added", deviceId: details.deviceId, author: deviceId, time: now(), signingKey: details.signingKey, encryptionKey: details.encryptionKey
        });
        const data = await this.channel.seal(await this.channel.sealKeys(signingKeys.privateKey, details, { ...getKeys(), entry }));
        if (this.isEnded()) {
            return;
        }

        // From here on, the device is in the list, also if the connection is lost.
        this.state = "sent";
        await devices.add([ entry ]);
        this.connection?.sendEntries();
        this.connection?.send({ type: "pairing", id: this.channel.id, data });
    }

    private async receivePart(data: Uint8Array) {
        const part = await this.channel.open(data);
        if (this.isEnded()) {
            return;
        }

        if (part?.type === "request" && this.state === "waiting") {
            this.state = "checking";
            await this.answerRequest(part.request);
        } else if (part?.type === "done" && this.state === "sent" && this.request) {
            const { deviceId } = this.request.details;
            this.end();
            this.options.onStatus({ type: "paired", deviceId });
        } else {
            this.fail("invalid");
        }
    }

    private async answerRequest(details: JoinRequest) {
        // The new device chooses its ID, and must not take that of another one.
        const { devices } = this.options;
        if (devices.getSigningKey(details.deviceId) || devices.getRevocation(details.deviceId)) {
            this.fail("invalid");
            return;
        }

        const part = await this.channel.createRandom(this.options.signingKeys.privateKey, details);
        const data = await this.channel.seal(part);
        if (this.isEnded()) {
            return;
        }

        this.request = { details, code: this.channel.computeCode(details, part.random) };
        this.state = "asked";
        this.connection?.send({ type: "pairing", id: this.channel.id, data });
        this.options.onStatus({ type: "asked", name: details.name, platform: details.platform });
    }

    private fail(reason: InviterFailure) {
        if (!this.isEnded()) {
            const isAdded = this.state === "sent";
            this.end();
            this.options.onStatus({ type: "failed", reason: isAdded ? "unconfirmed" : reason });
        }
    }

    private end() {
        this.state = "ended";
        this.cancelExpiry?.();
        // The relay then closes the connection of the new device.
        this.connection?.send({ type: "pairingEnded", id: this.channel.id });
    }

    private isEnded() {
        return this.state === "ended";
    }
}
