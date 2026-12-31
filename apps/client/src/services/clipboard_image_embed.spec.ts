import { TRILIUM_SRC_ATTRIBUTE } from "@triliumnext/commons/src/lib/shared_constants.js";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
    getSelectionWithCode, setCopiedCode, setupClipboardImageEmbed
} from "./clipboard_image_embed.js";
import { embedReferenceImageAsDataUrl, resetImageEmbedBudget } from "./image_embed.js";
import options from "./options.js";

vi.mock("./image_embed.js", () => ({
    embedReferenceImageAsDataUrl: vi.fn(),
    resetImageEmbedBudget: vi.fn()
}));

vi.mock("./options.js", () => ({
    default: { get: vi.fn() }
}));

/** A representative internal image reference and the data: URI the canvas resolver hands back. */
const REFERENCE = "api/images/noteId123/photo.png";
const DATA_URI = "data:image/png;base64,AAAA";

describe("clipboard image embed", () => {

    beforeAll(() => {
        // Registered once: the listeners live on `document` for the lifetime of the app, and
        // re-registering per test would serve each payload several times over.
        setupClipboardImageEmbed();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(options.get).mockReturnValue("true");
        vi.mocked(embedReferenceImageAsDataUrl).mockReturnValue(DATA_URI);
    });

    afterEach(() => {
        // Restores any spy a single test installed (e.g. on `getSelection`) without touching the
        // module mocks above, which are not spies.
        vi.restoreAllMocks();
    });

    describe("on copy", () => {
        it("embeds an internal image, stashes the reference and takes over the payload", () => {
            renderAndSelect(`<div class="ck-content"><p>before <img src="${REFERENCE}"> after</p></div>`);

            const { store, defaultPrevented } = fireClipboardEvent("copy");

            expect(store["text/html"]).toContain(`src="${DATA_URI}"`);
            expect(store["text/html"]).toContain(`${TRILIUM_SRC_ATTRIBUTE}="${REFERENCE}"`);
            // The plain-text flavor still carries what the browser would have written.
            expect(store["text/plain"]).toBe("before  after");
            expect(defaultPrevented).toBe(true);
            expect(embedReferenceImageAsDataUrl).toHaveBeenCalledWith(REFERENCE);
        });

        it("re-wraps the ancestor context so a selection inside a list still pastes as a list", () => {
            const container = render(`<div class="ck-content"><ul><li><p>item <img src="${REFERENCE}"></p></li></ul></div>`);
            selectContentsOf(container.querySelector("p") as HTMLElement);

            const { store } = fireClipboardEvent("copy");

            // cloneContents() alone would yield the bare paragraph contents, losing <ul>/<li>.
            expect(store["text/html"]).toBe(`<ul><li><p>item <img src="${DATA_URI}" ${TRILIUM_SRC_ATTRIBUTE}="${REFERENCE}"></p></li></ul>`);
        });

        it("leaves the event alone when nothing in the selection can be embedded", () => {
            vi.mocked(embedReferenceImageAsDataUrl).mockReturnValue(null);
            renderAndSelect(`<div class="ck-content"><p>text <img src="https://example.com/x.png"></p></div>`);

            const { store, defaultPrevented } = fireClipboardEvent("copy");

            // Falling through to the browser's own (higher-fidelity) serialization.
            expect(store).toEqual({});
            expect(defaultPrevented).toBe(false);
        });

        it("stays out of the text editor, which serves its own payload", () => {
            renderAndSelect(`<div class="ck-editor__editable ck-content"><p>text <img src="${REFERENCE}"></p></div>`);

            const { store, defaultPrevented } = fireClipboardEvent("copy");

            expect(store).toEqual({});
            expect(defaultPrevented).toBe(false);
            expect(embedReferenceImageAsDataUrl).not.toHaveBeenCalled();
        });

        it("embeds across several containers, as an LLM chat answer renders one per markdown block", () => {
            // Each block is its own ReadOnlyTextContent, so selecting a whole reply anchors on the
            // wrapper above them rather than inside any single one.
            renderAndSelect(`<div class="llm-chat-message">
                <div class="ck-content llm-chat-markdown"><p>first <img src="${REFERENCE}"></p></div>
                <div class="ck-content llm-chat-markdown"><p>second</p></div>
            </div>`);

            const { store, defaultPrevented } = fireClipboardEvent("copy");

            expect(store["text/html"]).toContain(`src="${DATA_URI}"`);
            expect(store["text/html"]).toContain("second");
            expect(defaultPrevented).toBe(true);
        });

        it("keeps out of a multi-container selection that takes the text editor in with it", () => {
            renderAndSelect(`<div class="pane">
                <div class="ck-content"><p><img src="${REFERENCE}"></p></div>
                <div class="ck-editor__editable ck-content"><p>editable</p></div>
            </div>`);

            const { store, defaultPrevented } = fireClipboardEvent("copy");

            expect(store).toEqual({});
            expect(defaultPrevented).toBe(false);
        });

        it("ignores a selection outside rendered note content", () => {
            renderAndSelect(`<div class="tree"><p>a tree item <img src="${REFERENCE}"></p></div>`);

            const { store } = fireClipboardEvent("copy");

            expect(store).toEqual({});
            expect(embedReferenceImageAsDataUrl).not.toHaveBeenCalled();
        });

        it("does nothing when the kill-switch option is disabled", () => {
            vi.mocked(options.get).mockReturnValue("false");
            renderAndSelect(`<div class="ck-content"><p>text <img src="${REFERENCE}"></p></div>`);

            const { store } = fireClipboardEvent("copy");

            expect(store).toEqual({});
            expect(embedReferenceImageAsDataUrl).not.toHaveBeenCalled();
        });

        it("leaves the event alone without clipboard data", () => {
            renderAndSelect(`<div class="ck-content"><p>text <img src="${REFERENCE}"></p></div>`);

            const event = new Event("copy", { bubbles: true, cancelable: true });
            document.dispatchEvent(event);

            expect(event.defaultPrevented).toBe(false);
            expect(embedReferenceImageAsDataUrl).not.toHaveBeenCalled();
        });

        it("leaves a selection inside a single text node to the browser", () => {
            const container = render(`<div class="ck-content"><p>plain text</p></div>`);
            const text = container.querySelector("p")?.firstChild;
            expect(text).toBeInstanceOf(Text);
            const range = document.createRange();
            range.setStart(text as Text, 0);
            range.setEnd(text as Text, 5);
            window.getSelection()?.removeAllRanges();
            window.getSelection()?.addRange(range);

            const { store, defaultPrevented } = fireClipboardEvent("copy");

            expect(store).toEqual({});
            expect(defaultPrevented).toBe(false);
        });

        it("skips an image that already carries the marker, so the pass is idempotent", () => {
            renderAndSelect(`<div class="ck-content"><p><img src="${DATA_URI}" ${TRILIUM_SRC_ATTRIBUTE}="${REFERENCE}"></p></div>`);

            const { store, defaultPrevented } = fireClipboardEvent("copy");

            expect(embedReferenceImageAsDataUrl).not.toHaveBeenCalled();
            expect(store).toEqual({});
            expect(defaultPrevented).toBe(false);
        });
    });

    describe("on dragstart", () => {
        it("embeds a dragged image without cancelling the drag", () => {
            const container = render(`<div class="ck-content"><p><img src="${REFERENCE}"></p></div>`);
            const image = container.querySelector("img") as HTMLImageElement;

            const { store, defaultPrevented } = fireDragStart(image);

            expect(store["text/html"]).toContain(`src="${DATA_URI}"`);
            expect(store["text/html"]).toContain(`${TRILIUM_SRC_ATTRIBUTE}="${REFERENCE}"`);
            // preventDefault() here would abort the drag outright.
            expect(defaultPrevented).toBe(false);
        });

        it("embeds the selection when the drag starts from something other than an image", () => {
            const container = render(`<div class="ck-content"><p>text <img src="${REFERENCE}"></p></div>`);
            selectContentsOf(container);

            const { store } = fireDragStart(container.querySelector("p") as HTMLElement);

            expect(store["text/html"]).toContain(`src="${DATA_URI}"`);
        });

        it("leaves the drag alone without a data transfer, with the option off, or with nothing to embed", () => {
            const container = render(`<div class="ck-content"><p><img src="${REFERENCE}"></p></div>`);
            const image = container.querySelector("img") as HTMLImageElement;

            const event = new Event("dragstart", { bubbles: true, cancelable: true });
            image.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);

            vi.mocked(options.get).mockReturnValue("false");
            expect(fireDragStart(image).store).toEqual({});

            vi.mocked(options.get).mockReturnValue("true");
            vi.mocked(embedReferenceImageAsDataUrl).mockReturnValue(null);
            expect(fireDragStart(image).store).toEqual({});
            expect(embedReferenceImageAsDataUrl).toHaveBeenCalledOnce();
        });

        it("does not embed an image dragged from outside note content", () => {
            const container = render(`<div class="tree"><img src="${REFERENCE}"></div>`);

            const { store } = fireDragStart(container.querySelector("img") as HTMLImageElement);

            expect(store).toEqual({});
        });

        it("never substitutes the current selection for an image it declined to embed", () => {
            // An image dragged out of the editor is the editor's business. The selection live at
            // that moment belongs to unrelated content, so falling back to it would put the wrong
            // note's content into the drag.
            document.body.innerHTML = `
                <div class="ck-content"><p>unrelated <img src="${REFERENCE}"></p></div>
                <div class="ck-editor__editable ck-content"><p><img src="${REFERENCE}" id="dragged"></p></div>`;
            selectContentsOf(document.querySelector(".ck-content") as HTMLElement);

            const { store } = fireDragStart(document.querySelector("#dragged") as HTMLImageElement);

            expect(store).toEqual({});
        });
    });

    describe("with code in an editor", () => {
        const CODE = "<b>$&</b>\ntwo\nthree";
        /** Draws the line numbers and only the first line of the code. */
        const EDITOR = `<pre class="code-embed-editor"><div class="cm-editor">
            <div class="cm-gutters">123</div><div class="cm-line">one</div>
        </div></pre>`;
        const CODE_BLOCK = `<figure class="include-note extended-code-block">`
            + `<div style="display: none">Exit</div>${EDITOR}</figure>`;
        const COPIED_CODE = `<pre><code class="language-text-x-sh">`
            + `&lt;b&gt;$&amp;&lt;/b&gt;\ntwo\nthree</code></pre>`;

        function renderCode(html: string) {
            const container = render(html);
            const editors = [ ...document.querySelectorAll(".cm-editor") ];
            for (const [ index, editor ] of editors.entries()) {
                const text = index ? `${CODE} ${index}` : CODE;
                setCopiedCode(editor, () => ({ text, language: "text-x-sh" }));
            }
            return container;
        }

        it("copies the whole code instead of what the editor draws, and keeps the page", () => {
            // The option is about images only.
            vi.mocked(options.get).mockReturnValue("false");
            const list = `<ul><li>item${CODE_BLOCK}</li></ul>`;
            const container = renderCode(
                `<div class="ck-content"><p>above</p>${CODE_BLOCK}${list}</div>`);
            const html = container.innerHTML;
            selectContentsOf(container);

            const { store, defaultPrevented } = fireClipboardEvent("copy");

            const second = COPIED_CODE.replace("three", "three 1");
            expect(store["text/html"]).toBe(
                `<p>above</p>${COPIED_CODE}<ul><li>item${second}</li></ul>`);
            expect(store["text/plain"]).toBe(`aboveExit${CODE}itemExit${CODE} 1`);
            expect(defaultPrevented).toBe(true);
            expect(container.innerHTML).toBe(html);
            expect(fireDragStart(container).store).toEqual(store);
        });

        it("keeps the images and the embed around the code of an included note", () => {
            const embed = `<figure class="include-note" data-note-id="n1">`;
            renderCode(`<div class="ck-content"><p><img src="${REFERENCE}"></p>
                ${embed}<button>Exit</button>${EDITOR}</figure>
            </div>`);
            selectContentsOf(document.body);

            const { store } = fireClipboardEvent("copy");

            expect(store["text/html"]).toContain(`src="${DATA_URI}"`);
            expect(store["text/html"]).toContain(`${embed}${COPIED_CODE}</figure>`);
        });

        it("adds no line breaks or indentation of Firefox to the code", () => {
            const container = renderCode(`<div class="ck-content"><p>above</p>${CODE_BLOCK}</div>`);
            selectContentsOf(container);
            const selection = window.getSelection();
            if (!selection) throw new Error("Expected a selection.");
            const toString = selection.toString.bind(selection);
            vi.spyOn(selection, "toString").mockImplementation(
                () => toString().replace("aboveExit", "above\r\n\r\n    "));

            expect(fireClipboardEvent("copy").store["text/plain"]).toBe(`above\n\n${CODE}`);

            // A browser can end the text of a selection that ends with the code by a line break.
            vi.spyOn(selection, "toString").mockImplementation(() => `${toString()}\r\n`);
            expect(fireClipboardEvent("copy").store["text/plain"]).toBe(`aboveExit${CODE}`);
        });

        it("reads the selection for a menu, with the images as references", () => {
            const image = `<img src="${REFERENCE}">`;
            const container = renderCode(
                `<div class="ck-content"><p>${image}above</p>${CODE_BLOCK}</div>`);
            selectContentsOf(container);
            expect(getSelectionWithCode()).toEqual({
                html: `<p>${image}above</p>${COPIED_CODE}`, text: `aboveExit${CODE}`
            });
            expect(embedReferenceImageAsDataUrl).not.toHaveBeenCalled();

            renderAndSelect(`<div class="ck-content"><p>${image}above</p></div>`);
            expect(getSelectionWithCode()).toBeNull();
        });

        it("leaves a part of the code, and an editor without known code, to the browser", () => {
            const container = renderCode(`<div class="ck-content"><p>above</p>${CODE_BLOCK}</div>`);
            const line = container.querySelector(".cm-line")?.firstChild;
            if (!line) throw new Error("Expected the line.");
            window.getSelection()?.setBaseAndExtent(container, 0, line, 2);
            expect(fireClipboardEvent("copy")).toEqual({ store: {}, defaultPrevented: false });

            selectContentsOf(line.parentElement as HTMLElement);
            expect(fireClipboardEvent("copy")).toEqual({ store: {}, defaultPrevented: false });

            renderAndSelect(`<div class="ck-content"><p>above</p>${CODE_BLOCK}</div>`);
            expect(fireClipboardEvent("copy")).toEqual({ store: {}, defaultPrevented: false });
        });

        it("copies only the note when the whole page is selected, as Firefox selects all", () => {
            const included = `<div class="ck-content">included</div>`;
            const note = `<p>note</p>${COPIED_CODE}${included}`;
            const text = `noteExit${CODE}included`;
            const page = (visible: string) => `<div><div class="tree">Tree</div>
                <div style="display: none">
                    <div class="ck-editor__editable ck-content">Tab</div>
                </div>
                <div class="ck-content" id="note"><p>note</p>${CODE_BLOCK}${included}</div>
                ${visible}</div>`;

            renderCode(page(""));
            selectContentsOf(document.body);
            expect(fireClipboardEvent("copy").store)
                .toEqual({ "text/html": note, "text/plain": text });

            // From the end of the page back to the middle of the note.
            const start = document.querySelector("p")?.firstChild;
            if (!start) throw new Error("Expected the text.");
            const selection = window.getSelection();
            selection?.setBaseAndExtent(document.body, 1, start, 2);
            expect(fireClipboardEvent("copy").store).toEqual({
                "text/html": note.replace("no", ""), "text/plain": text.replace("no", "")
            });
            expect([ selection?.anchorNode, selection?.anchorOffset ])
                .toEqual([ document.body, 1 ]);
            expect([ selection?.focusNode, selection?.focusOffset ]).toEqual([ start, 2 ]);

            const editor = `<div class="ck-editor__editable ck-content">Editor</div>`;
            const otherNote = `<div class="ck-content">Another note</div>`;
            for (const other of [ editor, otherNote ]) {
                renderCode(page(other));
                selectContentsOf(document.body);
                expect(fireClipboardEvent("copy").store).toEqual({});
            }

            // The other note is on the page, but not in the selection.
            const shownNote = document.querySelector("#note");
            if (!shownNote) throw new Error("Expected the note.");
            window.getSelection()?.setBaseAndExtent(document.body, 0, shownNote, 2);
            expect(fireClipboardEvent("copy").store).toEqual({
                "text/html": note.replace(included, ""), "text/plain": text.replace("included", "")
            });
        });
    });

    it("hands a multi-range selection back to the browser rather than copying only part of it", () => {
        const container = render(`<div class="ck-content"><p id="a">one <img src="${REFERENCE}"></p><p id="b">two</p></div>`);
        selectContentsOf(container.querySelector("#a") as HTMLElement);
        // Only Firefox actually builds these (Ctrl+drag); Chrome — and happy-dom with it — keeps a
        // single range, so the second one has to be simulated to exercise the guard at all. The
        // guard returns before reading anything else off the selection.
        vi.spyOn(window, "getSelection").mockReturnValue({ isCollapsed: false, rangeCount: 2 } as unknown as Selection);

        const { store, defaultPrevented } = fireClipboardEvent("copy");

        expect(store).toEqual({});
        expect(defaultPrevented).toBe(false);
    });

    it("resets the shared embed budget for every copy, cut and drag, including ones it does not serve", () => {
        // The editor consumes the same budget, so the reset has to happen even when this listener
        // hands the payload back — otherwise a previous copy's spend would carry over into it.
        renderAndSelect(`<div class="ck-editor__editable ck-content"><p><img src="${REFERENCE}"></p></div>`);

        fireClipboardEvent("copy");
        fireClipboardEvent("cut");
        fireDragStart(document.querySelector("img") as HTMLImageElement);

        expect(resetImageEmbedBudget).toHaveBeenCalledTimes(3);
    });
});

function render(html: string) {
    document.body.innerHTML = html;
    return document.body.firstElementChild as HTMLElement;
}

function renderAndSelect(html: string) {
    selectContentsOf(render(html));
}

function selectContentsOf(node: Node) {
    const range = document.createRange();
    range.selectNodeContents(node);

    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
}

/** Dispatch a copy/cut carrying a recording `clipboardData`, and report what was written to it. */
function fireClipboardEvent(type: "copy" | "cut") {
    const store: Record<string, string> = {};
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
        value: { setData: (name: string, data: string) => { store[name] = data; } }
    });

    document.dispatchEvent(event);

    return { store, defaultPrevented: event.defaultPrevented };
}

/** Dispatch a dragstart from `target` carrying a recording `dataTransfer`. */
function fireDragStart(target: HTMLElement) {
    const store: Record<string, string> = {};
    const event = new Event("dragstart", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", {
        value: { setData: (name: string, data: string) => { store[name] = data; } }
    });

    target.dispatchEvent(event);

    return { store, defaultPrevented: event.defaultPrevented };
}
