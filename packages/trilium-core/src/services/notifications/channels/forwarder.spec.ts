import type {
    EntityChangeRecord,
    NotificationChannelConfig,
    NotificationChannelPayload,
    NotificationChannelSettings,
    WebSocketMessage
} from "@triliumnext/commons";
import { t } from "i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../../becca/becca.js";
import { clearTables } from "../../../test/notification_fixtures.js";
import config from "../../config.js";
import * as cls from "../../context.js";
import { getLog } from "../../log.js";
import noteService from "../../notes.js";
import optionService from "../../options.js";
import { getPlatform } from "../../platform.js";
import { getSql } from "../../sql/index.js";
import syncUpdateService from "../../sync_update.js";
import { randomString } from "../../utils/index.js";
import { getNotificationService } from "../index.js";
import {
    formatUtcDateTime,
    getActivationRecordId,
    getNotificationId,
    getRevocationRecordId,
    getStatusRecordId,
    NotificationError,
    type ActivationRecord,
    type ChannelDefinition
} from "../model.js";
import type { NotificationProducer } from "../service.js";
import * as store from "../store.js";
import { hashTemplate } from "./body_template.js";
import { getBuiltInRevision, getChannel, getCurrentRevision } from "./catalog.js";
import {
    createEmptyState,
    DeliveryRecord,
    getEntry,
    MemoryRecordPort,
    parseState,
    serializeState
} from "./delivery_record.js";
import NotificationForwarder, {
    type ChannelNotice,
    getChannelsOff,
    getEntityChangeMark
} from "./forwarder.js";
import { buildPayload, getDeliveryKey } from "./payload.js";
import {
    getActivation, getDefinition, getStatus, writeActivation, writeDefinition
} from "./records.js";
import {
    clearChannelTypes,
    getChannelGeneration,
    notifyAddressChanged,
    registerChannelType
} from "./registry.js";
import {
    type ChannelAddressState,
    ChannelHandoffRefusal,
    type ChannelSendRequest,
    ChannelSendError,
    type NotificationChannelType
} from "./types.js";

const NOW = Date.UTC(2026, 10, 27, 12, 0, 0, 0);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const AT = formatUtcDateTime(NOW);
const CHANNEL = "specHookChannel";
const BUILT_IN: NotificationProducer = { kind: "built-in", name: "trilium:spec" };
const SCRIPT: NotificationProducer = { kind: "script", noteId: "specFlooder" };
const REMINDERS: NotificationProducer = { kind: "built-in", name: "trilium:reminders" };
const TABLES = [
    "notifications", "notification_marks", "notification_private_texts",
    "notification_channel_records", "notification_deliveries"
];

/** A port whose writes and reads can be made to fail, and whose writes can be held. */
class SpecPort extends MemoryRecordPort {

    isWriteFailing = false;
    isReadFailing = false;
    isWriteHeld = false;
    /** The functions that let a held write go on. */
    readonly heldWrites: (() => void)[] = [];

    override async read() {
        if (this.isReadFailing) {
            throw new Error("unreadable");
        }
        return super.read();
    }

    override async write(text: string) {
        if (this.isWriteFailing) {
            throw new Error("disk full");
        }
        if (this.isWriteHeld) {
            await new Promise<void>((resolve) => this.heldWrites.push(resolve));
        }
        return super.write(text);
    }

}

let port: SpecPort;
let forwarder: NotificationForwarder;
let messages: WebSocketMessage[];
let notices: { raised: ChannelNotice[]; shown: Set<string>; newest: Map<string, number> };
let clients: number;
let sends: ChannelSendRequest[];
let sendImpl: (request: ChannelSendRequest) => Promise<void>;
let handoffImpl: (request: ChannelSendRequest) => Promise<void>;
/** The channels whose handoff passed, in order. */
let handed: string[];
let address: ChannelAddressState | null | "unknown";
/** When the instance applied its last batch of sync. */
let lastBatchTime: () => number;
/** The IDs of the notifications that the gate of their producer holds. */
let heldIds: Set<string>;

const SPEC_TYPE: NotificationChannelType = {
    type: "spechook",
    title: "Spec hook",
    icon: "bx bx-test-tube",
    isAvailable: () => true,
    checkConfig: (value) => value as NotificationChannelConfig,
    getAddressState: () => address,
    send: (request) => {
        sends.push(request);
        return sendImpl(request);
    }
};

/** A type whose attempts count from their handoff, as the email type's do. */
const HANDOFF_TYPE: NotificationChannelType = {
    type: "spechandoff",
    title: "Spec handoff",
    icon: "bx bx-test-tube",
    reportsHandoff: true,
    isAvailable: () => true,
    checkConfig: (value) => value as NotificationChannelConfig,
    getAddressState: () => address,
    send: async (request) => {
        sends.push(request);
        return handoffImpl(request);
    }
};

/** Takes the handoff, then sends. */
async function handOff(request: ChannelSendRequest) {
    request.delivery.startHandoff();
    handed.push(request.channelId);
}

beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    cls.init(() => getSql().transactional(() => {
        clearTables(TABLES);
        optionService.setOption("syncServerHost", "");
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    becca.notificationChannelRecords = {};
    clearChannelTypes();
    registerChannelType(SPEC_TYPE);
    registerChannelType(HANDOFF_TYPE);
    port = new SpecPort();
    messages = [];
    notices = { raised: [], shown: new Set(), newest: new Map() };
    clients = 1;
    sends = [];
    handed = [];
    sendImpl = async () => undefined;
    handoffImpl = handOff;
    address = { configurationId: "conf1", templateHash: hashTemplate(undefined), changedAt: AT };
    lastBatchTime = () => 0;
    heldIds = new Set();
    forwarder = makeForwarder();
});

afterEach(() => {
    forwarder.stop();
    getNotificationService().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    SPEC_TYPE.forget = undefined;
    SPEC_TYPE.getProblem = undefined;
});

/** A forwarder whose gate holds the notifications of `heldIds`, or one without a gate. */
function makeForwarder(isGated = true) {
    const isHeld = (notification: { id: string }) => heldIds.has(notification.id);
    return new NotificationForwarder({
        record: new DeliveryRecord(port, getEntityChangeMark),
        transport: {
            send: (message) => messages.push(message),
            getClientCount: () => clients
        },
        notices: {
            raise: (notice) => {
                notices.raised.push(notice);
                notices.shown.add(notice.id);
            },
            dismiss: (id) => notices.shown.delete(id),
            isShown: (id) => notices.shown.has(id),
            getNewestTime: (id) => notices.newest.get(id) ?? null
        },
        getLastSyncedBatchTime: () => lastBatchTime(),
        ...(isGated && { isHeld })
    });
}

/** Restarts the forwarder on the same database and record. */
async function restart() {
    forwarder.stop();
    forwarder = makeForwarder();
    await forwarder.start();
}

async function enable(
    channelId = CHANNEL,
    settings: NotificationChannelSettings = { graceTime: 60, protectedNotes: "none" },
    type = "spechook"
) {
    cls.init(() => writeDefinition(channelId, {
        v: 1, type, title: "Pager", config: {}, configurationId: "conf1"
    }));
    return forwarder.switchOn(channelId, (activationId, sequence) => {
        const definition = getDefinition(channelId);
        if (!definition) {
            throw new Error("No definition.");
        }
        writeActivation(channelId, {
            v: 1, activationId, sequence, revision: getBuiltInRevision(definition), settings
        });
    });
}

function disable(channelId = CHANNEL) {
    return forwarder.switchOff(channelId, (sequence) => {
        const activation = getActivation(channelId);
        writeActivation(channelId, {
            v: 1, activationId: null, sequence, revision: null,
            settings: activation?.settings ?? { graceTime: 0, protectedNotes: "none" }
        });
    });
}

function raise(input: Record<string, unknown> = {}, producer = BUILT_IN) {
    const { notification } = cls.init(() => getNotificationService().create(
        { title: "Pager", attentionLevel: "high", ...input }, producer));
    if (!notification) {
        throw new Error("Nothing was stored.");
    }
    return notification;
}

function deliveries() {
    return getSql().getRows<{ status: string; reason: string | null; channelId: string }>(
        "SELECT status, reason, channelId FROM notification_deliveries ORDER BY notificationId");
}

/** The reason of each delivery, by its channel. */
function reasonsByChannel() {
    return Object.fromEntries(deliveries().map(({ channelId, reason }) => [ channelId, reason ]));
}

function recordState() {
    return parseState(port.text ?? serializeState(createEmptyState()));
}

/** The row of the ledger of a notification's delivery to a channel. */
function ledgerRow(notification: { id: string; raisedAt: string }, channelId = CHANNEL) {
    return getSql().getRow<{
        status: string; reason: string | null; attempts: number; nextAttemptAt: string | null;
        isPublicOnly: number;
    }>(/*sql*/`SELECT status, reason, attempts, nextAttemptAt, isPublicOnly
        FROM notification_deliveries WHERE deliveryKey = ?`,
    [ getDeliveryKey(notification.id, notification.raisedAt, channelId) ]);
}

/** A promise that the spec settles, and the functions that settle it. */
function gate() {
    let open: () => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    const promise = new Promise<void>((resolve, reject) => {
        open = resolve;
        fail = reject;
    });
    return { promise, open, fail };
}

function markRead(notification: { id: string; raisedAt: string }) {
    cls.init(() => getNotificationService().setState(
        [ { id: notification.id, raisedAt: notification.raisedAt } ], "read"));
}

/** Writes the end of a delivery into the record, as a send or a resume did before. */
async function recordEnd(
    notification: { id: string; raisedAt: string },
    endedAs: "sent" | "skipped",
    isPublic = false,
    channelId = CHANNEL
) {
    const key = getDeliveryKey(notification.id, notification.raisedAt, channelId);
    await forwarder.record.run((draft) => {
        const entry = getEntry(draft, key, Date.now());
        entry.endedAtMs = Date.now();
        entry.endedAs = endedAs;
        if (isPublic) {
            entry.publicAtMs = Date.now();
        }
    });
}

describe("forwarding", () => {
    it("forwards a high notification once after its grace time, under its key", async () => {
        await forwarder.start();
        expect(await enable()).toBe(true);
        const notification = raise();
        raise({ id: "medium", attentionLevel: "medium" });

        await vi.advanceTimersByTimeAsync(59 * SECOND);
        expect(sends).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        const key = getDeliveryKey(notification.id, notification.raisedAt, CHANNEL);
        expect(sends.map(({ payload, delivery }) => [ payload, delivery.attempt ])).toEqual([ [ {
            key, title: "Pager", category: "general", attentionLevel: "high",
            raisedAt: notification.raisedAt
        }, 1 ] ]);
        expect(sends[0]?.delivery.isTest).toBeUndefined();

        await vi.advanceTimersByTimeAsync(HOUR);
        expect(sends).toHaveLength(1);
        expect(deliveries()).toEqual([ { status: "sent", reason: null, channelId: CHANNEL } ]);
        expect(recordState().entries.get(key)?.endedAs).toBe("sent");
        expect(getStatus(CHANNEL)?.counts.sent).toBe(1);
        expect(getStatus(CHANNEL)?.recordHoldsActivation).toBe(true);
        expect(getStatus(CHANNEL)?.runningSince).toBeUndefined();
    });

    it("forwards a persistent reminder at every level, by its category", async () => {
        await forwarder.start();
        const card = { category: "reminder", type: "persistent" };
        raise({ id: "scanned", title: "scanned", ...card, attentionLevel: "low" }, SCRIPT);
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        raise({ id: "stored", title: "stored", ...card, attentionLevel: "medium" });
        raise({ id: "entry", title: "entry", category: "reminder", attentionLevel: "low" });
        raise({ id: "notice", title: "notice", category: "reminder", attentionLevel: "medium" });
        raise({ id: "general", title: "general", type: "persistent", attentionLevel: "medium" });
        await forwarder.pauseFor("restore");
        raise({ id: "resumed", title: "resumed", ...card, attentionLevel: "low" });
        await forwarder.resume(true);

        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(sentTitles().sort()).toEqual([ "resumed", "scanned", "stored" ]);
        expect(deliveries()).toHaveLength(3);
    });

    it("skips what was read in its grace time, and forwards it without grace time", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 60, protectedNotes: "none" });
        await enable("specHookNoGrace", { graceTime: 0, protectedNotes: "none" });
        const notification = raise();
        cls.init(() => getNotificationService().setState(
            [ { id: notification.id, raisedAt: notification.raisedAt } ], "read"));

        await vi.advanceTimersByTimeAsync(2 * MINUTE);
        expect(sends.map(({ channelId }) => channelId)).toEqual([ "specHookNoGrace" ]);
        expect(deliveries().map(({ status, reason }) => [ status, reason ]).sort()).toEqual([
            [ "sent", null ], [ "skipped", "marked" ]
        ]);
    });

    it("waits for the instance to settle, two minutes at most", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 60, protectedNotes: "none" });
        const notification = raise({ id: "pushed" });

        // A push that is not over when the grace time ends: its read mark comes in a later batch.
        lastBatchTime = () => NOW + 55 * SECOND;
        await vi.advanceTimersByTimeAsync(61 * SECOND);
        expect(sends).toHaveLength(0);
        cls.init(() => getNotificationService().setState(
            [ { id: notification.id, raisedAt: notification.raisedAt } ], "read"));
        const batchEndMs = Date.now();
        lastBatchTime = () => batchEndMs;
        await vi.advanceTimersByTimeAsync(11 * SECOND);
        expect(sends).toHaveLength(0);
        expect(deliveries()[0]).toMatchObject({ status: "skipped", reason: "marked" });

        // A push that stalls is not waited for beyond two minutes.
        lastBatchTime = () => Date.now();
        raise({ id: "stalled" });
        await vi.advanceTimersByTimeAsync(61 * SECOND + 2 * MINUTE - 2 * SECOND);
        expect(sends).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(4 * SECOND);
        expect(sends).toHaveLength(1);
    });

    it("sends nothing after an erasure, before the first attempt or before a retry", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        const first = raise({ id: "first" });
        cls.init(() => getNotificationService().dismissById(first.id));
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(0);

        sendImpl = () => Promise.reject(new ChannelSendError("network"));
        const second = raise({ id: "second" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(1);
        cls.init(() => getNotificationService().dismissById(second.id));
        await vi.advanceTimersByTimeAsync(10 * MINUTE);
        expect(sends).toHaveLength(1);
        expect(deliveries().map(({ status, reason }) => [ status, reason ])).toEqual([
            [ "skipped", "erased" ], [ "skipped", "erased" ]
        ]);
    });

    it("retries after 1, 5 and 30 minutes, and waits as Retry-After asks", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        sendImpl = () => Promise.reject(new ChannelSendError("http", { httpStatus: 503 }));
        raise({ id: "failing" });

        const times: number[] = [];
        sendImpl = (request) => {
            times.push(Date.now() - NOW);
            return Promise.reject(new ChannelSendError("http", { httpStatus: 503 }));
        };
        await vi.advanceTimersByTimeAsync(2 * HOUR);
        expect(times).toEqual([ 0, MINUTE, 6 * MINUTE, 36 * MINUTE ]);
        expect(deliveries()[0]).toMatchObject({ status: "failed", reason: "http" });
        expect(getStatus(CHANNEL)).toMatchObject({ lastErrorCode: "http", lastHttpStatus: 503 });
        expect(getStatus(CHANNEL)?.runningSince).toBeUndefined();

        times.length = 0;
        const startMs = Date.now();
        sendImpl = () => {
            times.push(Date.now() - startMs);
            return times.length === 1
                ? Promise.reject(new ChannelSendError("http",
                    { httpStatus: 429, retryAfterMs: 7 * 24 * HOUR }))
                : Promise.resolve();
        };
        raise({ id: "held" });
        await vi.advanceTimersByTimeAsync(2 * HOUR);
        expect(times).toEqual([ 0, HOUR ]);
    });

    it("holds the channel while a send outlives its timeout, until it settles", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        let settle: (isSent: boolean) => void = () => undefined;
        sendImpl = () => new Promise((resolve, reject) => {
            settle = (isSent) => (isSent ? resolve() : reject(new Error("late")));
        });
        raise({ id: "slow" });
        raise({ id: "behind" });

        await vi.advanceTimersByTimeAsync(31 * SECOND);
        expect(getStatus(CHANNEL)).toMatchObject({ lastErrorCode: "timeout", runningSince: AT });
        await vi.advanceTimersByTimeAsync(3 * MINUTE);
        expect(sends).toHaveLength(1);

        settle(true);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(2);
        expect(deliveries()[0]).toMatchObject({ status: "sent" });
        expect(getStatus(CHANNEL)?.runningSince).toBeUndefined();

        // The second one starts as the first ends, and rejects past its timeout: its retry waits
        // a minute from then.
        const secondAt = formatUtcDateTime(Date.now() - SECOND);
        await vi.advanceTimersByTimeAsync(30 * SECOND);
        expect(getStatus(CHANNEL))
            .toMatchObject({ lastErrorCode: "timeout", runningSince: secondAt });
        settle(false);
        await vi.advanceTimersByTimeAsync(59 * SECOND);
        expect(sends).toHaveLength(2);
        sendImpl = () => Promise.resolve();
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(sends).toHaveLength(3);
    });

    it("skips a delivery of a disabled or changed channel, or another address", async () => {
        await forwarder.start();
        const settings = { graceTime: 60, protectedNotes: "none" } as const;
        for (const channelId of [ "specDisabled", "specChanged", "specAddress", "specTemplate" ]) {
            await enable(channelId, settings);
        }
        raise();

        await disable("specDisabled");
        cls.init(() => writeDefinition("specChanged", {
            v: 1, type: "spechook", title: "Pager", config: { template: "{}" },
            configurationId: "conf1"
        }));
        const realAddress = addressOf("conf1");
        SPEC_TYPE.getAddressState = (channelId) => {
            if (channelId === "specAddress") {
                return { ...realAddress, configurationId: "conf2" };
            }
            return channelId === "specTemplate"
                ? { ...realAddress, templateHash: hashTemplate("{\"x\":1}") }
                : realAddress;
        };
        try {
            await vi.advanceTimersByTimeAsync(2 * MINUTE);
        } finally {
            SPEC_TYPE.getAddressState = () => address;
        }
        expect(sends).toHaveLength(0);
        expect(reasonsByChannel()).toEqual({
            specDisabled: "disabled", specChanged: "changed", specAddress: "address",
            specTemplate: "template"
        });
    });

    it("ends what a channel that is gone owes, and names it by its ID when it is disabled",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 60, protectedNotes: "none" });
            raise({ id: "orphaned" });
            cls.init(() => writeDefinition(CHANNEL, {
                v: 1, type: "spechook", title: "Pager", config: {}, isDeleted: true
            }));

            await vi.advanceTimersByTimeAsync(2 * MINUTE);
            expect(deliveries())
                .toEqual([ { status: "skipped", reason: "disabled", channelId: CHANNEL } ]);
            expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "disabled" });

            await disable();
            expect(notices.raised.find(({ id }) => id === `trilium:channel:${CHANNEL}:disabled`))
                .toMatchObject({
                    link: "#root/_hidden/_options/_optionsNotifications",
                    description: t("notifications.channel-disabled-description",
                        { title: CHANNEL })
                });
        });

    it("forwards what sync brings, and a notification dated ahead once it is due", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        const synced = peerNotification("synced", NOW);
        const ahead = peerNotification("ahead", NOW + 2 * HOUR + 30 * MINUTE);
        await applyPeerBatch([
            peerChange("notifications", synced.notificationId, synced),
            peerChange("notifications", ahead.notificationId, ahead)
        ]);
        expect(deliveries()).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends.map(({ payload }) => payload.key))
            .toEqual([ getDeliveryKey("synced", synced.raisedAt, CHANNEL) ]);

        // The timer wakes an hour before the time ahead, sooner than its longest wait.
        await vi.advanceTimersByTimeAsync(HOUR + 29 * MINUTE);
        expect(deliveries()).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(2 * MINUTE);
        expect(deliveries()).toHaveLength(2);
    });

    it("arms its longest wait when the ledger cannot be read", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        const sql = getSql();
        const getRows = sql.getRows.bind(sql);
        let isFailing = true;
        vi.spyOn(sql, "getRows").mockImplementation(<T>(query: string, params?: unknown) => {
            if (isFailing && query.includes("WHERE status IN ('waiting', 'announced')")) {
                isFailing = false;
                throw new Error("disk I/O error");
            }
            return getRows<T>(query, params);
        });
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => undefined);
        raise({ id: "unread" });

        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(sends).toHaveLength(0);
        expect(logError).toHaveBeenCalledWith("Notification channel task due failed: internal.");
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(sends).toHaveLength(1);
    });

    it("logs a listener that fails by its code, and writes its deliveries at the next scan",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
            const sql = getSql();
            const execute = sql.execute.bind(sql);
            const failures = [ new NotificationError("not-initialized"), new Error("disk full") ];
            vi.spyOn(sql, "execute").mockImplementation((query, params) => {
                const failure = query.includes("INTO notification_deliveries")
                    ? failures.shift()
                    : undefined;
                if (failure) {
                    throw failure;
                }
                return execute(query, params);
            });
            const logError = vi.spyOn(getLog(), "error").mockImplementation(() => undefined);
            raise({ id: "first" });
            raise({ id: "second" });
            expect(deliveries()).toEqual([]);
            expect(logError).toHaveBeenCalledWith(
                "A listener of the notification channels failed: not-initialized.");
            expect(logError).toHaveBeenCalledWith(
                "A listener of the notification channels failed: internal.");

            await vi.advanceTimersByTimeAsync(HOUR + SECOND);
            expect(sends).toHaveLength(2);
        });
});

