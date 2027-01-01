import { HANDWRITING_MIME } from "@triliumnext/commons";
import i18next from "i18next";
import { describe, expect, it, vi } from "vitest";

import { getContext } from "./context.js";
import { annotatePdf } from "./handwriting_annotation.js";
import noteService from "./notes.js";

describe("annotatePdf (real DB)", () => {
    const PDF = new Uint8Array([ 0x25, 0x50, 0x44, 0x46 ]);
    const SHEETS = [ [ 794, 1123 ], [ 1123, 794 ] ];

    function createPdfNote(title: string) {
        return getContext().init(() => noteService.createNewNote({
            parentNoteId: "root", title, type: "file", mime: "application/pdf", content: PDF
        }).note);
    }

    it("makes a handwriting note under a PDF note, with a copy of the PDF under its pages", () => {
        const pdf = createPdfNote("Slides.pdf");
        const { noteId, created } = getContext().init(() => annotatePdf(pdf, SHEETS));
        expect(created).toBe(true);

        const [ annotation ] = pdf.getChildNotes();
        expect(annotation.noteId).toBe(noteId);
        expect([ annotation.type, annotation.mime ]).toEqual([ "code", HANDWRITING_MIME ]);
        expect(annotation.title).toContain("Slides.pdf");
        expect(annotation.title).not.toBe("Slides.pdf");
        expect(annotation.getRelationValue("annotates")).toBe(pdf.noteId);
        expect(annotation.getLabelValue("annotatedAttachment")).toBeNull();

        const [ copy ] = annotation.getAttachments();
        expect([ copy.role, copy.mime, copy.title ]).toEqual([ "file", "application/pdf", "Slides.pdf" ]);
        expect([ ...(copy.getContent() as Uint8Array) ]).toEqual([ ...PDF ]);
        expect(copy.utcDateScheduledForErasureSince).toBeFalsy();
        const url = `api/attachments/${copy.attachmentId}/open`;
        expect(JSON.parse(annotation.getContent() as string)).toMatchObject({
            layout: "pages", paper: "blank", pdfs: [ url ],
            sheets: [ [ 794, 1123, 0, 0 ], [ 1123, 794, 0, 1 ] ], objects: []
        });

        // Annotating the PDF again finds the note, and makes none.
        expect(getContext().init(() => annotatePdf(pdf, SHEETS))).toEqual({ noteId, created: false });
        expect(pdf.getChildNotes()).toHaveLength(1);
    });

    it("annotates a PDF attachment under its note, apart from the note's other annotations", () => {
        const owner = getContext().init(() => noteService.createNewNote({
            parentNoteId: "root", title: "Lecture", type: "text", content: ""
        }).note);
        const [ first, second ] = getContext().init(() => [ "a.pdf", "b.pdf" ].map((title) =>
            owner.saveAttachment({ role: "file", mime: "application/pdf", title, content: PDF })));

        const a = getContext().init(() => annotatePdf(first, SHEETS));
        const b = getContext().init(() => annotatePdf(second, SHEETS));
        expect(a.noteId).not.toBe(b.noteId);
        expect(getContext().init(() => annotatePdf(first, SHEETS))).toEqual({ noteId: a.noteId, created: false });

        const annotation = owner.getChildNotes().find((child) => child.noteId === a.noteId);
        expect(annotation?.getRelationValue("annotates")).toBe(owner.noteId);
        expect(annotation?.getLabelValue("annotatedAttachment")).toBe(first.attachmentId);
        // The label has an ID, which is the same in every language.
        const { language } = i18next;
        getContext().init(() => annotation?.addLabel("locale:ro:annotatedAttachment", "other"));
        i18next.language = "ro";
        const again = getContext().init(() => annotatePdf(first, SHEETS));
        i18next.language = language;
        expect(again).toEqual({ noteId: a.noteId, created: false });
        // The annotation has a PDF of its own, so the attachment of the note can go.
        const [ copy ] = annotation?.getAttachments() ?? [];
        expect(copy.attachmentId).not.toBe(first.attachmentId);
        expect(copy.title).toBe("a.pdf");

        // Without a protected session, the annotation of a protected note is not protected.
        const third = getContext().init(() =>
            owner.saveAttachment({ role: "file", mime: "application/pdf", title: "c.pdf", content: PDF }));
        owner.isProtected = true;
        try {
            const c = getContext().init(() => annotatePdf(third, SHEETS));
            expect(owner.getChildNotes().find((child) => child.noteId === c.noteId)?.isProtected).toBe(false);
        } finally {
            owner.isProtected = false;
        }
    });

    it("rejects what is not a PDF, unavailable content and pages it cannot lay out", () => {
        const text = getContext().init(() => noteService.createNewNote({
            parentNoteId: "root", title: "Text", type: "text", content: ""
        }).note);
        expect(() => annotatePdf(text, SHEETS)).toThrow("not a PDF");
        const image = getContext().init(() =>
            text.saveAttachment({ role: "image", mime: "image/png", title: "a.png", content: PDF }));
        expect(() => annotatePdf(image, SHEETS)).toThrow("not a PDF");

        const pdf = createPdfNote("Bad.pdf");
        for (const sheets of [ undefined, [], [ 794 ], [ [ 794 ] ], [ [ 794, -1 ] ], [ [ 794, "1123" ] ], "pages" ]) {
            expect(() => annotatePdf(pdf, sheets)).toThrow("pages");
        }
        vi.spyOn(pdf, "isContentAvailable").mockReturnValue(false);
        expect(() => annotatePdf(pdf, SHEETS)).toThrow("not available");
        expect(pdf.getChildNotes()).toHaveLength(0);
    });
});
