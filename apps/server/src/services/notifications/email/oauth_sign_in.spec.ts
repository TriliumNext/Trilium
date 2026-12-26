import { createHash } from "node:crypto";

import type { NotificationEmailOAuthState } from "@triliumnext/commons";
import {
    becca, cls, events as eventService, getSql, options as optionService
} from "@triliumnext/core";
import {
    createUnavailableKeyring,
    initKeyring
} from "@triliumnext/core/src/services/keyring/keyring.js";
import {
    onAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";
import { MemoryKeyring } from "@triliumnext/core/src/test/memory_keyring.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
    addEmailRecord,
    addOAuthChannel,
    deferred,
    getStoredTokens,
    OAUTH_USER,
    providerHosts,
    putEmailEntry,
    storeTokens,
    tokenAnswer
} from "../../../../spec/support/email_oauth.js";
import {
    PROVIDER_CERTIFICATE,
    SPEC_PROVIDER_CA
} from "../../../../spec/support/smtp_certificates.js";
import { ScriptedSmtpServer } from "../../../../spec/support/smtp_server.js";
import { LoopbackError, type LoopbackFlow, registerLoopbackFlow } from "../../oauth/loopback.js";
import { OAuthError, type TokenResponse } from "../../oauth/oauth.js";
import { clearItems, loadItems, SECRETS_OWNER, updateItem } from "../channel_secrets.js";
import { startEmailChannels } from "./email_channel.js";
import {
    EmailLimits,
    getEmailLimits,
    LIMITS_NAME,
    LIMITS_OWNER,
    resetEmailLimits
} from "./email_limits.js";
import {
    EMAIL_TYPE,
    type EmailEntry,
    getEmailEntry,
    toEntry,
    toStoredEntry
} from "./email_settings.js";
import {
    cancelSignIn,
    clearSignInFailure,
    completeRedirect,
    getRedirectUri,
    getSignInState,
    parseStartPath,
    type RedirectStart,
    resetSignIns,
    signOut,
    startSignIn
} from "./oauth_sign_in.js";
import { resetOAuthTokens } from "./oauth_tokens.js";
import { setSpecOptions } from "./smtp_client.js";

const safeFetch = vi.hoisted(() =>
    vi.fn<(url: string, init?: RequestInit, policy?: unknown) => Promise<Response>>());
vi.mock("../../safe_fetch.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../safe_fetch.js")>(),
    safeFetch
}));

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const DEVICE_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/devicecode";
const TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const SESSION = "session:a";
/** A sign-in by redirect from a page at the root of a server, in the session `SESSION`. */
const REDIRECT: RedirectStart = { origin: "https://notes.example.com", path: "", session: SESSION };

/** A keyring whose reads of the entries a spec can hold back, which holds the queue of items. */
class GatedKeyring extends MemoryKeyring {

    gate: Promise<void> | null = null;
    isHeld = false;

    override async getRevision(owner: string, name: string) {
        if (owner === SECRETS_OWNER && this.gate) {
            this.isHeld = true;
            await this.gate;
        }
        return super.getRevision(owner, name);
    }

}

let smtp: ScriptedSmtpServer;
let keyring: GatedKeyring;
let loopback: ReturnType<typeof vi.fn<LoopbackFlow>>;

beforeAll(async () => {
    smtp = await ScriptedSmtpServer.start();
});

beforeEach(async () => {
    cls.init(() => getSql().transactional(() => {
        getSql().execute("DELETE FROM notification_channel_records");
        getSql().execute(
            "DELETE FROM entity_changes WHERE entityName = 'notification_channel_records'");
        optionService.setOption("syncServerHost", "");
    }));
    becca.notificationChannelRecords = {};
    keyring = new GatedKeyring();
    await keyring.setDocument("documentA");
    initKeyring(keyring);
    clearItems();
    await loadItems();
    resetEmailLimits();
    await startEmailChannels();
    safeFetch.mockReset();
    loopback = vi.fn<LoopbackFlow>();
    registerLoopbackFlow(loopback);
    useGoogleServer();
    setSpecOptions({
        ca: [ SPEC_PROVIDER_CA ], socketTimeoutMs: 400, greetingTimeoutMs: 400,
        hosts: providerHosts(smtp.port)
    });
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetSignIns();
    resetOAuthTokens();
    registerLoopbackFlow(null);
    setSpecOptions({});
    clearItems();
    resetEmailLimits();
    initKeyring(createUnavailableKeyring());
});

afterAll(() => smtp.close());

describe("the state of a sign-in", () => {
    it("is none without tokens or with refused ones, and signed in with stored ones", async () => {
        await addOAuthChannel("mailA");
        expect(getSignInState("mailA")).toEqual({ status: "none" });
        await storeTokens("mailA", { isRefused: true });
        expect(getSignInState("mailA")).toEqual({ status: "none" });
        await storeTokens("mailA", { signedInAt: "2026-11-29 11:00:00.000Z" });
        expect(getSignInState("mailA"))
            .toEqual({ status: "signed-in", signedInAt: "2026-11-29 11:00:00.000Z" });
        expect(getSignInState("mailUnknown")).toEqual({ status: "none" });
        clearItems();
        expect(getSignInState("mailA")).toEqual({ status: "none" });
    });
});

