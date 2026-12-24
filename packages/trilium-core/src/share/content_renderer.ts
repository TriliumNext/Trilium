import type { CodePreviewOptions } from "@triliumnext/codemirror/src/code_preview.js";
import {
    attachmentIcon, BLOCK_ID_ATTRIBUTE, CANVAS_ATTACHMENT_MIME, CAPTIONED_CONTENT_EMBED_CLASS,
    CONTENT_EMBED_KIND_ATTRIBUTE, encodeBlockParameter, getAttachmentEmbedHref,
    getCodeBlockLanguage, getDrawingPictureTitle, getEmbedKey, getLinkPreviewPlayer,
    getMimeTypeFromCKEditorLanguage, getNestedEmbedOptions, getNoteEmbedHref, getVideoAspectRatio,
    isEmbedShownAsLink, isHttpUrl, isImageAttachmentRole, isMarkdownMime, type LinkPreviewPlayer,
    MIME_TYPE_AUTO, type MimeType, normalizeEmbedBox, NOTE_TYPE_IMAGE_ATTACHMENTS,
    readDrawingFrame, readLinkPreviewData, readMediaEmbedBox,
    isHandwritingNote, renderLinkEmbedBoxHtml,
    renderLinkMentionHtml, resolveBlockReference, resolveContentEmbed, resolveEnabledMimeTypes,
    SHARE_CODE_PREVIEW_THEMES, SHARE_HOSTED_NOTE_TYPES, SHARE_HOSTED_VIEW_TYPES,
    sliceToBlockReference, VIDEO_ASPECT_RATIO_PROPERTY
} from "@triliumnext/commons";
import { renderToHtml as renderMarkdownToHtml } from "@triliumnext/commons/src/lib/markdown_renderer.js";
import { renderSpreadsheetToHtml } from "@triliumnext/commons/src/lib/spreadsheet/render_to_html.js";
import { detectLanguage, loadGrammars } from "@triliumnext/highlightjs";
import {
    getChildLinks, getChildLinksLayout, getContentClasses, getHtmlSnippets, getLastUpdated, getNavigationTree, getPageHead, getPageLanguages,
    getPrevNextLinks, getShareLink, getSiteAncestorIds, getSiteLogo, getTableOfContents, hasActiveItem,
    type NavigationItem, type PageHeading, type ShareNote
} from "@triliumnext/share-theme/model/page";
import ejs from "ejs";
import { t } from "i18next";
import { HTMLElement, type Node as ParsedNode, Options, parse, TextNode } from "node-html-parser";

import becca from "../becca/becca.js";
import type BAttachment from "../becca/entities/battachment.js";
import type BBranch from "../becca/entities/bbranch.js";
import BNote from "../becca/entities/bnote.js";
import appInfo from "../services/app_info.js";
import * as iconPackService from "../services/icon_packs.js";
import { getLog } from "../services/log.js";
import options from "../services/options.js";
import * as sanitize from "../services/sanitizer.js";
import { ensureScriptTrusted } from "../services/script_trust.js";
import * as task_states from "../services/task_states.js";
import { decodeUtf8 } from "../services/utils/binary.js";
import * as utils from "../services/utils/index.js";
import { buildFrocaPayload, buildFrocaRows } from "./froca_payload.js";
import { getShareProvider } from "./share_provider.js";
import SAttachment from "./shaca/entities/sattachment.js";
import SBranch from "./shaca/entities/sbranch.js";
import type SNote from "./shaca/entities/snote.js";
import shaca from "./shaca/shaca.js";
import shareRoot from "./share_root.js";

/**
 * The URL prefix the share theme resolves built-in assets against, such as `assets/v1.2.3`.
 */
export const assetUrlFragment = `assets/v${appInfo.appVersion}`;

/**
 * The base a web view's rooted source is resolved against, to tell a path that stays on this site
 * from one that only looks rooted at it. `.invalid` is reserved and resolves nowhere, so a source
 * that reaches this origin can only have done so by staying relative. See {@link isFramableSource}.
 */
const SAME_SITE_BASE = "https://web-view.invalid/";
const SAME_SITE_ORIGIN = new URL(SAME_SITE_BASE).origin;

/**
 * Represents the output of the content renderer.
 */
export interface Result {
    header: string;
    content: string | Uint8Array | undefined;
    /** Set to `true` if the provided content should be rendered as empty. */
    isEmpty?: boolean;
    /**
     * Set to `true` if the content takes the page's full height, such as a PDF, a web view or an
     * app view, below a title row like the app's and without the subpages, the date and the links
     * to the neighboring pages.
     */
    isFullHeight?: boolean;
    /**
     * Set to `true` if the content is shown with the app's own view, such as a map or the viewer of
     * an image. An app view also takes the page's full height.
     */
    isAppView?: boolean;
}

interface Subroot {
    note: SNote | BNote;
    branch?: SBranch | BBranch
}

type GetNoteFunction = (id: string) => SNote | BNote | null;

function getSharedSubTreeRoot(note: SNote): Subroot {
    if (note.noteId === shareRoot.SHARE_ROOT_NOTE_ID) {
        // The share root is the site of its own page, the share index.
        return { note };
    }

    // A URL is not a note path, so the first parent that leads to the share root is chosen.
    return findSharedSubTreeRoot(note, new Set()) ?? { note };
}

/** `visited` holds the notes on the way, so that a note below itself does not end in a loop. */
function findSharedSubTreeRoot(note: SNote, visited: Set<string>): Subroot | null {
    visited.add(note.noteId);
    for (const branch of note.getParentBranches()) {
        if (branch.parentNoteId === shareRoot.SHARE_ROOT_NOTE_ID) {
            return { note, branch };
        }
        const site = visited.has(branch.parentNoteId)
            ? null : findSharedSubTreeRoot(branch.getParentNote(), visited);
        if (site) {
            return site;
        }
    }
    return null;
}

export function renderNoteForExport(
    note: BNote,
    parentBranch: BBranch,
    basePath: string,
    ancestors: string[],
    iconPacks: iconPackService.ProcessedIconPack[],
    getLink?: ExportHosting["getLink"]
) {
    // An exported JavaScript note stays a script.
    if (note.mime.startsWith("application/javascript")) {
        return note.isProtected ? `console.log("Protected note cannot be exported.");` : note.getContent();
    }

    const subRoot: Subroot = {
        branch: parentBranch,
        note: parentBranch.getNote()
    };

    // Determine JS to load.
    const jsToLoad: string[] = [
        `${basePath}assets/tree.js`,
        `${basePath}assets/scripts.js`
    ];
    for (const jsRelation of note.getRelations("shareJs")) {
        jsToLoad.push(`api/notes/${jsRelation.value}/download`);
    }

    return renderNoteContentInternal(note, {
        subRoot,
        rootNoteId: parentBranch.noteId,
        cssToLoad: [ `${basePath}assets/scripts.css` ],
        jsToLoad,
        logoUrl: `${basePath}icon-color.svg`,
        faviconUrl: `${basePath}favicon.ico`,
        ancestors,
        isStatic: true,
        canAccessEmbed: buildExportAccess(becca.getNote(ancestors[0]) ?? note, getLink),
        exportHosting: getLink && { basePath, getLink },
        ...getIconPackArgs(iconPacks, (p) => `${basePath}assets/icon-pack-${p.prefix.toLowerCase()}.${iconPackService.MIME_TO_EXTENSION_MAPPINGS[p.fontMime]}`)
    });
}

/**
 * Which notes an exported page takes content from. Anyone can read the page wherever it is put, so
 * a note behind `#shareCredentials` is left out unless `root`, the root of the export, has the same
 * credentials or the export holds the note itself.
 */
function buildExportAccess(root: BNote, getLink: ExportHosting["getLink"] | undefined) {
    const getCredentials = (note: SNote | BNote) =>
        (note instanceof BNote ? note.getLabels("shareCredentials") : note.getCredentials())
            .map(({ value }) => value);
    const known = new Set(getCredentials(root));
    return (note: SNote | BNote) => {
        const credentials = getCredentials(note);
        return credentials.length === 0 || credentials.some((value) => known.has(value))
            || !!getLink?.(note.noteId);
    };
}

