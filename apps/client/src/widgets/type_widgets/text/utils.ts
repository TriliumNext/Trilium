import type { CKTextEditor, EmbedEdge, InlineEmbedSource } from "@triliumnext/ckeditor5";
import type { LinkPreviewData, LinkPreviewPlayer } from "@triliumnext/commons";
import { attachmentIcon } from "@triliumnext/commons/src/lib/attachment_roles.js";
import { getEmbedKey, MEDIA_EMBED_CLASS } from "@triliumnext/commons/src/lib/content_embeds.js";
import {
    getMediaFileTitle, safeHostname, safeLinkPreviewHref
} from "@triliumnext/commons/src/lib/link_embed.js";
import { getLinkPreviewPlayer } from "@triliumnext/commons/src/lib/link_embed_markup.js";
import { h, type JSX } from "preact";

import appContext from "../../../components/app_context";
import type FAttachment from "../../../entities/fattachment";
import linkContextMenu from "../../../menus/link_context_menu";
import content_renderer, {
    type AttachmentEditor, CONTENT_RENDERERS, getEmbedContentInfo, type NoteEditor
} from "../../../services/content_renderer";
import { getEmbedCaption, getEmbedCodeView } from "../../../services/content_renderer_text";
import froca from "../../../services/froca";
import { t } from "../../../services/i18n";
import link, { ViewScope } from "../../../services/link";
import { renderEmbedPreview } from "../../../services/link_embed";
import { openUrlExternally } from "../../../services/open";
import { getInlineEmbedType } from "../../../services/source_embeds";
import utils, { loadOnce } from "../../../services/utils";
import { getExternalMediaSource } from "../file/media_source";
import type { InlineSourceSaves } from "./attachment_saves";
import { setupCodeBlockSelection } from "./code_block_selection";
import {
    enterContentEmbed, MountedEmbedContext, watchContentEmbedTools
} from "./content_embed_tools";
import ContentEmbed, {
    CompactContentEmbed, ContentEmbedError, getNoteActions
} from "./ContentEmbed";
import type EmbedHistories from "./embed_history";
import { mountInTurn, mountWaitingEmbeds } from "./mount_turns";

interface EmbeddedNoteOptions {
    /** Saves the changes that the content makes to the note, such as a code note. */
    noteEditor?: NoteEditor;
    /** Keeps the undo steps of the content on the undo stack of the text note. */
    histories?: EmbedHistories;
    /** The blocks of the note to show, a `block` link parameter. The whole note when left out. */
    block?: string;
    /** Points the embed at the blocks that its editor holds, once they change. */
    onBlockChange?: (block: string) => void;
    /**
     * The notes and blocks shown around the embed, by `getEmbedKey()`. An embed in the content
     * that shows one of them, or the note itself, becomes a reference link to it.
     */
    seenNoteIds?: ReadonlySet<string>;
    /**
     * Whether the embed sits in the content of another embed, which renders before it joins the
     * page. The box then mounts out of the page, and that content disposes of it.
     */
    isNested?: boolean;
}

/**
 * The title and content type that an attachment box was rendered with, by its wrapper. Only boxes
 * whose content reloads itself after each save are kept.
 */
const selfUpdatingBoxes = new WeakMap<HTMLElement, { title: string; type: string }>();

/**
 * Fills an embed box with a note, or with a placeholder once the note no longer exists. Without a
 * box size of its own, the box takes the one of its embed.
 */
