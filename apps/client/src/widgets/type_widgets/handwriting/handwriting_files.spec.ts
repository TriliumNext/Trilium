import i18next from "i18next";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";

import type FAttachment from "../../../entities/fattachment";
import server from "../../../services/server";
import toast from "../../../services/toast";
import ws from "../../../services/ws";
import { buildNote } from "../../../test/easy-froca";
import { TREE_CLIPBOARD_TYPE } from "../../react/hooks/drag";
import {
    annotatePdf, convertToHandwriting, exportThumbnail, getDroppedNoteIds, getImageFiles,
    loadPicture, uploadImage, uploadPdf
} from "./handwriting_files";
import { openPdf } from "./ink_pdf";
import type InkSurface from "./ink_surface";

const setNote = vi.hoisted(() => vi.fn());
const confirm = vi.hoisted(() => vi.fn());
vi.mock("../../../services/dialog", () => ({ default: { confirm } }));
vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../../services/ws", () => ({ default: { waitForMaxKnownEntityChangeId: vi.fn() } }));
vi.mock("../../../components/app_context", () => ({
    default: { tabManager: { getActiveContext: () => ({ setNote }) } }
}));
vi.mock("./ink_pdf", () => ({ openPdf: vi.fn() }));

describe("dropped and pasted data", () => {
    const transfer = (types: string[], text: string, files: File[] = []) =>
        ({ types, files, getData: () => text }) as unknown as DataTransfer;

    it("reads the notes of a drag from the tree only", () => {
        const text = JSON.stringify([ { noteId: "a" }, { title: "none" }, null, { noteId: "b" } ]);
        expect(getDroppedNoteIds(transfer([ TREE_CLIPBOARD_TYPE ], text))).toEqual([ "a", "b" ]);
        expect(getDroppedNoteIds(transfer([ "text/plain" ], text))).toEqual([]);
        expect(getDroppedNoteIds(transfer([ TREE_CLIPBOARD_TYPE ], "{"))).toEqual([]);
        expect(getDroppedNoteIds(transfer([ TREE_CLIPBOARD_TYPE ], "{\"noteId\":\"a\"}")))
            .toEqual([]);
        expect(getDroppedNoteIds(null)).toEqual([]);
    });

    it("picks the images among the files", () => {
        const image = new File([], "a.png", { type: "image/png" });
        const text = new File([], "a.txt", { type: "text/plain" });
        expect(getImageFiles(transfer([ "Files" ], "", [ text, image ]))).toEqual([ image ]);
        expect(getImageFiles(null)).toEqual([]);
    });
});

describe("uploads", () => {
    const upload = vi.fn();
    const originalUpload = server.upload;

    beforeEach(() => {
        upload.mockReset();
        server.upload = upload;
    });

    afterEach(() => {
        server.upload = originalUpload;
        vi.restoreAllMocks();
    });

    it("gives the URL of an uploaded image, and none for one the server refuses", async () => {
        const image = new File([ "x" ], "a.png", { type: "image/png" });
        upload.mockResolvedValue({ uploaded: true, url: "api/attachments/i/image/a.png" });
        expect(await uploadImage("n1", image)).toBe("api/attachments/i/image/a.png");
        expect(upload).toHaveBeenCalledExactlyOnceWith(
            "notes/n1/attachments/upload", image, undefined, "POST");
        upload.mockResolvedValue({ uploaded: false, url: "ignored" });
        expect(await uploadImage("n1", image)).toBeUndefined();
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        upload.mockRejectedValue(new Error("too large"));
        expect(await uploadImage("n1", image)).toBeUndefined();
        expect(logged).toHaveBeenCalledOnce();
    });

    it("gives the URL that opens an uploaded PDF, told by its type or its name", async () => {
        upload.mockResolvedValue({
            uploaded: true, url: "#root/n1?viewMode=attachments&attachmentId=p_1"
        });
        for (const file of [
            new File([], "a", { type: "application/pdf" }), new File([], "SCAN.PDF")
        ]) {
            expect(await uploadPdf("n1", file)).toBe("api/attachments/p_1/open");
        }
        expect(upload).toHaveBeenCalledTimes(2);
        const text = new File([], "a.txt", { type: "text/plain" });
        expect(await uploadPdf("n1", text)).toBeUndefined();
        expect(upload).toHaveBeenCalledTimes(2);

        const pdf = new File([], "a.pdf");
        upload.mockResolvedValue({ uploaded: true, url: "#root/n1" });
        expect(await uploadPdf("n1", pdf)).toBeUndefined();
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        upload.mockRejectedValue(new Error("offline"));
        expect(await uploadPdf("n1", pdf)).toBeUndefined();
        expect(logged).toHaveBeenCalledOnce();
    });
});

describe("convertToHandwriting", () => {
    it("converts only after the warning is confirmed, and tells what was left out", async () => {
        const post = vi.spyOn(server, "post").mockResolvedValue({ skippedElements: 0 });
        const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
        confirm.mockResolvedValue(false);
        await convertToHandwriting("n1");
        expect(confirm.mock.calls[0][0].textContent)
            .toBe("note_actions.convert_to_handwriting_warning");
        expect(post).not.toHaveBeenCalled();

        // The message comes once the converted note has reached the client.
        const messagesBeforeSync: number[] = [];
        const waitForSync = vi.mocked(ws.waitForMaxKnownEntityChangeId)
            .mockImplementation(async () => {
                messagesBeforeSync.push(showMessage.mock.calls.length);
            });
        confirm.mockResolvedValue(true);
        await convertToHandwriting("n1");
        expect(post).toHaveBeenCalledExactlyOnceWith("notes/n1/convert-to-handwriting");
        const successful = [ "note_actions.convert_to_handwriting_successful" ];
        expect(showMessage.mock.calls).toEqual([ successful ]);

        post.mockResolvedValue({ skippedElements: 2 });
        await convertToHandwriting("n1");
        expect(showMessage.mock.calls.slice(1))
            .toEqual([ successful, [ "note_actions.convert_to_handwriting_skipped" ] ]);
        expect(messagesBeforeSync).toEqual([ 0, 1 ]);
        waitForSync.mockReset();
        post.mockRestore();
        showMessage.mockRestore();
    });
});

