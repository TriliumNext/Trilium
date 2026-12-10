import { isAcceptedImageMime } from "@triliumnext/commons";
import {
    type BNote, imageService, importedAttributeName, note_service as noteService,
    special_notes as specialNotesService, utils
} from "@triliumnext/core";
import type { Request } from "express";
import imageType from "image-type";

import etapiTokenService from "../../services/etapi_tokens.js";

async function uploadImage(req: Request) {
    const file = req.file;

    if (!file) {
        return {
            uploaded: false,
            message: `Missing image data.`
        };
    }

    if (!isAcceptedImageMime(file.mimetype)) {
        return [400, `Unknown image type: ${file.mimetype}`];
    }
    if (typeof file.buffer === "string") {
        return [400, "Invalid image content type."];
    }

    const uploadedImageType = await imageType(file.buffer);
    if (!uploadedImageType) {
        return [400, "Unable to determine image type."];
    }
    const originalName = `Sender image.${uploadedImageType.ext}`;

    if (!req.headers["x-local-date"]) {
        return [400, "Invalid local date"];
    }

    const parentNote = await specialNotesService.getInboxNote(req.headers["x-local-date"]);

    const { note, noteId } = imageService.saveImage(parentNote.noteId, file.buffer, originalName, true);

    // The sender opens the note it is told about, so the picture should be in it by then.
    await imageService.awaitImageWrite(noteId);

    const labelsStr = req.headers["x-labels"];

    if (labelsStr?.trim()) {
        setSentLabels(req, note, JSON.parse(labelsStr));
    }

    note.setLabel("sentFromSender");

    return {
        noteId
    };
}

async function saveNote(req: Request) {
    if (!req.headers["x-local-date"] || Array.isArray(req.headers["x-local-date"])) {
        return [400, "Invalid local date"];
    }

    const parentNote = await specialNotesService.getInboxNote(req.headers["x-local-date"]);

    const { note, branch } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title: req.body.title,
        content: req.body.content,
        isProtected: false,
        type: "text",
        mime: "text/html"
    });

    if (req.body.labels) {
        setSentLabels(req, note, req.body.labels);
    }

    return {
        noteId: note.noteId,
        branchId: branch.branchId
    };
}

export default {
    uploadImage,
    saveNote
};

/**
 * Sets the labels sent with a note under the names that an import gives them: no label of the
 * reminder service, and a label that defines a reminder disabled for a token without
 * `notifications:write`.
 */
function setSentLabels(req: Request, note: BNote, labels: { name: string; value: string }[]) {
    const token = etapiTokenService.getTokenByAuthHeader(req.headers.authorization);
    const canSetReminders = etapiTokenService.getPermissions(token).has("notifications:write");

    for (const { name, value } of labels) {
        const savedName = importedAttributeName(
            "label", utils.sanitizeAttributeName(name), { canSetReminders });
        if (savedName !== null) {
            note.setLabel(savedName, value);
        }
    }
}
