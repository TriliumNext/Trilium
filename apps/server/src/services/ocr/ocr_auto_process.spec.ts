import {
    becca, binary_utils, cls, getImageProvider, imageService, note_service as noteService, options
} from "@triliumnext/core";
import protectedSessionService from "@triliumnext/core/src/services/protected_session.js";
import { createTextNote } from "@triliumnext/core/src/test/api_fixtures.js";
import { CoreApiTester } from "@triliumnext/core/src/test/api_tester.js";
import type { Request, Response } from "express";
import { writeFileSync } from "fs";
import { join } from "path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { processContent } from "../../routes/api/clipper.js";
import senderRoute from "../../routes/api/sender.js";
import shareTargetRoute from "../../routes/api/share_target.js";
import dataDirs from "../data_dir.js";
import { registerOcrHandlers } from "../handlers.js";
import ocrService from "./ocr_service.js";

/**
 * With "Auto-process new files" on, every image the user adds is handed to OCR once its bytes and
 * final MIME type are stored, whichever route stored it (#12947).
 */

/** What OCR saw of an entity at the moment it was asked to process it. */
interface OcrCall {
    id: string;
    mime: string;
    hasContent: boolean;
}

// A 9x16 PNG, large enough for the image provider to decode and re-encode.
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAkAAAAQCAYAAADESFVDAAAAF0lEQVQoU2P8"
    + "DwQMBADjqKLRIGAgKggAzHs/0SoYCGwAAAAASUVORK5CYII=";
const PNG = Buffer.from(PNG_BASE64, "base64");

/** How long each compression takes; a screenshot takes about this long in the reported log. */
const COMPRESSION_MS = 80;

let api: CoreApiTester;
let calls: OcrCall[];

beforeAll(() => {
    api = CoreApiTester.build();
    // As `www.ts` does at startup.
    registerOcrHandlers();
    cls.init(() => options.setOption("ocrAutoProcessImages", "true"));
});

