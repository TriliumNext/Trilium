import {
    getImageAttachmentTitle, imageMimeForExtension, isAcceptedImageMime, isMarkdownMime,
    isReminderServiceLabel, NoteType
} from "@triliumnext/commons";
import mimeTypes from "mime-types";
import sanitize from "sanitize-filename";

import packageInfo from "../../../package.json" with { type: "json" };
import becca from "../../becca/becca.js";
import type BAttachment from "../../becca/entities/battachment.js";
import type BAttribute from "../../becca/entities/battribute.js";
import BBranch from "../../becca/entities/bbranch.js";
import type BNote from "../../becca/entities/bnote.js";
import type { Response } from "../../http_interface";
import dateUtils from "../utils/date.js";
import { getLog } from "../log.js";
import protectedSessionService from "../protected_session.js";
import TaskContext from "../task_context.js";
import { getZipProvider } from "../zip_provider.js";
import { getContentDisposition } from "../utils/index"
import { AdvancedExportOptions, ZipExportProviderData } from "./zip/abstract_provider.js";
import { getZipExportProviderFactory } from "./zip_export_provider_factory.js";
import { AttachmentMeta, AttributeMeta, ExportFormat, NoteMeta, NoteMetaFile } from "../../meta";
import { ValidationError } from "../../errors";
import { extname } from "../utils/path";
import { truncateUtf8Bytes } from "../utils/binary";
import {
    getArchivedLinkSuffix, getLinkAttachmentId, rewriteMarkdownContentLinks
} from "./rewrite_links.js";
import { stripListItemIds } from "./strip_list_item_ids.js";
import { getVirtualNoteAssets, referenceAssetsAsAttachments, type VirtualNoteAsset } from "../virtual_notes.js";

// Most filesystems cap a single path component at 255 bytes; keep exported file names within that.
const MAX_FILENAME_BYTES = 255;

/** How many siblings ahead of the one being written have their content prepared already. */
const PREPARE_WINDOW = 8;

/**
 * The note content, summed over the whole export, that can be loaded for preparing ahead of its
 * turn. Prepared content is not in the archive yet, so `waitForCapacity()` does not pace it.
 */
const PREPARE_AHEAD_BYTES = 32 * 1024 * 1024;

/** A note's data file content, ready to append; `note` is null for a clone's placeholder page. */
type PreparedNote =
    | { note: null; content: string | Uint8Array; loadedLength: 0 }
    | {
        note: BNote;
        content: string | Uint8Array | null;
        dateModified: Date;
        /** The length of the stored content that was loaded, counted against `PREPARE_AHEAD_BYTES`. */
        loadedLength: number;
    };

/**
 * Where the archive is written: a {@link Response} when a client asked for the download, or the
 * writable a {@link FileStream} exposes when it goes to disk. `"sendStatus" in destination` tells
 * the two apart — only the HTTP one carries a status code and headers.
 */
export type ZipExportDestination = Response | { write(chunk: string | Uint8Array): boolean; end(): unknown };

