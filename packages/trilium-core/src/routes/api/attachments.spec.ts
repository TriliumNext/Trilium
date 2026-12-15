import {
    CANVAS_ATTACHMENT_MIME, type SaveConflictResponse, type SavedAttachmentBase
} from "@triliumnext/commons";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { getImageProvider } from "../../services/image_provider";
import { getSql } from "../../services/sql/index";
import { createTextNote } from "../../test/api_fixtures";
import { CoreApiTester } from "../../test/api_tester";

/**
 * Drives the shared core attachment routes through {@link CoreApiTester} (no
 * Express), so this spec runs under both the node and standalone (WASM) suites.
 */
let api: CoreApiTester;

interface AttachmentPojo {
    attachmentId: string;
    ownerId: string;
    role: string;
    mime: string;
    title?: string;
    blobId: string;
}

interface ConvertResponse {
    note: { noteId: string };
    branch: { parentNoteId: string };
}

/**
 * Saves an attachment on the given note and returns it back by reading the
 * note's attachment list (the save route itself returns 204 with no body).
 */
async function saveAttachment(
    noteId: string,
    { title = "Saved attachment", content = "attachment body" } = {}
): Promise<AttachmentPojo> {
    const save = await api.post(`/api/notes/${noteId}/attachments`, {
        body: { role: "file", mime: "text/plain", title, content }
    });
    expect(save.status).toBe(204);

    const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
    const attachment = list.body.find((a) => a.title === title);
    expect(attachment).toBeTruthy();
    return attachment as AttachmentPojo;
}

/** A 1x1 transparent PNG, small enough to be written out in full. */
const PIXEL_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    "base64"
);

/**
 * Wraps a picture in an icon directory of one entry, which is what an `.ico` is: a container of
 * several sizes rather than an image format of its own. Built here rather than fixtured so the
 * bytes that make it an icon — the type, and the offset the picture starts at — stay readable.
 */
function icoWrapping(image: Buffer): Buffer {
    const directory = Buffer.alloc(22);
    directory.writeUInt16LE(1, 2); // type: icon, as opposed to a cursor
    directory.writeUInt16LE(1, 4); // one entry
    directory.writeUInt8(1, 6); // width
    directory.writeUInt8(1, 7); // height
    directory.writeUInt16LE(1, 10); // colour planes
    directory.writeUInt16LE(32, 12); // bits per pixel
    directory.writeUInt32LE(image.length, 14);
    directory.writeUInt32LE(directory.length, 18); // the picture starts where the directory ends

    return Buffer.concat([ directory, image ]);
}

function attachmentIsDeleted(attachmentId: string): number | null {
    const row = getSql().getRowOrNull<{ isDeleted: number }>(
        "SELECT isDeleted FROM attachments WHERE attachmentId = ?",
        [ attachmentId ]
    );
    return row ? row.isDeleted : null;
}

