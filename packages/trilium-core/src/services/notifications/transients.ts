/**
 * @module
 *
 * The transient notifications of this backend: notifications of ongoing operations, which live in
 * memory and reach the clients of their user only. A change goes out in a
 * `transient-notifications` message, at most one in 300 ms.
 */
import {
    TRANSIENT_NOTIFICATION_EXPIRY_MS,
    TRANSIENT_NOTIFICATION_LIMIT,
    TRANSIENT_NOTIFICATION_LIMIT_FOR_OTHERS,
    TRANSIENT_NOTIFICATION_PRODUCER_LIMIT,
    type TransientNotification,
    type WebSocketMessage
} from "@triliumnext/commons";
import {
    checkTransientInput,
    type HeldTransientNotification,
    isPathSafeId,
    isReservedName,
    isToken,
    makeTextPrivate,
    splitTransientText,
    toTransientView
} from "@triliumnext/commons/src/lib/notification_rules.js";

import { randomString } from "../utils/index.js";
import { formatUtcDateTime, NotificationError } from "./model.js";
import {
    getActingRecipientId, getReader, isReadableBy, type RecipientId
} from "./recipients.js";
import type { NotificationTransport } from "./service.js";

/** At most one `transient-notifications` message goes out in this time. */
const BROADCAST_INTERVAL_MS = 300;
const TOKEN_LENGTH = 32;
const OWNER_TOKEN = new RegExp(`^[A-Za-z0-9]{${TOKEN_LENGTH}}$`);

/** Who holds a transient notification, as the service names it. */
export interface TransientProducer {
    /** The `producer` value of `TransientNotification`. */
    name: string;
    /** What the limit per producer counts by: a client by its session. */
    key: string;
    /** The user whose clients show it, `null` for the admins. */
    recipientId: RecipientId;
    isBuiltIn: boolean;
    /** Whether the notification ends a minute after its last change, as one of a client does. */
    expires: boolean;
}

export interface TransientDependencies {
    transport: NotificationTransport;
    /** Whether a note is protected, which makes a transient notification about it sensitive. */
    isNoteSensitive(noteId: string): boolean;
    /** Whether a protected session is open, while which the clients get the private text. */
    isProtectedSessionOpen(): boolean;
    /** The name of the ETAPI token of an `etapi:<etapiTokenId>` producer, or `null`. */
    getEtapiTokenName(producer: string): string | null;
    /** Called beside each `transient-notifications` message: a change, an end or an expiry. */
    onBroadcast?(): void;
}

interface TransientEntry extends Omit<HeldTransientNotification, "producer"> {
    token: string;
    producer: TransientProducer;
    expiresAtMs: number | null;
}

export default class TransientNotifications {

    /** The entries by their key, which names the recipient and the ID: see `getKey()`. */
    private readonly entries = new Map<string, TransientEntry>();
    private readonly changedKeys = new Set<string>();
    /** The entries that ended since the last message, by their key. */
    private readonly removed = new Map<string, { id: string; recipientId: RecipientId }>();
    private seq = 0;
    private lastBroadcastMs = -Infinity;
    private broadcastTimer: ReturnType<typeof setTimeout> | null = null;
    private expiryTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(private readonly dependencies: TransientDependencies) {}

