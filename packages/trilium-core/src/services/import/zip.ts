import {
    CANVAS_ATTACHMENT_MIME, getAttachmentEmbedHref, getDrawingPictureTitle,
    getImageAttachmentTitle, HANDWRITING_MIME, isHandwritingNote, isMarkdownMime, isNoteType, type NoteType
} from "@triliumnext/commons";
import {
    renderToHtml as renderMarkdownToHtml
} from "@triliumnext/commons/src/lib/markdown_renderer.js";
import { parse } from "node-html-parser";

import { basename, dirname } from "../utils/path.js";
import { getZipProvider, type ZipSource } from "../zip_provider.js";

import becca from "../../becca/becca.js";
import BAttachment from "../../becca/entities/battachment.js";
import BAttribute from "../../becca/entities/battribute.js";
import BBranch from "../../becca/entities/bbranch.js";
import type BNote from "../../becca/entities/bnote.js";
import * as cls from "../context.js";
import attributeService from "../../services/attributes.js";
import { getLog } from "../../services/log.js";
import noteService from "../../services/notes.js";
import { getNoteTitle, newEntityId, removeFileExtension, sanitizeAttributeName, unescapeHtml } from "../../services/utils/index.js";
import { decodeUtf8, processStringOrBuffer } from "../../services/utils/binary.js";
import protectedSessionService from "../protected_session.js";
import { getSql } from "../sql/index.js";
import type TaskContext from "../task_context.js";
import treeService from "../tree.js";
import { convertDrawing, type ConvertedDrawing, type DrawingPdf, findDrawingPdfPath } from "./drawing.js";
import mimeService from "./mime.js";
import samsungNotesImportService from "./samsung_notes/importer.js";
import { addImportedAttribute, importedAttributeName } from "./utils.js";
import { AttachmentMeta, AttributeMeta, NoteMeta } from "../../meta.js";
import { captureContentJobEnv } from "../content_jobs/env.js";
import { getContentJobExecutor } from "../content_jobs/executor.js";
import { getArchivedLinkSuffix, getLinkTargetParameters } from "../export/rewrite_links.js";
import { sanitizeHtml } from "../sanitizer.js";
import type { FrontmatterAttribute } from "./frontmatter.js";
import { prepareNoteText, type PrepareNoteTextInput, type PreparedNoteText } from "./note_text.js";

export { removeTriliumTags } from "./note_text.js";

// Source mimes that import as editable spreadsheet notes (parsed to Univer workbook JSON),
// mirroring the single-file importer. As resolved by `mime-types` from the entry extension.
const CSV_MIME = "text/csv";
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const SPREADSHEET_MIME = "text/x-spreadsheet";

// Source mimes rendered from Markdown to HTML on import.
const MARKDOWN_MIMES = ["text/markdown", "text/x-markdown", "text/mdx"];

// A note entry whose content has been read (and any async conversion already applied), ready for the
// synchronous saveNote() inside a batch transaction. `mimeOverride` is set when prepareEntry converted a
// raw spreadsheet so saveNote stores it as a spreadsheet instead of re-detecting the raw CSV/XLSX mime.
// `preparedText` is the result of the `prepareNoteText` content job for a text or Markdown entry.
interface BatchEntry {
    filePath: string;
    content: string | Uint8Array;
    mimeOverride?: string;
    preparedText?: PreparedNoteText;
}

// A buffered import operation, replayed in order inside one transaction. Directory entries carry no
// content; note entries are BatchEntry. Buffering both preserves the exact zip order across batches.
type BatchItem = { isDirectory: true; filePath: string } | ({ isDirectory: false } & BatchEntry);

interface MetaFile {
    files: NoteMeta[];
}

interface ImportZipOpts {
    preserveIds?: boolean;
    /**
     * Restore a whole-database export: map the archive's "root" note onto the import target instead of
     * importing it as a new child note. The archived root's content merges into the destination and its
     * children become the destination's children - no redundant "root" wrapper note, no root->root branch.
     * Used by the demo-content import (and intended for a future "restore from ZIP" flow). Without it, an
     * archived "root" is remapped to a fresh id like any other note (see {@link getNewNoteId}).
     */
    restoreAsRoot?: boolean;
    /**
     * Imports the archive instead when the scan pass recognizes an Obsidian vault: a `.obsidian/` config
     * folder at the archive root or under a single wrapper folder, and no `!!!meta.json`. Set by the
     * dispatcher for an untagged `.zip`, so a dropped vault reaches the Obsidian importer without anyone
     * reading the archive an extra time.
     */
    onObsidianVault?: () => Promise<BNote>;
}