beforeEach(() => {
    calls = [];

    // A warm image provider can compress this PNG within microtasks, before any timer or
    // `setImmediate` callback runs, which a real screenshot never does.
    const imageProvider = getImageProvider();
    const processImage = imageProvider.processImage.bind(imageProvider);
    vi.spyOn(imageProvider, "processImage").mockImplementation(async (...args) => {
        const result = await processImage(...args);
        await new Promise((resolve) => setTimeout(resolve, COMPRESSION_MS));
        return result;
    });

    vi.spyOn(ocrService, "processAttachmentOCR").mockImplementation(async (attachmentId) => {
        const attachment = becca.getAttachment(attachmentId);
        calls.push({
            id: attachmentId,
            mime: attachment?.mime ?? "missing",
            hasContent: !!attachment && cls.init(() => attachment.getContent().length > 0)
        });
        return null;
    });
    vi.spyOn(ocrService, "processNoteOCR").mockImplementation(async (noteId) => {
        const note = becca.getNote(noteId);
        calls.push({
            id: noteId,
            mime: note?.mime ?? "missing",
            hasContent: !!note && cls.init(() => note.getContent().length > 0)
        });
        return null;
    });
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("automatic OCR of new images (#12947)", () => {
    it("recognizes an image pasted into a text note", async () => {
        const { noteId } = await createTextNote(api, { title: "Paste target" });

        const attachmentId = await uploadAttachment(noteId);

        await expectRecognized(attachmentId);
    });

    it("recognizes an image pasted into a protected note in a protected session", async () => {
        protectedSessionService.setDataKey(binary_utils.encodeUtf8("0123456789abcdef"));
        try {
            const noteId = cls.init(() => noteService.createNewNote({
                parentNoteId: "root",
                title: "Protected paste target",
                content: "<p></p>",
                type: "text",
                isProtected: true
            }).note.noteId);

            const attachmentId = await uploadAttachment(noteId);

            await expectRecognized(attachmentId);
        } finally {
            protectedSessionService.resetDataKey();
        }
    });

    it("recognizes the new content of an image note", async () => {
        const { noteId } = cls.init(() => imageService.saveImage("root", PNG, "before.png", true));
        await imageService.awaitImageWrite(noteId);
        calls = [];

        const res = await api.put(`/api/images/${noteId}`, {
            file: pngFile("after.png")
        });
        expect(res.body).toEqual({ uploaded: true });

        await expectRecognized(noteId);
    });

    it("recognizes an image imported as a note", async () => {
        const res = await api.post<{ noteId: string }>("/api/notes/root/notes-import", {
            body: {},
            file: pngFile("imported.png")
        });
        expect(res.status).toBe(200);

        await expectRecognized(res.body.noteId);
    });

    it("recognizes an image imported as an attachment", async () => {
        const { noteId } = await createTextNote(api, { title: "Attachment import target" });

        const res = await api.post(`/api/notes/${noteId}/attachments-import`, {
            body: {},
            file: pngFile("imported.png")
        });
        expect(res.status).toBeLessThan(300);

        await expectRecognized(imageAttachmentOf(noteId));
    });

    it("recognizes an image sent from the sender app", async () => {
        const result = await cls.init(() => senderRoute.uploadImage({
            file: { originalname: "sent.png", mimetype: "image/png", buffer: PNG },
            headers: { "x-local-date": "2025-01-01" }
        } as unknown as Request));

        await expectRecognized((result as { noteId: string }).noteId);
    });

    it("recognizes an image in a web clipping", async () => {
        const noteId = cls.init(() => noteService.createNewNote({
            parentNoteId: "root",
            title: "Clipping",
            content: "<p></p>",
            type: "text"
        }).note.noteId);
        const note = becca.getNoteOrThrow(noteId);

        await cls.init(() => processContent([ {
            src: "https://example.com/clipped.png",
            dataUrl: `data:image/png;base64,${PNG_BASE64}`,
            imageId: "clipped-image"
        } ], note, `<img src="clipped-image">`));

        await expectRecognized(imageAttachmentOf(noteId));
    });

    it("recognizes an image shared from another app", async () => {
        const path = join(dataDirs.TMP_DIR, `ocr-share-${Date.now()}.png`);
        writeFileSync(path, PNG);
        const redirect = vi.fn();

        await cls.init(() => shareTargetRoute.handleShare({
            body: {},
            files: [ { path, originalname: "shared.png", mimetype: "image/png" } ]
        } as unknown as Request, { redirect } as unknown as Response));

        const location = String(redirect.mock.calls[0]?.[1] ?? "");
        const noteId = location.split("/").pop() ?? "";
        expect(becca.getNote(noteId)?.type).toBe("image");

        await expectRecognized(noteId);
    });
});

/** Pastes the PNG into the note as the text editor does and returns the attachment it made. */
async function uploadAttachment(noteId: string): Promise<string> {
    const res = await api.post<{ uploaded: boolean; url: string }>(
        `/api/notes/${noteId}/attachments/upload`, { file: pngFile("image.png") });
    expect(res.body.uploaded).toBe(true);

    const attachmentId = /^api\/attachments\/([^/]+)\/image\//.exec(res.body.url)?.[1];
    expect(attachmentId).toBeTruthy();
    return attachmentId ?? "";
}

function pngFile(originalname: string) {
    return { originalname, mimetype: "image/png", buffer: PNG, size: PNG.length };
}

function imageAttachmentOf(noteId: string): string {
    const attachments = becca.getNoteOrThrow(noteId).getAttachments()
        .filter((attachment) => attachment.role === "image");
    expect(attachments).toHaveLength(1);
    return attachments[0]?.attachmentId ?? "";
}

/** Waits for OCR to be asked about the entity once its PNG bytes are stored. */
async function expectRecognized(id: string) {
    await vi.waitFor(() => {
        expect(calls.filter((call) => call.id === id))
            .toContainEqual({ id, mime: "image/png", hasContent: true });
    });
}
