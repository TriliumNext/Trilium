import "./content_renderer.css";

import type { BoxSize, TextRepresentationResponse } from "@triliumnext/commons";
import {
    attachmentIcon, isImageAttachmentRole
} from "@triliumnext/commons/src/lib/attachment_roles.js";
import {
    getEditableBlockRun, sliceToBlockReference
} from "@triliumnext/commons/src/lib/block_reference.js";
import { hasCompactContent } from "@triliumnext/commons/src/lib/content_embeds.js";
import { isAcceptedImageMime } from "@triliumnext/commons/src/lib/image_mimes.js";
import type { MermaidTheme } from "@triliumnext/commons/src/lib/mermaid_config.js";
import { getMimeTypeFromFileName } from "@triliumnext/commons/src/lib/mime_type.js";
import {
    getFileContentType, getNoteContentType, isMarkdownMime, NOTE_TYPE_IMAGE_ATTACHMENTS
} from "@triliumnext/commons/src/lib/notes.js";
import { h, type JSX, render } from "preact";

import type Component from "../components/component.js";
import type { SaveState } from "../components/note_context.js";
import FAttachment from "../entities/fattachment.js";
import FNote from "../entities/fnote.js";
import imageContextMenuService from "../menus/image_context_menu.js";
import { t } from "../services/i18n.js";
import { type MediaEnvironment, showsFileActions } from "../widgets/type_widgets/file/media_environment.js";
import type { ClientTocBuild } from "../widgets/sidebar/CachedToCProvider.js";
import type { PdfLinkTarget, PdfReading } from "../widgets/type_widgets/file/PdfViewer.js";
import type { DocumentTarget } from "./bookmark_jump.js";
import type { LlmChatContent, StoredMessage } from "../widgets/type_widgets/llm_chat/llm_chat_types.js";
import type {
    ContentHistory, default as EmbedHistories
} from "../widgets/type_widgets/text/embed_history.js";
import type { CodePreviewLines } from "./code_note_preview.js";
import renderText, {
    postProcessRichContent, renderChildrenList, renderTextContent
} from "./content_renderer_text.js";
import renderDoc from "./doc_renderer.js";
import { getAttachmentImageUrl, getNoteImageUrl } from "./image_urls.js";
import { getTocUrl } from "./link.js";
import type { ChangeRecordHooks } from "./note_save.js";
import {
    OfficePreviewChangedError, OfficePreviewTooLargeError, renderOfficeToHtml
} from "./office_renderer.js";
import openService from "./open.js";
import { waitForPendingRenders } from "./pending_renders.js";
import protectedSessionService from "./protected_session.js";
import protectedSessionHolder from "./protected_session_holder.js";
import { sanitizeNoteContentHtml } from "./sanitize_content.js";
import server from "./server.js";
import { getSourceEmbedTypeByContentType } from "./source_embeds.js";
import { getErrorMessage, loadOnce } from "./utils.js";

let idCounter = 1;

export interface RenderOptions {
    tooltip?: boolean;
    trim?: boolean;
    /** If enabled, it will prevent the default behavior in which an empty note would display a list of children. */
    noChildrenList?: boolean;
    /** If enabled, it will prevent rendering of embedded notes. */
    noContentEmbeds?: boolean;
    /**
     * Keep expanding embeds recursively at every depth. Used for printing/export,
     * which preserves full nesting. When false (the default for static previews), only the first
     * level of embedding is rendered and deeper embeds are replaced with a reference
     * link (see {@link embedsAsReferenceLinks}). {@link embedBoxes} replaces both.
     */
    expandNestedEmbeds?: boolean;
    /**
     * Internal: render this note's own embeds as reference links instead of expanding
     * them. Set on the content of an embed that a static preview renders, so that embedding stops
     * after the first level.
     */
    embedsAsReferenceLinks?: boolean;
    /**
     * Shows the embeds of rendered text in the read-only boxes that the editor shows them in, as
     * `ReadOnlyText` does, rather than rendering their content in place. The boxes of embeds set
     * it, so that each box shows the embeds of its content in boxes too, and an embed of a note in
     * {@link seenNoteIds} links to it.
     */
    embedBoxes?: boolean;
    /**
     * Whether the content changes as it is typed, as the preview of a Markdown embed does. Its
     * diagrams and media then show in place rather than in embed boxes, which would remount on
     * every change.
     */
    isChanging?: boolean;
    /** If enabled, it will include archived notes when rendering children list. */
    includeArchivedNotes?: boolean;
    /** Set of note IDs that have already been seen during rendering to prevent infinite recursion. */
    seenNoteIds?: Set<string>;
    /**
     * The blocks of a text note to render, a `block` link parameter. The rest of the note is left
     * out, and a missing block renders as a broken reference.
     */
    block?: string;
    /** Points the embed of `block` at the blocks that its editor holds, once they change. */
    onBlockChange?: (block: string) => void;
    /** The blocks of a text note to highlight, a `block` link parameter. Embeds are left out. */
    highlightBlock?: string;
    /**
     * The language of a code file that its embed sets, as a MIME type, which highlights the file
     * in place of the language of its name.
     */
    codeLanguage?: string;
    /** Whether the embed of a code file wraps its lines, over the option. */
    isCodeWrapped?: boolean;
    /** Whether the embed of a code note or file numbers its lines, over the option. */
    hasCodeLineNumbers?: boolean;
    /**
     * Lets content that has a source and a rendering, such as Markdown, show either or both, as
     * the box of an embed picks. Without it, the rendering shows alone.
     */
    hasDisplayModes?: boolean;
    showTextRepresentation?: boolean;
    /**
     * If enabled, note types that have a richer live representation (currently only web views) are
     * mounted as their interactive type widget instead of a static preview/placeholder. Off by
     * default and intentionally left off for lightweight previews such as tooltips and the note list.
     */
    interactive?: boolean;
    /**
     * How audio/video renders. `preview` (the default) shows a click-to-load placeholder, so that a screen
     * full of media notes doesn't have every one of them streaming from the server at once; `embedded`
     * mounts the compact player straight away. `native` emits a plain `<audio>`/`<video>` element instead of
     * the player, for the callers that serialize the rendered content into an HTML string or into a separate
     * document (presentation, printing) — a mounted player would be dead markup there.
     *
     * For images, `embedded` mounts the zoom/pan image viewer and the others a plain `<img>`.
     *
     * A full-size player has no entry here: it needs the tab it lives in (for sibling navigation and the OS
     * media session), which the renderer has no access to, so its hosts mount {@link MediaPreview} themselves.
     */
    mediaEnvironment?: "preview" | "embedded" | "native";
    /**
     * The theme that Mermaid diagrams are drawn in, here and in the embeds of the content, over the
     * `--mermaid-theme` of the page. A presentation passes the one that suits its slide theme.
     */
    mermaidTheme?: MermaidTheme;
    /**
     * If enabled, PDFs render with the pdf.js toolbar (zoom, page navigation, print, download).
     * Off by default so that lightweight previews (attachment list, tooltips, embeds) stay bare;
     * the attachment full-detail view opts in. The viewer remains read-only either way.
     */
    pdfToolbar?: boolean;
    /**
     * Lets the viewer of a PDF attachment build its ToC cache where the server cannot read PDFs,
     * as the viewer of a PDF note does.
     */
    buildsPdfToc?: boolean;
    /** Receives the ToC build of the viewer of a PDF attachment, with `buildsPdfToc`. */
    onTocBuild?(build: ClientTocBuild): void;
    /** Receives where the viewer of a PDF reads, as it changes. */
    onReadingChange?(reading: PdfReading): void;
    /**
     * Reports which blob of a PDF or an office document the content shows. With it, the content is
     * of the blob the attachment has: a fetch that meets another blob reads the current one and
     * renders it.
     */
    onDocumentState?(state: RenderedDocumentState): void;
    /**
     * Saves the changes that interactive content makes to an attachment, such as a canvas drawing.
     * Without it, that content is read-only.
     */
    attachmentEditor?: AttachmentEditor;
    /**
     * Saves the changes that interactive content makes to the note it shows, such as a code note.
     * Without it, that content is read-only.
     */
    noteEditor?: NoteEditor;
    /**
     * Shows an interactive collection read-only, whatever its note allows, and without the
     * controls that switch its view and set its options.
     */
    isCollectionReadOnly?: boolean;
    /** Keeps the undo steps of the content on the undo stack of the text note that shows it. */
    histories?: EmbedHistories;
    /** The component a JSX render note mounts under, by default the one of the closest `.component` element. */
    parentComponent?: Component;
}

