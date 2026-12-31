import { DOCX_MIME } from "@triliumnext/commons";
import type { Response } from "../../http_interface";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import type BAttachment from "../../becca/entities/battachment.js";
import type BBranch from "../../becca/entities/bbranch.js";
import type BNote from "../../becca/entities/bnote.js";
import type { ExportFormat } from "../../meta.js";
import TaskContext from "../task_context.js";
import { buildNote } from "../../test/becca_easy_mocking.js";
import { registerVirtualNoteProvider, unregisterVirtualNoteProvider } from "../virtual_notes.js";
import singleExportService, { mapByNoteType, type SingleExportFormat } from "./single.js";

describe("Note type mappings", () => {
    it("supports mermaid note", () => {
        const note = buildNote({
            type: "mermaid",
            title: "New note"
        });

        expect(mapByNoteType(note, "", "html")).toMatchObject({
            extension: "mermaid",
            mime: "text/vnd.mermaid"
        });
    });

    it("strips CKEditor's data-list-item-id from single-note HTML and Markdown exports", () => {
        // The bullet converts to Markdown syntax; the list inside the table survives as raw HTML —
        // neither should carry the editor-only id in either format.
        const note = buildNote({ type: "text", title: "Listy" });
        const content = `<ul><li data-list-item-id="e0123">Bullet</li></ul>`
            + `<table><tbody><tr><td><ul><li data-list-item-id="e4567">Cell</li></ul></td></tr></tbody></table>`;

        for (const format of ["html", "markdown"] as const) {
            const { payload } = mapByNoteType(note, content, format);
            expect(payload).not.toContain("data-list-item-id");
            expect(payload).toContain("Bullet");
            expect(payload).toContain("Cell");
        }
    });

    it("inlines both of a link preview's picture attachments as base64 in single-note HTML export", () => {
        // A link preview references its card image and its favicon from `data-image` and
        // `data-favicon`, not from an <img src>; the single-file export must inline both the same
        // way to stay self-contained.
        const note = buildNote({ type: "text", title: "Preview" });
        const fakeAttachment = {
            mime: "image/jpeg",
            getContent: () => new Uint8Array([1, 2, 3])
        } as unknown as BAttachment;
        const getAttachment = vi.spyOn(becca, "getAttachment").mockReturnValue(fakeAttachment);

        try {
            const content = `<section class="link-embed" data-url="https://example.com"`
                + ` data-image="api/attachments/att1/image/preview.jpg"`
                + ` data-favicon="api/attachments/att2/image/favicon.ico"></section>`;
            const { payload } = mapByNoteType(note, content, "html");

            expect(getAttachment).toHaveBeenCalledWith("att1");
            expect(getAttachment).toHaveBeenCalledWith("att2");
            expect(payload).toContain(`data-image="data:image/jpeg;base64,AQID"`);
            expect(payload).toContain(`data-favicon="data:image/jpeg;base64,AQID"`);
            expect(payload).not.toContain("api/attachments");
        } finally {
            getAttachment.mockRestore();
        }
    });

    it("exports a spreadsheet note verbatim with a .triliumsheet extension", () => {
        // Like canvas/mermaid, single-note spreadsheet export is a lossless raw dump of the stored
        // Univer workbook JSON — no conversion (the editor's own CSV/XLSX buttons cover interchange).
        const content = JSON.stringify({ workbook: { id: "wb", sheetOrder: ["s1"], sheets: { s1: {} } } });
        const note = buildNote({ type: "spreadsheet", mime: "text/x-spreadsheet", title: "Budget" });

        const result = mapByNoteType(note, content, "html");

        expect(result).toMatchObject({
            extension: "triliumsheet",
            mime: "application/json"
        });
        // Byte-for-byte: the payload is the stored workbook, untouched.
        expect(result.payload).toBe(content);
    });

    it("exports mind map notes as their JSON content with a .triliummind extension", () => {
        const content = JSON.stringify({ nodeData: { id: "root", topic: "Root", children: [] } });
        const note = buildNote({ type: "mindMap", mime: "application/json", title: "Mind map" });
        for (const format of [ "html", "markdown" ] as ExportFormat[]) {
            expect(mapByNoteType(note, content, format)).toMatchObject({
                payload: content,
                extension: "triliummind",
                mime: "application/json"
            });
        }
    });

    it("falls back to a raw .dat dump for note types without a dedicated mapping", () => {
        // book/webView/… aren't handled explicitly; rather than a zero-byte `.undefined`, they
        // export their raw content with a generic extension (mirrors the zip export's `dat` fallback).
        const note = buildNote({ type: "book", mime: "", title: "My book" });
        expect(mapByNoteType(note, "raw contents", "html")).toMatchObject({
            payload: "raw contents",
            extension: "dat",
            mime: "application/octet-stream"
        });

        // A note carrying its own MIME keeps it in the Content-Type.
        const webView = buildNote({ type: "webView", mime: "text/html", title: "Site" });
        expect(mapByNoteType(webView, "x", "html")).toMatchObject({ extension: "dat", mime: "text/html" });
    });

    it("keeps the document of a text note that already has one", () => {
        const text = buildNote({ type: "text", title: "Page" });
        const { payload } = mapByNoteType(text, "<HTML><body><p>Hi</p></body></HTML>", "html");
        expect(payload).not.toContain("<meta");
        expect(payload).toContain("<p>Hi</p>");
    });

    it("dumps canvas, relation map and search notes verbatim as JSON", () => {
        const cases = [
            { type: "canvas" as const, extension: "excalidraw" },
            { type: "relationMap" as const, extension: "triliumrelmap" },
            { type: "search" as const, extension: "json" }
        ];

        for (const { type, extension } of cases) {
            const note = buildNote({ type, title: "Raw" });
            expect(mapByNoteType(note, "{}", "html")).toMatchObject({ payload: "{}", extension, mime: "application/json" });
        }
    });

    it("refuses binary content, which has no single-file text representation", () => {
        const note = buildNote({ type: "text", title: "Binary" });

        expect(() => mapByNoteType(note, new Uint8Array([1, 2, 3]), "html")).toThrow("Unsupported content type for export.");
    });
});