async function exportToZip(taskContext: TaskContext<"export">, branch: BBranch, format: ExportFormat, res: ZipExportDestination, setHeaders = true, zipExportOptions?: AdvancedExportOptions) {
    const archive = getZipProvider().createZipArchive();
    const rewriteFn = (zipExportOptions?.customRewriteLinks ? zipExportOptions?.customRewriteLinks(rewriteLinks, getNoteTargetUrl) : rewriteLinks);
    const provider = await buildProvider();
    const log = getLog();

    const noteIdToMeta: Record<string, NoteMeta> = {};
    /** The file holding the content of an image or file note in a share export, beside its page. */
    const noteIdToRawFileName: Record<string, string> = {};
    /** The files a virtual note's content links to, exported as attachments of that note. */
    const noteIdToVirtualAssets: Record<string, VirtualNoteAsset[]> = {};

    async function buildProvider() {
        const providerData: ZipExportProviderData = {
            getNoteTargetUrl,
            archive,
            branch,
            rewriteFn,
            zipExportOptions
        };

        if (format === "share") {
            const { ensureShareHighlighting } = await import("../../share/index.js");
            await ensureShareHighlighting();
        }

        return getZipExportProviderFactory()(format, providerData);
    }

    function getUniqueFilename(existingFileNames: Record<string, number>, fileName: string) {
        const lcFileName = fileName.toLowerCase();

        if (lcFileName in existingFileNames) {
            let index;
            let newName;

            do {
                index = existingFileNames[lcFileName]++;

                newName = `${index}_${lcFileName}`;
            } while (newName in existingFileNames);

            return `${index}_${fileName}`;
        }
        existingFileNames[lcFileName] = 1;

        return fileName;

    }

    function getDataFileName(type: NoteType | null, mime: string, baseFileName: string, existingFileNames: Record<string, number>): string {
        let fileName = baseFileName.trim();
        if (!fileName) {
            fileName = "note";
        }

        const existingExtension = extname(fileName).toLowerCase();
        const newExtension = provider.mapExtension(type, mime, existingExtension, format);

        // if the note is already named with the extension (e.g. "image.jpg"), then it's silly to append the exact same extension again
        const extension = newExtension && existingExtension !== `.${newExtension.toLowerCase()}` ? `.${newExtension}` : "";

        // sanitize() strips illegal filename characters; we then byte-truncate the base
        // name so the whole entry (extension included) stays within the 255-byte
        // filesystem limit without ever chopping the extension off long / multi-byte
        // titles and attachment names. This replaces the old arbitrary 30-char cap.
        const named = dropReplacedPictureExtension(fileName, existingExtension, newExtension);
        const base = truncateUtf8Bytes(sanitize(named), MAX_FILENAME_BYTES - extension.length);

        return getUniqueFilename(existingFileNames, `${base}${extension}`);
    }

    /** Names the file that holds a note's content as it is, keeping or deriving its extension. */
    function getRawFileName(mime: string, baseFileName: string, existingFileNames: Record<string, number>): string {
        const fileName = baseFileName.trim() || "note";
        const extension = extname(fileName) ? "" : `.${mimeTypes.extension(mime) || "dat"}`;
        const base = truncateUtf8Bytes(sanitize(fileName), MAX_FILENAME_BYTES - extension.length);

        return getUniqueFilename(existingFileNames, `${base}${extension}`);
    }

    /**
     * Whether the export can carry the title and content of `entity`: an unprotected one always,
     * a protected one only while the protected session is open and `excludeProtected` is not set.
     */
    function isReadable(entity: BNote | BAttachment) {
        return !entity.isProtected
            || (!zipExportOptions?.excludeProtected && protectedSessionService.isProtectedSessionAvailable());
    }

    function getTitle(note: BNote) {
        return isReadable(note) ? note.getTitleOrProtected() : "[protected]";
    }

    function createNoteMeta(branch: BBranch, parentMeta: Partial<NoteMeta>, existingFileNames: Record<string, number>): NoteMeta | null {
        const note = branch.getNote();

        if (note.hasOwnedLabel("excludeFromExport")) {
            return null;
        }

        const title = getTitle(note);
        const completeTitle = branch.prefix ? `${branch.prefix} - ${title}` : title;
        let baseFileName = sanitize(completeTitle);
        if (format === "share") {
            baseFileName = sanitize(note.getOwnedLabelValue("shareAlias") || baseFileName);
        }

        if (baseFileName.length > 200) {
            // the actual limit is 256 bytes(!) but let's be conservative
            baseFileName = baseFileName.substr(0, 200);
        }

        /* v8 ignore next 3 -- every caller passes a parent meta with a note path */
        if (!parentMeta.notePath) {
            throw new Error("Missing parent note path.");
        }
        const notePath = parentMeta.notePath.concat([note.noteId]);

        if (note.noteId in noteIdToMeta) {
            const extension = provider.mapExtension("text", "text/html", "", format);
            const fileName = getUniqueFilename(existingFileNames, `${baseFileName}.clone.${extension}`);

            const meta: NoteMeta = {
                isClone: true,
                noteId: note.noteId,
                notePath,
                title: getTitle(note),
                prefix: branch.prefix,
                dataFileName: fileName,
                type: "text", // export will have text description
                format: (format === "markdown" ? "markdown" : "html")
            };
            return meta;
        }

        const meta: Partial<NoteMeta> = {};
        meta.isClone = false;
        meta.noteId = note.noteId;
        meta.notePath = notePath;
        meta.title = getTitle(note);
        meta.notePosition = branch.notePosition;
        meta.prefix = branch.prefix;
        meta.isExpanded = branch.isExpanded;
        meta.type = note.type;
        meta.mime = note.mime;
        meta.attributes = note.getOwnedAttributes()
            .filter((attribute) => !isRebuiltOnImport(attribute)
                && !isReminderServiceLabel(attribute.name))
            .map((attribute) => {
                const attrMeta: AttributeMeta = {
                    type: attribute.type,
                    name: attribute.name,
                    value: attribute.value,
                    isInheritable: attribute.isInheritable,
                    position: attribute.position
                };

                return attrMeta;
            });

        taskContext.increaseProgressCount();

        if (note.type === "text") {
            meta.format = (format === "markdown" ? "markdown" : "html");
        }

        noteIdToMeta[note.noteId] = meta as NoteMeta;

        // sort children for having a stable / reproducible export format
        note.sortChildren();
        const childBranches = note.getChildBranches().filter((branch) => branch?.noteId !== "_hidden");

        let shouldIncludeFile = isReadable(note);
        if (format !== "share") {
            shouldIncludeFile = shouldIncludeFile && (note.getContent().length > 0 || childBranches.length === 0);
        }

        // if it's a leaf, then we'll export it even if it's empty
        if (shouldIncludeFile) {
            if (format === "share" && (note.type === "image" || note.type === "file")) {
                noteIdToRawFileName[note.noteId] = getRawFileName(note.mime, baseFileName, existingFileNames);
            }
            meta.dataFileName = getDataFileName(note.type, note.mime, baseFileName, existingFileNames);
        }

        const attachments = note.getPortableAttachments().filter(isReadable);
        meta.attachments = attachments
            .toSorted((a, b) => String(a.attachmentId).localeCompare(String(b.attachmentId), "en"))
            .map((attachment) => {
                const attMeta: AttachmentMeta = {
                    attachmentId: attachment.attachmentId,
                    title: attachment.title,
                    role: attachment.role,
                    mime: attachment.mime,
                    position: attachment.position,
                    dataFileName: getDataFileName(null, attachment.mime, `${baseFileName  }_${  attachment.title}`, existingFileNames)
                };
                return attMeta;
            });

        if (note.isVirtual) {
            const assets = getVirtualNoteAssets(note.noteId);
            noteIdToVirtualAssets[note.noteId] = assets;
            for (const [index, asset] of assets.entries()) {
                meta.attachments.push({
                    attachmentId: asset.id,
                    title: asset.title,
                    role: asset.mime.startsWith("image/") ? "image" : "file",
                    mime: asset.mime,
                    position: (index + 1) * 10,
                    dataFileName: getDataFileName(null, asset.mime, `${baseFileName}_${asset.title}`, existingFileNames)
                });
            }
        }

        if (childBranches.length > 0) {
            meta.dirFileName = getUniqueFilename(existingFileNames, baseFileName);
            meta.children = [];

            // namespace is shared by children in the same note
            const childExistingNames = {};

            for (const childBranch of childBranches) {
                /* v8 ignore next 3 -- becca holds a branch for every child of a note it holds */
                if (!childBranch) {
                    continue;
                }

                const note = createNoteMeta(childBranch, meta as NoteMeta, childExistingNames);

                // can be undefined if export is disabled for this note
                if (note) {
                    meta.children.push(note);
                }
            }
        }

        return meta as NoteMeta;
    }

    function getNoteTargetUrl(targetNoteId: string, sourceMeta: NoteMeta, fileNameOverride?: string): string | null {
        const targetMeta = noteIdToMeta[targetNoteId];

        if (!targetMeta || !targetMeta.notePath || !sourceMeta.notePath) {
            return null;
        }

        const targetPath = targetMeta.notePath.slice();
        const sourcePath = sourceMeta.notePath.slice();

        // > 1 for the edge case that targetPath and sourcePath are exact same (a link to itself)
        while (targetPath.length > 1 && sourcePath.length > 1 && targetPath[0] === sourcePath[0]) {
            targetPath.shift();
            sourcePath.shift();
        }

        let url = "../".repeat(sourcePath.length - 1);

        for (let i = 0; i < targetPath.length - 1; i++) {
            const meta = noteIdToMeta[targetPath[i]];
            if (meta === rootMeta && format === "share") {
                continue;
            }

            /* v8 ignore next 3 -- an ancestor of the target has children, so it has a directory */
            if (meta.dirFileName) {
                url += `${encodeURIComponent(meta.dirFileName)}/`;
            }
        }

        const meta = noteIdToMeta[targetPath[targetPath.length - 1]];

        // link can target note which is only "folder-note" and as such, will not have a file in an export
        url += encodeURIComponent(fileNameOverride ?? (meta.dataFileName || meta.dirFileName || ""));

        return url;
    }

    /**
     * The path from the file of `sourceMeta` to the file of the attachment `attachmentId` of the
     * note `ownerId`, or `null` when the export holds no such file.
     */
    function getAttachmentTargetUrl(ownerId: string, attachmentId: string, sourceMeta: NoteMeta) {
        const attachmentMeta = noteIdToMeta[ownerId]?.attachments
            ?.find((meta) => meta.attachmentId === attachmentId);

        return attachmentMeta
            ? getNoteTargetUrl(ownerId, sourceMeta, attachmentMeta.dataFileName)
            : null;
    }

    /**
     * Resolves an `api/images/<noteId>` embed to the file that actually holds the image. For a
     * mermaid or canvas note that is the exported `*-export.svg` attachment sitting next to the
     * note's data file, not the data file itself — which holds the diagram source, or the note's
     * own HTML page in a share export, and renders as a broken image.
     */
    function getEmbeddedImageUrl(targetNoteId: string, sourceMeta: NoteMeta): string | null {
        // `targetMeta` is undefined when the embedded note lies outside the exported subtree. It is
        // typed as always present, so guard it explicitly rather than leaning on `attachmentTitle`
        // happening to be undefined in that case.
        const targetMeta = noteIdToMeta[targetNoteId];
        const attachmentTitle = getImageAttachmentTitle(targetMeta?.type, targetMeta?.mime);
        const attachmentMeta = targetMeta && attachmentTitle
            ? targetMeta.attachments?.find((attMeta) => attMeta.title === attachmentTitle)
            : undefined;

        // Falls back to the note's own data file when the attachment was never generated.
        return getNoteTargetUrl(targetNoteId, sourceMeta,
            attachmentMeta?.dataFileName ?? noteIdToRawFileName[targetNoteId]);
    }

    function rewriteLinks(content: string, noteMeta: NoteMeta): string {
        content = content.replace(/src="[^"]*api\/images\/([a-zA-Z0-9_]+)\/[^"]*"/g, (match, targetNoteId) => {
            const url = getEmbeddedImageUrl(targetNoteId, noteMeta);

            return url ? `src="${url}"` : match;
        });

        // `data-image` and `data-favicon` are where link previews (section.link-embed /
        // span.link-mention) keep their two picture references; both point at the exported
        // attachment file just like an <img> src.
        content = content.replace(/(src|data-image|data-favicon)="[^"]*api\/attachments\/([a-zA-Z0-9_]+)\/image\/[^"]*"/g, (match, attrName, targetAttachmentId) => {
            const url = findAttachment(targetAttachmentId);

            return url ? `${attrName}="${url}"` : match;
        });

        // The last note of the path of a link to an attachment is the owner of the attachment. A
        // shared page keeps the query and the fragment that `renderNoteForExport()` wrote.
        const link = /href="[^"]*#root[a-zA-Z0-9_\/]*\/([a-zA-Z0-9_]+)([^"]*)"/g;
        content = content.replace(link, (match, targetNoteId, suffix) => {
            const attachmentId = getLinkAttachmentId(suffix);
            const url = attachmentId
                ? getAttachmentTargetUrl(targetNoteId, attachmentId, noteMeta)
                : getNoteTargetUrl(targetNoteId, noteMeta);
            const linkSuffix = format === "share"
                ? suffix
                : getArchivedLinkSuffix(suffix, "attribute");

            return url ? `href="${url}${linkSuffix}"` : match;
        });

        if (format === "share") {
            // A PDF's frame and a file's download button reach the note's content through the API.
            const apiUrl = /(src="|location\.href=')[^"']*api\/notes\/([a-zA-Z0-9_]+)\/(?:download|view)(["'])/g;
            content = content.replace(apiUrl, (match, prefix, targetNoteId, quote) => {
                const url = getNoteTargetUrl(targetNoteId, noteMeta, noteIdToRawFileName[targetNoteId]);

                return url ? `${prefix}${url}${quote}` : match;
            });
        }

        return content;

        function findAttachment(targetAttachmentId: string) {
            let url;

            /* v8 ignore next -- only a clone has no attachment list, and its content links to no attachment */
            const attachmentMeta = (noteMeta.attachments || []).find((attMeta) => attMeta.attachmentId === targetAttachmentId);
            if (attachmentMeta) {
                // easy job here, because attachment will be in the same directory as the note's data file.
                url = attachmentMeta.dataFileName;
            } else {
                log.info(`Could not find attachment meta object for attachmentId '${targetAttachmentId}'`);
            }
            return url;
        }
    }

    async function prepareContent(title: string, content: string | Uint8Array, noteMeta: NoteMeta, note?: BNote): Promise<string | Uint8Array> {
        const isText = ["html", "markdown"].includes(noteMeta?.format || "");
        if (isText) {
            content = content.toString();
        }

        // Text notes store HTML regardless of the export format, so strip CKEditor's per-list-item
        // bookkeeping before the provider runs: gone from HTML exports and from the raw-HTML tables
        // that survive Markdown conversion alike.
        if (noteMeta?.type === "text" && typeof content === "string") {
            content = stripListItemIds(content);
        }

        if (note?.isVirtual && typeof content === "string") {
            /* v8 ignore next -- createNoteMeta records the assets of every virtual note it exports */
            content = referenceAssetsAsAttachments(note.noteId, content, noteIdToVirtualAssets[note.noteId] ?? []);
        }

        content = await provider.prepareContent(title, content, noteMeta, note, branch);

        // Rewrite markdown-style links for code notes with markdown MIME.
        // These notes store content as markdown (not HTML), so the HTML-based
        // rewriteLinks in the providers won't match their link syntax.
        if (note?.type === "code" && isMarkdownMime(note.mime) && typeof content === "string") {
            content = rewriteMarkdownContentLinks(
                content, noteMeta, getNoteTargetUrl, getAttachmentTargetUrl);
        }

        return content;
    }

    let preparedLength = 0;

    /**
     * Prepares the content of a note's data file. Starting it ahead of {@link saveNote} lets the
     * conversions of several siblings run while the archive is still written strictly in order.
     */
    function startPreparing(noteMeta: NoteMeta): Promise<PreparedNote> {
        const prepared = prepareNote(noteMeta);
        // Awaited by saveNote in archive order; until then a rejection is not unhandled.
        prepared.catch(() => {});
        return prepared;
    }

    async function prepareNote(noteMeta: NoteMeta): Promise<PreparedNote> {
        /* v8 ignore next 3 -- createNoteMeta sets the id and title of every meta */
        if (!noteMeta.noteId || noteMeta.title === undefined) {
            throw new Error("Missing note meta.");
        }

        if (noteMeta.isClone) {
            const targetUrl = getNoteTargetUrl(noteMeta.noteId, noteMeta);
            const content = `<p>This is a clone of a note. Go to its <a href="${targetUrl}">primary location</a>.</p>`;

            return {
                note: null,
                content: await prepareContent(noteMeta.title, content, noteMeta, undefined),
                loadedLength: 0
            };
        }

        const note = becca.getNote(noteMeta.noteId);
        /* v8 ignore next 3 -- the meta was built from this note in becca */
        if (!note) {
            throw new Error("Unable to find note.");
        }
        /* v8 ignore next 3 -- a note in becca is saved, so it has a modification date */
        if (!note.utcDateModified) {
            throw new Error("Unable to find modification date.");
        }

        const stored = noteMeta.dataFileName ? note.getContent() : null;
        const loadedLength = stored?.length ?? 0;
        preparedLength += loadedLength;
        const content = stored !== null
            ? await prepareContent(noteMeta.title, stored, noteMeta, note)
            : null;
        const dateModified = dateUtils.parseDateTime(note.utcDateModified);
        return { note, content, dateModified, loadedLength };
    }

    async function saveNote(noteMeta: NoteMeta, filePathPrefix: string, prepared = startPreparing(noteMeta)) {
        const preparedNote = await prepared;
        preparedLength -= preparedNote.loadedLength;

        if (preparedNote.note === null) {
            archive.append(preparedNote.content, { name: filePathPrefix + noteMeta.dataFileName });

            return;
        }

        const { note, content, dateModified } = preparedNote;

        if (noteMeta.dataFileName && content !== null) {
            archive.append(content, {
                name: filePathPrefix + noteMeta.dataFileName,
                date: dateModified,
                store: shouldStoreUncompressed(noteMeta.mime)
            });

            // Pace the synchronous tree walk against the archive's drain so the
            // whole export isn't buffered into archiver's queue at once.
            await archive.waitForCapacity?.();
        }

        const rawFileName = noteIdToRawFileName[note.noteId];
        if (rawFileName) {
            archive.append(note.getContent(), {
                name: filePathPrefix + rawFileName,
                date: dateModified,
                store: shouldStoreUncompressed(noteMeta.mime)
            });

            await archive.waitForCapacity?.();
        }

        taskContext.increaseProgressCount();

        /* v8 ignore next -- createNoteMeta gives every note it exports a list of attachments */
        const attachmentMetas = noteMeta.attachments || [];
        for (const attachmentMeta of attachmentMetas) {
            /* v8 ignore next 3 -- every exported attachment has an id */
            if (!attachmentMeta.attachmentId) {
                continue;
            }

            const asset = noteIdToVirtualAssets[note.noteId]?.find((a) => a.id === attachmentMeta.attachmentId);
            // getContent() already returns a string or a Uint8Array; the binary
            // case can be appended as-is (the zip provider handles the Buffer
            // conversion), so avoid an extra full copy of the blob here.
            const content = asset
                ? await asset.getContent()
                : note.getAttachmentById(attachmentMeta.attachmentId).getContent();
            if (content === null) {
                log.info(`Could not read asset '${attachmentMeta.title}' of virtual note '${note.noteId}', leaving it out of the export.`);
                continue;
            }

            archive.append(content, {
                name: filePathPrefix + attachmentMeta.dataFileName,
                date: dateModified,
                store: shouldStoreUncompressed(attachmentMeta.mime)
            });

            await archive.waitForCapacity?.();
        }

        if (noteMeta.children?.length || 0 > 0) {
            const directoryPath = filePathPrefix !== "" || format !== "share" ? filePathPrefix + noteMeta.dirFileName : "";

            // create directory
            if (directoryPath) {
                archive.append("", { name: `${directoryPath}/`, date: dateModified });
            }

            /* v8 ignore next -- the enclosing check found children */
            const children = noteMeta.children || [];
            const windowSize = provider.concurrentPrepare && !zipExportOptions?.customRewriteLinks ? PREPARE_WINDOW : 1;
            const preparing = new Map<number, Promise<PreparedNote>>();
            let nextToStart = 0;
            for (const [ index, childMeta ] of children.entries()) {
                // Only a note with a `format` is converted. Loading any other note early saves no
                // time, so `saveNote()` loads it when its turn comes.
                for (; nextToStart < Math.min(children.length, index + windowSize); nextToStart++) {
                    if (preparedLength >= PREPARE_AHEAD_BYTES) {
                        break;
                    }
                    if (children[nextToStart].format) {
                        preparing.set(nextToStart, startPreparing(children[nextToStart]));
                    }
                }
                const prepared = preparing.get(index);
                preparing.delete(index);
                await saveNote(childMeta, `${directoryPath}/`, prepared);
            }
        }
    }

    const existingFileNames: Record<string, number> = format === "html" ? { navigation: 0, index: 1 } : {};
    const rootMeta = createNoteMeta(branch, { notePath: [] }, existingFileNames);
    if (!rootMeta) {
        throw new Error("Unable to create root meta.");
    }

    const metaFile: NoteMetaFile = {
        formatVersion: 2,
        appVersion: packageInfo.version,
        files: [rootMeta]
    };

    provider.prepareMeta(metaFile);

    for (const noteMeta of Object.values(noteIdToMeta)) {
        // filter out relations which are not inside this export
        noteMeta.attributes = noteMeta.attributes?.filter((attr) => {
            if (attr.type !== "relation") {
                return true;
            } else if (attr.value in noteIdToMeta) {
                return true;
            } else if (attr.value === "root" || attr.value?.startsWith("_")) {
                // relations to "named" noteIds can be preserved
                return true;
            }
            return false;
        });
    }

    const note = branch.getNote();
    const zipFileName = `${branch.prefix ? `${branch.prefix} - ` : ""}${getTitle(note)}.zip`;

    if (setHeaders && "setHeader" in res) {
        res.setHeader("Content-Disposition", getContentDisposition(zipFileName));
        res.setHeader("Content-Type", "application/zip");
    }

    // Start streaming to the destination *before* appending content. The archiver
    // drains each appended blob as it is added, so memory stays bounded instead of
    // buffering the whole export. Trade-off: a failure while reading content mid-
    // export can no longer produce a clean HTTP error (bytes are already on the
    // wire); the validation that can fail cleanly runs in createNoteMeta() above.
    archive.pipe(res);

    const metaFileJson = JSON.stringify(metaFile, null, "\t");

    archive.append(metaFileJson, { name: "!!!meta.json" });

    // The metadata pass above already drove the bare progress count. Reset it and seed the total with the
    // number of notes about to be written so the content-writing pass renders a clean 0→100% progress bar.
    taskContext.resetProgressCount();
    const noteCount = countMetaNodes(rootMeta);
    taskContext.setTotalCount(noteCount);

    // A single summary line instead of one log entry per note — per-note logging floods the log file and
    // stdout on large exports (e.g. 20k lines for a 20k-note subtree) for no operational benefit.
    log.info(`Exporting ${noteCount} notes with format '${format}'`);

    try {
        await saveNote(rootMeta, "");
    } catch (e: unknown) {
        // The archive is already streaming, so the failure cannot become an error response. Closing
        // the destination fails the download or the file instead of leaving it open. `destroy()`
        // gets no error: a file stream would emit it with no listener and crash the process.
        if ("destroy" in res && typeof res.destroy === "function") {
            res.destroy();
        }
        throw e;
    }

    provider.afterDone(rootMeta);

    await archive.finalize();

    // Report success here only for an HTTP response, whose bytes are on the wire once finalize() resolves.
    // A file (or other) stream isn't durably written until its "finish" event — which the caller awaits via
    // waitForFinish() — so for those the caller emits taskSucceeded after the flush, not here, to avoid
    // reporting success before a late write error (e.g. a full disk) leaves a truncated archive.
    if ("setHeader" in res) {
        taskContext.taskSucceeded(null);
    }
}

