import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CODE_BLOCK_OPTIONS } from "../widgets/type_widgets/constants.js";
import mime_types from "./mime_types.js";
import options from "./options.js";
import {
    applyCopyToClipboardButton, applyInlineCodeCopy, detectCodeLanguage,
    extractLanguageFromClassList, formatCodeBlocks, getEffectiveCodeBlockTheme,
    getShownCodeLanguage, refreshCodeBlocks, showCodeBlock
} from "./syntax_highlight.js";

const mocks = vi.hoisted(() => ({
    isShare: false,
    copyText: vi.fn((_text: string) => {}),
    copyTextWithToast: vi.fn((_text: string) => {}),
    loadGrammars: vi.fn(async (_mimeTypes: { mime: string }[]) => {}),
    detectLanguage: vi.fn((_code: string, _mimeTypes: { mime: string }[]) => null as string | null)
}));
const preview = vi.hoisted(() => ({
    /** `renderCodeNotePreview()` itself, unless a test answers in its place. */
    render: vi.fn()
}));

vi.mock("./utils.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("./utils.js")>(),
    get isShare() { return mocks.isShare; }
}));
vi.mock("./clipboard_ext.js", () => ({
    copyText: mocks.copyText, copyTextWithToast: mocks.copyTextWithToast
}));
vi.mock("@triliumnext/highlightjs", () => ({
    loadGrammars: mocks.loadGrammars, detectLanguage: mocks.detectLanguage
}));
vi.mock("./code_note_preview.js", async (importOriginal) => {
    const original = await importOriginal<typeof import("./code_note_preview.js")>();
    preview.render.mockImplementation(original.renderCodeNotePreview);
    return { ...original, renderCodeNotePreview: preview.render };
});

const DEVICE = window.glob.device;
const PYTHON = "def f():\n    return \"<a>\"";

beforeEach(() => {
    vi.clearAllMocks();
    options.load({
        codeBlockThemeMatchesApp: "true",
        codeBlockThemeLight: "default:vs-code-light",
        codeBlockThemeDark: "default:vs-code-dark",
        codeBlockTheme: "default:monokai",
        codeBlockWordWrap: "false",
        codeBlockLineNumbers: "true",
        codeBlockTabWidth: "4",
        codeNotesMimeTypes: JSON.stringify([
            "text/x-python", "application/javascript;env=backend"
        ])
    });
    mime_types.loadMimeTypes();
});

afterEach(() => {
    mocks.isShare = false;
    window.glob.device = DEVICE;
    document.body.replaceChildren();
});

describe("getEffectiveCodeBlockTheme", () => {
    it("is the one theme, or the light or dark one that matches the app", () => {
        const theme = window.glob.theme;
        try {
            const themes = [ "light", "dark" ].map((name) => {
                window.glob.theme = name;
                return getEffectiveCodeBlockTheme();
            });
            expect(themes).toEqual([ "default:vs-code-light", "default:vs-code-dark" ]);

            options.set("codeBlockThemeMatchesApp", "false");
            expect(getEffectiveCodeBlockTheme()).toBe("default:monokai");
        } finally {
            window.glob.theme = theme;
        }
    });

    it("is blank until the options have loaded, whichever theme they name", () => {
        options.load({});
        expect(getEffectiveCodeBlockTheme()).toBe("");
        options.load({ codeBlockThemeMatchesApp: "true" });
        expect(getEffectiveCodeBlockTheme()).toBe("");
    });
});

