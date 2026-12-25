import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ONENOTE_OAUTH } from "../import/onenote/oauth.js";
import oauth, {
    OAuthError,
    type OAuthProviderConfig,
    pollDeviceToken,
    requestDeviceCode
} from "./oauth.js";

const CONFIG: OAuthProviderConfig = {
    authorizeEndpoint: "https://login.example.com/authorize",
    tokenEndpoint: "https://login.example.com/token",
    deviceCodeEndpoint: "https://login.example.com/devicecode",
    clientId: "client-123",
    scopes: "offline_access User.Read Notes.Read"
};
const TOKENS = { access_token: "access-token", expires_in: 3600, token_type: "Bearer" };
const DEVICE = {
    device_code: "device-secret",
    user_code: "ABCD-1234",
    verification_uri: "https://microsoft.com/devicelogin",
    expires_in: 900,
    interval: 5
};

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);

function jsonResponse(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), { status });
}

/** Answers every request with a new response, since the body of one is read once. */
function answerAlways(status: number, body: unknown) {
    fetchMock.mockImplementation(() => Promise.resolve(jsonResponse(status, body)));
}

/** The urlencoded body the mocked fetch received on its `call`-th invocation. */
function sentBody(call = 0): URLSearchParams {
    return new URLSearchParams(String(fetchMock.mock.calls[call]?.[1]?.body));
}

/** A fetch that answers only when the signal of its request aborts, with the abort. */
function answerOnAbort() {
    fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init?.signal?.reason));
    }));
}

/** The code and the OAuth error of a rejection, which must be an OAuthError. */
async function failureOf(promise: Promise<unknown>) {
    try {
        await promise;
    } catch (e) {
        if (e instanceof OAuthError) {
            return { code: e.code, oauthError: e.oauthError, message: e.message };
        }
        throw e;
    }
    throw new Error("The request did not fail.");
}

afterEach(() => {
    fetchMock.mockReset();
    vi.restoreAllMocks();
});

