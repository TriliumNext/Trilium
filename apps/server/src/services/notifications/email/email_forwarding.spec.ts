import { becca, cls, getLog, getSql, options as optionService } from "@triliumnext/core";
import {
    createUnavailableKeyring,
    initKeyring,
    KeyringError,
    type WriteGuard
} from "@triliumnext/core/src/services/keyring/keyring.js";
import {
    getBuiltInRevision
} from "@triliumnext/core/src/services/notifications/channels/catalog.js";
import {
    DeliveryRecord,
    MemoryRecordPort
} from "@triliumnext/core/src/services/notifications/channels/delivery_record.js";
import NotificationForwarder, {
    type ChannelNotice,
    getEntityChangeMark
} from "@triliumnext/core/src/services/notifications/channels/forwarder.js";
import { getDeliveryKey } from "@triliumnext/core/src/services/notifications/channels/payload.js";
import {
    getActivation,
    getDefinition,
    writeActivation,
    writeDefinition
} from "@triliumnext/core/src/services/notifications/channels/records.js";
import {
    clearChannelTypes,
    getChannelType,
    notifyAddressChanged
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { getNotificationService } from "@triliumnext/core/src/services/notifications/index.js";
import { MemoryKeyring } from "@triliumnext/core/src/test/memory_keyring.js";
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
import { ScriptedSmtpServer } from "../../../../spec/support/smtp_server.js";
import config from "../../config.js";
import { clearItems } from "../channel_secrets.js";
import { LIMITS_OWNER, resetEmailLimits } from "./email_limits.js";
import {
    applyEmailPut,
    changeEmailEntry,
    getEmailView,
    getRelays,
    parseEmailPut
} from "./email_settings.js";
import { registerEmailChannelType } from "./index.js";
import { resetOAuthTokens } from "./oauth_tokens.js";
import { setSpecOptions } from "./smtp_client.js";

// The token endpoints of the providers.
const safeFetch = vi.hoisted(() =>
    vi.fn<(url: string, init?: RequestInit, policy?: unknown) => Promise<Response>>());
vi.mock("../../safe_fetch.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../safe_fetch.js")>(),
    safeFetch
}));

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const TABLES = [
    "notifications", "notification_marks", "notification_private_texts",
    "notification_channel_records", "notification_deliveries"
];
const BUILT_IN = { kind: "built-in", name: "trilium:spec" } as const;
const USER = "alerts@example.com";

/** A keyring whose writes of the counts a spec can hold back, and whose read of them fail. */
class GatedKeyring extends MemoryKeyring {

    gate: Promise<void> | null = null;
    isLimitsReadFailing = false;

    override async set(owner: string, name: string, value: string, guard?: WriteGuard) {
        if (owner === LIMITS_OWNER) {
            await this.gate;
        }
        return super.set(owner, name, value, guard);
    }

