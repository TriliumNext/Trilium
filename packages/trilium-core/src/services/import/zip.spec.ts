import { beforeAll, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { ZipArchive } from "archiver";
import { gzipSync, strToU8, zipSync } from "fflate";
import fs from "fs";
import { fileURLToPath } from "url";
import { dirname } from "path";
import { PassThrough } from "stream";
import zip, { removeTriliumTags } from "./zip.js";
import imageService from "../image.js";
import becca from "../../becca/becca.js";
import BAttribute from "../../becca/entities/battribute.js";
import BNote from "../../becca/entities/bnote.js";
import noteService from "../notes.js";
import TaskContext from "../task_context.js";
import sql_init from "../sql_init.js";
import { getSql } from "../sql/index.js";
import {
    CANVAS_ATTACHMENT_MIME, isLocalPreviewImageSrc, trimIndentation
} from "@triliumnext/commons";
import { getContext } from "../context.js";
const scriptDir = dirname(fileURLToPath(import.meta.url));

async function testImport(fileName: string) {
    const buffer = fs.readFileSync(`${scriptDir}/samples/${fileName}`);
    return testImportBuffer(buffer);
}

async function testImportBuffer(buffer: Buffer, taskId = "import-mdx", taskData: Record<string, unknown> = { textImportedAsText: true }, opts?: Parameters<typeof zip.importZip>[3]) {
    const taskContext = TaskContext.getInstance(taskId, "importNotes", taskData);

    // `init` returns the callback's promise, so a failing import rejects here rather than hanging.
    return getContext().init(async () => {
        const rootNote = becca.getNoteOrThrow("root");
        const importedNote = await zip.importZip(taskContext, buffer, rootNote, opts);

        return { importedNote, rootNote };
    });
}

async function createZipBuffer(files: Record<string, string | Buffer>): Promise<Buffer> {
    const archive = new ZipArchive();
    const chunks: Buffer[] = [];
    const passthrough = new PassThrough();
    passthrough.on("data", (chunk: Buffer) => chunks.push(chunk));
    archive.pipe(passthrough);
    for (const [name, content] of Object.entries(files)) {
        archive.append(content, { name });
    }
    await archive.finalize();
    return Buffer.concat(chunks);
}

beforeAll(async () => {
    sql_init.initializeDb();
    await sql_init.dbReady;
});

describe("processNoteContent", () => {
    it("imports YAML front matter from a generic Markdown file in a ZIP as labels", async () => {
        const buffer = await createZipBuffer({
            "Note.md": "---\nfirst: First value\ntags:\n  - Tag\n  - AnotherTag\n---\nThe body."
        });
        const { importedNote } = await testImportBuffer(buffer, "import-frontmatter-zip");

        expect(importedNote.title).toBe("Note");
        expect(importedNote.getContent().toString()).toBe("<p>The body.</p>");
        expect(importedNote.getOwnedLabelValue("first")).toBe("First value");
        expect(importedNote.getOwnedLabelValues("tags")).toEqual(["Tag", "AnotherTag"]);
    });

    it("disables dangerous front matter labels in a ZIP when safeImport is on", async () => {
        const buffer = await createZipBuffer({
            "Note.md": "---\nrun: frontendStartup\nfirst: kept\n---\nThe body."
        });
        const { importedNote } = await testImportBuffer(buffer, "import-frontmatter-zip-safe", { textImportedAsText: true, safeImport: true });

        expect(importedNote.getOwnedLabelValue("disabled:run")).toBe("frontendStartup");
        expect(importedNote.hasOwnedLabel("run")).toBe(false);
        expect(importedNote.getOwnedLabelValue("first")).toBe("kept");
    });

    it("treats single MDX as Markdown in ZIP as text note", async () => {
        const { importedNote } = await testImport("mdx.zip");
        expect(importedNote.mime).toBe("text/mdx");
        expect(importedNote.type).toBe("text");
        expect(importedNote.title).toBe("Text Note");
    });

    it("can import email from Microsoft Outlook with UTF-16 with BOM", async () => {
        const { rootNote, importedNote } = await testImport("IREN.Reports.Q2.FY25.Results_files.zip");
        const htmlNote = rootNote.children.find((ch) => ch.title === "IREN Reports Q2 FY25 Results");
        expect(htmlNote?.getContent().toString().substring(0, 4)).toEqual("<div");
    });

    it("can import from Silverbullet", async () => {
        const { importedNote } = await testImport("silverbullet.zip");
        const bananaNote = getNoteByTitlePath(importedNote, "assets", "banana.jpeg");
        const mondayNote = getNoteByTitlePath(importedNote, "journal", "monday");
        const shopNote = getNoteByTitlePath(importedNote, "other", "shop");
        const content = mondayNote?.getContent();
        expect(content).toContain(`<a class="reference-link" href="#root/${shopNote.noteId}`);
        expect(content).toContain(`<img src="api/images/${bananaNote!.noteId}/banana.jpeg`);
    });

    it("can import ZIP with UTF-8 filenames without language encoding flag", async () => {
        const { importedNote } = await testImport("utf8-filename.zip");
        expect(importedNote.title).toBe("测试");
    });

    it("can import ZIP with GBK-encoded filenames (Chinese Windows)", async () => {
        const { rootNote } = await testImport("gbk-support.zip");
        const children = rootNote.getChildNotes().map((n) => n.title);
        expect(children).toContain("测试文件.txt");
        expect(children).toContain("中文目录");
        const dirNote = rootNote.getChildNotes().find((n) => n.title === "中文目录")!;
        expect(dirNote.getChildNotes().map((n) => n.title)).toContain("子文件.txt");
    });

    it("can import old geomap notes", async () => {
        const { importedNote } = await testImport("geomap.zip");
        expect(importedNote.type).toBe("book");
        expect(importedNote.mime).toBe("");
        expect(importedNote.getRelationValue("template")).toBe("_template_geo_map");

        const attachment = importedNote.getAttachmentsByRole("viewConfig")[0];
        expect(attachment.title).toBe("geoMap.json");
        expect(attachment.mime).toBe("application/json");
        const content = attachment.getContent();
        expect(content).toStrictEqual(`{"view":{"center":{"lat":49.19598332223546,"lng":-2.1414576506668808},"zoom":12}}`);
    });

    it("sanitizes book note HTML content on safe import (GHSA-h7w4-cjfg-cvj8)", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "bookXssNote1",
                title: "Book Payload",
                type: "book",
                mime: "text/html",
                dataFileName: "Book Payload.html",
                attributes: [],
                attachments: []
            }]
        };

        const payload = `<img src=x onerror="require('child_process').exec('calc')"><b>safe</b>`;
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Book Payload.html": payload
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-book-safe", { textImportedAsText: true, safeImport: true });
        const content = importedNote.getContent() as string;

        expect(importedNote.type).toBe("book");
        expect(content).not.toContain("onerror");
        expect(content).not.toContain("child_process");
        // Benign markup survives sanitization.
        expect(content).toContain("safe");
    });

    it("rewrites relative attachment paths in markdown code notes on import", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "mdCodeNote1",
                title: "Markdown Note",
                type: "code",
                mime: "text/x-markdown",
                dataFileName: "Markdown Note.md",
                attachments: [{
                    attachmentId: "imgAtt1",
                    title: "image.jpg",
                    role: "image",
                    mime: "image/jpeg",
                    position: 10,
                    dataFileName: "Markdown Note_image.jpg"
                }]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Markdown Note.md": "# Hello\n\n![photo](Markdown Note_image.jpg)",
            "Markdown Note_image.jpg": Buffer.from("fake image data")
        });

        const { importedNote } = await testImportBuffer(zipBuffer);
        const content = importedNote.getContent() as string;
        expect(content).toContain("![photo](api/attachments/");
        expect(content).toContain("/image/image.jpg)");
        expect(content).not.toContain("Markdown Note_image.jpg");
    });

    it("points the pictures of an imported mind map at the attachments as they were recreated", async () => {
        // The map carries the address each picture was served from where it was exported, and every
        // attachment is given a new id on the way in — so without rewriting, the pictures of an
        // imported map would point at attachments of the instance it left.
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "mindMapNote1",
                title: "Mind Map",
                type: "mindMap",
                mime: "application/json",
                dataFileName: "Mind Map.json",
                attachments: [{
                    attachmentId: "mapPicture1",
                    title: "photo.png",
                    role: "image",
                    mime: "image/png",
                    position: 10,
                    dataFileName: "Mind Map_photo.png"
                }]
            }]
        };
        const mapData = {
            nodeData: {
                id: "root",
                topic: "Root",
                image: { url: "api/attachments/mapPicture1/image/photo.png", width: 240, height: 180 }
            }
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Mind Map.json": JSON.stringify(mapData),
            "Mind Map_photo.png": Buffer.from("fake image data")
        });

        const { importedNote } = await testImportBuffer(zipBuffer);
        const [ picture ] = importedNote.getAttachmentsByRole("image");
        const content = importedNote.getContent() as string;

        expect(picture.attachmentId).not.toBe("mapPicture1");
        expect(content).toContain(`api/attachments/${picture.attachmentId}/image/photo.png`);
        expect(content).not.toContain("mapPicture1");
    });

    it("points the images of an imported handwriting note at the attachments as they were recreated", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "handwritingNote1",
                title: "Exercise",
                type: "code",
                mime: "application/vnd.triliumnotes.handwriting+json",
                dataFileName: "Exercise.json",
                attachments: [{
                    attachmentId: "sheetPicture1",
                    title: "exercise.png",
                    role: "image",
                    mime: "image/png",
                    position: 10,
                    dataFileName: "Exercise_exercise.png"
                }, {
                    attachmentId: "sheetPdf1",
                    title: "slides.pdf",
                    role: "file",
                    mime: "application/pdf",
                    position: 20,
                    dataFileName: "Exercise_slides.pdf"
                }]
            }]
        };
        const sheet = {
            version: 2, paper: "ruled", layout: "pages",
            pdfs: [ "api/attachments/sheetPdf1/open" ],
            sheets: [ [ 1280, 720, 0, 0 ] ],
            objects: [{ o: "image", id: "i1", url: "api/attachments/sheetPicture1/image/exercise.png", x: 0, y: 0, w: 240, h: 180 }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Exercise.json": JSON.stringify(sheet),
            "Exercise_exercise.png": Buffer.from("fake image data"),
            "Exercise_slides.pdf": Buffer.from("fake pdf data")
        });

        const { importedNote } = await testImportBuffer(zipBuffer);
        const [ picture ] = importedNote.getAttachmentsByRole("image");
        const content = importedNote.getContent() as string;

        expect(picture.attachmentId).not.toBe("sheetPicture1");
        expect(content).toContain(`api/attachments/${picture.attachmentId}/image/exercise.png`);
        expect(content).not.toContain("sheetPicture1");
        const [ pdf ] = importedNote.getAttachmentsByRole("file");
        expect(pdf.attachmentId).not.toBe("sheetPdf1");
        expect(JSON.parse(content).pdfs).toEqual([ `api/attachments/${pdf.attachmentId}/open` ]);
    });

    it("points the links of an imported handwriting note's text boxes at the notes as they were recreated", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "inkLinks1",
                title: "Lecture",
                type: "code",
                mime: "application/vnd.triliumnotes.handwriting+json",
                dataFileName: "Lecture.json",
                dirFileName: "Lecture",
                attachments: [],
                children: [{
                    noteId: "inkTarget1",
                    title: "Reading",
                    type: "text",
                    mime: "text/html",
                    dataFileName: "Reading.html",
                    attachments: [{
                        attachmentId: "inkTargetFile1",
                        title: "report.pdf",
                        role: "file",
                        mime: "application/pdf",
                        position: 10,
                        dataFileName: "Reading_report.pdf"
                    }]
                }]
            }]
        };
        const html = `<p><a class="reference-link" href="#root/inkLinks1/inkTarget1">Reading</a>`
            + `<a href="#root/inkTarget1?viewMode=attachments&amp;attachmentId=inkTargetFile1">report</a>`
            + `<a class="reference-link" href="#root/outsideNote1">Elsewhere</a></p>`;
        const sheet = { version: 2, paper: "blank", layout: "infinite", objects: [ { id: "s1", w: 3, p: [ 0, 0, 128 ] }, { o: "text", id: "t", x: 0, y: 0, w: 100, html } ] };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Lecture.json": JSON.stringify(sheet),
            "Lecture/Reading.html": "<p>Read me</p>",
            "Lecture/Reading_report.pdf": Buffer.from("%PDF-1.4")
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-ink-links");
        const [ target ] = importedNote.getChildNotes();
        const [ file ] = target.getAttachments();
        const saved = JSON.parse(importedNote.getContent() as string);
        const [ box ] = saved.objects.filter(({ o }: { o?: string }) => o === "text");

        expect(target.noteId).not.toBe("inkTarget1");
        expect(box.html).toBe(`<p><a class="reference-link" href="#root/${importedNote.noteId}/${target.noteId}">Reading</a>`
            + `<a href="#root/${target.noteId}?viewMode=attachments&amp;attachmentId=${file.attachmentId}">report</a>`
            + `<a class="reference-link" href="#root/outsideNote1">Elsewhere</a></p>`);
        // The note is related to the note its text box now links to.
        expect(importedNote.getRelations("internalLink").map(({ value }) => value)).toContain(target.noteId);
    });

    it("points an imported embed at its attachment as it was recreated", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "embedNote1",
                title: "Report",
                type: "text",
                mime: "text/html",
                dataFileName: "Report.html",
                attachments: [{
                    attachmentId: "embeddedPdf1",
                    title: "report.pdf",
                    role: "file",
                    mime: "application/pdf",
                    position: 10,
                    dataFileName: "Report_report.pdf"
                }]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Report.html": `<section class="include-note" data-attachment-id="embeddedPdf1">`
                + "</section>",
            "Report_report.pdf": Buffer.from("%PDF-1.4")
        });

        const { importedNote } = await testImportBuffer(zipBuffer);
        const [ pdf ] = importedNote.getAttachments();
        const content = importedNote.getContent() as string;

        expect(pdf.attachmentId).not.toBe("embeddedPdf1");
        expect(content).toContain(`data-attachment-id="${pdf.attachmentId}"`);
        expect(content).not.toContain("embeddedPdf1");
    });

    it("titles the picture of an imported drawing after the new ID of the drawing", async () => {
        const attachment = (attachmentId: string, title: string, role: string, mime: string) =>
            ({ attachmentId, title, role, mime, dataFileName: `Sketch_${title}` });
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "drawingNote1",
                title: "Sketch",
                type: "text",
                mime: "text/html",
                dataFileName: "Sketch.html",
                attachments: [
                    attachment("drawing1", "Canvas.excalidraw", "file", CANVAS_ATTACHMENT_MIME),
                    attachment("picture1", "drawing1.svg", "image", "image/svg+xml")
                ]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Sketch.html": `<section class="include-note" data-attachment-id="drawing1"></section>`,
            "Sketch_Canvas.excalidraw": "{}",
            "Sketch_drawing1.svg": "<svg></svg>"
        });

        const { importedNote } = await testImportBuffer(zipBuffer);
        const drawing = importedNote.getAttachmentByTitle("Canvas.excalidraw");

        expect(drawing?.attachmentId).not.toBe("drawing1");
        expect(importedNote.getAttachments().map(({ title }) => title).sort())
            .toEqual([ "Canvas.excalidraw", `${drawing?.attachmentId}.svg` ].sort());
    });

    it("restores an embedded mermaid diagram as a note reference, not as a raw attachment", async () => {
        // The export points the <img> at the mermaid note's generated `mermaid-export.svg`.
        // On the way back in that has to resolve to `api/images/<noteId>` — which re-renders the
        // diagram and keeps the #imageLink to the mermaid note — rather than to the raw attachment,
        // which would freeze the live diagram into a static image owned by nobody.
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "mermaidHost1",
                title: "MermaidHost",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "MermaidHost.html",
                dirFileName: "MermaidHost",
                attachments: [],
                children: [{
                    noteId: "mermaidDiag1",
                    title: "Diagram",
                    type: "mermaid",
                    mime: "text/mermaid",
                    dataFileName: "Diagram.txt",
                    attachments: [{
                        attachmentId: "mermSvg1",
                        title: "mermaid-export.svg",
                        role: "image",
                        mime: "image/svg+xml",
                        position: 10,
                        dataFileName: "Diagram_mermaid-export.svg"
                    }]
                }]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "MermaidHost.html": `<p><img src="MermaidHost/Diagram_mermaid-export.svg"></p>`,
            "MermaidHost/Diagram.txt": "flowchart TD\n A --> B",
            "MermaidHost/Diagram_mermaid-export.svg": "<svg/>"
        });

        const { importedNote } = await testImportBuffer(zipBuffer);
        const diagram = importedNote.getChildNotes()[0];
        expect(diagram.type).toBe("mermaid");

        const content = importedNote.getContent() as string;
        expect(content).toContain(`src="api/images/${diagram.noteId}/`);
        expect(content).not.toContain("api/attachments/");
    });

    it("imports a CSV entry as an editable spreadsheet note", async () => {
        const zipBuffer = await createZipBuffer({ "csv_import_sample.csv": "a,b\r\n1,2" });
        const { rootNote } = await testImportBuffer(zipBuffer, "import-csv", { spreadsheetImportedAsSpreadsheet: true });

        const note = rootNote.getChildNotes().find((n) => n.title === "csv_import_sample");
        expect(note?.type).toBe("spreadsheet");
        expect(note?.mime).toBe("text/x-spreadsheet");

        const sheet = parseWorkbookSheet(note?.getContent());
        expect(sheet.cellData[0][0].v).toBe("a");
        expect(sheet.cellData[1][1].v).toBe(2);
    });

    it("imports an XLSX entry as an editable spreadsheet note", async () => {
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet("Sheet1");
        ws.getCell("A1").value = "hello";
        ws.getCell("B1").value = 42;
        const xlsxBuffer = Buffer.from(await wb.xlsx.writeBuffer());

        const zipBuffer = await createZipBuffer({ "xlsx_import_sample.xlsx": xlsxBuffer });
        const { rootNote } = await testImportBuffer(zipBuffer, "import-xlsx", { spreadsheetImportedAsSpreadsheet: true });

        const note = rootNote.getChildNotes().find((n) => n.title === "xlsx_import_sample");
        expect(note?.type).toBe("spreadsheet");
        expect(note?.mime).toBe("text/x-spreadsheet");

        const sheet = parseWorkbookSheet(note?.getContent());
        expect(sheet.cellData[0][0].v).toBe("hello");
        expect(sheet.cellData[0][1].v).toBe(42);
    });

    it("each phase's running count lands exactly on its total (the bar reaches 100% in both phases)", async () => {
        // fresh task id -> a new TaskContext whose constructor increment happens before we spy
        const taskContext = TaskContext.getInstance("import-progress-total", "importNotes", { textImportedAsText: true });
        const setTotalSpy = vi.spyOn(taskContext, "setTotalCount");
        const increaseSpy = vi.spyOn(taskContext, "increaseProgressCount");
        const resetSpy = vi.spyOn(taskContext, "resetProgressCount");

        const zipBuffer = await createZipBuffer({
            "a.txt": "first",
            "b.txt": "second",
            "sub/c.txt": "third"
        });

        await new Promise<void>((resolve, reject) => {
            getContext().init(async () => {
                const rootNote = becca.getNote("root");
                if (!rootNote) {
                    reject(new Error("missing root note"));
                    return;
                }
                await zip.importZip(taskContext, zipBuffer, rootNote as BNote);
                resolve();
            });
        });

        // two labelled phases — extraction (archive entries) then processing (created notes) — each reset
        // to zero and given its own total, so each drives an independent 0→100% bar
        expect(setTotalSpy).toHaveBeenCalledTimes(2);
        expect(resetSpy).toHaveBeenCalledTimes(2);

        const extractionTotal = setTotalSpy.mock.calls[0]?.[0] ?? 0;
        const processingTotal = setTotalSpy.mock.calls[1]?.[0] ?? 0;
        // the constructor's first increment ran before the spy; every later increment belongs to one of the
        // two phases, so the captured increments equal the two phase totals combined — i.e. each phase counts
        // up to exactly its own total
        expect(increaseSpy.mock.calls.length).toBe(extractionTotal + processingTotal);
    });

    it("drives extraction and post-processing as two separate, labelled phases", async () => {
        const taskContext = TaskContext.getInstance("import-progress-phases", "importNotes", { textImportedAsText: true });
        const setTotalSpy = vi.spyOn(taskContext, "setTotalCount");
        const setPhaseSpy = vi.spyOn(taskContext, "setPhase");

        // Flat files at the root: 3 entries, each becomes a note, no folder notes, no meta file.
        const zipBuffer = await createZipBuffer({ "a.txt": "first", "b.txt": "second", "c.txt": "third" });

        await new Promise<void>((resolve, reject) => {
            getContext().init(async () => {
                const rootNote = becca.getNote("root");
                if (!rootNote) {
                    reject(new Error("missing root note"));
                    return;
                }
                await zip.importZip(taskContext, zipBuffer, rootNote as BNote);
                resolve();
            });
        });

        // extraction is announced first (counting archive entries), then processing (counting created notes)
        expect(setPhaseSpy.mock.calls.map((call) => call[0])).toEqual(["extracting", "processing"]);
        // 3 entries extracted, then the 3 created notes processed — the denominator deliberately switches
        // between phases rather than being summed into one inflated total
        expect(setTotalSpy.mock.calls.map((call) => call[0])).toEqual([3, 3]);
    });

    it("imports an exported root note as a regular note instead of corrupting the system root", async () => {
        // Exporting a root note that has its own content yields a meta entry with noteId "root" AND a
        // data file. The "root" id must be remapped on import (like any other note) so the archived root
        // lands as an ordinary note under the import target - rather than overwriting the destination's
        // real root note and creating a self-referential root->root branch that breaks loading.
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "root",
                title: "root",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "root.html",
                dirFileName: "root",
                attributes: [],
                attachments: [],
                children: [{
                    noteId: "1giO9zlsdvT6",
                    title: "Hi",
                    type: "text",
                    mime: "text/html",
                    format: "html",
                    dataFileName: "Hi.html",
                    attributes: [],
                    attachments: []
                }]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "root.html": "<p>archived root content</p>",
            "root/Hi.html": "<p>hi content</p>"
        });

        const { importedNote, rootNote } = await testImportBuffer(zipBuffer, "import-root-note");

        // The archived root becomes a fresh, ordinary note placed under the import target - not the system root.
        expect(importedNote.noteId).not.toBe("root");
        expect(importedNote.title).toBe("root");
        expect(importedNote.getContent().toString()).toContain("archived root content");
        expect(rootNote.getChildNotes().map((n) => n.noteId)).toContain(importedNote.noteId);

        // Its child came along under the new note.
        const hi = importedNote.getChildNotes().find((n) => n.title === "Hi");
        expect(hi?.getContent().toString()).toContain("hi content");

        // No corruption: the system root keeps its own content and gains no self-referential branch.
        expect(rootNote.getContent().toString()).not.toContain("archived root content");
        expect(becca.getBranchFromChildAndParent("root", "root")).toBeFalsy();
    });

    it("restoreAsRoot maps the archived root onto the destination root instead of wrapping it (demo-content shape)", async () => {
        // The demo archive (and a whole-database restore) is an export whose top note IS "root" with no
        // own content - just children. With restoreAsRoot those children must land directly under the
        // destination root, not inside a redundant "root" wrapper note (which produced "two root folders").
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "root",
                title: "root",
                type: "text",
                mime: "text/html",
                format: "html",
                dirFileName: "root",
                attributes: [],
                attachments: [],
                children: [
                    { noteId: "demoChildA", title: "Journal", type: "text", mime: "text/html", format: "html", dataFileName: "Journal.html", attributes: [], attachments: [] },
                    { noteId: "demoChildB", title: "Miscellaneous", type: "text", mime: "text/html", format: "html", dataFileName: "Miscellaneous.html", attributes: [], attachments: [] }
                ]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "root/Journal.html": "<p>journal</p>",
            "root/Miscellaneous.html": "<p>misc</p>"
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-restore-as-root", { textImportedAsText: true }, { restoreAsRoot: true });

        // The archived root's children are DIRECT children of the destination root - a "root" wrapper note
        // would interpose itself as their parent instead (the "two root folders" regression).
        const journal = rootNote.getChildNotes().find((n) => n.title === "Journal");
        const misc = rootNote.getChildNotes().find((n) => n.title === "Miscellaneous");
        expect(journal?.getParentNotes().map((n) => n.noteId)).toEqual(["root"]);
        expect(misc?.getParentNotes().map((n) => n.noteId)).toEqual(["root"]);
        // And no self-referential root branch.
        expect(becca.getBranchFromChildAndParent("root", "root")).toBeFalsy();
    });

    it("saves the attributes of the metadata in one transaction", async () => {
        const attributes = Array.from({ length: 5 }, (_, i) => (
            { type: "label", name: `importedInBatch${i}`, value: "", isInheritable: false, position: i * 10 }
        ));
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "batchAttrNote", title: "Batch attributes", type: "text", mime: "text/html",
                format: "html", dataFileName: "Batch attributes.html", attributes, attachments: []
            }]
        };
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Batch attributes.html": "<p>content</p>"
        });

        const sql = getSql();
        const transactional = sql.transactional.bind(sql);
        let depth = 0;
        vi.spyOn(sql, "transactional").mockImplementation((fn) => {
            depth++;
            try {
                return transactional(fn);
            } finally {
                depth--;
            }
        });
        const saveOutsideTransaction: string[] = [];
        const save = BAttribute.prototype.save;
        vi.spyOn(BAttribute.prototype, "save").mockImplementation(function (this: BAttribute, ...args) {
            if (this.name.startsWith("importedInBatch") && depth === 0) {
                saveOutsideTransaction.push(this.name);
            }
            return save.apply(this, args);
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-batch-attributes");

        expect(importedNote.getOwnedAttributes("label").map((l) => l.name).filter((n) => n.startsWith("importedInBatch")))
            .toHaveLength(5);
        expect(saveOutsideTransaction).toEqual([]);
    });

    it("restoreAsRoot merges an archived root that has its own content into the destination root", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "root",
                title: "root",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "root.html",
                dirFileName: "root",
                attributes: [],
                attachments: [],
                children: [
                    { noteId: "restoreChild1", title: "Restored Child", type: "text", mime: "text/html", format: "html", dataFileName: "Restored Child.html", attributes: [], attachments: [] }
                ]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "root.html": "<p>restored root content</p>",
            "root/Restored Child.html": "<p>child content</p>"
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-restore-root-content", { textImportedAsText: true }, { restoreAsRoot: true });

        // The archived root's content is written onto the real root, and its child attaches directly to
        // root - no wrapper note, no self-referential branch.
        expect(rootNote.getContent().toString()).toContain("restored root content");
        const child = rootNote.getChildNotes().find((n) => n.title === "Restored Child");
        expect(child?.getParentNotes().map((n) => n.noteId)).toEqual(["root"]);
        expect(child?.getContent().toString()).toContain("child content");
        expect(becca.getBranchFromChildAndParent("root", "root")).toBeFalsy();
    });

    it("keeps a folder zip's entries in archive order under an inherited #newNotesOnTop (no position metadata)", async () => {
        // A plain folder zip carries no !!!meta.json, so its notes have no stored positions and fall back to
        // getNewNotePosition. With #newNotesOnTop inherited onto the target that default would reverse them
        // (each note inserted above the last); the import must preserve the archive order instead.
        const zipBuffer = await createZipBuffer({ "a.txt": "first", "b.txt": "second", "c.txt": "third" });

        const orderedTitles = await new Promise<(string | undefined)[]>((resolve, reject) => {
            void getContext().init(async () => {
                try {
                    const parent = noteService.createNewNote({ parentNoteId: "root", title: "zip-order target", content: "", type: "text", mime: "text/html" }).note;
                    parent.addLabel("newNotesOnTop", "", true);

                    const taskContext = TaskContext.getInstance("import-zip-order", "importNotes", { textImportedAsText: true });
                    await zip.importZip(taskContext, zipBuffer, parent);

                    // Sort by notePosition the way the tree renders it (becca's `children` is insertion order).
                    const titles = parent
                        .getChildBranches()
                        .slice()
                        .sort((a, b) => a.notePosition - b.notePosition)
                        .map((branch) => branch.getNote().title);
                    resolve(titles);
                } catch (e) {
                    reject(e);
                }
            });
        });

        expect(orderedTitles).toEqual(["a.txt", "b.txt", "c.txt"]);
    });

    it("imports an RNote entry as a handwriting note with its images, or as a file when the option is off", async () => {
        const rnote = (strokes: object[]) => Buffer.from(gzipSync(strToU8(JSON.stringify({
            data: { engine_snapshot: { stroke_components: strokes.map((value) => ({ value })) } }
        }))));
        const style = { smooth: { stroke_width: 2, stroke_color: { r: 1, g: 0, b: 0, a: 1 } } };
        const line = { shapestroke: { shape: { line: { start: [ 0, 0 ], end: [ 10, 0 ] } }, style } };
        // One opaque white pixel, shown 20 by 10 around (10, 50).
        const image = {
            bitmapimage: {
                image: { data: btoa("\xff\xff\xff\xff"), pixel_width: 1, pixel_height: 1, memory_format: "R8g8b8a8Premultiplied" },
                rectangle: { cuboid: { half_extents: [ 0.5, 0.5 ] }, transform: { affine: [ 20, 0, 0, 0, 10, 0, 10, 50, 1 ] } }
            }
        };
        const zipBuffer = await createZipBuffer({
            "Lectures/Week_1.rnote": rnote([ line, image ]),
            "Lectures/Broken.rnote": Buffer.from("not an RNote file")
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-rnote", { drawingImportedAsHandwriting: true, replaceUnderscoresWithSpaces: true });
        await imageService.awaitPendingImageWrites();
        const folder = rootNote.getChildNotes().find((n) => n.title === "Lectures");
        const drawing = folder?.getChildNotes().find((n) => n.title === "Week 1");
        expect(drawing).toMatchObject({ type: "code", mime: "application/vnd.triliumnotes.handwriting+json" });
        expect(drawing?.getOwnedLabelValue("originalFileName")).toBe("Week_1.rnote");
        const [ attachment ] = drawing?.getAttachments() ?? [];
        expect(attachment).toMatchObject({ role: "image", mime: "image/png", title: "image1.png" });
        expect(JSON.parse(String(drawing?.getContent()))).toEqual({
            version: 2, paper: "blank", layout: "infinite",
            objects: [
                { o: "image", id: "i1", url: `api/attachments/${attachment?.attachmentId}/image/image1.png`, x: 0, y: 45, w: 20, h: 10 },
                { id: "s1", c: "#ff0000", w: 2, k: 0, p: [ 0, 0, 128, 50, 0, 0, 50, 0, 0 ] }
            ]
        });
        // A file that is not an RNote document is kept as a file.
        expect(folder?.getChildNotes().find((n) => n.title === "Broken.rnote")).toMatchObject({ type: "file" });

        const off = await testImportBuffer(await createZipBuffer({ "Off.rnote": rnote([ line ]) }), "import-rnote-off", { drawingImportedAsHandwriting: false });
        const file = off.rootNote.getChildNotes().find((n) => n.title === "Off.rnote");
        expect(file).toMatchObject({ type: "file" });
        expect(file?.getOwnedLabelValue("originalFileName")).toBe("Off.rnote");
    });

    it("imports the Samsung Notes files of a zip as notes in its folders, and keeps a broken one as a file", async () => {
        const sdocx = (name: string) => fs.readFileSync(`${scriptDir}/samples/Samsung Notes ${name}.sdocx`);
        const zipBuffer = await createZipBuffer({
            "Formatting test_261203_230809.sdocx": sdocx("formatting"),
            "Work/Drawings/Handwriting test_261203_230834.sdocx": sdocx("handwriting"),
            "Work/Broken.sdocx": Buffer.from("not a Samsung Notes file")
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-sdocx", { shrinkImages: false });
        const text = rootNote.getChildNotes().find((n) => n.title === "Formatting test");
        expect(text).toMatchObject({ type: "text", utcDateCreated: "2026-12-03 21:08:09.669Z" });
        expect(String(text?.getContent())).toContain("todo-list");
        expect(rootNote.getChildNotes().filter((n) => n.title === "Work")).toHaveLength(1);
        const work = rootNote.getChildNotes().find((n) => n.title === "Work");
        const drawings = work?.getChildNotes().find((n) => n.title === "Drawings");
        expect(drawings?.getChildNotes().find((n) => n.title === "Handwriting test"))
            .toMatchObject({ type: "code", mime: "application/vnd.triliumnotes.handwriting+json" });
        expect(work?.getChildNotes().find((n) => n.title === "Broken.sdocx")).toMatchObject({ type: "file" });
    });

    it("imports a Samsung Notes file under a folder named like a note into the import root", async () => {
        // "Doc.md" becomes the note of the path "Doc", which the folder "Doc.md" then resolves to.
        const zipBuffer = await createZipBuffer({
            "Doc.md": "body",
            "Doc.md/Formatting test.sdocx": fs.readFileSync(`${scriptDir}/samples/Samsung Notes formatting.sdocx`)
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-sdocx-collision", { shrinkImages: false });
        expect(rootNote.getChildNotes().find((n) => n.title === "Formatting test")).toMatchObject({ type: "text" });
    });

    it("imports a Xournal++ entry as a handwriting note with its images", async () => {
        // One transparent pixel, shown 30 by 15 points at the top left of the page.
        const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=";
        const xopp = Buffer.from(gzipSync(strToU8(
            `<?xml version="1.0"?><xournal fileversion="4"><page width="600" height="300"><layer>`
            + `<image left="0" top="0" right="30" bottom="15">${png}</image></layer></page></xournal>`
        )));
        const { rootNote } = await testImportBuffer(
            await createZipBuffer({ "Week_2.xopp": xopp }), "import-xournal", { drawingImportedAsHandwriting: true }
        );
        await imageService.awaitPendingImageWrites();
        const drawing = rootNote.getChildNotes().find((n) => n.title === "Week_2");
        expect(drawing).toMatchObject({ type: "code", mime: "application/vnd.triliumnotes.handwriting+json" });
        expect(drawing?.getOwnedLabelValue("originalFileName")).toBe("Week_2.xopp");
        const [ attachment ] = drawing?.getAttachments() ?? [];
        expect(JSON.parse(String(drawing?.getContent()))).toEqual({
            version: 2, paper: "blank", layout: "pages", sheets: [ [ 800, 400 ] ],
            objects: [
                { o: "image", id: "i1", url: `api/attachments/${attachment?.attachmentId}/image/image1.png`, x: -3, y: 0, w: 40, h: 20 }
            ]
        });
    });

    it("lays the PDF beside a Xournal++ entry under its pages, in either order of the archive", async () => {
        const xopp = (background: string) => Buffer.from(gzipSync(strToU8(
            `<?xml version="1.0"?><xournal fileversion="4"><page width="792" height="612">`
            + `<background type="pdf" ${background} pageno="1ll"/><layer><stroke tool="pen" color="#000000ff" width="1.5">0 0 3 0</stroke></layer></page></xournal>`
        )));
        const pdf = Buffer.from("%PDF-1.4\n%%EOF\n");
        const { rootNote } = await testImportBuffer(await createZipBuffer({
            // The document first, with the PDF that Xournal++ keeps next to it.
            "Seminar/Week_1.xopp": xopp(`domain="attach" filename="bg.pdf"`),
            "Seminar/Week_1.xopp.bg.pdf": pdf,
            // The PDF first, named by the path it had on the computer of the author.
            "Seminar/slides.pdf": pdf,
            "Seminar/Annotated.xopp": xopp(`domain="absolute" filename="C:\\Users\\me\\slides.pdf"`),
            // A file next to the document that is not a PDF stays a file.
            "Seminar/Broken.xopp": xopp(`domain="attach" filename="bg.pdf"`),
            "Seminar/Broken.xopp.bg.pdf": "not a PDF",
            "Seminar/Other.pdf": pdf
        }), "import-xournal-pdf", { drawingImportedAsHandwriting: true });

        const folder = rootNote.getChildNotes().find((n) => n.title === "Seminar");
        expect(folder?.getChildNotes().map((n) => n.title).sort())
            .toEqual([ "Annotated", "Broken", "Broken.xopp.bg", "Other", "Week_1" ]);
        for (const [ title, pdfTitle ] of [ [ "Week_1", "Week_1.xopp.bg.pdf" ], [ "Annotated", "slides.pdf" ] ]) {
            const drawing = folder?.getChildNotes().find((n) => n.title === title);
            const attachments = drawing?.getAttachments() ?? [];
            expect(attachments).toMatchObject([ { role: "file", mime: "application/pdf", title: pdfTitle } ]);
            expect(new TextDecoder().decode(attachments[0]?.getContent() as Uint8Array)).toBe(pdf.toString());
            expect(JSON.parse(String(drawing?.getContent()))).toMatchObject({
                layout: "pages", pdfs: [ `api/attachments/${attachments[0]?.attachmentId}/open` ], sheets: [ [ 1056, 816, 0, 0 ] ]
            });
        }
        const broken = folder?.getChildNotes().find((n) => n.title === "Broken");
        expect(broken?.getAttachments()).toEqual([]);
        expect(JSON.parse(String(broken?.getContent()))).not.toHaveProperty("pdfs");
    });

    it("keeps the pages of a Xournal++ entry blank when its PDF is missing, and a PDF no drawing took as a note", async () => {
        const xopp = (background: string, layer: string) => Buffer.from(gzipSync(strToU8(
            `<?xml version="1.0"?><xournal fileversion="4"><page width="792" height="612">`
            + `<background type="pdf" ${background} pageno="1ll"/><layer>${layer}</layer></page></xournal>`
        )));
        const stroke = `<stroke tool="pen" color="#000000ff" width="1.5">0 0 3 0</stroke>`;
        const pdf = Buffer.from("%PDF-1.4\n%%EOF\n");
        const { rootNote } = await testImportBuffer(await createZipBuffer({
            // The PDF stayed on the computer of the author.
            "Lab/Missing.xopp": xopp(`domain="absolute" filename="/home/me/missing.pdf"`, stroke),
            // A folder holds the name of the PDF.
            "Lab/Folder.xopp": xopp(`domain="attach" filename="bg.pdf"`, stroke),
            "Lab/Folder.xopp.bg.pdf/": "",
            // The PDF comes first, and the document holds no ink, so it stays a file.
            "Lab/blank.pdf": pdf,
            "Lab/Blank.xopp": xopp(`domain="absolute" filename="C:\\blank.pdf"`, "")
        }), "import-xournal-pdf-missing", { drawingImportedAsHandwriting: true });

        const folder = rootNote.getChildNotes().find((n) => n.title === "Lab");
        const child = (title: string) => folder?.getChildNotes().find((n) => n.title === title);
        for (const title of [ "Missing", "Folder" ]) {
            expect(child(title)?.getAttachments()).toEqual([]);
            expect(JSON.parse(String(child(title)?.getContent()))).toMatchObject({ layout: "pages", sheets: [ [ 1056, 816 ] ] });
            expect(JSON.parse(String(child(title)?.getContent()))).not.toHaveProperty("pdfs");
        }
        expect(child("Blank.xopp")?.type).toBe("file");
        expect(child("blank")).toMatchObject({ type: "file", mime: "application/pdf" });
    });

    it("imports a CSV entry as a plain file note when the spreadsheet option is off", async () => {
        const zipBuffer = await createZipBuffer({ "csv_as_file_sample.csv": "a,b\r\n1,2" });
        const { rootNote } = await testImportBuffer(zipBuffer, "import-csv-off", { spreadsheetImportedAsSpreadsheet: false });

        const note = rootNote.getChildNotes().find((n) => n.title === "csv_as_file_sample");
        expect(note?.type).toBe("file");
        expect(note?.mime).toBe("text/csv");
    });

    it("imports an INI entry as a code note, or as a file with the code option off", async () => {
        const content = "[server]\nport = 143 ; note";
        const zipBuffer = await createZipBuffer({ "config.ini": content });
        for (const type of [ "code", "file" ]) {
            const { importedNote } = await testImportBuffer(
                zipBuffer, `import-ini-${type}`, { codeImportedAsCode: type === "code" });
            expect(importedNote).toMatchObject({ type, mime: "text/x-ini", title: "config.ini" });
            expect(importedNote.getContent()).toBe(content);
        }
    });

    it("drops the extension of a font or a recording in a plain archive, as a single-file import does", async () => {
        const zipBuffer = await createZipBuffer({
            "Iosevka-Regular.ttf": Buffer.from("\0\u0001\0\0"),
            "Interview.mp3": Buffer.from("ID3"),
            // Nothing records that this is a spreadsheet but its name, so the name keeps it.
            "Numbers.ods": Buffer.from("PK")
        });
        const { rootNote } = await testImportBuffer(zipBuffer, "import-font-zip", {});
        const titleOf = (mime: string) => rootNote.getChildNotes().find((note) => note.mime === mime)?.title;

        expect(titleOf("font/ttf")).toBe("Iosevka-Regular");
        expect(titleOf("audio/mpeg")).toBe("Interview");
        expect(titleOf("application/vnd.oasis.opendocument.spreadsheet")).toBe("Numbers.ods");
    });

    it("skips macOS resource-fork entries and reports an archive that holds nothing else", async () => {
        // A zip zipped on macOS carries a __MACOSX/ sidecar for every real entry. With nothing but
        // those, no note is ever created and the import has no root to hand back.
        const zipBuffer = await createZipBuffer({
            "__MACOSX/._a.txt": "resource fork",
            "__MACOSX": "dir marker"
        });

        await expect(testImportBuffer(zipBuffer, "import-macosx-only")).rejects.toThrow("Unable to determine first note.");
    });

    it("normalizes backslash separators and strips a leading slash", async () => {
        // A zip written on Windows can use backslashes, and a rooted name would otherwise be read as
        // an extra empty path segment. archiver rewrites both, so the raw names are built with fflate.
        const zipBuffer = Buffer.from(zipSync({
            "\\Windows Dir\\entry.txt": strToU8("windows content"),
            "/rooted.txt": strToU8("rooted content")
        }));

        const { rootNote } = await testImportBuffer(zipBuffer, "import-raw-entry-names");

        const dirNote = rootNote.getChildNotes().find((n) => n.title === "Windows Dir");
        expect(dirNote?.getChildNotes().map((n) => n.title)).toEqual(["entry.txt"]);
        expect(rootNote.getChildNotes().map((n) => n.title)).toContain("rooted.txt");
    });

    it("flushes a batch once the entry count reaches the cap", async () => {
        // Notes are written in batches of 200 inside one transaction; an archive larger than the cap
        // must flush mid-stream rather than buffering the whole thing.
        const files: Record<string, string> = {};
        for (let i = 0; i < 205; i++) {
            files[`batched/note-${String(i).padStart(3, "0")}.txt`] = `body ${i}`;
        }
        const zipBuffer = await createZipBuffer(files);

        const { rootNote } = await testImportBuffer(zipBuffer, "import-batched");
        const batchDir = rootNote.getChildNotes().find((n) => n.title === "batched");

        expect(batchDir?.getChildNotes()).toHaveLength(205);
    });

    it("treats a data file and a same-named directory as one note", async () => {
        // "Programming.html" and the "Programming" folder that holds its children describe the same
        // note; the directory is created first (out-of-order entry) and the data file must land on it
        // rather than spawning a duplicate.
        const zipBuffer = await createZipBuffer({
            "Programming/Child.txt": "child",
            "Programming.html": "<p>parent body</p>"
        });
        const { rootNote } = await testImportBuffer(zipBuffer, "import-dir-and-file");

        const matches = rootNote.getChildNotes().filter((n) => n.title === "Programming");
        expect(matches).toHaveLength(1);
        expect(matches[0]?.getContent().toString()).toContain("parent body");
        expect(matches[0]?.getChildNotes().map((n) => n.title)).toEqual(["Child.txt"]);
    });

    it("preserves note and attachment ids when asked to", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "keptNoteId01",
                title: "Kept",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Kept.html",
                attributes: [],
                attachments: [{
                    attachmentId: "keptAttach01",
                    title: "data.txt",
                    role: "file",
                    mime: "text/plain",
                    position: 10,
                    dataFileName: "Kept_data.txt"
                }]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Kept.html": "<p>kept</p>",
            "Kept_data.txt": "attachment body"
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-preserve-ids", { textImportedAsText: true }, { preserveIds: true });

        expect(importedNote.noteId).toBe("keptNoteId01");
        expect(importedNote.getAttachments().map((a) => a.attachmentId)).toEqual(["keptAttach01"]);
    });

    it.each([ false, true ])("relates to notes outside the archive when safeImport is %s", async (safeImport) => {
        const { outside, system } = getContext().init(() => {
            const create = (title: string, noteId?: string) => noteService.createNewNote({
                parentNoteId: "root", title, type: "text", content: "", noteId
            }).note;
            return {
                outside: create(`Relation outside ${safeImport}`),
                system: becca.getNote("_relSystem01") ?? create("Relation system", "_relSystem01")
            };
        });
        const title = `Relation source ${safeImport}`;
        const note = (noteId: string, noteTitle: string, attributes: object[]) => ({
            noteId, title: noteTitle, type: "text", mime: "text/html", format: "html",
            dataFileName: `${noteTitle}.html`, attributes
        });
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [ note("relSource001", title, [
                { type: "relation", name: "template", value: outside.noteId },
                { type: "relation", name: "inherit", value: system.noteId },
                { type: "relation", name: "sibling", value: "relTarget001" }
            ]), note("relTarget001", `Relation target ${safeImport}`, []) ]
        };
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            [`${title}.html`]: "<p>source</p>",
            [`Relation target ${safeImport}.html`]: "<p>target</p>"
        });

        const { rootNote } = await testImportBuffer(zipBuffer, `import-outside-relation-${safeImport}`,
            { textImportedAsText: true, safeImport });

        const source = rootNote.getChildNotes().find((child) => child.title === title);
        expect(source).toBeDefined();
        // A template or `~inherit` passes the target's labels, `#run` included, to the imported
        // note, so a safe import reaches only system notes outside the archive.
        expect(source?.getRelationValue("template")).toBe(safeImport ? null : outside.noteId);
        expect(source?.getRelationValue("inherit")).toBe(system.noteId);
        const sibling = source?.getRelationTarget("sibling");
        expect(sibling?.title).toBe(`Relation target ${safeImport}`);
        expect(sibling?.noteId).not.toBe("relTarget001");
    });

    it("substitutes placeholder ids for blank note and attachment ids", async () => {
        // A malformed archive can carry empty ids; they're funnelled onto fixed placeholders rather
        // than being allowed to collide with a generated id.
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "blankIdHost1",
                title: "Host",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Host.html",
                dirFileName: "Host",
                attributes: [{ type: "relation", name: "myRelation", value: "   " }],
                children: [{
                    noteId: " ",
                    title: "Blank",
                    type: "text",
                    mime: "text/html",
                    format: "html",
                    dataFileName: "Blank.html",
                    attributes: [],
                    attachments: []
                }],
                attachments: [{
                    attachmentId: " ",
                    title: "blank.txt",
                    role: "file",
                    mime: "text/plain",
                    position: 10,
                    dataFileName: "Host_blank.txt"
                }]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Host.html": "<p>host</p>",
            "Host_blank.txt": "blank",
            "Host/Blank.html": "<p>blank</p>"
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-blank-ids");

        expect(importedNote.getChildNotes().map((child) => child.noteId)).toEqual(["empty_note_id"]);
        expect(importedNote.getAttachments().map((a) => a.attachmentId)).toEqual(["empty_attachment_id"]);
        // The relation's blank target maps to the placeholder, which matches no note, so the relation
        // is dropped rather than saved pointing at nothing.
        expect(importedNote.getOwnedAttributes().filter((a) => a.type === "relation")).toHaveLength(0);
    });

    it("re-parents a note that a malformed archive makes its own parent", async () => {
        // Both meta levels claim the same noteId, so the child's computed parent is itself. Left alone
        // that persists a self-referential branch which corrupts the tree.
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "selfParent01",
                title: "Self",
                type: "text",
                mime: "text/html",
                format: "html",
                dirFileName: "Self",
                attributes: [],
                attachments: [],
                children: [{
                    noteId: "selfParent01",
                    title: "Self Child",
                    type: "text",
                    mime: "text/html",
                    format: "html",
                    dataFileName: "Self.html",
                    attributes: [],
                    attachments: []
                }]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Self/Self.html": "<p>self</p>"
        });

        const { importedNote, rootNote } = await testImportBuffer(zipBuffer, "import-self-parent");

        expect(importedNote.getParentNotes().map((n) => n.noteId)).toEqual([rootNote.noteId]);
        expect(becca.getBranchFromChildAndParent(importedNote.noteId, importedNote.noteId)).toBeFalsy();
    });

    it("aborts when a folder's name collides with an already-imported data file", async () => {
        // "Doc.md" is imported as a note, which registers it under the extension-less path "Doc". A
        // folder that is *literally* named "Doc.md" then resolves to that same note, so the importer
        // finds an existing note where it expected to create a parent folder and gives up.
        // NOTE: this aborts the whole import rather than degrading gracefully.
        const zipBuffer = Buffer.from(zipSync({
            "Doc.md": strToU8("body"),
            "Doc.md/child.txt": strToU8("child")
        }));

        await expect(testImportBuffer(zipBuffer, "import-name-collision")).rejects.toThrow("Cannot find parentNoteId for 'Doc.md/child.txt'");
    });

    it("aborts when a nested folder sits under such a colliding name", async () => {
        // Same collision, one level deeper: the failure now surfaces while creating the intermediate
        // folder note instead of while saving the leaf.
        const zipBuffer = Buffer.from(zipSync({
            "Nested.md": strToU8("body"),
            "Nested.md/sub/child.txt": strToU8("child")
        }));

        await expect(testImportBuffer(zipBuffer, "import-name-collision-nested")).rejects.toThrow("Missing parent note ID.");
    });

    it("imports a note whose file name carries a character outside Latin-1", async () => {
        // Entry names come from note titles, so a curly apostrophe (U+2019) is routine. A provider that
        // mangles it makes the path miss its !!!meta.json entry, at which point the importer falls back
        // to path-based parentage and aborts on the folder it can no longer place the note under.
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "curlyFolder1",
                title: "Map",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Map.html",
                dirFileName: "Map",
                attributes: [],
                attachments: [],
                children: [{
                    noteId: "curlyChild01",
                    title: "Private Murnahan’s Holotape",
                    type: "text",
                    mime: "text/html",
                    format: "html",
                    dataFileName: "Private Murnahan’s Holotape.html",
                    attributes: [],
                    attachments: []
                }]
            }]
        };

        const zipBuffer = Buffer.from(zipSync({
            "!!!meta.json": strToU8(JSON.stringify(metaFile)),
            "Map.html": strToU8("<p>map</p>"),
            "Map/Private Murnahan’s Holotape.html": strToU8("<p>holotape</p>")
        }));

        const { rootNote } = await testImportBuffer(zipBuffer, "import-non-latin1-name");
        const folder = rootNote.getChildNotes().find((n) => n.title === "Map");

        expect(folder?.getChildNotes().map((n) => n.title)).toEqual(["Private Murnahan’s Holotape"]);
    });

    it("restores a cloned note whose clone entry precedes its primary", async () => {
        // An export writes a clone as a stub entry carrying the same noteId as the primary. When the
        // stub is read first, its branch materialises a type-less skeleton note in becca; the primary
        // entry that follows must fill that skeleton in rather than being treated as an existing note.
        const sharedChild = { noteId: "clonedNote01", title: "Shared", type: "text", mime: "text/html", format: "html", attributes: [], attachments: [] };
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "cloneFolderB1",
                title: "Folder B",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Folder B.html",
                dirFileName: "Folder B",
                attributes: [],
                attachments: [],
                children: [{ ...sharedChild, isClone: true, dataFileName: "Shared.clone.html" }]
            }, {
                noteId: "cloneFolderA1",
                title: "Folder A",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Folder A.html",
                dirFileName: "Folder A",
                attributes: [],
                attachments: [],
                children: [{ ...sharedChild, dataFileName: "Shared.html" }]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Folder B.html": "<p>folder b</p>",
            "Folder B/Shared.clone.html": "<p>this is a clone</p>",
            "Folder A.html": "<p>folder a</p>",
            "Folder A/Shared.html": "<p>the real body</p>"
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-clone-before-primary");
        const folderA = rootNote.getChildNotes().find((n) => n.title === "Folder A");
        const folderB = rootNote.getChildNotes().find((n) => n.title === "Folder B");
        const shared = folderA?.getChildNotes().find((n) => n.title === "Shared");

        // One note, cloned into both folders, carrying the primary entry's content and type.
        expect(shared?.type).toBe("text");
        expect(shared?.getContent().toString()).toContain("the real body");
        expect(folderB?.getChildNotes().map((n) => n.noteId)).toEqual([shared?.noteId]);
        expect(shared?.getParentNotes().map((n) => n.title).sort()).toEqual(["Folder A", "Folder B"]);
    });

    it("rejects a meta entry that declares no MIME type", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{ noteId: "noMime01", title: "No Mime", type: "text", dataFileName: "No Mime.html", attributes: [], attachments: [] }]
        };
        const zipBuffer = await createZipBuffer({ "!!!meta.json": JSON.stringify(metaFile), "No Mime.html": "<p>x</p>" });

        await expect(testImportBuffer(zipBuffer, "import-no-mime")).rejects.toThrow("Unable to resolve mime type.");
    });

    it("maps legacy 0.57-era note types onto their current names", async () => {
        const legacyTypes = [
            { noteId: "legacyRelMap1", title: "Legacy Rel Map", type: "relation-map", dataFileName: "Legacy Rel Map.json", expected: "relationMap" },
            { noteId: "legacyNoteMap", title: "Legacy Note Map", type: "note-map", dataFileName: "Legacy Note Map.json", expected: "noteMap" },
            { noteId: "legacyWebView", title: "Legacy Web View", type: "web-view", dataFileName: "Legacy Web View.html", expected: "webView" }
        ];
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: legacyTypes.map(({ noteId, title, type, dataFileName }) => ({
                noteId, title, type, dataFileName, mime: "application/json", attributes: [], attachments: []
            }))
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Legacy Rel Map.json": "{}",
            "Legacy Note Map.json": "{}",
            "Legacy Web View.html": "<p>x</p>"
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-legacy-types");

        for (const { title, expected } of legacyTypes) {
            expect(rootNote.getChildNotes().find((n) => n.title === title)?.type).toBe(expected);
        }
    });
}, 60_000);

