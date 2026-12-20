/**
 * Generic OAuth 2.0 client: authorization code with PKCE, plus the device authorization grant
 * (RFC 8628) for deployments where no redirect URI can be registered, and refresh.
 *
 * Provider-agnostic: every call is parameterised by an {@link OAuthProviderConfig} (endpoints, client
 * id, scopes), so the same machinery serves any provider. The consumers are the OneNote importer's
 * delegated Microsoft Graph access (see services/import/onenote/oauth.ts for its config) and the
 * sign-in of the email channels (services/notifications/email/oauth_tokens.ts).
 *
 * PKCE is mandatory, also for a client that has a secret. The ID of a public client is not
 * sensitive and may be shipped in the open.
 *
 * Every request has a timeout and a bound on the size of its answer. A failure is an
 * {@link OAuthError}: its message can hold a text of the provider, its `code` holds none.
 */

import { createHash, randomBytes } from "node:crypto";

/** A request that sets no timeout of its own ends after this time. */
const DEFAULT_TIMEOUT_MS = 30_000;
/** The size of an answer that a request reads by default. */
const DEFAULT_MAX_RESPONSE_BYTES = 1024 * 1024;

export interface OAuthProviderConfig {
    /** The provider's authorization endpoint (where the user is sent to sign in). */
    authorizeEndpoint: string;
    /** The provider's token endpoint (where the code is exchanged and tokens are refreshed). */
    tokenEndpoint: string;
    /** The provider's device authorization endpoint, for a provider that has one. */
    deviceCodeEndpoint?: string;
    /** The client id of the registered application. */
    clientId: string;
    /** The secret of a client that the provider issued one, sent with every token request. */
    clientSecret?: string;
    /** Space-separated scope list requested for the access token. */
    scopes: string;
    /** Parameters of the authorization request beside the standard ones. */
    authorizeParams?: Record<string, string>;
}

/** How a request reaches the provider. Each field has a default. */
export interface OAuthRequestOptions {
    /** Sends the request: the global `fetch` by default. */
    fetch?: (url: string, init: RequestInit) => Promise<Response>;
    /** 30 seconds by default. */
    timeoutMs?: number;
    signal?: AbortSignal;
    /** The size of an answer that is read before it is parsed: 1 MiB by default. */
    maxResponseBytes?: number;
}

/**
 * Why a request failed: no answer, aborted by its signal, an answer over its size, a refusal of
 * the provider, an answer outside the protocol, or a device code that the user declined or that
 * expired.
 */
export type OAuthErrorCode =
    "network" | "aborted" | "too-large" | "refused" | "invalid-response" | "declined" | "expired";

/** A failed request of the OAuth client. */
export class OAuthError extends Error {

    /** @param oauthError the `error` field of the provider's answer, such as `invalid_grant`. */
    constructor(message: string, readonly code: OAuthErrorCode, readonly oauthError?: string) {
        super(message);
        this.name = "OAuthError";
    }

}

export interface TokenResponse {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    token_type: string;
    scope?: string;
}

/** Response of the device authorization endpoint (RFC 8628 §3.2). */
export interface DeviceCodeResponse {
    /** The long secret the client polls the token endpoint with. Never shown to (or sent to) the user. */
    device_code: string;
    /** The short code the user types at the verification URI. */
    user_code: string;
    verification_uri: string;
    /** Seconds until the device/user code pair expires. */
    expires_in: number;
    /** Minimum seconds the client must wait between token polls. */
    interval: number;
    /** Human-readable sign-in instructions from the provider. */
    message?: string;
}

export type DevicePollResult =
    /**
     * Not finished yet: poll again. `slowDown` asks the caller to widen its polling interval.
     * `error` is an OAuth error that the poll does not know, which RFC 8628 asks a client to
     * stop at; the OneNote importer polls on.
     */
    | { status: "pending"; slowDown?: boolean; error?: string }
    | { status: "success"; tokens: TokenResponse };

export interface Pkce {
    verifier: string;
    challenge: string;
}

export function generatePkce(): Pkce {
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    return { verifier, challenge };
}