    override get(owner: string, name: string) {
        if (owner === LIMITS_OWNER && this.isLimitsReadFailing) {
            return Promise.reject(new KeyringError("failed"));
        }
        return super.get(owner, name);
    }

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

const notifications = { ...config.Notifications };

let smtp: ScriptedSmtpServer;
let keyring: GatedKeyring;
let port: MemoryRecordPort;
let forwarder: NotificationForwarder;
let notices: { raised: ChannelNotice[]; shown: Set<string> };

beforeAll(async () => {
    smtp = await ScriptedSmtpServer.start();
});

beforeEach(async () => {
    // Real I/O for the mail server: only the timers of the forwarder and the type are fake.
    vi.useFakeTimers({
        toFake: [ "setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date" ]
    });
    cls.init(() => getSql().transactional(() => {
        for (const table of TABLES) {
            getSql().execute(`DELETE FROM ${table}`);
            getSql().execute("DELETE FROM entity_changes WHERE entityName = ?", [ table ]);
        }
        optionService.setOption("syncServerHost", "");
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    becca.notificationChannelRecords = {};
    keyring = new GatedKeyring();
    await keyring.setDocument("documentA");
    initKeyring(keyring);
    resetEmailLimits();
    smtp.reset({ isImplicitTls: true });
    // The greeting timer is fake here, so it must outlast what `vi.waitFor()` advances.
    setSpecOptions({ ca: [ SPEC_MAIL_CA ], socketTimeoutMs: 10_000, greetingTimeoutMs: MINUTE });
    port = new MemoryRecordPort();
    notices = { raised: [], shown: new Set() };
    forwarder = makeForwarder();
});

afterEach(() => {
    forwarder.stop();
    getNotificationService().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.assign(config.Notifications, notifications);
    safeFetch.mockReset();
    resetOAuthTokens();
    setSpecOptions({});
    clearItems();
    clearChannelTypes();
    resetEmailLimits();
    initKeyring(createUnavailableKeyring());
});

afterAll(() => smtp.close());

describe("email channels through the forwarder", () => {
    it("mails a notification over implicit TLS and over STARTTLS, as the plan gives it",
        async () => {
            await addChannel("mailTls");
            await start();
            expect(getChannelType("email")?.title).toBe("Email");
            await enable("mailTls");
            const notification = raise({ id: "disk", title: "Disk almost full" });
            await vi.advanceTimersByTimeAsync(SECOND);
            await vi.waitFor(() => expect(ledgerRow(notification, "mailTls"))
                .toMatchObject({ status: "sent", attempts: 1 }));
            const message = smtp.sessions[0].messages[0];
            expect(message).toContain("Subject: Trilium Notes - Disk almost full\r\n");
            expect(message).toContain("\r\nTitle: Disk almost full\r\nDate: ");
            expect(message).not.toContain("Description:");

            smtp.reset({});
            await addChannel("mailStarttls", { security: "starttls" });
            await enable("mailStarttls");
            const second = raise({ id: "cpu", title: "CPU hot", description: "95 degrees" });
            await vi.advanceTimersByTimeAsync(SECOND);
            await vi.waitFor(() => expect(ledgerRow(second, "mailStarttls"))
                .toMatchObject({ status: "sent" }));
            expect(smtp.sessions.find((session) => session.messages.length > 0))
                .toMatchObject({ isTls: true });
        });

    it("does not mail a notification that is read while its connection is being made",
        async () => {
            await addChannel("mailA");
            await start();
            // A mark skips a delivery only within a grace time.
            await enable("mailA", 60);
            const release = keyring.hold();
            const notification = raise({ id: "read-in-time" });
            await vi.advanceTimersByTimeAsync(61 * SECOND);
            markRead(notification);
            release();
            await vi.waitFor(() => expect(ledgerRow(notification, "mailA"))
                .toMatchObject({ status: "skipped", reason: "marked", attempts: 0 }));
            expect(smtp.verbs).toEqual([]);
        });

    it("answers a test send with sent, and with disabled and no EHLO when the channel is "
        + "disabled while it connects", async () => {
        await addChannel("mailA");
        await start();
        await enable("mailA");
        expect(await forwarder.sendTest("mailA")).toEqual({ code: "sent" });
        expect(smtp.sessions[0].messages[0]).toContain("Subject: Trilium Notes - Notification\r\n");
        expect(smtp.sessions[0].messages[0]).not.toContain("Description:");

        smtp.reset({ isImplicitTls: true });
        const release = keyring.hold();
        const pending = forwarder.sendTest("mailA");
        await vi.advanceTimersByTimeAsync(0);
        await disable("mailA");
        release();
        expect(await pending).toEqual({ code: "disabled" });
        expect(smtp.verbs).toEqual([]);
    });

    it("raises failing for a refused sign-in at once, and replaced for a new destination",
        async () => {
            smtp.reset({ isImplicitTls: true, accounts: { [USER]: "the-right-one" } });
            await addChannel("mailA");
            await start();
            await enable("mailA");
            const notification = raise({ id: "refused" });
            await vi.advanceTimersByTimeAsync(SECOND);
            await vi.waitFor(() =>
                expect(notices.shown.has("trilium:channel:mailA:failing")).toBe(true));
            expect(ledgerRow(notification, "mailA")).toMatchObject(
                { status: "waiting", attempts: 1 });

            await putEntry("mailA", {
                server: { host: "127.0.0.1", port: smtp.port, security: "tls" },
                network: { allowPrivate: false, allowLoopback: true },
                signIn: { method: "password", user: USER, password: "the-right-one" },
                message: { fromAddress: "trilium@example.com", to: "other@example.org" }
            });
            expect(notices.shown.has("trilium:channel:mailA:replaced")).toBe(true);
            // The new recipient ends what was queued for the old one.
            await vi.advanceTimersByTimeAsync(MINUTE);
            await vi.waitFor(() => expect(ledgerRow(notification, "mailA"))
                .toMatchObject({ status: "skipped", reason: "address" }));
        });

    it("ends the waiting deliveries as address right after a reset of the keyring", async () => {
        await addChannel("mailA");
        await start();
        await enable("mailA", 600);
        const notification = raise({ id: "before-reset" });
        await keyring.reset(keyring.getStatus().installation);
        await vi.advanceTimersByTimeAsync(SECOND);
        await vi.waitFor(() => expect(getDefinition("mailA")?.configurationId).toBeUndefined());
        await vi.advanceTimersByTimeAsync(11 * MINUTE);
        expect(ledgerRow(notification, "mailA"))
            .toMatchObject({ status: "skipped", reason: "address" });
        expect(notices.shown.has("trilium:channel:mailA:address")).toBe(true);
        expect(smtp.sessions).toHaveLength(0);
    });

    it("waits while the counts cannot be read, and mails once a later read succeeds",
        async () => {
            await addChannel("mailA");
            await start();
            await enable("mailA");
            const configurationId = getDefinition("mailA")?.configurationId;

            keyring.isLimitsReadFailing = true;
            await restart();
            expect(getChannelType("email")?.getAddressState("mailA")).toBe("unknown");
            const notification = raise({ id: "while-unread" });
            await vi.advanceTimersByTimeAsync(30 * SECOND);
            expect(ledgerRow(notification, "mailA")).toMatchObject({ status: "waiting" });
            expect(getDefinition("mailA")?.configurationId).toBe(configurationId);

            keyring.isLimitsReadFailing = false;
            await vi.advanceTimersByTimeAsync(MINUTE);
            await vi.waitFor(() => expect(ledgerRow(notification, "mailA"))
                .toMatchObject({ status: "sent" }));
        });

    it("raises failing for an enabled OAuth channel until it signs in, then mails what waited",
        async () => {
            useProviderServer();
            await addOAuthChannel("mailO");
            await start();
            await enable("mailO");
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(notices.shown.has("trilium:channel:mailO:failing")).toBe(true);
            const notification = raise({ id: "before-sign-in" });
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(ledgerRow(notification, "mailO")).toMatchObject(
                { status: "waiting", attempts: 0 });
            expect(smtp.sessions).toHaveLength(0);

            // A completed sign-in writes the tokens and tells the channels.
            await storeTokens("mailO");
            notifyAddressChanged("mailO");
            await vi.waitFor(() => expect(ledgerRow(notification, "mailO"))
                .toMatchObject({ status: "sent" }));
            expect(notices.shown.has("trilium:channel:mailO:failing")).toBe(false);
            expect(smtp.sessions[0].authentications.map(({ mechanism }) => mechanism))
                .toEqual([ "XOAUTH2" ]);
        });

    it("raises failing at once for a refresh token that the provider refuses, unconnected",
        async () => {
            useProviderServer();
            await addOAuthChannel("mailO");
            await storeTokens("mailO", { accessTokenExpiresAt: Date.now() });
            safeFetch.mockImplementation(async () =>
                tokenAnswer({ error: "invalid_grant" }, 400));
            await start();
            await enable("mailO");
            const notification = raise({ id: "refused-grant" });
            await vi.advanceTimersByTimeAsync(SECOND);
            await vi.waitFor(() =>
                expect(notices.shown.has("trilium:channel:mailO:failing")).toBe(true));
            expect(getStoredTokens("mailO")).toMatchObject({ isRefused: true });
            expect(ledgerRow(notification, "mailO")).toMatchObject(
                { status: "waiting", attempts: 0 });
            expect(smtp.sessions).toHaveLength(0);
            expect(safeFetch).toHaveBeenCalledTimes(1);
        });

    it("logs how many relays the switch left out, and the code of a failed read", async () => {
        const info = vi.spyOn(getLog(), "info");
        const error = vi.spyOn(getLog(), "error");
        config.Notifications.mailRelaysWithoutSignIn = { relays: [], leftOut: 2 };
        vi.spyOn(keyring, "getNames").mockRejectedValueOnce(new KeyringError("locked"));
        await start();
        expect(info).toHaveBeenCalledWith(
            "The switch mailRelaysWithoutSignIn names relays that were left out: 2.");
        expect(error).toHaveBeenCalledWith("The addresses of the email channels are unknown: "
            + "their settings cannot be read from the keyring: keyring-locked.");

        await restartWith(() => vi.spyOn(keyring, "getNames")
            .mockRejectedValueOnce(new Error("disk")));
        expect(error).toHaveBeenLastCalledWith("The addresses of the email channels are "
            + "unknown: their settings cannot be read from the keyring: internal.");
    });
});

function makeForwarder() {
    return new NotificationForwarder({
        record: new DeliveryRecord(port, getEntityChangeMark),
        transport: { send: () => undefined, getClientCount: () => 1 },
        notices: {
            raise: (notice) => {
                notices.raised.push(notice);
                notices.shown.add(notice.id);
            },
            dismiss: (id) => notices.shown.delete(id),
            isShown: (id) => notices.shown.has(id),
            getNewestTime: () => null
        },
        getLastSyncedBatchTime: () => 0
    });
}

/** Starts the forwarder as the server does: the email type loads with its entries and counts. */
async function start() {
    registerEmailChannelType();
    await forwarder.start();
}

/** A new start of the process: the entries and the counts are read again as the type loads. */
async function restart() {
    await restartWith(() => undefined);
}

async function restartWith(prepare: () => unknown) {
    forwarder.stop();
    clearItems();
    clearChannelTypes();
    resetEmailLimits();
    prepare();
    forwarder = makeForwarder();
    await start();
}

async function addChannel(channelId: string, options: { security?: "tls" | "starttls" } = {}) {
    cls.init(() => writeDefinition(channelId, { v: 1, type: "email", title: "Mail", config: {} }));
    await putEntry(channelId, {
        server: { host: "127.0.0.1", port: smtp.port, security: options.security ?? "tls" },
        network: { allowPrivate: false, allowLoopback: true },
        signIn: { method: "password", user: USER, password: "app-password-1" },
        message: { fromAddress: "trilium@example.com", fromName: "Trilium", to: "me@example.org" }
    });
}

/** The scripted server as the mail server of Google, which takes the token `access-1`. */
function useProviderServer() {
    smtp.reset({
        isImplicitTls: true, certificate: PROVIDER_CERTIFICATE,
        accounts: { [OAUTH_USER]: "access-1" }
    });
    setSpecOptions({
        ca: [ SPEC_PROVIDER_CA ], socketTimeoutMs: 10_000, greetingTimeoutMs: MINUTE,
        hosts: providerHosts(smtp.port)
    });
}

async function putEntry(channelId: string, body: Record<string, unknown>) {
    const { version } = await getEmailView(channelId, () => false);
    const { expected, change } = parseEmailPut({ ...body, expected: version });
    await changeEmailEntry(channelId, expected,
        (current, revision) => applyEmailPut(current, change, { revision, relays: getRelays() }),
        { isReplaced: change.server !== undefined });
}

function enable(channelId: string, graceTime = 0) {
    return forwarder.switchOn(channelId, (activationId, sequence) => {
        const definition = getDefinition(channelId);
        if (!definition) {
            throw new Error("No definition.");
        }
        writeActivation(channelId, {
            v: 1, activationId, sequence, revision: getBuiltInRevision(definition),
            settings: { graceTime, protectedNotes: "none" }
        });
    });
}

function disable(channelId: string) {
    return forwarder.switchOff(channelId, (sequence) => {
        const activation = getActivation(channelId);
        writeActivation(channelId, {
            v: 1, activationId: null, sequence, revision: null,
            settings: activation?.settings ?? { graceTime: 0, protectedNotes: "none" }
        });
    });
}

function raise(input: Record<string, unknown>) {
    const { notification } = cls.init(() => getNotificationService().create(
        { title: "Pager", attentionLevel: "high", ...input }, BUILT_IN));
    if (!notification) {
        throw new Error("Nothing was stored.");
    }
    return notification;
}

function markRead(notification: { id: string; raisedAt: string }) {
    cls.init(() => getNotificationService().setState(
        [ { id: notification.id, raisedAt: notification.raisedAt } ], "read"));
}

function ledgerRow(notification: { id: string; raisedAt: string }, channelId: string) {
    return getSql().getRow<{ status: string; reason: string | null; attempts: number }>(
        "SELECT status, reason, attempts FROM notification_deliveries WHERE deliveryKey = ?",
        [ getDeliveryKey(notification.id, notification.raisedAt, channelId) ]);
}
