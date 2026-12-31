import { cls, getLog, getSql, options as optionService } from "@triliumnext/core";
import { initKeyring, KeyringError } from "@triliumnext/core/src/services/keyring/keyring.js";
import {
    writeDefinition
} from "@triliumnext/core/src/services/notifications/channels/records.js";
import {
    getChannelType,
    onAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { MemoryKeyring } from "@triliumnext/core/src/test/memory_keyring.js";
import type { Application } from "express";
import fs from "fs";
import supertest from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
    deferred,
    OAUTH_USER,
    oauthBody,
    providerHosts,
    storeTokens,
    tokenAnswer
} from "../../../spec/support/email_oauth.js";
import {
    PROVIDER_CERTIFICATE,
    SPEC_MAIL_CA,
    SPEC_PROVIDER_CA
} from "../../../spec/support/smtp_certificates.js";
import { ScriptedSmtpServer } from "../../../spec/support/smtp_server.js";

// The keyring and the files of the app live in a folder of their own.
vi.mock("../../services/data_dir.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../services/data_dir.js")>();
    const { mkdtempSync } = await import("fs");
    const { tmpdir } = await import("os");
    const { join } = await import("path");
    return {
        ...original,
        default: {
            ...original.default,
            TRILIUM_DATA_DIR: mkdtempSync(join(tmpdir(), "trilium-email-route-spec-"))
        }
    };
});

const { forwarding } = vi.hoisted(() => ({ forwarding: { isForwarding: true } }));
vi.mock("@triliumnext/core/src/services/notifications/channels/forwarder.js",
    async (importOriginal) => ({
        ...await importOriginal<object>(),
        isForwardingInstance: () => forwarding.isForwarding
    }));

// The token and device endpoints of the providers.
const safeFetch = vi.hoisted(() =>
    vi.fn<(url: string, init?: RequestInit, policy?: unknown) => Promise<Response>>());
vi.mock("../../services/safe_fetch.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/safe_fetch.js")>(),
    safeFetch
}));

// A request of the window of the desktop app, for the sign-in routes alone.
const desktop = vi.hoisted(() => ({ isWindow: false }));
vi.mock("../../services/electron_request.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("../../services/electron_request.js")>();
    return {
        ...original,
        isInternalElectronRequest: (req: { originalUrl?: string }) =>
            (desktop.isWindow && !!req.originalUrl?.includes("/email/oauth"))
            || original.isInternalElectronRequest(req)
    };
});

import { refreshAuth } from "../../services/auth.js";
import config from "../../services/config.js";
import dataDir from "../../services/data_dir.js";
import { SealedTableKeyring } from "../../services/keyring/sealed_table.js";
import { clearItems, updateItem } from "../../services/notifications/channel_secrets.js";
import { startEmailChannels } from "../../services/notifications/email/email_channel.js";
import {
    getAccountKey,
    getEmailLimits,
    LIMITS_NAME,
    LIMITS_OWNER,
    resetEmailLimits
} from "../../services/notifications/email/email_limits.js";
import {
    type EmailEntry,
    toEntry,
    toStoredEntry
} from "../../services/notifications/email/email_settings.js";
import { registerEmailChannelType } from "../../services/notifications/email/index.js";
import { resetSignIns } from "../../services/notifications/email/oauth_sign_in.js";
import { setSpecOptions } from "../../services/notifications/email/smtp_client.js";
import { registerLoopbackFlow } from "../../services/oauth/loopback.js";
import notificationEmailRoute from "./notification_email.js";

const USER = "alerts@example.com";
const PASSWORD = "app-password-secret";
const HOST_PATH = "/api/notification-channels/email-host";
const ORIGIN = "https://notes.example.com";
const CALLBACK_PATH = "/api/notification-channels/oauth/callback";

let app: Application;
let agent: ReturnType<typeof supertest.agent>;
let csrfToken: string;
let keyring: SealedTableKeyring;
let smtp: ScriptedSmtpServer;
let channelCount = 0;