describe("protected notes and the delivery record", () => {
    it("sends a sensitive one by the choice of the channel, recorded first", async () => {
        await forwarder.start();
        await enable("specNone", { graceTime: 0, protectedNotes: "none" });
        await enable("specPublic", { graceTime: 0, protectedNotes: "public" });
        const notification = raise({ title: "Public", protectedTitle: "Secret", noteId: "root" });
        const key = getDeliveryKey(notification.id, notification.raisedAt, "specPublic");
        let isPublicRecorded = false;
        sendImpl = async () => {
            isPublicRecorded = recordState().entries.get(key)?.publicAtMs !== undefined;
        };

        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends.map(({ channelId, payload }) => [ channelId, payload.title, payload.noteId ]))
            .toEqual([ [ "specPublic", "Public", undefined ] ]);
        expect(isPublicRecorded).toBe(true);
        expect(reasonsByChannel()).toEqual({ specNone: "protected", specPublic: null });
    });

    it("leaves out the text of a plain row once a delivery sent the public text", () => {
        const notification = raise({ title: "Bank", description: "Balance", noteId: "root" });
        const row = store.getNotification(notification.notificationId);
        if (!row) {
            throw new Error("Nothing was stored.");
        }
        const key = getDeliveryKey(notification.id, notification.raisedAt, CHANNEL);
        const context = store.getViewContext(Date.now());
        expect(buildPayload(row, key, context, false).payload)
            .toMatchObject({ title: "Bank", description: "Balance", noteId: "root" });
        expect(buildPayload(row, key, context, true)).toEqual({
            payload: {
                key, title: t("notifications.payload-title-general"), category: "general",
                attentionLevel: "high", raisedAt: notification.raisedAt
            },
            isSensitive: true
        });
    });

    it("holds back a public payload whose write failed, and an unrecorded end", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "public" });
        port.isWriteFailing = true;
        raise({ id: "sensitive", title: "Public", protectedTitle: "Secret" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(0);
        expect(getStatus(CHANNEL)?.lastErrorCode).toBe("record");

        port.isWriteFailing = false;
        sendImpl = async () => {
            port.isWriteFailing = true;
        };
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(sends).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(sends).toHaveLength(1);
        expect(deliveries()[0].status).toBe("waiting");

        port.isWriteFailing = false;
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(sends).toHaveLength(1);
        expect(deliveries()[0].status).toBe("sent");
    });

    it("delivers nothing while the record cannot be read, and goes on once it can", async () => {
        await enable();
        const frontendId = createFrontendChannel();
        await enableScript(frontendId);
        port.isReadFailing = true;
        await restart();
        raise();
        await vi.advanceTimersByTimeAsync(2 * MINUTE);
        expect(sends).toHaveLength(0);
        expect(deliveries()).toEqual([]);
        expect(notices.shown.has("trilium:forwarding:record")).toBe(true);
        // The status of a backend channel alone shows the record as its last error.
        expect(getStatus(CHANNEL)?.lastErrorCode).toBe("record");
        expect(getStatus(frontendId)).toMatchObject({ recordHoldsActivation: true });
        expect(getStatus(frontendId)?.lastErrorCode).toBeUndefined();

        port.isReadFailing = false;
        await vi.advanceTimersByTimeAsync(2 * MINUTE);
        expect(notices.shown.has("trilium:forwarding:record")).toBe(false);
        expect(sends).toHaveLength(1);
    });

    it("reads a record that it lost while running again every minute, then goes on", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "public" });
        port.isWriteFailing = true;
        port.isReadFailing = true;
        // The write of the public text fails, then the read before the retry's write.
        raise({ id: "sensitive", title: "Public", protectedTitle: "Secret" });
        await vi.advanceTimersByTimeAsync(6 * MINUTE + SECOND);
        expect(sends).toHaveLength(0);
        expect(notices.shown.has("trilium:forwarding:record")).toBe(true);
        expect(getStatus(CHANNEL)?.lastErrorCode).toBe("record");

        const reads = vi.spyOn(port, "read");
        notifyAddressChanged(CHANNEL);
        raise({ id: "while-lost" });
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(reads).not.toHaveBeenCalled();

        port.isWriteFailing = false;
        port.isReadFailing = false;
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(reads).toHaveBeenCalled();
        expect(notices.shown.has("trilium:forwarding:record")).toBe(false);
        expect(sends).toHaveLength(2);
        expect(deliveries().map(({ status }) => status)).toEqual([ "sent", "sent" ]);
    });

    it("waits uncounted for a pause that began while its public text was written", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "public" });
        port.isWriteHeld = true;
        const notification = raise({ id: "paused", title: "Public", protectedTitle: "Secret" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(port.heldWrites).toHaveLength(1);

        forwarder.onSyncLogin(getEntityChangeMark() + 100);
        port.isWriteHeld = false;
        port.heldWrites[0]();
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toEqual([]);
        expect(ledgerRow(notification)).toMatchObject({ status: "waiting", attempts: 0 });

        await forwarder.resume(true);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(ledgerRow(notification)).toMatchObject({ status: "sent", isPublicOnly: 1 });
    });
});