/** Saves the changes that rendered content makes to attachments of the note that shows it. */
export interface AttachmentEditor {
    /** The ID of the component that sends the saves, which their entity changes include. */
    readonly componentId?: string;
    /** Whether the rendered content can change `attachment`. */
    canEdit(attachment: FAttachment): boolean;
    /** The content of the attachment that is not saved yet, or `undefined`. */
    getUnsavedContent(attachmentId: string): string | undefined;
    /**
     * Schedules a save of `attachment`. The save reads the content from `getContent`, and runs
     * `onSaved` with it once it saves, unless a newer change waits by then.
     */
    scheduleSave(
        attachment: FAttachment,
        getContent: () => string,
        onSaved?: (content: string) => void
    ): void;
    /**
     * Postpones the scheduled save by its interval. Content that changes continuously, such as a
     * canvas drawing, calls it at each change, so that it saves once the changes pause.
     */
    postponeSave(): void;
    /** Reads the unsaved content of the attachment now, before its editor unmounts. */
    release(attachmentId: string): void;
    /**
     * Calls `listener` once the unsaved changes are dropped for the version of another writer,
     * until the returned call.
     */
    subscribeVersionLoaded?(listener: () => void): () => void;
}

/** Saves the changes that rendered content makes to the notes it shows. */
export interface NoteEditor {
    /** Whether the rendered content can change `note`. */
    canEdit(note: FNote): boolean;
    /** The content of the note that is not saved yet, or `undefined`. */
    getUnsavedContent(noteId: string): string | undefined;
    /**
     * Schedules a save of `note`. The save reads the content from `getContent`, and runs `onSaved`
     * with it once it saves, unless a newer change waits by then. With `hooks`, the save brings
     * the changes onto a version that another writer saved, where they allow it.
     */
    scheduleSave(
        note: FNote,
        getContent: () => string,
        onSaved?: (content: string) => void,
        hooks?: ChangeRecordHooks
    ): void;
    /** Reads the unsaved content of the note now, before its editor unmounts. */
    release(noteId: string): void;
    /** How the saving of the note goes, or `undefined` before its first change. */
    getSaveState(noteId: string): SaveState | undefined;
    /** Calls `listener` when the save state of a note changes, until the returned call. */
    subscribeSaveState(listener: () => void): () => void;
    /**
     * Takes the blob `blobId`, which holds `content`, as the version of the note `noteId` that the
     * content shows: the next change to the note is based on it.
     */
    setLoadedVersion?(noteId: string, blobId: string, content: string): void;
    /**
     * Saves the changes to the note `noteId` now. Resolves to its content as saved, or `undefined`
     * while changes wait.
     */
    saveNow?(noteId: string): Promise<string | undefined>;
}


/** The size of an attached text or code file above which it shows as a file: highlighting is slow. */
const MAX_ATTACHED_CODE_SIZE = 256 * 1024;

/** The types of the notes that an embed can edit in place. */
const EDITABLE_NOTE_TYPES = new Set<string>([ "code", "text" ]);

/** The media types of attached files, besides `text/*` and JSON, that show as code. */
const ATTACHED_CODE_MIME_TYPES = new Set([
    "application/javascript", "application/x-javascript", "application/x-sql"
]);

/**
 * The content types that an interactive `getRenderedContent()` previews; it shows any other as an
 * icon, or as the actions of a file. Keep in step with the branches there.
 */
const PREVIEWED_TYPES = new Set([
    "book", "search", "text", "markdown", "code", "iconPack", "image", "canvas", "canvasDrawing",
    "mermaidDiagram",
    "mindMap", "spreadsheet", "office", "pdf", "audio", "video", "mermaid", "render", "doc",
    "llmChat", "handwriting"
]);

/**
 * Content types whose interactive rendering reloads itself after each save: `CanvasDrawing`, and
 * `useSavedContent()` in `CodeEmbed` and `MarkdownEmbed`.
 */
const SELF_UPDATING_TYPES = new Set([ "canvasDrawing", "code", "markdown" ]);

/** A place inside rendered content that a link names: in a PDF, or in the preview of a document. */
export interface ContentLinkTarget extends PdfLinkTarget, DocumentTarget {}

/** How a link lands in rendered content. */
export interface ContentLandingOptions {
    /** Whether a preview without the target scrolls to its top, as a followed link does. */
    isFallbackToTop?: boolean;
}

/** Which blob of a document rendered content shows, for {@link RenderOptions.onDocumentState}. */
export type RenderedDocumentState =
    | { status: "rendering" }
    | { status: "shown"; blobId: string }
    | { status: "unavailable" };

/** How many times a document reads its current blob again after a load or a fetch failed. */
const MAX_DOCUMENT_ROUNDS = 3;

/** What {@link getRenderedContent} renders. */
export interface RenderedContent {
    $renderedContent: JQuery<HTMLElement>;
    type: string;
    /**
     * Shows the rendered PDF or office preview at the place that a link names, once the content is
     * in the document. Absent for content without such places.
     */
    showTarget?: (target: ContentLinkTarget, options?: ContentLandingOptions) => void;
}

