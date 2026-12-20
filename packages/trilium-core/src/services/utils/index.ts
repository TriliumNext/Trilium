import { isFontMimeType } from "@triliumnext/commons/src/lib/font_mimes.js";
import { blobIdFromDigest } from "@triliumnext/commons/src/lib/utils.js";
import {
    CANVAS_ATTACHMENT_MIME, getNoteFileExtension as getKnownNoteFileExtension
} from "@triliumnext/commons/src/lib/notes.js";

import { getCrypto } from "../encryption/crypto";
import { getPlatform } from "../platform";
import { sanitizeFileName } from "../sanitizer";
import { encodeBase64 } from "./binary";
import { extensions as mimeToExt, types as extToMime } from "mime-types";
import { basename, extname } from "./path";
import { stripTags } from "./strip_tags";
import { NoteMeta } from "../../meta";

export { escapeHtml, isValidEntityId } from "@triliumnext/commons/src/lib/utils.js";
export { stripTags };

export function isDev() { return getPlatform().getEnv("TRILIUM_ENV") === "dev"; }
export function isElectron() { return getPlatform().isElectron; }
export function isMac() { return getPlatform().isMac; }
export function isWindows() { return getPlatform().isWindows; }
export function isLinux() { return getPlatform().isLinux; }
/** Whether the app runs on an e-paper tablet: the mobile app sets `TRILIUM_EINK_DEVICE` on a Boox. */
export function isEInkDevice() { return getPlatform().getEnv("TRILIUM_EINK_DEVICE") === "true"; }

// render and book are string note in the sense that they are expected to contain empty string
const STRING_NOTE_TYPES = new Set(["text", "code", "relationMap", "search", "render", "book", "mermaid", "canvas", "webView", "plugin"]);
const STRING_MIME_TYPES = new Set([
    "application/javascript", "application/x-javascript", "application/json", "application/x-sql",
    "image/svg+xml", "application/inkml+xml", CANVAS_ATTACHMENT_MIME
]);

export function hash(text: string) {
    return encodeBase64(getCrypto().createHash("sha1", text.normalize()));
}