describe("single-note HTML inlining", () => {
    /** Runs a text note's HTML through the export, which is what applies the inlining. */
    function exportHtml(content: string) {
        return String(mapByNoteType(buildNote({ type: "text", title: "Inliner" }), content, "html").payload);
    }

    it("inlines an embedded image note as a base64 data URI", () => {
        const imageNote = buildNote({ type: "image", mime: "image/png", title: "pic.png" });
        vi.spyOn(imageNote, "getContent").mockReturnValue(new Uint8Array([1, 2, 3]));
        const getNote = vi.spyOn(becca, "getNote").mockReturnValue(imageNote);

        try {
            const payload = exportHtml(`<p><img src="api/images/img1/pic.png"></p>`);

            expect(getNote).toHaveBeenCalledWith("img1");
            expect(payload).toContain(`src="data:image/png;base64,AQID"`);
            expect(payload).not.toContain("api/images");
        } finally {
            getNote.mockRestore();
        }
    });

    it("inlines an image note whose content is text, an SVG being the case in point", () => {
        // An SVG is markup, so its content comes back as a string rather than as bytes. Skipping it on
        // that basis left the exported file naming `api/images/<id>` — an address that resolves only
        // in the instance it came from, and there to whatever note holds that id now.
        const svgNote = buildNote({ type: "image", mime: "image/svg+xml", title: "icon.svg" });
        vi.spyOn(svgNote, "getContent").mockReturnValue("<svg/>");
        const getNote = vi.spyOn(becca, "getNote").mockReturnValue(svgNote);

        try {
            const payload = exportHtml(`<p><img src="api/images/img1/icon.svg"></p>`);

            expect(payload).toContain(`src="data:image/svg+xml;base64,${btoa("<svg/>")}"`);
            expect(payload).not.toContain("api/images");
        } finally {
            getNote.mockRestore();
        }
    });

    it("leaves an embedded image alone when the note is missing or is not an image", () => {
        const textNote = buildNote({ type: "text", mime: "text/html", title: "Not an image" });
        const getNote = vi.spyOn(becca, "getNote");

        try {
            for (const stub of [null, textNote]) {
                getNote.mockReturnValue(stub as never);
                expect(exportHtml(`<p><img src="api/images/img1/pic.png"></p>`)).toContain(`src="api/images/img1/pic.png"`);
            }
        } finally {
            getNote.mockRestore();
        }
    });

    it("inlines an attachment link as a downloadable data URI", () => {
        const fakeAttachment = {
            mime: "application/pdf",
            title: "report <v2>.pdf",
            getContent: () => new Uint8Array([1, 2, 3])
        } as unknown as BAttachment;
        const getAttachment = vi.spyOn(becca, "getAttachment").mockReturnValue(fakeAttachment);

        try {
            const payload = exportHtml(`<p><a href="#root/abc?viewMode=attachments&attachmentId=att1">Report</a></p>`);

            expect(payload).toContain(`href="data:application/pdf;base64,AQID"`);
            // The download filename is escaped, so a title with markup can't break out of the attribute.
            expect(payload).toContain(`download="report &lt;v2&gt;.pdf"`);
        } finally {
            getAttachment.mockRestore();
        }
    });

    it("inlines an SVG favicon, whose content is markup rather than bytes", () => {
        // What a link preview of a site serving an SVG icon holds — GitHub, for one. Left behind, the
        // favicon was the one picture of the exported card that pointed back at the source instance.
        const svg = { mime: "image/svg+xml", title: "github.com.svg", getContent: () => "<svg/>" } as unknown as BAttachment;
        const getAttachment = vi.spyOn(becca, "getAttachment").mockReturnValue(svg);

        try {
            const payload = exportHtml(`<section data-favicon="api/attachments/att1/image/github.com.svg"></section>`);

            expect(payload).toContain(`data-favicon="data:image/svg+xml;base64,${btoa("<svg/>")}"`);
            expect(payload).not.toContain("api/attachments");
        } finally {
            getAttachment.mockRestore();
        }
    });

    it("leaves an attachment reference alone when it is missing or is not an image", () => {
        const getAttachment = vi.spyOn(becca, "getAttachment");
        const textAttachment = { mime: "text/plain", title: "notes.txt", getContent: () => "plain text" } as unknown as BAttachment;

        try {
            // `data-image` only inlines images, so a non-image attachment is left as-is ...
            getAttachment.mockReturnValue(textAttachment);
            expect(exportHtml(`<section data-image="api/attachments/att1/image/x.png"></section>`))
                .toContain(`data-image="api/attachments/att1/image/x.png"`);

            // ... whereas an href inlines an attachment of any type, so only a missing one survives.
            getAttachment.mockReturnValue(null as never);
            expect(exportHtml(`<p><a href="#root/abc?viewMode=attachments&attachmentId=att1">x</a></p>`))
                .toContain("attachmentId=att1");

            getAttachment.mockReturnValue(textAttachment);
            expect(exportHtml(`<p><a href="#root/abc?viewMode=attachments&attachmentId=att1">x</a></p>`))
                .toContain(`href="data:text/plain;base64,${btoa("plain text")}" download="notes.txt"`);
        } finally {
            getAttachment.mockRestore();
        }
    });
});