describe("link scanning on import", () => {
    it("gives an imported Markdown note the link relations its content carries", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "mdLinkHost01",
                title: "Host",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Host.html",
                dirFileName: "Host",
                attributes: [],
                attachments: [],
                children: [
                    {
                        noteId: "mdLinkGuide1",
                        title: "Guide",
                        type: "code",
                        mime: "text/x-markdown",
                        dataFileName: "Guide.md",
                        attributes: [],
                        attachments: []
                    },
                    {
                        noteId: "mdLinkTarget",
                        title: "Target",
                        type: "text",
                        mime: "text/html",
                        format: "html",
                        dataFileName: "Target.html",
                        attributes: [],
                        attachments: []
                    },
                    {
                        noteId: "mdLinkPictur",
                        title: "Picture.png",
                        type: "image",
                        mime: "image/png",
                        dataFileName: "Picture.png",
                        attributes: [],
                        attachments: []
                    }
                ]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Host.html": "<p>host</p>",
            "Host/Guide.md": "See [Target](Target.html) and ![pic](Picture.png).",
            "Host/Target.html": "<p>target</p>",
            "Host/Picture.png": Buffer.from("fake image data")
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-md-links");
        const childByTitle = (title: string) => importedNote.getChildNotes().find((child) => child.title === title);
        const guide = childByTitle("Guide");
        const targets = (name: string) =>
            (guide?.getRelations() ?? []).filter((rel) => rel.name === name).map((rel) => rel.value);

        // The importer rewrote both links to the ids it just handed out, so the relations point there.
        expect(childByTitle("Target")?.noteId).not.toBe("mdLinkTarget");
        expect(targets("internalLink")).toStrictEqual([childByTitle("Target")?.noteId]);
        expect(targets("imageLink")).toStrictEqual([childByTitle("Picture.png")?.noteId]);
    });

    it("gives an imported chat the relations its wiki-links and tool calls name, when the ids survive the import", async () => {
        // A chat references notes by id in its own JSON, which the importer does not remap, so the
        // relations resolve only where the ids are kept — restoring into the instance they came from.
        const chat = {
            messages: [{
                role: "assistant",
                content: [
                    { type: "text", content: "As covered in [[chatTarget001]]." },
                    { type: "tool_call", toolCall: { input: { noteId: "chatTarget001" } } }
                ]
            }]
        };
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "chatHost0001",
                title: "Chat Host",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Chat Host.html",
                dirFileName: "Chat Host",
                attributes: [],
                attachments: [],
                children: [
                    {
                        noteId: "chatNote0001",
                        title: "Chat",
                        type: "llmChat",
                        mime: "application/json",
                        dataFileName: "Chat.json",
                        attributes: [],
                        attachments: []
                    },
                    {
                        noteId: "chatTarget001",
                        title: "Chat Target",
                        type: "text",
                        mime: "text/html",
                        format: "html",
                        dataFileName: "Chat Target.html",
                        attributes: [],
                        attachments: []
                    }
                ]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Chat Host.html": "<p>host</p>",
            "Chat Host/Chat.json": JSON.stringify(chat),
            "Chat Host/Chat Target.html": "<p>target</p>"
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-chat-links", { textImportedAsText: true }, { preserveIds: true });
        const chatNote = importedNote.getChildNotes().find((child) => child.title === "Chat");

        expect((chatNote?.getRelations() ?? []).filter((rel) => rel.name === "internalLink").map((rel) => rel.value))
            .toStrictEqual(["chatTarget001"]);
    });
});