describe("the start of a sign-in", () => {
    it("refuses a channel without OAuth settings, or one whose server is not its provider's",
        async () => {
            addEmailRecord("mailBare");
            await expect(startSignIn("mailBare", true))
                .rejects.toMatchObject({ code: "not-found" });
            await addPasswordChannel("mailPassword");
            await expect(startSignIn("mailPassword", true))
                .rejects.toMatchObject({ code: "invalid-input" });

            // An entry for another server, written past the `PUT`.
            await addOAuthChannel("mailMoved");
            await updateItem("mailMoved", EMAIL_TYPE, (current) => toStoredEntry({
                ...toEntry(current) as EmailEntry,
                server: { host: "127.0.0.1", port: smtp.port, security: "tls" }
            }));
            await expect(startSignIn("mailMoved", true))
                .rejects.toMatchObject({ code: "invalid-input" });
            expect(loopback).not.toHaveBeenCalled();
            expect(smtp.sessions).toHaveLength(0);
        });

    it("offers Google the loopback flow in the desktop window and a redirect elsewhere, and "
        + "Microsoft the device flow outside the window", async () => {
        await addOAuthChannel("mailA");
        loopback.mockReturnValue(new Promise(() => undefined));
        expect(await startSignIn("mailA", true, REDIRECT))
            .toMatchObject({ status: "pending", flow: "loopback" });
        // A window without the loopback flow, as on a server, and no redirect to start.
        registerLoopbackFlow(null);
        await expect(startSignIn("mailA", true))
            .rejects.toMatchObject({ code: "invalid-input" });
        expect(await startSignIn("mailA", true, REDIRECT))
            .toMatchObject({ status: "pending", flow: "redirect" });

        await addOAuthChannel("mailB", { provider: "microsoft" });
        safeFetch.mockImplementation(async () => deviceAnswer());
        expect(await startSignIn("mailB", false, REDIRECT))
            .toMatchObject({ status: "pending", flow: "device" });
        expect(getSignInState("mailB")).not.toHaveProperty("authorizationUrl");
    });

    it("answers the code of the keyring while the settings or the counts are not read",
        async () => {
            await addOAuthChannel("mailA");
            clearItems();
            await expect(startSignIn("mailA", true)).rejects.toMatchObject({ code: "internal" });
            await loadItems();
            resetEmailLimits();
            await expect(startSignIn("mailA", true)).rejects.toMatchObject({ code: "internal" });
        });

    it("takes five starts in ten minutes per channel, ten for the instance, five in progress",
        async () => {
            vi.useFakeTimers({ toFake: [ "Date" ] });
            loopback.mockReturnValue(new Promise(() => undefined));
            await addOAuthChannel("mailA");
            for (let index = 0; index < 5; index++) {
                expect(await startSignIn("mailA", true))
                    .toMatchObject({ status: "pending", flow: "loopback" });
            }
            await expect(startSignIn("mailA", true)).rejects.toMatchObject({ code: "rate-limit" });
            // A refused start keeps the sign-in in progress.
            expect(getSignInState("mailA")).toMatchObject({ status: "pending" });

            for (const channelId of [ "mailB", "mailC", "mailD", "mailE" ]) {
                await addOAuthChannel(channelId);
                await startSignIn(channelId, true);
            }
            await addOAuthChannel("mailF");
            // Five sign-ins are in progress.
            await expect(startSignIn("mailF", true)).rejects.toMatchObject({ code: "rate-limit" });
            cancelSignIn("mailE");
            // Nine starts in ten minutes, then the tenth.
            await startSignIn("mailF", true);
            cancelSignIn("mailF");
            await addOAuthChannel("mailG");
            await expect(startSignIn("mailG", true)).rejects.toMatchObject({ code: "rate-limit" });

            vi.setSystemTime(Date.now() + 10 * MINUTE + SECOND);
            await startSignIn("mailG", true);
        });
});

