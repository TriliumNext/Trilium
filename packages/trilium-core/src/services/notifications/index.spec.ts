import type { TriliumNotification, WebSocketMessage } from "@triliumnext/commons";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import * as cls from "../context.js";
import { getLog } from "../log.js";
import { initMessaging, type MessagingProvider } from "../messaging/index.js";
import noteService from "../notes.js";
import optionService from "../options.js";
import { getSql } from "../sql/index.js";
import syncUpdateService from "../sync_update.js";
import { randomString } from "../utils/index.js";
import ws from "../ws.js";
import { getChannel, getCurrentRevision } from "./channels/catalog.js";
import { MemoryRecordPort } from "./channels/delivery_record.js";
import { getDeliveryKey } from "./channels/payload.js";
import { writeActivation } from "./channels/records.js";
import {
    getNotificationForwarder, getNotificationService, initDeliveryRecordPort, startNotifications
} from "./index.js";
import { formatUtcDateTime, getNotificationId, NotificationError } from "./model.js";
import type { NotificationProducer } from "./service.js";

const NOW = Date.UTC(2026, 10, 27, 12, 0, 0, 0);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const BUILT_IN: NotificationProducer = { kind: "built-in", name: "trilium:spec" };
const GATED: NotificationProducer = { kind: "built-in", name: "trilium:spec-gated" };
const RECORD_NOTICE = "trilium:forwarding:record";
const TABLES = [
    "notifications", "notification_marks", "notification_private_texts",
    "notification_channel_records", "notification_deliveries"
];

let port: SpecPort;
let sent: WebSocketMessage[];
/** The clients that the messaging provider counts. */
let clientCount: number;

beforeAll(() => {
    // The forwarder of this database takes the port at its first use.
    port = new SpecPort();
    initDeliveryRecordPort(port);
});

beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    cls.init(() => getSql().transactional(() => {
        for (const table of TABLES) {
            getSql().execute(`DELETE FROM ${table}`);
            getSql().execute("DELETE FROM entity_changes WHERE entityName = ?", [ table ]);
        }
        optionService.setOption("syncServerHost", "");
        optionService.setOption("notificationDisabledCategories", "[]");
    }));
    becca.notifications = {};
    becca.notificationMarks = {};
    becca.notificationPrivateTexts = {};
    becca.notificationChannelRecords = {};
    port.text = null;
    port.isReadFailing = false;
    sent = [];
    clientCount = 1;
    initMessaging(makeProvider(() => clientCount));
    vi.spyOn(ws, "sendMessageToAllClients").mockImplementation((message) => {
        sent.push(message);
    });
});