describe("the settings routes of an email channel", () => {
    beforeAll(async () => {
        getSql().execute("DELETE FROM keyring");
        keyring = new SealedTableKeyring({
            dataDir: dataDir.TRILIUM_DATA_DIR,
            environment: { password: null, previousPassword: null, protector: null, reason: null }
        });
        await keyring.setDocument("documentOfTheRoute");
        initKeyring(keyring);
        cls.init(() => optionService.setOption("syncServerHost", ""));
        smtp = await ScriptedSmtpServer.start();
        // The spec configuration turns authentication off.
        config.General.noAuthentication = false;
        refreshAuth();
        // As `www.ts` does: before the app starts the channels, which load the types once.
        registerEmailChannelType();
        app = await (await import("../../app.js")).default();
        agent = supertest.agent(app);
        await agent.post("/login").send({ password: "demo1234" }).expect(302);
        csrfToken = (await agent.get("/bootstrap").expect(200)).body.csrfToken;
        await vi.waitFor(() => expect(getChannelType("email")?.isAvailable()).toBe(true),
            { timeout: 15_000 });
    });

    beforeEach(async () => {
        // Each test starts with the counts of a new instance.
        await keyring.delete(LIMITS_OWNER, LIMITS_NAME);
        resetEmailLimits();
        await startEmailChannels();
        smtp.reset({ isImplicitTls: true });
        setSpecOptions({ ca: [ SPEC_MAIL_CA ], socketTimeoutMs: 2000, greetingTimeoutMs: 2000 });
    });

    afterEach(() => {
        vi.restoreAllMocks();
        forwarding.isForwarding = true;
        desktop.isWindow = false;
        safeFetch.mockReset();
        resetSignIns();
        registerLoopbackFlow(null);
        setSpecOptions({});
    });

    afterAll(async () => {
        await smtp.close();
        fs.rmSync(dataDir.TRILIUM_DATA_DIR, { recursive: true, force: true });
    });

    it("answers no route to a request without the session", async () => {
        const channelId = addRecord();
        const anonymous = supertest(app);
        expect((await anonymous.get(pathOf(channelId))).status).toBe(401);
        for (const method of [ "put", "delete" ] as const) {
            expect((await anonymous[method](pathOf(channelId)).send({})).status)
                .toBeGreaterThanOrEqual(400);
        }
        expect((await anonymous.post(`${pathOf(channelId)}/check`)).status)
            .toBeGreaterThanOrEqual(400);
        expect(await keyring.has("trilium:notifications", channelId)).toBe(false);
    });

    it("enters the settings with the session alone, and shows them without a secret",
        async () => {
            const lines = spyOnLog();
            const channelId = addRecord();
            const replaced: boolean[] = [];
            const stop = onAddressChanged((changed, { isReplaced }) => {
                if (changed === channelId) {
                    replaced.push(isReplaced);
                }
            });

            const put = await change("put", channelId, { ...settings(), expected: await versionOf(
                channelId) });
            expect(put.status).toBe(200);
            const get = await agent.get(pathOf(channelId)).expect(200);
            expect(get.body).toEqual(put.body);
            expect(get.body).toMatchObject({
                isSet: true,
                server: { host: "127.0.0.1", port: smtp.port, security: "tls" },
                signIn: { method: "password", user: USER, hasPassword: true },
                message: { fromAddress: "trilium@example.com", to: "me@example.org",
                    subjectLine: "Trilium Notes" },
                isAccepted: false,
                relays: [],
                runsBackendScripts: false
            });

            const edit = await change("put", channelId,
                { expected: get.body.version, message: { subjectLine: "Pager" } });
            expect(edit.body.message.subjectLine).toBe("Pager");
            const removed = await change("delete", channelId, { expected: edit.body.version });
            expect(removed.body).toMatchObject({ isSet: false });
            stop();

            expect(replaced).toEqual([ true, false, false ]);
            for (const body of [ put.body, get.body, edit.body, removed.body ]) {
                expect(JSON.stringify(body)).not.toContain(PASSWORD);
            }
            expect(lines()).not.toContain(PASSWORD);
        });

    it("answers what the host allows every email channel, before a channel exists", async () => {
        expect((await supertest(app).get(HOST_PATH)).status).toBe(401);
        expect((await agent.get(HOST_PATH).expect(200)).body).toEqual({
            isNetworkAllowed: true, relays: [], runsBackendScripts: false
        });

        config.Notifications.allowLocalNetworkWebhooks = false;
        config.Notifications.mailRelaysWithoutSignIn = {
            relays: [ { host: "::1", port: 25 } ], leftOut: 0
        };
        try {
            expect((await agent.get(HOST_PATH)).body).toEqual({
                isNetworkAllowed: false, relays: [ { host: "::1", port: 25 } ],
                runsBackendScripts: false
            });
        } finally {
            config.Notifications.allowLocalNetworkWebhooks = true;
            config.Notifications.mailRelaysWithoutSignIn = { relays: [], leftOut: 0 };
        }

        forwarding.isForwarding = false;
        const refused = await agent.get(HOST_PATH);
        expect([ refused.status, refused.body ]).toEqual([ 409, { code: "not-forwarding" } ]);
    });

    it("refuses with a code alone", async () => {
        const channelId = await addChannel();
        const { version } = (await agent.get(pathOf(channelId))).body;
        const hookId = addRecord("webhook");
        const deletedId = addRecord("email", true);

        const cases: [ Promise<supertest.Response>, number, string ][] = [
            [ agent.get(pathOf(hookId)), 404, "not-found" ],
            [ agent.get(pathOf("missingChannel")), 404, "not-found" ],
            [ change("put", deletedId, { ...settings(), expected: version }), 404, "not-found" ],
            [ agent.get(pathOf("a!b")), 400, "invalid-input" ],
            [ change("put", channelId, { ...settings(), expected: "other:1" }), 409,
                "stale-revision" ],
            [ change("put", channelId, { expected: version, message: { to: "x@example.net" } }),
                409, "address-required" ],
            [ change("put", channelId, { expected: version, extra: true }), 400,
                "invalid-input" ],
            [ change("put", channelId, { expected: version,
                signIn: { method: "password", user: "u".repeat(321) } }), 400, "too-large" ],
            [ change("delete", channelId, { expected: version, extra: true }), 400,
                "invalid-input" ]
        ];
        for (const [ request, status, code ] of cases) {
            const response = await request;
            expect([ response.status, response.body ]).toEqual([ status, { code } ]);
        }

        forwarding.isForwarding = false;
        const refused = await agent.get(pathOf(channelId));
        expect([ refused.status, refused.body ]).toEqual([ 409, { code: "not-forwarding" } ]);
    });

    it("answers the code of the keyring, and of counts that are not read", async () => {
        const channelId = await addChannel();
        const { version } = (await agent.get(pathOf(channelId))).body;

        const locked = new MemoryKeyring();
        locked.lock("password-missing");
        initKeyring(locked);
        try {
            const response = await agent.get(pathOf(channelId));
            expect([ response.status, response.body ]).toEqual(
                [ 409, { code: "keyring-locked" } ]);
            resetEmailLimits();
            const put = await change("put", channelId, { expected: version,
                message: { subjectLine: "Pager" } });
            expect([ put.status, put.body ]).toEqual([ 409, { code: "keyring-locked" } ]);
        } finally {
            initKeyring(keyring);
        }
        // An open keyring whose counts were not read yet answers as an internal failure.
        resetEmailLimits();
        const put = await change("put", channelId, { expected: version,
            message: { subjectLine: "Pager" } });
        expect([ put.status, put.body ]).toEqual([ 500, { code: "internal" } ]);
    });

    it("counts each change before its entry, ten an hour for a channel", async () => {
        const channelId = await addChannel();
        let { version } = (await agent.get(pathOf(channelId))).body;
        for (let index = 0; index < 9; index++) {
            const response = await change("put", channelId,
                { expected: version, message: { subjectLine: `Pager ${index}` } });
            expect(response.status).toBe(200);
            version = response.body.version;
        }
        const refused = await change("put", channelId,
            { expected: version, message: { subjectLine: "One too many" } });
        expect([ refused.status, refused.body ]).toEqual([ 409, { code: "rate-limit" } ]);
        expect((await change("delete", channelId, { expected: version })).body)
            .toEqual({ code: "rate-limit" });
        expect((await agent.get(pathOf(channelId))).body.message.subjectLine).toBe("Pager 8");
    });

    it("writes no change whose count the keyring refuses, and gives the count back", async () => {
        const channelId = await addChannel();
        const { version } = (await agent.get(pathOf(channelId))).body;
        const set = keyring.set.bind(keyring);
        vi.spyOn(keyring, "set").mockImplementationOnce((owner, ...rest) => owner === LIMITS_OWNER
            ? Promise.reject(new KeyringError("locked"))
            : set(owner, ...rest));
        const refused = await change("put", channelId,
            { expected: version, message: { subjectLine: "Pager" } });
        expect([ refused.status, refused.body ]).toEqual([ 409, { code: "keyring-locked" } ]);

        vi.spyOn(getEmailLimits(), "takeChange").mockImplementationOnce(() => {
            throw new TypeError("broken");
        });
        const lines = spyOnLog();
        const failed = await change("put", channelId,
            { expected: version, message: { subjectLine: "Pager" } });
        expect([ failed.status, failed.body ]).toEqual([ 500, { code: "internal" } ]);
        expect(lines()).toContain("A secret route of notification channels failed: internal.");
        expect(lines()).not.toContain("broken");

        const edit = await change("put", channelId,
            { expected: version, message: { subjectLine: "Pager" } });
        expect(edit.status).toBe(200);
    });

    it("lets a change of a relay or of settings that are not in memory pass its count",
        async () => {
            config.Notifications.mailRelaysWithoutSignIn = {
                relays: [ { host: "127.0.0.1", port: smtp.port } ], leftOut: 0
            };
            try {
                const relayId = addRecord();
                const put = await change("put", relayId, {
                    ...settings(), expected: await versionOf(relayId),
                    server: { host: "127.0.0.1", port: smtp.port, security: "none" },
                    network: { allowPrivate: false, allowLoopback: false },
                    signIn: { method: "none" }
                });
                expect(put.body.signIn).toEqual({ method: "none" });
                const edit = await change("put", relayId,
                    { expected: put.body.version, message: { subjectLine: "Relay" } });
                expect(edit.status).toBe(200);

                clearItems();
                const unread = await change("put", relayId,
                    { expected: edit.body.version, message: { subjectLine: "Again" } });
                expect(unread.status).toBe(200);
            } finally {
                config.Notifications.mailRelaysWithoutSignIn = { relays: [], leftOut: 0 };
            }
        });

    it("shows credentials as accepted until a refusal clears them", async () => {
        const channelId = await addChannel();
        await updateItem(channelId, "email", (current) =>
            toStoredEntry({ ...toEntry(current) as EmailEntry, isAccepted: true }));
        const view = (await agent.get(pathOf(channelId))).body;
        expect(view.isAccepted).toBe(true);

        // A refusal of accepted credentials clears the flag at once, before the entry is written.
        getEmailLimits().reserve(channelId, "send", {
            account: getAccountKey("127.0.0.1", USER),
            credentials: { channelId, installation: keyring.getStatus().installation,
                settingsRevision: Number(view.version.split(":")[1]) },
            isAccepted: true
        }).end("refused");
        expect((await agent.get(pathOf(channelId))).body.isAccepted).toBe(false);
    });

    it("checks the stored settings and answers with status 200", async () => {
        const channelId = await addChannel();
        const ok = await agent.post(`${pathOf(channelId)}/check`).set("x-csrf-token", csrfToken);
        expect([ ok.status, ok.body ]).toEqual([ 200, { code: "ok" } ]);
        expect(smtp.verbs).not.toContain("MAIL");

        smtp.reset({ isImplicitTls: true, replies: { auth: "535 5.7.8 No such account" } });
        const otherId = await addChannel({ user: "other@example.com" });
        const refused = await agent.post(`${pathOf(otherId)}/check`)
            .set("x-csrf-token", csrfToken);
        expect([ refused.status, refused.body ]).toEqual(
            [ 200, { code: "auth", smtpStatus: "535 5.7.8" } ]);
        expect(JSON.stringify(refused.body)).not.toContain("No such account");

        const bare = addRecord();
        const missing = await agent.post(`${pathOf(bare)}/check`).set("x-csrf-token", csrfToken);
        expect([ missing.status, missing.body ]).toEqual([ 404, { code: "not-found" } ]);
    });

    it("runs a check on to the refusal of the server after its request closes", async () => {
        smtp.reset({ isImplicitTls: true, replies: { auth: { wait: 600,
            then: "535 5.7.8 Wrong" } } });
        const channelId = await addChannel();
        const request = agent.post(`${pathOf(channelId)}/check`).set("x-csrf-token", csrfToken);
        request.end(() => undefined);
        await vi.waitFor(() => expect(smtp.sessions[0]?.authentications).toHaveLength(1));
        request.abort();

        const account = getAccountKey("127.0.0.1", USER);
        await vi.waitFor(() => expect(getEmailLimits().isStopped(account)).toBe(true));
        const second = await agent.post(`${pathOf(channelId)}/check`)
            .set("x-csrf-token", csrfToken);
        expect(second.body).toEqual({ code: "auth" });
        expect(smtp.sessions).toHaveLength(1);
    });

    it("sends a test through the route, and answers disabled with no EHLO when the channel is "
        + "disabled while it connects", async () => {
        const created = await agent.post("/api/notification-channels")
            .set("x-csrf-token", csrfToken).send({ type: "email", title: "Mail" }).expect(200);
        const { channelId } = created.body.channel;
        await change("put", channelId, { ...settings(), expected: await versionOf(channelId) });
        const { revision } = (await agent.get(`/api/notification-channels/${channelId}/review`)
            .expect(200)).body;
        await agent.post(`/api/notification-channels/${channelId}/enable`)
            .set("x-csrf-token", csrfToken)
            .send({ revision, graceTime: 0, protectedNotes: "none" })
            .expect(200);

        const test = await agent.post(`/api/notification-channels/${channelId}/test`)
            .set("x-csrf-token", csrfToken).expect(200);
        expect(test.body).toEqual({ code: "sent" });
        expect(smtp.sessions[0].messages[0]).toContain("Subject: Trilium Notes - Notification");

        smtp.reset({ isImplicitTls: true });
        let release = () => undefined as void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        const set = keyring.set.bind(keyring);
        vi.spyOn(keyring, "set").mockImplementation(async (owner, ...rest) => {
            if (owner === LIMITS_OWNER) {
                await gate;
            }
            return set(owner, ...rest);
        });
        const pending = agent.post(`/api/notification-channels/${channelId}/test`)
            .set("x-csrf-token", csrfToken).then((response) => response);
        await new Promise((resolve) => setTimeout(resolve, 100));
        await agent.delete(`/api/notification-channels/${channelId}/enable`)
            .set("x-csrf-token", csrfToken).expect(200);
        release();
        expect((await pending).body).toEqual({ code: "disabled" });
        expect(smtp.verbs).toEqual([]);
    });

    describe("the sign-in routes of an email channel", () => {
        it("answer no request without the session", async () => {
            const channelId = await addOAuthChannelThroughRoute();
            const anonymous = supertest(app);
            expect((await anonymous.get(`${pathOf(channelId)}/oauth`)).status).toBe(401);
            for (const [ method, path ] of [ [ "post", "/oauth" ], [ "delete", "/oauth" ],
                [ "delete", "/oauth/pending" ] ] as const) {
                expect((await anonymous[method](`${pathOf(channelId)}${path}`)).status)
                    .toBeGreaterThanOrEqual(400);
            }
            expect(safeFetch).not.toHaveBeenCalled();
        });

        it("start a device sign-in on a server, show its state and cancel it", async () => {
            const channelId = await addOAuthChannelThroughRoute();
            safeFetch.mockImplementation(async (url) => url.endsWith("/devicecode")
                ? deviceAnswer()
                : new Response(JSON.stringify({ error: "authorization_pending" }),
                    { status: 400 }));
            expect(await state(channelId)).toEqual({ status: "none" });
            const started = await oauthRequest("post", channelId).expect(200);
            expect(started.body).toMatchObject({
                status: "pending", flow: "device",
                device: {
                    verificationUri: "https://microsoft.com/devicelogin", userCode: "WXYZ-9876"
                }
            });
            expect(JSON.stringify(started.body)).not.toContain("device-secret");
            expect(await state(channelId)).toMatchObject({ status: "pending", flow: "device" });
            expect((await oauthRequest("delete", channelId, "/pending").expect(200)).body)
                .toEqual({ status: "none" });
        });

        it("run the loopback flow for the window of the desktop app", async () => {
            const channelId = await addOAuthChannelThroughRoute();
            const flow = vi.fn(() => new Promise<never>(() => undefined));
            registerLoopbackFlow(flow);
            desktop.isWindow = true;
            expect((await oauthRequest("post", channelId).expect(200)).body)
                .toMatchObject({ status: "pending", flow: "loopback" });
            expect(flow).toHaveBeenCalledTimes(1);
        });

        it("refuse with a code alone", async () => {
            const channelId = await addOAuthChannelThroughRoute();
            const refusal = async (request: supertest.Test, status: number, code: string) => {
                const answer = await request;
                expect({ status: answer.status, body: answer.body })
                    .toEqual({ status, body: { code } });
            };
            await refusal(oauthRequest("post", channelId).send({ path: "/" }), 400,
                "invalid-input");
            await refusal(oauthRequest("delete", channelId).send({ all: true }), 400,
                "invalid-input");
            const webhookId = addRecord("webhook");
            await refusal(oauthRequest("post", webhookId), 404, "not-found");
            await refusal(agent.get(`${pathOf(webhookId)}/oauth`), 404, "not-found");
            await refusal(oauthRequest("delete", webhookId, "/pending"), 404, "not-found");
            await refusal(oauthRequest("delete", webhookId), 404, "not-found");

            const passwordId = await addChannel();
            await refusal(oauthRequest("post", passwordId), 400, "invalid-input");
            await refusal(oauthRequest("delete", passwordId), 404, "not-found");
            const googleId = await addOAuthChannelThroughRoute("google");
            await refusal(oauthRequest("post", googleId), 400, "invalid-input");

            // A replacement without a sign-in is refused after its count.
            await refusal(change("put", passwordId, {
                server: { host: "smtp.gmail.com", port: 465, security: "tls" },
                message: { fromAddress: "a@example.com", to: "b@example.com" },
                expected: await versionOf(passwordId)
            }), 400, "invalid-input");

            safeFetch.mockImplementation(async () => deviceAnswer());
            for (let index = 0; index < 5; index++) {
                await oauthRequest("post", channelId).expect(200);
            }
            await refusal(oauthRequest("post", channelId), 409, "rate-limit");
        });

        it("cancel a pending sign-in and forget a failure at each change of the settings",
            async () => {
                const channelId = await addOAuthChannelThroughRoute();
                safeFetch.mockImplementation(async () => deviceAnswer());
                await oauthRequest("post", channelId).expect(200);
                await change("put", channelId, { message: { subjectLine: "Alerts" },
                    expected: await versionOf(channelId) }).expect(200);
                expect(await state(channelId)).toEqual({ status: "none" });

                safeFetch.mockRejectedValue(new Error("ECONNRESET"));
                expect((await oauthRequest("post", channelId).expect(200)).body)
                    .toEqual({ status: "failed", failure: "network" });
                await change("delete", channelId, { expected: await versionOf(channelId) })
                    .expect(200);
                expect(await state(channelId)).toEqual({ status: "none" });
            });

        it("sign out: drop the tokens, keep the version, and show the channel signed out",
            async () => {
                const channelId = await addOAuthChannelThroughRoute();
                await storeTokens(channelId);
                const before = (await agent.get(pathOf(channelId)).expect(200)).body;
                expect(before).toMatchObject({
                    isAccepted: true, signIn: { method: "oauth2", isSignedIn: true }
                });
                expect(await state(channelId)).toMatchObject({ status: "signed-in" });

                const after = (await oauthRequest("delete", channelId).expect(200)).body;
                expect(after).toMatchObject({
                    version: before.version, isAccepted: false,
                    signIn: { method: "oauth2", isSignedIn: false, isRefused: false }
                });
                expect(await state(channelId)).toEqual({ status: "none" });
                expect(JSON.stringify(after)).not.toMatch(/access-1|refresh-1/);
                expect(safeFetch).not.toHaveBeenCalled();
            });

        it("send nothing to a provider at a deletion of the settings or of the channel",
            async () => {
                const settingsId = await addOAuthChannelThroughRoute();
                await storeTokens(settingsId);
                await change("delete", settingsId, { expected: await versionOf(settingsId) })
                    .expect(200);
                expect(await keyring.has("trilium:notifications", settingsId)).toBe(false);

                const channelId = await addOAuthChannelThroughRoute();
                await storeTokens(channelId);
                await agent.delete(`/api/notification-channels/${channelId}`)
                    .set("x-csrf-token", csrfToken).expect(204);
                await vi.waitFor(async () => expect(
                    await keyring.has("trilium:notifications", channelId)).toBe(false),
                { timeout: 10_000 });
                expect(safeFetch).not.toHaveBeenCalled();
            });

        it("start a sign-in by redirect for Google at the path of the page, and refuse one "
            + "without an origin or with a path outside the grammar", async () => {
            const channelId = await addOAuthChannelThroughRoute("google");
            const started = await redirectStart(channelId, "/trilium").expect(200);
            expect(started.body).toMatchObject({
                status: "pending", flow: "redirect", isChecking: false
            });
            expect(redirectUriOf(started.body)).toBe(`${ORIGIN}/trilium${CALLBACK_PATH}`);
            const root = await oauthRequest("post", channelId)
                .set("Origin", "http://localhost:8080").send({}).expect(200);
            expect(redirectUriOf(root.body)).toBe(`http://localhost:8080${CALLBACK_PATH}`);
            const longest = `/${"p".repeat(199)}`;
            const deep = await redirectStart(channelId, longest).expect(200);
            expect(redirectUriOf(deep.body)).toBe(`${ORIGIN}${longest}${CALLBACK_PATH}`);

            for (const request of [
                oauthRequest("post", channelId).send({ path: "/trilium" }),
                oauthRequest("post", channelId).set("Origin", "null").send({ path: "" }),
                redirectStart(channelId, `${longest}p`),
                redirectStart(channelId, "/trilium/../admin"),
                redirectStart(channelId, "/trilium/")
            ]) {
                const answer = await request;
                expect({ status: answer.status, body: answer.body })
                    .toEqual({ status: 400, body: { code: "invalid-input" } });
            }
            expect(safeFetch).not.toHaveBeenCalled();
        });

        it("complete a sign-in by redirect after a 303 with no-store, and send a test with it",
            async () => {
                useProviderServer();
                const created = await agent.post("/api/notification-channels")
                    .set("x-csrf-token", csrfToken).send({ type: "email", title: "Mail" })
                    .expect(200);
                const { channelId } = created.body.channel;
                await change("put", channelId, {
                    ...oauthBody({ provider: "google" }), expected: await versionOf(channelId)
                }).expect(200);
                const { state: signInState } = await startRedirect(channelId);
                const exchange = deferred<Response>();
                safeFetch.mockReturnValue(exchange.promise);

                expectRedirect(await callback({ state: signInState, code: "code-1" }));
                // The answer came before the token request ended.
                await vi.waitFor(() => expect(safeFetch).toHaveBeenCalledTimes(1));
                expect(await state(channelId)).toMatchObject({ status: "pending" });
                exchange.resolve(tokenAnswer());
                await waitForSignIn(channelId);

                const done = await agent.get("/api/notification-channels/oauth/done")
                    .expect(200);
                expect(done.headers["content-type"]).toMatch(/^text\/html/);
                expect(done.text).toContain("You can close this tab.");

                await enableChannel(channelId);
                const test = await agent.post(`/api/notification-channels/${channelId}/test`)
                    .set("x-csrf-token", csrfToken).expect(200);
                expect(test.body).toEqual({ code: "sent" });
                expect(smtp.sessions.at(-1)?.authentications).toEqual(
                    [ { mechanism: "XOAUTH2", user: OAUTH_USER, secret: "access-2" } ]);
            });

        it("answer every callback with the same redirect, and change nothing for an unknown, a "
            + "foreign or a used state, without a session, or after a change", async () => {
            const channelId = await addOAuthChannelThroughRoute("google");
            const first = await startRedirect(channelId);
            const other = supertest.agent(app);
            await other.post("/login").send({ password: "demo1234" }).expect(302);
            for (const request of [
                agent.get(callbackPath({ state: "f".repeat(32), code: "code-1" })),
                other.get(callbackPath({ state: first.state, code: "code-1" })),
                supertest(app).get(callbackPath({ state: first.state, code: "code-1" })),
                agent.get(`${CALLBACK_PATH}?state=${first.state}&state=${first.state}&code=c`),
                agent.get(CALLBACK_PATH)
            ]) {
                expectRedirect(await request.redirects(0));
            }
            expect(safeFetch).not.toHaveBeenCalled();
            expect(await state(channelId)).toMatchObject({ status: "pending", flow: "redirect" });

            expectRedirect(await callback({ state: first.state, error: "access_denied" }));
            await vi.waitFor(async () => expect(await state(channelId))
                .toEqual({ status: "failed", failure: "declined" }));

            // A state is used once, also while its exchange runs.
            const second = await startRedirect(channelId);
            const exchange = deferred<Response>();
            safeFetch.mockReturnValue(exchange.promise);
            expectRedirect(await callback({ state: second.state, code: "code-1" }));
            await vi.waitFor(() => expect(safeFetch).toHaveBeenCalledTimes(1));
            expectRedirect(await callback({ state: second.state, code: "code-2" }));
            exchange.resolve(tokenAnswer({ error: "invalid_grant" }, 400));
            await vi.waitFor(async () => expect(await state(channelId))
                .toEqual({ status: "failed", failure: "exchange" }));
            expect(safeFetch).toHaveBeenCalledTimes(1);

            const third = await startRedirect(channelId);
            await change("put", channelId, { message: { subjectLine: "Alerts" },
                expected: await versionOf(channelId) }).expect(200);
            expectRedirect(await callback({ state: third.state, code: "code-3" }));
            await new Promise((resolve) => setTimeout(resolve, 50));
            expect(safeFetch).toHaveBeenCalledTimes(1);
            expect(await state(channelId)).toEqual({ status: "none" });
        });

        it("bind a sign-in by redirect to every request while authentication is off",
            async () => {
                useProviderServer();
                const channelId = await addOAuthChannelThroughRoute("google");
                safeFetch.mockResolvedValue(tokenAnswer());
                config.General.noAuthentication = true;
                refreshAuth();
                try {
                    const browser = supertest.agent(app);
                    const token = (await browser.get("/bootstrap").expect(200)).body.csrfToken;
                    const started = await browser.post(`${pathOf(channelId)}/oauth`)
                        .set("x-csrf-token", token).set("Origin", ORIGIN).send({ path: "" })
                        .expect(200);
                    const signInState = new URL(started.body.authorizationUrl)
                        .searchParams.get("state") ?? "";
                    expectRedirect(await supertest(app).get(callbackPath(
                        { state: signInState, code: "code-1" })).redirects(0));
                    await waitForSignIn(channelId);
                } finally {
                    config.General.noAuthentication = false;
                    refreshAuth();
                }
            });

        it("write no line of the log that holds the code or the state of a callback",
            async () => {
                const lines = spyOnLogEntries();
                useProviderServer();
                const channelId = await addOAuthChannelThroughRoute("google");
                const signedIn = await startRedirect(channelId);
                safeFetch.mockResolvedValue(tokenAnswer());
                expectRedirect(await callback({ state: signedIn.state, code: "code-succeeds" }));
                await waitForSignIn(channelId);

                const refused = await startRedirect(channelId);
                safeFetch.mockResolvedValue(tokenAnswer(
                    { error: "invalid_grant", error_description: "Bad code-refused" }, 400));
                expectRedirect(await callback({ state: refused.state, code: "code-refused" }));
                await vi.waitFor(async () => expect(await state(channelId))
                    .toMatchObject({ status: "failed" }));

                const unknown = "e".repeat(32);
                expectRedirect(await callback({ state: unknown, code: "code-unknown" }));
                const anonymous = await startRedirect(channelId);
                expectRedirect(await supertest(app).get(callbackPath(
                    { state: anonymous.state, code: "code-anonymous" })).redirects(0));
                const aborted = agent.get(callbackPath(
                    { state: anonymous.state, code: "code-aborted" }));
                aborted.end(() => undefined);
                aborted.abort();
                await new Promise((resolve) => setTimeout(resolve, 100));

                const text = lines();
                // The request lines of the starts are there.
                expect(text).toContain(`POST ${pathOf(channelId)}/oauth`);
                for (const value of [
                    signedIn.state, refused.state, unknown, anonymous.state, "code-succeeds",
                    "code-refused", "code-unknown", "code-anonymous", "code-aborted"
                ]) {
                    expect(text).not.toContain(value);
                }
            });

        it("catch every failure of the callback, before and after its answer", async () => {
            const lines = spyOnLogEntries();
            const channelId = await addOAuthChannelThroughRoute("google");
            const { state: signInState } = await startRedirect(channelId);
            safeFetch.mockResolvedValue(tokenAnswer());
            const allowTry = vi.spyOn(getEmailLimits(), "allowTry").mockImplementation(() => {
                throw new Error(`Failed at ${signInState}`);
            });
            expectRedirect(await callback({ state: signInState, code: "code-1" }));
            await vi.waitFor(() => expect(allowTry).toHaveBeenCalledTimes(1));
            await new Promise((resolve) => setTimeout(resolve, 50));

            // A request whose query cannot be read gets its answer first.
            const res = { status: vi.fn(() => res), set: vi.fn(() => res), end: vi.fn() };
            const req = { get query(): never {
                throw new Error(`Failed at ${signInState}`);
            } };
            expect(() => notificationEmailRoute.completeEmailOAuth(req as never, res as never))
                .not.toThrow();
            expect(res.status).toHaveBeenCalledWith(303);
            expect(res.end).toHaveBeenCalledTimes(1);
            expect(lines()).not.toContain(signInState);
        });
    });
});