describe("single-note Markdown images", () => {
    function exportMarkdown(content: string) {
        const note = buildNote({ type: "text", title: "Pictures" });
        return String(mapByNoteType(note, content, "markdown").payload);
    }

    it("embeds an image note as a base64 data URI, sized or not", () => {
        const imageNote = buildNote({ type: "image", mime: "image/png", title: "pic.png" });
        vi.spyOn(imageNote, "getContent").mockReturnValue(new Uint8Array([1, 2, 3]));
        const getNote = vi.spyOn(becca, "getNote").mockReturnValue(imageNote);

        try {
            expect(exportMarkdown(`<p><img src="api/images/img1/pic.png" alt="Pic"></p>`))
                .toBe("![Pic](data:image/png;base64,AQID)");

            // A sized image stays an <img> tag, which keeps its size.
            const sized = exportMarkdown(`<p><img src="api/images/img1/pic.png" width="40"></p>`);
            expect(sized).toContain(`src="data:image/png;base64,AQID"`);
            expect(sized).toContain(`width="40"`);
            expect(getNote).toHaveBeenCalledWith("img1");
        } finally {
            getNote.mockRestore();
        }
    });

    it("embeds an image attachment and the pictures of a link preview", () => {
        const picture = {
            mime: "image/jpeg",
            getContent: () => new Uint8Array([1, 2, 3])
        } as unknown as BAttachment;
        const getAttachment = vi.spyOn(becca, "getAttachment").mockReturnValue(picture);

        try {
            const payload = exportMarkdown(`<p><img src="api/attachments/att1/image/photo.jpg"></p>`
                + `<section class="link-embed" data-url="https://example.com"`
                + ` data-image="api/attachments/att2/image/preview.jpg"`
                + ` data-favicon="api/attachments/att3/image/favicon.ico"></section>`);

            expect(payload).toContain("![](data:image/jpeg;base64,AQID)");
            expect(payload).toContain(`data-image="data:image/jpeg;base64,AQID"`);
            expect(payload).toContain(`data-favicon="data:image/jpeg;base64,AQID"`);
            expect(payload).not.toContain("api/attachments");
        } finally {
            getAttachment.mockRestore();
        }
    });
});