/**
 * Whether the importer discards the attribute and rebuilds it from the note's content, which
 * `saveLinks()` does for `internalLink`, `imageLink` and the `internalBookmark` labels. Exporting
 * those writes a set nothing reads back, in an order that differs between a note the editor has
 * appended a link to and the same note derived on import. `includeNoteLink` and `relationMapLink`
 * stay: `services/import/zip.ts` reads them to remap note ids inside the content it imports.
 */
function isRebuiltOnImport(attribute: BAttribute): boolean {
    return attribute.type === "relation"
        ? [ "internalLink", "imageLink" ].includes(attribute.name)
        : attribute.name === "internalBookmark";
}

/** Counts the notes in a metadata tree — i.e. the number of `saveNote()` calls the content-writing pass will make. */
function countMetaNodes(meta: NoteMeta): number {
    let count = 1;
    for (const child of meta.children || []) {
        count += countMetaNodes(child);
    }
    return count;
}

async function exportToZipFile(noteId: string, format: ExportFormat, zipFilePath: string, zipExportOptions?: AdvancedExportOptions) {
    const { destination, waitForFinish } = getZipProvider().createFileStream(zipFilePath);
    const taskContext = new TaskContext("no-progress-reporting", "export", null);

    const note = becca.getNote(noteId);

    if (!note) {
        throw new ValidationError(`Note ${noteId} not found.`);
    }

    await exportToZip(taskContext, note.getParentBranches()[0], format, destination as ZipExportDestination, false, zipExportOptions);
    await waitForFinish();

    getLog().info(`Exported '${noteId}' with format '${format}' to '${zipFilePath}'`);
}

