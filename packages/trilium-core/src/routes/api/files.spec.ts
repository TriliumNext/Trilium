import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import {
    CANVAS_ATTACHMENT_MIME, DOCX_MIME, EPUB_MIME_TYPES, getDrawingPictureTitle,
    type NoteReferencesResponse, ODT_MIME
} from "@triliumnext/commons";
import type { PersistedData } from "@triliumnext/commons/src/lib/spreadsheet/workbook_model";
import ExcelJS from "exceljs";
import { OfficeConverter } from "officeparser";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import appInfo from "../../services/app_info.js";
import * as cls from "../../services/context.js";
import noteService from "../../services/notes.js";
import { getPlatform } from "../../services/platform.js";
import protectedSessionService from "../../services/protected_session";
import { getSql } from "../../services/sql/index.js";
import { encodeUtf8 } from "../../services/utils/binary";
import { createTextNote } from "../../test/api_fixtures";
import { CoreApiTester } from "../../test/api_tester";

/**
 * Drives the shared core file/attachment download routes through
 * {@link CoreApiTester} (no Express). These handlers write directly to the
 * response via `res.send(...)`, so the driver captures their status, headers
 * and (JSON round-tripped) body. The spec runs under both the node and
 * standalone (WASM) suites.
 */
let api: CoreApiTester;

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../services/toc/fixtures");

interface AttachmentPojo {
    attachmentId: string;
    title: string;
    mime: string;
}

