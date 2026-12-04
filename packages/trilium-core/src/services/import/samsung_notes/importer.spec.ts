import { HANDWRITING_MIME } from "@triliumnext/commons";
import { ZipArchive } from "archiver";
import fs from "fs";
import { default as path, dirname } from "path";
import { PassThrough } from "stream";
import { fileURLToPath } from "url";
import { beforeAll, describe, expect, it } from "vitest";

import becca from "../../../becca/becca.js";
import type BNote from "../../../becca/entities/bnote.js";
import { getContext } from "../../context.js";
import sql_init from "../../sql_init.js";
import TaskContext from "../../task_context.js";
import { decodeUtf8 } from "../../utils/binary.js";
import { getZipProvider } from "../../zip_provider.js";
import importFile, { type ImportOptions } from "../dispatch.js";
import { convertRichText, convertTextBox } from "./converter.js";
import { ParagraphType, parseNoteFile, parsePageFile, type RichText, SpanType, type TableCell } from "./format.js";
import { convertTextBoxes, noteColor, orderPageIds, titleFromFileName } from "./importer.js";
import { estimateParagraphTops } from "./layout.js";

const samplesDir = path.join(dirname(fileURLToPath(import.meta.url)), "..", "samples");

const OPTIONS: ImportOptions = {
    safeImport: true,
    shrinkImages: false,
    textImportedAsText: true,
    codeImportedAsCode: true,
    spreadsheetImportedAsSpreadsheet: true,
    drawingImportedAsHandwriting: true,
    explodeArchives: true,
    replaceUnderscoresWithSpaces: true
};

async function importBytes(originalname: string, buffer: Uint8Array, options = OPTIONS): Promise<BNote> {
    const taskContext = TaskContext.getInstance(`samsung-notes-${originalname}`, "importNotes", {});
    const imported = await getContext().init(() =>
        importFile(taskContext, { originalname, mimetype: "application/octet-stream", buffer }, becca.getNoteOrThrow("root"), options));
    if (!imported || Array.isArray(imported)) {
        throw new Error("the import created no note");
    }
    return imported;
}