describe("formatCodeBlocks", () => {
    it("shows the code blocks as previews, with what copies them and the inline code", async () => {
        const container = build(
            `<pre data-code-wrap-lines="true" data-code-line-numbers="false"`
            + ` data-code-tab-width="2" data-source-line="3">`
            + `<code class="language-text-x-python" data-trilium-block-id="b1">`
            + `def f():\n    return "&lt;a&gt;"</code></pre>`
            + `<pre><code class="language-text-x-later">x</code></pre>`
            + `<p><code>inline</code></p>`);
        const [ python, later ] = container.querySelectorAll<HTMLElement>("pre");
        await formatCodeBlocks(container);

        const code = getCode(python);
        expect(getColoredTokens(code)).toEqual(expect.arrayContaining([ "def", "\"<a>\"" ]));
        expect(code.textContent).toBe(PYTHON);
        expect(python.className).toBe("code-preview code-block-preview code-preview-wrap"
            + " code-preview-no-line-numbers");
        expect(python.dataset).toMatchObject({
            sourceLine: "3", codeThemeL: "vs-code-light", codeThemeD: "vs-code-dark"
        });
        expect(python.style.getPropertyValue("--code-preview-digits")).toBe("1");
        expect(code.className).toBe("language-text-x-python code-preview-content");
        expect(code.dataset.triliumBlockId).toBe("b1");
        expect(code.style.tabSize).toBe("2");

        // The options decide what the block leaves out, and an unknown language shows plain.
        expect(later.className).toBe("code-preview code-block-preview");
        expect(getCode(later).style.tabSize).toBe("4");
        expect(getColoredTokens(getCode(later))).toEqual([]);

        for (const pre of [ python, later ]) {
            pre.querySelector<HTMLElement>(":scope > button.copy-button")?.click();
        }
        container.querySelector<HTMLElement>("p > code.copyable-inline-code")?.click();
        expect(mocks.copyTextWithToast.mock.calls).toEqual([ [ PYTHON ], [ "x" ], [ "inline" ] ]);
    });

    it("gives the plain code the place of its preview at once, so that nothing moves", async () => {
        const container = build(
            `<pre data-code-wrap-lines="true"><code class="language-text-x-python">`
            + `${new Array(12).fill("x = 1").join("\n")}</code></pre>`
            + `<pre data-code-line-numbers="false" data-code-tab-width="2"><code>y</code></pre>`);
        const getLayout = () => [ ...container.querySelectorAll<HTMLElement>("pre") ]
            .map((pre) => {
                const code = getCode(pre);
                const digits = pre.style.getPropertyValue("--code-preview-digits");
                return [ pre.className, code.classList.length, digits, code.style.tabSize ];
            });

        const formatted = formatCodeBlocks(container);
        const layout = getLayout();
        expect(container.querySelector(".code-preview-line")).toBeNull();
        expect(layout).toEqual([
            [ "code-preview code-block-preview code-preview-wrap", 2, "2", "4" ],
            [ "code-preview code-block-preview code-preview-no-line-numbers", 1, "1", "2" ]
        ]);

        await formatted;
        expect(container.querySelectorAll(".code-preview-line")).toHaveLength(13);
        expect(getLayout()).toEqual(layout);
    });

    it("breaks the lines of code from a web page where it has a <br>", async () => {
        const container = build(
            `<pre><code class="language-text-x-python">x = 1<br>y = 2</code></pre>`);
        await formatCodeBlocks(container);

        expect(container.querySelectorAll(".code-preview-line")).toHaveLength(2);
        container.querySelector<HTMLElement>("button.copy-button")?.click();
        expect(mocks.copyTextWithToast.mock.calls).toEqual([ [ "x = 1\ny = 2" ] ]);
    });

    it("keeps the links and icons in code that no language colors", async () => {
        const link = `<a href="#root/a">a</a>`;
        const languages = [
            "text-x-python", "text-plain", "text-x-trilium-auto", "text-x-later",
            "text-x-trilium-log"
        ];
        const container = build(languages
            .map((language) => `<pre><code class="language-${language}">x = ${link}</code></pre>`)
            .join(""));
        await formatCodeBlocks(container);

        const [ python, ...uncolored ] = container.querySelectorAll<HTMLElement>("pre");
        expect(uncolored).toHaveLength(4);
        for (const pre of uncolored) {
            expect(getCode(pre).innerHTML).toBe(`x = ${link}`);
            expect(pre.className).toBe(
                "code-preview code-block-preview code-preview-no-line-numbers");
            expect(pre.dataset).toMatchObject({ codeThemeL: "vs-code-light" });
        }
        expect(python.querySelector("a")).toBeNull();
        expect(getColoredTokens(getCode(python))).toContain("x");
        expect(mocks.detectLanguage).not.toHaveBeenCalled();
    });

    it("leaves diagrams, embedded code notes and preformatted text alone", async () => {
        const html = `<pre><code class="language-mermaid">graph TD;</code></pre>`
            + `<pre class="code-preview"><code class="code-preview-content">note</code></pre>`
            + `<pre>text</pre>`;
        const container = build(html);
        await formatCodeBlocks(container);

        expect(container.innerHTML).toBe(html);
        expect(preview.render).not.toHaveBeenCalled();
    });

    it("prints the previews in the light theme, with nothing to copy them by", async () => {
        window.glob.device = "print";
        const container = build(`<pre><code class="language-text-x-python">x = 1</code></pre>`
            + `<p><code>inline</code></p>`);
        await formatCodeBlocks(container);

        expect(container.querySelector<HTMLElement>("pre.code-block-preview")?.dataset)
            .toMatchObject({ codeThemeT: "vs-code-light" });
        expect(container.querySelector("button, .copyable-inline-code")).toBeNull();
    });

    it("shows a block without a language plain, then in the one that it reads as", async () => {
        mocks.detectLanguage.mockReturnValueOnce("text-x-python").mockReturnValueOnce(null);
        const container = build(
            `<pre><code class="language-text-x-trilium-auto">x = 1</code></pre>`
            + `<pre><code class="language-js">lorem</code></pre>`);
        const codes = [ ...container.querySelectorAll<HTMLElement>("code") ];
        const mimesOf = (code: string) => preview.render.mock.calls
            .filter(([ source ]) => source === code).map(([ , mime ]) => mime);
        await formatCodeBlocks(container);

        expect(mimesOf("x = 1")).toEqual([ "text/plain", "text/x-python" ]);
        expect(getColoredTokens(codes[0])).toContain("1");
        expect(mimesOf("lorem")).toEqual([ "text/plain" ]);
        expect(codes[1].parentElement?.classList).toContain("code-block-preview");
    });

    it("detects no language in content that changes as it is typed", async () => {
        const container = build("<pre><code>x = 1</code></pre>");
        await formatCodeBlocks(container, true);

        expect(container.querySelector("pre.code-block-preview")).not.toBeNull();
        expect(mocks.detectLanguage).not.toHaveBeenCalled();
    });
});