describe("exportSingleNote", () => {
    /**
     * `format` is deliberately widened past {@link SingleExportFormat} so the "unrecognized format"
     * guard — which only a caller bypassing the route's own validation can reach — stays testable.
     */
    function exportNote(note: BNote, format: SingleExportFormat | "pdf") {
        const branch = { getNote: () => note } as unknown as BBranch;
        const res = { setHeader: vi.fn(), send: vi.fn() } as unknown as Response;
        const taskContext = TaskContext.getInstance(`export-single-${note.type}-${format}`, "export", null);

        return { result: singleExportService.exportSingleNote(taskContext, branch, format as SingleExportFormat, res), res };
    }

    it("writes the mapped payload and download headers for a supported note", async () => {
        const note = buildNote({ type: "doc", mime: "text/html", title: "page" });
        vi.spyOn(note, "getContent").mockReturnValue("<p>Hi</p>");

        const { result, res } = exportNote(note, "html");
        await result;

        expect(res.setHeader).toHaveBeenCalledWith("Content-Disposition", expect.stringContaining("page.dat"));
        expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "text/html; charset=UTF-8");
        expect(res.send).toHaveBeenCalledWith("<p>Hi</p>");
    });

    it("inlines the pictures and files of a virtual note, which exist only behind its provider", async () => {
        registerVirtualNoteProvider({
            namespace: "_vsingle",
            parentNoteId: "_hidden",
            getSubtree: () => [],
            getAssets: () => [
                { id: "a1", url: "assets/v1/vsingle/pic.png", title: "pic.png", mime: "image/png", getContent: async () => new Uint8Array([ 1, 2, 3 ]) },
                { id: "a2", url: "assets/v1/vsingle/data.dat", title: "data.dat", mime: "application/octet-stream", getContent: async () => new Uint8Array([ 4, 5 ]) },
                { id: "a3", url: "assets/v1/vsingle/gone.png", title: "gone.png", mime: "image/png", getContent: async () => null }
            ]
        });

        try {
            const note = buildNote({
                id: "_vsinglePage", type: "text", title: "Page",
                content: `<img src="assets/v1/vsingle/pic.png"><a href="assets/v1/vsingle/data.dat">data</a><img src="assets/v1/vsingle/gone.png">`
            });
            note.isVirtual = true;

            const { result, res } = exportNote(note, "html");
            await result;

            const payload = String(vi.mocked(res.send).mock.calls[0][0]);
            expect(payload).toContain(`src="data:image/png;base64,AQID"`);
            expect(payload).toContain(`href="data:application/octet-stream;base64,BAU=" download="data.dat"`);
            expect(payload).toContain(`src="assets/v1/vsingle/gone.png"`);
        } finally {
            unregisterVirtualNoteProvider("_vsingle");
        }
    });

    it("throws a ValidationError for note types and formats it cannot export", async () => {
        // A returned [status, body] tuple used to be dropped on the floor by the route, leaving the
        // request unanswered; throwing an HttpError is what actually reaches the client.
        for (const type of REFUSED_SINGLE_EXPORT_TYPES) {
            const note = buildNote({ type, title: "Raw" });

            await expect(exportNote(note, "html").result).rejects.toThrow(
                expect.objectContaining({
                    name: "ValidationError",
                    statusCode: 400,
                    message: `Note type '${type}' cannot be exported as single file.`
                })
            );
        }

        await expect(exportNote(buildNote({ type: "text", title: "Texty" }), "pdf").result).rejects.toThrow(
            expect.objectContaining({ name: "ValidationError", statusCode: 400, message: "Unrecognized format 'pdf'" })
        );
        await expect(exportNote(buildNote({ type: "doc", title: "Doc" }), "docx").result).rejects.toThrow(
            expect.objectContaining({
                name: "ValidationError",
                statusCode: 400,
                message: "Note type 'doc' cannot be exported as a Word document."
            })
        );

        const binaryText = buildNote({ type: "text", title: "Bytes" });
        vi.spyOn(binaryText, "getContent").mockReturnValue(new Uint8Array([ 1 ]));
        await expect(exportNote(binaryText, "docx").result).rejects.toThrow("Unsupported content type for export.");
    });

    it("sends a text note as a Word document", async () => {
        const note = buildNote({ type: "text", title: "Review", content: "<p>Hello</p>" });

        const { result, res } = exportNote(note, "docx");
        await result;

        expect(res.setHeader).toHaveBeenCalledWith("Content-Disposition", expect.stringContaining("Review.docx"));
        expect(res.setHeader).toHaveBeenCalledWith("Content-Type", DOCX_MIME);
        const payload = vi.mocked(res.send).mock.calls[0][0];
        expect(payload).toBeInstanceOf(Uint8Array);
        expect(strFromU8(unzipSync(payload as Uint8Array)["word/document.xml"])).toContain("Hello");
    });
});

/** The note types the single-note export refuses, as the export menu downloads or draws them instead. */
const REFUSED_SINGLE_EXPORT_TYPES = [
    "image", "file", "code", "mindMap", "mermaid", "canvas", "spreadsheet", "relationMap", "noteMap",
    "render", "book", "webView", "llmChat", "search"
] as const;
