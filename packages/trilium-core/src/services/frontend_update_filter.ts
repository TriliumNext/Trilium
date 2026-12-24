import { type EntityChange, isPluginOptionName } from "@triliumnext/commons";

import becca from "../becca/becca.js";
import { hasMembers, isSharedByHiddenParent, type NoteView } from "../becca/note_visibility.js";
import { getUserId } from "./context.js";
import { getLog } from "./log.js";
import { getOwnerNotificationId, isNotificationEntityName } from "./notifications/model.js";
import { canReadNotification, getReader, type Reader } from "./notifications/recipients.js";
import { getReadableValue, isPreference, isReadable } from "./option_access.js";
import optionService from "./options.js";
import { getSql } from "./sql/index.js";
import userService from "./user_service.js";

/** Whether some user cannot see all of the changes: a member, or an admin a notification of another. */
export function needsFiltering(changes: EntityChange[]) {
    return hasMembers() || ((hasNotificationChanges(changes) || changes.some(({ entityName }) => entityName === "options"))
        && userService.hasSeveralUsers());
}

/**
 * The entity changes as the current scope can see them: `changes` itself for a system scope, and
 * for an admin unless it tells of a notification for another user. A member gets an entry for each
 * change, since a client waits for the IDs of its own changes, but one of a hidden entity tells
 * nothing about it.
 */
export function filterEntityChanges(changes: EntityChange[]): EntityChange[] {
    const view = becca.getView();
    const reader = hasNotificationChanges(changes) ? getReader() : null;
    const separateUserId = userService.getSeparateUserId();
    if (!view && !reader && !separateUserId) {
        return changes;
    }

    return changes.map((change) => {
        try {
            if (isNotificationEntityName(change.entityName)) {
                return filterNotificationChange(change, reader);
            }
            const visible = view ? filterEntityChange(change, view) : change;
            return separateUserId ? withOwnPreference(visible) : visible;
        } catch (e) {
            getLog().error(`Could not check who can see the entity change ${change.id}: ${e}`);
            return withoutEntity(change);
        }
    });
}

function filterEntityChange(change: EntityChange, view: NoteView): EntityChange {
    const { entityName, entityId, entity, noteId, positions } = change;

    switch (entityName) {
        case "notes": {
            const isVisible = becca.canSeeNote(entityId)
                || (entity?.isDeleted && becca.canSeeDeletedNote(entity.ownerId));
            if (!entity || !isVisible) {
                return asErased(change);
            }
            // As in the tree load: the client takes a note without the mark as writable.
            return entity.isDeleted
                ? change
                : {
                    ...change,
                    entity: {
                        ...entity,
                        isSharedByHiddenParent: isSharedByHiddenParent(becca, entityId),
                        ...(view.canWriteNote(entityId) ? {} : { isContentWritable: false })
                    }
                };
        }
        case "branches":
            return filterBranchChange(change, view);
        case "attributes":
            return entity && becca.canSeeNote(entity.noteId) ? change : asErased(change);
        case "attachments":
            return entity && becca.canSeeAttachmentOwner(entity.ownerId) ? change : asErased(change);
        case "revisions":
            return noteId && becca.canSeeNote(noteId) ? change : withoutEntity(change);
        case "note_reordering": {
            const visible = Object.entries(positions ?? {}).filter(([ branchId ]) => branchId in view.branches);
            return becca.canSeeNote(entityId)
                ? { ...change, positions: Object.fromEntries(visible) }
                : withoutEntity(change);
        }
        case "options":
            if (entity && isPluginOptionName(entity.name)) {
                return { ...change, hash: "", entity: { name: entity.name } };
            }
            return entity && isReadable(entity.name)
                ? { ...change, hash: "", entity: { ...entity, value: getReadableValue(entity.name, entity.value) } }
                : withoutEntity(change);
        case "etapi_tokens": {
            const ownerId = getSql().getValue("SELECT userId FROM etapi_tokens WHERE etapiTokenId = ?", [ entityId ]);
            return ownerId === getUserId() ? change : withoutEntity(change);
        }
        default:
            return withoutEntity(change);
    }
}

/** Gives the change of a shared preference the value that the current user has for it. */
function withOwnPreference(change: EntityChange): EntityChange {
    const { entityName, entity } = change;
    if (entityName !== "options" || !entity || isPluginOptionName(entity.name) || !isPreference(entity.name)) {
        return change;
    }
    return { ...change, hash: "", entity: { ...entity, value: optionService.getOptionOrNull(entity.name) } };
}

function hasNotificationChanges(changes: EntityChange[]) {
    return changes.some(({ entityName }) => isNotificationEntityName(entityName));
}

/**
 * The erasure of a notification goes to everyone, as its recipient is no longer known: it holds only
 * the key, which a client without the notification ignores. A record of a channel has no content.
 */
function filterNotificationChange(change: EntityChange, reader: Reader | null): EntityChange {
    if (change.entityName === "notification_channel_records") {
        return change;
    }
    if (change.entityName === "notifications" && change.isErased) {
        return asErased(change);
    }
    return canReadNotification(getOwnerNotificationId(change.entityId), reader)
        ? change
        : withoutEntity(change);
}

/**
 * A client that has dropped a deleted branch reads its two notes from the change to remove it from
 * the tree, so it gets their IDs while the member can see one of them. The ID of any other branch is
 * left out, as it names both notes, unless the branch is erased: the client can still hold it.
 */
function filterBranchChange(change: EntityChange, view: NoteView): EntityChange {
    const { entity } = change;
    if (!entity) {
        return asErased(change);
    }
    if (view.canSeeBranch(entity)) {
        return change;
    }

    const { branchId, noteId, parentNoteId, isDeleted } = entity;
    if (isDeleted && (becca.canSeeNote(noteId) || becca.canSeeNote(parentNoteId))) {
        return { ...asErased(change), isErased: false, entity: { branchId, noteId, parentNoteId, isDeleted: true } };
    }
    return withoutEntity(change);
}

/** The change as an erasure, on which a client drops the copy it holds, if any. */
function asErased({ id, entityName, entityId, isSynced, componentId }: EntityChange): EntityChange {
    return { id, entityName, entityId, isSynced, componentId, isErased: true, hash: "" };
}

/** The change as one of a blob, which clients ignore. */
function withoutEntity({ id, isSynced }: EntityChange): EntityChange {
    return { id, entityName: "blobs", entityId: "", isSynced, isErased: false, hash: "" };
}
