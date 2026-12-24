import { isHandwritingNote, isImageAttachmentRole, isSvgMime, NOTE_TYPE_IMAGE_ATTACHMENTS, toLinkMapDepth } from "@triliumnext/commons";
import { getShareLink } from "@triliumnext/share-theme/model/page";
import ejs from "ejs";
import { t } from "i18next";

import becca from "../becca/becca.js";
import type BNote from "../becca/entities/bnote.js";
import { type ByteRange, parseRangeHeader } from "../routes/partial_content.js";
import attributeService from "../services/attributes.js";
import { initAsSystem } from "../services/context.js";
import { getCrypto } from "../services/encryption/crypto.js";
import { canOnlyAdminsEdit } from "../services/script_trust.js";
import searchService from "../services/search/services/search.js";
import SearchContext from "../services/search/search_context.js";
import * as sanitize from "../services/sanitizer.js";
import {
    decodeBase64, decodeUtf8, encodeUtf8, wrapStringOrBuffer
} from "../services/utils/binary.js";
import * as utils from "../services/utils/index.js";
import { readShareTemplate, renderNoteContent } from "./content_renderer.js";
import {
    buildFrocaRows, buildVisibleNoteMap, buildVisibleRelationMap, buildVisibleScriptBundle,
    getAttachmentRow, getBlobRow
} from "./froca_payload.js";
import { SHARE_ROUTE_PATHS, type ShareRoutePath } from "./route_paths.js";
import { isShareReady } from "./share_provider.js";
import shareRoot from "./share_root.js";
import type SAttachment from "./shaca/entities/sattachment.js";
import type SNote from "./shaca/entities/snote.js";
import shaca from "./shaca/shaca.js";
import shacaLoader from "./shaca/shaca_loader.js";

/** A share request, reduced to what the handlers read, so both Express and the browser can supply it. */
export interface ShareRequest {
    /** The full request path, such as `/share/my-alias`. */
    path: string;
    params: Record<string, string | undefined>;
    query: Record<string, string | string[] | undefined>;
    /** Returns the named request header, or `undefined` when the caller did not send it. */
    getHeader(name: string): string | undefined;
    /**
     * Called at most once per request when it sends HTTP Basic credentials that a note refuses and
     * that match no `#shareCredentials` label, so the transport can limit password guessing.
     */
    onCredentialGuess?: () => void;
}

/** What a handler answers with, for the caller's transport to write out. */
export interface ShareReply {
    status: number;
    headers: Record<string, string>;
    /** Absent on a reply that carries none, such as a redirect. */
    body?: string | Uint8Array;
    /** Where to send the caller, instead of a body. */
    redirect?: string;
}

export interface ShareRoute {
    /** Express-style pattern, such as `/share/api/notes/:noteId`. */
    path: ShareRoutePath;
    handle(req: ShareRequest): ShareReply;
}

/** Returns the share routes, in the order {@link SHARE_ROUTE_PATHS} lays down. */
export function getShareRoutes(): ShareRoute[] {
    return SHARE_ROUTE_PATHS.map((path) => ({ path, handle: HANDLERS[path] }));
}

/** Returns the handler for one share path, for a router that registered the paths on their own. */
export function getShareRoute(path: ShareRoutePath): ShareRoute {
    return { path, handle: HANDLERS[path] };
}

/**
 * Runs a share handler, turning the replies its access checks raise into the handler's own result.
 * Every transport adapter dispatches through this rather than calling {@link ShareRoute.handle}.
 * A visitor is not a user, and the `#share` labels decide what is published, so the handler runs
 * as a system scope.
 */
export function handleShareRequest(route: ShareRoute, req: ShareRequest): ShareReply {
    if (!isShareReady()) {
        return {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
            body: "The application is still initializing. Please try again in a moment."
        };
    }

    try {
        return initAsSystem(() => {
            shacaLoader.ensureLoad();

            const canRead = (note: SNote) => hasCredentialAccess(note, req);
            return shaca.withContentReader(canRead, () => route.handle(req));
        });
    } catch (e: unknown) {
        if (e instanceof ShareReplyError) {
            return e.reply;
        }

        throw e;
    }
}

