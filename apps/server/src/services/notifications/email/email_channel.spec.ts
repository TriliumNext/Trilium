import type { NotificationChannelPayload } from "@triliumnext/commons";
import { becca, cls, getLog, getSql, options as optionService } from "@triliumnext/core";
import {
    createUnavailableKeyring,
    initKeyring,
    KeyringError,
    type WriteGuard
} from "@triliumnext/core/src/services/keyring/keyring.js";
import {
    hashTemplate
} from "@triliumnext/core/src/services/notifications/channels/body_template.js";
import {
    writeDefinition
} from "@triliumnext/core/src/services/notifications/channels/records.js";
import {
    onAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import {
    type ChannelDelivery,
    ChannelHandoffRefusal,
    ChannelSendError
} from "@triliumnext/core/src/services/notifications/channels/types.js";
import { NotificationError } from "@triliumnext/core/src/services/notifications/model.js";
import { MemoryKeyring } from "@triliumnext/core/src/test/memory_keyring.js";
import net from "net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
    addOAuthChannel,
    getStoredTokens,
    OAUTH_USER,
    providerHosts,
    storeTokens,
    tokenAnswer
} from "../../../../spec/support/email_oauth.js";
import {
    PROVIDER_CERTIFICATE,
    SPEC_MAIL_CA,
    SPEC_PROVIDER_CA
} from "../../../../spec/support/smtp_certificates.js";
import { ScriptedSmtpServer, type SmtpScript } from "../../../../spec/support/smtp_server.js";
import config from "../../config.js";
import { registerLoopbackFlow } from "../../oauth/loopback.js";
import {
    clearItems,
    loadItems,
    SECRETS_OWNER,
    startItemReloads,
    updateItem
} from "../channel_secrets.js";
import {
    checkEmailChannel,
    checkSignInToken,
    emailChannelType,
    startEmailChannels
} from "./email_channel.js";
import {
    EmailLimits,
    getAccountKey,
    getEmailLimits,
    LIMITS_NAME,
    LIMITS_OWNER,
    type LimitsStore,
    resetEmailLimits
} from "./email_limits.js";
import {
    applyEmailPut,
    changeEmailEntry,
    EMAIL_TYPE,
    type EmailEntry,
    getEmailEntry,
    getEmailView,
    getRelays,
    parseEmailPut,
    toEntry,
    toStoredEntry
} from "./email_settings.js";
import { resetSignIns } from "./oauth_sign_in.js";
import { resetOAuthTokens } from "./oauth_tokens.js";
import { setSpecOptions } from "./smtp_client.js";

// Holds of the process are a value of the spec here; `watchHolds()` has its own spec.
const holds = vi.hoisted(() => ({ ms: 0 }));
vi.mock("./email_limits.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("./email_limits.js")>(),
    watchHolds: () => ({ stop: () => holds.ms })
}));

// The token endpoints of the providers.
const safeFetch = vi.hoisted(() =>
    vi.fn<(url: string, init?: RequestInit, policy?: unknown) => Promise<Response>>());
vi.mock("../../safe_fetch.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../safe_fetch.js")>(),
    safeFetch
}));

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const USER = "alerts@example.com";
const PASSWORD = "app-password-1";
const LOOPBACK = { allowPrivate: false, allowLoopback: true };
const PAYLOAD: NotificationChannelPayload = {
    key: "delivery-1",
    title: "Disk almost full",
    description: "Only 2 GB left",
    category: "general",
    attentionLevel: "high",
    raisedAt: "2026-11-28 14:05:00.000Z"
};

/** A keyring whose writes of the counts a spec can hold back or fail. */
class GatedKeyring extends MemoryKeyring {

    gate: Promise<void> | null = null;
    isLimitsWriteFailing = false;
    isLimitsReadFailing = false;

    override async set(owner: string, name: string, value: string, guard?: WriteGuard) {
        if (owner === LIMITS_OWNER) {
            await this.gate;
            if (this.isLimitsWriteFailing) {
                throw new KeyringError("failed");
            }
        }
        return super.set(owner, name, value, guard);
    }

    override get(owner: string, name: string) {
        if (owner === LIMITS_OWNER && this.isLimitsReadFailing) {
            return Promise.reject(new KeyringError("failed"));
        }
        return super.get(owner, name);
    }

    /** Holds the writes of the counts back until the function that it returns is called. */
    hold() {
        let release = () => undefined as void;
        this.gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        return () => {
            this.gate = null;
            release();
        };
    }

}

const STORE: LimitsStore = {
    read: () => keyring.get(LIMITS_OWNER, LIMITS_NAME),
    write: (text) => keyring.set(LIMITS_OWNER, LIMITS_NAME, text)
};
const notifications = { ...config.Notifications };

let smtp: ScriptedSmtpServer;
let keyring: GatedKeyring;

beforeAll(async () => {
    smtp = await ScriptedSmtpServer.start();
    startItemReloads();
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
    smtp.reset({ isImplicitTls: true });
    setSpecOptions({ ca: [ SPEC_MAIL_CA ], socketTimeoutMs: 400, greetingTimeoutMs: 400 });
    holds.ms = 0;
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.assign(config.Notifications, notifications);
    setSpecOptions({});
    resetSignIns();
    resetOAuthTokens();
    registerLoopbackFlow(null);
    safeFetch.mockReset();
    clearItems();
    resetEmailLimits();
    initKeyring(createUnavailableKeyring());
});

afterAll(() => smtp.close());

