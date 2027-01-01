/**
 * @module
 *
 * The content of text notes with its counts. The specs of the text editor and of the HTML reader
 * count the same content, so that a note has the same counts while it is edited and read.
 */

/** The words, the characters and the characters without spaces. */
type Counts = [ words: number, characters: number, charactersWithoutSpaces: number ];

export interface TextStatisticsFixture {
    name: string;
    html: string;
    counts: Counts;
}

/** The link in the fixtures, and the title of its note, which is not the saved title. */
export const LINKED_NOTE = { href: "#root/linkedNote", title: "Linked note title" };

const code = (language: string, source: string) =>
    `<pre><code class="language-${language}">${source}</code></pre>`;
const formula = (tex: string) => `<span class="math-tex">${tex}</span>`;

export const TEXT_STATISTICS_FIXTURES: TextStatisticsFixture[] = [
    fixture("nothing", "", [ 0, 0, 0 ]),
    fixture("paragraphs", "<p>one two</p><p>three</p>", [ 3, 12, 11 ]),
    fixture("an empty paragraph", "<p>one</p><p>&nbsp;</p><p>two</p>", [ 2, 6, 6 ]),
    fixture("a word in two formats", "<p>wo<strong>rd</strong> <em>two</em></p>", [ 2, 8, 7 ]),
    fixture("spaces around formats", "<p>a <strong> b </strong> c</p>", [ 3, 5, 3 ]),
    fixture("tags of old pages", "<p>an <strike>old</strike> p<big>ag</big>e, super<wbr>man</p>",
        [ 4, 21, 18 ]),
    fixture("hidden text", "<p>one<span hidden> two</span> three<strong style=\"display: none\">4"
        + "</strong></p><p hidden>five <em>six</em></p><ul><li style=\"display:none\">7</li></ul>",
        [ 2, 9, 8 ]),
    fixture("spaces that a style keeps", "<p><span style=\"white-space:pre-wrap\">one   two </span>"
        + "</p><p style=\"white-space: pre\">a  <b>b</b></p>", [ 4, 14, 8 ]),
    fixture("a line break", "<p>one<br>two</p>", [ 2, 6, 6 ]),
    fixture("empty lines", "<p>one<br>&nbsp;<br>two<br>&nbsp;</p><p><b>&nbsp;</b></p>"
        + code("text-plain", "one\n \ntwo"), [ 4, 12, 12 ]),
    fixture("two spaces", "<p>one&nbsp; two</p>", [ 2, 8, 6 ]),
    fixture("line feeds of an import", "<p>one\n    two</p>\n<p>\n  three\n</p>", [ 3, 12, 11 ]),
    fixture("a comment", "<p>one<!-- not counted --> two</p>", [ 2, 7, 6 ]),
    fixture("headings", "<h2>Heading two</h2><h3>three</h3>", [ 3, 16, 15 ]),
    fixture("lists", "<ul><li>one<ul><li>two three</li></ul></li></ul><ol><li>four</li></ol>",
        [ 4, 16, 15 ]),
    fixture("a table with a caption", "<figure class=\"table\"><table><tbody><tr><td>A</td>"
        + "<td>c2 d</td></tr></tbody></table><figcaption>The caption</figcaption></figure>",
        [ 5, 16, 14 ]),
    fixture("a code block", code("text-x-python", "def f():\n    return 1"), [ 4, 20, 14 ]),
    fixture("a diagram", `${code("mermaid", "graph TD; A--&gt;B")}<p>text</p>`, [ 1, 4, 4 ]),
    fixture("formulas", `<p>value ${formula("\\(x + y\\)")}, which</p>${formula("\\[a = b\\]")}`,
        [ 3, 13, 11 ]),
    fixture("an image and a formula between spaces", "<p>a <img src=\"api/images/x/y.png\"> b "
        + `${formula("\\(x\\)")} c</p>`, [ 3, 7, 3 ]),
    fixture("a footnote", "<p>word<span class=\"footnote-reference\" data-footnote-reference=\"\""
        + " data-footnote-index=\"1\" data-footnote-id=\"abc\"><sup><a href=\"#fnabc\">[1]</a>"
        + "</sup></span>, next</p><ol class=\"footnote-section footnotes\""
        + " data-footnote-section=\"\"><li class=\"footnote-item\" data-footnote-item=\"\""
        + " data-footnote-index=\"1\" data-footnote-id=\"abc\"><span class=\"footnote-back-link\""
        + " data-footnote-back-link=\"\" data-footnote-id=\"abc\"><sup><strong>"
        + "<a href=\"#fnrefabc\">^</a></strong></sup></span><div class=\"footnote-content\""
        + " data-footnote-content=\"\"><p>two words</p></div></li></ol>", [ 4, 19, 17 ]),
    fixture("links", `<p>see <a class="reference-link" href="${LINKED_NOTE.href}">`
        + `Old title</a>, <a href="https://example.com">a page</a>.</p>`,
        [ 6, 30, 25 ]),
    fixture("a link to an attachment", "<p><a class=\"reference-link\" href=\"#root/note"
        + "?viewMode=attachments&amp;attachmentId=file\">my file.pdf</a></p>", [ 2, 11, 10 ]),
    // The text editor fills the element of a link preview, which has no content, with a space.
    fixture("icon & text links", "<p>see&nbsp;<span class=\"link-mention\" data-title=\"A web page\""
        + " data-url=\"https://example.com/a\">&nbsp;</span>&nbsp;and&nbsp;<span"
        + " class=\"link-mention\" data-url=\"https://example.com/b\">&nbsp;</span></p>",
        [ 6, 30, 25 ]),
    fixture("a link shown as a card", "<p>one</p><section class=\"link-embed\""
        + " data-url=\"https://example.com\" data-embed-type=\"opengraph\""
        + " data-title=\"Not counted\">&nbsp;</section>", [ 1, 3, 3 ]),
    fixture("an embedded note with a caption", "<figure class=\"include-note\""
        + " data-note-id=\"xyz\" data-box-size=\"medium\"><figcaption>Its caption</figcaption>"
        + "</figure>", [ 2, 11, 10 ]),
    fixture("an embed of a later version", "<p>one</p><section class=\"include-note\""
        + " data-trilium-embed=\"later\">not counted</section>", [ 1, 3, 3 ]),
    fixture("containers", "<aside class=\"admonition note\"><p>Take care</p></aside>"
        + "<details class=\"trilium-collapsible\"><summary>More text</summary><p>inside</p>"
        + "</details><blockquote><p>quoted</p></blockquote><hr>", [ 6, 30, 28 ]),
    fixture("tabs", "<div class=\"trilium-tabs\"><section class=\"trilium-tab\">"
        + "<p class=\"trilium-tab-title\">First tab</p><div class=\"trilium-tab-panel\">"
        + "<p>text</p></div></section></div>", [ 3, 13, 12 ]),
    fixture("an image and an icon", "<figure class=\"image\"><img src=\"api/images/x/y.png\""
        + " alt=\"not counted\"><figcaption>seen</figcaption></figure>"
        + "<p>an <span class=\"tn-icon bx bx-star\"></span>&nbsp;icon</p>", [ 3, 12, 10 ]),
    // The Markdown export writes a character into each icon.
    fixture("an exported icon", "<p>the <span class=\"tn-icon bx bx-star\">\u{E000}</span>"
        + " icon</p>", [ 2, 9, 7 ])
];

function fixture(name: string, html: string, counts: Counts): TextStatisticsFixture {
    return { name, html, counts };
}