export async function getRenderedContent(
    this: {} | { ctx: string }, entity: FNote | FAttachment, options: RenderOptions = {}
): Promise<RenderedContent> {

    options = Object.assign(
        {
            tooltip: false
        },
        options
    );

    const type = getRenderingType(entity);
    // attachment supports only image and file/pdf/audio/video

    const $renderedContent = $('<div class="rendered-content">');

    if ((type === "book" || type === "search") && options.interactive && !options.tooltip
        && entity instanceof FNote && entity.getLabelValue("viewType") !== "dashboard") {
        // Render the live collection view (grid/table/board/calendar/map/presentation). The dashboard
        // view type is excluded: it's the only view that re-propagates `interactive` to its tiles, so
        // skipping it here is what keeps an embedded collection from recursing into itself.
        await renderCollection(entity, $renderedContent, !!options.isCollectionReadOnly);
    } else if (type === "text" && options.interactive && options.noteEditor
        && entity instanceof FNote) {
        await renderEditableText(entity, $renderedContent, options);
    } else if (type === "text" || type === "book") {
        await renderText(entity, $renderedContent, options);
    } else if (type === "markdown") {
        await renderMarkdown(entity, $renderedContent, options);
    } else if (type === "code") {
        await renderCode(entity, $renderedContent, options);
    } else if (type === "iconPack" && !options.tooltip && entity instanceof FNote) {
        await renderIconPack(entity, $renderedContent, options);
    } else if (type === "canvasDrawing") {
        await renderCanvasDrawing(entity, $renderedContent, options);
    } else if (getSourceEmbedTypeByContentType(type)) {
        await renderSourceEmbed(entity, type, $renderedContent, options);
    } else if (type === "image" && options.mediaEnvironment === "embedded") {
        await renderImageViewer(entity, $renderedContent);
    } else if (["image", "canvas", "mermaid", "mindMap", "spreadsheet", "handwriting"].includes(type)) {
        await renderImage(entity, $renderedContent, options);
    } else if (!options.tooltip && type === "office") {
        await renderOffice(entity, $renderedContent, options);
    } else if (!options.tooltip && ["file", "pdf", "audio", "video"].includes(type)) {
        await renderFile(entity, type, $renderedContent, options);
    } else if (type === "render" && entity instanceof FNote) {
        const $content = $("<div>");
        // A script's `Modal` portals into `document.body`, so removing `$content` alone leaves it open.
        const controller = new AbortController();
        addContentDisposer($content[0], () => {
            controller.abort();
            render(null, $content[0]);
        });

        const { default: renderService } = await CONTENT_RENDERERS.render();
        await renderService.render(entity, $content, (e, noteId) => {
            showRenderError($content, e, noteId).catch((cardError) => console.error("Failed to render the script error card:", cardError));
        }, { parentComponent: options.parentComponent, signal: controller.signal });

        $renderedContent.append($content);
    } else if (type === "doc" && "noteId" in entity) {
        const $content = await renderDoc(entity);
        $renderedContent.html($content.html());
    } else if (!options.tooltip && type === "protectedSession") {
        const $button = $(`<button class="btn btn-sm"><span class="tn-icon bx bx-log-in"></span> Enter protected session</button>`).on("click", protectedSessionService.enterProtectedSession);

        $renderedContent.append($("<div>").append("<div>This note is protected and to access it you need to enter password.</div>").append("<br/>").append($button));
    } else if (type === "webView" && options.interactive && !options.tooltip && entity instanceof FNote && entity.hasLabel("webViewSrc")) {
        await renderWebView(entity, $renderedContent);
    } else if (type === "llmChat" && entity instanceof FNote) {
        await renderLlmChat(entity, $renderedContent, options);
    } else if (type === "plugin" && entity instanceof FNote && await hasPluginPicture(entity)) {
        await renderImage(entity, $renderedContent, options);
    } else if (entity instanceof FNote || entity instanceof FAttachment) {
        const icon = entity instanceof FNote
            ? entity.getIcon()
            : attachmentIcon(entity.role, entity.mime);
        $renderedContent.addClass("no-preview");
        $renderedContent.append(
            $("<div>").append($("<span>").addClass(icon))
        );

        if (entity instanceof FNote && entity.type === "webView" && entity.hasLabel("webViewSrc")) {
            const $footer = $("<footer>")
                .addClass("webview-footer");
            const $openButton = $(`
                <button class="file-open btn btn-primary" type="button">
                    <span class="tn-icon bx bx-link-external"></span>
                    ${t("content_renderer.open_externally")}
                </button>
            `)
                .appendTo($footer)
                .on("click", () => {
                    const webViewSrc = entity.getLabelValue("webViewSrc");
                    if (webViewSrc) {
                        openService.openUrlExternally(webViewSrc);
                    }
                });
            $footer.appendTo($renderedContent);
        }
    }

    if (entity instanceof FNote) {
        $renderedContent.addClass(entity.getCssClass());
        $renderedContent.toggleClass("full-content-width", entity.isLabelTruthy("fullContentWidth"));
    }

    return {
        $renderedContent,
        type,
        showTarget: contentTargets.get($renderedContent[0])
    };
}

/**
 * The modules that render the content of a note type, which load only when a note of the type is
 * rendered. The app build reads the `import()` expressions of each entry to give the note type a
 * group of files in the share theme's manifest, `content:<key>`; the editors of an embed are kept
 * under keys of their own, which a read-only page never loads.
 */
export const CONTENT_RENDERERS = {
    markdown: () => import("@triliumnext/commons/src/lib/markdown_renderer"),
    iconPack: () => import("../widgets/type_widgets/icon_pack/IconPackPreview"),
    image: () => import("../widgets/react/ImageViewer"),
    file: {
        canvasDrawing: () => import("../widgets/type_widgets/canvas/CanvasDrawing"),
        sourceEmbed: () => import("../widgets/type_widgets/text/SourceEmbed"),
        pdf: () => import("../widgets/type_widgets/file/PdfViewer"),
        media: () => import("../widgets/type_widgets/file/MediaPreview")
    },
    render: () => import("./render.js"),
    webView: () => import("../widgets/type_widgets/WebView"),
    llmChat: () => import("../widgets/type_widgets/llm_chat/ChatPreview"),
    editableText: () => import("../widgets/type_widgets/text/TextEmbed"),
    editableCode: () => import("../widgets/type_widgets/code/CodeEmbed"),
    editableMarkdown: () => import("../widgets/type_widgets/markdown/MarkdownEmbed")
};

/**
 * Renders a text note, or the blocks of it that `options.block` points at, which `TextEmbed`
 * edits in place while the Editable toggle of its embed is on. Blocks that cannot be edited apart
 * from the rest of the note stay read-only.
 */
async function renderEditableText(
    note: FNote,
    $renderedContent: JQuery<HTMLElement>,
    options: RenderOptions
) {
    const renderPreview = async (content: string, block = options.block) => {
        const $preview = $("<div>");
        await renderTextContent(note, content, $preview, {
            ...options, block, seenNoteIds: new Set(options.seenNoteIds)
        });
        return $preview[0];
    };
    const [ blob, { default: TextEmbed } ] = await Promise.all([
        note.getBlob(),
        CONTENT_RENDERERS.editableText()
    ]);
    const content = blob?.content ?? "";
    const preview = await renderPreview(content);
    const canEditBlocks = !options.block || isEditableBlockRange(content, options.block);

    const $container = $('<div class="text-embed">');
    const container = $container[0];
    await mountInteractiveWidget(h(TextEmbed, {
        note,
        editor: canEditBlocks ? getContentEditor(note, options) : undefined,
        content,
        block: options.block,
        preview,
        renderPreview,
        onBlockChange: options.onBlockChange
    }), container);
    $renderedContent.append($container);
}

function isEditableBlockRange(content: string, block: string) {
    const root = new DOMParser().parseFromString(content, "text/html").body;
    return !!getEditableBlockRun(root, block);
}

/**
 * Renders a markdown note by converting its source to CKEditor-compatible HTML,
 * then running the same post-render pipeline as text notes (embedded notes,
 * math, reference links, Mermaid, code highlight) so the preview matches what
 * the user sees in the Markdown note type's preview pane.
 */
async function renderMarkdown(note: FNote | FAttachment, $renderedContent: JQuery<HTMLElement>, options: RenderOptions) {
    // An excerpt of Markdown is never edited in place, so it shows only its blocks.
    if (options.hasDisplayModes && options.block === undefined) {
        await renderMarkdownEmbed(note, $renderedContent, options);
        return;
    }

    const blob = await note.getBlob();
    const source = blob?.content ?? "";

    if (!source.trim() && options.block === undefined) {
        if (note instanceof FNote && !options.noChildrenList) {
            await renderChildrenList($renderedContent, note, options.includeArchivedNotes ?? false);
        }
        return;
    }

    const { renderToHtml } = await CONTENT_RENDERERS.markdown();
    const html = renderToHtml(source, note.title, {
        sanitize: sanitizeNoteContentHtml,
        wikiLink: { formatHref: (id) => `#root/${id}` }
    });
    const $content = $('<div class="ck-content">').html(html);
    // Sliced before the embeds render, which hold the blocks of other notes.
    if (options.block !== undefined && !sliceToBlockReference($content[0], options.block)) {
        $renderedContent.append($("<p>")
            .addClass("block-reference-broken")
            .text(t("block_reference.broken")));
        return;
    }
    if (options.highlightBlock) {
        const { highlightBlockReference } = await import("./block_reference.js");
        highlightBlockReference($content[0], options.highlightBlock);
    }
    $renderedContent.append($content);
    await postProcessRichContent(note, $renderedContent, options);
}

/**
 * Renders a Markdown note or file in the box of an embed, which `MarkdownEmbed` shows as the split
 * editor of a Markdown note does: the source, the rendering or both. An editor that can save the
 * changes lets the source be edited.
 */
async function renderMarkdownEmbed(
    entity: FNote | FAttachment,
    $renderedContent: JQuery<HTMLElement>,
    options: RenderOptions
) {
    const editor = getContentEditor(entity, options);
    const content = editor?.getUnsavedContent() ?? (await entity.getBlob())?.content ?? "";
    const { default: MarkdownEmbed, renderMarkdownHtml } =
        await CONTENT_RENDERERS.editableMarkdown();
    const renderPreview = (source: string) =>
        renderMarkdownPreview(entity, renderMarkdownHtml(source), {
            ...options, isChanging: true, seenNoteIds: new Set(options.seenNoteIds)
        });
    const preview = await renderPreview(content);

    const $container = $('<div class="markdown-embed">');
    const container = $container[0];
    await mountInteractiveWidget(
        h(MarkdownEmbed, { entity, editor, content, preview, renderPreview }),
        container
    );
    $renderedContent.append($container);
}