describe("authorization code flow", () => {
    it("generates a fresh PKCE pair whose challenge is the S256 hash of the verifier", () => {
        const first = oauth.generatePkce();
        const second = oauth.generatePkce();

        expect(first.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(first.challenge).toBe(createHash("sha256").update(first.verifier).digest("base64url"));
        expect(second.verifier).not.toBe(first.verifier);
    });

    it("generates a random 128-bit hex state", () => {
        const state = oauth.generateState();
        expect(state).toMatch(/^[0-9a-f]{32}$/);
        expect(oauth.generateState()).not.toBe(state);
    });

    it("builds the authorization URL with the PKCE challenge, state and redirect URI", () => {
        const url = new URL(oauth.buildAuthorizationUrl(CONFIG, {
            redirectUri: "http://127.0.0.1:5000/callback",
            state: "state-1",
            challenge: "challenge-1"
        }));

        expect(`${url.origin}${url.pathname}`).toBe(CONFIG.authorizeEndpoint);
        expect(Object.fromEntries(url.searchParams)).toEqual({
            client_id: "client-123",
            response_type: "code",
            redirect_uri: "http://127.0.0.1:5000/callback",
            scope: CONFIG.scopes,
            state: "state-1",
            code_challenge: "challenge-1",
            code_challenge_method: "S256"
        });
    });

    it("adds the parameters of the provider, which cannot replace the standard ones", () => {
        const url = new URL(oauth.buildAuthorizationUrl({
            ...CONFIG,
            authorizeParams: {
                prompt: "consent",
                login_hint: "alerts@example.com",
                state: "forged",
                client_id: "other-client",
                redirect_uri: "https://attacker.example/",
                code_challenge_method: "plain"
            }
        }, { redirectUri: "http://127.0.0.1:5000/", state: "state-1", challenge: "challenge-1" }));

        expect(Object.fromEntries(url.searchParams)).toEqual({
            prompt: "consent",
            login_hint: "alerts@example.com",
            client_id: "client-123",
            response_type: "code",
            redirect_uri: "http://127.0.0.1:5000/",
            scope: CONFIG.scopes,
            state: "state-1",
            code_challenge: "challenge-1",
            code_challenge_method: "S256"
        });
        // The OneNote importer keeps its query response mode.
        const oneNote = new URL(oauth.buildAuthorizationUrl(ONENOTE_OAUTH,
            { redirectUri: "http://localhost:5000/", state: "s", challenge: "c" }));
        expect(oneNote.searchParams.get("response_mode")).toBe("query");
    });

    it("exchanges the code together with the verifier for tokens", async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, TOKENS));

        const tokens = await oauth.exchangeCodeForToken(CONFIG, { code: "code-1", verifier: "verifier-1", redirectUri: "http://127.0.0.1:5000/callback" });

        expect(fetchMock).toHaveBeenCalledWith(CONFIG.tokenEndpoint, expect.objectContaining({ method: "POST" }));
        expect(Object.fromEntries(sentBody())).toEqual({
            client_id: "client-123",
            grant_type: "authorization_code",
            code: "code-1",
            code_verifier: "verifier-1",
            redirect_uri: "http://127.0.0.1:5000/callback",
            scope: CONFIG.scopes
        });
        expect(tokens.access_token).toBe("access-token");
    });

    it("refreshes the access token with the refresh token", async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, { access_token: "renewed", expires_in: 3600, token_type: "Bearer" }));

        const tokens = await oauth.refreshAccessToken(CONFIG, { refreshToken: "refresh-1" });

        expect(Object.fromEntries(sentBody())).toEqual({
            client_id: "client-123",
            grant_type: "refresh_token",
            refresh_token: "refresh-1",
            scope: CONFIG.scopes
        });
        expect(tokens.access_token).toBe("renewed");
    });

    it("sends a client secret with every token request, and never to the device code endpoint",
        async () => {
            const withSecret = { ...CONFIG, clientSecret: "client-secret-1" };
            answerAlways(200, TOKENS);
            await oauth.exchangeCodeForToken(withSecret,
                { code: "c", verifier: "v", redirectUri: "r" });
            await oauth.refreshAccessToken(withSecret, { refreshToken: "refresh-1" });
            expect(await pollDeviceToken(withSecret, "device-secret"))
                .toMatchObject({ status: "success" });
            answerAlways(200, DEVICE);
            await requestDeviceCode(withSecret);

            expect([ 0, 1, 2, 3 ].map((call) => sentBody(call).get("client_secret")))
                .toEqual([ "client-secret-1", "client-secret-1", "client-secret-1", null ]);
            expect(fetchMock.mock.calls[3]?.[0]).toBe(CONFIG.deviceCodeEndpoint);
        });

    it("rejects a token response that is an error or carries no access token", async () => {
        fetchMock.mockResolvedValue(jsonResponse(400, { error: "invalid_grant", error_description: "The refresh token has expired." }));
        await expect(oauth.refreshAccessToken(CONFIG, { refreshToken: "stale" }))
            .rejects.toThrow("OAuth token request failed: The refresh token has expired.");

        fetchMock.mockResolvedValue(jsonResponse(400, { error: "invalid_grant" }));
        await expect(oauth.exchangeCodeForToken(CONFIG, { code: "used", verifier: "v", redirectUri: "r" }))
            .rejects.toThrow("OAuth token request failed: invalid_grant");

        // A 200 without an access token is not a usable answer either.
        fetchMock.mockResolvedValue(jsonResponse(200, { token_type: "Bearer" }));
        await expect(oauth.exchangeCodeForToken(CONFIG, { code: "c", verifier: "v", redirectUri: "r" }))
            .rejects.toThrow("OAuth token request failed: HTTP 200");
    });

    it("tells a refusal of the provider from an answer outside the protocol", async () => {
        const refresh = () => oauth.refreshAccessToken(CONFIG, { refreshToken: "r" });
        fetchMock.mockResolvedValue(jsonResponse(400,
            { error: "invalid_grant", error_description: "Gone." }));
        expect(await failureOf(refresh())).toEqual({
            code: "refused", oauthError: "invalid_grant",
            message: "OAuth token request failed: Gone."
        });
        // An error that is not a text, or empty, names no OAuth error.
        for (const error of [ 7, "" ]) {
            fetchMock.mockResolvedValue(jsonResponse(401, { error }));
            expect(await failureOf(refresh())).toMatchObject(
                { code: "refused", oauthError: undefined });
        }
        for (const body of [ { access_token: 7 }, { access_token: "" }, {} ]) {
            fetchMock.mockResolvedValue(jsonResponse(200, body));
            expect(await failureOf(refresh()), JSON.stringify(body))
                .toMatchObject({ code: "invalid-response", oauthError: undefined });
        }
    });
});