export async function loadEmbeddedNote(
    noteId: string,
    $el: JQuery<HTMLElement>,
    boxSize?: string,
    {
        noteEditor, histories, block, onBlockChange, seenNoteIds, isNested
    }: EmbeddedNoteOptions = {}
) {
    const note = await froca.getNote(noteId, true);
    const el = $el[0];
    const size = boxSize ?? getEmbedBoxSize(el);
    if (!note) {
        const text = t("include_note.missing_note", { noteId });
        await mountEmbedBox(el, h(ContentEmbedError, {
            boxSize: size, icon: "bx bx-error-alt", text
        }), { isNested });
        return;
    }

    const viewScope: ViewScope | undefined = block ? { block } : undefined;
    const isExcerpt = !!block;
    if (size === "compact" && !getEmbedContentInfo(note).hasCompactContent) {
        const $link = await link.createLink(note.noteId, {
            showTooltip: false,
            showNotePath: true,
            viewScope
        });
        const box = h(CompactContentEmbed, {
            icon: note.getIcon(),
            title: $link[0],
            notePath: note.noteId,
            viewScope,
            actions: getNoteActions(note.noteId)
        });
        await mountEmbedBox(el, box, { isExcerpt, hasCaption: false, isNested });
        return;
    }

    const $link = await link.createLink(note.noteId, {
        showTooltip: false,
        showNoteIcon: true,
        viewScope
    });

    const { $renderedContent, type } = await content_renderer.getRenderedContent(note, {
        interactive: true,
        embedBoxes: true,
        seenNoteIds: new Set(seenNoteIds),
        mediaEnvironment: "embedded",
        hasDisplayModes: true,
        noteEditor,
        histories,
        block,
        onBlockChange,
        hasCodeLineNumbers: getEmbedCodeView(el.closest(".include-note")).hasCodeLineNumbers
    });

    const box = h(ContentEmbed, {
        boxSize: size,
        title: $link[0],
        content: $renderedContent[0],
        contentType: type,
        notePath: note.noteId,
        viewScope,
        isExcerpt
    });
    await mountEmbedBox(el, box, { content: $renderedContent, isExcerpt, isNested });
}

interface EmbeddedAttachmentOptions extends Pick<EmbeddedNoteOptions, "seenNoteIds" | "isNested"> {
    /** Saves the changes that the content makes to the attachment, such as a canvas drawing. */
    attachmentEditor?: AttachmentEditor;
    /** Keeps the undo steps of the content on the undo stack of the text note. */
    histories?: EmbedHistories;
    /** Whether the content takes the focus once the box is mounted. */
    isFocused?: boolean;
}

/**
 * Fills an embed box with an embedded attachment, under a title linking to it, or with a
 * placeholder once the attachment no longer exists. Without a box size of its own, the box takes
 * the one of its embed.
 */
export async function loadEmbeddedAttachment(
    attachmentId: string,
    $el: JQuery<HTMLElement>,
    boxSize?: string,
    {
        attachmentEditor, histories, isFocused, seenNoteIds, isNested
    }: EmbeddedAttachmentOptions = {}
) {
    const attachment = await froca.getAttachment(attachmentId, true);
    const el = $el[0];
    selfUpdatingBoxes.delete(el);
    const size = boxSize ?? getEmbedBoxSize(el);
    if (!attachment) {
        const text = t("include_note.missing_attachment", { attachmentId });
        await mountEmbedBox(el, h(ContentEmbedError, {
            boxSize: size, icon: "bx bx-error-alt", text
        }), { isNested });
        return;
    }

    const viewScope: ViewScope = { viewMode: "attachments", attachmentId };
    if (size === "compact" && !getEmbedContentInfo(attachment).hasCompactContent) {
        // `attachment_actions` is imported on demand: it imports the image compression dialog.
        const [ $link, { getDownloadAction, getOpenExternallyAction } ] = await Promise.all([
            link.createLink(attachment.ownerId, { showTooltip: false, viewScope }),
            import("../../../services/attachment_actions")
        ]);
        const box = h(CompactContentEmbed, {
            icon: attachmentIcon(attachment.role, attachment.mime),
            title: $link[0],
            description: utils.formatSize(attachment.contentLength),
            notePath: attachment.ownerId,
            viewScope,
            actions: [ getOpenExternallyAction(attachment), getDownloadAction(attachment) ]
        });
        await mountEmbedBox(el, box, { hasCaption: false, isNested });
        return;
    }

    const $link = await link.createLink(attachment.ownerId, {
        showTooltip: false,
        showNoteIcon: true,
        viewScope
    });
    const { $renderedContent, type } = await content_renderer.getRenderedContent(attachment, {
        interactive: true,
        embedBoxes: true,
        seenNoteIds: new Set(seenNoteIds),
        mediaEnvironment: "embedded",
        hasDisplayModes: true,
        attachmentEditor,
        histories,
        ...getEmbedCodeView(el.closest(".include-note"))
    });
    if (content_renderer.isSelfUpdatingType(type)) {
        selfUpdatingBoxes.set(el, { title: attachment.title, type });
    }

    const box = h(ContentEmbed, {
        boxSize: size,
        title: $link[0],
        content: $renderedContent[0],
        contentType: type,
        notePath: attachment.ownerId,
        viewScope,
        ...(isFocused ? { isFocusedOnMount: true } : {})
    });
    await mountEmbedBox(el, box, { content: $renderedContent, isNested });
}