describe("the pause after a restore, a move or a rollback", () => {
    it("pauses a database older than its record, and sends what is due after", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        port.text = serializeState({ ...recordState(), mark: getEntityChangeMark() + 1000 });
        await restart();
        expect(forwarder.getPauseCauses()).toEqual([ "restore" ]);
        raise({ id: "during-pause" });
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(sends).toHaveLength(0);
        expect(forwarder.getPauseSince()).toBe(NOW);

        await forwarder.resume(true);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(1);
        expect(notices.shown.has("trilium:forwarding:paused")).toBe(false);
        expect(recordState().mark).toBe(getEntityChangeMark());

        await restart();
        expect(forwarder.isPaused()).toBe(false);
    });

    it("does not pause a database older than its record that has no channel or delivery",
        async () => {
            await forwarder.start();
            port.text = serializeState({ ...recordState(), mark: getEntityChangeMark() + 1000 });
            await restart();
            expect(forwarder.isPaused()).toBe(false);
            expect(notices.shown.has("trilium:forwarding:paused")).toBe(false);
            expect(recordState().mark).toBe(getEntityChangeMark());

            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
            await restart();
            expect(forwarder.isPaused()).toBe(false);
        });

    it("pauses a database older than its record when its deliveries cannot be read", async () => {
        await forwarder.start();
        port.text = serializeState({ ...recordState(), mark: getEntityChangeMark() + 1000 });
        const sql = getSql();
        const getValue = sql.getValue.bind(sql);
        vi.spyOn(sql, "getValue").mockImplementation(<T>(query: string, params?: unknown) => {
            if (query.includes("FROM notification_deliveries LIMIT 1")) {
                throw new Error("disk I/O error");
            }
            return getValue<T>(query, params);
        });
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => undefined);
        await restart();
        expect(forwarder.getPauseCauses()).toEqual([ "restore" ]);
        expect(logError).toHaveBeenCalledWith("Notification channel task start failed: internal.");
    });

    it("skips what was due with the choice to skip, also after a restart", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 600, protectedNotes: "none" });
        raise({ id: "waiting" });
        await forwarder.pauseFor("restore");
        raise({ id: "during-pause" });
        raise({ id: "medium", attentionLevel: "medium" });

        await forwarder.resume(false);
        await restart();
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(sends).toHaveLength(0);
        expect(deliveries().map(({ status, reason }) => [ status, reason ])).toEqual([
            [ "skipped", "resume" ], [ "skipped", "resume" ]
        ]);
    });

    it("pauses a database in a place without its record, and takes its activations", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        port.text = null;
        await restart();
        expect(forwarder.getPauseCauses()).toEqual([ "move" ]);

        await forwarder.resume(true);
        expect(recordState().channels.get(CHANNEL)?.isLive).toBe(true);
        raise();
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(1);
    });

    it("pauses at a sync login beyond the newest change, once in 48 hours", async () => {
        await forwarder.start();
        const beyond = getEntityChangeMark() + 100;
        forwarder.onSyncLogin(beyond);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(forwarder.getPauseCauses()).toEqual([ "rollback" ]);

        await forwarder.resume(true);
        forwarder.onSyncLogin(beyond);
        expect(forwarder.isPaused()).toBe(false);
        vi.setSystemTime(Date.now() + 49 * HOUR);
        forwarder.onSyncLogin(beyond);
        expect(forwarder.isPaused()).toBe(true);
    });

    it("pauses at once when the record cannot be written, and resumes once it can", async () => {
        await forwarder.start();
        const writes = vi.spyOn(port, "write");
        await forwarder.resume(false);
        expect(writes).not.toHaveBeenCalled();
        expect(forwarder.getPauseSince()).toBeNull();

        port.isWriteFailing = true;
        await forwarder.pauseFor("rollback");
        expect(forwarder.getPauseCauses()).toEqual([ "rollback" ]);
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(forwarder.getPauseSince()).toBe(Date.now());
        await expect(forwarder.resume(true)).rejects.toMatchObject({ code: "internal" });
        expect(forwarder.isPaused()).toBe(true);

        port.isWriteFailing = false;
        await forwarder.resume(true);
        expect(forwarder.isPaused()).toBe(false);
        expect(recordState().pause).toBeNull();
        expect(notices.shown.has("trilium:forwarding:paused")).toBe(false);
    });

    it("keeps the causes that a resume did not confirm, of a record it could not read",
        async () => {
            await forwarder.start();
            await forwarder.pauseFor("restore");
            port.isReadFailing = true;
            await restart();
            forwarder.onSyncLogin(getEntityChangeMark() + 100);
            expect(forwarder.getPauseCauses()).toEqual([ "rollback" ]);
            await expect(forwarder.resume(true)).rejects.toMatchObject({ code: "internal" });

            port.isReadFailing = false;
            await forwarder.resume(true);
            expect(forwarder.getPauseCauses()).toEqual([ "restore" ]);
            expect(recordState().confirmedCursor).not.toBeNull();
            expect(notices.shown.has("trilium:forwarding:paused")).toBe(true);
        });

    it("takes a database without entity changes as one older than its record", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        const sql = getSql();
        const sequence = sql.getValue<number>(
            "SELECT seq FROM sqlite_sequence WHERE name = 'entity_changes'");
        cls.init(() => sql.execute("DELETE FROM sqlite_sequence WHERE name = 'entity_changes'"));
        try {
            expect(getEntityChangeMark()).toBe(0);
            await restart();
            expect(forwarder.getPauseCauses()).toEqual([ "restore" ]);
        } finally {
            cls.init(() => sql.transactional(() => {
                sql.execute("DELETE FROM sqlite_sequence WHERE name = 'entity_changes'");
                sql.execute("INSERT INTO sqlite_sequence (name, seq) VALUES ('entity_changes', ?)",
                    [ sequence ]);
            }));
        }
    });
});