const HANDLERS: Record<ShareRoutePath, (req: ShareRequest) => ShareReply> = {
    "/share/api/notes/:noteId/download": downloadNote,
    "/share/api/notes/:noteId/view": viewNote,
    "/share/api/notes/:noteId/attachments": getNoteAttachments,
    "/share/api/notes/:noteId/blob": getNoteBlob,
    "/share/api/notes/:noteId": getNote,
    "/share/api/notes": searchNotes,
    "/share/api/images/:noteId/:filename": getImage,
    "/share/api/attachments/:attachmentId/image/:filename": getAttachmentImage,
    "/share/api/attachments/:attachmentId/download": downloadAttachment,
    "/share/api/attachments/:attachmentId/all": getSiblingAttachments,
    "/share/api/attachments/:attachmentId/blob": getAttachmentBlob,
    "/share/api/tree": loadTree,
    "/share/api/search/lint": lintSearch,
    "/share/api/search": searchInSubtree,
    "/share/api/attribute-names": getAttributeNames,
    "/share/api/note-map/:noteId/:mapType": getNoteMap,
    "/share/api/relation-map/:noteId": getRelationMap,
    "/share/api/script/bundle/:noteId": getScriptBundle,
    "/share/": getShareRoot,
    "/share/:shareId": getShareNote
};

/** Carries a finished reply out of the access checks, which run several frames below the handler. */
class ShareReplyError extends Error {
    constructor(readonly reply: ShareReply) {
        super(`Share request rejected with ${reply.status}.`);
    }
}

function getShareRoot(req: ShareRequest): ShareReply {
    if (!req.path.endsWith("/")) {
        return { status: 302, headers: {}, redirect: "../share/" };
    }

    if (!shaca.shareRootNote) {
        return jsonReply(404, { message: "Share root note not found" });
    }

    return renderNote(shaca.shareRootNote, req);
}

function getShareNote(req: ShareRequest): ShareReply {
    const shareId = req.params.shareId ?? "";
    if (!Object.hasOwn(shaca.notes, shareId)) {
        return renderNote(shaca.aliasToNote[shareId], req);
    }

    // An app view links a note it knows only by ID to `./<noteId>`, which lands on its own link.
    const note = shaca.notes[shareId];
    if (typeof req.query.raw === "undefined") {
        checkNoteAccess(note.noteId, req);
        const { href, isExternal } = getShareLink(note, sanitize.sanitizeUrl);
        // A member's note does not send visitors to another site from an address of the instance.
        const canRedirect = !isExternal || canOnlyAdminsEdit(note.noteId);
        if (canRedirect && href !== `./${note.noteId}`) {
            return { status: 302, headers: {}, redirect: href };
        }
    }
    return renderNote(note, req);
}

function renderNote(note: SNote | undefined, req: ShareRequest): ShareReply {
    if (!note) {
        return render404();
    }

    // Raises the refusal when the caller may not read this note; the note it returns is this one.
    checkNoteAccess(note.noteId, req);

    const headers = noIndexHeaders(note);

    if (note.isLabelTruthy("shareRaw") || typeof req.query.raw !== "undefined") {
        // A protected note is shown as a placeholder by renderNoteContent() below, but the raw
        // branch streams note.getContent() directly, so it must refuse protected notes
        // (GHSA-xmv9-3v98-7gq8).
        if (note.isProtected) {
            return render404();
        }

        // For SVG content, add a restrictive Content-Security-Policy to prevent stored XSS via
        // script execution (CWE-79). HTML is intentionally served unrestricted here: serving raw
        // HTML requires the `#shareRaw` attribute (or an explicit `?raw`), and `#shareRaw` is
        // flagged dangerous (see builtin_attributes.ts), so the instance owner is deliberately
        // opting in to serve their own scriptable content. Restricting it would break legitimate
        // self-contained HTML pages.
        if (isSvgMime(note.mime)) {
            headers["Content-Security-Policy"] = utils.SVG_CONTENT_SECURITY_POLICY;
            headers["X-Content-Type-Options"] = "nosniff";
        } else if (!canOnlyAdminsEdit(note.noteId)) {
            headers["Content-Security-Policy"] = MEMBER_SCRIPT_POLICY;
        }

        headers["Content-Type"] = note.mime;

        return { status: 200, headers, body: note.getContent() };
    }

    headers["Content-Type"] = "text/html; charset=utf-8";
    if (hasScriptOfMember(note)) {
        headers["Content-Security-Policy"] = MEMBER_SCRIPT_POLICY;
    }

    return {
        status: 200,
        headers,
        body: renderNoteContent(note, (embeddedNote) => isAccessible(embeddedNote, req))
    };
}

