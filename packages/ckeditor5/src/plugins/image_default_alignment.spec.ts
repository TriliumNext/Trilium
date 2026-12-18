import {
    _getModelData as getModelData, _setModelData as setModelData, type ClassicEditor, ClipboardPipeline, Essentials,
    Image, ImageBlock, ImageInline, ImageStyle, ImageUtils, Paragraph, ViewDataTransfer
} from "ckeditor5";
import { beforeEach, describe, expect, it } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import ImageDefaultAlignment from "./image_default_alignment.js";

describe("ImageDefaultAlignment", () => {
    let editor: ClassicEditor;
    let isLeft: boolean;
    const getStyles = () => [ ...getModelData(editor.model, { withoutSelection: true })
        .matchAll(/<image(?:Block|Inline)([^>]*)>/g) ].map(([ , attributes ]) => /imageStyle="(\w+)"/.exec(attributes)?.[1]);

    beforeEach(async () => {
        isLeft = true;
        editor = await createTestEditor([
            Essentials, Paragraph, Image, ImageBlock, ImageInline, ImageStyle, ImageDefaultAlignment
        ], {
            imageDefaultAlignment: { isLeft: () => isLeft },
            image: {
                insert: { type: "auto" },
                styles: { options: [ "inline", "alignBlockLeft", "alignCenter", "alignBlockRight" ] }
            }
        });
        setModelData(editor.model, "<paragraph>[]</paragraph>");
    });

    function paste(html: string, sourceEditorId = "") {
        const dataTransfer = new ViewDataTransfer(new DataTransfer());
        dataTransfer.setData("text/html", html);
        if (sourceEditorId) dataTransfer.setData("application/ckeditor5-editor-id", sourceEditorId);
        editor.plugins.get(ClipboardPipeline).fire("inputTransformation", {
            content: editor.data.htmlProcessor.toView(html), dataTransfer, method: "paste", targetRanges: null,
            sourceEditorId: sourceEditorId || null
        });
    }

    it("puts a new image on the left in one undo step, from where it can be centered", () => {
        editor.execute("insertImage", { source: "a.png" });
        expect(editor.getData()).toContain("image-style-block-align-left");

        editor.execute("imageStyle", { value: "alignCenter" });
        expect(getStyles()).toEqual([ "alignCenter" ]);

        editor.execute("undo");
        editor.execute("undo");
        expect(getModelData(editor.model, { withoutSelection: true })).toBe("<paragraph></paragraph>");
    });

    it("leaves new images in the center, and those in a line of text alone, unless asked", () => {
        isLeft = false;
        editor.execute("insertImage", { source: "a.png" });
        expect(getStyles()).toEqual([ undefined ]);

        isLeft = true;
        setModelData(editor.model, "<paragraph>a[]b</paragraph>");
        editor.plugins.get(ImageUtils).insertImage({ src: "b.png" }, null, "imageInline");
        expect(getStyles()).toEqual([ undefined ]);
    });

    it("puts an image pasted from outside on the left, and keeps the place of one copied from a note", () => {
        const html = "<figure class=\"image\"><img src=\"a.png\"></figure>";
        paste(html);
        expect(getStyles()).toEqual([ "alignBlockLeft" ]);

        setModelData(editor.model, "<paragraph>[]</paragraph>");
        paste(html, "another-editor");
        expect(getStyles()).toEqual([ undefined ]);
    });

    it("leaves the images of a loaded note where they are", () => {
        editor.setData("<figure class=\"image\"><img src=\"a.png\"></figure>");
        expect(getStyles()).toEqual([ undefined ]);
    });
});
