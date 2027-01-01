import type { OptionNames } from "@triliumnext/commons";
import { HTMLElement } from "node-html-parser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getLog } from "../log.js";
import options from "../options.js";
import { highlightCodeBlocks } from "./highlight_code_blocks.js";

/** Code that is detected as Python. */
const PYTHON = "import os\n\ndef main():\n    print(os.getcwd())";

describe("highlightCodeBlocks", () => {
    beforeEach(() => {
        mockOptions({});
        // The limit of the time does not depend on the computer.
        vi.spyOn(performance, "now").mockReturnValue(0);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("colors the code, and keeps its text and the attributes of its elements", async () => {
        const block = `<pre style="margin-left:40px;"><code class="language-text-x-python" id="a">`
            + `def total(prices):\n    return sum(prices)  # "all" &lt;of&gt; them</code></pre>`;

        const { html, css } = await highlightCodeBlocks(`<p>a</p>${block}<p>z</p>`);

        const keyword = /<span class="(t\d+)">def<\/span>/.exec(html)?.[1];
        const scope = `.code-preview[data-code-theme-t="vs-code-light"]`;
        expect(css).toContain(`${scope} .${keyword} { color: #0756d7;`);
        expect(html).toContain(`<p>a</p><pre style="margin-left:40px;"><code `
            + `class="language-text-x-python" id="a"><span class="code-preview" `
            + `data-code-theme-t="vs-code-light">`);
        expect(html).toMatch(/<\/pre><p>z<\/p>$/);
        expect(readText(html)).toBe(readText(`<p>a</p>${block}<p>z</p>`));
    });

    it("uses the light theme that code blocks have, or else VS Code Light", async () => {
        const readTheme = async (values: Parameters<typeof mockOptions>[0]) => {
            mockOptions(values);
            const { css } = await highlightCodeBlocks(python("def a(): pass"));
            return /data-code-theme-t="([^"]+)"/.exec(css)?.[1];
        };

        expect(await readTheme({ codeBlockThemeLight: "default:github-light" }))
            .toBe("github-light");
        // With one theme for the light and the dark app, the option of the light one is not used.
        const single = { codeBlockThemeMatchesApp: "false", codeBlockThemeLight: "default:nord" };
        expect(await readTheme({ ...single, codeBlockTheme: "default:solarized-light" }))
            .toBe("solarized-light");
        expect(await readTheme({ ...single, codeBlockTheme: "default:monokai" }))
            .toBe("vs-code-light");
        expect(await readTheme({ codeBlockThemeLight: "default:gone" })).toBe("vs-code-light");
        expect(await readTheme({ codeBlockThemeLight: null })).toBe("vs-code-light");
    });

    it("detects the language of a block without one, among the enabled languages", async () => {
        const block = `<pre><code>${PYTHON}</code></pre>`;
        const automatic = `<pre><code class="language-text-x-trilium-auto">${PYTHON}</code></pre>`;
        const foreign = `<pre><code class="language-py">${PYTHON}</code></pre>`;

        for (const html of [ block, automatic, foreign ]) {
            const highlighted = await highlightCodeBlocks(html);
            expect(highlighted.html).toMatch(/<span class="t\d+">def<\/span>/);
        }

        mockOptions({ codeNotesMimeTypes: "[]" });
        expect(await highlightCodeBlocks(block)).toEqual({ html: block, css: "" });
        const labeled = `<pre><code class="hljs language-text-x-python">${PYTHON}</code></pre>`;
        expect((await highlightCodeBlocks(labeled)).css).not.toBe("");
    });

    it("colors each block on its own, and leaves what is not code of a language", async () => {
        const untouched = [
            `<pre><code class="language-text-plain"><a href="//a.com">a</a><br>b</code></pre>`,
            `<pre><code class="language-text-x-from-the-future">${PYTHON}</code></pre>`,
            `<pre><code class="language-mermaid">${PYTHON}</code></pre>`,
            `<pre>${PYTHON}</pre>`,
            `<pre><b>${PYTHON}</b></pre>`,
            `<pre><b><code>${PYTHON}</code></b></pre>`,
            python("()"), python(""),
            `<pre>1 <code class="language-text-x-python">def a(): pass</code></pre>`,
            `<pre><code class="language-text-x-python">def a(): pass</code> 1</pre>`,
            `<pre><code>${PYTHON}</code>\n<code>${PYTHON}</code></pre>`,
            `<p><code>${PYTHON}</code></p>`
        ].join("");

        expect(await highlightCodeBlocks(untouched)).toEqual({ html: untouched, css: "" });

        const write = vi.spyOn(HTMLElement.prototype, "innerHTML", "set");
        const { html } = await highlightCodeBlocks(`${untouched}<PRE title="a > b">\n`
            + `<CODE title="a > b" CLASS="hljs language-text-x-python">def a():\r\n    pass</CODE>`
            + `\n</PRE><pre><code class="language-application-json">{ "b": null }</code></pre>`);
        expect(html.startsWith(untouched)).toBe(true);
        expect(readText(html.slice(untouched.length)))
            .toBe(`\ndef a():\n    pass\n{ "b": null }`);
        for (const token of [ "pass", "null" ]) {
            expect(html).toMatch(new RegExp(`<span class="t\\d+">${token}</span>`));
        }
        expect(write).toHaveBeenCalledTimes(2);
    });

    it("keeps line breaks and the text of links, and drops images", async () => {
        const { html } = await highlightCodeBlocks(python(`def a():<br />    <a `
            + `class="reference-link" href="#root/b">b</a>()<img src="c.png" style="width:1px" />\n`
            + `    <a href="https://example.com" target="_blank" rel="noopener" title="x > y">`
            + "c<br>d\r</a>\n# e"));
        expect(html).toMatch(/<span class="t\d+">def<\/span>/);
        expect(html.replace(/<\/?span[^>]*>/g, ""))
            .toBe(python("def a():<br>    b()\n    c<br>d\n\n# e"));
    });

    it("leaves code with other markup, and code without colors", async () => {
        const untouched = [
            `<span style="display:none">b</span>`, `<b>b</b>`, `<script>b</script>`,
            `<template>b</template>`, `<!-- b -->`, `b < c`, `b</b>`, `<span hidden>b`,
            `b<br hidden>`, `b<br class="Apple-interchange-newline">`, `b&#10;c`, `b&#13;c`,
            // A link can also be a target, hide its text, or make a footnote.
            `<a name="b"></a>`, `<a href="//c.com" id="b">b</a>`, `<a href="//c.com" hidden>b</a>`,
            `<a href="//c.com" style="visibility:hidden">b</a>`, `<a href="//c.com" hidden>b`,
            `<a hidden>b<a hidden>b`, `<a class="ql-ui" href="//c.com">b</a>`,
            `<a data-latex="x" href="//c.com">b</a>`, `<a href="#fn1">1</a>`,
            `<a href="//c.com">b<i hidden>c</i></a>`,
            `<a href=" #fn1">1</a>`, `<a href="&#35;fn1">1</a>`, `<a href="#root1">1</a>`, `b</a>`,
            `<img id="b" src="c.png">`, `<img data-latex="x" src="c.png">`,
            // The parser reads some entities without a semicolon wrong.
            `"?b=1&eta=2"`, `&b`, `<a href="//c.com">&eta=2</a>`,
            // Without its line break, this is an image.
            `<img<br> src="c.png">`, `<i<br>mg src="c.png">`, `<a<br> href="//c.com">b</a>`,
            `<img<img src="c.png"> src="c.png">`, `<img title="\n" src="c.png">&#10;`
        ].map((markup) => python(`def a(): ${markup}`)).concat(
            `<pre><code class="language-application-json"><a href="//c.com">{}</a></code></pre>`,
            `<a href="//c.com">${python("def a(): pass")}</a>`,
            // The link can go to an element of the note.
            ...[ `<p id="root/b">`, `<p ID='root&#47;b'>`, `<p title=">" id=ro&#1;ot&sol;b>`,
                `<p><a name="root/b"></a>`, `<pre><b id="root/b"></b></pre><p>`,
                `<noscript><a id="root/b"></a></noscript><p>`
            ].map((target) => `${python(`def a(): <a href="#root/b">b</a>`)}${target}c</p>`)
        );
        for (const html of untouched) {
            expect(await highlightCodeBlocks(html)).toEqual({ html, css: "" });
        }

        // Without a link to a note in code, no ID matters, and other IDs and texts never do.
        const link = python(`def a(): <a href="#root/b">b</a>`);
        for (const html of [
            `<p id="root/b">c</p>${python("def a(): pass")}`,
            `<p id="a/b">c</p>${link}`, `<p><a href="//c.com?id=1">c.com?id=1</a></p>${link}`
        ]) {
            expect((await highlightCodeBlocks(html)).css).not.toBe("");
        }
    });

    it("leaves code with a style for capital letters, and code in footnotes", async () => {
        const code = `<code class="language-text-x-python">def a(): pass</code>`;
        const style = `style="text-transform:capitalize"`;
        const untouched = [
            `<div ${style}><p>b</p><pre>${code}</pre></div>`, `<pre ${style}>${code}</pre>`,
            `<pre>${code.replace(" ", ` ${style} `)}</pre>`,
            `<div title=">" STYLE='Text-Transform : /**/ lowercase'><pre>${code}</pre></div>`,
            `<div style="text&#45;transform:&#99;apitalize"><pre>${code}</pre></div>`,
            // `htmlToContent()` converts a footnote once for each link to it.
            `<ol class="footnote-section footnotes"><li><pre>${code}</pre></li></ol>`,
            `<aside role="doc-footnote"><pre>${code}</pre></aside>`
        ].join("");

        const { html } = await highlightCodeBlocks(`${untouched}<pre>${code}</pre>`);
        expect(html.startsWith(untouched)).toBe(true);
        expect(html.slice(untouched.length)).toMatch(/<span class="t\d+">def<\/span>/);
    });

    it("colors the forms of a block that imports of HTML and scripts write", async () => {
        for (const html of [
            `<pre>a<wbr></wbr>b<wbr class="c"></wbr></pre>${python("def a(): pass")}`,
            `<pre><code class="language-text-x-python" data-line>def a(): pass</code></pre>`,
            `<pre><code class='language-text-x-python' title='"'>def a(): pass</code></pre>`,
            python("def a(): return b &amp;&amp; &quot;c&nbsp;&#39;&apos;&quot; &lt;&gt; &#xe9; &"),
            python(`def a(): "&<img src="c.png">eta=2&<a href="//c.com">eta=2</a>"`)
        ]) {
            const highlighted = await highlightCodeBlocks(html);
            expect(highlighted.html).toMatch(/<span class="t\d+">def<\/span>/);
        }
    });

    it("leaves a note with a stylesheet or with HTML that the parser repairs", async () => {
        const code = python("def a(): pass");
        const text = `<p><a href="//a.com/#str.capitalize">text-transform: capitalize</a></p>`;
        expect((await highlightCodeBlocks(text + code)).css).not.toBe("");
        for (const html of [
            `<style>p::after { content: "<pre>"; } code span { display: none; }</style>${code}`,
            `${code}<pre><STYLE>span { display: none; }</STYLE></pre>`,
            `<p>Text<b></p>${code}`,
            // The end of a `<pre>` does not end these.
            `<pre><a hidden>Text</pre>${code}`, `<pre><a hidden>Text<a hidden>Text</pre>${code}`,
            `<pre><!-- Text</pre>${code}`, `<pre><xmp></pre>${code}`,
            `<pre><xmp></x</wbr>mp></pre>${code}`
        ]) {
            expect(await highlightCodeBlocks(html)).toEqual({ html, css: "" });
        }
    });

    it("limits the tokens of a note, and the end of a long block", async () => {
        const countBlocks = (html: string) => html.split("code-preview").length - 1;
        const blocks = python(`def a(b, c): return 1 + 2`).repeat(3000);
        const { html, css } = await highlightCodeBlocks(blocks);
        expect(countTokens(html)).toBeGreaterThan(4800);
        expect(countTokens(html)).toBeLessThanOrEqual(5000);
        // After the last colored block, the others are as before.
        const plain = python(`def a(b, c): return 1 + 2`);
        expect(css).toBe((await highlightCodeBlocks(plain)).css);
        expect(html.endsWith(plain.repeat(3000 - countBlocks(html)))).toBe(true);
        expect(readText(html)).toBe(readText(blocks));

        // A block with too many tokens stays plain, and a smaller one after it can have colors.
        const dense = python(`${"1 + ".repeat(20)}1\n`.repeat(490));
        const mixed = await highlightCodeBlocks(dense + plain);
        expect(mixed.html.startsWith(dense)).toBe(true);
        expect(countBlocks(mixed.html)).toBe(1);
        // Many of them end the coloring, so the language of the last block is not detected.
        const tooMuch = `${dense.repeat(10)}${plain}<pre><code>${PYTHON}</code></pre>`;
        expect(await highlightCodeBlocks(tooMuch)).toEqual({ html: tooMuch, css: "" });
        expect(options.getOption).not.toHaveBeenCalled();

        const lines = "a = 1\n".repeat(5000);
        const long = await highlightCodeBlocks(python(lines));
        expect(readText(long.html)).toBe(lines);
        expect(countTokens(long.html)).toBe(countTokens(
            (await highlightCodeBlocks(python("a = 1\n".repeat(500)))).html));
    });

    it("leaves long lines and code that does not parse", async () => {
        const last = python("def a(): pass");
        // The mode of the second language throws on this word.
        for (const untouched of [
            python(`a = 1\nb = "${"b".repeat(1995)}"`),
            `<pre><code class="language-text-x-gas">constructor</code></pre>`
        ]) {
            const { html } = await highlightCodeBlocks(untouched + last);
            expect(html.startsWith(untouched)).toBe(true);
            expect(html.endsWith(last)).toBe(false);
        }

        const longest = await highlightCodeBlocks(python(`b = "${"b".repeat(1994)}"`));
        expect(longest.css).not.toBe("");
    });

    it("limits the time of a note, and lets other requests run meanwhile", async () => {
        const block = `<pre><code>${PYTHON}</code></pre>`;
        // Loading the highlighter for the first time reads the time too.
        await highlightCodeBlocks(block);
        vi.mocked(options.getOption).mockClear();

        let time = 0;
        vi.mocked(performance.now).mockImplementation(() => time += 500);
        const timer = vi.spyOn(globalThis, "setTimeout");
        const { html } = await highlightCodeBlocks(block.repeat(10));

        // Each block reads the time three times: twice for a pause, and for the limit.
        expect(html.split("<pre>").slice(1).map((pre) => pre.includes("code-preview")))
            .toEqual([ true, true, true, false, false, false, false, false, false, false ]);
        expect(html.endsWith(block.repeat(7))).toBe(true);
        expect(timer).toHaveBeenCalledTimes(4);
        // The languages to detect are read once.
        expect(options.getOption).toHaveBeenCalledTimes(1);
    });

    it("does nothing without code blocks, and leaves them plain when it fails", async () => {
        const error = vi.spyOn(getLog(), "error").mockImplementation(() => {});
        const plain = `<p>No code<!-- here --></p>`;
        expect(await highlightCodeBlocks(plain)).toEqual({ html: plain, css: "" });
        expect(error).not.toHaveBeenCalled();

        mockOptions({ codeNotesMimeTypes: "not JSON" });
        const html = `${python("def a")}<pre><code>${PYTHON}</code></pre>`;
        expect(await highlightCodeBlocks(html)).toEqual({ html, css: "" });
        expect(error).toHaveBeenCalledWith(expect.stringMatching(/^Unable to color/));
    });
});