export function renderNoteContent(note: SNote, canAccessEmbed?: CanAccessEmbed) {
    const subRoot = getSharedSubTreeRoot(note);

    const ancestors = getSiteAncestorIds(note, subRoot.note);

    // Determine CSS to load.
    const cssToLoad: string[] = [];
    if (!note.isLabelTruthy("shareOmitDefaultCss")) {
        cssToLoad.push(`assets/scripts.css`);
    }
    for (const cssRelation of note.getRelations("shareCss")) {
        cssToLoad.push(`api/notes/${cssRelation.value}/download`);
    }

    // Determine JS to load.
    // `page.ejs` makes the first one, which restores the tree, block the page's first paint.
    const jsToLoad: string[] = [
        "assets/tree.js",
        "assets/scripts.js"
    ];
    for (const jsRelation of note.getRelations("shareJs")) {
        jsToLoad.push(`api/notes/${jsRelation.value}/download`);
    }

    const customLogoId = note.getRelation("shareLogo")?.value;
    const logoImageUrl = customLogoId ? `api/images/${customLogoId}/image.png` : null;
    const logoUrl = logoImageUrl ?? `../${assetUrlFragment}/images/icon-color.svg`;
    const iconPacks = iconPackService.getIconPacks().filter(p => p.builtin || !!shaca.notes[p.manifestNoteId]);

    return renderNoteContentInternal(note, {
        subRoot,
        rootNoteId: "_share",
        cssToLoad,
        jsToLoad,
        logoUrl,
        logoImageUrl,
        ancestors,
        isStatic: false,
        canAccessEmbed,
        faviconUrl: note.hasRelation("shareFavicon") ? `api/notes/${note.getRelationValue("shareFavicon")}/download` : `../favicon.ico`,
        ...getIconPackArgs(iconPacks, (p) => p.builtin
            ? `assets/fonts/${p.fontAttachmentId}.${iconPackService.MIME_TO_EXTENSION_MAPPINGS[p.fontMime]}`
            : `api/attachments/${p.fontAttachmentId}/download`)
    });
}

/**
 * Returns the render arguments of the icon packs `iconPacks`, whose fonts `getFontUrl` locates: their
 * CSS, their prefixes and their fonts.
 */
function getIconPackArgs(
    iconPacks: iconPackService.ProcessedIconPack[],
    getFontUrl: (iconPack: iconPackService.ProcessedIconPack) => string
) {
    const fonts = iconPacks.map((iconPack) => ({ iconPack, url: getFontUrl(iconPack) }));
    return {
        iconPackCss: [
            ...fonts.map(({ iconPack, url }) => iconPackService.generateCss(iconPack, url)),
            iconPackService.generateIconTransformCss(),
            task_states.generateTaskStateCss()
        ]
            .filter(Boolean)
            .join("\n\n"),
        iconPackSupportedPrefixes: iconPacks.map((iconPack) => iconPack.prefix),
        iconPackFonts: fonts.map(({ iconPack, url }) => ({
            prefix: iconPack.prefix,
            href: url,
            type: iconPack.fontMime
        }))
    };
}

/**
 * Returns the fonts of `fonts` to preload: Boxicons, which the theme's own controls use, and every
 * pack one of `iconClasses` (the icons of the page's logo, tree and subpages) belongs to. A pack
 * only the content uses loads when the content is laid out, as without a preload, since Chrome
 * warns about a preload the page does not use.
 */
function getFontPreloads(fonts: IconPackFont[], iconClasses: string[]) {
    const usedPrefixes = new Set([ "bx", ...iconClasses.flatMap((classes) => classes.split(/\s+/)) ]);
    return fonts
        .filter((font) => usedPrefixes.has(font.prefix))
        .map(({ href, type }) => ({ href, type }));
}

function getNavigationIcons(items: NavigationItem[]): string[] {
    return items.flatMap((item) => [ item.icon, ...getNavigationIcons(item.children) ]);
}

interface RenderArgs {
    subRoot: Subroot;
    rootNoteId: string;
    cssToLoad: string[];
    jsToLoad: string[];
    logoUrl: string;
    /** The `~shareLogo` image; without it, the default template shows the site's note icon. */
    logoImageUrl?: string | null;
    ancestors: string[];
    isStatic: boolean;
    canAccessEmbed?: CanAccessEmbed;
    /** How the page of the static export hosts app views. */
    exportHosting?: ExportHosting;
    faviconUrl: string;
    iconPackCss: string;
    iconPackSupportedPrefixes: string[];
    /** The font of each icon pack, which the page preloads when its own icons use the pack. */
    iconPackFonts: IconPackFont[];
}

interface IconPackFont {
    prefix: string;
    href: string;
    /** The font's media type. */
    type: string;
}

function renderNoteContentInternal(note: SNote | BNote, renderArgs: RenderArgs) {
    // Static export preserves full embed nesting; the live share view renders only the first level.
    const { header, content, isEmpty, isAppView, isFullHeight } = getContent(note, {
        expandNestedEmbeds: renderArgs.isStatic,
        canAccessEmbed: renderArgs.canAccessEmbed,
        exportHosting: renderArgs.exportHosting
    });
    const showLoginInShareTheme = options.getOptionBool("showLoginInShareTheme");
    const siteRoot = renderArgs.subRoot.note;
    const displayLanguage = options.getOptionOrNull("locale") || "en";
    const logo = getSiteLogo(siteRoot, {
        sanitizeUrl: sanitize.sanitizeUrl,
        image: renderArgs.logoImageUrl ?? null,
        iconPackPrefixes: renderArgs.iconPackSupportedPrefixes
    });
    const navigation = getNavigationTree(siteRoot, note, renderArgs.ancestors, {
        sanitizeUrl: sanitize.sanitizeUrl,
        iconPackPrefixes: renderArgs.iconPackSupportedPrefixes,
        isSubtreeHidden
    });
    const childLinks = isFullHeight ? [] : getChildLinks(note, {
        sanitizeUrl: sanitize.sanitizeUrl,
        iconPackPrefixes: renderArgs.iconPackSupportedPrefixes,
        getText: (child) => getExcerptSource(child as SNote | BNote),
        // On a shared page the children are shaca's; the export's check takes becca's notes too.
        canAccess: (child) => renderArgs.canAccessEmbed?.(child as SNote) !== false
    });
    const titleIcon = isFullHeight ? note.getIcon(renderArgs.iconPackSupportedPrefixes) : null;
    const opts = {
        note,
        header,
        content,
        isEmpty,
        assetPath: getShareAssetPath(),
        assetUrlFragment,
        showLoginInShareTheme,
        t,
        isDev: utils.isDev(),
        utils,
        sanitizeUrl: sanitize.sanitizeUrl,
        head: getPageHead(note, siteRoot),
        snippets: getHtmlSnippets(note),
        logo,
        prevNext: isFullHeight ? { previous: null, next: null } : getPrevNextLinks(note, siteRoot, isSubtreeHidden),
        navigation,
        childLinks,
        childLinksLayout: getChildLinksLayout(note, getViewType(note)),
        contentClasses: getContentClasses(note, isEmpty, { isAppView, isFullHeight }),
        language: getPageLanguages(note, {
            displayLanguage,
            defaultContentLanguage: options.getOptionOrNull("defaultContentLanguage")
        }),
        lastUpdated: isFullHeight ? null : getLastUpdated(note, displayLanguage),
        showTitle: true,
        titleIcon,
        fontPreloads: getFontPreloads(renderArgs.iconPackFonts, [
            logo.icon,
            ...(titleIcon ? [ titleIcon ] : []),
            ...getNavigationIcons(navigation),
            ...childLinks.flatMap((child) => [ child.icon, ...child.children.map((grandchild) => grandchild.icon) ])
        ]),
        ...renderArgs,
    };

    // Check if the user has their own template.
    // Skip user-provided EJS templates when backend scripting is disabled since EJS can execute arbitrary JS.
    if (note.hasRelation("shareTemplate") && getShareProvider().isScriptingEnabled()) {
        // Get the template note and content
        const templateId = note.getRelation("shareTemplate")?.value;
        const templateNote = templateId && shaca.getNote(templateId);

        // Make sure the note type is correct
        if (templateNote && shaca.canReadContent(templateNote)
            && templateNote.type === "code" && templateNote.mime === "application/x-ejs") {
            // EJS caches the result of this so we don't need to pre-cache
            const includer = (path: string) => {
                const childNote = templateNote.children.find((n) => path === n.title);
                if (!childNote) throw new Error(`Unable to find child note: ${path}.`);
                if (childNote.type !== "code" || childNote.mime !== "application/x-ejs") throw new Error("Incorrect child note type.");
                if (!shaca.canReadContent(childNote)) {
                    throw new Error(`Unable to read child note: ${path}.`);
                }
                ensureScriptTrusted(childNote, "backend");

                const template = childNote.getContent();
                if (typeof template !== "string") throw new Error("Invalid template content type.");

                return { template };
            };

            // Try to render user's template, w/ fallback to default view
            try {
                ensureScriptTrusted(templateNote, "backend");
                const content = templateNote.getContent();
                if (typeof content === "string") {
                    return ejs.render(content, opts, { includer });
                }
            } catch (e: unknown) {
                const [errMessage, errStack] = utils.safeExtractMessageAndStackFromError(e);
                getLog().error(`Rendering user provided share template (${templateId}) threw exception ${errMessage} with stacktrace: ${errStack}`);
            }
        }
    }

    // Render with the default view otherwise. Custom templates get `content` without the heading
    // anchors and image attributes, which templates derived from an earlier `page.ejs` add
    // themselves.
    const { content: pageContent, headings } = typeof content === "string"
        ? preparePageContent(content, {
            imageAlt: t("share_theme.image_alt"),
            headingLinkLabel: t("share_theme.heading-link")
        })
        : { content, headings: [] };
    const pageOpts = {
        ...opts,
        content: pageContent,
        headings,
        toc: getTableOfContents(headings),
        isPageInNavigation: hasActiveItem(navigation)
    };
    return renderShareTemplate("page", pageOpts);
}

