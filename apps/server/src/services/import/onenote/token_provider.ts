/**
 * Builds the access-token provider the importer calls before every Graph request.
 *
 * A large or heavily-throttled import runs far longer than a Microsoft Graph access token lives
 * (~60–90 min), and a single throttled request can wait out most of that on its own. Passing one token
 * captured at the start would leave every request past the expiry boundary failing with 401 — which,
 * with the per-page hardening, degrades the import into a tree of placeholder notes and then trips the
 * circuit breaker. So instead of a fixed string the importer holds this provider and re-reads a token
 * from it on each attempt: the general provider of `services/oauth/token_provider.ts`, with the
 * importer's messages, which name the remedy.
 */

import type { TokenResponse } from "../../oauth/oauth.js";
import {
    createTokenProvider,
    type TokenSnapshot,
    TokenProviderError
} from "../../oauth/token_provider.js";

export type { TokenSnapshot };

export interface GraphTokenProviderDeps {
    /** Reads the current token snapshot, or undefined when the connection is gone. */
    read: () => TokenSnapshot | undefined;
    /** Persists a refreshed token so later requests (and operations) reuse it. */
    write: (tokens: { accessToken: string; refreshToken?: string; expiresAt: number }) => Promise<void>;
    /** Exchanges a refresh token for a fresh access (and possibly rotated refresh) token. */
    refresh: (refreshToken: string) => Promise<TokenResponse>;
}

export function createGraphTokenProvider(deps: GraphTokenProviderDeps): () => Promise<string> {
    const provider = createTokenProvider({
        read: () => {
            const snapshot = deps.read();
            return snapshot?.accessToken ? snapshot : undefined;
        },
        refresh: (refreshToken) => deps.refresh(refreshToken),
        write: (tokens) => deps.write(tokens)
    });

    return async function getAccessToken(): Promise<string> {
        try {
            return (await provider.get()).token;
        } catch (e) {
            throw explain(e);
        }
    };
}

/**
 * Restates a failure as something the user can act on. A refresh token that Microsoft has expired
 * or revoked comes back as a bare OAuth error ("…AADSTS700082…"), which is shown verbatim wherever
 * the connection is used (the import report, the import dialog), so the message carries the
 * remedy alongside the provider's reason: this is unrecoverable without a fresh sign-in.
 */
function explain(error: unknown) {
    if (!(error instanceof TokenProviderError)) {
        return error;
    }
    switch (error.reason) {
        case "gone":
            return new Error("The OneNote connection was lost. "
                + "Please sign in again and restart the import.");
        case "no-refresh-token":
            return new Error("The OneNote access token expired and could not be refreshed. "
                + "Please sign in again and restart the import.");
        default: {
            const { cause } = error;
            const reason = cause instanceof Error ? cause.message : String(cause);
            return new Error(`The OneNote connection could not be refreshed (${reason}). `
                + "Please sign in again.");
        }
    }
}