/**
 * The policy of a page with code that a member can edit. Without `allow-same-origin`, the code
 * cannot use the session of the user who opens the page.
 */
const MEMBER_SCRIPT_POLICY = "sandbox allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox";

/** Whether someone other than the admins can edit the `~shareJs` or `~shareHtml` code of the page. */
function hasScriptOfMember(note: SNote) {
    return [ ...note.getRelations("shareJs"), ...note.getRelations("shareHtml") ]
        .some((relation) => !canOnlyAdminsEdit(relation.note.noteId) || !canOnlyAdminsEdit(relation.value));
}

function getNote(req: ShareRequest): ShareReply {
    // A protected note's labels are not encrypted, so its JSON would serve their values.
    const note = checkNoteContentAccess(req.params.noteId ?? "", req);

    return jsonReply(200, note.getPojo(), noIndexHeaders(note));
}

/**
 * The notes named by `?noteIds=` (comma-separated), as the rows the client's froca loads, so that an
 * app view on a shared page reads notes the page did not embed. Notes the caller cannot access are
 * left out.
 */
function loadTree(req: ShareRequest): ShareReply {
    const noteIds = String(req.query.noteIds ?? "").split(",").filter(Boolean);
    const canAccess = (note: SNote) => isAccessible(note, req);
    const notes = noteIds.flatMap((noteId) => {
        const note = shaca.getNote(noteId);
        return note && canAccess(note) ? [ note ] : [];
    });
    return jsonReply(200, buildFrocaRows(notes, canAccess));
}

/**
 * Answers a view of the note map the app draws of a shared note, with only the notes a visitor of
 * the share can read and the links between them. The tree leaves out the notes the share tree does
 * not list. The relations to leave out or to keep come as repeated `excludeRelation` and
 * `includeRelation` parameters, and the number of relations the link map follows as `depth`.
 */
function getNoteMap(req: ShareRequest): ShareReply {
    const mapRoot = becca.getNote(checkNoteAccess(req.params.noteId ?? "", req).noteId);
    const { mapType } = req.params;
    if (!mapRoot || (mapType !== "tree" && mapType !== "link" && mapType !== "rootLinks")) {
        return jsonReply(404, { message: `No note map of '${req.params.noteId}'.` });
    }

    const toNames = (value: string | string[] | undefined) => [ value ?? [] ].flat();
    return jsonReply(200, buildVisibleNoteMap(mapRoot, mapType, {
        excludeRelations: toNames(req.query.excludeRelation),
        includeRelations: toNames(req.query.includeRelation),
        depth: toLinkMapDepth(req.query.depth)
    }, (noteId) => isReadable(noteId, req) && (mapType !== "tree" || isListedInShareTree(noteId))));
}

/**
 * Answers the relations a shared relation map note draws between the notes placed on it, of which
 * only those a visitor of the share can read. The notes are read from the map's own content.
 */
function getRelationMap(req: ShareRequest): ShareReply {
    const mapNote = checkNoteContentAccess(req.params.noteId ?? "", req);
    return jsonReply(200, buildVisibleRelationMap(mapNote.noteId, mapNote.getContent(),
        (noteId) => isReadable(noteId, req)));
}

/**
 * Answers the frontend bundle of a shared script note, which a shared render note runs, only when
 * every note it is built from is one a visitor of the share can read, as the bundle carries the
 * source of each. A backend script has no frontend bundle.
 */
