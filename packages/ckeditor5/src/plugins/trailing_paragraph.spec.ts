import {
    _getModelData as getModelData, _setModelData as setModelData, type ClassicEditor, Essentials, Paragraph, Table
} from "ckeditor5";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import TrailingParagraph from "./trailing_paragraph.js";

describe("TrailingParagraph", () => {
    let editor: ClassicEditor;
    const model = () => getModelData(editor.model, { withoutSelection: true });

    beforeEach(async () => {
        editor = await createTestEditor([ Essentials, Paragraph, Table, TrailingParagraph ]);
    });

    afterEach(async () => {
        await editor.destroy();
    });

    it("keeps an empty paragraph after the last block, and leaves it out of the data", () => {
        editor.setData("<p>a</p><figure class=\"table\"><table><tbody><tr><td>x</td></tr></tbody></table></figure>");
        expect(model()).toBe("<paragraph>a</paragraph>"
            + "<table><tableRow><tableCell><paragraph>x</paragraph></tableCell></tableRow></table><paragraph></paragraph>");
        expect(editor.getData()).toBe("<p>a</p><figure class=\"table\"><table><tbody><tr><td>x</td></tr></tbody></table></figure>");
    });

    it("adds another empty paragraph in the undo step of typing into the last one", () => {
        setModelData(editor.model, "<paragraph>a</paragraph><paragraph>[]</paragraph>");
        editor.model.change((writer) => {
            const position = editor.model.document.selection.getFirstPosition();
            if (position) writer.insertText("b", position);
        });
        expect(model()).toBe("<paragraph>a</paragraph><paragraph>b</paragraph><paragraph></paragraph>");
        expect(editor.getData()).toBe("<p>a</p><p>b</p>");

        editor.execute("undo");
        expect(model()).toBe("<paragraph>a</paragraph><paragraph></paragraph>");
    });
});
