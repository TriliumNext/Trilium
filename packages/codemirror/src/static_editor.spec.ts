import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getThemeById, type ThemeDefinition } from "./color_themes.js";
import CodeMirror, { type EditorConfig } from "./index.js";
import { renderStaticEditor, type StaticEditorOptions } from "./static_editor.js";

const TEXT = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n");

let editor: CodeMirror | undefined;

afterEach(() => {
    editor?.destroy();
    editor = undefined;
});

describe("renderStaticEditor", () => {
    it("has the elements of an editor with the same options", async () => {
        const defaults: StaticEditorOptions = {
            theme: getTheme("github-light"), lineWrapping: true, lineNumbers: true, indentSize: 2
        };
        const changes: Partial<StaticEditorOptions>[] = [
            {},
            { theme: null },
            { lineWrapping: false },
            { lineNumbers: false },
            { indentSize: 8 }
        ];
        for (const change of changes) {
            const { theme, ...options } = { ...defaults, ...change };
            const element = await renderStaticEditor(TEXT, { theme, ...options });
            editor?.destroy();
            editor = build({ doc: TEXT, ...options });
            if (theme) await editor.setTheme(theme);

            const { dom, contentDOM } = editor;
            expect([ ...element.classList ]).toEqual(expect.arrayContaining([ ...dom.classList ]));
            expect(element.dataset.themeName).toBe(theme?.id);
            expect(element.dataset.themeVariant).toBe(theme?.variant);
            expect(getClasses(element)).toEqual(getClasses(dom));
            const content = element.querySelector<HTMLElement>(".cm-content");
            expect(content?.style.tabSize).toBe(contentDOM.style.tabSize);
            expect(content?.textContent).toBe(`${TEXT}\n`);
            expect(getSpacers(element)).toEqual(getSpacers(dom));
        }
    });

    it("has the gutter that a language adds", async () => {
        const mime = "application/json";
        const element = await renderStaticEditor("{}", { theme: null, mime });
        editor = build({ doc: "{}" });
        const withoutLanguage = getClasses(editor.dom);
        await editor.setMimeType(mime);
        expect(getClasses(element)).toEqual(getClasses(editor.dom));
        expect(getClasses(element)).not.toEqual(withoutLanguage);
        expect(element.querySelector(".cm-gutter-lint")?.childElementCount).toBe(0);

        const plain = await renderStaticEditor("{}", { theme: null, mime: "text/css" });
        expect(getClasses(plain)).toEqual(withoutLanguage);
    });

    it("keeps the width of the line numbers, and splits the lines as an editor does", async () => {
        const lineCounts = [ 1, 9, 10, 100 ];
        const elements: HTMLElement[] = [];
        for (const count of lineCounts) {
            elements.push(await renderStaticEditor("\r\n".repeat(count - 1), { theme: null }));
        }
        const getTexts = (selector: string) =>
            elements.map((element) => element.querySelector(selector)?.textContent);
        expect(getTexts(".cm-lineNumbers")).toEqual([ "9", "9", "99", "999" ]);
        expect(getTexts(".cm-content")).toEqual(lineCounts.map((count) => "\n".repeat(count)));
    });

    it("takes no input, and is no editor to the code that looks for one", async () => {
        const element = await renderStaticEditor("<b>text</b>", { theme: null });
        const inputs = "[contenteditable], [tabindex], [role], [aria-live]";
        expect(element.querySelectorAll(inputs)).toHaveLength(0);
        expect(element.querySelector("b")).toBeNull();
        expect(EditorView.findFromDOM(element)).toBeNull();
    });

    it("loads a theme again after a load that failed", async () => {
        const theme: ThemeDefinition = { ...getTheme("abyss"), id: "spec" };
        const load = vi.spyOn(theme, "load").mockRejectedValueOnce(new Error("offline"));
        const destroy = vi.spyOn(CodeMirror.prototype, "destroy");
        await expect(renderStaticEditor("a", { theme })).rejects.toThrow("offline");
        expect(destroy).toHaveBeenCalledOnce();
        destroy.mockRestore();
        expect((await renderStaticEditor("a", { theme })).dataset.themeName).toBe("spec");
        await renderStaticEditor("b", { theme });
        expect(load).toHaveBeenCalledTimes(2);
    });
});

function build(config: Partial<EditorConfig>) {
    return new CodeMirror({ parent: document.createElement("div"), ...config });
}

function getTheme(id: string) {
    const theme = getThemeById(id);
    if (!theme) throw new Error(`No theme ${id}`);
    return theme;
}

/** The classes of the elements that lay out an editor. */
function getClasses(root: HTMLElement) {
    return [ ...root.querySelectorAll(".cm-scroller, .cm-gutters, .cm-gutter, .cm-content") ]
        .map((element) => element.className);
}

/** The text of the hidden element that keeps the width of each gutter. */
function getSpacers(root: HTMLElement) {
    return [ ...root.querySelectorAll(".cm-gutter > :first-child") ]
        .map((element) => element.textContent);
}