describe("Samsung Notes importer", () => {
    beforeAll(async () => {
        sql_init.initializeDb();
        await sql_init.dbReady;
    });

    it("imports the title, dates and body of an .sdocx file", async () => {
        const note = await importBytes("Formatting test_261203_230809.sdocx", readSample());
        const content = decodeUtf8(note.getContent());

        expect(note.title).toBe("Formatting test");
        expect(note.type).toBe("text");
        expect(note.utcDateCreated).toBe("2026-12-03 21:08:09.669Z");
        expect(note.utcDateModified).toBe("2026-12-03 21:09:15.729Z");
        expect(note.getLabelValue("color")).toBe("#6491af");
        expect(content.startsWith(`<ul class="todo-list"><li><label class="todo-list__label"><input type="checkbox" checked="checked" disabled="disabled" /><span class="todo-list__label__description">To do</span></label></li>`
            + `<li><label class="todo-list__label"><input type="checkbox" disabled="disabled" /><span class="todo-list__label__description">Checked</span></label></li></ul>`)).toBe(true);
        // The page's text box sits at the right of the page, under the last item of the list.
        expect(content).toContain(`<li>2</li><li>3</li></ol></li></ol><aside data-position="wrap-right"><p>Random text box</p></aside><p>`);
        expect(content.endsWith(`blue</span></p>`)).toBe(true);
    });

    it("converts the formatting of the sample note", async () => {
        const content = convertRichText(await readSampleBody());

        expect(content).toContain(`<p><strong>Bold</strong> <i>italic</i> <u>underline</u> <s>strikethrough </s><strong><i><u>biu</u></i></strong></p>`);
        // Samsung Notes numbers the levels 1., A., a., i., then 1. again.
        expect(content).toContain(`<ol><li>1<ol style="list-style-type:upper-latin;"><li>1</li>`);
        expect(content).toContain(`<li>3<ol style="list-style-type:upper-latin;"><li>1<ol style="list-style-type:lower-latin;"><li>1</li><li>2</li>`
            + `<li>3<ol style="list-style-type:lower-roman;"><li>1</li><li>2</li><li>3<ol style="list-style-type:decimal;"><li>1</li>`);
        expect(content).toContain(`<p>Indent</p><p style="margin-left:40px;">Indent</p><p style="margin-left:80px;">Indent</p>`);
        expect(content).toContain(`<h3>Heading 2</h3><h4>Heading 3</h4>`);
        expect(content).toContain(`<p style="text-align:center;">Center</p><p style="text-align:right;">Right</p>`);
        expect(content).toContain(`<p><span class="text-tiny">Font 4</span></p><p><span class="text-huge">Font 64</span></p>`);
        expect(content).toContain(`<p>Font 15</p><p>Font 16</p>`);
        expect(content).toContain(`<p><span style="color:#ff3636;--tn-color:#ff3636;">Red</span></p>`);
        expect(content).toContain(`<span style="background-color:#fff400;--tn-background:#fff400;">yellow </span>`);
        expect(content).not.toContain("#252525");
    });

    it("imports a table, an image, a drawing and a recording placed in the text", async () => {
        const bytes = new Uint8Array(fs.readFileSync(path.join(samplesDir, "Samsung Notes table.sdocx")));
        const note = await importBytes("Cha-Ching_261203_232154.sdocx", bytes);
        const content = decodeUtf8(note.getContent());

        expect(note.title).toBe("Cha-Ching");
        expect(content).toContain(`<figure class="table"><table><tbody>`
            + `<tr><td><p>Table</p></td><td><p>Goes</p></td></tr><tr><td><p>Herd</p></td><td></td></tr>`
            + `</tbody></table></figure>`);
        // The media table names the files; the drawing's own document and the sticky note are not in the fixture.
        const attachments = note.getAttachments();
        const image = attachments.find((attachment) => attachment.title === "files_261203_232022_519.jpg");
        const drawing = attachments.find((attachment) => attachment.title === "261203_232101_435.jpg");
        const recording = attachments.find((attachment) => attachment.role === "file");
        expect(attachments.length).toBe(3);
        expect(content).toContain(`<figure class="image"><img src="api/attachments/${image?.attachmentId}/image/files_261203_232022_519.jpg" /></figure>`);
        // The drawing is the picture Samsung Notes renders of it, just before the table on its line.
        expect(drawing?.role).toBe("image");
        expect(content).toContain(`<figure class="image"><img src="api/attachments/${drawing?.attachmentId}/image/261203_232101_435.jpg" /></figure><figure class="table">`);
        // The recording is titled after its name in Samsung Notes and plays where it was.
        expect([ recording?.title, recording?.mime ]).toEqual([ "Cha-Ching.ogg", "audio/ogg" ]);
        expect(content).toContain(`<figure class="include-note" data-attachment-id="${recording?.attachmentId}" data-box-size="compact"></figure>`);
    });

    it("imports a sticky memo as an aside of its color, by its icon on the page", async () => {
        const bytes = new Uint8Array(fs.readFileSync(path.join(samplesDir, "Samsung Notes table.sdocx")));
        const note = await importBytes("Cha-Ching_261203_232154.sdocx", bytes);
        const content = decodeUtf8(note.getContent());

        // The memo is a note of its own in `media/`; its icon sits left of the page's middle.
        expect(content).toContain(`<aside data-position="wrap-left" style="background-color:#ffe6ae;--tn-background:#ffe6ae"><p>Sticky note</p></aside>`);
        expect(note.getAttachments().some((attachment) => attachment.title.includes("stickymemo"))).toBe(false);
    });

    it("imports code blocks with their language", async () => {
        const bytes = new Uint8Array(fs.readFileSync(path.join(samplesDir, "Samsung Notes code block.sdocx")));
        const note = await importBytes("Markdown import with code block_261204_175742.sdocx", bytes);
        const content = decodeUtf8(note.getContent());

        expect(note.title).toBe("Markdown import with code block");
        expect(content).toContain(`<pre><code class="language-text-plain">docker system df</code></pre>`);
        expect(content).toContain(`<pre><code class="language-text-plain">docker system prune -af</code></pre>`);
        expect(content).toContain(`sudo docker rmi $(sudo docker images -f "dangling=true" -q)</code></pre>`);
    });

    it("reports a zip without a note and leaves an archive as a file when archives are not read", async () => {
        const zip = await createZip({ "readme.txt": "not a note" });
        await expect(importBytes("Other.sdocx", zip)).rejects.toThrow(/not a Samsung Notes note/);

        const note = await importBytes("Attached.sdocx", zip, { ...OPTIONS, explodeArchives: false });
        expect(note.type).toBe("file");
    });

    it("imports a note whose page list is missing or whose page cannot be read", async () => {
        const entries = await readZipEntries(path.join(samplesDir, "Samsung Notes handwriting.sdocx"));
        const pageName = [ ...entries.keys() ].find((name) => name.endsWith(".page")) ?? "";
        const pageBytes = entries.get(pageName) ?? new Uint8Array();

        // Without pageIdInfo.dat, the pages are still read and the drawing still makes a handwriting note.
        const withoutList = await importBytes("No list.sdocx", await createZip({ ...Object.fromEntries(entries), "pageIdInfo.dat": undefined }));
        expect([ withoutList.type, withoutList.mime ]).toEqual([ "code", HANDWRITING_MIME ]);

        // A page cut short keeps the note: its body is imported, as a text note since no drawing is read.
        const damaged = await importBytes("Damaged.sdocx", await createZip({ ...Object.fromEntries(entries), [pageName]: pageBytes.subarray(0, 600) }));
        expect([ damaged.title, damaged.type ]).toEqual([ "Handwriting test", "text" ]);
        expect(decodeUtf8(damaged.getContent())).toContain("Text goes here");
    });

    it("orders pages without a page list by the time their ID was made", () => {
        // The pages of the corpus's 01-basic-formatting note, whose IDs (version 1 UUIDs) sort by name
        // in another order than the one pageIdInfo.dat stores.
        const stored = [
            "ff1b0eb2-a0ae-11f1-9213-cf4a235fffdd", "ff1b1d9e-a0ae-11f1-833b-63687256938b",
            "00061f1a-a0af-11f1-92af-b398395bb214", "000783fa-a0af-11f1-971b-d3b736a012fb"
        ];
        expect(orderPageIds([ ...stored ].sort())).toEqual(stored);
        expect(orderPageIds([ "b", "a" ])).toEqual([ "a", "b" ]);
        // IDs of another shape after the UUIDs, and UUIDs of the same time by name.
        const sameTime = "ff1b0eb2-a0ae-11f1-0000-000000000000";
        expect(orderPageIds([ "b", stored[1], "a", stored[0], sameTime ])).toEqual([ sameTime, stored[0], stored[1], "a", "b" ]);
        expect(orderPageIds([ "a", "b", "a" ])).toEqual([ "a", "a", "b" ]);
    });

    it("imports a note without the media files it names, or with a sticky memo that holds no note", async () => {
        const entries = await readZipEntries(path.join(samplesDir, "Samsung Notes table.sdocx"));
        const files = Object.fromEntries(entries);
        const media = [ ...entries.keys() ].filter((name) => name.startsWith("media/") && name !== "media/mediaInfo.dat");

        const withoutMedia = await importBytes("Cha-Ching.sdocx", await createZip({ ...files, ...Object.fromEntries(media.map((name) => [ name, undefined ])) }));
        const content = decodeUtf8(withoutMedia.getContent());
        expect(withoutMedia.getAttachments()).toEqual([]);
        expect(content).toContain(`<figure class="table">`);
        expect(content).not.toMatch(/<img|include-note|Sticky note/);

        // Without the media table, no media file is known.
        const withoutTable = await importBytes("Cha-Ching.sdocx", await createZip({ ...files, "media/mediaInfo.dat": undefined }));
        expect(withoutTable.getAttachments()).toEqual([]);

        const memo = media.find((name) => name.includes("stickymemo")) ?? "";
        const emptyMemo = await importBytes("Cha-Ching.sdocx", await createZip({ ...files, [memo]: await createZip({ "readme.txt": "no note" }) }));
        expect(decodeUtf8(emptyMemo.getContent())).not.toContain("Sticky note");

        // A note written on PDF files keeps its sheets, blank, without the files.
        const pdf = Object.fromEntries(await readZipEntries(path.join(samplesDir, "Samsung Notes PDF.sdocx")));
        const withoutPdfs = await importBytes("Trilium Demo.sdocx", await createZip(Object.fromEntries(Object.entries(pdf)
            .map(([ name, bytes ]) => [ name, name.endsWith(".pdf") ? undefined : bytes ]))));
        const document = JSON.parse(decodeUtf8(withoutPdfs.getContent())) as { sheets: number[][]; pdfs?: string[] };
        expect([ withoutPdfs.getAttachments(), document.pdfs, document.sheets.map((sheet) => sheet.length) ]).toEqual([ [], undefined, [ 2, 2, 2, 2 ] ]);
    });

    it("keeps the recordings of a handwriting note as attachments, titled after their file without a name", async () => {
        const table = await readZipEntries(path.join(samplesDir, "Samsung Notes table.sdocx"));
        const handwriting = await readZipEntries(path.join(samplesDir, "Samsung Notes handwriting.sdocx"));
        // The table note's text and media on the handwriting note's page.
        const files = {
            ...Object.fromEntries([ ...table ].filter(([ name ]) => name.startsWith("media/") || name === "note.note")),
            ...Object.fromEntries([ ...handwriting ].filter(([ name ]) => name.endsWith(".page") || name === "pageIdInfo.dat"))
        };
        // The recording is the second "Cha-Ching" of the note, after the title.
        const noteEntry = files["note.note"] ?? new Uint8Array();
        const unnamed = replaceUtf16(noteEntry, "Cha-Ching", "         ", 1);

        const note = await importBytes("Cha-Ching.sdocx", await createZip({ ...files, "note.note": unnamed }));
        expect(note.mime).toBe(HANDWRITING_MIME);
        const recording = note.getAttachments().find((attachment) => attachment.role === "file");
        expect([ recording?.title, recording?.mime ]).toEqual([ "_261203_232046_603.ogg", "audio/ogg" ]);
        expect(decodeUtf8(note.getContent())).not.toContain("include-note");

        // A media file without an extension takes no MIME type from it.
        const oggName = "media/1@_261203_232046_603.ogg";
        const renamed = await importBytes("Cha-Ching.sdocx", await createZip({
            ...files, [oggName]: undefined, [oggName.replace(".ogg", "_ogg")]: files[oggName],
            "media/mediaInfo.dat": replaceUtf16(files["media/mediaInfo.dat"] ?? new Uint8Array(), ".ogg", "_ogg")
        }));
        const file = renamed.getAttachments().find((attachment) => attachment.role === "file");
        expect([ file?.title, file?.mime ]).toEqual([ "Cha-Ching", "application/octet-stream" ]);
    });

    it("dates a note after the one timestamp it has, titles an untitled one after its file, and leaves invalid times alone", async () => {
        const entries = Object.fromEntries(await readZipEntries(path.join(samplesDir, "Samsung Notes formatting.sdocx")));
        const noteEntry = entries["note.note"] ?? new Uint8Array();
        const { createdUsec, modifiedUsec } = parseNoteFile(noteEntry);
        const withTimes = (created: bigint, modified: bigint) => {
            const patched = new Uint8Array(noteEntry);
            const view = new DataView(patched.buffer);
            const offset = timestampOffset(patched);
            view.setBigInt64(offset, created, true);
            view.setBigInt64(offset + 8, modified, true);
            return replaceUtf16(patched, "Formatting test", "               ");
        };
        const utc = (usec: bigint) => new Date(Number(usec / 1000n)).toISOString().replace("T", " ");

        const onlyModified = await importBytes("Shopping_261203_230809.sdocx", await createZip({ ...entries, "note.note": withTimes(0n, modifiedUsec) }));
        expect([ onlyModified.title, onlyModified.utcDateCreated, onlyModified.utcDateModified ])
            .toEqual([ "Shopping", utc(modifiedUsec), utc(modifiedUsec) ]);
        const onlyCreated = await importBytes("Shopping.sdocx", await createZip({ ...entries, "note.note": withTimes(createdUsec, 0n) }));
        expect([ onlyCreated.utcDateCreated, onlyCreated.utcDateModified ]).toEqual([ utc(createdUsec), utc(createdUsec) ]);
        // A time past the last date JavaScript knows is no date: the note keeps the time of the import.
        const invalid = await importBytes("Shopping.sdocx", await createZip({ ...entries, "note.note": withTimes(0n, 0x7fffffffffffffffn) }));
        expect(invalid.utcDateCreated > utc(createdUsec)).toBe(true);
    });

    it("keeps the place of the pages after a page that is missing or a page list that cannot be read", async () => {
        const entries = await readZipEntries(path.join(samplesDir, "Samsung Notes handwriting.sdocx"));
        const files = Object.fromEntries(entries);
        const pageName = [ ...entries.keys() ].find((name) => name.endsWith(".page")) ?? "";
        const pageId = pageName.slice(0, -".page".length);
        const { height } = parsePageFile(files[pageName] ?? new Uint8Array());
        const firstStrokeY = (note: BNote) => (JSON.parse(decodeUtf8(note.getContent())) as { objects: { o?: string; p?: number[] }[] })
            .objects.find((object) => !object.o)?.p?.[1] ?? Number.NaN;

        const original = await importBytes("Handwriting.sdocx", await createZip(files));
        // A page listed before the note's page, whose entry is missing, is a blank page as tall as it.
        const missing = await importBytes("Handwriting.sdocx", await createZip({ ...files, "pageIdInfo.dat": pageList([ "missing", pageId ]) }));
        expect(firstStrokeY(missing) - firstStrokeY(original)).toBeCloseTo(height / (1968 / 360) * 10, -1);

        const unreadable = await importBytes("Handwriting.sdocx", await createZip({ ...files, "pageIdInfo.dat": new Uint8Array(3) }));
        expect([ unreadable.mime, firstStrokeY(unreadable) ]).toEqual([ HANDWRITING_MIME, firstStrokeY(original) ]);
    });

    it("creates no note for a file whose media table cannot be read", async () => {
        const entries = Object.fromEntries(await readZipEntries(path.join(samplesDir, "Samsung Notes table.sdocx")));
        const root = becca.getNoteOrThrow("root");
        const before = root.getChildNotes().length;

        await expect(importBytes("Truncated media.sdocx", await createZip({
            ...entries, "media/mediaInfo.dat": (entries["media/mediaInfo.dat"] ?? new Uint8Array()).subarray(0, 10)
        }))).rejects.toThrow(/past the end/);
        expect(root.getChildNotes().length).toBe(before);
    });

    it("imports a text note whose page width is not stored, with or without pages", async () => {
        const entries = Object.fromEntries(await readZipEntries(path.join(samplesDir, "Samsung Notes formatting.sdocx")));
        const noteEntry = new Uint8Array(entries["note.note"] ?? new Uint8Array());
        new DataView(noteEntry.buffer).setUint32(pageWidthOffset(noteEntry), 0, true);
        expect(parseNoteFile(noteEntry).pageWidth).toBeUndefined();

        const withPage = await importBytes("Formatting test.sdocx", await createZip({ ...entries, "note.note": noteEntry }));
        expect(decodeUtf8(withPage.getContent())).toContain(`<li>2</li><li>3</li></ol></li></ol><aside data-position="wrap-right"><p>Random text box</p></aside><p>`);
        const pageless = Object.fromEntries(Object.entries(entries).map(([ name, bytes ]) =>
            [ name, name.endsWith(".page") || name === "pageIdInfo.dat" ? undefined : bytes ]));
        const withoutPages = await importBytes("Formatting test.sdocx", await createZip({ ...pageless, "note.note": noteEntry }));
        expect(decodeUtf8(withoutPages.getContent())).not.toContain("<aside");
    });

    it("colors a note after its first page with a background, but not after the default page", () => {
        expect(noteColor([ {}, { backgroundColor: 0xff6491af }, { backgroundColor: 0xff000000 } ])).toBe("#6491af");
        expect(noteColor([ { backgroundColor: 0xffffffff } ])).toBeUndefined();
        // The page color of a new note, `base_background_color_white` in the app.
        expect(noteColor([ { backgroundColor: 0xfffcfcfc } ])).toBeUndefined();
        expect(noteColor([ { backgroundColor: 0x006491af } ])).toBeUndefined();
        expect(noteColor([ {} ])).toBeUndefined();
    });

    it("titles an untitled note after its file name without the export time", () => {
        expect(titleFromFileName("Shopping list_261203_230809.sdocx")).toBe("Shopping list");
        expect(titleFromFileName("C:\\Exports\\Plain.SDOCX")).toBe("Plain");
        expect(titleFromFileName("_261203_230809.sdocx")).toBe("_261203_230809");
    });
});

