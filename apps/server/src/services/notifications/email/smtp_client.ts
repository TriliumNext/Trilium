/**
 * @module
 *
 * The SMTP sessions of the email channels, over a socket that Trilium opens: the host is resolved
 * once and checked under the policy, the connection goes to the checked addresses, and nodemailer
 * receives the connected socket. Errors are mapped to delivery codes by their fields, never by a
 * text of the server, and the end of a sign-in is told apart from every other end. This module
 * imports neither Express, nor the keyring, nor Becca.
 */
import type { EmailServer } from "@triliumnext/commons";
import { ChannelSendError } from "@triliumnext/core/src/services/notifications/channels/types.js";
import net from "net";
import type { SendMailOptions, SMTPTransportOptions, Transporter } from "nodemailer";

import {
    createPinnedLookup,
    type LocalRanges,
    resolveDestination,
    SafeFetchRefusal
} from "../../safe_fetch.js";
import type { MailContent } from "./message.js";
import { isAllowedOnAddresses } from "./policy.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Resolving the host and opening the connection take this long at most. */
const CONNECT_TIMEOUT_MS = 10 * SECOND;
const GREETING_TIMEOUT_MS = 10 * SECOND;
/** The silence of the server that ends a session. */
const SOCKET_TIMEOUT_MS = 15 * SECOND;
/** What nodemailer buffers of a reply that has not ended. */
const MAX_RESPONSE_SIZE = 64 * 1024;
/**
 * The name of the greeting, which a mail server writes into a `Received` header: nodemailer's own
 * for a machine without a full domain name, which names neither the machine nor its network.
 */
export const GREETING_NAME = "[127.0.0.1]";
/** The hold of a channel after a server that cannot be reached, or a 4xx status. */
const TRANSIENT_HOLD_MS = 5 * MINUTE;
/** The codes of a failed TLS handshake or a certificate that is not valid for the host. */
const TLS_ERROR =
    /^(?:ERR_TLS_|ERR_SSL_|ERR_OSSL_|CERT_|UNABLE_TO_|SELF_SIGNED_|DEPTH_ZERO_|HOSTNAME_)/;
/** The SMTP status of a reply, with its enhanced status: `535 5.7.8`. */
const SMTP_STATUS = /^(\d{3})(?:[ -](\d\.\d{1,3}\.\d{1,3})(?=\s|$))?/;

/** Where a session connects: the mail server, and the local ranges that its addresses can be in. */
export interface SmtpDestination {
    server: EmailServer;
    localRanges: LocalRanges;
}

/** The sign-in of a session: a password, or an access token of OAuth 2.0 with XOAUTH2. */
export type SmtpSignIn =
    | { method: "password"; user: string; password: string }
    | OAuthSmtpSignIn;

export interface OAuthSmtpSignIn {
    method: "oauth2";
    user: string;
    accessToken: string;
    /**
     * Gives another token after the mail server refused one on the connection, or rejects, which
     * ends the sign-in with that refusal. nodemailer asks once at most.
     */
    renew(): Promise<string>;
}

/**
 * How the sign-in of a session ended: `accepted` and `refused` by the mail server; `answered` by
 * a reply that is neither, such as a 4xx status; `unanswered` by silence, a closed connection or
 * a deadline; `before` by a failure before the sign-in; `none` for a session without one.
 */
export type SignInEnd = "none" | "accepted" | "refused" | "answered" | "unanswered" | "before";

/** The end of a session: its failure, if any, and how its sign-in ended. */
export interface SmtpOutcome {
    error: ChannelSendError | null;
    signIn: SignInEnd;
}

/**
 * Options that only specs set: the authorities of their own certificates, shorter timeouts, and
 * the scripted servers that answer for the name of a mail server, such as a provider's.
 */
export interface SpecOptions {
    ca?: string[];
    connectTimeoutMs?: number;
    greetingTimeoutMs?: number;
    socketTimeoutMs?: number;
    hosts?: Record<string, { address: string; port: number }>;
}

/** The fields of a nodemailer error that the mapping reads. */
interface NodemailerError {
    code?: string;
    originalCode?: string;
    responseCode?: number;
    response?: string;
    permanent?: boolean;
    timeoutType?: string;
}

let specOptions: SpecOptions = {};

/**
 * Resolves the host once, checks its addresses under the policy, and connects to them.
 *
 * @throws ChannelSendError `refused-destination` for an address that the policy refuses;
 *         `network`, deferred, for a host that does not resolve or a connection that does not come
 *         about within ten seconds; `timeout` when `signal` aborts.
 */