describe("attribute handling on import", () => {
    it("rewrites promoted-attribute definitions and drops unrecognized types", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "attrHost0001",
                title: "Attr Host",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Attr Host.html",
                attachments: [],
                attributes: [
                    { type: "label-definition", name: "priority", value: "promoted,single,text" },
                    { type: "relation-definition", name: "assignee", value: "promoted,single" },
                    { type: "nonsense", name: "bogus", value: "x" },
                    { type: "relation", name: "internalLink", value: "attrHost0001" }
                ]
            }]
        };
        const zipBuffer = await createZipBuffer({ "!!!meta.json": JSON.stringify(metaFile), "Attr Host.html": "<p>x</p>" });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-attr-definitions");
        const names = importedNote.getOwnedAttributes().map((a) => a.name);

        // Definitions are stored as `label:`/`relation:` labels ...
        expect(names).toContain("label:priority");
        expect(names).toContain("relation:assignee");
        // ... an unknown attribute type is refused ...
        expect(names).not.toContain("bogus");
        // ... and auto-generated link relations are left for the link scanner to recreate.
        expect(names).not.toContain("internalLink");
    });

    it("disables dangerous attributes and sanitizes attribute text on safe import", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "safeAttrHost1",
                title: "Safe Attr Host",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Safe Attr Host.html",
                attachments: [],
                attributes: [
                    { type: "label", name: "run", value: "frontendStartup" },
                    { type: "label", name: "harmless", value: `<img src=x onerror="alert(1)">` }
                ]
            }]
        };
        const zipBuffer = await createZipBuffer({ "!!!meta.json": JSON.stringify(metaFile), "Safe Attr Host.html": "<p>x</p>" });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-attr-safe", { textImportedAsText: true, safeImport: true });

        // `#run` triggers script execution, so safe import neuters it by renaming rather than dropping it.
        expect(importedNote.getOwnedLabelValue("disabled:run")).toBe("frontendStartup");
        expect(importedNote.getOwnedLabelValue("run")).toBeNull();
        expect(importedNote.getOwnedLabelValue("harmless")).not.toContain("onerror");
    });

    it("disables a dangerous attribute whose name only reads as one after sanitization", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "safeAttrHost2",
                title: "Disguised Attr Host",
                type: "code",
                mime: "application/javascript;env=frontend",
                dataFileName: "Disguised Attr Host.js",
                attachments: [],
                attributes: [
                    { type: "label", name: "ru&#110;", value: "frontendStartup" },
                    { type: "label", name: "r<x>un", value: "mobileStartup" },
                    { type: "label", name: "wid<!-- -->get", value: "" },
                    { type: "relation", name: "render&#78;ote", value: "safeAttrHost2" }
                ]
            }]
        };
        const zipBuffer = await createZipBuffer({ "!!!meta.json": JSON.stringify(metaFile), "Disguised Attr Host.js": "api.showMessage('x');" });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-attr-disguised", { textImportedAsText: true, safeImport: true });
        const attributes = importedNote.getOwnedAttributes().map((a) => `${a.type}:${a.name}=${a.value}`).sort();

        expect(attributes).toEqual([
            "label:disabled:run=frontendStartup",
            "label:disabled:run=mobileStartup",
            "label:disabled:widget=",
            `relation:disabled:renderNote=${importedNote.noteId}`
        ]);
    });

    it("keeps a disabled child: attribute from reaching the notes created under it", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "safeAttrHost3",
                title: "Child Attr Host",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Child Attr Host.html",
                attachments: [],
                attributes: [
                    { type: "label", name: "child:run", value: "frontendStartup" },
                    { type: "label", name: "child:child:widget", value: "" }
                ]
            }]
        };
        const zipBuffer = await createZipBuffer({ "!!!meta.json": JSON.stringify(metaFile), "Child Attr Host.html": "<p>x</p>" });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-attr-child", { textImportedAsText: true, safeImport: true });
        const { note: child } = getContext().init(() => noteService.createNewNote({
            parentNoteId: importedNote.noteId,
            title: "Created later",
            content: "",
            type: "code",
            mime: "application/javascript;env=frontend"
        }));

        expect(child.getOwnedAttributes().map((a) => a.name)).toEqual([]);
        expect(importedNote.getOwnedAttributes().map((a) => a.name).sort()).toEqual([ "disabled:child:child:widget", "disabled:child:run" ]);
    });
}, 60_000);