/**
 * The rendering of `html`, the Markdown of `entity` as HTML, as the preview of a Markdown note
 * shows it. Empty Markdown shows the children of a note instead.
 */
async function renderMarkdownPreview(
    entity: FNote | FAttachment,
    html: string,
    options: RenderOptions
) {
    if (!html) {
        const $children = $("<div>");
        if (entity instanceof FNote && !options.noChildrenList) {
            await renderChildrenList($children, entity, options.includeArchivedNotes ?? false);
        }
        return $children[0];
    }

    const $preview = $('<div class="ck-content markdown-preview">').html(html);
    await postProcessRichContent(entity, $preview, options);
    return $preview[0];
}

/**
 * Renders an icon pack as its glyph grid (the same isolated-frame preview used by the editor),
 * mounted like the PDF viewer. Its own module keeps the editor stack (SplitEditor/CodeMirror) out
 * of this path. Falls back to the children list for an empty manifest.
 */
async function renderIconPack(note: FNote, $renderedContent: JQuery<HTMLElement>, options: RenderOptions) {
    const blob = await note.getBlob();
    const content = blob?.content ?? "";

    if (!content.trim()) {
        if (!options.noChildrenList) {
            await renderChildrenList($renderedContent, note, options.includeArchivedNotes ?? false);
        }
        return;
    }

    const { IconPackPreview } = await CONTENT_RENDERERS.iconPack();
    const $container = $('<div class="icon-pack-rendered">');
    const container = $container[0];
    render(h(IconPackPreview, { note, content, interactive: false }), container);
    // Mark the standalone Preact root so disposeInteractiveContent() can unmount the frame/effects.
    container.setAttribute(INTERACTIVE_MOUNT_ATTR, "");
    $renderedContent.append($container);
}

/**
 * Renders a code note or file, by displaying its content and applying syntax highlighting based on
 * the selected MIME type. Interactive content mounts `CodeEmbed`, which shows the content in a
 * read-only CodeMirror, and edits it while the Editable toggle of its embed is on if an editor can
 * save it.
 */
async function renderCode(
    entity: FNote | FAttachment,
    $renderedContent: JQuery<HTMLElement>,
    options: RenderOptions
) {
    const editor = options.interactive ? getContentEditor(entity, options) : undefined;
    const content = editor?.getUnsavedContent() ?? (await entity.getBlob())?.content ?? "";
    const mime = getCodeMime(entity);
    const { codeLanguage, isCodeWrapped, hasCodeLineNumbers } = options;

    if (!options.interactive) {
        const note = entity instanceof FNote ? entity : null;
        $renderedContent.append(await renderCodePreview(content, codeLanguage ?? mime, note, {
            isWrapped: isCodeWrapped,
            hasLineNumbers: hasCodeLineNumbers
        }));
        return;
    }

    const { default: CodeEmbed } = await CONTENT_RENDERERS.editableCode();
    const $container = $('<div class="code-embed">');
    const container = $container[0];
    await mountInteractiveWidget(h(CodeEmbed, {
        entity, editor, content, mime, codeLanguage, isCodeWrapped, hasCodeLineNumbers
    }), container);
    $renderedContent.append($container);
}

/**
 * The highlighted content of a code note or file, with JSON indented.
 *
 * @param note the note whose `#wrapLines` label sets the line wrapping, unless `lines` sets it.
 */
async function renderCodePreview(
    content: string,
    mime: string,
    note?: FNote | null,
    lines?: CodePreviewLines
) {
    if (mime === "application/json") {
        try {
            content = JSON.stringify(JSON.parse(content), null, 4);
        } catch (e) {
            // Ignore JSON parsing errors.
        }
    }

    const { renderCodeNotePreview } = await import("./code_note_preview.js");
    return renderCodeNotePreview(content, mime, note, lines);
}

/**
 * The MIME type that highlights the code of `entity`. An attachment keeps the type the browser
 * uploaded it with, often a generic one such as `text/plain`, so its file name decides first.
 */
function getCodeMime(entity: FNote | FAttachment) {
    return entity instanceof FAttachment
        ? getMimeTypeFromFileName(entity.title) ?? entity.mime
        : entity.mime;
}

/** Saves the changes that rendered content makes to one note or attachment. */
export interface ContentEditor {
    /** The ID of the component that sends the saves, which their entity changes include. */
    componentId?: string;
    /** Whether the rendered content can change the note or attachment. */
    canEdit(): boolean;
    getUnsavedContent(): string | undefined;
    /** As {@link NoteEditor.scheduleSave}; the editor of an attachment ignores `hooks`. */
    scheduleSave(
        getContent: () => string,
        onSaved?: (content: string) => void,
        hooks?: ChangeRecordHooks
    ): void;
    /** Postpones the scheduled save by its interval, as `AttachmentEditor.postponeSave()` does. */
    postponeSave?(): void;
    release(): void;
    /**
     * How the saving goes, for content that saves on its own rather than with the note that shows
     * it, or `undefined`.
     */
    getSaveState?(): SaveState | undefined;
    /** Calls `listener` when `getSaveState()` changes, until the returned call. */
    subscribeSaveState?(listener: () => void): () => void;
    /** The undo history that the content shares with the text note that shows it. */
    history?: ContentHistory;
    /** As {@link NoteEditor.setLoadedVersion}, for content that shows a note. */
    setLoadedVersion?(blobId: string, content: string): void;
    /** As {@link NoteEditor.saveNow}, for content that shows a note. */
    saveNow?(): Promise<string | undefined>;
    /** As {@link AttachmentEditor.subscribeVersionLoaded}, for content that shows an attachment. */
    subscribeVersionLoaded?(listener: () => void): () => void;
}

/** `editor`, saving the changes to `attachment`. */
export function bindAttachmentEditor(
    editor: AttachmentEditor,
    attachment: FAttachment
): ContentEditor {
    return {
        componentId: editor.componentId,
        canEdit: () => editor.canEdit(attachment),
        getUnsavedContent: () => editor.getUnsavedContent(attachment.attachmentId),
        scheduleSave: (getContent, onSaved) => editor.scheduleSave(attachment, getContent, onSaved),
        postponeSave: () => editor.postponeSave(),
        release: () => editor.release(attachment.attachmentId),
        subscribeVersionLoaded: editor.subscribeVersionLoaded?.bind(editor)
    };
}

/** The editor of `options` that saves the changes to `entity`, or `undefined`. */
function getContentEditor(
    entity: FNote | FAttachment,
    options: RenderOptions
): ContentEditor | undefined {
    if (entity instanceof FAttachment) {
        const editor = options.attachmentEditor;
        return editor && {
            ...bindAttachmentEditor(editor, entity),
            history: options.histories?.get(entity.attachmentId, (text) => {
                editor.scheduleSave(entity, () => text);
            })
        };
    }

    const editor = options.noteEditor;
    return editor && EDITABLE_NOTE_TYPES.has(entity.type) ? {
        canEdit: () => editor.canEdit(entity),
        getUnsavedContent: () => editor.getUnsavedContent(entity.noteId),
        scheduleSave: (getContent, onSaved, hooks) =>
            editor.scheduleSave(entity, getContent, onSaved, hooks),
        release: () => editor.release(entity.noteId),
        getSaveState: () => editor.getSaveState(entity.noteId),
        subscribeSaveState: (listener) => editor.subscribeSaveState(listener),
        history: options.histories?.get(entity.noteId, (text) => {
            editor.scheduleSave(entity, () => text);
        }),
        setLoadedVersion: (blobId, content) =>
            editor.setLoadedVersion?.(entity.noteId, blobId, content),
        saveNow: async () => await editor.saveNow?.(entity.noteId)
    } : undefined;
}

/** Whether a plugin note has the picture that its plugin drew of it, which only some plugin note types save. */
async function hasPluginPicture(note: FNote) {
    return (await note.getAttachments()).some(isPluginPicture);
}