/**
 * Whether every box of `attachment` in `container` shows its latest save without a redraw: the
 * content reloads itself, and the title and content type are unchanged. `false` when `container`
 * has no box of the attachment.
 */
export function showsAttachmentSave(container: HTMLElement, attachment: FAttachment) {
    const boxes = container.querySelectorAll<HTMLElement>(
        `.include-note[data-attachment-id="${attachment.attachmentId}"] > .include-note-wrapper`);
    const type = content_renderer.getRenderingType(attachment);
    return boxes.length > 0 && [ ...boxes ].every((box) => {
        const shown = selfUpdatingBoxes.get(box);
        return shown?.title === attachment.title && shown.type === type;
    });
}

interface InlineEmbedOptions extends Pick<EmbeddedNoteOptions, "isNested"> {
    /** Whether the content takes the focus once the box is mounted. */
    isFocused: boolean;
    /** The writes that the text note saves first. */
    saves?: InlineSourceSaves;
    /** Keeps the undo steps of the source on the undo stack of the text note. */
    histories?: EmbedHistories;
}

/**
 * Fills an embed box with what an embed that keeps its source in the note shows, through the
 * component of the `InlineEmbedType` of its language. The box has no title row. A type with a
 * placeholder shows that first, and its component mounts in its turn, unless the box shows
 * content already or takes the focus.
 */
export async function loadInlineEmbed(
    source: InlineEmbedSource,
    $el: JQuery<HTMLElement>,
    boxSize: string | undefined,
    { isFocused, saves, histories, isNested }: InlineEmbedOptions
) {
    const type = getInlineEmbedType(source.language);
    const el = $el[0];
    const [ component, { InlineSourceEmbed } ] = await Promise.all([
        type.load(),
        loadSourceEmbed()
    ]);
    const $renderedContent = $('<div class="rendered-content">');
    const container = $('<div class="source-embed">').appendTo($renderedContent)[0];
    const content = h(InlineSourceEmbed, { source, component, saves, histories });
    const box = h(ContentEmbed, {
        boxSize: boxSize ?? getEmbedBoxSize(el),
        content: $renderedContent[0],
        contentType: type.contentType,
        ...(isFocused ? { isFocusedOnMount: true } : {})
    });

    const getEmbed = () => el.closest<HTMLElement>(".include-note");
    const embed = getEmbed();
    const canWait = !!embed && !isFocused && !isNested && !el.hasChildNodes();
    const placeholder = canWait ? await type.renderPlaceholder?.(source, embed) : undefined;
    if (!placeholder) {
        await content_renderer.mountInteractiveWidget(content, container);
        await mountEmbedBox(el, box, { content: $renderedContent, isNested });
        return;
    }

    const $placeholder = $('<div class="source-embed">').append(placeholder);
    $(container).replaceWith($placeholder);
    await mountEmbedBox(el, box, { content: $renderedContent });
    // The embed can have moved into another element by its turn.
    await mountInTurn($placeholder[0], container, () => content_renderer.mountInteractiveWidget(
        h(MountedEmbedContext.Provider, { value: getEmbed() }, content), container));
}

const loadSourceEmbed = loadOnce(() => CONTENT_RENDERERS.file.sourceEmbed());

/**
 * Puts the caret at `edge` of the content of `embed`, as `enterContentEmbed()` does. Content that
 * still waits for its turn mounts first, and takes the caret after the next frame.
 */
export function enterEmbed(embed: HTMLElement, edge: EmbedEdge) {
    if (enterContentEmbed(embed, edge)) return true;

    const mounting = mountWaitingEmbeds([ embed ]);
    void mounting?.then(() => enterContentEmbed(embed, edge));
    return mounting !== null;
}

/** Fills an embed box with the error of an embed of an unknown kind. */
export async function loadUnknownEmbed(el: HTMLElement, boxSize: string | undefined) {
    const text = t("include_note.unknown_kind");
    // The editor calls this before the box is in the page, which `mountEmbedBox()` skips.
    await content_renderer.mountInteractiveWidget(
        h(ContentEmbedError, { boxSize, icon: "bx bx-error", text }), getWrapper(el));
}

