/**
 * @module
 *
 * The email channel type: the mail settings of a channel as its routes show and change them, the
 * answer of a check, the state of a sign-in with OAuth 2.0, and the limits of the settings. The
 * settings stay in the keyring of the forwarding instance, and none of them syncs.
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

/** The providers of a sign-in with OAuth 2.0. */
export const EMAIL_OAUTH_PROVIDERS = [ "google", "microsoft" ] as const;
export type EmailOAuthProvider = typeof EMAIL_OAUTH_PROVIDERS[number];

/** The mail servers of each provider, the only ones that its tokens go to. */
export const EMAIL_OAUTH_SERVERS: Record<EmailOAuthProvider, EmailServer[]> = {
    google: [
        { host: "smtp.gmail.com", port: 465, security: "tls" },
        { host: "smtp.gmail.com", port: 587, security: "starttls" }
    ],
    microsoft: [
        { host: "smtp.office365.com", port: 587, security: "starttls" },
        { host: "smtp-mail.outlook.com", port: 587, security: "starttls" }
    ]
};

/** The tenant of a Microsoft sign-in that names none: personal and work accounts. */
export const EMAIL_DEFAULT_TENANT = "common";

/** The sign-in of an email channel, as the view shows it: never its secret. */
export type EmailSignInView =
    | { method: "none" }
    | { method: "password"; user: string; hasPassword: boolean }
    | EmailOAuthSignInView;

/** A sign-in with OAuth 2.0, as the view shows it: never the client secret or a token. */
export interface EmailOAuthSignInView {
    method: "oauth2";
    provider: EmailOAuthProvider;
    user: string;
    clientId: string;
    /** Microsoft only. Absent for {@link EMAIL_DEFAULT_TENANT}. */
    tenant?: string;
    hasClientSecret: boolean;
    /** Whether tokens are stored that the provider has not refused. */
    isSignedIn: boolean;
    /** Whether the provider refused the stored refresh token, so the channel signs in again. */
    isRefused: boolean;
    /** When the stored tokens were obtained. */
    signedInAt?: string;
}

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

/**
 * The sign-in of a `PUT`. A password or a client secret is sent only to set it or to change it,
 * and a new client secret drops the tokens.
 */
export type EmailSignInRequest =
    | { method: "none" }
    | { method: "password"; user: string; password?: string }
    | {
        method: "oauth2";
        provider: EmailOAuthProvider;
        user: string;
        clientId: string;
        clientSecret?: string;
        /** Microsoft only: {@link EMAIL_DEFAULT_TENANT} by default. */
        tenant?: string;
    };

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

/** Why a sign-in with OAuth 2.0 failed. */
export const EMAIL_SIGN_IN_FAILURES = [
    /** The user declined at the provider. */
    "declined",
    /** The sign-in was not completed in time, or its device code expired. */
    "expired",
    /** The provider answered without a refresh token. */
    "no-refresh-token",
    /** The mail server refused the token: another account, or one without SMTP sign-in. */
    "account",
    /** The mail server did not answer the check of the token, so nothing was stored. */
    "unverified",
    /** The limits of this device left the check of the token no room. */
    "limit",
    /** The provider refused the code, or answered outside the protocol. */
    "exchange",
    /** The provider could not be reached. */
    "network",
    /** The keyring did not take the tokens. */
    "keyring"
] as const;
export type EmailSignInFailure = typeof EMAIL_SIGN_IN_FAILURES[number];

/**
 * How a sign-in reaches the provider: a redirect to a listener of the desktop app on this
 * machine, a code that the user enters at the provider, or a redirect to the server's callback.
 */
export type EmailSignInFlow = "loopback" | "device" | "redirect";

/** The path of the callback of a sign-in by redirect, below the path that serves the page. */
export const EMAIL_OAUTH_CALLBACK_PATH = "/api/notification-channels/oauth/callback";
/** The length of the path that serves the page, in a redirect address. */
export const EMAIL_REDIRECT_PATH_MAX_LENGTH = 200;

/**
 * `POST /api/notification-channels/:channelId/email/oauth`. The redirect address of a sign-in by
 * redirect is the request's `Origin`, then `path`, then {@link EMAIL_OAUTH_CALLBACK_PATH}.
 */
export interface NotificationEmailOAuthStartRequest {
    /** The path that serves the page: `""` at the root of the host, `/trilium` below one. */
    path?: string;
}

/** A device code as the dialog shows it: only what passed the checks of the backend. */
export interface EmailDeviceCode {
    /** An `https` address of the provider's own list, or the provider's constant address. */
    verificationUri: string;
    /** Letters, digits and `-`, 20 characters at most. */
    userCode: string;
    /** When the code expires. */
    expiresAt: string;
}

/**
 * `GET`, `POST` and `DELETE .../email/oauth/pending`: the sign-in of a channel. A failure stays
 * until the next sign-in or a change of the settings, and is forgotten at a restart.
 */
export type NotificationEmailOAuthState =
    | { status: "none" }
    | {
        status: "pending";
        flow: EmailSignInFlow;
        /** Whether the tokens arrived and the mail server checks them. */
        isChecking: boolean;
        /** For the device flow. */
        device?: EmailDeviceCode;
        /** For the redirect flow: the provider's page, which the dialog opens in a new tab. */
        authorizationUrl?: string;
    }
    | { status: "signed-in"; signedInAt: string }
    | {
        status: "failed";
        failure: EmailSignInFailure;
        /** The SMTP status of a refused check, with the enhanced status if sent. */
        smtpStatus?: string;
    };

/** The subject line of a channel that sets none. */
export const EMAIL_DEFAULT_SUBJECT_LINE = "Trilium Notes";
/** The length of a host, in ASCII form. */
export const EMAIL_HOST_MAX_LENGTH = 253;
/** The length of an email address, which is ASCII. */
export const EMAIL_ADDRESS_MAX_LENGTH = 254;
/** The size of a user name, in bytes of UTF-8. */
export const EMAIL_USER_MAX_BYTES = 320;
/** The size of a password and of a client secret, in bytes of UTF-8. */
export const EMAIL_PASSWORD_MAX_BYTES = 4 * 1024;
/** The length of a client ID and of a tenant. */
export const EMAIL_CLIENT_ID_MAX_LENGTH = 256;
/** The length of the sender name and of the subject line, each one line. */
export const EMAIL_LINE_MAX_LENGTH = 100;
/** The relays that the host can name for mail without a sign-in. */
export const EMAIL_MAX_RELAYS = 10;
