import { strFromU8, unzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";

import becca from "../../becca/becca.js";
import type BAttachment from "../../becca/entities/battachment.js";
import type BNote from "../../becca/entities/bnote.js";
import { buildNote } from "../../test/becca_easy_mocking.js";
import { getLog } from "../log.js";
import { prepareHtml, renderTextNoteToDocx, resolveImage } from "./docx.js";

/** A 1×1 PNG. */
const PNG = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0,
    31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 218, 99, 252, 207, 192, 80, 15, 0, 4, 133, 1, 128,
    132, 169, 140, 33, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130
]);

const FEEDBACK_HTML = `<h2>Feedback</h2>`
    + `<p>Overall: <span style="color:hsl(120, 75%, 30%);--tn-color:hsl(120, 75%, 30%);"><strong>strong quarter</strong></span>,`
    + ` see <a class="reference-link" href="#root/abc">Goals</a> and <a href="https://example.com">the wiki</a>.</p>`
    + `<figure class="table" style="width:100%;"><table><colgroup><col style="width:30%;"><col style="width:70%;"></colgroup>`
    + `<thead><tr><th>Area</th><th>Notes</th></tr></thead><tbody>`
    + `<tr><td style="background-color:hsl(210, 75%, 85%);--tn-background:hsl(210, 75%, 85%);">Strengths</td>`
    + `<td><ul><li data-list-item-id="e1">Ownership</li></ul></td></tr>`
    + `<tr><td style="border-bottom:3px dashed hsl(0, 75%, 60%);">Improve</td>`
    + `<td><img src="api/attachments/att1/image/chart.png"></td></tr>`
    + `</tbody></table></figure>`;

describe("prepareHtml", () => {
    it("unwraps links to other notes and drops editor bookkeeping, keeping the text", () => {
        const html = prepareHtml(`<p><a class="reference-link" href="#root/abc">Goals</a> <a href="#root/x/y">Plan</a>`
            + ` <a href="https://example.com">Site</a></p><ul><li data-list-item-id="e1">Item</li></ul>`);

        expect(html).toBe(`<p>Goals Plan <a href="https://example.com">Site</a></p><ul><li>Item</li></ul>`);
    });

    it("moves the figure's width to the table and the column widths to the first row", () => {
        const html = prepareHtml(`<figure class="table" style="width:80%;"><table>`
            + `<colgroup><col style="width:20%;"><col style="width:30%;"><col style="width:50%;"></colgroup>`
            + `<tbody><tr><td colspan="2">a</td><td style="width:40%">b</td></tr><tr><td>c</td><td>d</td><td>e</td></tr>`
            + `</tbody></table></figure>`, 10000);

        expect(html).toContain(`<table style="width:400pt;">`);
        expect(html).toContain(`<td colspan="2" style="width:50%;">a</td>`);
        expect(html).toContain(`<td style="width:40%">b</td>`);
        expect(html).toContain(`<td>c</td>`);
    });

    it("gives a table without a width the text's, and leaves one in a cell relative to it", () => {
        const html = prepareHtml(`<figure class="table"><table><tbody><tr><td>`
            + `<figure class="table" style="width:50%;"><table><tbody><tr><td>a</td></tr>`
            + `</tbody></table></figure></td></tr></tbody></table></figure>`, 10000);

        expect(html).toMatch(/^<figure class="table"><table style="width:500pt;">/);
        expect(html).toContain(`<figure class="table" style="width:50%;"><table style="width:50%;">`);
    });

    it("leaves the widths it cannot place as they are", () => {
        const html = prepareHtml(`<table style="width:300px"><tr><td>a</td></tr></table>`
            + `<figure class="table" style="width:50%"><table style="border:none">`
            + `<colgroup><col><col style="width:60%;"></colgroup><tr> <td>b</td><th>c</th></tr></table></figure>`
            + `<table><tr><td><figure class="table" style="width:40%"><table style="width:30%"><tr><td>d</td></tr></table>`
            + `</figure><table><tr><td>e</td></tr></table></td></tr></table>`, 10000);

        expect(html).toBe(`<table style="width:300px"><tr><td>a</td></tr></table>`
            + `<figure class="table" style="width:50%"><table style="border:none;width:250pt;">`
            + `<colgroup><col><col style="width:60%;"></colgroup><tr> <td>b</td><th style="width:60%;">c</th></tr></table></figure>`
            + `<table style="width:500pt;"><tr><td><figure class="table" style="width:40%"><table style="width:30%"><tr><td>d</td></tr></table>`
            + `</figure><table><tr><td>e</td></tr></table></td></tr></table>`);
    });
});

