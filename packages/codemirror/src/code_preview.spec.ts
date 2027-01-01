import {
    defaultHighlightStyle, type Language, StreamLanguage, type TagStyle
} from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { describe, expect, it, vi } from "vitest";

import {
    loadPreviewLanguage, loadPreviewTheme, type PreviewThemeSlot, renderCodePreview
} from "./code_preview.js";
import ColorThemes from "./color_themes.js";
import byMimeType from "./syntax_highlighting.js";

const parser = vi.hoisted(() => ({ isTimedOut: false }));
const TWO_THEME_CLASSES = /^l\d+ d\d+$/;

vi.mock("@codemirror/language", async (importOriginal) => {
    const original = await importOriginal<typeof import("@codemirror/language")>();
    return {
        ...original,
        ensureSyntaxTree: (...args: Parameters<typeof original.ensureSyntaxTree>) =>
            (parser.isTimedOut ? null : original.ensureSyntaxTree(...args))
    };
});

describe("renderCodePreview", () => {
    it("renders a line per source line, with the classes of every theme", async () => {
        const slots = await loadSlots();
        const language = await loadPreviewLanguage("text/javascript");
        const pre = parse(renderCodePreview("const a = \"<b>&\";\r\n\n/* x\ny */", {
            themes: slots, language, isWrapped: true
        }));

        expect(pre.className).toBe("code-preview code-preview-wrap");
        expect([ pre.dataset.codeThemeL, pre.dataset.codeThemeD ])
            .toEqual([ "vs-code-light", "vs-code-dark" ]);
        expect(pre.getAttribute("style")).toBe("--code-preview-digits: 1");
        expect(pre.textContent).toBe("const a = \"<b>&\";\n\n/* x\ny */");

        const lines = [ ...pre.querySelectorAll(".code-preview-line") ];
        expect(lines.map((line) => line.textContent))
            .toEqual([ "const a = \"<b>&\";", "", "/* x", "y */" ]);
        const keyword = lines[0].querySelector("span");
        expect(keyword?.textContent).toBe("const");
        expect(keyword?.className).toMatch(TWO_THEME_CLASSES);
        // A comment over two lines is split at the line break.
        expect(lines.slice(2).map((line) => line.querySelector("span")?.className)).toEqual([
            expect.stringMatching(TWO_THEME_CLASSES), expect.stringMatching(TWO_THEME_CLASSES)
        ]);
    });

    it("shows the code plain without a language, or once the parser runs out of time", async () => {
        const slots = await loadSlots();
        const code = Array.from({ length: 10 }, (_, index) => `x < ${index}`).join("\n");
        const language = await loadPreviewLanguage("text/javascript");
        const render = (previewLanguage: Language | null) => parse(renderCodePreview(code, {
            themes: slots, language: previewLanguage, isWrapped: false
        }));

        const plain = render(null);
        expect(plain.className).toBe("code-preview");
        expect(parse(renderCodePreview(code, {
            themes: slots, language: null, isWrapped: true, hasLineNumbers: false
        })).className).toBe("code-preview code-preview-wrap code-preview-no-line-numbers");
        expect(plain.getAttribute("style")).toBe("--code-preview-digits: 2");
        expect(plain.querySelectorAll(".code-preview-line span").length).toBe(0);
        expect(plain.querySelector(".code-preview-line")?.innerHTML).toBe("x &lt; 0");

        parser.isTimedOut = true;
        try {
            expect(render(language).querySelectorAll(".code-preview-line span").length).toBe(0);
        } finally {
            parser.isTimedOut = false;
        }
        expect(render(language).querySelectorAll(".code-preview-line span").length)
            .toBeGreaterThan(0);
    });

    it("shows the code plain when the parser of its language fails on it", async () => {
        const language = StreamLanguage.define({
            token: (stream) => {
                if (stream.skipTo("!")) throw new Error("Unexpected !");
                stream.skipToEnd();
                return "keyword";
            }
        });
        const themes = await loadSlots();
        const render = (code: string) =>
            parse(renderCodePreview(code, { themes, language, isWrapped: false }));

        expect(render("a\nb").querySelectorAll(".code-preview-line span").length).toBe(2);
        const failed = render("a\nb <c>!");
        expect(failed.textContent).toBe("a\nb <c>!");
        expect(failed.querySelectorAll(".code-preview-line").length).toBe(2);
        expect(failed.querySelectorAll(".code-preview-line span").length).toBe(0);
    });

    it("parses a line separator as a space, as some languages never end at one", async () => {
        const language = StreamLanguage.define({
            token: (stream) => {
                // The languages repeat this until they are at the end of the line.
                if (!stream.match(/^./)) throw new Error("This does not end.");
                return "string";
            }
        });
        const code = "a\u2028b\u2029c";
        const pre = parse(renderCodePreview(code, {
            themes: await loadSlots(), language, isWrapped: true
        }));

        expect(pre.textContent).toBe(code);
        expect(pre.querySelector(".code-preview-line span")?.textContent).toBe(code);
    });

    it("keeps an emoji in one piece when a token ends inside it", async () => {
        const language = StreamLanguage.define({
            token: (stream) => {
                stream.next();
                return [ null, "string", "keyword" ][stream.pos % 3];
            }
        });
        const code = "a\u{1F600}b\n\u{1F600}\u{1F680}";
        const pre = parse(renderCodePreview(code, {
            themes: await loadSlots(), language, isWrapped: true
        }));

        expect(pre.textContent).toBe(code);
        const pieces = [ ...pre.querySelectorAll(".code-preview-line span") ]
            .map((piece) => piece.textContent);
        expect(pieces.filter(Boolean))
            .toEqual([ "a", "b", "\u{1F600}", "\u{1F680}" ]);
    });

    it("gives no element to a token that every theme shows as plain text", async () => {
        const slot = (key: string, styles: TagStyle[]): PreviewThemeSlot =>
            ({ key, theme: { id: key, styles, colors: { foreground: "#000" } } });
        const quiet = slot("q", [
            { tag: tags.punctuation, color: "red" }, { tag: tags.paren, color: "#000" },
            { tag: tags.heading, color: "red" }, { tag: tags.strong, color: "#000" }
        ]);
        const loud = slot("p", [ { tag: tags.paren, color: "#000", fontWeight: "bold" } ]);
        const getTokens = async (mime: string, code: string, themes: PreviewThemeSlot[]) => {
            const language = await loadPreviewLanguage(mime);
            const pre = parse(renderCodePreview(code, { themes, language, isWrapped: false }));
            expect(pre.textContent).toBe(code);
            return [ ...pre.querySelectorAll(".code-preview-line span") ]
                .map((token) => [ token.textContent, token.className ]);
        };

        expect(await getTokens("text/javascript", "(a);", [ quiet ])).toEqual([ [ ";", "q0" ] ]);
        expect(await getTokens("text/javascript", "(a);", [ quiet, loud ]))
            .toEqual([ [ "(", "p0" ], [ ")", "p0" ], [ ";", "q0" ] ]);
        // Strong text in a heading takes back the plain color from the heading.
        expect(await getTokens("text/x-markdown", "# a **b**", [ quiet ]))
            .toEqual([ [ "# a ", "q2" ], [ "**b**", "q2 q3" ] ]);
    });

    it("highlights a long line up to 50,000 characters and shows the rest of it plain", async () => {
        const code = "let a = 1; ".repeat(6_000);
        const pre = parse(renderCodePreview(code, {
            themes: await loadSlots(), language: await loadPreviewLanguage("text/javascript"),
            isWrapped: false
        }));

        const line = pre.querySelector(".code-preview-line");
        expect(pre.querySelectorAll(".code-preview-line").length).toBe(1);
        expect(line?.textContent).toBe(code);
        // The 4,546th `1` starts at character 50,003, past the head.
        const numbers = [ ...line?.querySelectorAll("span") ?? [] ]
            .filter((span) => span.textContent === "1");
        expect(numbers.length).toBe(4_545);
    });

    it("highlights the first 500 lines and shows the lines after them plain", async () => {
        const code = Array.from({ length: 600 }, (_, index) => `x < "<i>${index}"`).join("\n");
        const pre = parse(renderCodePreview(code, {
            themes: await loadSlots(), language: await loadPreviewLanguage("text/javascript"),
            isWrapped: false
        }));

        const lines = [ ...pre.querySelectorAll(".code-preview-line") ];
        expect(lines.length).toBe(600);
        expect(pre.textContent).toBe(code);
        expect(pre.getAttribute("style")).toBe("--code-preview-digits: 3");
        expect(lines[499].querySelector("span")).not.toBeNull();
        expect(lines.slice(500).filter((line) => line.children.length > 0)).toEqual([]);
    });
});