export function md5(content: string | Uint8Array) {
    const bytes = getCrypto().createHash("md5", content);
    return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * `mime` is optional because becca materialises "skeleton" notes for entities that arrive out of
 * order during sync (see `BBranch.childNote`), and those carry neither a type nor a mime until the
 * real row lands. Such a note is reported as binary rather than crashing the caller.
 */
export function isStringNote(type: string | undefined, mime: string | undefined) {
    return (type && STRING_NOTE_TYPES.has(type)) || (!!mime && (mime.startsWith("text/") || STRING_MIME_TYPES.has(mime)));
}

export function randomString(length: number) {
    return getCrypto().randomString(length);
}

export function newEntityId() {
    return randomString(12);
}

export function hashedBlobId(content: string | Uint8Array) {
    if (content === null || content === undefined) {
        content = "";
    }

    // sha512 is faster than sha256
    return blobIdFromDigest(getCrypto().createHash("sha512", content));
}

export function quoteRegex(url: string) {
    return url.replace(/[.*+\-?^${}()|[\]\\]/g, "\\$&");
}

export function replaceAll(string: string, replaceWhat: string, replaceWith: string) {
    const quotedReplaceWhat = quoteRegex(replaceWhat);

    return string.replace(new RegExp(quotedReplaceWhat, "g"), replaceWith);
}

export function removeDiacritic(str: string) {
    if (!str) {
        return "";
    }
    str = str.toString();
    // NFC recomposes what NFD split apart without a diacritic, such as Hangul syllables into jamo,
    // so `normalizePreservingLength()` keeps the same characters it does one at a time.
    return str.normalize("NFD").replace(/\p{Diacritic}/gu, "").normalize("NFC");
}

export function normalize(str: string) {
    return removeDiacritic(str).toLowerCase();
}

/**
 * Diacritic-stripping + lowercasing normalizer that is GUARANTEED to preserve the
 * original code-unit length, so a position found in the normalized string maps 1:1
 * onto the original string for slicing/highlighting. This is what the search
 * snippet/highlight index math relies on: it finds match offsets on the normalized
 * text but inserts markers into (or slices) the original text at the same offsets.
 *
 * Each character (Unicode code point) is transformed individually, and the original character is
 * kept whenever the transformed result is a different code-unit length: a bare combining mark that
 * would vanish, or a ligature that would expand. This trades perfect folding of already-decomposed
 * content for a hard length invariant.
 */
export function normalizePreservingLength(str: string) {
    let result = "";
    for (const char of str) {
        const transformed = removeDiacritic(char).toLowerCase();
        // Keep the transform only when it stays the same code-unit length as the
        // source character, otherwise index alignment against the original breaks.
        result += transformed.length === char.length ? transformed : char;
    }

    return result;
}

/**
 * Removes every trailing `/` from `str`.
 *
 * Written as an index scan rather than `replace(/\/+$/, "")`: that pattern backtracks
 * polynomially on a value with many slashes (CodeQL js/polynomial-redos).
 */
export function trimTrailingSlashes(str: string) {
    let end = str.length;
    while (end > 0 && str.charAt(end - 1) === "/") {
        end--;
    }
    return str.slice(0, end);
}

/**
 * Normalizes URL by removing trailing slashes and fixing double slashes.
 * Preserves the protocol (http://, https://) but removes trailing slashes from the rest.
 *
 * @param url The URL to normalize
 * @returns The normalized URL without trailing slashes
 */
export function normalizeUrl(url: string | null | undefined): string | null | undefined {
    if (!url || typeof url !== 'string') {
        return url;
    }

    // Trim whitespace
    url = url.trim();

    if (!url) {
        return url;
    }

    // Fix double slashes (except in protocol) first
    url = url.replace(/([^:]\/)\/+/g, '$1');

    // Remove trailing slash, but preserve protocol
    if (url.endsWith('/') && !url.match(/^https?:\/\/$/)) {
        url = url.slice(0, -1);
    }

    return url;
}

export function timeLimit<T>(promise: Promise<T>, limitMs: number, errorMessage?: string): Promise<T> {
    // TriliumNextTODO: since TS avoids this from ever happening – do we need this check?
    if (!promise || !promise.then) {
        // it's not actually a promise
        return promise;
    }

    // better stack trace if created outside of promise
    const errorTimeLimit = new Error(errorMessage || `Process exceeded time limit ${limitMs}`);

    return new Promise((res, rej) => {
        let resolved = false;

        promise
            .then((result) => {
                resolved = true;

                res(result);
            })
            .catch((error) => rej(error));

        setTimeout(() => {
            if (!resolved) {
                rej(errorTimeLimit);
            }
        }, limitMs);
    });
}

export function sanitizeAttributeName(origName: string) {
    const fixedName = origName === "" ? "unnamed" : origName.replace(/[^\p{L}\p{N}_:]/gu, "_");
    // any not allowed character should be replaced with underscore

    return fixedName;
}

export function sanitizeSqlIdentifier(str: string) {
    return str.replace(/[^A-Za-z0-9_]/g, "");
}

/**
 * Canonical Content-Security-Policy used whenever SVG content is served to a browser
 * (image notes, attachments, raw-shared SVG). Acts as defense-in-depth alongside
 * {@link sanitizeSvg}: blocks scripts via `default-src 'none'`, while still allowing
 * inline styles and same-origin/`data:` images and fonts so legitimate SVGs render.
 * Keep all SVG-serving routes pointed at this constant so the policy can't drift.
 */
export const SVG_CONTENT_SECURITY_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:";

/**
 * Headers for stored, non-SVG content served without a `Content-Disposition`. A browser that
 * navigates to such a response renders it as a document in Trilium's origin, so `sandbox` keeps
 * its scripts from running. Embedders (`<img>`, `<video>`, `fetch()`, `@font-face`) ignore the
 * policy. A PDF goes without it, because Chrome refuses to display a sandboxed PDF.
 */
export function getInlineContentHeaders(mime: string): Record<string, string> {
    return {
        "X-Content-Type-Options": "nosniff",
        ...(mime === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox" })
    };
}

/**
 * Sanitize SVG to remove potentially dangerous elements and attributes.
 * This prevents XSS via script injection in SVG content.
 */
export function sanitizeSvg(svg: string): string {
    return sanitizeSvgOpeningTags(stripSvgScriptElements(svg));
}

const SCRIPT_OPEN = "<script";
const SCRIPT_CLOSE = "</script";
const SAFE_SVG_DATA_URI = /^data:image\/(?:png|jpe?g|gif|webp|avif)[;,]/i;

function asciiLowerCode(code: number): number {
    return code >= 65 && code <= 90 ? code + 32 : code;
}

function asciiLower(text: string): string {
    let out = "";
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        out += code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : text[i];
    }
    return out;
}

function isAsciiLetterCode(code: number): boolean {
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiWhitespaceCode(code: number): boolean {
    return code === 32 || code === 9 || code === 10 || code === 13 || code === 12;
}

function isTagNameCharCode(code: number): boolean {
    return isAsciiLetterCode(code)
        || (code >= 48 && code <= 57)
        || code === 45
        || code === 46
        || code === 58
        || code === 95;
}

function isScriptTagBoundary(svg: string, index: number): boolean {
    if (index >= svg.length) {
        return true;
    }
    const code = svg.charCodeAt(index);
    return isAsciiWhitespaceCode(code) || code === 47 || code === 62;
}

function matchesAsciiAt(svg: string, pos: number, lowerTarget: string): boolean {
    if (pos + lowerTarget.length > svg.length) {
        return false;
    }
    for (let k = 0; k < lowerTarget.length; k++) {
        if (asciiLowerCode(svg.charCodeAt(pos + k)) !== lowerTarget.charCodeAt(k)) {
            return false;
        }
    }
    return true;
}

function findOpeningTagEnd(svg: string, start: number): number {
    let p = start;
    while (p < svg.length) {
        const code = svg.charCodeAt(p);
        if (code === 34 || code === 39) {
            const close = svg.indexOf(svg[p], p + 1);
            if (close === -1) {
                return -1;
            }
            p = close + 1;
            continue;
        }
        if (code === 62) {
            return p;
        }
        p++;
    }
    return -1;
}

function skipScriptElement(svg: string, afterTagNamePos: number): number {
    const openEnd = findOpeningTagEnd(svg, afterTagNamePos);
    if (openEnd === -1) {
        return svg.length;
    }

    let beforeClose = openEnd - 1;
    while (beforeClose >= afterTagNamePos && isAsciiWhitespaceCode(svg.charCodeAt(beforeClose))) {
        beforeClose--;
    }
    if (beforeClose >= afterTagNamePos && svg.charCodeAt(beforeClose) === 47) {
        return openEnd + 1;
    }

    let pos = openEnd + 1;
    while (pos < svg.length) {
        const lt = svg.indexOf("<", pos);
        if (lt === -1) {
            return svg.length;
        }
        if (matchesAsciiAt(svg, lt, SCRIPT_CLOSE)) {
            let endIdx = lt + SCRIPT_CLOSE.length;
            while (endIdx < svg.length && isAsciiWhitespaceCode(svg.charCodeAt(endIdx))) {
                endIdx++;
            }
            if (endIdx < svg.length && svg.charCodeAt(endIdx) === 62) {
                return endIdx + 1;
            }
            pos = endIdx;
            continue;
        }
        pos = lt + 1;
    }
    return svg.length;
}

function matchSeamScriptPrefix(out: string[], svg: string, pos: number): number {
    const maxPrefix = Math.min(SCRIPT_OPEN.length - 1, out.length);
    for (let prefixLen = maxPrefix; prefixLen >= 1; prefixLen--) {
        const suffixLen = SCRIPT_OPEN.length - prefixLen;
        if (pos + suffixLen > svg.length || !isScriptTagBoundary(svg, pos + suffixLen)) {
            continue;
        }
        let matched = true;
        const outStart = out.length - prefixLen;
        for (let k = 0; k < prefixLen; k++) {
            if (asciiLowerCode(out[outStart + k].charCodeAt(0)) !== SCRIPT_OPEN.charCodeAt(k)) {
                matched = false;
                break;
            }
        }
        if (!matched) {
            continue;
        }
        for (let k = 0; k < suffixLen; k++) {
            const targetIdx = prefixLen + k;
            if (asciiLowerCode(svg.charCodeAt(pos + k)) !== SCRIPT_OPEN.charCodeAt(targetIdx)) {
                matched = false;
                break;
            }
        }
        if (matched) {
            return prefixLen;
        }
    }
    return 0;
}

/**
 * Removes paired, self-closing, unclosed, and arbitrarily nested `<script>` elements in a single
 * O(n) pass using ASCII case folding so Unicode characters never shift offsets.
 */
function stripSvgScriptElements(svg: string): string {
    const out: string[] = [];
    let i = 0;

    while (i < svg.length) {
        if (
            svg.charCodeAt(i) === 60
            && matchesAsciiAt(svg, i, SCRIPT_OPEN)
            && isScriptTagBoundary(svg, i + SCRIPT_OPEN.length)
        ) {
            i = skipScriptElement(svg, i + SCRIPT_OPEN.length);
            while (i < svg.length) {
                const prefixLen = matchSeamScriptPrefix(out, svg, i);
                if (prefixLen === 0) {
                    break;
                }
                const suffixLen = SCRIPT_OPEN.length - prefixLen;
                out.length -= prefixLen;
                i = skipScriptElement(svg, i + suffixLen);
            }
            continue;
        }
        out.push(svg[i]);
        i++;
    }

    return out.join("");
}

/**
 * Sanitizes attributes strictly inside opening tags in one O(n) pass, leaving text nodes,
 * comments, CDATA sections, and closing tags untouched.
 */
function sanitizeSvgOpeningTags(svg: string): string {
    let out = "";
    let i = 0;

    while (i < svg.length) {
        const lt = svg.indexOf("<", i);
        if (lt === -1) {
            out += svg.slice(i);
            break;
        }
        out += svg.slice(i, lt);

        if (lt + 1 >= svg.length) {
            out += "<";
            break;
        }

        if (svg.startsWith("<!--", lt)) {
            const end = svg.indexOf("-->", lt + 4);
            const next = end === -1 ? svg.length : end + 3;
            out += svg.slice(lt, next);
            i = next;
            continue;
        }
        if (svg.startsWith("<![CDATA[", lt)) {
            const end = svg.indexOf("]]>", lt + 9);
            const next = end === -1 ? svg.length : end + 3;
            out += svg.slice(lt, next);
            i = next;
            continue;
        }

        const nextCode = svg.charCodeAt(lt + 1);
        if (nextCode === 33 || nextCode === 63 || nextCode === 47) {
            const gt = svg.indexOf(">", lt + 2);
            const next = gt === -1 ? svg.length : gt + 1;
            out += svg.slice(lt, next);
            i = next;
            continue;
        }

        if (!isAsciiLetterCode(nextCode)) {
            out += "<";
            i = lt + 1;
            continue;
        }

        let p = lt + 1;
        while (p < svg.length && isTagNameCharCode(svg.charCodeAt(p))) {
            p++;
        }
        out += svg.slice(lt, p);

        while (p < svg.length) {
            const ch = svg.charCodeAt(p);
            if (ch === 62) {
                out += ">";
                p++;
                break;
            }
            if (ch === 47 && p + 1 < svg.length && svg.charCodeAt(p + 1) === 62) {
                out += "/>";
                p += 2;
                break;
            }

            const sepStart = p;
            while (p < svg.length) {
                const sc = svg.charCodeAt(p);
                if (isAsciiWhitespaceCode(sc)) {
                    p++;
                } else if (sc === 47 && !(p + 1 < svg.length && svg.charCodeAt(p + 1) === 62)) {
                    p++;
                } else {
                    break;
                }
            }
            const sep = svg.slice(sepStart, p);

            if (p >= svg.length) {
                out += sep;
                break;
            }
            const afterSep = svg.charCodeAt(p);
            if (afterSep === 62) {
                out += `${sep}>`;
                p++;
                break;
            }
            if (afterSep === 47 && p + 1 < svg.length && svg.charCodeAt(p + 1) === 62) {
                out += `${sep}/>`;
                p += 2;
                break;
            }

            const nameStart = p;
            while (p < svg.length) {
                const nc = svg.charCodeAt(p);
                if (
                    isAsciiWhitespaceCode(nc)
                    || nc === 61
                    || nc === 62
                    || nc === 47
                    || nc === 34
                    || nc === 39
                    || nc === 96
                ) {
                    break;
                }
                p++;
            }
            if (p === nameStart) {
                out += `${sep}${svg[p]}`;
                p++;
                continue;
            }

            const attrName = svg.slice(nameStart, p);
            const afterName = p;
            while (p < svg.length && isAsciiWhitespaceCode(svg.charCodeAt(p))) {
                p++;
            }

            if (p >= svg.length || svg.charCodeAt(p) !== 61) {
                out += svg.slice(sepStart, afterName);
                p = afterName;
                continue;
            }

            p++;
            while (p < svg.length && isAsciiWhitespaceCode(svg.charCodeAt(p))) {
                p++;
            }

            let rawValue = "";
            if (p < svg.length) {
                const vc = svg.charCodeAt(p);
                if (vc === 34 || vc === 39 || vc === 96) {
                    const quote = svg[p];
                    const closeQuote = svg.indexOf(quote, p + 1);
                    if (closeQuote === -1) {
                        rawValue = svg.slice(p + 1);
                        p = svg.length;
                    } else {
                        rawValue = svg.slice(p + 1, closeQuote);
                        p = closeQuote + 1;
                    }
                } else {
                    const valStart = p;
                    while (p < svg.length) {
                        const uc = svg.charCodeAt(p);
                        if (
                            isAsciiWhitespaceCode(uc)
                            || uc === 62
                            || (uc === 47 && p + 1 < svg.length && svg.charCodeAt(p + 1) === 62)
                        ) {
                            break;
                        }
                        p++;
                    }
                    rawValue = svg.slice(valStart, p);
                }
            }

            const attrLower = asciiLower(attrName);
            if (isEventHandlerAttr(attrLower)) {
                if (sep.length > 0 && p < svg.length) {
                    const nextAfterDrop = svg.charCodeAt(p);
                    if (
                        !isAsciiWhitespaceCode(nextAfterDrop)
                        && nextAfterDrop !== 47
                        && nextAfterDrop !== 62
                    ) {
                        out += " ";
                    }
                }
                continue;
            }

            if ((attrLower === "href" || attrLower === "xlink:href") && isUnsafeSvgHref(rawValue)) {
                const safeSep = sep.includes("/") ? " " : sep;
                out += `${safeSep}${attrLower}="#"`;
                continue;
            }

            out += svg.slice(sepStart, p);
        }

        i = p;
    }

    return out;
}

function isEventHandlerAttr(lowerAttrName: string): boolean {
    if (lowerAttrName.length <= 2 || !lowerAttrName.startsWith("on")) {
        return false;
    }
    for (let i = 2; i < lowerAttrName.length; i++) {
        const code = lowerAttrName.charCodeAt(i);
        const isWord = (code >= 97 && code <= 122)
            || (code >= 48 && code <= 57)
            || code === 95;
        if (!isWord) {
            return false;
        }
    }
    return true;
}

function isUnsafeSvgHref(rawValue: string): boolean {
    const decoded = rawValue
        .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => {
            const cp = parseInt(hex, 16);
            return cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
        })
        .replace(/&#(\d+);?/g, (_, dec: string) => {
            const cp = parseInt(dec, 10);
            return cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
        })
        .replace(/&colon;/gi, ":")
        .replace(/&tab;/gi, "\t")
        .replace(/&newline;/gi, "\n");

    const normalized = decoded.replace(/[\u0000-\u0020\u007f]+/g, "").toLowerCase();
    if (normalized.startsWith("javascript:") || normalized.startsWith("vbscript:")) {
        return true;
    }
    if (normalized.startsWith("data:") && !SAFE_SVG_DATA_URI.test(normalized)) {
        return true;
    }
    return false;
}