function python(code: string) {
    return `<pre><code class="language-text-x-python">${code}</code></pre>`;
}

function countTokens(html: string) {
    return html.split(`<span class="t`).length - 1;
}

/** Gives the options of the colors their default values, or those in `values`. */
function mockOptions(values: Partial<Record<OptionNames, string | null>>) {
    const defaults: Partial<Record<OptionNames, string | null>> = {
        codeBlockThemeMatchesApp: "true",
        codeBlockThemeLight: "default:vs-code-light",
        codeNotesMimeTypes: JSON.stringify([ "text/x-python", "application/json" ]),
        ...values
    };
    vi.spyOn(options, "getOptionOrNull").mockImplementation((name) => defaults[name] ?? null);
    vi.spyOn(options, "getOption").mockImplementation((name) => defaults[name] ?? "");
}

/** The text of `html`, with its line breaks. */
function readText(html: string) {
    const entities: Record<string, string> = { lt: "<", gt: ">", quot: "\"", amp: "&" };
    const texts = html.matchAll(/<(?:"[^"]*"|[^">])*>|([^<]+)/g);
    return Array.from(texts, ([ , text = "" ]) => text).join("").replace(/\r\n/g, "\n")
        .replace(/&(\w+);/g, (_, name) => entities[name]);
}
