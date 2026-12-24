import { type EntityChange, type SyncPullProgress, WebSocketMessage } from "@triliumnext/commons";

import becca from "../becca/becca.js";
import { type Collaboration, initCollaboration } from "./collaboration.js";
import * as cls from "./context.js";
import eventService from "./events.js";
import { filterEntityChanges, needsFiltering } from "./frontend_update_filter.js";
import { getLog } from "./log.js";
import { getNotificationService } from "./notifications/index.js";
import { getNotificationErrorCode, isNotificationEntityName } from "./notifications/model.js";
import protectedSessionService from "./protected_session.js";
import syncMutexService from "./sync_mutex.js";
import { getSql } from "./sql/index.js";
import sqlInit from "./sql_init.js";
import { getMessagingProvider, MessagingProvider } from "./messaging/index.js";
import userService from "./user_service.js";
import { LOG_TEXT_MAX_LENGTH, toLogText } from "./utils/index.js";
import AbstractBeccaEntity from "../becca/entities/abstract_becca_entity.js";

let messagingProvider!: MessagingProvider;
let collaboration: Collaboration | undefined;
let lastSyncedPush: number;

function init() {
    messagingProvider = getMessagingProvider();
    const sessions = initCollaboration(messagingProvider);
    collaboration = sessions;

    messagingProvider.setClientMessageHandler(async (clientId, message: any) => {
        const log = getLog();
        // While there are several users, a line names the one whose client sent the text.
        const getSource = () => {
            const userId = userService.hasSeveralUsers()
                ? messagingProvider.getClientUserId?.(clientId) : undefined;
            return userId ? ` of user '${userId}'` : "";
        };
        if (message?.type === "log-error") {
            log.info(`JS Error${getSource()}: ${toClientLogText(message.error)}\r\n`
                + `Stack: ${toClientLogText(message.stack)}`);
        } else if (message?.type === "log-info") {
            log.info(`JS Info${getSource()}: ${toClientLogText(message.info)}`);
        } else if (message?.type === "ping") {
            await syncMutexService.doExclusively(() => {
                messagingProvider.sendMessageToClient(clientId, buildPingMessage());
            });
        } else if (typeof message?.type === "string" && message.type.startsWith("collab-")) {
            sessions.handleMessage(clientId, message);
        } else {
            log.error(`Unrecognized message${getSource()}: ${toLogText(JSON.stringify(message), 1000)}`);
        }
    });
}

/** What a client sent for the log, with its later lines indented so that none looks like an entry. */
function toClientLogText(value: unknown) {
    const text = typeof value === "string" ? value : String(JSON.stringify(value));
    return text.slice(0, LOG_TEXT_MAX_LENGTH).split(/\r\n|\r|\n/)
        .map((line, index) => (index > 0 && !/^\s/.test(line) ? "    " : "") + toLogText(line))
        .join("\n");
}

eventService.subscribe(eventService.USER_OPTION_CHANGED, ({ userId, name, value }) => {
    wsService.sendMessageToUser(userId, { type: "user-options", options: { [name]: value } });
});

function sendMessageToAllClients(message: WebSocketMessage) {
    if (messagingProvider) {
        messagingProvider.sendMessageToAllClients(message);
    }
}

/**
 * Sends a message to the open clients of one user, or of the primary admin without a `userId`. The
 * clients without a user (the desktop app's window, `noAuthentication`) count as the primary admin's.
 * While there is a single user, and on a transport without users, it goes to every client.
 */
function sendMessageToUser(userId: string | null | undefined, message: WebSocketMessage) {
    if (messagingProvider?.sendMessageToUserClients && userService.hasSeveralUsers()) {
        const adminUserId = userService.getAdminUserId();
        const recipientId = userId ?? adminUserId;
        messagingProvider.sendMessageToUserClients(recipientId, message);
        if (recipientId === adminUserId) {
            messagingProvider.sendMessageToUserClients(undefined, message);
        }
    } else {
        sendMessageToAllClients(message);
    }
}

/**
 * Sends each open client the message that `getMessage()` builds in a scope of the client's user, or
 * of the primary admin for a client without one. While there is a single user, every client gets the
 * message of a system scope.
 */
function sendMessageToEachUser(getMessage: () => WebSocketMessage) {
    if (!messagingProvider) {
        return;
    }
    if (!userService.hasSeveralUsers()) {
        messagingProvider.sendMessageToAllClients(cls.initAsSystem(getMessage));
        return;
    }

    const adminUserId = userService.getAdminUserId();
    const getMessageFor = (userId: string | undefined) =>
        cls.initAsUser(userId ?? adminUserId, getMessage);
    if (messagingProvider.sendMessageByUser) {
        messagingProvider.sendMessageByUser(getMessageFor);
    } else {
        messagingProvider.sendMessageToAllClients(getMessageFor(undefined));
    }
}

