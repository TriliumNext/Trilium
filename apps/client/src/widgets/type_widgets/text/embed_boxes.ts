import {
    EXTENDED_CODE_BLOCK_CLASS, getEmbedKey, getMediaEmbedClasses, getNoteEmbedHref,
    INLINE_BOX_SIZES, normalizeEmbedBox
} from "@triliumnext/commons/src/lib/content_embeds.js";
import {
    getLinkPreviewPlayer, getVideoAspectRatio, readLinkPreviewData, readMediaEmbedBox,
    VIDEO_ASPECT_RATIO_PROPERTY
} from "@triliumnext/commons/src/lib/link_embed_markup.js";
import clsx from "clsx";

import {
    applyInlineMermaid, emptyUnknownEmbeds, loadReferenceLink, replaceWithEmbedBox,
    replaceWithReferenceLink, rewriteMermaidDiagramsInContainer
} from "../../../services/content_renderer_text";
import { getSourceEmbedTypeByLanguage } from "../../../services/source_embeds";
import {
    extractLanguageFromClassList, getShownCodeLanguage, normalizeLineBreaks
} from "../../../services/syntax_highlight";
import {
    getAttachmentHref, loadEmbeddedAttachment, loadEmbeddedNote, loadInlineEmbed, loadMediaEmbed,
    loadUnknownEmbed
} from "./utils";

/** Where the embeds that {@link prepareEmbedBoxes} shows sit. */
export interface EmbedBoxContext {
    /**
     * The notes and blocks shown around the embeds, by `getEmbedKey()`. An embed of one of them
     * becomes a reference link to it, so that notes that include each other stop there.
     */
    seenNoteIds: ReadonlySet<string>;
    /** The note whose content holds the embeds. The content of their boxes links to it as well. */
    hostNoteId?: string;
    /** Whether the content changes as it is typed, see {@link hasSourceEmbedBoxes}. */
    isChanging?: boolean;
    /** Whether the code blocks stay as they are, for `formatCodeBlocks()` to color. */
    hasStaticCode?: boolean;
}

/**
 * Replaces the embeds in `container`, rendered text, with the read-only boxes that the editor
 * shows them in, and returns the call that fills the boxes: included notes and attachments,
 * embeds of a kind that this version does not know and, while {@link hasSourceEmbedBoxes},
 * diagrams, extended code blocks and media. Otherwise diagrams draw in place. An embed of a
 * note or attachment in `context.seenNoteIds` becomes a reference link to it instead. While
 * `isNested`, `container` is the content of another box, out of the page, and its notes and
 * attachments show as Compact boxes, a title row without their content.
 *
 * The passes over the rest of the content run before the call, so that they leave the content
 * of the boxes alone.
 */
export function prepareEmbedBoxes(
    container: HTMLElement,
    context: EmbedBoxContext,
    isNested = false
): () => Promise<unknown> {
    const loads: (() => Promise<unknown>)[] = [];
    // First, so that no other pass renders the content of these embeds.
    for (const box of emptyUnknownEmbeds(container)) {
        loads.push(() => loadUnknownEmbed(box, box.dataset.boxSize));
    }
    if (hasSourceEmbedBoxes(context.isChanging)) {
        loads.push(
            ...prepareSourceEmbeds(container, isNested, context.hasStaticCode),
            ...prepareMediaEmbeds(container)
        );
    } else {
        rewriteMermaidDiagramsInContainer(container);
        // First, as it reads the source of each diagram from the content, before the boxes fill.
        loads.unshift(() => applyInlineMermaid(container));
    }
    loads.push(...prepareContentEmbeds(container, context, isNested));
    return () => Promise.all(loads.map((load) => load()));
}

/** The source of each diagram and code block that is in an embed box. */
const boxSources = new WeakMap<Element, string>();

/**
 * Returns the source of the diagram or code block in `box`, which {@link prepareEmbedBoxes}
 * created. The content of the box, such as a code editor, loads later.
 */
export function getBoxSource(box: Element) {
    return boxSources.get(box) ?? "";
}

/**
 * Whether rendered text shows its diagrams, extended code blocks and media in embed boxes, unless
 * it changes as it is typed (`isChanging`), as a box would remount on every change.
 */
export function hasSourceEmbedBoxes(isChanging = false) {
    // Printing snapshots the page, before an embed box would have drawn its diagram.
    return !isChanging && glob.device !== "print";
}

/**
 * Returns the calls that fill the box of each included note and attachment in `container`, or
 * that replace the embed with a reference link to a note or attachment shown around it.
 */
