/**
 * @module
 *
 * The items of the built-in channels in the keyring, for every type: one item per channel, owned
 * by `trilium:notifications` and named by the channel ID, whose value is JSON with the type that
 * wrote it. The checks of the forwarder read the entries synchronously, so the items are kept in
 * memory as one installation of the keyring read them. Until a read succeeds in the current
 * installation, every address is unknown.
 */
import type { NotificationErrorCode } from "@triliumnext/commons";
import { events as eventService, getKeyring, getLog, KeyringError } from "@triliumnext/core";
import {
    getDefinition,
    getRecords
} from "@triliumnext/core/src/services/notifications/channels/records.js";
import {
    type AddressChange,
    notifyAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";

/** The owner of the items of the channels in the keyring. Each item is named by its channel. */
export const SECRETS_OWNER = "trilium:notifications";
/** The type of an item that names none: the webhook wrote its items so before phase 1. */
const LEGACY_TYPE = "webhook";
/** A read or a removal that fails while the keyring is open is tried again after this time. */
const RETRY_MS = 60 * 1000;
/** A version: the installation of the keyring and a number. */
const VERSION = /^([A-Za-z0-9]{1,64}):(\d{1,15})$/;
/** The codes of the keyring that the routes answer as they are. */
const KEYRING_CODES: Partial<Record<string, NotificationErrorCode>> = {
    "stale": "stale-revision",
    "locked": "keyring-locked",
    "unavailable": "keyring-unavailable",
    "too-large": "too-large",
    "invalid-input": "invalid-input"
};

/** An item of a channel as read. */
export interface ChannelItem {
    /** The type that wrote the item. */
    type: string;
    /** The entry that the type reads from the value, `null` where it cannot read it. */
    entry: unknown;
    /** The revision of the item in the keyring. */
    revision: number;
}

/** How a type reads its items, and the number that the version of an item names. */
export interface ItemType {
    /** Reads the value of an item, or returns `null` for one that this version cannot read. */
    parse(value: Record<string, unknown>, revision: number): unknown;
    /** The number of the version of a channel's item, its revision by default. */
    getVersionNumber?(item: ChannelItem | null, revision: number): number;
}

/** What a change of an item read: the item and the version that a request names. */
export interface ItemState {
    item: ChannelItem | null;
    version: string;
}

interface Copy {
    installation: string;
    items: Map<string, ChannelItem>;
}

const itemTypes = new Map<string, ItemType>();
/** No installation of a keyring is empty: an empty copy is of none. */
let copy: Copy = { installation: "", items: new Map() };
let queue: Promise<unknown> = Promise.resolve();
/** The channels of the last copy that was read, which the next read that succeeds notifies. */
let lastChannels = new Set<string>();
let retryTimer: ReturnType<typeof setTimeout> | null = null;
/** The removals that failed, by channel, with the type of their item. */
const pendingRemovals = new Map<string, string>();
let removalTimer: ReturnType<typeof setTimeout> | null = null;
let isSubscribed = false;

/** Registers how a type reads its items. */
export function registerItemType(type: string, itemType: ItemType) {
    itemTypes.set(type, itemType);
}

/**
 * Reads the items again when a database opens and when the keyring starts another installation,
 * as a reset does.
 */
export function startItemReloads() {
    if (isSubscribed) {
        return;
    }
    isSubscribed = true;
    eventService.subscribe(
        [ eventService.DB_INITIALIZED, eventService.KEYRING_INSTALLATION_CHANGED ],
        () => void reloadItems());
}

/**
 * Reads every item into memory, as the channels start. A read that fails while the keyring is
 * open is tried again a minute later.
 *
 * @throws NotificationError with the code of the keyring's refusal, or `stale-revision` when
 *         another installation starts during the read.
 */
export async function loadItems(): Promise<void> {
    try {
        await enqueue(readAll);
    } catch (e) {
        scheduleRetry();
        throw e;
    }
}

/**
 * Reads every item again. A read that succeeds notifies every channel of the last copy, of the
 * new one and of the `channel` records of the types read here, so that their records follow at
 * once. A read that fails while the keyring is open is tried again a minute later, as long as
 * the installation stays the same.
 */
export async function reloadItems(): Promise<void> {
    if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
    }
    let notified: Set<string>;
    try {
        notified = await enqueue(readAll);
    } catch {
        scheduleRetry();
        return;
    }
    for (const { channelId, content } of getRecords("channel")) {
        if (!content.isDeleted && itemTypes.has(content.type)) {
            notified.add(channelId);
        }
    }
    notifyChannels([ ...notified ]);
}

