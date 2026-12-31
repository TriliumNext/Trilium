import type { Froca } from "../services/froca-interface.js";

export interface FAttachmentRow {
    attachmentId: string;
    ownerId: string;
    role: string;
    mime: string;
    title: string;
    position?: number;
    /** The blob of the content, which an edit of the attachment is based on. */
    blobId?: string;
    isProtected?: boolean;
    dateModified: string;
    utcDateModified: string;
    utcDateScheduledForErasureSince: string;
    contentLength: number;
}

/**
 * Attachment is a file directly tied into a note without
 * being a hidden child.
 */
class FAttachment {
    private froca: Froca;
    attachmentId!: string;
    ownerId!: string;
    role!: string;
    mime!: string;
    title!: string;
    position?: number;
    blobId?: string;
    isProtected!: boolean;
    private dateModified!: string;
    utcDateModified!: string;
    utcDateScheduledForErasureSince!: string;
    contentLength!: number;

    constructor(froca: Froca, row: FAttachmentRow) {
        /** @type {Froca} */
        this.froca = froca;

        this.update(row);
    }

    update(row: FAttachmentRow) {
        this.attachmentId = row.attachmentId;
        this.ownerId = row.ownerId;
        this.role = row.role;
        this.mime = row.mime;
        this.title = row.title;
        this.position = row.position;
        this.blobId = row.blobId;
        this.isProtected = !!row.isProtected;
        this.dateModified = row.dateModified;
        this.utcDateModified = row.utcDateModified;
        this.utcDateScheduledForErasureSince = row.utcDateScheduledForErasureSince;
        this.contentLength = row.contentLength;

        this.froca.attachments[this.attachmentId] = this;
    }

    getNote() {
        return this.froca.notes[this.ownerId];
    }

    async getBlob() {
        return await this.froca.getBlob("attachments", this.attachmentId);
    }
}

export default FAttachment;