/**
 * Streams a subtree (branch) export straight to a file on disk, reporting
 * progress/success/failure over the WebSocket via `taskId`. Used by the desktop
 * "native export" flow, which writes directly to a user-chosen path instead of
 * routing a potentially multi-GB archive through an in-memory HTTP response.
 */
async function exportBranchToZipFile(branchId: string, format: ExportFormat, zipFilePath: string, taskId: string) {
    const branch = becca.getBranch(branchId);
    if (!branch) {
        throw new ValidationError(`Branch ${branchId} not found.`);
    }

    const taskContext = new TaskContext(taskId, "export", null);
    const { destination, waitForFinish } = getZipProvider().createFileStream(zipFilePath);

    try {
        await exportToZip(taskContext, branch, format, destination as ZipExportDestination, false);
        await waitForFinish();
        // exportToZip defers success for non-HTTP destinations: only now, with the file fully flushed to
        // disk, is the export genuinely complete — so report it here rather than before the final write.
        taskContext.taskSucceeded(null);
    } catch (e: unknown) {
        taskContext.reportError(`Export failed with error: ${e instanceof Error ? e.message : String(e)}`);
        throw e;
    }

    getLog().info(`Exported branch '${branchId}' with format '${format}' to '${zipFilePath}'`);
}

export default {
    exportToZip,
    exportToZipFile,
    exportBranchToZipFile
};