export function generateState(): string {
    return randomBytes(16).toString("hex");
}

export function buildAuthorizationUrl(config: OAuthProviderConfig, { redirectUri, state, challenge }: { redirectUri: string; state: string; challenge: string }): string {
    const params = new URLSearchParams({
        ...config.authorizeParams,
        client_id: config.clientId,
        response_type: "code",
        redirect_uri: redirectUri,
        scope: config.scopes,
        state,
        code_challenge: challenge,
        code_challenge_method: "S256"
    });
    return `${config.authorizeEndpoint}?${params.toString()}`;
}

export async function exchangeCodeForToken(
    config: OAuthProviderConfig,
    { code, verifier, redirectUri }: { code: string; verifier: string; redirectUri: string },
    options?: OAuthRequestOptions
): Promise<TokenResponse> {
    return postToken(config, {
        ...clientCredentials(config),
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        scope: config.scopes
    }, options);
}

export async function refreshAccessToken(
    config: OAuthProviderConfig,
    { refreshToken }: { refreshToken: string },
    options?: OAuthRequestOptions
): Promise<TokenResponse> {
    return postToken(config, {
        ...clientCredentials(config),
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        scope: config.scopes
    }, options);
}

/**
 * Starts a device authorization grant (RFC 8628): asks the provider for a user code + device code
 * pair. The user then signs in at `verification_uri` in any browser while the application polls
 * {@link pollDeviceToken}. No redirect URI is involved, which is the whole point — it works no matter
 * what host the application is served from.
 */
export async function requestDeviceCode(
    config: OAuthProviderConfig,
    options?: OAuthRequestOptions
): Promise<DeviceCodeResponse> {
    if (!config.deviceCodeEndpoint) {
        throw new OAuthError("The provider has no device code endpoint.", "invalid-response");
    }
    const { response, json } = await postForm<DeviceCodeResponse>(config.deviceCodeEndpoint, {
        client_id: config.clientId,
        scope: config.scopes
    }, options);
    if (!response.ok || !json.device_code || !json.user_code) {
        throw new OAuthError(`OAuth device code request failed: ${errorDetail(response, json)}`,
            response.ok ? "invalid-response" : "refused", getOAuthError(json));
    }
    return json as DeviceCodeResponse;
}

/**
 * One poll of the token endpoint for a pending device authorization. Returns `pending` while the user
 * has not finished signing in (the caller schedules the next poll) and the tokens once they have.
 *
 * Only a *known terminal* OAuth outcome throws (the user declined, or the code expired) — these mean
 * the device code is dead and the sign-in must restart. Everything else the caller can't recover from
 * a single failed poll — a network blip, a 5xx from the token endpoint, an unrecognised error — is
 * reported as `pending` so a transient hiccup does not abandon an otherwise valid sign-in; the device
 * code's own expiry bounds how long polling can continue. An abort by the caller's signal throws.
 */
export async function pollDeviceToken(
    config: OAuthProviderConfig,
    deviceCode: string,
    options?: OAuthRequestOptions
): Promise<DevicePollResult> {
    let response: Response;
    let json: Partial<TokenResponse> & OAuthErrorFields;
    try {
        ({ response, json } = await postForm<TokenResponse>(config.tokenEndpoint, {
            ...clientCredentials(config),
            grant_type: "urn:ietf:params:oauth:grant-type:device_code",
            device_code: deviceCode
        }, options));
    } catch (e) {
        if (e instanceof OAuthError && e.code === "aborted") {
            throw e;
        }
        // Couldn't reach the token endpoint at all: transient, keep polling.
        return { status: "pending" };
    }

    if (response.ok && json.access_token) {
        return { status: "success", tokens: json as TokenResponse };
    }
    // `slow_down` means "keep polling, but less often" — ask the caller to widen its interval (RFC 8628).
    if (json.error === "slow_down") {
        return { status: "pending", slowDown: true };
    }
    if (json.error === "authorization_pending") {
        return { status: "pending" };
    }
    if (json.error === "authorization_declined" || json.error === "access_denied") {
        throw new OAuthError("The sign-in was declined.", "declined", json.error);
    }
    if (json.error === "expired_token") {
        throw new OAuthError(
            "The sign-in code expired before the sign-in was completed. Please try again.",
            "expired", json.error);
    }
    // An OAuth error that the provider gave in a client error, which RFC 8628 treats as terminal.
    const oauthError = getOAuthError(json);
    if (oauthError && response.status >= 400 && response.status < 500) {
        return { status: "pending", error: oauthError };
    }
    // Anything else (5xx, a transient proxy error) is not a proven terminal outcome, so keep
    // polling rather than discarding the sign-in on one bad response.
    return { status: "pending" };
}