function getScriptBundle(req: ShareRequest): ShareReply {
    const scriptNote = checkNoteContentAccess(req.params.noteId ?? "", req);
    const note = becca.getNote(scriptNote.noteId);
    const bundle = note && buildVisibleScriptBundle(note, (noteId) => isReadable(noteId, req));
    return bundle
        ? jsonReply(200, bundle)
        : jsonReply(404, { message: `Note '${scriptNote.noteId}' has no script to run.` });
}

/** Whether the shared note `noteId` is one the caller can read. */
function isReadable(noteId: string, req: ShareRequest) {
    const note = shaca.getNote(noteId);
    return !!note && !note.isProtected && isAccessible(note, req);
}

/**
 * Whether the share's navigation tree lists the note `noteId`: a path from the share root reaches
 * it through branches that are not hidden and notes without `#shareHiddenFromTree`, as
 * `SNote.getVisibleChildBranches()` walks it.
 */
function isListedInShareTree(noteId: string, visited = new Set<string>()): boolean {
    if (noteId === shareRoot.SHARE_ROOT_NOTE_ID) {
        return true;
    }

    const note = shaca.getNote(noteId);
    if (!note || visited.has(noteId) || note.isHiddenFromShareTree()) {
        return false;
    }

    visited.add(noteId);
    return note.getParentBranches().some((branch) => !branch.isHidden
        && isListedInShareTree(branch.parentNoteId, visited));
}

function getNoteAttachments(req: ShareRequest): ShareReply {
    const note = checkNoteContentAccess(req.params.noteId ?? "", req);
    return jsonReply(200, note.getAttachments().map(getAttachmentRow));
}

function getNoteBlob(req: ShareRequest): ShareReply {
    const note = checkNoteContentAccess(req.params.noteId ?? "", req);
    return jsonReply(200, getBlobRow(note));
}

function getSiblingAttachments(req: ShareRequest): ShareReply {
    const attachment = checkAttachmentAccess(req.params.attachmentId ?? "", req);
    return jsonReply(200, attachment.note.getAttachments().map(getAttachmentRow));
}

function getAttachmentBlob(req: ShareRequest): ShareReply {
    const attachment = checkAttachmentAccess(req.params.attachmentId ?? "", req);
    return jsonReply(200, getBlobRow(attachment));
}

function downloadNote(req: ShareRequest): ShareReply {
    const note = checkNoteContentAccess(req.params.noteId ?? "", req);
    const filename = utils.formatDownloadTitle(note.title, note.type, note.mime);

    return {
        status: 200,
        headers: {
            ...noIndexHeaders(note),
            "Content-Disposition": utils.getContentDisposition(filename),
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Content-Type": note.mime
        },
        body: note.getContent()
    };
}

/** Used for PDF viewing and for the player of a video or audio file. */
function viewNote(req: ShareRequest): ShareReply {
    const note = checkNoteContentAccess(req.params.noteId ?? "", req);

    return replyWithRanges(req, note.getContent(), {
        ...noIndexHeaders(note),
        "Cache-Control": "no-cache, no-store, must-revalidate",
        "Content-Type": note.mime,
        ...utils.getInlineContentHeaders(note.mime)
    });
}

function getImage(req: ShareRequest): ShareReply {
    const image = checkNoteContentAccess(req.params.noteId ?? "", req);

    if (isHandwritingNote(image.type, image.mime)) {
        return renderImageAttachment(image, NOTE_TYPE_IMAGE_ATTACHMENTS.handwriting);
    }
    switch (image.type) {
        case "image":
            return serveImageBytes(image.getContent(), image.mime, noIndexHeaders(image));
        case "canvas":
            return renderImageAttachment(image, NOTE_TYPE_IMAGE_ATTACHMENTS.canvas);
        case "mermaid":
            return renderImageAttachment(image, NOTE_TYPE_IMAGE_ATTACHMENTS.mermaid);
        case "mindMap":
            return renderImageAttachment(image, NOTE_TYPE_IMAGE_ATTACHMENTS.mindMap);
        case "plugin":
            return renderImageAttachment(image, NOTE_TYPE_IMAGE_ATTACHMENTS.plugin);
        default:
            return jsonReply(400, { message: "Requested note is not a shareable image" });
    }
}

