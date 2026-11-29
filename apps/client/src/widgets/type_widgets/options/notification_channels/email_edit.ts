/**
 * @module
 *
 * The mail settings of an email channel as the dialog edits them: the fields of a view, the moves
 * between providers, securities and sign-in methods, and the change that a save sends. A new mail
 * server, account or recipient replaces the whole entry, so its password is typed again.
 */
import type {
    EmailMessageSettings, EmailNetwork, EmailRelay, EmailSecurity, EmailServer, EmailSignInView,
    NotificationEmailPutRequest, NotificationEmailView
} from "@triliumnext/commons";
import {
    EMAIL_DEFAULT_PORTS, EMAIL_DEFAULT_SUBJECT_LINE, EMAIL_SECURITIES
} from "@triliumnext/commons/src/lib/notification_channel_email.js";

/** The sign-in methods of the dialog. */
export type EmailMethod = EmailSignInView["method"];

/** What a save changes of the mail settings, without the version. */
export type EmailChange = Omit<NotificationEmailPutRequest, "expected">;

/** The mail settings as typed in the fields of the dialog. The page never reads a password. */
export interface EmailEdit {
    host: string;
    /** The text of the port box. */
    port: string;
    security: EmailSecurity;
    network: EmailNetwork;
    method: EmailMethod;
    user: string;
    /** A new password, or empty to keep the stored one. */
    password: string;
    fromAddress: string;
    fromName: string;
    to: string;
    subjectLine: string;
}

/** A provider whose mail server the dialog fills in. */
export interface EmailPreset {
    name: string;
    server: EmailServer;
}

/** The provider of a mail server that the user types in. */
export const CUSTOM_PRESET = "custom";
export const EMAIL_PRESETS: EmailPreset[] = [
    { name: "gmail", server: { host: "smtp.gmail.com", port: 465, security: "tls" } },
    {
        name: "microsoft365",
        server: { host: "smtp.office365.com", port: 587, security: "starttls" }
    },
    { name: "outlook", server: { host: "smtp-mail.outlook.com", port: 587, security: "starttls" } }
];

/** The settings of a view that has them. */
interface StoredSettings {
    server: EmailServer;
    network: EmailNetwork;
    signIn: EmailSignInView;
    message: EmailMessageSettings;
}

const NO_LOCAL_NETWORK: EmailNetwork = { allowPrivate: false, allowLoopback: false };
const NEW_SERVER: EmailServer = { host: "", port: EMAIL_DEFAULT_PORTS.tls, security: "tls" };

/** The fields of a view: its settings, or those of a channel without settings. */
export function getInitialEdit(view: NotificationEmailView | undefined): EmailEdit {
    const server = view?.server ?? NEW_SERVER;
    const signIn = view?.signIn;
    const message = view?.message;
    return {
        host: server.host,
        port: String(server.port),
        security: server.security,
        network: view?.network ?? NO_LOCAL_NETWORK,
        method: signIn?.method ?? "password",
        user: signIn?.method === "password" ? signIn.user : "",
        password: "",
        fromAddress: message?.fromAddress ?? "",
        fromName: message?.fromName ?? "",
        to: message?.to ?? "",
        subjectLine: message?.subjectLine ?? EMAIL_DEFAULT_SUBJECT_LINE
    };
}

/**
 * Whether a save replaces the whole entry: for a channel without settings, and for another mail
 * server, sign-in method, account or recipient.
 */
export function isReplacement(edit: EmailEdit, view: NotificationEmailView | undefined) {
    const stored = getStored(view);
    return !stored || isOtherDestination(edit, stored);
}

/**
 * The change that a save sends, or `null` when it sends none. A replacement sends the whole entry
 * with the password; an edit sends what changed of the local network, the password, the sender
 * and the subject line.
 *
 * @param isNetworkAllowed whether the host lets an email channel reach the local network.
 */
export function getEmailChange(
    edit: EmailEdit,
    view: NotificationEmailView | undefined,
    isNetworkAllowed: boolean
): EmailChange | null {
    const stored = getStored(view);
    if (!stored || isOtherDestination(edit, stored)) {
        return getReplacement(edit, isNetworkAllowed ? edit.network : NO_LOCAL_NETWORK);
    }

    const change: EmailChange = {};
    // The fields of the local network show only where the host allows it.
    if (isNetworkAllowed && edit.method === "password"
        && !isSameNetwork(edit.network, stored.network)) {
        change.network = edit.network;
    }
    if (stored.signIn.method === "password" && edit.password) {
        change.signIn = { method: "password", user: stored.signIn.user, password: edit.password };
    }
    const message = getMessageChange(edit, stored.message);
    if (message) {
        change.message = message;
    }
    return Object.keys(change).length > 0 ? change : null;
}

/** Whether a change concerns what a check signs in with: the mail server or the sign-in. */
export function isCheckNeeded(change: EmailChange) {
    return change.server !== undefined || change.network !== undefined
        || change.signIn !== undefined;
}

/** The provider whose mail server the host names, or {@link CUSTOM_PRESET}. */
export function getPresetName(host: string) {
    return EMAIL_PRESETS.find(({ server }) => server.host === normalizeHost(host))?.name
        ?? CUSTOM_PRESET;
}