describe("the loopback flow", () => {
    it("signs in to Google, checks the token with the mail server, and keeps the tokens",
        async () => {
            const entry = await addOAuthChannel("mailA", { clientSecret: "secret-1" });
            smtp.reset({ ...googleScript(), accounts: { [OAUTH_USER]: "access-2" } });
            loopback.mockResolvedValue(tokens());
            const changed = watchChanges();

            expect(await startSignIn("mailA", true))
                .toMatchObject({ status: "pending", flow: "loopback" });
            await waitForState("mailA", "signed-in");

            const [ config, options ] = loopback.mock.calls[0];
            expect(config).toMatchObject({
                clientId: "client-1", clientSecret: "secret-1",
                tokenEndpoint: "https://oauth2.googleapis.com/token",
                authorizeParams: { prompt: "consent", login_hint: OAUTH_USER }
            });
            expect(options).toMatchObject({ redirectHost: "127.0.0.1" });
            expect(options?.signal).toBeInstanceOf(AbortSignal);
            expect(options?.request).toMatchObject({ timeoutMs: 10 * SECOND });

            expect(smtp.sessions).toHaveLength(1);
            expect(smtp.sessions[0].authentications).toEqual(
                [ { mechanism: "XOAUTH2", user: OAUTH_USER, secret: "access-2" } ]);
            expect(smtp.verbs).not.toContain("MAIL");
            const stored = getEmailEntry("mailA") as EmailEntry;
            expect(getStoredTokens("mailA")).toMatchObject({
                accessToken: "access-2", refreshToken: "refresh-2", grantId: expect.any(String)
            });
            expect(stored).toMatchObject({
                settingsRevision: entry.settingsRevision, isAccepted: true
            });
            expect(changed.channels).toContain("mailA");
            changed.stop();
        });

    it("redirects to localhost for Microsoft, and checks over STARTTLS", async () => {
        await addOAuthChannel("mailA", { provider: "microsoft" });
        smtp.reset({ certificate: PROVIDER_CERTIFICATE, accounts: { [OAUTH_USER]: "access-2" } });
        loopback.mockResolvedValue(tokens());
        await startSignIn("mailA", true);
        await waitForState("mailA", "signed-in");
        expect(loopback.mock.calls[0][1]).toMatchObject({ redirectHost: "localhost" });
        expect(smtp.sessions[0].isTls).toBe(true);
    });

    it.each([
        [ new LoopbackError("declined", "declined"), "declined" ],
        [ new LoopbackError("exchange", "exchange"), "exchange" ],
        [ new LoopbackError("expired", "expired"), "expired" ],
        [ new OAuthError("down", "network"), "network" ],
        [ new OAuthError("invalid_grant", "refused", "invalid_grant"), "exchange" ],
        [ new OAuthError("too large", "too-large"), "exchange" ],
        [ new Error("unexpected"), "exchange" ]
    ])("fails a flow that ends with %s as %s, and keeps nothing", async (error, failure) => {
        await addOAuthChannel("mailA");
        loopback.mockRejectedValue(error);
        await startSignIn("mailA", true);
        await waitForState("mailA", "failed");
        expect(getSignInState("mailA")).toEqual({ status: "failed", failure });
        expect(getStoredTokens("mailA")).toBeUndefined();
        expect(smtp.sessions).toHaveLength(0);
    });

    it("ends a cancelled flow with no failure", async () => {
        await addOAuthChannel("mailA");
        for (const error of [ new LoopbackError("cancelled", "cancelled"),
            new OAuthError("aborted", "aborted") ]) {
            loopback.mockRejectedValue(error);
            await startSignIn("mailA", true);
            await vi.waitFor(() => expect(getSignInState("mailA")).toEqual({ status: "none" }));
        }
    });

    it.each([
        [ { refresh_token: undefined }, "no-refresh-token" ],
        [ { refresh_token: "" }, "no-refresh-token" ],
        [ { expires_in: undefined }, "exchange" ],
        [ { expires_in: -1 }, "exchange" ],
        [ { access_token: "a".repeat(16 * 1024 + 1) }, "exchange" ],
        [ { refresh_token: "r".repeat(16 * 1024 + 1) }, "exchange" ]
    ])("fails an answer %j as %s, with no check", async (fields, failure) => {
        await addOAuthChannel("mailA");
        loopback.mockResolvedValue(tokens(fields));
        await startSignIn("mailA", true);
        await waitForState("mailA", "failed");
        expect(getSignInState("mailA")).toEqual({ status: "failed", failure });
        expect(smtp.sessions).toHaveLength(0);
    });
});