/**
 * Prepares the content of a share page for the default template. A heading without an ID gets one
 * made from its text that is unique on the page. Every heading gets a link to its ID labeled
 * `headingLinkLabel`; the headings are returned in document order. An image without `alt` gets
 * `imageAlt`, and one without `loading` loads lazily. HTML without headings or images comes back as
 * it is.
 */
export function preparePageContent(
    html: string,
    options: { imageAlt: string; headingLinkLabel: string }
) {
    if (!/<(h[1-6]|img)[\s>]/i.test(html)) {
        return { content: html, headings: [] as PageHeading[] };
    }

    const document = parse(html, { comment: true });
    for (const image of document.querySelectorAll("img")) {
        if (!image.hasAttribute("alt")) {
            image.setAttribute("alt", options.imageAlt);
        }
        if (!image.hasAttribute("loading")) {
            image.setAttribute("loading", "lazy");
        }
    }

    const elements = document.querySelectorAll("h1, h2, h3, h4, h5, h6");
    const unnamed = elements.filter((element) => !element.id);
    const slugs = utils.slugifyHeadings(unnamed.map((element) => element.innerHTML),
        document.querySelectorAll("[id]").map((element) => element.id));
    let slugIndex = 0;
    const headings = elements.flatMap((element) => {
        const slug = element.id || slugs[slugIndex++];
        // A heading of an Expandable embed starts hidden, so it gets an ID for links but no entry.
        if (element.closest(`.${EXPANDABLE_EMBED_CLASS}`)) {
            element.setAttribute("id", slug);
            return [];
        }
        const text = element.text.replace(/\s+/g, " ").trim();
        const html = sanitize.sanitizeHtmlCustom(element.innerHTML, HEADING_FORMATTING)
            .replace(/\s+/g, " ").trim();
        const href = `#${encodeURIComponent(slug)}`;
        const heading = { level: Number(element.tagName.slice(1)), text, html, slug, href };
        element.setAttribute("id", slug);
        element.insertAdjacentHTML("beforeend", `<a class="toc-anchor" href="${href}"`
            + ` aria-label="${utils.escapeHtml(options.headingLinkLabel)}">`
            + `<span class="tn-icon bx bx-link" aria-hidden="true"></span></a>`);
        return heading;
    });
    return { content: document.toString(), headings };
}

/**
 * The inline formatting a table of contents entry keeps, without attributes. Any other element
 * gives up its tag but keeps its text, a link included, since the entry is a link itself.
 */
const HEADING_FORMATTING = {
    allowedTags: [ "b", "code", "em", "i", "kbd", "mark", "s", "strong", "sub", "sup", "u" ],
    allowedAttributes: {}
};

/**
 * Returns the share theme's EJS template of that name, such as `page` or `404`. The platform
 * decides where it comes from: the server reads it from disk, the browser build from its bundle.
 */
export function readShareTemplate(name: string) {
    return getShareProvider().readTemplate(name);
}

/**
 * Renders the share theme's EJS template of that name with `data`. Each template text compiles
 * once, so a template edited in development compiles again. The templates' `include()` resolves
 * to the `include` passed in `data`, which the template's `with (locals)` block finds before EJS's
 * own: EJS compiles an included template again on every call, and its `filename` cache needs
 * `fs.existsSync`, which the browser build of EJS lacks.
 */
export function renderShareTemplate(name: string, data: ejs.Data): string {
    const template = readShareTemplate(name);
    let render = compiledShareTemplates.get(template);
    if (!render) {
        render = ejs.compile(template);
        compiledShareTemplates.set(template, render);
    }

    return render({
        ...data,
        include: (path: string, includeData?: ejs.Data) =>
            renderShareTemplate(path, { ...data, ...includeData })
    });
}

const compiledShareTemplates = new Map<string, ejs.TemplateFunction>();

/**
 * Returns the prefix the share theme resolves built-in assets against. The share pages live one
 * path segment deeper than the app, so outside dev the prefix climbs back out of `/share/`.
 */
function getShareAssetPath() {
    return utils.isDev() ? `${assetUrlFragment}/src` : `../${assetUrlFragment}`;
}

/**
 * Returns the text of the paragraphs of a text note, separated by blank lines, which the excerpt
 * of its entry in its parent's list of subpages starts from, or `null` for a note of another type
 * or a protected one. Only the start of the note is parsed, enough for any excerpt.
 */
function getExcerptSource(note: SNote | BNote) {
    if (note.type !== "text" || note.isProtected) {
        return null;
    }

    const content = note.getContent();
    if (typeof content !== "string") {
        return null;
    }

    return parse(content.slice(0, EXCERPT_SOURCE_LENGTH)).querySelectorAll("p")
        .map((paragraph) => paragraph.text)
        .join("\n\n");
}

/** How much of a text note's HTML {@link getExcerptSource} parses. */
const EXCERPT_SOURCE_LENGTH = 10_000;

/**
 * Decides whether the caller is allowed to read a note that an embed pulls in. The share routes
 * pass their `shareCredentials` check here so that an embed cannot hand out a note the same
 * caller would be refused on a direct request. The static export passes `buildExportAccess()`, as
 * its pages are read without credentials.
 */
export type CanAccessEmbed = (note: SNote) => boolean;

/** How a page of the static export hosts app views, which link to the export's own pages. */
export interface ExportHosting {
    /** The path of the export's root from the page, such as `../`. */
    basePath: string;
    /** The URL of a note's page relative to the page, or `null` for a note left out. */
    getLink(noteId: string): string | null;
}

export interface ShareRenderOptions {
    /**
     * Keep expanding embeds recursively at every depth. Used for static export, which
     * preserves full nesting. When false (the default for the on-screen share view), only the first
     * level of embedding is rendered and deeper embeds are replaced with a reference
     * link.
     */
    expandNestedEmbeds?: boolean;
    /** Internal: render this note's own embeds as reference links instead of expanding. */
    embedsAsReferenceLinks?: boolean;
    /** Internal: note IDs already rendered on the current embed path, used as a recursion cycle guard. */
    seenNoteIds?: Set<string>;
    /** Internal: the content of the notes the page links into, by note ID, read once a page. */
    linkedContents?: Map<string, HTMLElement | null>;
    /** See {@link CanAccessEmbed}. When omitted, every embedded note is expanded. */
    canAccessEmbed?: CanAccessEmbed;
    /**
     * How a page of the static export hosts app views. Without it, a note of becca keeps the
     * content rendered here.
     */
    exportHosting?: ExportHosting;
    /**
     * The blocks of a text note or a Markdown note to render, a `block` link parameter. The rest of
     * the note is left out, and a missing block renders as a broken reference.
     */
    block?: string;
    /**
     * Whether a code note numbers its lines, as its embed's `data-code-line-numbers` sets, over
     * the option.
     */
    hasCodeLineNumbers?: boolean;
}

