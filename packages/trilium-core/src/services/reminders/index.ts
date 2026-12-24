/**
 * @module
 *
 * The reminder code. The rules that attributes and sync call, and the gate that holds the cards of
 * reminders from alerts and channel sends, work from `initializeCore()` on, whether the reminder
 * service runs or not.
 */

import {
    REMINDER_HANDLER, REMINDER_PRODUCER_NAME, type WebSocketMessage
} from "@triliumnext/commons";

import becca from "../../becca/becca.js";
import type BNotification from "../../becca/entities/bnotification.js";
import config from "../config.js";
import { initAsSystem, runAsSystem } from "../context.js";
import events from "../events.js";
import { registerActionHandler } from "../notifications/actions.js";
import {
    countClients, getNotificationService, sendToRecipient
} from "../notifications/index.js";
import type { RecipientId } from "../notifications/recipients.js";
import optionService from "../options.js";
import syncOptions from "../sync_options.js";
import userService from "../user_service.js";
import ws from "../ws.js";
import {
    compareRecords, parseActivationRecord, RECORD_LABEL, recordRemoval
} from "./activation.js";
import { answerPress } from "./answers.js";
import reminderHooks, { type StoredAttributeRow } from "./hooks.js";
import {
    readAnnounced, readHeldSince, writeAnnounced, writeHeldSince
} from "./local_records.js";
import { findReminderIndex, ReminderIndex, setReminderIndexFactory } from "./reminder_index.js";
import ReminderService from "./service.js";
import { compareStates, parseReminderState, STATE_LABEL } from "./state.js";
import { getSyncWait, SYNC_WAIT_RULES, subscribeSyncWait } from "./sync_wait.js";
import { parseReminderTag } from "./tags.js";

let service: ReminderService | null = null;
let isSubscribed = false;

/**
 * Fills the rules that attributes and sync call, and registers the gate of the cards before the
 * notifications start. `initializeCore()` calls it.
 */
export function initReminders() {
    // The owner of the removed row can be a note that the user cannot write: deleting a template
    // also deletes the relations of the notes that use it.
    reminderHooks.recordRemoval = (removal) => runAsSystem(() => recordRemoval(removal));
    reminderHooks.mergeServiceLabel = mergeServiceLabel;
    reminderHooks.takeAttributeWrite = (before, after) => initAsSystem(() => {
        service?.onLocalAttributeWrite(before, after);
        findReminderIndex()?.onAttributeWrite(before, after);
    });
    Object.assign(reminderHooks, SYNC_WAIT_RULES);
    subscribeSyncWait();
    subscribeService();
    setReminderIndexFactory(() => new ReminderIndex({
        notifications: getNotificationService(),
        getSyncWait,
        sendToClients: (message) => ws.sendMessageToAllClients(message)
    }));
    getNotificationService().registerProducerGate(REMINDER_PRODUCER_NAME, {
        isHeld: (notification) => isCardHeld(notification),
        isAnnounced: (notification) => service?.isAnnounced(notification) ?? false,
        onAlerted: (notification) => service?.onAlerted(notification),
        onAlertPending: (notification) => service?.onAlertPending(notification),
        onAlertDropped: (notification) => service?.onAlertDropped(notification)
    });
    registerActionHandler(REMINDER_HANDLER, answerPress);
}

/** Starts the reminder service of this database, unless it runs or the database is read-only. */
export function startReminders() {
    if (service || config.General.readOnly) {
        return;
    }
    service = new ReminderService({
        notifications: getNotificationService(),
        getSyncWait,
        hasSyncServer: () => syncOptions.isSyncSetup(),
        isCategoryOff: (recipientId) => isReminderCategoryOff(recipientId),
        readHeldSince,
        writeHeldSince,
        readAnnounced,
        writeAnnounced,
        sendToClients,
        getClientCount: countClients
    });
    // The service reads every note, and its timers keep the scope they are set in.
    initAsSystem(() => service?.start());
}

/** Sends a message of the service, where each user gets only the IDs of notes that they can see. */
function sendToClients(message: WebSocketMessage, recipientId?: RecipientId) {
    if (message.type !== "reminder-status-changed" || !userService.hasSeveralUsers()) {
        sendToRecipient(message, recipientId);
        return;
    }
    ws.sendMessageToEachUser(() => ({
        ...message, noteIds: message.noteIds.filter((noteId) => becca.canSeeNote(noteId))
    }));
}

/** The reminder service that runs, or `null`. */
export function getReminderService() {
    return service;
}