function prepareContentEmbeds(
    container: HTMLElement,
    { seenNoteIds, hostNoteId }: EmbedBoxContext,
    isNested: boolean
) {
    const shownNoteIds = hostNoteId ? new Set(seenNoteIds).add(hostNoteId) : seenNoteIds;
    const loads: (() => Promise<unknown>)[] = [];
    for (const embed of container.querySelectorAll<HTMLElement>(".include-note")) {
        normalizeEmbedBox(embed);
        const { attachmentId, noteId, block } = embed.dataset;
        const id = attachmentId || noteId;
        if (!id) continue;
        // Each box would render the embeds of its own content, so a few levels of notes that
        // include the same notes render the same content many times over.
        if (isNested) {
            embed.dataset.boxSize = "compact";
        }

        if (seenNoteIds.has(getEmbedKey(id, block))) {
            loads.push(async () => {
                const href = attachmentId
                    ? await getAttachmentHref(attachmentId)
                    : getNoteEmbedHref(id, block);
                if (href) {
                    await loadReferenceLink(replaceWithReferenceLink(embed, href), hostNoteId);
                }
            });
        } else if (attachmentId) {
            loads.push(() => loadEmbeddedAttachment(attachmentId, $(embed), undefined, {
                seenNoteIds: shownNoteIds, isNested
            }));
        } else {
            loads.push(() => loadEmbeddedNote(id, $(embed), undefined, {
                block, seenNoteIds: shownNoteIds, isNested
            }));
        }
    }
    return loads;
}

/**
 * Replaces each link preview in `container` that plays media with the embed box the editor shows
 * it in, and returns the calls that fill the boxes, with their title row and caption, and without
 * the menu of the editor.
 */
function prepareMediaEmbeds(container: HTMLElement) {
    const loads: (() => Promise<void>)[] = [];
    for (const section of container.querySelectorAll<HTMLElement>("section.link-embed")) {
        const getAttribute = (name: string) => section.getAttribute(name);
        const preview = readLinkPreviewData(getAttribute);
        const player = preview && getLinkPreviewPlayer(preview);
        if (!preview || !player) continue;

        const figure = document.createElement("figure");
        figure.classList.add("include-note", ...getMediaEmbedClasses(player.type === "audio"));
        const { boxSize, isTitleHidden } = readMediaEmbedBox(getAttribute, player);
        figure.dataset.boxSize = boxSize;
        if (isTitleHidden) {
            figure.dataset.hideTitle = "true";
        }
        const { position, triliumBlockId } = section.dataset;
        for (const [ name, value ] of Object.entries({ position, triliumBlockId })) {
            if (value) {
                figure.dataset[name] = value;
            }
        }
        const style = section.getAttribute("style");
        if (style) {
            figure.setAttribute("style", style);
        }
        const aspectRatio = player.type !== "audio" && getVideoAspectRatio(preview);
        if (aspectRatio) {
            figure.style.setProperty(VIDEO_ASPECT_RATIO_PROPERTY, String(aspectRatio));
        }
        replaceWithEmbedBox(section, figure);
        loads.push(() => loadMediaEmbed(preview, figure));
    }
    return loads;
}

/**
 * Replaces each code block in `container` with the embed box the editor shows it in, a diagram or
 * an extended code block, and returns the calls that fill the boxes, read-only. With
 * `hasStaticCode`, only the diagrams get a box.
 */
function prepareSourceEmbeds(
    container: HTMLElement, isNested: boolean, hasStaticCode: boolean | undefined
) {
    const loads: (() => Promise<void>)[] = [];
    for (const code of container.querySelectorAll<HTMLElement>("pre > code")) {
        const pre = code.parentElement as HTMLElement;
        const savedLanguage = extractLanguageFromClassList(code);
        const diagramType = savedLanguage ? getSourceEmbedTypeByLanguage(savedLanguage) : undefined;
        if (!diagramType && hasStaticCode) continue;

        const figure = document.createElement("figure");
        figure.className = clsx("include-note", !diagramType && EXTENDED_CODE_BLOCK_CLASS);
        const {
            boxSize, displayMode, position, codeWrapLines, codeLineNumbers, codeTabWidth,
            codeIndentWithTabs
        } = pre.dataset;
        if (boxSize) {
            figure.dataset.boxSize = boxSize;
        }
        const views = {
            displayMode, position, codeWrapLines, codeLineNumbers, codeTabWidth, codeIndentWithTabs
        };
        for (const [ name, value ] of Object.entries(views)) {
            if (value) {
                figure.dataset[name] = value;
            }
        }
        figure.dataset.hideTitle = "true";
        // The block ID is on the `<code>`, or on the `<pre>` in embeds of earlier versions.
        const blockId = pre.dataset.triliumBlockId ?? code.dataset.triliumBlockId;
        if (blockId) {
            figure.dataset.triliumBlockId = blockId;
        }
        const style = pre.getAttribute("style");
        if (style) {
            figure.setAttribute("style", style);
        }
        // A size saved by an older version reads as the size it became, at its height.
        const savedBoxSize = normalizeEmbedBox(figure);
        figure.dataset.boxSize = INLINE_BOX_SIZES.find((size) => size === savedBoxSize)
            ?? (diagramType ? "resizable" : "full");
        pre.replaceWith(figure);

        // A line break in a label would cut the statement of a diagram in two.
        if (!diagramType) {
            normalizeLineBreaks(code);
        }
        const source = code.textContent;
        boxSources.set(figure, source);
        loads.push(async () => {
            const language = diagramType?.language
                ?? await getShownCodeLanguage(savedLanguage, source);
            figure.dataset.language = language;
            await loadInlineEmbed({
                language,
                getSource: () => source,
                setSource: () => {},
                subscribe: () => () => {},
                isReadOnly: () => true
            }, $(figure), figure.dataset.boxSize, { isFocused: false, isNested });
        });
    }
    return loads;
}
