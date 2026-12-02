import { becca, cls, getSql, options as optionService } from "@triliumnext/core";
import { getConfig, initConfig } from "@triliumnext/core/src/services/config.js";
import {
    createUnavailableKeyring,
    initKeyring,
    KeyringError,
    type WriteGuard
} from "@triliumnext/core/src/services/keyring/keyring.js";
import {
    writeDefinition
} from "@triliumnext/core/src/services/notifications/channels/records.js";
import {
    onAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { ChannelSendError } from "@triliumnext/core/src/services/notifications/channels/types.js";
import { getNotificationForwarder } from "@triliumnext/core/src/services/notifications/index.js";
import { MemoryKeyring } from "@triliumnext/core/src/test/memory_keyring.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
    addEmailRecord,
    addOAuthChannel,
    deferred,
    getStoredTokens,
    putEmailEntry,
    SIGNED_IN_AT,
    storeTokens,
    tokenAnswer
} from "../../../../spec/support/email_oauth.js";
import { clearItems, loadItems, SECRETS_OWNER, updateItem } from "../channel_secrets.js";
import {
    EMAIL_TYPE,
    type EmailEntry,
    getEmailEntry,
    toEntry,
    toStoredEntry
} from "./email_settings.js";
import {
    forgetTokens,
    getAccessToken,
    getLoopbackHost,
    getProviderConfig,
    getTokenRequestOptions,
    isTokenSize,
    keepSignInsAlive,
    renewAccessToken,
    resetOAuthTokens,
    startKeepAlive,
    TOKEN_MAX_BYTES
} from "./oauth_tokens.js";

const safeFetch = vi.hoisted(() =>
    vi.fn<(url: string, init?: RequestInit, policy?: unknown) => Promise<Response>>());
vi.mock("../../safe_fetch.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../safe_fetch.js")>(),
    safeFetch
}));

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A keyring whose writes of the entries a spec can fail. */
class FailingKeyring extends MemoryKeyring {

    failure: KeyringError | null = null;

    override set(owner: string, name: string, value: string, guard?: WriteGuard) {
        if (owner === SECRETS_OWNER && this.failure) {
            return Promise.reject(this.failure);
        }
        return super.set(owner, name, value, guard);
    }

}

let keyring: FailingKeyring;

beforeEach(async () => {
    cls.init(() => getSql().transactional(() => {
        getSql().execute("DELETE FROM notification_channel_records");
        getSql().execute(
            "DELETE FROM entity_changes WHERE entityName = 'notification_channel_records'");
        optionService.setOption("syncServerHost", "");
    }));
    becca.notificationChannelRecords = {};
    keyring = new FailingKeyring();
    await keyring.setDocument("documentA");
    initKeyring(keyring);
    clearItems();
    await loadItems();
    safeFetch.mockReset();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetOAuthTokens();
    clearItems();
    initKeyring(createUnavailableKeyring());
});

describe("the providers", () => {
    it("name the endpoints, scopes and parameters of Google and of a Microsoft tenant", () => {
        const signIn = {
            method: "oauth2", provider: "google", user: "a@example.com", clientId: "id-1"
        } as const;
        expect(getProviderConfig(signIn)).toEqual({
            clientId: "id-1",
            authorizeEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
            tokenEndpoint: "https://oauth2.googleapis.com/token",
            scopes: "https://mail.google.com/",
            authorizeParams: {
                access_type: "offline", prompt: "consent", login_hint: "a@example.com"
            }
        });
        expect(getProviderConfig({ ...signIn, clientSecret: "secret-1" }))
            .toMatchObject({ clientId: "id-1", clientSecret: "secret-1" });

        const microsoft = getProviderConfig({ ...signIn, provider: "microsoft" });
        expect(microsoft).toEqual({
            clientId: "id-1",
            authorizeEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
            tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
            deviceCodeEndpoint:
                "https://login.microsoftonline.com/common/oauth2/v2.0/devicecode",
            scopes: "https://outlook.office.com/SMTP.Send offline_access",
            authorizeParams: {
                prompt: "select_account", login_hint: "a@example.com", response_mode: "query"
            }
        });
        expect(getProviderConfig({ ...signIn, provider: "microsoft", tenant: "contoso.com" })
            .tokenEndpoint).toBe("https://login.microsoftonline.com/contoso.com/oauth2/v2.0/token");
        expect(getLoopbackHost("google")).toBe("127.0.0.1");
        expect(getLoopbackHost("microsoft")).toBe("localhost");
    });

    it("reach a token endpoint through safeFetch, with no redirect, ten seconds and 64 KiB",
        async () => {
            const signal = new AbortController().signal;
            const options = getTokenRequestOptions(signal);
            expect(options).toMatchObject({
                timeoutMs: 10 * SECOND, signal, maxResponseBytes: 64 * 1024
            });
            safeFetch.mockResolvedValue(new Response("{}"));
            await options.fetch?.("https://oauth2.googleapis.com/token", { method: "POST" });
            expect(safeFetch).toHaveBeenCalledWith("https://oauth2.googleapis.com/token",
                { method: "POST" }, { maxRedirects: 0, timeoutMs: 10 * SECOND });
            expect(isTokenSize("a".repeat(TOKEN_MAX_BYTES), "b")).toBe(true);
            expect(isTokenSize("a", "é".repeat(TOKEN_MAX_BYTES / 2 + 1))).toBe(false);
        });
});

