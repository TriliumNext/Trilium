import {
    BAttachment, becca, cls, events, getLog, note_service as noteService, options
} from "@triliumnext/core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerOcrHandlers } from "./handlers.js";
import ocrService from "./ocr/ocr_service.js";

const PDF = new TextEncoder().encode("%PDF-1.4 stand-in");

beforeAll(() => {
    registerOcrHandlers();
});

beforeEach(() => {
    setAutoProcess(true);
    vi.spyOn(ocrService, "processNoteOCR").mockResolvedValue(null);
    vi.spyOn(ocrService, "processAttachmentOCR").mockResolvedValue(null);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("automatic OCR on stored content", () => {
    it("recognizes each new file note once and logs what it recognized", async () => {
        vi.mocked(ocrService.processNoteOCR).mockResolvedValueOnce({ text: "hello" } as never);
        const info = vi.spyOn(getLog(), "info");

        const recognizedId = createNote({ type: "file", mime: "application/pdf", content: PDF });
        const blankId = createNote({ type: "file", mime: "application/pdf", content: PDF });
        await settle();

        expect(vi.mocked(ocrService.processNoteOCR).mock.calls)
            .toEqual([ [ recognizedId ], [ blankId ] ]);
        expect(info).toHaveBeenCalledWith(expect.stringContaining(
            `Automatically processed OCR for note ${recognizedId}`));
        expect(info).not.toHaveBeenCalledWith(expect.stringContaining(
            `Automatically processed OCR for note ${blankId}`));
    });

    it("recognizes a file attachment and logs a failure", async () => {
        vi.mocked(ocrService.processAttachmentOCR).mockRejectedValue(new Error("boom"));
        const error = vi.spyOn(getLog(), "error");
        const noteId = createNote({ type: "text", mime: "text/html", content: "<p></p>" });

        const attachmentId = cls.init(() => becca.getNoteOrThrow(noteId).saveAttachment({
            role: "file", mime: "application/pdf", title: "scan.pdf", content: PDF
        }).attachmentId);
        await settle();

        expect(ocrService.processAttachmentOCR).toHaveBeenCalledWith(attachmentId);
        expect(error).toHaveBeenCalledWith(expect.stringContaining(
            `Failed to automatically process OCR for attachment ${attachmentId}: Error: boom`));
    });

    it("leaves other content alone", async () => {
        const textNoteId = createNote({ type: "text", mime: "text/html", content: "<p>text</p>" });
        createNote({ type: "file", mime: "text/plain", content: "plain" });
        cls.init(() => {
            const note = becca.getNoteOrThrow(textNoteId);
            note.saveAttachment({
                role: "canvas", mime: "application/pdf", title: "x", content: PDF
            });
            note.saveRevision();
        });
        events.emit(events.ENTITY_CHANGED, {
            entityName: "blobs",
            entity: new BAttachment({
                ownerId: textNoteId, role: "file", mime: "application/pdf", title: "unsaved"
            })
        });
        await settle();

        expect(ocrService.processNoteOCR).not.toHaveBeenCalled();
        expect(ocrService.processAttachmentOCR).not.toHaveBeenCalled();
    });

    it("does nothing while auto-processing is off", async () => {
        setAutoProcess(false);

        createNote({ type: "file", mime: "application/pdf", content: PDF });
        await settle();

        expect(ocrService.processNoteOCR).not.toHaveBeenCalled();
    });

    it("does nothing and logs no error before the options exist", async () => {
        const error = vi.spyOn(getLog(), "error");
        const option = becca.options["ocrAutoProcessImages"];
        expect(option).toBeDefined();

        delete becca.options["ocrAutoProcessImages"];
        try {
            createNote({ type: "file", mime: "application/pdf", content: PDF });
            await settle();
        } finally {
            becca.options["ocrAutoProcessImages"] = option;
        }

        expect(ocrService.processNoteOCR).not.toHaveBeenCalled();
        expect(error).not.toHaveBeenCalled();
    });
});

interface NoteFixture {
    type: "file" | "text";
    mime: string;
    content: string | Uint8Array;
}

function createNote({ type, mime, content }: NoteFixture) {
    return cls.init(() => noteService.createNewNote({
        parentNoteId: "root", title: "OCR handler", type, mime, content
    }).note.noteId);
}

function setAutoProcess(enabled: boolean) {
    cls.init(() => options.setOption("ocrAutoProcessImages", String(enabled)));
}

/** Waits for the deferred OCR run and for the promise it starts. */
async function settle() {
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
}