describe("the email channel type", () => {
    it("states its type and keeps no configuration that syncs", () => {
        expect(emailChannelType).toMatchObject({
            type: "email", title: "Email", icon: "bx bx-envelope", reportsHandoff: true
        });
        expect(emailChannelType.isAvailable()).toBe(true);
        expect(emailChannelType.checkConfig(undefined)).toEqual({});
        expect(emailChannelType.checkConfig({})).toEqual({});
        for (const config of [ { template: "{}" }, [], null, "text" ]) {
            expect(() => emailChannelType.checkConfig(config)).toThrow(NotificationError);
        }
    });

    it("answers an address on the forwarding instance alone, unknown until both reads",
        async () => {
            const entry = await addChannel("mailA");
            expect(emailChannelType.getAddressState("mailA")).toEqual({
                configurationId: entry.configurationId,
                templateHash: hashTemplate(undefined),
                changedAt: entry.changedAt
            });
            await addRecord("mailBare");
            expect(emailChannelType.getAddressState("mailBare")).toBeNull();

            cls.init(() => optionService.setOption("syncServerHost", "https://sync.example"));
            expect(emailChannelType.getAddressState("mailA")).toBeNull();
            cls.init(() => optionService.setOption("syncServerHost", ""));

            resetEmailLimits();
            expect(emailChannelType.getAddressState("mailA")).toBe("unknown");
            await startEmailChannels();
            clearItems();
            expect(emailChannelType.getAddressState("mailA")).toBe("unknown");
        });

    it("has no address right after a reset of the keyring", async () => {
        await addChannel("mailA");
        await keyring.reset(keyring.getStatus().installation);
        await vi.waitFor(() => expect(emailChannelType.getAddressState("mailA")).toBeNull());
        expect(getEmailLimits().isLoaded()).toBe(true);
    });

    it("reports no problem for a channel without settings, or while they are unknown", async () => {
        await addRecord("mailBare");
        expect(emailChannelType.getProblem?.("mailBare")).toBeNull();
        await addChannel("mailA");
        expect(emailChannelType.getProblem?.("mailA")).toBeNull();
        clearItems();
        expect(emailChannelType.getProblem?.("mailA")).toBeNull();
    });

    it("removes the item of a deleted channel", async () => {
        await addChannel("mailA");
        await addRecord("mailA", true);
        emailChannelType.forget?.("mailA");
        await vi.waitFor(async () =>
            expect(await keyring.has(SECRETS_OWNER, "mailA")).toBe(false));
    });
});

describe("an attempt", () => {
    it("asks for the handoff once connected, before nodemailer has the socket, and sends",
        async () => {
            await addChannel("mailA");
            const verbsAtHandoff: number[] = [];
            const startHandoff = vi.fn(() => {
                verbsAtHandoff.push(smtp.verbs.length);
            });
            expect(await outcomeOf(send("mailA", { startHandoff }).promise)).toBe("sent");
            expect(startHandoff).toHaveBeenCalledTimes(1);
            expect(verbsAtHandoff).toEqual([ 0 ]);

            const [ session ] = smtp.sessions;
            expect(session).toMatchObject({ ehloNames: [ "[127.0.0.1]" ], isTls: true });
            expect(session.messages[0]).toContain("Subject: Trilium Notes - Disk almost full\r\n");
            expect(session.messages[0]).toContain(
                "\r\n\r\nYou have a new notification in Trilium:\r\n\r\n");
            expect(session.messages[0]).toContain(
                "Title: Disk almost full\r\nDescription: Only 2 GB left\r\nDate: 2026-11-28 ");
            // The local time of this machine, with its offset from UTC.
            expect(session.messages[0])
                .toMatch(/Date: 2026-11-28 \d\d:\d5 \(UTC[+-]\d\d:\d\d\)\r\n/);
            await vi.waitFor(() =>
                expect((getEmailEntry("mailA") as EmailEntry).isAccepted).toBe(true));

            // Accepted credentials are not written again.
            const set = vi.spyOn(keyring, "set");
            expect(await outcomeOf(send("mailA").promise)).toBe("sent");
            await getEmailLimits().write();
            expect(set.mock.calls.filter(([ owner ]) => owner === SECRETS_OWNER)).toEqual([]);
        });

    it("sends over STARTTLS, and through a relay that the host names without a sign-in",
        async () => {
            smtp.reset({});
            await addChannel("mailA", { security: "starttls" });
            expect(await outcomeOf(send("mailA").promise)).toBe("sent");
            expect(smtp.sessions[0].isTls).toBe(true);

            // The naming is the relay's allowance, also where the host closes the network.
            config.Notifications.allowLocalNetworkWebhooks = false;
            config.Notifications.mailRelaysWithoutSignIn = {
                relays: [ { host: "127.0.0.1", port: smtp.port } ], leftOut: 0
            };
            smtp.reset({});
            await addChannel("relay", { security: "none", isRelay: true });
            expect(await outcomeOf(send("relay").promise)).toBe("sent");
            expect(smtp.verbs).not.toContain("AUTH");
            expect(smtp.verbs).not.toContain("STARTTLS");
        });

    it("closes the socket before EHLO when the handoff is refused, and gives everything back",
        async () => {
            await addChannel("mailA");
            const refusal = new ChannelHandoffRefusal();
            const { promise } = send("mailA", { startHandoff: () => {
                throw refusal;
            } });
            await expect(promise).rejects.toBe(refusal);
            await vi.waitFor(() => expect(smtp.sessions[0]?.isClosed).toBe(true));
            expect(smtp.sessions[0].verbs).toEqual([]);
            expect(await getLimitsState()).toMatchObject({ begun: [], mails: [] });
        });

    it("ends with secret without an entry, and defers while the counts are not read", async () => {
        await addRecord("mailBare");
        expect(await outcomeOf(send("mailBare").promise)).toEqual({ code: "secret" });
        clearItems();
        expect(await outcomeOf(send("mailBare").promise)).toEqual({ code: "secret" });

        await loadItems();
        await addChannel("mailA");
        resetEmailLimits();
        expect(await outcomeOf(send("mailA").promise)).toEqual(
            { code: "limit", isDeferred: true, retryAfterMs: MINUTE });
        expect(smtp.sessions).toHaveLength(0);
    });

    it("defers a server that cannot be reached and refuses an address outside the policy",
        async () => {
            const port = await getUnusedPort();
            await addChannel("mailA", { port });
            const startHandoff = vi.fn();
            expect(await outcomeOf(send("mailA", { startHandoff }).promise)).toEqual(
                { code: "network", isDeferred: true, retryAfterMs: 5 * MINUTE });
            expect(startHandoff).not.toHaveBeenCalled();

            await addChannel("mailB");
            config.Notifications.allowLocalNetworkWebhooks = false;
            expect(await outcomeOf(send("mailB").promise)).toEqual({ code: "refused-destination" });
            expect(smtp.sessions).toHaveLength(0);
            expect(await getLimitsState()).toMatchObject({ begun: [], mails: [] });
        });

    it("refuses a relay that the host no longer names, before it takes a place", async () => {
        config.Notifications.mailRelaysWithoutSignIn = {
            relays: [ { host: "127.0.0.1", port: smtp.port } ], leftOut: 0
        };
        await addChannel("relay", { security: "none", isRelay: true });
        config.Notifications.mailRelaysWithoutSignIn = { relays: [], leftOut: 0 };
        expect(emailChannelType.getProblem?.("relay")).toBe("refused-destination");
        expect(await outcomeOf(send("relay").promise)).toEqual({ code: "refused-destination" });
        expect(await checkEmailChannel("relay")).toEqual({ code: "refused-destination" });
        expect(smtp.sessions).toHaveLength(0);
    });

    it("keeps the Message-ID of a delivery across a retry with another sender", async () => {
        smtp.reset({ isImplicitTls: true, replies: { message: { close: true } } });
        await addChannel("mailA");
        expect(await outcomeOf(send("mailA").promise)).toEqual({ code: "network" });
        const first = getMessageId(smtp.sessions[0].messages[0]);
        await putEntry("mailA", { message: { fromAddress: "pager@other.example" } });
        smtp.reset({ isImplicitTls: true });
        expect(await outcomeOf(send("mailA").promise)).toBe("sent");
        expect(smtp.sessions[0].messages[0]).toContain("From: Trilium <pager@other.example>");
        expect(getMessageId(smtp.sessions[0].messages[0])).toBe(first);
        expect(first).toMatch(/^<[A-Za-z0-9_-]{43}@example\.com>$/);
    });
});