async function importZip(taskContext: TaskContext<"importNotes">, source: ZipSource, importRootNote: BNote, opts?: ImportZipOpts): Promise<BNote> {
    // Decided before the first await: a protected session that closes during the conversions then
    // fails the save instead of storing the content unprotected.
    const isProtected = importRootNote.isProtected && protectedSessionService.isProtectedSessionAvailable();
    /** maps from original noteId (in ZIP file) to newly generated noteId */
    const noteIdMap: Record<string, string> = {};
    /** type maps from original attachmentId (in ZIP file) to newly generated attachmentId */
    const attachmentIdMap: Record<string, string> = {};
    const attributes: AttributeMeta[] = [];
    // path => noteId, used only when meta file is not available
    /** path => noteId | attachmentId */
    const createdPaths: Record<string, string> = { "/": importRootNote.noteId, "\\": importRootNote.noteId };
    let metaFile: MetaFile | null = null;
    let firstNote: BNote | null = null;
    let topLevelPath = "";
    const createdNoteIds = new Set<string>();
    const contentJobs = getContentJobExecutor();
    const contentEnv = captureContentJobEnv();

    // Records the first created note as the de-facto import root (its position is deliberately left to float
    // per any inherited #newNotesOnTop — see the notePosition logic below). Once it exists, order-preservation
    // is turned on so the remaining entries keep their archive order: this only matters for a non-Trilium
    // folder zip, which carries no position metadata, since a Trilium export restores explicit positions for
    // every non-root note and so never consults getNewNotePosition. See cls.setImportOrderPreserved.
    function trackFirstNote(note: BNote) {
        if (firstNote) {
            return;
        }
        firstNote = note;
        cls.setImportOrderPreserved(true);
    }

    function getNewNoteId(origNoteId: string) {
        if (!origNoteId.trim()) {
            // this probably shouldn't happen, but still good to have this precaution
            return "empty_note_id";
        }

        if (opts?.preserveIds) {
            return origNoteId;
        }

        // Whole-database restore: the archived root note IS the destination root, not a new child note.
        if (opts?.restoreAsRoot && origNoteId === "root") {
            return importRootNote.noteId;
        }

        if (!noteIdMap[origNoteId]) {
            noteIdMap[origNoteId] = newEntityId();
        }

        return noteIdMap[origNoteId];
    }

    function getNewAttachmentId(origAttachmentId: string) {
        if (opts?.preserveIds) {
            return origAttachmentId;
        }

        if (!origAttachmentId.trim()) {
            // this probably shouldn't happen, but still good to have this precaution
            return "empty_attachment_id";
        }

        if (!attachmentIdMap[origAttachmentId]) {
            attachmentIdMap[origAttachmentId] = newEntityId();
        }

        return attachmentIdMap[origAttachmentId];
    }

    /** The IDs of the notes and the attachments that the metadata of the archive lists. */
    let archiveIds: { noteIds: Set<string>; attachmentIds: Set<string> } | undefined;

    function getArchiveIds() {
        if (!archiveIds) {
            archiveIds = { noteIds: new Set(), attachmentIds: new Set() };
            const pending = [ ...(metaFile?.files ?? []) ];
            for (let noteMeta = pending.pop(); noteMeta; noteMeta = pending.pop()) {
                if (noteMeta.noteId) {
                    archiveIds.noteIds.add(noteMeta.noteId);
                }
                for (const { attachmentId } of noteMeta.attachments ?? []) {
                    if (attachmentId) {
                        archiveIds.attachmentIds.add(attachmentId);
                    }
                }
                pending.push(...(noteMeta.children ?? []));
            }
        }
        return archiveIds;
    }

    /** The ID that a note of the archive gets here. A note outside the archive keeps its ID. */
    function mapArchiveNoteId(noteId: string) {
        return getArchiveIds().noteIds.has(noteId) ? getNewNoteId(noteId) : noteId;
    }

    /**
     * Whether a relation can point at this note. A safe import reaches outside the archive only to
     * system notes (`_` IDs): a `~template` or `~inherit` passes the target's attributes, `#run`
     * included, to the imported note, and the target's attributes are not checked.
     */
    function isRelationTargetAllowed(noteId: string) {
        return !taskContext.data?.safeImport
            || getArchiveIds().noteIds.has(noteId)
            || noteId.startsWith("_");
    }

    /** The ID that an attachment of the archive gets here. Another attachment keeps its ID. */
    function mapArchiveAttachmentId(attachmentId: string) {
        return getArchiveIds().attachmentIds.has(attachmentId)
            ? getNewAttachmentId(attachmentId)
            : attachmentId;
    }

    /** `url`, a note path such as `#root/a/b?block=x`, with the notes of the archive mapped. */
    function mapNotePath(url: string) {
        if (!url.startsWith("#root/")) {
            return url;
        }
        const queryStart = url.indexOf("?");
        const path = queryStart < 0 ? url : url.slice(0, queryStart);
        const query = queryStart < 0 ? "" : url.slice(queryStart);
        const segments = path.split("/").map((segment, index) =>
            (index === 0 ? segment : mapArchiveNoteId(segment)));
        return segments.join("/") + query;
    }

    /**
     * The title of an imported attachment of a note with `attachments`: the picture of a canvas
     * drawing takes the title that the new ID of its drawing gives it.
     */
    function getAttachmentTitle(attachmentMeta: AttachmentMeta, attachments: AttachmentMeta[]) {
        const drawingId = attachments.find(({ attachmentId, mime }) => attachmentId
            && mime === CANVAS_ATTACHMENT_MIME
            && getDrawingPictureTitle(attachmentId) === attachmentMeta.title)?.attachmentId;
        return drawingId
            ? getDrawingPictureTitle(getNewAttachmentId(drawingId))
            : attachmentMeta.title;
    }

    function getAttachmentMeta(parentNoteMeta: NoteMeta, children: NoteMeta[], dataFileName: string) {
        for (const noteMeta of children) {
            for (const attachmentMeta of noteMeta.attachments || []) {
                if (attachmentMeta.dataFileName === dataFileName) {
                    return {
                        parentNoteMeta,
                        noteMeta,
                        attachmentMeta
                    };
                }
            }
        }

        return {};
    }

    function getMeta(filePath: string) {
        if (!metaFile) {
            return {};
        }

        const pathSegments = filePath.split(/[\/\\]/g);

        let cursor: NoteMeta | undefined = {
            isImportRoot: true,
            children: metaFile.files,
            dataFileName: ""
        };

        let parent: NoteMeta | undefined;

        for (let segment of pathSegments) {
            if (!cursor?.children?.length) {
                return {};
            }

            segment = unescapeHtml(segment);
            parent = cursor;
            const children = cursor.children;
            cursor = children.find((file) => file.dataFileName === segment || file.dirFileName === segment);

            if (!cursor) {
                return getAttachmentMeta(parent, children, segment);
            }
        }

        return {
            parentNoteMeta: parent,
            noteMeta: cursor,
            attachmentMeta: null
        };
    }

    function getParentNoteId(filePath: string, parentNoteMeta?: NoteMeta) {
        let parentNoteId;

        if (parentNoteMeta?.noteId) {
            /* v8 ignore next -- only the synthetic root of getMeta() is an import root, and it has no noteId */
            parentNoteId = parentNoteMeta.isImportRoot ? importRootNote.noteId : getNewNoteId(parentNoteMeta.noteId);
        } else {
            const parentPath = dirname(filePath);

            if (parentPath === ".") {
                parentNoteId = importRootNote.noteId;
            } else if (parentPath in createdPaths) {
                parentNoteId = createdPaths[parentPath];
            } else {
                // ZIP allows creating out of order records - i.e., file in a directory can appear in the ZIP stream before the actual directory
                parentNoteId = saveDirectory(parentPath);
            }
        }

        return parentNoteId;
    }

    function getNoteId(noteMeta: NoteMeta | undefined, filePath: string): string {
        if (noteMeta?.noteId) {
            return getNewNoteId(noteMeta.noteId);
        }

        // in case we lack metadata, we treat e.g. "Programming.html" and "Programming" as the same note
        // (one data file, the other directory for children)
        const filePathNoExt = removeFileExtension(filePath);

        if (filePathNoExt in createdPaths) {
            return createdPaths[filePathNoExt];
        }

        const noteId = newEntityId();

        createdPaths[filePathNoExt] = noteId;

        return noteId;
    }

    function detectFileTypeAndMime(taskContext: TaskContext<"importNotes">, filePath: string) {
        const rawMime = mimeService.getMime(filePath) || "application/octet-stream";

        // CSV/XLSX entries become editable spreadsheet notes (matching single-file import) unless
        // the user opts out, in which case they fall through to a plain file attachment. The raw
        // mime is kept so `saveNote` knows which parser to run; it's swapped for the spreadsheet
        // mime once the bytes have been converted to the Univer workbook JSON.
        if (taskContext.data?.spreadsheetImportedAsSpreadsheet && (rawMime === CSV_MIME || rawMime === XLSX_MIME)) {
            return { mime: rawMime, type: "spreadsheet" as NoteType };
        }

        const type = mimeService.getType(taskContext.data || {}, rawMime);
        // Normalize aliased code MIMEs (e.g. `text/markdown` → `text/x-markdown`,
        // `application/javascript` → `text/javascript`) so the
        // stored MIME matches what the rest of the app expects.
        const mime = (type === "code" && mimeService.normalizeMimeType(rawMime)) || rawMime;

        return { mime, type };
    }

    function saveAttributes(note: BNote, noteMeta: NoteMeta | undefined) {
        if (!noteMeta) {
            return;
        }

        for (const attr of noteMeta.attributes || []) {
            attr.noteId = note.noteId;

            if (attr.type === "label-definition") {
                attr.type = "label";
                attr.name = `label:${attr.name}`;
            } else if (attr.type === "relation-definition") {
                attr.type = "label";
                attr.name = `relation:${attr.name}`;
            }

            if (!attributeService.isAttributeType(attr.type)) {
                getLog().error(`Unrecognized attribute type ${attr.type}`);
                continue;
            }

            if (attr.type === "relation" && ["internalLink", "imageLink", "relationMapLink", "includeNoteLink"].includes(attr.name)) {
                // these relations are created automatically and as such don't need to be duplicated in the import
                continue;
            }

            if (attr.type === "relation") {
                if (!isRelationTargetAllowed(attr.value)) {
                    continue;
                }
                attr.value = mapArchiveNoteId(attr.value);
            }

            if (taskContext.data?.safeImport) {
                attr.name = sanitizeAttributeName(sanitizeHtml(attr.name));
                attr.value = sanitizeHtml(attr.value);
            }

            const name = importedAttributeName(attr.type, attr.name, taskContext.data);
            if (name === null) {
                continue;
            }
            attr.name = name;

            attributes.push(attr);
        }
    }

    function saveDirectory(filePath: string) {
        const { parentNoteMeta, noteMeta } = getMeta(filePath);

        const noteId = getNoteId(noteMeta, filePath);

        if (becca.getNote(noteId)) {
            return;
        }

        const noteTitle = getNoteTitle(filePath, !!taskContext.data?.replaceUnderscoresWithSpaces, noteMeta);
        const parentNoteId = getParentNoteId(filePath, parentNoteMeta);

        if (!parentNoteId) {
            throw new Error("Missing parent note ID.");
        }

        const { note } = noteService.createNewNote({
            parentNoteId,
            title: noteTitle,
            content: "",
            noteId,
            type: resolveNoteType(noteMeta?.type),
            mime: noteMeta ? noteMeta.mime : "text/html",
            prefix: noteMeta?.prefix || "",
            isExpanded: !!noteMeta?.isExpanded,
            notePosition: noteMeta && firstNote ? noteMeta.notePosition : undefined,
            isProtected
        });

        createdNoteIds.add(note.noteId);

        saveAttributes(note, noteMeta);

        trackFirstNote(note);
        return noteId;
    }

    function getEntityIdFromRelativeUrl(url: string, filePath: string) {
        let absUrl: string;
        if (!url.startsWith("/")) {
            while (url.startsWith("./")) {
                url = url.substr(2);
            }

            absUrl = dirname(filePath);

            while (url.startsWith("../")) {
                absUrl = dirname(absUrl);

                url = url.substr(3);
            }

            if (absUrl === ".") {
                absUrl = "";
            }

            absUrl += `${absUrl.length > 0 ? "/" : ""}${url}`;
        } else {
            absUrl = topLevelPath + url;
        }

        const { noteMeta, attachmentMeta } = getMeta(absUrl);

        if (attachmentMeta && attachmentMeta.attachmentId && noteMeta.noteId) {
            return {
                attachmentId: getNewAttachmentId(attachmentMeta.attachmentId),
                attachmentTitle: attachmentMeta.title,
                noteId: getNewNoteId(noteMeta.noteId),
                // The rendered image of a mermaid/canvas note, which the export writes out as a
                // sibling file. An <img> aimed at it belongs back on `api/images/<noteId>`: that
                // keeps the embed tied to the live diagram instead of freezing it into a copy of
                // the exported picture.
                isRenderedNoteImage: getImageAttachmentTitle(noteMeta.type, noteMeta.mime) === attachmentMeta.title
            };
        }
        // don't check for noteMeta since it's not mandatory for notes
        return {
            noteId: getNoteId(noteMeta, absUrl)
        };
    }

    /** Points the relative links of a text note, already put through `prepareNoteText`, at the imported notes. */
    function processTextNoteContent(content: string, filePath: string) {
        function isUrlAbsolute(url: string) {
            return /^(?:[a-z]+:)?\/\//i.test(url);
        }

        // `data-image` and `data-favicon` are where a link preview (section.link-embed /
        // span.link-mention) keeps its two pictures, which the export rewrites to attachment files
        // alongside any <img src> — so they have to come back the same way. They are only ever an
        // attachment of the note, and the render sinks accept nothing else (see
        // `isLocalPreviewImageSrc`), so the note-image fallback below is deliberately not offered to
        // them: an unresolvable reference stays as it is and the preview falls back to its placeholder.
        content = content.replace(/(src|data-image|data-favicon)="([^"]*)"/g, (match, attrName, url) => {
            if (url.startsWith("data:image")) {
                // inline images are parsed and saved into attachments in the note service
                return match;
            }

            try {
                url = decodeURIComponent(url).trim();
            } catch (e: any) {
                getLog().error(`Cannot parse image URL '${url}', keeping original. Error: ${e.message}.`);
                return `${attrName}="${url}"`;
            }

            if (isUrlAbsolute(url)) {
                return match;
            }

            const target = getEntityIdFromRelativeUrl(url, filePath);

            if (target.attachmentId && !target.isRenderedNoteImage) {
                // The attachment's own title, encoded — not the archive's file name, which is prefixed
                // with the owner note's title and so carries whatever spaces and punctuation that had.
                // A space there is fatal rather than untidy: `isLocalPreviewImageSrc` guards the render
                // sinks with an anchored pattern that admits no whitespace, so a preview whose owner
                // was called "New note" imports with correct references that draw nothing. Every other
                // producer of one of these URLs already encodes the title, the Markdown branch below
                // included.
                /* v8 ignore next -- an attachment cannot be saved without a title, so the import of one fails */
                const title = encodeURIComponent(target.attachmentTitle || basename(url));

                return `${attrName}="api/attachments/${target.attachmentId}/image/${title}"`;
            } else if (attrName === "src") {
                return `src="api/images/${target.noteId}/${encodeURIComponent(basename(url))}"`;
            }

            return match;

        });

        content = content.replace(/href="([^"]*)"/g, (match, url: string) => {
            // Already a note path, which can name notes of the archive.
            if (url.startsWith("#")) {
                return `href="${mapNotePath(url)}"`;
            }

            // The query and the fragment are not part of the file name.
            const { path, suffix } = splitLinkTarget(url);
            let filePathOfLink: string;
            try {
                filePathOfLink = decodeURIComponent(path).trim();
            } catch (e: any) {
                getLog().error(`Cannot parse link URL '${url}', keeping original. Error: ${e.message}.`);
                return match;
            }

            if (isUrlAbsolute(filePathOfLink)) {
                return match;
            }

            const target = getEntityIdFromRelativeUrl(filePathOfLink, filePath);

            if (target.attachmentId) {
                return `href="${getAttachmentEmbedHref(target.noteId, target.attachmentId)}`
                    + `${getLinkTargetParameters(suffix, "attribute")}"`;
            }
            return `href="#root/${target.noteId}${getArchivedLinkSuffix(suffix, "attribute")}"`;

        });

        // An embed of a note or an attachment of the archive gets its new ID; others keep theirs.
        content = content.replace(/<[a-zA-Z][^<>]*>/g, (tag) => tag.replace(
            /(\sdata-(note|attachment)-id=")([a-zA-Z0-9_]+)"/g,
            (_match, before: string, kind: string, id: string) =>
                `${before}${kind === "note" ? mapArchiveNoteId(id) : mapArchiveAttachmentId(id)}"`
        ));

        content = content.trim();

        return content;
    }

    function processNoteContent(noteMeta: NoteMeta | undefined, type: string, mime: string, content: string | Uint8Array, filePath: string) {
        if ((type === "text" || type === "book") && typeof content === "string") {
            content = processTextNoteContent(content, filePath);
        }

        if (type === "code" && isMarkdownMime(mime) && typeof content === "string") {
            content = processMarkdownCodeNoteContent(content, filePath);
        }

        if ((type === "mindMap" || isHandwritingNote(type, mime)) && typeof content === "string") {
            content = processAttachmentImageUrls(content);
        }

        if (isHandwritingNote(type, mime) && typeof content === "string") {
            content = processHandwritingLinks(content);
        }

        if (type === "relationMap" && noteMeta && typeof content === "string") {
            const relationMapLinks = (noteMeta.attributes || []).filter((attr) => attr.type === "relation" && attr.name === "relationMapLink" && attr.value?.trim());

            // this will replace relation map links
            for (const link of relationMapLinks) {
                // The archive can hold any text here, so the ID is never used as a pattern.
                content = content.replaceAll(link.value, getNewNoteId(link.value));
            }
        }

        return content;
    }

    /**
     * Points the pictures of a mind map's nodes, or the images and the PDF of a handwriting note,
     * at the attachments as they were recreated here.
     *
     * The JSON carries each picture as the `api/attachments/...` URL it was served from in the
     * instance the note came from, and every attachment is given a new id on the way in — so without
     * this the pictures of an imported note point at attachments of the instance it left.
     */
    function processAttachmentImageUrls(content: string) {
        return content.replace(/api\/attachments\/([a-zA-Z0-9_]+)\/(image|open)/g,
            (_match, attachmentId: string, route: string) => `api/attachments/${getNewAttachmentId(attachmentId)}/${route}`);
    }

    /**
     * Points the links in the text boxes of a handwriting note at the notes and the attachments of
     * the archive as they were recreated. The JSON escapes the quotes around each `href`.
     */
    function processHandwritingLinks(content: string) {
        return content.replace(/href=\\"(#[^"\\]*)\\"/g, (_match, url: string) => {
            const mapped = mapNotePath(url).replace(/\battachmentId=([a-zA-Z0-9_]+)/,
                (_attachment, attachmentId: string) => `attachmentId=${mapArchiveAttachmentId(attachmentId)}`);
            return `href=\\"${mapped}\\"`;
        });
    }

    /**
     * Rewrites relative file paths in markdown code notes back to Trilium internal
     * URLs (counterpart to `rewriteMarkdownContentLinks` in the export).
     */
    function processMarkdownCodeNoteContent(content: string, filePath: string) {
        function isUrlAbsolute(url: string) {
            return /^(?:[a-z]+:)?\/\//i.test(url);
        }

        // Image links: ![alt](relative/path)
        content = content.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (match, alt, url) => {
            try {
                url = decodeURIComponent(url).trim();
            } catch {
                return match;
            }

            if (isUrlAbsolute(url) || url.startsWith("api/")) {
                return match;
            }

            const target = getEntityIdFromRelativeUrl(url, filePath);

            if (target.attachmentId && !target.isRenderedNoteImage) {
                /* v8 ignore next -- an attachment cannot be saved without a title, so the import of one fails */
                return `![${alt}](api/attachments/${target.attachmentId}/image/${encodeURIComponent(target.attachmentTitle || "image")})`;
            }
            return `![${alt}](api/images/${target.noteId}/${basename(url)})`;
        });

        // Non-image links: [text](relative/path)
        content = content.replace(/(?<!!)\[([^\]]*)\]\(([^)]+)\)/g, (match, text, url: string) => {
            // The query and the fragment are not part of the file name.
            const { path, suffix } = splitLinkTarget(url.trim());
            let filePathOfLink: string;
            try {
                filePathOfLink = decodeURIComponent(path).trim();
            } catch {
                return match;
            }

            if (!filePathOfLink || isUrlAbsolute(filePathOfLink)
                || filePathOfLink.startsWith("api/")) {
                return match;
            }

            const target = getEntityIdFromRelativeUrl(filePathOfLink, filePath);

            if (target.attachmentId) {
                return `[${text}](${getAttachmentEmbedHref(target.noteId, target.attachmentId)}`
                    + `${getLinkTargetParameters(suffix, "markdown")})`;
            }
            return `[${text}](#root/${target.noteId}${getArchivedLinkSuffix(suffix, "markdown")})`;
        });

        return mapMarkdownNoteIds(content, mapArchiveNoteId, mapArchiveAttachmentId);
    }

    function saveNote(filePath: string, content: string | Uint8Array, mimeOverride?: string, preparedText?: PreparedNoteText) {
        const { parentNoteMeta, noteMeta, attachmentMeta } = getMeta(filePath);

        if (noteMeta?.noImport) {
            return;
        }

        const noteId = getNoteId(noteMeta, filePath);

        if (attachmentMeta && attachmentMeta.attachmentId) {
            const attachment = new BAttachment({
                attachmentId: getNewAttachmentId(attachmentMeta.attachmentId),
                ownerId: noteId,
                /* v8 ignore next -- getAttachmentMeta finds an attachment only in its note's attachments */
                title: getAttachmentTitle(attachmentMeta, noteMeta?.attachments ?? []),
                role: attachmentMeta.role,
                mime: attachmentMeta.mime,
                position: attachmentMeta.position
            });

            attachment.setContent(content, { forceSave: true });
            return;
        }

        let parentNoteId = getParentNoteId(filePath, parentNoteMeta);

        if (!parentNoteId) {
            throw new Error(`Cannot find parentNoteId for '${filePath}'`);
        }

        // When restoring a whole database (restoreAsRoot), the archived "root" maps onto the import root
        // itself - it already exists with its own parentage, so we only refresh its content and never
        // create a branch for it. For any other note, guard against a self-referential branch: reserved
        // IDs like "root" are remapped on import so this shouldn't normally happen, but a malformed archive
        // could otherwise persist a root->root branch that corrupts the tree and breaks loading.
        const isImportRootNote = noteId === importRootNote.noteId;
        if (!isImportRootNote && parentNoteId === noteId) {
            parentNoteId = importRootNote.noteId;
        }

        if (noteMeta?.isClone) {
            if (!isImportRootNote && !becca.getBranchFromChildAndParent(noteId, parentNoteId)) {
                new BBranch({
                    noteId,
                    parentNoteId,
                    isExpanded: noteMeta.isExpanded,
                    prefix: noteMeta.prefix,
                    notePosition: noteMeta.notePosition
                }).save();
            }

            return;
        }

        // An RNote or Xournal++ document in a plain archive becomes a handwriting note, as it does on
        // its own, and a file that `convertDrawing()` cannot read stays a file.
        const drawing = !noteMeta && taskContext.data?.drawingImportedAsHandwriting && typeof content !== "string"
            ? convertDrawing(filePath, content)
            : undefined;
        if (drawing) content = drawing.content;

        let { mime, type: detectedType } = drawing
            ? { mime: HANDWRITING_MIME, type: "code" as NoteType }
            : noteMeta ? noteMeta : detectFileTypeAndMime(taskContext, filePath);
        const type = resolveNoteType(detectedType);
        if (mime == null) {
            throw new Error("Unable to resolve mime type.");
        }

        // A raw CSV/XLSX entry is converted to the Univer workbook JSON a spreadsheet note stores by the
        // async prepareEntry() step (so this function can stay synchronous and run inside a batch
        // transaction). When that happened, prepareEntry passes the spreadsheet mime here so the note is
        // stored as a spreadsheet instead of being re-detected as raw CSV/XLSX.
        if (mimeOverride != null) {
            mime = mimeOverride;
        }

        // A second data file of a note created earlier in this import is processed as that note.
        let note = becca.getNote(noteId);
        const contentType = note?.type ?? type;
        const contentMime = note?.type ? note.mime : mime;

        if (contentType !== "file" && contentType !== "image") {
            content = processStringOrBuffer(content);
        }

        const noteTitle = getEntryTitle(drawing ? drawing.name : filePath, noteMeta, mime);

        // prepareEntry() prepared the entry by its own type, before the note it belongs to was known.
        if (typeof content === "string" && (contentType !== type || contentMime !== mime)) {
            const input = getNoteTextInput(filePath, noteMeta, contentType, contentMime, content);
            preparedText = input ? prepareNoteText(input, contentEnv) : undefined;
        }

        let frontmatterAttributes: FrontmatterAttribute[] = [];
        if (preparedText) {
            content = preparedText.content;
            frontmatterAttributes = preparedText.frontmatterAttributes;
        }

        content = processNoteContent(noteMeta, contentType, contentMime, content, filePath);

        if (note) {
            // only skeleton was created because of altered order of cloned notes in ZIP, we need to update
            // https://github.com/zadam/trilium/issues/2440
            if (note.type === undefined) {
                note.type = type;
                note.mime = mime;
                note.title = noteTitle;
                note.isProtected = isProtected;
                note.save();
            }

            note.setContent(content);

            if (!isImportRootNote && !becca.getBranchFromChildAndParent(noteId, parentNoteId)) {
                new BBranch({
                    noteId,
                    parentNoteId,
                    isExpanded: noteMeta?.isExpanded,
                    prefix: noteMeta?.prefix,
                    notePosition: noteMeta?.notePosition
                }).save();
            }

            if (opts?.preserveIds || isImportRootNote) {
                trackFirstNote(note);
            }
        } else {
            if (detectedType as string === "geoMap") {
                attributes.push({
                    noteId,
                    type: "relation",
                    name: "template",
                    value: "_template_geo_map"
                });

                const attachment = new BAttachment({
                    attachmentId: getNewAttachmentId(newEntityId()),
                    ownerId: noteId,
                    title: "geoMap.json",
                    role: "viewConfig",
                    mime: "application/json",
                    position: 0
                });

                attachment.setContent(content, { forceSave: true });
                content = "";
                mime = "";
            }

            ({ note } = noteService.createNewNote({
                parentNoteId,
                title: noteTitle,
                content,
                noteId,
                type,
                mime,
                prefix: noteMeta?.prefix || "",
                isExpanded: !!noteMeta?.isExpanded,
                // root notePosition should be ignored since it relates to the original document
                // now import root should be placed after existing notes into new parent
                notePosition: noteMeta && firstNote ? noteMeta.notePosition : undefined,
                isProtected
            }));

            createdNoteIds.add(note.noteId);

            saveAttributes(note, noteMeta);
            for (const attribute of frontmatterAttributes) {
                addImportedAttribute(note, "label", attribute.name, attribute.value,
                    taskContext.data);
            }

            trackFirstNote(note);
        }

        const pdfPath = drawing && pdfPathByDrawing.get(filePath);
        if (drawing && pdfPath && drawingPdfPaths.has(pdfPath)) {
            attachDrawingPdf(pdfPath, { note, drawing });
        } else if (drawing?.hasImages) {
            note.setContent(drawing.saveAttachments(note, !!taskContext.data?.shrinkImages));
        }

        if (!noteMeta && (type === "file" || type === "image" || drawing)) {
            attributes.push({
                noteId,
                type: "label",
                name: "originalFileName",
                value: basename(filePath)
            });
        }
    }

    // A plain archive carries no metadata, so the detected mime stands in for it: getNoteTitle
    // reads the mime to drop the extension of the types that record their format in the note's
    // own mime (video, audio, fonts), which single-file import already does.
    function getEntryTitle(filePath: string, noteMeta: NoteMeta | undefined, mime: string) {
        return getNoteTitle(filePath, taskContext.data?.replaceUnderscoresWithSpaces || false, noteMeta ?? { mime });
    }

    /**
     * Runs the asynchronous part of importing a note ahead of the synchronous {@link saveNote}: converting a
     * raw CSV/XLSX entry into the Univer workbook JSON a spreadsheet note stores, and the `prepareNoteText`
     * content job of a text or Markdown entry. Keeping saveNote synchronous is what lets a whole batch of
     * notes be written inside a single synchronous transaction. Returns the (possibly converted) content
     * plus, when it converted, the mime saveNote should force.
     */
    /**
     * The PDFs that the pages of a drawing lie on, which the drawing application keeps beside it:
     * the path of each drawing in the archive with a PDF there, and the paths of those PDFs. Such a
     * PDF becomes an attachment of the drawing's note rather than a note, whichever of the two the
     * archive holds first.
     */
    const pdfPathByDrawing = new Map<string, string>();
    const drawingPdfPaths = new Set<string>();
    /** The drawings whose PDF comes later in the archive, by the path of the PDF. */
    const drawingsAwaitingPdf = new Map<string, { note: BNote, drawing: ConvertedDrawing }[]>();
    /** The PDFs that come before their drawing, by their path, and those a drawing took. */
    const readDrawingPdfs = new Map<string, DrawingPdf>();
    const attachedPdfPaths = new Set<string>();

    /** Saves the attachments of the drawing in `note`, with its PDF once the archive has given it. */
    function attachDrawingPdf(pdfPath: string, entry: { note: BNote, drawing: ConvertedDrawing }) {
        const pdf = readDrawingPdfs.get(pdfPath);
        if (pdf) {
            attachedPdfPaths.add(pdfPath);
            entry.note.setContent(entry.drawing.saveAttachments(entry.note, !!taskContext.data?.shrinkImages, pdf));
        } else {
            drawingsAwaitingPdf.set(pdfPath, [ ...drawingsAwaitingPdf.get(pdfPath) ?? [], entry ]);
        }
    }

    /**
     * Takes the PDF at `pdfPath` for the drawings it belongs to, which those that came before it
     * get at once. A file that is not a PDF is not taken, and those drawings are saved without it.
     */
    function takeDrawingPdf(pdfPath: string, data: Uint8Array) {
        const awaiting = drawingsAwaitingPdf.get(pdfPath) ?? [];
        drawingsAwaitingPdf.delete(pdfPath);
        const isPdf = data.length >= 4 && decodeUtf8(data.subarray(0, 4)) === "%PDF";
        if (isPdf) {
            readDrawingPdfs.set(pdfPath, { title: basename(pdfPath), data });
        } else {
            drawingPdfPaths.delete(pdfPath);
        }
        getSql().transactional(() => {
            for (const { note, drawing } of awaiting) {
                if (isPdf) attachedPdfPaths.add(pdfPath);
                note.setContent(drawing.saveAttachments(note, !!taskContext.data?.shrinkImages, readDrawingPdfs.get(pdfPath)));
            }
        });
        return isPdf;
    }

    /**
     * Imports a Samsung Notes file of a plain archive as the note it holds, in the folder note of its
     * path, or returns `undefined` when it cannot be read, so that it stays a file. A Trilium export
     * keeps such a file as the file note it was.
     */
    async function importSamsungNote(filePath: string, content: Uint8Array): Promise<BNote | undefined> {
        const parentNoteId = getSql().transactional(() => getParentNoteId(filePath)) ?? importRootNote.noteId;
        try {
            const note = await samsungNotesImportService.importSdocx(taskContext, content, becca.getNoteOrThrow(parentNoteId), basename(filePath));
            trackFirstNote(note);
            return note;
        } catch (e) {
            getLog().info(`Importing '${filePath}' as a file, since it cannot be read as a Samsung Notes note: ${e}`);
            return undefined;
        }
    }

    async function prepareEntry(filePath: string, content: string | Uint8Array): Promise<BatchEntry> {
        const { noteMeta, attachmentMeta } = getMeta(filePath);

        // Attachments, clones and skipped notes return from saveNote before the content is processed, so
        // they never need conversion.
        if (attachmentMeta || noteMeta?.isClone || noteMeta?.noImport) {
            return { filePath, content };
        }

        const { mime, type: detectedType } = noteMeta ? noteMeta : detectFileTypeAndMime(taskContext, filePath);
        const type = resolveNoteType(detectedType);
        if (type === "spreadsheet" && (mime === CSV_MIME || mime === XLSX_MIME)) {
            return { filePath, content: await convertSpreadsheetContent(mime, content), mimeOverride: SPREADSHEET_MIME };
        }

        if (mime == null || type === "file" || type === "image") {
            return { filePath, content };
        }

        const text = processStringOrBuffer(content);
        const input = getNoteTextInput(filePath, noteMeta, type, mime, text);
        if (!input) {
            return { filePath, content: text };
        }

        const preparedText = await contentJobs.run({ kind: "prepareNoteText", input, env: contentEnv });
        return { filePath, content: text, preparedText };
    }

    /** What `prepareNoteText` is asked to do for a note's content, or null when the note needs none of it. */
    function getNoteTextInput(filePath: string, noteMeta: NoteMeta | undefined, type: NoteType, mime: string, content: string): PrepareNoteTextInput | null {
        // Generic Markdown (not a Trilium export, which carries its attributes in !!!meta.json) may begin
        // with a YAML front matter block, lifted into labels before the body is rendered.
        const isGenericMarkdown = !noteMeta && !!taskContext.data?.textImportedAsText && MARKDOWN_MIMES.includes(mime);
        const renderMarkdown = noteMeta?.format === "markdown" || isGenericMarkdown;
        // `book` notes are rendered as rich HTML through the same `renderText()` path as
        // `text` notes (see content_renderer), so their content must receive the same
        // import processing — crucially the Safe Import HTML sanitization. Otherwise a
        // malicious `book` note bypasses sanitization and achieves stored XSS/RCE when its
        // content is previewed in a grid/list view.
        const isTextLike = type === "text" || type === "book";
        if (!renderMarkdown && !isTextLike) {
            return null;
        }

        return {
            content,
            title: getEntryTitle(filePath, noteMeta, mime),
            extractFrontmatter: isGenericMarkdown,
            renderMarkdown,
            isTextLike,
            safeImport: !!taskContext.data?.safeImport
        };
    }

    const zipProvider = getZipProvider();

    // Per-phase wall-clock so a single import run reveals where the time goes (logged as one summary line
    // below). Cheap: a couple of Date.now() reads per entry.
    const timing = { encoding: 0, scan: 0, read: 0, save: 0, postProcess: 0, sort: 0, attributes: 0 };
    let timingMark = Date.now();

    // Detect filename encoding once for the whole ZIP (e.g. GBK for Chinese Windows ZIPs)
    const filenameEncoding = await zipProvider.detectFilenameEncoding(source);
    timing.encoding = Date.now() - timingMark;
    timingMark = Date.now();

    // we're running two passes in order to obtain critical information first (meta file and root)
    const topLevelItems = new Set<string>();
    // count of entries the processing pass will handle, used as the progress denominator so the
    // client can show a progress bar ("X of N") instead of a bare running count
    let entriesToProcess = 0;
    // Depth of the shallowest `.obsidian` segment, which sits at an Obsidian vault's root; -1 when absent.
    let obsidianDepth = -1;
    const archivePaths = new Set<string>();

    await zipProvider.readZipFile(source, async (entry, readContent) => {
        const filePath = normalizeFilePath(entry.fileName);

        if (isMacOSMetadata(filePath)) {
            return;
        }

        entriesToProcess++;

        // make sure that the meta file is loaded before the rest of the files is processed.
        if (filePath === "!!!meta.json") {
            const content = await readContent();
            metaFile = JSON.parse(new TextDecoder("utf-8").decode(content));
        }

        archivePaths.add(filePath);
        if (taskContext.data?.drawingImportedAsHandwriting) {
            const pdfPath = await findDrawingPdfPath(filePath, readContent);
            if (pdfPath) pdfPathByDrawing.set(filePath, pdfPath);
        }

        const depth = filePath.split("/").indexOf(".obsidian");
        if (depth !== -1 && (obsidianDepth === -1 || depth < obsidianDepth)) {
            obsidianDepth = depth;
        }

        // determine the root of the .zip (i.e. if it has only one top-level folder then the root is that folder, or the root of the archive if there are multiple top-level folders).
        const firstSlash = filePath.indexOf("/");
        const topLevelPath = (firstSlash !== -1 ? filePath.substring(0, firstSlash) : filePath);
        topLevelItems.add(topLevelPath);
    }, filenameEncoding);
    timing.scan = Date.now() - timingMark;

    // Only the two shapes importObsidian supports: `.obsidian/` at the archive root, or under a single
    // wrapper folder. A vault nested among unrelated content stays with this importer, which leaves that
    // content alone.
    const isObsidianVault = obsidianDepth === 0 || (obsidianDepth === 1 && topLevelItems.size === 1);
    if (opts?.onObsidianVault && isObsidianVault && !metaFile) {
        return await opts.onObsidianVault();
    }

    topLevelPath = (topLevelItems.size > 1 ? "" : topLevelItems.values().next().value ?? "");

    // A Trilium export imports each file as the note its metadata describes.
    for (const [ drawingPath, pdfPath ] of pdfPathByDrawing) {
        if (!metaFile && archivePaths.has(pdfPath)) {
            drawingPdfPaths.add(pdfPath);
        } else {
            pdfPathByDrawing.delete(drawingPath);
        }
    }

    // The import runs in two labelled phases, each driving its own 0→100% bar: first "extracting" counts
    // every archive entry (notes, attachments, folders, the meta file), then "processing" counts only the
    // notes that were actually created. The denominator deliberately changes between phases — the client
    // shows distinct messages ("Extracted X items" vs "Processed X notes") so the switch reads as progress
    // rather than the bar jerking. Here we seed the extraction phase with the entry count from the scan.
    taskContext.setPhase("extracting");
    taskContext.resetProgressCount();
    taskContext.setTotalCount(entriesToProcess);

    // Notes are written in batches, each batch in a single synchronous transaction, instead of letting
    // every entity save auto-commit on its own. The per-note BEGIN/COMMIT (and its WAL fsync) dominated
    // import time; batching collapses tens of thousands of commits into a handful (the inner per-entity
    // transactions become cheap savepoints under the outer one). The flush MUST stay synchronous: holding
    // a transaction open across the async readContent() would let concurrent requests on the shared DB
    // connection interleave into the import's transaction. So all async work (reading entries and the
    // conversions in prepareEntry) happens during accumulation, outside the transaction; the flush awaits
    // them and then only replays already-prepared items. The conversions of a batch run concurrently while
    // the reader moves on, and are saved in archive order. A byte cap on the raw entries keeps memory
    // bounded so a multi-GB ZIP is never fully materialised, preserving the per-entry streaming the reader
    // was built for.
    const BATCH_MAX_COUNT = 200;
    const BATCH_MAX_BYTES = 50 * 1024 * 1024;
    let batch: Promise<BatchItem>[] = [];
    let batchBytes = 0;

    /** Starts preparing a note entry and queues it for the next flush, which saves it in archive order. */
    const queueEntry = (filePath: string, content: string | Uint8Array) => {
        const prepared = prepareEntry(filePath, content)
            .then((entry): BatchItem => ({ isDirectory: false, ...entry }));
        // flushBatch awaits it; until then a rejection is not unhandled.
        prepared.catch(() => {});
        batch.push(prepared);
    };

    const flushBatch = async () => {
        if (batch.length === 0) {
            return;
        }
        const pending = batch;
        batch = [];
        batchBytes = 0;

        // In order, so that the first failing entry of the archive is the one reported.
        const waitStart = Date.now();
        const items: BatchItem[] = [];
        for (const item of pending) {
            items.push(await item);
        }
        timing.read += Date.now() - waitStart;

        const saveStart = Date.now();
        getSql().transactional(() => {
            for (const item of items) {
                if (item.isDirectory) {
                    saveDirectory(item.filePath);
                } else {
                    saveNote(item.filePath, item.content, item.mimeOverride, item.preparedText);
                }
            }
        });
        timing.save += Date.now() - saveStart;
    };

    await zipProvider.readZipFile(source, async (entry, readContent) => {
        const filePath = normalizeFilePath(entry.fileName);

        if (isMacOSMetadata(filePath)) {
            return;
        }

        if (/\/$/.test(entry.fileName)) {
            batch.push(Promise.resolve({ isDirectory: true, filePath }));
        } else if (drawingPdfPaths.has(filePath)) {
            const content = await readContent();
            // The drawings that came before the PDF must be saved before it is attached to them.
            await flushBatch();
            if (!takeDrawingPdf(filePath, content)) {
                queueEntry(filePath, content);
            }
        } else if (filePath !== "!!!meta.json") {
            const readStart = Date.now();
            const content = await readContent();
            if (!metaFile && filePath.toLowerCase().endsWith(".sdocx")) {
                // The folder notes it goes into are made by the batch, so the entries before it are saved first.
                await flushBatch();
                if (await importSamsungNote(filePath, content)) {
                    // The Samsung Notes importer counts its note itself.
                    return;
                }
            }
            timing.read += Date.now() - readStart;

            queueEntry(filePath, content);
            batchBytes += content.length;

            if (batch.length >= BATCH_MAX_COUNT || batchBytes >= BATCH_MAX_BYTES) {
                await flushBatch();
            }
        }

        taskContext.increaseProgressCount();
    }, filenameEncoding);

    await flushBatch();

    // A drawing whose PDF could not be read keeps its pages blank, and a PDF that no drawing took is a note.
    getSql().transactional(() => {
        for (const [ pdfPath, awaiting ] of drawingsAwaitingPdf) {
            for (const { note, drawing } of awaiting) {
                note.setContent(drawing.saveAttachments(note, !!taskContext.data?.shrinkImages));
            }
            drawingsAwaitingPdf.delete(pdfPath);
        }
    });
    for (const [ pdfPath, { data } ] of readDrawingPdfs) {
        if (!attachedPdfPaths.has(pdfPath)) {
            queueEntry(pdfPath, data);
        }
    }
    await flushBatch();

    // Post-processing phase: increments progress once per created note (now known exactly). Reset the count
    // and re-seed the total with the note count so this phase renders its own clean 0→100% bar.
    taskContext.setPhase("processing");
    taskContext.resetProgressCount();
    taskContext.setTotalCount(createdNoteIds.size);

    for (const noteId of createdNoteIds) {
        const note = becca.getNote(noteId);
        /* v8 ignore next -- every note in createdNoteIds was created by this import and is in becca */
        if (!note) continue;
        const postStart = Date.now();
        await noteService.asyncPostProcessContent(note, note.getContent());
        timing.postProcess += Date.now() - postStart;

        if (!metaFile) {
            // if there's no meta file, then the notes are created based on the order in that zip file but that
            // is usually quite random, so we sort the notes in the way they would appear in the file manager
            const sortStart = Date.now();
            treeService.sortNotes(noteId, "title", false, true);
            timing.sort += Date.now() - sortStart;
        }

        taskContext.increaseProgressCount();
    }

    // we're saving attributes and links only now so that all relation and link target notes
    // are already in the database (we don't want to have "broken" relations, not even transitionally)
    // One transaction, as the notes are saved in batches: a commit per attribute waits for the disk
    // each time.
    timingMark = Date.now();
    getSql().transactional(() => {
        for (const attr of attributes) {
            if (attr.type !== "relation" || attr.value in becca.notes) {
                // The metadata can name an attribute ID, which must not replace a row of this database.
                const { noteId, type, name, value, position, isInheritable } = attr;
                new BAttribute({ noteId, type, name, value, position, isInheritable }).save();
            } else {
                getLog().info(`Relation not imported since the target note doesn't exist: ${JSON.stringify(attr)}`);
            }
        }
    });
    timing.attributes = Date.now() - timingMark;

    getLog().info(
        `Import timing (ms): encoding=${timing.encoding} scan=${timing.scan} read=${timing.read} ` +
        `save=${timing.save} postProcess=${timing.postProcess} sort=${timing.sort} attributes=${timing.attributes} ` +
        `— ${createdNoteIds.size} notes, ${entriesToProcess} entries, ${attributes.length} attributes`
    );

    if (!firstNote) {
        throw new Error("Unable to determine first note.");
    }

    return firstNote;
}

