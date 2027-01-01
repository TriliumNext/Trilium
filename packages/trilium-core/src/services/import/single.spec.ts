import { CANVAS_ATTACHMENT_MIME, HANDWRITING_MIME } from "@triliumnext/commons";
import { beforeAll, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { gzipSync, strToU8 } from "fflate";
import fs from "fs";
import { fileURLToPath } from "url";
import { dirname } from "path";
import becca from "../../becca/becca.js";
import BNote from "../../becca/entities/bnote.js";
import imageService from "../image.js";
import { getLog } from "../log.js";
import noteService from "../notes.js";
import protectedSessionService from "../protected_session.js";
import TaskContext from "../task_context.js";
import sql_init from "../sql_init.js";
import single from "./single.js";
import { encodeUtf8, stripBom } from "../utils/binary.js";
import { getContext } from "../context.js";
import { mapByNoteType } from "../export/single.js";
const scriptDir = dirname(fileURLToPath(import.meta.url));

/** A vector icon, as GitHub and many other sites serve — markup, so its content is a string. */
const TINY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M0 0h16v16H0z"/></svg>`;

/** A 1x1 PNG. The bytes are asked what they are, so a placeholder buffer would rightly be refused. */
const PIXEL_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    "base64"
);

async function testImport(fileName: string, mimetype: string, bufferOverride?: Buffer, extraOptions?: Record<string, unknown>) {
    const buffer = bufferOverride ?? fs.readFileSync(`${scriptDir}/samples/${fileName}`);
    // getInstance caches by task id, so a caller needing distinct options (e.g. safeImport) must
    // use a distinct id rather than reusing the shared "import-mdx" context.
    const taskContext = TaskContext.getInstance(extraOptions ? `import-${fileName}` : "import-mdx", "importNotes", {
        textImportedAsText: true,
        codeImportedAsCode: true,
        spreadsheetImportedAsSpreadsheet: true,
        drawingImportedAsHandwriting: true,
        ...extraOptions
    });

    return new Promise<{ buffer: Buffer; importedNote: BNote }>((resolve, reject) => {
        getContext().init(async () => {
            const rootNote = becca.getNote("root");
            if (!rootNote) {
                reject("Missing root note.");
                return;
            }

            const importedNote = await single.importSingleFile(
                taskContext,
                {
                    originalname: fileName,
                    mimetype,
                    buffer: buffer
                },
                rootNote as BNote
            );
            if (importedNote === null) {
                reject("Import failed.");
                return;
            }
            resolve({
                buffer,
                importedNote
            });
        });
    });
}

beforeAll(async () => {
    sql_init.initializeDb();
    await sql_init.dbReady;
});

