import {
    _getModelData as getModelData, _setModelData as setModelData, type ClassicEditor, Essentials,
    Image, ImageBlock, ImageCaption, ImageInline, ImageUtils, Paragraph, Table, TableCaption
} from "ckeditor5";
import { beforeEach, describe, expect, it } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import ImageDefaultCaption from "./image_default_caption.js";

describe("ImageDefaultCaption", () => {
    let editor: ClassicEditor;
    let isEnabled: boolean;
    const model = () => getModelData(editor.model, { withoutSelection: true });

    beforeEach(async () => {
        isEnabled = true;
        editor = await createTestEditor([
            Essentials, Paragraph, Image, ImageBlock, ImageInline, ImageCaption, Table, TableCaption,
            ImageDefaultCaption
        ], {
            imageDefaultCaption: { isEnabled: () => isEnabled },
            image: { insert: { type: "auto" } }
        });
        setModelData(editor.model, "<paragraph>[]</paragraph>");
    });

    it("gives a new image an empty caption in the same undo step, and the caption takes text", () => {
        editor.execute("insertImage", { source: "a.png" });
        expect(model()).toBe('<imageBlock src="a.png"><caption></caption></imageBlock>');

        editor.model.change((writer) => {
            const caption = editor.model.document.getRoot()?.getNodeByPath([ 0, 0 ]);
            if (caption?.is("element")) writer.insertText("A cat", caption, 0);
        });
        expect(editor.getData()).toContain("<figcaption>A cat</figcaption>");

        editor.execute("undo");
        editor.execute("undo");
        expect(model()).toBe("<paragraph></paragraph>");
    });

    it("leaves images alone when turned off, and images in a line of text always", () => {
        isEnabled = false;
        editor.execute("insertImage", { source: "a.png" });
        expect(model()).toBe('<imageBlock src="a.png"></imageBlock>');

        isEnabled = true;
        setModelData(editor.model, "<paragraph>a[]b</paragraph>");
        editor.plugins.get(ImageUtils).insertImage({ src: "b.png" }, null, "imageInline");
        expect(model()).toBe('<paragraph>a<imageInline src="b.png"></imageInline>b</paragraph>');
    });

    it("gives a new table an empty caption in the same undo step, unless turned off", () => {
        editor.execute("insertTable", { rows: 1, columns: 1 });
        expect(model()).toBe("<table><tableRow><tableCell><paragraph></paragraph></tableCell></tableRow>"
            + "<caption></caption></table>");
        editor.execute("undo");
        expect(model()).toBe("<paragraph></paragraph>");

        isEnabled = false;
        editor.execute("insertTable", { rows: 1, columns: 1 });
        expect(model()).toBe("<table><tableRow><tableCell><paragraph></paragraph></tableCell></tableRow></table>");
    });

    it("captions the images and tables of loaded content outside the undo history, and saves no empty caption", () => {
        editor.setData('<figure class="image"><img src="a.png"></figure>'
            + "<figure class=\"table\"><table><tbody><tr><td>x</td></tr></tbody></table></figure>");
        expect(model()).toBe('<imageBlock src="a.png"><caption></caption></imageBlock>'
            + "<table><tableRow><tableCell><paragraph>x</paragraph></tableCell></tableRow><caption></caption></table>");
        expect(editor.getData()).toBe('<figure class="image"><img src="a.png"></figure>'
            + "<figure class=\"table\"><table><tbody><tr><td>x</td></tr></tbody></table></figure>");
        expect(editor.commands.get("undo")?.isEnabled).toBe(false);

        isEnabled = false;
        editor.setData('<figure class="image"><img src="b.png"></figure>');
        expect(model()).toBe('<imageBlock src="b.png"></imageBlock>');
    });
});