describe("Samsung Notes body conversion", () => {
    it("lets a later span override an earlier one and links text by its target or itself", () => {
        const text = "Mail me or visit Trilium";
        expect(convertRichText(richText(text, [
            span(SpanType.bold, 0, 24, u32(1)),
            span(SpanType.bold, 5, 7, u32(0)),
            span(SpanType.hyperlink, 0, 4, u32(1, 0, 0)),
            span(SpanType.hyperlink, 17, 24, link(3, "https://triliumnotes.org")),
            span(SpanType.foregroundColor, 11, 16, u32(0x00ff0000))
        ]))).toBe(`<p><a href="mailto:Mail"><strong>Mail</strong></a><strong> </strong>me<strong> or visit </strong>`
            + `<a href="https://triliumnotes.org"><strong>Trilium</strong></a></p>`);
    });

    it("ignores the spans and paragraph records it cannot read, and maps small sizes and links it does not know", () => {
        const text = "tiny small zero date none skip \ufffc";
        expect(convertRichText(richText(text, [
            span(SpanType.fontSize, 0, 4, f32(10)),
            span(SpanType.fontSize, 5, 10, f32(13)),
            span(SpanType.fontSize, 11, 15, f32(0)),
            span(SpanType.hyperlink, 16, 20, u32(4, 0, 0)),
            span(SpanType.hyperlink, 21, 25, new Uint8Array()),
            span(999, 26, 30, u32(1))
        ], [ paragraph(ParagraphType.alignment, 0, 1, new Uint8Array(2)) ]))).toBe(
            `<p><span class="text-tiny">tiny</span> <span class="text-small">small</span> zero date none skip </p>`);
    });

    it("starts a new list when the marker changes at the same level and escapes the text", () => {
        expect(convertRichText(richText("a\nb\n<c>\nd\n\n", [], [
            paragraph(ParagraphType.bullet, 0, 1, u32(8)),
            paragraph(ParagraphType.bullet, 1, 2, u32(6, 1, 0, 3)),
            paragraph(ParagraphType.bullet, 2, 3, u32(2, 0)),
            paragraph(ParagraphType.indentLevel, 2, 3, u32(1)),
            paragraph(ParagraphType.alignment, 3, 4, u32(3))
        ]))).toBe(`<ul><li>a</li></ul><ol start="3" style="list-style-type:lower-latin;"><li>b`
            + `<ul class="todo-list"><li><label class="todo-list__label"><input type="checkbox" disabled="disabled">`
            + `<span class="todo-list__label__description">&lt;c&gt;</span></label></li></ul></li></ol>`
            + `<p style="text-align:justify;">d</p>`);
    });
});

