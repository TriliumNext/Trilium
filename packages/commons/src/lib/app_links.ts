import { isValidEntityId } from "./utils.js";

/** The URL scheme of app links: `trilium://notes/<note ID or note path>`. */
export const APP_LINK_SCHEME = "trilium";

/**
 * The scheme of a development build of the desktop app, so that it never takes the links of an
 * installed Trilium.
 */
export const DEV_APP_LINK_SCHEME = "trilium-dev";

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

/** The scheme, the host, the path and the query of a `scheme://host/path?query` address. */
const APP_LINK_PATTERN = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?/i;