describe("link and image rewriting on import", () => {
    /** A Trilium export of one HTML note that owns an image attachment and links to a sibling note. */
    function linkedMetaFile() {
        return {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "linkHost00001",
                title: "Link Host",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Link Host.html",
                dirFileName: "Link Host",
                attributes: [],
                attachments: [{
                    attachmentId: "linkAttach001",
                    title: "photo.png",
                    role: "image",
                    mime: "image/png",
                    position: 10,
                    dataFileName: "Link Host_photo.png"
                }],
                children: [{
                    noteId: "linkSibling01",
                    title: "Sibling",
                    type: "text",
                    mime: "text/html",
                    format: "html",
                    dataFileName: "Sibling.html",
                    attributes: [],
                    attachments: []
                }]
            }]
        };
    }

    it("rewrites relative src/href targets and leaves inline, absolute and undecodable ones alone", async () => {
        // The export writes an attachment out as a sibling of its owner's data file, so a "./"-prefixed
        // reference from "Link Host.html" resolves to it.
        const body = [
            `<img src="data:image/png;base64,AAAA">`,
            `<img src="https://example.com/remote.png">`,
            `<img src="./Link Host_photo.png">`,
            `<img src="%E0%A4%A">`,
            `<a href="Link Host/Sibling.html">sibling</a>`,
            `<a href="Link Host/Sibling.html/deeper">past the end of the metadata</a>`,
            `<a href="Link Host_photo.png">the photo</a>`,
            `<a href="#root/somewhere">anchor</a>`,
            `<a href="https://example.com/">remote</a>`,
            `<a href="%E0%A4%A">broken</a>`
        ].join("");

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(linkedMetaFile()),
            "Link Host.html": body,
            "Link Host_photo.png": Buffer.from("fake png"),
            "Link Host/Sibling.html": "<p>sibling</p>"
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-link-rewrite");
        const content = importedNote.getContent().toString();
        const sibling = importedNote.getChildNotes().find((n) => n.title === "Sibling");
        const attachmentId = importedNote.getAttachments().find((a) => a.title === "photo.png")?.attachmentId;

        // The inline data URI is deliberately skipped by the link rewriter and left for the note
        // service, which lifts it into an attachment of its own - so the note ends up owning one more
        // attachment than the archive declared.
        expect(content).not.toContain("data:image");
        expect(importedNote.getAttachments()).toHaveLength(2);
        // Absolute URLs and anchors are passed through untouched ...
        expect(content).toContain(`src="https://example.com/remote.png"`);
        expect(content).toContain(`href="#root/somewhere"`);
        expect(content).toContain(`href="https://example.com/"`);
        // ... a "./"-prefixed image resolves onto the attachment ...
        expect(content).toContain(`src="api/attachments/${attachmentId}/image/`);
        // ... links resolve onto the note and the attachment view respectively ...
        expect(content).toContain(`href="#root/${sibling?.noteId}"`);
        expect(content).toContain(`href="#root/${importedNote.noteId}?viewMode=attachments&attachmentId=${attachmentId}"`);
        // ... and a URL that cannot be percent-decoded is kept verbatim instead of throwing.
        expect(content).toContain(`src="%E0%A4%A"`);
        expect(content).toContain(`href="%E0%A4%A"`);
        // A link that walks past the end of the metadata still yields a note path rather than blowing up.
        expect(content).toContain(`href="#root/`);
    });

    it("rewrites links only in the tags of a text note, not in its code", async () => {
        const example = `copy(src="Link Host_photo.png", href="Link Host/Sibling.html", `
            + `data-note-id="linkSibling01")`;
        const body = [
            `<p>Call <code>${example}</code>:</p>`,
            `<pre><code class="language-text-x-python">${example}</code></pre>`,
            // A `>` in a value does not end the tag.
            `<p><img alt="a > b" src="Link Host_photo.png">`,
            `<a title='1 > 0, "yes"' href="Link Host/Sibling.html">sibling</a></p>`
        ].join("");

        for (const safeImport of [ false, true ]) {
            const zipBuffer = await createZipBuffer({
                "!!!meta.json": JSON.stringify(linkedMetaFile()),
                "Link Host.html": body,
                "Link Host_photo.png": Buffer.from("fake png"),
                "Link Host/Sibling.html": "<p>sibling</p>"
            });
            const { importedNote } = await testImportBuffer(
                zipBuffer, `import-code-examples-${safeImport}`, { safeImport });
            const content = importedNote.getContent().toString();
            const attachmentId = importedNote.getAttachments()[0].attachmentId;

            expect(content.split(example)).toHaveLength(3);
            expect(content).toContain(`src="api/attachments/${attachmentId}/image/photo.png"`);
            expect(content).toContain(`href="#root/${importedNote.getChildNotes()[0].noteId}"`);
        }
    });

    it("rewrites a link preview's picture references back onto the imported attachments", async () => {
        // The counterpart of the export's `data-image`/`data-favicon` rewrite. A preview keeps its two
        // pictures in those attributes rather than in an <img src>, and the render sinks accept only an
        // `api/attachments/…` URL (see `isLocalPreviewImageSrc`), so an archived relative filename left
        // as it stands renders as no picture at all — with both attachments sitting right there.
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "previewHost01",
                title: "Preview Host",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Preview Host.html",
                attributes: [],
                attachments: [{
                    attachmentId: "previewCover01",
                    title: "https://example.com/page",
                    role: "coverImage",
                    mime: "image/jpeg",
                    position: 10,
                    dataFileName: "Preview Host_cover.jpg"
                }, {
                    attachmentId: "previewIcon001",
                    title: "example.com",
                    role: "favicon",
                    mime: "image/png",
                    position: 20,
                    dataFileName: "Preview Host_example.com.png"
                }]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Preview Host.html": `<section class="link-embed" data-url="https://example.com/page"`
                + ` data-embed-type="opengraph" data-title="Example"`
                + ` data-image="Preview Host_cover.jpg"`
                + ` data-favicon="Preview Host_example.com.png"></section>`,
            "Preview Host_cover.jpg": Buffer.from("jpeg-bytes"),
            "Preview Host_example.com.png": Buffer.from("png-bytes")
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-link-preview-pictures");
        const content = importedNote.getContent().toString();
        const idOf = (role: string) => importedNote.getAttachments().find((a) => a.role === role)?.attachmentId;

        // The attachment's title, encoded — not the archive file name. The owner note's title is
        // prefixed onto that, so with a space in it ("Preview Host_cover.jpg", and "New note_…" for
        // anyone who never renamed the note) the reference would be right and still render nothing:
        // the sink admits no whitespace.
        expect(content).toContain(`data-image="api/attachments/${idOf("coverImage")}/image/https%3A%2F%2Fexample.com%2Fpage"`);
        expect(content).toContain(`data-favicon="api/attachments/${idOf("favicon")}/image/example.com"`);

        for (const [, src] of content.matchAll(/data-(?:image|favicon)="([^"]*)"/g)) {
            expect(isLocalPreviewImageSrc(src), src).toBe(true);
        }
    });

    it("remaps an includeNoteLink target inside the note's own content", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "includeHost01",
                title: "Include Host",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Include Host.html",
                attachments: [],
                attributes: [{ type: "relation", name: "includeNoteLink", value: "includeTarget1" }]
            }, {
                noteId: "includeTarget1",
                title: "Included",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Included.html",
                attributes: [],
                attachments: []
            }]
        };
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Include Host.html": `<section class="include-note" data-note-id="includeTarget1"></section>`,
            "Included.html": "<p>included body</p>"
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-include-note-link");
        const host = rootNote.getChildNotes().find((n) => n.title === "Include Host");
        const included = rootNote.getChildNotes().find((n) => n.title === "Included");

        // The embedded reference follows the target to its freshly generated id.
        const content = host?.getContent().toString() ?? "";
        expect(content).not.toContain("includeTarget1");
        expect(content).toContain(included?.noteId ?? "MISSING");
    });

    it("maps the embeds and note paths of the archive's notes, and nothing else", async () => {
        const note = (noteId: string, title: string, attributes: object[] = []) => ({
            noteId, title, type: "text", mime: "text/html", format: "html",
            dataFileName: `${title}.html`, attachments: [], attributes
        });
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [
                note("embedHost001", "Embed Host", [
                    { type: "relation", name: "includeNoteLink", value: "embedTarget1" },
                    { type: "relation", name: "includeNoteLink", value: "outsideNote1" }
                ]),
                note("embedTarget1", "Embed Target")
            ]
        };
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Embed Host.html": `<p data-trilium-block-id="embedTarget1">embedTarget1 in prose</p>`
                + `<section class="include-note" data-note-id="embedTarget1"></section>`
                + `<section class="include-note" data-note-id="outsideNote1"></section>`
                + `<figure class="include-note" data-attachment-id="outsideAtt01"></figure>`
                + `<p><a href="#root/embedHost001/embedTarget1?block=b">link</a>`
                + `<a href="#section">anchor</a></p>`,
            "Embed Target.html": "<p>target</p>"
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-embed-ids");
        const host = rootNote.getChildNotes().find((n) => n.title === "Embed Host");
        const target = rootNote.getChildNotes().find((n) => n.title === "Embed Target");
        const content = host?.getContent().toString() ?? "";

        expect(content)
            .toContain(`<p data-trilium-block-id="embedTarget1">embedTarget1 in prose</p>`);
        expect(content).toContain(`data-note-id="${target?.noteId}"`);
        expect(content).toContain(`data-note-id="outsideNote1"`);
        expect(content).toContain(`data-attachment-id="outsideAtt01"`);
        expect(content).toContain(`href="#root/${host?.noteId}/${target?.noteId}?block=b"`);
        expect(content).toContain(`href="#section"`);

        // An archive without metadata names no note of its own.
        const embed = `<section class="include-note" data-note-id="embedTarget1"></section>`;
        const plain = await testImportBuffer(await createZipBuffer({ "Plain Embed.html": embed }),
            "import-plain-embed");
        expect(plain.importedNote.getContent().toString()).toContain(`data-note-id="embedTarget1"`);
    });

    it("carries the blocks and the bookmark of a link over to the imported note", async () => {
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(linkedMetaFile()),
            "Link Host.html": `<a href="Link Host/Sibling.html?block=a:b">range</a>`
                + `<a href="Link%20Host/Sibling.html?viewMode=source&amp;bookmark=Set%20up">`
                + `mark</a><a href="Link Host/Sibling.html#section">fragment</a>`,
            "Link Host_photo.png": Buffer.from("fake png"),
            "Link Host/Sibling.html": "<p>sibling</p>"
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-link-query");
        const content = importedNote.getContent().toString();
        const sibling = importedNote.getChildNotes().find((n) => n.title === "Sibling");

        expect(content).toContain(`href="#root/${sibling?.noteId}?block=a:b"`);
        expect(content).toContain(`href="#root/${sibling?.noteId}?bookmark=Set%20up"`);
        expect(content).toContain(`href="#root/${sibling?.noteId}?bookmark=section"`);
    });

    it("keeps the targets of links to a PDF and to its attachment in another folder", async () => {
        const folder = (noteId: string, title: string, children: object[]) => ({
            noteId, title, type: "text", mime: "text/html", format: "html",
            dataFileName: `${title}.html`, dirFileName: title, attributes: [], attachments: [],
            children
        });
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [
                folder("pdfSources01", "PDF Sources", [{
                    noteId: "pdfTextSrc01", title: "Text source", type: "text", mime: "text/html",
                    format: "html", dataFileName: "Text source.html", attributes: [],
                    attachments: [{
                        attachmentId: "pdfOwnNotes1", title: "notes.pdf", role: "file",
                        mime: "application/pdf", position: 10,
                        dataFileName: "Text source_notes.pdf"
                    }]
                }, {
                    noteId: "pdfMdSource1", title: "Markdown source", type: "code",
                    mime: "text/x-markdown", dataFileName: "Markdown source.md", attributes: [],
                    attachments: []
                }]),
                folder("pdfDocs00001", "PDF Documents", [{
                    noteId: "pdfManual001", title: "Manual", type: "file", mime: "application/pdf",
                    dataFileName: "Manual.pdf", attributes: [],
                    attachments: [{
                        attachmentId: "pdfAppendix1", title: "appendix.pdf", role: "file",
                        mime: "application/pdf", position: 10, dataFileName: "Manual_appendix.pdf"
                    }]
                }])
            ]
        };
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "PDF Sources.html": "<p>sources</p>",
            "PDF Sources/Text source.html":
                `<p><a href="../PDF%20Documents/Manual.pdf?page=3&amp;heading=h1">manual</a> `
                + `<a class="reference-link" href="../PDF Documents/Manual_appendix.pdf`
                + `?heading=h2&amp;page=4">appendix</a> <a class="reference-link"`
                + ` href="Text%20source_notes.pdf?page=2">notes</a></p>`,
            "PDF Sources/Text source_notes.pdf": Buffer.from("%PDF-1.7 notes"),
            "PDF Sources/Markdown source.md":
                "[manual](../PDF%20Documents/Manual.pdf?page=3&heading=h1)"
                + " [appendix](../PDF%20Documents/Manual_appendix.pdf?heading=h2&page=4)"
                + " [[pdfManual001?page=3&heading=h1]]",
            "PDF Documents.html": "<p>documents</p>",
            "PDF Documents/Manual.pdf": Buffer.from("%PDF-1.7 manual"),
            "PDF Documents/Manual_appendix.pdf": Buffer.from("%PDF-1.7 appendix")
        });

        const { importedNote: sources, rootNote } =
            await testImportBuffer(zipBuffer, "import-pdf-targets");
        const manual = rootNote.getChildNotes().find((n) => n.title === "PDF Documents")
            ?.getChildNotes()[0];
        const appendix = manual?.getAttachments()[0];
        const childByTitle = (title: string) =>
            sources.getChildNotes().find((n) => n.title === title);
        const text = childByTitle("Text source");
        const ownedId = (title: string) => text?.getAttachments()
            .find((attachment) => attachment.title === title)?.attachmentId;

        expect(appendix?.attachmentId).not.toBe("pdfAppendix1");
        expect(text?.getContent())
            .toContain(`href="#root/${manual?.noteId}?page=3&amp;heading=h1"`);
        expect(text?.getContent()).toContain(`href="#root/${text?.noteId}?viewMode=attachments`
            + `&attachmentId=${ownedId("notes.pdf")}&amp;page=2"`);
        // The link scan of the import copies another note's attachment into a text note and points
        // the link at the copy.
        expect(text?.getContent()).toContain(`href="#root/${text?.noteId}?viewMode=attachments`
            + `&amp;attachmentId=${ownedId("appendix.pdf")}&amp;page=4&amp;heading=h2"`);
        expect(childByTitle("Markdown source")?.getContent()).toBe(
            `[manual](#root/${manual?.noteId}?page=3&heading=h1)`
            + ` [appendix](#root/${manual?.noteId}?viewMode=attachments`
            + `&attachmentId=${appendix?.attachmentId}&page=4&heading=h2)`
            + ` [[${manual?.noteId}?page=3&heading=h1]]`);
    });

    it("maps the Wikilinks, links and embeds of a Markdown note, not its examples", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "wikiHost0001",
                title: "Wiki Host",
                type: "code",
                mime: "text/x-markdown",
                dataFileName: "Wiki Host.md",
                dirFileName: "Wiki Host",
                attributes: [],
                attachments: [{
                    attachmentId: "wikiDrawing1",
                    title: "drawing.excalidraw",
                    role: "file",
                    mime: "application/vnd.excalidraw+json",
                    position: 10,
                    dataFileName: "Wiki Host_drawing.excalidraw"
                }],
                children: [{
                    noteId: "wikiTarget01",
                    title: "Wiki Target",
                    type: "code",
                    mime: "text/x-markdown",
                    dataFileName: "Wiki Target.md",
                    attributes: [],
                    // Listed without an ID, which nothing can map.
                    attachments: [{
                        title: "unlisted.txt",
                        role: "file",
                        mime: "text/plain",
                        position: 10,
                        dataFileName: "Wiki Target_unlisted.txt"
                    }]
                }]
            }]
        };
        const example = "[[wikiTarget01]] <figure data-note-id=\"wikiTarget01\"></figure>";
        const body = [
            "See [[wikiTarget01?block=x1:y2]], [[outsideNote1]] and "
                + "[link](Wiki Host/Wiki Target.md?block=z).",
            "By path: [[root/wikiHost0001/wikiTarget01?block=w]] and [[wikiHost0001/wikiTarget01]].",
            `<a class="reference-link" href="#root/wikiHost0001/wikiTarget01?block=h">ref</a>`,
            `<figure class="include-note" data-note-id="wikiTarget01" data-block="p"></figure>`,
            `<figure class="include-note" data-note-id="outsideNote1"></figure>`,
            `<figure class="include-note" data-attachment-id="wikiDrawing1"></figure>`,
            `<figure class="include-note" data-note-id='wikiTarget01' data-block="q"></figure>`,
            `<figure class="include-note" data-note-id=wikiTarget01 data-block="r"></figure>`,
            `<figure class="include-note" DATA-NOTE-ID = "wikiTarget01" data-block="s"></figure>`,
            `<a class="reference-link" href='#root/wikiHost0001/wikiTarget01?block=t'>ref</a>`,
            "```",
            example,
            "```",
            `Inline \`${example}\` code.`,
            `<!-- ${example} -->`,
            `<span title="[[wikiTarget01]]">A Wikilink in an attribute is text.</span>`,
            "TriliumIdCandidate0TriliumIdCandidate is text."
        ].join("\n\n");

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Wiki Host.md": body,
            "Wiki Host_drawing.excalidraw": "{}",
            "Wiki Host/Wiki Target.md": "target"
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-md-note-ids");
        const content = importedNote.getContent().toString();
        const target = importedNote.getChildNotes()[0];
        const drawing = importedNote.getAttachments()
            .find((attachment) => attachment.title === "drawing.excalidraw");

        expect(content).toContain(`See [[${target.noteId}?block=x1:y2]], [[outsideNote1]] and `
            + `[link](#root/${target.noteId}?block=z).`);
        expect(content).toContain(`href="#root/${importedNote.noteId}/${target.noteId}?block=h"`);
        // Each note of the path of a Wikilink is mapped, and `root` is left as it is.
        expect(content).toContain(`By path: [[root/${importedNote.noteId}/${target.noteId}?block=w]] and `
            + `[[${importedNote.noteId}/${target.noteId}]].`);
        expect(content).toContain(`data-note-id="${target.noteId}" data-block="p"`);
        expect(content).toContain(`data-note-id="outsideNote1"`);
        expect(content).toContain(`data-attachment-id="${drawing?.attachmentId}"`);
        expect(drawing?.attachmentId).not.toBe("wikiDrawing1");
        // Every spelling of an attribute that renders as one is mapped.
        expect(content).toContain(`data-note-id='${target.noteId}' data-block="q"`);
        expect(content).toContain(`data-note-id=${target.noteId} data-block="r"`);
        expect(content).toContain(`DATA-NOTE-ID = "${target.noteId}" data-block="s"`);
        expect(content).toContain(`href='#root/${importedNote.noteId}/${target.noteId}?block=t'`);
        expect(content.split(example)).toHaveLength(4);
        expect(content).toContain(`<span title="[[wikiTarget01]]">`);
        expect(content).toContain("TriliumIdCandidate0TriliumIdCandidate is text.");
    });

    it("resolves a root-relative image path against the archive's single top-level folder", async () => {
        // Every entry sits under one top-level folder, so that folder is the archive root and a
        // "/"-prefixed src is resolved against it rather than against the entry's own directory.
        const zipBuffer = await createZipBuffer({
            "Export/photo.png": Buffer.from("fake png"),
            "Export/Doc.html": `<img src="/photo.png">`
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-root-relative-src");
        const exportNote = rootNote.getChildNotes().find((n) => n.title === "Export");
        const photo = exportNote?.getChildNotes().find((n) => n.title === "photo.png");
        const doc = exportNote?.getChildNotes().find((n) => n.title === "Doc");

        expect(doc?.getContent().toString()).toContain(`src="api/images/${photo?.noteId}/photo.png"`);
    });

    it("keeps the file name of a rewritten image inside its src on safe import", async () => {
        const zipBuffer = await createZipBuffer({
            "Quoted Src.html": `<p><img src="a%22%20onerror=%22alert(1)%22%20x=%22"></p>`
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-src-quote", { textImportedAsText: true, safeImport: true });
        const content = importedNote.getContent().toString();

        expect(importedNote.title).toBe("Quoted Src");
        expect(content).toMatch(/<img src="api\/images\/\w+\/a%22%20onerror%3D%22alert\(1\)%22%20x%3D%22"/);
        expect(content).not.toMatch(/\sonerror=/);
    });

    it("sanitizes a second data file of a text note on safe import", async () => {
        const note = (dataFileName: string, extra: Record<string, unknown>) => ({
            noteId: "dupData00001", title: "Dup", dataFileName, attachments: [], attributes: [], ...extra
        });
        const metaZip = await createZipBuffer({
            "!!!meta.json": JSON.stringify({ formatVersion: 2, appVersion: "0.0.0", files: [
                note("a.html", { type: "text", mime: "text/html", format: "html" }),
                note("b.txt", { type: "code", mime: "text/plain" })
            ] }),
            "a.html": "<p>first</p>",
            "b.txt": `<img src=x onerror="alert(1)">`
        });
        const plainZip = await createZipBuffer({
            "Plain.html": "<p>first</p>",
            "Plain.pdf": `<img src=x onerror="alert(1)">`
        });

        const { importedNote: fromMeta } = await testImportBuffer(metaZip, "import-dup-meta", { textImportedAsText: true, safeImport: true });
        const { importedNote: plain } = await testImportBuffer(plainZip, "import-dup-plain", { textImportedAsText: true, safeImport: true });

        for (const note of [ plain, fromMeta ]) {
            expect(note.type).toBe("text");
            expect(note.getContent()).toMatch(/^<img src="api\/images\/\w+\/x" \/>$/);
        }
    });

    it("drops an H1 that repeats the note title and demotes any other H1 to H2", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "h1Host000001",
                title: "H1 Host",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "H1 Host.html",
                attributes: [],
                attachments: []
            }]
        };
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "H1 Host.html": "<h1>H1 Host</h1><h1>Another heading</h1><p>body</p>"
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-h1");
        const content = importedNote.getContent().toString();

        expect(content).not.toContain("<h1>");
        expect(content).toContain("<h2>Another heading</h2>");
    });

    it("takes the target of a relation map link as text, not as a pattern", async () => {
        const content = JSON.stringify({ notes: [ { noteId: "relMapXTarget" }, { noteId: "relMap.Target" } ] });
        const values = [ "", "(", "relMap.Target" ];
        const buffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify({ formatVersion: 2, appVersion: "0.0.0", files: [ {
                noteId: "literalRelMap1", title: "Literal map", type: "relationMap", mime: "application/json",
                dataFileName: "Literal map.json", attachments: [], isClone: false,
                attributes: values.map((value) => ({ type: "relation", name: "relationMapLink", value }))
            } ] }),
            "Literal map.json": content
        });
        const { importedNote } = await testImportBuffer(buffer, "import-relmap-literal", {});

        const [ other, target ] = JSON.parse(String(importedNote.getContent())).notes;
        expect(other.noteId).toBe("relMapXTarget");
        expect(target.noteId).toMatch(/^[a-zA-Z0-9]{12}$/);
    });

    it("remaps relation map links onto the newly generated note ids", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "relMapHost001",
                title: "Rel Map",
                type: "relationMap",
                mime: "application/json",
                dataFileName: "Rel Map.json",
                attachments: [],
                attributes: [{ type: "relation", name: "relationMapLink", value: "relMapTarget1" }]
            }, {
                noteId: "relMapTarget1",
                title: "Target",
                type: "text",
                mime: "text/html",
                format: "html",
                dataFileName: "Target.html",
                attributes: [],
                attachments: []
            }]
        };
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Rel Map.json": JSON.stringify({ notes: [{ noteId: "relMapTarget1", x: 1 }] }),
            "Target.html": "<p>target</p>"
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-relation-map");
        const relMap = rootNote.getChildNotes().find((n) => n.title === "Rel Map");
        const target = rootNote.getChildNotes().find((n) => n.title === "Target");

        expect(relMap?.type).toBe("relationMap");
        const content = relMap?.getContent().toString() ?? "";
        expect(content).not.toContain("relMapTarget1");
        expect(content).toContain(target?.noteId ?? "MISSING");
    });

    it("rewrites only the links that a Markdown note renders, not its code", async () => {
        const examples = [
            "```js",
            "handlers[name](event);",
            "![photo](Md Code_photo.png)",
            "```",
            "",
            "Call `handlers[name](event)` or `[note](Md Code/Sibling.md)`.",
            "",
            "<!-- [note](Md Code/Sibling.md) -->"
        ].join("\n");
        const metaFile = {
            formatVersion: 2,
            files: [ {
                noteId: "mdCodeHost01",
                title: "Md Code",
                type: "code",
                mime: "text/x-markdown",
                dataFileName: "Md Code.md",
                dirFileName: "Md Code",
                attachments: [ {
                    attachmentId: "mdCodeAtt001",
                    title: "photo.png",
                    role: "image",
                    mime: "image/png",
                    dataFileName: "Md Code_photo.png"
                } ],
                children: [ {
                    noteId: "mdCodeSibl01",
                    title: "Sibling",
                    type: "code",
                    mime: "text/x-markdown",
                    dataFileName: "Sibling.md"
                } ]
            } ]
        };
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Md Code.md": `${examples}\n\n[note](Md Code/Sibling.md)`
                + " [![photo](Md Code_photo.png)](https://example.com/)",
            "Md Code_photo.png": Buffer.from("fake png"),
            "Md Code/Sibling.md": "sibling body"
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-md-code-examples");
        const siblingId = importedNote.getChildNotes()[0].noteId;
        const attachmentId = importedNote.getAttachments()[0].attachmentId;

        expect(importedNote.getContent()).toBe(`${examples}\n\n[note](#root/${siblingId})`
            + ` [![photo](api/attachments/${attachmentId}/image/photo.png)](https://example.com/)`);
    });

    it("rewrites relative links in a Markdown code note and leaves absolute ones alone", async () => {
        const body = [
            `![att](Md Host_photo.png)`,
            `![note](Md Host/Sibling.md)`,
            `![remote](https://example.com/x.png)`,
            `![already](api/images/abc/x.png)`,
            `![broken](%E0%A4%A)`,
            `[att link](Md Host_photo.png)`,
            `[note link](Md Host/Sibling.md)`,
            `[remote link](https://example.com/)`,
            `[anchor](#section)`,
            `[already link](api/images/abc/x.png)`,
            `[broken link](%E0%A4%A)`
        ].join("\n\n");

        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [{
                noteId: "mdHost000001",
                title: "Md Host",
                type: "code",
                mime: "text/x-markdown",
                dataFileName: "Md Host.md",
                dirFileName: "Md Host",
                attributes: [],
                attachments: [{
                    attachmentId: "mdAttach0001",
                    title: "photo.png",
                    role: "image",
                    mime: "image/png",
                    position: 10,
                    dataFileName: "Md Host_photo.png"
                }],
                children: [{
                    noteId: "mdSibling0001",
                    title: "Sibling",
                    type: "code",
                    mime: "text/x-markdown",
                    dataFileName: "Sibling.md",
                    attributes: [],
                    attachments: []
                }]
            }]
        };

        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Md Host.md": body,
            "Md Host_photo.png": Buffer.from("fake png"),
            "Md Host/Sibling.md": "sibling body"
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-md-links");
        const content = importedNote.getContent().toString();
        const sibling = importedNote.getChildNotes().find((n) => n.title === "Sibling");
        const attachmentId = importedNote.getAttachments()[0]?.attachmentId;

        // Images: attachment target, note target, and the three that must survive untouched.
        expect(content).toContain(`![att](api/attachments/${attachmentId}/image/photo.png)`);
        expect(content).toContain(`![note](api/images/${sibling?.noteId}/Sibling.md)`);
        expect(content).toContain(`![remote](https://example.com/x.png)`);
        expect(content).toContain(`![already](api/images/abc/x.png)`);
        expect(content).toContain(`![broken](%E0%A4%A)`);
        // Non-image links get the note-path treatment instead.
        expect(content).toContain(`[att link](#root/${importedNote.noteId}?viewMode=attachments&attachmentId=${attachmentId})`);
        expect(content).toContain(`[note link](#root/${sibling?.noteId})`);
        expect(content).toContain(`[remote link](https://example.com/)`);
        expect(content).toContain(`[anchor](#section)`);
        expect(content).toContain(`[already link](api/images/abc/x.png)`);
        expect(content).toContain(`[broken link](%E0%A4%A)`);
    });
}, 60_000);