afterEach(() => {
    getNotificationForwarder().stop();
    getNotificationService().stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe("the service of this database", () => {
    it("turns off the categories of the option, and none for a value that is no list", () => {
        const outcomeWith = (value: string, id: string) => {
            cls.init(() => optionService.setOption("notificationDisabledCategories", value));
            return cls.init(() => getNotificationService().create({ id, title: "Title" },
                BUILT_IN)).outcome;
        };
        expect(outcomeWith(JSON.stringify([ "general" ]), "trilium:spec:off")).toBe("categoryOff");
        expect(outcomeWith("not json", "trilium:spec:unparsed")).toBe("new");
        expect(outcomeWith(JSON.stringify({ general: true }), "trilium:spec:object")).toBe("new");
        expect(outcomeWith("", "trilium:spec:empty")).toBe("new");
    });

    it("starts, logs a forwarder that cannot start, and alerts once sync has settled", async () => {
        const logError = vi.spyOn(getLog(), "error");
        vi.spyOn(getNotificationForwarder(), "start")
            .mockRejectedValue(new TypeError("Recognizable failure"));
        startNotifications();
        await vi.advanceTimersByTimeAsync(0);
        expect(logError).toHaveBeenCalledWith(
            "The notification channels could not start: internal.");
        expect(JSON.stringify(logError.mock.calls)).not.toContain("Recognizable");

        const synced = rowOf("spec:synced", NOW);
        syncIn("notifications", synced.notificationId, synced);
        await vi.advanceTimersByTimeAsync(5 * SECOND);
        // The instance settles 10 seconds after its last batch of sync.
        const second = rowOf("spec:synced:low", NOW, { attentionLevel: "low" });
        syncIn("notifications", second.notificationId, second);
        await vi.advanceTimersByTimeAsync(5 * SECOND);
        expect(alerts()).toEqual([]);
        await vi.advanceTimersByTimeAsync(6 * SECOND);
        expect(alerts()).toEqual([ synced.notificationId ]);
    });
});

describe("the forwarder of this database", () => {
    it("raises the notice of an unreadable record, and dismisses it once it reads", async () => {
        port.isReadFailing = true;
        await getNotificationForwarder().start();
        expect(noticeOf(RECORD_NOTICE)).toMatchObject({
            producer: "trilium:notifications", attentionLevel: "medium", category: "general"
        });

        port.isReadFailing = false;
        await vi.advanceTimersByTimeAsync(MINUTE);
        expect(noticeOf(RECORD_NOTICE)).toBeNull();
    });

    it("logs a notice that cannot be raised by its code", async () => {
        const logError = vi.spyOn(getLog(), "error");
        vi.spyOn(getNotificationService(), "create")
            .mockImplementationOnce(() => {
                throw new NotificationError("full");
            })
            .mockImplementationOnce(() => {
                throw new TypeError("Recognizable failure");
            });
        port.isReadFailing = true;
        const forwarder = getNotificationForwarder();
        await forwarder.start();
        forwarder.stop();
        await forwarder.start();

        expect(logError).toHaveBeenCalledWith(`Could not raise the notice ${RECORD_NOTICE}: full.`);
        expect(logError).toHaveBeenCalledWith(
            `Could not raise the notice ${RECORD_NOTICE}: internal.`);
        expect(JSON.stringify(logError.mock.calls)).not.toContain("Recognizable");
        expect(noticeOf(RECORD_NOTICE)).toBeNull();
    });

    it("announces a frontend delivery to the clients once sync has settled", async () => {
        await getNotificationForwarder().start();
        const channelId = createFrontendChannel();
        await enableScript(channelId);
        const keyOf = ({ id, raisedAt }: TriliumNotification) =>
            getDeliveryKey(id, raisedAt, channelId);

        const batch = rowOf("spec:batch", NOW, { attentionLevel: "low" });
        syncIn("notifications", batch.notificationId, batch);
        const announced = raise("spec:announced");
        await vi.advanceTimersByTimeAsync(5 * SECOND);
        expect(announcements()).toEqual([]);
        await vi.advanceTimersByTimeAsync(5 * SECOND);
        expect(announcements()).toEqual([ keyOf(announced) ]);

        clientCount = 0;
        const unseen = raise("spec:unseen");
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(getSql().getRow("SELECT status, reason FROM notification_deliveries "
            + "WHERE deliveryKey = ?", [ keyOf(unseen) ]))
            .toEqual({ status: "skipped", reason: "no-client" });

        // A provider that counts no clients counts as one client.
        initMessaging(makeProvider());
        const counted = raise("spec:counted");
        await vi.advanceTimersByTimeAsync(SECOND);
        expect(announcements()).toEqual([ keyOf(announced), keyOf(counted) ]);
    });
});

describe("the gate of a producer on this database", () => {
    it("holds the alert and the deliveries of a generation, which a release lets go on",
        async () => {
            const held = new Set([ "trilium:spec-gated:held" ]);
            const told: string[] = [];
            getNotificationService().registerProducerGate(GATED.name, {
                isHeld: ({ id }) => held.has(id),
                onAlerted: ({ id }) => told.push(id)
            });
            await getNotificationForwarder().start();
            const channelId = createFrontendChannel();
            await enableScript(channelId);
            const notification = raise("trilium:spec-gated:held", GATED);
            await vi.advanceTimersByTimeAsync(2 * MINUTE + SECOND);
            expect(alerts()).toEqual([]);
            expect(announcements()).toEqual([]);

            held.clear();
            getNotificationService().releaseHeld([ notification.notificationId ]);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(alerts()).toEqual([ notification.notificationId ]);
            expect(announcements())
                .toEqual([ getDeliveryKey(notification.id, notification.raisedAt, channelId) ]);

            // The gate hears of an alert that reached a client, as the provider counts them.
            clientCount = 0;
            raise("trilium:spec-gated:unseen", GATED);
            await vi.advanceTimersByTimeAsync(SECOND);
            initMessaging(makeProvider());
            raise("trilium:spec-gated:counted", GATED);
            await vi.advanceTimersByTimeAsync(SECOND);
            expect(told).toEqual([ "trilium:spec-gated:held", "trilium:spec-gated:counted" ]);
        });
});

/** A port whose reads can be made to fail. */
class SpecPort extends MemoryRecordPort {

    isReadFailing = false;

    override async read() {
        if (this.isReadFailing) {
            throw new Error("unreadable");
        }
        return super.read();
    }

}

function makeProvider(countClients?: () => number): MessagingProvider {
    return {
        sendMessageToAllClients: () => undefined,
        sendMessageToClient: () => false,
        setClientMessageHandler: () => undefined,
        ...(countClients && { getClientCount: countClients })
    };
}

function noticeOf(id: string) {
    return cls.init(() => getNotificationService().getById(id));
}

function raise(id: string, producer = BUILT_IN) {
    const { notification } = cls.init(() => getNotificationService().create(
        { id, title: "Pager", attentionLevel: "high" }, producer));
    if (!notification) {
        throw new Error("Nothing was stored.");
    }
    return notification;
}

function alerts() {
    return sent.flatMap((message) =>
        message.type === "notification-alert" ? [ message.notificationId ] : []);
}

function announcements() {
    return sent.flatMap((message) =>
        message.type === "notification-forward" ? [ message.deliveryKey ] : []);
}

/** A row of `notifications` as a peer sends it. */
function rowOf(id: string, timeMs: number, overrides: Record<string, unknown> = {}) {
    const at = formatUtcDateTime(timeMs);
    return {
        notificationId: getNotificationId(id, timeMs),
        id,
        raisedAt: at,
        tag: null,
        noteId: null,
        category: "general",
        type: "standard",
        attentionLevel: "medium",
        isSensitive: 0,
        producer: "client",
        content: JSON.stringify({ v: 1, title: "Synced title" }),
        utcDateCreated: at,
        utcDateModified: at,
        ...overrides
    };
}

/** Applies a change of another instance through `updateEntities()`, as a push or a pull does. */
function syncIn(entityName: string, entityId: string, row: Record<string, unknown>) {
    cls.init(() => getSql().transactional(() => syncUpdateService.updateEntities([ {
        entityChange: {
            entityName, entityId, hash: randomString(10), isErased: false, isSynced: true,
            utcDateChanged: String(row.utcDateModified), changeId: randomString(12),
            componentId: null, instanceId: "peer"
        },
        entity: row
    } ], "peer")));
}

function createFrontendChannel() {
    return cls.init(() => {
        const { note } = noteService.createNewNote({
            parentNoteId: "root",
            title: "Spec channel",
            type: "code",
            mime: "application/javascript;env=frontend",
            content: "return api.delivery.key;"
        });
        note.setLabel("notificationChannel");
        return note.noteId;
    });
}

function enableScript(channelId: string) {
    const channel = getChannel(channelId);
    const revision = channel ? getCurrentRevision(channel).revision : null;
    if (!revision) {
        throw new Error("No revision.");
    }
    return getNotificationForwarder().switchOn(channelId, (activationId, sequence) =>
        writeActivation(channelId, {
            v: 1, activationId, sequence, revision,
            settings: { graceTime: 0, protectedNotes: "none" }
        }));
}
