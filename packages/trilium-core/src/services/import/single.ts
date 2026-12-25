import {
    CHAT_FILE_MIME, getAttachedFileMime, HANDWRITING_MIME, MIND_MAP_FILE_MIME, type NoteType,
    RELATION_MAP_FILE_MIME
} from "@triliumnext/commons";

import type BNote from "../../becca/entities/bnote.js";
import imageService from "../../services/image.js";
import noteService from "../../services/notes.js";
import { captureContentJobEnv } from "../content_jobs/env.js";
import { getContentJobExecutor } from "../content_jobs/executor.js";
import protectedSessionService from "../protected_session.js";
import type TaskContext from "../task_context.js";
import type { File } from "./common.js";
import { convertDrawing } from "./drawing.js";
import { extractFrontmatter } from "./frontmatter.js";
import mimeService from "./mime.js";
import importUtils, { addImportedAttribute } from "./utils.js";
import { getNoteTitle } from "../utils/index.js";
import { processStringOrBuffer, wrapStringOrBuffer } from "../utils/binary.js";
import { basename, extname } from "../utils/path.js";
import { getLog } from "../log.js";
import { getPluginNoteTypeOfFile } from "../plugins.js";

// MIME of an `.xlsx` upload (Office Open XML spreadsheet), as resolved by `mime-types`.
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
// MIME of a `.csv` upload, as resolved by `mime-types`.
const CSV_MIME = "text/csv";

/**
 * Imports one uploaded file as a note, then puts it through the same post-processing every other
 * importer runs (`zip.importZip` does it per created note).
 *
 * `createNewNote` deliberately does none of that itself, so without this step a single-file import
 * produced a note whose links were never scanned and whose pictures were never taken in hand — a
 * gap the single-file *export* makes plain, since it inlines every picture as base64 and this is
 * what unpacks them again.
 */
async function importSingleFile(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote) {
    const note = await importSingleFileAs(taskContext, file, parentNote);

    // The types the pass acts on at all, checked here rather than left to it: reading the content is
    // what costs, and an uploaded video or disk image would be pulled into memory in full only to be
    // handed to a step that returns immediately on seeing what type it is.
    if (note.type === "text" || note.type === "relationMap") {
        await noteService.asyncPostProcessContent(note, note.getContent());
    }

    return note;
}

async function importSingleFileAs(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote) {
    const mime = mimeService.getMime(file.originalname) || file.mimetype;

    if (taskContext?.data?.textImportedAsText) {
        if (mime === "text/html") {
            return importHtml(taskContext, file, parentNote);
        } else if (["text/markdown", "text/x-markdown", "text/mdx"].includes(mime)) {
            return importMarkdown(taskContext, file, parentNote);
        } else if (mime === "text/plain") {
            return importPlainText(taskContext, file, parentNote);
        }
    }

    // CSV/XLSX become editable spreadsheet notes unless the user opts out (then they fall through
    // to a plain file attachment), mirroring `textImportedAsText`/`codeImportedAsCode`.
    if (taskContext?.data?.spreadsheetImportedAsSpreadsheet) {
        if (mime === XLSX_MIME) {
            return importSpreadsheet(taskContext, file, parentNote);
        }

        if (mime === CSV_MIME) {
            return importSpreadsheetFromCsv(taskContext, file, parentNote);
        }
    }

    if (mime === "text/vnd.mermaid") {
        return importCustomType(taskContext, file, parentNote, "mermaid", mime);
    }

    // `.triliumsheet` is Trilium's native lossless spreadsheet format (see single-note export): the raw
    // Univer workbook JSON is re-imported verbatim, unlike `.xlsx`/`.csv` which are parsed into a workbook.
    if (mime === "text/x-spreadsheet") {
        return importCustomType(taskContext, file, parentNote, "spreadsheet", mime);
    }

    // `.triliummind` is the mind map as Trilium stores it, which the download writes.
    if (mime === MIND_MAP_FILE_MIME) {
        return importCustomType(taskContext, file, parentNote, "mindMap", "application/json");
    }

    // `.triliumrelmap` is the relation map as Trilium stores it, which the download writes.
    if (mime === RELATION_MAP_FILE_MIME) {
        return importCustomType(taskContext, file, parentNote, "relationMap", "application/json");
    }

    // `.triliumchat` is the AI chat as Trilium stores it, which the download writes.
    if (mime === CHAT_FILE_MIME) {
        return importCustomType(taskContext, file, parentNote, "llmChat", "application/json");
    }

    // `.triliumink` is the handwriting note as Trilium stores it, which the download writes.
    if (mime === HANDWRITING_MIME) {
        return importCustomType(taskContext, file, parentNote, "code", HANDWRITING_MIME);
    }

    if (taskContext?.data?.drawingImportedAsHandwriting) {
        const note = importDrawing(taskContext, file, parentNote);
        if (note) return note;
    }

    const pluginMime = getPluginNoteTypeOfFile(file.originalname);
    if (pluginMime) {
        // `getNoteTitle()` drops only the extensions it knows, and would drop one that precedes the plugin's.
        const fileName = basename(file.originalname.slice(0, -extname(file.originalname).length));
        const title = taskContext.data?.replaceUnderscoresWithSpaces ? fileName.replace(/_/g, " ").trim() : fileName;
        return importCustomType(taskContext, file, parentNote, "plugin", pluginMime, title);
    }

    if (taskContext?.data?.codeImportedAsCode && mimeService.getType(taskContext.data, mime) === "code") {
        return importCodeNote(taskContext, file, parentNote);
    }

    if (mime.startsWith("image/")) {
        return importImage(file, parentNote, taskContext);
    }

    return importFile(taskContext, file, parentNote);
}