function isPluginPicture(attachment: FAttachment) {
    return attachment.title === NOTE_TYPE_IMAGE_ATTACHMENTS.plugin;
}

async function renderImage(entity: FNote | FAttachment, $renderedContent: JQuery<HTMLElement>, options: RenderOptions = {}) {
    $renderedContent // styles needed for the zoom to work well
        .css("display", "flex")
        .css("align-items", "center")
        .css("justify-content", "center")
        .css("flex-direction", "column");   // OCR text is displayed below the image.

    const $img = $("<img>")
        .attr("src", getImageUrl(entity))
        .attr("id", `attachment-image-${idCounter++}`)
        .css("max-width", "100%");

    $renderedContent.append($img);

    imageContextMenuService.setupContextMenu($img);

    if (entity instanceof FNote && options.showTextRepresentation) {
        await addOCRTextIfAvailable(entity, $renderedContent);
    }
}

/**
 * Mounts the zoom/pan {@link ImageViewer} for an image note or attachment. As with the media
 * player, the embedding caller must tear it down via {@link disposeInteractiveContent}.
 */
async function renderImageViewer(
    entity: FNote | FAttachment,
    $renderedContent: JQuery<HTMLElement>
) {
    const ImageViewer = (await CONTENT_RENDERERS.image()).default;
    const $container = $('<div class="rendered-image-viewer">');
    const container = $container[0];
    await mountInteractiveWidget(h(ImageViewer, {
        src: getImageUrl(entity),
        alt: entity.title,
        environment: "embedded"
    }), container);
    // The viewer's <img> takes no pointer events, so the menu goes on its container.
    imageContextMenuService.setupContextMenu($container);
    $renderedContent.append($container);
}

/**
 * Renders a canvas drawing kept in a file or an attachment. Interactive content of an attachment
 * mounts the Excalidraw editor; anything else shows a picture of the drawing.
 */
async function renderCanvasDrawing(
    entity: FNote | FAttachment,
    $renderedContent: JQuery<HTMLElement>,
    options: RenderOptions
) {
    const { default: CanvasDrawing, renderCanvasDrawingPicture } =
        await CONTENT_RENDERERS.file.canvasDrawing();

    if (options.interactive && entity instanceof FAttachment) {
        const $container = $('<div class="canvas-drawing">');
        const container = $container[0];
        await mountInteractiveWidget(h(CanvasDrawing, {
            attachment: entity,
            editor: getContentEditor(entity, options)
        }), container);
        $renderedContent.append($container);
        return;
    }

    const picture = await renderCanvasDrawingPicture(entity);
    if (picture) {
        $renderedContent.append(picture);
    } else {
        $renderedContent.addClass("no-preview");
        const $icon = $("<span>").addClass(attachmentIcon("file", entity.mime));
        $renderedContent.append($("<div>").append($icon));
    }
}

/**
 * Renders the source of a {@link SourceEmbedType} kept in a file or an attachment, such as a Mermaid
 * diagram. Interactive content of an attachment can be edited while the Editable toggle of its
 * embed is on; otherwise the content is drawn as a picture before this returns.
 */
async function renderSourceEmbed(
    entity: FNote | FAttachment,
    type: string,
    $renderedContent: JQuery<HTMLElement>,
    options: RenderOptions
) {
    const sourceType = getSourceEmbedTypeByContentType(type);
    /* v8 ignore next -- `getRenderedContent()` calls this only for a source embed type */
    if (!sourceType) return;

    // A presentation slide, for one, takes the HTML as soon as this returns.
    if (!options.interactive) {
        const container = document.createElement("div");
        container.className = "source-embed";
        await sourceType.renderPreview((await entity.getBlob())?.content ?? "", container, options);
        $renderedContent.append(container);
        return;
    }

    const [ { default: AttachmentSourceEmbed }, component ] = await Promise.all([
        CONTENT_RENDERERS.file.sourceEmbed(),
        sourceType.load()
    ]);
    const editor = getContentEditor(entity, options);
    const content = editor?.getUnsavedContent() ?? (await entity.getBlob())?.content ?? "";

    const $container = $('<div class="source-embed">');
    const container = $container[0];
    await mountInteractiveWidget(h(AttachmentSourceEmbed, {
        entity, editor, content, component, containerRef: { current: container }
    }), container);
    $renderedContent.append($container);
}

function getImageUrl(entity: FNote | FAttachment) {
    if (entity instanceof FNote) {
        return getNoteImageUrl(entity.noteId, entity.title, String(Math.random()));
    } else if (entity instanceof FAttachment) {
        const { attachmentId, title, utcDateModified } = entity;
        return getAttachmentImageUrl(attachmentId, title, utcDateModified);
    }
    return "";
}

async function addOCRTextIfAvailable(note: FNote, $content: JQuery<HTMLElement>) {
    try {
        const data = await server.get<TextRepresentationResponse>(`ocr/notes/${note.noteId}/text`);
        if (data.success && data.hasOcr && data.text) {
            const $ocrSection = $(`
                <div class="ocr-text-section">
                    <div class="ocr-header">
                        <span class="tn-icon bx bx-text"></span> ${t("ocr.extracted_text")}
                    </div>
                    <div class="ocr-content"></div>
                </div>
            `);

            $ocrSection.find('.ocr-content').text(data.text);
            $content.append($ocrSection);
        }
    } catch (error) {
        // Silently fail if OCR API is not available
        console.debug('Failed to fetch OCR text:', error);
    }
}

async function renderFile(entity: FNote | FAttachment, type: string, $renderedContent: JQuery<HTMLElement>, options: RenderOptions = {}) {
    const { entityType, entityId } = getEntityTypeAndId(entity);

    const $content = $('<div style="display: flex; flex-direction: column; height: 100%; justify-content: end;">');
    // An embedded player has no room for a footer below it, so it carries Download / Open in its own controls
    // instead (see showsFileActions) — and this footer stands down.
    let mediaOwnsFileActions = false;

    if (type === "pdf") {
        const $viewer = $(`<div style="height: 100%">`);
        const viewer = $viewer[0];
        contentTargets.set($renderedContent[0], await mountPdfViewer(entity, viewer, options));
        $content.append($viewer);


    } else if (type === "audio" || type === "video") {
        const environment = options.mediaEnvironment ?? "preview";

        if (environment === "native") {
            const $nativePreview = $(type === "audio" ? "<audio controls></audio>" : "<video controls></video>")
                .attr("src", openService.getUrlForDownload(`api/${entityType}/${entityId}/open-partial`))
                .attr("type", entity.mime)
                .css("width", "100%");

            $content.append($nativePreview);
        } else {
            mediaOwnsFileActions = showsFileActions(environment);
            await renderMedia(entity, environment, $content);
        }
    }

    if (entity instanceof FNote && options.showTextRepresentation) {
        await addOCRTextIfAvailable(entity, $content);
    }

    if (!mediaOwnsFileActions) {
        appendNoteFileActions($content, entity);
    }

    $renderedContent.append($content);
}

/**
 * Mounts the viewer of the PDF `entity` in `viewer`, and returns what shows it at a link's place.
 * With `options.onDocumentState`, each load requests the blob of the attachment, and a load that
 * fails reads the current blob and loads that, as the viewer of a PDF note does.
 */