/** The mail server of a provider, or an empty host for one that the user types in. */
export function withPreset(edit: EmailEdit, name: string): EmailEdit {
    const preset = EMAIL_PRESETS.find((candidate) => candidate.name === name);
    if (!preset) {
        return { ...edit, host: "" };
    }
    const { host, port, security } = preset.server;
    return { ...edit, host, port: String(port), security };
}

/** The securities of a sign-in method: no encryption only without a sign-in. */
export function getSecurities(method: EmailMethod): EmailSecurity[] {
    return EMAIL_SECURITIES.filter((security) => method === "none" || security !== "none");
}

/**
 * Another security. The port follows it while it is the usual port of the last one, except at a
 * relay, whose port the host names.
 */
export function withSecurity(edit: EmailEdit, security: EmailSecurity): EmailEdit {
    const isUsualPort = edit.method !== "none"
        && (!edit.port || edit.port === String(EMAIL_DEFAULT_PORTS[edit.security]));
    const port = isUsualPort ? String(EMAIL_DEFAULT_PORTS[security]) : edit.port;
    return { ...edit, security, port };
}

/**
 * Another sign-in method. Without a sign-in the mail goes through a relay that the host names,
 * the current server where it is one; a password needs encryption.
 */
export function withMethod(edit: EmailEdit, method: EmailMethod, relays: EmailRelay[]): EmailEdit {
    if (method === "password") {
        const next: EmailEdit = { ...edit, method };
        return edit.security === "none" ? withSecurity(next, "tls") : next;
    }
    const relay = relays.find((candidate) => isAt(candidate, edit)) ?? relays.at(0);
    return relay
        ? { ...edit, method, host: relay.host, port: String(relay.port) }
        : { ...edit, method };
}

/** The relay of a choice, which {@link formatServer} names, or the fields as they are. */
export function withRelay(edit: EmailEdit, relays: EmailRelay[], choice: string): EmailEdit {
    const relay = relays.find(({ host, port }) => formatServer(host, port) === choice);
    return relay ? { ...edit, host: relay.host, port: String(relay.port) } : edit;
}

/** A host and a port as the dialog lists a relay, with an IPv6 address in brackets. */
export function formatServer(host: string, port: number | string) {
    return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

function getStored(view: NotificationEmailView | undefined): StoredSettings | null {
    if (!view?.server || !view.signIn || !view.message) {
        return null;
    }
    const { server, network, signIn, message } = view;
    return { server, network, signIn, message };
}

/** Whether the fields differ from the stored mail server, sign-in method, account or recipient. */
function isOtherDestination(edit: EmailEdit, { server, signIn, message }: StoredSettings) {
    return normalizeHost(edit.host) !== server.host
        || Number(edit.port) !== server.port
        || edit.security !== server.security
        || edit.method !== signIn.method
        || (signIn.method === "password" && edit.user.trim() !== signIn.user)
        || normalizeAddress(edit.to) !== message.to;
}

function getReplacement(edit: EmailEdit, network: EmailNetwork): EmailChange {
    const server = { host: edit.host.trim(), port: Number(edit.port), security: edit.security };
    const message = {
        fromAddress: edit.fromAddress.trim(),
        fromName: edit.fromName.trim(),
        to: edit.to.trim(),
        subjectLine: edit.subjectLine.trim()
    };
    if (edit.method === "none") {
        return { server, signIn: { method: "none" }, message };
    }
    return {
        server,
        network,
        signIn: { method: "password", user: edit.user.trim(), password: edit.password },
        message
    };
}

/** What changed of the sender and the subject line, or `null`. */
function getMessageChange(edit: EmailEdit, stored: EmailMessageSettings) {
    const change: Partial<EmailMessageSettings> = {};
    if (normalizeAddress(edit.fromAddress) !== stored.fromAddress) {
        change.fromAddress = edit.fromAddress.trim();
    }
    const fromName = edit.fromName.trim();
    if (fromName !== (stored.fromName ?? "")) {
        change.fromName = fromName;
    }
    const subjectLine = edit.subjectLine.trim();
    if (subjectLine !== stored.subjectLine) {
        change.subjectLine = subjectLine;
    }
    return Object.keys(change).length > 0 ? change : null;
}

function isSameNetwork(a: EmailNetwork, b: EmailNetwork) {
    return a.allowPrivate === b.allowPrivate && a.allowLoopback === b.allowLoopback;
}

function isAt(relay: EmailRelay, edit: EmailEdit) {
    return relay.host === normalizeHost(edit.host) && String(relay.port) === edit.port;
}

/** A host as the server compares it: in lower case, without spaces around it. */
function normalizeHost(host: string) {
    return host.trim().toLowerCase();
}

/** An address as the server compares it, with its domain in lower case. */
function normalizeAddress(address: string) {
    const trimmed = address.trim();
    const at = trimmed.lastIndexOf("@");
    return trimmed.slice(0, at + 1) + trimmed.slice(at + 1).toLowerCase();
}