describe("the redirect flow", () => {
    it("takes the path of a page in its grammar alone", () => {
        const longest = `/${"p".repeat(199)}`;
        expect(parseStartPath(undefined)).toBe("");
        expect(parseStartPath({})).toBe("");
        expect(parseStartPath({ path: "/trilium/notes.v2_a~b-c" }))
            .toBe("/trilium/notes.v2_a~b-c");
        expect(parseStartPath({ path: "/..a" })).toBe("/..a");
        expect(parseStartPath({ path: longest })).toBe(longest);
        for (const body of [
            null, [], "/trilium", { path: 1 }, { path: "/" }, { path: "/trilium/" },
            { path: "trilium" }, { path: "/a/./b" }, { path: "/a/.." }, { path: "/my%20notes" },
            { path: "/a b" }, { path: `${longest}p` }, { path: "", other: true }
        ]) {
            expect(codeOf(() => parseStartPath(body)), JSON.stringify(body))
                .toBe("invalid-input");
        }
    });

    it("takes an http or https origin alone for the redirect address", () => {
        expect(getRedirectUri("https://notes.example.com", "/trilium")).toBe(
            "https://notes.example.com/trilium/api/notification-channels/oauth/callback");
        expect(getRedirectUri("http://[::1]:8080", ""))
            .toBe("http://[::1]:8080/api/notification-channels/oauth/callback");
        for (const origin of [
            undefined, [ "https://a.example" ], "", "null", "not an origin", "ftp://a.example",
            "trilium-app://app", "https://a.example/", "https://a.example/path",
            "https://user@a.example", "HTTPS://A.EXAMPLE", "https://a.example:443"
        ]) {
            expect(getRedirectUri(origin, ""), String(origin)).toBeNull();
        }
    });

    it("starts at the provider's page with PKCE and a state, and asks the provider nothing",
        async () => {
            await addOAuthChannel("mailA", { clientSecret: "secret-1" });
            const started = await startSignIn("mailA", false, { ...REDIRECT, path: "/trilium" });
            expect(started)
                .toMatchObject({ status: "pending", flow: "redirect", isChecking: false });
            expect(getSignInState("mailA")).toEqual(started);

            const url = new URL(authorizationUrlOf(started));
            expect(`${url.origin}${url.pathname}`)
                .toBe("https://accounts.google.com/o/oauth2/v2/auth");
            expect(Object.fromEntries(url.searchParams)).toMatchObject({
                client_id: "client-1",
                response_type: "code",
                redirect_uri:
                    "https://notes.example.com/trilium/api/notification-channels/oauth/callback",
                scope: "https://mail.google.com/",
                access_type: "offline",
                prompt: "consent",
                login_hint: OAUTH_USER,
                code_challenge_method: "S256"
            });
            expect(url.searchParams.get("state")).toMatch(/^[0-9a-f]{32}$/);
            expect(url.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
            expect(url.href).not.toContain("secret-1");
            expect(safeFetch).not.toHaveBeenCalled();
            expect(loopback).not.toHaveBeenCalled();
        });

    it("refuses a start without a session or a valid origin, and counts no start", async () => {
        await addOAuthChannel("mailA");
        for (const redirect of [
            null,
            { ...REDIRECT, session: null },
            { ...REDIRECT, origin: undefined },
            { ...REDIRECT, origin: "null" }
        ]) {
            await expect(startSignIn("mailA", false, redirect))
                .rejects.toMatchObject({ code: "invalid-input" });
        }
        expect(getSignInState("mailA")).toEqual({ status: "none" });
        for (let index = 0; index < 5; index++) {
            await startSignIn("mailA", false, REDIRECT);
        }
        await expect(startSignIn("mailA", false, REDIRECT))
            .rejects.toMatchObject({ code: "rate-limit" });
    });

    it("exchanges the code of its callback, checks the token and keeps the tokens", async () => {
        await addOAuthChannel("mailA", { clientSecret: "secret-1" });
        smtp.reset({ ...googleScript(), accounts: { [OAUTH_USER]: "access-2" } });
        safeFetch.mockResolvedValue(tokenAnswer());
        const { state, url } = await startRedirect("mailA");
        await completeRedirect({ state, code: "code-1", session: SESSION });
        expect(getSignInState("mailA")).toMatchObject({ status: "signed-in" });

        expect(safeFetch).toHaveBeenCalledTimes(1);
        const [ tokenUrl, init ] = safeFetch.mock.calls[0];
        expect(tokenUrl).toBe(GOOGLE_TOKEN_URL);
        const form = new URLSearchParams(String(init?.body));
        expect(Object.fromEntries(form)).toMatchObject({
            grant_type: "authorization_code",
            code: "code-1",
            client_id: "client-1",
            client_secret: "secret-1",
            redirect_uri: url.searchParams.get("redirect_uri")
        });
        const verifier = form.get("code_verifier") ?? "";
        expect(createHash("sha256").update(verifier).digest("base64url"))
            .toBe(url.searchParams.get("code_challenge"));
        expect(smtp.sessions[0].authentications).toEqual(
            [ { mechanism: "XOAUTH2", user: OAUTH_USER, secret: "access-2" } ]);
        expect(getStoredTokens("mailA")).toMatchObject({
            accessToken: "access-2", refreshToken: "refresh-2"
        });
    });

    it("changes nothing for an unknown or foreign state or without a session, and takes a "
        + "state once", async () => {
        await addOAuthChannel("mailA");
        smtp.reset({ ...googleScript(), accounts: { [OAUTH_USER]: "access-2" } });
        safeFetch.mockImplementation(async () => tokenAnswer());
        const { state } = await startRedirect("mailA");
        for (const callback of [
            { state: "f".repeat(32), code: "code-1", session: SESSION },
            { state, code: "code-1", session: "session:b" },
            { state, code: "code-1", session: null },
            { code: "code-1", session: SESSION },
            { state: "", code: "code-1", session: SESSION }
        ]) {
            await completeRedirect(callback);
        }
        expect(safeFetch).not.toHaveBeenCalled();
        expect(getSignInState("mailA")).toMatchObject({ status: "pending", flow: "redirect" });

        const exchange = deferred<Response>();
        safeFetch.mockReturnValue(exchange.promise);
        const first = completeRedirect({ state, code: "code-1", session: SESSION });
        const second = completeRedirect({ state, code: "code-2", session: SESSION });
        exchange.resolve(tokenAnswer());
        await Promise.all([ first, second ]);
        expect(safeFetch).toHaveBeenCalledTimes(1);
        expect(getSignInState("mailA")).toMatchObject({ status: "signed-in" });
    });

    it.each([
        [ { error: "access_denied" }, "declined" ],
        [ { error: "access_denied", code: "code-1" }, "declined" ],
        [ { error: "server_error" }, "exchange" ],
        [ {}, "exchange" ]
    ])("fails a callback with %j as %s, with no token request", async (fields, failure) => {
        await addOAuthChannel("mailA");
        const { state } = await startRedirect("mailA");
        await completeRedirect({ state, session: SESSION, ...fields });
        expect(getSignInState("mailA")).toEqual({ status: "failed", failure });
        expect(safeFetch).not.toHaveBeenCalled();
    });

    it.each([
        [ "a refused code", async () => tokenAnswer({ error: "invalid_grant" }, 400), "exchange" ],
        [ "no answer", async () => {
            throw new Error("ECONNRESET");
        }, "network" ],
        [ "no refresh token", async () => tokenAnswer({ refresh_token: undefined }),
            "no-refresh-token" ]
    ])("fails an exchange with %s, and stores nothing", async (_case, answer, failure) => {
        await addOAuthChannel("mailA");
        safeFetch.mockImplementation(answer);
        const { state } = await startRedirect("mailA");
        await completeRedirect({ state, code: "code-1", session: SESSION });
        expect(getSignInState("mailA")).toEqual({ status: "failed", failure });
        expect(getStoredTokens("mailA")).toBeUndefined();
        expect(smtp.sessions).toHaveLength(0);
    });

    it.each([
        [ "a change of the settings", (channelId: string) => putEmailEntry(channelId, {
            message: { subjectLine: "Alerts" }
        }) ],
        [ "a sign-out", (channelId: string) => signOut(channelId) ],
        [ "a reset of the keyring",
            async () => keyring.reset(keyring.getStatus().installation) ],
        [ "a new installation", async () => eventService.emit(
            eventService.KEYRING_INSTALLATION_CHANGED, {}) ]
    ])("drops a callback of a sign-in that %s overtook", async (_cause, overtake) => {
        await addOAuthChannel("mailA");
        const { state } = await startRedirect("mailA");
        await overtake("mailA");
        await completeRedirect({ state, code: "code-1", session: SESSION });
        expect(safeFetch).not.toHaveBeenCalled();
        expect(getSignInState("mailA")).toEqual({ status: "none" });
        expect(getStoredTokens("mailA")).toBeUndefined();
    });

    it("ends with no failure when its sign-in is cancelled during the exchange", async () => {
        await addOAuthChannel("mailA");
        safeFetch.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }));
        const { state } = await startRedirect("mailA");
        const completing = completeRedirect({ state, code: "code-1", session: SESSION });
        await vi.waitFor(() => expect(safeFetch).toHaveBeenCalledTimes(1));
        cancelSignIn("mailA");
        await completing;
        expect(getSignInState("mailA")).toEqual({ status: "none" });
    });
});

