import type { ThemeDefinition } from "./color_themes.js";
import CodeMirror, { type EditorConfig } from "./index.js";
import { GUTTER_MIME_TYPES } from "./syntax_highlighting.js";

export interface StaticEditorOptions
    extends Pick<EditorConfig, "lineWrapping" | "lineNumbers" | "indentSize"> {
    theme: ThemeDefinition | null;
    /** The MIME type of the text. Its language loads only if it adds a gutter. */
    mime?: string;
}

/** The attributes that lay out and color an editor. The others make it take input. */
const KEPT_ATTRIBUTES = [ "aria-hidden", "class", "data-theme-name", "style" ];

/** The elements of an editor without text, by the options that it was created with. */
const templates = new Map<string, Promise<HTMLElement>>();

/**
 * Renders `text` in the elements of an editor with `options`, at the size that the editor has.
 * Holds the place of an editor that mounts later. It shows the plain text, without the line
 * numbers and the colors of the language.
 */
export async function renderStaticEditor(text: string, options: StaticEditorOptions) {
    const editor = (await loadTemplate(options)).cloneNode(true) as HTMLElement;
    const lines = text.split(/\r\n?|\n/);
    const content = editor.querySelector(".cm-line");
    // One element for all lines. The last line break gives an empty last line its height.
    if (content) content.textContent = `${lines.join("\n")}\n`;
    const lineNumber = editor.querySelector(".cm-lineNumbers > .cm-gutterElement");
    if (lineNumber) lineNumber.textContent = "9".repeat(String(lines.length).length);
    return editor;
}

function loadTemplate({ mime, ...options }: StaticEditorOptions) {
    const { theme, lineWrapping, lineNumbers, indentSize } = options;
    const gutterMime = mime && GUTTER_MIME_TYPES.has(mime) ? mime : undefined;
    const key = [ theme?.id, lineWrapping, lineNumbers, indentSize, gutterMime ].join(" ");
    let template = templates.get(key);
    if (!template) {
        template = buildTemplate({ ...options, mime: gutterMime });
        template.catch(() => templates.delete(key));
        templates.set(key, template);
    }
    return template;
}

async function buildTemplate({ theme, mime, ...config }: StaticEditorOptions) {
    // A read-only editor adds the style rules of both a read-only and an editable one to the page,
    // so the editors that mount later add none, which would restyle the page.
    const view = new CodeMirror({
        ...config, parent: document.createElement("div"), readOnly: true, hasLanguageService: false
    });
    let editor: HTMLElement;
    try {
        if (theme) await view.setTheme(theme);
        if (mime) await view.setMimeType(mime);
        // `destroy()` removes the gutters.
        editor = view.dom.cloneNode(true) as HTMLElement;
    } finally {
        view.destroy();
    }

    editor.querySelector(".cm-announced")?.remove();
    for (const element of [ editor, ...editor.querySelectorAll("*") ]) {
        for (const name of element.getAttributeNames()) {
            if (!KEPT_ATTRIBUTES.includes(name)) element.removeAttribute(name);
        }
    }
    // Leaves only the hidden element that gives a gutter its width.
    for (const element of editor.querySelectorAll<HTMLElement>(".cm-gutterElement")) {
        if (element.style.visibility !== "hidden") element.remove();
    }
    const gutters = editor.querySelector<HTMLElement>(".cm-gutters");
    if (gutters) {
        gutters.style.minHeight = "";
        gutters.style.alignSelf = "stretch";
    }
    const line = editor.querySelector(".cm-line");
    if (line) line.className = "cm-line";
    return editor;
}