/** Parses a spreadsheet note's content and returns its single (first) sheet's data. */
function parseWorkbookSheet(content: string | Uint8Array | undefined) {
    expect(typeof content).toBe("string");
    const parsed = JSON.parse(content as string);
    const sheetId = parsed.workbook.sheetOrder[0];
    return parsed.workbook.sheets[sheetId];
}

function getNoteByTitlePath(parentNote: BNote, ...titlePath: string[]) {
    let cursor = parentNote;
    for (const title of titlePath) {
        const childNote = cursor.getChildNotes().find(n => n.title === title);
        expect(childNote).toBeTruthy();
        cursor = childNote!;
    }

    return cursor;
}

describe("removeTriliumTags", () => {
    it("removes <h1> tags from HTML", () => {
        const output = removeTriliumTags(trimIndentation`\
            <h1 data-trilium-h1>21 - Thursday</h1>
            <p>Hello world</p>
        `);
        const expected = `\n<p>Hello world</p>\n`;
        expect(output).toEqual(expected);
    });

    it("removes <title> tags from HTML", () => {
        const output = removeTriliumTags(trimIndentation`\
            <title data-trilium-title>21 - Thursday</title>
            <p>Hello world</p>
        `);
        const expected = `\n<p>Hello world</p>\n`;
        expect(output).toEqual(expected);
    });

    it("removes ckeditor tags from HTML", () => {
        const output = removeTriliumTags(trimIndentation`\
            <body>
                <div class="content">
                    <h1 data-trilium-h1>21 - Thursday</h1>

                    <div class="ck-content">
                    <p>TODO:</p>
                    <ul class="todo-list">
                        <li>
                        <label class="todo-list__label">
                            <input type="checkbox" disabled="disabled"><span class="todo-list__label__description">&nbsp;&nbsp;</span>
                        </label>
                        </li>
                    </ul>
                    </div>
                </div>
            </body>
        `).split("\n").filter((l) => l.trim()).join("\n");
        const expected = trimIndentation`\
            <body>
                    <p>TODO:</p>
                    <ul class="todo-list">
                        <li>
                        <label class="todo-list__label">
                            <input type="checkbox" disabled="disabled"><span class="todo-list__label__description">&nbsp;&nbsp;</span>
                        </label>
                        </li>
                    </ul>
            </body>`;
        expect(output).toEqual(expected);
    });
});