async function mountPdfViewer(
    entity: FNote | FAttachment, viewer: HTMLElement, options: RenderOptions
) {
    const { default: PdfViewer, getPdfUrl, nextPdfLoadToken } = await CONTENT_RENDERERS.file.pdf();
    const { entityType, entityId } = getEntityTypeAndId(entity);
    const { onDocumentState } = options;
    const tocDocument = options.buildsPdfToc && entity instanceof FAttachment ? {
        tocUrl: getTocUrl("attachments", entity.attachmentId),
        isProtected: !!entity.isProtected
    } : undefined;
    /** The blobs of the loads that failed in a row. */
    const failedLoads: (string | undefined)[] = [];
    let load = { token: nextPdfLoadToken(), blobId: entity.blobId };
    let target: PdfLinkTarget | undefined;

    function draw() {
        const current = load;
        const url = getPdfUrl(`${entityType}/${entityId}/open`);
        // Rendering the same viewer again keeps its frame; a new URL navigates it.
        render(h(PdfViewer, {
            pdfUrl: onDocumentState && current.blobId ? `${url}?blobId=${current.blobId}` : url,
            editable: false, toolbar: options.pdfToolbar ?? false, tocDocument, target,
            loadToken: current.token,
            onTocBuild: options.onTocBuild,
            onReadingChange: options.onReadingChange,
            onDocumentLoaded() {
                if (current === load && current.blobId) {
                    failedLoads.length = 0;
                    onDocumentState?.({ status: "shown", blobId: current.blobId });
                }
            },
            onDocumentError() {
                void recover(current);
            }
        }), viewer);
    }

    async function recover(failedLoad: typeof load) {
        if (failedLoad !== load || !onDocumentState) {
            return;
        }
        const isRepeated = failedLoads.at(-1) === failedLoad.blobId;
        failedLoads.push(failedLoad.blobId);
        let blobId: string | null = null;
        if (!isRepeated && failedLoads.length < MAX_DOCUMENT_ROUNDS) {
            blobId = await readCurrentBlobId(entity).catch(() => null);
        }
        if (failedLoad !== load) {
            return;
        }
        if (blobId) {
            load = { token: nextPdfLoadToken(), blobId };
            onDocumentState({ status: "rendering" });
            draw();
        } else {
            onDocumentState({ status: "unavailable" });
        }
    }

    draw();
    // The viewer holds a target given before its document loads.
    return ({ page, heading, annotation }: ContentLinkTarget) => {
        target = { page, heading, annotation };
        draw();
    };
}

/** The current blob of `entity`, read from the server; `null` for a removed attachment. */
async function readCurrentBlobId(entity: FNote | FAttachment) {
    const { refreshBlobId } = await import("../widgets/type_widgets/file/toc_build.js");
    return entity instanceof FAttachment
        ? refreshBlobId({
            kind: "attachment", attachmentId: entity.attachmentId, ownerId: entity.ownerId
        })
        : refreshBlobId({ kind: "note", noteId: entity.noteId });
}

/**
 * The preview of the office document `entity`. With `options.onDocumentState`, of the blob that
 * the entity has, read again after the server refused another, and the blob it is of.
 */
async function renderOfficePreviewOf(entity: FNote | FAttachment, options: RenderOptions) {
    const { entityType, entityId } = getEntityTypeAndId(entity);
    if (!options.onDocumentState) {
        const preview = await renderOfficeToHtml(entityType, entityId, { trim: options.trim });
        return { ...preview, blobId: undefined };
    }

    let blobId = entity.blobId;
    for (let round = 1; ; round++) {
        try {
            const preview = await renderOfficeToHtml(
                entityType, entityId, { trim: options.trim, blobId });
            return { ...preview, blobId };
        } catch (e) {
            if (!(e instanceof OfficePreviewChangedError) || round >= MAX_DOCUMENT_ROUNDS) {
                throw e;
            }
            const next = await readCurrentBlobId(entity);
            if (!next) {
                throw e;
            }
            blobId = next;
        }
    }
}

/**
 * Renders an inline preview of an office document (DOCX/XLSX/PPTX, ODT/ODS/ODP, RTF and
 * EPUB) by fetching the server-rendered HTML preview and sanitizing it. On failure it
 * falls back to a notice plus the usual download/open actions, so the file is never left
 * unreachable. `options.trim` asks for the corner of a workbook rather than all of it.
 */
async function renderOffice(entity: FNote | FAttachment, $renderedContent: JQuery<HTMLElement>, options: RenderOptions) {
    // The scroll host is a separate, unpadded element (like the note view's .scrolling-container)
    // so the body's padding scrolls with the document instead of sitting on the scroller itself.
    const $content = $('<div class="office-preview">');
    const $scroll = $('<div class="office-preview-scroll">');
    const $body = $('<div class="ck-content office-preview-body">');
    $body.append($('<div class="office-preview-loading">').append($('<span class="bx bx-loader bx-spin">')).append(document.createTextNode(t("content_renderer.office_rendering"))));
    $scroll.append($body);
    $content.append($scroll);
    $renderedContent.append($content);

    try {
        // A note list asks for a trimmed render: a card shows a few rows, and a workbook that
        // fills one runs to megabytes the browser would parse and lay out to display none of.
        const { css, html, blobId } = await renderOfficePreviewOf(entity, options);
        $body.html(html);
        const body = $body[0];
        contentTargets.set($renderedContent[0], (target, landing) => void import(
            "./bookmark_jump.js"
        ).then(({ showDocumentTarget }) => showDocumentTarget(body, target, landing)));
        if (blobId) {
            options.onDocumentState?.({ status: "shown", blobId });
        }
        if (css) {
            // Built as an element with its text set, never parsed as markup, so a cell's styling
            // cannot escape the rule it belongs to. It sits inside the preview body, so the
            // browser drops it along with the rest when this note is closed.
            $body.prepend($("<style>").text(css));
        }
    } catch (e) {
        const tooLarge = e instanceof OfficePreviewTooLargeError;
        if (!tooLarge) {
            console.warn("Failed to render office document preview:", getErrorMessage(e));
        }
        const message = tooLarge ? "content_renderer.office_too_large" : "content_renderer.office_render_error";
        options.onDocumentState?.({ status: "unavailable" });
        $scroll.remove();
        $content.prepend($("<div>").addClass("admonition caution").text(t(message)));
    }

    appendNoteFileActions($content, entity);
}

/**
 * Appends the download / open-externally action buttons for a file note. These are
 * note-only for now — attachment "open externally" support isn't wired up (see the TODO
 * that used to live inline in renderFile).
 */
function appendNoteFileActions($content: JQuery<HTMLElement>, entity: FNote | FAttachment) {
    if (!(entity instanceof FNote)) {
        return;
    }

    const $downloadButton = $(`
        <button class="file-download btn btn-primary" type="button">
            <span class="tn-icon bx bx-download"></span>
            ${t("file_properties.download")}
        </button>
    `);

    const $openButton = $(`
        <button class="file-open btn btn-primary" type="button">
            <span class="tn-icon bx bx-link-external"></span>
            ${t("file_properties.open")}
        </button>
    `);

    $downloadButton.on("click", (e) => {
        e.stopPropagation();
        openService.downloadFileNote(entity, null, null);
    });
    $openButton.on("click", async (e) => {
        const iconEl = $openButton.find("> .bx");
        iconEl.removeClass("bx bx-link-external");
        iconEl.addClass("bx bx-loader spin");
        e.stopPropagation();
        await openService.openNoteExternally(entity.noteId, entity.mime);
        iconEl.removeClass("bx bx-loader spin");
        iconEl.addClass("bx bx-link-external");
    });
    // open doesn't work for protected notes since it works through a browser which isn't in protected session
    $openButton.toggle(!entity.isProtected);

    $content.append($('<footer class="file-footer">').append($downloadButton).append($openButton));
}

function getEntityTypeAndId(entity: FNote | FAttachment): { entityType: "notes" | "attachments"; entityId: string } {
    if (entity instanceof FNote) {
        return { entityType: "notes", entityId: entity.noteId };
    } else if (entity instanceof FAttachment) {
        return { entityType: "attachments", entityId: entity.attachmentId };
    } else {
        throw new Error(`Can't recognize entity type of '${entity}'`);
    }
}

/**
 * Mounts the Trilium media player for an audio/video note or attachment. In a `preview` it starts as a
 * placeholder and only loads the media once the user presses play (see {@link MediaPreview}); an `embedded`
 * one loads straight away. Like every other mounted widget here, the embedding caller must tear it down via
 * {@link disposeInteractiveContent} — otherwise the Preact root leaks and its media keeps playing.
 */
async function renderMedia(entity: FNote | FAttachment, environment: MediaEnvironment, $content: JQuery<HTMLElement>) {
    const MediaPreview = (await CONTENT_RENDERERS.file.media()).default;
    const $container = $('<div class="rendered-media">');
    const container = $container[0];
    await mountInteractiveWidget(h(MediaPreview, { entity, environment }), container);
    $content.append($container);
}