/**
 * `url`, a link of an archive, split at the start of its query or its fragment. A file name has
 * its `?` and `#` encoded, so the first one ends the path.
 */
function splitLinkTarget(url: string) {
    const index = url.search(/[?#]/);
    return index < 0
        ? { path: url, suffix: "" }
        : { path: url.slice(0, index), suffix: url.slice(index) };
}

/**
 * `source`, a Markdown note, with the note IDs of its Wikilinks and of its HTML (`data-note-id`,
 * the note path of `href`) changed by `mapNoteId`, and the attachment IDs of `data-attachment-id`
 * by `mapAttachmentId`. Only an ID that the note renders changes: an example in a code block, a
 * code span or an HTML comment stays as it is.
 */
function mapMarkdownNoteIds(
    source: string,
    mapNoteId: (noteId: string) => string,
    mapAttachmentId: (attachmentId: string) => string
) {
    const candidates = findIdCandidates(source);
    if (!candidates.length) {
        return source;
    }

    // Each candidate gets a placeholder; the rendered HTML shows which ones are in an attribute.
    let marker = "TriliumIdCandidate";
    while (source.includes(marker)) {
        marker += "X";
    }
    const probe = replaceIdCandidates(source, candidates, (_candidate, index) =>
        `${marker}${index}${marker}`);
    const html = renderMarkdownToHtml(probe, "", {
        sanitize: (dirtyHtml) => dirtyHtml,
        demoteH1: false,
        wikiLink: { formatHref: (target) => `#root/${target}` }
    });

    const rendered = new Set<number>();
    const placeholder = new RegExp(`${marker}(\\d+)${marker}`, "g");
    for (const element of parse(html).querySelectorAll("*")) {
        for (const [ name, value ] of Object.entries(element.attributes)) {
            for (const [ , index ] of value.matchAll(placeholder)) {
                if (candidates[Number(index)].attributes.includes(name.toLowerCase())) {
                    rendered.add(Number(index));
                }
            }
        }
    }

    return replaceIdCandidates(source, candidates, (candidate, index) => {
        if (!rendered.has(index)) {
            return candidate.id;
        }
        return candidate.isAttachment ? mapAttachmentId(candidate.id) : mapNoteId(candidate.id);
    });
}

/** An ID in the Markdown source, and the attributes it can be in once the source is rendered. */
interface IdCandidate {
    from: number;
    to: number;
    id: string;
    isAttachment: boolean;
    attributes: string[];
}

/** The note and attachment IDs in the Wikilinks and the tags of `source`, in document order. */
function findIdCandidates(source: string) {
    const candidates: IdCandidate[] = [];
    const add = (from: number, id: string, attributes: string[], isAttachment = false) =>
        candidates.push({ from, to: from + id.length, id, isAttachment, attributes });

    // A Wikilink renders as a link, and its embed form (`![[…]]`) as an image. Each note of the
    // path of a `[[root/parent/noteId]]` link is a candidate, as in a `#root/…` href.
    for (const match of source.matchAll(/\[\[((?:\w+\/)*\w+)(?=\?|\]\])/g)) {
        let from = match.index + 2;
        for (const id of match[1].split("/")) {
            if (id !== "root") {
                add(from, id, [ "href", "src" ]);
            }
            from += id.length + 1;
        }
    }

    for (const tag of source.matchAll(/<[a-zA-Z][^<>]*>/g)) {
        for (const attribute of tag[0].matchAll(ID_ATTRIBUTE)) {
            const [ match, name, doubleQuoted, singleQuoted, unquoted ] = attribute;
            const id = doubleQuoted ?? singleQuoted ?? unquoted;
            // The ID ends the match, or its closing quote does.
            const quoteLength = unquoted === undefined ? 1 : 0;
            const from = tag.index + attribute.index + match.length - quoteLength - id.length;
            const kind = name.toLowerCase();
            add(from, id, [ `data-${kind}-id` ], kind === "attachment");
        }
        for (const link of tag[0].matchAll(ROOT_HREF)) {
            let from = tag.index + link.index + link[0].length - link[1].length;
            for (const noteId of link[1].slice(1).split("/")) {
                add(from + 1, noteId, [ "href" ]);
                from += noteId.length + 1;
            }
        }
    }
    return candidates.sort((first, second) => first.from - second.from);
}

/**
 * A `data-note-id` or `data-attachment-id` attribute in any spelling that HTML reads. Group 1 is
 * `note` or `attachment`; group 2, 3 or 4 the ID, in double quotes, in single quotes or bare.
 */
const ID_ATTRIBUTE =
    /\sdata-(note|attachment)-id\s*=\s*(?:"(\w+)"|'(\w+)'|(\w+)(?=[\s/>]))/gi;

/** An `href` that starts with a note path, quoted or not. Group 1 is the path. */
const ROOT_HREF = /\shref\s*=\s*["']?#root((?:\/\w+)+)/g;

/** `source` with each of `candidates`, sorted by position, replaced by what `getText` returns. */
function replaceIdCandidates(
    source: string,
    candidates: IdCandidate[],
    getText: (candidate: IdCandidate, index: number) => string
) {
    let result = "";
    let position = 0;
    for (const [ index, candidate ] of candidates.entries()) {
        result += source.slice(position, candidate.from) + getText(candidate, index);
        position = candidate.to;
    }
    return result + source.slice(position);
}

/** Skips macOS resource fork metadata that pollutes ZIP archives created on macOS. */
function isMacOSMetadata(filePath: string): boolean {
    return filePath.startsWith("__MACOSX/") || filePath === "__MACOSX";
}

/** @returns path without leading or trailing slash and backslashes converted to forward ones */
function normalizeFilePath(filePath: string): string {
    filePath = filePath.replace(/\\/g, "/");

    if (filePath.startsWith("/")) {
        filePath = filePath.substr(1);
    }

    if (filePath.endsWith("/")) {
        filePath = filePath.substr(0, filePath.length - 1);
    }

    return filePath;
}

function resolveNoteType(type: string | undefined): NoteType {
    // BC for ZIPs created in Trilium 0.57 and older
    switch (type) {
        case "relation-map":
            return "relationMap";
        case "note-map":
            return "noteMap";
        case "web-view":
            return "webView";
        case "geoMap":
            return "book";
    }

    if (isNoteType(type)) {
        return type;
    }
    return "text";

}

/**
 * Parses a raw CSV or XLSX entry into the Univer workbook JSON a spreadsheet note stores.
 * The parsers are dynamically imported so exceljs only loads when such a file is imported
 * (keeping it out of the core barrel and the standalone/browser bundle).
 */
async function convertSpreadsheetContent(mime: string, content: string | Uint8Array): Promise<string> {
    if (mime === XLSX_MIME) {
        const { parseXlsxToWorkbook } = await import("@triliumnext/commons/src/lib/spreadsheet/parse_from_xlsx.js");
        /* v8 ignore next -- a zip entry is read as bytes, and only a text entry is decoded to a string */
        const buffer = typeof content === "string" ? Buffer.from(content) : content;
        return JSON.stringify(await parseXlsxToWorkbook(buffer));
    }

    const { parseCsvToWorkbook } = await import("@triliumnext/commons/src/lib/spreadsheet/parse_from_csv.js");
    return JSON.stringify(parseCsvToWorkbook(processStringOrBuffer(content)));
}

export default {
    importZip
};
