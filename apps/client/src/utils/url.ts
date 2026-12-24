import { isHttpUrl } from "@triliumnext/commons/src/lib/link_embed.js";
import { ALLOWED_PROTOCOLS } from "@triliumnext/commons/src/lib/shared_constants.js";

/**
 * A url-typed label value as the address it may be followed to, or `null` where it is not one we may
 * follow at all.
 *
 * A label's value is free text that can have arrived from an import or a sync peer, so a hostile
 * scheme (`javascript:`, `data:`) is rejected rather than opened. A value carrying no scheme gets the
 * `https://` an address bar would give it, rather than being followed as a path relative to Trilium
 * itself.
 */
export function normalizeExternalUrl(value: unknown): string | null {
    if (typeof value !== "string" || !value.trim()) return null;

    const trimmed = value.trim();
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return isHttpUrl(withScheme) ? withScheme : null;
}

/**
 * The `href` to link a url-typed label value as. A value we may not follow is rendered inert rather
 * than left out, so that what a note holds stays readable — as the share view and the markdown export
 * already do with a hostile scheme. See {@link normalizeExternalUrl}.
 */
export function safeUrlHref(value: unknown): string {
    if (typeof value !== "string" || !value.trim()) return "";

    return normalizeExternalUrl(value) ?? "about:blank";
}

/**
 * Whether `window.open()` can be given `value`: an address with one of `ALLOWED_PROTOCOLS`, or a
 * file that Trilium itself serves. A `javascript:` address would run in the app's origin.
 */
export function canOpenUrl(value: string | null | undefined): value is string {
    const url = value ? parseUrl(value) : null;
    if (!url) return false;

    const { protocol } = url;
    if (protocol === "data:") {
        return /^data:image\/(?!svg)/i.test(url.href);
    }
    return protocol === "blob:" || protocol === window.location.protocol
        || ALLOWED_PROTOCOLS.includes(protocol.slice(0, -1));
}

/** The address of a web page that Trilium can frame: an absolute http(s) URL, or `null`. */
export function getWebPageUrl(value: string | null | undefined): string | null {
    const url = value?.trim();
    return url && isHttpUrl(url) ? url : null;
}

/** Whether `value` is on the origin that serves the app. */
export function isAppOriginUrl(value: string): boolean {
    return parseUrl(value)?.origin === window.location.origin;
}

function parseUrl(value: string): URL | null {
    try {
        return new URL(value, window.location.href);
    } catch {
        return null;
    }
}
