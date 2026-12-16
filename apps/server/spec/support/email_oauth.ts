/**
 * Fixtures of the specs of the email channels that sign in with OAuth 2.0: the record and the
 * entry of a channel for a provider's mail server, its tokens as a completed sign-in writes them,
 * the answers of a token endpoint, and the scripted server that answers for the mail servers of
 * the providers.
 */
import { cls } from "@triliumnext/core";
import {
    writeDefinition
} from "@triliumnext/core/src/services/notifications/channels/records.js";

import { updateItem } from "../../src/services/notifications/channel_secrets.js";
import {
    applyEmailPut,
    changeEmailEntry,
    EMAIL_TYPE,
    type EmailEntry,
    type EmailTokens,
    getEmailEntry,
    getEmailView,
    getRelays,
    parseEmailPut,
    toEntry,
    toStoredEntry
} from "../../src/services/notifications/email/email_settings.js";

export const OAUTH_USER = "alerts@example.com";
/** When the stored tokens were obtained and last refreshed, by default. */
export const SIGNED_IN_AT = "2026-11-29 10:00:00.000Z";
const HOUR = 60 * 60 * 1000;

export interface OAuthChannelOptions {
    provider?: "google" | "microsoft";
    clientSecret?: string;
    tenant?: string;
}

/** Writes the record of an email channel. */
export function addEmailRecord(channelId: string, isDeleted = false) {
    cls.init(() => writeDefinition(channelId, {
        v: 1, type: EMAIL_TYPE, title: "Mail", config: {}, ...(isDeleted ? { isDeleted: true } : {})
    }));
}

/** Writes the settings of a channel as a `PUT` does, without its count. */
export async function putEmailEntry(
    channelId: string,
    body: Record<string, unknown>
): Promise<EmailEntry> {
    const { version } = await getEmailView(channelId, () => false);
    const { expected, change } = parseEmailPut({ ...body, expected: version });
    const entry = await changeEmailEntry(channelId, expected,
        (current, revision) => applyEmailPut(current, change, { revision, relays: getRelays() }),
        { isReplaced: change.server !== undefined });
    if (!entry) {
        throw new Error("No entry was written.");
    }
    return entry;
}

/** The body of a `PUT` that replaces an entry with an OAuth sign-in at a provider's server. */
export function oauthBody(options: OAuthChannelOptions = {}) {
    const provider = options.provider ?? "google";
    return {
        server: provider === "google"
            ? { host: "smtp.gmail.com", port: 465, security: "tls" }
            : { host: "smtp.office365.com", port: 587, security: "starttls" },
        signIn: {
            method: "oauth2",
            provider,
            user: OAUTH_USER,
            clientId: "client-1",
            ...(options.clientSecret ? { clientSecret: options.clientSecret } : {}),
            ...(options.tenant ? { tenant: options.tenant } : {})
        },
        message: { fromAddress: OAUTH_USER, to: "me@example.org" }
    };
}

/** A channel with an OAuth sign-in at a provider's mail server, not signed in. */
export async function addOAuthChannel(channelId: string, options: OAuthChannelOptions = {}) {
    addEmailRecord(channelId);
    return putEmailEntry(channelId, oauthBody(options));
}

/**
 * Writes tokens into the entry of a channel as a completed sign-in writes them: by default an
 * access token for another hour, accepted by a mail server.
 */
export async function storeTokens(
    channelId: string,
    tokens: Partial<EmailTokens> = {},
    isAccepted = true
): Promise<EmailEntry> {
    await updateItem(channelId, EMAIL_TYPE, (current) => {
        const entry = toEntry(current) as EmailEntry;
        const signIn = {
            ...entry.signIn,
            tokens: {
                grantId: "grant-1",
                refreshToken: "refresh-1",
                accessToken: "access-1",
                accessTokenExpiresAt: Date.now() + HOUR,
                signedInAt: SIGNED_IN_AT,
                refreshedAt: SIGNED_IN_AT,
                ...tokens
            }
        } as EmailEntry["signIn"];
        return toStoredEntry({ ...entry, signIn, isAccepted: isAccepted || undefined });
    });
    return getEmailEntry(channelId) as EmailEntry;
}

/** The tokens stored for a channel now. */
export function getStoredTokens(channelId: string): EmailTokens | undefined {
    const entry = getEmailEntry(channelId);
    return entry && entry !== "unknown" && entry.signIn.method === "oauth2"
        ? entry.signIn.tokens
        : undefined;
}

/** An answer of a token endpoint: new tokens by default. */
export function tokenAnswer(fields: Record<string, unknown> = {}, status = 200) {
    return new Response(JSON.stringify({
        access_token: "access-2",
        refresh_token: "refresh-2",
        expires_in: 3600,
        token_type: "Bearer",
        ...fields
    }), { status });
}

/** The spec option of `smtp_client.ts` that connects the providers' servers to a scripted one. */
export function providerHosts(port: number) {
    const target = { address: "127.0.0.1", port };
    return {
        "smtp.gmail.com": target,
        "smtp.office365.com": target,
        "smtp-mail.outlook.com": target
    };
}

/** A promise and the functions that settle it. */
export function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const promise = new Promise<T>((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
    });
    return { promise, resolve, reject };
}
