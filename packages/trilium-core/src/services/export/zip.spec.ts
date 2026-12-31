import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { PassThrough } from "stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { isLocalPreviewImageSrc } from "@triliumnext/commons";

import becca from "../../becca/becca.js";
import becca_loader from "../../becca/becca_loader.js";
import type BBranch from "../../becca/entities/bbranch.js";
import type BNote from "../../becca/entities/bnote.js";
import type { ExportFormat, NoteMetaFile } from "../../meta.js";
import { getContext } from "../context.js";
import noteService from "../notes.js";
import protectedSessionService from "../protected_session.js";
import { parseReminderState, writeState } from "../reminders/state.js";
import sql_init from "../sql_init.js";
import { decodeUtf8, encodeUtf8 } from "../utils/binary.js";
import { registerVirtualNoteProvider, unregisterVirtualNoteProvider } from "../virtual_notes.js";
import type { ZipArchive, ZipArchiveEntryOptions, ZipProvider } from "../zip_provider.js";
import { getZipProvider, initZipProvider } from "../zip_provider.js";
import zip, { shouldStoreUncompressed } from "./zip.js";
import type { AdvancedExportOptions } from "./zip/abstract_provider.js";
import ShareThemeExportProvider from "./zip/share_theme.js";
import {
    getZipExportProviderFactory,
    initZipExportProviderFactory,
    type ZipExportProviderFactory
} from "./zip_export_provider_factory.js";

// Standalone runs core in a Web Worker, whose scope has `self`; the Node server suite has none.
const isBrowserRuntime = typeof self !== "undefined";

let counter = 0;

/**
 * Creates a fresh note under the given parent in the shared in-memory fixture
 * DB. Each call uses a unique title so the `it()`s in this file (which share
 * one DB copy per fork) don't collide.
 */
function createNote(
    parentNoteId: string,
    overrides: Partial<{ title: string; content: string; type: BNote["type"]; mime: string; isProtected: boolean }> = {}
): { note: BNote; branch: BBranch } {
    counter++;
    return getContext().init(() =>
        noteService.createNewNote({
            parentNoteId,
            title: overrides.title ?? `zip-spec-${counter}`,
            content: overrides.content ?? "<p>hello</p>",
            type: overrides.type ?? "text",
            mime: overrides.mime,
            isProtected: overrides.isProtected
        })
    );
}

/** A minimal Express-`res`-like writable that collects everything piped into it. */
class FakeResponse extends PassThrough {
    headers: Record<string, string> = {};
    statusCode = 200;
    sentBody: string | undefined;
    removedHeaders: string[] = [];

    setHeader(name: string, value: string) {
        this.headers[name] = value;
        return this;
    }

    removeHeader(name: string) {
        this.removedHeaders.push(name);
        delete this.headers[name];
        return this;
    }

    status(code: number) {
        this.statusCode = code;
        return this;
    }

    send(body: string) {
        this.sentBody = body;
        return this;
    }
}

/** Drains a FakeResponse and returns the full piped buffer once the archive finalizes. */
function collect(res: FakeResponse): Promise<Buffer> {
    const chunks: Buffer[] = [];
    res.on("data", (chunk: Buffer) => chunks.push(chunk));
    return new Promise((resolve, reject) => {
        res.on("end", () => resolve(Buffer.concat(chunks)));
        res.on("error", reject);
    });
}

/** Unzips the produced archive into a `{ fileName -> contents }` map. */
async function readArchive(buffer: Buffer): Promise<Record<string, Buffer>> {
    const entries: Record<string, Buffer> = {};
    await getZipProvider().readZipFile(buffer, async (entry, readContent) => {
        entries[entry.fileName] = Buffer.from(await readContent());
    });
    return entries;
}

async function exportSubtree(branch: BBranch, format: ExportFormat = "html", zipExportOptions?: AdvancedExportOptions) {
    const taskContext = (await import("../task_context.js")).default;
    const ctx = new taskContext("no-progress-reporting", "export", null);
    const res = new FakeResponse();
    const done = collect(res);
    await zip.exportToZip(ctx, branch, format, res, true, zipExportOptions);
    const buffer = await done;
    return { buffer, res, entries: await readArchive(buffer) };
}

function parseMeta(entries: Record<string, Buffer>): NoteMetaFile {
    return JSON.parse(entries["!!!meta.json"].toString("utf-8"));
}