function getAttachmentImage(req: ShareRequest): ShareReply {
    const attachment = checkAttachmentAccess(req.params.attachmentId ?? "", req);

    if (!isImageAttachmentRole(attachment.role)) {
        return jsonReply(400, { message: "Requested attachment is not a shareable image" });
    }

    return serveImageBytes(attachment.getContent(), attachment.mime, noIndexHeaders(attachment.note));
}

function downloadAttachment(req: ShareRequest): ShareReply {
    const attachment = checkAttachmentAccess(req.params.attachmentId ?? "", req);
    const filename = utils.formatDownloadTitle(attachment.title, null, attachment.mime);

    return replyWithRanges(req, attachment.getContent(), {
        ...noIndexHeaders(attachment.note),
        "Content-Disposition": utils.getContentDisposition(filename),
        "Cache-Control": "no-cache, no-store, must-revalidate",
        "Content-Type": attachment.mime
    });
}

/**
 * Answers with `content`, or with the slice of it that the `Range` header asks for, which a media
 * element needs to seek and Safari needs to play a video at all.
 */
function replyWithRanges(
    req: ShareRequest, content: string | Uint8Array | undefined, headers: Record<string, string>
): ShareReply {
    const rangeHeader = req.getHeader("range");
    const bytes = wrapStringOrBuffer(content ?? "");
    const rangeHeaders = { ...headers, "Accept-Ranges": "bytes" };

    let range: ByteRange | null;
    try {
        range = parseRangeHeader(rangeHeader, bytes.byteLength);
    } catch {
        return {
            status: 416,
            headers: { ...rangeHeaders, "Content-Range": `bytes */${bytes.byteLength}` },
            body: ""
        };
    }

    if (!range) {
        return { status: 200, headers: rangeHeaders, body: content };
    }

    const { start, end } = range;
    return {
        status: 206,
        headers: { ...rangeHeaders, "Content-Range": `bytes ${start}-${end}/${bytes.byteLength}` },
        body: bytes.subarray(start, end + 1)
    };
}

/** Used for searching; requires a noteId so the subtree root is known. */
/**
 * Runs a search below a shared note the way the app filters a collection, answering the matches a
 * visitor can read with the tokens to highlight and the query's error.
 */
function searchInSubtree(req: ShareRequest): ShareReply {
    const { searchString, ancestorNoteId, includeArchivedNotes } = req.query;
    if (typeof searchString !== "string" || !searchString || typeof ancestorNoteId !== "string") {
        return jsonReply(400, { message: "'searchString' and 'ancestorNoteId' parameters are mandatory." });
    }
    checkNoteAccess(ancestorNoteId, req);

    const searchContext = new SearchContext({
        fastSearch: false,
        includeArchivedNotes: includeArchivedNotes !== "false",
        fuzzyAttributeSearch: false,
        ignoreHoistedNote: true,
        ancestorNoteId,
        allowRegex: false,
        noteFilter: readableBy(req)
    });
    const noteIds = searchService.findResultsWithQuery(searchString, searchContext)
        .filter((result) => {
            const note = shaca.notes[result.noteId];
            return note && !note.isProtected && hasCredentialAccess(note, req)
                && isVisibleInShareTree(ancestorNoteId, result.notePathArray);
        })
        .map((result) => result.noteId);

    return jsonReply(200, {
        searchResultNoteIds: noteIds,
        highlightedTokens: searchContext.getHighlightedTokenInfos(),
        error: searchContext.getError()
    });
}

/**
 * Completes an attribute name for the search editor from the attributes of the notes a visitor can
 * read and the share tree lists, and the built-in names. The names in the rest of the database are none of a visitor's
 * business.
 */
