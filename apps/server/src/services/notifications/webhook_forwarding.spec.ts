import { becca, cls, getSql, options as optionService } from "@triliumnext/core";
import {
    createUnavailableKeyring,
    initKeyring,
    KeyringError
} from "@triliumnext/core/src/services/keyring/keyring.js";
import {
    hashTemplate
} from "@triliumnext/core/src/services/notifications/channels/body_template.js";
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
    getDefinition,
    writeActivation,
    writeDefinition
} from "@triliumnext/core/src/services/notifications/channels/records.js";
import {
    clearChannelTypes,
    getChannelType
} from "@triliumnext/core/src/services/notifications/channels/registry.js";
import { getNotificationService } from "@triliumnext/core/src/services/notifications/index.js";
import { MemoryKeyring } from "@triliumnext/core/src/test/memory_keyring.js";
import http from "http";
import type { AddressInfo } from "net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { clearItems, formatVersion, SECRETS_OWNER } from "./channel_secrets.js";
import {
    applySecretPut,
    changeSecretEntry,
    registerWebhookChannelType,
    type SecretEntryFields
} from "./notification_secrets.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const TABLES = [
    "notifications", "notification_marks", "notification_private_texts",
    "notification_channel_records", "notification_deliveries"
];
const BUILT_IN = { kind: "built-in", name: "trilium:spec" } as const;
const LOOPBACK = { allowPrivate: false, allowLoopback: true };

let server: http.Server;
let origin = "";
let received: string[] = [];
let status = 200;
let keyring: MemoryKeyring;
let port: MemoryRecordPort;
let forwarder: NotificationForwarder;
let notices: { raised: ChannelNotice[]; shown: Set<string> };

