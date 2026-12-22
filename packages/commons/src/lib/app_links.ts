import { formatBlockRange, parseBlockRange } from "./block_reference.js";
import { isValidEntityId } from "./utils.js";

/** The URL scheme of app links: `trilium://notes/<note ID or note path>`. */
export const APP_LINK_SCHEME = "trilium";

/**
 * The scheme of a development build of the desktop app, so that it never takes the links of an
 * installed Trilium.
 */
export const DEV_APP_LINK_SCHEME = "trilium-dev";

/** The search note that `trilium://search` links and `#?searchString=` addresses reuse, on an instance with a single user. */
export const LINK_SEARCH_NOTE_ID = "_linkSearch";

/**
 * What an app link opens: a note (`trilium://notes/…`), a search (`trilium://search?q=…`) or a day
 * note of the journal (`trilium://calendar/days/…`).
 */
export type AppLinkTarget = NoteAppLinkTarget | SearchAppLinkTarget | DayAppLinkTarget;

/** What an app link to a note opens: the note, and the place in it to show. */
export interface NoteAppLinkTarget {
    kind: "note";
    /** The ID of the note, or a path of note IDs that ends with it. */
    notePath: string;
    /** The place to show, as the parameters of a link inside Trilium name it. */
    viewScope: AppLinkViewScope;
}

/** What an app link to a search opens: the search, run with `query`, which can be empty. */
export interface SearchAppLinkTarget {
    kind: "search";
    query: string;
}

/**
 * What an app link to a day note opens: `today`, which is created when missing, or a date
 * (`YYYY-MM-DD`), whose note is opened only if it exists.
 */
export interface DayAppLinkTarget {
    kind: "day";
    date: string;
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
 * What an app link opens, or `null` for anything that is not an app link to a note or a search.
 * Of the query of a link to a note, only the parameters of {@link AppLinkViewScope} are kept, and
 * only when they are valid.
 */
export function getAppLinkTarget(
    link: string, schemes: readonly string[] = [ APP_LINK_SCHEME ]
): AppLinkTarget | null {
    const query = getSearchFromAppLink(link, schemes);
    if (query !== null) {
        return { kind: "search", query };
    }

    const date = getDayFromAppLink(link, schemes);
    if (date) {
        return { kind: "day", date };
    }

    const notePath = getNotePathFromAppLink(link, schemes);
    if (!notePath) {
        return null;
    }

    const params = new URLSearchParams(APP_LINK_PATTERN.exec(link)?.[4] ?? "");
    const viewScope: AppLinkViewScope = {};

    const blockValue = params.get("block");
    const block = blockValue && blockValue.length <= MAX_PARAMETER_LENGTH
        ? parseBlockRange(blockValue)
        : null;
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

    return { kind: "note", notePath, viewScope };
}

/**
 * The day of an app link to a day note: `trilium://calendar/days/today` or
 * `trilium://calendar/days/<YYYY-MM-DD>`, for a date that exists. Returns `null` for anything else.
 */
function getDayFromAppLink(link: string, schemes: readonly string[]) {
    const match = APP_LINK_PATTERN.exec(link);
    if (!match) {
        return null;
    }

    const [ , scheme, host, path ] = match;
    const day = /^\/days\/([^/]+)\/?$/.exec(path)?.[1];
    if (!schemes.includes(scheme.toLowerCase()) || host.toLowerCase() !== "calendar" || !day) {
        return null;
    }

    if (day.toLowerCase() === "today") {
        return "today";
    }
    return isCalendarDate(day) ? day : null;
}

/** Whether `value` is a date of the calendar in the form `YYYY-MM-DD`, such as `2026-02-28`. */
function isCalendarDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/**
 * The query of an app link to a search: `trilium://search?q=<query>`, or `trilium://search` for an
 * empty search. Returns `null` for anything else, including a query too long or with control
 * characters.
 */
function getSearchFromAppLink(link: string, schemes: readonly string[]) {
    const match = APP_LINK_PATTERN.exec(link);
    if (!match) {
        return null;
    }

    const [ , scheme, host, path, query ] = match;
    const isSearch = host.toLowerCase() === "search" && (path === "" || path === "/");
    if (!schemes.includes(scheme.toLowerCase()) || !isSearch) {
        return null;
    }

    const searchString = new URLSearchParams(query ?? "").get("q") ?? "";
    return searchString.length <= MAX_PARAMETER_LENGTH && !CONTROL_CHARACTERS.test(searchString)
        ? searchString
        : null;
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
    const isRooted = notePath === "root" || notePath.startsWith("root/");
    const rootedPath = isRooted ? notePath : `root/${notePath}`;
    return `#${rootedPath}${query}`;
}

/** The longest search, or `block`, `heading`, `bookmark` or `column` parameter, of an app link. */
const MAX_PARAMETER_LENGTH = 1024;

/** The characters a `heading`, `bookmark` or `column` parameter, or a search, cannot hold. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/** A page number, from 1. */
const PAGE_NUMBER = /^[1-9][0-9]{0,5}$/;

/** The ID of an annotation stored in a PDF, as the PDF viewer copies it. */
const PDF_ANNOTATION_ID = /^\d+R\d*$/;

/** The scheme, the host, the path and the query of a `scheme://host/path?query` address. */
const APP_LINK_PATTERN = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?/i;