function getAttributeNames(req: ShareRequest): ShareReply {
    const { type, query } = req.query;
    if ((type !== "label" && type !== "relation") || typeof query !== "string") {
        return jsonReply(400, { message: "'type' and 'query' parameters are mandatory." });
    }

    const nameLike = query.toLowerCase();
    const names = new Set<string>();
    for (const attribute of Object.values(shaca.attributes)) {
        const { note } = attribute;
        if (attribute.type === type && attribute.name.toLowerCase().includes(nameLike)
            && !note.isProtected && hasCredentialAccess(note, req)
            && isListedInShareTree(note.noteId)) {
            names.add(attribute.name);
        }
    }
    return jsonReply(200, attributeService.completeAttributeNames([ ...names ], type, query));
}

/** Reads a search string without running it, for the search editor's own checks. */
function lintSearch(req: ShareRequest): ShareReply {
    const { searchString } = req.query;
    if (typeof searchString !== "string") {
        return jsonReply(400, { message: "'searchString' parameter is mandatory." });
    }
    return jsonReply(200, { error: searchService.validateSearchQuery(searchString) });
}

function searchNotes(req: ShareRequest): ShareReply {
    const ancestorNoteId = req.query.ancestorNoteId ?? "_share";

    if (typeof ancestorNoteId !== "string") {
        return jsonReply(400, { message: "'ancestorNoteId' parameter is mandatory." });
    }

    // This will automatically return if no ancestorNoteId is provided and there is no shareIndex
    checkNoteAccess(ancestorNoteId, req);

    const { search } = req.query;

    if (typeof search !== "string" || !search.trim()) {
        return jsonReply(400, { message: "'search' parameter is mandatory." });
    }

    const searchContext = new SearchContext({
        ancestorNoteId, allowRegex: false, noteFilter: readableBy(req)
    });
    const searchResults = searchService.findResultsWithQuery(search, searchContext);
    const authorizedResults = searchResults
        // Apply the same per-note authorization as the direct content routes: drop protected
        // notes (GHSA-xmv9-3v98-7gq8) and keep only results the caller can access that are
        // visible in the tree.
        .filter((sr) => {
            const fullNote = shaca.notes[sr.noteId];

            return fullNote
                && !fullNote.isProtected
                && hasCredentialAccess(fullNote, req)
                && isVisibleInShareTree(ancestorNoteId, sr.notePathArray);
        });

    // buildSearchResultDetails() reads each note's content to set contentSnippet and
    // highlightedContentSnippet, so it runs only on authorized results and only on the first
    // SNIPPET_LIMIT of them (the share popout renders 5); later results carry no snippet.
    const SNIPPET_LIMIT = 20;
    searchService.buildSearchResultDetails(authorizedResults.slice(0, SNIPPET_LIMIT), searchContext);

    const filteredResults = authorizedResults.map((sr) => {
        const fullNote = shaca.notes[sr.noteId];
        const startIndex = sr.notePathArray.indexOf(ancestorNoteId);
        const localPathArray = sr.notePathArray.slice(startIndex + 1).filter((id) => shaca.notes[id]);
        const pathTitle = localPathArray.map((id) => shaca.notes[id].title).join(" / ");

        return {
            id: fullNote.shareId,
            noteId: fullNote.noteId,
            title: fullNote.title,
            score: sr.score,
            path: pathTitle,
            // Plain-text fallback and the <b>-highlighted variant from the search service.
            snippet: sr.contentSnippet,
            highlightedSnippet: sr.highlightedContentSnippet
        };
    });

    return jsonReply(200, { results: filteredResults });
}

/**
 * Decides which notes a share search can read for `req`: the shared ones that are not protected and
 * whose credentials the request presents. Each note is decided once per search.
 */
function readableBy(req: ShareRequest) {
    const decided = new Map<string, boolean>();

    return (note: BNote) => {
        let readable = decided.get(note.noteId);
        if (readable === undefined) {
            const sharedNote = shaca.notes[note.noteId];
            readable = !!sharedNote && !sharedNote.isProtected && isAccessible(sharedNote, req);
            decided.set(note.noteId, readable);
        }
        return readable;
    };
}

/**
 * Returns true when the note reached via `notePathArray` is actually visible in the public share
 * tree below `ancestorNoteId`: every hop from the ancestor down to the note must be a non-hidden
 * branch whose child note is not `shareHiddenFromTree`. Mirrors SNote.getVisibleChildBranches() so
 * that search cannot enumerate notes the navigation tree deliberately hides. Exported for tests: a
 * clone's best note path can bypass the share subtree entirely, which is impractical to stage
 * through the full search stack.
 */