/** Sends a message to the clients of every admin, on the same terms as {@link sendMessageToUser}. */
function sendMessageToAdmins(message: WebSocketMessage) {
    if (messagingProvider?.sendMessageToUserClients && userService.hasSeveralUsers()) {
        for (const user of userService.listUsers()) {
            if (user.isAdmin) {
                messagingProvider.sendMessageToUserClients(user.userId, message);
            }
        }
        messagingProvider.sendMessageToUserClients(undefined, message);
    } else {
        sendMessageToAllClients(message);
    }
}

function fillInAdditionalProperties(entityChange: EntityChange) {
    if (entityChange.isErased) {
        return;
    }

    // fill in some extra data needed by the frontend
    // first try to use becca, which works for non-deleted entities
    // only when that fails, try to load from the database
    const sql = getSql();
    if (entityChange.entityName === "attributes") {
        entityChange.entity = becca.getAttribute(entityChange.entityId);

        if (!entityChange.entity) {
            entityChange.entity = sql.getRow(/*sql*/`SELECT * FROM attributes WHERE attributeId = ?`, [entityChange.entityId]);
        }
    } else if (entityChange.entityName === "branches") {
        entityChange.entity = becca.getBranch(entityChange.entityId);

        if (!entityChange.entity) {
            entityChange.entity = sql.getRow(/*sql*/`SELECT * FROM branches WHERE branchId = ?`, [entityChange.entityId]);
        }
    } else if (entityChange.entityName === "notes") {
        entityChange.entity = becca.getNote(entityChange.entityId);

        if (!entityChange.entity) {
            entityChange.entity = sql.getRow(/*sql*/`SELECT * FROM notes WHERE noteId = ?`, [entityChange.entityId]);

            if (entityChange.entity?.isProtected) {
                entityChange.entity.title = protectedSessionService.decryptString(entityChange.entity.title || "");
            }
        }
    } else if (entityChange.entityName === "revisions") {
        entityChange.noteId = sql.getValue<string>(
            /*sql*/`SELECT noteId
                                                    FROM revisions
                                                    WHERE revisionId = ?`,
            [entityChange.entityId]
        );
    } else if (entityChange.entityName === "note_reordering") {
        entityChange.positions = {};

        const parentNote = becca.getNote(entityChange.entityId);

        if (parentNote) {
            for (const childBranch of parentNote.getChildBranches()) {
                if (childBranch?.branchId) {
                    entityChange.positions[childBranch.branchId] = childBranch.notePosition;
                }
            }
        }
    } else if (entityChange.entityName === "options") {
        entityChange.entity = becca.getOption(entityChange.entityId);

        if (!entityChange.entity) {
            entityChange.entity = sql.getRow(/*sql*/`SELECT * FROM options WHERE name = ?`, [entityChange.entityId]);
        }
    } else if (isNotificationEntityName(entityChange.entityName)) {
        fillInNotificationEntity(entityChange);
    } else if (entityChange.entityName === "attachments") {
        entityChange.entity = becca.getAttachment(entityChange.entityId);

        if (!entityChange.entity) {
            entityChange.entity = sql.getRow(
                /*sql*/`SELECT attachments.*, LENGTH(blobs.content) AS contentLength
                                                    FROM attachments
                                                    JOIN blobs USING (blobId)
                                                    WHERE attachmentId = ?`,
                [entityChange.entityId]
            );

            if (entityChange.entity?.isProtected) {
                entityChange.entity.title = protectedSessionService.decryptString(entityChange.entity.title || "");
            }
        }
    }

    if (entityChange.entity instanceof AbstractBeccaEntity) {
        entityChange.entity = entityChange.entity.getPojo();
    }
}

/**
 * Attaches a row of the four tables of notifications only once it is complete, so that the error
 * line of `buildFrontendUpdateMessage()` has no row to print. A failure is logged by its code.
 */
function fillInNotificationEntity(entityChange: EntityChange) {
    try {
        const entity = getNotificationService()
            .getClientEntity(entityChange.entityName, entityChange.entityId);
        if (entity) {
            entityChange.entity = entity;
        }
    } catch (e) {
        const code = getNotificationErrorCode(e);
        getLog().error(`Could not attach ${entityChange.entityName} `
            + `${JSON.stringify(entityChange.entityId.substring(0, 40))} for clients: ${code}.`);
    }
}

// entities with higher number can reference the entities with lower number
const ORDERING: Record<string, number> = {
    etapi_tokens: 0,
    attributes: 2,
    branches: 2,
    blobs: 0,
    note_reordering: 2,
    revisions: 2,
    attachments: 3,
    notes: 1,
    options: 0,
    notifications: 2,
    notification_marks: 3,
    notification_private_texts: 3,
    notification_channel_records: 2
};

/**
 * Server→client pings carry the live protected-session state so a client whose `reload-frontend`
 * broadcast got lost (dead WebSocket at expiry time) can still detect the expiry and reload.
 */
function buildPingMessage(): WebSocketMessage {
    return {
        type: "ping",
        protectedSessionAvailable: protectedSessionService.isProtectedSessionAvailable()
    };
}