describe("Samsung Notes tables", () => {
    it("renders the other objects through objectHtml, in table cells and list items too", () => {
        const image = (mediaId: number) => ({ mediaId });
        const cellText = richText("\ufffc", []);
        cellText.objects = [ { textIndex: 0, type: 3, image: image(2) } ];
        const body = richText("\ufffc\nItem\ufffc\n\ufffc", [], [ paragraph(ParagraphType.bullet, 1, 2, u32(8)) ]);
        body.objects = [
            { textIndex: 0, type: 3, image: image(1) },
            { textIndex: 6, type: 3, image: image(3) },
            { textIndex: 8, type: 22, table: { headingRow: false, headingColumn: false, rows: [ [
                { columnIndex: 0, rowSpan: 1, columnSpan: 1, text: cellText }
            ] ] } }
        ];
        const seen: number[] = [];

        expect(convertRichText(body, { objectHtml: (object) => {
            seen.push(object.image?.mediaId ?? -1);
            return `<img data-id="${object.image?.mediaId}">`;
        } })).toBe(`<img data-id="1"><ul><li>Item<img data-id="3"></li></ul>`
            + `<figure class="table"><table><tbody><tr><td><img data-id="2"></td></tr></tbody></table></figure>`);
        expect(seen).toEqual([ 1, 3, 2 ]);
    });

    it("renders a code block with the language Trilium knows, escaped, and auto-detects another", () => {
        const body = richText("See:￼\n￼", [], []);
        body.objects = [
            { textIndex: 4, type: 23, code: { language: "JavaScript", text: "if (a < b) {\n    run();\n}" } },
            { textIndex: 6, type: 23, code: { language: "Klingon", text: "" } }
        ];

        expect(convertRichText(body)).toBe(`<p>See:</p>`
            + `<pre><code class="language-text-javascript">if (a &lt; b) {\n    run();\n}</code></pre>`
            + `<pre><code class="language-text-x-trilium-auto"></code></pre>`);
    });

    it("splits the paragraph around a table and renders its headings, spans and backgrounds", () => {
        const cell = (columnIndex: number, text: string, extra: Partial<TableCell> = {}): TableCell => ({
            columnIndex, rowSpan: 1, columnSpan: 1, text: richText(text, []), ...extra
        });
        const body = richText("Before\ufffcafter\n\ufffc", [], []);
        body.objects = [
            { textIndex: 6, type: 22, table: { headingRow: true, headingColumn: true, rows: [
                [ cell(0, "Item"), cell(1, "Price") ],
                [ cell(0, "Tea", { rowSpan: 2 }), cell(1, "3", { backgroundColor: 0xffff3636 }) ],
                [ cell(1, "4") ]
            ] } },
            { textIndex: 13, type: 10 }
        ];

        expect(convertRichText(body)).toBe(`<p>Before</p><figure class="table"><table>`
            + `<thead><tr><th><p>Item</p></th><th><p>Price</p></th></tr></thead><tbody>`
            + `<tr><th rowspan="2"><p>Tea</p></th><td style="background-color:#ff3636;--tn-background:#ff3636;"><p>3</p></td></tr>`
            + `<tr><td><p>4</p></td></tr></tbody></table></figure><p>after</p>`);

        const plain = richText("\ufffc", [], []);
        plain.objects = [ { textIndex: 0, type: 22, table: { headingRow: false, headingColumn: false, rows: [ [ cell(0, "x", { columnSpan: 2 }), cell(2, "y") ] ] } } ];
        expect(convertRichText(plain)).toBe(`<figure class="table"><table><tbody><tr><td colspan="2"><p>x</p></td><td><p>y</p></td></tr></tbody></table></figure>`);
    });
});

