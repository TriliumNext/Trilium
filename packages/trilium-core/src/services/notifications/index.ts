/**
 * @module
 *
 * The notification service of this database with its adapters, the host of its core channels, and
 * the built-in notices of the security records.
 */
import {
    NOTIFICATION_CATEGORIES, type NotificationCategory, type WebSocketMessage
} from "@triliumnext/commons";
import { t } from "i18next";

import { initAsSystem, runAsSystem } from "../context.js";
import events from "../events.js";
import { getLog } from "../log.js";
import { getMessagingProvider, isMessagingInitialized } from "../messaging/index.js";
import optionService from "../options.js";
import { getLastSyncedBatchTime } from "../sync_update.js";
import userService from "../user_service.js";
import ws from "../ws.js";
import { DeliveryRecord, MemoryRecordPort } from "./channels/delivery_record.js";
import NotificationForwarder, {
    type ChannelNotice, getEntityChangeMark
} from "./channels/forwarder.js";
import type { DeliveryRecordPort } from "./channels/types.js";
import { type BackendNotificationChannel, BackendNotificationHost } from "./core_channels.js";
import { getNotificationErrorCode } from "./model.js";
import { getRecipientUserIds, type RecipientId } from "./recipients.js";
import NotificationService, { type NotificationProducer } from "./service.js";
import * as store from "./store.js";

const SECURITY_PRODUCER: NotificationProducer = { kind: "built-in", name: "trilium:security" };
const CHANNELS_PRODUCER: NotificationProducer = { kind: "built-in", name: "trilium:notifications" };
const SIGN_IN_SETTINGS_LINK = "#root/_hidden/_options/_optionsPassword";
const STARTUP_REPAIR_ID = "trilium:security:startup-repair";
const WRONG_CODES_ID = "trilium:security:wrong-codes";
/** The notice of wrong codes is raised at most once in this time. */
const WRONG_CODES_INTERVAL_MS = 60 * 60 * 1000;

let service: NotificationService | null = null;
let forwarder: NotificationForwarder | null = null;
let host: BackendNotificationHost | null = null;
let recordPort: DeliveryRecordPort = new MemoryRecordPort();

/** The service of this database, made at its first use: its modules import in a cycle. */
export function getNotificationService() {
    service ??= new NotificationService({
        store,
        transport: {
            send: sendToRecipient,
            sendToEach,
            getClientCount: countClients
        },
        settings: { isCategoryOff: (category, recipientId) => getDisabledCategories(recipientId).includes(category) },
        getLastSyncedBatchTime: () => getLastSyncedBatchTime(),
        onReleased: () => getNotificationForwarder().onReleased()
    });
    return service;
}

/**
 * The host of the core channels of this database, made at its first use. The service offers its
 * alerts to it.
 */
export function getBackendNotificationHost() {
    if (!host) {
        host = new BackendNotificationHost({
            getService: () => getNotificationService(),
            isSilent: () => optionService.getOption("notificationsSilent") === "true",
            isSoundOn: () => optionService.getOption("notificationSoundEnabled") === "true",
            getEtapiTokenName: (etapiTokenId) => store.getEtapiTokenName(etapiTokenId),
            subscribeToEntityEvents: subscribeToFeedEvents
        });
        getNotificationService().setAlertHost(host);
    }
    return host;
}

/**
 * Registers a core channel with the host of this database, and connects it at once.
 *
 * @returns the function that removes the channel.
 */
export function registerCoreChannel(channel: BackendNotificationChannel) {
    return getBackendNotificationHost().register(channel);
}

/**
 * The clients connected to this backend, or those of a recipient. Without a messaging provider,
 * none is, and one that cannot tell users apart counts them all.
 */
export function countClients(recipientId?: RecipientId) {
    if (!isMessagingInitialized()) {
        return 0;
    }
    const provider = getMessagingProvider();
    if (recipientId === undefined || !provider.getUserClientCount
        || !userService.hasSeveralUsers()) {
        return provider.getClientCount?.() ?? 1;
    }
    let count = 0;
    for (const userId of getRecipientUserIds(recipientId)) {
        count += provider.getUserClientCount(userId);
    }
    return count;
}

/** Sends each client the message for its user, or every client the same with a single user. */
function sendToEach(getMessage: () => WebSocketMessage) {
    if (userService.hasSeveralUsers()) {
        ws.sendMessageToEachUser(getMessage);
    } else {
        ws.sendMessageToAllClients(initAsSystem(getMessage));
    }
}

/** Sends a message to the clients of a recipient, or to every client without one. */
export function sendToRecipient(message: WebSocketMessage, recipientId?: RecipientId) {
    if (recipientId === undefined || !userService.hasSeveralUsers()) {
        ws.sendMessageToAllClients(message);
    } else if (recipientId === null) {
        ws.sendMessageToAdmins(message);
    } else {
        ws.sendMessageToUser(recipientId, message);
    }
}