describe("loading", () => {
    it("starts again after a theme or a language failed to load", async () => {
        const failOnce = <T>(load: () => Promise<T>) =>
            vi.fn(load).mockRejectedValueOnce(new Error("Offline."));
        const loadLua = byMimeType["text/x-lua"];
        if (!loadLua) throw new Error("Expected a language.");
        ColorThemes.push({
            id: "flaky", name: "Flaky", variant: "light", load: failOnce(async () => [])
        });
        byMimeType["text/x-lua"] = failOnce(loadLua);
        try {
            await expect(loadPreviewTheme("flaky")).rejects.toThrow("Offline.");
            await expect(loadPreviewLanguage("text/x-lua")).rejects.toThrow("Offline.");

            expect((await loadPreviewTheme("flaky")).id).toBe("flaky");
            expect((await loadPreviewLanguage("text/x-lua"))?.name).toBe("lua");
        } finally {
            ColorThemes.pop();
            byMimeType["text/x-lua"] = loadLua;
        }
    });
});

describe("loadPreviewTheme", () => {
    it("reads the colors of every code note theme", async () => {
        for (const { id } of ColorThemes) {
            const theme = await loadPreviewTheme(id);
            expect(theme.id).toBe(id);
            expect(theme.styles.length).toBeGreaterThan(0);
            expect(theme.colors).toMatchObject({
                background: expect.any(String),
                foreground: expect.any(String),
                gutterBackground: expect.any(String),
                gutterForeground: expect.any(String)
            });
        }
        const cached = loadPreviewTheme("vs-code-light");
        expect(loadPreviewTheme("vs-code-light")).toBe(cached);
    });

    it("falls back to the default highlight style for an unknown theme", async () => {
        const theme = await loadPreviewTheme("missing");
        expect(theme).toEqual({ id: "default", styles: defaultHighlightStyle.specs, colors: {} });
    });
});