function importImage(file: File, parentNote: BNote, taskContext: TaskContext<"importNotes">) {
    if (typeof file.buffer === "string") {
        throw new Error("Invalid file content for image.");
    }
    const { note } = imageService.saveImage(parentNote.noteId, file.buffer, file.originalname, !!taskContext.data?.shrinkImages);

    taskContext.increaseProgressCount();

    return note;
}

function importFile(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote) {
    const originalName = file.originalname;

    const mime = mimeService.getMime(originalName) || file.mimetype;
    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title: getNoteTitle(originalName, mime === "application/pdf", { mime }),
        // The content of a text file is stored as UTF-8, and an INI file can be UTF-16LE.
        content: mime === "text/x-ini" ? processStringOrBuffer(file.buffer) : file.buffer,
        isProtected: parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable(),
        type: "file",
        mime
    });

    note.addLabel("originalFileName", originalName);

    taskContext.increaseProgressCount();

    return note;
}

function importCodeNote(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote) {
    const title = getNoteTitle(file.originalname, !!taskContext.data?.replaceUnderscoresWithSpaces);
    const content = processStringOrBuffer(file.buffer);
    const detectedMime = mimeService.getMime(file.originalname) || file.mimetype;
    const mime = mimeService.normalizeMimeType(detectedMime);

    let type: NoteType = "code";
    if (file.originalname.endsWith(".excalidraw")) {
        type = "canvas";
    }

    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title,
        content,
        type,
        mime,
        isProtected: parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable()
    });

    taskContext.increaseProgressCount();

    return note;
}

function importCustomType(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote, type: NoteType, mime: string,
    title = getNoteTitle(file.originalname, !!taskContext.data?.replaceUnderscoresWithSpaces)) {
    const content = processStringOrBuffer(file.buffer);

    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title,
        content,
        type,
        mime,
        isProtected: parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable()
    });

    taskContext.increaseProgressCount();

    return note;
}

/**
 * Imports an RNote or Xournal++ document as a handwriting note, with its images as attachments of
 * the note. Returns `undefined` for another file, and for one that `convertDrawing()` cannot read
 * or that holds nothing a handwriting note can, which is then imported as a file.
 */
function importDrawing(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote) {
    const converted = convertDrawing(file.originalname, wrapStringOrBuffer(file.buffer));
    if (!converted) return undefined;

    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title: getNoteTitle(converted.name, !!taskContext.data?.replaceUnderscoresWithSpaces),
        content: converted.content,
        type: "code",
        mime: HANDWRITING_MIME,
        isProtected: parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable()
    });
    note.addLabel("originalFileName", file.originalname);

    if (converted.hasImages) {
        note.setContent(converted.saveAttachments(note, !!taskContext.data?.shrinkImages));
    }

    const skipped = Object.entries(converted.skipped).map(([ kind, count ]) => `${count} ${kind}`);
    if (skipped.length) {
        getLog().info(`Imported '${file.originalname}' without: ${skipped.join(", ")}`);
    }

    taskContext.increaseProgressCount();

    return note;
}

async function importSpreadsheet(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote) {
    // Dynamically import the exceljs-backed parser so exceljs only loads when an `.xlsx` is
    // actually imported, keeping it out of the core barrel (and the standalone/browser bundle).
    const { parseXlsxToWorkbook } = await import("@triliumnext/commons/src/lib/spreadsheet/parse_from_xlsx.js");
    /* v8 ignore next -- an uploaded .xlsx always arrives as bytes; only text formats arrive as strings */
    const buffer = typeof file.buffer === "string" ? Buffer.from(file.buffer) : file.buffer;
    const workbook = await parseXlsxToWorkbook(buffer);

    return createSpreadsheetNote(taskContext, file, parentNote, JSON.stringify(workbook));
}