describe("the access token of an attempt", () => {
    it("takes the stored token while it is valid for another minute", async () => {
        const entry = await signedIn("mailA");
        expect(await getAccessToken("mailA", entry, signal()))
            .toEqual({ token: "access-1", isRefreshed: false });
        expect(safeFetch).not.toHaveBeenCalled();
    });

    it("refreshes an expiring token first, keeps the rotated refresh token and the version",
        async () => {
            const entry = await signedIn("mailA",
                { accessTokenExpiresAt: Date.now() + 30 * SECOND },
                { provider: "microsoft", tenant: "organizations" });
            safeFetch.mockResolvedValue(tokenAnswer());
            expect(await getAccessToken("mailA", entry, signal()))
                .toEqual({ token: "access-2", isRefreshed: true });

            const [ url, init ] = safeFetch.mock.calls[0];
            expect(url).toBe("https://login.microsoftonline.com/organizations/oauth2/v2.0/token");
            expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toEqual({
                client_id: "client-1",
                grant_type: "refresh_token",
                refresh_token: "refresh-1",
                scope: "https://outlook.office.com/SMTP.Send offline_access"
            });
            const stored = getEmailEntry("mailA") as EmailEntry;
            expect(getStoredTokens("mailA")).toMatchObject({
                grantId: "grant-1", accessToken: "access-2", refreshToken: "refresh-2"
            });
            expect(getStoredTokens("mailA")?.accessTokenExpiresAt)
                .toBeGreaterThan(Date.now() + 59 * MINUTE);
            expect(getStoredTokens("mailA")?.refreshedAt).not.toBe(SIGNED_IN_AT);
            expect(stored).toMatchObject({
                settingsRevision: entry.settingsRevision, isAccepted: true
            });

            // An answer without a refresh token keeps the stored one.
            await storeTokens("mailA", { accessTokenExpiresAt: Date.now() - SECOND });
            safeFetch.mockResolvedValue(tokenAnswer({ refresh_token: undefined }));
            await getAccessToken("mailA", getEmailEntry("mailA") as EmailEntry, signal());
            expect(getStoredTokens("mailA")?.refreshToken).toBe("refresh-1");
        });

    it("shares one refresh among the attempts of a channel, and renews a valid token on demand",
        async () => {
            const entry = await signedIn("mailA", { accessTokenExpiresAt: undefined });
            const answer = deferred<Response>();
            safeFetch.mockReturnValue(answer.promise);
            const first = getAccessToken("mailA", entry, signal());
            const second = getAccessToken("mailA", entry, signal());
            answer.resolve(tokenAnswer());
            expect(await Promise.all([ first, second ])).toEqual([
                { token: "access-2", isRefreshed: true }, { token: "access-2", isRefreshed: true }
            ]);
            expect(safeFetch).toHaveBeenCalledTimes(1);

            safeFetch.mockResolvedValue(tokenAnswer({ access_token: "access-3" }));
            expect(await renewAccessToken("mailA", getEmailEntry("mailA") as EmailEntry,
                signal())).toEqual({ token: "access-3", isRefreshed: true });

            // A forgotten provider shares nothing with the next one; another channel keeps its own.
            const held = deferred<void>();
            safeFetch.mockImplementation(() =>
                held.promise.then(() => tokenAnswer({ access_token: "access-4" })));
            await getAccessToken("mailB", await signedIn("mailB"), signal());
            const old = renewAccessToken("mailA", getEmailEntry("mailA") as EmailEntry,
                signal());
            forgetTokens("mailA");
            const fresh = renewAccessToken("mailA", getEmailEntry("mailA") as EmailEntry,
                signal());
            held.resolve();
            await Promise.allSettled([ old, fresh ]);
            expect(safeFetch).toHaveBeenCalledTimes(4);
        });

    it("marks a refresh token that the provider refuses, and asks for no token after it",
        async () => {
            for (const error of [ "invalid_grant", "invalid_client", "unauthorized_client" ]) {
                const entry = await signedIn(error, { accessTokenExpiresAt: Date.now() });
                safeFetch.mockResolvedValue(tokenAnswer({ error }, 400));
                expect(await failureOf(getAccessToken(error, entry, signal()))).toEqual({
                    code: "auth", isDeferred: true, retryAfterMs: HOUR
                });
                expect(getStoredTokens(error)).toMatchObject({ isRefused: true });
            }
            safeFetch.mockClear();
            expect(await failureOf(getAccessToken("invalid_grant",
                getEmailEntry("invalid_grant") as EmailEntry, signal())))
                .toMatchObject({ code: "auth", isDeferred: true });
            expect(safeFetch).not.toHaveBeenCalled();
        });

    it("defers a refresh that fails otherwise, without a mark, and ends an aborted one as timeout",
        async () => {
            const entry = await signedIn("mailA", { accessTokenExpiresAt: Date.now() });
            const transient = { code: "network", isDeferred: true, retryAfterMs: 5 * MINUTE };
            safeFetch.mockResolvedValue(tokenAnswer({ error: "temporarily_unavailable" }, 503));
            expect(await failureOf(getAccessToken("mailA", entry, signal()))).toEqual(transient);
            safeFetch.mockRejectedValue(new Error("ECONNRESET"));
            expect(await failureOf(getAccessToken("mailA", entry, signal()))).toEqual(transient);
            for (const answer of [ { expires_in: undefined }, { expires_in: 0 },
                { refresh_token: 7 }, { access_token: "a".repeat(TOKEN_MAX_BYTES + 1) } ]) {
                safeFetch.mockResolvedValue(tokenAnswer(answer));
                expect(await failureOf(getAccessToken("mailA", entry, signal())))
                    .toEqual(transient);
            }
            // A refusal without an OAuth error is no refusal of the refresh token.
            safeFetch.mockResolvedValue(new Response("{}", { status: 400 }));
            expect(await failureOf(getAccessToken("mailA", entry, signal()))).toEqual(transient);
            expect(getStoredTokens("mailA")).toMatchObject(
                { accessToken: "access-1", refreshToken: "refresh-1" });
            expect(getStoredTokens("mailA")?.isRefused).toBeUndefined();

            // A request that never answers, but for its signal.
            safeFetch.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
                const abort = () => reject(new DOMException("aborted", "AbortError"));
                if (init?.signal?.aborted) {
                    abort();
                }
                init?.signal?.addEventListener("abort", abort);
            }));
            expect(await failureOf(getAccessToken("mailA", entry, AbortSignal.abort())))
                .toEqual({ code: "timeout" });
        });

    it("answers a channel without tokens as not signed in, with no request", async () => {
        const entry = await addOAuthChannel("mailA");
        expect(await failureOf(getAccessToken("mailA", entry, signal())))
            .toEqual({ code: "auth", isDeferred: true, retryAfterMs: HOUR });
        expect(await failureOf(renewAccessToken("mailA", entry, signal())))
            .toMatchObject({ code: "auth" });

        // The entry that the attempt read is gone, unknown, or has a password now.
        const signedInEntry = await signedIn("mailB");
        await putEmailEntry("mailB", {
            server: { host: "smtp.gmail.com", port: 465, security: "tls" },
            signIn: { method: "password", user: "alerts@example.com", password: "app-1" },
            message: { fromAddress: "alerts@example.com", to: "me@example.org" }
        });
        expect(await failureOf(getAccessToken("mailB", signedInEntry, signal())))
            .toMatchObject({ code: "auth" });
        clearItems();
        expect(await failureOf(getAccessToken("mailB", signedInEntry, signal())))
            .toMatchObject({ code: "auth" });
        expect(safeFetch).not.toHaveBeenCalled();
    });
});