describe("the stop of sign-ins", () => {
    it("holds every channel of the account, on any port and in any case of its user",
        async () => {
            smtp.reset({ isImplicitTls: true, accounts: { [USER]: "the-right-one" } });
            await addChannel("mailA", { user: "Alerts@Example.COM" });
            await addChannel("mailB", { port: await getUnusedPort() });
            expect(await outcomeOf(send("mailA").promise)).toEqual({
                code: "auth", smtpStatus: "535 5.7.8", retryAfterMs: about(15 * MINUTE)
            });
            expect(await outcomeOf(send("mailB").promise)).toEqual({
                code: "auth", isDeferred: true, retryAfterMs: about(15 * MINUTE)
            });
            expect(emailChannelType.getProblem?.("mailB")).toBe("auth");
            expect(await checkEmailChannel("mailB")).toEqual({ code: "auth" });
            expect(smtp.sessions).toHaveLength(1);
        });

    it("allows a try after each of three changes in six hours, and none after a fourth",
        async () => {
            smtp.reset({ isImplicitTls: true, accounts: { [USER]: "the-right-one" } });
            await addChannel("mailA");
            await outcomeOf(send("mailA").promise);
            for (let index = 0; index < 3; index++) {
                await change("mailA", { signIn: signInOf(`wrong-${index}`) });
                expect(await outcomeOf(send("mailA").promise)).toMatchObject({ code: "auth",
                    smtpStatus: "535 5.7.8" });
            }
            await change("mailA", { signIn: signInOf("the-right-one") });
            expect(await outcomeOf(send("mailA").promise)).toMatchObject(
                { code: "auth", isDeferred: true });
            expect(smtp.sessions).toHaveLength(4);
        });

    it("gives one of two channels the try, and gives it back when a 454 ends it", async () => {
        let release = () => undefined as void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        smtp.reset({ isImplicitTls: true, accounts: { [USER]: "the-right-one" } });
        await addChannel("mailA");
        await addChannel("mailB");
        await outcomeOf(send("mailA").promise);
        smtp.reset({ isImplicitTls: true, replies: { auth: { wait: gate,
            then: "454 4.7.0 Try again" } } });
        await change("mailA", { signIn: signInOf("the-right-one") });

        const first = send("mailA");
        expect(await outcomeOf(send("mailB").promise)).toEqual(
            { code: "auth", isDeferred: true, retryAfterMs: MINUTE });
        release();
        expect(await outcomeOf(first.promise)).toEqual(
            { code: "smtp", smtpStatus: "454 4.7.0", retryAfterMs: 5 * MINUTE });

        // The try came back, so a sign-in that the server accepts ends the stop.
        smtp.reset({ isImplicitTls: true });
        expect(await outcomeOf(send("mailB").promise)).toBe("sent");
        expect(emailChannelType.getProblem?.("mailA")).toBeNull();
    });

    it("counts a refusal of the old password among the ten, with neither a stop nor a hold, "
        + "once the new one signed in", async () => {
        let release = () => undefined as void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        smtp.reset({
            isImplicitTls: true,
            replies: { auth: (session) => session.authentications[0]?.secret === PASSWORD
                ? { wait: gate, then: "535 5.7.8 Old password" }
                : "235 2.7.0 Accepted" }
        });
        await addChannel("mailA");
        const old = send("mailA");
        await vi.waitFor(() => expect(smtp.sessions[0]?.authentications).toHaveLength(1));

        await change("mailA", { signIn: signInOf("app-password-2") });
        expect(await checkEmailChannel("mailA")).toEqual({ code: "ok" });
        release();
        expect(await outcomeOf(old.promise)).toEqual({ code: "auth", smtpStatus: "535 5.7.8" });
        expect(await getLimitsState()).toMatchObject({ refusals: [ expect.any(Number) ],
            stops: [] });
        await vi.waitFor(() =>
            expect((getEmailEntry("mailA") as EmailEntry).isAccepted).toBe(true));
        expect(await outcomeOf(send("mailA").promise)).toBe("sent");
    });
});

