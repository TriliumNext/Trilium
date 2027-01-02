import { isSameBytes } from "./bytes.js";
import { WireFormatError } from "./cbor.js";
import type { KeyPair } from "./crypto.js";
import { type DeviceEntry, DeviceList, InvalidEntryError, MemoryDeviceStore } from "./device_list.js";
import { type Algorithms, type DocumentKeys, type Invitation, type JoinRequest, PairingChannel, type PairingPart } from "./pairing.js";
import type { ClientSocket, ClientSocketHandlers } from "./sync_client.js";
import { decodeMessage, encodeMessage, type Message } from "./wire_format.js";

export type JoinerStatus =
    | { type: "connecting" }
    /** The user types the code on the device that showed the invitation. */
    | { type: "code", code: string }
    /** The device has its keys, and can connect with a `SyncClient`. */
    | { type: "joined" }
    | { type: "failed", reason: JoinerFailure, error?: unknown };

/**
 * - `ended`: the other device stopped, or another device has already used the invitation.
 * - `connection`: the relay can't be reached, or the connection was lost.
 * - `cancelled`: the user stopped it on this device.
 * - `invalid`: somebody changed a message.
 * - `error`: an error of the host, or the other device has a newer version.
 */
export type JoinerFailure = "ended" | "connection" | "cancelled" | "invalid" | "error";

/** What the device stores before it tells the other one that it has joined. */
export interface JoinResult extends DocumentKeys {
    /** The entry of this device, which it shows to the relay when it signs in. */
    entry: DeviceEntry;
}

export interface JoinerOptions extends Algorithms {
    invitation: Invitation;
    /** Chosen at random by the new device. */
    deviceId: string;
    signingKeys: KeyPair;
    encryptionKeys: KeyPair;
    name: string;
    platform: string;
    connect(handlers: ClientSocketHandlers): ClientSocket;
    save(result: JoinResult): Promise<void>;
    onStatus(status: JoinerStatus): void;
}

/** The side of a pairing that isn't a device of the document yet. */
export class Joiner {
    private readonly channel: PairingChannel;
    private readonly request: JoinRequest;
    private socket: ClientSocket | null = null;
    private state: "connecting" | "asking" | "code" | "saving" | "ended" = "connecting";
    /** The messages are handled one after the other. */
    private queue: Promise<void> = Promise.resolve();

    constructor(private readonly options: JoinerOptions) {
        const { invitation, deviceId, signingKeys, encryptionKeys, name, platform } = options;
        this.channel = new PairingChannel(options, invitation, "joiner");
        this.request = { deviceId, signingKey: signingKeys.publicKey, encryptionKey: encryptionKeys.publicKey, name, platform };
    }

    start() {
        this.options.onStatus({ type: "connecting" });
        this.socket = this.options.connect({
            onMessage: (data) => {
                this.queue = this.queue.then(() => this.receive(data));
            },
            onClose: () => this.stop("connection")
        });
    }

    /** Has no effect once the device stores its keys, as it is then in the list. */
    cancel() {
        this.stop("cancelled");
    }

    private stop(reason: JoinerFailure) {
        if (this.state !== "saving") {
            this.fail(reason);
        }
    }

    private async receive(data: Uint8Array) {
        if (this.isEnded()) {
            return;
        }

        try {
            await this.handle(decodeMessage(data));
        } catch (error) {
            this.fail(error instanceof WireFormatError || error instanceof InvalidEntryError ? "invalid" : "error", error);
        }
    }

    private async handle(message: Message) {
        if (message.type === "challenge" && this.state === "connecting") {
            // The device can't answer the challenge yet. The invitation takes its place.
            this.state = "asking";
            const data = await this.channel.seal({ type: "request", request: this.request });
            this.send({ type: "join", id: this.channel.id, data });
        } else if (message.type === "pairing") {
            await this.handlePart(await this.channel.open(message.data));
        } else {
            this.fail(message.type === "pairingEnded" ? "ended" : "invalid");
        }
    }

    private async handlePart(part: PairingPart | null) {
        if (part?.type === "random" && this.state === "asking" && await this.channel.verifyRandom(part, this.request)) {
            if (!this.isEnded()) {
                this.state = "code";
                this.options.onStatus({ type: "code", code: this.channel.computeCode(this.request, part.random) });
            }
            return;
        }

        const result = part?.type === "keys" && this.state === "code"
            ? await this.channel.openKeys(part, this.request, this.options.encryptionKeys)
            : null;
        if (!result || !await this.isOwnEntry(result)) {
            this.fail("invalid");
            return;
        }

        if (this.isEnded()) {
            return;
        }
        this.state = "saving";
        await this.options.save(result);
        const data = await this.channel.seal({ type: "done" });
        this.send({ type: "pairing", id: this.channel.id, data });
        // The relay closes the connection, after the other device has received this.
        this.state = "ended";
        this.options.onStatus({ type: "joined" });
    }

    /** Checks that the entry is valid for the owner key, and holds the keys of this device. */
    private async isOwnEntry({ ownerKey, entry }: JoinResult) {
        await new DeviceList(new MemoryDeviceStore(), this.options.crypto, ownerKey).add([ entry ]);
        const { record } = entry;
        return record.type === "added" && record.deviceId === this.request.deviceId
            && isSameBytes(record.signingKey, this.request.signingKey) && isSameBytes(record.encryptionKey, this.request.encryptionKey);
    }

    private send(message: Message) {
        if (!this.isEnded()) {
            this.socket?.send(encodeMessage(message));
        }
    }

    private fail(reason: JoinerFailure, error?: unknown) {
        if (!this.isEnded()) {
            this.state = "ended";
            this.socket?.close();
            this.options.onStatus({ type: "failed", reason, ...(error !== undefined && { error }) });
        }
    }

    private isEnded() {
        return this.state === "ended";
    }
}