describe("a refresh that the settings overtake", () => {
    it.each([
        [ "a sign-out", (channelId: string) => updateTokens(channelId, () => undefined) ],
        [ "a new sign-in", (channelId: string) => storeTokens(channelId, { grantId: "grant-2" }) ],
        [ "a replacement", (channelId: string) => putEmailEntry(channelId, {
            server: { host: "smtp.gmail.com", port: 587, security: "starttls" },
            signIn: {
                method: "oauth2", provider: "google", user: "alerts@example.com",
                clientId: "client-1"
            },
            message: { fromAddress: "alerts@example.com", to: "me@example.org" }
        }) ],
        [ "a reset of the keyring",
            async () => keyring.reset(keyring.getStatus().installation) ],
        [ "a write of an entry that this version cannot read", (channelId: string) =>
            keyring.set(SECRETS_OWNER, channelId, JSON.stringify({ type: EMAIL_TYPE, v: 2 })) ]
    ])("drops the tokens of a refresh after %s, and writes nothing", async (_cause, overtake) => {
        const entry = await signedIn("mailA", { accessTokenExpiresAt: Date.now() });
        const answer = deferred<Response>();
        safeFetch.mockReturnValue(answer.promise);
        const pending = getAccessToken("mailA", entry, signal());
        await vi.waitFor(() => expect(safeFetch).toHaveBeenCalled());
        await overtake("mailA");
        const before = getEmailEntry("mailA");
        answer.resolve(tokenAnswer());
        expect(await failureOf(pending)).toEqual({
            code: "auth", isDeferred: true, retryAfterMs: HOUR
        });
        expect(getEmailEntry("mailA")).toEqual(before);
        expect(JSON.stringify(await keyring.get(SECRETS_OWNER, "mailA"))).not.toContain("access-2");
    });

    it("goes on with the new token from memory where the keyring refuses the write, not as stale",
        async () => {
            const entry = await signedIn("mailA", { accessTokenExpiresAt: Date.now() });
            safeFetch.mockImplementation(async () => tokenAnswer());
            keyring.failure = new KeyringError("failed");
            expect(await getAccessToken("mailA", entry, signal()))
                .toEqual({ token: "access-2", isRefreshed: true });
            expect(getStoredTokens("mailA")).toMatchObject({ accessToken: "access-1" });

            keyring.failure = new KeyringError("stale");
            expect(await failureOf(getAccessToken("mailA", entry, signal())))
                .toMatchObject({ code: "auth", isDeferred: true });
        });

    it("keeps the tokens that the keyring refused in memory, and stores them at a later attempt",
        async () => {
            const entry = await signedIn("mailA", { accessTokenExpiresAt: Date.now() });
            safeFetch.mockImplementation(async () => tokenAnswer());
            keyring.failure = new KeyringError("failed");
            await getAccessToken("mailA", entry, signal());
            expect(await getAccessToken("mailA", entry, signal()))
                .toEqual({ token: "access-2", isRefreshed: false });
            expect(safeFetch).toHaveBeenCalledTimes(1);

            safeFetch.mockImplementation(async () =>
                tokenAnswer({ access_token: "access-3", refresh_token: "refresh-3" }));
            expect(await renewAccessToken("mailA", entry, signal()))
                .toEqual({ token: "access-3", isRefreshed: true });
            expect(new URLSearchParams(String(safeFetch.mock.calls[1]?.[1]?.body))
                .get("refresh_token")).toBe("refresh-2");

            keyring.failure = null;
            expect(await getAccessToken("mailA", entry, signal()))
                .toEqual({ token: "access-3", isRefreshed: false });
            expect(safeFetch).toHaveBeenCalledTimes(2);
            expect(getStoredTokens("mailA")).toMatchObject({
                accessToken: "access-3", refreshToken: "refresh-3"
            });
            expect(getStoredTokens("mailA")?.refreshedAt).not.toBe(SIGNED_IN_AT);
        });

    it("keeps the tokens of a refresh that a write of older tokens finishes after", async () => {
        const entry = await signedIn("mailA", { accessTokenExpiresAt: Date.now() });
        safeFetch.mockImplementation(async () => tokenAnswer());
        keyring.failure = new KeyringError("failed");
        await getAccessToken("mailA", entry, signal());
        keyring.failure = null;

        // Two attempts write the refused tokens; the second write waits while a refresh starts.
        const held = deferred<void>();
        const set = keyring.set.bind(keyring);
        vi.spyOn(keyring, "set")
            .mockImplementationOnce(set)
            .mockImplementationOnce(async (...args) => {
                await held.promise;
                return set(...args);
            })
            .mockRejectedValueOnce(new KeyringError("failed"));
        const first = getAccessToken("mailA", entry, signal());
        const second = getAccessToken("mailA", entry, signal());
        expect(await first).toEqual({ token: "access-2", isRefreshed: false });
        safeFetch.mockImplementation(async () =>
            tokenAnswer({ access_token: "access-3", refresh_token: "refresh-3" }));
        const renewed = renewAccessToken("mailA", entry, signal());
        await vi.waitFor(() => expect(safeFetch).toHaveBeenCalledTimes(2));
        held.resolve();

        expect(await second).toEqual({ token: "access-3", isRefreshed: false });
        expect(await renewed).toEqual({ token: "access-3", isRefreshed: true });
        expect(getStoredTokens("mailA")).toMatchObject({ accessToken: "access-2" });
        expect(await getAccessToken("mailA", entry, signal()))
            .toEqual({ token: "access-3", isRefreshed: false });
        expect(getStoredTokens("mailA")).toMatchObject({
            accessToken: "access-3", refreshToken: "refresh-3"
        });
        expect(safeFetch).toHaveBeenCalledTimes(2);
    });
});