describe("the refused sign-ins of the hour", () => {
    it("connects one of three new passwords with one place left, while accepted ones send",
        async () => {
            await countRefusals(9);
            for (const channelId of [ "mailA", "mailB", "mailC" ]) {
                await addChannel(channelId, { user: `${channelId}@example.com` });
            }
            await addChannel("mailOk", { user: "ok@example.com" });
            await accept("mailOk");
            let release = () => undefined as void;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            smtp.reset({ isImplicitTls: true, replies: { auth: { wait: gate,
                then: "535 5.7.8 No" } } });

            const attempts = [ "mailA", "mailB", "mailC" ].map((channelId) =>
                outcomeOf(send(channelId).promise));
            release();
            expect(await Promise.all(attempts)).toEqual([
                { code: "auth", smtpStatus: "535 5.7.8", retryAfterMs: about(15 * MINUTE) },
                { code: "limit", isDeferred: true, retryAfterMs: MINUTE },
                { code: "limit", isDeferred: true, retryAfterMs: MINUTE }
            ]);
            expect(smtp.sessions).toHaveLength(1);

            smtp.reset({ isImplicitTls: true });
            expect(await outcomeOf(send("mailOk").promise)).toBe("sent");
            // A new process keeps the counts, and the exemption of accepted credentials.
            resetEmailLimits();
            await startEmailChannels();
            expect(await outcomeOf(send("mailB").promise)).toMatchObject({ code: "limit" });
            expect(await outcomeOf(send("mailOk").promise)).toBe("sent");
        });

    it("gives the place back after a 454, a silence and a close after AUTH", async () => {
        await countRefusals(9);
        await addChannel("mailA");
        await addChannel("mailB", { user: "other@example.com" });
        for (const auth of [ "454 4.7.0 Busy", { silence: true as const },
            { close: true as const } ]) {
            smtp.reset({ isImplicitTls: true, replies: { auth } });
            expect(await outcomeOf(send("mailA").promise)).toMatchObject(
                { code: expect.stringMatching(/^(smtp|timeout|network)$/) });
            // A check for another account then gets the place.
            smtp.reset({ isImplicitTls: true });
            expect(await checkEmailChannel("mailB")).toEqual({ code: "ok" });
            await putEntry("mailB", { message: { subjectLine: "Again" } });
        }
        expect(await getLimitsState()).toMatchObject({ refusals: expect.any(Array) });
        expect((await getLimitsState()).refusals).toHaveLength(9);
    });

    it("counts a sign-in that holds of the process cut short, and settles an answered one by "
        + "its answer", async () => {
        await addChannel("mailA");
        await addChannel("mailB", { user: "other@example.com" });
        await addChannel("mailOk", { user: "ok@example.com" });
        await accept("mailOk");
        holds.ms = 6 * SECOND;

        smtp.reset({ isImplicitTls: true, replies: { auth: { silence: true } } });
        expect(await outcomeOf(send("mailA").promise)).toEqual(
            { code: "timeout", retryAfterMs: about(15 * MINUTE) });
        expect(emailChannelType.getProblem?.("mailA")).toBe("auth");

        // Accepted credentials lose their exemption and count nothing.
        expect(await outcomeOf(send("mailOk").promise)).toEqual({ code: "timeout" });
        await vi.waitFor(() =>
            expect((getEmailEntry("mailOk") as EmailEntry).isAccepted).toBeUndefined());

        smtp.reset({ isImplicitTls: true });
        expect(await outcomeOf(send("mailB").promise)).toBe("sent");
        holds.ms = 4 * SECOND;
        smtp.reset({ isImplicitTls: true, replies: { auth: { silence: true } } });
        expect(await outcomeOf(send("mailB").promise)).toEqual({ code: "timeout" });
        expect((await getLimitsState()).refusals).toHaveLength(1);
    });

    it("keeps the place at an abort by stop(), and gives it back at the deadline", async () => {
        smtp.reset({ isImplicitTls: true, replies: { auth: { silence: true } } });
        setSpecOptions({ ca: [ SPEC_MAIL_CA ], socketTimeoutMs: 10_000, greetingTimeoutMs: 400 });
        await addChannel("mailA");
        await addChannel("mailB", { user: "other@example.com" });

        const stopped = send("mailA");
        await vi.waitFor(() => expect(smtp.sessions[0]?.authentications).toHaveLength(1));
        stopped.controller.abort();
        expect(await outcomeOf(stopped.promise)).toEqual(
            { code: "timeout", retryAfterMs: about(15 * MINUTE) });

        vi.useFakeTimers({ toFake: [ "Date" ], now: Date.now() });
        const late = send("mailB");
        await vi.waitFor(() => expect(smtp.sessions[1]?.authentications).toHaveLength(1));
        vi.setSystemTime(Date.now() + 29_500);
        late.controller.abort();
        expect(await outcomeOf(late.promise)).toEqual({ code: "timeout" });
        expect((await getLimitsState()).refusals).toHaveLength(1);
    });

    it("sends for accepted credentials at 200 stops, and counts their refusal without a stop",
        async () => {
            const clock = await useClock();
            for (let index = 0; index < 200; index++) {
                const session = getEmailLimits().reserve(`other${index}`, "send", {
                    account: `account${index}`, isAccepted: true,
                    credentials: { channelId: `other${index}`, installation: "x",
                        settingsRevision: 1 }
                });
                const { flagClear } = session.end("refused");
                if (flagClear) {
                    getEmailLimits().retireFlagClear(flagClear);
                }
                clock.now += 3 * SECOND;
            }
            await addChannel("mailOk");
            await accept("mailOk");
            await addChannel("mailNew", { user: "new@example.com" });
            clock.now += HOUR;

            expect(await outcomeOf(send("mailNew").promise)).toMatchObject({ code: "limit",
                isDeferred: true });
            expect(await outcomeOf(send("mailOk").promise)).toBe("sent");
            smtp.reset({ isImplicitTls: true, replies: { auth: "535 5.7.8 No" } });
            expect(await outcomeOf(send("mailOk").promise)).toEqual(
                { code: "auth", smtpStatus: "535 5.7.8" });
            expect(emailChannelType.getProblem?.("mailOk")).toBeNull();
            await vi.waitFor(() =>
                expect((getEmailEntry("mailOk") as EmailEntry).isAccepted).toBeUndefined());
        });
});