/**
 * Whether a payload of the given MIME type is already compressed and should be
 * stored uncompressed in a ZIP rather than re-deflated. Deflating these wastes
 * CPU (often the export bottleneck) for negligible — sometimes negative — size
 * change. Conservative: anything not known-compressed returns false and is
 * compressed normally, so text/HTML/SVG/JSON/code all still deflate.
 */
export function shouldStoreUncompressed(mime: string | undefined | null): boolean {
    if (!mime) {
        return false;
    }
    const m = mime.toLowerCase().split(";")[0].trim();

    // Codec-compressed media. PCM/AIFF are uncompressed, so let them deflate.
    if (m.startsWith("video/")) {
        return true;
    }
    if (m.startsWith("audio/")) {
        return !UNCOMPRESSED_AUDIO.has(m);
    }

    return ALREADY_COMPRESSED.has(m) || isZipBasedContainer(m);
}

/**
 * The name with the extension the new one is about to replace taken off it, where that is what is
 * happening — otherwise the name unchanged.
 *
 * A picture is the one thing whose extension gets *substituted* rather than added to: an image
 * converted to JPEG on upload keeps a `.png` title, and the export renames it. Appending there
 * produces `image.png.jpg`.
 *
 * Everywhere else the extension is only ever added to a name that had none of its own, and taking
 * a trailing dot-suffix off would do real damage: `extname` reads "v0.48" as ending in ".48", so a
 * release note by that name would export as "v0.md". Restricting this to a picture replacing a
 * picture is what keeps a suffix that merely looks like an extension out of reach — the check is
 * against the media types those extensions name, not against the text.
 */
