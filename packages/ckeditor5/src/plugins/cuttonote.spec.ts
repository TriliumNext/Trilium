import {
    _setModelData as setModelData,
    ClassicEditor,
    Essentials,
    Indent,
    IndentBlock,
    List,
    Paragraph,
    Table
} from "ckeditor5";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import { modelTable, selectCells } from "../../test/table-kit.js";
import CutToNotePlugin from "./cuttonote.js";

describe("CutToNotePlugin", () => {
    let editor: ClassicEditor;
    let cut: ReturnType<typeof vi.fn>;
    let saveNow: ReturnType<typeof vi.fn>;

    beforeEach(async () => {
        cut = vi.fn();
        saveNow = vi.fn(async () => undefined);

        editor = await createTestEditor([Essentials, Paragraph, CutToNotePlugin], {
            cutToNote: { cut, saveNow }
        });
    });

    it("loads the plugin and registers the toolbar button", () => {
        expect(editor.plugins.get(CutToNotePlugin)).toBeInstanceOf(CutToNotePlugin);
        expect(editor.ui.componentFactory.has("cutToNote")).toBe(true);

        // No dictionary is configured here, so `t()` renders the message id, which is the English
        // label.
        const view = editor.ui.componentFactory.create("cutToNote") as { label?: string };
        expect(view.label).toBe("Cut selection into a sub-note");
    });

    it("has the host cut the selection into a note when the button is executed", () => {
        const view = editor.ui.componentFactory.create("cutToNote") as { fire(name: string): void };
        view.fire("execute");
        expect(cut).toHaveBeenCalledOnce();
    });

    it("augments the editor with getSelectedHtml that serializes the selected content", () => {
        setModelData(editor.model, "<paragraph>foo[bar]baz</paragraph>");

        const html = editor.getSelectedHtml();
        expect(html).toContain("bar");
        expect(html).not.toContain("foo");
        expect(html).not.toContain("baz");
    });

    it("serializes a multi-paragraph selection into block markup via getSelectedHtml", () => {
        setModelData(editor.model, "<paragraph>[first</paragraph><paragraph>second]</paragraph>");

        const html = editor.getSelectedHtml();
        expect(html).toContain("first");
        expect(html).toContain("second");
        expect(html).toContain("<p>");
    });

    it("omits editor-only data-list-item-id from getSelectedHtml via the clipboard pipeline", async () => {
        const listEditor = await createTestEditor([Essentials, Paragraph, List, CutToNotePlugin]);
        setModelData(
            listEditor.model,
            `<paragraph listIndent="0" listItemId="a00" listType="bulleted">[foo]</paragraph>`
        );

        // Stored/data output keeps the id; the clipboard-pipeline selection drops it.
        expect(listEditor.getData()).toContain("data-list-item-id");

        const html = listEditor.getSelectedHtml();
        expect(html).toContain("foo");
        expect(html).not.toContain("data-list-item-id");
    });

    it("returns an empty string from getSelectedHtml when nothing is selected", () => {
        // What the host takes as "there is nothing to cut here" before it creates a sub-note (#9890).
        setModelData(editor.model, "<paragraph>foo[]bar</paragraph>");

        expect(editor.getSelectedHtml()).toBe("");
    });

    it("augments the editor with getSelectedPlainText for the plain-text flavor", () => {
        setModelData(editor.model, "<paragraph>foo[bar]baz</paragraph>");

        expect(editor.getSelectedPlainText()).toBe("bar");
    });

    it("keeps block indentation in getSelectedPlainText, as a native copy does", async () => {
        const indentEditor = await createTestEditor([Essentials, Paragraph, Indent, IndentBlock, CutToNotePlugin]);
        setModelData(indentEditor.model, `<paragraph>[One</paragraph><paragraph blockIndent="80px">Two]</paragraph>`);

        expect(indentEditor.getSelectedPlainText()).toBe("One\n\n\t\tTwo");
    });
    describe("table cell selections", () => {
        let tableEditor: ClassicEditor;

        beforeEach(async () => {
            tableEditor = await createTestEditor([Essentials, Paragraph, Table, CutToNotePlugin]);
        });

        it("serializes a cell selection as a table of just the selected cells", () => {
            setModelData(tableEditor.model, modelTable([
                ["a1", "b1", "c1"],
                ["a2", "b2", "c2"],
                ["a3", "b3", "c3"]
            ]));
            selectCells(tableEditor, [1, 1], [2, 2]);

            const html = tableEditor.getSelectedHtml();
            expect(html).toContain("<table");
            for (const kept of ["b2", "c2", "b3", "c3"]) {
                expect(html).toContain(kept);
            }
            for (const dropped of ["a1", "b1", "c1", "a2", "a3"]) {
                expect(html).not.toContain(dropped);
            }
        });

        it("keeps header cells when the selection includes the heading row", () => {
            setModelData(tableEditor.model,
                modelTable([["h1", "h2"], ["a1", "a2"]], 'headingRows="1"'));
            selectCells(tableEditor, [0, 0], [1, 1]);

            const html = tableEditor.getSelectedHtml();
            expect(html).toContain("<th>");
            expect(html).toContain("h1");
            expect(html).toContain("a2");
        });

        it("reads a cell selection as cell text via getSelectedPlainText", () => {
            setModelData(tableEditor.model, modelTable([["a1", "b1"], ["a2", "b2"]]));
            selectCells(tableEditor, [0, 0], [1, 0]);

            const text = tableEditor.getSelectedPlainText();
            expect(text).toContain("a1");
            expect(text).toContain("a2");
            expect(text).not.toContain("b1");
        });
    });

    it("removeSelection deletes the selection, inserts a paragraph and saves the note", async () => {
        setModelData(editor.model, "<paragraph>foo[bar]baz</paragraph>");

        await editor.removeSelection();

        expect(editor.getData()).not.toContain("bar");
        expect(editor.getData()).toContain("foobaz");
        expect(saveNow).toHaveBeenCalledOnce();
    });

    it("removeSelection on a collapsed selection still inserts a paragraph and saves", async () => {
        setModelData(editor.model, "<paragraph>foo[]bar</paragraph>");

        await editor.removeSelection();

        expect(editor.getData()).toContain("foobar");
        expect(saveNow).toHaveBeenCalledOnce();
    });

    it("removes the selection without the cutToNote config entry, and cuts nothing", async () => {
        const plainEditor = await createTestEditor([Essentials, Paragraph, CutToNotePlugin]);
        setModelData(plainEditor.model, "<paragraph>foo[bar]baz</paragraph>");

        const view = plainEditor.ui.componentFactory.create("cutToNote") as { fire(name: string): void };
        expect(() => view.fire("execute")).not.toThrow();
        await plainEditor.removeSelection();
        expect(plainEditor.getData()).toContain("foobaz");
    });
});
