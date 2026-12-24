import type { TriliumNotification } from "@triliumnext/commons";
import { type BAttachment, type BAttribute, type BBranch, becca, type BNote, type BRevision } from "@triliumnext/core";

function mapNoteToPojo(note: BNote) {
    return {
        noteId: note.noteId,
        isProtected: note.isProtected,
        title: note.isProtected ? "[protected]" : note.title,
        type: note.type,
        mime: note.mime,
        blobId: note.blobId,
        dateCreated: note.dateCreated,
        dateModified: note.dateModified,
        utcDateCreated: note.utcDateCreated,
        utcDateModified: note.utcDateModified,
        parentNoteIds: note.getParentNotes().map((p) => p.noteId),
        childNoteIds: note.getChildNotes().map((ch) => ch.noteId),
        parentBranchIds: note.getParentBranches().map((p) => p.branchId),
        childBranchIds: note.getChildBranches().map((ch) => ch.branchId),
        attributes: note.getAttributes().filter((attr) => becca.canSeeNote(attr.noteId)).map((attr) => mapAttributeToPojo(attr))
    };
}

function mapBranchToPojo(branch: BBranch) {
    return {
        branchId: branch.branchId,
        noteId: branch.noteId,
        parentNoteId: branch.parentNoteId,
        prefix: branch.prefix,
        notePosition: branch.notePosition,
        isExpanded: branch.isExpanded,
        utcDateModified: branch.utcDateModified
    };
}

function mapAttributeToPojo(attr: BAttribute) {
    return {
        attributeId: attr.attributeId,
        noteId: attr.noteId,
        type: attr.type,
        name: attr.name,
        value: attr.value,
        position: attr.position,
        isInheritable: attr.isInheritable,
        utcDateModified: attr.utcDateModified
    };
}

function mapAttachmentToPojo(attachment: BAttachment) {
    return {
        attachmentId: attachment.attachmentId,
        ownerId: attachment.ownerId,
        role: attachment.role,
        mime: attachment.mime,
        title: attachment.isProtected ? "[protected]" : attachment.title,
        position: attachment.position,
        blobId: attachment.blobId,
        dateModified: attachment.dateModified,
        utcDateModified: attachment.utcDateModified,
        utcDateScheduledForErasureSince: attachment.utcDateScheduledForErasureSince,
        contentLength: attachment.contentLength
    };
}

function mapRevisionToPojo(revision: BRevision) {
    return {
        revisionId: revision.revisionId,
        noteId: revision.noteId,
        type: revision.type,
        mime: revision.mime,
        isProtected: revision.isProtected,
        title: revision.title,
        description: revision.description,
        source: revision.source,
        blobId: revision.blobId,
        dateLastEdited: revision.dateLastEdited,
        dateCreated: revision.dateCreated,
        utcDateLastEdited: revision.utcDateLastEdited,
        utcDateCreated: revision.utcDateCreated,
        utcDateModified: revision.utcDateModified,
        contentLength: revision.contentLength
    };
}

/**
 * A notification without the key of its generation, its revision, the name of its token and its
 * private text. A field that is not set is left out of the JSON.
 */
function mapNotificationToPojo(notification: TriliumNotification) {
    return {
        id: notification.id,
        raisedAt: notification.raisedAt,
        updatedAt: notification.updatedAt,
        state: notification.state,
        type: notification.type,
        category: notification.category,
        attentionLevel: notification.attentionLevel,
        producer: notification.producer,
        tag: notification.tag,
        noteId: notification.noteId,
        title: notification.title,
        description: notification.description,
        icon: notification.icon,
        link: notification.link,
        progress: notification.progress,
        progressLabel: notification.progressLabel,
        actions: notification.actions,
        handler: notification.handler,
        sensitive: notification.sensitive
    };
}

export default {
    mapNoteToPojo,
    mapBranchToPojo,
    mapAttributeToPojo,
    mapAttachmentToPojo,
    mapRevisionToPojo,
    mapNotificationToPojo
};
