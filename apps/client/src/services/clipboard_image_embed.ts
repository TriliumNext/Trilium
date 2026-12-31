import { TRILIUM_SRC_ATTRIBUTE } from "@triliumnext/commons/src/lib/shared_constants.js";

import { embedReferenceImageAsDataUrl, resetImageEmbedBudget } from "./image_embed.js";
import options from "./options.js";

/**
 * Class shared by every surface that renders note content: read-only text notes, revision previews
 * and diffs, doc/help notes, Office file previews, canvas note embeddables, and anything rendered
 * through `content_renderer` (tooltips, included notes, collection previews).
 */
const CONTENT_SELECTOR = ".ck-content";

/**
 * CKEditor's editable carries `.ck-content` too, but its own `ClipboardImageEmbed` plugin has a
 * better hook there: CKEditor's clipboard serializer reconstructs ancestor context and understands
 * widget boundaries, which the range-based serialization below only approximates. So it is skipped.
 */
const EDITOR_SELECTOR = ".ck-editor__editable";

const CODE_EDITOR_SELECTOR = ".cm-editor";

/** The embed of a code block, which is copied as the code block alone. */
const CODE_BLOCK_SELECTOR = ".extended-code-block";

/** The code in an editor, with its language as a code block saves it. */
export interface CopiedCode {
    text: string;
    language: string;
}

const codeSources = new WeakMap<Element, () => CopiedCode>();

/**
 * Sets the code that a copy of rendered note content contains in place of `editor`, a CodeMirror:
 * the whole code, or the part of it in a selection that ends in the code. The browser copies what
 * the editor draws: the lines near the window, and the line numbers.
 */
export function setCopiedCode(editor: Element, getCode: () => CopiedCode) {
    codeSources.set(editor, getCode);
}

/** The code that {@link setCopiedCode} set for `editor`, or `null` while there is none. */
export function getCopiedCode(editor: Element) {
    return codeSources.get(editor)?.() ?? null;
}

/**
 * Embeds internal images as self-contained `data:` URIs whenever *rendered* note content is copied
 * or dragged out, so it pastes into external applications (email clients, word processors) with the
 * images intact rather than as `api/images/...` references those applications cannot resolve.
 *
 * This is the application-level counterpart to the CKEditor `ClipboardImageEmbed` plugin, which
 * covers the text editor only — leaving every read-only surface (notably long notes, which switch
 * to read-only automatically) still copying bare references. Both halves write
 * {@link TRILIUM_SRC_ATTRIBUTE} next to the embedded URI, so pasting back into a Trilium note
 * restores the original reference instead of uploading a duplicate.
 *
 * It also copies the code of the code editors in the selection (see {@link setCopiedCode}).
 *
 * When a selection contains neither — the common case — the events are left entirely alone and the
 * browser's own (higher-fidelity) serialization is used.
 */
export function setupClipboardImageEmbed() {
    document.addEventListener("copy", onCopy, { capture: true });
    document.addEventListener("dragstart", onDragStart, { capture: true });
    // A cut only ever originates inside the editor, which serializes its own payload — but the
    // embed budget is shared with it, so it still has to start fresh here.
    document.addEventListener("cut", () => resetImageEmbedBudget(), { capture: true });
}

/**
 * The HTML and the text of the selection in rendered note content that includes the code of code
 * editors (see {@link setCopiedCode}), or `null` for any other selection. Images stay references.
 */
export function getSelectionWithCode() {
    return serializeSelection(false);
}

function onCopy(e: ClipboardEvent) {
    // Reset first and unconditionally: this capture listener runs before the editor's own handler,
    // so an editor copy is budgeted by the same allowance even though it is served below.
    resetImageEmbedBudget();

    if (!e.clipboardData) {
        return;
    }

    const payload = serializeSelection();
    if (!payload) {
        return;
    }

    e.clipboardData.setData("text/html", payload.html);
    e.clipboardData.setData("text/plain", payload.text);
    e.preventDefault();
}

function onDragStart(e: DragEvent) {
    resetImageEmbedBudget();

    if (!e.dataTransfer) {
        return;
    }

    // Dragging an image itself carries no selection, so that case is built from the element — and
    // must never fall through to the selection, which at that moment belongs to unrelated content.
    const payload = e.target instanceof HTMLImageElement
        ? (contentRootFor(e.target) ? embedImageElement(e.target) : null)
        : serializeSelection();
    if (!payload) {
        return;
    }

    // No `preventDefault()` here — that would cancel the drag. Re-setting the types replaces what
    // the browser put in the drag data store, leaving the other flavors untouched.
    e.dataTransfer.setData("text/html", payload.html);
    e.dataTransfer.setData("text/plain", payload.text);
}

