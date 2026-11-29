/**
 * @module
 *
 * The contracts of channels: a built-in type of channel, what an attempt hands it, how it fails,
 * and the storage of the delivery record, each of which a host implements.
 */
import type {
    NotificationChannelConfig,
    NotificationChannelDelivery,
    NotificationChannelPayload,
    NotificationDeliveryErrorCode
} from "@triliumnext/commons";

/** A built-in kind of channel that the user creates instances of, such as `webhook`. */
export interface NotificationChannelType {
    readonly type: string;
    readonly title: string;
    readonly icon: string;
    /**
     * Whether an attempt counts from `delivery.startHandoff()` instead of from its start. Such a
     * type calls it once the notification can reach the receiver, before anything is sent.
     */
    readonly reportsHandoff?: boolean;
    /** False where the runtime cannot run it under its policy. */
    isAvailable(): boolean;
    /**
     * Checks the part of a channel's configuration that is not secret, as a create or an edit
     * passes it, and returns it as it is stored.
     *
     * @throws NotificationError `invalid-input` or `invalid-template`.
     */
    checkConfig(config: unknown): NotificationChannelConfig;
    /**
     * What this instance holds of the channel's address: `null` when none is entered here, and
     * `"unknown"` while it cannot be read, as while the keyring is locked. Deliveries wait while
     * the address is unknown.
     */
    getAddressState(channelId: string): ChannelAddressState | null | "unknown";
    /**
     * Starts an attempt. Everything that it reads, the address and the secrets among them, is
     * read before it returns, so a change made after the call cannot reach the request.
     *
     * @throws ChannelSendError with the code of the failure; anything else counts as `network`.
     */
    send(request: ChannelSendRequest): Promise<void>;
    /** Removes what this instance keeps of a channel whose `channel` record is deleted. */
    forget?(channelId: string): void;
    /** A failure that is known without an attempt, such as a channel that cannot sign in. */
    getProblem?(channelId: string): NotificationDeliveryErrorCode | null;
}

/** What a host holds of a built-in channel's address. */
export interface ChannelAddressState {
    /** A new random ID at every change of the address. */
    configurationId: string;
    /** The SHA-256 of the template that the credentials were entered for, in hex. */
    templateHash: string;
    /** When the address was last changed. */
    changedAt: string;
}

/** One attempt of a built-in channel. */
export interface ChannelSendRequest {
    channelId: string;
    /** The template that the attempt compared with its hash, read once for the attempt. */
    template: string | undefined;
    payload: NotificationChannelPayload;
    delivery: ChannelDelivery;
}

/** An attempt as a built-in type receives it. */
export interface ChannelDelivery extends NotificationChannelDelivery {
    /** The generation of the channel that the attempt started in (`getChannelGeneration()`). */
    generation: number;
    /** Whether the attempt is a test send, which has no delivery in the ledger. */
    isTest?: boolean;
    /**
     * For a type that reports its handoff: checks again that the notification may go out and
     * counts the attempt, in one synchronous step. Does nothing for another type. Call it from
     * the asynchronous part of `send()`.
     *
     * @throws ChannelHandoffRefusal when the notification may not go out: send nothing, and
     *         reject with it.
     */
    startHandoff(): void;
}

/** A failed attempt, by its code. It carries no message of the receiver or of the address. */
export class ChannelSendError extends Error {

    constructor(
        readonly code: NotificationDeliveryErrorCode,
        readonly details: {
            /** The status of an `http` failure. */
            httpStatus?: number;
            /** The SMTP status of a failure, with the enhanced status if sent: `535 5.7.8`. */
            smtpStatus?: string;
            /** How long the receiver asked the channel to wait, at most an hour. */
            retryAfterMs?: number;
            /** A failure that no retry can mend: the delivery ends as failed at once. */
            isPermanent?: boolean;
            /**
             * The attempt ended before its handoff: it writes nothing to its delivery, and the
             * channel is held for `retryAfterMs`, a minute at least.
             */
            isDeferred?: boolean;
        } = {}
    ) {
        super(code);
        this.name = "ChannelSendError";
    }

}

/** A handoff that the forwarder refused. The forwarder already decided what the delivery does. */
export class ChannelHandoffRefusal extends Error {

    constructor() {
        super("handoff-refused");
        this.name = "ChannelHandoffRefusal";
    }

}

/**
 * The storage of the delivery record, outside the database: a file of the data directory on the
 * server, two slots of the origin's private file system in standalone.
 */
export interface DeliveryRecordPort {
    /** The name that the settings page shows, for the user to find the record. */
    readonly name: string;
    /**
     * Reads the record.
     *
     * @returns its text, or `null` when no record exists.
     * @throws when a record exists and cannot be read.
     */
    read(): Promise<string | null>;
    /**
     * Writes the record so that a crash leaves the old or the new text, never a mix: a temporary
     * file flushed and renamed over it, or the slot that does not hold the newest text.
     */
    write(text: string): Promise<void>;
}
