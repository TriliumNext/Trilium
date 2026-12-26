import { DOCX_MIME } from "@triliumnext/commons";
import type { Response } from "../../http_interface";

import becca from "../../becca/becca.js";
import type BBranch from "../../becca/entities/bbranch.js";
import type BNote from "../../becca/entities/bnote.js";
import { ValidationError } from "../../errors.js";
import { getPluginNoteTypeExtension } from "../plugins.js";
import type TaskContext from "../task_context.js";
import { escapeHtml, getContentDisposition, getNoteFileExtension } from "../utils/index.js";
import { renderTextNoteToDocx } from "./docx.js";
import { formatHtml } from "./format_html.js";
import mdService from "./markdown.js";
import { stripListItemIds } from "./strip_list_item_ids.js";
import { ExportFormat } from "../../meta.js";
import { encodeBase64 } from "../utils/binary.js";
import { getVirtualNoteAssets, type VirtualNoteAsset } from "../virtual_notes.js";

export type SingleExportFormat = "html" | "markdown" | "docx";

async function exportSingleNote(taskContext: TaskContext<"export">, branch: BBranch, format: SingleExportFormat, res: Response) {
    const note = branch.getNote();

    // These are thrown rather than returned: the export route writes straight to `res` and has no
    // result handler, so a returned [status, body] tuple was silently dropped and the request was
    // left unanswered. Throwing reaches the route's catch, which both answers the request and
    // reports the failure to the task context (i.e. to the client's export progress UI).
    if (REFUSED_NOTE_TYPES.includes(note.type)) {
        throw new ValidationError(`Note type '${note.type}' cannot be exported as single file.`);
    }

    if (format !== "html" && format !== "markdown" && format !== "docx") {
        throw new ValidationError(`Unrecognized format '${format}'`);
    }

    if (format === "docx" && note.type !== "text") {
        throw new ValidationError(`Note type '${note.type}' cannot be exported as a Word document.`);
    }

    let content = note.getContent();
    if (note.isVirtual && typeof content === "string") {
        content = await inlineVirtualAssets(content, getVirtualNoteAssets(note.noteId));
    }

    if (format === "docx") {
        if (typeof content !== "string") {
            throw new Error("Unsupported content type for export.");
        }

        const payload = await renderTextNoteToDocx(note, content);
        res.setHeader("Content-Disposition", getContentDisposition(`${note.title}.docx`));
        res.setHeader("Content-Type", DOCX_MIME);
        res.send(payload);

        taskContext.increaseProgressCount();
        taskContext.taskSucceeded(null);
        return;
    }

    const { payload, extension, mime } = mapByNoteType(note, content, format);
    const fileName = `${note.title}.${extension}`;

    res.setHeader("Content-Disposition", getContentDisposition(fileName));
    res.setHeader("Content-Type", `${mime}; charset=UTF-8`);

    res.send(payload);

    taskContext.increaseProgressCount();
    taskContext.taskSucceeded(null);
}

export function mapByNoteType(note: BNote, content: string | Uint8Array, format: ExportFormat) {
    let payload, extension, mime;

    if (typeof content !== "string") {
        throw new Error("Unsupported content type for export.");
    }

    if (note.type === "text") {
        // Drop CKEditor's editor-only per-list-item bookkeeping from both HTML and Markdown output.
        content = stripListItemIds(content);

        // A single-file export carries its pictures inside the file, whatever the format.
        content = inlineImages(content);

        if (format === "html") {
            content = inlineAttachmentLinks(content);

            if (!content.toLowerCase().includes("<html")) {
                content = `<html><head><meta charset="utf-8"></head><body>${content}</body></html>`;
            }

            payload = formatHtml(content);

            extension = "html";
            mime = "text/html";
        } else {
            payload = mdService.toMarkdown(content, { blockIds: "markers" });
            extension = "md";
            mime = "text/x-markdown";
        }
    } else {
        // Any other note type is its stored content as it is; a type without a format of its own
        // is a `.dat` file rather than a zero-byte `.undefined`.
        payload = content;
        extension = getNoteFileExtension(note.type, note.mime)
            ?? (note.type === "plugin" ? getPluginNoteTypeExtension(note.mime) : undefined) ?? "dat";
        mime = RAW_EXPORT_MIMES[note.type] ?? (note.mime || "application/octet-stream");
    }

    return { payload, extension, mime };
}