export function isVisibleInShareTree(ancestorNoteId: string, notePathArray: string[]) {
    const startIndex = notePathArray.indexOf(ancestorNoteId);

    if (startIndex < 0) {
        return false;
    }

    for (let i = startIndex + 1; i < notePathArray.length; i++) {
        const childNote = shaca.notes[notePathArray[i]];
        const branch = shaca.getBranchFromChildAndParent(notePathArray[i], notePathArray[i - 1]);

        if (!childNote || !branch || branch.isHidden || childNote.isHiddenFromShareTree()) {
            return false;
        }
    }

    return true;
}

/** Returns the note, or raises the reply that refuses the caller. */
function checkNoteAccess(noteId: string, req: ShareRequest): SNote {
    const note = shaca.getNote(noteId);

    if (!note) {
        throw new ShareReplyError(jsonReply(404, { message: `Note '${noteId}' not found.` }));
    }

    if (isDisabledIndex(note)) {
        throw new ShareReplyError(jsonReply(403, { message: `Accessing share index is forbidden.` }));
    }

    if (!hasCredentialAccess(note, req)) {
        throw new ShareReplyError(requestCredentials());
    }

    return note;
}

/** Whether the note is one that `checkNoteAccess()` lets the caller read. */
function isAccessible(note: SNote, req: ShareRequest) {
    return !isDisabledIndex(note) && hasCredentialAccess(note, req);
}

/** Whether the note is the share root, whose children are every share, while no index is enabled. */
function isDisabledIndex(note: SNote) {
    return note.noteId === shareRoot.SHARE_ROOT_NOTE_ID && !shaca.shareIndexEnabled;
}

/**
 * Like checkNoteAccess, but additionally refuses protected notes. Used by the routes that stream a
 * note's raw content/images: a protected note still shows up as "[protected]" in the shared tree
 * (handled by content_renderer.ts), but its actual bytes must never be served anonymously
 * (GHSA-xmv9-3v98-7gq8).
 */
function checkNoteContentAccess(noteId: string, req: ShareRequest): SNote {
    const note = checkNoteAccess(noteId, req);

    rejectProtected(note, `Note '${noteId}' not found.`);

    return note;
}

function checkAttachmentAccess(attachmentId: string, req: ShareRequest): SAttachment {
    const attachment = shaca.getAttachment(attachmentId);

    if (!attachment) {
        throw new ShareReplyError(jsonReply(404, { message: `Attachment '${attachmentId}' not found.` }));
    }

    const note = checkNoteAccess(attachment.ownerId, req);

    // Protected notes cannot be shared, and neither can their attachments (GHSA-xmv9-3v98-7gq8).
    rejectProtected(note, `Attachment '${attachmentId}' not found.`);

    return attachment;
}

/** Raises a 404 when the note is protected, so the caller never reaches its bytes. */
function rejectProtected(note: SNote, message: string) {
    if (note.isProtected) {
        throw new ShareReplyError(jsonReply(404, { message }));
    }
}

/**
 * Returns true when the request is allowed to read the given note: either the note (including
 * inherited attributes) carries no shareCredentials, or the request presents matching HTTP Basic
 * credentials. Pure predicate — it raises nothing, so it can also filter search results.
 */
function hasCredentialAccess(note: SNote, req: ShareRequest) {
    const credentials = note.getCredentials();

    if (credentials.length === 0) {
        return true;
    }

    const header = req.getHeader("authorization");

    if (!header?.startsWith("Basic ")) {
        return false;
    }

    let given: Uint8Array | null;

    try {
        given = encodeUtf8(decodeUtf8(decodeBase64(header.substring("Basic ".length))));
    } catch {
        given = null;
    }

    if (given && matchesAny(given, credentials)) {
        return true;
    }

    reportGuess(req, note, given);
    return false;
}

/**
 * The owners of the notes that refused the credentials of a request, which were checked for a
 * guess. The credentials of a request whose guess was reported are not checked again.
 */