/**
 * The item of a channel, from memory: `"unknown"` until a read succeeds in the current
 * installation of the keyring, then the item or `null` for none.
 */
export function getItem(channelId: string): ChannelItem | null | "unknown" {
    if (!isReadable()) {
        return "unknown";
    }
    return copy.items.get(channelId) ?? null;
}

/** Whether the items in memory are those of the current installation of the keyring. */
export function isReadable() {
    return copy.installation === getKeyring().getStatus().installation;
}

/**
 * Reads the item of a channel from the keyring, with the version that a change names.
 *
 * @throws NotificationError `not-found` for a channel that does not exist or is of another
 *         type, and the code of the keyring's refusal.
 */
export function readItem(channelId: string, type: string): Promise<ItemState> {
    return enqueue(async () => {
        checkRecord(channelId, type);
        const { item, version } = await readState(channelId, type);
        return { item, version };
    });
}

/**
 * Changes the item of a channel when `expected` is its version: writes the value that `change`
 * returns, or removes the item for `null`. The write is guarded by the revision and the
 * installation that the change read. Settles after the write, with the copy in memory and the
 * listeners of address changes notified.
 *
 * @param change receives the item as the keyring holds it, or `null`, and the revision of the
 *        item, which the write raises by one.
 * @throws NotificationError `not-found` for a channel that does not exist or is of another type,
 *         and for a removal where no item is set; `stale-revision` for another version; the code
 *         of the keyring's refusal.
 */
export async function changeItem(
    channelId: string,
    type: string,
    expected: string,
    change: (current: ChannelItem | null, revision: number) => Record<string, unknown> | null,
    addressChange: AddressChange = { isReplaced: false }
): Promise<ChannelItem | null> {
    const { written, notified } = await enqueue(async () => {
        const read = isReadable() ? new Set<string>() : await readAll();
        checkRecord(channelId, type);
        const keyring = getKeyring();
        const installation = keyring.getStatus().installation;
        const { item: current, version, revision } = await readState(channelId, type);
        if (expected !== version) {
            throw new NotificationError("stale-revision");
        }
        const value = change(current, revision);
        if (!value && !current) {
            throw new NotificationError("not-found");
        }
        const guard = { revision, installation };
        await withKeyringCodes<unknown>(() => value
            ? keyring.set(SECRETS_OWNER, channelId, JSON.stringify({ ...value, type }), guard)
            : keyring.delete(SECRETS_OWNER, channelId, guard));

        // The guard held, so the copy is of this installation.
        const item = value ? toItem({ ...value, type }, revision + 1) : null;
        if (item) {
            copy.items.set(channelId, item);
            lastChannels.add(channelId);
        } else {
            copy.items.delete(channelId);
        }
        return { written: item, notified: read };
    });
    notifyChannels([ ...notified ].filter((id) => id !== channelId));
    notifyChannels([ channelId ], addressChange);
    return written;
}

/**
 * Writes the item of a channel again without a version and without notifying anyone, for a state
 * that an attempt records, such as accepted credentials. The write is guarded by the revision and
 * the installation that it read in the queue.
 *
 * @param update receives the item and the installation of the keyring, and returns the new value,
 *        or `null` to write nothing.
 * @returns whether the item was written; `false` for a channel that is gone or of another type,
 *          and while the items in memory are not those of the current installation.
 * @throws NotificationError with the code of the keyring's refusal.
 */
