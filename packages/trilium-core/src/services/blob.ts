import { BlobRow, EMPTY_BLOB_ID, NoteRow } from "@triliumnext/commons";
import becca from "../becca/becca.js";
import { NotFoundError } from "../errors";
import { getLog } from "./log.js";
import protectedSessionService from "./protected_session.js";
import { getSql } from "./sql/index.js";
import { decodeUtf8 } from "./utils/binary.js";
import dateUtils from "./utils/date.js";
import { hash, hashedBlobId, isStringNote } from "./utils/index.js";
import { getVirtualNoteContent } from "./virtual_notes.js";

function getBlobPojo(entityName: string, entityId: string, opts?: { preview: boolean }) {
    // TODO: Unused opts.
    const entity = becca.getEntity(entityName, entityId);
    if (!entity) {
        throw new NotFoundError(`Entity ${entityName} '${entityId}' was not found.`);
    }

    if (entity.isVirtual) {
        return virtualBlobPojo(entityId);
    }

    const blob = becca.getBlob(entity);
    if (!blob) {
        throw new NotFoundError(`Blob ${entity.blobId} for ${entityName} '${entityId}' was not found.`);
    }

    const pojo = blob.getPojo();

    // Detected before content is decoded/nulled below, off the raw stored length. The client shows an
    // "open on server" placeholder instead of empty content.
    const isStubbed = isSyncStub(pojo.blobId, pojo.contentLength);

    if (!entity.hasStringContent()) {
        pojo.content = null;
    } else {
        pojo.content = processContent(pojo.content, !!entity.isProtected, true) as string | Uint8Array;
    }

    // The extracted text travels with the blob and is protected on the same terms as the content it
    // was read out of, so it is decrypted (or withheld) on the same terms too.
    pojo.textRepresentation = decryptTextRepresentation(pojo.textRepresentation, !!entity.isProtected) || null;

    return { ...pojo, isStubbed };
}

/**
 * Produces a blob POJO for a virtual note. Virtual notes have no `blobs` row — their content comes
 * from the provider that injected them (see `services/virtual_notes.ts`) — so the POJO is derived
 * on the fly. The blobId is hashed from the content exactly as the persisted path does, so the
 * client caches and change-detects it the same way, and an empty page still yields
 * {@link EMPTY_BLOB_ID} rather than looking like a withheld sync stub.
 */
function virtualBlobPojo(noteId: string) {
    const content = getVirtualNoteContent(noteId);
    const isString = typeof content === "string";

    return {
        blobId: hashedBlobId(content),
        // Binary content follows the persisted path, which hands the caller null and lets it fetch
        // the bytes through the dedicated route instead.
        content: isString ? content : null,
        contentLength: content.length,
        textRepresentation: null,
        dateModified: dateUtils.localNowDateTime(),
        utcDateModified: dateUtils.utcNowDateTime(),
        isStubbed: false
    };
}

/**
 * Produces a blob POJO for a soft-deleted (not-yet-erased) note. The normal {@link getBlobPojo}
 * path resolves the note through Becca, which never contains deleted notes — so this reads the
 * soft-deleted `notes` row and its blob directly via SQL instead, without ever loading the note
 * into the cache. Gated on `isDeleted = 1`, so it cannot be used to read live notes.
 *
 * Protected content is decrypted exactly like the normal path: via {@link processContent}, which
 * returns the decrypted content when a protected session is available and an empty string otherwise.
 */
function getDeletedNoteBlobPojo(noteId: string) {
    const sql = getSql();

    const noteRow = sql.getRowOrNull<Pick<NoteRow, "isProtected" | "type" | "mime" | "blobId" | "ownerId">>(
        /*sql*/ `SELECT isProtected, type, mime, blobId, ownerId
                 FROM notes WHERE noteId = ? AND isDeleted = 1`,
        [noteId]
    );

    if (!noteRow || !noteRow.blobId || !becca.canSeeDeletedNote(noteRow.ownerId)) {
        throw new NotFoundError(`Deleted note '${noteId}' was not found.`);
    }

    const blobRow = sql.getRowOrNull<BlobRow>(/*sql*/ `SELECT *, LENGTH(content) AS contentLength FROM blobs WHERE blobId = ?`, [noteRow.blobId]);

    if (!blobRow) {
        // The note is deleted but its blob has already been erased.
        throw new NotFoundError(`Blob '${noteRow.blobId}' for deleted note '${noteId}' was not found.`);
    }

    const pojo = {
        blobId: blobRow.blobId,
        content: blobRow.content as string | Uint8Array | null,
        contentLength: blobRow.contentLength,
        dateModified: blobRow.dateModified,
        utcDateModified: blobRow.utcDateModified
    };

    const isStubbed = isSyncStub(pojo.blobId, pojo.contentLength);

    if (!isStringNote(noteRow.type, noteRow.mime)) {
        pojo.content = null;
    } else {
        pojo.content = processContent(pojo.content, !!noteRow.isProtected, true);
    }

    return { ...pojo, isStubbed };
}

