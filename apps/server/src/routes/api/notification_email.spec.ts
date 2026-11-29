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

import { oauthBody, storeTokens } from "../../../spec/support/email_oauth.js";
import { SPEC_MAIL_CA } from "../../../spec/support/smtp_certificates.js";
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

const USER = "alerts@example.com";
const PASSWORD = "app-password-secret";
const HOST_PATH = "/api/notification-channels/email-host";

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