/**
 * Mounts the live {@link WebView} type widget — an Electron `<webview>` or a sandboxed `<iframe>` —
 * into the rendered content. Used by interactive contexts (e.g. the dashboard) that opt in via
 * {@link RenderOptions.interactive}; every other context keeps the static "open externally" fallback.
 * Loaded lazily so the widget (and its dependencies) are only pulled in when a web view is embedded.
 */
async function renderWebView(note: FNote, $renderedContent: JQuery<HTMLElement>) {
    const WebView = (await CONTENT_RENDERERS.webView()).default;
    const $container = $('<div class="note-detail-web-view">');
    const container = $container[0];
    await mountInteractiveWidget(h(WebView, {
        note,
        ntxId: undefined,
        viewScope: undefined,
        parentComponent: undefined,
        noteContext: undefined
    }), container);
    $renderedContent.append($container);
}

/**
 * How many messages a tooltip previews. A hover shows a ~300px-tall scroll box, so rendering the
 * whole of a long conversation would parse hundreds of markdown bodies nobody will ever scroll to.
 */
const TOOLTIP_MAX_MESSAGES = 10;

/**
 * Renders a saved AI chat conversation as a read-only preview: the stored messages painted with the
 * same {@link ChatMessage} components as the live timeline, but with no input bar, context menu, or
 * read-only notice — just the conversation. Mounted as a disposable Preact root (ChatMessage carries
 * effects), so the embedding caller must tear it down via {@link disposeInteractiveContent} — the
 * collection tiles that show these previews already do. Loaded lazily so the chat widget code is only
 * pulled in when a chat note is previewed.
 *
 * A tooltip keeps only the serialized HTML of the content and never disposes it, so it would leak a
 * root per hover. It gets the same preview, snapshotted: mount it, let its async passes settle, take
 * the markup, unmount. The tooltip has no use for the interactivity it drops.
 */
async function renderLlmChat(note: FNote, $renderedContent: JQuery<HTMLElement>, options: RenderOptions) {
    const blob = await note.getBlob();
    const source = blob?.content ?? "";

    let messages: StoredMessage[] = [];
    if (source.trim()) {
        try {
            const parsed = JSON.parse(source);
            // JSON.parse("null") (or any non-object) must not throw on `.messages`.
            if (parsed && typeof parsed === "object") {
                messages = (parsed as LlmChatContent).messages ?? [];
            }
        } catch {
            // Malformed content → empty preview rather than throwing.
        }
    }
    if (messages.length === 0) return;

    const ChatPreview = (await CONTENT_RENDERERS.llmChat()).default;
    const $container = $('<div class="note-detail-llm-chat-preview">');
    const container = $container[0];

    if (options.tooltip) {
        messages = messages.slice(0, TOOLTIP_MAX_MESSAGES);
    }

    await mountInteractiveWidget(h(ChatPreview, { messages }), container);

    if (options.tooltip) {
        // The chat's markdown renders through the read-only text pipeline, whose passes (mermaid,
        // math, syntax highlighting) land after the mount — snapshotting before they settle would
        // freeze half-rendered content into the tooltip. Scoped to this preview, so a hover never
        // waits on a note rendering in another pane.
        await waitForPendingRenders(container);

        const html = container.innerHTML;
        render(null, container);
        container.removeAttribute(INTERACTIVE_MOUNT_ATTR);
        container.innerHTML = html;
    }

    $renderedContent.append($container);
}

/** Marks a standalone Preact root mounted by {@link mountInteractiveWidget} so it can be unmounted. */
const INTERACTIVE_MOUNT_ATTR = "data-interactive-mount";

/**
 * Mounts an interactive embedded widget (web view, collection) through the Trilium event bridge.
 * Wrapping it in a {@link ParentComponent} provider connected to {@link appContext} is what lets its
 * `useTriliumEvent` subscriptions actually receive events — a bare standalone Preact root has no
 * parent component in context, so otherwise e.g. an embedded collection never reacts to new notes.
 *
 * The widget gets a component of its own under appContext rather than appContext itself: the
 * command handlers it registers (`useLegacyImperativeHandlers`, e.g. a table's "New row") are
 * written onto its parent component, and `AppContext.triggerCommand` never looks there.
 */
export async function mountInteractiveWidget(vnode: JSX.Element, container: HTMLElement) {
    const [
        { renderReactWidgetAtElement }, { default: appContext }, { default: Component }
    ] = await loadWidgetModules();
    const component = new Component();
    appContext.child(component);
    addContentDisposer(container, () => appContext.removeChild(component));
    renderReactWidgetAtElement(component, vnode, container);
    // Mark the standalone Preact root so disposeInteractiveContent() can later unmount it.
    container.setAttribute(INTERACTIVE_MOUNT_ATTR, "");

    // The global [data-trigger-command] click delegate resolves its handler via
    // closest(".component").prop("component"). A standalone mount has no legacy widget setting that
    // prop (ReactWrappedWidget does it in the note detail), so point the rendered ".component"
    // element(s) at the widget's component — a command it does not handle goes on to appContext,
    // which converts it into an event, reaching the widget's own useTriliumEvent subscription.
    // Without it an embedded command button (e.g. the geo map "Add marker") throws "component is
    // undefined".
    for (const el of container.querySelectorAll<HTMLElement>(".component")) {
        if (!$(el).prop("component")) {
            $(el).prop("component", component);
        }
    }
}

const loadWidgetModules = loadOnce(() => Promise.all([
    import("../widgets/react/react_utils"),
    import("../components/app_context"),
    import("../components/component")
]));

/**
 * Unmounts any interactive widgets (web views, collections) that {@link getRenderedContent} mounted
 * into the given content, running their cleanup — `useTriliumEvent` unsubscribe, Bootstrap dropdown
 * disposal, map teardown. A caller embedding interactive content must call this when it replaces or
 * discards that content, otherwise the standalone Preact roots leak. Safe (no-op) for content with no
 * interactive widgets. It also runs the disposers that {@link addContentDisposer} registered in the
 * content.
 */
export function disposeInteractiveContent($renderedContent: JQuery<HTMLElement>) {
    for (const el of $renderedContent.find(`[${INTERACTIVE_MOUNT_ATTR}]`).toArray()) {
        render(null, el);
    }

    const disposable = `[${DISPOSER_ATTR}]`;
    for (const el of $renderedContent.find(disposable).addBack(disposable).toArray()) {
        for (const dispose of contentDisposers.get(el) ?? []) {
            dispose();
        }
        contentDisposers.delete(el);
        el.removeAttribute(DISPOSER_ATTR);
    }
}

/**
 * Returns the HTML of the rendered content and then disposes of it, for a caller that keeps only
 * the markup. The HTML leaves out the markers that {@link disposeInteractiveContent} reads.
 */
export function snapshotAndDispose($renderedContent: JQuery<HTMLElement>) {
    const $snapshot = $renderedContent.clone();
    disposeInteractiveContent($renderedContent);

    const markers = [ INTERACTIVE_MOUNT_ATTR, DISPOSER_ATTR ];
    const selector = markers.map((marker) => `[${marker}]`).join(", ");
    $snapshot.find(selector).addBack(selector).removeAttr(markers.join(" "));
    return $snapshot.html();
}

/**
 * Registers `dispose` to run when {@link disposeInteractiveContent} discards the rendered content
 * that holds `element`, such as a pass that keeps observing the content.
 */
export function addContentDisposer(element: HTMLElement, dispose: () => void) {
    element.setAttribute(DISPOSER_ATTR, "");
    contentDisposers.set(element, [ ...(contentDisposers.get(element) ?? []), dispose ]);
}

/** Marks an element that holds disposers from {@link addContentDisposer}. */
const DISPOSER_ATTR = "data-content-disposer";

const contentDisposers = new WeakMap<Element, (() => void)[]>();
/** Shows rendered content at the place that a link names, by the rendered content. */
const contentTargets = new WeakMap<
    Element, (target: ContentLinkTarget, options?: ContentLandingOptions) => void