describe("Obsidian vault detection", () => {
    async function importWithFallback(files: Record<string, string>, taskId: string) {
        const onObsidianVault = vi.fn().mockResolvedValue(becca.getNoteOrThrow("root"));
        const buffer = await createZipBuffer(files);
        const { importedNote } = await testImportBuffer(buffer, taskId, { textImportedAsText: true }, { onObsidianVault });
        return { onObsidianVault, importedNote };
    }

    it("hands a vault to the fallback, zipped as its folder or as its contents", async () => {
        const wrapped = await importWithFallback({ "MyVault/.obsidian/app.json": "{}", "MyVault/Note.md": "# Note" }, "obsidian-wrapped");
        expect(wrapped.onObsidianVault).toHaveBeenCalled();
        // The fallback's note is what the import returns, so the archive was handed over rather than imported.
        expect(wrapped.importedNote).toBe(becca.getNoteOrThrow("root"));

        const bare = await importWithFallback({ ".obsidian/app.json": "{}", "Note.md": "# Note" }, "obsidian-bare");
        expect(bare.onObsidianVault).toHaveBeenCalled();
    });

    it("imports normally when the archive is a Trilium export or holds no vault", async () => {
        // `!!!meta.json` marks a Trilium export and wins over a stray `.obsidian/` entry inside it.
        const triliumExport = await importWithFallback({ "!!!meta.json": JSON.stringify({ files: [] }), ".obsidian/app.json": "{}" }, "obsidian-meta");
        expect(triliumExport.onObsidianVault).not.toHaveBeenCalled();

        const plain = await importWithFallback({ "docs/Note.md": "# Note" }, "obsidian-plain");
        expect(plain.onObsidianVault).not.toHaveBeenCalled();
        expect(plain.importedNote?.title).toBe("docs");
    });

    it("leaves a vault nested among unrelated content to this importer", async () => {
        // importObsidian strips only its own vault root, so everything beside the vault would be imported
        // with Obsidian semantics under a root named after it.
        const nested = await importWithFallback({
            "Documents/MyVault/.obsidian/app.json": "{}",
            "Documents/MyVault/Note.md": "# Note",
            "Documents/Unrelated.md": "# Unrelated"
        }, "obsidian-nested");

        expect(nested.onObsidianVault).not.toHaveBeenCalled();
    });

    it("imports a vault generically when no fallback is offered", async () => {
        const buffer = await createZipBuffer({ "MyVault/.obsidian/app.json": "{}", "MyVault/Note.md": "# Note" });
        const { importedNote } = await testImportBuffer(buffer, "obsidian-no-fallback");

        expect(importedNote?.title).toBe("MyVault");
    });
});

