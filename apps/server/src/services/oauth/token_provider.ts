/**
 * @module
 *
 * An access token for every request of a long task. A provider gives the stored token while it is
 * valid for another minute, and refreshes it otherwise. Concurrent callers share one refresh:
 * Microsoft rotates the refresh token at each use, so two refreshes at once would race. The
 * provider keeps a refresh token that the provider of OAuth did not rotate.
 */
import type { TokenResponse } from "./oauth.js";

/** How long before its expiry an access token counts as stale, so it is refreshed in time. */
export const REFRESH_SKEW_MS = 60_000;

/** The stored tokens that a provider reads. */
export interface TokenSnapshot {
    accessToken?: string;
    refreshToken?: string;
    /** Epoch milliseconds at which the access token expires. */
    expiresAt?: number;
}

/** The tokens of a refresh, with the old refresh token when the answer carried no new one. */
export interface RefreshedTokens {
    accessToken: string;
    refreshToken: string;
    expiresAt: number;
}

export interface TokenProviderDeps<T extends TokenSnapshot> {
    /** The stored tokens, or `undefined` once they are gone. */
    read(): T | undefined;
    /** Exchanges a refresh token for new tokens. */
    refresh(refreshToken: string, snapshot: T, signal?: AbortSignal): Promise<TokenResponse>;
    /** Stores refreshed tokens before they are used. A rejection fails the refresh. */
    write(tokens: RefreshedTokens, snapshot: T): Promise<void>;
}

/** An access token, and whether it comes from a refresh of this call or one that it joined. */
export interface AccessToken {
    token: string;
    isRefreshed: boolean;
}

/** Why a provider gave no token: no stored tokens, no refresh token, or a refresh that failed. */
export class TokenProviderError extends Error {

    /** @param cause the error of a refresh that failed. */
    constructor(
        readonly reason: "gone" | "no-refresh-token" | "refresh",
        readonly cause?: unknown
    ) {
        super(reason);
        this.name = "TokenProviderError";
    }

}

export interface TokenProvider {
    /**
     * The stored access token while it is valid for another minute, a refreshed one otherwise.
     *
     * @param signal aborts a refresh that this call starts.
     * @throws TokenProviderError, or the error of `write()`.
     */
    get(signal?: AbortSignal): Promise<AccessToken>;
    /** A refreshed access token, whatever the stored one. Joins a refresh in flight. */
    refresh(signal?: AbortSignal): Promise<AccessToken>;
}

export function createTokenProvider<T extends TokenSnapshot>(
    deps: TokenProviderDeps<T>
): TokenProvider {
    let inFlight: Promise<string> | null = null;

    async function refreshNow(snapshot: T, refreshToken: string, signal?: AbortSignal) {
        let tokens: TokenResponse;
        try {
            tokens = await deps.refresh(refreshToken, snapshot, signal);
        } catch (e) {
            throw new TokenProviderError("refresh", e);
        }
        await deps.write({
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token ?? refreshToken,
            expiresAt: Date.now() + tokens.expires_in * 1000
        }, snapshot);
        return tokens.access_token;
    }

    async function refresh(signal?: AbortSignal): Promise<AccessToken> {
        if (!inFlight) {
            const snapshot = deps.read();
            if (!snapshot) {
                throw new TokenProviderError("gone");
            }
            if (!snapshot.refreshToken) {
                throw new TokenProviderError("no-refresh-token");
            }
            inFlight = refreshNow(snapshot, snapshot.refreshToken, signal).finally(() => {
                inFlight = null;
            });
        }
        return { token: await inFlight, isRefreshed: true };
    }

    return {
        async get(signal) {
            const snapshot = deps.read();
            if (!snapshot) {
                throw new TokenProviderError("gone");
            }
            const { accessToken, expiresAt } = snapshot;
            if (accessToken && expiresAt && Date.now() < expiresAt - REFRESH_SKEW_MS) {
                return { token: accessToken, isRefreshed: false };
            }
            return refresh(signal);
        },
        refresh
    };
}
