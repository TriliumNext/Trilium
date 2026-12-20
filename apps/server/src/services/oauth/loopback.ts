/**
 * @module
 *
 * The sign-in by a loopback redirect of the desktop app, which opens the browser of the machine
 * and waits for the provider's redirect on a listener of its own. The desktop registers its flow at
 * start, so that server code can run it without importing Electron. A server registers none.
 */
import type { OAuthProviderConfig, OAuthRequestOptions, TokenResponse } from "./oauth.js";

/** The ways that a loopback sign-in ends without a code. */
export type LoopbackFailure =
    /** The user declined at the provider (`access_denied`). */
    | "declined"
    /** The provider redirected with another `error`. */
    | "exchange"
    /** The user did not complete the sign-in in time. */
    | "expired"
    /** The caller's signal aborted the sign-in. */
    | "cancelled";

/** A loopback sign-in that ended without a code. Its message holds no text of the provider. */
export class LoopbackError extends Error {

    constructor(readonly code: LoopbackFailure, message: string) {
        super(message);
        this.name = "LoopbackError";
    }

}

export interface LoopbackOptions {
    /**
     * The host of the redirect address: `localhost` by default, which Microsoft registers, or
     * `127.0.0.1`, which a "Desktop app" client of Google takes. The listener binds the loopback
     * addresses that the host names.
     */
    redirectHost?: "localhost" | "127.0.0.1";
    /** Ends the sign-in: the listener closes, and the flow rejects as `cancelled`. */
    signal?: AbortSignal;
    /** How the token request reaches the provider. */
    request?: OAuthRequestOptions;
}

/**
 * Runs an authorization code flow with a loopback redirect, and returns the token answer.
 *
 * @throws LoopbackError, or the OAuthError of the token request.
 */
export type LoopbackFlow = (
    config: OAuthProviderConfig,
    options?: LoopbackOptions
) => Promise<TokenResponse>;

let flow: LoopbackFlow | null = null;

/** Registers the loopback flow of the desktop app. */
export function registerLoopbackFlow(registered: LoopbackFlow | null) {
    flow = registered;
}

/** The loopback flow of the desktop app, or `null` on a server. */
export function getLoopbackFlow(): LoopbackFlow | null {
    return flow;
}
