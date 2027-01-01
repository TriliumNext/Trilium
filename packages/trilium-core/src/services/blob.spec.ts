import { EMPTY_BLOB_ID } from "@triliumnext/commons";
import { describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import { load } from "../becca/becca_loader.js";
import type BNote from "../becca/entities/bnote.js";
import { NotFoundError } from "../errors.js";
import blob from "./blob.js";
import { getContext } from "./context.js";
import protectedSessionService from "./protected_session.js";
import dataEncryption from "./encryption/data_encryption.js";
import notesService from "./notes.js";
import { getSql } from "./sql/index.js";
import { decodeUtf8, encodeUtf8 } from "./utils/binary.js";
import { hash, hashedBlobId } from "./utils/index.js";
import { registerVirtualNoteProvider, unregisterVirtualNoteProvider } from "./virtual_notes.js";

const PROTECTED_KEY = encodeUtf8("0123456789abcdef"); // exactly 16 bytes

describe("blob", () => {
    describe("calculateContentHash", () => {
        it("matches the manual hash of the concatenated blobId, content and text representation", () => {
            const result = blob.calculateContentHash({
                blobId: "blob123",
                content: "hello world",
                textRepresentation: "hello world"
            });

            expect(result).toBe(hash("blob123|hello world|hello world"));
        });

        it("omits the text representation segment when it is falsy", () => {
            const params = { blobId: "blobX", content: "the content" };

            const withNull = blob.calculateContentHash({ ...params, textRepresentation: null });
            const withEmpty = blob.calculateContentHash({ ...params, textRepresentation: "" });

            // No trailing "|..." segment is appended for null/empty text representation.
            expect(withNull).toBe(hash("blobX|the content"));
            expect(withEmpty).toBe(hash("blobX|the content"));
            expect(withNull).toBe(withEmpty);
        });

        it("is deterministic and sensitive to every input", () => {
            const base = { blobId: "b", content: "c", textRepresentation: "t" };

            // Same inputs always produce the same hash.
            expect(blob.calculateContentHash(base)).toBe(blob.calculateContentHash({ ...base }));

            // Changing any single field changes the hash.
            expect(blob.calculateContentHash({ ...base, blobId: "b2" })).not.toBe(blob.calculateContentHash(base));
            expect(blob.calculateContentHash({ ...base, content: "c2" })).not.toBe(blob.calculateContentHash(base));
            expect(blob.calculateContentHash({ ...base, textRepresentation: "t2" })).not.toBe(blob.calculateContentHash(base));
        });

        it("hashes byte content as its UTF-8 text, keeping a byte order mark", () => {
            const hashOf = (content: string | Uint8Array) =>
                blob.calculateContentHash({ blobId: "bb", content, textRepresentation: null });

            expect({
                text: hashOf(encodeUtf8("<p>payload</p>")),
                bom: hashOf(new Uint8Array([ 0xef, 0xbb, 0xbf, 0x41 ])),
                invalid: hashOf(new Uint8Array([ 0x41, 0xff, 0xe2, 0x82 ]))
            }).toEqual({
                text: hashOf("<p>payload</p>"),
                bom: hash("bb|﻿A"),
                invalid: hash("bb|A��")
            });
        });
    });

    describe("processContent (unprotected)", () => {
        it("decodes buffer string content to text and passes through plain strings", () => {
            const buffer = encodeUtf8("héllo — 世界");

            expect(blob.processContent(buffer, false, true)).toBe("héllo — 世界");
            expect(blob.processContent("already a string", false, true)).toBe("already a string");
        });

        it("returns an empty string for null string content", () => {
            expect(blob.processContent(null, false, true)).toBe("");
        });

        it("returns binary content unchanged and substitutes a zero-length buffer for null", () => {
            const payload = Uint8Array.from([1, 2, 3, 254, 255]);
            expect(blob.processContent(payload, false, false)).toBe(payload);

            const result = blob.processContent(null, false, false) as Uint8Array;
            expect(result).toBeInstanceOf(Uint8Array);
            expect(result.length).toBe(0);
        });
    });

    describe("processContent (protected)", () => {
        it("blanks protected content when no protected session is available", () => {
            // No data key set -> session unavailable.
            protectedSessionService.resetDataKey();
            expect(protectedSessionService.isProtectedSessionAvailable()).toBe(false);

            // String content path: encrypted bytes are replaced by "" before decoding.
            expect(blob.processContent(encodeUtf8("secret"), true, true)).toBe("");

            // Binary path: protection blanks the content to the empty string, which
            // is not null, so the zero-length-buffer fallback is skipped and "" is
            // returned verbatim.
            expect(blob.processContent(encodeUtf8("secret"), true, false)).toBe("");
        });

        it("decrypts protected content when a protected session is available", () => {
            protectedSessionService.setDataKey(PROTECTED_KEY);
            try {
                const cipherText = dataEncryption.encrypt(PROTECTED_KEY, "top secret");

                // String content: decrypted bytes are then UTF-8 decoded to text.
                expect(blob.processContent(cipherText, true, true)).toBe("top secret");

                // Binary content: returns the decrypted buffer as-is.
                const binary = blob.processContent(cipherText, true, false) as Uint8Array;
                expect(decodeUtf8(binary)).toBe("top secret");
            } finally {
                protectedSessionService.resetDataKey();
            }
        });

        it("returns an empty string for null protected string content with a session", () => {
            protectedSessionService.setDataKey(PROTECTED_KEY);
            try {
                // decrypt(null) yields null, and the string branch maps null -> "".
                expect(blob.processContent(null, true, true)).toBe("");
            } finally {
                protectedSessionService.resetDataKey();
            }
        });
    });

    describe("encryptTextRepresentation", () => {
        it("passes unprotected text through untouched", () => {
            protectedSessionService.resetDataKey();
            expect(blob.encryptTextRepresentation("extracted text", false)).toBe("extracted text");
        });

        it("encrypts protected text with the data key", () => {
            protectedSessionService.setDataKey(PROTECTED_KEY);
            try {
                const encrypted = blob.encryptTextRepresentation("text read out of a protected image", true);

                // The stored value must not contain the readable text...
                expect(encrypted).not.toContain("protected image");
                // ...and must decrypt back to it with the data key.
                const decrypted = dataEncryption.decrypt(PROTECTED_KEY, encrypted);
                expect(decrypted).toBeInstanceOf(Uint8Array);
                expect(decodeUtf8(decrypted as Uint8Array)).toBe("text read out of a protected image");
            } finally {
                protectedSessionService.resetDataKey();
            }
        });

        it("throws rather than storing protected text when no protected session is available", () => {
            protectedSessionService.resetDataKey();
            expect(() => blob.encryptTextRepresentation("secret", true)).toThrow(/protected session is not available/);
        });
    });

    describe("decryptTextRepresentation", () => {
        it("passes unprotected text through and reports absent text as empty", () => {
            protectedSessionService.resetDataKey();

            expect(blob.decryptTextRepresentation("extracted text", false)).toBe("extracted text");
            expect(blob.decryptTextRepresentation(null, false)).toBe("");
            expect(blob.decryptTextRepresentation(undefined, false)).toBe("");
            expect(blob.decryptTextRepresentation("", true)).toBe("");
        });

        it("round-trips protected text through the encrypting counterpart", () => {
            protectedSessionService.setDataKey(PROTECTED_KEY);
            try {
                const stored = blob.encryptTextRepresentation("text read out of a protected image", true);
                expect(blob.decryptTextRepresentation(stored, true)).toBe("text read out of a protected image");
            } finally {
                protectedSessionService.resetDataKey();
            }
        });

        it("withholds protected text when no protected session is available", () => {
            protectedSessionService.setDataKey(PROTECTED_KEY);
            const stored = blob.encryptTextRepresentation("secret", true);
            protectedSessionService.resetDataKey();

            // The ciphertext must never be handed back in place of the text.
            expect(blob.decryptTextRepresentation(stored, true)).toBe("");
        });

        it("answers with nothing for text encrypted under a different key", () => {
            const otherKey = encodeUtf8("fedcba9876543210"); // exactly 16 bytes
            const foreign = dataEncryption.encrypt(otherKey, "written with another key");

            protectedSessionService.setDataKey(PROTECTED_KEY);
            try {
                // Deciphers to garbage, so the checksum fails and decryptString throws.
                expect(blob.decryptTextRepresentation(foreign, true)).toBe("");
            } finally {
                protectedSessionService.resetDataKey();
            }
        });

        it("answers with nothing when the decrypted text is empty", () => {
            protectedSessionService.setDataKey(PROTECTED_KEY);
            const decrypt = vi.spyOn(protectedSessionService, "decryptString").mockReturnValue(null);
            try {
                expect(blob.decryptTextRepresentation("ciphertext", true)).toBe("");
                expect(decrypt).toHaveBeenCalledWith("ciphertext");
            } finally {
                decrypt.mockRestore();
                protectedSessionService.resetDataKey();
            }
        });

    });

    describe("getBlobPojo", () => {
        it("throws NotFoundError when the entity does not exist", () => {
            expect(() => getContext().init(() => blob.getBlobPojo("notes", "doesNotExist123"))).toThrow(NotFoundError);
        });

        it("throws NotFoundError when the entity's blob row is gone", () => {
            expect(() => getContext().init(() => {
                const { note } = notesService.createNewNote({
                    parentNoteId: "root",
                    title: "blob spec orphaned note",
                    content: "<p>blob spec content whose row is removed</p>",
                    type: "text"
                });
                getSql().execute("DELETE FROM blobs WHERE blobId = ?", [ note.blobId ]);
                return blob.getBlobPojo("notes", note.noteId);
            })).toThrow(/Blob .* was not found/);
        });

        it("derives a virtual note's blob from its provider, nulling binary content", () => {
            const picture = Uint8Array.from([ 0x89, 0x50, 0x4e, 0x47 ]);
            registerVirtualNoteProvider({
                namespace: "_vblob",
                parentNoteId: "_hidden",
                getSubtree: () => [
                    { id: "_vblobText", title: "Text", type: "text" },
                    { id: "_vblobImage", title: "Image", type: "image", mime: "image/png" }
                ],
                getContent: (noteId) => (noteId === "_vblobImage" ? picture : "<p>shipped</p>")
            });
            getContext().init(() => load());

            try {
                expect(blob.getBlobPojo("notes", "_vblobText")).toMatchObject({
                    blobId: hashedBlobId("<p>shipped</p>"), content: "<p>shipped</p>", contentLength: 14, isStubbed: false
                });
                expect(blob.getBlobPojo("notes", "_vblobImage")).toMatchObject({
                    blobId: hashedBlobId(picture), content: null, contentLength: 4
                });
            } finally {
                unregisterVirtualNoteProvider("_vblob");
                getContext().init(() => load());
            }
        });

        it("returns the decoded string content of a text note's blob", () => {
            const { noteId, content, blobId } = getContext().init(() => {
                const { note } = notesService.createNewNote({
                    parentNoteId: "root",
                    title: "blob spec text note",
                    content: "<p>blob spec body</p>",
                    type: "text"
                });

                const pojo = blob.getBlobPojo("notes", note.noteId);
                return { noteId: note.noteId, content: pojo.content, blobId: pojo.blobId };
            });

            expect(content).toBe("<p>blob spec body</p>");
            expect(typeof blobId).toBe("string");
            // The seeded note is the same instance retrieved by getEntity.
            expect(becca.notes[noteId]).toBeDefined();
        });

        it("nulls out the content for a note with binary (non-string) content", () => {
            const binary = Uint8Array.from([0, 1, 2, 3, 4, 5]);

            const { pojoContent, contentLength } = getContext().init(() => {
                const { note } = notesService.createNewNote({
                    parentNoteId: "root",
                    title: "blob spec image note",
                    content: binary,
                    type: "image",
                    mime: "image/png"
                });

                // Sanity: an image note does not have string content.
                expect((note as BNote).hasStringContent()).toBe(false);

                const pojo = blob.getBlobPojo("notes", note.noteId);
                return { pojoContent: pojo.content, contentLength: pojo.contentLength };
            });

            // Binary blobs come back with content nulled but contentLength preserved.
            expect(pojoContent).toBeNull();
            expect(contentLength).toBeGreaterThan(0);
        });

        it("marks a blob as stubbed when content is empty but the blobId is not the empty-content hash", () => {
            const { isStubbed, blobId } = getContext().init(() => {
                const { note } = notesService.createNewNote({
                    parentNoteId: "root",
                    title: "blob spec stub note",
                    content: "<p>content that was withheld by the sync server</p>",
                    type: "text"
                });

                // Simulate a sync stub: the server delivered empty content, but the (content-derived)
                // blobId is still the original non-empty hash.
                getSql().execute("UPDATE blobs SET content = '' WHERE blobId = ?", [note.blobId]);

                const pojo = blob.getBlobPojo("notes", note.noteId);
                return { isStubbed: pojo.isStubbed, blobId: pojo.blobId };
            });

            expect(blobId).not.toBe(EMPTY_BLOB_ID);
            expect(isStubbed).toBe(true);
        });

        it("does not mark a normal (non-empty) blob as stubbed", () => {
            const isStubbed = getContext().init(() => {
                const { note } = notesService.createNewNote({
                    parentNoteId: "root",
                    title: "blob spec normal note",
                    content: "<p>ordinary content</p>",
                    type: "text"
                });
                return blob.getBlobPojo("notes", note.noteId).isStubbed;
            });

            expect(isStubbed).toBe(false);
        });

        it("does not mark a genuinely empty blob as stubbed", () => {
            const { isStubbed, blobId } = getContext().init(() => {
                const { note } = notesService.createNewNote({
                    parentNoteId: "root",
                    title: "blob spec empty note",
                    content: "<p>temporary</p>",
                    type: "text"
                });
                // Empty content hashes to EMPTY_BLOB_ID, so this is a legitimately empty blob, not a stub.
                note.setContent("");

                const pojo = blob.getBlobPojo("notes", note.noteId);
                return { isStubbed: pojo.isStubbed, blobId: pojo.blobId };
            });

            expect(blobId).toBe(EMPTY_BLOB_ID);
            expect(isStubbed).toBe(false);
        });
    });

    describe("getDeletedNoteBlobPojo", () => {
        function createDeletedNote(overrides: { content?: string | Uint8Array; type?: string; mime?: string } = {}) {
            const { note } = notesService.createNewNote({
                parentNoteId: "root",
                title: "deleted blob spec note",
                content: overrides.content ?? "<p>deleted note body</p>",
                type: (overrides.type ?? "text") as any,
                mime: overrides.mime
            });
            // Soft-delete only: the row and its blob survive, so the content stays readable.
            getSql().execute("UPDATE notes SET isDeleted = 1 WHERE noteId = ?", [note.noteId]);
            return note;
        }

        it("throws NotFoundError for a live (not soft-deleted) note", () => {
            expect(() => getContext().init(() => {
                const { note } = notesService.createNewNote({
                    parentNoteId: "root",
                    title: "live note",
                    content: "<p>alive</p>",
                    type: "text"
                });
                return blob.getDeletedNoteBlobPojo(note.noteId);
            })).toThrow(NotFoundError);
        });

        it("throws NotFoundError when the deleted note's blob has been erased", () => {
            expect(() => getContext().init(() => {
                const note = createDeletedNote({ content: "<p>deleted note whose blob was erased</p>" });
                getSql().execute("DELETE FROM blobs WHERE blobId = ?", [ note.blobId ]);
                return blob.getDeletedNoteBlobPojo(note.noteId);
            })).toThrow(/for deleted note .* was not found/);
        });

        it("throws NotFoundError for an unknown note", () => {
            expect(() => getContext().init(() => blob.getDeletedNoteBlobPojo("doesNotExist123"))).toThrow(NotFoundError);
        });

        it("returns the decoded string content of a soft-deleted text note", () => {
            const content = getContext().init(() => blob.getDeletedNoteBlobPojo(createDeletedNote().noteId).content);
            expect(content).toBe("<p>deleted note body</p>");
        });

        it("nulls out the content for a soft-deleted binary note", () => {
            const { content, contentLength } = getContext().init(() => {
                const note = createDeletedNote({ content: Uint8Array.from([0, 1, 2, 3]), type: "image", mime: "image/png" });
                const pojo = blob.getDeletedNoteBlobPojo(note.noteId);
                return { content: pojo.content, contentLength: pojo.contentLength };
            });
            expect(content).toBeNull();
            expect(contentLength).toBeGreaterThan(0);
        });

        it("decrypts a soft-deleted protected note's content when a protected session is available, and blanks it otherwise", () => {
            const noteId = getContext().init(() => {
                const note = createDeletedNote();
                // Turn it into a protected note whose blob holds the encrypted content.
                const cipher = dataEncryption.encrypt(PROTECTED_KEY, "<p>secret deleted body</p>");
                getSql().execute("UPDATE notes SET isProtected = 1 WHERE noteId = ?", [note.noteId]);
                getSql().execute("UPDATE blobs SET content = ? WHERE blobId = ?", [cipher, note.blobId]);
                return note.noteId;
            });

            // Without a session the content is blanked, not leaked.
            protectedSessionService.resetDataKey();
            expect(getContext().init(() => blob.getDeletedNoteBlobPojo(noteId).content)).toBe("");

            // With a session it is decrypted.
            protectedSessionService.setDataKey(PROTECTED_KEY);
            try {
                expect(getContext().init(() => blob.getDeletedNoteBlobPojo(noteId).content)).toBe("<p>secret deleted body</p>");
            } finally {
                protectedSessionService.resetDataKey();
            }
        });
    });

    describe("EMPTY_BLOB_ID", () => {
        it("equals hashedBlobId of empty content", () => {
            // Guards the hard-coded constant in commons (which cannot call hashedBlobId at module load).
            expect(hashedBlobId("")).toBe(EMPTY_BLOB_ID);
        });
    });
});