/**
 * The note types the export menu downloads or draws instead (their file, pictures or formats), or
 * which have no content of their own to export.
 */
const REFUSED_NOTE_TYPES: string[] = [
    "image", "file", "code", "mindMap", "mermaid", "canvas", "spreadsheet", "relationMap", "noteMap",
    "render", "book", "webView", "llmChat", "search"
];

/** The Content-Type of the note types whose stored content is exported in a format of its own. */
const RAW_EXPORT_MIMES: Partial<Record<string, string>> = {
    canvas: "application/json",
    mermaid: "text/vnd.mermaid",
    spreadsheet: "application/json",
    relationMap: "application/json",
    search: "application/json",
    mindMap: "application/json"
};

/**
 * Replaces the `api/images/<id>` and `api/attachments/<id>/image` references of the content with
 * base64 `data:` URIs, so the exported file shows its pictures outside this instance. A reference
 * that cannot be read as an image stays as it is.
 */
function inlineImages(content: string) {
    content = content.replace(/src="[^"]*api\/images\/([a-zA-Z0-9_]+)\/?[^"]+"/g, (match, noteId) => {
        const note = becca.getNote(noteId);
        if (!note || !note.mime.startsWith("image/")) {
            return match;
        }

        const base64Content = encodeBase64(note.getContent());
        const srcValue = `data:${note.mime};base64,${base64Content}`;

        return `src="${srcValue}"`;
    });

    // `data-image` and `data-favicon` are where link previews (section.link-embed,
    // span.link-mention) keep their two picture references; inlining them keeps the exported file
    // self-contained just like an <img> src.
    content = content.replace(/(src|data-image|data-favicon)="[^"]*api\/attachments\/([a-zA-Z0-9_]+)\/image\/?[^"]+"/g, (match, attrName, attachmentId) => {
        const attachment = becca.getAttachment(attachmentId);
        if (!attachment || !attachment.mime.startsWith("image/")) {
            return match;
        }

        const base64Content = encodeBase64(attachment.getContent());
        const srcValue = `data:${attachment.mime};base64,${base64Content}`;

        return `${attrName}="${srcValue}"`;
    });

    return content;
}

/**
 * Replaces the links to attachments in the content with downloadable base64 `data:` URIs, so the
 * exported HTML file carries the files it links to. A missing attachment keeps its link.
 */
function inlineAttachmentLinks(content: string) {
    content = content.replace(/href="[^"]*#root[^"]*attachmentId=([a-zA-Z0-9_]+)\/?"/g, (match, attachmentId) => {
        const attachment = becca.getAttachment(attachmentId);
        if (!attachment) {
            return match;
        }

        const base64Content = encodeBase64(attachment.getContent());
        const hrefValue = `data:${attachment.mime};base64,${base64Content}`;

        return `href="${hrefValue}" download="${escapeHtml(attachment.title)}"`;
    });

    return content;
}

/**
 * Replaces the URLs a virtual note's content points at with `data:` URIs, since those files exist
 * only behind the note's provider. An asset that cannot be read keeps its URL.
 */
async function inlineVirtualAssets(content: string, assets: VirtualNoteAsset[]) {
    for (const asset of assets) {
        const bytes = await asset.getContent();
        if (!bytes) {
            continue;
        }

        const dataUri = `data:${asset.mime};base64,${encodeBase64(bytes)}`;
        content = content
            .replaceAll(`src="${asset.url}"`, `src="${dataUri}"`)
            .replaceAll(`href="${asset.url}"`, `href="${dataUri}" download="${escapeHtml(asset.title)}"`);
    }

    return content;
}

export default {
    exportSingleNote
};