// Gated to Node: these real-DB export tests rely on Node stream semantics.
// The in-memory exportToZip tests pipe into a PassThrough and await its `end`
// event, but the BrowserZipProvider.finalize() writes synchronously via
// res.send() and never ends the stream, so completion never fires (timeout).
// The exportToZipFile tests need a writable file stream, which the browser
// provider does not support (createFileStream throws). The browser zip provider
// has different streaming semantics and is validated separately.
describe.skipIf(isBrowserRuntime)("zip export (real DB)", () => {
    // The server's share factory reads the theme from the client build, which a test run lacks.
    let platformFactory: ZipExportProviderFactory;
    beforeAll(async () => {
        sql_init.initializeDb();
        await sql_init.dbReady;
        platformFactory = getZipExportProviderFactory();
        const noAssets = { files: new Map(), readBuiltinFont: () => undefined };
        initZipExportProviderFactory(async (format, data) => (format === "share"
            ? new ShareThemeExportProvider(data, noAssets)
            : platformFactory(format, data)));
    });

    afterAll(() => initZipExportProviderFactory(platformFactory));

    describe("exportToZip", () => {
        it("keeps the translations of the labels of a script, also in a safe import", async () => {
            const importZip = (await import("../import/zip.js")).default;
            const TaskContext = (await import("../task_context.js")).default;
            const { note, branch } = createNote("root", {
                title: "Script", content: "1;", type: "code",
                mime: "application/javascript;env=frontend"
            });
            const labels = {
                executeTitle: "Insert diagram", "locale:ro:executeTitle": "Inserare diagramă",
                greeting: "Hello", "locale:en_GB:greeting": "#Hiya \"you\""
            };
            getContext().init(() => {
                for (const [ name, value ] of Object.entries(labels)) {
                    note.addLabel(name, value);
                }
            });

            for (const format of [ "html", "markdown" ] as const) {
                const { buffer } = await exportSubtree(branch, format);
                for (const safeImport of [ false, true ]) {
                    const context = new TaskContext(
                        "no-progress-reporting", "importNotes", { safeImport });
                    const imported = await getContext().init(() =>
                        importZip.importZip(context, buffer, becca.getNoteOrThrow("root")));
                    const importedLabels = Object.fromEntries(imported.getOwnedAttributes("label")
                        .map(({ name, value }) => [ name, value ]));
                    expect(importedLabels, `${format}, ${safeImport}`).toMatchObject(labels);
                }
            }
        });

        it("produces a meta file plus the note's data file and sets the zip headers", async () => {
            const { note } = createNote("root", { title: "ExportRoot", content: "<p>body text</p>" });
            const branch = note.getParentBranches()[0];

            const { entries, res } = await exportSubtree(branch, "html");

            // The meta manifest is always present and describes the exported root.
            const meta = parseMeta(entries);
            expect(meta.formatVersion).toBe(2);
            expect(typeof meta.appVersion).toBe("string");

            const rootMeta = meta.files[0];
            expect(rootMeta.noteId).toBe(note.noteId);
            expect(rootMeta.isClone).toBe(false);
            expect(rootMeta.type).toBe("text");
            // HTML export of a text note maps to an .html data file.
            expect(rootMeta.dataFileName).toMatch(/\.html$/);
            expect(rootMeta.format).toBe("html");

            // The corresponding data file is in the archive and contains the body.
            const dataFile = entries[rootMeta.dataFileName!];
            expect(dataFile).toBeDefined();
            expect(dataFile.toString("utf-8")).toContain("body text");

            // Streaming a download sets the disposition + content-type headers.
            expect(res.headers["Content-Type"]).toBe("application/zip");
            expect(res.headers["Content-Disposition"]).toContain("ExportRoot.zip");

            // The HTML provider injects extra navigation/index/style files marked noImport.
            expect(meta.files.some((f) => f.noImport && f.dataFileName === "navigation.html")).toBe(true);
            expect(meta.files.some((f) => f.noImport && f.dataFileName === "index.html")).toBe(true);
            expect(meta.files.some((f) => f.noImport && f.dataFileName === "style.css")).toBe(true);
            expect(entries["navigation.html"]).toBeDefined();
            expect(entries["index.html"]).toBeDefined();
            expect(entries["style.css"]).toBeDefined();
        });

        it("exports a subtree with nested children into a directory hierarchy", async () => {
            const { note: parent } = createNote("root", { title: "Parent", content: "" });
            const { note: child } = createNote(parent.noteId, { title: "Child", content: "<p>child body</p>" });
            const branch = parent.getParentBranches()[0];

            const { entries } = await exportSubtree(branch, "html");
            const meta = parseMeta(entries);

            const rootMeta = meta.files[0];
            expect(rootMeta.noteId).toBe(parent.noteId);
            // A parent with children gets a directory and a nested child entry.
            expect(rootMeta.dirFileName).toBeTruthy();
            expect(rootMeta.children).toHaveLength(1);

            const childMeta = rootMeta.children![0];
            expect(childMeta.noteId).toBe(child.noteId);

            // The child's data file lives under the parent's directory.
            const childPath = `${rootMeta.dirFileName}/${childMeta.dataFileName}`;
            expect(entries[childPath]).toBeDefined();
            expect(entries[childPath].toString("utf-8")).toContain("child body");
            // The directory entry itself is emitted.
            expect(entries[`${rootMeta.dirFileName}/`]).toBeDefined();
        });

        it("exports text notes as markdown when the markdown format is requested", async () => {
            const { note } = createNote("root", { title: "MdNote", content: "<h2>Heading</h2>" });
            const branch = note.getParentBranches()[0];

            const { entries } = await exportSubtree(branch, "markdown");
            const rootMeta = parseMeta(entries).files[0];

            expect(rootMeta.format).toBe("markdown");
            expect(rootMeta.dataFileName).toMatch(/\.md$/);
            // Markdown conversion turns the HTML heading into a markdown heading.
            expect(entries[rootMeta.dataFileName!].toString("utf-8")).toContain("## Heading");
        });

        it("strips CKEditor's data-list-item-id from HTML and Markdown exports", async () => {
            // A plain list converts to Markdown syntax (turndown drops attributes), but a list
            // inside a table survives as raw HTML — both must come out without the editor-only id.
            const content = `<ul><li data-list-item-id="e0123">Bullet</li></ul>`
                + `<table><tbody><tr><td><ul><li data-list-item-id="e4567">Cell</li></ul></td></tr></tbody></table>`;
            const { note } = createNote("root", { title: "ListIds", content });
            const branch = note.getParentBranches()[0];

            for (const format of ["html", "markdown"] as const) {
                const { entries } = await exportSubtree(branch, format);
                const dataFileName = parseMeta(entries).files[0].dataFileName ?? "";
                const exported = entries[dataFileName].toString("utf-8");

                expect(exported).not.toContain("data-list-item-id");
                // The list content itself still round-trips.
                expect(exported).toContain("Bullet");
                expect(exported).toContain("Cell");
            }
        });

        it("carries owned attributes into the note meta but drops out-of-export relations", async () => {
            // A note living outside the exported subtree: a relation to it is valid
            // to save but must be filtered out of the export meta.
            const { note: outsider } = createNote("root", { title: "Outsider", content: "<p>o</p>" });
            const { note } = createNote("root", { title: "Attributed", content: "<p>x</p>" });
            getContext().init(() => {
                note.addLabel("myLabel", "labelValue");
                // Relation to "root" is a named noteId and is preserved.
                note.addRelation("rootRel", "root");
                // Relation to a note not contained in this export is dropped.
                note.addRelation("outsideRel", outsider.noteId);
            });
            const branch = note.getParentBranches()[0];

            const { entries } = await exportSubtree(branch, "html");
            const rootMeta = parseMeta(entries).files[0];
            const attrs = rootMeta.attributes ?? [];

            const label = attrs.find((a) => a.name === "myLabel");
            expect(label).toMatchObject({ type: "label", value: "labelValue" });

            expect(attrs.some((a) => a.name === "rootRel")).toBe(true);
            expect(attrs.some((a) => a.name === "outsideRel")).toBe(false);
        });

        it("leaves out the link relations the importer rebuilds, and keeps the ones it reads back", async () => {
            // Both notes go inside the exported subtree: a relation pointing out of it is dropped
            // by the containment filter, which would hide what this test is about.
            const { note: parent } = createNote("root", { title: "LinkHost", content: "" });
            const { note: target } = createNote(parent.noteId, { title: "LinkTarget", content: "<p>t</p>" });
            const { note } = createNote(parent.noteId, { title: "Linker", content: "<p>x</p>" });
            getContext().init(() => {
                note.addRelation("internalLink", target.noteId);
                note.addRelation("imageLink", target.noteId);
                note.addLabel("internalBookmark", "intro");
                // The importer reads these two back to remap note ids inside the content.
                note.addRelation("includeNoteLink", target.noteId);
                note.addRelation("relationMapLink", target.noteId);
                note.addRelation("userRelation", target.noteId);
            });

            const { entries } = await exportSubtree(parent.getParentBranches()[0], "html");
            const children = parseMeta(entries).files[0].children ?? [];
            const linkerMeta = children.find((child) => child.title === "Linker");
            const names = (linkerMeta?.attributes ?? []).map((a) => a.name);

            expect(names).not.toContain("internalLink");
            expect(names).not.toContain("imageLink");
            expect(names).not.toContain("internalBookmark");
            expect(names).toContain("includeNoteLink");
            expect(names).toContain("relationMapLink");
            expect(names).toContain("userRelation");
        });

        it("leaves out the labels of the reminder service", async () => {
            const { note: parent } = createNote("root", { title: "ReminderExport", content: "" });
            const { note } = createNote(parent.noteId, { title: "Reminded", content: "<p>r</p>" });
            const state = parseReminderState("k3Jd82LmQp0x 2026-12-14 dismissed "
                + "2026-12-13T07:00:00.000Z 2026-12-13T07:20:04.512Z");
            if (!state) {
                throw new Error("The state of the spec does not parse.");
            }
            getContext().init(() => {
                writeState(note.noteId, state);
                note.addLabel("reminder", "off").markAsDeleted();
                note.addLabel("reminder", "2026-12-16");
            });

            const { entries } = await exportSubtree(parent.getParentBranches()[0], "html");
            const children = parseMeta(entries).files[0].children ?? [];
            const names = (children.find((child) => child.title === "Reminded")?.attributes ?? [])
                .map((attribute) => attribute.name);

            expect(names).toEqual([ "reminder" ]);
        });

        it("comes back with those relations anyway, rebuilt from content and pointing at the new notes", async () => {
            const { note: parent } = createNote("root", { title: "LinkRoundTrip", content: "" });
            const { note: target } = createNote(parent.noteId, { title: "Target", content: "<p>t</p>" });
            const { note: picture } = createNote(parent.noteId,
                { title: "Picture", content: "png-bytes", type: "image", mime: "image/png" });
            const { note: source } = createNote(parent.noteId, { title: "Source", content: "" });
            getContext().init(() => source.setContent(
                `<p>See <a href="#root/${target.noteId}">Target</a>.</p>`
                + `<p><img src="api/images/${picture.noteId}/Picture.png"></p>`
            ));

            const taskContext = (await import("../task_context.js")).default;
            const importZip = (await import("../import/zip.js")).default;
            const { buffer } = await exportSubtree(parent.getParentBranches()[0], "html");
            const imported = await getContext().init(async () => await importZip.importZip(
                new taskContext("no-progress-reporting", "importNotes", {}),
                buffer,
                becca.getNoteOrThrow("root")
            ));

            const childByTitle = (title: string) =>
                imported.getChildNotes().find((child) => child.title === title);
            const importedSource = childByTitle("Source");
            const relationTargets = (name: string) =>
                (importedSource?.getRelations() ?? []).filter((rel) => rel.name === name).map((rel) => rel.value);

            // New ids on the far side, so a relation copied out of the export could not have pointed here.
            expect(childByTitle("Target")?.noteId).not.toBe(target.noteId);
            expect(relationTargets("internalLink")).toStrictEqual([childByTitle("Target")?.noteId]);
            expect(relationTargets("imageLink")).toStrictEqual([childByTitle("Picture")?.noteId]);
        });

        it("excludes notes marked with #excludeFromExport", async () => {
            const { note: parent } = createNote("root", { title: "WithExcluded", content: "" });
            const { note: kept } = createNote(parent.noteId, { title: "Kept", content: "<p>kept</p>" });
            const { note: excluded } = createNote(parent.noteId, { title: "Excluded", content: "<p>no</p>" });
            getContext().init(() => excluded.addLabel("excludeFromExport"));
            const branch = parent.getParentBranches()[0];

            const { entries } = await exportSubtree(branch, "html");
            const rootMeta = parseMeta(entries).files[0];
            const childIds = (rootMeta.children ?? []).map((c) => c.noteId);

            expect(childIds).toContain(kept.noteId);
            expect(childIds).not.toContain(excluded.noteId);
        });

        it("keeps note titles longer than 30 characters in the data file name", async () => {
            // Regression for #10112: the base file name used to be hard-capped at
            // 30 characters, mangling long titles in the export.
            const longTitle = "This is a very long note title well beyond the old thirty char cap";
            expect(longTitle.length).toBeGreaterThan(30);
            const { note } = createNote("root", { title: longTitle, content: "<p>long</p>" });
            const branch = note.getParentBranches()[0];

            const { entries } = await exportSubtree(branch, "html");
            const rootMeta = parseMeta(entries).files[0];

            expect(rootMeta.dataFileName).toBe(`${longTitle}.html`);
            expect(entries[`${longTitle}.html`]).toBeDefined();
        });

        it("keeps the full UTF-8 title for accented note names (issue #10112)", async () => {
            // The reporter's archive showed "Jean 15.1-8 - prédication corr.md",
            // i.e. a longer accented title chopped at 30 chars before ".md".
            const accentedTitle = "Jean 15.1-8 - prédication corrigée";
            expect(accentedTitle.length).toBeGreaterThan(30);
            const { note } = createNote("root", { title: accentedTitle, content: "<h2>Heading</h2>" });
            const branch = note.getParentBranches()[0];

            const { entries } = await exportSubtree(branch, "markdown");
            const rootMeta = parseMeta(entries).files[0];

            expect(rootMeta.dataFileName).toBe(`${accentedTitle}.md`);
            expect(entries[`${accentedTitle}.md`]).toBeDefined();
        });

        it("keeps long attachment names and strips illegal characters from them", async () => {
            const { note } = createNote("root", { title: "AttachHost", content: "<p>host</p>" });
            const longAttachmentTitle = "long attachment / with : illegal * chars beyond thirty characters";
            getContext().init(() =>
                note.saveAttachment({ role: "file", mime: "text/plain", title: longAttachmentTitle, content: "data" })
            );
            const branch = note.getParentBranches()[0];

            const { entries } = await exportSubtree(branch, "html");
            const rootMeta = parseMeta(entries).files[0];

            const attMeta = (rootMeta.attachments ?? [])[0];
            expect(attMeta).toBeDefined();
            const attFileName = attMeta.dataFileName ?? "";
            // Not capped at 30: the old behaviour cropped to 30 chars + extension.
            expect(attFileName.length).toBeGreaterThan(33);
            // Illegal filename characters are stripped (previously left untouched).
            expect(attFileName).not.toMatch(/[/\\:*?"<>|]/);
            expect(entries[attFileName]).toBeDefined();
        });

        it("names a converted image after its mime, not after the title it was uploaded under", async () => {
            // Uploading a PNG with compression on stores JPEG bytes under the name the upload
            // arrived with: the mime follows the conversion, the title deliberately does not.
            // The export is the last point at which the file name can still describe the bytes.
            //
            // This is the shape of the 51 mislabelled files in docs/User Guide — JPEGs written
            // to a .png name, each one recorded as image/jpg in the meta beside it.
            const { note } = createNote("root", { title: "ConvertedImageHost", content: "<p>host</p>" });
            const jpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
            getContext().init(() =>
                note.saveAttachment({ role: "image", mime: "image/jpg", title: "image.png", content: jpegBytes })
            );
            const branch = note.getParentBranches()[0];

            const { entries } = await exportSubtree(branch, "markdown");
            const rootMeta = parseMeta(entries).files[0];

            // Named exactly, not merely ending in the right thing: the extension replaces the one
            // the title carried rather than being appended to it, and "image.png.jpg" would pass
            // any check that only looked at how the name ends.
            const attFileName = (rootMeta.attachments ?? [])[0]?.dataFileName ?? "";
            expect(attFileName).toBe("ConvertedImageHost_image.jpg");
            // The renamed file is the one actually written, and its bytes are the JPEG's.
            expect(entries[attFileName]).toBeDefined();
            expect(Buffer.compare(entries[attFileName], jpegBytes)).toBe(0);
        });

        it("keeps a dotted title whole when the extension is added rather than substituted", async () => {
            // `extname` reads "v0.48" as ending in ".48", and a release note is called exactly that.
            // Only a picture's extension is replaced; anywhere else the name is left alone and the
            // new extension is appended, so this must not export as "v0.md".
            const { note } = createNote("root", { title: "v0.48", content: "<p>changelog</p>" });
            const branch = note.getParentBranches()[0];

            const { entries } = await exportSubtree(branch, "markdown");

            expect(parseMeta(entries).files[0].dataFileName).toBe("v0.48.md");
        });

        it("round-trips binary attachment content byte-for-byte", async () => {
            const { note } = createNote("root", { title: "BinaryAttachHost", content: "<p>host</p>" });
            // Bytes that are not valid UTF-8 (0x00, 0xFF, lone 0x80 continuation byte)
            // so any accidental string coercion in the export path would corrupt them.
            const binaryContent = new Uint8Array([ 0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x80, 0x01, 0xfe ]);
            getContext().init(() =>
                note.saveAttachment({ role: "image", mime: "image/png", title: "pixel.png", content: binaryContent })
            );
            const branch = note.getParentBranches()[0];

            const { entries } = await exportSubtree(branch, "html");
            const rootMeta = parseMeta(entries).files[0];

            const attMeta = (rootMeta.attachments ?? [])[0];
            expect(attMeta).toBeDefined();
            const attFileName = attMeta.dataFileName ?? "";
            expect(entries[attFileName]).toBeDefined();
            // The exported bytes must equal the stored bytes exactly.
            expect([ ...entries[attFileName] ]).toEqual([ ...binaryContent ]);
        });

        it("resolves embedded mermaid/canvas images to their rendered image attachment", async () => {
            // A mermaid/canvas note is not an image itself: `api/images/<noteId>` serves its
            // generated `*-export.svg` attachment. An <img> embedding such a note must therefore
            // resolve to that attachment, not to the note's own data file (the mermaid source or,
            // in the share export, the note's HTML page).
            const cases = [
                { type: "mermaid", mime: "text/mermaid", content: "flowchart TD\n A --> B", attachment: "mermaid-export.svg" },
                { type: "canvas", mime: "application/json", content: "{}", attachment: "canvas-export.svg" }
            ] as const;

            for (const { type, mime, content, attachment } of cases) {
                const hostTitle = `${type}Host`;
                const { note: host } = createNote("root", { title: hostTitle, content: "" });
                const { note: diagram } = createNote(host.noteId, { title: "Diagram", type, mime, content });

                getContext().init(() => {
                    diagram.saveAttachment({ role: "image", mime: "image/svg+xml", title: attachment, content: "<svg/>" });
                    host.setContent(`<p><img src="api/images/${diagram.noteId}/Diagram"></p>`);
                });

                const { entries } = await exportSubtree(host.getParentBranches()[0], "html");
                const rootMeta = parseMeta(entries).files[0];
                const exported = entries[rootMeta.dataFileName ?? ""].toString("utf-8");

                // The SVG really is in the archive, next to the diagram note's own data file.
                const svgPath = `${hostTitle}/Diagram_${attachment}`;
                expect(entries[svgPath], svgPath).toBeDefined();

                expect(exported, type).toContain(`src="${svgPath}"`);
                // ...and not at the diagram note's data file, which no browser can render as an image.
                expect(exported, type).not.toMatch(/src="[^"]*Diagram\.(txt|json|html)"/);
            }
        });

        it("rewrites a link preview's picture references to the exported attachment files", async () => {
            // A link preview stores its card image and its favicon as attachments referenced from
            // `data-image` and `data-favicon` (not an <img src>), so both attributes must be
            // rewritten to the exported attachment files just like an image src. The markdown
            // export keeps the preview's raw HTML, so the same rewrite must land there too.
            const { note } = createNote("root", { title: "LinkPreviewHost", content: "" });
            getContext().init(() => {
                const image = note.saveAttachment({ role: "image", mime: "image/jpeg", title: "preview.jpg", content: "jpeg-bytes" });
                const favicon = note.saveAttachment({ role: "image", mime: "image/x-icon", title: "favicon.ico", content: "ico-bytes" });
                note.setContent(`<section class="link-embed" data-url="https://example.com" data-embed-type="opengraph"` +
                    ` data-title="Example" data-image="api/attachments/${image.attachmentId}/image/preview.jpg"` +
                    ` data-favicon="api/attachments/${favicon.attachmentId}/image/favicon.ico"></section>`);
            });

            for (const format of ["html", "markdown"] as const) {
                const { entries } = await exportSubtree(note.getParentBranches()[0], format);
                const rootMeta = parseMeta(entries).files[0];
                const attachments = rootMeta.attachments ?? [];

                const fileNameOf = (title: string) => attachments.find((a) => a.title === title)?.dataFileName ?? "";
                const imageFileName = fileNameOf("preview.jpg");
                const faviconFileName = fileNameOf("favicon.ico");
                expect(entries[imageFileName], format).toBeDefined();
                expect(entries[faviconFileName], format).toBeDefined();

                const exported = entries[rootMeta.dataFileName ?? ""].toString("utf-8");
                expect(exported, format).toContain(`data-image="${imageFileName}"`);
                expect(exported, format).toContain(`data-favicon="${faviconFileName}"`);
                expect(exported, format).not.toContain("api/attachments");
            }
        });

        it("carries a link preview's pictures through an export and back", async () => {
            // The two halves of the rewrite above are each tested against a fixed archive shape, which
            // leaves the seam between them untested — and the seam is where this broke: the export
            // learned about `data-image`/`data-favicon` while the import kept rewriting `src` alone, so
            // both pictures imported as attachments with the right roles and neither one rendered.
            // A title with a space in it, as the default "New note" has: the export prefixes it onto
            // both attachment file names, and a space is exactly what the render sinks reject.
            const { note } = createNote("root", { title: "Round Trip Host", content: "" });
            getContext().init(() => {
                const cover = note.saveAttachment({ role: "coverImage", mime: "image/jpeg", title: "https://example.com/page", content: "jpeg-bytes" });
                const favicon = note.saveAttachment({ role: "favicon", mime: "image/png", title: "example.com", content: "png-bytes" });
                note.setContent(`<section class="link-embed" data-url="https://example.com/page" data-embed-type="opengraph"`
                    + ` data-title="Example" data-image="api/attachments/${cover.attachmentId}/image/page.jpg"`
                    + ` data-favicon="api/attachments/${favicon.attachmentId}/image/example.com.png"></section>`);
            });

            const taskContext = (await import("../task_context.js")).default;
            const importZip = (await import("../import/zip.js")).default;

            // Markdown too: that export keeps the preview's raw HTML, so it carries the same two
            // attributes and needs the same journey back.
            for (const format of ["html", "markdown"] as const) {
                const { buffer } = await exportSubtree(note.getParentBranches()[0], format);
                const imported = await getContext().init(async () => await importZip.importZip(
                    new taskContext("no-progress-reporting", "importNotes", {}),
                    buffer,
                    becca.getNoteOrThrow("root")
                ));

                const content = imported.getContent().toString();
                const idOf = (role: string) => imported.getAttachments().find((a) => a.role === role)?.attachmentId;

                // New ids on the far side, so the references have to have been rewritten twice over...
                expect(content, format).toContain(`data-image="api/attachments/${idOf("coverImage")}/image/`);
                expect(content, format).toContain(`data-favicon="api/attachments/${idOf("favicon")}/image/`);

                // ...and into something the render sinks will actually load. Pointing at the right
                // attachment is only half of it: this note's title has a space in it, which the export
                // prefixes onto both file names, and the pattern below admits none.
                const sources = [...content.matchAll(/data-(?:image|favicon)="([^"]*)"/g)];
                expect(sources, format).toHaveLength(2);
                for (const [, src] of sources) {
                    expect(isLocalPreviewImageSrc(src), `${format}: ${src}`).toBe(true);
                }
            }
        });

        it("exports a virtual subtree as a copy that imports with its pictures, files and links", async () => {
            const picture = new Uint8Array([ 0x89, 0x50, 0x4e, 0x47, 1, 2, 3 ]);
            const file = new Uint8Array([ 7, 8, 9 ]);
            registerVirtualNoteProvider({
                namespace: "_vzip",
                parentNoteId: "_hidden",
                getSubtree: () => [{
                    id: "_vzipGuide", title: "Guide", type: "book",
                    attributes: [{ type: "label", name: "readOnly", value: "", isInheritable: true }],
                    children: [
                        { id: "_vzipPage", title: "Page", type: "text" },
                        { id: "_vzipOther", title: "Other", type: "text" }
                    ]
                }],
                getContent: (noteId) => (noteId === "_vzipPage"
                    ? `<p><img src="assets/v1/vzip/My%20picture.png"></p>`
                        + `<p><a href="assets/v1/vzip/data.dat">data</a></p>`
                        + `<p><a class="reference-link" href="#root/_vzipOther">Other</a></p>`
                    : "<p>other</p>"),
                getAssets: (noteId) => (noteId === "_vzipPage"
                    ? [
                        { id: "_vzipPage_a1", url: "assets/v1/vzip/My%20picture.png", title: "My picture.png", mime: "image/png", getContent: async () => picture },
                        { id: "_vzipPage_a2", url: "assets/v1/vzip/data.dat", title: "data.dat", mime: "application/octet-stream", getContent: async () => file }
                    ]
                    : [])
            });

            try {
                getContext().init(() => becca_loader.load());
                const taskContext = (await import("../task_context.js")).default;
                const importZip = (await import("../import/zip.js")).default;

                for (const format of [ "html", "markdown" ] as const) {
                    const { buffer, entries } = await exportSubtree(becca.getBranchOrThrow("_hidden__vzipGuide"), format);
                    const guideMeta = parseMeta(entries).files[0];
                    const pageMeta = guideMeta.children?.find((child) => child.noteId === "_vzipPage");
                    const attachmentFile = (title: string) => pageMeta?.attachments?.find((a) => a.title === title)?.dataFileName;
                    expect(new Uint8Array(entries[`Guide/${attachmentFile("My picture.png")}`]), format).toEqual(picture);
                    expect(new Uint8Array(entries[`Guide/${attachmentFile("data.dat")}`]), format).toEqual(file);

                    const pageFile = entries[`Guide/${pageMeta?.dataFileName}`].toString("utf-8");
                    expect(pageFile, format).not.toContain("assets/v1/vzip");
                    // Markdown percent-encodes the file name; HTML writes it as it is.
                    const pictureFile = String(attachmentFile("My picture.png"));
                    expect([ pictureFile, encodeURIComponent(pictureFile) ].some((name) => pageFile.includes(name)), format).toBe(true);

                    const guide = await getContext().init(async () => await importZip.importZip(
                        new taskContext("no-progress-reporting", "importNotes", {}),
                        buffer,
                        becca.getNoteOrThrow("root")
                    ));

                    const [ page, other ] = [ "Page", "Other" ].map((title) => guide.getChildNotes().find((n) => n.title === title));
                    expect(guide.isVirtual || page?.isVirtual, format).toBeFalsy();
                    const pictureCopy = page?.getAttachments().find((a) => a.title === "My picture.png");
                    const fileCopy = page?.getAttachments().find((a) => a.title === "data.dat");
                    expect(new Uint8Array(pictureCopy?.getContent() as Uint8Array), format).toEqual(picture);
                    expect(new Uint8Array(fileCopy?.getContent() as Uint8Array), format).toEqual(file);

                    const content = page?.getContent().toString();
                    expect(content, format).toContain(`src="api/attachments/${pictureCopy?.attachmentId}/image/`);
                    expect(content, format).toContain(`attachmentId=${fileCopy?.attachmentId}`);
                    expect(content, format).toContain(`href="#root/${other?.noteId}"`);

                    // The copy is the user's own: it saves like any other note.
                    getContext().init(() => page?.setContent("<p>edited</p>"));
                    expect(page?.getContent(), format).toBe("<p>edited</p>");
                }
            } finally {
                unregisterVirtualNoteProvider("_vzip");
                getContext().init(() => becca_loader.load());
            }
        });

        it("pipes the archive to the response before appending any content", async () => {
            // Memory efficiency: the archive must start streaming to the response
            // before note/attachment content is appended, so blobs drain to the
            // client as they are added rather than all being buffered in memory.
            const { note } = createNote("root", { title: "StreamOrder", content: "<p>x</p>" });
            getContext().init(() =>
                note.saveAttachment({ role: "file", mime: "text/plain", title: "a.txt", content: "data" })
            );
            const branch = note.getParentBranches()[0];

            const events: string[] = [];
            const original = getZipProvider();
            const spy: ZipProvider = {
                detectFilenameEncoding: (b) => original.detectFilenameEncoding(b),
                readZipFile: (b, fn, enc) => original.readZipFile(b, fn, enc),
                createFileStream: (p) => original.createFileStream(p),
                createZipArchive() {
                    const real = original.createZipArchive();
                    const wrapper: ZipArchive = {
                        append(content: string | Uint8Array, options: ZipArchiveEntryOptions) {
                            events.push(`append:${options.name}`);
                            real.append(content, options);
                        },
                        pipe(dest: unknown) {
                            events.push("pipe");
                            real.pipe(dest);
                        },
                        finalize() {
                            events.push("finalize");
                            return real.finalize();
                        }
                    };
                    return wrapper;
                }
            };

            initZipProvider(spy);
            try {
                const taskContext = (await import("../task_context.js")).default;
                const ctx = new taskContext("no-progress-reporting", "export", null);
                const res = new FakeResponse();
                const done = collect(res);
                await zip.exportToZip(ctx, branch, "html", res);
                await done;
            } finally {
                initZipProvider(original);
            }

            // The pipe is the very first archive operation and precedes every append.
            const pipeIdx = events.indexOf("pipe");
            const firstAppendIdx = events.findIndex((e) => e.startsWith("append:"));
            expect(pipeIdx).toBe(0);
            expect(firstAppendIdx).toBeGreaterThan(pipeIdx);
            // Content really was appended (note data + attachment), and finalize closes it.
            expect(events).toContain("append:!!!meta.json");
            expect(events[events.length - 1]).toBe("finalize");
        });

        it("keeps the extension on very long multi-byte titles within the 255-byte limit", async () => {
            // A title of 3-byte CJK characters long enough that, once the upstream
            // 255-byte sanitize cap fills the base, appending the extension would
            // push past 255 bytes. The extension must survive and the whole name
            // must stay within the filesystem's 255-byte limit.
            const cjkTitle = "汉".repeat(120);
            const { note } = createNote("root", { title: cjkTitle, content: "<h2>Heading</h2>" });
            const branch = note.getParentBranches()[0];

            const { entries } = await exportSubtree(branch, "markdown");
            const rootMeta = parseMeta(entries).files[0];

            const name = rootMeta.dataFileName ?? "";
            expect(name.endsWith(".md")).toBe(true);
            expect(Buffer.byteLength(name, "utf-8")).toBeLessThanOrEqual(255);
            expect(entries[name]).toBeDefined();
        });

        it("emits a .clone data file when the same note appears twice in the subtree", async () => {
            const { note: parent } = createNote("root", { title: "CloneHolder", content: "" });
            const { note: folderA } = createNote(parent.noteId, { title: "FolderA", content: "" });
            const { note: folderB } = createNote(parent.noteId, { title: "FolderB", content: "" });
            const { note: original } = createNote(folderA.noteId, { title: "Original", content: "<p>orig</p>" });

            // Clone the note into a second folder inside the same exported subtree.
            const cloningService = (await import("../cloning.js")).default;
            const cloneRes = getContext().init(() => cloningService.cloneNoteToParentNote(original.noteId, folderB.noteId));
            expect(cloneRes.success).toBe(true);

            const branch = parent.getParentBranches()[0];
            const { entries } = await exportSubtree(branch, "html");
            const rootMeta = parseMeta(entries).files[0];

            // Flatten the meta tree to find every occurrence of the note.
            const occurrences: { isClone?: boolean; dataFileName?: string; dirPath?: string }[] = [];
            function walk(meta: NoteMetaFile["files"][number], dirPath: string) {
                if (meta.noteId === original.noteId) {
                    occurrences.push({ isClone: meta.isClone, dataFileName: meta.dataFileName, dirPath });
                }
                for (const child of meta.children ?? []) {
                    walk(child, meta.dirFileName ? `${dirPath}${meta.dirFileName}/` : dirPath);
                }
            }
            walk(rootMeta, "");

            // The note appears twice: once as the real export, once as a clone marker.
            expect(occurrences).toHaveLength(2);
            const clones = occurrences.filter((o) => o.isClone);
            expect(clones).toHaveLength(1);

            const clonePath = `${clones[0].dirPath}${clones[0].dataFileName}`;
            expect(entries[clonePath].toString("utf-8")).toContain("clone of a note");
        });

        it("falls back to a generic data file name when the title sanitizes away entirely", async () => {
            // sanitize() strips "/" wholesale, leaving nothing to name the file after.
            const { note } = createNote("root", { title: "///", content: "<p>nameless</p>" });

            const { entries } = await exportSubtree(note.getParentBranches()[0], "html");

            expect(entries["note.html"]?.toString("utf-8")).toContain("nameless");
        });

        it("caps an overlong title when deriving the data file name", async () => {
            const { note } = createNote("root", { title: "T".repeat(250), content: "<p>long</p>" });

            const { entries } = await exportSubtree(note.getParentBranches()[0], "html");
            const dataFileName = parseMeta(entries).files[0].dataFileName ?? "";

            // Truncated to 200 characters before the ".html" extension is appended.
            expect(dataFileName).toBe(`${"T".repeat(200)}.html`);
            expect(entries[dataFileName]).toBeDefined();
        });

        it("names a share export's data file after #shareAlias instead of the title", async () => {
            const { note } = createNote("root", { title: "Internal Title", content: "<p>shared</p>" });
            getContext().init(() => note.addLabel("shareAlias", "public-alias"));

            const { entries } = await exportSubtree(note.getParentBranches()[0], "share");

            expect(parseMeta(entries).files[0].dataFileName).toBe("public-alias.html");
        });

        it("writes an image or file note of a share export as a page plus its raw file", async () => {
            const bytes = new Uint8Array([ 0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x80 ]);
            const { note: host } = createNote("root", { title: "BinaryShareHost", content: "" });
            const { note: image } = createNote(host.noteId, { title: "Photo.png", type: "image", mime: "image/png" });
            const { note: pdf } = createNote(host.noteId, { title: "Manual", type: "file", mime: "application/pdf" });
            const { note: file } = createNote(host.noteId, { title: "Data.bin", type: "file", mime: "application/octet-stream" });
            getContext().init(() => {
                for (const note of [ image, pdf, file ]) note.setContent(bytes);
                host.setContent(`<p><img src="api/images/${image.noteId}/Photo.png"></p>`);
            });

            const { entries } = await exportSubtree(host.getParentBranches()[0], "share");
            const pageOf = (noteId: string) => {
                const meta = (parseMeta(entries).files[0].children ?? []).find((c) => c.noteId === noteId);
                return meta?.dataFileName ?? "";
            };

            expect([ pageOf(image.noteId), pageOf(pdf.noteId), pageOf(file.noteId) ])
                .toEqual([ "Photo.png.html", "Manual.html", "Data.bin.html" ]);
            for (const raw of [ "Photo.png", "Manual.pdf", "Data.bin" ]) {
                expect([ ...entries[raw] ?? [] ], raw).toEqual([ ...bytes ]);
            }
            expect(decodeUtf8(entries["Photo.png.html"])).toContain(`<img src="Photo.png"`);
            expect(decodeUtf8(entries["Manual.html"])).toContain(`src="Manual.pdf"`);
            expect(decodeUtf8(entries["Data.bin.html"])).toContain(`location.href='Data.bin'`);
            expect(decodeUtf8(entries[parseMeta(entries).files[0].dataFileName ?? ""]))
                .toContain(`<img src="Photo.png"`);
        });

        it("rewrites links to notes inside the export and leaves outside ones alone", async () => {
            const { note: outside } = createNote("root", { title: "Outside", content: "<p>out</p>" });
            const { note: parent } = createNote("root", { title: "LinkParent", content: "" });
            const { note: target } = createNote(parent.noteId, { title: "LinkTarget", content: "<p>target</p>" });
            const { note: source } = createNote(parent.noteId, {
                title: "LinkSource",
                content: `<p><a href="#root/${target.noteId}">inside</a><a href="#root/${outside.noteId}">outside</a></p>`
            });

            const { entries } = await exportSubtree(parent.getParentBranches()[0], "html");
            const rootMeta = parseMeta(entries).files[0];
            const sourceMeta = (rootMeta.children ?? []).find((c) => c.noteId === source.noteId);
            const dataFile = entries[`${rootMeta.dirFileName}/${sourceMeta?.dataFileName}`].toString("utf-8");

            // The in-export target becomes a relative path to its exported file ...
            expect(dataFile).toContain(`href="LinkTarget.html"`);
            // ... while a note outside the subtree has no exported file, so its link is left as-is.
            expect(dataFile).toContain(`href="#root/${outside.noteId}"`);
        });

        it("keeps the blocks and the bookmark that a link points at, in every format", async () => {
            const { note: parent } = createNote("root", { title: "QueryParent", content: "" });
            const { note: target } = createNote(parent.noteId, {
                title: "QueryTarget", content: "<p>t</p>"
            });
            createNote(parent.noteId, {
                title: "QuerySource",
                content: `<p><a href="#root/${parent.noteId}/${target.noteId}?block=a:b">range</a>`
                    + `<a href="#root/${target.noteId}?bookmark=Set%20up">mark</a>`
                    + `<a href="#root/${target.noteId}?viewMode=source&amp;block=c">other</a></p>`
            });
            createNote(parent.noteId, {
                title: "QueryMarkdown",
                type: "code",
                mime: "text/x-markdown",
                content: `[range](#root/${target.noteId}?block=a:b)`
                    + ` [mark](#root/${target.noteId}?bookmark=x)`
            });

            const readEntry = async (format: ExportFormat, fileName: string) => {
                const { entries } = await exportSubtree(parent.getParentBranches()[0], format);
                const entryName = Object.keys(entries).find((name) => name.endsWith(fileName));
                return entries[entryName ?? ""].toString("utf-8");
            };

            const html = await readEntry("html", "QuerySource.html");
            expect(html).toContain(`href="QueryTarget.html?block=a:b"`);
            expect(html).toContain(`href="QueryTarget.html?bookmark=Set%20up"`);
            expect(html).toContain(`href="QueryTarget.html?block=c"`);
            expect(await readEntry("markdown", "QuerySource.md"))
                .toContain("[range](QueryTarget.md?block=a:b)");
            expect(await readEntry("html", "QueryMarkdown.md")).toContain(
                "[range](QueryTarget.html?block=a:b) [mark](QueryTarget.html?bookmark=x)");
            // A shared page reads `block` from its address and reveals the bookmark as a fragment.
            const shared = await readEntry("share", "QuerySource.html");
            expect(shared).toContain(`href="QueryTarget.html?block=a:b"`);
            expect(shared).toContain(`href="QueryTarget.html#Set%20up"`);
        });

        it("rewrites attachment links to the exported file and leaves unknown ids alone", async () => {
            const { note } = createNote("root", { title: "AttLinker", content: "" });
            const attachment = getContext().init(() =>
                note.saveAttachment({ title: "doc.txt", role: "file", mime: "text/plain", content: "attached body" })
            );
            getContext().init(() =>
                note.setContent(
                    `<p><a href="#root/${note.noteId}?viewMode=attachments&attachmentId=${attachment.attachmentId}">real</a>`
                    + `<a href="#root/${note.noteId}?viewMode=attachments&attachmentId=missingAtt01">dangling</a></p>`
                )
            );

            const { entries } = await exportSubtree(note.getParentBranches()[0], "html");
            const rootMeta = parseMeta(entries).files[0];
            const dataFile = entries[rootMeta.dataFileName ?? ""].toString("utf-8");

            expect(dataFile).toContain(`href="AttLinker_doc.txt"`);
            // The export holds no file for the other attachment, so its link stays as written.
            expect(dataFile).toContain(
                `href="#root/${note.noteId}?viewMode=attachments&attachmentId=missingAtt01"`);
            expect(dataFile).not.toContain(`href="AttLinker.html"`);
        });

        it("rewrites api/notes download sources only in a share export", async () => {
            const { note: parent } = createNote("root", { title: "DownloadParent", content: "" });
            const { note: file } = createNote(parent.noteId, { title: "Payload", content: "<p>payload</p>" });
            const { note: source } = createNote(parent.noteId, {
                title: "DownloadSource",
                content: `<p><img src="api/notes/${file.noteId}/download"></p>`
            });

            const readSource = async (format: ExportFormat) => {
                const { entries } = await exportSubtree(parent.getParentBranches()[0], format);
                const rootMeta = parseMeta(entries).files[0];
                const sourceMeta = (rootMeta.children ?? []).find((c) => c.noteId === source.noteId);
                // A share export hoists the root's children to the archive root; other formats nest
                // them under the root note's directory.
                const entryName = Object.keys(entries).find((name) => name.endsWith(sourceMeta?.dataFileName ?? "\0"));
                return entries[entryName ?? ""].toString("utf-8");
            };

            // Only the share export resolves the download URL onto the exported file ...
            expect(await readSource("share")).toContain(`src="Payload.html"`);
            // ... an ordinary HTML export leaves it pointing at the API.
            expect(await readSource("html")).toContain(`src="api/notes/${file.noteId}/download"`);
        });

        it("rewrites Markdown-syntax links in a markdown code note", async () => {
            const { note: parent } = createNote("root", { title: "MdCodeParent", content: "" });
            const { note: target } = createNote(parent.noteId, { title: "MdTarget", content: "<p>target</p>" });
            const { note: source } = createNote(parent.noteId, {
                title: "MdSource",
                type: "code",
                mime: "text/x-markdown",
                content: `See [the target](#root/${target.noteId}).`
            });

            const { entries } = await exportSubtree(parent.getParentBranches()[0], "html");
            const rootMeta = parseMeta(entries).files[0];
            const sourceMeta = (rootMeta.children ?? []).find((c) => c.noteId === source.noteId);
            const dataFile = entries[`${rootMeta.dirFileName}/${sourceMeta?.dataFileName}`].toString("utf-8");

            // A markdown code note stores Markdown, not HTML, so the HTML link rewriter can't reach it.
            expect(dataFile).toContain("[the target](MdTarget.html)");
        });

        it("keeps the links in code through an export and back, in every format", async () => {
            const { note: parent } = createNote("root", { title: "CodeParent", content: "" });
            const { note: target } = createNote(parent.noteId, { title: "CodeTarget" });
            const image = `api/images/${target.noteId}/a.png`;
            const htmlExample = `href="#root/${target.noteId}" src="${image}"`;
            createNote(parent.noteId, {
                title: "CodeText",
                content: `<pre><code class="language-text-html">${htmlExample}</code></pre>`
                    + `<p><a href="#root/${target.noteId}">real</a></p>`
            });
            const markdownExample = `\`[a](#root/x/${target.noteId}) ![b](${image})\``;
            createNote(parent.noteId, {
                title: "CodeMarkdown",
                type: "code",
                mime: "text/x-markdown",
                content: `${markdownExample} [real](#root/${target.noteId})`
            });

            for (const format of [ "html", "markdown" ] as const) {
                const branch = parent.getParentBranches()[0];
                const { buffer, entries } = await exportSubtree(branch, format);
                const extension = format === "html" ? "html" : "md";
                expect(entries[`CodeParent/CodeText.${extension}`].toString())
                    .toContain(htmlExample);
                expect(entries["CodeParent/CodeMarkdown.md"].toString())
                    .toBe(`${markdownExample} [real](CodeTarget.${extension})`);

                const TaskContext = (await import("../task_context.js")).default;
                const importZip = (await import("../import/zip.js")).default;
                const context = new TaskContext("no-progress-reporting", "importNotes", {});
                const imported = await getContext().init(() =>
                    importZip.importZip(context, buffer, becca.getNoteOrThrow("root")));
                const [ newTarget, text, markdown ] = imported.getChildNotes();
                expect(text.getContent()).toContain(htmlExample);
                expect(text.getContent()).toContain(`<a href="#root/${newTarget.noteId}">real</a>`);
                expect(markdown.getContent())
                    .toBe(`${markdownExample} [real](#root/${newTarget.noteId})`);
            }
        });

        it("refuses to export a subtree whose own root is marked #excludeFromExport", async () => {
            const { note } = createNote("root", { title: "ExcludedRoot", content: "<p>x</p>" });
            getContext().init(() => note.addLabel("excludeFromExport"));

            await expect(exportSubtree(note.getParentBranches()[0], "html")).rejects.toThrow("Unable to create root meta.");
        });
    });

    it("leaves the ToC cache of a PDF out of the archive", async () => {
        const parent = createNote("root", { title: "TocCacheExport", content: "" });
        const pdfNote = createNote(parent.note.noteId, {
            title: "Paper", type: "file", mime: "application/pdf", content: "%PDF-1.7"
        }).note;
        getContext().init(() => {
            pdfNote.saveAttachment({ role: "tocCache", mime: "application/json", title: "toc-cache.json", content: "{}" });
            pdfNote.saveAttachment({ role: "file", mime: "text/plain", title: "notes.txt", content: "kept" });
        });

        const { entries } = await exportSubtree(parent.branch);

        const paperMeta = parseMeta(entries).files[0].children?.find((meta) => meta.title === "Paper");
        expect(paperMeta?.attachments?.map(({ role }) => role)).toStrictEqual([ "file" ]);
    });

    it("leaves the ToC cache of a PDF out of the data of a share-theme export", async () => {
        const board =
            createNote("root", { title: "TocCacheShare", type: "book", content: "" }).note;
        const pdfNote = createNote(board.noteId, {
            title: "SharedPaper", type: "file", mime: "application/pdf", content: "%PDF-1.7"
        }).note;
        const kept = getContext().init(() => {
            board.setLabel("viewType", "board");
            pdfNote.saveAttachment({
                role: "tocCache", mime: "application/json", title: "toc-cache.json", content: "{}"
            });
            return pdfNote.saveAttachment({
                role: "file", mime: "text/plain", title: "notes.txt", content: "kept"
            });
        });

        const { entries } = await exportSubtree(board.getParentBranches()[0], "share");

        const rows = JSON.parse(entries["data/rows.json"].toString("utf-8"));
        expect(rows.attachments[pdfNote.noteId].map(({ role }: { role: string }) => role))
            .toStrictEqual([ "file" ]);
        expect(Object.keys(entries).filter((name) => name.startsWith("data/blobs/attachments/")))
            .toStrictEqual([ `data/blobs/attachments/${kept.attachmentId}.json` ]);
    });

    describe("links into PDF files", () => {
        // A bound heading id of a protected PDF, which the import keeps whatever protection it
        // gives the file.
        const bound = "1c8d0zt0m4p9wb.Kp3vXq0aB7.p";
        const pdf = (text: string) => encodeUtf8(`%PDF-1.7 ${text}`);
        const file = (title: string) =>
            ({ role: "file", mime: "application/pdf", title, content: pdf(title) });
        const attachmentHref = (ownerId: string | undefined, attachmentId: string | undefined) =>
            `#root/${ownerId}?viewMode=attachments&amp;attachmentId=${attachmentId}`;
        const inMarkdown = (href: string) => href.replaceAll("&amp;", "&");
        const child = (note: BNote | undefined, title: string) =>
            note?.getChildNotes().find((n) => n.title === title);

        beforeAll(() => protectedSessionService.setDataKey(encodeUtf8("0123456789abcdef")));
        afterAll(() => protectedSessionService.resetDataKey());

        it("keep their targets through an export and back, across folders", async () => {
            const outside = createNote("root", { title: "TripOutside" }).note;
            const parent = createNote("root", { title: "TargetTrip", content: "" }).note;
            const sources = createNote(parent.noteId, { title: "Sources", content: "" }).note;
            const documents = createNote(parent.noteId, { title: "Documents", content: "" }).note;
            const owner = createNote(documents.noteId, { title: "Owner" }).note;
            const manual = createNote(documents.noteId, {
                title: "Manual", type: "file", mime: "application/pdf", content: "",
                isProtected: true
            }).note;
            const appendix = getContext().init(() => owner.saveAttachment(file("appendix.pdf")));
            const outsidePdf = getContext().init(() => outside.saveAttachment(file("outside.pdf")));
            getContext().init(() => manual.setContent(pdf("manual")));
            const appendixHref = `${attachmentHref(owner.noteId, appendix.attachmentId)}`
                + "&amp;page=4&amp;heading=h2";
            const outsideHref = `${attachmentHref(outside.noteId, outsidePdf.attachmentId)}`
                + "&amp;page=5";
            createNote(sources.noteId, {
                title: "Text source",
                content: `<p><a href="#root/${documents.noteId}/${manual.noteId}?page=3`
                    + `&amp;heading=${bound}">manual</a></p>`
                    + `<p><a class="reference-link" href="${appendixHref}">appendix.pdf</a></p>`
                    + `<p><a class="reference-link" href="${outsideHref}">outside.pdf</a></p>`
            });
            createNote(sources.noteId, {
                title: "Markdown source",
                type: "code",
                mime: "text/x-markdown",
                content: `[manual](#root/${manual.noteId}?page=3&heading=${bound})`
                    + ` [appendix](${inMarkdown(appendixHref)})`
                    + ` [outside](${inMarkdown(outsideHref)})`
                    + ` [[${manual.noteId}?page=3&heading=${bound}]]`
            });

            const taskContext = (await import("../task_context.js")).default;
            const importZip = (await import("../import/zip.js")).default;
            const branch = parent.getParentBranches()[0];
            for (const format of [ "html", "markdown" ] as const) {
                const { buffer, entries } = await exportSubtree(branch, format);
                const archived = (fileName: string) =>
                    entries[`TargetTrip/Sources/${fileName}`]?.toString("utf-8");
                const isHtml = format === "html";
                const separator = isHtml ? "&amp;" : "&";

                // The owner of an attachment is found in another folder, and a link to an
                // attachment of a note that the archive leaves out stays as written.
                const textFile = archived(isHtml ? "Text source.html" : "Text source.md");
                expect(textFile, format)
                    .toContain(`../Documents/Manual.pdf?page=3${separator}heading=${bound}`);
                expect(textFile, format)
                    .toContain(`href="../Documents/Owner_appendix.pdf?page=4&amp;heading=h2"`);
                expect(textFile, format).toContain(`href="${outsideHref}"`);
                expect(archived("Markdown source.md"), format).toBe(
                    `[manual](../Documents/Manual.pdf?page=3&heading=${bound})`
                    + " [appendix](../Documents/Owner_appendix.pdf?page=4&heading=h2)"
                    + ` [outside](${inMarkdown(outsideHref)})`
                    + ` [[${manual.noteId}?page=3&heading=${bound}]]`);

                const imported = await getContext().init(async () => await importZip.importZip(
                    new taskContext("no-progress-reporting", "importNotes", {}),
                    buffer,
                    becca.getNoteOrThrow("root")
                ));
                const importedManual = child(child(imported, "Documents"), "Manual");
                const importedOwner = child(child(imported, "Documents"), "Owner");
                const importedText = child(child(imported, "Sources"), "Text source");
                const importedMarkdown = child(child(imported, "Sources"), "Markdown source");
                const importedAppendix = importedOwner?.getAttachments()[0];
                const manualHref = `#root/${importedManual?.noteId}?page=3&amp;heading=${bound}`;
                const importedAppendixHref =
                    attachmentHref(importedOwner?.noteId, importedAppendix?.attachmentId);
                // The link scan of the import copies another note's attachment into a text note
                // and points the link at the copy.
                const textCopy = importedText?.getAttachments()
                    .find((attachment) => attachment.title === "appendix.pdf");

                expect(importedManual?.isProtected, format).toBe(false);
                expect(importedAppendix?.attachmentId, format).not.toBe(appendix.attachmentId);
                expect(importedText?.getContent(), format).toContain(`href="${manualHref}"`);
                expect(importedText?.getContent(), format).toContain(`href="${attachmentHref(
                    importedText?.noteId, textCopy?.attachmentId)}&amp;page=4&amp;heading=h2"`);
                expect(importedMarkdown?.getContent(), format).toBe(
                    `[manual](${inMarkdown(manualHref)})`
                    + ` [appendix](${inMarkdown(importedAppendixHref)}&page=4&heading=h2)`
                    + ` [outside](${inMarkdown(outsideHref)})`
                    + ` [[${importedManual?.noteId}?page=3&heading=${bound}]]`);
            }
        });
    });

    describe("exportToZip with excludeProtected", () => {
        const SECRET_TITLE = "ProtectedExportSecretTitle";
        const SECRET_CONTENT = "ProtectedExportSecretContent";
        const SECRET_ATTACHMENT_TITLE = "ProtectedExportSecretAttachment";
        const SECRET_ATTACHMENT_CONTENT = "ProtectedExportSecretAttachmentContent";
        const SECRETS = [ SECRET_TITLE, SECRET_CONTENT, SECRET_ATTACHMENT_TITLE, SECRET_ATTACHMENT_CONTENT ];
        const FORMATS = [ "html", "markdown", "share" ] as const;
        // Share pages read titles from becca in the share-theme page model, so ETAPI refuses a
        // share export of a subtree with a protected note instead.
        const EXCLUDING_FORMATS = [ "html", "markdown" ] as const;

        let host: BNote;
        let secret: BNote;

        // The protected session stays open for the whole block: that is the state in which
        // becca holds the decrypted title and `getContent()` decrypts.
        beforeAll(() => {
            protectedSessionService.setDataKey(encodeUtf8("0123456789abcdef"));
            ({ note: host } = createNote("root", { title: "ProtectedExportHost", content: "<p>host body</p>" }));
            ({ note: secret } = createNote(host.noteId, {
                title: SECRET_TITLE,
                content: `<p>${SECRET_CONTENT}</p>`,
                isProtected: true
            }));
            getContext().init(() => secret.saveAttachment({
                role: "file", mime: "text/plain", title: SECRET_ATTACHMENT_TITLE, content: SECRET_ATTACHMENT_CONTENT
            }));
            createNote(secret.noteId, { title: "ProtectedExportPlainChild", content: "<p>plain child body</p>" });
        });

        afterAll(() => protectedSessionService.resetDataKey());

        function findSecrets(entries: Record<string, Buffer>, res: FakeResponse) {
            const haystacks = [
                ...Object.keys(entries),
                ...Object.values(entries).map((buffer) => buffer.toString("utf-8")),
                ...Object.values(res.headers)
            ];
            return SECRETS.filter((s) => haystacks.some((haystack) => haystack.includes(s)));
        }

        it.each(FORMATS)("includes protected content without the option (%s)", async (format) => {
            const { entries, res } = await exportSubtree(host.getParentBranches()[0], format);

            expect(findSecrets(entries, res)).toEqual(SECRETS);
        });

        it.each(EXCLUDING_FORMATS)("leaves a protected descendant's title, content and attachments out (%s)", async (format) => {
            const { entries, res } = await exportSubtree(host.getParentBranches()[0], format, { excludeProtected: true });

            expect(findSecrets(entries, res)).toEqual([]);
            const secretMeta = parseMeta(entries).files[0].children?.find((c) => c.noteId === secret.noteId);
            expect(secretMeta).toMatchObject({ title: "[protected]", attachments: [] });
            expect(secretMeta?.dataFileName).toBeUndefined();
            // Notes around the protected one keep their content.
            const allContent = Object.values(entries).map((buffer) => buffer.toString("utf-8")).join("\n");
            expect(allContent).toContain("host body");
            expect(allContent).toContain("plain child body");
        });

        it("leaves a link to a protected note it leaves out unresolved", async () => {
            const { note: holder } = createNote("root", { title: "ProtectedLinkHolder", content: "" });
            const { note: leaf } = createNote(holder.noteId, {
                title: "ProtectedLeaf", content: "<p>leaf</p>", isProtected: true
            });
            const { note: linker } = createNote(holder.noteId, {
                title: "ProtectedLinker", content: `<p><a href="#root/${leaf.noteId}">leaf</a></p>`
            });

            const { entries } = await exportSubtree(holder.getParentBranches()[0], "html", { excludeProtected: true });
            const linkerMeta = parseMeta(entries).files[0].children?.find((c) => c.noteId === linker.noteId);

            expect(entries[`ProtectedLinkHolder/${linkerMeta?.dataFileName}`]?.toString("utf-8")).toContain(`href="#root/${leaf.noteId}"`);
        });

        it.each(EXCLUDING_FORMATS)("leaves a protected export root's title and content out (%s)", async (format) => {
            const { entries, res } = await exportSubtree(secret.getParentBranches()[0], format, { excludeProtected: true });

            expect(findSecrets(entries, res)).toEqual([]);
            expect(res.headers["Content-Disposition"]).toContain("protected");
        });
    });

    describe("exportToZipFile", () => {
        let tempDir: string;

        beforeAll(() => {
            tempDir = mkdtempSync(join(tmpdir(), "trilium-zip-export-"));
        });

        it("writes a valid, readable zip archive to the given path", async () => {
            const { note } = createNote("root", { title: "FileExport", content: "<p>to file</p>" });
            const zipPath = join(tempDir, `export-${note.noteId}.zip`);

            await getContext().init(() => zip.exportToZipFile(note.noteId, "html", zipPath));

            const buffer = readFileSync(zipPath);
            const entries = await readArchive(buffer);
            const rootMeta = parseMeta(entries).files[0];

            expect(rootMeta.noteId).toBe(note.noteId);
            expect(entries[rootMeta.dataFileName!].toString("utf-8")).toContain("to file");

            rmSync(zipPath, { force: true });
        });

        it("throws a ValidationError for a non-existent note", async () => {
            await expect(
                getContext().init(() => zip.exportToZipFile("missingNoteId123", "html", join(tempDir, "never.zip")))
            ).rejects.toThrow(/not found/);
        });
    });

    describe("exportBranchToZipFile", () => {
        let tempDir: string;

        beforeAll(() => {
            tempDir = mkdtempSync(join(tmpdir(), "trilium-zip-branch-export-"));
        });

        it("streams a subtree export for the given branch to a file path", async () => {
            const { note, branch } = createNote("root", { title: "BranchFileExport", content: "<p>branch to file</p>" });
            const zipPath = join(tempDir, `branch-export-${note.noteId}.zip`);
            const { branchId } = branch;
            if (!branchId) {
                throw new Error("branch was not saved");
            }

            await getContext().init(() =>
                zip.exportBranchToZipFile(branchId, "html", zipPath, "no-progress-reporting")
            );

            const buffer = readFileSync(zipPath);
            const entries = await readArchive(buffer);
            const rootMeta = parseMeta(entries).files[0];

            expect(rootMeta.noteId).toBe(note.noteId);
            const dataFileName = rootMeta.dataFileName ?? "";
            expect(entries[dataFileName].toString("utf-8")).toContain("branch to file");

            rmSync(zipPath, { force: true });
        });

        it("throws a ValidationError for a non-existent branch", async () => {
            await expect(
                getContext().init(() =>
                    zip.exportBranchToZipFile("missingBranch123", "html", join(tempDir, "never.zip"), "no-progress-reporting")
                )
            ).rejects.toThrow(/not found/);
        });

        it("reports the error to the task context and rethrows when the export itself fails", async () => {
            const { note, branch } = createNote("root", { title: "BranchExportFails", content: "<p>x</p>" });
            getContext().init(() => note.addLabel("excludeFromExport"));
            const { branchId } = branch;
            if (!branchId) {
                throw new Error("branch was not saved");
            }

            await expect(
                getContext().init(() =>
                    zip.exportBranchToZipFile(branchId, "html", join(tempDir, "failed.zip"), "no-progress-reporting")
                )
            ).rejects.toThrow("Unable to create root meta.");
        });
    });
});

describe("shouldStoreUncompressed", () => {
    it("stores already-compressed payloads uncompressed", () => {
        for (const mime of [
            "image/jpeg", "image/png", "image/gif", "image/webp", "image/avif",
            "video/mp4", "video/webm", "audio/mpeg", "audio/ogg",
            "application/pdf", "application/zip", "application/gzip",
            "application/x-7z-compressed", "font/woff2",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // docx
            "application/vnd.oasis.opendocument.spreadsheet", // ods
            "application/epub+zip"
        ]) {
            expect(shouldStoreUncompressed(mime), mime).toBe(true);
        }
    });

    it("compresses text and other deflate-friendly payloads", () => {
        for (const mime of [
            "text/html", "text/plain", "text/markdown", "application/json",
            "application/xml", "application/javascript",
            "image/svg+xml", "image/bmp", "image/x-icon", "image/tiff",
            "audio/wav", "audio/x-wav", "audio/aiff"
        ]) {
            expect(shouldStoreUncompressed(mime), mime).toBe(false);
        }
    });

    it("normalizes case and ignores parameters, and treats missing mime as compressible", () => {
        expect(shouldStoreUncompressed("IMAGE/JPEG")).toBe(true);
        expect(shouldStoreUncompressed("image/png; charset=binary")).toBe(true);
        expect(shouldStoreUncompressed("  text/html ; charset=utf-8 ")).toBe(false);
        expect(shouldStoreUncompressed(undefined)).toBe(false);
        expect(shouldStoreUncompressed(null)).toBe(false);
        expect(shouldStoreUncompressed("")).toBe(false);
    });
});

describe.skipIf(isBrowserRuntime)("zip export edge cases (real DB)", () => {
    let platformFactory: ZipExportProviderFactory;
    beforeAll(async () => {
        sql_init.initializeDb();
        await sql_init.dbReady;
        platformFactory = getZipExportProviderFactory();
        const noAssets = { files: new Map(), readBuiltinFont: () => undefined };
        initZipExportProviderFactory(async (format, data) => (format === "share"
            ? new ShareThemeExportProvider(data, noAssets)
            : platformFactory(format, data)));
    });

    afterAll(() => initZipExportProviderFactory(platformFactory));

    /** The text of the exported data file of `noteId`, wherever in the archive it was written. */
    function fileOf(entries: Record<string, Buffer>, noteId: string) {
        const find = (meta: NoteMetaFile["files"][number]): string | undefined => meta.noteId === noteId
            ? meta.dataFileName
            : (meta.children ?? []).map(find).find((name) => name);
        const dataFileName = find(parseMeta(entries).files[0]) ?? "\0";
        const entryName = Object.keys(entries).find((name) => name.endsWith(dataFileName));
        return entries[entryName ?? ""]?.toString("utf-8") ?? "";
    }

    it("names the archive and the root's data file after the prefix of the exported branch", async () => {
        const { note, branch } = createNote("root", { title: "PrefixedRoot", content: "<p>x</p>" });
        getContext().init(() => {
            branch.prefix = "Pre";
            branch.save();
        });

        const { res, entries } = await exportSubtree(note.getParentBranches()[0], "html");

        expect(res.headers["Content-Disposition"]).toContain(encodeURIComponent("Pre - PrefixedRoot.zip"));
        expect(parseMeta(entries).files[0].dataFileName).toBe("Pre - PrefixedRoot.html");
    });

    it("names the raw file of a share export after the title, the mime or a generic name", async () => {
        const bytes = new Uint8Array([ 1, 2, 3 ]);
        const { note: host } = createNote("root", { title: "RawNamesHost", content: "" });
        const notes = [
            createNote(host.noteId, { title: "report.pdf", type: "file", mime: "application/pdf" }).note,
            createNote(host.noteId, { title: "Blob", type: "file", mime: "application/x-unheard-of" }).note,
            createNote(host.noteId, { title: "///", type: "file", mime: "application/pdf" }).note
        ];
        getContext().init(() => {
            for (const note of notes) note.setContent(bytes);
        });

        const { entries } = await exportSubtree(host.getParentBranches()[0], "share");

        for (const raw of [ "report.pdf", "Blob.dat", "note.pdf" ]) {
            expect([ ...entries[raw] ?? [] ], raw).toEqual([ ...bytes ]);
        }
    });

    it("writes a clone of a Markdown export as a Markdown file", async () => {
        const { note: parent } = createNote("root", { title: "MdCloneHolder", content: "" });
        const { note: folderA } = createNote(parent.noteId, { title: "MdFolderA", content: "" });
        const { note: folderB } = createNote(parent.noteId, { title: "MdFolderB", content: "" });
        const { note: original } = createNote(folderA.noteId, { title: "MdOriginal", content: "<p>orig</p>" });
        const cloningService = (await import("../cloning.js")).default;
        getContext().init(() => cloningService.cloneNoteToParentNote(original.noteId, folderB.noteId));

        const { entries } = await exportSubtree(parent.getParentBranches()[0], "markdown");
        const folderBMeta = parseMeta(entries).files[0].children?.find((c) => c.noteId === folderB.noteId);
        const clone = folderBMeta?.children?.[0];

        expect(clone).toMatchObject({ isClone: true, format: "markdown" });
        expect(clone?.dataFileName).toMatch(/\.clone\.md$/);
    });

    it("links a note without content to its directory, and leaves references out of the export alone", async () => {
        const { note: outside } = createNote("root", { title: "EdgeOutside", content: "<p>out</p>" });
        const { note: parent } = createNote("root", { title: "EdgeParent", content: "" });
        const { note: folder } = createNote(parent.noteId, { title: "EdgeFolder", content: "" });
        createNote(folder.noteId, { title: "EdgeLeaf", content: "<p>leaf</p>" });
        const { note: source } = createNote(parent.noteId, {
            title: "EdgeSource",
            content: `<p><a href="#root/${folder.noteId}">folder</a></p>`
                + `<p><img src="api/images/${outside.noteId}/out.png"></p>`
                + `<p><img src="api/attachments/missingAtt02/image/x.png"></p>`
                + `<p><img src="api/notes/${outside.noteId}/download"></p>`
        });

        const { entries } = await exportSubtree(parent.getParentBranches()[0], "html");
        const html = fileOf(entries, source.noteId);
        expect(html).toContain(`href="EdgeFolder"`);
        expect(html).toContain(`src="api/images/${outside.noteId}/out.png"`);
        expect(html).toContain(`src="api/attachments/missingAtt02/image/x.png"`);

        const { entries: shared } = await exportSubtree(parent.getParentBranches()[0], "share");
        expect(fileOf(shared, source.noteId)).toContain(`src="api/notes/${outside.noteId}/download"`);
    });

    it("keeps relations to the root and to named notes, which exist in every instance", async () => {
        const { note } = createNote("root", { title: "NamedRelations", content: "<p>x</p>" });
        getContext().init(() => {
            note.addRelation("toRoot", "root");
            note.addRelation("toHidden", "_hidden");
        });

        const { entries } = await exportSubtree(note.getParentBranches()[0], "html");
        const relations = parseMeta(entries).files[0].attributes?.filter((a) => a.type === "relation");

        expect(relations?.map((a) => [ a.name, a.value ])).toEqual([ [ "toRoot", "root" ], [ "toHidden", "_hidden" ] ]);
    });

    it("leaves out an asset of a virtual note that cannot be read", async () => {
        registerVirtualNoteProvider({
            namespace: "_vnull",
            parentNoteId: "_hidden",
            getSubtree: () => [ { id: "_vnullPage", title: "Null asset page", type: "text" } ],
            getContent: () => `<p><img src="assets/v1/vnull/gone.png"></p>`,
            getAssets: () => [
                { id: "_vnullPage_a1", url: "assets/v1/vnull/gone.png", title: "gone.png", mime: "image/png", getContent: async () => null }
            ]
        });

        try {
            getContext().init(() => becca_loader.load());
            const { entries } = await exportSubtree(becca.getBranchOrThrow("_hidden__vnullPage"), "html");

            const attachmentFile = parseMeta(entries).files[0].attachments?.[0]?.dataFileName;
            expect(attachmentFile).toBeDefined();
            expect(entries[attachmentFile ?? ""]).toBeUndefined();
        } finally {
            unregisterVirtualNoteProvider("_vnull");
            getContext().init(() => becca_loader.load());
        }
    });

    it("rewrites links with the function the options provide", async () => {
        const { note } = createNote("root", { title: "CustomRewrite", content: "<p>original</p>" });

        const { entries } = await exportSubtree(note.getParentBranches()[0], "html", {
            customRewriteLinks: (rewriteLinks) => (content, meta) => rewriteLinks(content, meta).replace("original", "rewritten")
        });

        expect(fileOf(entries, note.noteId)).toContain("rewritten");
    });

    it("reports a failure that is not an Error by its value", async () => {
        const { branch } = createNote("root", { title: "ThrowsString", content: "<p>x</p>" });
        const previous = getZipExportProviderFactory();
        initZipExportProviderFactory(async () => {
            throw "provider unavailable";
        });
        const TaskContext = (await import("../task_context.js")).default;
        const reportError = vi.spyOn(TaskContext.prototype, "reportError");
        const fileStream = vi.spyOn(getZipProvider(), "createFileStream")
            .mockReturnValue({ destination: new PassThrough(), waitForFinish: async () => {} });

        try {
            await expect(getContext().init(() =>
                zip.exportBranchToZipFile(branch.branchId ?? "", "html", "unused.zip", "zip-string-failure")
            )).rejects.toBe("provider unavailable");
            expect(reportError).toHaveBeenCalledWith("Export failed with error: provider unavailable");
        } finally {
            reportError.mockRestore();
            fileStream.mockRestore();
            initZipExportProviderFactory(previous);
        }
    });
});
