import {
    ClassicEditor, Essentials, Heading, HorizontalLine, ImageBlock, ImageCaption, List, Paragraph
} from "ckeditor5";
import { beforeEach, describe, expect, it } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import ClipboardTrailingObject from "./clipboard_trailing_object.js";
import ExtendedCodeBlock from "./content_embed/extended_code_block.js";

const LIST = "<ul><li>one</li><li>two</li></ul>";
const IMAGE = "<figure class=\"image\"><img src=\"a.png\"></figure>";
const CAPTION = "<figcaption>caption</figcaption>";
const EXCERPT = "<section class=\"include-note\" data-note-id=\"abc\"></section>";
const CODE = "<pre><code class=\"language-text-plain\">code</code></pre>";

describe("ClipboardTrailingObject", () => {
    let editor: ClassicEditor;

    beforeEach(async () => {
        editor = await createTestEditor([
            Essentials, Paragraph, Heading, List, HorizontalLine, ImageBlock, ImageCaption,
            ExtendedCodeBlock, ClipboardTrailingObject
        ], { contentEmbed: { loadNote: () => {} } });
    });

    it.each([
        [ "a divider", "<hr>", "<hr>" ],
        [ "an image", IMAGE, IMAGE ],
        [ "an excerpt", EXCERPT, "data-note-id=\"abc\"" ],
        [ "a code block", CODE, CODE ]
    ])("keeps %s that ends a copied, dragged or cut list", (_name, block, expected) => {
        editor.setData(LIST + block);
        const data = editor.getData();
        editor.execute("selectAll");

        const [ copied, dragged, cut ] = ([ "copy", "dragstart", "cut" ] as const).map((type) => {
            const html = transfer(editor, type).getData("text/html");
            return { list: html.includes(LIST), block: html.includes(expected) };
        });
        expect({ copied, dragged, cut }).toEqual({
            copied: { list: true, block: true },
            dragged: { list: true, block: true },
            cut: { list: true, block: true }
        });

        expect(editor.getData()).toBe("");
        editor.execute("undo");
        expect(editor.getData()).toBe(data);
    });

    it("keeps the marker of a single item, an image inside an item and a caption", () => {
        for (const data of [
            "<ul><li>one</li></ul><hr>",
            `<ul><li>one</li><li><p>two</p>${IMAGE}</li></ul>`,
            LIST + IMAGE.replace("</figure>", `${CAPTION}</figure>`)
        ]) {
            editor.setData(data);
            editor.execute("selectAll");
            expect(transfer(editor, "copy").getData("text/html")).toBe(data);
        }
    });

    it("leaves out an empty paragraph or heading after the list", () => {
        for (const block of [ "<p>&nbsp;</p>", "<h2>&nbsp;</h2>" ]) {
            editor.setData(LIST + block);
            editor.execute("selectAll");
            expect(transfer(editor, "copy").getData("text/html")).toBe(LIST);
        }
    });
});

/** Fires a clipboard or drag event at the first list item and returns the data the editor sets. */
function transfer(editor: ClassicEditor, type: "copy" | "cut" | "dragstart") {
    const data = new DataTransfer();
    const init = { bubbles: true, cancelable: true };
    editor.editing.view.getDomRoot()?.querySelector("li")?.dispatchEvent(type === "dragstart"
        ? new DragEvent(type, { ...init, dataTransfer: data })
        : new ClipboardEvent(type, { ...init, clipboardData: data }));
    return data;
}