describe("renderTextNoteToDocx", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("keeps the colors, borders, column widths and images of a table", async () => {
        vi.spyOn(becca, "getAttachment").mockReturnValue({
            mime: "image/png",
            isContentAvailable: () => true,
            getContent: () => PNG
        } as unknown as BAttachment);
        const note = buildNote({ type: "text", title: "Feedback" });

        const files = unzipSync(await renderTextNoteToDocx(note, FEEDBACK_HTML));
        const xml = strFromU8(files["word/document.xml"]);

        expect(xml).toContain(`<w:pStyle w:val="Heading2"/>`);
        expect(xml).toMatch(/<w:color w:val="138613"\/>/);
        expect(xml).toContain(`w:fill="BCD9F5"`);
        expect(xml).toContain(`w:fill="F2F2F2"`);
        expect(xml).toMatch(/<w:bottom w:val="dashed" w:color="E64C4C"/);
        expect(xml).toMatch(/<w:gridCol w:w="(\d+)"\/><w:gridCol w:w="(\d+)"\/>/);
        const [ first, second ] = [ ...xml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g) ].map((match) => Number(match[1]));
        expect(second / first).toBeCloseTo(70 / 30, 1);
        expect(xml).toContain("<w:numPr>");
        expect(xml).not.toContain("root_abc");
        expect(xml).toContain("Goals");
        expect(Object.keys(files).some((path) => path.startsWith("word/media/"))).toBe(true);
        expect(strFromU8(files["docProps/core.xml"])).toContain("<dc:title>Feedback</dc:title>");
    });

    it("writes Word's defaults, bold headings, the editor's font sizes and its page breaks", async () => {
        const note = buildNote({ type: "text", title: "Styles" });
        const files = unzipSync(await renderTextNoteToDocx(note, `<h2>Heading</h2>`
            + `<p><span class="text-huge">Huge</span> <span class="text-small">small</span></p>`
            + `<figure class="table"><table><tbody><tr><td><p>Cell</p></td></tr></tbody></table></figure>`
            + `<div class="page-break" style="page-break-after:always;"><span style="display:none;">&nbsp;</span></div>`
            + `<p>Next page</p>`));
        const styles = strFromU8(files["word/styles.xml"]);
        const xml = strFromU8(files["word/document.xml"]);

        const defaults = styles.match(/<w:docDefaults>.*?<\/w:docDefaults>/s)?.[0];
        expect(defaults).toMatch(/<w:sz w:val="22"\/>/);
        expect(defaults).toMatch(/<w:spacing w:after="160" w:line="276"\/>/);
        const heading = styles.match(/<w:style [^>]*w:styleId="Heading2".*?<\/w:style>/s)?.[0];
        expect(heading).toContain("<w:b/>");
        expect(heading).not.toContain("2E74B5");
        expect(xml).toMatch(/<w:sz w:val="40"\/>.*Huge/s);
        expect(xml).toMatch(/<w:sz w:val="19"\/>.*small/s);
        expect(xml).toMatch(/<w:pStyle w:val="TableText"\/>.*Cell/s);
        expect(xml).toMatch(/<w:pageBreakBefore\/>.*Next page/s);
        expect(styles).toMatch(/<w:style [^>]*w:styleId="TableText">.*<w:spacing w:after="0"\/>/s);
    });

    it("sets code in Consolas, and the text around it in the font of the document", async () => {
        const note = buildNote({ type: "text", title: "Fonts" });

        const xml = await renderXml(note, `<p>Text <code>inline</code>, <kbd>Ctrl</kbd>, `
            + `<samp>output</samp></p><pre>preformatted</pre>`
            + `<pre><code class="language-text-plain">block</code></pre>`);

        for (const text of [ "inline", "Ctrl", "output", "preformatted", "block" ]) {
            expect(runOf(xml, text)).toContain(`w:ascii="Consolas"`);
        }
        expect(runOf(xml, "Text ")).toBeDefined();
        expect(runOf(xml, "Text ")).not.toContain("<w:rFonts");
        expect(xml).not.toContain("Courier New");
    });

    it("colors the code blocks, with their fonts, colors and bookmarks", async () => {
        const note = buildNote({ type: "text", title: "Code" });

        const xml = await renderXml(note, `<p><a href="#snippet">Jump</a></p><ul><li><p>Item</p>`
            + `<pre><code class="language-text-x-python" id="snippet" style="font-size:15pt;`
            + `font-family:Menlo;color:#663399">def f(a):\n\t# why\n\tpass</code></pre>`
            + `</li></ul>`);

        const font = `w:ascii="Menlo".*<w:color w:val="`;
        expect(runOf(xml, "def")).toMatch(new RegExp(`${font}0756D7"/>.*<w:sz w:val="30"/>`));
        expect(runOf(xml, "def")).toContain("<w:b/>");
        expect(runOf(xml, "# why")).toMatch(new RegExp(`${font}0F6F0D"/>.*<w:sz w:val="30"/>`));
        expect(runOf(xml, "(")).toMatch(new RegExp(`${font}663399"/>.*<w:sz w:val="30"/>`));
        expect(xml.match(/<w:tab\/>/g)).toHaveLength(2);
        expect(xml).toContain(`w:anchor="snippet"`);
        expect(xml).toMatch(/<w:bookmarkStart [^>]*w:name="snippet"/);
    });

    it("hides hidden text in code, keeps the text of its links, and drops its images", async () => {
        vi.spyOn(becca, "getAttachment").mockReturnValue({
            mime: "image/png", isContentAvailable: () => true, getContent: () => PNG
        } as unknown as BAttachment);
        const note = buildNote({ type: "text", title: "Markup" });
        const python = (code: string) => renderXml(note,
            `<pre><code class="language-text-x-python">def a(): ${code}</code></pre>`);

        const hidden = await python(`b<span style="display:none">SECRET</span>`);
        expect(hidden).toContain("def a(): b</w:t>");
        expect(hidden).not.toContain("SECRET");
        expect(hidden).not.toContain("<w:color");

        const link = await python(`<a href="https://example.com">b</a>()`);
        expect(runOf(link, "def")).toContain("<w:color");
        expect(runOf(link, "b")).toBeDefined();
        expect(link).not.toContain("<w:hyperlink");

        const image = await python(`b<img src="api/attachments/att1/image/chart.png">`);
        expect(runOf(image, "def")).toContain("<w:color");
        expect(image).not.toContain("<w:drawing");
    });

    it("keeps the line breaks and the footnotes of code", async () => {
        const note = buildNote({ type: "text", title: "Structure" });
        const python = (code: string, style = "") => `<pre><code class="language-text-x-python"`
            + `${style}>def a(): b${code}</code></pre>`;

        const lines = await renderXml(note, python("<br>  c = 1"));
        expect(runOf(lines, "def")).toContain("<w:color");
        expect(textOf(lines)).toBe("def a(): b\n  c = 1");

        const collapsed = await renderXml(note,
            python("<br>  c\n  = 1", ` style="white-space:normal"`));
        expect(runOf(collapsed, "def")).toContain("<w:color");
        expect(textOf(collapsed)).toBe("def a(): b\nc = 1");

        const hidden = await renderXml(note, python("<br hidden>  c = 1"));
        expect(textOf(hidden)).toBe("def a(): b  c = 1");

        // The last two IDs read like the path of a note.
        for (const id of [ "fn1", "root/fn1", "root&#47;fn1" ]) {
            const link = `<a href="#${id.replace("&#47;", "/")}">1</a>`;
            const files = unzipSync(await renderTextNoteToDocx(note, `${python(link)}<p>After</p>`
                + `<aside role="doc-footnote" id="${id}"><p>The note</p></aside>`));
            const document = strFromU8(files["word/document.xml"]);
            expect(document.match(/<w:footnoteReference /g)).toHaveLength(1);
            expect(textOf(document)).toBe("def a(): bAfter");
            expect(textOf(strFromU8(files["word/footnotes.xml"]))).toContain("The note");
        }
    });

    it("leaves the text around links and images in code as it is", async () => {
        const image = `<img src="api/attachments/att1/image/a.png">`;
        vi.spyOn(becca, "getAttachment").mockReturnValue({
            mime: "image/png", isContentAvailable: () => true, getContent: () => PNG
        } as unknown as BAttachment);
        const note = buildNote({ type: "text", title: "Text" });
        const python = (code: string) => renderXml(note,
            `<pre><code class="language-text-x-python">${code}</code></pre>`);

        for (const [ code, text ] of [
            [ `return "&<a href="https://example.com">#65;</a>"`, `return "&#65;"` ],
            [ `return "&${image}lt;"`, `return "&lt;"` ],
            [ `return "&amp;<a href="https://example.com">#65;</a>"`, `return "&#65;"` ]
        ]) {
            const xml = await python(code);
            expect(xml).toContain("<w:color");
            expect(unescapeXml(textOf(xml))).toBe(text);
        }

        // As with an image that cannot be loaded, a last line that only has an image goes with it.
        expect(textOf(await python(`def a():\n${image}\n    b\n${image}`)))
            .toBe("def a():\n\n    b");
        expect(textOf(await python(`def a():<br>${image}`))).toBe("def a():");
    });

    it("keeps the capital letters of code", async () => {
        const note = buildNote({ type: "text", title: "Capitals" });
        for (const [ style, code, text ] of [
            [ "text-transform:&#99;apitalize", `{"a":true}`, `{"a":true}` ],
            [ "text-transform:/**/capitalize", `{"a":true}`, `{"a":true}` ],
            [ "text-transform:lowercase", `x = "Σ" + ΑΣ.Α`, `x = "σ" + ασ.α` ]
        ]) {
            const xml = await renderXml(note, `<pre><code class="language-`
                + `${style.endsWith("lowercase") ? "text-x-python" : "application-json"}" `
                + `style="${style}">${code}</code></pre>`);
            expect(unescapeXml(textOf(xml))).toBe(text);
        }
    });

    it("keeps the text of a note whose stylesheet has angle brackets", async () => {
        const note = buildNote({ type: "text", title: "Stylesheet" });
        for (const language of [ "text-plain", "text-x-python" ]) {
            const xml = await renderXml(note, `<style>p::after { content: "<pre>"; }</style>`
                + `<p>Before</p><pre><code class="language-${language}">def a(): pass</code></pre>`
                + `<p>After</p>`);
            expect(xml).toMatch(/Before.*def a\(\): pass.*After/s);
        }
    });

    it("logs what Word cannot hold, and leaves it out", async () => {
        const info = vi.spyOn(getLog(), "info");
        const note = buildNote({ type: "text", title: "Embed" });

        const files = unzipSync(await renderTextNoteToDocx(note, `<p>Before</p><iframe src="https://example.com"></iframe>`));

        expect(strFromU8(files["word/document.xml"])).toContain("Before");
        expect(info).toHaveBeenCalledWith(expect.stringMatching(/^DOCX export of note .* left out or changed: .*iframe/));
    });

    it("keeps the space between the paragraphs of a cell, but not after its last one", async () => {
        const note = buildNote({ type: "text", title: "Cells" });
        const files = unzipSync(await renderTextNoteToDocx(note, `<figure class="table"><table><tbody><tr>`
            + `<td><p>First</p><p>Last</p></td><td>Bare</td>`
            + `</tr></tbody></table></figure>`));
        const xml = strFromU8(files["word/document.xml"]);
        const paragraphOf = (text: string) =>
            [ ...xml.matchAll(/<w:p>.*?<\/w:p>/gs) ].map((match) => match[0]).find((p) => p.includes(text));

        expect(paragraphOf("First")).toBeDefined();
        expect(paragraphOf("First")).not.toContain("TableText");
        expect(paragraphOf("First")).not.toContain(`w:after="0"`);
        expect(paragraphOf("Last")).toContain(`<w:pStyle w:val="TableText"/>`);
        expect(paragraphOf("Bare")).toContain(`<w:pStyle w:val="TableText"/>`);
    });
});