describe("the counts before a connection", () => {
    it("opens no connection until the counts of a send, a test and a check are written",
        async () => {
            await addChannel("mailA");
            for (const run of [
                () => outcomeOf(send("mailA").promise),
                () => outcomeOf(send("mailA", { isTest: true, key: "test-1" }).promise),
                async () => (await checkEmailChannel("mailA")).code
            ]) {
                smtp.reset({ isImplicitTls: true });
                const release = keyring.hold();
                const pending = run();
                await new Promise((resolve) => setTimeout(resolve, 50));
                expect(smtp.sessions).toHaveLength(0);
                release();
                expect(await pending).toMatch(/^(sent|ok)$/);
                expect(smtp.sessions).toHaveLength(1);
            }
        });

    it("answers limit for a test whose counts take five seconds, with no connection", async () => {
        await addChannel("mailA");
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout", "Date" ] });
        const release = keyring.hold();
        const pending = outcomeOf(send("mailA", { isTest: true, key: "test-1" }).promise);
        await vi.advanceTimersByTimeAsync(5 * SECOND);
        expect(await pending).toEqual({ code: "limit", isDeferred: true, retryAfterMs: MINUTE });
        release();
        await vi.advanceTimersByTimeAsync(0);
        expect(smtp.sessions).toHaveLength(0);
    });

    it("defers an attempt that connects with less than 15 seconds left, before EHLO", async () => {
        await addChannel("mailA");
        vi.useFakeTimers({ toFake: [ "Date" ], now: Date.now() });
        const release = keyring.hold();
        const startHandoff = vi.fn();
        const pending = outcomeOf(send("mailA", { startHandoff }).promise);
        vi.setSystemTime(Date.now() + 16 * SECOND);
        release();
        expect(await pending).toEqual({ code: "limit", isDeferred: true, retryAfterMs: MINUTE });
        expect(startHandoff).not.toHaveBeenCalled();
        await vi.waitFor(() => expect(smtp.sessions[0]?.isClosed).toBe(true));
        expect(smtp.sessions[0].verbs).toEqual([]);
    });

    it("makes no mail, check or change whose counts cannot be written", async () => {
        await addChannel("mailA");
        keyring.isLimitsWriteFailing = true;
        expect(await outcomeOf(send("mailA").promise)).toEqual(
            { code: "limit", isDeferred: true, retryAfterMs: MINUTE });
        await expect(checkEmailChannel("mailA")).rejects.toMatchObject({ code: "rate-limit" });
        await expect(getEmailLimits().takeChange("mailA", null).confirm())
            .rejects.toBeInstanceOf(KeyringError);
        expect(smtp.sessions).toHaveLength(0);

        // The first write after the failure includes every count in memory.
        keyring.isLimitsWriteFailing = false;
        expect(await outcomeOf(send("mailA").promise)).toBe("sent");
        expect(await getLimitsState()).toMatchObject({ mails: [ expect.any(Array) ],
            changes: [] });
    });

    it("defers the 101st mail of a channel in a day, tests included, also after a restart",
        async () => {
            const clock = await useClock();
            await addChannel("mailA");
            for (let index = 0; index < 100; index++) {
                const session = getEmailLimits().reserve("mailA", index % 2 ? "test" : "send",
                    null);
                session.markHandedOff();
                session.end(null);
                clock.now += 3 * SECOND;
            }
            expect(await outcomeOf(send("mailA").promise)).toMatchObject(
                { code: "limit", isDeferred: true });
            expect(await outcomeOf(send("mailA", { isTest: true, key: "test-1" }).promise))
                .toMatchObject({ code: "limit" });
            await getEmailLimits().write();
            resetEmailLimits(new EmailLimits(STORE, () => clock.now));
            await startEmailChannels();
            expect(await outcomeOf(send("mailA").promise)).toMatchObject({ code: "limit" });
            expect(smtp.sessions).toHaveLength(0);
        });
});

describe("a start", () => {
    it("counts a sign-in that a restart cut short, and clears accepted credentials once",
        async () => {
            await addChannel("mailA");
            await addChannel("mailOk", { user: "ok@example.com" });
            const accepted = await accept("mailOk");
            for (const [ channelId, entry, isAccepted ] of [
                [ "mailA", getEmailEntry("mailA") as EmailEntry, false ],
                [ "mailOk", accepted, true ]
            ] as const) {
                await getEmailLimits().reserve(channelId, "send", {
                    account: getAccountKey("127.0.0.1", entry.signIn.method === "password"
                        ? entry.signIn.user : ""),
                    credentials: { channelId, installation: keyring.getStatus().installation,
                        settingsRevision: entry.settingsRevision },
                    isAccepted
                }).confirm(null);
            }

            for (let start = 0; start < 2; start++) {
                resetEmailLimits();
                await startEmailChannels();
            }
            expect(await getLimitsState()).toMatchObject({ refusals: [ expect.any(Number) ],
                begun: [], flagClears: [] });
            expect((getEmailEntry("mailOk") as EmailEntry).isAccepted).toBeUndefined();
            expect(emailChannelType.getProblem?.("mailA")).toBe("auth");
        });

    it("retires a flag-clear of another installation of the keyring without a write", async () => {
        await addChannel("mailOk", { user: "ok@example.com" });
        const entry = await accept("mailOk");
        await getEmailLimits().reserve("mailOk", "send", {
            account: getAccountKey("127.0.0.1", "ok@example.com"),
            credentials: { channelId: "mailOk", installation: "restoredElsewhere",
                settingsRevision: entry.settingsRevision },
            isAccepted: true
        }).confirm(null);

        resetEmailLimits();
        await startEmailChannels();
        expect(getEmailLimits().getFlagClears()).toEqual([]);
        expect((getEmailEntry("mailOk") as EmailEntry).isAccepted).toBe(true);
    });

    it("leaves the flag of credentials that replaced the ones a flag-clear names", async () => {
        await addChannel("mailOk", { user: "ok@example.com" });
        const old = await accept("mailOk");
        await getEmailLimits().reserve("mailOk", "send", {
            account: getAccountKey("127.0.0.1", "ok@example.com"),
            credentials: { channelId: "mailOk", installation: keyring.getStatus().installation,
                settingsRevision: old.settingsRevision },
            isAccepted: true
        }).confirm(null);
        await putEntry("mailOk", { signIn: signInOf("new-password", "ok@example.com") });
        await accept("mailOk");

        resetEmailLimits();
        await startEmailChannels();
        expect((getEmailEntry("mailOk") as EmailEntry).isAccepted).toBe(true);
        expect(getEmailLimits().getFlagClears()).toEqual([]);
    });

    it("tries a read of the counts again a minute later, and wakes the email channels",
        async () => {
            await addChannel("mailA");
            await addRecord("hook", false, "webhook");
            await addRecord("gone", true);
            const woken: string[] = [];
            const stop = onAddressChanged((channelId) => woken.push(channelId));

            vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
            keyring.isLimitsReadFailing = true;
            resetEmailLimits();
            await startEmailChannels();
            expect(getEmailLimits().isLoaded()).toBe(false);
            keyring.isLimitsReadFailing = false;
            await vi.advanceTimersByTimeAsync(MINUTE);
            stop();
            expect(getEmailLimits().isLoaded()).toBe(true);
            expect(woken).toEqual([ "mailA" ]);

            // A locked keyring waits for the start that opens it.
            keyring.lock("password-missing");
            resetEmailLimits();
            await startEmailChannels();
            await vi.advanceTimersByTimeAsync(2 * MINUTE);
            expect(getEmailLimits().isLoaded()).toBe(false);
        });

    it("keeps a flag-clear that the keyring refuses, for a later read", async () => {
        await addChannel("mailOk", { user: "ok@example.com" });
        const entry = await accept("mailOk");
        await getEmailLimits().reserve("mailOk", "send", {
            account: getAccountKey("127.0.0.1", "ok@example.com"),
            credentials: { channelId: "mailOk", installation: keyring.getStatus().installation,
                settingsRevision: entry.settingsRevision },
            isAccepted: true
        }).confirm(null);

        const set = vi.spyOn(keyring, "set");
        set.mockImplementation((owner, ...rest) => owner === SECRETS_OWNER
            ? Promise.reject(new KeyringError("failed"))
            : MemoryKeyring.prototype.set.call(keyring, owner, ...rest));
        resetEmailLimits();
        await startEmailChannels();
        expect(getEmailLimits().getFlagClears()).toHaveLength(1);
        set.mockRestore();

        clearItems();
        await startEmailChannels();
        expect(getEmailLimits().getFlagClears()).toHaveLength(1);
        await loadItems();
        await startEmailChannels();
        expect(getEmailLimits().getFlagClears()).toEqual([]);
        expect((getEmailEntry("mailOk") as EmailEntry).isAccepted).toBeUndefined();
    });
});