export function getContentDisposition(filename: string) {
    const sanitizedFilename = sanitizeFileName(filename).trim() || "file";
    const uriEncodedFilename = encodeURIComponent(sanitizedFilename);
    return `attachment; filename="${uriEncodedFilename}"; filename*=UTF-8''${uriEncodedFilename}`;
}

/**
 * The name of the file that a download of a note, an attachment or a revision gives it.
 * `typeExtension` names the file of a note type that this module cannot know, such as one of a
 * plugin.
 */
export function formatDownloadTitle(fileName: string, type: string | null, mime: string, typeExtension?: string) {
    const fileNameBase = !fileName ? "untitled" : sanitizeFileName(fileName);

    const getExtension = () => {
        const ext = extname(fileName).toLowerCase().replace(".", "");

        const noteTypeExtension = getNoteFileExtension(type, mime) ?? typeExtension;
        if (noteTypeExtension) return ext === noteTypeExtension ? "" : `.${noteTypeExtension}`;
        if (!mime) return "";

        const mimeLc = mime.toLowerCase();

        // better to just return the current name without a fake extension
        // it's possible that the title still preserves the correct extension anyways
        if (mimeLc === "application/octet-stream") return "";

        // if fileName has an extension matching the mime already - reuse it
        if (ext && extToMime[ext] === mimeLc) return "";

        // as last resort try to get extension from mimeType
        const exts = mimeToExt[mime];
        return exts?.length ? `.${exts[0]}` : "";
    };

    return `${fileNameBase}${getExtension()}`;
}