function pathOf(channelId: string) {
    return `/api/notification-channels/${channelId}/email`;
}

/** A request of a sign-in route, with the CSRF token. */
function oauthRequest(method: "post" | "delete", channelId: string, path = "") {
    return agent[method](`${pathOf(channelId)}/oauth${path}`).set("x-csrf-token", csrfToken);
}

async function state(channelId: string) {
    return (await agent.get(`${pathOf(channelId)}/oauth`).expect(200)).body;
}

/** An email channel with an OAuth sign-in at a provider's server, entered through the route. */
async function addOAuthChannelThroughRoute(provider: "google" | "microsoft" = "microsoft") {
    const channelId = addRecord();
    await change("put", channelId, {
        ...oauthBody({ provider }), expected: await versionOf(channelId)
    }).expect(200);
    return channelId;
}

/** A start of a sign-in by redirect from a page under `path` of `ORIGIN`. */
function redirectStart(channelId: string, path: string) {
    return oauthRequest("post", channelId).set("Origin", ORIGIN).send({ path });
}

/** Starts a sign-in by redirect at the root of `ORIGIN`, and returns its `state`. */
async function startRedirect(channelId: string) {
    const started = await redirectStart(channelId, "").expect(200);
    return { state: new URL(started.body.authorizationUrl).searchParams.get("state") ?? "" };
}