async function postToken(
    config: OAuthProviderConfig,
    body: Record<string, string>,
    options?: OAuthRequestOptions
): Promise<TokenResponse> {
    const { response, json } = await postForm<TokenResponse>(config.tokenEndpoint, body, options);
    if (!response.ok || typeof json.access_token !== "string" || !json.access_token) {
        throw new OAuthError(`OAuth token request failed: ${errorDetail(response, json)}`,
            response.ok ? "invalid-response" : "refused", getOAuthError(json));
    }
    return json as TokenResponse;
}

/** The client ID, and the client secret where the client has one. */
function clientCredentials(config: OAuthProviderConfig): Record<string, string> {
    return config.clientSecret
        ? { client_id: config.clientId, client_secret: config.clientSecret }
        : { client_id: config.clientId };
}

interface OAuthErrorFields {
    error?: string;
    error_description?: string;
}

/**
 * POSTs a urlencoded form and parses the JSON response without throwing on HTTP errors, so callers can
 * inspect the OAuth `error` code (the device flow signals "keep polling" via an error response). The
 * endpoint may also return non-JSON (e.g. a reverse proxy's HTML 502 page); that surfaces as the HTTP
 * status rather than an opaque JSON SyntaxError.
 *
 * @throws OAuthError `network` without an answer in time, `aborted` when the caller's signal
 *         aborts, `too-large` for an answer over its size.
 */
async function postForm<T>(
    url: string,
    body: Record<string, string>,
    options: OAuthRequestOptions = {}
): Promise<{ response: Response; json: Partial<T> & OAuthErrorFields }> {
    const { signal, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
    const send = options.fetch ?? ((target: string, init: RequestInit) => fetch(target, init));
    const timeout = AbortSignal.timeout(timeoutMs);
    let response: Response;
    let text: string;
    try {
        response = await send(url, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(body).toString(),
            signal: signal ? AbortSignal.any([ signal, timeout ]) : timeout
        });
        text = await readText(response, options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES);
    } catch (e) {
        if (e instanceof OAuthError) {
            throw e;
        }
        if (signal?.aborted) {
            throw new OAuthError("The OAuth request was aborted.", "aborted");
        }
        throw new OAuthError(e instanceof Error ? e.message : String(e), "network");
    }

    try {
        const json: unknown = JSON.parse(text);
        const fields = typeof json === "object" && json !== null ? json : {};
        return { response, json: fields as Partial<T> & OAuthErrorFields };
    } catch {
        return { response, json: {} };
    }
}

/** Reads the body of an answer up to `maxBytes`. */
async function readText(response: Response, maxBytes: number): Promise<string> {
    const reader = response.body?.getReader();
    if (!reader) {
        return "";
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) {
            return Buffer.concat(chunks).toString("utf-8");
        }
        size += value.byteLength;
        if (size > maxBytes) {
            void reader.cancel().catch(() => undefined);
            throw new OAuthError("The answer of the OAuth provider is too large.", "too-large");
        }
        chunks.push(value);
    }
}

function getOAuthError(json: OAuthErrorFields) {
    return typeof json.error === "string" && json.error ? json.error : undefined;
}

function errorDetail(response: Response, json: OAuthErrorFields): string {
    return json.error_description || json.error || `HTTP ${response.status}`;
}

export default {
    generatePkce,
    generateState,
    buildAuthorizationUrl,
    exchangeCodeForToken,
    refreshAccessToken,
    requestDeviceCode,
    pollDeviceToken
};