>();

/**
 * Mounts a collection — a book or a saved search — as the live {@link EmbeddedNoteList}, the same
 * results widget used in the note detail (grid/list/table/board/calendar/map/presentation). Used by
 * interactive contexts (e.g. the dashboard and embedded notes) that opt in via
 * {@link RenderOptions.interactive}; every other context keeps the static fallback. Loaded lazily so
 * the collection views (and their dependencies) are only pulled in when a collection is embedded.
 */
async function renderCollection(note: FNote, $renderedContent: JQuery<HTMLElement>, isReadOnly: boolean) {
    const [ { EmbeddedNoteList }, { default: froca } ] = await Promise.all([
        import("../widgets/collections/NoteList"),
        import("./froca.js")
    ]);

    // A saved search must run server-side before its (virtual) result children exist; a book already
    // has real children, so it skips execution.
    if (note.type === "search") {
        await froca.loadSearchNote(note.noteId);
    }

    const $container = $('<div class="rendered-collection">');
    const container = $container[0];
    const list = h(EmbeddedNoteList, {
        note,
        notePath: note.getBestNotePathString(),
        ntxId: undefined,
        media: "screen",
        highlightedTokens: note.highlightedTokenInfos ?? note.highlightedTokens,
        // Search results get text-representation (highlighted snippets); books don't.
        showTextRepresentation: note.type === "search",
        isReadOnly
    });
    await mountInteractiveWidget(isReadOnly ? await withoutCollectionControls(list) : list, container);
    $renderedContent.append($container);
}

/** Wraps `list` so that its bar has neither the view type switcher nor the settings. */
async function withoutCollectionControls(list: JSX.Element) {
    const { CollectionControls } = await import("../widgets/note_bars/CollectionProperties.js");
    return h(CollectionControls.Provider, { value: { viewTypeSwitcher: false, viewOptions: false } }, list);
}

/**
 * Replaces the failed render note's content with the shared error card. The card is imported
 * lazily: this module is loaded early (via the app-context graph), and an eager import of
 * `RenderErrorCard` drags in the react widget tree (`Admonition` → `Collapsible` → `hooks`),
 * which circles back into `basic_widget` before it finishes initializing.
 */
async function showRenderError($content: JQuery<HTMLElement>, error: unknown, noteId?: string) {
    const { default: RenderErrorCard } = await import("../widgets/react/RenderErrorCard.js");
    const container = $content.empty()[0];
    render(h(RenderErrorCard, { error, noteId }), container);
}

/**
 * The box size a new embed of `entity` starts with: Compact when the embed shows no preview of
 * it and for audio, Full for code and the picture of a plugin note, and Resizable for the rest.
 */
export function getEmbedBoxSize(entity: FNote | FAttachment): BoxSize {
    return getBoxSize(getContentType(entity), hasRenderedPreview(entity));
}

/** How a new embed starts: its box size, and whether its title row is hidden. */
export interface EmbedBoxDefaults {
    boxSize: BoxSize;
    isTitleHidden: boolean;
}

/**
 * How a new embed of `entity` starts. A Compact audio embed is a row of controls, which starts
 * without its title row.
 */
export function getEmbedBoxDefaults(entity: FNote | FAttachment): EmbedBoxDefaults {
    return getBoxDefaults(getContentType(entity), hasRenderedPreview(entity));
}

/** What the content type of `entity` decides about the box of its embed, for the text editor. */
export function getEmbedContentInfo(entity: FNote | FAttachment) {
    const type = getContentType(entity);
    return {
        defaultBoxSize: getBoxSize(type, hasRenderedPreview(entity)),
        hasCompactContent: hasCompactContent(type)
    };
}

/**
 * Whether an interactive `getRenderedContent()` shows a preview of `entity`, rather than an icon
 * or the actions of a file.
 */
export function hasRenderedPreview(entity: FNote | FAttachment) {
    const type = getContentType(entity);
    if (type === "webView") return entity instanceof FNote && entity.hasLabel("webViewSrc");
    if (type === "plugin") {
        return entity instanceof FNote && !!entity.attachments?.some(isPluginPicture);
    }
    return PREVIEWED_TYPES.has(type);
}

/**
 * Loads what the box defaults of `entity` read besides the note itself: the attachments of a
 * plugin note, which hold the picture its plugin saved. Call it before `getEmbedBoxDefaults()`
 * and the other box helpers, which only read the cache.
 */
export async function loadEmbedBoxInputs(entity: FNote | FAttachment) {
    if (entity instanceof FNote && entity.type === "plugin") await entity.getAttachments();
}

/** How a new embed of a file being uploaded starts, from the attachment it becomes. */
export function getUploadBoxDefaults(mime: string, size?: number): EmbedBoxDefaults {
    const type = isAcceptedImageMime(mime) ? "image" : getAttachedFileContentType(mime, size);
    return getBoxDefaults(type, PREVIEWED_TYPES.has(type));
}

function getBoxDefaults(type: string, hasPreview: boolean): EmbedBoxDefaults {
    const boxSize = getBoxSize(type, hasPreview);
    return { boxSize, isTitleHidden: boxSize === "compact" && hasCompactContent(type) };
}

function getBoxSize(type: string, hasPreview: boolean): BoxSize {
    if (!hasPreview || hasCompactContent(type)) return "compact";
    if (type === "code" || type === "plugin") return "full";
    return "resizable";
}

/**
 * Whether the interactive rendering of `type`, as `getRenderedContent()` returns it, reloads itself
 * after each save of the note or attachment. Source embeds use `useSavedContent()` too.
 */
function isSelfUpdatingType(type: string) {
    return SELF_UPDATING_TYPES.has(type) || !!getSourceEmbedTypeByContentType(type);
}

/** The type of content that `getRenderedContent()` renders `entity` as. */
function getRenderingType(entity: FNote | FAttachment) {
    const type = getContentType(entity);
    if (!entity.isProtected) {
        return type;
    }

    if (protectedSessionHolder.isProtectedSessionAvailable()) {
        protectedSessionHolder.touchProtectedSession();
        return type;
    }
    return "protectedSession";
}

/** The kind of content `entity` holds, from its note type or attachment role and its media type. */
export function getContentType(entity: FNote | FAttachment) {
    if (entity instanceof FNote) {
        // Disabled icon packs (#disabled:iconPack, e.g. from a safe import) still preview.
        return getNoteContentType(entity.type, entity.mime, entity.hasLabelOrDisabled("iconPack"));
    }
    if (!("role" in entity)) {
        return "";
    }

    // "importSource" attachments (e.g. the OneNote debug source HTML/InkML) are plain files kept
    // for reference; render them exactly like a "file" role.
    if (entity.role === "importSource") {
        return getAttachedFileContentType(entity.mime, entity.contentLength);
    }
    // A link preview's "favicon" is a picture like any other as far as showing it goes; the
    // role only says where it came from. Without this it would fall through to the unknown
    // type and list as a file with no preview.
    if (isImageAttachmentRole(entity.role)) {
        return "image";
    }
    return entity.role === "file"
        ? getAttachedFileContentType(entity.mime, entity.contentLength, entity.title)
        : getFileContentType(entity.role, entity.mime);
}

/**
 * The kind of file an attachment holds, which is code for text and the code media types up to
 * `MAX_ATTACHED_CODE_SIZE`, and Markdown for code that its name, or else its media type, marks
 * as Markdown.
 */
function getAttachedFileContentType(mime: string, size = 0, fileName?: string) {
    const type = getFileContentType("file", mime);
    const isCode = type === "code"
        || (type === "file" && (mime.startsWith("text/") || ATTACHED_CODE_MIME_TYPES.has(mime)));
    if (!isCode) return type;
    if (size > MAX_ATTACHED_CODE_SIZE) return "file";

    const codeMime = (fileName && getMimeTypeFromFileName(fileName)) || mime;
    return isMarkdownMime(codeMime) ? "markdown" : "code";
}

export default {
    getRenderedContent,
    getRenderingType,
    isSelfUpdatingType,
    disposeInteractiveContent,
    mountInteractiveWidget
};