describe("showCodeBlock", () => {
    it("shows other code in the same elements, without what the last preview set", async () => {
        const [ code ] = build("<pre><code>x = 1</code></pre>").querySelectorAll("code");
        const onShown = vi.fn();
        await showCodeBlock(code, {
            mime: "text/x-python", lines: { isWrapped: true, hasLineNumbers: false }, onShown
        });
        expect(code.parentElement?.className).toBe("code-preview code-block-preview"
            + " code-preview-wrap code-preview-no-line-numbers");

        options.set("codeBlockThemeMatchesApp", "false");
        code.textContent = Array.from({ length: 12 }, () => "y").join("\n");
        await showCodeBlock(code, { mime: "text/plain", onShown });

        const pre = code.parentElement;
        expect(pre?.className).toBe("code-preview code-block-preview");
        expect({ ...pre?.dataset }).toEqual({ codeThemeT: "monokai" });
        expect(pre?.style.getPropertyValue("--code-preview-digits")).toBe("2");
        expect(code.querySelectorAll(".code-preview-line")).toHaveLength(12);
        expect(onShown).toHaveBeenCalledTimes(2);
    });

    it("keeps the last code asked for, whichever preview is ready first", async () => {
        const [ code ] = build("<pre><code>old</code></pre>").querySelectorAll("code");
        let finishOld = () => {};
        preview.render.mockImplementationOnce(() => new Promise((resolve) => {
            finishOld = () => resolve(build(
                `<pre><code class="code-preview-content">old</code></pre>`).firstElementChild);
        }));
        const old = { mime: "text/plain", onShown: vi.fn() };
        const showsOld = showCodeBlock(code, old);
        await vi.waitFor(() => expect(preview.render).toHaveBeenCalledOnce());

        code.textContent = "new";
        await showCodeBlock(code, { mime: "text/plain" });
        finishOld();
        await showsOld;

        expect(code.textContent).toBe("new");
        expect(old.onShown).not.toHaveBeenCalled();
    });

    it("leaves code without a block as it is, and shows no preview that is empty", async () => {
        const loose = document.createElement("code");
        loose.textContent = "x";
        await showCodeBlock(loose, { mime: "text/plain" });
        expect(loose.outerHTML).toBe("<code>x</code>");

        const container = build("<pre><code>x</code></pre>");
        preview.render.mockResolvedValueOnce(document.createElement("pre"));
        await showCodeBlock(getCode(container), { mime: "text/plain" });
        expect(getCode(container).innerHTML).toBe("x");
    });
});