describe("Attachments API (core)", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
    });

    describe("reading", () => {
        it("returns an empty attachment list for a fresh note", async () => {
            const { noteId } = await createTextNote(api, { title: "No attachments" });

            const res = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            expect(res.status).toBe(200);
            expect(Array.isArray(res.body)).toBe(true);
            expect(res.body).toHaveLength(0);
        });

        it("404s when listing attachments of a missing note", async () => {
            const res = await api.get("/api/notes/missingNote123/attachments");
            expect(res.status).toBe(404);
        });

        it("returns a single attachment by id", async () => {
            const { noteId } = await createTextNote(api, { title: "Owner" });
            const saved = await saveAttachment(noteId, { title: "By id" });

            const res = await api.get<AttachmentPojo>(`/api/attachments/${saved.attachmentId}`);
            expect(res.status).toBe(200);
            expect(res.body.attachmentId).toBe(saved.attachmentId);
            expect(res.body.ownerId).toBe(noteId);
            expect(res.body.title).toBe("By id");
        });

        it("404s for a missing attachment", async () => {
            const res = await api.get("/api/attachments/missingAttachment123");
            expect(res.status).toBe(404);
        });

        it("returns all attachments of the owning note via /all", async () => {
            const { noteId } = await createTextNote(api, { title: "Owner of two" });
            const first = await saveAttachment(noteId, { title: "First" });
            await saveAttachment(noteId, { title: "Second" });

            const res = await api.get<AttachmentPojo[]>(
                `/api/attachments/${first.attachmentId}/all`
            );
            expect(res.status).toBe(200);
            expect(res.body.map((a) => a.title).sort()).toEqual([ "First", "Second" ]);
        });

        it("returns no siblings for an attachment owned by a revision", async () => {
            const { noteId } = await createTextNote(api, { title: "Revision owner" });
            await saveAttachment(noteId, { title: "Copied into the revision" });
            const revision = await api.post<{ revisionId: string }>(`/api/notes/${noteId}/revision`, { body: {} });
            const revisionAttachmentId = getSql().getValue<string>(
                "SELECT attachmentId FROM attachments WHERE ownerId = ?", [ revision.body.revisionId ]
            );
            expect(revisionAttachmentId).toBeTruthy();

            const res = await api.get<AttachmentPojo[]>(`/api/attachments/${revisionAttachmentId}/all`);
            expect(res.status).toBe(200);
            expect(res.body).toEqual([]);
        });

        it("returns the attachment blob", async () => {
            const { noteId } = await createTextNote(api, { title: "Blob owner" });
            const saved = await saveAttachment(noteId, {
                title: "Blob attachment",
                content: "blob content here"
            });

            const res = await api.get<{ blobId: string; content: string }>(
                `/api/attachments/${saved.attachmentId}/blob`
            );
            expect(res.status).toBe(200);
            expect(res.body.blobId).toBeTruthy();
            expect(res.body.content).toContain("blob content here");
        });

        it("returns a preview of the attachment blob", async () => {
            const { noteId } = await createTextNote(api, { title: "Preview owner" });
            const saved = await saveAttachment(noteId, {
                title: "Preview attachment",
                content: "preview body"
            });

            const res = await api.get<{ blobId: string }>(
                `/api/attachments/${saved.attachmentId}/blob`,
                { query: { preview: "true" } }
            );
            expect(res.status).toBe(200);
            expect(res.body.blobId).toBeTruthy();
        });
    });

    describe("uploading", () => {
        it("uploads a non-image file as a 'file' attachment", async () => {
            const { noteId } = await createTextNote(api, { title: "Upload target" });

            const res = await api.post<{ uploaded: boolean; url: string }>(
                `/api/notes/${noteId}/attachments/upload`,
                {
                    file: {
                        originalname: "notes.txt",
                        mimetype: "text/plain",
                        buffer: "file upload content"
                    }
                }
            );
            expect(res.status).toBe(200);
            expect(res.body.uploaded).toBe(true);
            expect(res.body.url).toContain(`#root/${noteId}`);
            expect(res.body.url).toContain("viewMode=attachments");
        });

        it("saves an Excalidraw file as a canvas drawing, whatever type the browser sends", async () => {
            const { noteId } = await createTextNote(api, { title: "Drawing upload target" });
            const drawing = JSON.stringify({ type: "excalidraw", version: 2, elements: [] });

            const res = await api.post<{ uploaded: boolean }>(
                `/api/notes/${noteId}/attachments/upload`,
                {
                    file: {
                        originalname: "Drawing.excalidraw",
                        mimetype: "application/octet-stream",
                        buffer: Buffer.from(drawing)
                    }
                }
            );
            expect(res.body.uploaded).toBe(true);

            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            const [ attachment ] = list.body;
            expect(attachment).toMatchObject({
                role: "file", mime: CANVAS_ATTACHMENT_MIME, title: "Drawing.excalidraw"
            });
            const blob = await api.get<{ content: string }>(
                `/api/attachments/${attachment.attachmentId}/blob`
            );
            expect(blob.body.content).toBe(drawing);
        });

        it("uploads an image file as an image attachment", async () => {
            const { noteId } = await createTextNote(api, { title: "Image upload target" });
            // Minimal 1x1 transparent PNG.
            const png = Buffer.from(
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
                "base64"
            );

            const res = await api.post<{ uploaded: boolean; url: string }>(
                `/api/notes/${noteId}/attachments/upload`,
                {
                    file: {
                        originalname: "pixel.png",
                        mimetype: "image/png",
                        buffer: png
                    }
                }
            );
            expect(res.status).toBe(200);
            expect(res.body.uploaded).toBe(true);
            expect(res.body.url).toContain("/image/");

            // The URL it just handed back has to be fetchable *now*. The editor puts it straight
            // into the document as an image source and the browser asks for it immediately, so an
            // upload that answers before the bytes are stored draws a broken image — the picture
            // shows for a moment from the local copy and is then replaced by nothing.
            const fetched = await api.get(`/${res.body.url}`);

            expect(fetched.status).toBe(200);
            expect((fetched.body as Uint8Array).length).toBeGreaterThan(0);
        });

        it("uploads an ICO as an image rather than as a file", async () => {
            const { noteId } = await createTextNote(api, { title: "Icon upload target" });

            const res = await api.post<{ uploaded: boolean; url: string }>(
                `/api/notes/${noteId}/attachments/upload`,
                {
                    file: {
                        originalname: "site.ico",
                        mimetype: "image/x-icon",
                        buffer: icoWrapping(PIXEL_PNG)
                    }
                }
            );
            expect(res.status).toBe(200);
            expect(res.body.uploaded).toBe(true);
            // A file attachment would answer with a `#root/...?viewMode=attachments` link instead,
            // which is not something an <img> can be pointed at — the whole reason a favicon has to
            // arrive here as an image.
            expect(res.body.url).toContain("/image/");

            const fetched = await api.get(`/${res.body.url}`);
            expect(fetched.status).toBe(200);

            // Stored under the registered type, not the `image/ico` that `image/<ext>` would give,
            // since that is what the image route serves it as.
            const [ attachment ] = (await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`)).body;
            expect(attachment).toMatchObject({ role: "image", mime: "image/x-icon" });
        });

        it("stores a picture unchanged as an image, linked to on request", async () => {
            const { noteId } = await createTextNote(api, { title: "Picture as link target" });
            // Past the 40 characters at which "Upload image" names a picture plain "image".
            const originalname = "a picture with a name long enough to be trimmed.png";
            const processImage = vi.spyOn(getImageProvider(), "processImage");

            const res = await api.post<{ uploaded: boolean; url: string }>(
                `/api/notes/${noteId}/attachments/upload`,
                {
                    query: { link: "true" },
                    file: { originalname, mimetype: "image/png", buffer: PIXEL_PNG }
                }
            );
            expect(res.status).toBe(200);
            expect(res.body.uploaded).toBe(true);

            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            const [ attachment ] = list.body;
            expect(attachment)
                .toMatchObject({ role: "image", mime: "image/png", title: originalname });
            const { attachmentId } = attachment;
            expect(res.body.url)
                .toBe(`#root/${noteId}?viewMode=attachments&attachmentId=${attachmentId}`);

            // Not shrunk, whatever the image compression option says.
            expect(processImage).toHaveBeenCalledWith(expect.anything(), originalname, false);
            processImage.mockRestore();
        });

        it("reports a missing upload when no file is present", async () => {
            const { noteId } = await createTextNote(api, { title: "No file target" });

            const res = await api.post<{ uploaded: boolean; message: string }>(
                `/api/notes/${noteId}/attachments/upload`
            );
            expect(res.status).toBe(200);
            expect(res.body.uploaded).toBe(false);
            expect(res.body.message).toBeTruthy();
        });
    });

    describe("saving", () => {
        it("creates an attachment that can be read back", async () => {
            const { noteId } = await createTextNote(api, { title: "Save target" });
            const saved = await saveAttachment(noteId, { title: "Round trip" });

            expect(saved.attachmentId).toBeTruthy();
            expect(saved.role).toBe("file");
            expect(saved.mime).toBe("text/plain");
        });

        it("updates the attachment matched by title or id, and ignores an unknown matchBy", async () => {
            const { noteId } = await createTextNote(api, { title: "Match owner" });
            const original = await saveAttachment(noteId, { title: "Matched", content: "v1" });

            const byTitle = await api.post(`/api/notes/${noteId}/attachments`, {
                query: { matchBy: "title" },
                body: { role: "file", mime: "text/plain", title: "Matched", content: "v2" }
            });
            expect(byTitle.status).toBe(204);
            const byId = await api.post(`/api/notes/${noteId}/attachments`, {
                query: { matchBy: "attachmentId" },
                body: { attachmentId: original.attachmentId, role: "file", mime: "text/plain", title: "Renamed", content: "v3" }
            });
            expect(byId.status).toBe(204);
            const unknown = await api.post(`/api/notes/${noteId}/attachments`, {
                query: { matchBy: "bogus" },
                body: { attachmentId: original.attachmentId, role: "file", mime: "text/plain", title: "Again", content: "v4" }
            });
            expect(unknown.status).toBe(204);

            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            // Each save matched the existing attachment and replaced its content, so no other one appeared.
            expect(list.body.map((a) => a.attachmentId)).toEqual([ original.attachmentId ]);
        });

        it("refuses a save based on a blob that the attachment no longer has", async () => {
            const { noteId } = await createTextNote(api, { title: "Conflict owner" });
            const original = await saveAttachment(noteId, { title: "Drawing", content: "v1" });
            const url = `/api/notes/${noteId}/attachments`;
            const { attachmentId } = original;
            const row = { attachmentId, role: "file", mime: "text/plain", title: "Drawing" };
            const readContent = async () => (await api.get<{ content: string }>(
                `/api/attachments/${attachmentId}/blob`)).body.content;
            const countRevisions = () => getSql().getValue<number>(
                "SELECT COUNT(*) FROM revisions WHERE noteId = ?", [ noteId ]);

            const saved = await api.post<SavedAttachmentBase>(url, {
                body: { ...row, content: "v2", blobId: original.blobId }
            });
            expect(saved.status).toBe(200);
            expect(saved.body).toMatchObject({ attachmentId, title: "Drawing" });
            expect(saved.body.blobId).not.toBe(original.blobId);

            // Based on the blob that the save above replaced.
            const refused = await api.post<SaveConflictResponse>(url, {
                body: { ...row, content: "v3", blobId: original.blobId }
            });
            expect(refused.status).toBe(409);
            expect(refused.body).toMatchObject({
                reason: "version", type: "text", isVersioned: true,
                attachments: [ { attachmentId, title: "Drawing", blobId: saved.body.blobId } ]
            });
            expect(await readContent()).toBe("v2");

            // Keeping this version saves over the other one, which a revision of the note keeps.
            const revisions = countRevisions();
            const kept = await api.post<SavedAttachmentBase>(url, {
                body: { ...row, content: "v3", blobId: saved.body.blobId, keepOther: true }
            });
            expect(kept.status).toBe(200);
            expect(await readContent()).toBe("v3");
            expect(countRevisions()).toBe(revisions + 1);

            // A save without a blob replaces the attachment as it is, and one keeping needs it.
            const unconditional = await api.post(url, { body: { ...row, content: "v4" } });
            expect(unconditional.status).toBe(204);
            expect(await readContent()).toBe("v4");
            const keepingBlind = await api.post(url, {
                body: { ...row, content: "v5", keepOther: true }
            });
            expect(keepingBlind.status).toBe(400);
            expect(await readContent()).toBe("v4");
        });

        it("checks the blob of a save by title, and creates one without an ID", async () => {
            const { noteId } = await createTextNote(api, { title: "Conflict by title" });
            const original = await saveAttachment(noteId, { title: "Drawing", content: "v1" });
            const url = `/api/notes/${noteId}/attachments`;
            const row = { role: "file", mime: "text/plain", title: "Drawing" };
            const byTitle = { matchBy: "title" };

            const refused = await api.post<SaveConflictResponse>(url, {
                query: byTitle, body: { ...row, content: "v2", blobId: "stale" }
            });
            expect(refused.status).toBe(409);
            const saved = await api.post<SavedAttachmentBase>(url, {
                query: byTitle, body: { ...row, content: "v2", blobId: original.blobId }
            });
            expect(saved.status).toBe(200);
            expect(saved.body.attachmentId).toBe(original.attachmentId);

            const created = await api.post<SavedAttachmentBase>(url, {
                body: { ...row, content: "v3", blobId: "any" }
            });
            expect(created.status).toBe(200);
            expect(created.body.attachmentId).not.toBe(original.attachmentId);

            const invalid = await api.post(url, { body: { ...row, content: "v4", blobId: 42 } });
            expect(invalid.status).toBe(400);
            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            expect(list.body.map((a) => a.attachmentId).toSorted()).toStrictEqual(
                [ original.attachmentId, created.body.attachmentId ].toSorted());
        });

        it("404s when saving an attachment on a missing note", async () => {
            const res = await api.post("/api/notes/missingNote123/attachments", {
                body: { role: "file", mime: "text/plain", title: "x", content: "y" }
            });
            expect(res.status).toBe(404);
        });
    });

    describe("renaming", () => {
        it("renames an attachment and returns the new title on read", async () => {
            const { noteId } = await createTextNote(api, { title: "Rename owner" });
            const saved = await saveAttachment(noteId, { title: "Old title" });

            const rename = await api.put(`/api/attachments/${saved.attachmentId}/rename`, {
                body: { title: "New title" }
            });
            expect(rename.status).toBe(204);

            const res = await api.get<AttachmentPojo>(`/api/attachments/${saved.attachmentId}`);
            expect(res.body.title).toBe("New title");
        });

        it("400s when renaming to an empty title", async () => {
            const { noteId } = await createTextNote(api, { title: "Bad rename owner" });
            const saved = await saveAttachment(noteId, { title: "Keep me" });

            const res = await api.put(`/api/attachments/${saved.attachmentId}/rename`, {
                body: { title: "   " }
            });
            expect(res.status).toBe(400);
        });
    });

    describe("converting to a note", () => {
        it("converts an attachment into a child note", async () => {
            const { noteId } = await createTextNote(api, { title: "Convert owner" });
            const saved = await saveAttachment(noteId, { title: "Becomes a note" });

            const res = await api.post<ConvertResponse>(
                `/api/attachments/${saved.attachmentId}/convert-to-note`
            );
            expect(res.status).toBe(200);
            expect(res.body.note.noteId).toBeTruthy();
            expect(res.body.branch.parentNoteId).toBe(noteId);

            // The converted attachment is soft-deleted.
            expect(attachmentIsDeleted(saved.attachmentId)).toBe(1);
        });

        it("404s when converting a missing attachment", async () => {
            const res = await api.post("/api/attachments/missingAttachment123/convert-to-note");
            expect(res.status).toBe(404);
        });

        it("400s annotating an attachment that is not a PDF", async () => {
            const { noteId } = await createTextNote(api, { title: "Annotate owner" });
            const saved = await saveAttachment(noteId, { title: "Not a PDF" });

            const res = await api.post(`/api/attachments/${saved.attachmentId}/annotate-pdf`, {
                body: { sheets: [ [ 1, 1 ] ] }
            });
            expect(res.status).toBe(400);
        });
    });

    describe("deleting", () => {
        it("soft-deletes an attachment", async () => {
            const { noteId } = await createTextNote(api, { title: "Delete owner" });
            const saved = await saveAttachment(noteId, { title: "To delete" });
            expect(attachmentIsDeleted(saved.attachmentId)).toBe(0);

            const del = await api.delete(`/api/attachments/${saved.attachmentId}`);
            expect(del.status).toBe(204);
            expect(attachmentIsDeleted(saved.attachmentId)).toBe(1);

            const res = await api.get(`/api/attachments/${saved.attachmentId}`);
            expect(res.status).toBe(404);
        });

        it("is a no-op (204) when deleting a missing attachment", async () => {
            const res = await api.delete("/api/attachments/missingAttachment123");
            expect(res.status).toBe(204);
        });
    });
});