describe("loadPreviewLanguage", () => {
    it("loads the language of a MIME type once", async () => {
        const python = loadPreviewLanguage("text/x-python");
        expect(loadPreviewLanguage("text/x-python")).toBe(python);
        expect((await python)?.name).toBe("python");

        const names = await Promise.all([ "text/css", "application/json", "image/svg+xml" ]
            .map(async (mime) => (await loadPreviewLanguage(mime))?.name));
        expect(names).toEqual([ "css", "json", "xml" ]);
    });

    it("has no language for plain text, the backend log or an unknown MIME type", async () => {
        const results: (Language | null)[] = [];
        for (const mime of [ "text/plain", "text/x-trilium-log", "application/x-unknown" ]) {
            results.push(await loadPreviewLanguage(mime));
        }
        expect(results).toEqual([ null, null, null ]);
    });
});

async function loadSlots(): Promise<PreviewThemeSlot[]> {
    const [ light, dark ] = await Promise.all([
        loadPreviewTheme("vs-code-light"), loadPreviewTheme("vs-code-dark")
    ]);
    return [ { theme: light, key: "l" }, { theme: dark, key: "d" } ];
}

function parse(html: string) {
    const template = document.createElement("template");
    template.innerHTML = html;
    const pre = template.content.firstElementChild;
    if (!(pre instanceof HTMLPreElement)) throw new Error("No <pre> in the preview.");
    return pre;
}
