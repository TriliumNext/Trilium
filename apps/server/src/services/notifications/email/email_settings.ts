/**
 * @module
 *
 * The mail settings of the email channels: one item of the keyring per channel
 * (`channel_secrets.ts`), the checks of each field, the rules of a `PUT`, and the view that the
 * routes return, without any secret.
 */
import {
    EMAIL_DEFAULT_SUBJECT_LINE,
    EMAIL_LINE_MAX_LENGTH,
    EMAIL_PASSWORD_MAX_BYTES,
    EMAIL_SECURITIES,
    EMAIL_USER_MAX_BYTES,
    type EmailMessageSettings,
    type EmailNetwork,
    type EmailRelay,
    type EmailServer,
    type EmailSignInView,
    type NotificationEmailHostView,
    type NotificationEmailView,
    type NotificationErrorCode
} from "@triliumnext/commons";
import { date_utils as dateUtils, getKeyring, utils } from "@triliumnext/core";
import type {
    AddressChange
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";
import { isScriptingEnabled } from "@triliumnext/core/src/services/scripting_guard.js";
import crypto from "crypto";

import config from "../../config.js";
import {
    changeItem,
    type ChannelItem,
    getItem,
    isVersion,
    readItem,
    registerItemType
} from "../channel_secrets.js";
import { getDomain, isPort, normalizeAddress, normalizeHost } from "./addresses.js";
import { isAllowedCombination } from "./policy.js";

/** The type of the email channels, which their items name. */
export const EMAIL_TYPE = "email";
const NO_LOCAL_RANGES: EmailNetwork = { allowPrivate: false, allowLoopback: false };
const PUT_FIELDS = [ "server", "network", "signIn", "message", "expected" ];
const MESSAGE_FIELDS = [ "fromAddress", "fromName", "to", "subjectLine" ];
/** The size of a host or an address as a request sends it, before its one form is checked. */
const NAME_INPUT_MAX_BYTES = 1024;
const CONTROL_CHARACTER = /[\x00-\x1f\x7f-\x9f]/;
/** 32 random bytes in base64. */
const MESSAGE_ID_KEY = /^[A-Za-z0-9+/]{43}=$/;

export type EmailSignIn =
    | { method: "none" }
    | { method: "password"; user: string; password: string };

/** The mail settings of a channel, the value of its item in the keyring. */
export interface EmailEntry {
    server: EmailServer;
    network: EmailNetwork;
    signIn: EmailSignIn;
    message: EmailMessageSettings;
    /** A new random ID whenever the recipient changes. */
    configurationId: string;
    /** When the recipient last changed. */
    changedAt: string;
    /** The domain of every `Message-ID`: the sender's, when `configurationId` was made. */
    messageIdDomain: string;
    /** 32 random bytes in base64, made with `configurationId`, the key of every `Message-ID`. */
    messageIdKey: string;
    /** The revision of the item at its last change through `PUT`. */
    settingsRevision: number;
    /** Set when a mail server accepted a sign-in with this entry; cleared by a refusal. */
    isAccepted?: boolean;
}

/** A checked `PUT` of the settings route. */
export interface EmailChange {
    server?: EmailServer;
    network?: EmailNetwork;
    signIn?: EmailSignInChange;
    message?: Partial<EmailMessageSettings>;
}

export type EmailSignInChange =
    | { method: "none" }
    | { method: "password"; user: string; password?: string };

/** What a `PUT` needs beside the change: the revision that its write raises, and the relays. */
export interface PutContext {
    revision: number;
    relays: EmailRelay[];
}

// Before any read of the items, which parses them.
registerItemType(EMAIL_TYPE, {
    parse: parseStoredEntry,
    getVersionNumber: (item, revision) => toEntry(item)?.settingsRevision ?? revision
});

/**
 * The entry of a channel, from memory: `"unknown"` until the items are read in the current
 * installation of the keyring, then the entry or `null` for none.
 */
export function getEmailEntry(channelId: string): EmailEntry | null | "unknown" {
    const item = getItem(channelId);
    return item === "unknown" ? item : toEntry(item);
}

/**
 * The settings of a channel without any secret, and the version that a change names.
 *
 * @param isAccepted whether the credentials of an entry count as accepted now.
 * @throws NotificationError `not-found` for a channel that is not an email channel, and the code
 *         of the keyring's refusal.
 */
export async function getEmailView(
    channelId: string,
    isAccepted: (channelId: string, entry: EmailEntry) => boolean
): Promise<NotificationEmailView> {
    const { item, version } = await readItem(channelId, EMAIL_TYPE);
    const entry = toEntry(item);
    const common = { version, ...getEmailHostView() };
    if (!entry) {
        return { ...common, isSet: false, network: NO_LOCAL_RANGES, isAccepted: false };
    }
    return {
        ...common,
        isSet: true,
        server: entry.server,
        network: entry.network,
        signIn: toSignInView(entry.signIn),
        message: entry.message,
        changedAt: entry.changedAt,
        isAccepted: isAccepted(channelId, entry)
    };
}

/** What the host allows every email channel: the local network, the relays, backend scripts. */
export function getEmailHostView(): NotificationEmailHostView {
    return {
        isNetworkAllowed: isNetworkAllowed(),
        relays: getRelays(),
        runsBackendScripts: isScriptingEnabled()
    };
}

/**
 * Checks the body of a `PUT` of the settings route.
 *
 * @throws NotificationError `invalid-input` or `too-large`.
 */
export function parseEmailPut(body: unknown): { expected: string; change: EmailChange } {
    const fields = parseObject(body, PUT_FIELDS);
    return {
        expected: parseExpected(fields.expected),
        change: {
            server: fields.server === undefined ? undefined : parseServer(fields.server),
            network: fields.network === undefined ? undefined : parseAllowedNetwork(fields.network),
            signIn: fields.signIn === undefined ? undefined : parseSignIn(fields.signIn),
            message: fields.message === undefined ? undefined : parseMessage(fields.message)
        }
    };
}

/**
 * Checks the body of a `DELETE` of the settings route.
 *
 * @throws NotificationError `invalid-input`.
 */
export function parseEmailDelete(body: unknown): { expected: string } {
    return { expected: parseExpected(parseObject(body, [ "expected" ]).expected) };
}

/**
 * The entry after a `PUT`. With `server` the change replaces the whole entry and keeps nothing of
 * the stored one but the IDs of its recipient, when the recipient stays. Without `server` it edits
 * the stored entry, and refuses another recipient or another account.
 *
 * @throws NotificationError `not-found` without `server` where no entry is set,
 *         `address-required` without `server` for another recipient or account, and
 *         `invalid-input` for a replacement that lacks a part, or a sign-in that does not go
 *         with the mail server.
 */
export function applyEmailPut(
    current: EmailEntry | null,
    change: EmailChange,
    context: PutContext
): EmailEntry {
    const entry = change.server
        ? replaceEntry(current, change.server, change)
        : editEntry(current, change);
    const hasSignIn = entry.signIn.method !== "none";
    if (!isAllowedCombination({ ...entry, hasSignIn }, context.relays)) {
        throw new NotificationError("invalid-input");
    }
    return { ...entry, settingsRevision: context.revision + 1, isAccepted: undefined };
}

/**
 * Changes the entry of an email channel when `expected` is its version: writes the entry that
 * `change` returns, or removes it for `null`.
 *
 * @param addressChange whether the change replaced the destination: a request with `server`.
 * @throws NotificationError as `changeItem()` does.
 */
export async function changeEmailEntry(
    channelId: string,
    expected: string,
    change: (current: EmailEntry | null, revision: number) => EmailEntry | null,
    addressChange?: AddressChange
): Promise<EmailEntry | null> {
    const item = await changeItem(channelId, EMAIL_TYPE, expected, (current, revision) => {
        const entry = change(toEntry(current), revision);
        return entry && toStoredEntry(entry);
    }, addressChange);
    return toEntry(item);
}

/** The value of an item for an entry. */
export function toStoredEntry(entry: EmailEntry): Record<string, unknown> {
    return { v: 1, ...entry };
}

/** The email entry of an item, or `null` for an item of another type or none. */
export function toEntry(item: ChannelItem | null): EmailEntry | null {
    return item?.type === EMAIL_TYPE ? item.entry as EmailEntry | null : null;
}

/** Whether the host lets an email channel reach the local network. */
export function isNetworkAllowed() {
    return config.Notifications.allowLocalNetworkWebhooks;
}

/** The mail servers that the host names for mail without a sign-in. */
export function getRelays(): EmailRelay[] {
    return config.Notifications.mailRelaysWithoutSignIn.relays;
}

/** The code of a keyring whose items or counts cannot be read now. */
export function getKeyringCode(): NotificationErrorCode {
    const { state } = getKeyring().getStatus();
    if (state === "locked") {
        return "keyring-locked";
    }
    return state === "unavailable" ? "keyring-unavailable" : "internal";
}

function replaceEntry(
    current: EmailEntry | null,
    server: EmailServer,
    change: EmailChange
): EmailEntry {
    const { signIn, message = {} } = change;
    const { fromAddress, to } = message;
    if (!signIn || !fromAddress || !to) {
        throw new NotificationError("invalid-input");
    }
    const kept = current?.message.to === to ? current : null;
    return {
        server,
        network: change.network ?? NO_LOCAL_RANGES,
        signIn: toSignIn(signIn),
        message: {
            fromAddress,
            fromName: message.fromName || undefined,
            to,
            subjectLine: message.subjectLine ?? EMAIL_DEFAULT_SUBJECT_LINE
        },
        configurationId: kept?.configurationId ?? utils.randomString(16),
        changedAt: kept?.changedAt ?? dateUtils.utcNowDateTime(),
        messageIdDomain: kept?.messageIdDomain ?? getDomain(fromAddress),
        messageIdKey: kept?.messageIdKey ?? crypto.randomBytes(32).toString("base64"),
        settingsRevision: 0
    };
}

function editEntry(current: EmailEntry | null, change: EmailChange): EmailEntry {
    if (!current) {
        throw new NotificationError("not-found");
    }
    const { signIn, message } = change;
    const isOtherRecipient = message?.to !== undefined && message.to !== current.message.to;
    if (isOtherRecipient || (signIn && !isSameAccount(current.signIn, signIn))) {
        throw new NotificationError("address-required");
    }
    const password = signIn?.method === "password" ? signIn.password : undefined;
    return {
        ...current,
        network: change.network ?? current.network,
        signIn: password !== undefined && current.signIn.method === "password"
            ? { ...current.signIn, password }
            : current.signIn,
        message: {
            ...current.message,
            fromAddress: message?.fromAddress ?? current.message.fromAddress,
            fromName: message?.fromName === undefined
                ? current.message.fromName
                : message.fromName || undefined,
            subjectLine: message?.subjectLine ?? current.message.subjectLine
        }
    };
}

/**
 * The sign-in of a whole entry: a password one needs its password.
 *
 * @throws NotificationError `invalid-input` for a password sign-in without a password.
 */
function toSignIn(signIn: EmailSignInChange): EmailSignIn {
    if (signIn.method === "none") {
        return signIn;
    }
    if (!signIn.password) {
        throw new NotificationError("invalid-input");
    }
    return { method: "password", user: signIn.user, password: signIn.password };
}

/** Whether a sign-in of a request names the account of the stored one: its method and user. */
function isSameAccount(stored: EmailSignIn, requested: EmailSignInChange) {
    if (stored.method === "password" && requested.method === "password") {
        return stored.user === requested.user;
    }
    return stored.method === requested.method;
}

function toSignInView(signIn: EmailSignIn): EmailSignInView {
    return signIn.method === "none"
        ? signIn
        : { method: "password", user: signIn.user, hasPassword: signIn.password !== "" };
}

/** Parses the value of an item. One that fails its checks counts as no entry. */
function parseStoredEntry(stored: Record<string, unknown>): EmailEntry | null {
    try {
        const { configurationId, changedAt, messageIdDomain, messageIdKey } = stored;
        const { settingsRevision, isAccepted } = stored;
        const signIn = parseSignIn(stored.signIn);
        const message = parseMessage(stored.message);
        if (stored.v !== 1 || !message.fromAddress || !message.to
            || message.subjectLine === undefined
            || typeof configurationId !== "string" || typeof changedAt !== "string"
            || typeof messageIdDomain !== "string" || typeof messageIdKey !== "string"
            || !MESSAGE_ID_KEY.test(messageIdKey) || !Number.isInteger(settingsRevision)
            || (isAccepted !== undefined && typeof isAccepted !== "boolean")) {
            return null;
        }
        return {
            server: parseServer(stored.server),
            network: parseNetwork(stored.network),
            signIn: toSignIn(signIn),
            message: {
                fromAddress: message.fromAddress,
                fromName: message.fromName || undefined,
                to: message.to,
                subjectLine: message.subjectLine
            },
            configurationId,
            changedAt,
            messageIdDomain,
            messageIdKey,
            settingsRevision: settingsRevision as number,
            isAccepted
        };
    } catch {
        return null;
    }
}

/** The fields of an object, none but `allowed`. */
function parseObject(value: unknown, allowed: string[]): Record<string, unknown> {
    if (!isPlainObject(value) || Object.keys(value).some((field) => !allowed.includes(field))) {
        throw new NotificationError("invalid-input");
    }
    return value;
}

/** The version that the page read: an opaque text of the keyring's installation and a number. */
function parseExpected(value: unknown): string {
    if (!isVersion(value)) {
        throw new NotificationError("invalid-input");
    }
    return value;
}

/** A host in its one form, a port, and one of the securities. */
function parseServer(value: unknown): EmailServer {
    const { host, port, security } = parseObject(value, [ "host", "port", "security" ]);
    const normalized = normalizeHost(parseText(host, NAME_INPUT_MAX_BYTES));
    if (!normalized || !isPort(port) || !isSecurity(security)) {
        throw new NotificationError("invalid-input");
    }
    return { host: normalized, port, security };
}

function isSecurity(value: unknown): value is EmailServer["security"] {
    return (EMAIL_SECURITIES as readonly unknown[]).includes(value);
}

function parseNetwork(value: unknown): EmailNetwork {
    const { allowPrivate, allowLoopback } = parseObject(value, [ "allowPrivate", "allowLoopback" ]);
    if (typeof allowPrivate !== "boolean" || typeof allowLoopback !== "boolean") {
        throw new NotificationError("invalid-input");
    }
    return { allowPrivate, allowLoopback };
}

/** A network setting of a request. With the host's switch off, only public addresses. */
function parseAllowedNetwork(value: unknown): EmailNetwork {
    const network = parseNetwork(value);
    if (!isNetworkAllowed() && (network.allowPrivate || network.allowLoopback)) {
        throw new NotificationError("invalid-input");
    }
    return network;
}

/** No sign-in, or a user name and an optional password, neither with a control character. */
function parseSignIn(value: unknown): EmailSignInChange {
    if (isPlainObject(value) && value.method === "none") {
        parseObject(value, [ "method" ]);
        return { method: "none" };
    }
    const { method, user, password } = parseObject(value, [ "method", "user", "password" ]);
    if (method !== "password") {
        throw new NotificationError("invalid-input");
    }
    return {
        method,
        user: parseCredential(user, EMAIL_USER_MAX_BYTES),
        password: password === undefined
            ? undefined
            : parseCredential(password, EMAIL_PASSWORD_MAX_BYTES)
    };
}

/** The parts of the message that a request sets, each in its one form. */
function parseMessage(value: unknown): Partial<EmailMessageSettings> {
    const { fromAddress, fromName, to, subjectLine } = parseObject(value, MESSAGE_FIELDS);
    const message: Partial<EmailMessageSettings> = {};
    if (fromAddress !== undefined) {
        message.fromAddress = parseAddress(fromAddress);
    }
    if (to !== undefined) {
        message.to = parseAddress(to);
    }
    if (fromName !== undefined) {
        message.fromName = parseLine(fromName);
    }
    if (subjectLine !== undefined) {
        message.subjectLine = parseLine(subjectLine);
        if (!message.subjectLine.trim()) {
            throw new NotificationError("invalid-input");
        }
    }
    return message;
}

function parseAddress(value: unknown): string {
    const address = normalizeAddress(parseText(value, NAME_INPUT_MAX_BYTES));
    if (!address) {
        throw new NotificationError("invalid-input");
    }
    return address;
}

/** A user name or a password: not empty, no control character. */
function parseCredential(value: unknown, maxBytes: number): string {
    const text = parseText(value, maxBytes);
    if (!text || CONTROL_CHARACTER.test(text)) {
        throw new NotificationError("invalid-input");
    }
    return text;
}

/** One line of up to 100 characters: the sender name and the subject line. */
function parseLine(value: unknown): string {
    if (typeof value !== "string") {
        throw new NotificationError("invalid-input");
    }
    if ([ ...value ].length > EMAIL_LINE_MAX_LENGTH) {
        throw new NotificationError("too-large");
    }
    if (CONTROL_CHARACTER.test(value)) {
        throw new NotificationError("invalid-input");
    }
    return value;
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