describe("a check", () => {
    it("signs in, sends nothing, and repairs the channel", async () => {
        await addChannel("mailA");
        const woken: string[] = [];
        const stop = onAddressChanged((channelId) => woken.push(channelId));
        expect(await checkEmailChannel("mailA")).toEqual({ code: "ok" });
        stop();
        expect(woken).toEqual([ "mailA" ]);
        expect(smtp.verbs).not.toContain("MAIL");
        await vi.waitFor(() =>
            expect((getEmailEntry("mailA") as EmailEntry).isAccepted).toBe(true));
    });

    it("answers the failure of the sign-in, or of the connection, with its status", async () => {
        smtp.reset({ isImplicitTls: true, replies: { auth: "535 5.7.8 No" } });
        await addChannel("mailA");
        expect(await checkEmailChannel("mailA")).toEqual({ code: "auth", smtpStatus: "535 5.7.8" });
        await addChannel("mailB", { user: "other@example.com", port: await getUnusedPort() });
        expect(await checkEmailChannel("mailB")).toEqual({ code: "network" });
    });

    it("refuses without an entry, while the counts are unread, and past its limits", async () => {
        await addRecord("mailBare");
        await expect(checkEmailChannel("mailBare")).rejects.toMatchObject({ code: "not-found" });
        clearItems();
        await expect(checkEmailChannel("mailBare")).rejects.toMatchObject({ code: "internal" });
        await loadItems();

        await addChannel("mailA");
        for (let index = 0; index < 3; index++) {
            await checkEmailChannel("mailA");
        }
        await expect(checkEmailChannel("mailA")).rejects.toMatchObject({ code: "rate-limit" });
    });
});