describe("processNoteContent", () => {
    it("treats single MDX as Markdown", async () => {
        const { importedNote } = await testImport("Text Note.mdx", "text/mdx");
        expect(importedNote.mime).toBe("text/html");
        expect(importedNote.type).toBe("text");
        expect(importedNote.title).toBe("Text Note");
    });

    it("supports HTML note with UTF-16 (w/ BOM) from Microsoft Outlook", async () => {
        const { importedNote } = await testImport("IREN Reports Q2 FY25 Results.htm", "text/html");
        expect(importedNote.mime).toBe("text/html");
        expect(importedNote.title).toBe("IREN Reports Q2 FY25 Results");
        expect(importedNote.getContent().toString().substring(0, 5)).toEqual("<html");
    });

    it("safe import preserves data-trilium-collapsed on list items", async () => {
        const html = `<ul><li data-trilium-collapsed="true">Parent<ul><li>Child</li></ul></li></ul>`;
        const { importedNote } = await testImport("collapsed-list.html", "text/html", Buffer.from(html), { safeImport: true });

        expect(importedNote.mime).toBe("text/html");
        // safeImport runs the content through the sanitizer; data-* attributes are whitelisted, so
        // the collapsed-state flag survives along with the nested item.
        const content = importedNote.getContent().toString();
        expect(content).toContain(`data-trilium-collapsed="true"`);
        expect(content).toContain("Child");
    });

    it("safe import preserves data-trilium-collapsed on headings", async () => {
        const html = `<h2 data-trilium-collapsed="true">Heading</h2><p>Text under it.</p>`;
        const { importedNote } = await testImport(
            "collapsed-heading.html", "text/html", Buffer.from(html), { safeImport: true });

        const content = importedNote.getContent().toString();
        expect(content).toContain(`<h2 data-trilium-collapsed="true">Heading</h2>`);
        expect(content).toContain("Text under it.");
    });

    it("safe import preserves the block ids of a text note", async () => {
        const html = `<p data-trilium-block-id="p1">Text</p>`;
        const { importedNote } = await testImport(
            "blocks.html", "text/html", Buffer.from(html), { safeImport: true });

        expect(importedNote.getContent().toString()).toContain(html);
    });

    it("supports code note with UTF-16", async () => {
        const { importedNote, buffer } = await testImport("UTF-16LE Code Note.json", "application/json");
        expect(importedNote.mime).toBe("application/json");
        expect(importedNote.getContent().toString()).toStrictEqual(stripBom(buffer.toString("utf-16le")));
    });

    it("supports plain text note with UTF-16", async () => {
        const { importedNote } = await testImport("UTF-16LE Text Note.txt", "text/plain");
        expect(importedNote.mime).toBe("text/html");
        expect(importedNote.getContent().toString()).toBe("<p>Plain text goes here.<br></p>");
    });

    it("supports markdown note with UTF-16", async () => {
        const { importedNote } = await testImport("UTF-16LE Text Note.md", "text/markdown");
        expect(importedNote.mime).toBe("text/html");
        expect(importedNote.getContent().toString()).toBe("<h2>Hello world</h2><p>Plain text goes here.</p>");
    });

    it("imports YAML front matter as labels and strips it from a Markdown note", async () => {
        const md = "---\nfirst: First value\ntags:\n  - Tag\n  - AnotherTag\n---\nThe body.";
        const { importedNote } = await testImport("Frontmatter.md", "text/markdown", Buffer.from(md));
        expect(importedNote.getContent().toString()).toBe("<p>The body.</p>");
        expect(importedNote.getOwnedLabelValue("first")).toBe("First value");
        expect(importedNote.getOwnedLabelValues("tags")).toEqual(["Tag", "AnotherTag"]);
    });

    it("only creates labels from front matter — never relations (no script triggers)", async () => {
        const md = '---\n"~runOnNoteCreation": evil\ntemplate: x\n---\nBody.';
        const { importedNote } = await testImport("Safe.md", "text/markdown", Buffer.from(md));
        // Front matter applies via addLabel, so the only script-execution / template vector (a relation)
        // can never appear — even a key that looks like one lands as a harmless label.
        expect(importedNote.getOwnedAttributes().filter((a) => a.type === "relation")).toHaveLength(0);
        expect(importedNote.getOwnedAttributes().every((a) => a.type === "label")).toBe(true);
    });

    it("disables dangerous front matter labels when safeImport is on", async () => {
        const md = "---\nrun: frontendStartup\nShare raw: true\nfirst: kept\n---\nBody.";
        const { importedNote } = await testImport("Dangerous.md", "text/markdown", Buffer.from(md), { safeImport: true });
        expect(importedNote.getOwnedLabelValue("disabled:run")).toBe("frontendStartup");
        expect(importedNote.getOwnedLabelValue("disabled:shareRaw")).toBe("true");
        expect(importedNote.hasOwnedLabel("run")).toBe(false);
        expect(importedNote.hasOwnedLabel("shareRaw")).toBe(false);
        expect(importedNote.getOwnedLabelValue("first")).toBe("kept");
    });

    it("supports excalidraw note", async () => {
        const { importedNote } = await testImport("New note.excalidraw", "application/json");
        expect(importedNote.mime).toBe("application/json");
        expect(importedNote.type).toBe("canvas");
        expect(importedNote.title).toBe("New note");
    });

    it("imports .mermaid as mermaid note", async () => {
        const { importedNote } = await testImport("New note.mermaid", "application/json");
        expect(importedNote).toMatchObject({
            mime: "text/vnd.mermaid",
            type: "mermaid",
            title: "New note"
        });
    });

    it("imports .mmd as mermaid note", async () => {
        const { importedNote } = await testImport("New note.mmd", "application/json");
        expect(importedNote).toMatchObject({
            mime: "text/vnd.mermaid",
            type: "mermaid",
            title: "New note"
        });
    });

    it("imports a .triliumsheet file as a spreadsheet note, preserving content verbatim", async () => {
        // .triliumsheet is Trilium's lossless round-trip format: the raw Univer workbook JSON exported
        // by single-note export is re-imported byte-for-byte (unlike .xlsx, which is parsed/re-serialized).
        const workbookJson = JSON.stringify({ workbook: { id: "wb", sheetOrder: ["s1"], sheets: { s1: { cellData: {} } } } });

        const { importedNote } = await testImport("Budget.triliumsheet", "application/json", Buffer.from(workbookJson));

        expect(importedNote).toMatchObject({
            mime: "text/x-spreadsheet",
            type: "spreadsheet",
            title: "Budget"
        });
        expect(importedNote.getContent().toString()).toBe(workbookJson);
    });

    it("imports a .triliummind file as a mind map note, preserving content verbatim", async () => {
        const mapJson = JSON.stringify({ nodeData: { id: "root", topic: "Ideas", children: [] }, arrows: [] });

        const { importedNote } = await testImport("Ideas.triliummind", "application/octet-stream", Buffer.from(mapJson));

        expect(importedNote).toMatchObject({ mime: "application/json", type: "mindMap", title: "Ideas" });
        expect(importedNote.getContent().toString()).toBe(mapJson);
    });

    it("imports a .triliumrelmap file as a relation map note, preserving content verbatim", async () => {
        const mapJson = JSON.stringify({ notes: [ { noteId: "abc", x: 10, y: 20 } ], transform: { x: 0, y: 0, scale: 1 } });

        const { importedNote } = await testImport("Family.triliumrelmap", "application/octet-stream", Buffer.from(mapJson));

        expect(importedNote).toMatchObject({ mime: "application/json", type: "relationMap", title: "Family" });
        expect(importedNote.getContent().toString()).toBe(mapJson);
    });

    it("imports a .triliumchat file as an AI chat note, preserving content verbatim", async () => {
        const chatJson = JSON.stringify({ version: 1, messages: [ { role: "user", content: "Hello" } ] });

        const { importedNote } = await testImport("Planning.triliumchat", "application/octet-stream", Buffer.from(chatJson));

        expect(importedNote).toMatchObject({ mime: "application/json", type: "llmChat", title: "Planning" });
        expect(importedNote.getContent().toString()).toBe(chatJson);
    });

    it("imports a .triliumink file as a handwriting note, preserving content verbatim", async () => {
        const inkJson = JSON.stringify({ version: 2, paper: "ruled", layout: "pages", objects: [] });

        const { importedNote } = await testImport("Sketch.triliumink", "application/octet-stream", Buffer.from(inkJson));

        expect(importedNote).toMatchObject({ mime: HANDWRITING_MIME, type: "code", title: "Sketch" });
        expect(importedNote.getContent().toString()).toBe(inkJson);
    });

    it("imports .xlsx as a spreadsheet note", async () => {
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet("Sheet1");
        ws.getCell("A1").value = "Hello";
        ws.getCell("B1").value = 42;
        const xlsxBuffer = Buffer.from(await wb.xlsx.writeBuffer());

        const { importedNote } = await testImport(
            "Budget.xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            xlsxBuffer
        );

        expect(importedNote).toMatchObject({
            mime: "text/x-spreadsheet",
            type: "spreadsheet",
            title: "Budget"
        });
        expect(importedNote.getLabelValue("originalFileName")).toBe("Budget.xlsx");

        // Content is the persisted Univer workbook with our imported values.
        const parsed = JSON.parse(importedNote.getContent().toString());
        const sheet = parsed.workbook.sheets[parsed.workbook.sheetOrder[0]];
        expect(sheet.cellData[0][0].v).toBe("Hello");
        expect(sheet.cellData[0][1].v).toBe(42);
    });

    it("imports .csv as a spreadsheet note", async () => {
        const { importedNote } = await testImport("Budget.csv", "text/csv", Buffer.from("a,b\r\n1,2"));

        expect(importedNote).toMatchObject({
            mime: "text/x-spreadsheet",
            type: "spreadsheet",
            title: "Budget"
        });
        expect(importedNote.getLabelValue("originalFileName")).toBe("Budget.csv");

        const parsed = JSON.parse(importedNote.getContent().toString());
        const sheet = parsed.workbook.sheets[parsed.workbook.sheetOrder[0]];
        expect(sheet.cellData[0][0].v).toBe("a");
        expect(sheet.cellData[1][1].v).toBe(2);
    });

    it("carries a link preview's pictures through a single-file export and back", async () => {
        // A single-file export has nowhere to put an attachment, so it inlines every picture as base64
        // — which is only half an answer unless the import unpacks them again. Left inline they cost a
        // third more than the bytes they encode, in every revision of the note, once per card.
        //
        // The favicon is deliberately an SVG: its content is markup rather than bytes, and the export
        // used to skip it on exactly that basis, writing out `api/attachments/<id>` instead. That is
        // not merely unresolvable elsewhere — the id is the source instance's, so the file names an
        // attachment belonging to somebody else's note.
        const { note: source } = getContext().init(() => noteService.createNewNote({
            parentNoteId: "root", title: "Preview Source", type: "text", content: ""
        }));
        getContext().init(() => {
            const favicon = source.saveAttachment({ role: "favicon", mime: "image/svg+xml", title: "example.com.svg", content: TINY_SVG });
            const cover = source.saveAttachment({ role: "coverImage", mime: "image/png", title: "example.com-page", content: PIXEL_PNG });
            source.setContent(`<section class="link-embed" data-url="https://example.com/page" data-embed-type="opengraph"`
                + ` data-favicon="api/attachments/${favicon.attachmentId}/image/example.com.svg"`
                + ` data-image="api/attachments/${cover.attachmentId}/image/example.com-page"></section>`);
        });

        const exported = String(mapByNoteType(source, source.getContent(), "html").payload);
        // Both pictures travel in the file itself, naming nothing back in this instance.
        expect(exported).toContain("data-favicon=\"data:image/svg+xml;base64,");
        expect(exported).toContain("data-image=\"data:image/png;base64,");
        expect(exported).not.toContain("api/attachments");

        const { importedNote } = await testImport("Preview Source.html", "text/html", Buffer.from(exported));

        // Back to attachments on the far side, roled and named as a preview made here would store them.
        expect(importedNote.getAttachments().map((a) => [a.role, a.title]).sort()).toStrictEqual([
            ["coverImage", expect.stringMatching(/^example\.com-page-[0-9a-f]{8}\.png$/)],
            ["favicon", "example.com.svg"]
        ]);

        const content = importedNote.getContent().toString();
        expect(content).not.toContain("base64");
        for (const attachment of importedNote.getAttachments()) {
            expect(content).toContain(`api/attachments/${attachment.attachmentId}/image/`);
        }
    });

    it("sanitizes rendered Markdown when safeImport is on", async () => {
        const md = `# Heading\n\n<img src=x onerror="alert(1)">`;
        const { importedNote } = await testImport("Unsafe.md", "text/markdown", Buffer.from(md), { safeImport: true });

        const content = importedNote.getContent().toString();
        expect(content).not.toContain("onerror");
        expect(content).toContain("Heading");
    });
}, 60_000);

