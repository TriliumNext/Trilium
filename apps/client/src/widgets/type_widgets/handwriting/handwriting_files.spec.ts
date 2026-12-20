import { beforeEach, describe, expect, it, vi } from "vitest";

import type FAttachment from "../../../entities/fattachment";
import server from "../../../services/server";
import toast from "../../../services/toast";
import { buildNote } from "../../../test/easy-froca";
import { annotatePdf } from "./handwriting_files";
import { openPdf } from "./ink_pdf";

const setNote = vi.hoisted(() => vi.fn());
vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../../services/ws", () => ({ default: { waitForMaxKnownEntityChangeId: vi.fn() } }));
vi.mock("../../../components/app_context", () => ({
    default: { tabManager: { getActiveContext: () => ({ setNote }) } }
}));
vi.mock("./ink_pdf", () => ({ openPdf: vi.fn() }));

describe("annotatePdf", () => {
    const destroy = vi.fn();
    const post = vi.spyOn(server, "post");
    const showError = vi.spyOn(toast, "showError").mockImplementation(() => {});

    beforeEach(() => {
        vi.clearAllMocks();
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
                { ...ofNote, id: "ofAttachment", "~annotates": "owner", "#annotatedAttachment": "att1" },
                { ...ofNote, id: "unrelated" }
            ]
        });
        await annotatePdf(owner);
        expect(setNote).toHaveBeenLastCalledWith("ofNote");

        const attachment = (attachmentId: string) =>
            ({ attachmentId, ownerId: "owner", title: "a.pdf", mime: "application/pdf" }) as FAttachment;
        await annotatePdf(attachment("att1"));
        expect(setNote).toHaveBeenLastCalledWith("ofAttachment");
        expect(openPdf).not.toHaveBeenCalled();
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