function processContent(content: Uint8Array | string | null, isProtected: boolean, isStringContent: boolean) {
    if (isProtected) {
        if (protectedSessionService.isProtectedSessionAvailable()) {
            content = content === null ? null : protectedSessionService.decrypt(content as Uint8Array);
        } else {
            content = "";
        }
    }

    if (isStringContent) {
        if (content === null) return "";
        return decodeUtf8(content);
    }
    // see https://github.com/zadam/trilium/issues/3523
    // IIRC a zero-sized buffer can be returned as null from the database
    if (content === null) {
        // this will force de/encryption
        content = new Uint8Array(0);
    }

    return content;
}

/**
 * Prepares OCR-extracted text for storage on a blob.
 *
 * The text is a readable copy of what the blob holds, so for a protected entity it has to be encrypted
 * at rest exactly like the content it was derived from — otherwise protecting a note would hide the
 * image while leaving everything written in it in the clear. The counterpart on the way out is
 * {@link processContent}'s handling of `content`: decrypt when a session is available, blank otherwise.
 *
 * A blob's protection state is unambiguous even though the `blobs` table does not record it: a
 * protected entity's blobId is hashed with an `_ENCRYPTED_` prefix (see
 * `AbstractBeccaEntity.getUnencryptedContentForHashCalculation`), so a blob is never shared between a
 * protected and an unprotected entity. Any one of its referencing entities therefore answers for all.
 */
function encryptTextRepresentation(textRepresentation: string, isProtected: boolean): string {
    if (!isProtected) {
        return textRepresentation;
    }

    const encrypted = protectedSessionService.encrypt(textRepresentation);

    if (!encrypted) {
        throw new Error("Cannot encrypt the text representation since protected session is not available.");
    }

    return encrypted;
}

/**
 * Reads OCR-extracted text back off a blob, for every consumer of `blobs.textRepresentation`.
 *
 * The counterpart of {@link encryptTextRepresentation}, and it mirrors what {@link processContent}
 * does for `content`: decrypt when a protected session is available, and answer with nothing when it
 * is not — so a locked note reports no extracted text rather than showing the ciphertext it stores.
 * Text that will not decrypt is treated the same way, since no caller has anything better to do with
 * it than a caller that has no key, and one unreadable blob should not fail the request around it.
 *
 * One inherited edge: a stored value whose length rules out ciphertext altogether takes
 * dataEncryptionService's recovery path for zadam/trilium#510, which hands back what it was given.
 * Nothing writes a value of that shape here ({@link encryptTextRepresentation} is the only writer
 * and always emits real ciphertext), so this is noted rather than defended against.
 */
function decryptTextRepresentation(textRepresentation: string | null | undefined, isProtected: boolean): string {
    if (!textRepresentation) {
        return "";
    }

    if (!isProtected) {
        return textRepresentation;
    }

    if (!protectedSessionService.isProtectedSessionAvailable()) {
        return "";
    }

    try {
        return protectedSessionService.decryptString(textRepresentation) || "";
    } catch {
        getLog().info("Cannot decrypt the text representation of a protected blob.");
        return "";
    }
}

function calculateContentHash({ blobId, content, textRepresentation }: Pick<BlobRow, "blobId" | "content" | "textRepresentation">) {
    const textRepresentationSegment = textRepresentation ? `|${textRepresentation}` : "";
    const text = typeof content === "string" ? content : hashContentDecoder.decode(content);
    return hash(`${blobId}|${text}${textRepresentationSegment}`);
}

/** Decodes byte content as Node's `Buffer.toString()` does, so hashes computed before still match. */
const hashContentDecoder = new TextDecoder("utf-8", { ignoreBOM: true });

/**
 * Whether a stored blob is a sync stub: empty content under a `blobId` that is not the hash of empty
 * content, because the sync server withheld content larger than this device's
 * `syncMaxBlobContentSize`.
 */
function isSyncStub(blobId: string | undefined, contentLength: number) {
    return contentLength === 0 && blobId !== EMPTY_BLOB_ID;
}

export default {
    getBlobPojo,
    isSyncStub,
    getDeletedNoteBlobPojo,
    processContent,
    encryptTextRepresentation,
    decryptTextRepresentation,
    calculateContentHash
};
