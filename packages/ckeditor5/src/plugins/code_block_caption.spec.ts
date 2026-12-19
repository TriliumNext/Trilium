import {
    _getModelData as getModelData, _setModelData as setModelData, type ClassicEditor, CodeBlock, Essentials,
    Paragraph
} from "ckeditor5";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import CodeBlockCaption from "./code_block_caption.js";

describe("CodeBlockCaption", () => {
    let editor: ClassicEditor;
    const model = () => getModelData(editor.model, { withoutSelection: true });
    const field = () => editor.editing.view.getDomRoot()?.querySelector<HTMLInputElement>(".tn-code-caption input");

    beforeEach(async () => {
        editor = await createTestEditor([ Essentials, Paragraph, CodeBlock, CodeBlockCaption ]);
    });

    afterEach(async () => {
        await editor.destroy();
    });

    it("loads and saves the caption on the <pre>, and shows it in a field of the editor", () => {
        editor.setData('<pre data-caption="Says hello"><code class="language-plaintext">hi</code></pre>');
        expect(model()).toBe('<codeBlock codeBlockCaption="Says hello" language="plaintext">hi</codeBlock>');
        expect(editor.getData()).toBe('<pre data-caption="Says hello"><code class="language-plaintext">hi</code></pre>');
        expect(field()?.value).toBe("Says hello");
    });

    it("writes what is typed into the field as one undo step, and leaves no attribute when emptied", () => {
        setModelData(editor.model, '<codeBlock language="plaintext">[]x</codeBlock>');
        const input = field();
        expect(input).toBeTruthy();
        if (!input) return;

        input.value = "  A loop ";
        input.dispatchEvent(new Event("change"));
        expect(model()).toBe('<codeBlock codeBlockCaption="A loop" language="plaintext">x</codeBlock>');
        expect(field()?.value).toBe("A loop");

        const emptied = field();
        if (!emptied) return;
        emptied.value = "";
        emptied.dispatchEvent(new Event("change"));
        expect(model()).toBe('<codeBlock language="plaintext">x</codeBlock>');
        expect(editor.getData()).toBe('<pre><code class="language-plaintext">x</code></pre>');

        editor.execute("undo");
        expect(model()).toBe('<codeBlock codeBlockCaption="A loop" language="plaintext">x</codeBlock>');
    });
});