/** `data` with the `occurrence`-th UTF-16 `text` replaced by `replacement`, of the same length. */
function replaceUtf16(data: Uint8Array, text: string, replacement: string, occurrence = 0): Uint8Array {
    const encode = (value: string) => new Uint8Array(Array.from(value).flatMap((char) => [ char.charCodeAt(0) & 0xff, char.charCodeAt(0) >> 8 ]));
    const needle = Buffer.from(encode(text));
    let index = -1;
    for (let found = 0; found <= occurrence; found++) {
        index = Buffer.from(data).indexOf(needle, index + 1);
    }
    if (index < 0) {
        throw new Error(`"${text}" is not in the data`);
    }
    const patched = new Uint8Array(data);
    patched.set(encode(replacement), index);
    return patched;
}

/** Where the creation time of a `note.note` is, after its fixed header, masks, version, ID and revision. */
function timestampOffset(data: Uint8Array): number {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let offset = 4;
    offset += 1 + data[offset];
    offset += 1 + data[offset];
    offset += 4;
    const units = view.getUint16(offset, true);
    return offset + 2 + (units === 0xffff ? 0 : units * 2) + 4;
}

/** Where the page width of a `note.note` is, after the times, the page geometry, the title and the body. */
function pageWidthOffset(data: Uint8Array): number {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let offset = timestampOffset(data) + 16 + 20;
    offset += 4 + view.getUint32(offset, true);
    return offset + 4 + view.getUint32(offset, true);
}