describe("importSingleFile dispatch", () => {
    it("imports an unrecognized upload as a file note carrying its original filename", async () => {
        const { importedNote } = await testImport("payload.unknownext", "application/x-custom", Buffer.from([1, 2, 3]));

        // `.unknownext` has no mime-db entry, so getMime() returns false and the upload's own mimetype
        // wins; the extension isn't one importFile strips, so it stays in the title.
        expect(importedNote).toMatchObject({ type: "file", mime: "application/x-custom", title: "payload.unknownext" });
        expect(importedNote.getOwnedLabelValue("originalFileName")).toBe("payload.unknownext");
    });

    it("imports an RNote document as a handwriting note with its ink, text boxes and images", async () => {
        const rnote = (strokes: object[]) => Buffer.from(gzipSync(strToU8(JSON.stringify({
            data: { engine_snapshot: { stroke_components: strokes.map((value) => ({ value })) } }
        }))));
        const style = { smooth: { stroke_width: 2, stroke_color: { r: 1, g: 0, b: 0, a: 1 } } };
        const line = { shapestroke: { shape: { line: { start: [ 0, 0 ], end: [ 10, 0 ] } }, style } };
        const text = { textstroke: { text: "Typed", transform: { affine: [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ] } } };

        const info = vi.spyOn(getLog(), "info");
        const { importedNote } = await testImport("Lecture_notes.RNOTE", "application/octet-stream", rnote([ line, { vectorimage: {} }, text ]));
        expect(importedNote).toMatchObject({ type: "code", mime: "application/vnd.triliumnotes.handwriting+json", title: "Lecture_notes" });
        // What the note cannot hold is left out, and the log names it.
        expect(info).toHaveBeenCalledWith("Imported 'Lecture_notes.RNOTE' without: 1 vectorimage");
        info.mockRestore();
        expect(importedNote.getOwnedLabelValue("originalFileName")).toBe("Lecture_notes.RNOTE");
        expect(JSON.parse(importedNote.getContent() as string)).toEqual({
            version: 2, paper: "blank", layout: "infinite",
            objects: [
                { id: "s1", c: "#ff0000", w: 2, k: 0, p: [ 0, 0, 128, 50, 0, 0, 50, 0, 0 ] },
                { o: "text", id: "rnote1", x: -8, y: -4, w: 112, s: 32, html: "<p>Typed</p>" }
            ]
        });

        // One opaque white pixel, shown 20 by 10 around (10, 50).
        const image = {
            bitmapimage: {
                image: { data: btoa("\xff\xff\xff\xff"), pixel_width: 1, pixel_height: 1, memory_format: "R8g8b8a8Premultiplied" },
                rectangle: { cuboid: { half_extents: [ 0.5, 0.5 ] }, transform: { affine: [ 20, 0, 0, 0, 10, 0, 10, 50, 1 ] } }
            }
        };
        // A page of a PDF, which RNote keeps as an SVG, shown at half its size around (100, 100).
        const page = {
            vectorimage: {
                svg_data: `<svg width="40" height="20" xmlns="http://www.w3.org/2000/svg"></svg>`,
                rectangle: {
                    cuboid: { half_extents: [ 10, 5 ] },
                    transform: { affine: [ 1, 0, 0, 0, 1, 0, 100, 100, 1 ] }
                }
            }
        };
        const typed = await testImport(
            "Typed.rnote", "application/octet-stream", rnote([ image, page, text ])
        );
        expect(typed.importedNote).toMatchObject({ type: "code", mime: "application/vnd.triliumnotes.handwriting+json", title: "Typed" });
        // The image service reads the type of the picture from its bytes once it has stored it.
        await imageService.awaitPendingImageWrites();
        const [ attachment, svg ] = typed.importedNote.getAttachments();
        expect(attachment).toMatchObject({ role: "image", mime: "image/png", title: "image1.png" });
        expect(svg).toMatchObject({ role: "image", mime: "image/svg+xml", title: "image2.svg" });
        expect(JSON.parse(typed.importedNote.getContent() as string)).toEqual({
            version: 2, paper: "blank", layout: "infinite",
            objects: [
                { o: "image", id: "i1", url: `api/attachments/${attachment.attachmentId}/image/image1.png`, x: 0, y: 45, w: 20, h: 10 },
                {
                    o: "image", id: "i2", url: `api/attachments/${svg.attachmentId}/image/image2.svg`,
                    x: 90, y: 95, w: 20, h: 10
                },
                { o: "text", id: "rnote1", x: -8, y: -4, w: 112, s: 32, html: "<p>Typed</p>" }
            ]
        });

        const empty = await testImport("Empty.rnote", "application/octet-stream", rnote([ { vectorimage: {} } ]));
        expect(empty.importedNote).toMatchObject({ type: "file", title: "Empty.rnote" });
        const broken = await testImport("Broken.rnote", "application/octet-stream", Buffer.from("not an RNote file"));
        expect(broken.importedNote).toMatchObject({ type: "file", title: "Broken.rnote" });
        const off = await testImport("Off.rnote", "application/octet-stream", rnote([ line ]), { drawingImportedAsHandwriting: false });
        expect(off.importedNote).toMatchObject({ type: "file", title: "Off.rnote" });
    });

    it("imports a Xournal++ document as a handwriting note in pages, with its images", async () => {
        const xopp = (layer: string) => Buffer.from(gzipSync(strToU8(
            `<?xml version="1.0"?><xournal fileversion="4"><page width="600" height="300">`
            + `<background type="solid" color="#ffffffff" style="graph"/><layer>${layer}</layer></page></xournal>`
        )));
        const line = `<stroke tool="pen" color="#ff0000ff" width="1.5">0 0 30 0</stroke>`;
        // One pixel, shown 30 by 15 points at the top left of the page.
        const image = `<image left="0" top="0" right="30" bottom="15">${PIXEL_PNG.toString("base64")}</image>`;

        const { importedNote } = await testImport("Week_2.xopp", "application/octet-stream", xopp(`${image}${line}`));
        expect(importedNote).toMatchObject({ type: "code", mime: "application/vnd.triliumnotes.handwriting+json", title: "Week_2" });
        expect(importedNote.getOwnedLabelValue("originalFileName")).toBe("Week_2.xopp");
        await imageService.awaitPendingImageWrites();
        const [ attachment ] = importedNote.getAttachments();
        expect(attachment).toMatchObject({ role: "image", mime: "image/png", title: "image1.png" });
        expect(JSON.parse(importedNote.getContent() as string)).toEqual({
            version: 2, paper: "grid", layout: "pages", sheets: [ [ 800, 400 ] ],
            objects: [
                { o: "image", id: "i1", url: `api/attachments/${attachment.attachmentId}/image/image1.png`, x: -3, y: 0, w: 40, h: 20 },
                { id: "s1", c: "#ff0000", w: 2, k: 0, p: [ -30, 0, 128, 400, 0, 0 ] }
            ]
        });

        // The format of Xournal, which Xournal++ also opens.
        const xoj = await testImport("Old.xoj", "application/octet-stream", xopp(line));
        expect(xoj.importedNote).toMatchObject({ type: "code", title: "Old" });
        const broken = await testImport("Broken.xopp", "application/octet-stream", Buffer.from("not a Xournal++ file"));
        expect(broken.importedNote).toMatchObject({ type: "file", title: "Broken.xopp" });
        const off = await testImport("Off.xopp", "application/octet-stream", xopp(line), { drawingImportedAsHandwriting: false });
        expect(off.importedNote).toMatchObject({ type: "file", title: "Off.xopp" });
    });

    it("strips the extension and underscores from a PDF's title", async () => {
        // importFile passes `mime === "application/pdf"` as replaceUnderscoresWithSpaces, so only PDFs
        // get the underscore treatment.
        const { importedNote } = await testImport("My_Report.pdf", "application/pdf", Buffer.from("%PDF-1.4\n"));

        expect(importedNote).toMatchObject({ type: "file", mime: "application/pdf", title: "My Report" });
    });

    it("falls back to a plain file note when the matching 'import as' option is off", async () => {
        const csv = await testImport("Off.csv", "text/csv", Buffer.from("a,b\r\n1,2"), { spreadsheetImportedAsSpreadsheet: false });
        expect(csv.importedNote).toMatchObject({ type: "file", mime: "text/csv" });

        const code = await testImport("Off.py", "text/x-python", Buffer.from("print(1)"), { codeImportedAsCode: false });
        expect(code.importedNote).toMatchObject({ type: "file", mime: "text/x-python" });
    });

    // `testImport()` keeps one task per file name, so each combination of options has its own.
    it.each([
        [ "both.ini", { textImportedAsText: true, codeImportedAsCode: true }, "code" ],
        [ "code_only.ini", { textImportedAsText: false, codeImportedAsCode: true }, "code" ],
        [ "text_only.ini", { textImportedAsText: true, codeImportedAsCode: false }, "file" ],
        [ "neither.ini", { textImportedAsText: false, codeImportedAsCode: false }, "file" ]
    ])("imports %s with its whole text, whatever its encoding", async (fileName, options, type) => {
        const text = "[server]\r\nport = 143 ; note\r\nname = caf\u{e9} <b>\r\n";
        for (const [ encoding, buffer ] of [
            [ "UTF-8", Buffer.from(text) ],
            [ "UTF-8 with a mark", Buffer.from(`\u{feff}${text}`) ],
            [ "UTF-16LE with a mark", Buffer.from(`\u{feff}${text}`, "utf16le") ]
        ] as const) {
            const { importedNote } = await testImport(fileName, "text/plain", buffer, options);
            expect(importedNote, encoding)
                .toMatchObject({ type, mime: "text/x-ini", title: fileName });
            expect(importedNote.getContent(), encoding).toBe(text);
        }
    });

    it("falls back to the upload's own mimetype for a code note with an unrecognized extension", async () => {
        const { importedNote } = await testImport("script.unknownext", "text/x-python", Buffer.from("print(1)"));

        expect(importedNote).toMatchObject({ type: "code", mime: "text/x-python", title: "script.unknownext" });
    });

    it("imports HTML as a code note when textImportedAsText is off", async () => {
        // text/html is also a code MIME, so with the text option off it lands on the code branch
        // rather than dropping all the way through to a file note.
        const { importedNote } = await testImport("Raw.html", "text/html", Buffer.from("<p>hi</p>"), { textImportedAsText: false });

        expect(importedNote).toMatchObject({ type: "code", mime: "text/html" });
    });

    it("routes an image upload to the image service and returns the note it created", async () => {
        // saveImage kicks off fire-and-forget image processing that would outlive the test, so it is
        // stubbed here; single.ts only has to be shown handing the upload over with the right flags.
        const stubNote = { noteId: "stubImageNote" } as unknown as BNote;
        const saveImage = vi.spyOn(imageService, "saveImage").mockReturnValue({ note: stubNote } as never);
        const buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

        try {
            const { importedNote } = await testImport("Photo.png", "image/png", buffer, { shrinkImages: true });

            expect(importedNote).toBe(stubNote);
            expect(saveImage).toHaveBeenCalledWith("root", buffer, "Photo.png", true);
        } finally {
            saveImage.mockRestore();
        }
    });

    it("rejects an image whose content arrived as a string", async () => {
        const taskContext = TaskContext.getInstance("import-image-string", "importNotes", {});
        const rootNote = becca.getNoteOrThrow("root");

        await expect(
            getContext().init(() =>
                single.importSingleFile(taskContext, { originalname: "Photo.png", mimetype: "image/png", buffer: "not-a-buffer" }, rootNote)
            )
        ).rejects.toThrow("Invalid file content for image.");
    });
}, 60_000);