describe("switchings in the delivery record", () => {
    it("runs nothing of an enabling whose write failed until a write carries it", async () => {
        await forwarder.start();
        port.isWriteFailing = true;
        expect(await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" })).toBe(false);
        const activationId = getActivation(CHANNEL)?.activationId ?? "";
        expect(forwarder.getRecordHold(CHANNEL, activationId)).toBe("pending");
        raise({ id: "while-pending" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(0);

        // Once a write carries it, the channel comes on and receives what is still due.
        port.isWriteFailing = false;
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(forwarder.getRecordHold(CHANNEL, activationId)).toBe("live");
        expect(sends).toHaveLength(1);
        raise({ id: "after" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(2);
    });

    it("takes a pushed activation numbered above its entry, and not a replay", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        const own = getActivation(CHANNEL) as ActivationRecord;

        // A peer that had not seen the last switching numbers its own the same, with a later date.
        await pushActivation({ ...own, activationId: "peerOld", sequence: own.sequence },
            formatUtcDateTime(Date.now() + MINUTE));
        expect(getActivation(CHANNEL)?.activationId).toBe("peerOld");
        expect(recordState().channels.get(CHANNEL)?.activationId).toBe(own.activationId);
        raise({ id: "after-replay" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(0);

        // A real switching of the peer, numbered above the record: the channel comes on.
        await pushActivation({ ...own, activationId: "peerNew", sequence: own.sequence + 5 },
            formatUtcDateTime(Date.now() + 2 * MINUTE));
        expect(recordState().channels.get(CHANNEL)).toEqual({
            activationId: "peerNew", isLive: true, sequence: own.sequence + 5
        });
        raise({ id: "after-switch" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(2);
    });

    it("keeps channels live when a peer's older deletion loses to a local change", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        const noteId = createFrontendChannel();
        await enableScript(noteId);
        const label = becca.getNoteOrThrow(noteId).getOwnedLabel("notificationChannel");
        if (!label) {
            throw new Error("No label.");
        }

        const older = formatUtcDateTime(Date.now() - MINUTE);
        await pushDefinition(CHANNEL, {
            v: 1, type: "spechook", title: "Pager", config: {}, isDeleted: true
        }, older);
        await applyPeerBatch([ {
            entityChange: {
                entityName: "attributes", entityId: label.attributeId, hash: "peerHash",
                isErased: false, utcDateChanged: older, isSynced: true,
                changeId: `peer${label.attributeId}`, instanceId: "peer"
            },
            entity: { ...label.getPojo(), isDeleted: 1, deleteId: "peerDelete" }
        } ] as unknown as EntityChangeRecord[]);

        expect(getDefinition(CHANNEL)?.isDeleted).toBeUndefined();
        expect(becca.getNoteOrThrow(noteId).hasOwnedLabel("notificationChannel")).toBe(true);
        expect(recordState().channels.get(CHANNEL)?.isLive).toBe(true);
        expect(recordState().channels.get(noteId)?.isLive).toBe(true);
        raise({ id: "after-lost-deletion" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(1);
    });

    it("numbers an enabling that overlaps another after it", async () => {
        await forwarder.start();
        port.isWriteHeld = true;
        const first = enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        await vi.advanceTimersByTimeAsync(0);
        expect(port.heldWrites).toHaveLength(1);
        const second = enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        await vi.advanceTimersByTimeAsync(0);
        port.isWriteHeld = false;
        port.heldWrites[0]();
        expect([ await first, await second ]).toEqual([ true, true ]);

        const activation = getActivation(CHANNEL);
        expect(recordState().channels.get(CHANNEL)).toEqual({
            activationId: activation?.activationId, isLive: true, sequence: activation?.sequence
        });
        raise();
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(1);
    });

    it("retries a pending switching every minute, and any write of the record carries it",
        async () => {
            await forwarder.start();
            port.isWriteFailing = true;
            expect(await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" })).toBe(false);
            const { activationId } = activationOf();
            await vi.advanceTimersByTimeAsync(MINUTE + SECOND);
            expect(forwarder.getRecordHold(CHANNEL, activationId)).toBe("pending");
            port.isWriteFailing = false;
            await vi.advanceTimersByTimeAsync(MINUTE);
            expect(forwarder.getRecordHold(CHANNEL, activationId)).toBe("live");

            // The write of the record after a change of a channel record carries it sooner.
            port.isWriteFailing = true;
            expect(await enable("specOther", { graceTime: 0, protectedNotes: "none" })).toBe(false);
            port.isWriteFailing = false;
            await vi.advanceTimersByTimeAsync(2 * SECOND);
            expect(forwarder.getRecordHold("specOther", activationOf("specOther").activationId))
                .toBe("live");
            const writes = vi.spyOn(port, "write");
            await vi.advanceTimersByTimeAsync(MINUTE);
            expect(writes).not.toHaveBeenCalled();
        });

    it("says what the record holds of an enabled channel", async () => {
        port.isReadFailing = true;
        await forwarder.start();
        expect(forwarder.getRecordHold(CHANNEL, "specActivation")).toBe("missing");

        port.isReadFailing = false;
        await restart();
        await enable();
        const { activationId } = activationOf();
        expect(forwarder.getRecordHold(CHANNEL, activationId)).toBe("live");
        expect(forwarder.getRecordHold(CHANNEL, "specActivation")).toBe("missing");

        // A record with an entry for each channel that it can hold.
        const state = recordState();
        for (let index = 0; index < 1000; index++) {
            state.channels.set(`specFull${index}`,
                { activationId: `full${index}`, isLive: true, sequence: index + 1 });
        }
        port.text = serializeState(state);
        await restart();
        expect(forwarder.getRecordHold("specOutside", "specActivation")).toBe("full");
        expect(forwarder.getRecordHold(CHANNEL, "specActivation")).toBe("missing");
    });

    it("refuses an enabling whose sequence would pass the highest safe integer", async () => {
        await forwarder.start();
        cls.init(() => writeActivation("specHighest", {
            v: 1, activationId: null, sequence: Number.MAX_SAFE_INTEGER, revision: null,
            settings: { graceTime: 0, protectedNotes: "none" }
        }));
        await expect(enable()).rejects.toMatchObject({ code: "invalid-input" });
        expect(getActivation(CHANNEL)).toBeNull();
        expect(recordState().channels.has(CHANNEL)).toBe(false);
    });

    it("takes a peer's revocation from its batch, or at the next start when that write failed",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
            await enable("specRevoked", { graceTime: 0, protectedNotes: "none" });
            const own = activationOf();
            // A peer's activation that loses its batch raises the sequence that the record saw.
            await applyPeerBatch([ peerRecord("activation", getActivationRecordId(CHANNEL),
                CHANNEL, { ...own, activationId: "peerLost", sequence: own.sequence + 3 },
                formatUtcDateTime(Date.now() - MINUTE)) ]);
            expect(getActivation(CHANNEL)?.activationId).toBe(own.activationId);
            expect(recordState().channels.get(CHANNEL)).toEqual({
                activationId: own.activationId, isLive: true, sequence: own.sequence + 3
            });

            await applyPeerBatch([ peerRevocation(own.activationId) ]);
            expect(recordState().channels.get(CHANNEL)?.isLive).toBe(false);

            const other = activationOf("specRevoked");
            port.isWriteFailing = true;
            await applyPeerBatch([ peerRevocation(other.activationId, "specRevoked") ]);
            port.isWriteFailing = false;
            expect(recordState().channels.get("specRevoked")?.isLive).toBe(true);
            await restart();
            expect(recordState().channels.get("specRevoked")?.isLive).toBe(false);
        });

    it("takes the stored activation of a channel that a later batch brings", async () => {
        await forwarder.start();
        const late = {
            v: 1, activationId: "peerLate", sequence: 4, revision: "peerRevision",
            settings: { graceTime: 0, protectedNotes: "none" }
        };
        // An activation of a channel that this database lacks yet, with the peer's status.
        await applyPeerBatch([
            peerRecord("activation", getActivationRecordId("specLate"), "specLate", late),
            peerRecord("status", getStatusRecordId("specLate"), "specLate", { v: 1, status: {} })
        ]);
        expect(getActivation("specLate")?.activationId).toBe("peerLate");
        expect(recordState().channels.has("specLate")).toBe(false);

        await applyPeerBatch([ peerRecord("channel", "specLate", "specLate",
            { v: 1, type: "spechook", title: "Late", config: {} }) ]);
        expect(recordState().channels.get("specLate"))
            .toEqual({ activationId: "peerLate", isLive: true, sequence: 4 });

        // A channel and its activation in one batch.
        await applyPeerBatch([
            peerRecord("channel", "specBoth", "specBoth",
                { v: 1, type: "spechook", title: "Both", config: {} }),
            peerRecord("activation", getActivationRecordId("specBoth"), "specBoth",
                { ...late, activationId: "peerBoth", sequence: 5 })
        ]);
        expect(recordState().channels.get("specBoth"))
            .toEqual({ activationId: "peerBoth", isLive: true, sequence: 5 });
    });

    it("takes a script channel whose label a peer adds, and ends it when the peer deletes it",
        async () => {
            await forwarder.start();
            const noteId = cls.init(() => noteService.createNewNote({
                parentNoteId: "root",
                title: "Spec channel",
                type: "code",
                mime: "application/javascript;env=frontend",
                content: "return api.delivery.key;"
            }).note.noteId);
            await applyPeerBatch([ peerRecord("activation", getActivationRecordId(noteId), noteId, {
                v: 1, activationId: "peerScript", sequence: 3, revision: "peerRevision",
                settings: { graceTime: 0, protectedNotes: "none" }
            }) ]);
            expect(recordState().channels.has(noteId)).toBe(false);

            const label = {
                attributeId: "specPeerLabel", noteId, type: "label", name: "notificationChannel",
                value: "", position: 10, isInheritable: 0, isDeleted: 0, deleteId: null,
                utcDateModified: AT
            };
            await applyPeerBatch([ peerChange("attributes", label.attributeId, label) ]);
            expect(getChannel(noteId)?.kind).toBe("script");
            expect(recordState().channels.get(noteId))
                .toEqual({ activationId: "peerScript", isLive: true, sequence: 3 });

            // The deletion of the label wins; a label of another name changes nothing.
            const color = { ...label, attributeId: "specPeerColor", name: "color", value: "red" };
            await applyPeerBatch([
                peerChange("attributes", color.attributeId, color),
                peerChange("attributes", label.attributeId,
                    { ...label, isDeleted: 1, deleteId: "peerDelete" })
            ]);
            expect(getChannel(noteId)).toBeNull();
            expect(recordState().channels.get(noteId))
                .toEqual({ activationId: "peerScript", isLive: false, sequence: 3 });
        });

    it("skips as changed what an activation without a revision owes", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        const own = activationOf();
        await pushActivation({
            ...own, activationId: "peerUnreviewed", sequence: own.sequence + 1, revision: null
        }, formatUtcDateTime(Date.now() + MINUTE));
        const notification = raise({ id: "unreviewed" });

        await vi.advanceTimersByTimeAsync(SECOND);
        expect(ledgerRow(notification)).toMatchObject({ status: "skipped", reason: "changed" });
        expect(sends).toEqual([]);
    });
});

describe("budgets, frontend channels and notices", () => {
    it("gives a script ten sends an hour, and a built-in producer its place", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        for (let index = 0; index < 12; index++) {
            raise({ id: `flood-${index}` }, SCRIPT);
        }
        raise({ id: "built-in" });
        await vi.advanceTimersByTimeAsync(10 * MINUTE);
        expect(sends).toHaveLength(11);
        expect(sends.some(({ payload }) => payload.key === getDeliveryKey(
            "built-in", formatUtcDateTime(NOW), CHANNEL))).toBe(true);
        expect(getStatus(CHANNEL)?.counts.waitingForBudget).toBe(2);

        await vi.advanceTimersByTimeAsync(HOUR);
        expect(sends).toHaveLength(13);
    });

    it("grants a frontend delivery once per profile, and skips it without a client", async () => {
        await forwarder.start();
        const noteId = createFrontendChannel();
        await enableScript(noteId);
        raise({ id: "frontend" });
        await vi.advanceTimersByTimeAsync(SECOND);
        const announcement = messages.find((message) => message.type === "notification-forward");
        if (announcement?.type !== "notification-forward") {
            throw new Error("Nothing was announced.");
        }
        const { deliveryKey } = announcement;

        const granted = await forwarder.claim(deliveryKey, "profileA");
        expect(granted).toMatchObject({ granted: true, attempt: 1, payload: { title: "Pager" } });
        expect(granted.bundle?.script).toContain("api.delivery");
        expect((await forwarder.claim(deliveryKey, "profileA")).granted).toBe(false);
        expect((await forwarder.claim(deliveryKey, "profileB")).granted).toBe(true);
        expect(recordState().entries.get(deliveryKey)?.grants.map(({ profileId }) => profileId))
            .toEqual([ "profileA", "profileB" ]);

        cls.init(() => forwarder.reportResult(deliveryKey, "profileA"));
        expect(deliveries()[0]).toMatchObject({ status: "sent" });
        expect(() => forwarder.reportResult(deliveryKey, "stranger")).toThrow("not-found");

        clients = 0;
        const unseen = raise({ id: "nobody" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(getSql().getRow(
            "SELECT status, reason FROM notification_deliveries WHERE deliveryKey = ?",
            [ getDeliveryKey(unseen.id, unseen.raisedAt, noteId) ]
        )).toEqual({ status: "skipped", reason: "no-client" });
    });

    it("announces a frontend delivery again until a window claims it", async () => {
        await forwarder.start();
        const noteId = createFrontendChannel();
        await enableScript(noteId);
        const notification = raise({ id: "unclaimed" });
        const deliveryKey = getDeliveryKey(notification.id, notification.raisedAt, noteId);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(announcementsOf(deliveryKey)).toBe(1);

        // No window claimed it before the backend restarted.
        await restart();
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(announcementsOf(deliveryKey)).toBe(2);
        await vi.advanceTimersByTimeAsync(5 * MINUTE);
        expect(announcementsOf(deliveryKey)).toBe(3);
        expect((await forwarder.claim(deliveryKey, "profileA")).granted).toBe(true);
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(announcementsOf(deliveryKey)).toBe(3);

        // An announcement with no window connected ends the delivery.
        const unseen = raise({ id: "nobody-left" });
        await vi.advanceTimersByTimeAsync(SECOND);
        clients = 0;
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(getSql().getRow(
            "SELECT status, reason FROM notification_deliveries WHERE deliveryKey = ?",
            [ getDeliveryKey(unseen.id, unseen.raisedAt, noteId) ]
        )).toEqual({ status: "skipped", reason: "no-client" });
    });

    it("says once that a channel stopped, and takes it back when it runs again", async () => {
        await forwarder.start();
        await enable();
        await disable();
        await disable();
        const noticeId = `trilium:channel:${CHANNEL}:disabled`;
        expect(notices.raised.map(({ id }) => id)).toEqual([ noticeId ]);
        expect(notices.raised[0].link).toBe("#root/_hidden/_options/_optionsNotifications");
        expect(notices.raised[0].description)
            .toBe(t("notifications.channel-disabled-description", { title: "Pager" }));

        await enable();
        expect(notices.shown.has(noticeId)).toBe(false);
        cls.init(() => writeDefinition(CHANNEL, {
            v: 1, type: "spechook", title: "Pager", config: { template: "{}" },
            configurationId: "conf1"
        }));
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(notices.shown.has(`trilium:channel:${CHANNEL}:changed`)).toBe(true);
    });

    it("fails a backend script channel's delivery as policy with scripting off", async () => {
        const isScriptingEnabled = config.Security.backendScriptingEnabled;
        config.Security.backendScriptingEnabled = false;
        try {
            await forwarder.start();
            const noteId = createScriptChannel("application/javascript;env=backend");
            await enableScript(noteId);
            raise({ id: "policy" });
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(deliveries()[0]).toMatchObject({ status: "failed", reason: "policy" });
        } finally {
            config.Security.backendScriptingEnabled = isScriptingEnabled;
        }
    });

    it("runs no delivery and no test send while the channels are off", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 60, protectedNotes: "none" });
        const frontendId = createFrontendChannel();
        await enableScript(frontendId);
        raise({ id: "safe-mode" });
        const platform = getPlatform();
        const getEnv = platform.getEnv.bind(platform);
        const safeMode = vi.spyOn(platform, "getEnv").mockImplementation((key) =>
            (key === "TRILIUM_SAFE_MODE" ? "1" : getEnv(key)));

        await vi.advanceTimersByTimeAsync(2 * MINUTE);
        expect(sends).toHaveLength(0);
        expect(messages.some(({ type }) => type === "notification-forward")).toBe(false);
        expect(reasonsByChannel()).toEqual({ [CHANNEL]: "policy", [frontendId]: "policy" });
        expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "policy" });
        expect(await forwarder.sendTest(frontendId)).toEqual({ code: "policy" });

        // A sync server host overridden as `disabled` turns them off as well.
        safeMode.mockRestore();
        cls.init(() => optionService.setOption("syncServerHost", "disabled"));
        expect(getChannelsOff()).toBe("sync-disabled");
        expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "policy" });
    });

    it("runs a backend channel's deliveries only where it forwards, a test send anywhere",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 60, protectedNotes: "none" });
            raise({ id: "before-sync" });
            cls.init(() => optionService.setOption("syncServerHost", "https://sync.invalid"));

            await vi.advanceTimersByTimeAsync(2 * MINUTE);
            expect(sends).toHaveLength(0);
            expect(deliveries()).toEqual([
                { status: "failed", reason: "policy", channelId: CHANNEL }
            ]);
            expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "sent" });
            // Nor does it write the status of a channel enabled there.
            await enable("specClient");
            expect(getStatus("specClient")).toBeNull();
        });

    it("holds the thirty-first send of an hour on one channel", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        for (let index = 0; index < 31; index++) {
            raise({ id: `busy-${index}` }, { kind: "built-in", name: `trilium:spec${index % 2}` });
        }

        await vi.advanceTimersByTimeAsync(10 * MINUTE);
        expect(sends).toHaveLength(30);
        expect(getStatus(CHANNEL)?.counts.waitingForBudget).toBe(1);
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(sends).toHaveLength(31);
    });

    it("counts what it sends, not a delivery that its checks end, on both kinds of channels",
        async () => {
            await forwarder.start();
            await enable();
            const frontendId = createFrontendChannel();
            await enableScript(frontendId, { graceTime: 60, protectedNotes: "none" });
            for (let index = 0; index < 25; index++) {
                markRead(raise({ id: `trilium:reminders:read-${index}` }, REMINDERS));
            }
            // The newest one, which comes last.
            await vi.advanceTimersByTimeAsync(SECOND);
            const unread = raise({ id: "trilium:reminders:unread", title: "unread" }, REMINDERS);
            await vi.advanceTimersByTimeAsync(5 * MINUTE);
            expect(sentTitles()).toEqual([ "unread" ]);
            expect(announcementsOf(getDeliveryKey(unread.id, unread.raisedAt, frontendId)))
                .toBeGreaterThan(0);
            for (const channelId of [ CHANNEL, frontendId ]) {
                expect(getStatus(channelId)?.counts.waitingForBudget, channelId).toBe(0);
            }
        });

    it("takes turns among the scripts that share a channel", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        const other: NotificationProducer = { kind: "script", noteId: "specOtherFlooder" };
        const first = gate();
        sendImpl = () => (sends.length === 1 ? first.promise : Promise.resolve());
        const a1 = raise({ id: "a1" }, SCRIPT);
        await vi.advanceTimersByTimeAsync(SECOND);
        // Raised before the other script's, while the channel is busy.
        const a2 = raise({ id: "a2" }, SCRIPT);
        await vi.advanceTimersByTimeAsync(SECOND);
        const b1 = raise({ id: "b1" }, other);

        first.open();
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends.map(({ payload }) => payload.key)).toEqual([ a1, b1, a2 ]
            .map(({ id, raisedAt }) => getDeliveryKey(id, raisedAt, CHANNEL)));
    });

    it("sends reminders from the common share in turns with a script, and notices first",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
            // Sends a second apart, so that the turns of the producers never tie.
            sendImpl = () => new Promise((resolve) => {
                setTimeout(resolve, SECOND);
            });
            for (let index = 0; index < 12; index++) {
                raise({ id: `script-${index}`, title: "script" }, SCRIPT);
            }
            raise({ id: "notice", title: "notice" });
            for (let minute = 0; minute < 4; minute++) {
                for (let index = 0; index < 25; index++) {
                    raise({ id: `trilium:reminders:${minute}-${index}`, title: "reminder" },
                        REMINDERS);
                }
                await vi.advanceTimersByTimeAsync(MINUTE);
            }

            const titles = sentTitles();
            expect(titles[0]).toBe("notice");
            expect(titles.filter((title) => title === "reminder")).toHaveLength(10);
            expect(titles.filter((title) => title === "script")).toHaveLength(10);
            expect(titles.slice(2).every((title, index) => title !== titles[index + 1]))
                .toBe(true);

            // Notices take what the common share leaves, up to the 30 of the channel.
            for (let index = 0; index < 10; index++) {
                raise({ id: `notice-${index}`, title: "notice" });
            }
            await vi.advanceTimersByTimeAsync(50 * MINUTE);
            expect(sentTitles().slice(21)).toEqual(Array(9).fill("notice"));
            expect(sends).toHaveLength(30);
        });

    it("sends a notice at its own time while a reminder and a script wait for the common share",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
            for (let index = 0; index < 21; index++) {
                raise({ id: `trilium:reminders:${index}`, title: "reminder" }, REMINDERS);
            }
            await vi.advanceTimersByTimeAsync(5 * MINUTE);
            expect(sends).toHaveLength(20);
            expect(getStatus(CHANNEL)?.counts.waitingForBudget).toBe(1);

            raise({ id: "first-notice", title: "first-notice" });
            await vi.advanceTimersByTimeAsync(SECOND);
            raise({ id: "script", title: "script" }, SCRIPT);
            await vi.advanceTimersByTimeAsync(5 * MINUTE);
            raise({ id: "second-notice", title: "second-notice" });
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(sentTitles().slice(20)).toEqual([ "first-notice", "second-notice" ]);

            // The reminder and the script go out once the oldest sends of the hour age out.
            await vi.advanceTimersByTimeAsync(HOUR);
            expect(sentTitles().slice(22).sort()).toEqual([ "reminder", "script" ]);
        });

    it("waits for the free send of a script at its ten, and sends a reminder meanwhile",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
            for (let index = 0; index < 11; index++) {
                raise({ id: `script-${index}`, title: "script" }, SCRIPT);
            }
            await vi.advanceTimersByTimeAsync(MINUTE);
            expect(sends).toHaveLength(10);
            // The timer is armed for the free send of the script, not for now.
            const reads = countOpenDeliveryReads();
            await vi.advanceTimersByTimeAsync(10 * MINUTE);
            expect(reads.count).toBe(0);

            raise({ id: "trilium:reminders:due", title: "reminder" }, REMINDERS);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(sentTitles().at(-1)).toBe("reminder");

            await vi.advanceTimersByTimeAsync(NOW + HOUR - SECOND - Date.now());
            expect(sends).toHaveLength(11);
            await vi.advanceTimersByTimeAsync(2 * SECOND);
            expect(sentTitles()).toEqual([ ...Array(10).fill("script"), "reminder", "script" ]);
        });

    it("refuses a claim while paused or of what is not announced, and takes the first result",
        async () => {
            await forwarder.start();
            const noteId = createFrontendChannel();
            await enableScript(noteId);
            const notification = raise({ id: "reported" });
            const deliveryKey = getDeliveryKey(notification.id, notification.raisedAt, noteId);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect((await forwarder.claim("specUnknownKey", "profileA")).granted).toBe(false);
            await forwarder.pauseFor("restore");
            expect((await forwarder.claim(deliveryKey, "profileA")).granted).toBe(false);
            expect(recordState().entries.has(deliveryKey)).toBe(false);

            await forwarder.resume(true);
            expect((await forwarder.claim(deliveryKey, "profileA")).granted).toBe(true);
            expect((await forwarder.claim(deliveryKey, "profileB")).granted).toBe(true);
            cls.init(() => forwarder.reportResult(deliveryKey, "profileA", "script-error"));
            cls.init(() => forwarder.reportResult(deliveryKey, "profileB"));
            expect(ledgerRow(notification, noteId))
                .toMatchObject({ status: "failed", reason: "script-error" });
            expect((await forwarder.claim(deliveryKey, "profileC")).granted).toBe(false);
            // A test send gives the window the bundle to run.
            expect(await forwarder.sendTest(noteId))
                .toMatchObject({ run: { bundle: { noteId }, channelSettings: {} } });
        });

    it("releases a grant that a change overtook, and grants the public text once sensitive",
        async () => {
            await forwarder.start();
            const noteId = createFrontendChannel();
            await enableScript(noteId, { graceTime: 0, protectedNotes: "public" });
            const notification = raise({ id: "turning", title: "Bank", description: "Balance" });
            const deliveryKey = getDeliveryKey(notification.id, notification.raisedAt, noteId);
            await vi.advanceTimersByTimeAsync(SECOND);
            const claimOvertaken = async (change: () => void) => {
                port.isWriteHeld = true;
                const claiming = forwarder.claim(deliveryKey, "profileA");
                await vi.advanceTimersByTimeAsync(0);
                change();
                port.isWriteHeld = false;
                port.heldWrites.shift()?.();
                const answer = await claiming;
                await forwarder.record.settle();
                return answer;
            };

            // It turns sensitive while the grant of its plain text is written.
            expect(await claimOvertaken(() => cls.init(() => getNotificationService()
                .update("turning", { sensitive: true }, BUILT_IN)))).toEqual({ granted: false });
            // A pause begins while the grant of its public text is written.
            expect(await claimOvertaken(() => forwarder.onSyncLogin(getEntityChangeMark() + 100)))
                .toEqual({ granted: false });
            expect(recordState().entries.get(deliveryKey)?.grants).toEqual([]);

            await forwarder.resume(true);
            const granted = await forwarder.claim(deliveryKey, "profileA");
            expect(granted).toMatchObject({ granted: true, payload: { key: deliveryKey } });
            expect(granted.payload?.title).not.toBe("Bank");
            expect(granted.payload?.description).toBeUndefined();
            cls.init(() => forwarder.reportResult(deliveryKey, "profileA"));
            expect(ledgerRow(notification, noteId))
                .toMatchObject({ status: "sent", isPublicOnly: 1 });
        });

    it("announces again once the grants of claims that failed here are released", async () => {
        await forwarder.start();
        const noteId = createFrontendChannel();
        await enableScript(noteId);
        const notification = raise({ id: "unwritten" });
        const deliveryKey = getDeliveryKey(notification.id, notification.raisedAt, noteId);
        await vi.advanceTimersByTimeAsync(SECOND);

        // Each claim whose grant cannot be written puts the next announcement further off.
        port.isWriteFailing = true;
        expect((await forwarder.claim(deliveryKey, "profileA")).granted).toBe(false);
        expect((await forwarder.claim(deliveryKey, "profileB")).granted).toBe(false);
        expect(ledgerRow(notification, noteId).nextAttemptAt)
            .toBe(formatUtcDateTime(Date.now() + 5 * MINUTE));

        // So does a release of their grants that cannot be written.
        await vi.advanceTimersByTimeAsync(5 * MINUTE);
        expect(announcementsOf(deliveryKey)).toBe(1);
        expect(ledgerRow(notification, noteId).nextAttemptAt)
            .toBe(formatUtcDateTime(Date.now() + 5 * MINUTE));

        port.isWriteFailing = false;
        await vi.advanceTimersByTimeAsync(5 * MINUTE);
        expect(announcementsOf(deliveryKey)).toBe(2);
        expect((await forwarder.claim(deliveryKey, "profileA")).granted).toBe(true);
    });

    it("announces a minute after a stop that overtook the release of failed claims", async () => {
        await forwarder.start();
        const noteId = createFrontendChannel();
        await enableScript(noteId);
        const notification = raise({ id: "stopped-release" });
        const deliveryKey = getDeliveryKey(notification.id, notification.raisedAt, noteId);
        await vi.advanceTimersByTimeAsync(SECOND);
        port.isWriteFailing = true;
        await forwarder.claim(deliveryKey, "profileA");
        await forwarder.claim(deliveryKey, "profileB");
        port.isWriteFailing = false;
        vi.spyOn(port, "write").mockImplementationOnce(async () => {
            forwarder.stop();
            throw new Error("disk full");
        });

        await vi.advanceTimersByTimeAsync(5 * MINUTE);
        expect(ledgerRow(notification, noteId).nextAttemptAt)
            .toBe(formatUtcDateTime(Date.now() + MINUTE));
        await restart();
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(announcementsOf(deliveryKey)).toBe(2);
    });

    it("releases the grant of a bundle that cannot be built, and announces again", async () => {
        await forwarder.start();
        const noteId = createScriptChannel("text/jsx", "export default () => <div;");
        await enableScript(noteId);
        const notification = raise({ id: "unbuildable" });
        const deliveryKey = getDeliveryKey(notification.id, notification.raisedAt, noteId);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(await forwarder.claim(deliveryKey, "profileA")).toEqual({ granted: false });
        expect(recordState().entries.get(deliveryKey)?.grants.map(({ profileId }) => profileId))
            .toEqual([ "profileA" ]);

        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(recordState().entries.get(deliveryKey)?.grants).toEqual([]);
        expect(announcementsOf(deliveryKey)).toBe(2);
        expect(await forwarder.sendTest(noteId)).toMatchObject({ code: "script-error" });
    });
});