/** A `pageIdInfo.dat` listing `ids`, with empty hashes. */
function pageList(ids: string[]): Uint8Array {
    const bytes: number[] = new Array(32).fill(0);
    bytes.push(ids.length & 0xff, ids.length >> 8);
    for (const id of ids) {
        bytes.push(id.length & 0xff, id.length >> 8);
        for (const char of id) bytes.push(char.charCodeAt(0), 0);
        bytes.push(...new Array(32).fill(0));
    }
    return new Uint8Array(bytes);
}

async function readZipEntries(file: string): Promise<Map<string, Uint8Array>> {
    const entries = new Map<string, Uint8Array>();
    await getZipProvider().readZipFile(new Uint8Array(fs.readFileSync(file)), async (entry, readContent) => {
        entries.set(entry.fileName, await readContent());
    });
    return entries;
}

function readSample(): Uint8Array {
    return new Uint8Array(fs.readFileSync(path.join(samplesDir, "Samsung Notes formatting.sdocx")));
}

async function readSampleBody(): Promise<RichText> {
    let noteEntry: Uint8Array | undefined;
    await getZipProvider().readZipFile(readSample(), async (entry, readContent) => {
        if (entry.fileName === "note.note") {
            noteEntry = await readContent();
        }
    });
    if (!noteEntry) {
        throw new Error("the sample has no note.note");
    }
    return parseNoteFile(noteEntry).body;
}