describe("the check of the token", () => {
    it("fails a refused token as account, with its status, and counts the refusal", async () => {
        await addOAuthChannel("mailA");
        smtp.reset({ ...googleScript(), accounts: { [OAUTH_USER]: "another-token" } });
        loopback.mockResolvedValue(tokens());
        await startSignIn("mailA", true);
        await waitForState("mailA", "failed");
        expect(getSignInState("mailA"))
            .toEqual({ status: "failed", failure: "account", smtpStatus: "535 5.7.8" });
        expect(getStoredTokens("mailA")).toBeUndefined();
        expect(await countRefusals()).toBe(1);
    });

    it("fails a check without an answer as unverified, and stores nothing", async () => {
        await addOAuthChannel("mailA");
        smtp.reset({ ...googleScript(), replies: { auth: { silence: true } } });
        loopback.mockResolvedValue(tokens());
        await startSignIn("mailA", true);
        await waitForState("mailA", "failed", 5000);
        expect(getSignInState("mailA")).toEqual({ status: "failed", failure: "unverified" });
        expect(getStoredTokens("mailA")).toBeUndefined();
        expect(await countRefusals()).toBe(0);
        // A new start forgets the failure.
        loopback.mockReturnValue(new Promise(() => undefined));
        expect(await startSignIn("mailA", true)).toMatchObject({ status: "pending" });
    });

    it("waits for the conversations of the instance, then completes", async () => {
        await addOAuthChannel("mailA");
        smtp.reset({ ...googleScript(), accounts: { [OAUTH_USER]: "access-2" } });
        const sessions = [ 0, 1, 2 ].map((index) =>
            getEmailLimits().reserve(`other${index}`, "send", null));
        loopback.mockResolvedValue(tokens());
        await startSignIn("mailA", true);
        await vi.waitFor(() => expect(getSignInState("mailA"))
            .toMatchObject({ status: "pending", isChecking: true }));
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(smtp.sessions).toHaveLength(0);
        for (const session of sessions) {
            session.end(null);
        }
        await waitForState("mailA", "signed-in", 6000);
    });

    it("waits for a place among the refused sign-ins of the hour, then completes", async () => {
        const clock = { now: Date.now() };
        resetEmailLimits(new EmailLimits({
            read: () => keyring.get(LIMITS_OWNER, LIMITS_NAME),
            write: (text) => keyring.set(LIMITS_OWNER, LIMITS_NAME, text)
        }, () => clock.now));
        await getEmailLimits().load();
        for (let index = 0; index < 10; index++) {
            getEmailLimits().reserve(`other${index}`, "send", {
                account: `account${index}`,
                credentials: { channelId: `other${index}`, installation: "x", settingsRevision: 1 },
                isAccepted: false
            }).end("refused");
        }
        await addOAuthChannel("mailA");
        smtp.reset({ ...googleScript(), accounts: { [OAUTH_USER]: "access-2" } });
        loopback.mockResolvedValue(tokens());
        await startSignIn("mailA", true);
        await vi.waitFor(() => expect(getSignInState("mailA"))
            .toMatchObject({ status: "pending", isChecking: true }));
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(smtp.sessions).toHaveLength(0);
        // The refusals leave the hour.
        clock.now += 60 * MINUTE + SECOND;
        await waitForState("mailA", "signed-in", 6000);
    });

    it("lets a new sign-in try at once during the stop of its account", async () => {
        await addOAuthChannel("mailA");
        smtp.reset({ ...googleScript(), accounts: { [OAUTH_USER]: "another-token" } });
        loopback.mockResolvedValue(tokens());
        await startSignIn("mailA", true);
        await waitForState("mailA", "failed");
        expect(smtp.sessions).toHaveLength(1);

        // The refusal started a stop of the account; the next sign-in still checks at once.
        smtp.reset({ ...googleScript(), accounts: { [OAUTH_USER]: "access-2" } });
        await startSignIn("mailA", true);
        await waitForState("mailA", "signed-in");
    });

    it("fails as limit when no room comes before the end of the sign-in", async () => {
        await addOAuthChannel("mailA", { provider: "microsoft" });
        const sessions = [ 0, 1, 2 ].map((index) =>
            getEmailLimits().reserve(`other${index}`, "send", null));
        safeFetch.mockImplementation(async (url) =>
            url === DEVICE_URL ? deviceAnswer({ expires_in: 3 }) : tokenAnswer());
        await startSignIn("mailA", false);
        await waitForState("mailA", "failed", 8000);
        expect(getSignInState("mailA")).toEqual({ status: "failed", failure: "limit" });
        expect(smtp.sessions).toHaveLength(0);
        for (const session of sessions) {
            session.end(null);
        }
    });

    it("runs on after a cancellation, counts its refusal, and stores nothing", async () => {
        setSpecOptions({ ca: [ SPEC_PROVIDER_CA ], socketTimeoutMs: 10_000,
            greetingTimeoutMs: 10_000, hosts: providerHosts(smtp.port) });
        await addOAuthChannel("mailA");
        const reply = deferred<void>();
        smtp.reset({ ...googleScript(), replies: {
            auth: { wait: reply.promise, then: "535 5.7.8 Authentication credentials invalid" }
        } });
        loopback.mockResolvedValue(tokens());
        await startSignIn("mailA", true);
        await vi.waitFor(() => expect(smtp.sessions[0]?.authentications).toHaveLength(1));
        cancelSignIn("mailA");
        expect(getSignInState("mailA")).toEqual({ status: "none" });
        reply.resolve();
        await vi.waitFor(async () => expect(await countRefusals()).toBe(1));
        expect(getSignInState("mailA")).toEqual({ status: "none" });
        expect(getStoredTokens("mailA")).toBeUndefined();

        // An acceptance after a cancellation stores nothing either.
        const accepted = deferred<void>();
        smtp.reset({ ...googleScript(),
            replies: { auth: { wait: accepted.promise, then: "235 2.7.0 Accepted" } } });
        await startSignIn("mailA", true);
        await vi.waitFor(() => expect(smtp.sessions[0]?.authentications).toHaveLength(1));
        cancelSignIn("mailA");
        accepted.resolve();
        await vi.waitFor(() => expect(smtp.sessions[0].isClosed).toBe(true));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(getStoredTokens("mailA")).toBeUndefined();
    });

    it("keeps nothing when the keyring refuses the tokens", async () => {
        await addOAuthChannel("mailA");
        smtp.reset({ ...googleScript(), accounts: { [OAUTH_USER]: "access-2" } });
        loopback.mockResolvedValue(tokens());
        const set = keyring.set.bind(keyring);
        vi.spyOn(keyring, "set").mockImplementation(async (owner, name, value, guard) => {
            if (owner === SECRETS_OWNER && value.includes("access-2")) {
                throw new Error("failed");
            }
            return set(owner, name, value, guard);
        });
        await startSignIn("mailA", true);
        await waitForState("mailA", "failed");
        expect(getSignInState("mailA")).toEqual({ status: "failed", failure: "keyring" });
        expect(getStoredTokens("mailA")).toBeUndefined();
    });
});