describe("a delivery that the gate of its producer holds", () => {
    it("waits without holding its channel, and goes on with the same delivery once released",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
            heldIds.add("held");
            const held = raise({ id: "held", title: "held" });
            raise({ id: "next", title: "next" });
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(sentTitles()).toEqual([ "next" ]);
            expect(ledgerRow(held)).toMatchObject({ status: "waiting", attempts: 0 });

            // The timer waits for its longest time, not for the held delivery.
            const reads = countOpenDeliveryReads();
            await vi.advanceTimersByTimeAsync(30 * MINUTE);
            expect(reads.count).toBe(0);

            heldIds.clear();
            forwarder.onReleased();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(sends.map(({ payload, delivery }) => [ payload.title, delivery.attempt ]))
                .toEqual([ [ "next", 1 ], [ "held", 1 ] ]);
            expect(ledgerRow(held)).toMatchObject({ status: "sent", attempts: 1 });
        });

    it("ends at its deadline, and skips once released what was marked under a grace time",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 60, protectedNotes: "none" });
            heldIds.add("marked");
            heldIds.add("expiring");
            const marked = raise({ id: "marked" });
            const expiring = raise({ id: "expiring" });
            await vi.advanceTimersByTimeAsync(2 * MINUTE);
            markRead(marked);
            heldIds.delete("marked");
            forwarder.onReleased();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(ledgerRow(marked)).toMatchObject({ status: "skipped", reason: "marked" });

            await vi.advanceTimersByTimeAsync(23 * HOUR);
            expect(ledgerRow(expiring)).toMatchObject({ status: "expired" });
            expect(sends).toHaveLength(0);
        });

    it("announces a frontend delivery once released, and refuses its claims while held",
        async () => {
            await forwarder.start();
            const noteId = createFrontendChannel();
            await enableScript(noteId);
            heldIds.add("frontend");
            const notification = raise({ id: "frontend" });
            const deliveryKey = getDeliveryKey(notification.id, notification.raisedAt, noteId);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(announcementsOf(deliveryKey)).toBe(0);

            heldIds.clear();
            forwarder.onReleased();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(announcementsOf(deliveryKey)).toBe(1);

            // Held again once announced: no claim is granted, and no announcement follows.
            heldIds.add("frontend");
            expect((await forwarder.claim(deliveryKey, "profileA")).granted).toBe(false);
            await vi.advanceTimersByTimeAsync(10 * MINUTE);
            expect(announcementsOf(deliveryKey)).toBe(1);
            heldIds.clear();
            forwarder.onReleased();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(announcementsOf(deliveryKey)).toBe(2);
            expect((await forwarder.claim(deliveryKey, "profileA")).granted).toBe(true);
        });

    it("announces once released a delivery held while the grant of a failed claim was released",
        async () => {
            await forwarder.start();
            const noteId = createFrontendChannel();
            await enableScript(noteId);
            const notification = raise({ id: "raced" });
            const deliveryKey = getDeliveryKey(notification.id, notification.raisedAt, noteId);
            await vi.advanceTimersByTimeAsync(SECOND);
            port.isWriteFailing = true;
            expect((await forwarder.claim(deliveryKey, "profileA")).granted).toBe(false);
            port.isWriteFailing = false;
            // The hold begins while the release of the failed grant is written.
            const write = port.write.bind(port);
            vi.spyOn(port, "write").mockImplementationOnce(async (text) => {
                heldIds.add("raced");
                return write(text);
            });

            await vi.advanceTimersByTimeAsync(MINUTE);
            expect(announcementsOf(deliveryKey)).toBe(1);
            heldIds.clear();
            forwarder.onReleased();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(announcementsOf(deliveryKey)).toBe(2);
        });

    it("holds nothing on a forwarder without a gate", async () => {
        forwarder = makeForwarder(false);
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        heldIds.add("ungated");
        raise({ id: "ungated", title: "ungated" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sentTitles()).toEqual([ "ungated" ]);
    });
});

describe("failures that end or defer a delivery", () => {
    it("ends a delivery at a failure that no retry mends, with its SMTP status", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        sendImpl = () => Promise.reject(new ChannelSendError("smtp",
            { smtpStatus: "550 5.1.1", isPermanent: true }));
        const notification = raise({ id: "permanent" });

        await vi.advanceTimersByTimeAsync(2 * HOUR);
        expect(sends).toHaveLength(1);
        expect(ledgerRow(notification))
            .toMatchObject({ status: "failed", reason: "smtp", attempts: 1 });
        expect(getStatus(CHANNEL))
            .toMatchObject({ lastErrorCode: "smtp", lastSmtpStatus: "550 5.1.1" });
        expect(getStatus(CHANNEL)?.lastHttpStatus).toBeUndefined();
    });

    it("holds the channel after a deferred attempt, which writes nothing to its delivery",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 60, protectedNotes: "none" }, "spechandoff");
            handoffImpl = () => Promise.reject(new ChannelSendError("network",
                { isDeferred: true, retryAfterMs: 5 * MINUTE }));
            const notification = raise({ id: "deferred" });

            await vi.advanceTimersByTimeAsync(61 * SECOND);
            expect(sends).toHaveLength(1);
            expect(ledgerRow(notification))
                .toMatchObject({ status: "waiting", attempts: 0, nextAttemptAt: null });
            expect(getStatus(CHANNEL)?.lastErrorCode).toBe("network");
            await vi.advanceTimersByTimeAsync(4 * MINUTE);
            expect(sends).toHaveLength(1);
            await vi.advanceTimersByTimeAsync(MINUTE);
            expect(sends).toHaveLength(2);

            // No attempt is counted, so a mark still skips the delivery.
            markRead(notification);
            await vi.advanceTimersByTimeAsync(6 * MINUTE);
            expect(sends).toHaveLength(2);
            expect(ledgerRow(notification)).toMatchObject({ status: "skipped", reason: "marked" });
        });

    it("keeps the count and the time of a retry that defers, and ends it at its deadline",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
            let calls = 0;
            handoffImpl = async (request) => {
                calls++;
                if (calls === 1) {
                    await handOff(request);
                    throw new ChannelSendError("network");
                }
                throw new ChannelSendError("limit",
                    { isDeferred: true, retryAfterMs: calls === 2 ? undefined : HOUR });
            };
            const notification = raise({ id: "retry-deferred" });

            await vi.advanceTimersByTimeAsync(SECOND);
            const counted = ledgerRow(notification);
            expect(counted).toMatchObject({ status: "waiting", attempts: 1, reason: "network" });
            await vi.advanceTimersByTimeAsync(MINUTE);
            expect(calls).toBe(2);
            expect(ledgerRow(notification)).toEqual(counted);
            // A minute at least, though the type asked for no wait.
            await vi.advanceTimersByTimeAsync(MINUTE - 2 * SECOND);
            expect(calls).toBe(2);
            await vi.advanceTimersByTimeAsync(3 * SECOND);
            expect(calls).toBe(3);

            await vi.advanceTimersByTimeAsync(24 * HOUR);
            expect(ledgerRow(notification)).toMatchObject({ status: "expired", attempts: 1 });
        });

    it("counts a deferred failure of a type that counts its attempts at the start", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        sendImpl = () => Promise.reject(new ChannelSendError("network", { isDeferred: true }));
        const notification = raise({ id: "counted-deferral" });

        await vi.advanceTimersByTimeAsync(SECOND);
        expect(ledgerRow(notification)).toMatchObject({ attempts: 1, reason: "network" });
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(sends).toHaveLength(2);
    });

    it("fails what a type that is not available sends, and answers disabled for a broken one",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
            const isAvailable = vi.spyOn(SPEC_TYPE, "isAvailable").mockReturnValue(false);
            raise({ id: "unavailable" });
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(deliveries())
                .toEqual([ { status: "failed", reason: "policy", channelId: CHANNEL } ]);
            expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "policy" });

            const logError = vi.spyOn(getLog(), "error").mockImplementation(() => undefined);
            isAvailable.mockImplementation(() => {
                throw new Error("broken");
            });
            expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "disabled" });
            expect(logError)
                .toHaveBeenCalledWith("Notification channel task test failed: internal.");
            expect(sends).toEqual([]);
        });
});

