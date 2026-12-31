import {
    BAttachment, BNote, events, getLog, handlers, options as optionService
} from "@triliumnext/core";

import ocrService from "./ocr/ocr_service";
export default handlers;

const OCR_CATEGORIES = [ "image", "file" ];

/** Notes and attachments whose new content waits for the current turn to finish. */
const pendingEntities = new Set<BNote | BAttachment>();

/**
 * Runs OCR on every image or file whose content is stored, when "Auto-process new files" is on.
 *
 * Listens to the `blobs` change that `_setContent()` emits whenever a note or attachment gets other
 * content, whichever route stored it. OCR runs on the next turn, after the transaction that stored
 * the content, and once per entity: `createNewNote()` emits the change a second time. The option is
 * missing while `createInitialDatabase()` stores the root note.
 */
export function registerOcrHandlers() {
    events.subscribe(events.ENTITY_CHANGED, ({ entityName, entity }) => {
        if (entityName !== "blobs" || !(entity instanceof BNote || entity instanceof BAttachment)
            || optionService.getOptionOrNull("ocrAutoProcessImages") !== "true") {
            return;
        }

        if (pendingEntities.size === 0) {
            setImmediate(processPending);
        }
        pendingEntities.add(entity);
    });
}

function processPending() {
    const entities = [ ...pendingEntities ];
    pendingEntities.clear();

    for (const entity of entities) {
        if (entity instanceof BNote) {
            const { noteId, type, mime } = entity;
            if (OCR_CATEGORIES.includes(type)) {
                autoProcessOCR(mime, () => ocrService.processNoteOCR(noteId), `note ${noteId}`);
            }
            continue;
        }

        const { attachmentId, role, mime } = entity;
        if (attachmentId && OCR_CATEGORIES.includes(role)) {
            autoProcessOCR(mime, () => ocrService.processAttachmentOCR(attachmentId),
                `attachment ${attachmentId}`);
        }
    }
}

function autoProcessOCR(mime: string, process: () => Promise<unknown>, entityDescription: string) {
    if (!ocrService.getAllSupportedMimeTypes().includes(mime)) {
        return;
    }

    process().then((result) => {
        if (result) {
            getLog().info(
                `Automatically processed OCR for ${entityDescription} with MIME type ${mime}`);
        }
    }).catch((error) => {
        getLog().error(`Failed to automatically process OCR for ${entityDescription}: ${error}`);
    });
}