describe("a channel that signs in with OAuth 2.0", () => {
    beforeEach(() => {
        useProviderServer({ accounts: { [OAUTH_USER]: "access-1" } });
    });

    it("sends with the stored token by XOAUTH2, and asks the provider for nothing", async () => {
        await signedInChannel("mailA");
        expect(await outcomeOf(send("mailA").promise)).toBe("sent");
        expect(smtp.sessions[0].authentications)
            .toEqual([ { mechanism: "XOAUTH2", user: OAUTH_USER, secret: "access-1" } ]);
        expect(smtp.sessions[0].messages).toHaveLength(1);
        expect(safeFetch).not.toHaveBeenCalled();
        expect(emailChannelType.getProblem?.("mailA")).toBeNull();

        // A check signs in with it as well.
        expect(await checkEmailChannel("mailA")).toEqual({ code: "ok" });
    });

    it("refreshes an expiring token before the connection", async () => {
        await signedInChannel("mailA", { accessTokenExpiresAt: Date.now() + 30 * SECOND });
        useProviderServer({ accounts: { [OAUTH_USER]: "access-2" } });
        safeFetch.mockImplementation(async () => tokenAnswer());
        expect(await outcomeOf(send("mailA").promise)).toBe("sent");
        expect(safeFetch).toHaveBeenCalledTimes(1);
        expect(getStoredTokens("mailA")).toMatchObject({ accessToken: "access-2" });
        expect(smtp.sessions[0].authentications.map(({ secret }) => secret))
            .toEqual([ "access-2" ]);
    });

    it("renews an older token once after a refusal, with a place written before it goes out",
        async () => {
            await signedInChannel("mailA", {}, false);
            useProviderServer({
                isXoauth2Challenge: true, accounts: { [OAUTH_USER]: "access-2" }
            });
            safeFetch.mockImplementation(async () => tokenAnswer());
            expect(await outcomeOf(send("mailA").promise)).toBe("sent");
            expect(smtp.sessions).toHaveLength(1);
            expect(smtp.sessions[0].authentications.map(({ secret }) => secret))
                .toEqual([ "access-1", "access-2" ]);
            // The first token was refused: it counts among the ten, and its account stops,
            // until the second one is accepted.
            const state = await getLimitsState();
            expect(state.refusals).toHaveLength(1);
            expect(state.stops).toEqual([]);
        });

    it("sends no second token after a refusal of one that the attempt just obtained",
        async () => {
            await signedInChannel("mailA", { accessTokenExpiresAt: Date.now() });
            useProviderServer({ isXoauth2Challenge: true, accounts: { [OAUTH_USER]: "other" } });
            safeFetch.mockImplementation(async () => tokenAnswer());
            expect(await outcomeOf(send("mailA").promise))
                .toMatchObject({ code: "auth", retryAfterMs: about(15 * MINUTE) });
            expect(safeFetch).toHaveBeenCalledTimes(1);
            expect(smtp.sessions[0].authentications.map(({ secret }) => secret))
                .toEqual([ "access-2" ]);
            expect(smtp.verbs).not.toContain("MAIL");
        });

    it("sends no second token without a free place among the refused sign-ins", async () => {
        await signedInChannel("mailA", {}, false);
        await countRefusals(9);
        useProviderServer({ isXoauth2Challenge: true, accounts: { [OAUTH_USER]: "access-2" } });
        safeFetch.mockImplementation(async () => tokenAnswer());
        expect(await outcomeOf(send("mailA").promise)).toMatchObject({ code: "auth" });
        expect(smtp.sessions[0].authentications).toHaveLength(1);
        expect((await getLimitsState()).refusals).toHaveLength(10);
    });

    it("sends no second token whose sign-in is not written within five seconds", async () => {
        await signedInChannel("mailA", {}, false);
        let release = () => undefined as void;
        useProviderServer({
            isXoauth2Challenge: true, accounts: { [OAUTH_USER]: "access-2" },
            replies: {
                // The refusal of the first token: from here the writes of the counts wait.
                auth: (session) => {
                    if (session.authentications.length === 1) {
                        release = keyring.hold();
                    }
                    return "535 5.7.8 Username and Password not accepted";
                }
            }
        });
        safeFetch.mockImplementation(async () => tokenAnswer());
        // The connection waits for the provision callback as long as for a reply.
        setSpecOptions({
            ca: [ SPEC_PROVIDER_CA ], socketTimeoutMs: 10 * SECOND, greetingTimeoutMs: 400,
            hosts: providerHosts(smtp.port)
        });
        const started = Date.now();
        const outcome = await outcomeOf(send("mailA").promise);
        release();
        expect(outcome).toMatchObject({ code: "auth" });
        expect(Date.now() - started).toBeGreaterThanOrEqual(5 * SECOND - 100);
        expect(smtp.sessions[0].authentications).toHaveLength(1);
    }, 20_000);

    it("sends no second token with less than 15 seconds of the attempt left", async () => {
        await signedInChannel("mailA", {}, false);
        useProviderServer({ isXoauth2Challenge: true, accounts: { [OAUTH_USER]: "access-2" } });
        const now = Date.now.bind(Date);
        let offset = 0;
        vi.spyOn(Date, "now").mockImplementation(() => now() + offset);
        safeFetch.mockImplementation(async () => {
            // The renewal comes 16 seconds into the attempt.
            offset = 16 * SECOND;
            return tokenAnswer();
        });
        expect(await outcomeOf(send("mailA").promise)).toMatchObject({ code: "auth" });
        expect(smtp.sessions[0].authentications).toHaveLength(1);
        // The second sign-in was given back.
        expect((await getLimitsState()).refusals).toHaveLength(1);
    });

    it("waits without a connection where it is not signed in or its token was refused",
        async () => {
            await addOAuthChannel("mailA");
            const deferral = { code: "auth", isDeferred: true, retryAfterMs: HOUR };
            expect(await outcomeOf(send("mailA").promise)).toEqual(deferral);
            expect(emailChannelType.getProblem?.("mailA")).toBe("auth");
            expect(await checkEmailChannel("mailA")).toEqual({ code: "auth" });

            await storeTokens("mailA", { isRefused: true });
            expect(await outcomeOf(send("mailA").promise)).toEqual(deferral);
            expect(emailChannelType.getProblem?.("mailA")).toBe("auth");
            expect(smtp.sessions).toHaveLength(0);
            expect(safeFetch).not.toHaveBeenCalled();
            expect((await getLimitsState()).mails).toEqual([]);
        });

    it("marks a refresh token that the provider refuses, with no connection", async () => {
        await signedInChannel("mailA", { accessTokenExpiresAt: Date.now() });
        safeFetch.mockImplementation(async () => tokenAnswer({ error: "invalid_grant" }, 400));
        expect(await outcomeOf(send("mailA").promise))
            .toEqual({ code: "auth", isDeferred: true, retryAfterMs: HOUR });
        expect(getStoredTokens("mailA")).toMatchObject({ isRefused: true });
        expect(emailChannelType.getProblem?.("mailA")).toBe("auth");
        expect(smtp.sessions).toHaveLength(0);
        // The places of the attempt came back.
        expect((await getLimitsState()).mails).toEqual([]);
    });

    it("sends no token to a server that is not its provider's, written past the PUT", async () => {
        await signedInChannel("mailA");
        await updateItem("mailA", EMAIL_TYPE, (current) => toStoredEntry({
            ...toEntry(current) as EmailEntry,
            server: { host: "127.0.0.1", port: smtp.port, security: "tls" }
        }));
        expect(await outcomeOf(send("mailA").promise)).toEqual({ code: "refused-destination" });
        expect(await checkEmailChannel("mailA")).toEqual({ code: "refused-destination" });
        expect(emailChannelType.getProblem?.("mailA")).toBe("refused-destination");
        const entry = getEmailEntry("mailA") as EmailEntry;
        expect(await checkSignInToken("mailA", entry, { accessToken: "access-9", grantId: "g9" },
            Date.now() + MINUTE)).toEqual({
            error: expect.objectContaining({ code: "refused-destination" }), signIn: "before"
        });
        expect(smtp.sessions).toHaveLength(0);
    });

    it("checks a new token as new credentials, which write no flag on the stored ones",
        async () => {
            const entry = await addOAuthChannel("mailA");
            useProviderServer({ accounts: { [OAUTH_USER]: "access-9" } });
            const set = vi.spyOn(keyring, "set");
            expect(await checkSignInToken("mailA", entry,
                { accessToken: "access-9", grantId: "grant-9" }, Date.now() + MINUTE))
                .toEqual({ error: null, signIn: "accepted" });
            await getEmailLimits().write();
            await new Promise((resolve) => setTimeout(resolve, 20));
            expect(set.mock.calls.filter(([ owner ]) => owner === SECRETS_OWNER)).toEqual([]);

            // A check whose counts cannot be written does not take place.
            keyring.isLimitsWriteFailing = true;
            expect(await checkSignInToken("mailA", entry,
                { accessToken: "access-9", grantId: "grant-10" }, Date.now() + MINUTE))
                .toBeNull();
            expect(smtp.sessions).toHaveLength(1);
        });

    it("clears the flag of accepted OAuth credentials that a server refuses", async () => {
        await signedInChannel("mailA");
        useProviderServer({ accounts: { [OAUTH_USER]: "other" } });
        expect(await outcomeOf(send("mailA").promise)).toMatchObject({ code: "auth" });
        await vi.waitFor(() =>
            expect((getEmailEntry("mailA") as EmailEntry).isAccepted).toBeUndefined());
        expect(getEmailLimits().getFlagClears()).toEqual([]);
    });

    it("forgets the sign-in in progress of a deleted channel", async () => {
        await addOAuthChannel("mailA");
        const { startSignIn, getSignInState } = await import("./oauth_sign_in.js");
        registerLoopbackFlow(() => new Promise(() => undefined));
        await startSignIn("mailA", true);
        await addRecord("mailA", true);
        emailChannelType.forget?.("mailA");
        await vi.waitFor(() => expect(getSignInState("mailA")).toEqual({ status: "none" }));
    });
});