function isImageEmbedEnabled() {
    return options.get("clipboardImageEmbedEnabled") === "true";
}

/**
 * The clipboard payload for the current selection, or `null` when it has no image to embed and no
 * code editor.
 */
function serializeSelection(embedsImages = true) {
    const selection = window.getSelection();
    // Only a single range is serialized below, so a multi-range selection (Firefox allows one to be
    // built with Ctrl+drag) is handed back to the browser rather than silently copying part of it.
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) {
        return null;
    }

    const selectedRange = selection.getRangeAt(0);
    const scope = noteContentScope(selectedRange);
    if (!scope) {
        return null;
    }

    const { root } = scope;
    const range = root ? clipRange(selectedRange, root) : selectedRange;
    const { fragment, text, hasCode } = readSelection(selection, range, root);
    const hasImages = embedsImages && embedImagesIn(fragment);
    if (!hasImages && !hasCode) {
        return null;
    }

    const context = root && { from: range.commonAncestorContainer, root };

    return { html: serialize(fragment, context), text };
}

/** Noncharacters, which no code contains, around the text of an editor. */
const CODE_START = "\u{FDD0}";
const CODE_END = "\u{FDD1}";
/**
 * Firefox indents the text of a list item, so the spaces before the code are not part of it, and
 * neither are the line breaks that browsers add after code that ends the selection.
 */
const MARKED_CODE = / *\u{FDD0}[^\u{FDD1}]*\u{FDD1}(?:\n+$)?/gu;

/**
 * Clones `range` and reads its text, with the whole code of each editor in `root` that is selected
 * as a whole. `range` is the part of `selection` in `root`.
 */
function readSelection(selection: Selection, range: Range, root: HTMLElement | undefined) {
    const codes: CopiedCode[] = [];
    const markers: HTMLElement[] = [];
    for (const editor of root?.querySelectorAll(CODE_EDITOR_SELECTOR) ?? []) {
        const getCode = codeSources.get(editor);
        if (!getCode || !selection.containsNode(editor)) {
            continue;
        }

        const start = createMarker(CODE_START);
        const end = createMarker(CODE_END);
        start.dataset.codeIndex = String(codes.length);
        editor.before(start);
        editor.after(end);
        markers.push(start, end);
        codes.push(getCode());
    }

    const fragment = range.cloneContents();
    let text = readText(selection, range);
    for (const marker of markers) {
        marker.remove();
    }

    if (codes.length) {
        let index = 0;
        // Firefox on Windows returns CRLF line breaks, unlike the code.
        text = text.replace(/\r\n/g, "\n").replace(MARKED_CODE, () => codes[index++].text);
    }
    for (const [ index, code ] of codes.entries()) {
        const marker = fragment.querySelector(`[data-code-index="${index}"]`);
        const replaced = marker?.closest(CODE_BLOCK_SELECTOR) ?? marker?.parentElement;
        replaced?.replaceWith(createCodeBlock(code));
    }
    // Unlike the browser, `cloneContents()` includes the hidden controls of an embed.
    for (const button of fragment.querySelectorAll("button")) {
        button.remove();
    }

    return { fragment, text, hasCode: codes.length > 0 };
}

/** The text of `range`, a part of `selection`, as the browser copies it. */
function readText(selection: Selection, range: Range) {
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    const selectedRange = selection.getRangeAt(0);
    const isClipped = range.compareBoundaryPoints(Range.START_TO_START, selectedRange) !== 0
        || range.compareBoundaryPoints(Range.END_TO_END, selectedRange) !== 0;
    if (!isClipped || !anchorNode || !focusNode) {
        return selection.toString();
    }

    // Only a selection has the line breaks between blocks, which `Range.toString()` leaves out.
    const { startContainer, startOffset, endContainer, endOffset } = range;
    selection.setBaseAndExtent(startContainer, startOffset, endContainer, endOffset);
    const text = selection.toString();
    selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    return text;
}

function createMarker(text: string) {
    const marker = document.createElement("div");
    marker.textContent = text;
    return marker;
}

function createCodeBlock({ text, language }: CopiedCode) {
    const code = document.createElement("code");
    code.className = `language-${language}`;
    code.textContent = text;
    const pre = document.createElement("pre");
    pre.append(code);
    return pre;
}

/** The part of `range` in `root`. */
function clipRange(range: Range, root: HTMLElement) {
    const { startContainer, startOffset, endContainer, endOffset } = range;
    const clipped = document.createRange();
    clipped.selectNodeContents(root);
    const isStartInRoot = clipped.comparePoint(startContainer, startOffset) === 0;
    const isEndInRoot = clipped.comparePoint(endContainer, endOffset) === 0;
    if (isStartInRoot) {
        clipped.setStart(startContainer, startOffset);
    }
    if (isEndInRoot) {
        clipped.setEnd(endContainer, endOffset);
    }
    return clipped;
}