/** The latest load of a media embed into each wrapper, which an earlier one that ends later yields to. */
const mediaEmbedLoads = new WeakMap<HTMLElement, object>();

interface MediaEmbedOptions {
    /** The box size of the embed. The editor passes it before `data-box-size` is in the DOM. */
    boxSize?: string;
    hasMenu?: boolean;
}

/**
 * Fills an embed box with the player of the media of a link preview, which loads on a click, under
 * a title that links to the media: the YouTube player, or the media player of Trilium for a video
 * or an audio file. The title row opens the menu of the embed while `hasMenu`, as in the editor.
 */
export async function loadMediaEmbed(
    preview: LinkPreviewData,
    el: HTMLElement,
    { boxSize: givenBoxSize, hasMenu = false }: MediaEmbedOptions = {}
) {
    const player = getLinkPreviewPlayer(preview);
    const boxSize = givenBoxSize ?? getEmbedBoxSize(el);
    const isAudio = player?.type === "audio";
    const isTitleRow = boxSize === "compact" && !isAudio;
    const wrapper = getWrapper(el, !isTitleRow);
    const load = {};
    mediaEmbedLoads.set(wrapper, load);

    const content = document.createElement("div");
    content.className = "rendered-content";
    if (isTitleRow) {
        // A Compact video shows its title row alone.
    } else if (player && player.type !== "youtube") {
        const MediaPreview = (await CONTENT_RENDERERS.file.media()).default;
        const media = document.createElement("div");
        media.className = "rendered-media";
        content.append(media);
        await content_renderer.mountInteractiveWidget(h(MediaPreview, {
            source: getExternalMediaSource(preview, player.type),
            environment: "embedded"
        }), media);
    } else {
        renderEmbedPreview(content, preview, true);
    }

    if (mediaEmbedLoads.get(wrapper) !== load) {
        content_renderer.disposeInteractiveContent($(content));
        return;
    }
    const box = h(ContentEmbed, {
        // Only Compact audio renders content in a Compact box.
        ...(boxSize === "compact" && isAudio ? { boxSize } : {}),
        title: createMediaTitle(preview, player),
        content,
        contentType: "mediaEmbed",
        ...(hasMenu ? { openMenu: linkContextMenu.openEmbedContextMenu } : {})
    });
    // The editor calls this before the box is in the page, which `mountEmbedBox()` skips.
    await content_renderer.mountInteractiveWidget(box, wrapper);
}

interface MountEmbedBoxOptions extends Pick<EmbeddedNoteOptions, "isNested"> {
    /** The content rendered for the box, which is disposed when the box cannot be mounted. */
    content?: JQuery<HTMLElement>;
    isExcerpt?: boolean;
    /** Whether the box keeps the caption of its embed; a box of a title row alone does not. */
    hasCaption?: boolean;
}

/**
 * Mounts `box` in the wrapper of the embed `el`, which carries the `excerpt` class while
 * `isExcerpt`. The class is not saved with the note. An embed that left the page while it loaded
 * gets no box, and `content` rendered for it is disposed: `watchContentEmbeds()` has already
 * passed it. A nested embed is out of the page until its content is, and mounts anyway.
 */
async function mountEmbedBox(
    el: HTMLElement,
    box: JSX.Element,
    { content, isExcerpt = false, hasCaption = true, isNested = false }: MountEmbedBoxOptions = {}
) {
    if (!el.isConnected && !isNested) {
        if (content) {
            content_renderer.disposeInteractiveContent(content);
        }
        return;
    }

    const wrapper = getWrapper(el, hasCaption);
    wrapper.classList.toggle("excerpt", isExcerpt);
    await content_renderer.mountInteractiveWidget(box, wrapper);
}

/**
 * The title of media: its icon and a link to it, named by its title, or by the file name of a
 * media file or the host of a YouTube video.
 */
function createMediaTitle({ url, title }: LinkPreviewData, player: LinkPreviewPlayer | null) {
    const icon = document.createElement("span");
    icon.className = MEDIA_TITLE_ICONS[player?.type ?? "youtube"];
    const link = document.createElement("a");
    link.href = safeLinkPreviewHref(url);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = title
        || (player && player.type !== "youtube" ? getMediaFileTitle(url) : safeHostname(url));
    const heading = document.createElement("span");
    heading.append(icon, link);
    return heading;
}