/** Erases the notifications for a user, whom an admin deletes. */
export function eraseNotificationsOfUser(userId: string) {
    store.eraseNotifications(store.getStoredNotifications()
        .filter((notification) => notification.userId === userId)
        .map(({ notificationId }) => notificationId));
}

/** Sets where the delivery record is kept. A host calls it before `startNotifications()`. */
export function initDeliveryRecordPort(port: DeliveryRecordPort) {
    recordPort = port;
}

/** The forwarder of the channels of this database, made at its first use. */
export function getNotificationForwarder() {
    forwarder ??= new NotificationForwarder({
        record: new DeliveryRecord(recordPort, getEntityChangeMark),
        transport: {
            send: sendToRecipient,
            getClientCount: countClients
        },
        notices: {
            raise: raiseChannelNotice,
            dismiss: (id) => getNotificationService().dismissById(id),
            isShown: (id) => getNotificationService().getById(id) !== null,
            getNewestTime: (id) => store.getNewestKnownTime(id)
        },
        getLastSyncedBatchTime: () => getLastSyncedBatchTime(),
        isHeld: (notification) => getNotificationService().isHeld(notification)
    });
    return forwarder;
}

/** Starts the service and the forwarder, once Becca has loaded. */
export function startNotifications() {
    initAsSystem(() => {
        getNotificationService().start();
        void getNotificationForwarder().start().catch(() => {
            getLog().error("The notification channels could not start: internal.");
        });
    });
}

/** Raises the notice of the device options that a start or a reader of a time put back. */
export function raiseStartupRepairNotice(names: string[]) {
    raiseSecurityNotice({
        id: STARTUP_REPAIR_ID,
        title: t("notifications.startup-repair-title"),
        description: t("notifications.startup-repair-description", { names: names.join(", ") })
    });
}

/** Raises the notice of wrong codes of the second factor, at most once an hour. */
export function raiseWrongCodeNotice(count: number) {
    const newestMs = store.getNewestKnownTime(WRONG_CODES_ID);
    if (newestMs !== null && Date.now() - newestMs < WRONG_CODES_INTERVAL_MS) {
        return;
    }

    raiseSecurityNotice({
        id: WRONG_CODES_ID,
        title: t("notifications.wrong-codes-title"),
        description: t("notifications.wrong-codes-description", { count })
    });
}

function raiseSecurityNotice(notice: { id: string; title: string; description: string }) {
    try {
        runAsSystem(() => getNotificationService().create({
            ...notice,
            category: "security",
            type: "standard",
            attentionLevel: "high",
            icon: "bx bx-shield-quarter",
            link: SIGN_IN_SETTINGS_LINK
        }, SECURITY_PRODUCER));
    } catch (e) {
        const code = getNotificationErrorCode(e);
        getLog().error(`Could not raise the notice ${notice.id}: ${code}.`);
    }
}

/** Raises the notice of a channel that stops, or of forwarding that pauses. It is never forwarded. */
function raiseChannelNotice(
    { category = "general", recipientId, ...notice }: ChannelNotice
) {
    try {
        getNotificationService().create({
            ...notice,
            category,
            type: "standard",
            attentionLevel: "medium",
            icon: "bx bx-broadcast"
        }, CHANNELS_PRODUCER, { recipientId });
    } catch (e) {
        const code = getNotificationErrorCode(e);
        getLog().error(`Could not raise the notice ${notice.id}: ${code}.`);
    }
}

/**
 * Calls the listener after each change of an ETAPI token, here or by sync, and of the option
 * `notificationsSilent`, which does not sync.
 */
function subscribeToFeedEvents(listener: () => void) {
    events.subscribe([ events.ENTITY_CHANGED, events.ENTITY_DELETED ],
        ({ entityName, entity }: { entityName: string; entity: { name?: unknown } }) => {
            if (entityName === "etapi_tokens"
                || (entityName === "options" && entity.name === "notificationsSilent")) {
                listener();
            }
        });
    events.subscribe([ events.ENTITY_CHANGE_SYNCED, events.ENTITY_DELETE_SYNCED ],
        ({ entityName }: { entityName: string }) => {
            if (entityName === "etapi_tokens") {
                listener();
            }
        });
}

/** The categories that the recipient turned off. A value that does not parse turns none off. */
function getDisabledCategories(recipientId: RecipientId): NotificationCategory[] {
    try {
        const value: unknown = JSON.parse(
            optionService.getOptionForUser("notificationDisabledCategories", recipientId) || "[]");
        return Array.isArray(value)
            ? NOTIFICATION_CATEGORIES.filter((category) => value.includes(category))
            : [];
    } catch {
        return [];
    }
}
