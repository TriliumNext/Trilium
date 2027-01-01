import { LINK_TARGET_PARAMS } from "@triliumnext/commons";
import { renderToHtml } from "@triliumnext/commons/src/lib/markdown_renderer.js";
import { parse } from "node-html-parser";

import { NoteMeta } from "../../meta";

/**
 * Rewrites Trilium-internal links in markdown content to use relative file paths
 * suitable for export. This handles code notes with markdown MIME type, where
 * the content is already in markdown format (unlike text notes which store HTML).
 * `getAttachmentTargetUrl` finds the file of an attachment through its owner.
 *
 * Counterpart to `rewriteLinks` in `zip.ts` which handles HTML-style patterns.
 */
export function rewriteMarkdownContentLinks(
    content: string,
    noteMeta: NoteMeta,
    getNoteTargetUrl: (targetNoteId: string, sourceMeta: NoteMeta) => string | null,
    getAttachmentTargetUrl: (
        ownerId: string, attachmentId: string, sourceMeta: NoteMeta
    ) => string | null
): string {
    return mapMarkdownAddresses(content, (address, isImage) => {
        // Links to notes and to attachments: [text](#root/.../noteId?block=…). The last note of the
        // path of a link to an attachment is the owner of the attachment.
        const link = /^#root[a-zA-Z0-9_\/]*\/([a-zA-Z0-9_]+)([^]*)$/.exec(address);
        if (link) {
            const [ , noteId, suffix ] = link;
            const attachmentId = getLinkAttachmentId(suffix);
            const url = attachmentId
                ? getAttachmentTargetUrl(noteId, attachmentId, noteMeta)
                : getNoteTargetUrl(noteId, noteMeta);
            return url ? `${url}${getArchivedLinkSuffix(suffix, "markdown")}` : null;
        }

        // Attachment images: ![alt](api/attachments/{id}/image/{filename})
        // Image notes: ![alt](api/images/{id}/{filename})
        const image = isImage && IMAGE_ADDRESS.exec(address);
        if (!image) {
            return null;
        }
        const [ , attachmentId, noteId ] = image;
        return attachmentId
            ? findAttachmentUrl(noteMeta, attachmentId)
            : getNoteTargetUrl(noteId, noteMeta) || null;
    });
}

/** The address of an image. Group 1 is the ID of its attachment; group 2 that of its note. */
const IMAGE_ADDRESS = /api\/(?:attachments\/([a-zA-Z0-9_]+)\/image|images\/([a-zA-Z0-9_]+))\//;

/** A start tag. A `>` inside quotes is part of a value. */
const START_TAG = /<[a-zA-Z][^"'<>]*(?:"[^"]*"[^"'<>]*|'[^']*'[^"'<>]*)*>/g;

/**
 * `html` with each of its start tags changed by `mapTag`. The text stays as it is, such as
 * `src="…"` in a code block.
 */
export function mapStartTags(html: string, mapTag: (tag: string) => string) {
    return html.replace(START_TAG, (tag) => mapTag(tag));
}

/**
 * `source`, a Markdown note, with the address of each of its links and images changed by
 * `mapAddress`, which returns `null` to keep it.
 */
export function mapMarkdownAddresses(
    source: string,
    mapAddress: (address: string, isImage: boolean) => string | null
) {
    const replacements: MarkdownReplacement[] = [];
    const add = (pattern: RegExp, isImage: boolean) => {
        for (const match of source.matchAll(pattern)) {
            const to = match.index + match[0].length - 1;
            const text = mapAddress(match[1], isImage);
            if (text !== null) {
                const from = to - match[1].length;
                replacements.push({ from, to, text, attributes: [ "href", "src" ] });
            }
        }
    };

    // Images first: the image of `[![alt](image)](link)` also matches as a link.
    add(/!\[[^\]]*\]\(([^)]+)\)/g, true);
    add(/(?<!!)\[[^\]]*\]\(([^)]+)\)/g, false);
    return replaceRendered(source, replacements);
}

/** A part of a Markdown source, its new text, and the attributes it can be in once rendered. */
export interface MarkdownReplacement {
    from: number;
    to: number;
    text: string;
    attributes: string[];
}

/**
 * `source`, a Markdown note, with `replacements` applied. Only a part that the note renders in one
 * of its attributes changes: an example in a code block, a code span or an HTML comment stays as
 * it is. The first of two parts that overlap is used.
 */