describe("the handoff of an attempt", () => {
    it("counts an attempt at its handoff, with the time that a retry gets", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
        const connecting = gate();
        const sending = gate();
        handoffImpl = async (request) => {
            await connecting.promise;
            await handOff(request);
            await sending.promise;
        };
        const notification = raise({ id: "counted" });

        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(1);
        expect(ledgerRow(notification)).toMatchObject({ attempts: 0, nextAttemptAt: null });
        connecting.open();
        await vi.advanceTimersByTimeAsync(0);
        expect(handed).toEqual([ CHANNEL ]);
        expect(ledgerRow(notification)).toMatchObject({
            attempts: 1, nextAttemptAt: formatUtcDateTime(Date.now() + MINUTE)
        });
        sending.open();
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 1 });
    });

    it("refuses the handoff after a mark, a new address or a disabling, sending nothing",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 60, protectedNotes: "none" }, "spechandoff");
            const connections: (() => void)[] = [];
            const refusals: unknown[] = [];
            handoffImpl = async (request) => {
                await new Promise<void>((resolve) => connections.push(resolve));
                try {
                    await handOff(request);
                } catch (e) {
                    refusals.push(e);
                    // The first resolves after the refusal, which is still its outcome.
                    if (refusals.length > 1) {
                        throw e;
                    }
                }
            };

            const read = raise({ id: "read" });
            await vi.advanceTimersByTimeAsync(61 * SECOND);
            markRead(read);
            connections.shift()?.();
            await vi.advanceTimersByTimeAsync(0);
            expect(ledgerRow(read))
                .toMatchObject({ status: "skipped", reason: "marked", attempts: 0 });

            const moved = raise({ id: "moved" });
            await vi.advanceTimersByTimeAsync(61 * SECOND);
            address = addressOf("conf2");
            connections.shift()?.();
            await vi.advanceTimersByTimeAsync(0);
            expect(ledgerRow(moved))
                .toMatchObject({ status: "skipped", reason: "address", attempts: 0 });
            address = addressOf("conf1");

            const disabled = raise({ id: "disabled" });
            await vi.advanceTimersByTimeAsync(61 * SECOND);
            await disable();
            connections.shift()?.();
            await vi.advanceTimersByTimeAsync(0);
            expect(ledgerRow(disabled))
                .toMatchObject({ status: "skipped", reason: "disabled", attempts: 0 });

            expect(sends).toHaveLength(3);
            expect(handed).toEqual([]);
            expect(refusals.map((e) => e instanceof ChannelHandoffRefusal))
                .toEqual([ true, true, true ]);
        });

    it("waits uncounted at a pause for a rollback before the handoff, and sends after it",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
            const connecting = gate();
            handoffImpl = async (request) => {
                await connecting.promise;
                await handOff(request);
            };
            const notification = raise({ id: "rolled-back" });

            await vi.advanceTimersByTimeAsync(SECOND);
            forwarder.onSyncLogin(getEntityChangeMark() + 100);
            connecting.open();
            await vi.advanceTimersByTimeAsync(10 * MINUTE);
            expect(handed).toEqual([]);
            expect(sends).toHaveLength(1);
            expect(ledgerRow(notification)).toMatchObject({ status: "waiting", attempts: 0 });

            await forwarder.resume(true);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(handed).toEqual([ CHANNEL ]);
            expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 1 });
        });

    it("records an attempt past its handoff when a pause begins, and starts no other",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
            const sending = gate();
            handoffImpl = async (request) => {
                await handOff(request);
                await sending.promise;
            };
            const first = raise({ id: "first" });
            const second = raise({ id: "second" });

            await vi.advanceTimersByTimeAsync(SECOND);
            expect(handed).toEqual([ CHANNEL ]);
            forwarder.onSyncLogin(getEntityChangeMark() + 100);
            sending.open();
            await vi.advanceTimersByTimeAsync(10 * MINUTE);
            expect(ledgerRow(first)).toMatchObject({ status: "sent", attempts: 1 });
            expect(ledgerRow(second)).toMatchObject({ status: "waiting", attempts: 0 });
            expect(sends).toHaveLength(1);

            await forwarder.resume(true);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(ledgerRow(second)).toMatchObject({ status: "sent", attempts: 1 });
        });

    it("sends the public text alone when the notification became sensitive before the handoff",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "public" }, "spechandoff");
            const connections: (() => void)[] = [];
            const handedPayloads: NotificationChannelPayload[] = [];
            handoffImpl = async (request) => {
                await new Promise<void>((resolve) => connections.push(resolve));
                await handOff(request);
                handedPayloads.push(request.payload);
            };
            const notification = raise({ id: "turning", title: "Bank", description: "Balance" });

            await vi.advanceTimersByTimeAsync(SECOND);
            expect(sends.map(({ payload }) => payload.title)).toEqual([ "Bank" ]);
            cls.init(() => getNotificationService().update("turning", { sensitive: true },
                BUILT_IN));
            connections.shift()?.();
            // The refusal makes the delivery due again at once, with the public text alone.
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(sends).toHaveLength(2);
            connections.shift()?.();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(handedPayloads).toEqual([ {
                key: getDeliveryKey(notification.id, notification.raisedAt, CHANNEL),
                title: t("notifications.payload-title-general"),
                category: "general",
                attentionLevel: "high",
                raisedAt: notification.raisedAt
            } ]);
            expect(ledgerRow(notification))
                .toMatchObject({ status: "sent", isPublicOnly: 1, attempts: 1 });
        });

    it("refuses the handoff in a newer generation of the channel, and tries again at once",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
            const connections: (() => void)[] = [];
            handoffImpl = async (request) => {
                await new Promise<void>((resolve) => connections.push(resolve));
                await handOff(request);
            };
            const notification = raise({ id: "regenerated" });

            await vi.advanceTimersByTimeAsync(SECOND);
            notifyAddressChanged(CHANNEL);
            connections.shift()?.();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(sends.map(({ delivery }) => delivery.generation)).toEqual([ 0, 1 ]);
            expect(getChannelGeneration(CHANNEL)).toBe(1);
            expect(ledgerRow(notification)).toMatchObject({ status: "waiting", attempts: 0 });
            connections.shift()?.();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(handed).toEqual([ CHANNEL ]);
            expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 1 });
        });

    it("answers the check that refused the handoff of a test send, never sent", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
        const connections: (() => void)[] = [];
        handoffImpl = async (request) => {
            await new Promise<void>((resolve) => connections.push(resolve));
            try {
                await handOff(request);
            } catch {
                // A type that resolves after the refusal, which is still the answer.
            }
        };

        const disabled = forwarder.sendTest(CHANNEL);
        await vi.advanceTimersByTimeAsync(0);
        await disable();
        connections.shift()?.();
        expect(await disabled).toEqual({ code: "disabled" });

        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
        const moved = forwarder.sendTest(CHANNEL);
        await vi.advanceTimersByTimeAsync(0);
        // A new recipient, which the record follows: the test began with the old one.
        address = addressOf("conf2");
        notifyAddressChanged(CHANNEL);
        connections.shift()?.();
        expect(await moved).toEqual({ code: "address" });

        const sent = forwarder.sendTest(CHANNEL);
        await vi.advanceTimersByTimeAsync(0);
        connections.shift()?.();
        expect(await sent).toEqual({ code: "sent" });
        expect(handed).toEqual([ CHANNEL ]);
        expect(deliveries()).toEqual([]);
    });

    it("answers the status of a failed test send", async () => {
        await forwarder.start();
        await enable();
        // A test send tells its type that it is one, for the limits that a type keeps of tests.
        expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "sent" });
        expect(sends.at(-1)?.delivery.isTest).toBe(true);
        sendImpl = () => Promise.reject(new ChannelSendError("http", { httpStatus: 500 }));
        expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "http", httpStatus: 500 });
        sendImpl = () => Promise.reject(new ChannelSendError("smtp", { smtpStatus: "554 5.7.1" }));
        expect(await forwarder.sendTest(CHANNEL))
            .toEqual({ code: "smtp", smtpStatus: "554 5.7.1" });
        // A failure that is no code of a channel shows nothing of its message.
        sendImpl = () => Promise.reject(new Error("the text of the receiver"));
        expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "network" });
    });

    it("answers timeout for a test send past its time, and a script's late rejection", async () => {
        await forwarder.start();
        await enable();
        const stalled = gate();
        sendImpl = ({ delivery }) => {
            delivery.signal.addEventListener("abort", () => stalled.fail(new Error("aborted")));
            return stalled.promise;
        };
        const late = forwarder.sendTest(CHANNEL);
        await vi.advanceTimersByTimeAsync(30 * SECOND);
        expect(await late).toEqual({ code: "timeout" });

        const isScriptingEnabled = config.Security.backendScriptingEnabled;
        config.Security.backendScriptingEnabled = true;
        try {
            const noteId = createScriptChannel("application/javascript;env=backend",
                "return Promise.reject(\"refused later\");");
            await enableScript(noteId);
            expect(await forwarder.sendTest(noteId))
                .toEqual({ code: "script-error", diagnostic: "refused later" });
        } finally {
            config.Security.backendScriptingEnabled = isScriptingEnabled;
        }
    });
});

describe("the end that the record holds", () => {
    it("ends a delivery as the record holds it, before its deadline and its notification",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 600, protectedNotes: "none" });
            const sent = raise({ id: "sent" });
            const sentPublic = raise({ id: "sent-public" });
            const skipped = raise({ id: "skipped" });
            const erased = raise({ id: "erased" });
            await recordEnd(sent, "sent");
            await recordEnd(sentPublic, "sent", true);
            await recordEnd(skipped, "skipped");
            await recordEnd(erased, "sent");
            cls.init(() => getNotificationService().dismissById(erased.id));

            await vi.advanceTimersByTimeAsync(11 * MINUTE);
            expect(sends).toEqual([]);
            expect(ledgerRow(sent)).toMatchObject({ status: "sent", isPublicOnly: 0 });
            expect(ledgerRow(sentPublic)).toMatchObject({ status: "sent", isPublicOnly: 1 });
            expect(ledgerRow(skipped)).toMatchObject({ status: "skipped", reason: "resume" });
            expect(ledgerRow(erased)).toMatchObject({ status: "sent" });
            expect(getStatus(CHANNEL)?.counts)
                .toMatchObject({ sent: 3, sentPublic: 1, skipped: 1 });
        });

    it("ends as sent what the record holds as sent at a resume, sending or skipping",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 600, protectedNotes: "none" });
            const sentSkip = raise({ id: "sent-skip" });
            const due = raise({ id: "due" });
            await recordEnd(sentSkip, "sent", true);
            await forwarder.pauseFor("restore");
            await forwarder.resume(false);
            expect(ledgerRow(sentSkip)).toMatchObject({ status: "sent", isPublicOnly: 1 });
            expect(ledgerRow(due)).toMatchObject({ status: "skipped", reason: "resume" });

            const sentSend = raise({ id: "sent-send" });
            await recordEnd(sentSend, "sent");
            await forwarder.pauseFor("restore");
            await forwarder.resume(true);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(ledgerRow(sentSend)).toMatchObject({ status: "sent" });
            expect(sends).toEqual([]);
        });
});

describe("an attempt that the process lost", () => {
    it("skips by a mark a first attempt lost before its handoff", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 60, protectedNotes: "none" }, "spechandoff");
        handoffImpl = () => new Promise(() => undefined);
        const notification = raise({ id: "lost-early" });
        await vi.advanceTimersByTimeAsync(61 * SECOND);
        expect(sends).toHaveLength(1);

        await restart();
        handoffImpl = handOff;
        markRead(notification);
        await vi.advanceTimersByTimeAsync(10 * MINUTE);
        expect(sends).toHaveLength(1);
        expect(ledgerRow(notification))
            .toMatchObject({ status: "skipped", reason: "marked", attempts: 0 });
    });

    it("retries after a minute an attempt lost after its handoff", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
        handoffImpl = async (request) => {
            await handOff(request);
            await new Promise(() => undefined);
        };
        const notification = raise({ id: "lost-late" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(ledgerRow(notification)).toMatchObject({ status: "waiting", attempts: 1 });

        await restart();
        handoffImpl = handOff;
        await vi.advanceTimersByTimeAsync(58 * SECOND);
        expect(sends).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(sends.map(({ delivery }) => delivery.attempt)).toEqual([ 1, 2 ]);
        expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 2 });
    });

    it("ends one lost at its last attempt as failed, or as sent where the record holds that",
        async () => {
            await forwarder.start();
            await enable("specLost", { graceTime: 0, protectedNotes: "none" }, "spechandoff");
            await enable("specSent", { graceTime: 0, protectedNotes: "none" }, "spechandoff");
            handoffImpl = async (request) => {
                await handOff(request);
                if (request.delivery.attempt < 4) {
                    throw new ChannelSendError("network");
                }
                await new Promise(() => undefined);
            };
            const notification = raise({ id: "lost-last" });
            await vi.advanceTimersByTimeAsync(37 * MINUTE);
            expect(sends).toHaveLength(8);
            expect(ledgerRow(notification, "specLost"))
                .toMatchObject({ status: "waiting", attempts: 4, nextAttemptAt: null });

            // A crash, then the record has the end of one delivery, and a day passes.
            forwarder.stop();
            const state = recordState();
            const entry = getEntry(state,
                getDeliveryKey(notification.id, notification.raisedAt, "specSent"), Date.now());
            entry.endedAtMs = Date.now();
            entry.endedAs = "sent";
            port.text = serializeState(state);
            vi.setSystemTime(Date.now() + 24 * HOUR);
            forwarder = makeForwarder();
            await forwarder.start();
            await vi.advanceTimersByTimeAsync(SECOND);

            expect(sends).toHaveLength(8);
            expect(ledgerRow(notification, "specLost"))
                .toMatchObject({ status: "failed", reason: "timeout", attempts: 4 });
            expect(ledgerRow(notification, "specSent")).toMatchObject({ status: "sent" });
        });
});