const MEDIA_TITLE_ICONS: Record<LinkPreviewPlayer["type"], string> = {
    youtube: "bx bxl-youtube",
    video: "bx bx-movie",
    audio: "bx bx-music"
};

function getEmbedBoxSize(el: HTMLElement) {
    return el.closest<HTMLElement>(".include-note")?.dataset.boxSize;
}

/**
 * The element an embed box is mounted in: `el` when it is the `.include-note-wrapper` the
 * editor renders, otherwise the wrapper of the `.include-note`, reused or created ahead of the
 * caption, which is kept while `hasCaption`.
 */
function getWrapper(el: HTMLElement, hasCaption = true) {
    if (el.classList.contains("include-note-wrapper")) {
        return el;
    }

    const existing = el.querySelector<HTMLElement>(":scope > .include-note-wrapper");
    if (existing) {
        return existing;
    }

    const wrapper = document.createElement("div");
    wrapper.className = "include-note-wrapper";
    const caption = hasCaption ? getEmbedCaption(el) : null;
    el.replaceChildren(wrapper, ...(caption ? [ caption ] : []));
    return wrapper;
}

/**
 * Opens the context menu of the note or attachment that `embed` shows, or the commands of an embed
 * of a source or media, below `anchor`. The menu opens from the embed, so that the text editor
 * that contains it stays focused.
 */
export async function openContentEmbedMenu(embed: HTMLElement, anchor: HTMLElement) {
    const { noteId, attachmentId, block, language } = embed.dataset;
    const origin = linkContextMenu.getOriginBelow(anchor, embed);

    if (language || embed.classList.contains(MEDIA_EMBED_CLASS)) {
        await linkContextMenu.openEmbedContextMenu(origin);
        return;
    }

    if (attachmentId) {
        const attachment = await froca.getAttachment(attachmentId, true);
        if (attachment) {
            await linkContextMenu.openContextMenu(attachment.ownerId, origin, {
                viewMode: "attachments",
                attachmentId
            });
        }
    } else if (noteId) {
        await linkContextMenu.openContextMenu(noteId, origin, block ? { block } : {});
    }
}

/** The href of a reference link to the attachment, or `null` once it is deleted. */
export async function getAttachmentHref(attachmentId: string) {
    const attachment = await froca.getAttachment(attachmentId, true);
    if (!attachment) return null;

    return `#root/${attachment.ownerId}?viewMode=attachments&attachmentId=${attachmentId}`;
}

/**
 * Unmounts the embed boxes, and what they show, once they leave `container`, and updates `editor`,
 * if any, when their content adds buttons to the toolbar of its embed. Also lets the selection
 * extend into the code blocks and out of them. The returned function stops watching and unmounts
 * the boxes still in it.
 */
export function watchContentEmbeds(container: HTMLElement, editor?: CKTextEditor) {
    const observer = new MutationObserver(disposeRemoved);
    observer.observe(container, { childList: true, subtree: true });
    // The toolbar of an embed reads the buttons of its content when the editor updates, so
    // content that adds them after its embed was selected has the editor update again. Each
    // update lays out the page, so the embeds that load in one frame share one.
    let frame: number | null = null;
    const stopWatchingTools = watchContentEmbedTools(container, () => {
        frame ??= requestAnimationFrame(() => {
            frame = null;
            editor?.ui.update();
        });
    });

    const stopCodeBlockSelection = setupCodeBlockSelection(container, editor);

    return () => {
        stopCodeBlockSelection();
        stopWatchingTools();
        if (frame !== null) cancelAnimationFrame(frame);
        disposeRemoved(observer.takeRecords());
        observer.disconnect();
        content_renderer.disposeInteractiveContent($(container));
    };
}

function disposeRemoved(records: MutationRecord[]) {
    for (const record of records) {
        for (const node of record.removedNodes) {
            // A node moved elsewhere in the document is still in use.
            if (node instanceof HTMLElement && !node.isConnected) {
                content_renderer.disposeInteractiveContent($(node));
            }
        }
    }
}