/**
 * The extension, without the dot, of a file holding the content of a note of the given type, as
 * both the download and the single-note export name it: the one `@triliumnext/commons` knows,
 * or for a code note the one `mime-types` gives its MIME type; `null` for a type whose file is
 * named by its MIME type alone, such as a file or an image note.
 */
export function getNoteFileExtension(type: string | null, mime: string): string | null {
    const known = getKnownNoteFileExtension(type, mime);
    if (known) return known;

    return type === "code" ? (mimeToExt[mime]?.[0] ?? null) : null;
}

/**
 * Extension fallback for MIME types the `mime-types` package doesn't recognize —
 * mostly Trilium's `text/x-` custom MIMEs.
 */
export function mapCodeMimeToExtension(mime: string): string | null {
    switch (mime) {
        case "text/x-markdown":
        case "text/markdown":
        case "text/x-gfm":
            return "md";
        default:
            return null;
    }
}

export function toMap<T extends Record<string, any>>(list: T[], key: keyof T) {
    const map = new Map<string, T>();
    for (const el of list) {
        const keyForMap = el[key];
        if (!keyForMap) continue;
        // TriliumNextTODO: do we need to handle the case when the same key is used?
        // currently this will overwrite the existing entry in the map
        map.set(keyForMap, el);
    }
    return map;
}