describe("what cancels a sign-in", () => {
    it.each([
        [ "a change of the settings", (channelId: string) => putEmailEntry(channelId, {
            message: { subjectLine: "Alerts" }
        }) ],
        [ "a sign-out", (channelId: string) => signOut(channelId) ],
        [ "a reset of the keyring",
            async () => keyring.reset(keyring.getStatus().installation) ],
        [ "a new installation", async () => eventService.emit(
            eventService.KEYRING_INSTALLATION_CHANGED, {}) ]
    ])("drops the tokens after %s, with no check and no write", async (_cause, cancel) => {
        await addOAuthChannel("mailA");
        const answer = deferred<TokenResponse>();
        loopback.mockReturnValue(answer.promise);
        await startSignIn("mailA", true);
        await cancel("mailA");
        answer.resolve(tokens());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(getSignInState("mailA")).toEqual({ status: "none" });
        expect(smtp.sessions).toHaveLength(0);
        expect(getStoredTokens("mailA")).toBeUndefined();
        expect(loopback.mock.calls[0][1]?.signal?.aborted).toBe(true);
    });

    it("writes nothing for a sign-in that a cancellation overtakes in the queue", async () => {
        await addOAuthChannel("mailA");
        const release = deferred<void>();
        smtp.reset({ ...googleScript(), replies: { auth: () => {
            keyring.gate = release.promise;
            return "235 2.7.0 Accepted";
        } } });
        loopback.mockResolvedValue(tokens());
        await startSignIn("mailA", true);
        await vi.waitFor(() => expect(keyring.isHeld).toBe(true));
        cancelSignIn("mailA");
        keyring.gate = null;
        release.resolve();
        await vi.waitFor(() => expect(smtp.sessions[0].isClosed).toBe(true));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(getStoredTokens("mailA")).toBeUndefined();
        expect(getSignInState("mailA")).toEqual({ status: "none" });
    });

    it("ends a flow that fails after its cancellation with no failure", async () => {
        await addOAuthChannel("mailA");
        const answer = deferred<TokenResponse>();
        loopback.mockReturnValue(answer.promise);
        await startSignIn("mailA", true);
        cancelSignIn("mailA");
        answer.reject(new LoopbackError("exchange", "exchange"));
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(getSignInState("mailA")).toEqual({ status: "none" });
    });

    it("lets a new sign-in replace the one in progress", async () => {
        await addOAuthChannel("mailA");
        const first = deferred<TokenResponse>();
        loopback.mockReturnValueOnce(first.promise)
            .mockReturnValueOnce(new Promise(() => undefined));
        await startSignIn("mailA", true);
        await startSignIn("mailA", true);
        first.resolve(tokens());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(getSignInState("mailA")).toMatchObject({ status: "pending" });
        expect(smtp.sessions).toHaveLength(0);
    });

    it("ends a sign-in that is not completed in ten minutes as expired", async () => {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout", "Date" ] });
        await addOAuthChannel("mailA");
        loopback.mockReturnValue(new Promise(() => undefined));
        await startSignIn("mailA", true);
        await vi.advanceTimersByTimeAsync(10 * MINUTE - SECOND);
        expect(getSignInState("mailA")).toMatchObject({ status: "pending" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(getSignInState("mailA")).toEqual({ status: "failed", failure: "expired" });
        expect(loopback.mock.calls[0][1]?.signal?.aborted).toBe(true);
        clearSignInFailure("mailA");
        expect(getSignInState("mailA")).toEqual({ status: "none" });
    });
});

describe("a sign-out", () => {
    it("drops the tokens, keeps the version, tells the channel, and asks the provider nothing",
        async () => {
            const entry = await addOAuthChannel("mailA");
            await storeTokens("mailA");
            const changed = watchChanges();
            await signOut("mailA");
            expect(getStoredTokens("mailA")).toBeUndefined();
            expect(getEmailEntry("mailA")).toMatchObject({
                settingsRevision: entry.settingsRevision, isAccepted: undefined
            });
            expect(changed.channels).toEqual([ "mailA" ]);
            changed.stop();
            // Signed out already: nothing to write.
            await signOut("mailA");
            expect(safeFetch).not.toHaveBeenCalled();
        });

    it("refuses a channel without OAuth settings, and answers the code of the keyring",
        async () => {
            await addPasswordChannel("mailPassword");
            await expect(signOut("mailPassword")).rejects.toMatchObject({ code: "not-found" });
            await expect(signOut("mailNone")).rejects.toMatchObject({ code: "not-found" });
            await addOAuthChannel("mailA");
            clearItems();
            await expect(signOut("mailA")).rejects.toBeInstanceOf(NotificationError);
        });
});

describe("the device flow", () => {
    it("shows a checked code and address, never the message, and signs in", async () => {
        await addOAuthChannel("mailA", { provider: "microsoft" });
        smtp.reset({ certificate: PROVIDER_CERTIFICATE, accounts: { [OAUTH_USER]: "access-2" } });
        const polls = [ tokenAnswer({ error: "authorization_pending" }, 400), tokenAnswer() ];
        safeFetch.mockImplementation(async (url) =>
            url === DEVICE_URL ? deviceAnswer() : polls.shift() ?? tokenAnswer());
        const state = await startSignIn("mailA", false);
        expect(state).toEqual({
            status: "pending",
            flow: "device",
            isChecking: false,
            device: {
                verificationUri: "https://microsoft.com/devicelogin",
                userCode: "ABCD-1234",
                expiresAt: expect.any(String)
            }
        });
        expect(JSON.stringify(state)).not.toContain("Sign in with");
        expect(Object.fromEntries(new URLSearchParams(String(safeFetch.mock.calls[0][1]?.body))))
            .toEqual({
                client_id: "client-1",
                scope: "https://outlook.office.com/SMTP.Send offline_access"
            });
        await waitForState("mailA", "signed-in", 5000);
        const tokenRequests = safeFetch.mock.calls.filter(([ url ]) => url === TOKEN_URL);
        expect(tokenRequests).toHaveLength(2);
        expect(new URLSearchParams(String(tokenRequests[0][1]?.body)).get("grant_type"))
            .toBe("urn:ietf:params:oauth:grant-type:device_code");
    });

    it.each([
        [ "https://login.microsoft.com/device", "https://login.microsoft.com/device" ],
        [ "https://www.microsoft.com/link", "https://www.microsoft.com/link" ],
        [ "https://evil.example/devicelogin", "https://microsoft.com/devicelogin" ],
        [ "http://microsoft.com/devicelogin", "https://microsoft.com/devicelogin" ],
        [ "https://microsoft.com:8443/devicelogin", "https://microsoft.com/devicelogin" ],
        [ "https://user@microsoft.com/devicelogin", "https://microsoft.com/devicelogin" ],
        [ "not an address", "https://microsoft.com/devicelogin" ],
        [ 42, "https://microsoft.com/devicelogin" ]
    ])("shows the address %j as %s", async (address, shown) => {
        await addOAuthChannel("mailA", { provider: "microsoft" });
        safeFetch.mockImplementation(async (url) => url === DEVICE_URL
            ? deviceAnswer({ verification_uri: address })
            : tokenAnswer({ error: "authorization_pending" }, 400));
        const state = await startSignIn("mailA", false);
        expect(state).toMatchObject({ device: { verificationUri: shown } });
    });

    it.each([
        [ { user_code: "ABCD-1234-EFGH-5678-XYZ" } ],
        [ { user_code: "ABCD 1234" } ],
        [ { user_code: "<b>" } ],
        [ { user_code: 1234 } ],
        [ { device_code: 5 } ]
    ])("fails a device answer %j as exchange, with no code shown", async (fields) => {
        await addOAuthChannel("mailA", { provider: "microsoft" });
        safeFetch.mockImplementation(async () => deviceAnswer(fields));
        expect(await startSignIn("mailA", false))
            .toEqual({ status: "failed", failure: "exchange" });
    });

    it("fails a device request that is refused or not answered", async () => {
        await addOAuthChannel("mailA", { provider: "microsoft" });
        safeFetch.mockResolvedValue(tokenAnswer({ error: "invalid_client" }, 400));
        expect(await startSignIn("mailA", false))
            .toEqual({ status: "failed", failure: "exchange" });
        safeFetch.mockRejectedValue(new Error("ECONNRESET"));
        expect(await startSignIn("mailA", false))
            .toEqual({ status: "failed", failure: "network" });
    });

    it("drops a device code that arrives after a cancellation", async () => {
        await addOAuthChannel("mailA", { provider: "microsoft" });
        const answer = deferred<Response>();
        safeFetch.mockReturnValue(answer.promise);
        const starting = startSignIn("mailA", false);
        await vi.waitFor(() => expect(safeFetch).toHaveBeenCalled());
        await putEmailEntry("mailA", { message: { subjectLine: "Alerts" } });
        answer.resolve(deviceAnswer());
        expect(await starting).toEqual({ status: "none" });
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(safeFetch).toHaveBeenCalledTimes(1);
    });

    it("polls on after a failed request, and stops at the first OAuth error", async () => {
        await addOAuthChannel("mailA", { provider: "microsoft" });
        const polls: (() => Promise<Response>)[] = [
            () => Promise.reject(new Error("ECONNRESET")),
            async () => tokenAnswer({ error: "temporarily_unavailable" }, 503),
            async () => tokenAnswer({ error: "bad_verification_code" }, 400)
        ];
        safeFetch.mockImplementation(async (url) =>
            url === DEVICE_URL ? deviceAnswer() : (polls.shift() ?? (() => tokenAnswer()))());
        await startSignIn("mailA", false);
        await waitForState("mailA", "failed", 5000);
        expect(getSignInState("mailA")).toEqual({ status: "failed", failure: "exchange" });
        expect(polls).toHaveLength(0);
    });

    it.each([
        [ "authorization_declined", "declined" ],
        [ "access_denied", "declined" ],
        [ "expired_token", "expired" ]
    ])("ends at %s as %s", async (error, failure) => {
        await addOAuthChannel("mailA", { provider: "microsoft" });
        safeFetch.mockImplementation(async (url) =>
            url === DEVICE_URL ? deviceAnswer() : tokenAnswer({ error }, 400));
        await startSignIn("mailA", false);
        await waitForState("mailA", "failed", 5000);
        expect(getSignInState("mailA")).toEqual({ status: "failed", failure });
    });

    it("waits five seconds longer after each slow_down, and fifteen minutes at most", async () => {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout", "Date" ] });
        await addOAuthChannel("mailA", { provider: "microsoft" });
        safeFetch.mockImplementation(async (url) => url === DEVICE_URL
            ? deviceAnswer({ interval: 1, expires_in: 3600 })
            : tokenAnswer({ error: "slow_down" }, 400));
        const state = await startSignIn("mailA", false);
        const expiresAt = Date.parse(
            (state as { device: { expiresAt: string } }).device.expiresAt.replace(" ", "T"));
        expect(expiresAt - Date.now()).toBeLessThanOrEqual(15 * MINUTE);
        expect(expiresAt - Date.now()).toBeGreaterThan(15 * MINUTE - SECOND);

        const pollCount = () => safeFetch.mock.calls.filter(([ url ]) => url === TOKEN_URL).length;
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(pollCount()).toBe(1);
        // The next poll waits 1 + 5 seconds.
        await vi.advanceTimersByTimeAsync(5 * SECOND);
        expect(pollCount()).toBe(1);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(pollCount()).toBe(2);
        await vi.advanceTimersByTimeAsync(10 * SECOND);
        expect(pollCount()).toBe(2);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(pollCount()).toBe(3);

        await vi.advanceTimersByTimeAsync(15 * MINUTE);
        expect(getSignInState("mailA")).toEqual({ status: "failed", failure: "expired" });
    });

    it("polls every five seconds where the answer names no interval", async () => {
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout", "Date" ] });
        await addOAuthChannel("mailA", { provider: "microsoft" });
        safeFetch.mockImplementation(async (url) => url === DEVICE_URL
            ? deviceAnswer({ interval: undefined, expires_in: undefined })
            : tokenAnswer({ error: "authorization_pending" }, 400));
        await startSignIn("mailA", false);
        await vi.advanceTimersByTimeAsync(5 * SECOND - 1);
        expect(safeFetch).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(safeFetch).toHaveBeenCalledTimes(2);
        cancelSignIn("mailA");
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(safeFetch).toHaveBeenCalledTimes(2);
    });
});

function googleScript() {
    return { isImplicitTls: true, certificate: PROVIDER_CERTIFICATE };
}

function useGoogleServer() {
    smtp.reset(googleScript());
}

/** A channel with a password for the mail server of Google. */
async function addPasswordChannel(channelId: string) {
    addEmailRecord(channelId);
    await putEmailEntry(channelId, {
        server: { host: "smtp.gmail.com", port: 465, security: "tls" },
        signIn: { method: "password", user: OAUTH_USER, password: "app-1" },
        message: { fromAddress: OAUTH_USER, to: "me@example.org" }
    });
}

function tokens(fields: Partial<Record<keyof TokenResponse, unknown>> = {}): TokenResponse {
    return {
        access_token: "access-2",
        refresh_token: "refresh-2",
        expires_in: 3600,
        token_type: "Bearer",
        ...fields
    } as TokenResponse;
}

/** An answer of Microsoft's device endpoint, with a message that the dialog never shows. */
function deviceAnswer(fields: Record<string, unknown> = {}) {
    return new Response(JSON.stringify({
        device_code: "device-secret",
        user_code: "ABCD-1234",
        verification_uri: "https://microsoft.com/devicelogin",
        expires_in: 900,
        interval: 0.05,
        message: "Sign in with this code at a page of the provider.",
        ...fields
    }));
}

/** Starts a sign-in by redirect, and returns its `state` and the provider's page. */
async function startRedirect(channelId: string) {
    const url = new URL(authorizationUrlOf(await startSignIn(channelId, false, REDIRECT)));
    return { state: url.searchParams.get("state") ?? "", url };
}

function authorizationUrlOf(state: NotificationEmailOAuthState) {
    if (state.status !== "pending" || !state.authorizationUrl) {
        throw new Error("No sign-in by redirect is in progress.");
    }
    return state.authorizationUrl;
}

/** The code of the refusal that `run` throws. */
function codeOf(run: () => unknown) {
    try {
        run();
    } catch (e) {
        return e instanceof NotificationError ? e.code : String(e);
    }
    return null;
}

async function waitForState(channelId: string, status: string, timeout = 3000) {
    await vi.waitFor(() => expect(getSignInState(channelId).status).toBe(status), { timeout });
}

/** The channels whose address listeners hear a change, until `stop()`. */
function watchChanges() {
    const channels: string[] = [];
    const stop = onAddressChanged((channelId) => channels.push(channelId));
    return { channels, stop: () => void stop() };
}

async function countRefusals() {
    await getEmailLimits().write();
    const text = await keyring.get("trilium:notification-limits", "email");
    return (JSON.parse(text ?? "{}") as { refusals?: number[] }).refusals?.length ?? 0;
}
