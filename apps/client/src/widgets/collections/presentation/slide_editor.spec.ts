import { h, render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import type FNote from "../../../entities/fnote";
import SlideEditor, {
    adoptEditorStyleSheet, collectEditorStylesheet, collectEmbedStylesheet, whenEditorHoldsContent
} from "./slide_editor";

vi.mock("../../type_widgets/text/TextEmbedEditor", () => ({
    default: () => h("div", { className: "text-embed-editor" })
}));

describe("whenEditorHoldsContent", () => {
    function setUp(noteContent: string) {
        const root = document.createElement("div");
        const note = { getContent: async () => noteContent } as unknown as FNote;
        const onReady = vi.fn();
        const focus = vi.fn();
        const stop = whenEditorHoldsContent(root, note, onReady);

        /** Mounts an editor root as CKEditor does, holding `data`. */
        function mountEditor(data: string, { hidden = false } = {}) {
            const editable = document.createElement("div");
            editable.className = "ck-editor__editable";
            editable.style.visibility = hidden ? "hidden" : "";
            Object.assign(editable, {
                ckeditorInstance: {
                    getData: () => data,
                    editing: { view: { focus, getDomRoot: () => editable } }
                }
            });
            root.replaceChildren(editable);
            document.body.append(root);
            return editable;
        }
        return { onReady, focus, stop, mountEditor };
    }

    it("focuses the editor only once it is shown", async () => {
        const { onReady, focus, mountEditor } = setUp("<p>Slide</p>");
        const editable = mountEditor("<p>Slide</p>", { hidden: true });
        await vi.waitFor(() => expect(onReady).toHaveBeenCalledOnce());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(focus).not.toHaveBeenCalled();

        editable.style.visibility = "";
        await vi.waitFor(() => expect(focus).toHaveBeenCalledOnce());
    });

    it("waits for the note's content before reporting the editor ready, then focuses it", async () => {
        const { onReady, focus, mountEditor } = setUp("<p>Slide</p>");
        mountEditor("");
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(onReady).not.toHaveBeenCalled();

        mountEditor("<p>Slide</p>");
        await vi.waitFor(() => expect(onReady).toHaveBeenCalledOnce());
        await vi.waitFor(() => expect(focus).toHaveBeenCalledOnce());
    });

    it("reports an empty note ready once its editor exists, and nothing after stopping", async () => {
        const empty = setUp("");
        empty.mountEditor("");
        await vi.waitFor(() => expect(empty.onReady).toHaveBeenCalledOnce());

        const stopped = setUp("<p>Slide</p>");
        stopped.stop();
        stopped.mountEditor("<p>Slide</p>");
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(stopped.onReady).not.toHaveBeenCalled();
    });

    it("gives up the focus for an editor closed, or still hidden, after it was ready", async () => {
        vi.useFakeTimers();
        try {
            for (const wait of [ "stop", "timeout" ]) {
                const { onReady, focus, stop, mountEditor } = setUp("<p>Slide</p>");
                const editable = mountEditor("<p>Slide</p>", { hidden: true });
                await vi.advanceTimersByTimeAsync(50);
                expect(onReady).toHaveBeenCalledOnce();
                if (wait === "stop") stop();
                else await vi.advanceTimersByTimeAsync(60_000);

                editable.style.visibility = "";
                await vi.advanceTimersByTimeAsync(1000);
                expect(focus, wait).not.toHaveBeenCalled();
            }
        } finally {
            vi.useRealTimers();
        }
    });

    it("shows the editor anyway when it takes too long to load", async () => {
        vi.useFakeTimers();
        try {
            const { onReady } = setUp("<p>Slide</p>");
            await vi.advanceTimersByTimeAsync(2999);
            expect(onReady).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
            expect(onReady).toHaveBeenCalledOnce();
        } finally {
            vi.useRealTimers();
        }
    });
});

describe("adoptEditorStyleSheet", () => {
    it("shares the sheets between edits, adds a stylesheet loaded meanwhile and removes only its own", async () => {
        const first = document.createElement("div").attachShadow({ mode: "open" });
        const second = document.createElement("div").attachShadow({ mode: "open" });
        const other = new CSSStyleSheet();
        first.adoptedStyleSheets = [ other ];

        const removeFirst = adoptEditorStyleSheet(first);
        const removeSecond = adoptEditorStyleSheet(second);
        const sheets = first.adoptedStyleSheets.slice(1);
        expect(sheets.length).toBeGreaterThan(0);
        expect(second.adoptedStyleSheets).toEqual(sheets);

        const lazyStyle = document.createElement("style");
        lazyStyle.textContent = ".mermaid-diagram { display: flex; }";
        document.head.append(lazyStyle);
        try {
            await vi.waitFor(() => expect(second.adoptedStyleSheets).toHaveLength(sheets.length + 1));
            expect(first.adoptedStyleSheets[0]).toBe(other);
            expect(first.adoptedStyleSheets.slice(1)).toEqual(second.adoptedStyleSheets);

            removeFirst();
            expect(first.adoptedStyleSheets).toEqual([ other ]);
            expect(second.adoptedStyleSheets).toHaveLength(sheets.length + 1);
            removeSecond();
            expect(second.adoptedStyleSheets).toHaveLength(0);
        } finally {
            lazyStyle.remove();
        }
    });
});

describe("collectEmbedStylesheet", () => {
    it("copies every style rule, inside their conditions", () => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(`
            .include-note-content:not(:fullscreen) > .include-note-fullscreen-controls { display: none; }
            .split-editor { display: flex; }
            @media (max-width: 600px) {
                .split-editor { flex-direction: column; }
            }
            @keyframes spin { from { opacity: 0; } }
        `);

        const css = collectEmbedStylesheet([ sheet ]);

        expect(css).toContain(".include-note-fullscreen-controls");
        expect(css).toContain(".split-editor");
        expect(css).toContain("@media (max-width: 600px) {\n.split-editor { flex-direction: column; }");
        expect(css).not.toContain("@keyframes");
    });
});