export function updateItem(
    channelId: string,
    type: string,
    update: (current: ChannelItem, installation: string) => Record<string, unknown> | null
): Promise<boolean> {
    return enqueue(async () => {
        const definition = getDefinition(channelId);
        if (!isReadable() || !definition || definition.isDeleted || definition.type !== type) {
            return false;
        }
        const keyring = getKeyring();
        const installation = keyring.getStatus().installation;
        const { item, revision } = await readState(channelId, type);
        const value = item?.type === type ? update(item, installation) : null;
        if (!value) {
            return false;
        }
        await withKeyringCodes(() => keyring.set(SECRETS_OWNER, channelId,
            JSON.stringify({ ...value, type }), { revision, installation }));
        copy.items.set(channelId, toItem({ ...value, type }, revision + 1));
        return true;
    });
}

/**
 * Removes the item of a deleted channel, in the queue, where the `channel` record is still deleted
 * and the item is of its type. A removal that fails while the keyring is open is tried again a
 * minute later; one that a locked keyring refuses waits for the next read that succeeds.
 */
export async function forgetItem(channelId: string, type: string): Promise<void> {
    try {
        await enqueue(async () => {
            const definition = getDefinition(channelId);
            if (!definition?.isDeleted || definition.type !== type) {
                return;
            }
            const keyring = getKeyring();
            const installation = keyring.getStatus().installation;
            const revision = await withKeyringCodes(
                () => keyring.getRevision(SECRETS_OWNER, channelId));
            const text = await withKeyringCodes(() => keyring.get(SECRETS_OWNER, channelId));
            if (text === null || toItem(parseValue(text), revision).type !== type) {
                return;
            }
            await withKeyringCodes(
                () => keyring.delete(SECRETS_OWNER, channelId, { revision, installation }));
            copy.items.delete(channelId);
            lastChannels.delete(channelId);
        });
        pendingRemovals.delete(channelId);
    } catch {
        pendingRemovals.set(channelId, type);
        scheduleRemovals();
    }
}

/** Formats the version of an item: the installation of the keyring and a number. */
export function formatVersion(installation: string, number: number) {
    return `${installation}:${number}`;
}

/** Whether a value has the form of a version. */
export function isVersion(value: unknown): value is string {
    return typeof value === "string" && VERSION.test(value);
}

/** The version that the page read: an opaque text of the keyring's installation and a number. */
export function parseExpected(value: unknown): string {
    if (!isVersion(value)) {
        throw new NotificationError("invalid-input");
    }
    return value;
}

/** A string of at most `maxBytes` of UTF-8. */
export function parseText(value: unknown, maxBytes: number): string {
    if (typeof value !== "string") {
        throw new NotificationError("invalid-input");
    }
    if (Buffer.byteLength(value, "utf-8") > maxBytes) {
        throw new NotificationError("too-large");
    }
    return value;
}

/** Forgets the items in memory and the timers, for specs. */
export function clearItems() {
    copy = { installation: "", items: new Map() };
    lastChannels = new Set();
    pendingRemovals.clear();
    for (const timer of [ retryTimer, removalTimer ]) {
        if (timer !== null) {
            clearTimeout(timer);
        }
    }
    retryTimer = removalTimer = null;
}

/**
 * Reads every item into memory in one installation, and removes the items of deleted channels
 * after it.
 *
 * @returns the channels of the last copy and of the new one.
 * @throws NotificationError `stale-revision` when another installation starts during the read,
 *         and the code of the keyring's refusal.
 */