describe("the keep-alive", () => {
    it("refreshes the sign-ins whose last refresh is older than seven days", async () => {
        const now = Date.now();
        await signedIn("mailOld", { refreshedAt: toTime(now - 8 * DAY) });
        await signedIn("mailRecent", { refreshedAt: toTime(now - 6 * DAY) });
        await signedIn("mailRefused", { refreshedAt: toTime(now - 8 * DAY), isRefused: true });
        await addOAuthChannel("mailSignedOut");
        addEmailRecord("mailPassword");
        await putEmailEntry("mailPassword", {
            server: { host: "smtp.gmail.com", port: 465, security: "tls" },
            signIn: { method: "password", user: "alerts@example.com", password: "app-1" },
            message: { fromAddress: "alerts@example.com", to: "me@example.org" }
        });
        addEmailRecord("mailDeleted", true);
        addWebhookRecord("hookA");
        safeFetch.mockResolvedValue(tokenAnswer());
        await keepSignInsAlive(now);
        expect(safeFetch).toHaveBeenCalledTimes(1);
        expect(getStoredTokens("mailOld")).toMatchObject({ accessToken: "access-2" });
        expect(getStoredTokens("mailRecent")).toMatchObject({ accessToken: "access-1" });
    });

    it("stores the tokens that the keyring refused, and counts their age from their refresh",
        async () => {
            const now = Date.now();
            const entry = await signedIn("mailA",
                { accessTokenExpiresAt: now, refreshedAt: toTime(now - 8 * DAY) });
            safeFetch.mockImplementation(async () => tokenAnswer());
            keyring.failure = new KeyringError("failed");
            await getAccessToken("mailA", entry, signal());

            keyring.failure = null;
            safeFetch.mockImplementation(async () => tokenAnswer({ access_token: "access-3" }));
            await keepSignInsAlive(now);
            expect(safeFetch).toHaveBeenCalledTimes(1);
            expect(getStoredTokens("mailA")).toMatchObject({
                accessToken: "access-2", refreshToken: "refresh-2"
            });
        });

    it("marks a refused one and tells the channel, and swallows a failure that can pass",
        async () => {
            const now = Date.now();
            await signedIn("mailA", { refreshedAt: toTime(now - 8 * DAY) });
            const changed: string[] = [];
            const stop = onAddressChanged((channelId) => changed.push(channelId));
            try {
                safeFetch.mockResolvedValue(tokenAnswer({ error: "temporarily_unavailable" }, 503));
                await keepSignInsAlive(now);
                expect(getStoredTokens("mailA")?.isRefused).toBeUndefined();
                expect(changed).toEqual([]);

                safeFetch.mockResolvedValue(tokenAnswer({ error: "invalid_grant" }, 400));
                await keepSignInsAlive(now);
                expect(getStoredTokens("mailA")).toMatchObject({ isRefused: true });
                expect(changed).toEqual([ "mailA" ]);
            } finally {
                stop();
            }
        });

    it("talks to no provider off the forwarding instance, while the channels are off or paused",
        async () => {
            const now = Date.now();
            await signedIn("mailA", { refreshedAt: toTime(now - 8 * DAY) });
            safeFetch.mockResolvedValue(tokenAnswer());

            cls.init(() => optionService.setOption("syncServerHost", "https://sync.example"));
            await keepSignInsAlive(now);
            cls.init(() => optionService.setOption("syncServerHost", ""));
            const original = getConfig();
            initConfig({
                ...original,
                Notifications: {
                    allowLocalNetworkWebhooks: true,
                    ...original.Notifications,
                    channelsDisabled: true
                }
            });
            try {
                await keepSignInsAlive(now);
            } finally {
                initConfig(original);
            }
            const pause = vi.spyOn(getNotificationForwarder(), "isPaused").mockReturnValue(true);
            await keepSignInsAlive(now);
            expect(safeFetch).not.toHaveBeenCalled();

            pause.mockReturnValue(false);
            await keepSignInsAlive(now);
            expect(safeFetch).toHaveBeenCalledTimes(1);
        });

    it("runs a minute after the start, then once a day", async () => {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout", "Date" ] });
        await signedIn("mailA", { refreshedAt: toTime(Date.now() - 8 * DAY) });
        safeFetch.mockImplementation(async () => tokenAnswer());
        startKeepAlive();
        startKeepAlive();
        await vi.advanceTimersByTimeAsync(MINUTE - SECOND);
        expect(safeFetch).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(SECOND);
        await vi.waitFor(() => expect(safeFetch).toHaveBeenCalledTimes(1));

        await storeTokens("mailA", { refreshedAt: toTime(Date.now() - 8 * DAY) });
        await vi.advanceTimersByTimeAsync(DAY);
        await vi.waitFor(() => expect(safeFetch).toHaveBeenCalledTimes(2));

        resetOAuthTokens();
        await vi.advanceTimersByTimeAsync(2 * DAY);
        expect(safeFetch).toHaveBeenCalledTimes(2);
    });
});

