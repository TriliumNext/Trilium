import http from "node:http";
import type { AddressInfo } from "node:net";

import { deferred } from "@triliumnext/commons";
import {
    LoopbackError,
    type LoopbackOptions
} from "@triliumnext/server/src/services/oauth/loopback.js";
import oauth, {
    type OAuthProviderConfig,
    type TokenResponse
} from "@triliumnext/server/src/services/oauth/oauth.js";
import electron from "electron";
import { t } from "i18next";

/**
 * Generic desktop OAuth authorization-code-with-PKCE flow over a loopback redirect.
 *
 * Provider-agnostic: given any {@link OAuthProviderConfig} it runs the whole sign-in in the main
 * process and returns the raw token response, leaving provider-specific follow-up (account lookup,
 * token storage) to the caller. The consumers are the OneNote importer (see ./onenote.ts) and the
 * sign-in of the email channels, which server code reaches through `registerLoopbackFlow()`.
 *
 * Why this lives in the main process at all: the renderer talks to Express over the `trilium-app://`
 * custom protocol, so a request-derived redirect URI is unreachable (`http://app/...`) and the OAuth
 * callback would land in a different session than the one the renderer polls. Running the flow here,
 * with a throwaway loopback server as the redirect target, avoids both problems.
 *
 * A Microsoft registration lists `http://localhost` as a redirect URI ("Mobile and desktop
 * applications" platform), and a Google "Desktop app" client takes `http://127.0.0.1`. Providers
 * match loopback redirects on the host only, so the dynamic port is fine.
 *
 * Any process of the machine, and any page in a browser there, can reach the listener while it
 * waits. So it binds the loopback addresses of the redirect host instead of the name, answers 404
 * to a request of another `state`, and shows pages of fixed text.
 */

/** How long to wait for the user to complete sign-in before giving up and tearing the server down. */
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;
/** The ports that a sign-in tries when another process holds each one at an address. */
const PORT_TRIES = 5;
/** The addresses of each redirect host, which all listen on one port. */
const LOOPBACK_ADDRESSES: Record<RedirectHost, readonly [ string, ...string[] ]> = {
    "127.0.0.1": [ "127.0.0.1" ],
    localhost: [ "127.0.0.1", "::1" ]
};
/** The errors of a machine without the IPv6 loopback address, which listens on IPv4 alone. */
const NO_ADDRESS_CODES = new Set([ "EADDRNOTAVAIL", "EAFNOSUPPORT" ]);

type RedirectHost = NonNullable<LoopbackOptions["redirectHost"]>;

export async function authorizeViaLoopback(
    config: OAuthProviderConfig,
    options: LoopbackOptions = {}
): Promise<TokenResponse> {
    const { redirectHost = "localhost", signal, request } = options;
    if (signal?.aborted) {
        throw cancelled();
    }
    const { verifier, challenge } = oauth.generatePkce();
    const state = oauth.generateState();

    const loopback = await startLoopback(LOOPBACK_ADDRESSES[redirectHost], state, signal);
    const redirectUri = `http://${redirectHost}:${loopback.port}/`;
    try {
        const authorizationUrl = oauth.buildAuthorizationUrl(config,
            { redirectUri, state, challenge });
        electron.shell.openExternal(authorizationUrl);

        const code = await loopback.waitForCode;
        return await oauth.exchangeCodeForToken(config, { code, verifier, redirectUri }, request);
    } finally {
        loopback.close();
    }
}

interface Loopback {
    port: number;
    /** Resolves with the OAuth `code` of the redirect; rejects on error, timeout or abort. */
    waitForCode: Promise<string>;
    /** Closes the listeners and clears the timer. */
    close(): void;
}