beforeAll(async () => {
    server = http.createServer((request, response) => {
        received.push(request.url ?? "");
        request.resume();
        request.on("end", () => response.writeHead(status).end());
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(async () => {
    // Real I/O for the receiver: only the timers of the forwarder are fake.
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
    keyring = new MemoryKeyring();
    await keyring.setDocument("documentA");
    initKeyring(keyring);
    received = [];
    status = 200;
    port = new MemoryRecordPort();
    notices = { raised: [], shown: new Set() };
    forwarder = makeForwarder();
});

afterEach(() => {
    forwarder.stop();
    getNotificationService().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearItems();
    clearChannelTypes();
    initKeyring(createUnavailableKeyring());
});

afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
});

describe("webhooks through the forwarder", () => {
    it("answers the HTTP status of a test send to a receiver that fails", async () => {
        await start();
        await addWebhook("hookTest");
        await enableWebhook("hookTest");

        status = 500;
        expect(await forwarder.sendTest("hookTest")).toEqual({ code: "http", httpStatus: 500 });
        status = 204;
        expect(await forwarder.sendTest("hookTest")).toEqual({ code: "sent" });
        expect(received).toEqual([ "/hook", "/hook" ]);
    });

    it("says that an enabled webhook has no address here, until one is entered", async () => {
        await start();
        cls.init(() => writeDefinition("hookBare", {
            v: 1, type: "webhook", title: "Pager", config: {}
        }));
        await enableWebhook("hookBare");
        const noticeId = "trilium:channel:hookBare:address";
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(notices.shown.has(noticeId)).toBe(true);

        await changeSecretEntry("hookBare", versionOf(0), () => fieldsOf());
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(notices.shown.has(noticeId)).toBe(false);
        expect(getDefinition("hookBare")?.configurationId).toBe("configuration1");
    });

    it("says that the destination of an enabled webhook was replaced by a new URL", async () => {
        await start();
        await addWebhook("hookReplaced");
        await enableWebhook("hookReplaced");

        await changeSecretEntry("hookReplaced", versionOf(1), (current) => applySecretPut(current, {
            url: `${origin}/new`, headers: new Map(), values: new Map(), network: LOOPBACK
        }), { isReplaced: true });
        expect(notices.shown.has("trilium:channel:hookReplaced:replaced")).toBe(true);
    });

    it("sends what was raised while the keyring was locked, after the start that opens it",
        async () => {
            await addWebhook("hookLocked");
            await start();
            await enableWebhook("hookLocked");

            keyring.lock("password-missing");
            await restart();
            expect(getChannelType("webhook")?.getAddressState("hookLocked")).toBe("unknown");
            const notification = raise({ id: "while-locked" });
            await vi.advanceTimersByTimeAsync(10 * MINUTE);
            expect(received).toEqual([]);
            expect(ledgerRow(notification, "hookLocked")).toMatchObject({ status: "waiting" });
            expect(getDefinition("hookLocked")?.configurationId).toBe("configuration1");

            keyring.unlock();
            await restart();
            await vi.advanceTimersByTimeAsync(SECOND);
            await vi.waitFor(() => expect(ledgerRow(notification, "hookLocked"))
                .toMatchObject({ status: "sent" }));
            expect(received).toEqual([ "/hook" ]);
        });

    it("ends the waiting deliveries as address right after a reset, though a first read fails",
        async () => {
            await addWebhook("hookReset");
            await start();
            await enableWebhook("hookReset", 600);
            const notification = raise({ id: "before-reset" });
            vi.spyOn(keyring, "getNames").mockRejectedValueOnce(new KeyringError("failed"));

            await keyring.reset(keyring.getStatus().installation);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(getChannelType("webhook")?.getAddressState("hookReset")).toBe("unknown");
            expect(getDefinition("hookReset")?.configurationId).toBe("configuration1");

            // The read a minute later finds nothing: the address is gone, with no request.
            await vi.advanceTimersByTimeAsync(MINUTE);
            expect(getChannelType("webhook")?.getAddressState("hookReset")).toBeNull();
            expect(getDefinition("hookReset")?.configurationId).toBeUndefined();
            await vi.advanceTimersByTimeAsync(10 * MINUTE);
            expect(ledgerRow(notification, "hookReset"))
                .toMatchObject({ status: "skipped", reason: "address" });
            expect(notices.shown.has("trilium:channel:hookReset:address")).toBe(true);
            expect(received).toEqual([]);
        });

    it("removes the item of a deleted webhook, also at a start after a locked one", async () => {
        await addWebhook("hookDeleted");
        await addWebhook("hookLater");
        await start();
        deleteWebhook("hookDeleted");
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        await vi.waitFor(async () =>
            expect(await keyring.has(SECRETS_OWNER, "hookDeleted")).toBe(false));

        // Deleted while the forwarder is down, then a start with the keyring locked.
        forwarder.stop();
        deleteWebhook("hookLater");
        keyring.lock("password-missing");
        await restart();
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        keyring.unlock();
        expect(await keyring.has(SECRETS_OWNER, "hookLater")).toBe(true);

        await restart();
        await vi.waitFor(async () =>
            expect(await keyring.has(SECRETS_OWNER, "hookLater")).toBe(false));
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

/** Starts the forwarder as the server does: the webhook type loads with its entries. */
async function start() {
    registerWebhookChannelType();
    await forwarder.start();
}

/** A new start of the process: the entries are read again as the type loads. */
async function restart() {
    forwarder.stop();
    clearItems();
    clearChannelTypes();
    forwarder = makeForwarder();
    await start();
}

async function addWebhook(channelId: string) {
    cls.init(() => writeDefinition(channelId, {
        v: 1, type: "webhook", title: "Pager", config: {}
    }));
    await changeSecretEntry(channelId, versionOf(0), () => fieldsOf());
}

function deleteWebhook(channelId: string) {
    cls.init(() => writeDefinition(channelId, {
        v: 1, type: "webhook", title: "Pager", config: {}, isDeleted: true
    }));
}

function enableWebhook(channelId: string, graceTime = 0) {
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

function raise(input: Record<string, unknown>) {
    const { notification } = cls.init(() => getNotificationService().create(
        { title: "Pager", attentionLevel: "high", ...input }, BUILT_IN));
    if (!notification) {
        throw new Error("Nothing was stored.");
    }
    return notification;
}

function ledgerRow(notification: { id: string; raisedAt: string }, channelId: string) {
    return getSql().getRow<{ status: string; reason: string | null }>(
        "SELECT status, reason FROM notification_deliveries WHERE deliveryKey = ?",
        [ getDeliveryKey(notification.id, notification.raisedAt, channelId) ]);
}

function fieldsOf(): SecretEntryFields {
    return {
        url: `${origin}/hook`,
        headers: new Map(),
        network: LOOPBACK,
        values: new Map(),
        configurationId: "configuration1",
        changedAt: "2026-11-27 10:00:00.000Z",
        templateHash: hashTemplate(undefined)
    };
}

/** The version of an item at a revision, in the current installation of the keyring. */
function versionOf(revision: number) {
    return formatVersion(keyring.getStatus().installation, revision);
}