export function getContent(note: SNote | BNote, options: ShareRenderOptions = {}) {
    if (note.isProtected) {
        return {
            header: "",
            content: "<p>Protected note cannot be displayed</p>",
            isEmpty: false
        };
    }

    const result: Result = {
        content: note.getContent(),
        header: "",
        isEmpty: false
    };

    if (note.type === "text") {
        renderText(result, note, options);
    } else if (note.type === "code" && isMarkdownMime(note.mime)) {
        renderMarkdown(result, note, options);
    } else if (note.type === "code" && !isHandwritingNote(note.type, note.mime)) {
        renderCode(result, note.mime, note, options.hasCodeLineNumbers);
    } else if (note.type === "mermaid") {
        renderMermaid(result, note);
        hostNoteView(result, note, options);
    } else if ([ "image", "canvas", "mindMap" ].includes(note.type)
        // A plugin note is shown as the picture its plugin saved of it, if the plugin draws one.
        || (note.type === "plugin" && note.getAttachmentByTitle(NOTE_TYPE_IMAGE_ATTACHMENTS.plugin))) {
        renderImage(result, note);
        hostNoteView(result, note, options);
    } else if (note.type === "file") {
        renderFile(note, result);
    } else if (note.type === "book" && canHostAppView(note, options)
        && SHARE_HOSTED_VIEW_TYPES.includes(getViewType(note) ?? "")) {
        renderCollectionView(result, note, options);
    } else if (note.type === "book") {
        // A collection shows its child notes. What its content still holds from a type it was
        // switched from is never written into the page, which prints it as HTML.
        result.isEmpty = true;
        result.content = "";
    } else if (note.type === "webView") {
        renderWebView(note, result);
    } else if ([ "noteMap", "relationMap", "render" ].includes(note.type)) {
        result.content = "";
        hostNoteView(result, note, options);
    } else if (note.type === "spreadsheet") {
        renderSpreadsheet(result);
        hostNoteView(result, note, options);
    } else {
        result.content = `<p>${t("content_renderer.note-cannot-be-displayed")}</p>`;
    }

    return result;
}

function renderIndex(result: Result) {
    result.content += '<ul id="index">';

    const rootNote = shaca.getNote(shareRoot.SHARE_ROOT_NOTE_ID);

    for (const childNote of rootNote.getChildNotes()) {
        const link = getShareLink(childNote, sanitize.sanitizeUrl);
        const target = link.isExternal ? ` target="_blank" rel="noopener noreferrer"` : "";
        result.content += `<li><a class="${childNote.type}" href="${utils.escapeHtml(link.href)}"${target}>`
            + `${childNote.escapedTitle}</a></li>`;
    }

    result.content += "</ul>";
}

function renderText(result: Result, note: SNote | BNote, options: ShareRenderOptions = {}) {
    if (typeof result.content !== "string") return;
    renderRichContent(result, parse(result.content || "", PARSE_OPTIONS), note, options);
}

/** Parses the content of `<pre>` too, which holds the `<code>` of a code block. */
const PARSE_OPTIONS: Partial<Options> = { blockTextElements: {} };

/**
 * Renders `document`, the parsed content of a text note or a rendered Markdown note, into
 * `result`: the blocks of `options.block` alone, embeds, link previews, links and highlighted code.
 */
function renderRichContent(
    result: Result, document: HTMLElement, note: SNote | BNote, options: ShareRenderOptions
) {
    if (options.block !== undefined && !sliceToBlockReference(document, options.block)) {
        const message = utils.escapeHtml(t("content_renderer.broken-block-reference"));
        result.content = `<p class="block-reference-broken">${message}</p>`;
        return;
    }

    // The content of an embed of an unknown kind needs the renderer of its kind.
    for (const embedEl of document.querySelectorAll(`section[${CONTENT_EMBED_KIND_ATTRIBUTE}]`)) {
        replaceWithUnavailable(embedEl);
    }

    // Link previews keep their metadata in `data-*` attributes and are drawn as the app draws
    // them. The share theme adds the click-to-play behavior of a video.
    const previewOptions = {
        playVideoLabel: t("content_renderer.play-video"),
        playAudioLabel: t("content_renderer.play-audio")
    };
    for (const mentionEl of document.querySelectorAll("span.link-mention")) {
        const data = readLinkPreviewData((name) => mentionEl.getAttribute(name));
        if (data) {
            mentionEl.innerHTML = renderLinkMentionHtml(data, previewOptions);
        }
    }

    for (const embedEl of document.querySelectorAll("section.link-embed")) {
        const data = readLinkPreviewData((name) => embedEl.getAttribute(name));
        if (data) {
            embedEl.innerHTML = renderLinkEmbedBoxHtml(
                data, (name) => embedEl.getAttribute(name), previewOptions);
            const player = getLinkPreviewPlayer(data);
            if (player) {
                setMediaBox(embedEl, player, getVideoAspectRatio(data));
                moveBoxToCaptionedFigure(embedEl);
            }
        }
    }

    // Process embeds. The share view renders only the first level of embedding; static export
    // (expandNestedEmbeds) keeps expanding recursively. seenNoteIds tracks the current ancestor
    // path (cloned per descent below) so the recursive path can break cycles without treating a note
    // embedded in two sibling sub-trees as circular.
    const getNote: GetNoteFunction = note instanceof BNote
        ? (noteId: string) => becca.getNote(noteId)
        : (noteId: string) => shaca.getNote(noteId);
    const getAttachment = note instanceof BNote
        ? (attachmentId: string) => becca.getAttachment(attachmentId)
        : (attachmentId: string) => shaca.getAttachment(attachmentId);

    const embedContext = {
        seenNoteIds: new Set(options.seenNoteIds).add(getEmbedKey(note.noteId, options.block)),
        embedsAsReferenceLinks: options.embedsAsReferenceLinks,
        expandNestedEmbeds: options.expandNestedEmbeds
    };
    const linkedContents = options.linkedContents ?? new Map<string, HTMLElement | null>();
    // The links of an embedded note, which `getContent()` processed with that note as their host.
    const embeddedLinks = new Set<HTMLElement>();
    for (const embedEl of document.querySelectorAll(".include-note")) {
        normalizeEmbedBox(embedEl);
        const embed = resolveContentEmbed((name) => embedEl.getAttribute(name), embedContext);
        if (!embed) continue;

        if (embed.kind === "attachment") {
            const attachment = getAttachment(embed.attachmentId);
            if (!attachment) {
                replaceWithUnavailable(embedEl);
            } else if (isEmbedShownAsLink(embed, getEmbedContentType(attachment))) {
                const link = renderAttachmentLink(embed.attachmentId, attachment,
                    getBlockIdAttribute(embedEl));
                embedEl.replaceWith(...parse(link, PARSE_OPTIONS).childNodes);
            } else {
                const html = renderAttachmentEmbed(embed.attachmentId, attachment, getNote);
                const title = embed.boxSize === "expandable" ? {
                    icon: `tn-icon ${attachmentIcon(attachment.role, attachment.mime)}`,
                    text: attachment.title
                } : null;
                replaceEmbedContent(embedEl, parse(html, PARSE_OPTIONS).childNodes, title);
            }
            continue;
        }

        const embeddedNote = shaca.getNote(embed.noteId);
        if (!embeddedNote) {
            replaceWithUnavailable(embedEl);
            continue;
        }

        // An embed must not disclose what a direct request for the same note would refuse: a note
        // carrying `shareCredentials` the caller has not presented becomes a placeholder, and its
        // title is withheld too, since an embedded note need not appear in the visible share tree.
        if (options.canAccessEmbed && !options.canAccessEmbed(embeddedNote)) {
            const message = utils.escapeHtml(
                t("content_renderer.included-note-requires-credentials"));
            const placeholder = `<p class="include-note-forbidden"${getBlockIdAttribute(embedEl)}>`
                + `${message}</p>`;
            embedEl.replaceWith(...parse(placeholder, PARSE_OPTIONS).childNodes);
            continue;
        }

        // The link-processing passes below resolve the reference link to the shared note.
        if (isEmbedShownAsLink(embed, getEmbedContentType(embeddedNote))) {
            const href = utils.escapeHtml(getNoteEmbedHref(embed.noteId, embed.block));
            const title = utils.escapeHtml(embeddedNote.title);
            const blockId = getBlockIdAttribute(embedEl);
            const link = `<a class="reference-link"${blockId} href="${href}">${title}</a>`;
            embedEl.replaceWith(...parse(link, PARSE_OPTIONS).childNodes);
            continue;
        }

        const embeddedResult = getContent(embeddedNote, {
            ...getNestedEmbedOptions(embedContext, embed.block),
            canAccessEmbed: options.canAccessEmbed,
            hasCodeLineNumbers: readFlag(embedEl, "data-code-line-numbers"),
            linkedContents
        });
        if (typeof embeddedResult.content !== "string") continue;

        const embeddedContent = parse(embeddedResult.content, PARSE_OPTIONS);
        for (const linkEl of embeddedContent.querySelectorAll("a")) {
            embeddedLinks.add(linkEl);
        }
        const title = embed.boxSize === "expandable"
            ? { icon: embeddedNote.getIcon(), text: embeddedNote.title }
            : null;
        replaceEmbedContent(embedEl, embeddedContent.childNodes, title);
    }

    // A block with an ID and no text, such as a rule, is shown: a link or an excerpt points at it.
    result.isEmpty = document.textContent?.trim().length === 0
        && document.querySelectorAll(`img, video, audio, [${BLOCK_ID_ATTRIBUTE}]`).length === 0;

    if (!result.isEmpty) {
        const host: ReferenceLinkHost = {
            noteId: note.noteId,
            content: document,
            readLinkedContent: (linkedNote) =>
                readLinkedContent(linkedNote, linkedContents, options.canAccessEmbed)
        };

        // Process attachment links.
        for (const linkEl of document.querySelectorAll("a")) {
            if (embeddedLinks.has(linkEl)) {
                continue;
            }

            const href = linkEl.getAttribute("href");

            // Preserve in-page anchors (footnotes, bookmarks): a link to a note starts with `#root`.
            if (href?.startsWith("#") && !href.startsWith("#root")) {
                continue;
            }

            if (href?.startsWith("#")) {
                handleAttachmentLink(linkEl, href, getNote, getAttachment);
            }

            if (linkEl.classList.contains("reference-link")) {
                cleanUpReferenceLinks(linkEl, href ?? "", getNote, host);
            }
        }

        for (const codeEl of document.querySelectorAll("pre > code")) {
            // The share theme draws the diagrams, and `renderCode()` renders an embedded code note.
            if (codeEl.classList.contains("language-mermaid")
                || codeEl.classList.contains("code-preview-content")) {
                continue;
            }
            // A Markdown note leaves a code block without a language plain, as its preview does.
            renderCodeBlock(codeEl, note.type === "text");
        }
    }

    result.content = document.innerHTML;

    if (!result.isEmpty && note.hasLabel("shareIndex") && shaca.shareIndexEnabled) {
        renderIndex(result);
    }
}