describe("Samsung Notes text boxes", () => {
    it("places an aside before the first block below it, after a list beside it, or at the end", () => {
        const body = richText("Intro\na\nb\nOutro", [], [ paragraph(ParagraphType.bullet, 1, 3, u32(8)) ]);
        const aside = (top: number, text: string) => ({ top, html: `<aside>${text}</aside>` });

        expect(convertRichText(body, {
            paragraphTops: [ 0, 100, 200, 300 ],
            asides: [ aside(1000, "end"), aside(50, "first"), aside(150, "list") ]
        })).toBe(`<p>Intro</p><aside>first</aside><ul><li>a</li><li>b</li></ul><aside>list</aside><p>Outro</p><aside>end</aside>`);
    });

    it("estimates paragraph tops from the sizes, line spacing, paragraph spacing and wrapping", () => {
        const body = richText(`A\nB\n${"x".repeat(100)}\nC`, [ span(SpanType.fontSize, 0, 2, f32(20)) ], [
            paragraph(ParagraphType.lineSpacing, 1, 2, new Uint8Array([ ...u32(1), ...f32(2) ])),
            paragraph(ParagraphType.spacingBefore, 1, 2, f32(5)),
            paragraph(ParagraphType.spacingAfter, 1, 2, f32(5))
        ]);

        // At a page width of 720 the text doubles. A: 20 × 1.35. B, at the default 17: 5 + 17 × 2 + 5.
        // The long line (1700 units) wraps over the 656 units between the default margins of 16 into
        // three lines.
        expect(estimateParagraphTops(body, 720)).toEqual([ 0, 54, 142, 142 + 3 * 17 * 1.35 * 2 ]);
    });

    it("adds a line spacing in pixels to the size, and ignores spacings it cannot read", () => {
        const body = richText("A\nB\nC\nD\nE", [], [
            paragraph(ParagraphType.lineSpacing, 0, 1, new Uint8Array([ ...u32(0), ...f32(4) ])),
            paragraph(ParagraphType.lineSpacing, 1, 2, u32(1)),
            paragraph(ParagraphType.lineSpacing, 2, 3, new Uint8Array()),
            paragraph(ParagraphType.spacingBefore, 2, 3, new Uint8Array()),
            paragraph(ParagraphType.spacingAfter, 2, 3, new Uint8Array(2)),
            paragraph(ParagraphType.lineSpacing, 3, 4, new Uint8Array([ ...u32(0), ...f32(0) ]))
        ]);

        // At a page width of 360 a text unit is a page unit. A: 17 + 4; the others 17 × 1.35.
        expect(estimateParagraphTops(body, 360).map((top) => Math.round(top * 100) / 100)).toEqual([ 0, 21, 43.95, 66.9, 89.85 ]);
    });

    it("orders the text boxes of a page from top to bottom, then from left to right, below the pages before", () => {
        const page = (boxes: [number, number, string][]) => ({
            width: 2000, height: 1000, pdfPages: [], memos: [], strokes: [], skipped: {},
            textBoxes: boxes.map(([ left, top, text ]) => ({ text: richText(text, []), left, top, right: left + 100, bottom: top + 100 }))
        });
        const aside = (text: string) => `<aside data-position="wrap-left"><p>${text}</p></aside>`;

        expect(convertTextBoxes([ page([ [ 900, 500, "C" ], [ 100, 0, "B" ], [ 0, 0, "A" ], [ 0, 800, "\n" ] ]), page([ [ 0, 0, "D" ] ]) ]))
            .toEqual([ { top: 50, html: aside("A") }, { top: 50, html: aside("B") }, { top: 550, html: aside("C") }, { top: 1050, html: aside("D") } ]);
    });

    it("wraps the body between its own margins", () => {
        // 38 characters at the default 17 are 323 text units wide: within 360 - 2 × 16, not within 360 - 2 × 40.
        const body = { ...richText(`${"x".repeat(38)}\nB`, []), margins: { left: 40, top: 10, right: 40, bottom: 10 } };

        expect(estimateParagraphTops(body, 1968)[1] / (1968 / 360)).toBeCloseTo(2 * 17 * 1.35);
        expect(estimateParagraphTops({ ...body, margins: undefined }, 1968)[1] / (1968 / 360)).toBeCloseTo(17 * 1.35);
    });

    it("floats a text box to its side of the page, centers a wide one and skips an empty one", () => {
        const box = (left: number, right: number, text = "Box") => ({ text: richText(text, []), left, top: 0, right, bottom: 100 });

        expect(convertTextBox(box(100, 800), 2000)).toBe(`<aside data-position="wrap-left"><p>Box</p></aside>`);
        expect(convertTextBox(box(1100, 1900), 2000)).toBe(`<aside data-position="wrap-right"><p>Box</p></aside>`);
        expect(convertTextBox(box(100, 1900), 2000)).toBe(`<aside><p>Box</p></aside>`);
        expect(convertTextBox(box(100, 800, "\n"), 2000)).toBe("");
        expect(convertTextBox({ ...box(100, 800), backgroundColor: 0xffffe6ae }, 2000))
            .toBe(`<aside data-position="wrap-left" style="background-color:#ffe6ae;--tn-background:#ffe6ae;"><p>Box</p></aside>`);
    });
});