async function readAll(): Promise<Set<string>> {
    const keyring = getKeyring();
    const names = await withKeyringCodes(() => keyring.getNames(SECRETS_OWNER));
    // Every call of the keyring waits for it to open, which can change the installation.
    const installation = keyring.getStatus().installation;
    const items = new Map<string, ChannelItem>();
    for (const channelId of names) {
        const revision = await withKeyringCodes(
            () => keyring.getRevision(SECRETS_OWNER, channelId));
        const text = await withKeyringCodes(() => keyring.get(SECRETS_OWNER, channelId));
        if (text !== null) {
            items.set(channelId, toItem(parseValue(text), revision));
        }
    }
    if (keyring.getStatus().installation !== installation) {
        throw new NotificationError("stale-revision");
    }
    const notified = new Set([ ...lastChannels, ...items.keys() ]);
    copy = { installation, items };
    lastChannels = new Set(items.keys());
    for (const [ channelId, item ] of items) {
        if (getDefinition(channelId)?.isDeleted) {
            void forgetItem(channelId, item.type);
        }
    }
    return notified;
}

/** The item of a channel in the keyring, its revision and the version that a change names. */
async function readState(channelId: string, type: string) {
    const keyring = getKeyring();
    const revision = await withKeyringCodes(() => keyring.getRevision(SECRETS_OWNER, channelId));
    const installation = keyring.getStatus().installation;
    const text = await withKeyringCodes(() => keyring.get(SECRETS_OWNER, channelId));
    const item = text === null ? null : toItem(parseValue(text), revision);
    const number = itemTypes.get(type)?.getVersionNumber?.(item, revision) ?? revision;
    return { item, revision, version: formatVersion(installation, number) };
}

/** @throws NotificationError `not-found` unless a `channel` record of the type is not deleted. */
function checkRecord(channelId: string, type: string) {
    const definition = getDefinition(channelId);
    if (!definition || definition.isDeleted || definition.type !== type) {
        throw new NotificationError("not-found");
    }
}

/** An item of a value: the type that it names, the webhook's without one. */
function toItem(value: Record<string, unknown> | null, revision: number): ChannelItem {
    const type = typeof value?.type === "string" ? value.type : LEGACY_TYPE;
    const entry = value ? itemTypes.get(type)?.parse(value, revision) ?? null : null;
    return { type, entry, revision };
}

/** The value of an item as an object, or `null` for one that does not parse. */
function parseValue(text: string): Record<string, unknown> | null {
    try {
        const value: unknown = JSON.parse(text);
        return typeof value === "object" && value !== null && !Array.isArray(value)
            ? value as Record<string, unknown>
            : null;
    } catch {
        return null;
    }
}

/** Tries a failed read again a minute later, while the keyring is open and the same. */
function scheduleRetry() {
    const { state, installation } = getKeyring().getStatus();
    if (state === "locked" || retryTimer !== null) {
        return;
    }
    retryTimer = setTimeout(() => {
        retryTimer = null;
        if (getKeyring().getStatus().installation === installation) {
            void reloadItems();
        }
    }, RETRY_MS);
}

/** Tries the failed removals again a minute later, while the keyring is open. */
function scheduleRemovals() {
    if (getKeyring().getStatus().state === "locked" || removalTimer !== null) {
        return;
    }
    removalTimer = setTimeout(() => {
        removalTimer = null;
        for (const [ channelId, type ] of [ ...pendingRemovals ]) {
            void forgetItem(channelId, type);
        }
    }, RETRY_MS);
}

/** Runs the steps one at a time. A step that fails does not stop the next. */
function enqueue<T>(step: () => Promise<T>): Promise<T> {
    const result = queue.then(step);
    queue = result.catch(() => undefined);
    return result;
}

/** Runs a call of the keyring, and turns its refusal into a code of the routes. */
export async function withKeyringCodes<T>(call: () => Promise<T>): Promise<T> {
    try {
        return await call();
    } catch (e) {
        if (e instanceof KeyringError) {
            throw new NotificationError(KEYRING_CODES[e.code] ?? "internal");
        }
        throw e;
    }
}

/** Notifies the listeners of address changes. A listener that throws does not undo the change. */
function notifyChannels(channelIds: string[], change?: AddressChange) {
    for (const channelId of channelIds) {
        try {
            notifyAddressChanged(channelId, change);
        } catch {
            getLog().error("A listener of an address change of a notification channel failed.");
        }
    }
}