export function replaceRendered(source: string, replacements: MarkdownReplacement[]) {
    const parts = replacements
        .filter(({ from, to, text }) => source.slice(from, to) !== text)
        .sort((first, second) => first.from - second.from)
        .filter(({ from }, index, sorted) => index === 0 || from >= sorted[index - 1].to);
    if (!parts.length) {
        return source;
    }

    // Each part gets a placeholder; the rendered HTML shows which ones are in an attribute.
    let marker = "TriliumIdCandidate";
    while (source.includes(marker)) {
        marker += "X";
    }
    const probe = replaceParts(source, parts, (_part, index) => `${marker}${index}${marker}`);
    const html = renderToHtml(probe, "", {
        sanitize: (dirtyHtml) => dirtyHtml,
        demoteH1: false,
        wikiLink: { formatHref: (target) => `#root/${target}` }
    });

    const rendered = new Set<number>();
    const placeholder = new RegExp(`${marker}(\\d+)${marker}`, "g");
    for (const element of parse(html).querySelectorAll("*")) {
        for (const [ name, value ] of Object.entries(element.attributes)) {
            for (const [ , index ] of value.matchAll(placeholder)) {
                if (parts[Number(index)].attributes.includes(name.toLowerCase())) {
                    rendered.add(Number(index));
                }
            }
        }
    }

    return replaceParts(source, parts, ({ from, to, text }, index) =>
        (rendered.has(index) ? text : source.slice(from, to)));
}

/** `source` with each of `parts`, sorted by position, replaced by what `getText` returns. */
function replaceParts(
    source: string,
    parts: MarkdownReplacement[],
    getText: (part: MarkdownReplacement, index: number) => string
) {
    let result = "";
    let position = 0;
    for (const [ index, part ] of parts.entries()) {
        result += source.slice(position, part.from) + getText(part, index);
        position = part.to;
    }
    return result + source.slice(position);
}

/** Where an archived link is written: an HTML attribute or Markdown. */
export type ArchivedLinkContext = "attribute" | "markdown";

/** The separator between the parameters of a query, in each context. */
const QUERY_SEPARATORS: Record<ArchivedLinkContext, string> = { attribute: "&amp;", markdown: "&" };

/**
 * The query an archive writes after the file of a link: the `LINK_TARGET_PARAMS` of `suffix`, in
 * order and as written.
 */
export function getArchivedLinkSuffix(suffix: string, context: ArchivedLinkContext) {
    const parameters = Array.from(readLinkTargetValues(suffix),
        ([ name, value ]) => `${name}=${value}`);
    return parameters.length ? `?${parameters.join(QUERY_SEPARATORS[context])}` : "";
}

/**
 * The `LINK_TARGET_PARAMS` of `suffix` as {@link getArchivedLinkSuffix} reads them, each after the
 * separator of `context`, to append to a query that has begun.
 */
export function getLinkTargetParameters(suffix: string, context: ArchivedLinkContext) {
    return Array.from(readLinkTargetValues(suffix),
        ([ name, value ]) => `${QUERY_SEPARATORS[context]}${name}=${value}`).join("");
}

/** The attachment that `suffix`, the query of a link, names with `attachmentId`. */
export function getLinkAttachmentId(suffix: string) {
    return /[?&]attachmentId=([a-zA-Z0-9_]+)/.exec(suffix.replaceAll("&amp;", "&"))?.[1];
}

/**
 * The `LINK_TARGET_PARAMS` of `suffix` by name, in their order: the first value of each that is
 * not empty, where the fragment is the first value of the bookmark.
 */
function readLinkTargetValues(suffix: string) {
    const text = suffix.replaceAll("&amp;", "&");
    const hashIndex = text.indexOf("#");
    const query = hashIndex < 0 ? text : text.slice(0, hashIndex);
    const written = new Map([ [ "bookmark", hashIndex < 0 ? "" : text.slice(hashIndex + 1) ] ]);
    for (const parameter of query.replace(/^\?/, "").split("&")) {
        const separatorIndex = parameter.indexOf("=");
        const name = parameter.slice(0, separatorIndex);
        if (separatorIndex > 0 && !written.get(name)) {
            written.set(name, parameter.slice(separatorIndex + 1));
        }
    }

    const values = new Map<string, string>();
    for (const name of LINK_TARGET_PARAMS) {
        const value = written.get(name);
        if (value) {
            values.set(name, value);
        }
    }
    return values;
}

function findAttachmentUrl(noteMeta: NoteMeta, attachmentId: string): string | null {
    return (noteMeta.attachments || [])
        .find((a) => a.attachmentId === attachmentId)
        ?.dataFileName ?? null;
}