/** Listens on every address of the redirect host, then waits for the redirect of the state. */
async function startLoopback(
    addresses: readonly [ string, ...string[] ],
    expectedState: string,
    signal: AbortSignal | undefined
): Promise<Loopback> {
    const { servers, port } = await listen(addresses);
    if (signal?.aborted) {
        closeAll(servers);
        throw cancelled();
    }

    const waitForCode = deferred<string>();
    const onRequest = (req: http.IncomingMessage, res: http.ServerResponse) => {
        const query = new URL(req.url ?? "/", "http://localhost").searchParams;
        const isExpected = query.get("state") === expectedState;
        const error = query.get("error");
        const code = query.get("code");
        if (isExpected && error !== null) {
            const isDeclined = error === "access_denied";
            respond(res, t(isDeclined ? "oauth_loopback.declined" : "oauth_loopback.failed"));
            waitForCode.reject(isDeclined
                ? new LoopbackError("declined", t("oauth_loopback.declined-error"))
                : new LoopbackError("exchange", t("oauth_loopback.failed-error")));
        } else if (isExpected && code) {
            respond(res, t("oauth_loopback.signed-in"));
            waitForCode.resolve(code);
        } else {
            // Another state, or a request that the sign-in did not ask for, such as /favicon.ico.
            res.writeHead(404).end();
        }
    };
    const onAbort = () => waitForCode.reject(cancelled());
    const timeout = setTimeout(() => waitForCode.reject(
        new LoopbackError("expired", t("oauth_loopback.expired-error"))), SIGN_IN_TIMEOUT_MS);
    signal?.addEventListener("abort", onAbort, { once: true });
    for (const server of servers) {
        server.on("request", onRequest);
    }

    return {
        port,
        waitForCode,
        close: () => {
            clearTimeout(timeout);
            signal?.removeEventListener("abort", onAbort);
            closeAll(servers);
        }
    };
}

/**
 * Listens on each address on one port, the first one picking it. When another process holds the
 * port at a later address, every address moves to another port: a browser that resolves the host
 * to that address would hand the code to that process.
 */
async function listen(addresses: readonly [ string, ...string[] ]) {
    const [ first, ...others ] = addresses;
    // The listeners of a held port close at the end, so that no later try picks that port again.
    const held: http.Server[] = [];
    try {
        for (let tries = 1; ; tries++) {
            const servers = [ await bind(first, 0) ];
            const port = getPort(servers[0]);
            try {
                for (const address of others) {
                    const server = await bindIfPresent(address, port);
                    if (server) {
                        servers.push(server);
                    }
                }
                return { servers, port };
            } catch (e) {
                held.push(...servers);
                if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE" || tries >= PORT_TRIES) {
                    throw e;
                }
            }
        }
    } finally {
        closeAll(held);
    }
}

/** Listens on an address, or answers `null` on a machine that does not have it. */
async function bindIfPresent(address: string, port: number) {
    try {
        return await bind(address, port);
    } catch (e) {
        if (NO_ADDRESS_CODES.has(String((e as NodeJS.ErrnoException).code))) {
            return null;
        }
        throw e;
    }
}

function bind(address: string, port: number): Promise<http.Server> {
    return new Promise((resolve, reject) => {
        const server = http.createServer();
        // Also after the listen: Node ends the process at an error event without a listener.
        server.on("error", reject);
        server.listen(port, address, () => resolve(server));
    });
}

function getPort(server: http.Server) {
    const address = server.address() as AddressInfo | null;
    return address?.port ?? 0;
}

function closeAll(servers: http.Server[]) {
    for (const server of servers) {
        server.close();
    }
}

function cancelled() {
    return new LoopbackError("cancelled", t("oauth_loopback.cancelled-error"));
}

/** Answers with a page of a fixed text, which holds nothing of the request. */
function respond(res: http.ServerResponse, message: string) {
    const title = escapeHtml(t("oauth_loopback.page-title"));
    res.writeHead(200, { "Content-Type": "text/html" }).end(
        `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head>`
        + `<body style="font-family: sans-serif; padding: 2rem; text-align: center;">`
        + `<p>${escapeHtml(message)}</p>`
        + `<script>setTimeout(() => window.close(), 1500);</script></body></html>`
    );
}

function escapeHtml(text: string): string {
    /* v8 ignore next -- the regex matches only the four mapped characters, so `?? c` never applies */
    return text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);
}