describe("importAttachment", () => {
    it("routes an image to the image service and saves anything else as a file attachment", async () => {
        // As in the image import test, the async processing inside saveImageToAttachment is stubbed out.
        const saveImageToAttachment = vi.spyOn(imageService, "saveImageToAttachment").mockReturnValue(undefined as never);
        const taskContext = TaskContext.getInstance("import-attachment", "importNotes", { shrinkImages: true });
        const rootNote = becca.getNoteOrThrow("root");
        const imageBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

        try {
            await getContext().init(async () => {
                single.importAttachment(taskContext, { originalname: "Shot.png", mimetype: "image/png", buffer: imageBuffer }, rootNote);
                single.importAttachment(taskContext, { originalname: "notes.unknownext", mimetype: "application/x-custom", buffer: Buffer.from("data") }, rootNote);
                single.importAttachment(taskContext, {
                    originalname: "Imported.excalidraw",
                    mimetype: "application/octet-stream",
                    buffer: Buffer.from("{}")
                }, rootNote);
            });

            expect(saveImageToAttachment).toHaveBeenCalledWith("root", imageBuffer, "Shot.png", true);

            const attachment = rootNote.getAttachments().find((a) => a.title === "notes.unknownext");
            expect(attachment).toMatchObject({ mime: "application/x-custom", role: "file" });
            const drawing = rootNote.getAttachments().find((a) => a.title === "Imported.excalidraw");
            expect(drawing).toMatchObject({ mime: CANVAS_ATTACHMENT_MIME, role: "file" });
        } finally {
            saveImageToAttachment.mockRestore();
        }
    });
}, 60_000);

