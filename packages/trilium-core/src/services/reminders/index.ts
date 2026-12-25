/**
 * @module
 *
 * The reminder code. The rules that attributes and sync call, and the gate that holds the cards of
 * reminders from alerts and channel sends, work from `initializeCore()` on, whether the reminder
 * service runs or not.
 */

import { REMINDER_HANDLERS, REMINDER_PRODUCER_NAME } from "@triliumnext/commons";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";

import becca from "../../becca/becca.js";
import type BNotification from "../../becca/entities/bnotification.js";
import config from "../config.js";
import events from "../events.js";
import { registerActionHandler } from "../notifications/actions.js";
import { countClients, getNotificationService } from "../notifications/index.js";
import optionService from "../options.js";
import syncOptions from "../sync_options.js";
import ws from "../ws.js";
import {
    compareRecords, parseActivationRecord, RECORD_LABEL, recordRemoval
} from "./activation.js";
import { answerPress } from "./answers.js";
import type { MarkedRow } from "./candidates.js";
import reminderHooks, { type StoredAttributeRow } from "./hooks.js";
import {
    readAnnounced, readHeldSince, writeAnnounced, writeHeldSince
} from "./local_records.js";
import { findReminderIndex, ReminderIndex, setReminderIndexFactory } from "./reminder_index.js";
import ReminderService from "./service.js";
import { compareStates, parseReminderState, STATE_LABEL } from "./state.js";
import { recordStateChange } from "./state_change.js";
import { getSyncWait, SYNC_WAIT_RULES, subscribeSyncWait } from "./sync_wait.js";

let service: ReminderService | null = null;
let isSubscribed = false;

/**
 * Fills the rules that attributes and sync call, and registers the gate of the cards before the
 * notifications start. `initializeCore()` calls it.
 */
export function initReminders() {
    reminderHooks.recordRemoval = recordRemoval;
    reminderHooks.recordStateChange = recordStateChange;
    reminderHooks.mergeServiceLabel = mergeServiceLabel;
    reminderHooks.takeAttributeWrite = (before, after) => {
        service?.onLocalAttributeWrite(before, after);
        findReminderIndex()?.onAttributeWrite(before, after);
    };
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
    for (const name of REMINDER_HANDLERS) {
        registerActionHandler(name, answerPress);
    }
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
        isCategoryOff: () => isReminderCategoryOff(),
        readHeldSince,
        writeHeldSince,
        readAnnounced,
        writeAnnounced,
        sendToClients: ws.sendMessageToAllClients,
        getClientCount: countClients
    });
    service.start();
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
 * change the list of reminders to its index. Subscribes once.
 */
function subscribeService() {
    if (isSubscribed) {
        return;
    }
    isSubscribed = true;
    const forwardLocal = (event: "created" | "changed" | "deleted") =>
        ({ entityName, entity, isExpansion }: LocalChange) => {
            // An attribute reaches the service with its stored row, through the rules above.
            if (entityName !== "attributes" && !isExpansion) {
                const row = entityName === "note_reordering" ? toReorderedParent(entity) : entity;
                service?.onLocalEntityChange(entityName, row);
                findReminderIndex()?.onEntityEvent(event, entityName, row);
            }
        };
    events.subscribe(events.ENTITY_CREATED, forwardLocal("created"));
    events.subscribe(events.ENTITY_CHANGED, forwardLocal("changed"));
    events.subscribe(events.ENTITY_DELETED, forwardLocal("deleted"));
    events.subscribe(events.ENTITY_CHANGE_SYNCED, ({ entityName, entityRow }) => {
        if (entityName === "options") {
            service?.onSyncedEntityChange(entityName, entityRow);
        }
        findReminderIndex()?.onSyncedChange(entityName, entityRow);
    });
    events.subscribe(events.ENTITY_DELETE_SYNCED, ({ entityName, entityId }) => {
        if (entityName === "notes") {
            service?.onSyncedEntityChange(entityName, { noteId: entityId });
        }
        findReminderIndex()?.onSyncedDeletion(entityName, entityId);
    });
    events.subscribe(events.SYNC_CONVERGED, () => service?.onSyncConverged());
    events.subscribe(events.ENTER_PROTECTED_SESSION, () => {
        service?.onProtectedSessionOpened();
        findReminderIndex()?.onProtectedSession(true);
    });
    events.subscribe(events.LEAVE_PROTECTED_SESSION,
        () => findReminderIndex()?.onProtectedSession(false));
    events.subscribe(events.BECCA_RELOADED, () => findReminderIndex()?.onBeccaReloaded());
}

/** What the event of a local change carries. */
interface LocalChange {
    entityName: string;
    entity: MarkedRow;
    /** Whether a branch was only expanded or collapsed in the tree. */
    isExpansion?: boolean;
}

/** The parent of the children whose order changed. Its event has their positions by branch ID. */
function toReorderedParent(positions: object): MarkedRow {
    const [ branchId ] = Object.keys(positions);
    return { parentNoteId: becca.branches[branchId]?.parentNoteId };
}

/** Whether the user turned the category of reminders off. A value that does not parse: no. */
export function isReminderCategoryOff() {
    try {
        const value: unknown = JSON.parse(
            optionService.getOptionOrNull("notificationDisabledCategories") || "[]");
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
