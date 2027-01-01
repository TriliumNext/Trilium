import {
    type AttachmentRow, CANVAS_LIBRARY_MIME, CANVAS_LIBRARY_OFF_LABEL, type CanvasLibraryFile,
    isCanvasLibrary
} from "@triliumnext/commons";

import becca from "../../becca/becca.js";
import BAttachment from "../../becca/entities/battachment.js";
import type BNote from "../../becca/entities/bnote.js";
import { getSql } from "../../services/sql/index.js";

/**
 * The Excalidraw libraries (`.excalidrawlib`) among the file notes and the attachments, by title,
 * for the library of every canvas editor. Files that are turned off, archived or cannot be read are
 * left out, and files with the same content are listed once.
 */
function getLibraryFiles(): CanvasLibraryFile[] {
    const files = new Map<string, CanvasLibraryFile>();
    const addFile = (
        entityName: CanvasLibraryFile["entityName"], entityId: string, file: BNote | BAttachment,
        note: BNote | undefined
    ) => {
        // `becca.notes` keeps the last created note under a second key, also once it is deleted.
        const isOffered = note && !note.isDeleted && !note.isArchived
            && !note.hasOwnedLabel(CANVAS_LIBRARY_OFF_LABEL);
        if (file.blobId && file.isContentAvailable() && isOffered) {
            const { title, blobId } = file;
            files.set(blobId, { entityName, entityId, title, blobId });
        }
    };

    for (const note of Object.values(becca.notes)) {
        if (note.type === "file"
            && isCanvasLibrary(note.mime, note.title, note.getLabelValue("originalFileName"))) {
            addFile("notes", note.noteId, note, note);
        }
    }
    for (const attachment of getLibraryAttachments()) {
        // An attachment of a revision has no note.
        const note = becca.notes[attachment.ownerId];
        addFile("attachments", attachment.attachmentId as string, attachment, note);
    }

    return [ ...files.values() ].sort((a, b) => a.title.localeCompare(b.title));
}

/** Becca does not hold attachments, so the database finds them. */
function getLibraryAttachments() {
    const rows = getSql().getRows<AttachmentRow>(/*sql*/`
        SELECT * FROM attachments
        WHERE isDeleted = 0 AND role = 'file'
            AND (mime = ? OR title LIKE '%.excalidrawlib' OR isProtected = 1)`,
    [ CANVAS_LIBRARY_MIME ]);
    // The database has the titles of protected attachments encrypted, so they are compared here.
    return rows.map((row) => new BAttachment(row))
        .filter(({ mime, title }) => isCanvasLibrary(mime, title));
}

export default { getLibraryFiles };