/** The clipboard payload for a single dragged image, or `null` when it cannot be embedded. */
function embedImageElement(image: HTMLImageElement) {
    const fragment = document.createDocumentFragment();
    fragment.appendChild(image.cloneNode(true));
    if (!embedImagesIn(fragment)) {
        return null;
    }

    return { html: serialize(fragment), text: image.src };
}

/**
 * Rewrite every internal image in the fragment to a `data:` URI, stashing the reference it replaces
 * in {@link TRILIUM_SRC_ATTRIBUTE}. Returns whether anything was embedded, so a selection of plain
 * text (or of images the resolver declined) can be left to the browser untouched.
 */
function embedImagesIn(fragment: DocumentFragment) {
    let embedded = false;
    if (!isImageEmbedEnabled()) {
        return embedded;
    }

    for (const image of fragment.querySelectorAll("img")) {
        const src = image.getAttribute("src");
        if (!src || image.hasAttribute(TRILIUM_SRC_ATTRIBUTE)) {
            continue;
        }

        const dataUrl = embedReferenceImageAsDataUrl(src);
        if (!dataUrl) {
            continue;
        }

        image.setAttribute("src", dataUrl);
        image.setAttribute(TRILIUM_SRC_ATTRIBUTE, src);
        embedded = true;
    }

    return embedded;
}

/**
 * Serialize a cloned range to clipboard HTML. `cloneContents()` returns only the nodes inside the
 * range — unlike the browser's own serializer it drops the enclosing context, so a selection made
 * inside a list or table would otherwise paste as bare paragraphs. Re-wrapping the fragment in the
 * ancestors between the selection and the note content root puts that structure back.
 */
function serialize(fragment: DocumentFragment, context?: { from: Node; root: HTMLElement }) {
    let container = document.createElement("div");
    container.appendChild(fragment);

    if (context) {
        for (const ancestor of ancestorsBetween(context.from, context.root)) {
            const wrapper = ancestor.cloneNode(false) as HTMLElement;
            wrapper.append(...container.childNodes);
            container = document.createElement("div");
            container.appendChild(wrapper);
        }
    }

    return container.innerHTML;
}

/** The elements from `node` up to (but excluding) `root`, innermost first. */
function ancestorsBetween(node: Node, root: HTMLElement) {
    const ancestors: Element[] = [];

    /* v8 ignore next -- a range that holds an image has an element as its common ancestor */
    let current = node instanceof Element ? node : node.parentElement;
    while (current && current !== root) {
        ancestors.push(current);
        current = current.parentElement;
    }

    return ancestors;
}

/**
 * Whether `range` covers note content this handler should serve, and if so the single container to
 * re-wrap the cloned range against.
 *
 * A selection usually sits inside one rendered container, which becomes `root`. But it often spans
 * several: an LLM chat answer renders each markdown block as its own container, so selecting a whole
 * reply anchors above all of them. Those are still worth embedding — there is simply no single
 * ancestor chain to restore, so `root` is left undefined and the clone is serialized as-is.
 *
 * Firefox selects the whole page for "Select all", so the hidden containers, such as the notes of
 * the other tabs, do not count.
 *
 * Returns `undefined` (leave the event alone) when no note content is involved at all, or when the
 * text editor is, since its own plugin serializes that far better than this can.
 */
function noteContentScope(range: Range) {
    const node = range.commonAncestorContainer;
    const element = node instanceof Element ? node : node.parentElement;
    if (!element || element.closest(EDITOR_SELECTOR)) {
        return undefined;
    }

    const enclosing = element.closest<HTMLElement>(CONTENT_SELECTOR);
    if (enclosing) {
        return { root: enclosing };
    }

    // Around the containers. Bail if an editor is anywhere in the span rather than trying to
    // out-serialize it.
    const isShown = (candidate: Element) => candidate.checkVisibility();
    const contents = [ ...element.querySelectorAll<HTMLElement>(CONTENT_SELECTOR) ]
        .filter((content) => range.intersectsNode(content) && isShown(content));
    if (!contents.length || [ ...element.querySelectorAll(EDITOR_SELECTOR) ].some(isShown)) {
        return undefined;
    }

    // The first container is the only one when the others are in it, as those of included notes.
    const [ first ] = contents;
    return { root: contents.every((content) => first.contains(content)) ? first : undefined };
}

/** The note-content container holding `element`, which decides whether a dragged image counts. */
function contentRootFor(element: Element) {
    const root = element.closest<HTMLElement>(CONTENT_SELECTOR);

    return root && !root.closest(EDITOR_SELECTOR) ? root : null;
}