const checkedOwners = new WeakMap<ShareRequest, Set<string | null>>();
const reportedGuesses = new WeakSet<ShareRequest>();

/**
 * Calls `req.onCredentialGuess()` unless the credentials match some `#shareCredentials` label,
 * which a visitor of another share sends without guessing. That label has to be on a note that only
 * admins can edit or of the owner of the refused `note`, so that nobody else can register a guess.
 * A filtered list refuses the same credentials once per note, so each owner is checked once.
 */
function reportGuess(req: ShareRequest, note: SNote, given: Uint8Array | null) {
    if (!req.onCredentialGuess || reportedGuesses.has(req)) {
        return;
    }
    const ownerId = becca.getNote(note.noteId)?.ownerId ?? null;
    const owners = checkedOwners.get(req) ?? new Set<string | null>();
    if (owners.has(ownerId)) {
        return;
    }
    checkedOwners.set(req, owners.add(ownerId));

    const isKnown = !!given && becca.findAttributes("label", "shareCredentials")
        .some((label) => matchesAny(given, [ label ])
            && ((label.note.ownerId ?? null) === ownerId || canOnlyAdminsEdit(label.noteId)));
    if (!isKnown) {
        reportedGuesses.add(req);
        req.onCredentialGuess();
    }
}

function matchesAny(given: Uint8Array, credentials: { value: string }[]) {
    return credentials.some((credential) => getCrypto().constantTimeCompare(given, encodeUtf8(credential.value)));
}

function requestCredentials(): ShareReply {
    return {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="User Visible Realm", charset="UTF-8"' }
    };
}

/**
 * Serves the rendered SVG a canvas, mermaid or mind map note keeps in a named attachment, falling
 * back to an empty image when neither that attachment nor the note's own content holds one.
 */
function renderImageAttachment(image: SNote, attachmentName: string): ShareReply {
    let svgString = "<svg/>";
    const content = image.getAttachmentByTitle(attachmentName)?.getContent();

    if (typeof content === "string") {
        svgString = content;
    } else {
        // backwards compatibility, before attachments, the SVG was stored in the main note content as a separate key
        const possibleSvgContent = image.getJsonContentSafely();

        const contentSvg = (typeof possibleSvgContent === "object"
            && possibleSvgContent !== null
            && "svg" in possibleSvgContent
            && typeof possibleSvgContent.svg === "string")
            ? possibleSvgContent.svg
            : null;

        if (contentSvg) {
            svgString = contentSvg;
        }
    }

    return svgReply(utils.sanitizeSvg(svgString));
}

/** Serves an image's bytes, sanitizing first when the image is an SVG, which can carry script. */
function serveImageBytes(content: string | Uint8Array | undefined, mime: string, headers: Record<string, string>): ShareReply {
    if (isSvgMime(mime)) {
        const svgContent = typeof content === "string" ? content : decodeUtf8(content ?? new Uint8Array());

        return svgReply(utils.sanitizeSvg(svgContent), headers);
    }

    return {
        status: 200,
        headers: { ...headers, "Content-Type": mime, ...utils.getInlineContentHeaders(mime) },
        body: content
    };
}

function svgReply(svg: string, headers: Record<string, string> = {}): ShareReply {
    return {
        status: 200,
        headers: {
            ...headers,
            "Content-Type": "image/svg+xml",
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Content-Security-Policy": utils.SVG_CONTENT_SECURITY_POLICY,
            "X-Content-Type-Options": "nosniff"
        },
        body: svg
    };
}

function render404(): ShareReply {
    return {
        status: 404,
        headers: { "Content-Type": "text/html; charset=utf-8" },
        body: ejs.render(readShareTemplate("404"), { t })
    };
}

function noIndexHeaders(note: SNote): Record<string, string> {
    return note.isLabelTruthy("shareDisallowRobotIndexing") ? { "X-Robots-Tag": "noindex" } : {};
}

function jsonReply(status: number, payload: unknown, headers: Record<string, string> = {}): ShareReply {
    return {
        status,
        headers: { ...headers, "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(payload)
    };
}