    /**
     * Creates a transient notification, with the owner token that the caller chose or a new one,
     * or replaces one with its owner token. A replacement keeps the producer and the sensitivity
     * of the one that it replaces.
     *
     * @returns the owner token.
     * @throws NotificationError for input that fails a check, a missing or wrong token for an ID
     *         that exists, and a create beyond the limits.
     */
    put(id: unknown, input: unknown, producer: TransientProducer, token?: unknown): string {
        if (!isPathSafeId(id) || (token !== undefined && !isOwnerToken(token))) {
            throw new NotificationError("invalid-input");
        }
        if (!producer.isBuiltIn && isReservedName(id)) {
            throw new NotificationError("reserved-name");
        }
        const checked = checkTransientInput(input, producer.isBuiltIn);
        if (typeof checked === "string") {
            throw new NotificationError(checked);
        }

        const nowMs = Date.now();
        this.sweep(nowMs);
        const existing = this.findOwned(id, token)
            ?? this.entries.get(getKey(id, producer.recipientId));
        if (existing && existing.token !== token) {
            throw new NotificationError("not-owner");
        }
        if (!existing) {
            this.checkLimits(producer);
        }

        const owner = existing?.producer ?? producer;
        const isSensitive = !!existing?.isSensitive || checked.isNamedSensitive
            || (checked.noteId !== null && this.dependencies.isNoteSensitive(checked.noteId));
        const entry: TransientEntry = {
            id,
            token: existing?.token ?? token ?? randomString(TOKEN_LENGTH),
            producer: owner,
            createdAt: existing?.createdAt ?? formatUtcDateTime(nowMs),
            noteId: checked.noteId,
            ...splitTransientText(checked, isSensitive),
            isSensitive,
            expiresAtMs: owner.expires ? nowMs + TRANSIENT_NOTIFICATION_EXPIRY_MS : null
        };
        const key = getKeyOf(entry);
        this.entries.set(key, entry);
        this.markChanged(key);
        this.armExpiryTimer();
        return entry.token;
    }

    /**
     * Ends a transient notification. An ID that does not exist, or no longer does, ends nothing.
     *
     * @throws NotificationError for a missing or wrong token.
     */
    dismiss(id: unknown, token: unknown) {
        if (!isToken(id) || typeof token !== "string") {
            throw new NotificationError("invalid-input");
        }

        const entry = this.findOwned(id, token);
        if (entry) {
            this.remove(entry);
            this.armExpiryTimer();
        } else if (this.entries.has(getKey(id, getActingRecipientId()))) {
            throw new NotificationError("not-owner");
        }
    }

    /** The entry of the ID that the token owns, whichever user it is for. */
    private findOwned(id: string, token: unknown) {
        return [ ...this.entries.values() ]
            .find((entry) => entry.id === id && entry.token === token);
    }

    /** Makes the transient notifications about a note sensitive, with their text made private. */
    protectAbout(noteId: string) {
        for (const [ key, entry ] of [ ...this.entries ]) {
            if (entry.noteId !== noteId || entry.isSensitive) {
                continue;
            }
            const made = makeTextPrivate(entry.content);
            this.entries.set(key, {
                ...entry, content: made.content, privateText: made.text, isSensitive: true
            });
            this.markChanged(key);
        }
    }

    /** The transient notifications of the reader as the clients get them, oldest first. */
    list(): TransientNotification[] {
        this.sweep(Date.now());
        const reader = getReader();
        const isSessionOpen = this.dependencies.isProtectedSessionOpen();
        return [ ...this.entries.values() ]
            .filter(({ producer }) => isReadableBy(reader, producer.recipientId))
            .map((entry) => this.toView(entry, isSessionOpen));
    }

    /** The counter of the last `transient-notifications` message. */
    getSeq() {
        return this.seq;
    }

    /** Ends every transient notification and stops the timers, without a message. */
    stop() {
        for (const timer of [ this.broadcastTimer, this.expiryTimer ]) {
            if (timer !== null) {
                clearTimeout(timer);
            }
        }
        this.broadcastTimer = this.expiryTimer = null;
        this.entries.clear();
        this.changedKeys.clear();
        this.removed.clear();
    }

    /**
     * Leaves 5 of the 20 of a recipient to built-in producers.
     *
     * @throws NotificationError `transient-limit` when the recipient or the producer is full.
     */
    private checkLimits(producer: TransientProducer) {
        let total = 0;
        let ofProducer = 0;
        let ofOthers = 0;
        for (const entry of this.entries.values()) {
            if (entry.producer.recipientId !== producer.recipientId) {
                continue;
            }
            total++;
            if (entry.producer.key === producer.key) {
                ofProducer++;
            }
            if (!entry.producer.isBuiltIn) {
                ofOthers++;
            }
        }
        if (total >= TRANSIENT_NOTIFICATION_LIMIT
            || ofProducer >= TRANSIENT_NOTIFICATION_PRODUCER_LIMIT
            || (!producer.isBuiltIn && ofOthers >= TRANSIENT_NOTIFICATION_LIMIT_FOR_OTHERS)) {
            throw new NotificationError("transient-limit");
        }
    }