export function connect(destination: SmtpDestination, signal: AbortSignal): Promise<net.Socket> {
    const { server, localRanges } = destination;
    return new Promise((resolve, reject) => {
        let socket: net.Socket | null = null;
        let isDone = false;
        const finish = (result: ChannelSendError | net.Socket) => {
            if (isDone) {
                return;
            }
            isDone = true;
            clearTimeout(timer);
            signal.removeEventListener("abort", onAbort);
            if (result instanceof net.Socket) {
                resolve(result);
            } else {
                socket?.destroy();
                reject(result);
            }
        };
        const onAbort = () => finish(new ChannelSendError("timeout"));
        const timer = setTimeout(() => finish(unreachable()),
            specOptions.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
        signal.addEventListener("abort", onAbort, { once: true });
        if (signal.aborted) {
            onAbort();
            return;
        }

        const scripted = specOptions.hosts?.[server.host];
        const resolved = scripted
            ? Promise.resolve([ { address: scripted.address, family: 4 } ])
            : resolveDestination(server.host, { localRanges });
        resolved.then((addresses) => {
            if (isDone) {
                return;
            }
            if (!isAllowedOnAddresses(addresses, server)) {
                finish(new ChannelSendError("refused-destination"));
                return;
            }
            const opened = net.connect({
                host: server.host,
                port: scripted?.port ?? server.port,
                lookup: createPinnedLookup(addresses) as never,
                autoSelectFamily: true
            });
            socket = opened;
            // An error before nodemailer has the socket must not escape as an uncaught one.
            opened.on("error", () => finish(unreachable()));
            opened.once("connect", () => finish(opened));
        }, (e: unknown) => {
            finish(e instanceof SafeFetchRefusal
                ? new ChannelSendError("refused-destination")
                : unreachable());
        });
    });
}

/**
 * Sends a mail over a connected socket: TLS by the security of the server, then the sign-in,
 * then the message. The socket is destroyed when the session ends, and when `signal` aborts.
 */
export async function sendMail(
    socket: net.Socket,
    server: EmailServer,
    signIn: SmtpSignIn | null,
    mail: MailContent,
    signal: AbortSignal
): Promise<SmtpOutcome> {
    const renewal = { isTokenRefused: false };
    let transport: Transporter | null = null;
    try {
        transport = await createTransport(getTransportOptions(socket, server, signIn, renewal));
        await transport.sendMail(getMailOptions(mail, signal));
        return { error: null, signIn: signIn ? "accepted" : "none" };
    } catch (e) {
        return toOutcome(e, signIn !== null, renewal.isTokenRefused);
    } finally {
        transport?.close();
        socket.destroy();
    }
}

/**
 * Connects and signs in over a connected socket, and sends nothing. At `deadlineMs` the socket is
 * destroyed and the check ends as `timeout`, since nodemailer's `verify()` has no signal.
 */
export async function verify(
    socket: net.Socket,
    server: EmailServer,
    signIn: SmtpSignIn | null,
    deadlineMs: number
): Promise<SmtpOutcome> {
    let isLate = false;
    const timer = setTimeout(() => {
        isLate = true;
        socket.destroy();
    }, Math.max(0, deadlineMs - Date.now()));
    const renewal = { isTokenRefused: false };
    let transport: Transporter | null = null;
    try {
        transport = await createTransport(getTransportOptions(socket, server, signIn, renewal));
        await transport.verify();
        return { error: null, signIn: signIn ? "accepted" : "none" };
    } catch (e) {
        if (isLate) {
            return {
                error: new ChannelSendError("timeout"),
                signIn: signIn ? "unanswered" : "none"
            };
        }
        return toOutcome(e, signIn !== null, renewal.isTokenRefused);
    } finally {
        clearTimeout(timer);
        transport?.close();
        socket.destroy();
    }
}

/**
 * The options of a transport for one session over a given socket: 3.8 of the plan.
 *
 * @param renewal set when nodemailer asks for another token: the server refused one.
 */
export function getTransportOptions(
    socket: net.Socket,
    server: EmailServer,
    signIn: SmtpSignIn | null,
    renewal: { isTokenRefused: boolean } = { isTokenRefused: false }
): SMTPTransportOptions {
    return {
        host: server.host,
        port: server.port,
        secure: server.security === "tls",
        requireTLS: server.security === "starttls",
        ignoreTLS: server.security === "none",
        tls: {
            rejectUnauthorized: true,
            minVersion: "TLSv1.2",
            ...(specOptions.ca ? { ca: specOptions.ca } : {})
        },
        auth: signIn ? getAuth(signIn, renewal) : undefined,
        forceAuth: signIn !== null,
        name: GREETING_NAME,
        greetingTimeout: specOptions.greetingTimeoutMs ?? GREETING_TIMEOUT_MS,
        socketTimeout: specOptions.socketTimeoutMs ?? SOCKET_TIMEOUT_MS,
        socketCloseTimeout: 0,
        maxResponseSize: MAX_RESPONSE_SIZE,
        disableFileAccess: true,
        disableUrlAccess: true,
        logger: false,
        debug: false,
        getSocket: (_options, callback) => callback(null, { connection: socket })
    };
}

/**
 * The message of a mail: addresses as objects and an explicit envelope, so that nodemailer parses
 * no address list from a string, and no content from a path or a URL.
 */
export function getMailOptions(mail: MailContent, signal: AbortSignal): SendMailOptions {
    return {
        from: { name: mail.fromName, address: mail.fromAddress },
        to: { name: "", address: mail.to },
        envelope: {
            from: { name: "", address: mail.fromAddress },
            to: [ { name: "", address: mail.to } ]
        },
        subject: mail.subject,
        text: mail.text,
        messageId: mail.messageId,
        date: mail.date,
        headers: { "Auto-Submitted": "auto-generated" },
        disableFileAccess: true,
        disableUrlAccess: true,
        signal
    };
}

/**
 * Maps an error of nodemailer to a delivery code by its fields, with how the sign-in ended.
 * Neither `message` nor `response` is passed on: they hold the text of the server.
 *
 * @param isTokenRefused whether the server refused a token, after which a sign-in that ends with
 *        the error of the provision callback ends as refused.
 */
export function toOutcome(error: unknown, hasSignIn: boolean, isTokenRefused = false): SmtpOutcome {
    const { code, originalCode, responseCode, response, permanent, timeoutType }
        = (error ?? {}) as NodemailerError;
    const smtpStatus = getSmtpStatus(response);
    const end = (failure: ChannelSendError, signIn: SignInEnd): SmtpOutcome =>
        ({ error: failure, signIn: hasSignIn ? signIn : "none" });

    if (code === "ETLS" || (code === "ESOCKET" && TLS_ERROR.test(originalCode ?? ""))) {
        return end(new ChannelSendError("tls"), "before");
    }
    if (code === "EAUTH" && responseCode !== undefined && responseCode >= 500) {
        return end(new ChannelSendError("auth", { smtpStatus }), "refused");
    }
    if (code === "EAUTH" && responseCode === undefined) {
        return end(new ChannelSendError("auth"), isTokenRefused ? "refused" : "before");
    }
    if (code === "EENVELOPE" || code === "EMESSAGE") {
        return end(toStatusError(smtpStatus, responseCode, permanent), "accepted");
    }
    if (code === "ETIMEDOUT" || code === "EABORT") {
        const isSilence = code === "EABORT" || timeoutType === "SOCKET_TIMEOUT";
        return end(new ChannelSendError("timeout"), isSilence ? "unanswered" : "before");
    }
    if (responseCode !== undefined && responseCode >= 400) {
        return end(toStatusError(smtpStatus, responseCode, false), "answered");
    }
    return end(new ChannelSendError("network"), code === "EPROTOCOL" ? "answered" : "unanswered");
}

/** Sets the options that only specs set, or clears them with `{}`. */
export function setSpecOptions(options: SpecOptions) {
    specOptions = options;
}

async function createTransport(options: SMTPTransportOptions): Promise<Transporter> {
    // Read through the interop: the ESM build has `default`, a CommonJS one can lack it.
    const nodemailer = await import("nodemailer");
    /* v8 ignore next -- specs load the ESM build, which always has `default` */
    const { createTransport: create } = nodemailer.default ?? nodemailer;
    return create(options);
}

/**
 * The sign-in of a transport. For a token, nodemailer asks the provision callback for another one
 * after the server refused it, on the same connection, and never a third time.
 */
function getAuth(signIn: SmtpSignIn, renewal: { isTokenRefused: boolean }) {
    if (signIn.method === "password") {
        return { user: signIn.user, pass: signIn.password };
    }
    return {
        type: "OAuth2",
        user: signIn.user,
        accessToken: signIn.accessToken,
        provisionCallback: (_user: string, isRenewal: boolean,
            callback: (error: Error | null, accessToken?: string) => void) => {
            if (!isRenewal) {
                callback(null, signIn.accessToken);
                return;
            }
            renewal.isTokenRefused = true;
            // The error reaches nodemailer, so it carries no text of the provider.
            signIn.renew().then((token) => callback(null, token),
                () => callback(new Error("The token was refused.")));
        }
    };
}

/** An `smtp` failure of a status: permanent for a 5xx status, held for five minutes for a 4xx. */
function toStatusError(
    smtpStatus: string | undefined,
    responseCode: number | undefined,
    isPermanent: boolean | undefined
) {
    const isTransient = responseCode !== undefined && responseCode < 500;
    return new ChannelSendError("smtp", {
        smtpStatus,
        ...(isPermanent ? { isPermanent: true } : {}),
        ...(isTransient ? { retryAfterMs: TRANSIENT_HOLD_MS } : {})
    });
}

/** A server that does not resolve or cannot be reached: deferred, with a hold of five minutes. */
function unreachable() {
    return new ChannelSendError("network", { isDeferred: true, retryAfterMs: TRANSIENT_HOLD_MS });
}

/** The status and the enhanced status of a reply, never its text. */
function getSmtpStatus(response: string | undefined) {
    const match = SMTP_STATUS.exec(response ?? "");
    if (!match) {
        return undefined;
    }
    return match[2] ? `${match[1]} ${match[2]}` : match[1];
}