describe("the lifetime of a start", () => {
    it("gives no handoff to an attempt of a lifetime that a stop ended", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
        const connecting = gate();
        const refusals: unknown[] = [];
        handoffImpl = async (request) => {
            await connecting.promise;
            try {
                await handOff(request);
            } catch (e) {
                refusals.push(e);
                throw e;
            }
        };
        const notification = raise({ id: "stopped-early" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(1);

        forwarder.stop();
        await forwarder.start();
        connecting.open();
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(2);
        expect(refusals.map((e) => e instanceof ChannelHandoffRefusal)).toEqual([ true ]);
        expect(handed).toEqual([ CHANNEL ]);
        expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 1 });
    });

    it("writes nothing of a late completion from before a stop, after the next start",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
            const completions: ReturnType<typeof gate>[] = [];
            handoffImpl = async (request) => {
                await handOff(request);
                const completion = gate();
                completions.push(completion);
                await completion.promise;
            };
            const notification = raise({ id: "late" });
            const key = getDeliveryKey(notification.id, notification.raisedAt, CHANNEL);
            await vi.advanceTimersByTimeAsync(SECOND);
            forwarder.stop();
            await forwarder.start();
            // The retry of the new start runs when the old attempt ends.
            await vi.advanceTimersByTimeAsync(MINUTE);
            expect(completions).toHaveLength(2);
            const status = getStatus(CHANNEL);

            completions[0].open();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(ledgerRow(notification)).toMatchObject({ status: "waiting", attempts: 2 });
            expect(recordState().entries.get(key)?.endedAtMs).toBeUndefined();
            expect(getStatus(CHANNEL)).toEqual(status);
            expect(forwarder.getRunningSince(CHANNEL)).not.toBeNull();

            completions[1].open();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 2 });
        });

    it("lets a step of an old attempt that waits in the record's queue change nothing",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
            port.isWriteHeld = true;
            const blocker = forwarder.record.run(() => undefined);
            const notification = raise({ id: "queued" });
            const key = getDeliveryKey(notification.id, notification.raisedAt, CHANNEL);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(handed).toEqual([ CHANNEL ]);
            expect(port.heldWrites).toHaveLength(1);

            forwarder.stop();
            const starting = forwarder.start();
            port.isWriteHeld = false;
            port.heldWrites[0]();
            await blocker;
            await starting;
            expect(recordState().entries.get(key)?.endedAtMs).toBeUndefined();
            expect(ledgerRow(notification)).toMatchObject({ status: "waiting", attempts: 1 });

            // The mail can have gone out, so it goes out again: at least once.
            await vi.advanceTimersByTimeAsync(MINUTE);
            expect(handed).toEqual([ CHANNEL, CHANNEL ]);
            expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 2 });
        });

    it("finishes a write of a sent end that began before the stop, which the start reads",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
            port.isWriteHeld = true;
            const notification = raise({ id: "written" });
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(port.heldWrites).toHaveLength(1);

            forwarder.stop();
            const starting = forwarder.start();
            port.isWriteHeld = false;
            port.heldWrites[0]();
            await starting;
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(handed).toEqual([ CHANNEL ]);
            expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 1 });
        });

    it("starts once, and arms nothing when a stop overtakes its start", async () => {
        const reads = vi.spyOn(port, "read");
        await forwarder.start();
        await forwarder.start();
        expect(reads).toHaveBeenCalledTimes(1);
        forwarder.stop();
        const timers = vi.getTimerCount();

        // A stop before the record is read, then one while the start writes it.
        const unread = forwarder.start();
        forwarder.stop();
        await unread;
        expect(reads).toHaveBeenCalledTimes(1);
        port.isWriteHeld = true;
        const unwritten = forwarder.start();
        await vi.advanceTimersByTimeAsync(0);
        forwarder.stop();
        port.isWriteHeld = false;
        port.heldWrites[0]();
        await unwritten;
        expect(reads).toHaveBeenCalledTimes(2);
        expect(vi.getTimerCount()).toBe(timers);
    });
});

describe("the generation of a channel and its hold", () => {
    it("keeps a late failure of an older generation to its delivery", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        const completion = gate();
        sendImpl = () => completion.promise;
        const notification = raise({ id: "old-generation" });
        await vi.advanceTimersByTimeAsync(SECOND);

        // The user mends the settings while the attempt runs.
        notifyAddressChanged(CHANNEL);
        completion.fail(new ChannelSendError("auth",
            { smtpStatus: "535 5.7.8", retryAfterMs: HOUR }));
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(ledgerRow(notification))
            .toMatchObject({ status: "waiting", attempts: 1, reason: "auth" });
        expect(getStatus(CHANNEL)?.lastErrorCode).toBeUndefined();
        expect(notices.shown.has(`trilium:channel:${CHANNEL}:failing`)).toBe(false);

        sendImpl = async () => undefined;
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 2 });
    });

    it("tries again at once a deferred attempt of an older generation", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
        const completion = gate();
        handoffImpl = async (request) => {
            if (sends.length === 1) {
                await completion.promise;
            }
            await handOff(request);
        };
        const notification = raise({ id: "old-deferral" });
        await vi.advanceTimersByTimeAsync(SECOND);

        notifyAddressChanged(CHANNEL);
        completion.fail(new ChannelSendError("network",
            { isDeferred: true, retryAfterMs: HOUR }));
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(2);
        expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 1 });
    });

    it("ends a hold at a change of the settings, and keeps the time of a retry", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
        handoffImpl = () => Promise.reject(new ChannelSendError("auth",
            { isDeferred: true, retryAfterMs: HOUR }));
        const held = raise({ id: "held" });
        await vi.advanceTimersByTimeAsync(10 * MINUTE);
        expect(sends).toHaveLength(1);

        handoffImpl = handOff;
        notifyAddressChanged(CHANNEL);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(ledgerRow(held)).toMatchObject({ status: "sent", attempts: 1 });

        // A delivery whose own retry lies ahead keeps its time.
        handoffImpl = async (request) => {
            await handOff(request);
            throw new ChannelSendError("network");
        };
        const retried = raise({ id: "retried" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(3);
        notifyAddressChanged(CHANNEL);
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(sends).toHaveLength(3);
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(sends).toHaveLength(4);
        expect(ledgerRow(retried)).toMatchObject({ attempts: 2 });
    });

    it("makes deliveries wait while the address is unknown, and keeps the channel's record",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
            address = "unknown";
            const notification = raise({ id: "locked" });
            await vi.advanceTimersByTimeAsync(HOUR);
            await restart();
            await vi.advanceTimersByTimeAsync(HOUR);

            expect(sends).toHaveLength(0);
            expect(ledgerRow(notification)).toMatchObject({ status: "waiting", attempts: 0 });
            expect(getDefinition(CHANNEL)?.configurationId).toBe("conf1");
            expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "secret" });

            // A read of the address ends the wait at once.
            address = addressOf("conf1");
            notifyAddressChanged(CHANNEL);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 1 });
        });
});

describe("the notices of address, failure and replacement", () => {
    it("says when an enabled built-in channel has no address here", async () => {
        await forwarder.start();
        const noticeId = `trilium:channel:${CHANNEL}:address`;
        address = null;
        await enable();
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(notices.shown.has(noticeId)).toBe(true);
        expect(notices.raised.find(({ id }) => id === noticeId)).toMatchObject({
            title: t("notifications.channel-stopped-title"),
            description: t("notifications.channel-address-description", { title: "Pager" })
        });

        // While the address is unknown, the notice stays as it is.
        address = "unknown";
        notifyAddressChanged(CHANNEL);
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(notices.shown.has(noticeId)).toBe(true);

        address = addressOf("conf1");
        notifyAddressChanged(CHANNEL);
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(notices.shown.has(noticeId)).toBe(false);

        address = null;
        await disable();
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(notices.shown.has(noticeId)).toBe(false);
    });

    it("says at once that a channel fails to sign in, until a delivery is sent", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        const noticeId = `trilium:channel:${CHANNEL}:failing`;
        sendImpl = () => Promise.reject(new ChannelSendError("auth", { smtpStatus: "535 5.7.8" }));
        raise({ id: "refused" });

        await vi.advanceTimersByTimeAsync(SECOND);
        expect(notices.raised.find(({ id }) => id === noticeId)).toMatchObject({
            title: t("notifications.channel-failing-title"),
            description: t("notifications.channel-failing-description")
        });
        expect(getStatus(CHANNEL))
            .toMatchObject({ lastErrorCode: "auth", lastSmtpStatus: "535 5.7.8" });

        sendImpl = async () => undefined;
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(notices.shown.has(noticeId)).toBe(false);
        expect(getStatus(CHANNEL)?.lastSmtpStatus).toBeUndefined();
        expect(getStatus(CHANNEL)?.lastErrorCode).toBeUndefined();
    });

    it("says that a channel fails after an hour of failed tries, without a further try",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
            const noticeId = `trilium:channel:${CHANNEL}:failing`;
            sendImpl = () => Promise.reject(new ChannelSendError("network"));
            raise({ id: "unreachable" });

            await vi.advanceTimersByTimeAsync(59 * MINUTE);
            expect(sends).toHaveLength(4);
            expect(notices.shown.has(noticeId)).toBe(false);
            await vi.advanceTimersByTimeAsync(2 * MINUTE);
            expect(sends).toHaveLength(4);
            expect(notices.shown.has(noticeId)).toBe(true);

            // A change of the settings ends it.
            notifyAddressChanged(CHANNEL);
            expect(notices.shown.has(noticeId)).toBe(false);
        });

    it("says that a channel fails when its type knows that it cannot sign in", async () => {
        SPEC_TYPE.getProblem = () => "auth";
        await forwarder.start();
        await enable();
        const noticeId = `trilium:channel:${CHANNEL}:failing`;
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(notices.shown.has(noticeId)).toBe(true);

        SPEC_TYPE.getProblem = () => null;
        notifyAddressChanged(CHANNEL);
        expect(notices.shown.has(noticeId)).toBe(false);
    });

    it("says that the destination of an enabled built-in channel was replaced", async () => {
        await forwarder.start();
        await enable();
        cls.init(() => writeDefinition("specIdle", {
            v: 1, type: "spechook", title: "Idle", config: {}, configurationId: "conf1"
        }));

        notifyAddressChanged(CHANNEL);
        notifyAddressChanged("specIdle", { isReplaced: true });
        expect(notices.raised).toEqual([]);

        notifyAddressChanged(CHANNEL, { isReplaced: true });
        notifyAddressChanged(CHANNEL, { isReplaced: true });
        expect(notices.raised).toEqual([ {
            id: `trilium:channel:${CHANNEL}:replaced`,
            title: t("notifications.channel-replaced-title"),
            description: t("notifications.channel-replaced-description", { title: "Pager" }),
            link: "#root/_hidden/_options/_optionsNotifications",
            category: "security"
        } ]);
    });

    it("tells the type of a deleted channel to forget it once a start, also through sync",
        async () => {
            const forget = vi.fn();
            SPEC_TYPE.forget = forget;
            await forwarder.start();
            await enable();
            cls.init(() => writeDefinition(CHANNEL, {
                v: 1, type: "spechook", title: "Pager", config: {}, isDeleted: true
            }));
            await vi.advanceTimersByTimeAsync(2 * SECOND);
            expect(forget.mock.calls).toEqual([ [ CHANNEL ] ]);

            await pushDefinition("specSynced", {
                v: 1, type: "spechook", title: "Synced", config: {}, isDeleted: true
            });
            await vi.advanceTimersByTimeAsync(2 * SECOND);
            expect(forget.mock.calls).toEqual([ [ CHANNEL ], [ "specSynced" ] ]);

            await restart();
            await vi.advanceTimersByTimeAsync(2 * SECOND);
            expect(forget).toHaveBeenCalledTimes(4);
        });

    it("raises a notice again only an hour after its newest one", async () => {
        await forwarder.start();
        await enable();
        const noticeId = `trilium:channel:${CHANNEL}:disabled`;
        // The user dismissed one that was raised ten minutes ago.
        notices.newest.set(noticeId, Date.now() - 10 * MINUTE);
        await disable();
        expect(notices.raised).toEqual([]);

        await vi.advanceTimersByTimeAsync(HOUR);
        await enable();
        await disable();
        expect(notices.raised.map(({ id }) => id)).toEqual([ noticeId ]);
    });

    it("logs by its code a configuration ID that the record refuses, and keeps the definition",
        async () => {
            await forwarder.start();
            await enable();
            const logError = vi.spyOn(getLog(), "error").mockImplementation(() => undefined);
            vi.spyOn(console, "warn").mockImplementation(() => undefined);
            address = addressOf("not a token");
            notifyAddressChanged(CHANNEL);
            expect(logError).toHaveBeenCalledWith(
                "Notification channel task address failed: invalid-content.");
            expect(getDefinition(CHANNEL)?.configurationId).toBe("conf1");
        });
});