describe("refreshCodeBlocks", () => {
    it("shows the code blocks of the page again, as the options now set", async () => {
        const container = build(
            `<pre><code class="language-text-x-python">x = 1</code></pre>`
            + `<pre data-code-line-numbers="true"><code>y</code></pre>`);
        await formatCodeBlocks(container);
        const copied = container.cloneNode(true) as HTMLElement;
        document.body.append(copied);
        const copiedHtml = copied.innerHTML;

        options.set("codeBlockLineNumbers", "false");
        options.set("codeBlockTabWidth", "8");
        await refreshCodeBlocks();

        const [ python, plain ] = container.querySelectorAll<HTMLElement>("pre");
        expect(python.classList).toContain("code-preview-no-line-numbers");
        expect(getCode(python).style.tabSize).toBe("8");
        expect(getColoredTokens(getCode(python))).toContain("1");
        expect(plain.classList).not.toContain("code-preview-no-line-numbers");
        // Elements that `showCodeBlock()` did not fill, such as a copy of the page.
        expect(copied.innerHTML).toBe(copiedHtml);
    });

    it("ends with the last change, whichever preview is ready first", async () => {
        const container = build(`<pre><code class="language-text-x-python">x = 1</code></pre>`);
        await formatCodeBlocks(container);
        let finishFirst = () => {};
        preview.render.mockImplementationOnce(() => new Promise((resolve) => {
            finishFirst = () => resolve(build(
                `<pre data-code-theme-l="first"><code>x = 1</code></pre>`).firstElementChild);
        }));

        const first = refreshCodeBlocks();
        await refreshCodeBlocks();
        finishFirst();
        await first;
        expect(container.querySelector("pre")?.dataset.codeThemeL).toBe("vs-code-light");
    });
});

describe("copying", () => {
    it("copies a code block and inline code without a toast on a share page", () => {
        mocks.isShare = true;
        const container = build("<pre><code>block</code></pre><p><code>inline</code></p>");
        const [ block, inline ] = container.querySelectorAll<HTMLElement>("code");
        applyCopyToClipboardButton($(block));
        applyInlineCodeCopy($(inline));

        container.querySelector<HTMLElement>("pre > button.copy-button")?.click();
        inline.click();
        expect(mocks.copyText.mock.calls).toEqual([ [ "block" ], [ "inline" ] ]);
        expect(mocks.copyTextWithToast).not.toHaveBeenCalled();
    });
});

describe("the language of a code block", () => {
    it("is the saved one, else a detected one, else plain text", async () => {
        mocks.detectLanguage.mockReturnValueOnce("text-x-python").mockReturnValueOnce(null);
        expect(await getShownCodeLanguage("text-css", "a {}")).toBe("text-css");
        expect(mocks.detectLanguage).not.toHaveBeenCalled();
        expect(await getShownCodeLanguage("text-x-trilium-auto", "x = 1")).toBe("text-x-python");
        expect(await getShownCodeLanguage(null, "lorem")).toBe("text-plain");
    });

    it("is detected among those that a code block offers", async () => {
        mocks.detectLanguage.mockReturnValueOnce("text-x-python");
        expect(await detectCodeLanguage("print(1)")).toBe("text-x-python");

        const [ [ code, mimeTypes ] ] = mocks.detectLanguage.mock.calls;
        expect(code).toBe("print(1)");
        expect(mimeTypes.map(({ mime }) => mime)).toEqual([ "text/plain", "text/x-python" ]);
        expect(mocks.loadGrammars.mock.calls).toEqual([ [ mimeTypes ] ]);
    });

    it("is none for blank code, for which nothing loads", async () => {
        expect(await detectCodeLanguage(" \n ")).toBeNull();
        expect(mocks.loadGrammars).not.toHaveBeenCalled();
    });

    it("is read from the class of the element that names one", () => {
        const [ code ] = build(`<code class="a language-text-css b"></code>`).children;
        expect(extractLanguageFromClassList(code as HTMLElement)).toBe("text-css");
        expect(extractLanguageFromClassList(document.body)).toBeNull();
    });
});

/** Puts `html` on the page. */
function build(html: string) {
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);
    return container;
}

/** The `<code>` in `element`. */
function getCode(element: HTMLElement) {
    const code = element.querySelector<HTMLElement>("code");
    if (!code) throw new Error("Expected a <code>.");
    return code;
}

/** The texts in `code` that the theme gives a color of their own. */
function getColoredTokens(code: HTMLElement) {
    const tokens = code.querySelectorAll(".code-preview-line span");
    return [ ...tokens ].map((token) => token.textContent);
}
