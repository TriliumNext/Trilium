import { formatBlockRange, parseBlockRange } from "./block_reference.js";
import { isValidEntityId } from "./utils.js";

/** The URL scheme of app links: `trilium://notes/<note ID or note path>`. */
export const APP_LINK_SCHEME = "trilium";

/**
 * The scheme of a development build of the desktop app, so that it never takes the links of an
 * installed Trilium.
 */
export const DEV_APP_LINK_SCHEME = "trilium-dev";

/** What an app link to a note opens: the note, and the place in it to show. */
export interface AppLinkTarget {
    /** The ID of the note, or a path of note IDs that ends with it. */
    notePath: string;
    /** The place to show, as the parameters of a link inside Trilium name it. */
    viewScope: AppLinkViewScope;
}

/** The parameters of a link inside Trilium that an app link can carry. */
export interface AppLinkViewScope {
    /** The blocks to scroll to and highlight: `id` or `startId:endId`. */
    block?: string;
    /** A heading of a document with a cached table of contents (PDF, DOCX, ODT, EPUB). */
    heading?: string;
    /** An anchor of a text note, or a bookmark of a Word or OpenDocument Text document. */
    bookmark?: string;
    /** A page of a PDF, which a link to one of its headings carries too. */
    page?: string;
    /** An annotation of a PDF, which comes with its `page`. */
    annotation?: string;
    /** The ID of a column of a board, as the board stores it. */
    column?: string;
    /** The note of a card of a board. */
    card?: string;
    /** Set with `attachmentId`, for a link into an attachment of the note. */
    viewMode?: "attachments";
    attachmentId?: string;
}

/**
 * The app link to a note, given by its ID or by a note path that ends with it, optionally followed
 * by the query of a link inside Trilium (`?block=…`).
 */
export function buildNoteAppLink(notePath: string, scheme: string = APP_LINK_SCHEME) {
    return `${scheme}://notes/${notePath}`;
}

/**
 * The note path an app link points to: `trilium://notes/<noteId>`, or `trilium://notes/<note path>`
 * where the path is note IDs separated by slashes, as in the address of the web app
 * (`root/abc/def`). Returns `null` for anything else, including a link with a scheme outside
 * `schemes`.
 */
export function getNotePathFromAppLink(
    link: string, schemes: readonly string[] = [ APP_LINK_SCHEME ]
): string | null {
    // Not `new URL()`: older browsers leave the host of a URL with a scheme of its own in the path.
    const match = APP_LINK_PATTERN.exec(link);
    if (!match) {
        return null;
    }

    const [ , scheme, host, path ] = match;
    const segments = path.split("/").filter((segment) => segment.length > 0);
    if (!schemes.includes(scheme.toLowerCase()) || host.toLowerCase() !== "notes"
            || segments.length === 0 || !segments.every(isValidEntityId)) {
        return null;
    }

    return segments.join("/");
}

/**
 * What an app link opens, or `null` for anything that is not an app link to a note. Of the query,
 * only the parameters of {@link AppLinkViewScope} are kept, and only when they are valid.
 */
export function getAppLinkTarget(
    link: string, schemes: readonly string[] = [ APP_LINK_SCHEME ]
): AppLinkTarget | null {
    const notePath = getNotePathFromAppLink(link, schemes);
    if (!notePath) {
        return null;
    }

    const params = new URLSearchParams(APP_LINK_PATTERN.exec(link)?.[4] ?? "");
    const viewScope: AppLinkViewScope = {};

    const blockValue = params.get("block");
    const block = blockValue && blockValue.length <= MAX_PARAMETER_LENGTH ? parseBlockRange(blockValue) : null;
    if (block) {
        viewScope.block = formatBlockRange(block);
    }

    for (const name of [ "heading", "bookmark", "column" ] as const) {
        const value = params.get(name);
        if (value && value.length <= MAX_PARAMETER_LENGTH && !CONTROL_CHARACTERS.test(value)) {
            viewScope[name] = value;
        }
    }

    const page = params.get("page");
    if (page && PAGE_NUMBER.test(page)) {
        viewScope.page = page;
    }

    const annotation = params.get("annotation");
    if (viewScope.page && annotation && PDF_ANNOTATION_ID.test(annotation)) {
        viewScope.annotation = annotation;
    }

    const card = params.get("card");
    if (card && isValidEntityId(card)) {
        viewScope.card = card;
    }

    const attachmentId = params.get("attachmentId");
    if (params.get("viewMode") === "attachments" && attachmentId && isValidEntityId(attachmentId)) {
        viewScope.viewMode = "attachments";
        viewScope.attachmentId = attachmentId;
    }

    return { notePath, viewScope };
}

/**
 * The link inside Trilium (`#root/…`, with the query of the app link) that an app link points to,
 * or `null` for anything that is not an app link to a note. A note path without `root` gets it.
 */
export function getNoteHashFromAppLink(
    link: string, schemes: readonly string[] = [ APP_LINK_SCHEME ]
): string | null {
    const notePath = getNotePathFromAppLink(link, schemes);
    if (!notePath) {
        return null;
    }

    const query = APP_LINK_PATTERN.exec(link)?.[4] ?? "";
    const rootedPath = notePath === "root" || notePath.startsWith("root/") ? notePath : `root/${notePath}`;
    return `#${rootedPath}${query}`;
}

/** The longest `block`, `heading`, `bookmark` or `column` parameter an app link can carry. */
const MAX_PARAMETER_LENGTH = 1024;

/** The characters a `heading`, `bookmark` or `column` parameter cannot hold. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/** A page number, from 1. */
const PAGE_NUMBER = /^[1-9][0-9]{0,5}$/;

/** The ID of an annotation stored in a PDF, as the PDF viewer copies it. */
const PDF_ANNOTATION_ID = /^\d+R\d*$/;

/** The scheme, the host, the path and the query of a `scheme://host/path?query` address. */
const APP_LINK_PATTERN = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?/i;