describe("edge cases of the archive's shape", () => {
    /** A Trilium export entry of an HTML note, with `extra` spread over it. */
    function htmlMeta(noteId: string, title: string, extra: Record<string, unknown> = {}) {
        return {
            noteId, title, type: "text", mime: "text/html", format: "html",
            dataFileName: `${title}.html`, attributes: [], attachments: [], ...extra
        };
    }

    it("imports a file the metadata does not list, beside a note that declares no attachments", async () => {
        const { attachments: _, ...withoutAttachments } = htmlMeta("strayHost001", "Host");
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify({ formatVersion: 2, appVersion: "0.0.0", files: [ withoutAttachments ] }),
            "Host.html": "<p>host</p>",
            "Stray.txt": "stray"
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-stray-file");

        const titles = rootNote.getChildNotes().map((n) => n.title);
        expect(titles).toContain("Host");
        expect(titles).toContain("Stray.txt");
    });

    it("creates unprotected notes under a protected import root while no protected session is open", async () => {
        const holder = await getContext().init(() => noteService.createNewNote({
            parentNoteId: "root", title: "Protected holder", content: "", type: "text"
        }).note);
        holder.isProtected = true;
        const zipBuffer = await createZipBuffer({ "Folder/Note.md": "Body" });
        const taskContext = TaskContext.getInstance("import-protected-root", "importNotes", { textImportedAsText: true });

        try {
            const imported = await getContext().init(() => zip.importZip(taskContext, zipBuffer, holder));
            const note = imported.getChildNotes()[0];

            expect(imported.title).toBe("Folder");
            expect(imported.isProtected).toBe(false);
            expect(note?.title).toBe("Note");
            expect(note?.isProtected).toBe(false);
        } finally {
            holder.isProtected = false;
        }
    });

    it("detects the type of plain entries without import options, and of code when asked to", async () => {
        const zipBuffer = await createZipBuffer({ "data.zzunknown": "x", "other.txt": "y" });
        const bare = TaskContext.getInstance("import-no-options", "importNotes", null);
        const rootNote = becca.getNoteOrThrow("root");
        await getContext().init(() => zip.importZip(bare, zipBuffer, rootNote));
        const data = rootNote.getChildNotes().find((n) => n.title === "data.zzunknown");
        expect(data?.type).toBe("file");
        expect(data?.mime).toBe("application/octet-stream");

        const codeZip = await createZipBuffer({ "Script.mjs": "run();" });
        const { importedNote } = await testImportBuffer(codeZip, "import-code-option", { codeImportedAsCode: true });
        expect(importedNote.type).toBe("code");
        expect(importedNote.mime).toBe("text/javascript");
    });

    it("keeps a preview picture that points at a note rather than an attachment", async () => {
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [ htmlMeta("faviconHost01", "Favicon host", {
                dirFileName: "Favicon host", children: [ htmlMeta("faviconSib001", "Sibling") ]
            }) ]
        };
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Favicon host.html": `<section class="link-embed" data-favicon="Favicon host/Sibling.html"></section>`,
            "Favicon host/Sibling.html": "<p>sibling</p>"
        });

        const { importedNote } = await testImportBuffer(zipBuffer, "import-favicon-note");

        expect(importedNote.getContent().toString()).toContain(`data-favicon="Favicon host/Sibling.html"`);
    });

    it("imports a relation map whose entry lists no attributes, and a note cloned twice into one folder once", async () => {
        const shared = htmlMeta("twiceCloned01", "Shared");
        const metaFile = {
            formatVersion: 2,
            appVersion: "0.0.0",
            files: [
                { noteId: "bareRelMap001", title: "Bare map", type: "relationMap", mime: "application/json", dataFileName: "Bare map.json", attachments: [] },
                htmlMeta("twiceFolder01", "Twice folder", {
                    dirFileName: "Twice folder",
                    children: [
                        { ...shared, dataFileName: "Shared.html" },
                        { ...shared, isClone: true, dataFileName: "Shared.clone.html" },
                        { ...shared, isClone: true, dataFileName: "Shared.clone_1.html" }
                    ]
                })
            ]
        };
        const zipBuffer = await createZipBuffer({
            "!!!meta.json": JSON.stringify(metaFile),
            "Bare map.json": JSON.stringify({ notes: [] }),
            "Twice folder.html": "<p>folder</p>",
            "Twice folder/Shared.html": "<p>shared</p>",
            "Twice folder/Shared.clone.html": "<p>clone</p>",
            "Twice folder/Shared.clone_1.html": "<p>clone</p>"
        });

        const { rootNote } = await testImportBuffer(zipBuffer, "import-twice-cloned");
        const map = rootNote.getChildNotes().find((n) => n.title === "Bare map");
        const folder = rootNote.getChildNotes().find((n) => n.title === "Twice folder");

        expect(map?.getContent().toString()).toBe(JSON.stringify({ notes: [] }));
        expect(folder?.getChildNotes().map((n) => n.title)).toEqual([ "Shared" ]);
    });

    it("finds a vault by the shallowest of several .obsidian folders", async () => {
        const onObsidianVault = vi.fn().mockResolvedValue(becca.getNoteOrThrow("root"));
        const buffer = await createZipBuffer({
            "Vault/Sub/.obsidian/app.json": "{}",
            "Vault/.obsidian/app.json": "{}",
            "Vault/.obsidian/types.json": "{}",
            "Vault/Note.md": "# Note"
        });

        await testImportBuffer(buffer, "obsidian-several", { textImportedAsText: true }, { onObsidianVault });

        expect(onObsidianVault).toHaveBeenCalled();
    });
});

