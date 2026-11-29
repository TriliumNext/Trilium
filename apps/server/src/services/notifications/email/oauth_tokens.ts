/**
 * @module
 *
 * The tokens of the email channels that sign in with OAuth 2.0: the endpoints of each provider,
 * the requests to its token endpoint, the access token of an attempt and its refresh, the mark of a
 * refresh token that the provider refused, and the daily keep-alive of a sign-in that stays
 * unused. A refresh is bound to the installation and the grant that it started from, and writes
 * nothing once either changed.
 */
import { EMAIL_DEFAULT_TENANT, type EmailOAuthProvider } from "@triliumnext/commons";
import { date_utils as dateUtils, getKeyring } from "@triliumnext/core";
import {
    getChannelsOff,
    isForwardingInstance
} from "@triliumnext/core/src/services/notifications/channels/forwarder.js";
import { getRecords } from "@triliumnext/core/src/services/notifications/channels/records.js";
import {
    notifyAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { ChannelSendError } from "@triliumnext/core/src/services/notifications/channels/types.js";
import { getNotificationForwarder } from "@triliumnext/core/src/services/notifications/index.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";

import oauth, {
    OAuthError,
    type OAuthProviderConfig,
    type OAuthRequestOptions,
    type TokenResponse
} from "../../oauth/oauth.js";
import {
    type AccessToken,
    createTokenProvider,
    type RefreshedTokens,
    type TokenProvider,
    TokenProviderError,
    type TokenSnapshot
} from "../../oauth/token_provider.js";
import { safeFetch } from "../../safe_fetch.js";
import { updateItem } from "../channel_secrets.js";
import {
    EMAIL_TYPE,
    type EmailEntry,
    type EmailOAuthSignIn,
    type EmailTokens,
    getEmailEntry,
    toEntry,
    toStoredEntry
} from "./email_settings.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A request to a token endpoint takes this long at most. */
export const TOKEN_REQUEST_TIMEOUT_MS = 10 * SECOND;
/** The size of an answer of a token endpoint, read before it is parsed. */
const TOKEN_ANSWER_MAX_BYTES = 64 * 1024;
/** The size of an access token and of a refresh token. */
export const TOKEN_MAX_BYTES = 16 * 1024;
/** The refusals of a refresh token that hold until the user signs in again. */
const REFUSED_GRANT_ERRORS = new Set([ "invalid_grant", "invalid_client", "unauthorized_client" ]);
/** The hold of a channel after a refresh that failed for a reason that can pass. */
const TRANSIENT_HOLD_MS = 5 * MINUTE;
/** The keep-alive refreshes a sign-in whose last refresh is older than this. */
const KEEP_ALIVE_AGE_MS = 7 * DAY;
/** The first keep-alive runs this long after the channels start, then once a day. */
const KEEP_ALIVE_DELAY_MS = MINUTE;
const MICROSOFT_AUTHORITY = "https://login.microsoftonline.com";

/** The tokens of one sign-in of a channel, in one installation of the keyring. */
interface Grant {
    channelId: string;
    installation: string;
    grantId: string;
}

interface GrantSnapshot extends TokenSnapshot {
    signIn: EmailOAuthSignIn;
}

/** A write of refreshed tokens that found another grant, or none. */
class GrantChanged extends Error {

    constructor() {
        super("grant-changed");
        this.name = "GrantChanged";
    }

}

const providers = new Map<string, { grant: Grant; provider: TokenProvider }>();
let keepAliveTimer: ReturnType<typeof setTimeout> | null = null;

/** The configuration of the OAuth client of a sign-in, with the endpoints of its provider. */
export function getProviderConfig(signIn: Omit<EmailOAuthSignIn, "tokens">): OAuthProviderConfig {
    const client = signIn.clientSecret
        ? { clientId: signIn.clientId, clientSecret: signIn.clientSecret }
        : { clientId: signIn.clientId };
    if (signIn.provider === "google") {
        return {
            ...client,
            authorizeEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
            tokenEndpoint: "https://oauth2.googleapis.com/token",
            scopes: "https://mail.google.com/",
            // `prompt=consent` makes every sign-in wait for a click at the provider.
            authorizeParams: { access_type: "offline", prompt: "consent", login_hint: signIn.user }
        };
    }
    const base = `${MICROSOFT_AUTHORITY}/${signIn.tenant ?? EMAIL_DEFAULT_TENANT}/oauth2/v2.0`;
    return {
        ...client,
        authorizeEndpoint: `${base}/authorize`,
        tokenEndpoint: `${base}/token`,
        deviceCodeEndpoint: `${base}/devicecode`,
        scopes: "https://outlook.office.com/SMTP.Send offline_access",
        // Without `prompt`, Microsoft signs in the sole current user of the browser silently.
        authorizeParams: {
            prompt: "select_account", login_hint: signIn.user, response_mode: "query"
        }
    };
}

/** The host of the loopback redirect that a client of each provider registers. */
export function getLoopbackHost(provider: EmailOAuthProvider): "127.0.0.1" | "localhost" {
    return provider === "google" ? "127.0.0.1" : "localhost";
}

/**
 * How a request reaches a token endpoint: public addresses alone, no redirect, ten seconds,
 * under `signal`, and an answer of 64 KiB at most.
 */
export function getTokenRequestOptions(signal?: AbortSignal): OAuthRequestOptions {
    return {
        fetch: (url, init) => safeFetch(url, init,
            { maxRedirects: 0, timeoutMs: TOKEN_REQUEST_TIMEOUT_MS }),
        timeoutMs: TOKEN_REQUEST_TIMEOUT_MS,
        signal,
        maxResponseBytes: TOKEN_ANSWER_MAX_BYTES
    };
}

/** Whether an access token and a refresh token fit the size of a token. */
export function isTokenSize(...tokens: string[]) {
    return tokens.every((token) => Buffer.byteLength(token, "utf-8") <= TOKEN_MAX_BYTES);
}

/**
 * The access token of an attempt: the stored one while it is valid for another minute, a
 * refreshed one otherwise.
 *
 * @throws ChannelSendError `auth`, deferred, for a channel that is not signed in, that signed in
 *         or out meanwhile, or whose refresh token the provider refused; `network`, deferred, for
 *         a refresh that failed otherwise; `timeout` once `signal` aborted.
 */
export async function getAccessToken(
    channelId: string,
    entry: EmailEntry,
    signal: AbortSignal
): Promise<AccessToken> {
    const grant = toGrant(channelId, entry);
    try {
        return await getProvider(grant).get(signal);
    } catch (e) {
        throw await toSendError(grant, e, signal);
    }
}

/**
 * A refreshed access token, after the mail server refused the stored one. Joins a refresh in
 * flight.
 *
 * @throws ChannelSendError as {@link getAccessToken}.
 */
export async function renewAccessToken(
    channelId: string,
    entry: EmailEntry,
    signal: AbortSignal
): Promise<AccessToken> {
    const grant = toGrant(channelId, entry);
    try {
        return await getProvider(grant).refresh(signal);
    } catch (e) {
        throw await toSendError(grant, e, signal);
    }
}

/** Forgets the token providers of a channel, whose grant ended. */
export function forgetTokens(channelId: string) {
    for (const [ key, { grant } ] of providers) {
        if (grant.channelId === channelId) {
            providers.delete(key);
        }
    }
}

/** Runs the keep-alive a minute after the channels start, then once a day. */
export function startKeepAlive() {
    if (keepAliveTimer !== null) {
        return;
    }
    const run = (delayMs: number) => {
        keepAliveTimer = setTimeout(() => {
            run(DAY);
            void keepSignInsAlive();
        }, delayMs);
        keepAliveTimer.unref();
    };
    run(KEEP_ALIVE_DELAY_MS);
}

/** Stops the keep-alive and forgets the token providers, as a new process would, for specs. */
export function resetOAuthTokens() {
    if (keepAliveTimer !== null) {
        clearTimeout(keepAliveTimer);
        keepAliveTimer = null;
    }
    providers.clear();
}

/**
 * Refreshes each sign-in whose last refresh is older than seven days, under the rules of a refresh
 * at a send, so that a refresh token does not lapse unused and a refused one shows before a
 * notification needs it. Runs on the forwarding instance alone, and not while the channels are
 * off or forwarding is paused, as after a restore.
 */
export async function keepSignInsAlive(now = Date.now()) {
    if (!isForwardingInstance() || getChannelsOff() || getNotificationForwarder().isPaused()) {
        return;
    }
    for (const { channelId, content } of getRecords("channel")) {
        const entry = content.type === EMAIL_TYPE && !content.isDeleted
            ? getEmailEntry(channelId)
            : null;
        const tokens = entry && entry !== "unknown" ? getTokens(entry) : undefined;
        if (!entry || entry === "unknown" || !tokens || tokens.isRefused
            || now - parseTime(tokens.refreshedAt) < KEEP_ALIVE_AGE_MS) {
            continue;
        }
        const grant = toGrant(channelId, entry);
        try {
            await getProvider(grant).refresh(AbortSignal.timeout(TOKEN_REQUEST_TIMEOUT_MS));
        } catch (e) {
            if (isRefusedGrant(e)) {
                await markRefused(grant);
                // The bell says that the channel must sign in again.
                notifyAddressChanged(channelId);
            }
        }
    }
}

function toGrant(channelId: string, entry: EmailEntry): Grant {
    return {
        channelId,
        installation: getKeyring().getStatus().installation,
        grantId: getTokens(entry)?.grantId ?? ""
    };
}

/** The token provider of a grant, which shares one refresh among the attempts of the grant. */
function getProvider(grant: Grant): TokenProvider {
    const key = JSON.stringify([ grant.channelId, grant.installation, grant.grantId ]);
    const known = providers.get(key);
    if (known) {
        return known.provider;
    }
    const provider = createTokenProvider<GrantSnapshot>({
        read: () => readTokens(grant),
        refresh: (refreshToken, { signIn }, signal) => refresh(signIn, refreshToken, signal),
        write: (tokens) => writeTokens(grant, tokens)
    });
    providers.set(key, { grant, provider });
    return provider;
}

/**
 * Asks the provider for new tokens.
 *
 * @throws OAuthError, `invalid-response` for a token over its size.
 */
async function refresh(
    signIn: EmailOAuthSignIn,
    refreshToken: string,
    signal: AbortSignal | undefined
): Promise<TokenResponse> {
    const answer = await oauth.refreshAccessToken(getProviderConfig(signIn), { refreshToken },
        getTokenRequestOptions(signal));
    const isValid = typeof answer.expires_in === "number" && answer.expires_in > 0
        && (answer.refresh_token === undefined || typeof answer.refresh_token === "string")
        && isTokenSize(answer.access_token, answer.refresh_token ?? "");
    if (!isValid) {
        throw new OAuthError("The token answer is not valid.", "invalid-response");
    }
    return answer;
}

/** The stored tokens of a grant, while it is the current one of its channel. */
function readTokens(grant: Grant): GrantSnapshot | undefined {
    const entry = getEmailEntry(grant.channelId);
    if (!entry || entry === "unknown" || entry.signIn.method !== "oauth2") {
        return undefined;
    }
    const tokens = getCurrentTokens(entry, grant, getKeyring().getStatus().installation);
    if (!tokens) {
        return undefined;
    }
    return {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.accessTokenExpiresAt,
        signIn: entry.signIn
    };
}

/**
 * Writes refreshed tokens, guarded by the revision and the installation, while the grant is
 * current. A write that the keyring refuses with the installation unchanged, and not as stale,
 * lets the attempt go on with the tokens from memory.
 *
 * @throws GrantChanged when the grant is no longer current.
 */
async function writeTokens(grant: Grant, refreshed: RefreshedTokens) {
    let isWritten: boolean;
    try {
        isWritten = await updateTokens(grant, (tokens) => ({
            ...tokens,
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken,
            accessTokenExpiresAt: refreshed.expiresAt,
            refreshedAt: dateUtils.utcNowDateTime()
        }));
    } catch (e) {
        if (e instanceof NotificationError && e.code !== "stale-revision"
            && getKeyring().getStatus().installation === grant.installation) {
            return;
        }
        throw new GrantChanged();
    }
    if (!isWritten) {
        throw new GrantChanged();
    }
}

/** Marks the refresh token of a grant as refused, while the grant is current. */
async function markRefused(grant: Grant) {
    try {
        await updateTokens(grant, (tokens) => ({ ...tokens, isRefused: true }));
    } catch {
        // The mark is written at the next refusal.
    }
}

/**
 * Writes the tokens that `change` makes of the stored ones, in the queue of the items, while the
 * grant is current.
 *
 * @returns whether they were written.
 */
function updateTokens(grant: Grant, change: (tokens: EmailTokens) => EmailTokens) {
    return updateItem(grant.channelId, EMAIL_TYPE, (current, installation) => {
        const entry = toEntry(current);
        const tokens = entry ? getCurrentTokens(entry, grant, installation) : null;
        return entry && tokens && toStoredEntry(withTokens(entry, change(tokens)));
    });
}

/** The failure of an attempt whose access token could not be had. */
async function toSendError(grant: Grant, error: unknown, signal: AbortSignal) {
    if (signal.aborted) {
        return new ChannelSendError("timeout");
    }
    if (isRefusedGrant(error)) {
        await markRefused(grant);
        return notSignedIn();
    }
    if (error instanceof TokenProviderError && error.reason === "refresh") {
        return new ChannelSendError("network",
            { isDeferred: true, retryAfterMs: TRANSIENT_HOLD_MS });
    }
    return notSignedIn();
}

/** A channel that must sign in first: it waits until a sign-in ends the hold. */
function notSignedIn() {
    return new ChannelSendError("auth", { isDeferred: true, retryAfterMs: HOUR });
}

/** Whether a refresh failed because the provider refused the refresh token for good. */
function isRefusedGrant(error: unknown) {
    if (!(error instanceof TokenProviderError) || error.reason !== "refresh") {
        return false;
    }
    const { cause } = error;
    return cause instanceof OAuthError && cause.code === "refused"
        && REFUSED_GRANT_ERRORS.has(cause.oauthError ?? "");
}

function getTokens(entry: EmailEntry): EmailTokens | undefined {
    return entry.signIn.method === "oauth2" ? entry.signIn.tokens : undefined;
}

/** The tokens of an entry while they are those of the grant, in its installation, unrefused. */
function getCurrentTokens(entry: EmailEntry, grant: Grant, installation: string) {
    const tokens = getTokens(entry);
    if (!tokens || tokens.isRefused || tokens.grantId !== grant.grantId
        || installation !== grant.installation) {
        return null;
    }
    return tokens;
}

function withTokens(entry: EmailEntry, tokens: EmailTokens): EmailEntry {
    const signIn = entry.signIn as EmailOAuthSignIn;
    return { ...entry, signIn: { ...signIn, tokens } };
}

/** A time of the entry, `YYYY-MM-DD HH:mm:ss.sssZ`, in epoch milliseconds. */
function parseTime(time: string) {
    return Date.parse(time.replace(" ", "T"));
}