describe("the requests of the client", () => {
    it("uses an injected fetch instead of the global one", async () => {
        const injected = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
            () => Promise.resolve(jsonResponse(200, TOKENS)));

        await oauth.refreshAccessToken(CONFIG, { refreshToken: "r" }, { fetch: injected });

        expect(injected).toHaveBeenCalledWith(CONFIG.tokenEndpoint,
            expect.objectContaining({ method: "POST" }));
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("ends a request after 30 seconds by default, or after the timeout of the caller",
        async () => {
            const timeout = vi.spyOn(AbortSignal, "timeout");
            answerAlways(200, TOKENS);
            await oauth.refreshAccessToken(CONFIG, { refreshToken: "r" });
            expect(timeout).toHaveBeenLastCalledWith(30_000);

            answerOnAbort();
            expect(await failureOf(oauth.refreshAccessToken(CONFIG, { refreshToken: "r" },
                { timeoutMs: 20 }))).toMatchObject({ code: "network" });
            expect(timeout).toHaveBeenLastCalledWith(20);
        });

    it("ends a request when the signal of the caller aborts, beside its timeout", async () => {
        answerOnAbort();
        const controller = new AbortController();
        const refreshing = failureOf(oauth.refreshAccessToken(CONFIG, { refreshToken: "r" },
            { signal: controller.signal }));
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
        controller.abort();
        expect(await refreshing).toEqual({
            code: "aborted", oauthError: undefined, message: "The OAuth request was aborted."
        });

        // A request whose own signal has not aborted fails for the network.
        fetchMock.mockRejectedValue(new Error("ECONNRESET"));
        expect(await failureOf(oauth.refreshAccessToken(CONFIG, { refreshToken: "r" },
            { signal: new AbortController().signal }))).toMatchObject(
            { code: "network", message: "ECONNRESET" });
    });

    it("fails for the network when the provider cannot be reached, with the reason kept",
        async () => {
            fetchMock.mockRejectedValue(new Error("getaddrinfo ENOTFOUND"));
            expect(await failureOf(requestDeviceCode(CONFIG))).toEqual({
                code: "network", oauthError: undefined, message: "getaddrinfo ENOTFOUND"
            });
            fetchMock.mockRejectedValue("socket hang up");
            expect(await failureOf(oauth.exchangeCodeForToken(CONFIG,
                { code: "c", verifier: "v", redirectUri: "r" }))).toMatchObject(
                { code: "network", message: "socket hang up" });
        });

    it("reads an answer up to its size, and cancels the rest of the body", async () => {
        const cancel = vi.fn();
        fetchMock.mockResolvedValue(new Response(new ReadableStream({
            pull(controller) {
                controller.enqueue(new Uint8Array(1024));
            },
            cancel
        })));
        expect(await failureOf(oauth.refreshAccessToken(CONFIG, { refreshToken: "r" },
            { maxResponseBytes: 4096 }))).toEqual({
            code: "too-large", oauthError: undefined,
            message: "The answer of the OAuth provider is too large."
        });
        await vi.waitFor(() => expect(cancel).toHaveBeenCalled());

        // A body that cannot be cancelled fails the same way.
        fetchMock.mockResolvedValue(new Response(new ReadableStream({
            pull(controller) {
                controller.enqueue(new Uint8Array(2048));
            },
            cancel() {
                throw new Error("The stream cannot be cancelled.");
            }
        })));
        expect(await failureOf(oauth.refreshAccessToken(CONFIG, { refreshToken: "r" },
            { maxResponseBytes: 1024 }))).toMatchObject({ code: "too-large" });

        // An answer of exactly the size passes, and one a byte larger does not.
        const body = JSON.stringify(TOKENS);
        fetchMock.mockResolvedValue(new Response(body, { status: 200 }));
        expect(await oauth.refreshAccessToken(CONFIG, { refreshToken: "r" },
            { maxResponseBytes: Buffer.byteLength(body) })).toMatchObject(TOKENS);
        fetchMock.mockResolvedValue(new Response(body, { status: 200 }));
        expect(await failureOf(oauth.refreshAccessToken(CONFIG, { refreshToken: "r" },
            { maxResponseBytes: Buffer.byteLength(body) - 1 }))).toMatchObject(
            { code: "too-large" });
    });

    it("reads an answer without a body, or with JSON that is not an object, as empty",
        async () => {
            const refresh = () => oauth.refreshAccessToken(CONFIG, { refreshToken: "r" });
            fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
            expect(await failureOf(refresh())).toEqual({
                code: "invalid-response", oauthError: undefined,
                message: "OAuth token request failed: HTTP 200"
            });
            fetchMock.mockResolvedValue(new Response("null", { status: 400 }));
            expect(await failureOf(refresh())).toMatchObject(
                { code: "refused", message: "OAuth token request failed: HTTP 400" });
            fetchMock.mockResolvedValue(new Response("42", { status: 200 }));
            expect(await failureOf(refresh())).toMatchObject({ code: "invalid-response" });
        });
});

describe("requestDeviceCode", () => {
    it("posts the client id and scopes to the device code endpoint and returns the codes", async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, {
            device_code: "device-secret",
            user_code: "ABCD-1234",
            verification_uri: "https://microsoft.com/devicelogin",
            expires_in: 900,
            interval: 5,
            message: "Go sign in."
        }));

        const result = await requestDeviceCode(CONFIG);

        expect(fetchMock).toHaveBeenCalledWith(CONFIG.deviceCodeEndpoint, expect.objectContaining({ method: "POST" }));
        const body = sentBody();
        expect(body.get("client_id")).toBe("client-123");
        expect(body.get("scope")).toBe("offline_access User.Read Notes.Read");

        expect(result).toEqual({
            device_code: "device-secret",
            user_code: "ABCD-1234",
            verification_uri: "https://microsoft.com/devicelogin",
            expires_in: 900,
            interval: 5,
            message: "Go sign in."
        });
    });

    it("surfaces the provider's error description on failure", async () => {
        fetchMock.mockResolvedValue(jsonResponse(400, { error: "invalid_client", error_description: "Client not enabled for device flow." }));

        await expect(requestDeviceCode(CONFIG)).rejects.toThrow("Client not enabled for device flow.");
    });

    it("falls back to the HTTP status when the response is not JSON (e.g. a proxy error page)", async () => {
        fetchMock.mockResolvedValue(new Response("<html>502</html>", { status: 502 }));

        await expect(requestDeviceCode(CONFIG)).rejects.toThrow("HTTP 502");
    });

    it("answers a refusal and an answer without both codes by a code", async () => {
        fetchMock.mockResolvedValue(jsonResponse(400, { error: "invalid_client" }));
        expect(await failureOf(requestDeviceCode(CONFIG))).toMatchObject(
            { code: "refused", oauthError: "invalid_client" });
        const bodies = [ { ...DEVICE, device_code: undefined }, { ...DEVICE, user_code: "" } ];
        for (const body of bodies) {
            fetchMock.mockResolvedValue(jsonResponse(200, body));
            expect(await failureOf(requestDeviceCode(CONFIG))).toMatchObject(
                { code: "invalid-response", oauthError: undefined });
        }
    });

    it("refuses a provider without a device code endpoint, before any request", async () => {
        const withoutDevice = { ...CONFIG, deviceCodeEndpoint: undefined };
        expect(await failureOf(requestDeviceCode(withoutDevice))).toEqual({
            code: "invalid-response", oauthError: undefined,
            message: "The provider has no device code endpoint."
        });
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe("pollDeviceToken", () => {
    it("exchanges the device code for tokens once the user has signed in", async () => {
        fetchMock.mockResolvedValue(jsonResponse(200, {
            token_type: "Bearer",
            access_token: "access-token",
            refresh_token: "refresh-token",
            expires_in: 3599
        }));

        const result = await pollDeviceToken(CONFIG, "device-secret");

        expect(fetchMock).toHaveBeenCalledWith(CONFIG.tokenEndpoint, expect.objectContaining({ method: "POST" }));
        const body = sentBody();
        expect(body.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:device_code");
        expect(body.get("device_code")).toBe("device-secret");
        expect(body.get("client_id")).toBe("client-123");
        expect(body.has("client_secret")).toBe(false);

        expect(result).toEqual({
            status: "success",
            tokens: expect.objectContaining({ access_token: "access-token", refresh_token: "refresh-token", expires_in: 3599 })
        });
    });

    it("reports pending while the user has not finished signing in", async () => {
        // `authorization_pending` is the normal keep-polling response; `slow_down` also means "not yet"
        // (just poll less eagerly), so both map to pending rather than an error.
        fetchMock.mockResolvedValue(jsonResponse(400, { error: "authorization_pending" }));
        await expect(pollDeviceToken(CONFIG, "device-secret")).resolves.toEqual({ status: "pending" });
    });

    it("reports pending with slowDown so the caller widens its polling interval", async () => {
        fetchMock.mockResolvedValue(jsonResponse(400, { error: "slow_down" }));
        await expect(pollDeviceToken(CONFIG, "device-secret")).resolves.toEqual({ status: "pending", slowDown: true });
    });

    it("throws a friendly error when the user declined (authorization_declined or access_denied)", async () => {
        for (const error of ["authorization_declined", "access_denied"]) {
            fetchMock.mockResolvedValue(jsonResponse(400, { error }));
            await expect(pollDeviceToken(CONFIG, "device-secret")).rejects.toThrow(/declined/);
            fetchMock.mockResolvedValue(jsonResponse(400, { error }));
            expect(await failureOf(pollDeviceToken(CONFIG, "device-secret")))
                .toMatchObject({ code: "declined", oauthError: error });
        }
    });

    it("throws a friendly error when the code expired before the user signed in", async () => {
        fetchMock.mockResolvedValue(jsonResponse(400, { error: "expired_token" }));

        await expect(pollDeviceToken(CONFIG, "device-secret")).rejects.toThrow(/expired/);
        fetchMock.mockResolvedValue(jsonResponse(400, { error: "expired_token" }));
        expect(await failureOf(pollDeviceToken(CONFIG, "device-secret"))).toEqual({
            code: "expired", oauthError: "expired_token",
            message: "The sign-in code expired before the sign-in was completed. Please try again."
        });
    });

    it("keeps polling (does not abandon the sign-in) on a transient network failure", async () => {
        fetchMock.mockRejectedValue(new Error("ECONNRESET"));

        await expect(pollDeviceToken(CONFIG, "device-secret")).resolves.toEqual({ status: "pending" });
    });

    it("keeps polling on an unrecognised or 5xx error rather than treating it as terminal", async () => {
        // A server-side hiccup at the token endpoint must not kill an otherwise valid sign-in; only the
        // known terminal outcomes (declined, expired) end it.
        fetchMock.mockResolvedValue(jsonResponse(500, { error: "temporarily_unavailable" }));
        await expect(pollDeviceToken(CONFIG, "device-secret")).resolves.toEqual({ status: "pending" });

        fetchMock.mockResolvedValue(new Response("<html>502 Bad Gateway</html>", { status: 502 }));
        await expect(pollDeviceToken(CONFIG, "device-secret")).resolves.toEqual({ status: "pending" });
    });

    it("names an OAuth error that it does not know in a client error, and polls on", async () => {
        fetchMock.mockResolvedValue(jsonResponse(400, { error: "invalid_client" }));
        await expect(pollDeviceToken(CONFIG, "device-secret"))
            .resolves.toEqual({ status: "pending", error: "invalid_client" });

        // An answer of 200 without tokens names none.
        fetchMock.mockResolvedValue(jsonResponse(200, { error: "unexpected" }));
        await expect(pollDeviceToken(CONFIG, "device-secret"))
            .resolves.toEqual({ status: "pending" });
        // Nor does an answer that is too large, which fails as a request.
        fetchMock.mockResolvedValue(new Response("x".repeat(64), { status: 400 }));
        await expect(pollDeviceToken(CONFIG, "device-secret", { maxResponseBytes: 16 }))
            .resolves.toEqual({ status: "pending" });
    });

    it("throws when the signal of the caller aborts the poll", async () => {
        answerOnAbort();
        const controller = new AbortController();
        const polling = failureOf(pollDeviceToken(CONFIG, "device-secret",
            { signal: controller.signal }));
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
        controller.abort();
        expect(await polling).toMatchObject({ code: "aborted" });
    });
});