/** Waits for a sign-in, whose check with the mail server can be the first TLS session of a run. */
async function waitForSignIn(channelId: string) {
    await vi.waitFor(async () => expect(await state(channelId))
        .toMatchObject({ status: "signed-in" }), { timeout: 10_000 });
}

function redirectUriOf(signIn: { authorizationUrl: string }) {
    return new URL(signIn.authorizationUrl).searchParams.get("redirect_uri");
}

function callbackPath(query: Record<string, string>) {
    return `${CALLBACK_PATH}?${new URLSearchParams(query).toString()}`;
}

/** The provider's redirect to the callback, in the session of `agent`. */
function callback(query: Record<string, string>) {
    return agent.get(callbackPath(query)).redirects(0);
}

/** The answer of every callback: a redirect to the page of fixed text, kept by no cache. */
function expectRedirect(answer: supertest.Response) {
    expect({ status: answer.status, text: answer.text }).toEqual({ status: 303, text: "" });
    expect(answer.headers).toMatchObject({
        "location": "done", "cache-control": "no-store", "referrer-policy": "no-referrer"
    });
}

/** The scripted server, as the mail servers of the providers, which takes `access-2`. */
function useProviderServer() {
    smtp.reset({
        isImplicitTls: true, certificate: PROVIDER_CERTIFICATE,
        accounts: { [OAUTH_USER]: "access-2" }
    });
    setSpecOptions({
        ca: [ SPEC_PROVIDER_CA ], socketTimeoutMs: 2000, greetingTimeoutMs: 2000,
        hosts: providerHosts(smtp.port)
    });
}