/**
 * Puts `content` in an embed, followed by the embed's caption, as the app does. With a `title`,
 * the content goes in a closed `<details>` that shows the title, the share page's form of an
 * Expandable embed; the caption after it shows under the title until the content is opened.
 */
function replaceEmbedContent(
    embedEl: HTMLElement, content: ParsedNode[], title: { icon: string; text: string } | null
) {
    const caption = embedEl.childNodes.find((child) =>
        child instanceof HTMLElement && child.tagName === "FIGCAPTION");
    let shown = content;
    if (title) {
        const details = new HTMLElement("details", {}, `class="${EXPANDABLE_EMBED_CLASS}"`);
        details.set_content([
            ...parse(`<summary class="include-note-summary">`
                + `<span class="tn-icon bx bx-chevron-right" aria-hidden="true"></span>`
                + `<span class="${utils.escapeHtml(title.icon)}" aria-hidden="true"></span>`
                + `${utils.escapeHtml(title.text)}</summary>`).childNodes,
            ...content
        ]);
        shown = [ details ];
    }
    embedEl.set_content(caption ? [ ...shown, caption ] : shown);
}

/** The class of the `<details>` that holds the content of an Expandable embed. */
const EXPANDABLE_EMBED_CLASS = "include-note-expandable";

/**
 * Replaces an embed that cannot show its content with a message that tells nothing about it: the
 * page is public, and a note that is not shared counts as missing. The block ID stays, for links
 * to the block.
 */
function replaceWithUnavailable(embedEl: HTMLElement) {
    const message = utils.escapeHtml(t("content_renderer.content-not-available"));
    const html = `<div class="include-note-unavailable"${getBlockIdAttribute(embedEl)}>`
        + `${message}</div>`;
    embedEl.replaceWith(...parse(html, PARSE_OPTIONS).childNodes);
}

/**
 * The block ID of `element` as an attribute, with a leading space, for the element that replaces
 * it, or `""`. Links to the block then find the replacement.
 */
function getBlockIdAttribute(element: HTMLElement) {
    const blockId = element.getAttribute(BLOCK_ID_ATTRIBUTE);
    return blockId ? ` ${BLOCK_ID_ATTRIBUTE}="${utils.escapeHtml(blockId)}"` : "";
}

/**
 * Writes the box size and the shape of a video, or the box size of an audio file, on its section,
 * which the share theme sizes it by, as `applyMediaEmbeds()` does for the app's read-only view. An
 * older YouTube video is Full.
 */
function setMediaBox(section: HTMLElement, player: LinkPreviewPlayer, aspectRatio: number | null) {
    const { boxSize } = readMediaEmbedBox((name) => section.getAttribute(name), player);
    section.setAttribute("data-box-size", boxSize);
    if (aspectRatio) {
        addStyle(section, `${VIDEO_ASPECT_RATIO_PROPERTY}:${aspectRatio}`);
    }
}

/** Adds `declaration`, such as `tab-size:4`, to the `style` attribute of `element`. */
function addStyle(element: HTMLElement, declaration: string) {
    const style = element.getAttribute("style")?.replace(/;\s*$/, "");
    element.setAttribute("style", style ? `${style};${declaration}` : declaration);
}

/** The `data-*` flag `name` of `element`, or `undefined` without the attribute. */
function readFlag(element: HTMLElement, name: string) {
    const value = element.getAttribute(name);
    return value === undefined ? undefined : value !== "false";
}

/** The attributes that size and place the box of an embed. */
const EMBED_BOX_ATTRIBUTES = [ "style", "data-box-size", "data-position" ];

/**
 * Moves the box of `element`, an embed saved with a caption, onto the
 * `<figure class="captioned-content-embed">` that holds both, which the share theme then places
 * and sizes as it does the embed.
 */
function moveBoxToCaptionedFigure(element: HTMLElement) {
    const figure = element.parentNode;
    if (!figure?.classList.contains(CAPTIONED_CONTENT_EMBED_CLASS)) {
        return;
    }

    for (const name of EMBED_BOX_ATTRIBUTES) {
        const value = element.getAttribute(name);
        if (value !== undefined) {
            figure.setAttribute(name, value);
            element.removeAttribute(name);
        }
    }
}

/**
 * What an embedded attachment shows: a picture as an image, a video or audio file as a player, a
 * canvas drawing as the picture that its note keeps of it, in a box that the share theme sizes as
 * the app sizes the drawing, and anything else, or a drawing without a picture, as the attachment
 * link that `handleAttachmentLink` then resolves.
 */
function renderAttachmentEmbed(
    attachmentId: string,
    attachment: BAttachment | SAttachment,
    getNote: GetNoteFunction
) {
    const player = attachment.role === "file"
        ? renderMediaPlayer(`api/attachments/${attachmentId}/download`, attachment)
        : null;
    if (player) {
        return player;
    }

    const isDrawing = attachment.mime === CANVAS_ATTACHMENT_MIME;
    const image = isDrawing
        ? getNote(attachment.ownerId)?.getAttachmentByTitle(getDrawingPictureTitle(attachmentId))
        : attachment;
    if (!image?.attachmentId || !isImageAttachmentRole(image.role)) {
        return renderAttachmentLink(attachmentId, attachment);
    }

    const src = `api/attachments/${image.attachmentId}/image/${encodeURIComponent(image.title)}`;
    const alt = utils.escapeHtml(attachment.title);
    const naturalWidth = isDrawing ? getDrawingNaturalWidth(attachment) : null;
    if (naturalWidth === null) {
        return `<img src="${src}" alt="${alt}">`;
    }
    const style = `--canvas-drawing-natural-width:${naturalWidth}px`;
    return `<div class="canvas-drawing-box" style="${style}">`
        + `<img class="canvas-drawing-picture" src="${src}" alt="${alt}"></div>`;
}

/**
 * The width on screen of the frame of the canvas drawing in `attachment`, in pixels, which its
 * picture shows. `null` for a drawing saved without a frame, whose picture shows all of it.
 */
function getDrawingNaturalWidth(attachment: BAttachment | SAttachment) {
    try {
        const content = decodeUtf8(attachment.getContent() ?? "");
        const frame = readDrawingFrame((JSON.parse(content) as { frame?: unknown }).frame);
        return frame ? Math.round(frame.width * frame.scale * 100) / 100 : null;
    } catch (e) {
        const { attachmentId } = attachment;
        getLog().error(`Cannot read the frame of the canvas drawing '${attachmentId}': ${e}`);
        return null;
    }
}