    /** Ends the notifications of clients that were not updated for a minute. */
    private sweep(nowMs: number) {
        for (const entry of [ ...this.entries.values() ]) {
            if (entry.expiresAtMs !== null && entry.expiresAtMs <= nowMs) {
                this.remove(entry);
            }
        }
    }

    private remove(entry: TransientEntry) {
        const key = getKeyOf(entry);
        this.entries.delete(key);
        this.changedKeys.delete(key);
        this.removed.set(key, { id: entry.id, recipientId: entry.producer.recipientId });
        this.scheduleBroadcast();
    }

    private markChanged(key: string) {
        this.removed.delete(key);
        this.changedKeys.add(key);
        this.scheduleBroadcast();
    }

    private scheduleBroadcast() {
        if (this.broadcastTimer !== null) {
            return;
        }

        const delayMs = Math.max(0, this.lastBroadcastMs + BROADCAST_INTERVAL_MS - Date.now());
        this.broadcastTimer = setTimeout(() => this.broadcast(), delayMs);
    }

    /**
     * Sends each client what changed for its user. A client reads its list again when the counter
     * skips a message, so each one gets the message, also one without a change.
     */
    private broadcast() {
        this.broadcastTimer = null;
        /* v8 ignore if -- the timer is armed after a key is added, and stop() clears it */
        if (this.changedKeys.size === 0 && this.removed.size === 0) {
            return;
        }

        this.lastBroadcastMs = Date.now();
        this.seq++;
        const isSessionOpen = this.dependencies.isProtectedSessionOpen();
        /* v8 ignore next -- the key of a removed entry leaves changedKeys */
        const changed = [ ...this.changedKeys ].flatMap((key) => this.entries.get(key) ?? []);
        const removed = [ ...this.removed.values() ];
        this.changedKeys.clear();
        this.removed.clear();
        const { transport, onBroadcast } = this.dependencies;
        const getMessage = (): WebSocketMessage => {
            const reader = getReader();
            return {
                type: "transient-notifications",
                seq: this.seq,
                changed: changed
                    .filter(({ producer }) => isReadableBy(reader, producer.recipientId))
                    .map((entry) => this.toView(entry, isSessionOpen)),
                removed: removed
                    .filter(({ recipientId }) => isReadableBy(reader, recipientId))
                    .map(({ id }) => id)
            };
        };
        if (transport.sendToEach) {
            transport.sendToEach(getMessage);
        } else {
            transport.send(getMessage());
        }
        onBroadcast?.();
    }

    /** Arms the timer for the earliest end of a notification of a client. */
    private armExpiryTimer() {
        if (this.expiryTimer !== null) {
            clearTimeout(this.expiryTimer);
            this.expiryTimer = null;
        }

        let earliestMs = Infinity;
        for (const { expiresAtMs } of this.entries.values()) {
            if (expiresAtMs !== null) {
                earliestMs = Math.min(earliestMs, expiresAtMs);
            }
        }
        if (earliestMs === Infinity) {
            return;
        }
        this.expiryTimer = setTimeout(() => {
            this.expiryTimer = null;
            this.sweep(Date.now());
            this.armExpiryTimer();
        }, Math.max(0, earliestMs - Date.now()));
    }

    /**
     * A transient notification as the clients get it: its private text in a protected session, and
     * the current name of its ETAPI token.
     */
    private toView(entry: TransientEntry, isSessionOpen: boolean): TransientNotification {
        const view = toTransientView({ ...entry, producer: entry.producer.name }, isSessionOpen);
        const etapiTokenName = this.dependencies.getEtapiTokenName(entry.producer.name);
        if (etapiTokenName !== null) {
            view.etapiTokenName = etapiTokenName;
        }
        return view;
    }

}

function getKeyOf({ id, producer }: Pick<TransientEntry, "id" | "producer">) {
    return getKey(id, producer.recipientId);
}

/** The key of an entry. Two users can use the same ID. */
function getKey(id: string, recipientId: RecipientId) {
    return `${recipientId ?? ""}\n${id}`;
}

function isOwnerToken(value: unknown): value is string {
    return typeof value === "string" && OWNER_TOKEN.test(value);
}