/** Puts another service in place, as a spec does for each instance that it runs in one process. */
export function setReminderService(replacement: ReminderService | null) {
    service = replacement;
}

/** Whether the gate holds a generation: a card that the running service does not vouch for. */
export function isCardHeld(notification: Pick<BNotification, "notificationId" | "tag">) {
    return service ? service.isHeld(notification) : !!parseReminderTag(notification.tag ?? "");
}

/**
 * Which of two rows of a state label or of an activation record wins by its value (plan 3.4): a
 * value that counts wins over one that does not, and two that count go by the order of their
 * label. `null` for two equal values, two that do not count, and any other label.
 */
export function mergeServiceLabel(
    local: StoredAttributeRow,
    incoming: StoredAttributeRow
): "local" | "incoming" | null {
    if (local.type !== "label" || incoming.type !== "label" || local.name !== incoming.name) {
        return null;
    }

    let order = 0;
    if (local.name === STATE_LABEL) {
        order = compareValues(local.value, incoming.value, parseReminderState, compareStates);
    } else if (local.name === RECORD_LABEL) {
        order = compareValues(local.value, incoming.value, parseActivationRecord, compareRecords);
    }
    return order > 0 ? "local" : order < 0 ? "incoming" : null;
}

/**
 * Forwards the entity events and a converged sync to the service that runs, and the events that
 * change the list of reminders to its index. Both act for the instance, whoever made the change.
 * Subscribes once.
 */
function subscribeService() {
    if (isSubscribed) {
        return;
    }
    isSubscribed = true;
    const subscribe = (event: string, listener: (data: any) => void) =>
        events.subscribe(event, (data) => initAsSystem(() => listener(data)));
    const forwardLocal = (event: "created" | "changed" | "deleted") =>
        ({ entityName, entity }: { entityName: string; entity: { noteId?: string } }) => {
            // An attribute reaches the service with its stored row, through the rules above.
            if (entityName !== "attributes") {
                service?.onLocalEntityChange(entityName, entity);
                findReminderIndex()?.onEntityEvent(event, entityName, entity);
            }
        };
    subscribe(events.ENTITY_CREATED, forwardLocal("created"));
    subscribe(events.ENTITY_CHANGED, forwardLocal("changed"));
    subscribe(events.ENTITY_DELETED, forwardLocal("deleted"));
    subscribe(events.ENTITY_CHANGE_SYNCED, ({ entityName, entityRow }) => {
        if (entityName === "options") {
            service?.onSyncedEntityChange(entityName, entityRow);
        }
        findReminderIndex()?.onSyncedChange(entityName, entityRow);
    });
    subscribe(events.ENTITY_DELETE_SYNCED, ({ entityName, entityId }) => {
        if (entityName === "notes") {
            service?.onSyncedEntityChange(entityName, { noteId: entityId });
        }
        findReminderIndex()?.onSyncedDeletion(entityName, entityId);
    });
    subscribe(events.USER_OPTION_CHANGED, ({ name }) => service?.onLocalEntityChange("options", { name }));
    subscribe(events.SYNC_CONVERGED, () => service?.onSyncConverged());
    subscribe(events.ENTER_PROTECTED_SESSION, () => {
        service?.onProtectedSessionOpened();
        findReminderIndex()?.onProtectedSession(true);
    });
    subscribe(events.LEAVE_PROTECTED_SESSION,
        () => findReminderIndex()?.onProtectedSession(false));
    subscribe(events.BECCA_RELOADED, () => findReminderIndex()?.onBeccaReloaded());
}

/**
 * Whether the recipient, or without one the acting user, turned the category of reminders off. A
 * value that does not parse: no.
 */
export function isReminderCategoryOff(recipientId?: RecipientId) {
    try {
        const value: unknown = JSON.parse(
            (recipientId === undefined
                ? optionService.getOptionOrNull("notificationDisabledCategories")
                : optionService.getOptionForUser("notificationDisabledCategories", recipientId)) || "[]");
        return Array.isArray(value) && value.includes("reminder");
    } catch {
        return false;
    }
}

function compareValues<T>(
    a: string | undefined,
    b: string | undefined,
    parse: (value: string) => T | null,
    compare: (a: T, b: T) => number
) {
    const parsedA = parse(a ?? "");
    const parsedB = parse(b ?? "");
    if (!parsedA || !parsedB) {
        return Number(!!parsedA) - Number(!!parsedB);
    }
    return compare(parsedA, parsedB);
}