describe("collectEditorStylesheet", () => {
    it("copies the editor's UI rules and leaves out the content rules", () => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(`
            .ck.ck-toolbar { color: red; }
            .ck-editor__editable .ck-widget__type-around__button svg { width: 10px; }
            .ck-content h2 { font-size: 3em; }
            .note-detail-editable-text h3 { font-size: 2em; }
            :root, :host { --ck-color-text: black; }
            @media (max-width: 600px) {
                .ck-balloon-panel { max-width: 90vw; }
                .ck-content p { margin: 0; }
            }
            @media print {
                .ck-content table { border: 0; }
            }
            @keyframes ck-highlight { from { opacity: 0; } }
        `);

        const css = collectEditorStylesheet([ sheet ]);

        expect(css).toContain(".ck.ck-toolbar");
        expect(css).toContain(".ck-widget__type-around__button svg");
        expect(css).toContain("@media (max-width: 600px)");
        expect(css).toContain(".ck-balloon-panel");
        expect(css).toContain("@keyframes ck-highlight");
        expect(css).not.toContain(".ck-content");
        expect(css).not.toContain(".note-detail-editable-text");
        expect(css).not.toContain("--ck-color-text");
        expect(css).not.toContain("@media print");
    });

    it("keeps the other conditions around the copied rules, and drops the emptied ones", () => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(`
            @supports (display: grid) { .ck-toolbar { color: red; } .slide { color: blue; } }
            @supports (display: flex) { .slide { color: blue; } }
        `);

        const css = collectEditorStylesheet([ sheet ]);

        expect(css).toMatch(/@supports \(display: grid\) \{\n\.ck-toolbar \{ color: red; \}\n\}/);
        expect(css).not.toContain("display: flex");
        expect(css).not.toContain(".slide");
    });

    it("keeps a container condition, unwraps a layer, and leaves out rules of other kinds", () => {
        // happy-dom has no cascade layers, so the rule that holds one is a stand-in.
        class LayerBlockRule {
            constructor(readonly cssRules: CSSRule[]) {}
        }
        vi.stubGlobal("CSSLayerBlockRule", LayerBlockRule);
        try {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync(`
                @font-face { font-family: "ck-font"; }
                @container box (min-width: 100px) { .ck-toolbar { color: red; } }
                .ck-button { color: blue; }
            `);
            const [ fontFace, container, button ] = sheet.cssRules;
            // happy-dom tells the two parts of the condition only as one text.
            Object.assign(container, { containerName: "box", containerQuery: "(min-width: 100px)" });
            const layered = {
                cssRules: [ fontFace, container, new LayerBlockRule([ button ]) ]
            } as unknown as CSSStyleSheet;

            const css = collectEditorStylesheet([ layered ]);
            expect(css).toMatch(/^@container box \(min-width: 100px\) \{\n\.ck-toolbar/);
            expect(css).toMatch(/\n\.ck-button \{[^}]*\}$/);
            expect(css).not.toContain("ck-font");
        } finally {
            vi.unstubAllGlobals();
        }
    });

    it("skips a stylesheet whose rules cannot be read", () => {
        const crossOrigin = {
            get cssRules(): CSSRuleList {
                throw new DOMException("cross-origin", "SecurityError");
            }
        } as CSSStyleSheet;
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(".ck-toolbar { color: red; }");

        expect(collectEditorStylesheet([ crossOrigin, sheet ])).toContain(".ck-toolbar");
    });
});

describe("SlideEditor", () => {
    it("styles the editor in the slide's shadow root, and finishes on an Escape the editor left alone", async () => {
        const host = document.createElement("div");
        document.body.append(host);
        const shadowRoot = host.attachShadow({ mode: "open" });
        const note = { noteId: "slide", getContent: async () => "" } as unknown as FNote;
        const onFinish = vi.fn();
        await act(async () => render(
            h(SlideEditor, { note, onReady: vi.fn(), onFinish, onClose: vi.fn() }),
            shadowRoot
        ));
        expect(shadowRoot.adoptedStyleSheets.length).toBeGreaterThan(0);
        const root = shadowRoot.querySelector(".slide-editor-root");
        expect(root?.querySelector(".text-embed-editor")).not.toBeNull();

        const press = (key: string, isHandled = false) => {
            const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
            if (isHandled) event.preventDefault();
            root?.dispatchEvent(event);
            return event.defaultPrevented;
        };
        expect(press("Escape", true)).toBe(true);
        expect(press("a")).toBe(false);
        expect(onFinish).not.toHaveBeenCalled();
        expect(press("Escape")).toBe(true);
        expect(onFinish).toHaveBeenCalledOnce();

        await act(async () => render(null, shadowRoot));
        expect(shadowRoot.adoptedStyleSheets).toHaveLength(0);
        host.remove();
    });
});