async function enableChannel(channelId: string) {
    const { revision } = (await agent.get(`/api/notification-channels/${channelId}/review`)
        .expect(200)).body;
    await agent.post(`/api/notification-channels/${channelId}/enable`)
        .set("x-csrf-token", csrfToken)
        .send({ revision, graceTime: 0, protectedNotes: "none" })
        .expect(200);
}

/**
 * Collects what the log writes and the console is given, as one text. `request()` runs, so the
 * request lines that it writes are collected.
 */
function spyOnLogEntries() {
    const lines: string[] = [];
    const collect = (...args: unknown[]) => {
        lines.push(args.map((arg) => (arg instanceof Error ? arg.stack : String(arg))).join(" "));
    };
    for (const method of [ "info", "warn", "error" ] as const) {
        vi.spyOn(getLog(), method).mockImplementation(collect);
    }
    for (const method of [ "log", "info", "warn", "error" ] as const) {
        vi.spyOn(console, method).mockImplementation(collect);
    }
    return () => lines.join("\n");
}

/** An answer of Microsoft's device endpoint, with a message that no route answers. */
function deviceAnswer() {
    return new Response(JSON.stringify({
        device_code: "device-secret",
        user_code: "WXYZ-9876",
        verification_uri: "https://microsoft.com/devicelogin",
        expires_in: 900,
        interval: 5,
        message: "Enter the code at a page of the provider."
    }));
}

