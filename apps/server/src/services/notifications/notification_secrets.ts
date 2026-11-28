/**
 * @module
 *
 * The secrets of the webhook channels: the URL, the headers, the signing secret and the secret
 * values of each, one item of the keyring per channel, owned by `trilium:notifications`. The checks
 * of the forwarder read the entries synchronously, so they are kept in memory after each read and
 * write, and count as absent once the keyring starts another installation.
 */
import {
    type NotificationChannelSecretView,
    type NotificationErrorCode,
    type NotificationWebhookNetwork,
    WEBHOOK_MAX_HEADERS,
    WEBHOOK_MAX_VALUES,
    WEBHOOK_SECRET_MAX_BYTES
} from "@triliumnext/commons";
import {
    date_utils as dateUtils,
    events as eventService,
    getKeyring,
    getLog,
    KeyringError,
    utils
} from "@triliumnext/core";
import {
    checkTemplate,
    hashTemplate
} from "@triliumnext/core/src/services/notifications/channels/body_template.js";
import {
    notifyAddressChanged,
    registerChannelTypeLoader
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";

import config from "../config.js";

/** The owner of the items of the webhooks in the keyring. Each item is named by its channel. */
export const SECRETS_OWNER = "trilium:notifications";
const PUBLIC_ONLY: NotificationWebhookNetwork = { allowPrivate: false, allowLoopback: false };
/** The name of a secret value, the `<name>` of `{{secret.<name>}}` in a body template. */
const VALUE_NAME = /^[A-Za-z0-9_]{1,64}$/;
/** The characters of a header name: an HTTP token. */
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
/** The bytes of a header value: no control characters, and nothing beyond Latin-1. */
const HEADER_VALUE = /^[\t\x20-\x7e\x80-\xff]*$/;
const CONTROL_CHARACTER = /[\x00-\x1f\x7f]/;
/** The headers that the webhook sets itself, and transport headers that no user sets. */
const RESERVED_HEADERS = new Set([
    "host", "content-length", "content-type", "connection", "transfer-encoding",
    "idempotency-key", "x-trilium-timestamp", "x-trilium-signature", "expect", "upgrade", "te",
    "trailer", "keep-alive"
]);
const LABEL_MAX_BYTES = 1024;
const PUT_FIELDS = new Set([
    "url", "headers", "network", "signingSecret", "values", "label", "template", "expected"
]);
/** The codes of the keyring that the secret route answers as they are. */
const KEYRING_CODES: Partial<Record<string, NotificationErrorCode>> = {
    "stale": "stale-revision",
    "locked": "keyring-locked",
    "unavailable": "keyring-unavailable",
    "too-large": "too-large",
    "invalid-input": "invalid-input"
};

/** The entry of a channel in the keyring. */
export interface NotificationSecretEntry {
    url: string;
    /** By name as entered; two names that differ in case only are one header. */
    headers: Map<string, string>;
    network: NotificationWebhookNetwork;
    signingSecret?: string;
    values: Map<string, string>;
    /** The name that the user gave the address. */
    label?: string;
    /** A new random ID at every change of the URL. */
    configurationId: string;
    /** When the URL was last changed. */
    changedAt: string;
    /** The SHA-256 of the template that the credentials were entered for, in hex. */
    templateHash: string;
    /** The revision of the item in the keyring, one higher at every change. */
    version: number;
}

export type SecretEntryFields = Omit<NotificationSecretEntry, "version">;

/** A checked `PUT` of the secret route. `null` removes a header or a value. */
export interface SecretChange {
    url?: string;
    headers: Map<string, string | null>;
    network?: NotificationWebhookNetwork;
    signingSecret?: string | null;
    values: Map<string, string | null>;
    label?: string;
    templateHash?: string;
}

/** The value of an item, as JSON: arrays of pairs, so that no name becomes a key of an object. */
interface StoredEntry extends Omit<SecretEntryFields, "headers" | "values"> {
    v: 1;
    headers: [ string, string ][];
    values: [ string, string ][];
}

/** The entries in memory, with the installation of the keyring that they were read in. */
interface LoadedSecrets {
    installation: string;
    entries: Map<string, NotificationSecretEntry>;
}

let loaded: LoadedSecrets | null = null;
let queue: Promise<unknown> = Promise.resolve();

/**
 * Registers the webhook type through a loader, so that its module loads when the channels start,
 * once the entries are in memory. A database that opens later, a restored one among them, has its
 * entries read again.
 */
export function registerWebhookChannelType() {
    eventService.subscribe(eventService.DB_INITIALIZED, () => void reloadNotificationSecrets());
    registerChannelTypeLoader(async () => {
        try {
            await loadNotificationSecrets();
        } catch (e) {
            getLog().error("The webhooks have no address: their secrets cannot be read from the "
                + `keyring: ${describeError(e)}.`);
        }
        const { webhookChannelType } = await import("./webhook.js");
        return [ webhookChannelType ];
    });
}

/**
 * Reads the entry of every channel from the keyring into memory.
 *
 * @throws NotificationError with the code of the keyring's refusal.
 */
export async function loadNotificationSecrets(): Promise<void> {
    await enqueue(readEntries);
}

/**
 * The entry of a channel, from memory: `null` when none is set, when the entries are not read
 * yet, or when the keyring started another installation since they were read.
 */
export function getSecretEntry(channelId: string): NotificationSecretEntry | null {
    if (!loaded || loaded.installation !== getKeyring().getStatus().installation) {
        return null;
    }
    return loaded.entries.get(channelId) ?? null;
}

/**
 * What the secret route shows of a channel's entry: names, never a value or part of the URL.
 *
 * @throws NotificationError with the code of the keyring's refusal.
 */
export function getSecretView(channelId: string): Promise<NotificationChannelSecretView> {
    return enqueue(async () => {
        const { entry, version } = await readEntry(channelId);
        const common = { version, isNetworkAllowed: isNetworkAllowed() };
        if (!entry) {
            return {
                ...common, isSet: false, headers: [], values: [], hasSigningSecret: false,
                network: PUBLIC_ONLY, templateHash: hashTemplate(undefined)
            };
        }
        return {
            ...common,
            isSet: true,
            label: entry.label,
            headers: [ ...entry.headers.keys() ],
            values: [ ...entry.values.keys() ],
            hasSigningSecret: entry.signingSecret !== undefined,
            network: entry.network,
            changedAt: entry.changedAt,
            templateHash: entry.templateHash
        };
    });
}

/**
 * Checks the body of a `PUT` of the secret route.
 *
 * @throws NotificationError `invalid-input`, `too-large` or `invalid-template`.
 */
export function parseSecretPut(body: unknown): { expected: number; change: SecretChange } {
    if (!isPlainObject(body) || Object.keys(body).some((field) => !PUT_FIELDS.has(field))) {
        throw new NotificationError("invalid-input");
    }
    return {
        expected: parseExpected(body.expected),
        change: {
            url: parseUrl(body.url),
            headers: parseHeaders(body.headers),
            network: parseNetwork(body.network),
            signingSecret: parseSigningSecret(body.signingSecret),
            values: parseValues(body.values),
            label: parseLabel(body.label),
            templateHash: parseTemplateHash(body.template)
        }
    };
}

/**
 * Checks the body of a `DELETE` of the secret route.
 *
 * @throws NotificationError `invalid-input`.
 */
export function parseSecretDelete(body: unknown): { expected: number } {
    if (!isPlainObject(body) || Object.keys(body).some((field) => field !== "expected")) {
        throw new NotificationError("invalid-input");
    }
    return { expected: parseExpected(body.expected) };
}

/**
 * The fields of an entry after a `PUT`. With a URL the change replaces the whole entry, so that
 * nothing entered for one address is sent to another; without a URL, it changes the fields that
 * it includes and keeps the template, since a template can name another receiver.
 *
 * @throws NotificationError `not-found` without a URL where no entry is set, `address-required`
 *         without a URL for another template, and `invalid-input` for more than ten headers or
 *         ten values.
 */
export function applySecretPut(
    current: NotificationSecretEntry | null,
    change: SecretChange
): SecretEntryFields {
    if (change.url !== undefined) {
        return {
            url: change.url,
            headers: withoutRemovals(change.headers),
            network: change.network ?? PUBLIC_ONLY,
            signingSecret: change.signingSecret ?? undefined,
            values: withoutRemovals(change.values),
            label: change.label || undefined,
            configurationId: utils.randomString(16),
            changedAt: dateUtils.utcNowDateTime(),
            templateHash: change.templateHash ?? hashTemplate(undefined)
        };
    }
    if (!current) {
        throw new NotificationError("not-found");
    }
    if (change.templateHash !== undefined && change.templateHash !== current.templateHash) {
        throw new NotificationError("address-required");
    }

    const headers = new Map(current.headers);
    for (const [ name, value ] of change.headers) {
        for (const existing of headers.keys()) {
            if (existing.toLowerCase() === name.toLowerCase()) {
                headers.delete(existing);
            }
        }
        if (value !== null) {
            headers.set(name, value);
        }
    }
    const values = new Map(current.values);
    for (const [ name, value ] of change.values) {
        if (value === null) {
            values.delete(name);
        } else {
            values.set(name, value);
        }
    }
    if (headers.size > WEBHOOK_MAX_HEADERS || values.size > WEBHOOK_MAX_VALUES) {
        throw new NotificationError("invalid-input");
    }

    return {
        ...current,
        headers,
        values,
        network: change.network ?? current.network,
        signingSecret: change.signingSecret === undefined
            ? current.signingSecret
            : change.signingSecret ?? undefined,
        label: change.label === undefined ? current.label : change.label || undefined
    };
}

/**
 * Changes the entry of a channel when `expected` is its version, 0 for none: writes the fields
 * that `change` returns, or removes the entry for `null`. Settles after the write, with the
 * entries in memory and the listeners of address changes notified.
 *
 * @param change receives the entry of the open database, or `null`.
 * @throws NotificationError `stale-revision` for another version, `not-found` for a removal
 *         where no entry is set, and the code of the keyring's refusal.
 */
export async function changeSecretEntry(
    channelId: string,
    expected: number,
    change: (current: NotificationSecretEntry | null) => SecretEntryFields | null
): Promise<NotificationSecretEntry | null> {
    const entry = await enqueue(async () => {
        const keyring = getKeyring();
        if (!isLoadedHere()) {
            await readEntries();
        }
        const { entry: current, version } = await readEntry(channelId);
        if (expected !== version) {
            throw new NotificationError("stale-revision");
        }
        const fields = change(current);
        if (!fields && !current) {
            throw new NotificationError("not-found");
        }
        await withKeyringCodes<unknown>(() => fields
            ? keyring.set(SECRETS_OWNER, channelId, serializeEntry(fields), { revision: version })
            : keyring.delete(SECRETS_OWNER, channelId, { revision: version }));

        const written = fields ? { ...fields, version: version + 1 } : null;
        const entries = new Map(loaded?.entries);
        if (written) {
            entries.set(channelId, written);
        } else {
            entries.delete(channelId);
        }
        loaded = { installation: keyring.getStatus().installation, entries };
        return written;
    });
    notifyChannels([ channelId ]);
    return entry;
}

/** Whether the host lets a webhook reach the local network. */
export function isNetworkAllowed() {
    return config.Notifications.allowLocalNetworkWebhooks;
}

/**
 * Reads the entries again for a database that opened, and notifies the listeners of the channels
 * of both reads. A keyring that cannot be read leaves no entry in memory.
 */
async function reloadNotificationSecrets() {
    const before = [ ...loaded?.entries.keys() ?? [] ];
    try {
        await loadNotificationSecrets();
    } catch {
        loaded = null;
    }
    notifyChannels([ ...new Set([ ...before, ...loaded?.entries.keys() ?? [] ]) ]);
}

/** Reads the entry of every channel into memory, in the installation that the read starts in. */
async function readEntries() {
    const keyring = getKeyring();
    const installation = keyring.getStatus().installation;
    const entries = new Map<string, NotificationSecretEntry>();
    for (const channelId of await withKeyringCodes(() => keyring.getNames(SECRETS_OWNER))) {
        const { entry } = await readEntry(channelId);
        if (entry) {
            entries.set(channelId, entry);
        }
    }
    loaded = { installation, entries };
}

/** The entry of a channel and the revision of its item, 0 for one that never existed. */
async function readEntry(channelId: string) {
    const keyring = getKeyring();
    const version = await withKeyringCodes(() => keyring.getRevision(SECRETS_OWNER, channelId));
    const text = await withKeyringCodes(() => keyring.get(SECRETS_OWNER, channelId));
    return { entry: text === null ? null : parseStoredEntry(text, version), version };
}

function isLoadedHere() {
    return loaded?.installation === getKeyring().getStatus().installation;
}

/** Runs the steps one at a time. A step that fails does not stop the next. */
function enqueue<T>(step: () => Promise<T>): Promise<T> {
    const result = queue.then(step);
    queue = result.catch(() => undefined);
    return result;
}

/** Runs a call of the keyring, and turns its refusal into a code of the secret route. */
async function withKeyringCodes<T>(call: () => Promise<T>): Promise<T> {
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
function notifyChannels(channelIds: string[]) {
    for (const channelId of channelIds) {
        try {
            notifyAddressChanged(channelId);
        } catch {
            getLog().error("A listener of an address change of a notification channel failed.");
        }
    }
}

function serializeEntry(fields: SecretEntryFields): string {
    const stored: StoredEntry = {
        v: 1,
        url: fields.url,
        headers: [ ...fields.headers ],
        network: fields.network,
        signingSecret: fields.signingSecret,
        values: [ ...fields.values ],
        label: fields.label,
        configurationId: fields.configurationId,
        changedAt: fields.changedAt,
        templateHash: fields.templateHash
    };
    return JSON.stringify(stored);
}

/** Parses the value of an item. One that does not parse counts as no entry. */
function parseStoredEntry(text: string, version: number): NotificationSecretEntry | null {
    let stored: unknown;
    try {
        stored = JSON.parse(text);
    } catch {
        return null;
    }
    if (!isStoredEntry(stored)) {
        return null;
    }
    return {
        url: stored.url,
        headers: new Map(stored.headers),
        network: {
            allowPrivate: stored.network.allowPrivate,
            allowLoopback: stored.network.allowLoopback
        },
        signingSecret: stored.signingSecret,
        values: new Map(stored.values),
        label: stored.label,
        configurationId: stored.configurationId,
        changedAt: stored.changedAt,
        templateHash: stored.templateHash,
        version
    };
}

function isStoredEntry(value: unknown): value is StoredEntry {
    const entry = value as Partial<StoredEntry>;
    return isPlainObject(entry) && entry.v === 1
        && typeof entry.url === "string"
        && isPairs(entry.headers) && isNetwork(entry.network)
        && isOptionalString(entry.signingSecret) && isPairs(entry.values)
        && isOptionalString(entry.label) && typeof entry.configurationId === "string"
        && typeof entry.changedAt === "string" && typeof entry.templateHash === "string";
}

function isPairs(value: unknown): value is [ string, string ][] {
    return Array.isArray(value) && value.every((pair) => Array.isArray(pair)
        && pair.length === 2 && typeof pair[0] === "string" && typeof pair[1] === "string");
}

function isNetwork(value: unknown): value is NotificationWebhookNetwork {
    const network = value as Partial<NotificationWebhookNetwork>;
    return isPlainObject(network) && Object.keys(network).length === 2
        && typeof network.allowPrivate === "boolean" && typeof network.allowLoopback === "boolean";
}

function isOptionalString(value: unknown) {
    return value === undefined || typeof value === "string";
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeError(error: unknown) {
    return error instanceof NotificationError ? error.code : "internal";
}

function parseExpected(value: unknown): number {
    if (!Number.isSafeInteger(value) || (value as number) < 0) {
        throw new NotificationError("invalid-input");
    }
    return value as number;
}

/** An `https` or `http` URL without a fragment or credentials, as `URL` writes it. */
function parseUrl(value: unknown): string | undefined {
    if (value === undefined) {
        return undefined;
    }
    const text = parseText(value, WEBHOOK_SECRET_MAX_BYTES);
    if (/[\x00-\x20\x7f]/.test(text) || text.includes("#") || !URL.canParse(text)) {
        throw new NotificationError("invalid-input");
    }
    const url = new URL(text);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
        throw new NotificationError("invalid-input");
    }
    return url.href;
}

/** At most ten headers by name, HTTP tokens that the webhook does not set itself. */
function parseHeaders(value: unknown): Map<string, string | null> {
    const headers = new Map<string, string | null>();
    for (const [ name, text ] of parsePairs(value, WEBHOOK_MAX_HEADERS)) {
        const lowerName = name.toLowerCase();
        if (!HEADER_NAME.test(name) || RESERVED_HEADERS.has(lowerName)
            || lowerName.startsWith("proxy-")
            || [ ...headers.keys() ].some((other) => other.toLowerCase() === lowerName)) {
            throw new NotificationError("invalid-input");
        }
        if (text !== null) {
            parseText(text, WEBHOOK_SECRET_MAX_BYTES - name.length);
            if (!HEADER_VALUE.test(text)) {
                throw new NotificationError("invalid-input");
            }
        }
        headers.set(name, text);
    }
    return headers;
}

/** At most ten secret values by name. */
function parseValues(value: unknown): Map<string, string | null> {
    const values = new Map<string, string | null>();
    for (const [ name, text ] of parsePairs(value, WEBHOOK_MAX_VALUES)) {
        if (!VALUE_NAME.test(name)) {
            throw new NotificationError("invalid-input");
        }
        if (text !== null) {
            parseText(text, WEBHOOK_SECRET_MAX_BYTES);
        }
        values.set(name, text);
    }
    return values;
}

/** The pairs of an object whose values are strings or `null`, at most `max`. */
function parsePairs(value: unknown, max: number): [ string, string | null ][] {
    if (value === undefined) {
        return [];
    }
    if (!isPlainObject(value)) {
        throw new NotificationError("invalid-input");
    }
    const pairs = Object.entries(value);
    const isEachNullOrText = pairs.every(([ , text ]) => text === null || typeof text === "string");
    if (pairs.length > max || !isEachNullOrText) {
        throw new NotificationError("invalid-input");
    }
    return pairs as [ string, string | null ][];
}

/** A network setting. With the host's switch off, only public addresses. */
function parseNetwork(value: unknown): NotificationWebhookNetwork | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (!isNetwork(value) || (!isNetworkAllowed() && (value.allowPrivate || value.allowLoopback))) {
        throw new NotificationError("invalid-input");
    }
    return { allowPrivate: value.allowPrivate, allowLoopback: value.allowLoopback };
}

/** A signing secret to set, `null` to remove it, or `undefined` to keep it. */
function parseSigningSecret(value: unknown): string | null | undefined {
    if (value === undefined || value === null) {
        return value;
    }
    const text = parseText(value, WEBHOOK_SECRET_MAX_BYTES);
    if (!text) {
        throw new NotificationError("invalid-input");
    }
    return text;
}

/** A label to set, `""` to remove it, or `undefined` to keep it. */
function parseLabel(value: unknown): string | undefined {
    if (value === undefined) {
        return undefined;
    }
    const text = parseText(value, LABEL_MAX_BYTES);
    if (CONTROL_CHARACTER.test(text)) {
        throw new NotificationError("invalid-input");
    }
    return text;
}

/** The hash of the template that the credentials go with; the text is never stored. */
function parseTemplateHash(value: unknown): string | undefined {
    return value === undefined ? undefined : hashTemplate(checkTemplate(value));
}

/** A string of at most `maxBytes` of UTF-8. */
function parseText(value: unknown, maxBytes: number): string {
    if (typeof value !== "string") {
        throw new NotificationError("invalid-input");
    }
    if (Buffer.byteLength(value, "utf-8") > maxBytes) {
        throw new NotificationError("too-large");
    }
    return value;
}

/** The pairs that set a value, without those that remove one. */
function withoutRemovals(pairs: Map<string, string | null>): Map<string, string> {
    return new Map([ ...pairs ].filter((pair): pair is [ string, string ] => pair[1] !== null));
}