/** An OAuth channel of Google, signed in with the stored tokens of `storeTokens()`. */
async function signedIn(
    channelId: string,
    tokens: Parameters<typeof storeTokens>[1] = {},
    options: Parameters<typeof addOAuthChannel>[1] = {}
) {
    await addOAuthChannel(channelId, options);
    return storeTokens(channelId, tokens);
}

/** Changes the tokens of an entry, as a sign-out or a sign-in writes them. */
async function updateTokens(channelId: string, change: () => undefined) {
    await updateItem(channelId, EMAIL_TYPE, (current) => {
        const entry = toEntry(current) as EmailEntry;
        return toStoredEntry({
            ...entry, signIn: { ...entry.signIn, tokens: change() } as EmailEntry["signIn"]
        });
    });
}

function addWebhookRecord(channelId: string) {
    cls.init(() => writeDefinition(channelId,
        { v: 1, type: "webhook", title: "Hook", config: { template: "" } }));
}

function toTime(ms: number) {
    return new Date(ms).toISOString().replace("T", " ");
}

function signal() {
    return new AbortController().signal;
}

async function failureOf(promise: Promise<unknown>) {
    try {
        await promise;
    } catch (e) {
        if (e instanceof ChannelSendError) {
            return { code: e.code, ...e.details };
        }
        throw e;
    }
    throw new Error("The promise did not fail.");
}