/**
 * Loads the boxes of `noteId` in `container` again, with `options`. A box in the content of
 * another box loads read-only, with the notes around it, as it did first.
 */
export function refreshEmbeddedNote(
    container: HTMLDivElement,
    noteId: string,
    options: EmbeddedNoteOptions = {}
) {
    const embeddedNotes =
        container.querySelectorAll<HTMLElement>(`.include-note[data-note-id="${noteId}"]`);
    for (const embeddedNote of embeddedNotes) {
        const { block } = embeddedNote.dataset;
        const outerEmbeds = getOuterEmbeds(embeddedNote, container);
        if (!outerEmbeds.length) {
            void loadEmbeddedNote(noteId, $(embeddedNote), undefined, { ...options, block });
            continue;
        }

        const seenNoteIds = new Set(options.seenNoteIds);
        for (const outerEmbed of outerEmbeds) {
            const { attachmentId, noteId: outerNoteId, block: outerBlock } = outerEmbed.dataset;
            const id = attachmentId || outerNoteId;
            if (id) {
                seenNoteIds.add(id).add(getEmbedKey(id, outerBlock));
            }
        }
        void loadEmbeddedNote(noteId, $(embeddedNote), undefined, { block, seenNoteIds });
    }
}

/** The embeds in `container` around `embed`, innermost first. */
function getOuterEmbeds(embed: HTMLElement, container: HTMLElement) {
    const outerEmbeds: HTMLElement[] = [];
    let outerEmbed = embed.parentElement?.closest<HTMLElement>(".include-note");
    while (outerEmbed && container.contains(outerEmbed)) {
        outerEmbeds.push(outerEmbed);
        outerEmbed = outerEmbed.parentElement?.closest<HTMLElement>(".include-note");
    }
    return outerEmbeds;
}

/** Opens the images in `container` on a click. Replaces what an earlier call for it set up. */
export function setupImageOpening(container: HTMLDivElement, singleClickOpens: boolean) {
    const $container = $(container).off(".imageOpening");
    $container.on("dblclick.imageOpening", "img", (e) => openImageInCurrentTab($(e.target)));
    $container.on("click.imageOpening", "img", (e) => {
        e.stopPropagation();
        if (e.which !== 1) return;

        if (utils.isCtrlKey(e)) {
            openImageInNewTab($(e.target), e.shiftKey);
        } else if (singleClickOpens) {
            openImageInCurrentTab($(e.target));
        }
    });

    // On Linux a middle click pastes, which in the editor replaces the image it selects. Chromium
    // pastes on the release, whatever became of the press. The press starts autoscrolling elsewhere.
    $container.on("mousedown.imageOpening mouseup.imageOpening", "img", (e) => {
        if (e.button === 1) e.preventDefault();
    });
    // Browsers report the middle button as `auxclick`, and the right one too. A linked image is
    // left to its link.
    $container.on("auxclick.imageOpening", "img", (e) => {
        if (e.button !== 1 || e.target.closest("a")) return;
        e.preventDefault();
        e.stopPropagation();
        openImageInNewTab($(e.target), e.shiftKey);
    });
}

/**
 * Toggles a to-do checkbox on a tap within `TODO_CHECKBOX_HIT_PAD` of it, about a 44px target.
 * The touch is cancelled from `touchstart` on, as the browser focuses the editor before `touchend`
 * and so opens the keyboard. The iOS WebView also dispatches no `change` on a first tap into an
 * unfocused editor. The synthetic `change` reaches CKEditor's `TodoCheckboxChangeObserver`.
 */