describe("loadPicture", () => {
    it("loads a picture once, and tries again one that failed", async () => {
        const images: { src: string, onload(): void, onerror(): void }[] = [];
        vi.stubGlobal("Image", class {
            constructor() {
                images.push(this as unknown as typeof images[number]);
            }
        });
        const [ first, second ] = [ loadPicture("api/p.png"), loadPicture("api/p.png") ];
        expect(images.map(({ src }) => src)).toEqual([ "api/p.png" ]);
        images[0].onerror();
        expect(await Promise.all([ first, second ])).toEqual([ undefined, undefined ]);

        const retried = loadPicture("api/p.png");
        expect(images).toHaveLength(2);
        images[1].onload();
        expect(await retried).toBe(images[1]);
        expect(await loadPicture("api/p.png")).toBe(images[1]);
        expect(images).toHaveLength(2);
        vi.unstubAllGlobals();
    });
});

describe("exportThumbnail", () => {
    it("goes without a thumbnail that cannot be drawn, so the note still saves", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const surfaceWith = (picture: () => Promise<object>) =>
            ({ exportThumbnail: picture }) as unknown as InkSurface;
        const thumbnail = { svg: "<svg/>", version: 1 };
        expect(await exportThumbnail(surfaceWith(async () => thumbnail))).toBe(thumbnail);
        expect(logged).not.toHaveBeenCalled();
        expect(await exportThumbnail(surfaceWith(async () => {
            throw new Error("tainted");
        }))).toBeUndefined();
        expect(logged).toHaveBeenCalledOnce();
        logged.mockRestore();
    });
});

describe("annotatePdf", () => {
    const destroy = vi.fn();
    let post: MockInstance<typeof server.post>;
    let showError: MockInstance<typeof toast.showError>;

    beforeEach(() => {
        vi.clearAllMocks();
        post = vi.spyOn(server, "post");
        showError = vi.spyOn(toast, "showError").mockImplementation(() => {});
        post.mockResolvedValue({ noteId: "made", created: true });
        vi.mocked(openPdf).mockResolvedValue({
            pageCount: 2, sizes: [ { width: 794, height: 1123 }, { width: 1123, height: 794 } ],
            render: vi.fn(), destroy
        });
    });

    it("sends the sizes of the pages of a PDF note, and opens the note the server made", async () => {
        const pdf = buildNote({ title: "Slides.pdf", type: "file", mime: "application/pdf" });
        await annotatePdf(pdf);
        expect(openPdf).toHaveBeenCalledExactlyOnceWith(`api/notes/${pdf.noteId}/open`);
        expect(post).toHaveBeenCalledExactlyOnceWith(
            `notes/${pdf.noteId}/annotate-pdf`, { sheets: [ [ 794, 1123 ], [ 1123, 794 ] ] });
        expect(destroy).toHaveBeenCalledOnce();
        expect(setNote).toHaveBeenCalledExactlyOnceWith("made");
    });

    it("opens the annotation that is already there, of the note or of the attachment asked for", async () => {
        const ofNote = { id: "ofNote", title: "Notes", type: "code", mime: "application/vnd.triliumnotes.handwriting+json" } as const;
        const owner = buildNote({
            id: "owner", title: "Slides.pdf", type: "file", mime: "application/pdf",
            children: [
                { ...ofNote, "~annotates": "owner" },
                {
                    ...ofNote, id: "ofAttachment", "~annotates": "owner",
                    "#annotatedAttachment": "att1", "#locale:ro:annotatedAttachment": "other"
                },
                { ...ofNote, id: "unrelated" }
            ]
        });
        await annotatePdf(owner);
        expect(setNote).toHaveBeenLastCalledWith("ofNote");

        const attachment = (attachmentId: string) =>
            ({ attachmentId, ownerId: "owner", title: "a.pdf", mime: "application/pdf" }) as FAttachment;
        const { language } = i18next;
        for (const displayLanguage of [ "en", "ro" ]) {
            setNote.mockClear();
            i18next.language = displayLanguage;
            await annotatePdf(attachment("att1"));
            i18next.language = language;
            expect(setNote, displayLanguage).toHaveBeenLastCalledWith("ofAttachment");
            expect(openPdf).not.toHaveBeenCalled();
        }
        expect(post).not.toHaveBeenCalled();

        // Another attachment of the note has no annotation yet.
        await annotatePdf(attachment("att2"));
        expect(openPdf).toHaveBeenCalledExactlyOnceWith("api/attachments/att2/open");
        expect(post).toHaveBeenCalledExactlyOnceWith("attachments/att2/annotate-pdf", expect.anything());
        expect(setNote).toHaveBeenLastCalledWith("made");
    });

    it("says that a PDF could not be opened, and makes no note", async () => {
        vi.mocked(openPdf).mockResolvedValue(undefined);
        await annotatePdf(buildNote({ title: "Broken.pdf", type: "file", mime: "application/pdf" }));
        expect(showError).toHaveBeenCalledExactlyOnceWith("handwriting.annotate_failed");
        expect(post).not.toHaveBeenCalled();
        expect(setNote).not.toHaveBeenCalled();
    });
});