/** The XML of the document that `html` is exported to. */
async function renderXml(note: BNote, html: string) {
    return strFromU8(unzipSync(await renderTextNoteToDocx(note, html))["word/document.xml"]);
}

/** The run of the document `xml` whose text is `text`. */
function runOf(xml: string, text: string) {
    return [ ...xml.matchAll(/<w:r>.*?<\/w:r>/gs) ]
        .map(([ run ]) => run)
        .find((run) => run.includes(`>${text}</w:t>`));
}

/** The text of the document `xml`, with its line breaks. */
function textOf(xml: string) {
    return Array.from(xml.matchAll(/<w:br\/>|<w:t(?: [^>]*)?>([^<]*)/g),
        ([ , text = "\n" ]) => text).join("");
}

function unescapeXml(text: string) {
    return text.replaceAll("&lt;", "<").replaceAll("&quot;", "\"").replaceAll("&amp;", "&");
}

describe("resolveImage", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("leaves out a protected image while the protected session is locked", () => {
        const locked = { mime: "image/png", isContentAvailable: () => false, getContent: () => "" };
        vi.spyOn(becca, "getNote").mockReturnValue(locked as unknown as BNote);
        vi.spyOn(becca, "getAttachment").mockReturnValue(locked as unknown as BAttachment);

        expect([
            resolveImage("api/images/img1/chart.png"),
            resolveImage("api/attachments/att1/image/chart.png")
        ]).toEqual([ undefined, undefined ]);
    });

    it("reads an image note, and leaves out what is missing, not an image or not Trilium's", () => {
        const text = { mime: "text/html", isContentAvailable: () => true, getContent: () => "" };
        const image = { mime: "image/png", isContentAvailable: () => true, getContent: () => PNG };
        vi.spyOn(becca, "getNote").mockReturnValueOnce(image as unknown as BNote).mockReturnValueOnce(null)
            .mockReturnValueOnce(text as unknown as BNote);
        vi.spyOn(becca, "getAttachment").mockReturnValueOnce(null)
            .mockReturnValueOnce(text as unknown as BAttachment);

        expect(resolveImage("api/images/img1/chart.png")).toEqual(PNG);
        expect([
            resolveImage("api/images/gone/chart.png"),
            resolveImage("api/images/page/chart.png"),
            resolveImage("api/attachments/gone/image/chart.png"),
            resolveImage("api/attachments/page/image/chart.png"),
            resolveImage("https://example.com/chart.png")
        ]).toEqual([ undefined, undefined, undefined, undefined, undefined ]);
    });
});
