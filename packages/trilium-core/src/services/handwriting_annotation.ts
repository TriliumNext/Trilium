import {
    type AnnotatePdfResponse, HANDWRITING_MIME, type ImportedSheet, serializeImportedHandwriting
} from "@triliumnext/commons";
import { t } from "i18next";

import becca from "../becca/becca.js";
import BAttachment from "../becca/entities/battachment.js";
import type BNote from "../becca/entities/bnote.js";
import { ValidationError } from "../errors.js";
import noteService from "./notes.js";
import protectedSessionService from "./protected_session.js";
import { getSql } from "./sql/index.js";

/** The relation from the handwriting note that annotates a PDF to the note that holds the PDF. */
export const ANNOTATES_RELATION = "annotates";
/** The label of such a note whose PDF is an attachment of that note, with the ID of the attachment. */
export const ANNOTATED_ATTACHMENT_LABEL = "annotatedAttachment";

const PDF_MIME = "application/pdf";
/** The most sheets a handwriting note holds, as `MAX_SHEETS` of the client. */
const MAX_SHEETS = 10000;

/**
 * Returns the handwriting note that annotates the PDF `source`, a PDF note or a PDF attachment,
 * making it on the first call: a child of the note that holds the PDF, with a copy of the PDF as
 * an attachment and a sheet for each of its pages. `pageSizes` holds the `[width, height]` of
 * each page in world units, which the client reads from the PDF, as core has no PDF reader.
 *
 * The note annotates its copy, so the ink stays on the pages it was written on when the PDF of
 * `source` is replaced. Must be called within a CLS context.
 */
export function annotatePdf(source: BNote | BAttachment, pageSizes: unknown): AnnotatePdfResponse {
    const attachmentId = source instanceof BAttachment ? source.attachmentId : undefined;
    const isPdf = source.mime === PDF_MIME && (source instanceof BAttachment || source.type === "file");
    if (!isPdf) {
        throw new ValidationError(`'${source.title}' is not a PDF.`);
    }
    const owner = source instanceof BAttachment ? becca.getNoteOrThrow(source.ownerId) : source;

    const existing = owner.getChildNotes().find((child) => child.isHandwriting()
        && child.getRelationValue(ANNOTATES_RELATION) === owner.noteId
        && child.getLabelValue(ANNOTATED_ATTACHMENT_LABEL) === (attachmentId ?? null));
    if (existing) return { noteId: existing.noteId, created: false };

    const sizes = readPageSizes(pageSizes);
    if (!sizes) {
        throw new ValidationError(`The pages of '${source.title}' are missing or cannot be laid out.`);
    }
    if (!source.isContentAvailable()) {
        throw new ValidationError(`The content of '${source.title}' is not available; a protected session may be required.`);
    }
    const pdf = source.getContent();

    return getSql().transactional(() => {
        const { note } = noteService.createNewNote({
            parentNoteId: owner.noteId,
            title: t("handwriting.annotation_title", { title: source.title }),
            content: serializeImportedHandwriting({ paper: "blank", strokes: [], sheets: [] }),
            type: "code",
            mime: HANDWRITING_MIME,
            isProtected: owner.isProtected && protectedSessionService.isProtectedSessionAvailable()
        });
        note.setRelation(ANNOTATES_RELATION, owner.noteId);
        if (attachmentId) note.setLabel(ANNOTATED_ATTACHMENT_LABEL, attachmentId);

        const copy = note.saveAttachment({ role: "file", mime: PDF_MIME, title: source.title, content: pdf });
        const url = `api/attachments/${copy.attachmentId}/open`;
        const sheets: ImportedSheet[] = sizes.map(([ width, height ], page) => ({ width, height, source: { url, page } }));
        noteService.updateNoteData(note.noteId, serializeImportedHandwriting({ paper: "blank", strokes: [], sheets }));
        return { noteId: note.noteId, created: true };
    });
}

/** Returns the `[width, height]` of each page, or `undefined` unless every page has a size. */
function readPageSizes(pageSizes: unknown) {
    if (!Array.isArray(pageSizes) || !pageSizes.length || pageSizes.length > MAX_SHEETS) return undefined;
    const sizes: [ number, number ][] = [];
    for (const size of pageSizes as unknown[]) {
        const [ width, height ] = Array.isArray(size) ? size as unknown[] : [];
        if (!isPositive(width) || !isPositive(height)) return undefined;
        sizes.push([ width, height ]);
    }
    return sizes;
}

function isPositive(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value > 0;
}