/**
 * The kind of content that decides the box of an embed of `entity`: `audio` for an audio file,
 * otherwise the type of a note or `file` for an attachment.
 */
function getEmbedContentType(entity: SNote | BNote | BAttachment | SAttachment): string {
    const isFile = "type" in entity ? entity.type === "file" : entity.role === "file";
    if (isFile && entity.mime?.startsWith("audio/")) {
        return "audio";
    }
    return ("type" in entity ? entity.type : undefined) ?? "file";
}

/**
 * The reference link to an attachment, which `handleAttachmentLink` then resolves, with the
 * attributes `extraAttributes` written after its class.
 */
function renderAttachmentLink(
    attachmentId: string, attachment: BAttachment | SAttachment, extraAttributes = ""
) {
    const href = utils.escapeHtml(getAttachmentEmbedHref(attachment.ownerId, attachmentId));
    return `<a class="reference-link"${extraAttributes} href="${href}">`
        + `${utils.escapeHtml(attachment.title)}</a>`;
}

function handleAttachmentLink(linkEl: HTMLElement, href: string, getNote: GetNoteFunction, getAttachment: (id: string) => BAttachment | SAttachment | null) {
    const linkRegExp = /attachmentId=([a-zA-Z0-9_]+)/g;
    let attachmentMatch;
    if ((attachmentMatch = linkRegExp.exec(href))) {
        const attachmentId = attachmentMatch[1];
        const attachment = getAttachment(attachmentId);

        if (attachment) {
            linkEl.setAttribute("href", `api/attachments/${attachmentId}/download`);
            linkEl.classList.add(`attachment-link`);
            linkEl.classList.add(`role-${attachment.role}`);
            linkEl.childNodes.length = 0;
            linkEl.appendChild(new TextNode(attachment.title));
        } else {
            linkEl.removeAttribute("href");
            getLog().error(`Broken attachment link detected in shared note: unable to find attachment with ID ${attachmentId}`);
        }
    } else {
        const noteId = getNoteIdFromLink(href);
        const linkedNote = getNote(noteId);
        if (linkedNote) {
            const link = getShareLink(linkedNote, sanitize.sanitizeUrl);
            linkEl.setAttribute("href", link.isExternal
                ? link.href
                : `${link.href}${getShareLinkSuffix(href)}`);
            if (link.isExternal) {
                linkEl.setAttribute("target", "_blank");
                linkEl.setAttribute("rel", "noopener noreferrer");
            }
            linkEl.classList.add(`type-${linkedNote.type}`);
        } else {
            getLog().error(`Broken link detected in shared note: unable to find note with ID ${noteId}`);
            linkEl.removeAttribute("href");
        }
    }
}

/**
 * The query and fragment of the share link for `href`, a link to a note: the blocks the link points
 * at, which the page scrolls to and flashes, and its bookmark as a fragment, which the share theme
 * reveals.
 */
function getShareLinkSuffix(href: string) {
    const params = new URLSearchParams(href.split("?")[1]);
    const block = params.get("block");
    const bookmark = params.get("bookmark");
    return (block ? `?block=${encodeBlockParameter(block)}` : "")
        + (bookmark ? `#${encodeURIComponent(bookmark)}` : "");
}

/**
 * Processes reference links to ensure that they are up to date. More specifically, reference links contain in their HTML source code the note title at the time of the linking. It can be changed in the mean-time or the note can become protected, which leaks information.
 *
 * @param linkEl the <a> element to process.
 * @param href the `href` stored in the note; `handleAttachmentLink()` rewrites the attribute.
 */
/** The note whose `content` holds a reference link. */
interface ReferenceLinkHost {
    noteId: string;
    content: HTMLElement;
    /** The content of another note, as {@link readLinkedContent} reads it. */
    readLinkedContent(note: SNote | BNote): HTMLElement | null;
}

function cleanUpReferenceLinks(
    linkEl: HTMLElement, href: string, getNote: GetNoteFunction, host: ReferenceLinkHost
) {
    // Note: this method is basically a reimplementation of getReferenceLinkTitleSync from the link service of the client.

    // Handle attachment reference links
    if (linkEl.classList.contains("attachment-link")) {
        const title = linkEl.innerText;
        linkEl.innerHTML = `<span><span class="tn-icon bx bx-download"></span>${utils.escapeHtml(title)}</span>`;
        return;
    }

    // `handleAttachmentLink()` removes the `href` of a link whose target is missing.
    const noteId = linkEl.hasAttribute("href") ? getNoteIdFromLink(href) : "";
    const note = noteId ? getNote(noteId) : undefined;
    if (!note) {
        // If a note is not found, simply replace it with a text.
        linkEl.replaceWith(new TextNode(linkEl.innerText));
    } else if (note.isProtected) {
        linkEl.innerHTML = "[protected]";
    } else if (note.noteId === host.noteId) {
        // A link to a heading of the note it is in shows the text of the heading, as in the app.
        const heading = getLinkedHeadingText(host.content, href);
        linkEl.innerHTML = heading !== null
            ? `<span>${utils.escapeHtml(heading)}</span>`
            : getNoteLinkLabel(note, null);
    } else {
        const content = getLinkedBlock(href) ? host.readLinkedContent(note) : null;
        linkEl.innerHTML = getNoteLinkLabel(note, content && getLinkedHeadingText(content, href));
    }
}

/** The label of a reference link to `note`: its icon and its title, followed by `heading`. */
function getNoteLinkLabel(note: SNote | BNote, heading: string | null) {
    const icon = `<span class="${utils.escapeHtml(note.getIcon())}"></span>`;
    const title = heading === null ? note.title : `${note.title} - ${heading}`;
    return `<span>${icon}${utils.escapeHtml(title)}</span>`;
}

/**
 * The content of `note` for the labels of the links into it: the HTML of a text note, or a
 * Markdown note rendered. `null` for a note of another type, and for a note that `canAccessEmbed`
 * refuses. `cache` keeps the notes read for the page, by note ID.
 */
function readLinkedContent(
    note: SNote | BNote,
    cache: Map<string, HTMLElement | null>,
    canAccessEmbed: CanAccessEmbed | undefined
) {
    const cached = cache.get(note.noteId);
    if (cached !== undefined) {
        return cached;
    }

    // On a shared page the links lead to shaca's notes; the export's check takes becca's notes too.
    const content = canAccessEmbed?.(note as SNote) === false ? null : readNoteContent(note);
    let document: HTMLElement | null = null;
    if (typeof content === "string" && note.type === "text") {
        document = parse(content, PARSE_OPTIONS);
    } else if (typeof content === "string" && note.type === "code" && isMarkdownMime(note.mime)) {
        document = parse(renderMarkdownHtml(content, note.title), PARSE_OPTIONS);
    }
    cache.set(note.noteId, document);
    return document;
}

/** The content of `note`, or `undefined` for a shared note whose content is missing. */
function readNoteContent(note: SNote | BNote) {
    return note instanceof BNote ? note.getContent() : note.getContent(true);
}

/**
 * The text of the heading in `content` whose block `href` links to, or `null`. The labels of the
 * block references in the heading are left out, and a heading without text reads as "Block", as
 * in the app.
 */
function getLinkedHeadingText(content: HTMLElement, href: string) {
    const block = getLinkedBlock(href);
    if (!block) {
        return null;
    }

    const { start, end } = resolveBlockReference<HTMLElement>(content, block);
    if (!start || start !== end || !/^H[1-6]$/.test(start.tagName)) {
        return null;
    }

    const heading = start.clone() as HTMLElement;
    for (const link of heading.querySelectorAll(`a.reference-link[href*="block="]`)) {
        link.remove();
    }
    return heading.textContent.replace(/\s+/g, " ").trim() || t("content_renderer.untitled-block");
}

/** The `block` parameter of `href`, a link to a note, or `null`. */
function getLinkedBlock(href: string) {
    return new URLSearchParams(href.split("?")[1]).get("block");
}

/**
 * Returns the ID of the note that a link such as `#root/abc/def?viewMode=source` or
 * `./def?block=x` points to, or `""` for a link to another site.
 */
