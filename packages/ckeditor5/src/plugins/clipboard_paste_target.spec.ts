import {
    _getModelData as getModelData,
    _setModelData as setModelData,
    ClassicEditor,
    CodeBlock,
    Essentials,
    Indent,
    IndentBlock,
    Paragraph,
    Table
} from "ckeditor5";
import { beforeEach, describe, expect, it } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import { modelTable, selectCells } from "../../test/table-kit.js";
import ClipboardPasteTarget from "./clipboard_paste_target.js";
import ClipboardPlainTextIndent from "./clipboard_plain_text_indent.js";

const TABLE_HTML = "<table><tbody><tr><td>a1</td><td>b1</td></tr><tr><td>a2</td><td>b2</td></tr></tbody></table>";

describe("ClipboardPasteTarget", () => {
    let editor: ClassicEditor;

    beforeEach(async () => {
        editor = await createTestEditor([ Essentials, Paragraph, ClipboardPasteTarget ]);
    });

    it("pasteContent runs the given flavors through the clipboard paste pipeline", () => {
        setModelData(editor.model, "<paragraph>a[]b</paragraph>");
        editor.pasteContent("<span>X</span>", "X");
        expect(editor.getData()).toContain("aXb");

        // Without HTML the text flavor pastes as plain text.
        setModelData(editor.model, "<paragraph>c[]d</paragraph>");
        editor.pasteContent("", "plain");
        expect(editor.getData()).toContain("plain");

        // With neither flavor nothing is inserted.
        setModelData(editor.model, "<paragraph>e[]f</paragraph>");
        editor.pasteContent("", "");
        expect(editor.getData()).toContain("ef");
    });

    describe("pasteContent hands the flavors to the paste listeners, as a native paste does", () => {
        let pasteEditor: ClassicEditor;

        beforeEach(async () => {
            pasteEditor = await createTestEditor([
                Essentials, Paragraph, Indent, IndentBlock, CodeBlock, ClipboardPlainTextIndent, ClipboardPasteTarget
            ]);
        });

        it("indents plain text led by tabs", () => {
            pasteEditor.pasteContent("", "\tIndented");
            expect(pasteEditor.getData()).toBe(`<p style="margin-left:40px;">Indented</p>`);
        });

        it("pastes plain text into a code block", () => {
            setModelData(pasteEditor.model, `<codeBlock language="plaintext">[]</codeBlock>`);
            pasteEditor.pasteContent("", "\tfoo");
            expect(pasteEditor.getData()).toBe(`<pre><code class="language-plaintext">\tfoo</code></pre>`);
        });
    });

    describe("capturePasteTarget", () => {
        it("pastes at the selection captured before the content arrived", () => {
            setModelData(editor.model, "<paragraph>a[]b</paragraph><paragraph>cd</paragraph>");
            editor.capturePasteTarget().paste("", "X");
            expect(editor.getData()).toBe("<p>aXb</p><p>cd</p>");

            setModelData(editor.model, "<paragraph>a[]b</paragraph><paragraph>cd</paragraph>");
            const target = editor.capturePasteTarget();
            moveCaret(editor, 1, 1);
            target.paste("", "X");
            expect(editor.getData()).toBe("<p>aXb</p><p>cd</p>");
        });

        it("restores the captured selection, or reports that its content is gone", () => {
            setModelData(editor.model, "<paragraph>a[]b</paragraph><paragraph>cd</paragraph>");
            const target = editor.capturePasteTarget();
            moveCaret(editor, 1, 1);

            expect(target.restore()).toBe(true);
            expect(getModelData(editor.model))
                .toBe("<paragraph>a[]b</paragraph><paragraph>cd</paragraph>");

            const gone = editor.capturePasteTarget();
            editor.setData("<p>other</p>");
            expect(gone.restore()).toBe(false);
            expect(getModelData(editor.model)).toBe("<paragraph>[]other</paragraph>");
        });

        it("discards the paste when the captured content was removed", () => {
            setModelData(editor.model, "<paragraph>a[]b</paragraph><paragraph>cd</paragraph>");
            const target = editor.capturePasteTarget();
            editor.model.change((writer) => {
                const first = editor.model.document.getRoot()?.getChild(0);
                if (first) {
                    writer.remove(first);
                }
            });
            moveCaret(editor, 0, 1);

            target.paste("", "X");

            expect(editor.getData()).toBe("<p>cd</p>");
        });

        it("discards the paste when the editor loads other content, such as another note", () => {
            for (const data of [
                "<paragraph>a[]b</paragraph>",
                "<paragraph>a[b</paragraph><paragraph>c]d</paragraph>",
                "<paragraph>[abcd]</paragraph>"
            ]) {
                setModelData(editor.model, data);
                const target = editor.capturePasteTarget();
                editor.setData("<p>other</p>");

                target.paste("", "X");

                expect(editor.getData(), data).toBe("<p>other</p>");
            }
        });

        it("does nothing once the editor is destroyed", async () => {
            const element = document.createElement("div");
            document.body.appendChild(element);
            try {
                const shortLived = await ClassicEditor.create(element, {
                    licenseKey: "GPL",
                    plugins: [ Essentials, Paragraph, ClipboardPasteTarget ]
                });
                const target = shortLived.capturePasteTarget();
                await shortLived.destroy();

                expect(() => target.paste("", "X")).not.toThrow();
                target.release();
            } finally {
                element.remove();
            }
        });
    });

    describe("table cell selections", () => {
        let tableEditor: ClassicEditor;

        beforeEach(async () => {
            tableEditor = await createTestEditor([ Essentials, Paragraph, Table, ClipboardPasteTarget ]);
        });

        it("pasteContent merges a pasted table into a cell selection", () => {
            setModelData(tableEditor.model, modelTable([ [ "x1", "y1" ], [ "x2", "y2" ] ]));
            selectCells(tableEditor, [ 0, 0 ], [ 1, 1 ]);
            tableEditor.pasteContent(TABLE_HTML, "");

            const data = tableEditor.getData();
            expect(data).toContain("a1");
            expect(data).toContain("b2");
            expect(data).not.toContain("x1");
        });

        it("capturePasteTarget discards a table paste when the editor loads other content", () => {
            const html = "<table><tbody><tr><td>new</td></tr></tbody></table>";
            const selections: (() => void)[] = [
                () => selectCells(tableEditor, [ 0, 0 ], [ 1, 1 ]),
                () => selectRoot(tableEditor, "on"),
                () => selectRoot(tableEditor, "in")
            ];

            for (const [ index, select ] of selections.entries()) {
                setModelData(tableEditor.model, modelTable([ [ "a1", "b1" ], [ "a2", "b2" ] ]));
                select();
                const target = tableEditor.capturePasteTarget();
                tableEditor.setData("<p>other</p>");

                target.paste(html, "");

                expect(tableEditor.getData(), `selection ${index}`).toBe("<p>other</p>");
            }
        });

        it("capturePasteTarget restores a cell selection before pasting into it", () => {
            setModelData(tableEditor.model,
                modelTable([ [ "x1", "y1", "z1" ], [ "x2", "y2", "z2" ] ]));
            selectCells(tableEditor, [ 0, 0 ], [ 1, 1 ]);
            const target = tableEditor.capturePasteTarget();
            selectCells(tableEditor, [ 0, 2 ], [ 0, 2 ]);
            target.paste(TABLE_HTML, "");

            const data = tableEditor.getData();
            expect(data).toContain("a1");
            expect(data).toContain("b2");
            expect(data).not.toContain("x1");
            expect(data).toContain("z1");
        });
    });
});

/** Moves the caret to `offset` in the root child at `childIndex`. */
function moveCaret(editor: ClassicEditor, childIndex: number, offset: number) {
    editor.model.change((writer) => {
        const block = editor.model.document.getRoot()?.getChild(childIndex);
        if (!block?.is("element")) {
            throw new Error(`No element at root child ${childIndex}.`);
        }
        writer.setSelection(block, offset);
    });
}

/** Selects the first element of the root (`"on"`) or the whole content of the root (`"in"`). */
function selectRoot(editor: ClassicEditor, placement: "on" | "in") {
    const root = editor.model.document.getRoot();
    const first = root?.getChild(0);
    if (!root || !first) {
        throw new Error("The document is empty.");
    }

    editor.model.change((writer) => {
        if (placement === "on") {
            writer.setSelection(first, "on");
        } else {
            writer.setSelection(writer.createRangeIn(root));
        }
    });
}