function change(method: "put" | "delete", channelId: string, body: object) {
    return agent[method](pathOf(channelId)).set("x-csrf-token", csrfToken).send(body);
}

async function versionOf(channelId: string): Promise<string> {
    return (await agent.get(pathOf(channelId)).expect(200)).body.version;
}

function settings(user = USER) {
    return {
        server: { host: "127.0.0.1", port: smtp.port, security: "tls" },
        network: { allowPrivate: false, allowLoopback: true },
        signIn: { method: "password", user, password: PASSWORD },
        message: { fromAddress: "trilium@example.com", to: "me@example.org" }
    };
}

/** Writes the `channel` record of a built-in channel, and returns its ID. */
function addRecord(type = "email", isDeleted = false) {
    const channelId = `routeMail${++channelCount}`;
    cls.init(() => getSql().transactional(() => writeDefinition(channelId, {
        v: 1, type, title: "Mail", config: {}, ...(isDeleted ? { isDeleted: true } : {})
    })));
    return channelId;
}

/** An email channel with settings for the scripted server. */
async function addChannel(options: { user?: string } = {}) {
    const channelId = addRecord();
    await change("put", channelId, { ...settings(options.user),
        expected: await versionOf(channelId) }).expect(200);
    return channelId;
}

/** Collects what the log and the console are given, as one text. */
function spyOnLog() {
    const lines: unknown[] = [];
    const collect = (...args: unknown[]) => {
        lines.push(...args);
    };
    for (const method of [ "info", "warn", "error", "request" ] as const) {
        vi.spyOn(getLog(), method).mockImplementation(collect);
    }
    for (const method of [ "log", "info", "warn", "error" ] as const) {
        vi.spyOn(console, method).mockImplementation(collect);
    }
    return () => lines.map((line) => (typeof line === "object" ? "" : String(line))).join("\n");
}
