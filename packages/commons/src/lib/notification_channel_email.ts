/**
 * @module
 *
 * The email channel type: the mail settings of a channel as its routes show and change them, the
 * answer of a check, and the limits of the settings. The settings stay in the keyring of the
 * forwarding instance, and none of them syncs.
 */
import type { NotificationDeliveryErrorCode } from "./notification_channels.js";

/** How a connection to a mail server is secured: TLS from the first byte, STARTTLS, or not. */
export const EMAIL_SECURITIES = [ "tls", "starttls", "none" ] as const;
export type EmailSecurity = typeof EMAIL_SECURITIES[number];

/** The port of each security, as the dialog offers it first. */
export const EMAIL_DEFAULT_PORTS: Record<EmailSecurity, number> = {
    tls: 465,
    starttls: 587,
    none: 25
};

/** The mail server of an email channel. */
export interface EmailServer {
    /** A DNS name in lower case and in ASCII form, or an IP literal in its one form. */
    host: string;
    port: number;
    security: EmailSecurity;
}

/** A mail server that the host names for mail without a sign-in. */
export interface EmailRelay {
    host: string;
    port: number;
}

/** The local ranges that the mail server can be in, beside public addresses. */
export interface EmailNetwork {
    /** RFC 1918, unique-local and carrier-grade NAT addresses. */
    allowPrivate: boolean;
    /** Loopback addresses: this machine. */
    allowLoopback: boolean;
}

/** The sender, the recipient and the subject line of an email channel. */
export interface EmailMessageSettings {
    fromAddress: string;
    fromName?: string;
    to: string;
    subjectLine: string;
}

/** The sign-in of an email channel, as the view shows it: never its secret. */
export type EmailSignInView =
    | { method: "none" }
    | { method: "password"; user: string; hasPassword: boolean };

/**
 * `GET /api/notification-channels/email-host`: what the host allows every email channel, which a
 * dialog reads before the channel exists.
 */
export interface NotificationEmailHostView {
    /** Whether the host lets an email channel reach the local network. */
    isNetworkAllowed: boolean;
    /** The mail servers that the host names for mail without a sign-in. */
    relays: EmailRelay[];
    /** Whether the forwarding instance runs backend scripts, which can read the credentials. */
    runsBackendScripts: boolean;
}

/** `GET /api/notification-channels/:channelId/email`: the mail settings without any secret. */
export interface NotificationEmailView extends NotificationEmailHostView {
    isSet: boolean;
    /**
     * The version that a change passes as `expected`: an opaque text of the keyring's
     * installation and the revision of the last change of the settings, so that a token refresh
     * keeps it and a restore or a reset of the keyring changes it.
     */
    version: string;
    server?: EmailServer;
    network: EmailNetwork;
    signIn?: EmailSignInView;
    message?: EmailMessageSettings;
    /** When the recipient last changed. */
    changedAt?: string;
    /** Whether a mail server accepted the credentials and has not refused them since. */
    isAccepted: boolean;
}

/** The sign-in of a `PUT`. A password is sent only to set it or to change it. */
export type EmailSignInRequest =
    | { method: "none" }
    | { method: "password"; user: string; password?: string };

/**
 * `PUT /api/notification-channels/:channelId/email`, with the signed-in session. With `server` it
 * replaces the whole entry, and then needs `signIn` with its password and `message` with the
 * sender and the recipient. Without `server` it edits the stored entry: the local network, the
 * sender, the subject line and the password of the same account. Another recipient or another
 * account without `server` is refused with `address-required`.
 */
export interface NotificationEmailPutRequest {
    server?: EmailServer;
    network?: EmailNetwork;
    signIn?: EmailSignInRequest;
    /** `fromName: ""` removes the sender name. */
    message?: Partial<EmailMessageSettings>;
    /** The version that the page read. Another one is refused with 409. */
    expected: string;
}

/** `DELETE /api/notification-channels/:channelId/email`. */
export interface NotificationEmailDeleteRequest {
    expected: string;
}

/**
 * `POST /api/notification-channels/:channelId/email/check`: a sign-in with the stored settings,
 * which sends nothing. Answers with status 200.
 */
export interface NotificationEmailCheckResponse {
    code: "ok" | NotificationDeliveryErrorCode;
    /** The SMTP status of a failure, with the enhanced status if sent: `535 5.7.8`. */
    smtpStatus?: string;
}

/** The subject line of a channel that sets none. */
export const EMAIL_DEFAULT_SUBJECT_LINE = "Trilium Notes";
/** The length of a host, in ASCII form. */
export const EMAIL_HOST_MAX_LENGTH = 253;
/** The length of an email address, which is ASCII. */
export const EMAIL_ADDRESS_MAX_LENGTH = 254;
/** The size of a user name, in bytes of UTF-8. */
export const EMAIL_USER_MAX_BYTES = 320;
/** The size of a password, in bytes of UTF-8. */
export const EMAIL_PASSWORD_MAX_BYTES = 4 * 1024;
/** The length of the sender name and of the subject line, each one line. */
export const EMAIL_LINE_MAX_LENGTH = 100;
/** The relays that the host can name for mail without a sign-in. */
export const EMAIL_MAX_RELAYS = 10;