describe("importing under a protected parent", () => {
    const PROTECTED_KEY = encodeUtf8("0123456789abcdef"); // exactly 16 bytes

    it("marks every import type protected when a protected session is available", async () => {
        // A child inherits protection only via `parentNote.isProtected && isProtectedSessionAvailable()`,
        // so the parent must be protected AND a data key present for the flag to propagate. Each import
        // type resolves that pair independently, hence the sweep across all of them.
        protectedSessionService.setDataKey(PROTECTED_KEY);
        try {
            const parent = await getContext().init(async () => {
                const { note } = noteService.createNewNote({
                    parentNoteId: "root",
                    title: "protected import target",
                    content: "",
                    type: "text",
                    mime: "text/html",
                    isProtected: true
                });
                return note;
            });
            expect(parent.isProtected).toBe(true);

            const taskContext = TaskContext.getInstance("import-protected", "importNotes", {
                textImportedAsText: true,
                codeImportedAsCode: true,
                spreadsheetImportedAsSpreadsheet: true,
                drawingImportedAsHandwriting: true
            });
            const rnote = gzipSync(strToU8(JSON.stringify({ data: { engine_snapshot: { stroke_components: [
                { value: { textstroke: { text: "Typed", transform: { affine: [ 1, 0, 0, 0, 1, 0, 0, 0, 1 ] } } } }
            ] } } })));

            const uploads = [
                { originalname: "Prot.bin", mimetype: "application/x-custom", buffer: Buffer.from([1]) },
                { originalname: "Prot.py", mimetype: "text/x-python", buffer: Buffer.from("print(1)") },
                { originalname: "Prot.mermaid", mimetype: "text/vnd.mermaid", buffer: Buffer.from("flowchart TD\n A --> B") },
                { originalname: "Prot.csv", mimetype: "text/csv", buffer: Buffer.from("a,b\r\n1,2") },
                { originalname: "Prot.txt", mimetype: "text/plain", buffer: Buffer.from("plain") },
                { originalname: "Prot.md", mimetype: "text/markdown", buffer: Buffer.from("# md") },
                { originalname: "Prot.html", mimetype: "text/html", buffer: Buffer.from("<p>html</p>") },
                { originalname: "Prot.rnote", mimetype: "application/octet-stream", buffer: Buffer.from(rnote) }
            ];

            const imported = await getContext().init(async () => {
                const notes: BNote[] = [];
                for (const upload of uploads) {
                    notes.push(await single.importSingleFile(taskContext, upload, parent));
                }
                return notes;
            });

            expect(imported.map((note) => note.type)).toEqual(["file", "code", "mermaid", "spreadsheet", "text", "text", "text", "code"]);
            expect(imported.every((note) => note.isProtected)).toBe(true);
        } finally {
            protectedSessionService.resetDataKey();
        }
    });
}, 60_000);