function buildFrontendUpdateMessage(entityChangeIds: number[]): WebSocketMessage | null {
    if (entityChangeIds.length === 0) {
        return buildPingMessage();
    }

    const entityChanges = getSql().getManyRows<EntityChange>(/*sql*/`SELECT * FROM entity_changes WHERE id IN (???)`, entityChangeIds);
    if (!entityChanges) {
        return null;
    }

    // sort entity changes since froca expects "referential order", i.e. referenced entities should already exist
    // in froca.
    // Froca needs this since it is an incomplete copy, it can't create "skeletons" like becca.
    entityChanges.sort((a, b) => ORDERING[a.entityName] - ORDERING[b.entityName]);

    for (const entityChange of entityChanges) {
        try {
            fillInAdditionalProperties(entityChange);
        } catch (e: any) {
            getLog().error(`Could not fill additional properties for entity change ${JSON.stringify(entityChange)} because of error: ${e.message}: ${e.stack}`);
        }
    }

    return {
        type: "frontend-update",
        data: {
            lastSyncedPush,
            entityChanges
        }
    };
}

function sendTransactionEntityChangesToAllClients() {
    if (messagingProvider) {
        const entityChangeIds = cls.getAndClearEntityChangeIds();
        // No page holding froca loads before the first sync has converged, and one that loads
        // afterwards reads the database, so an initial sync builds no update for each pulled chunk.
        if (entityChangeIds.length > 0 && !sqlInit.isDbInitialized()) {
            return;
        }

        // Every client reads the message, not only those of the user who made the changes.
        const message = cls.runAsSystem(() => buildFrontendUpdateMessage(entityChangeIds));

        if (message) {
            sendFrontendUpdate(message);
        }
        if (entityChangeIds.length > 0) {
            notifyNotificationListeners();
        }
    }
}

/** Sends the message to every client, with only the changes that its user can see. */
function sendFrontendUpdate(message: WebSocketMessage) {
    if (message.type !== "frontend-update" || !needsFiltering(message.data.entityChanges)) {
        messagingProvider.sendMessageToAllClients(message);
        return;
    }

    const { data } = message;
    sendMessageToEachUser(() => {
        const entityChanges = filterEntityChanges(data.entityChanges);
        return entityChanges === data.entityChanges ? message : { ...message, data: { ...data, entityChanges } };
    });
}

/** Has the notification service look at the committed changes. A failure is logged by its code. */
function notifyNotificationListeners() {
    try {
        getNotificationService().notifyChanged();
    } catch (e) {
        const code = getNotificationErrorCode(e);
        getLog().error(`Could not tell the notification listeners of a change: ${code}.`);
    }
}

function syncPullInProgress(progress?: SyncPullProgress) {
    sendMessageToAllClients({ type: "sync-pull-in-progress", lastSyncedPush, ...(progress && { progress }) });
}

function syncPushInProgress() {
    sendMessageToAllClients({ type: "sync-push-in-progress", lastSyncedPush });
}

function syncFinished() {
    sendMessageToAllClients({ type: "sync-finished", lastSyncedPush });
}

function syncFailed() {
    sendMessageToAllClients({ type: "sync-failed", lastSyncedPush });
}

/**
 * Tells the user that syncing has stopped because the given sectors kept diverging from the sync
 * server's, which no amount of retrying will fix. The sync status icon only ever shows a generic
 * failure (indistinguishable from an unreachable server), so this state — which needs the user to
 * act — is raised as a notification of its own.
 */
function syncHashCheckFailed(sectors: string[]) {
    sendMessageToAllClients({ type: "sync-hash-check-failed", sectors });
}

function reloadFrontend(reason: string) {
    sendMessageToAllClients({ type: "reload-frontend", reason });
}

/**
 * Has the clients reload their froca cache in place, for a change made outside the entity layer
 * that emits no entity changes for the frontend to apply.
 */
function reloadFroca(reason: string) {
    sendMessageToAllClients({ type: "reload-froca", reason });
}

/** Has the user's open clients reload froca, after something changed which notes they can see. */
function reloadFrocaForUser(userId: string, reason: string) {
    messagingProvider?.sendMessageToUserClients?.(userId, { type: "reload-froca", reason });
    // The editors of the user are in sessions with the access they had when they joined.
    collaboration?.recheckUser(userId);
}

function setLastSyncedPush(entityChangeId: number) {
    lastSyncedPush = entityChangeId;
}

const wsService = {
    init,
    sendMessageToAllClients,
    sendMessageToUser,
    sendMessageToAdmins,
    sendMessageToEachUser,
    syncPushInProgress,
    syncPullInProgress,
    syncFinished,
    syncFailed,
    syncHashCheckFailed,
    sendTransactionEntityChangesToAllClients,
    setLastSyncedPush,
    reloadFrontend,
    reloadFroca,
    reloadFrocaForUser
};

export default wsService;