function getNoteIdFromLink(href: string) {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) {
        return "";
    }

    // A note path has `#` only at its start; a relative link can end with a fragment.
    const [ notePath ] = href.startsWith("#") ? href.split("?") : href.split(/[?#]/);
    return notePath.slice(notePath.lastIndexOf("/") + 1);
}

/**
 * Renders a Markdown note as a text note is rendered: its HTML from the shared
 * {@link renderMarkdownToHtml} pipeline goes through {@link renderRichContent}.
 */
function renderMarkdown(result: Result, note: SNote | BNote, options: ShareRenderOptions) {
    if (typeof result.content !== "string") {
        result.isEmpty = true;
        return;
    }

    const html = result.content.trim() ? renderMarkdownHtml(result.content, note.title) : "";
    renderRichContent(result, parse(html, PARSE_OPTIONS), note, options);
}

/**
 * The HTML of the Markdown `source` of a note titled `title`. A Wikilink becomes a link to a note
 * path, which `handleAttachmentLink()` changes to the share link, as in a text note.
 */
function renderMarkdownHtml(source: string, title: string) {
    return renderMarkdownToHtml(source, title, {
        sanitize: sanitize.sanitizeHtml,
        wikiLink: { formatHref: (id) => `#root/${id}` }
    });
}

/**
 * Shows the code block of `codeEl` as the app does, with the settings saved on its `<pre>` over
 * those of the options, and in the themes of the share pages. The `<pre>` and the `<code>` keep
 * their attributes, and code that no language colors keeps the links and icons in it, without line
 * numbers. The block stays plain until `ensureShareHighlighting()` has loaded the renderer.
 *
 * @param isLanguageDetected whether a block that is saved without a language gets a detected one.
 */
function renderCodeBlock(codeEl: HTMLElement, isLanguageDetected: boolean) {
    const pre = codeEl.parentNode;
    if (!codePreviews || !pre) return;

    const { renderCodePreview, themes, mimeTypes, languages } = codePreviews;
    // Each read of `text` walks the subtree.
    const code = codeEl.text;
    const className = [ ...codeEl.classList.values() ]
        .find((name) => name.startsWith("language-"));
    const savedLanguage = getCodeBlockLanguage(className?.slice("language-".length));
    const language = savedLanguage === MIME_TYPE_AUTO && isLanguageDetected
        ? detectLanguage(code, mimeTypes)
        : savedLanguage;
    const mime = language && getMimeTypeFromCKEditorLanguage(language);
    const previewLanguage = languages.get(mime || "") ?? null;
    const keepsContent = !previewLanguage
        && codeEl.querySelectorAll("*").some(({ tagName }) => tagName !== "BR");

    const html = renderCodePreview(code, {
        themes,
        language: previewLanguage,
        isWrapped: readFlag(pre, "data-code-wrap-lines")
            ?? options.getOptionOrNull("codeBlockWordWrap") === "true",
        hasLineNumbers: !keepsContent && (readFlag(pre, "data-code-line-numbers")
            ?? options.getOptionOrNull("codeBlockLineNumbers") !== "false")
    });
    const preview = parse(html, PARSE_OPTIONS).firstChild as HTMLElement;
    const content = preview.firstChild as HTMLElement;

    const { class: classes, style, ...themeAttributes } = preview.attributes;
    for (const name of [ ...classes.split(" "), "code-block-preview" ]) {
        pre.classList.add(name);
    }
    for (const [ name, value ] of Object.entries(themeAttributes)) {
        pre.setAttribute(name, value);
    }
    addStyle(pre, style);
    codeEl.classList.add("code-preview-content");
    if (!keepsContent) {
        codeEl.set_content(content.childNodes);
    }

    const tabWidth = Number(pre.getAttribute("data-code-tab-width")
        || options.getOptionOrNull("codeBlockTabWidth"));
    if (tabWidth > 0) {
        addStyle(codeEl, `tab-size:${tabWidth}`);
    }
}

type CodePreviewModule = typeof import("@triliumnext/codemirror/src/code_preview.js");

let loadedMimeTypesOption: string | null = null;
let pendingLoad: Promise<void> | null = null;
/** What renders code, once `ensureShareHighlighting()` has loaded it. */
let codePreviews: {
    renderCodePreview: CodePreviewModule["renderCodePreview"];
    themes: CodePreviewOptions["themes"];
    /** The MIME types enabled in the options, which alone are colored or detected. */
    mimeTypes: MimeType[];
    /** The language that colors each of `mimeTypes`, or `null` for one that has none. */
    languages: Map<string, CodePreviewOptions["language"]>;
} | null = null;

/**
 * Loads what colors the code of the MIME types enabled in the `codeNotesMimeTypes` option, and
 * what detects the language of a code block among them. The renderer is synchronous, so callers
 * await this before rendering a share page or a share-theme export.
 */
export function ensureShareHighlighting(): Promise<void> {
    const optionValue = options.getOptionOrNull("codeNotesMimeTypes");
    if (pendingLoad && optionValue === loadedMimeTypesOption) {
        return pendingLoad;
    }

    loadedMimeTypesOption = optionValue;
    // One load after another, so that the last list is the one that stays.
    const load: Promise<void> = (pendingLoad ?? Promise.resolve())
        .then(async () => {
            const mimeTypes = resolveEnabledMimeTypes(optionValue ? JSON.parse(optionValue) : null)
                .filter(({ enabled }) => enabled);
            await Promise.all([ loadGrammars(mimeTypes), loadCodePreviews(mimeTypes) ]);
        })
        .catch((e: unknown) => {
            getLog().error(`Unable to load the languages for syntax highlighting: ${e}`);
            if (pendingLoad === load) {
                pendingLoad = null;
            }
        });
    pendingLoad = load;
    return load;
}

/** Loads the renderer of code, the themes of the share pages and the languages of `mimeTypes`. */
async function loadCodePreviews(mimeTypes: MimeType[]) {
    const { loadPreviewLanguage, loadPreviewTheme, renderCodePreview } =
        await import("@triliumnext/codemirror/src/code_preview.js");
    const [ themes, languages ] = await Promise.all([
        Promise.all(SHARE_CODE_PREVIEW_THEMES.map(async ({ id, key }) => ({
            theme: await loadPreviewTheme(id), key
        }))),
        Promise.all(mimeTypes.map(async ({ mime }) =>
            [ mime, await loadPreviewLanguage(mime) ] as const))
    ]);
    codePreviews = { renderCodePreview, themes, mimeTypes, languages: new Map(languages) };
}

/**
 * Renders a code note as CodeMirror shows it, once `ensureShareHighlighting()` has loaded the
 * renderer. Until then the code is escaped in a `<pre><code>`.
 *
 * @param note the note whose `#wrapLines` label sets the line wrapping, over the option.
 * @param hasLineNumbers whether the lines are numbered, over the option.
 */
export function renderCode(
    result: Result, mime?: string, note?: SNote | BNote, hasLineNumbers?: boolean
) {
    if (typeof result.content !== "string" || !result.content?.trim()) {
        result.isEmpty = true;
    } else if (codePreviews) {
        const { renderCodePreview, themes, languages } = codePreviews;
        result.content = renderCodePreview(result.content, {
            themes,
            language: languages.get(mime || "") ?? null,
            isWrapped: isLineWrapped(note),
            hasLineNumbers: hasLineNumbers
                ?? options.getOptionOrNull("codeLineNumbersEnabled") !== "false"
        });
    } else {
        // Escape the raw code so that any `<`/`>` it contains are not later re-parsed as HTML.
        // When such a code note is embedded into a shared text note, renderText re-parses the
        // resulting HTML; with unescaped angle brackets (e.g. generics, comparisons, JSX) a large
        // code note would explode into a pathological node-html-parser tree and hang the event
        // loop (#9717).
        result.content = `<pre><code>${utils.escapeHtml(result.content)}</code></pre>`;
    }
}

function isLineWrapped(note: SNote | BNote | undefined) {
    const label = note?.getLabelValue("wrapLines");
    return label == null
        ? options.getOptionOrNull("codeLineWrapEnabled") !== "false"
        : label !== "false";
}

/**
 * Renders a Mermaid note as the image the app saved, which the share theme's script replaces with
 * a diagram drawn from `.mermaid-note-source` in the page's light or dark theme.
 */
function renderMermaid(result: Result, note: SNote | BNote) {
    if (typeof result.content !== "string") {
        return;
    }

    result.content = `
<div class="mermaid-note">
<img class="mermaid-note-image" src="api/images/${note.noteId}/${note.encodedTitle}?${note.utcDateModified}">
<hr>
<details>
    <summary>Chart source</summary>
    <pre class="mermaid-note-source">${utils.escapeHtml(result.content)}</pre>
</details>
</div>`;
}

/**
 * The view type of a collection: its own `#viewType`, else the one of a built-in template such as
 * `_template_calendar`, which lives in the hidden subtree and so is never in shaca. A becca note,
 * as the static export renders, reads its templates itself.
 */
function getViewType(note: SNote | BNote) {
    if (note instanceof BNote) {
        return note.getLabelValue("viewType");
    }
    return note.getLabelValue("viewType") || note.getBuiltInTemplateLabelValue("viewType");
}

/**
 * Returns whether the note keeps its children out of the tree with `#subtreeHidden`, which a board
 * has from its built-in template. Shaca holds only shared notes, so becca answers for the template.
 */
function isSubtreeHidden(note: ShareNote) {
    const shared = note as SNote | BNote;
    if (shared instanceof BNote || shared.hasLabel("subtreeHidden")) {
        return shared.isLabelTruthy("subtreeHidden");
    }

    const value = shared.getBuiltInTemplateLabelValue("subtreeHidden");
    return value !== null && value !== "false";
}

/**
 * Renders a collection the share theme shows with the app's own view, through its note list: an
 * element to mount it into, beside the notes and the display options it starts from.
 */
function renderCollectionView(result: Result, note: SNote | BNote, options: ShareRenderOptions) {
    result.content = "";
    hostInAppView(result, note, "share-collection", options);
}

/**
 * Has the share theme show a shared note, or a note of the static export, with the app's own widget
 * for its type, keeping the content rendered here for a visitor without scripts. Binary content and
 * an empty note keep the content alone.
 */
function hostNoteView(result: Result, note: SNote | BNote, options: ShareRenderOptions) {
    if (canHostAppView(note, options) && typeof result.content === "string" && !result.isEmpty
        && SHARE_HOSTED_NOTE_TYPES.includes(note.type)) {
        hostInAppView(result, note, "share-note-view", options);
    }
}

/** Whether `note` can have an app view: a shared note, or a note of the static export. */
function canHostAppView(note: SNote | BNote, options: ShareRenderOptions) {
    return !(note instanceof BNote) || !!options.exportHosting;
}

/**
 * Wraps the content in a `container` the share theme's script mounts an app view into, beside the
 * notes and the display options the view starts from. The content stays for a visitor without
 * scripts until the view replaces it.
 */
function hostInAppView(
    result: Result,
    note: SNote | BNote,
    container: string,
    renderOptions: ShareRenderOptions
) {
    const { exportHosting } = renderOptions;
    const payload = {
        ...(note instanceof BNote
            ? buildExportRows(note, exportHosting)
            : buildFrocaPayload(note, renderOptions.canAccessEmbed)),
        options: Object.fromEntries(SHARED_OPTIONS.map((name) => [ name, options.getOptionOrNull(name) ])),
        // The app's assets, such as its translations: the export's `assets/`, else those of the
        // app from a page directly below `/share/`.
        assetPath: exportHosting
            ? `${exportHosting.basePath}assets`
            : `../${utils.isDev() ? `${assetUrlFragment}/src` : assetUrlFragment}`,
        // The note the app would show the note below, such as the root of a note map note's map.
        parentNoteId: note.getParentBranches()[0]?.parentNoteId ?? null,
        // On a page of the export, the views read their notes from the files under `data/`.
        exportBasePath: exportHosting?.basePath
    };
    const json = JSON.stringify(payload).replace(/</g, "\\u003c");
    result.isAppView = true;
    result.isFullHeight = true;
    const content = String(result.content);
    result.content = `<div class="${container}" data-note-id="${note.noteId}">${content}</div>`
        + `<script type="application/json" class="share-froca">${json}</script>`;
}

/**
 * The rows of a note of the static export, of the notes the export holds, each linked to its page
 * in the export.
 */
function buildExportRows(note: BNote, exportHosting: ExportHosting | undefined) {
    const getLink = (linked: BNote) => exportHosting?.getLink(linked.noteId) ?? null;
    // `canAccess` admits only the notes with a link, so `getLink` is never asked for another.
    return buildFrocaRows([ note ], (candidate) => getLink(candidate) !== null,
        (candidate) => String(getLink(candidate)));
}

/**
 * The options the app's views read to draw a note as the app does, which a shared page receives. Only
 * display options: the rest of the options can hold secrets, such as API keys.
 */
const SHARED_OPTIONS = [
    "locale", "formattingLocale", "firstDayOfWeek",
    "codeNoteTheme", "codeNoteThemeLight", "codeNoteThemeDark", "codeNoteThemeMatchesApp",
    "codeLineWrapEnabled", "codeLineNumbersEnabled", "codeNoteTabWidth",
    "codeNoteIndentWithTabs", "splitEditorOrientation",
    "codeBlockTheme", "codeBlockThemeLight", "codeBlockThemeDark", "codeBlockThemeMatchesApp",
    "codeBlockWordWrap", "codeBlockLineNumbers", "codeBlockTabWidth"
] as const;

function renderImage(result: Result, note: SNote | BNote) {
    result.content = `<img src="api/images/${note.noteId}/${note.encodedTitle}?${note.utcDateModified}">`;
}

function renderFile(note: SNote | BNote, result: Result) {
    const player = renderMediaPlayer(`api/notes/${note.noteId}/view`, note);
    if (note.mime === "application/pdf") {
        result.content = `<iframe class="pdf-view" src="api/notes/${note.noteId}/view"></iframe>`;
        result.isFullHeight = true;
    } else if (player) {
        result.content = player;
    } else {
        result.content = `<button type="button" onclick="location.href='api/notes/${note.noteId}/download'">Download file</button>`;
    }
}

/**
 * A native player for the video or audio file of `entity` at `src`, or `null` for a file of
 * another type. Until the visitor presses play, the player reads only the file's metadata.
 */
function renderMediaPlayer(src: string, entity: { mime: string; title: string }) {
    const tag = getMediaTag(entity.mime);
    if (!tag) {
        return null;
    }

    const label = utils.escapeHtml(entity.title);
    const playsInline = tag === "video" ? " playsinline" : "";
    return `<${tag} class="media-player" src="${src}" controls preload="metadata"${playsInline}`
        + ` aria-label="${label}"></${tag}>`;
}

function getMediaTag(mime: string) {
    if (mime.startsWith("video/")) {
        return "video";
    }
    return mime.startsWith("audio/") ? "audio" : null;
}

function renderSpreadsheet(result: Result) {
    if (typeof result.content !== "string" || !result.content?.trim()) {
        result.isEmpty = true;
    } else {
        result.content = renderSpreadsheetToHtml(result.content);
    }
}

/**
 * Renders a web view note as the frame that embeds its source.
 *
 * The frame is built as an element rather than assembled as a string: `setAttribute()` escapes the
 * value it is handed, so the source is placed as a value and can only ever be read back as one.
 */
function renderWebView(note: SNote | BNote, result: Result) {
    const url = note.getLabelValue("webViewSrc");
    if (!url) return;

    if (!isFramableSource(url)) {
        getLog().error(`Web view of shared note '${note.noteId}' not rendered: '${url}' is neither an absolute http(s) URL nor a path on this site.`);
        return;
    }

    const frame = new HTMLElement("iframe", { class: "webview" });
    frame.setAttribute("src", sanitize.sanitizeUrl(url));
    // The embedded page keeps its own origin, may run scripts and may open windows. Keeping the
    // origin is what lets the pages a web view is normally pointed at use their cookies and
    // storage, but it also means a page served from this very origin is not isolated from the page
    // embedding it; only dropping allow-same-origin would isolate it.
    frame.setAttribute("sandbox", "allow-same-origin allow-scripts allow-popups");
    result.content = frame.toString();
    result.isFullHeight = true;
}

/**
 * True when a web view's source is one the share page may frame: an absolute http(s) URL, or a path
 * rooted at the site serving the page.
 *
 * Those two are what a web view is documented to take — the setup form writes the first, and the
 * user guide's API reference pages carry the second to reach the Redoc and TypeDoc output the docs
 * build writes beside them. Any other value reaches the label by another route — a hand-edited
 * attribute, an import, ETAPI, a sync — and is either not framable at all or leaves the site while
 * looking rooted at it.
 *
 * A rooted path is resolved against a base no source can name, so anything that reaches a different
 * origin is rejected however it spelled the authority: `sanitizeUrl()` passes `//example.com` and
 * `/\example.com` through untouched, and the URL parser folds a backslash, and strips a tab, into
 * the second slash that starts one.
 */
function isFramableSource(url: string): boolean {
    if (isHttpUrl(url)) {
        return true;
    }

    if (!url.startsWith("/")) {
        return false;
    }

    try {
        return new URL(url, SAME_SITE_BASE).origin === SAME_SITE_ORIGIN;
    } catch {
        return false;
    }
}


export default {
    getContent
};