function dropReplacedPictureExtension(fileName: string, existingExtension: string, newExtension: string | null): string {
    if (!existingExtension || !newExtension || !namesPicture(existingExtension) || !namesPicture(newExtension)) {
        return fileName;
    }

    return fileName.slice(0, -existingExtension.length);
}

/** Whether an extension is one a picture is written with, dotted or not. */
function namesPicture(extension: string): boolean {
    return !!extension && isAcceptedImageMime(imageMimeForExtension(extension));
}

// Office / e-book / package formats that are ZIP containers under the hood.
function isZipBasedContainer(mime: string): boolean {
    return (
        mime.startsWith("application/vnd.openxmlformats-officedocument.") || // docx/xlsx/pptx
        mime.startsWith("application/vnd.oasis.opendocument.") ||            // odt/ods/odp
        mime === "application/epub+zip" ||
        mime === "application/java-archive" ||
        mime === "application/vnd.android.package-archive"
    );
}

const UNCOMPRESSED_AUDIO = new Set([
    "audio/wav", "audio/x-wav", "audio/wave", "audio/aiff", "audio/x-aiff"
]);

const ALREADY_COMPRESSED = new Set([
    // Raster images (SVG/BMP/ICO/TIFF deliberately excluded — they deflate well)
    "image/jpeg", "image/png", "image/gif", "image/webp",
    "image/avif", "image/heic", "image/heif", "image/jp2", "image/apng",
    // Archives / compressed streams
    "application/zip", "application/x-zip-compressed", "application/gzip",
    "application/x-gzip", "application/x-bzip2", "application/x-xz",
    "application/x-7z-compressed", "application/x-rar-compressed",
    "application/x-apple-diskimage",
    // Already-compressed documents / fonts
    "application/pdf", "font/woff", "font/woff2"
]);