function richText(text: string, spans: RichText["spans"], paragraphs: RichText["paragraphs"] = []): RichText {
    return { text, spans, paragraphs };
}

function span(type: number, start: number, end: number, payload: Uint8Array): RichText["spans"][number] {
    return { type, start, end, payload };
}

function paragraph(type: number, start: number, end: number, payload: Uint8Array): RichText["paragraphs"][number] {
    return { type, start, end, payload };
}

function f32(value: number): Uint8Array {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setFloat32(0, value, true);
    return bytes;
}

function u32(...values: number[]): Uint8Array {
    const bytes = new Uint8Array(values.length * 4);
    const view = new DataView(bytes.buffer);
    for (const [index, value] of values.entries()) {
        view.setUint32(index * 4, value, true);
    }
    return bytes;
}

function link(kind: number, target: string): Uint8Array {
    const units = new Uint8Array(target.length * 2);
    const view = new DataView(units.buffer);
    for (let index = 0; index < target.length; index++) {
        view.setUint16(index * 2, target.charCodeAt(index), true);
    }
    return new Uint8Array([ ...u32(kind, 0, target.length), ...units ]);
}

async function createZip(files: Record<string, string | Uint8Array | undefined>): Promise<Uint8Array> {
    const archive = new ZipArchive();
    const chunks: Buffer[] = [];
    const passthrough = new PassThrough();
    passthrough.on("data", (chunk: Buffer) => chunks.push(chunk));
    archive.pipe(passthrough);
    for (const [name, content] of Object.entries(files)) {
        if (content !== undefined) {
            archive.append(typeof content === "string" ? content : Buffer.from(content), { name });
        }
    }
    await archive.finalize();
    return new Uint8Array(Buffer.concat(chunks));
}