describe("the log and the output", () => {
    it("carries neither the password nor the user of a sign-in", async () => {
        const log = getLog();
        const lines = [ vi.spyOn(log, "info"), vi.spyOn(log, "error"),
            vi.spyOn(process.stdout, "write"), vi.spyOn(process.stderr, "write") ];
        await addChannel("mailA");
        await outcomeOf(send("mailA").promise);
        smtp.reset({ isImplicitTls: true, replies: { auth: "535 5.7.8 alerts@example.com" } });
        await outcomeOf(send("mailA", { key: "delivery-2" }).promise);
        for (const line of lines) {
            for (const call of line.mock.calls) {
                expect(String(call[0])).not.toMatch(/app-password|alerts@example\.com/);
            }
        }
    });
});

interface ChannelOptions {
    user?: string;
    password?: string;
    port?: number;
    security?: "tls" | "starttls" | "none";
    isRelay?: boolean;
}

async function addRecord(channelId: string, isDeleted = false, type = EMAIL_TYPE) {
    cls.init(() => writeDefinition(channelId, {
        v: 1, type, title: "Mail", config: {}, ...(isDeleted ? { isDeleted: true } : {})
    }));
}

/** A channel with an entry for the scripted server, signed in with a password by default. */
async function addChannel(channelId: string, options: ChannelOptions = {}): Promise<EmailEntry> {
    await addRecord(channelId);
    return putEntry(channelId, {
        server: { host: "127.0.0.1", port: options.port ?? smtp.port,
            security: options.security ?? "tls" },
        // A relay needs no allowance: the host's switch that names it is one.
        network: options.isRelay ? { allowPrivate: false, allowLoopback: false } : LOOPBACK,
        signIn: options.isRelay
            ? { method: "none" }
            : signInOf(options.password ?? PASSWORD, options.user ?? USER),
        message: { fromAddress: "trilium@example.com", fromName: "Trilium",
            to: "me@example.org" }
    });
}

function signInOf(password: string, user = USER) {
    return { method: "password", user, password };
}

/** The scripted server as the mail server of Google, for the providers' names. */
function useProviderServer(script: SmtpScript) {
    smtp.reset({ isImplicitTls: true, certificate: PROVIDER_CERTIFICATE, ...script });
    setSpecOptions({
        ca: [ SPEC_PROVIDER_CA ], socketTimeoutMs: 400, greetingTimeoutMs: 400,
        hosts: providerHosts(smtp.port)
    });
}

/** An OAuth channel of Google, signed in with the token `access-1`. */
async function signedInChannel(
    channelId: string,
    tokens: Parameters<typeof storeTokens>[1] = {},
    isAccepted = true
) {
    await addOAuthChannel(channelId);
    return storeTokens(channelId, tokens, isAccepted);
}

/** Writes the settings of a channel as a `PUT` does, without its count. */
async function putEntry(channelId: string, body: Record<string, unknown>): Promise<EmailEntry> {
    const { version } = await getEmailView(channelId, () => false);
    const { expected, change } = parseEmailPut({ ...body, expected: version });
    const entry = await changeEmailEntry(channelId, expected,
        (current, revision) => applyEmailPut(current, change, { revision, relays: getRelays() }),
        { isReplaced: change.server !== undefined });
    if (!entry) {
        throw new Error("No entry was written.");
    }
    return entry;
}

/** A change of the settings as the route makes it: counted, then written. */
async function change(channelId: string, body: Record<string, unknown>) {
    await getEmailLimits().takeChange(channelId, getAccountKey("127.0.0.1", USER)).confirm();
    return putEntry(channelId, body);
}

/** Marks the credentials of a channel as accepted, as a sign-in that succeeded does. */
async function accept(channelId: string): Promise<EmailEntry> {
    await updateItem(channelId, EMAIL_TYPE, (current) =>
        toStoredEntry({ ...toEntry(current) as EmailEntry, isAccepted: true }));
    return getEmailEntry(channelId) as EmailEntry;
}

/** Refused sign-ins of other accounts, counted among the ten. */
async function countRefusals(count: number) {
    for (let index = 0; index < count; index++) {
        getEmailLimits().reserve(`other${index}`, "send", {
            account: `account${index}`,
            credentials: { channelId: `other${index}`, installation: "x", settingsRevision: 1 },
            isAccepted: true
        }).end("refused");
    }
    await getEmailLimits().write();
    // Flag-clears of channels that do not exist would only stay in the item.
    for (const flagClear of getEmailLimits().getFlagClears()) {
        getEmailLimits().retireFlagClear(flagClear);
    }
}

/** Limits over the keyring with a clock of the spec. */
async function useClock() {
    const clock = { now: Date.now() };
    resetEmailLimits(new EmailLimits(STORE, () => clock.now));
    await getEmailLimits().load();
    return clock;
}

/** A tolerance for a time that the code computes against a clock that moves on. */
function about(ms: number) {
    return expect.closeTo(ms, -3);
}

function getMessageId(message: string | undefined) {
    return /Message-ID: (<[^>]+>)/.exec(message ?? "")?.[1];
}

function send(channelId: string, fields: Partial<ChannelDelivery> = {}) {
    const controller = new AbortController();
    const delivery: ChannelDelivery = {
        key: "delivery-1",
        attempt: 1,
        signal: controller.signal,
        generation: 0,
        startHandoff: () => undefined,
        ...fields
    };
    const promise = emailChannelType.send({
        channelId, template: undefined, payload: { ...PAYLOAD, key: delivery.key }, delivery
    });
    return { promise, controller };
}

async function outcomeOf(promise: Promise<unknown>) {
    try {
        await promise;
        return "sent";
    } catch (e) {
        if (e instanceof ChannelSendError) {
            return { code: e.code, ...e.details };
        }
        throw e;
    }
}

async function getLimitsState() {
    await getEmailLimits().write();
    return JSON.parse(await keyring.get(LIMITS_OWNER, LIMITS_NAME) ?? "{}") as
        Record<string, unknown[]>;
}

async function getUnusedPort() {
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as net.AddressInfo;
    await new Promise((resolve) => server.close(resolve));
    return port;
}