describe("the edges of a handoff", () => {
    it("takes no handoff of a type that counts its attempts at the start", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        sendImpl = async (request) => {
            request.delivery.startHandoff();
        };
        const notification = raise({ id: "start-counted" });

        await vi.advanceTimersByTimeAsync(SECOND);
        expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 1 });
        expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "sent" });
    });

    it("runs the checks of a handoff once, however often the type asks for it", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 60, protectedNotes: "none" }, "spechandoff");
        const notification = raise({ id: "twice" });
        handoffImpl = async (request) => {
            await handOff(request);
            // A mark after the first handoff skips nothing: the attempt was counted.
            markRead(notification);
            await handOff(request);
        };
        await vi.advanceTimersByTimeAsync(61 * SECOND);
        expect(handed).toEqual([ CHANNEL, CHANNEL ]);
        expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 1 });

        handoffImpl = async (request) => {
            await handOff(request);
            await disable();
            await handOff(request);
        };
        expect(await forwarder.sendTest(CHANNEL)).toEqual({ code: "sent" });
    });

    it("answers the refusal of a test's handoff when the type rejects with it", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
        const connecting = gate();
        handoffImpl = async (request) => {
            await connecting.promise;
            await handOff(request);
        };

        const test = forwarder.sendTest(CHANNEL);
        await vi.advanceTimersByTimeAsync(0);
        await disable();
        connecting.open();
        expect(await test).toEqual({ code: "disabled" });
        expect(handed).toEqual([]);
    });

    it("answers timeout for a test whose handoff comes after a stop, disabled for a broken one",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
            const stopping = gate();
            handoffImpl = async (request) => {
                await stopping.promise;
                await handOff(request);
            };
            const stopped = forwarder.sendTest(CHANNEL);
            await vi.advanceTimersByTimeAsync(0);
            forwarder.stop();
            stopping.open();
            expect(await stopped).toEqual({ code: "timeout" });

            await forwarder.start();
            const breaking = gate();
            handoffImpl = async (request) => {
                await breaking.promise;
                await handOff(request);
            };
            const broken = forwarder.sendTest(CHANNEL);
            await vi.advanceTimersByTimeAsync(0);
            const logError = vi.spyOn(getLog(), "error").mockImplementation(() => undefined);
            vi.spyOn(HANDOFF_TYPE, "isAvailable").mockImplementation(() => {
                throw new Error("broken");
            });
            breaking.open();
            expect(await broken).toEqual({ code: "disabled" });
            expect(logError)
                .toHaveBeenCalledWith("Notification channel task test failed: internal.");
            expect(handed).toEqual([]);
        });

    it("holds the channel a minute when the count of a handoff cannot be written", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
        const sql = getSql();
        const execute = sql.execute.bind(sql);
        let isFailing = true;
        vi.spyOn(sql, "execute").mockImplementation((query, params) => {
            if (isFailing && String(query).includes("SET attempts")) {
                isFailing = false;
                throw new Error("disk I/O error");
            }
            return execute(query, params);
        });
        const logError = vi.spyOn(getLog(), "error").mockImplementation(() => undefined);
        const notification = raise({ id: "uncounted" });

        await vi.advanceTimersByTimeAsync(SECOND);
        expect(handed).toEqual([]);
        expect(ledgerRow(notification)).toMatchObject({ status: "waiting", attempts: 0 });
        expect(logError)
            .toHaveBeenCalledWith("Notification channel task handoff failed: internal.");
        await vi.advanceTimersByTimeAsync(MINUTE - 2 * SECOND);
        expect(sends).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(2 * SECOND);
        expect(handed).toEqual([ CHANNEL ]);
        expect(ledgerRow(notification)).toMatchObject({ status: "sent", attempts: 1 });
    });

    it("ends a delivery whose deadline passed while its connection was made as expired",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" }, "spechandoff");
            const connecting = gate();
            handoffImpl = async (request) => {
                await connecting.promise;
                await handOff(request);
            };
            const notification = raise({ id: "at-deadline" });
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(sends).toHaveLength(1);

            vi.setSystemTime(Date.now() + 23 * HOUR);
            connecting.open();
            await vi.advanceTimersByTimeAsync(0);
            expect(ledgerRow(notification)).toMatchObject({ status: "expired", attempts: 0 });
            expect(handed).toEqual([]);
        });

    it("sends nothing of an attempt that a stop overtook while its public text was written",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "public" }, "spechandoff");
            port.isWriteHeld = true;
            raise({ id: "public-held", title: "Public", protectedTitle: "Secret" });
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(port.heldWrites).toHaveLength(1);

            forwarder.stop();
            port.isWriteHeld = false;
            port.heldWrites[0]();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(sends).toEqual([]);
        });

    it("gives a backend script the key, the attempt and the signal alone", async () => {
        const isScriptingEnabled = config.Security.backendScriptingEnabled;
        config.Security.backendScriptingEnabled = true;
        try {
            await forwarder.start();
            const noteId = cls.init(() => {
                const { note } = noteService.createNewNote({
                    parentNoteId: "root",
                    title: "Spec channel",
                    type: "code",
                    mime: "application/javascript;env=backend",
                    content: "throw new Error(JSON.stringify(Object.keys(api.delivery)));"
                });
                note.setLabel("notificationChannel");
                return note.noteId;
            });
            await enableScript(noteId);
            expect(await forwarder.sendTest(noteId)).toEqual({
                code: "script-error",
                diagnostic: expect.stringMatching(/ failed with: \["key","attempt","signal"\]$/)
            });
        } finally {
            config.Security.backendScriptingEnabled = isScriptingEnabled;
        }
    });

    it("refuses the claim of a delivery that the record holds as ended, and takes its end",
        async () => {
            await forwarder.start();
            const noteId = createFrontendChannel();
            await enableScript(noteId);
            const notification = raise({ id: "claimed-late" });
            await vi.advanceTimersByTimeAsync(SECOND);
            const deliveryKey = getDeliveryKey(notification.id, notification.raisedAt, noteId);
            expect(ledgerRow(notification, noteId)).toMatchObject({ status: "announced" });

            await recordEnd(notification, "sent", false, noteId);
            expect(await forwarder.claim(deliveryKey, "profileA")).toEqual({ granted: false });
            expect(ledgerRow(notification, noteId)).toMatchObject({ status: "sent" });
        });
});

describe("late results and the status of a channel", () => {
    it("records a late success of an older generation without changing the channel's status",
        async () => {
            await forwarder.start();
            await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
            sendImpl = () => Promise.reject(new ChannelSendError("smtp",
                { smtpStatus: "550 5.1.1", isPermanent: true }));
            raise({ id: "refused-for-good" });
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(getStatus(CHANNEL)?.lastErrorCode).toBe("smtp");

            const completion = gate();
            sendImpl = () => completion.promise;
            const late = raise({ id: "late-success" });
            await vi.advanceTimersByTimeAsync(SECOND);
            notifyAddressChanged(CHANNEL);
            completion.open();
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(ledgerRow(late)).toMatchObject({ status: "sent" });
            expect(getStatus(CHANNEL)).toMatchObject({
                lastErrorCode: "smtp", lastSmtpStatus: "550 5.1.1",
                counts: { sent: 1, failed: 1 }
            });
        });

    it("writes nothing of an unrecorded end whose write a stop overtook", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        sendImpl = async () => {
            port.isWriteFailing = true;
        };
        const notification = raise({ id: "unrecorded" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(ledgerRow(notification)).toMatchObject({ status: "waiting" });

        port.isWriteFailing = false;
        port.isWriteHeld = true;
        await vi.advanceTimersByTimeAsync(HOUR);
        expect(port.heldWrites).toHaveLength(1);
        forwarder.stop();
        port.isWriteHeld = false;
        port.heldWrites[0]();
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(ledgerRow(notification)).toMatchObject({ status: "waiting" });

        // The next start reads the end that the write left in the record.
        forwarder = makeForwarder();
        await forwarder.start();
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(ledgerRow(notification)).toMatchObject({ status: "sent" });
        expect(sends).toHaveLength(1);
    });

    it("keeps the time of the address in the status while the address is unknown", async () => {
        await forwarder.start();
        await enable(CHANNEL, { graceTime: 0, protectedNotes: "none" });
        raise({ id: "addressed" });
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(getStatus(CHANNEL)?.addressChangedAt).toBe(AT);

        address = "unknown";
        await disable();
        expect(getStatus(CHANNEL))
            .toMatchObject({ addressChangedAt: AT, recordHoldsActivation: false });
    });

    it("says that a destination was replaced once an hour at most", async () => {
        await forwarder.start();
        await enable();
        const noticeId = `trilium:channel:${CHANNEL}:replaced`;
        notifyAddressChanged(CHANNEL, { isReplaced: true });
        expect(notices.shown.has(noticeId)).toBe(true);

        // The user dismissed it, and the next replacement comes within the hour.
        notices.shown.delete(noticeId);
        notices.newest.set(noticeId, Date.now());
        await vi.advanceTimersByTimeAsync(10 * MINUTE);
        notifyAddressChanged(CHANNEL, { isReplaced: true });
        expect(notices.shown.has(noticeId)).toBe(false);
        await vi.advanceTimersByTimeAsync(HOUR);
        notifyAddressChanged(CHANNEL, { isReplaced: true });
        expect(notices.raised.filter(({ id }) => id === noticeId)).toHaveLength(2);
    });
});

/** The address state of the spec types, by its configuration ID. */
function addressOf(configurationId: string): ChannelAddressState {
    return { configurationId, templateHash: hashTemplate(undefined), changedAt: AT };
}

/** Applies a peer's `channel` record through the delivery record and sync. */
async function pushDefinition(
    channelId: string,
    content: ChannelDefinition,
    utcDateChanged = formatUtcDateTime(Date.now() + MINUTE)
) {
    const entity = {
        recordId: channelId, channelId, kind: "channel", content: JSON.stringify(content),
        utcDateCreated: AT, utcDateModified: utcDateChanged
    };
    const records = [ {
        entityChange: {
            entityName: "notification_channel_records", entityId: channelId, hash: "peerHash",
            isErased: false, utcDateChanged, isSynced: true, changeId: `peer${channelId}`,
            instanceId: "peer"
        },
        entity
    } ] as unknown as EntityChangeRecord[];
    await applyPeerBatch(records);
}

/** Applies a batch of a peer through the delivery record and sync. */
async function applyPeerBatch(records: EntityChangeRecord[]) {
    const nowMs = Date.now();
    await forwarder.takeSyncBatch(records, nowMs, () => cls.init(() => getSql().transactional(
        () => syncUpdateService.updateEntities(records, "peer", nowMs))));
}

/** Applies a peer's `activation` row of the channel through the delivery record and sync. */
async function pushActivation(content: ActivationRecord, utcDateChanged: string) {
    const recordId = getActivationRecordId(CHANNEL);
    const entity = {
        recordId, channelId: CHANNEL, kind: "activation", content: JSON.stringify(content),
        utcDateCreated: AT, utcDateModified: utcDateChanged
    };
    const records = [ {
        entityChange: {
            entityName: "notification_channel_records", entityId: recordId, hash: "peerHash",
            isErased: false, utcDateChanged, isSynced: true, changeId: `peer${content.sequence}`,
            instanceId: "peer"
        },
        entity
    } ] as unknown as EntityChangeRecord[];
    await applyPeerBatch(records);
}

function createFrontendChannel() {
    return createScriptChannel("application/javascript;env=frontend");
}

function createScriptChannel(mime: string, content = "return api.delivery.key;") {
    return cls.init(() => {
        const { note } = noteService.createNewNote({
            parentNoteId: "root",
            title: "Spec channel",
            type: "code",
            mime,
            content
        });
        note.setLabel("notificationChannel");
        return note.noteId;
    });
}

function enableScript(
    noteId: string,
    settings: NotificationChannelSettings = { graceTime: 0, protectedNotes: "none" }
) {
    const channel = getChannel(noteId);
    const revision = channel ? getCurrentRevision(channel).revision : null;
    if (!revision) {
        throw new Error("No revision.");
    }
    return forwarder.switchOn(noteId, (activationId, sequence) => writeActivation(noteId, {
        v: 1, activationId, sequence, revision, settings
    }));
}

/** The live activation of a channel that the spec enabled. */
function activationOf(channelId = CHANNEL) {
    const activation = getActivation(channelId);
    if (!activation?.activationId) {
        throw new Error("No activation.");
    }
    return { ...activation, activationId: activation.activationId };
}

/** How often the tabs were told of a frontend delivery. */
function announcementsOf(deliveryKey: string) {
    return messages.filter((message) => message.type === "notification-forward"
        && message.deliveryKey === deliveryKey).length;
}

/** The titles of the sends, in their order. */
function sentTitles() {
    return sends.map(({ payload }) => payload.title);
}

/** Counts the reads of the open deliveries: one for each run of the timer and each arming. */
function countOpenDeliveryReads() {
    const counter = { count: 0 };
    const sql = getSql();
    const getRows = sql.getRows.bind(sql);
    vi.spyOn(sql, "getRows").mockImplementation(<T>(query: string, params?: unknown) => {
        if (query.includes("WHERE status IN ('waiting', 'announced') ORDER BY")) {
            counter.count++;
        }
        return getRows<T>(query, params);
    });
    return counter;
}

/** A peer's change of a row, as a batch of sync carries it. */
function peerChange(
    entityName: string,
    entityId: string,
    entity: Record<string, unknown>,
    utcDateChanged = formatUtcDateTime(Date.now() + MINUTE)
) {
    return {
        entityChange: {
            entityName, entityId, hash: "peerHash", isErased: false, utcDateChanged,
            isSynced: true, changeId: randomString(12), instanceId: "peer"
        },
        entity
    } as unknown as EntityChangeRecord;
}

/** A peer's change of a row of `notification_channel_records`. */
function peerRecord(
    kind: string,
    recordId: string,
    channelId: string,
    content: object,
    utcDateChanged = formatUtcDateTime(Date.now() + MINUTE)
) {
    return peerChange("notification_channel_records", recordId, {
        recordId, channelId, kind, content: JSON.stringify(content), utcDateCreated: AT,
        utcDateModified: utcDateChanged
    }, utcDateChanged);
}

/** A peer's revocation of an activation of a channel. */
function peerRevocation(activationId: string, channelId = CHANNEL) {
    return peerRecord("revocation", getRevocationRecordId(activationId), channelId,
        { v: 1, activationId, revokedAt: AT });
}

/** A peer's row of a `high` notification raised at a time. */
function peerNotification(id: string, timeMs: number) {
    const at = formatUtcDateTime(timeMs);
    return {
        notificationId: getNotificationId(id, timeMs), id, raisedAt: at, tag: null,
        noteId: null, category: "general", type: "standard", attentionLevel: "high",
        isSensitive: 0, producer: "trilium:peer", content: JSON.stringify({ v: 1, title: "Pager" }),
        utcDateCreated: at, utcDateModified: at
    };
}