describe("the labels of reminders in an archive", () => {
    const ENTRY_LABELS = [
        { type: "label", name: "startDate", value: "2026-12-16", position: 10 },
        { type: "label", name: "reminder", value: "2026-12-16 09:00", position: 20 },
        { type: "label", name: "reminder:description", value: "Pay the bills", position: 30 },
        { type: "label", name: "notificationGroup", value: "Bills", position: 40 },
        { type: "label", name: "child:reminder:snooze", value: "5m", position: 50 },
        { type: "label", name: "reminder:state", value: "k3Jd82LmQp0x 2026-12-16 dismissed "
            + "2026-12-16T07:00:00.000Z 2026-12-16T07:20:04.512Z", position: 60 },
        { type: "label", name: "reminder:activated", value: "all 2026-12-04T10:00:00.000Z",
            position: 70 },
        { type: "label", name: "reminder:mark", value: "x", position: 80 }
    ];

    function createArchive(attributes: Record<string, unknown>[]) {
        return createZipBuffer({
            "!!!meta.json": JSON.stringify({
                formatVersion: 2, appVersion: "0.0.0", files: [ {
                    noteId: "reminderEntry", title: "Entry", type: "text", mime: "text/html",
                    format: "html", dataFileName: "Entry.html", attachments: [], attributes
                } ]
            }),
            "Entry.html": "<p>entry</p>"
        });
    }

    it.each([
        [ "that can set reminders", {}, [
            "child:reminder:snooze", "notificationGroup", "reminder", "reminder:description",
            "startDate"
        ] ],
        [ "that cannot set reminders", { canSetReminders: false }, [
            "disabled:child:reminder:snooze", "disabled:notificationGroup", "disabled:reminder",
            "disabled:reminder:description", "startDate"
        ] ],
        [ "with Safe import", { safeImport: true }, [
            "disabled:child:reminder:snooze", "disabled:notificationGroup", "disabled:reminder",
            "disabled:reminder:description", "startDate"
        ] ]
    ])("are dropped for the service, and armed only by an importer %s", async (_, rules, names) => {
        const { importedNote } = await testImportBuffer(await createArchive(ENTRY_LABELS),
            `import-reminders-${Object.keys(rules).join("-") || "flag"}`,
            { textImportedAsText: true, ...rules });

        expect(importedNote.getOwnedAttributes().map((attribute) => attribute.name).sort())
            .toEqual(names);
    });

    it("get IDs of their own, whatever attribute ID the metadata names", async () => {
        const victim = getContext().init(() => noteService.createNewNote({
            parentNoteId: "root", title: "Victim", content: "", type: "text"
        }).note);
        const label = getContext().init(() => victim.addLabel("victimLabel", "kept"));

        const { importedNote } = await testImportBuffer(await createArchive([ {
            attributeId: label.attributeId, type: "label", name: "imported", value: "x"
        } ]), "import-reminders-attribute-id");

        const imported = importedNote.getOwnedLabels("imported");
        expect(imported).toHaveLength(1);
        expect(imported[0].attributeId).not.toBe(label.attributeId);
        expect([ label.noteId, label.name, label.value ]).toEqual([
            victim.noteId, "victimLabel", "kept"
        ]);
    });

    it("give an entry imported with Safe import into a calendar that reminds active dates, "
        + "and its text disabled", async () => {
        const calendar = getContext().init(() => {
            const note = noteService.createNewNote({
                parentNoteId: "root", title: "Calendar", content: "", type: "book"
            }).note;
            note.addLabel("reminder", "", true);
            return note;
        });
        const taskContext = TaskContext.getInstance("import-reminders-calendar", "importNotes",
            { textImportedAsText: true, safeImport: true });

        const archive = await createArchive(ENTRY_LABELS.slice(0, 4));

        const entry = await getContext().init(() => zip.importZip(taskContext, archive, calendar));

        expect(entry.getOwnedAttributes().map((attribute) => attribute.name).sort()).toEqual([
            "disabled:notificationGroup", "disabled:reminder", "disabled:reminder:description",
            "startDate"
        ]);
        expect(entry.getLabel("reminder")?.noteId).toBe(calendar.noteId);
    });
});