describe("Files API (core)", () => {
    beforeAll(() => {
        api = CoreApiTester.build();
    });

    describe("note download/open", () => {
        it("downloads the content of a note with the content-type header", async () => {
            const { noteId } = await createTextNote(api, { content: "<p>downloadable</p>" });

            const res = await api.get<string>(`/api/notes/${noteId}/download`);
            expect(res.status).toBe(200);
            expect(res.body).toContain("downloadable");
            expect(res.headers["Content-Type"]).toBeTruthy();
            expect(res.headers["Content-Disposition"]).toBeTruthy();
        });

        it("opens a note inline without a content-disposition header", async () => {
            const { noteId } = await createTextNote(api, { content: "<p>inline view</p>" });

            const res = await api.get<string>(`/api/notes/${noteId}/open`);
            expect(res.status).toBe(200);
            expect(res.body).toContain("inline view");
            expect(res.headers["Content-Disposition"]).toBeUndefined();
        });

        it("opens only the blob that the caller asks for, and any without one", async () => {
            const { noteId } = await createTextNote(api, { content: "<p>current</p>" });
            const { blobId } = becca.getNoteOrThrow(noteId);

            const other = await api.get<string>(`/api/notes/${noteId}/open?blobId=anotherBlob`);
            const expected = await api.get<string>(`/api/notes/${noteId}/open?blobId=${blobId}`);
            const any = await api.get<string>(`/api/notes/${noteId}/open`);

            expect(other.status).toBe(409);
            expect(other.body).not.toContain("current");
            expect(expected.status).toBe(200);
            expect(expected.body).toContain("current");
            expect(any.status).toBe(200);
            expect(any.body).toContain("current");
        });

        it("supports the legacy /api/notes/download/:noteId path", async () => {
            const { noteId } = await createTextNote(api, { content: "<p>legacy</p>" });

            const res = await api.get<string>(`/api/notes/download/${noteId}`);
            expect(res.status).toBe(200);
            expect(res.body).toContain("legacy");
        });

        it("404s when downloading a missing note", async () => {
            const res = await api.get("/api/notes/missingNote123/download");
            expect(res.status).toBe(404);
        });

        it("401s when downloading a protected note without an active protected session", async () => {
            const { noteId } = await createTextNote(api, { content: "<p>secret</p>" });

            // Protecting a note needs the data key; dropping it afterwards leaves exactly the
            // state the download guard rejects (protected note + no protected session).
            protectedSessionService.setDataKey(encodeUtf8("0123456789abcdef")); // exactly 16 bytes
            try {
                expect((await api.put(`/api/notes/${noteId}/protect/1`)).status).toBe(204);
            } finally {
                protectedSessionService.resetDataKey();
            }

            const res = await api.get(`/api/notes/${noteId}/download`);
            expect(res.status).toBe(401);
        });
    });

    describe("attachment download/open", () => {
        async function createAttachment(): Promise<{ noteId: string; attachmentId: string }> {
            const { noteId } = await createTextNote(api, { title: "Has attachment" });

            const save = await api.post(`/api/notes/${noteId}/attachments`, {
                body: {
                    role: "file",
                    mime: "text/plain",
                    title: "attachment.txt",
                    content: "attachment payload"
                }
            });
            expect(save.status).toBe(204);

            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            expect(list.status).toBe(200);
            expect(list.body.length).toBeGreaterThan(0);

            return { noteId, attachmentId: list.body[0].attachmentId };
        }

        it("downloads an attachment created via the API", async () => {
            const { attachmentId } = await createAttachment();

            const res = await api.get<string>(`/api/attachments/${attachmentId}/download`);
            expect(res.status).toBe(200);
            expect(res.body).toContain("attachment payload");
            expect(res.headers["Content-Disposition"]).toBeTruthy();
        });

        it("opens an attachment inline without a content-disposition header", async () => {
            const { attachmentId } = await createAttachment();

            const res = await api.get<string>(`/api/attachments/${attachmentId}/open`);
            expect(res.status).toBe(200);
            expect(res.body).toContain("attachment payload");
            expect(res.headers["Content-Disposition"]).toBeUndefined();
        });

        it("opens only the blob of an attachment that the caller asks for", async () => {
            const { attachmentId } = await createAttachment();
            const { blobId } = becca.getAttachmentOrThrow(attachmentId);

            const other = await api.get<string>(`/api/attachments/${attachmentId}/open?blobId=x`);
            const expected = await api.get<string>(
                `/api/attachments/${attachmentId}/open?blobId=${blobId}`);

            expect(other.status).toBe(409);
            expect(other.body).not.toContain("attachment payload");
            expect(expected.status).toBe(200);
            expect(expected.body).toContain("attachment payload");
        });

        it("downloads and opens a canvas drawing with the images it refers to inside", async () => {
            const { noteId } = await createTextNote(api, { title: "Has a drawing" });
            const scene = { elements: [ { type: "image", fileId: "f1.png" } ], files: {} };
            for (const body of [
                { role: "file", mime: CANVAS_ATTACHMENT_MIME, title: "Canvas.excalidraw",
                    content: JSON.stringify(scene) },
                { role: "image", mime: "image/png", title: "f1.png", content: "abc" }
            ]) {
                const save = await api.post(`/api/notes/${noteId}/attachments`, { body });
                expect(save.status).toBe(204);
            }
            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            const drawing = list.body.find(({ mime }) => mime === CANVAS_ATTACHMENT_MIME);

            for (const action of [ "download", "open" ]) {
                const res = await api.get(`/api/attachments/${drawing?.attachmentId}/${action}`);
                expect(JSON.parse(String(res.body)).files["f1.png"]?.dataURL)
                    .toBe("data:image/png;base64,YWJj");
            }
        });

        it("404s when downloading a missing attachment", async () => {
            const res = await api.get("/api/attachments/missingAttachment123/download");
            expect(res.status).toBe(404);
        });
    });

    /**
     * An SVG served inline is a document, and a document runs its scripts in Trilium's origin. The
     * `/open` routes carry no Content-Disposition, so they are the sink; `/download` is marked
     * `attachment` and must hand back the stored bytes untouched.
     */
    describe("SVG serving", () => {
        const MALICIOUS_SVG = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(document.domain)</script><rect width="10" height="10" onload="alert(1)"/></svg>`;

        async function createSvgNote(mime: string, type = "file"): Promise<string> {
            const res = await api.post<{ note: { noteId: string } }>("/api/notes/root/children?target=into", {
                body: { title: "invoice.svg", type, mime, content: MALICIOUS_SVG }
            });
            expect(res.status).toBe(200);
            return res.body.note.noteId;
        }

        it("strips scripts and event handlers from an SVG file note opened inline", async () => {
            // The shape a crafted `!!!meta.json` produces: type `file`, so no import-time
            // sanitization runs, with an SVG mime that makes the client open it as a document.
            const noteId = await createSvgNote("image/svg+xml");

            const res = await api.get<string>(`/api/notes/${noteId}/open`);
            expect(res.status).toBe(200);
            expect(res.body).not.toContain("<script");
            expect(res.body).not.toContain("onload=");
            expect(res.body).toContain("<rect");
            expect(res.headers["Content-Security-Policy"]).toBeTruthy();
            expect(res.headers["X-Content-Type-Options"]).toBe("nosniff");
            expect(res.headers["Content-Disposition"]).toBeUndefined();
        });

        it("sanitizes an image note opened inline, and the unregistered `image/svg` spelling too", async () => {
            // An ordinary `.svg` upload lands as an image note, whose note actions have the same Open
            // button — the sink is reachable without an import at all.
            for (const mime of [ "image/svg+xml", "image/svg" ]) {
                const noteId = await createSvgNote(mime, "image");

                const res = await api.get<string>(`/api/notes/${noteId}/open`);
                expect(res.status, mime).toBe(200);
                expect(res.body, mime).not.toContain("<script");
                expect(res.headers["Content-Security-Policy"], mime).toBeTruthy();
            }
        });

        it("sanitizes an SVG attachment opened inline", async () => {
            const { noteId } = await createTextNote(api, { title: "Has SVG" });
            const save = await api.post(`/api/notes/${noteId}/attachments`, {
                body: { role: "image", mime: "image/svg+xml", title: "logo.svg", content: MALICIOUS_SVG }
            });
            expect(save.status).toBe(204);
            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            const { attachmentId } = list.body[0];

            const res = await api.get<string>(`/api/attachments/${attachmentId}/open`);
            expect(res.status).toBe(200);
            expect(res.body).not.toContain("<script");
            expect(res.headers["Content-Security-Policy"]).toBeTruthy();
        });

        it("leaves a downloaded SVG byte-for-byte and does not touch non-SVG content", async () => {
            // A download is saved, never rendered, so the user's file has to arrive as it was stored.
            const svgNoteId = await createSvgNote("image/svg+xml");
            const download = await api.get<string>(`/api/notes/${svgNoteId}/download`);
            expect(download.status).toBe(200);
            expect(download.body).toBe(MALICIOUS_SVG);
            expect(download.headers["Content-Disposition"]).toBeTruthy();
            expect(download.headers["Content-Security-Policy"]).toBeUndefined();

            // A non-SVG mime keeps its bytes, scripts and all; the sandbox below keeps them inert.
            const plainId = await createSvgNote("text/plain");
            const plain = await api.get<string>(`/api/notes/${plainId}/open`);
            expect(plain.status).toBe(200);
            expect(plain.body).toContain("<script>");
            expect(plain.headers["Content-Security-Policy"]).toBe("sandbox");
        });
    });

    /** Any other mime that renders as a document runs its scripts the same way an SVG does. */
    describe("HTML and other documents served inline", () => {
        const MALICIOUS_HTML = `<!DOCTYPE html><html><body><script>alert(document.domain)</script></body></html>`;

        async function createNote(mime: string, type = "code"): Promise<string> {
            const res = await api.post<{ note: { noteId: string } }>("/api/notes/root/children?target=into", {
                body: { title: "page.html", type, mime, content: MALICIOUS_HTML }
            });
            expect(res.status).toBe(200);
            return res.body.note.noteId;
        }

        it("sandboxes an HTML note or attachment opened inline", async () => {
            for (const mime of [ "text/html", "application/xhtml+xml", "text/xml" ]) {
                const noteId = await createNote(mime);
                const res = await api.get<string>(`/api/notes/${noteId}/open`);
                expect(res.status, mime).toBe(200);
                expect(res.headers["Content-Type"], mime).toBe(mime);
                expect(res.headers["Content-Security-Policy"], mime).toBe("sandbox");
                expect(res.headers["X-Content-Type-Options"], mime).toBe("nosniff");
                expect(res.body, mime).toBe(MALICIOUS_HTML);
            }

            const { noteId } = await createTextNote(api, { title: "Has HTML" });
            const save = await api.post(`/api/notes/${noteId}/attachments`, {
                body: { role: "file", mime: "text/html", title: "page.html", content: MALICIOUS_HTML }
            });
            expect(save.status).toBe(204);
            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            const { attachmentId } = list.body[0];

            const res = await api.get<string>(`/api/attachments/${attachmentId}/open`);
            expect(res.status).toBe(200);
            expect(res.headers["Content-Security-Policy"]).toBe("sandbox");
            expect(res.headers["X-Content-Type-Options"]).toBe("nosniff");
        });

        it("leaves a PDF opened inline and an HTML download without a sandbox", async () => {
            // Chrome refuses to display a PDF in a sandboxed document.
            const pdfId = await createNote("application/pdf", "file");
            const pdf = await api.get<string>(`/api/notes/${pdfId}/open`);
            expect(pdf.status).toBe(200);
            expect(pdf.headers["Content-Type"]).toBe("application/pdf");
            expect(pdf.headers["Content-Security-Policy"]).toBeUndefined();

            const htmlId = await createNote("text/html");
            const download = await api.get<string>(`/api/notes/${htmlId}/download`);
            expect(download.status).toBe(200);
            expect(download.headers["Content-Disposition"]).toMatch(/^attachment;/);
            expect(download.headers["Content-Security-Policy"]).toBeUndefined();
        });
    });

    /**
     * Writing a file back over a note or an attachment: "upload new revision" on a file note, the
     * PDF viewer saving its annotations, and replacing an attachment's file. The upload arrives as
     * `req.file` — multipart parsed by multer on the server, by the router itself in standalone.
     */
    describe("file uploads", () => {
        async function createFileNote(content = "original"): Promise<string> {
            const res = await api.post<{ note: { noteId: string } }>("/api/notes/root/children?target=into", {
                body: { title: "notes.txt", type: "file", mime: "text/plain", content }
            });
            expect(res.status).toBe(200);
            return res.body.note.noteId;
        }

        function upload(content: string, mimetype = "text/plain", originalname = "new.txt") {
            return { buffer: encodeUtf8(content), mimetype, originalname };
        }

        async function revisionCount(noteId: string): Promise<number> {
            const res = await api.get<unknown[]>(`/api/notes/${noteId}/revisions`);
            return res.body.length;
        }

        it("writes an uploaded file over a note, normalising the mime and recording the file name", async () => {
            const noteId = await createFileNote();

            const res = await api.put(`/api/notes/${noteId}/file`, { file: upload("replaced", "TEXT/Plain") });
            expect(res.status).toBe(200);
            expect(res.body)
                .toEqual({ uploaded: true, blobId: becca.getNoteOrThrow(noteId).blobId });

            const note = becca.getNoteOrThrow(noteId);
            expect(note.getContent().toString()).toBe("replaced");
            expect(note.mime).toBe("text/plain");
            expect(note.getOwnedLabelValue("originalFileName")).toBe("new.txt");
        });

        it("keeps a revision of what it replaced, unless the caller asks to replace outright", async () => {
            const kept = await createFileNote();
            expect(await revisionCount(kept)).toBe(0);
            await api.put(`/api/notes/${kept}/file`, { file: upload("v2") });
            expect(await revisionCount(kept)).toBe(1);

            // `replace=1` is for an editor saving its own work, which would otherwise bury the note
            // in revisions — one per save.
            const replaced = await createFileNote();
            await api.put(`/api/notes/${replaced}/file?replace=1`, { file: upload("v2") });
            expect(await revisionCount(replaced)).toBe(0);
            expect(becca.getNoteOrThrow(replaced).getContent().toString()).toBe("v2");
        });

        it("replaces an attachment's file, keeping a revision of the note holding it", async () => {
            const noteId = await createFileNote();
            expect((await api.post(`/api/notes/${noteId}/attachments`, {
                body: { role: "file", mime: "text/plain", title: "att.txt", content: "att-data" }
            })).status).toBe(204);
            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            const { attachmentId } = list.body[0];

            const res = await api.put(`/api/attachments/${attachmentId}/file`, { file: upload("new-att") });
            expect(res.body).toEqual({
                uploaded: true, blobId: becca.getAttachmentOrThrow(attachmentId).blobId
            });
            expect(becca.getAttachmentOrThrow(attachmentId).getContent().toString()).toBe("new-att");
            expect(await revisionCount(noteId)).toBe(1);

            const drawing = upload("{}", "application/octet-stream", "Drawing.excalidraw");
            await api.put(`/api/attachments/${attachmentId}/file`, { file: drawing });
            expect(becca.getAttachmentOrThrow(attachmentId).mime).toBe(CANVAS_ATTACHMENT_MIME);
        });

        it("drops only the share picture of a drawing whose file it replaces", async () => {
            const { noteId } = await createTextNote(api, { title: "Has drawings" });
            const attach = (role: string, mime: string, title: string) =>
                api.post(`/api/notes/${noteId}/attachments`, {
                    body: { role, mime, title, content: "<svg/>" }
                });
            const getTitles = async () =>
                (await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`)).body
                    .map(({ title }) => title);
            const files = [ "notes.txt", "Canvas.excalidraw", "Other.excalidraw" ];
            await attach("file", "text/plain", files[0]);
            await attach("file", CANVAS_ATTACHMENT_MIME, files[1]);
            await attach("file", CANVAS_ATTACHMENT_MIME, files[2]);
            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            const [ textId, drawingId, otherId ] = files.map((title) =>
                list.body.find((attachment) => attachment.title === title)?.attachmentId ?? "");
            // The picture of the drawing, and look-alikes: one of a file, one not an image.
            await attach("image", "image/svg+xml", getDrawingPictureTitle(drawingId));
            await attach("image", "image/svg+xml", getDrawingPictureTitle(textId));
            await attach("file", "image/svg+xml", getDrawingPictureTitle(otherId));

            for (const [ index, attachmentId ] of [ textId, otherId, drawingId ].entries()) {
                const name = [ "notes.txt", "Other.excalidraw", "Drawing.excalidraw" ][index];
                const file = upload("{}", "application/octet-stream", name);
                await api.put(`/api/attachments/${attachmentId}/file`, { file });
            }
            expect((await getTitles()).sort()).toEqual([
                ...files, getDrawingPictureTitle(textId), getDrawingPictureTitle(otherId)
            ].sort());
        });

        it("reports a request that carries no file instead of writing an empty one", async () => {
            const noteId = await createFileNote();

            const res = await api.put(`/api/notes/${noteId}/file`);
            expect(res.body).toEqual({ uploaded: false, message: "Missing file." });
            expect(becca.getNoteOrThrow(noteId).getContent().toString()).toBe("original");

            expect((await api.post(`/api/notes/${noteId}/attachments`, {
                body: { role: "file", mime: "text/plain", title: "kept.txt", content: "kept-data" }
            })).status).toBe(204);
            const { attachmentId } = (await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`)).body[0];
            const attachmentRes = await api.put(`/api/attachments/${attachmentId}/file`);
            expect(attachmentRes.body).toEqual({ uploaded: false, message: "Missing file." });
            expect(becca.getAttachmentOrThrow(attachmentId).getContent().toString()).toBe("kept-data");
        });
    });

    /**
     * What the audio/video players stream from. A media element seeks by re-requesting a byte range,
     * so these have to answer 206 with exactly the slice asked for — a full body every time would
     * make seeking pull the whole file down again.
     */
    describe("byte-range streaming (open-partial)", () => {
        const PAYLOAD = "0123456789";

        async function createMediaNote(): Promise<string> {
            const res = await api.post<{ note: { noteId: string } }>("/api/notes/root/children?target=into", {
                body: { title: "clip.mp3", type: "file", mime: "audio/mpeg", content: PAYLOAD }
            });
            expect(res.status).toBe(200);
            return res.body.note.noteId;
        }

        function bodyOf(body: unknown): string {
            return Buffer.isBuffer(body) ? body.toString("utf8") : String(body);
        }

        it("serves a note's full content, advertising range support", async () => {
            const noteId = await createMediaNote();

            const res = await api.get(`/api/notes/${noteId}/open-partial`);
            expect(res.status).toBe(200);
            expect(bodyOf(res.body)).toBe(PAYLOAD);
            expect(res.headers["Accept-Ranges"]).toBe("bytes");
            expect(res.headers["Content-Type"]).toBe("audio/mpeg");
            // The ETag is the blobId, so it moves only when the content does.
            expect(res.headers.ETag).toMatch(/^".+"$/);
        });

        it("serves a requested range of a note as 206", async () => {
            const noteId = await createMediaNote();

            const res = await api.get(`/api/notes/${noteId}/open-partial`, { headers: { range: "bytes=3-6" } });
            expect(res.status).toBe(206);
            expect(bodyOf(res.body)).toBe("3456");
            expect(res.headers["Content-Range"]).toBe("bytes 3-6/10");
            expect(res.headers["Content-Length"]).toBe("4");
        });

        it("serves a requested range of an attachment as 206", async () => {
            const { noteId } = await createTextNote(api, { title: "Has media attachment" });
            expect((await api.post(`/api/notes/${noteId}/attachments`, {
                body: { role: "file", mime: "audio/mpeg", title: "clip.mp3", content: PAYLOAD }
            })).status).toBe(204);
            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            const { attachmentId } = list.body[0];

            const res = await api.get(`/api/attachments/${attachmentId}/open-partial`, { headers: { range: "bytes=-2" } });
            expect(res.status).toBe(206);
            expect(bodyOf(res.body)).toBe("89");
            expect(res.headers["Content-Range"]).toBe("bytes 8-9/10");
        });

        it("caps an open-ended range on the standalone build only", async () => {
            const total = 8 * 1024 * 1024 + 10;
            const res = await api.post<{ note: { noteId: string } }>("/api/notes/root/children?target=into", {
                body: { title: "movie.mp4", type: "file", mime: "video/mp4", content: "x".repeat(total) }
            });
            expect(res.status).toBe(200);
            const url = `/api/notes/${res.body.note.noteId}/open-partial`;
            const platform = getPlatform();
            const wasStandalone = platform.isStandalone;

            try {
                Object.assign(platform, { isStandalone: true });
                const capped = await api.get(url, { headers: { range: "bytes=0-" } });
                expect(capped.status).toBe(206);
                expect(capped.headers["Content-Range"]).toBe(`bytes 0-${8 * 1024 * 1024 - 1}/${total}`);

                Object.assign(platform, { isStandalone: false });
                const whole = await api.get(url, { headers: { range: "bytes=0-" } });
                expect(whole.status).toBe(206);
                expect(whole.headers["Content-Range"]).toBe(`bytes 0-${total - 1}/${total}`);
            } finally {
                Object.assign(platform, { isStandalone: wasStandalone });
            }
        });

        it("416s on a range past the end of the content", async () => {
            const noteId = await createMediaNote();

            const res = await api.get(`/api/notes/${noteId}/open-partial`, { headers: { range: "bytes=99-120" } });
            expect(res.status).toBe(416);
            expect(res.headers["Content-Range"]).toBe("bytes */10");
        });

        it("401s for a protected note without an active protected session", async () => {
            const note = becca.getNoteOrThrow(await createMediaNote());
            note.isProtected = true;

            try {
                const res = await api.get(`/api/notes/${note.noteId}/open-partial`);
                expect(res.status).toBe(401);
                expect(bodyOf(res.body)).not.toContain(PAYLOAD);
            } finally {
                note.isProtected = false;
            }
        });

        it("404s for a missing note or attachment", async () => {
            expect((await api.get("/api/notes/missingNote123/open-partial")).status).toBe(404);
            expect((await api.get("/api/attachments/missingAttachment123/open-partial")).status).toBe(404);
        });
    });

    describe("office preview", () => {
        // RTF is the only office format that can be created inline as plain text, which makes
        // it ideal to exercise the real officeparser conversion in both runtimes. It also
        // covers the explicit fileType hint path (RTF auto-detection is unreliable).
        const RTF_CONTENT = String.raw`{\rtf1\ansi Hello {\b World}}`;

        async function createRtfNote(): Promise<string> {
            const res = await api.post<{ note: { noteId: string } }>("/api/notes/root/children?target=into", {
                body: { title: "document.rtf", type: "file", mime: "application/rtf", content: RTF_CONTENT }
            });
            expect(res.status).toBe(200);
            return res.body.note.noteId;
        }

        it("converts an RTF file note to an embeddable HTML fragment", async () => {
            const noteId = await createRtfNote();

            const res = await api.get<string>(`/api/notes/${noteId}/office-preview`);
            // Opened by its address, the HTML of the document must not run in the app's origin.
            expect(res.headers).toMatchObject({ "Content-Security-Policy": "sandbox", "X-Content-Type-Options": "nosniff" });
            expect(res.status).toBe(200);
            expect(res.body).toContain("Hello");
            expect(res.body).toContain("World");
            // fragment mode — no full standalone document wrapper
            expect(res.body).not.toContain("<html");
        });

        it("answers 409 without converting for a blob that the note does not hold", async () => {
            const noteId = await createRtfNote();
            const { blobId } = becca.getNoteOrThrow(noteId);
            const convert = vi.spyOn(OfficeConverter, "convert");

            const refused = await api.get(`/api/notes/${noteId}/office-preview?blobId=another`);

            expect(refused.status).toBe(409);
            expect(refused.body).toMatchObject({ reason: "changed" });
            expect(convert).not.toHaveBeenCalled();
            const preview = await api.get<string>(
                `/api/notes/${noteId}/office-preview?blobId=${blobId}`);
            expect(preview.status).toBe(200);
            expect(preview.body).toContain("Hello");
            convert.mockRestore();
        });

        it("converts an RTF attachment to an embeddable HTML fragment", async () => {
            const { noteId } = await createTextNote(api, { title: "Has office attachment" });
            const save = await api.post(`/api/notes/${noteId}/attachments`, {
                body: { role: "file", mime: "application/rtf", title: "attachment.rtf", content: RTF_CONTENT }
            });
            expect(save.status).toBe(204);
            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);

            const res = await api.get<string>(`/api/attachments/${list.body[0].attachmentId}/office-preview`);
            expect(res.status).toBe(200);
            expect(res.body).toContain("Hello");
        });

        it("answers with the corner of a workbook when the caller asks to trim it", async () => {
            const wb = new ExcelJS.Workbook();
            const sheet = wb.addWorksheet("Data");
            for (let row = 1; row <= 60; row++) {
                for (let col = 1; col <= 40; col++) sheet.getCell(row, col).value = `r${row}c${col}`;
            }
            const noteId = await createXlsxNote(Buffer.from(await wb.xlsx.writeBuffer()));

            const whole = await api.get<string>(`/api/notes/${noteId}/office-preview`);
            const corner = await api.get<string>(`/api/notes/${noteId}/office-preview?trim=1`);

            expect(corner.status).toBe(200);
            expect((corner.body.match(/<td/g) ?? []).length).toBe(20 * 15);
            expect(corner.body).toContain("r1c1");
            expect(corner.body).not.toContain("r60c40");
            expect(corner.body.length).toBeLessThan(whole.body.length / 5);
        });

        it("answers a preview the browser already holds with 304, per content and per trim", async () => {
            const noteId = await createRtfNote();
            const url = `/api/notes/${noteId}/office-preview`;

            const first = await api.get<string>(url);
            const etag = first.headers.ETag;
            expect(etag).toMatch(/^".+"$/);
            expect(first.headers["Cache-Control"]).toBe("no-cache");

            const again = await api.get<string>(url, { headers: { "if-none-match": etag } });
            expect(again.status).toBe(304);
            expect(again.body).toBeFalsy();
            expect(again.headers.ETag).toBe(etag);

            const corner = await api.get<string>(`${url}?trim=1`, { headers: { "if-none-match": etag } });
            expect(corner.status).toBe(200);
            expect(corner.headers.ETag).not.toBe(etag);

            const update = await api.put(`/api/notes/${noteId}/data`, {
                body: { content: String.raw`{\rtf1\ansi Changed}` }
            });
            expect(update.status).toBe(204);
            const changed = await api.get<string>(url, { headers: { "if-none-match": etag } });
            expect(changed.status).toBe(200);
            expect(changed.body).toContain("Changed");
        });

        it("matches an If-None-Match header sent more than once, weak or as a wildcard", async () => {
            const noteId = await createRtfNote();
            const url = `/api/notes/${noteId}/office-preview`;
            const etag = (await api.get(url)).headers.ETag;

            const revalidate = async (header: string | string[]) =>
                (await api.get(url, { headers: { "if-none-match": header } })).status;
            expect(await revalidate([ `"other"`, `W/${etag}` ])).toBe(304);
            expect(await revalidate("*")).toBe(304);
            expect(await revalidate([ `"other"`, `"another"` ])).toBe(200);
        });

        it("keys a release's ETag to its build, so the cache outlives a restart", async () => {
            const noteId = await createRtfNote();
            const url = `/api/notes/${noteId}/office-preview`;
            const build = `${appInfo.appVersion}-${appInfo.buildRevision}`;

            // A dev checkout's build info is a placeholder, so its ETag does not rely on it.
            const devEtag = await withEnv("dev", async () => (await api.get(url)).headers.ETag);
            expect(devEtag).not.toContain(build);

            const releaseEtag = await withEnv("production", async () => (await api.get(url)).headers.ETag);
            expect(releaseEtag).toContain(build);
            expect(await withEnv("production", async () => (await api.get(url)).headers.ETag)).toBe(releaseEtag);
        });

        it("keeps the preview of a protected note out of the browser's cache", async () => {
            const noteId = await createRtfNote();
            protectedSessionService.setDataKey(encodeUtf8("0123456789abcdef")); // exactly 16 bytes
            try {
                expect((await api.put(`/api/notes/${noteId}/protect/1`)).status).toBe(204);

                const res = await api.get<string>(`/api/notes/${noteId}/office-preview`);
                expect(res.status).toBe(200);
                expect(res.body).toContain("Hello");
                expect(res.headers.ETag).toBeUndefined();
                expect(res.headers["Cache-Control"]).toBe("no-store");
            } finally {
                protectedSessionService.resetDataKey();
            }
        });

        it("rejects an unsupported MIME type with 400", async () => {
            const { noteId } = await createTextNote(api, { content: "<p>not office</p>" });

            const res = await api.get(`/api/notes/${noteId}/office-preview`);
            expect(res.status).toBe(400);
        });

        it("404s for a missing note", async () => {
            const res = await api.get("/api/notes/missingNote123/office-preview");
            expect(res.status).toBe(404);
        });

        it("answers an XLSX note with the workbook a spreadsheet note stores, revalidated by ETag", async () => {
            const wb = new ExcelJS.Workbook();
            wb.addWorksheet("Data").getCell("B2").value = "in a cell";
            const noteId = await createXlsxNote(Buffer.from(await wb.xlsx.writeBuffer()));
            const url = `/api/notes/${noteId}/spreadsheet-workbook`;

            const res = await api.get<string>(url);
            expect(res.status).toBe(200);
            expect(res.headers["Content-Type"]).toContain("application/json");
            const { version, workbook } = JSON.parse(res.body) as PersistedData;
            expect(version).toBe(1);
            const sheet = workbook.sheets[workbook.sheetOrder[0]];
            expect(sheet?.name).toBe("Data");
            expect(sheet?.cellData?.[1]?.[1]?.v).toBe("in a cell");

            const etag = res.headers.ETag;
            expect(etag).not.toBe((await api.get(`/api/notes/${noteId}/office-preview`)).headers.ETag);
            expect((await api.get(url, { headers: { "if-none-match": etag } })).status).toBe(304);
        });

        it("answers an XLSX attachment with its workbook too", async () => {
            const wb = new ExcelJS.Workbook();
            wb.addWorksheet("Attached").getCell("A1").value = "from an attachment";
            const xlsxBuffer = Buffer.from(await wb.xlsx.writeBuffer());
            const { noteId } = await createTextNote(api, { title: "Has workbook attachment" });
            const save = await api.post(`/api/notes/${noteId}/attachments`, {
                body: { role: "file", mime: XLSX_MIME, title: "attached.xlsx", content: "" }
            });
            expect(save.status).toBe(204);
            const list = await api.get<AttachmentPojo[]>(`/api/notes/${noteId}/attachments`);
            const attachmentId = list.body[0].attachmentId;
            cls.init(() => getSql().transactional(() => {
                becca.getAttachmentOrThrow(attachmentId).setContent(xlsxBuffer, { forceSave: true });
            }));

            const res = await api.get<string>(`/api/attachments/${attachmentId}/spreadsheet-workbook`);
            expect(res.status).toBe(200);
            const { workbook } = JSON.parse(res.body) as PersistedData;
            expect(workbook.sheets[workbook.sheetOrder[0]]?.cellData?.[0]?.[0]?.v).toBe("from an attachment");
            expect((await api.get(`/api/attachments/${attachmentId}/spreadsheet-workbook`,
                { headers: { "if-none-match": res.headers.ETag } })).status).toBe(304);
        });

        it("rejects a note that holds no workbook with 400", async () => {
            const noteId = await createRtfNote();
            expect((await api.get(`/api/notes/${noteId}/spreadsheet-workbook`)).status).toBe(400);

            // A document labelled as a workbook, which exceljs would open as an empty one.
            const mislabelled = await createXlsxNote(Buffer.from("not a zip"));
            expect((await api.get(`/api/notes/${mislabelled}/spreadsheet-workbook`)).status).toBe(400);
        });

        it("renders an XLSX note through the native spreadsheet pipeline", async () => {
            const wb = new ExcelJS.Workbook();
            const sheet = wb.addWorksheet("Data");
            sheet.getCell("A1").value = "Merged header";
            sheet.mergeCells("A1:B1");
            const amount = sheet.getCell("A2");
            amount.value = 1234.5;
            amount.numFmt = "#,##0.00";
            amount.border = { top: { style: "thin" }, bottom: { style: "thin" } };
            const xlsxBuffer = Buffer.from(await wb.xlsx.writeBuffer());

            const noteId = await createXlsxNote(xlsxBuffer);

            const res = await api.get<string>(`/api/notes/${noteId}/office-preview`);
            expect(res.status).toBe(200);
            expect(res.body).toContain("Merged header");
            // Native-renderer features officeparser's grid lacks: merged cells,
            // number formatting (numfmt) and inline borders...
            expect(res.body).toContain('colspan="2"');
            expect(res.body).toContain("1,234.50");
            expect(res.body).toContain("border");
            // ...and none of officeparser's class-styled A/B/C header chrome.
            expect(res.body).not.toContain("excel-col-header");
        });
    });

    describe("headings of Word and OpenDocument previews", () => {
        const documents = [ { name: "docx", mime: DOCX_MIME }, { name: "odt", mime: ODT_MIME } ];

        afterEach(() => {
            protectedSessionService.resetDataKey();
            vi.restoreAllMocks();
        });

        it.each(documents)("marks the $name preview with the targets it lists", async (testCase) => {
            const { name, mime } = testCase;
            const bytes = readFixture(name);
            const contract = readContract(name);
            const note = createFileNote(bytes, mime);
            const attachment = cls.init(() => note.saveAttachment({
                role: "file", mime, title: `attached.${name}`, content: bytes
            }));

            for (const url of [
                `/api/notes/${note.noteId}`, `/api/attachments/${attachment.attachmentId}`
            ]) {
                const preview = await api.get<string>(`${url}/office-preview`);
                const references = await api.get<NoteReferencesResponse>(`${url}/references`);
                const { targets } = references.body;

                const marked = readMarks(preview.body, "data-toc-heading");
                expect(marked).toHaveLength(contract.headings.length);
                expect(marked).toStrictEqual(targets.filter(({ kind }) => kind === "heading")
                    .map(({ params }) => params?.heading));
                // The anchors follow the headings, sorted by name.
                const anchors = targets.slice(marked.length).map(({ kind, params }) =>
                    kind === "anchor" ? params?.bookmark : kind);
                expect(anchors)
                    .toStrictEqual(contract.bookmarks.toSorted((a, b) => a.localeCompare(b)));
                expect(readMarks(preview.body, "data-toc-bookmark").toSorted())
                    .toStrictEqual(contract.bookmarks.toSorted());
                expect(preview.headers.ETag).toContain(`-full-${name}-`);
                const trimmed = await api.get(`${url}/office-preview?trim=1`);
                expect(trimmed.headers.ETag).toContain(`-trim-${name}-`);
            }
        });

        it("marks a protected preview with the ids of its protected blob", async () => {
            const note = createFileNote(readFixture("docx"), DOCX_MIME);
            protectedSessionService.setDataKey(encodeUtf8("0123456789abcdef"));
            expect((await api.put(`/api/notes/${note.noteId}/protect/1`)).status).toBe(204);

            const preview = await api.get<string>(`/api/notes/${note.noteId}/office-preview`);

            expect(readMarks(preview.body, "data-toc-heading"))
                .toStrictEqual(readContract("docx").protectedIds);
            expect(preview.headers.ETag).toBeUndefined();
        });

        it("leaves the preview of the other office formats unmarked", async () => {
            const res = await api.post<{ note: { noteId: string } }>(
                "/api/notes/root/children?target=into", { body: {
                    title: "document.rtf", type: "file", mime: "application/rtf",
                    content: String.raw`{\rtf1\ansi Hello}`
                } });
            const url = `/api/notes/${res.body.note.noteId}/office-preview`;

            const preview = await api.get<string>(url);

            expect(preview.body).toContain("Hello");
            expect(preview.body).not.toContain("data-toc-heading");
            expect(preview.headers.ETag).toContain("-full-");
        });

        it("sends the body of the format its ETag names, though the note changes", async () => {
            const note = createFileNote(readFixture("docx"), DOCX_MIME);
            const url = `/api/notes/${note.noteId}/office-preview`;
            const setType = (type: string, mime: string) =>
                api.put(`/api/notes/${note.noteId}/type`, { body: { type, mime } });
            const release = holdConversion();

            const request = api.get<string>(url);
            await vi.waitFor(() => expect(OfficeConverter.convert).toHaveBeenCalled());
            expect((await setType("file", "application/pdf")).status).toBe(204);
            release();
            const held = await request;

            expect(held.headers.ETag).toContain("-full-docx-");
            expect(held.body).toContain("data-toc-heading");
            const revalidate = { headers: { "if-none-match": held.headers.ETag } };
            await setType("file", DOCX_MIME);
            expect((await api.get(url, revalidate)).status).toBe(304);

            // Another type with the same MIME type and bytes has no ToC format.
            await setType("image", DOCX_MIME);
            const other = await api.get<string>(url, revalidate);
            expect(other.status).toBe(200);
            expect(other.body).not.toContain("data-toc-heading");
        });
    });
});

describe("entries of EPUB previews", () => {
    const bytes = readFixture("epub");
    const contract = JSON.parse(fs.readFileSync(path.join(FIXTURES, "toc_contract_epub.json"),
        "utf-8")) as { ids: string[]; protectedIds: string[]; headings: { isShown?: false }[] };

    beforeAll(() => {
        api = CoreApiTester.build();
    });

    afterEach(() => {
        protectedSessionService.resetDataKey();
        vi.restoreAllMocks();
    });

    it.each(EPUB_MIME_TYPES)("marks the %s preview with the entries it lists", async (mime) => {
        const note = createFileNote(bytes, mime);
        const attachment = cls.init(() => note.saveAttachment({
            role: "file", mime, title: "attached.epub", content: bytes
        }));

        for (const url of [
            `/api/notes/${note.noteId}`, `/api/attachments/${attachment.attachmentId}`
        ]) {
            const preview = await api.get<string>(`${url}/office-preview`);
            const references = await api.get<NoteReferencesResponse>(`${url}/references`);
            const headings = references.body.targets.filter(({ kind }) => kind === "heading")
                .map(({ params }) => String(params?.heading));

            expect(headings).toStrictEqual(contract.ids.filter((_, index) =>
                contract.headings[index].isShown !== false));
            expect(readMarks(preview.body, "data-toc-heading").flatMap((value) => value.split(" "))
                .toSorted()).toStrictEqual(headings.toSorted());
            expect(preview.headers.ETag).toContain("-full-epub-");
            const trimmed = await api.get(`${url}/office-preview?trim=1`);
            expect(trimmed.headers.ETag).toContain("-trim-epub-");
        }
    });

    it("sends a preview whose pass failed uncached and unmarked, then marks the next one",
        async () => {
        const note = createFileNote(bytes, EPUB_MIME_TYPES[0]);
        const url = `/api/notes/${note.noteId}/office-preview`;
        const current = (await api.get<string>(url)).headers.ETag;
        failMarkedConversions(2);

        for (const headers of [
            {}, { "if-none-match": "\"stale\"" }
        ] as Record<string, string>[]) {
            const failed = await api.get<string>(url, { headers });
            expect(failed.status).toBe(200);
            expect(failed.headers["Cache-Control"]).toBe("no-store");
            expect(failed.headers.ETag).toBeUndefined();
            expect(failed.body).toContain("Chapter 1");
            expect(failed.body).not.toContain("data-toc-heading");
        }

        const marked = await api.get<string>(url);
        expect(marked.headers.ETag).toBe(current);
        expect(marked.body).toContain("data-toc-heading");
        const convert = vi.spyOn(OfficeConverter, "convert").mockClear();
        expect((await api.get(url, { headers: { "if-none-match": current } })).status).toBe(304);
        expect(convert).not.toHaveBeenCalled();
    });

    it("marks a protected preview with the ids of its protected blob, without an ETag",
        async () => {
        const note = createFileNote(bytes, EPUB_MIME_TYPES[0]);
        protectedSessionService.setDataKey(encodeUtf8("0123456789abcdef"));
        expect((await api.put(`/api/notes/${note.noteId}/protect/1`)).status).toBe(204);

        const preview = await api.get<string>(`/api/notes/${note.noteId}/office-preview`);

        expect(readMarks(preview.body, "data-toc-heading").flatMap((value) => value.split(" "))
            .toSorted()).toStrictEqual(contract.protectedIds.filter((_, index) =>
            contract.headings[index].isShown !== false).toSorted());
        expect(preview.headers.ETag).toBeUndefined();
        expect(preview.headers["Cache-Control"]).toBe("no-store");
    });
});

/**
 * Makes the next `count` conversions of a marked archive fail as no input failure does, so that
 * the ToC pass fails and the original bytes are converted.
 */
function failMarkedConversions(count: number) {
    const convert = OfficeConverter.convert.bind(OfficeConverter);
    let failures = count;
    let isMarked = true;
    vi.spyOn(OfficeConverter, "convert").mockImplementation(async (...args) => {
        // The marked archive is converted first, then the original after a failure.
        if (failures > 0 && isMarked) {
            failures--;
            isMarked = false;
            throw new RangeError("Out of memory");
        }
        isMarked = true;
        return convert(...args);
    });
}

/** The contract document `toc_contract.<name>` of the ToC formats. */
function readFixture(name: string) {
    return new Uint8Array(fs.readFileSync(path.join(FIXTURES, `toc_contract.${name}`)));
}

function readContract(name: string) {
    const json = fs.readFileSync(path.join(FIXTURES, `toc_contract_${name}.json`), "utf-8");
    return JSON.parse(json) as { headings: unknown[]; protectedIds: string[]; bookmarks: string[] };
}

/** The values of the attribute `name` in `html`, in document order. */
function readMarks(html: string, name: string) {
    return Array.from(html.matchAll(new RegExp(`${name}="([^"]*)"`, "g")), ([ , value ]) => value);
}

