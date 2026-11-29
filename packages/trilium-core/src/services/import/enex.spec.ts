import fs from "fs";
import { default as path, dirname } from "path";
import { fileURLToPath } from "url";
import { beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import type BNote from "../../becca/entities/bnote.js";
import { type ContentJobExecutor, initContentJobExecutor } from "../content_jobs/executor.js";
import { runContentJob } from "../content_jobs/jobs.js";
import { getContext } from "../context.js";
import { getLog } from "../log.js";
import noteService from "../notes.js";
import protectedSessionService from "../protected_session.js";
import sql_init from "../sql_init.js";
import TaskContext from "../task_context.js";
import { decodeUtf8, encodeUtf8 } from "../utils/binary.js";
import imageService from "../image.js";
import enex from "./enex.js";

const scriptDir = dirname(fileURLToPath(import.meta.url));

interface ImportOverrides {
    /** Upload name, when it should differ from the sample's file name (e.g. a non-`.enex` extension). */
    originalname?: string;
    /** Raw body, when the sample shouldn't be read from disk (e.g. to exercise the string-body path). */
    buffer?: string | Uint8Array;
    /** Import target, defaulting to `root`. */
    parentNote?: BNote;
    /** Import options, under a task of their own because `getInstance` caches by task id. */
    taskData?: Record<string, unknown>;
}

async function testImport(fileName: string, { originalname = fileName, buffer, parentNote, taskData }: ImportOverrides = {}) {
    const taskContext = taskData
        ? TaskContext.getInstance(`import-enex-${fileName}`, "importNotes", taskData)
        : TaskContext.getInstance("import-enex", "importNotes", {});
    const rootNote = parentNote ?? becca.getNoteOrThrow("root");

    const importedNote = await getContext().init(() =>
        enex.importEnex(taskContext, {
            originalname,
            mimetype: "application/enex+xml",
            buffer: buffer ?? fs.readFileSync(path.join(scriptDir, "samples", fileName))
        }, rootNote)
    );

    return { importedNote, rootNote, taskContext };
}

describe("importEnex", () => {
    beforeAll(async () => {
        sql_init.initializeDb();
        await sql_init.dbReady;
    });

    // Must stay the FIRST import in this file: the parser's note accumulator is module state, so it is only
    // empty (the state a stray pre-<note> element hits) before the first note of the process is parsed.
    it("ignores note-attributes, resources and tasks that appear before the first note", async () => {
        const { importedNote } = await testImport("Stray elements.enex");

        // The stray elements belong to no note, so they are dropped and the following note imports normally.
        const note = importedNote.getChildNotes().find(n => n.title === "After strays");
        if (!note) {
            throw new Error("'After strays' note was not imported");
        }
        expect(note.getOwnedAttributes()).toHaveLength(0);
        expect(note.getAttachments()).toHaveLength(0);
        expect(decodeUtf8(note.getContent())).toContain("Body");
    });

    it("imports non-image resources as attachments instead of child notes", async () => {
        const { importedNote } = await testImport("File with attachments.enex");

        // The root import note should contain the individual notes as children
        const test1 = importedNote.getChildNotes().find(n => n.title === "TEST1");
        expect(test1).toBeTruthy();

        // Non-image resources should be attachments, not child notes
        const childNotes = test1!.getChildNotes();
        expect(childNotes).toHaveLength(0);

        // Should have two file attachments
        const attachments = test1!.getAttachmentsByRole("file");
        expect(attachments).toHaveLength(2);

        const txt = attachments.find(a => a.title === "attachments1.txt");
        expect(txt).toBeTruthy();
        expect(txt!.mime).toBe("text/plain");
        expect(decodeUtf8(txt!.getContent())).toBe("111");

        const bin = attachments.find(a => a.title === "attachments2");
        expect(bin).toBeTruthy();
        expect(bin!.mime).toBe("application/octet-stream");
        expect(decodeUtf8(bin!.getContent())).toBe("222");

        // The note content should contain reference links to the attachments
        const content = decodeUtf8(test1!.getContent());
        expect(content).toContain(`class="reference-link" href="#root/${test1!.noteId}?viewMode=attachments&amp;attachmentId=${txt!.attachmentId}"`);
        expect(content).toContain(`class="reference-link" href="#root/${test1!.noteId}?viewMode=attachments&amp;attachmentId=${bin!.attachmentId}"`);
    });

    it("imports notes without attachments normally", async () => {
        const { importedNote } = await testImport("File with attachments.enex");

        const test2 = importedNote.getChildNotes().find(n => n.title === "TEST2");
        expect(test2).toBeTruthy();
        expect(test2!.getChildNotes()).toHaveLength(0);
        expect(test2!.getAttachmentsByRole("file")).toHaveLength(0);

        const test3 = importedNote.getChildNotes().find(n => n.title === "TEST3");
        expect(test3).toBeTruthy();
        expect(test3!.getChildNotes()).toHaveLength(0);
        expect(test3!.getAttachmentsByRole("file")).toHaveLength(0);
    });

    it("reports the note count as the task total so the client shows a progress bar", async () => {
        // setTotalCount drives the denominator of the progress bar; spy on the prototype before importing
        // since the call happens inside importEnex. It should match the number of imported notes.
        const setTotalCount = vi.spyOn(TaskContext.prototype, "setTotalCount");
        try {
            const { importedNote } = await testImport("File with attachments.enex");

            const noteCount = importedNote.getChildNotes().length;
            expect(noteCount).toBeGreaterThan(0);
            expect(setTotalCount).toHaveBeenCalledWith(noteCount);
        } finally {
            setTotalCount.mockRestore();
        }
    });

    it("converts Evernote's rich blocks (code, math, mermaid, tasks, callouts, toggles, checkboxes)", async () => {
        const { importedNote } = await testImport("Formatting.enex");

        const note = importedNote.getChildNotes().find(n => n.title === "Formatting");
        if (!note) {
            throw new Error("'Formatting' note was not imported");
        }
        const content = decodeUtf8(note.getContent());

        // Code block, with the syntax language preserved as a CKEditor mime class.
        expect(content).toContain(`<pre><code class="language-text-x-csrc">`);
        expect(content).toContain("void main() {");

        // Math equation (formula block) → CKEditor display-math span.
        expect(content).toContain(`<span class="math-tex">\\[e=mc^2\\]</span>`);

        // Inline mermaid → language-mermaid code block.
        expect(content).toContain(`<pre><code class="language-mermaid">`);
        expect(content).toContain("graph TD");

        // Tasks → a to-do list (both tasks are "open", so unchecked; titles trimmed).
        expect(content).toContain(`<span class="todo-list__label__description">Task</span>`);
        expect(content).toContain(`<span class="todo-list__label__description">Another task</span>`);
        // The "Content not supported" task placeholder must not survive.
        expect(content).not.toContain("Content not supported");

        // Callouts → admonitions: the default light-bulb maps to "tip", a custom emoji to "note" (emoji kept).
        expect(content).toContain(`<aside class="admonition tip">`);
        expect(content).toContain(`<aside class="admonition note">`);
        expect(content).toContain("🤖");

        // Toggle → Trilium collapsible.
        expect(content).toContain(`<details class="trilium-collapsible">`);
        expect(content).toContain("Toggle goes here");

        // Checkboxes → a nested to-do list with proper checked state.
        expect(content).toContain(`<ul class="todo-list">`);
        expect(content).toContain(`<span class="todo-list__label__description">Checkbox</span>`);
        expect(content).toContain(`<span class="todo-list__label__description">Sub</span>`);
        expect(content).toContain(`checked="checked"`);
        expect(content).toContain(`<span class="todo-list__label__description">Checked</span>`);

        // The Evernote `--en-*` style markers must not leak into the imported note.
        expect(content).not.toContain("--en-");
    });

    it("converts Evernote internal note links into Trilium reference links, leaving external links intact", async () => {
        const { importedNote } = await testImport("Internal links.enex");

        const first = importedNote.getChildNotes().find(n => n.title === "First Note");
        const second = importedNote.getChildNotes().find(n => n.title === "Second Note");
        if (!first || !second) {
            throw new Error("cross-linked notes were not imported");
        }

        const firstContent = decodeUtf8(first.getContent());
        // The internal link is resolved (by the inline-richlink's text = target title) to a reference link.
        expect(firstContent).toContain(`href="#root/${second.noteId}"`);
        expect(firstContent).toContain(`class="reference-link"`);
        expect(firstContent).not.toContain("evernote://");
        // The external link is left untouched.
        expect(firstContent).toContain(`href="http://triliumnotes.org"`);

        // The reverse link resolves too.
        const secondContent = decodeUtf8(second.getContent());
        expect(secondContent).toContain(`href="#root/${first.noteId}"`);

        // An internalLink relation is created so backlinks/the link map work.
        expect(first.getRelations("internalLink").some(r => r.value === second.noteId)).toBe(true);
    });

    it("leaves a link to a duplicated title unresolved (avoids guessing the wrong same-named note)", async () => {
        const { importedNote } = await testImport("Duplicate titles.enex");

        const linker = importedNote.getChildNotes().find(n => n.title === "Linker");
        const target = importedNote.getChildNotes().find(n => n.title === "Target");
        if (!linker || !target) {
            throw new Error("duplicate-title sample notes were not imported");
        }
        const content = decodeUtf8(linker.getContent());

        // "Dup" is shared by two imported notes, so the link is ambiguous and kept as the original link.
        expect(content).toContain(`href="evernote://view-note/dddddddd-dddd-dddd-dddd-dddddddddddd"`);
        // A uniquely-titled target still resolves to a reference link.
        expect(content).toContain(`href="#root/${target.noteId}"`);

        // No internalLink relation is created toward either ambiguous "Dup" note.
        const dupIds = importedNote.getChildNotes().filter(n => n.title === "Dup").map(n => n.noteId);
        expect(linker.getRelations("internalLink").some(r => dupIds.includes(r.value))).toBe(false);
    });

    it("resolves an internal link to a note whose title has surrounding whitespace", async () => {
        const { importedNote } = await testImport("Internal links whitespace.enex");

        const linker = importedNote.getChildNotes().find(n => n.title === "Linker");
        // The target's exported title is padded (" Padded Note "); match it trim-insensitively.
        const padded = importedNote.getChildNotes().find(n => n.title.trim() === "Padded Note");
        if (!linker || !padded) {
            throw new Error("whitespace-title sample notes were not imported");
        }
        const content = decodeUtf8(linker.getContent());

        // The link text ("Padded Note") is matched against the padded title after trimming both sides,
        // so it still resolves to a reference link rather than being left as the raw evernote:// link.
        expect(content).toContain(`href="#root/${padded.noteId}"`);
        expect(content).toContain(`class="reference-link"`);
        expect(content).not.toContain("evernote://");
        // The backlink relation is created too.
        expect(linker.getRelations("internalLink").some(r => r.value === padded.noteId)).toBe(true);
    });

    it("imports note metadata (source-url, tags) as labels and appends an unreferenced image resource", async () => {
        const { importedNote } = await testImport("Note metadata.enex");

        const note = importedNote.getChildNotes().find(n => n.title === "Metadata Note");
        if (!note) {
            throw new Error("'Metadata Note' note was not imported");
        }

        // A note-attributes source-url becomes a "pageUrl" label; each tag becomes an empty label.
        expect(note.getLabelValue("pageUrl")).toBe("https://triliumnotes.org/page");
        expect(note.getOwnedAttributes("label").map(a => a.name)).toEqual(expect.arrayContaining(["pageUrl", "important", "archive"]));

        // The image resource isn't referenced by an <en-media> in the body, so it's appended as an attachment
        // rather than dropped; the empty (data-less) resource is skipped without failing the import.
        const content = decodeUtf8(note.getContent());
        expect(content).toContain("<img");
        // The data-less "empty.bin" resource contributes no attachment.
        expect(note.getAttachmentsByRole("file").some(a => a.title === "empty.bin")).toBe(false);
    });

    it("falls back to a file attachment when saving an image resource throws", async () => {
        // If image processing fails (e.g. a corrupt image), the resource is preserved as a plain file
        // attachment rather than being lost.
        const saveImage = vi.spyOn(imageService, "saveImageToAttachment").mockImplementation(() => {
            throw new Error("simulated image processing failure");
        });
        try {
            const { importedNote } = await testImport("Note metadata.enex");
            const note = importedNote.getChildNotes().find(n => n.title === "Metadata Note");
            if (!note) {
                throw new Error("'Metadata Note' note was not imported");
            }
            // The image couldn't be saved as an image, so it lands as a role:"file" attachment instead.
            expect(note.getAttachmentsByRole("file").map(a => a.title)).toContain("orphan.png");
        } finally {
            saveImage.mockRestore();
        }
    });

    it("converts legacy <en-todo> checkboxes into a real todo-list, not literal ballot boxes", async () => {
        const { importedNote } = await testImport("Legacy checkboxes.enex");

        const note = importedNote.getChildNotes().find(n => n.title === "Ideas");
        if (!note) {
            throw new Error("'Ideas' note was not imported");
        }
        const content = decodeUtf8(note.getContent());

        // Rendered as an actual CKEditor todo-list, not the old literal ☐/☑ characters.
        expect(content).toContain(`<ul class="todo-list">`);
        expect(content).not.toContain("☐");
        expect(content).not.toContain("☑");

        expect(content).toContain(`<span class="todo-list__label__description">Write tests</span>`);
        expect(content).toContain(`<span class="todo-list__label__description">Ship <i>it</i></span>`);
        expect(content).toContain(`<span class="todo-list__label__description">Investigate bug</span>`);
        // The checked item ("Investigate bug") carries the checked state.
        expect(content).toContain(`checked="checked"`);
    });

    it("imports a note without an <en-note> wrapper, a creation date or a resource mime", async () => {
        const { importedNote } = await testImport("Bare note.enex");

        const note = importedNote.getChildNotes().find(n => n.title === "Bare");
        if (!note) {
            throw new Error("'Bare' note was not imported");
        }

        // The body is taken as-is when the ENML wrapper tags are missing.
        expect(decodeUtf8(note.getContent())).toContain("No en-note wrapper");

        // A resource without a <mime> falls back to a binary attachment, and without a <file-name> it keeps
        // the generic "resource" title.
        expect(note.getAttachmentsByRole("file").map(a => ({ title: a.title, mime: a.mime }))).toEqual([
            { title: "resource", mime: "application/octet-stream" }
        ]);

        // With no <created>/<updated> the note keeps the date it was created with, for both timestamps.
        expect(note.utcDateModified).toBe(note.utcDateCreated);
    });

    it("disables dangerous tags and note attributes when safeImport is on", async () => {
        const buffer = `<?xml version="1.0" encoding="UTF-8"?>
<en-export><note><title>Tagged</title><content><![CDATA[<en-note>x</en-note>]]></content>
<tag>widget</tag><tag>kept</tag><note-attributes><run>frontendStartup</run></note-attributes></note></en-export>`;
        const { importedNote } = await testImport("Dangerous.enex", { buffer, taskData: { safeImport: true } });

        const note = importedNote.getChildNotes().find(n => n.title === "Tagged");
        expect(note?.hasOwnedLabel("disabled:widget")).toBe(true);
        expect(note?.getOwnedLabelValue("disabled:run")).toBe("frontendStartup");
        expect(note?.hasOwnedLabel("widget")).toBe(false);
        expect(note?.hasOwnedLabel("run")).toBe(false);
        expect(note?.hasOwnedLabel("kept")).toBe(true);
    });

    it("keeps a non-.enex upload name as the root title and imports an export with no notes", async () => {
        // The body is handed over as a string (the browser/WASM upload path) rather than as bytes.
        const buffer = fs.readFileSync(path.join(scriptDir, "samples", "No notes.enex")).toString();
        const setTotalCount = vi.spyOn(TaskContext.prototype, "setTotalCount");
        try {
            const { importedNote } = await testImport("No notes.enex", { originalname: "Evernote export.xml", buffer });

            // Only a ".enex" suffix is stripped from the root title.
            expect(importedNote.title).toBe("Evernote export.xml");
            expect(importedNote.getChildNotes()).toHaveLength(0);
            // Without notes there is no denominator to report, so no progress total is set.
            expect(setTotalCount).not.toHaveBeenCalled();
        } finally {
            setTotalCount.mockRestore();
        }
    });

    it("rejects a note that carries no title", async () => {
        await expect(testImport("Missing title.enex")).rejects.toThrow("Missing title or content for note.");
    });

    it("logs a malformed XML fragment and resumes parsing the remaining notes", async () => {
        const logError = vi.spyOn(getLog(), "error");
        try {
            const { importedNote } = await testImport("Broken markup.enex");

            expect(logError).toHaveBeenCalled();
            // The parser is resumed after the error, so the well-formed note still imports.
            expect(importedNote.getChildNotes().map(n => n.title)).toContain("Recovered");
        } finally {
            logError.mockRestore();
        }
    });

    it("runs the content jobs of queued notes concurrently and saves the notes in document order", async () => {
        const titles = [ "First", "Second", "Third", "Fourth", "Fifth" ];
        const executor = delayedExecutor(3, (index) => (titles.length - index) * 10);
        initContentJobExecutor(executor);
        try {
            const parentNote = await createTarget("concurrent enex target");
            const { importedNote } = await testImport("Concurrent.enex", { buffer: enexOf(titles), parentNote });

            expect(executor.maxInFlight).toBeGreaterThanOrEqual(Math.min(3, titles.length));
            expect(executor.finished).not.toEqual([ ...executor.finished ].sort((a, b) => a - b));
            expect(importedNote.getChildNotes().map((n) => n.title)).toEqual(titles);
            expect(decodeUtf8(importedNote.getChildNotes()[4].getContent())).toContain("Body of Fifth");
        } finally {
            initContentJobExecutor();
        }
    });

    it("fails the import at the first failed content job without saving the notes after it", async () => {
        const titles = [ "First", "Second", "Third", "Fourth", "Fifth" ];
        const executor = delayedExecutor(3, () => 5, new Set([ 2, 3 ]));
        initContentJobExecutor(executor);
        const unhandled: unknown[] = [];
        const onUnhandled = (reason: unknown) => unhandled.push(reason);
        process.on("unhandledRejection", onUnhandled);
        try {
            const parentNote = await createTarget("failing enex target");

            await expect(testImport("Failing.enex", { buffer: enexOf(titles), parentNote })).rejects.toThrow("job 2 failed");
            await new Promise((resolve) => setTimeout(resolve, 50));

            const importedNote = parentNote.getChildNotes().find((n) => n.title === "Failing");
            expect(importedNote?.getChildNotes().map((n) => n.title)).toEqual([ "First", "Second" ]);
            expect(unhandled).toEqual([]);
        } finally {
            process.off("unhandledRejection", onUnhandled);
            initContentJobExecutor();
        }
    });

    it("stops parsing when a save fails while the parser waits for the queue to drain", async () => {
        const titles = Array.from({ length: 12 }, (_, index) => `Note ${index}`);
        // One job at a time lets four notes queue before the parser waits for a save.
        const executor = delayedExecutor(1, () => 5, new Set([ 0 ]));
        initContentJobExecutor(executor);
        try {
            const parentNote = await createTarget("stopped enex target");

            await expect(testImport("Stopped.enex", { buffer: enexOf(titles), parentNote }))
                .rejects.toThrow("job 0 failed");
            await new Promise((resolve) => setTimeout(resolve, 50));

            const importedNote = parentNote.getChildNotes().find((n) => n.title === "Stopped");
            expect(importedNote?.getChildNotes()).toEqual([]);
            // The parser stops at the failure instead of queueing the remaining notes.
            expect(executor.finished.length).toBeLessThan(titles.length);
        } finally {
            initContentJobExecutor();
        }
    });

    it("fails the import when starting a content job throws while parsing", async () => {
        initContentJobExecutor({
            run: () => {
                throw new Error("executor unavailable");
            }
        });
        try {
            const parentNote = await createTarget("throwing enex target");

            await expect(testImport("Throwing.enex", { buffer: enexOf([ "Only" ]), parentNote }))
                .rejects.toThrow("executor unavailable");
        } finally {
            initContentJobExecutor();
        }
    });

    it("looks for the end of a note spanning many chunks once", async () => {
        const body = "x".repeat(10 * 64 * 1024);
        const buffer = enexOf([ "Short", "Long", "Last" ]).replace("Body of Long", body);
        const indexOf = vi.spyOn(String.prototype, "indexOf");
        try {
            const parentNote = await createTarget("long enex target");
            const { importedNote } = await testImport("Long.enex", { buffer, parentNote });
            const noteEndSearches = indexOf.mock.calls
                .filter(([ search ]) => search === "</note>").length;
            indexOf.mockRestore();

            const titles = importedNote.getChildNotes().map((n) => n.title);
            expect(titles).toEqual([ "Short", "Long", "Last" ]);
            expect(decodeUtf8(importedNote.getChildNotes()[1].getContent())).toContain(body);
            // One search per note, plus the one that finds no further note.
            expect(noteEndSearches).toBeLessThanOrEqual(4);
        } finally {
            indexOf.mockRestore();
        }
    });

    it("marks the imported notes protected when the parent is protected and a session is available", async () => {
        // Protection propagates only via `parentNote.isProtected && isProtectedSessionAvailable()`, so both
        // a protected target and a data key are needed.
        protectedSessionService.setDataKey(encodeUtf8("0123456789abcdef")); // exactly 16 bytes
        try {
            const parentNote = await getContext().init(async () => noteService.createNewNote({
                parentNoteId: "root",
                title: "protected enex target",
                content: "",
                type: "text",
                mime: "text/html",
                isProtected: true
            }).note);

            const { importedNote } = await testImport("Legacy checkboxes.enex", { parentNote });

            expect(importedNote.isProtected).toBe(true);
            expect(importedNote.getChildNotes().every(n => n.isProtected)).toBe(true);
        } finally {
            protectedSessionService.resetDataKey();
        }
    });
}, 60_000);

interface DelayedExecutor extends ContentJobExecutor {
    maxInFlight: number;
    /** Start indexes of the jobs, in the order they finished. */
    finished: number[];
}

/**
 * Runs each `enexNoteContent` job after `delayFor(index)` milliseconds, where `index` counts the jobs
 * in the order they started, and rejects the jobs whose index is in `failing`.
 */
function delayedExecutor(concurrency: number, delayFor: (index: number) => number, failing = new Set<number>()): DelayedExecutor {
    let started = 0;
    let inFlight = 0;
    const executor: DelayedExecutor = {
        concurrency,
        maxInFlight: 0,
        finished: [],
        async run(job) {
            if (job.kind !== "enexNoteContent") {
                return runContentJob(job);
            }

            const index = started++;
            inFlight++;
            executor.maxInFlight = Math.max(executor.maxInFlight, inFlight);
            await new Promise((resolve) => setTimeout(resolve, delayFor(index)));
            inFlight--;
            executor.finished.push(index);
            if (failing.has(index)) {
                throw new Error(`job ${index} failed`);
            }
            return runContentJob(job);
        }
    };
    return executor;
}

function enexOf(titles: string[]) {
    const notes = titles.map((title) =>
        `<note><title>${title}</title><content><![CDATA[<en-note><div>Body of ${title}</div></en-note>]]></content><created>20200101T000000Z</created></note>`
    );
    return `<?xml version="1.0" encoding="UTF-8"?>\n<en-export>${notes.join("\n")}</en-export>`;
}

function createTarget(title: string) {
    return getContext().init(() => noteService.createNewNote({
        parentNoteId: "root",
        title,
        content: "",
        type: "text",
        mime: "text/html"
    }).note);
}