async function importSpreadsheetFromCsv(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote) {
    const csv = processStringOrBuffer(file.buffer);
    const { parseCsvToWorkbook } = await import("@triliumnext/commons/src/lib/spreadsheet/parse_from_csv.js");
    const workbook = parseCsvToWorkbook(csv);

    return createSpreadsheetNote(taskContext, file, parentNote, JSON.stringify(workbook));
}

function createSpreadsheetNote(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote, content: string) {
    const title = getNoteTitle(file.originalname, !!taskContext.data?.replaceUnderscoresWithSpaces);

    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title,
        content,
        type: "spreadsheet",
        mime: "text/x-spreadsheet",
        isProtected: parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable()
    });

    note.addLabel("originalFileName", file.originalname);

    taskContext.increaseProgressCount();

    return note;
}

function importPlainText(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote) {
    const title = getNoteTitle(file.originalname, !!taskContext.data?.replaceUnderscoresWithSpaces);
    const plainTextContent = processStringOrBuffer(file.buffer);
    const htmlContent = convertTextToHtml(plainTextContent);

    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title,
        content: htmlContent,
        type: "text",
        mime: "text/html",
        isProtected: parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable()
    });

    taskContext.increaseProgressCount();

    return note;
}

function convertTextToHtml(text: string) {
    // 1: Plain Text Search
    text = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

    // 2: Line Breaks
    text = text.replace(/\r\n?|\n/g, "<br>");

    // 3: Paragraphs
    text = text.replace(/<br>\s*<br>/g, "</p><p>");

    // 4: Wrap in Paragraph Tags
    text = `<p>${text}</p>`;

    return text;
}

async function importMarkdown(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote) {
    // Decided before the first await: a protected session that closes during the conversions then
    // fails the save instead of storing the content unprotected.
    const isProtected = parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable();
    const title = getNoteTitle(file.originalname, !!taskContext.data?.replaceUnderscoresWithSpaces);

    const markdownContent = processStringOrBuffer(file.buffer);
    // YAML front matter (Obsidian/Jekyll/Hugo/…) is lifted into labels and stripped before rendering.
    const { body, attributes } = extractFrontmatter(markdownContent);
    const env = captureContentJobEnv();
    const executor = getContentJobExecutor();
    let htmlContent = await executor.run({ kind: "markdownToHtml", markdown: body, title, env });

    if (taskContext.data?.safeImport) {
        htmlContent = await executor.run({ kind: "sanitizeHtml", html: htmlContent, env });
    }

    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title,
        content: htmlContent,
        type: "text",
        mime: "text/html",
        isProtected
    });

    for (const attribute of attributes) {
        addImportedAttribute(note, "label", attribute.name, attribute.value, taskContext.data);
    }

    taskContext.increaseProgressCount();

    return note;
}

async function importHtml(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote) {
    // Decided before the first await: a protected session that closes during the conversions then
    // fails the save instead of storing the content unprotected.
    const isProtected = parentNote.isProtected && protectedSessionService.isProtectedSessionAvailable();
    let content = processStringOrBuffer(file.buffer);

    // Try to get title from HTML first, fall back to filename
    // We do this before sanitization since that turns all <h1>s into <h2>
    const htmlTitle = importUtils.extractHtmlTitle(content);
    const title = htmlTitle || getNoteTitle(file.originalname, !!taskContext.data?.replaceUnderscoresWithSpaces);

    content = importUtils.handleH1(content, title);

    if (taskContext?.data?.safeImport) {
        content = await getContentJobExecutor().run({ kind: "sanitizeHtml", html: content, env: captureContentJobEnv() });
    }

    const { note } = noteService.createNewNote({
        parentNoteId: parentNote.noteId,
        title,
        content,
        type: "text",
        mime: "text/html",
        isProtected
    });

    taskContext.increaseProgressCount();

    return note;
}

function importAttachment(taskContext: TaskContext<"importNotes">, file: File, parentNote: BNote) {
    const mime = getAttachedFileMime(
        file.originalname, mimeService.getMime(file.originalname) || file.mimetype
    );

    if (mime.startsWith("image/") && typeof file.buffer !== "string") {
        imageService.saveImageToAttachment(parentNote.noteId, file.buffer, file.originalname, taskContext.data?.shrinkImages);

        taskContext.increaseProgressCount();
    } else {
        parentNote.saveAttachment({
            title: file.originalname,
            content: file.buffer,
            role: "file",
            mime
        });

        taskContext.increaseProgressCount();
    }
}

export default {
    importSingleFile,
    importAttachment
};