export function setupTodoCheckboxTaps(container: HTMLElement) {
    let tapped: HTMLInputElement | null = null;
    let startX = 0;
    let startY = 0;

    const onTouchStart = (e: TouchEvent) => {
        const touch = e.touches[0];
        const target = e.target instanceof Element ? e.target : null;
        // The checkbox sits in the list's gutter, outside its label and item, so the tap is
        // matched by position rather than by its target.
        tapped = touch && e.touches.length === 1 && target?.closest(".todo-list")
            ? findTodoCheckboxAt(container, touch.clientX, touch.clientY)
            : null;
        startX = touch?.clientX ?? 0;
        startY = touch?.clientY ?? 0;
        if (tapped) {
            e.preventDefault();
        }
    };

    const onTouchMove = (e: TouchEvent) => {
        const touch = e.touches[0];
        if (touch && Math.hypot(touch.clientX - startX, touch.clientY - startY) > TAP_SLOP) {
            tapped = null;
        }
    };

    // A long press is no tap.
    const onContextMenu = () => {
        tapped = null;
    };

    const onTouchEnd = (e: TouchEvent) => {
        if (!tapped) return;
        const checkbox = tapped;
        tapped = null;
        e.preventDefault();
        // The system back gesture closes the keyboard but leaves the editor focused, and the
        // browser opens the keyboard again as the toggle re-renders the focused editor.
        const active = document.activeElement;
        const isKeyboardOpen = document.getElementById("root-widget")
            ?.classList.contains("virtual-keyboard-opened");
        if (active instanceof HTMLElement && container.contains(active) && !isKeyboardOpen) {
            active.blur();
        }
        checkbox.checked = !checkbox.checked;
        checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    };

    container.addEventListener("touchstart", onTouchStart, { passive: false });
    container.addEventListener("touchmove", onTouchMove, { passive: true });
    container.addEventListener("touchend", onTouchEnd, { passive: false });
    container.addEventListener("contextmenu", onContextMenu);
    return () => {
        container.removeEventListener("touchstart", onTouchStart);
        container.removeEventListener("touchmove", onTouchMove);
        container.removeEventListener("touchend", onTouchEnd);
        container.removeEventListener("contextmenu", onContextMenu);
    };
}

const TODO_CHECKBOX_HIT_PAD = 14;
/** How far a touch can move and still count as a tap rather than a scroll. */
const TAP_SLOP = 10;

/** The to-do checkbox nearest to the point, if it lies within `TODO_CHECKBOX_HIT_PAD` of it. */
function findTodoCheckboxAt(container: HTMLElement, x: number, y: number) {
    let nearest: HTMLInputElement | null = null;
    let nearestDistance = Infinity;
    const checkboxes = container.querySelectorAll<HTMLInputElement>(
        '.todo-list__label input[type="checkbox"]');
    for (const checkbox of checkboxes) {
        const rect = checkbox.getBoundingClientRect();
        const dx = Math.max(rect.left - x, 0, x - rect.right);
        const dy = Math.max(rect.top - y, 0, y - rect.bottom);
        const distance = Math.hypot(dx, dy);
        if (dx <= TODO_CHECKBOX_HIT_PAD && dy <= TODO_CHECKBOX_HIT_PAD && distance < nearestDistance) {
            nearest = checkbox;
            nearestDistance = distance;
        }
    }
    return nearest;
}

async function openImageInCurrentTab($img: JQuery<HTMLElement>) {
    const parsedImage  = await parseFromImage($img);

    if (parsedImage) {
        appContext.tabManager.getActiveContext()?.setNote(parsedImage.noteId, { viewScope: parsedImage.viewScope });
    } else {
        openUrlExternally($img.prop("src"));
    }
}

async function openImageInNewTab($img: JQuery<HTMLElement>, activate: boolean = false) {
    const parsedImage = await parseFromImage($img);

    if (parsedImage) {
        appContext.tabManager.openTabWithNoteWithHoisting(parsedImage.noteId, {
            activate, viewScope: parsedImage.viewScope, placement: "afterCurrent"
        });
    } else {
        openUrlExternally($img.prop("src"));
    }
}

async function parseFromImage($img: JQuery<HTMLElement>): Promise<{ noteId: string; viewScope: ViewScope } | null> {
    const imgSrc = $img.prop("src");

    const imageNoteMatch = imgSrc.match(/\/api\/images\/([A-Za-z0-9_]+)\//);
    if (imageNoteMatch) {
        return {
            noteId: imageNoteMatch[1],
            viewScope: {}
        };
    }

    const attachmentMatch = imgSrc.match(/\/api\/attachments\/([A-Za-z0-9_]+)\/image\//);
    if (attachmentMatch) {
        const attachmentId = attachmentMatch[1];
        const attachment = await froca.getAttachment(attachmentId);
        if (!attachment) return null;

        return {
            noteId: attachment.ownerId,
            viewScope: {
                viewMode: "attachments",
                attachmentId: attachmentId
            }
        };
    }

    return null;
}