/**
 * Escapes `value` for use inside a double-quoted CSS string, one hex escape per character.
 * Covers the markup characters alongside the quote and the backslash, because the HTML
 * parser ends a `<style>` element at `</style` no matter what CSS quoting says: an
 * unescaped value carrying that sequence closes the element, and everything after it in
 * the response is parsed as markup rather than as stylesheet content.
 */
export function escapeCssString(value: string): string {
    return value.replace(/["'\\<>&\u0000-\u001F\u007F]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `);
}

/**
 * Decodes the CSS escape sequences (`\30 `, `\f015`) an icon pack manifest carries when its
 * glyphs were copied out of a stylesheet instead of written as characters. Callers pass the
 * result to `escapeCssString()`, which re-escapes a decoded `<` or `"` rather than emitting
 * it raw, so decoding widens the accepted input without widening the output. A backslash
 * that starts no hex sequence stays literal text. Code points CSS resolves to U+FFFD — zero,
 * surrogates, and anything past the Unicode range — resolve to it here too.
 */
export function decodeCssEscapes(value: string): string {
    return value.replace(/\\([0-9a-fA-F]{1,6})(?:\r\n|[ \t\n\f\r])?/g, (_, hex: string) => {
        const codePoint = parseInt(hex, 16);
        const isSurrogate = codePoint >= 0xD800 && codePoint <= 0xDFFF;
        return (codePoint === 0 || codePoint > 0x10FFFF || isSurrogate) ? "\uFFFD" : String.fromCodePoint(codePoint);
    });
}

/**
 * Escapes the `</style` sequences in `stylesheet` so it can be embedded in an inline
 * `<style>` element without ending it early. `\3c ` is the CSS escape for `<`, so a
 * sequence inside a string keeps its value; generated CSS carries none anywhere else.
 */
export function escapeInlineStylesheet(stylesheet: string): string {
    return stylesheet.replace(/<(?=\/style)/gi, "\\3c ");
}

/**
 * Decodes the five HTML entities (and their numeric short forms) that the
 * former `unescape` npm dependency handled in its default mode: `&`, `<`, `>`,
 * `"` and `'`. Entities outside this set (other numeric/hex codes, named
 * entities such as `&nbsp;`/`&copy;`) are intentionally left untouched, and
 * non-string input yields an empty string — matching the previous behavior
 * exactly, since this backs the public `api.unescapeHtml` script API.
 */
const HTML_ENTITY_REPLACEMENTS: Record<string, string> = {
    "&quot;": "\"", "&#34;": "\"",
    "&apos;": "'", "&#39;": "'",
    "&amp;": "&", "&#38;": "&",
    "&gt;": ">", "&#62;": ">",
    "&lt;": "<", "&#60;": "<"
};

const HTML_ENTITY_RE = /&(?:quot|apos|amp|gt|lt|#34|#39|#38|#62|#60);/g;

export function unescapeHtml(str: string): string {
    if (!str || typeof str !== "string") {
        return "";
    }
    return str.replace(HTML_ENTITY_RE, (entity) => HTML_ENTITY_REPLACEMENTS[entity]);
}

export function randomSecureToken(bytes = 32) {
    return encodeBase64(getCrypto().randomBytes(bytes));
}

export function safeExtractMessageAndStackFromError(err: unknown): [errMessage: string, errStack: string | undefined] {
    if (err instanceof Error) {
        return [err.message, err.stack] as const;
    }

    if (typeof err === "string") {
        return [err, undefined] as const;
    }

    return ["Unknown Error", undefined] as const;
}

/** The frames of an error's stack, each on a new line, without its message. */
export function getStackFrames(error: unknown) {
    const stack = error instanceof Error ? error.stack ?? "" : "";
    const frames = stack.split("\n").filter((line) => line.trimStart().startsWith("at "));
    return frames.map((frame) => `\n${frame}`).join("");
}

export function isEmptyOrWhitespace(str: string | null | undefined) {
    if (!str) return true;
    return str.match(/^ *$/) !== null;
}

export function escapeRegExp(str: string) {
    return str.replace(/([.*+?^=!:${}()|\[\]\/\\])/g, "\\$1");
}

export function removeFileExtension(filePath: string, mime?: string) {
    const extension = extname(filePath).toLowerCase();

    // Dropped by media type rather than by extension: what these carry after the dot is the
    // format the file is in, which the note's own mime already records.
    if (mime?.startsWith("video/") || mime?.startsWith("audio/") || isFontMimeType(mime)) {
        return filePath.substring(0, filePath.length - extension.length);
    }

    switch (extension) {
        case ".md":
        case ".mdx":
        case ".markdown":
        case ".html":
        case ".htm":
        case ".excalidraw":
        case ".mermaid":
        case ".mmd":
        case ".pdf":
        case ".xlsx":
        case ".csv":
        case ".gpx":
        case ".triliumsheet":
        case ".triliummind":
        case ".triliumrelmap":
        case ".triliumink":
        case ".triliumchat":
            return filePath.substring(0, filePath.length - extension.length);
        default:
            return filePath;
    }
}

export function getNoteTitle(filePath: string, replaceUnderscoresWithSpaces: boolean, noteMeta?: NoteMeta) {
    // An empty title in `!!!meta.json` is an untitled note, not a missing title.
    if (noteMeta?.title !== undefined) return noteMeta.title.trim();

    const fileBasename = basename(removeFileExtension(filePath, noteMeta?.mime));
    return replaceUnderscoresWithSpaces ? fileBasename.replace(/_/g, " ").trim() : fileBasename;
}

// try to turn 'true' and 'false' strings from process.env variables into boolean values or undefined
export function envToBoolean(val: string | undefined) {
    if (val === undefined || typeof val !== "string") return undefined;

    const valLc = val.toLowerCase().trim();

    if (valLc === "true") return true;
    if (valLc === "false") return false;

    return undefined;
}

/**
 * Parses a string value to an integer. If the resulting number is NaN or undefined, the result is also undefined.
 *
 * @param val the value to parse.
 * @returns the parsed value.
 */
export function stringToInt(val: string | undefined) {
    if (!val) {
        return undefined;
    }

    const parsed = parseInt(val, 10);
    if (Number.isNaN(parsed)) {
        return undefined;
    }

    return parsed;
}


/**
 * Normalizes a path pattern for custom request handlers.
 * Ensures both trailing slash and non-trailing slash versions are handled.
 *
 * @param pattern The original pattern from customRequestHandler attribute
 * @returns An array of patterns to match both with and without trailing slash
 */
export function normalizeCustomHandlerPattern(pattern: string | null | undefined): (string | null | undefined)[] {
    if (!pattern || typeof pattern !== "string") {
        return [pattern];
    }

    pattern = pattern.trim();

    if (!pattern) {
        return [pattern];
    }

    // If pattern already ends with optional trailing slash, return as-is
    if (pattern.endsWith("/?$") || pattern.endsWith("/?)")) {
        return [pattern];
    }

    // If pattern ends with $, handle it specially
    if (pattern.endsWith("$")) {
        const basePattern = pattern.slice(0, -1);

        // If already ends with slash, create both versions
        if (basePattern.endsWith("/")) {
            const withoutSlash = `${basePattern.slice(0, -1)}$`;
            const withSlash = pattern;
            return [withoutSlash, withSlash];
        }
        // Add optional trailing slash
        const withSlash = `${basePattern}/?$`;
        return [withSlash];

    }

    // For patterns without $, add both versions
    if (pattern.endsWith("/")) {
        const withoutSlash = pattern.slice(0, -1);
        return [withoutSlash, pattern];
    }
    const withSlash = `${pattern}/`;
    return [pattern, withSlash];

}

export function formatUtcTime(time: string) {
    return time.replace("T", " ").substring(0, 19);
}

// TODO: Deduplicate with client utils
export function formatSize(size: number | null | undefined) {
    if (size === null || size === undefined) {
        return "";
    }

    size = Math.max(Math.round(size / 1024), 1);

    if (size < 1024) {
        return `${size} KiB`;
    }
    return `${Math.round(size / 102.4) / 10} MiB`;

}

export function slugify(text: string) {
    return text
        .normalize("NFC") // keep composed form, preserves accents
        .toLowerCase()
        .replace(/[^\p{Letter}\p{Number}]+/gu, "-") // replace non-letter/number with "-"
        .replace(/(^-|-$)+/g, ""); // trim dashes
}

/**
 * Generates a list of unique slugs for the given heading titles, preserving
 * document order. Titles are stripped of HTML tags and slugified; when the same
 * slug would be produced more than once (e.g. multiple headings sharing a
 * title), subsequent occurrences get a numeric suffix (`foo`, `foo-1`, `foo-2`, …).
 *
 * This keeps anchor IDs and their table-of-contents links unique on shared
 * pages, so clicking a duplicate heading in the ToC jumps to the right one.
 * No slug is one of `reserved`, the IDs the page already uses.
 */
export function slugifyHeadings(titles: string[], reserved: Iterable<string> = []): string[] {
    const used = new Set(reserved);
    return titles.map((title) => {
        const base = slugify(stripTags(title));
        let slug = base;
        let counter = 1;
        while (used.has(slug)) {
            slug = `${base}-${counter++}`;
        }
        used.add(slug);
        return slug;
    });
}

export function toObject<T, K extends string | number | symbol, V>(array: T[], fn: (item: T) => [K, V]): Record<K, V> {
    const obj: Record<K, V> = {} as Record<K, V>;

    for (const item of array) {
        const ret = fn(item);

        obj[ret[0]] = ret[1];
    }

    return obj;
}

// TODO: Deduplicate with src/public/app/services/utils.ts
/**
 * Compares two semantic version strings.
 * Returns:
 *   1  if v1 is greater than v2
 *   0  if v1 is equal to v2
 *   -1 if v1 is less than v2
 *
 * @param v1 First version string
 * @param v2 Second version string
 * @returns
 */
export function compareVersions(v1: string, v2: string): number {
    // Remove 'v' prefix and everything after dash if present
    v1 = v1.replace(/^v/, "").split("-")[0];
    v2 = v2.replace(/^v/, "").split("-")[0];

    const v1parts = v1.split(".").map(Number);
    const v2parts = v2.split(".").map(Number);

    // Pad shorter version with zeros
    while (v1parts.length < 3) v1parts.push(0);
    while (v2parts.length < 3) v2parts.push(0);

    // Compare major version
    if (v1parts[0] !== v2parts[0]) {
        return v1parts[0] > v2parts[0] ? 1 : -1;
    }

    // Compare minor version
    if (v1parts[1] !== v2parts[1]) {
        return v1parts[1] > v2parts[1] ? 1 : -1;
    }

    // Compare patch version
    if (v1parts[2] !== v2parts[2]) {
        return v1parts[2] > v2parts[2] ? 1 : -1;
    }

    return 0;
}