function createFileNote(content: Uint8Array, mime: string) {
    return cls.init(() => noteService.createNewNote({
        parentNoteId: "root", title: "document", type: "file", mime, content
    })).note;
}

/** Holds the next conversion of `officeparser` until the returned function is called. */
function holdConversion() {
    const convert = OfficeConverter.convert.bind(OfficeConverter);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
        release = resolve;
    });
    vi.spyOn(OfficeConverter, "convert").mockImplementationOnce(async (...args) => {
        await gate;
        return convert(...args);
    });
    return release;
}

/** Runs `fn` with `TRILIUM_ENV` reading `env`. */
async function withEnv<T>(env: string, fn: () => Promise<T>): Promise<T> {
    const platform = getPlatform();
    const getEnv = platform.getEnv.bind(platform);
    const spy = vi.spyOn(platform, "getEnv")
        .mockImplementation((key) => key === "TRILIUM_ENV" ? env : getEnv(key));
    try {
        return await fn();
    } finally {
        spy.mockRestore();
    }
}

/**
 * Creates a file note holding a binary `.xlsx` workbook. The JSON note-creation API cannot
 * carry binary content, so the note is created empty through the API and the buffer is
 * written through becca (same pattern as the image route spec).
 */
async function createXlsxNote(xlsxBuffer: Buffer): Promise<string> {
    const res = await api.post<{ note: { noteId: string } }>("/api/notes/root/children?target=into", {
        body: {
            title: "workbook.xlsx",
            type: "file",
            mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            content: ""
        }
    });
    expect(res.status).toBe(200);
    const noteId = res.body.note.noteId;

    cls.init(() =>
        getSql().transactional(() => {
            becca.getNoteOrThrow(noteId).setContent(xlsxBuffer, { forceSave: true });
        })
    );

    return noteId;
}
