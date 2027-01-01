import {
    _getModelData as getModelData, _setModelData as setModelData, type ClassicEditor, Essentials,
    HorizontalLine, List, type ModelElement, Paragraph, Widget
} from "ckeditor5";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { createTestEditor } from "../../../test/editor-kit.js";
import CodeBlockSelection from "./code_block_selection.js";
import ExtendedCodeBlock from "./extended_code_block.js";

const HR = "<horizontalLine></horizontalLine>";

describe("CodeBlockSelection", () => {
    let editor: ClassicEditor;
    let plugin: CodeBlockSelection;
    const flushInline = vi.fn();
    const onEnd = vi.fn();

    beforeEach(async () => {
        flushInline.mockReset();
        onEnd.mockReset();
        editor = await createTestEditor([
            Essentials, Paragraph, Widget, List, HorizontalLine, ExtendedCodeBlock,
            CodeBlockSelection
        ], {
            contentEmbed: {
                inlineLanguages: [],
                loadInline: (source, wrapper) => {
                    wrapper.textContent = source.getSource();
                },
                flushInline
            }
        });
        plugin = editor.plugins.get(CodeBlockSelection);
    });

    it("copies only the selected parts of the code", () => {
        select(`<paragraph>a[b</paragraph>${block("one two")}]<paragraph>c</paragraph>`,
            [ [ 0, 0, 5 ] ]);
        expect(getCopy()).toEqual([ "b", "one t" ]);
        expect(getSources()).toEqual([ "one two" ]);

        select(`<paragraph>a</paragraph>[${block("one two")}<paragraph>b</paragraph>`
            + `${block("x")}${block("three")}]`, [ [ 0, 4, 7 ], [ 2, 0, 2 ] ]);
        expect(getCopy()).toEqual([ "two", "b", "x", "th" ]);

        // Commands that keep a range of their own, such as the AI assistant, take whole blocks.
        const { model } = editor;
        const copy = model.createSelection(model.document.selection);
        expect(getContent(model.getSelectedContent(copy)))
            .toEqual([ "one two", "b", "x", "three" ]);
    });

    it("deletes only the selected parts of the code, in one undo step", () => {
        const both = `<paragraph>ab</paragraph>${block("one two")}<paragraph>cd</paragraph>`;
        const cases = [
            [ `<paragraph>a[b</paragraph>${block("one two")}]<paragraph>cd</paragraph>`, 0, 5,
                `<paragraph>a[]</paragraph>${block("wo")}<paragraph>cd</paragraph>` ],
            [ `<paragraph>ab</paragraph>[${block("one two")}<paragraph>c]d</paragraph>`, 4, 7,
                `<paragraph>ab</paragraph>${block("one ")}<paragraph>[]d</paragraph>` ]
        ] as const;
        for (const [ selection, from, to, expected ] of cases) {
            for (const isBackward of [ false, true ]) {
                select(selection, [ [ 0, from, to ] ], isBackward);
                editor.execute(isBackward ? "delete" : "deleteForward");
                expect(getModelData(editor.model)).toBe(expected);
                expect(onEnd).toHaveBeenCalledOnce();

                editor.execute("undo");
                expect(getModelData(editor.model, { withoutSelection: true })).toBe(both);
            }
        }
    });

    it("moves the selection of the page while the editor gets the focus back", () => {
        const { model } = editor;
        const { document: viewDocument } = editor.editing.view;
        select(`<paragraph>a[b</paragraph>${block("one two")}]`, [ [ 0, 0, 5 ] ]);
        const other = document.body.appendChild(document.createElement("button"));
        onTestFinished(() => other.remove());

        // A menu that runs a command gives the focus back first.
        other.focus();
        editor.editing.view.getDomRoot()?.focus();
        expect(viewDocument.isFocused).toBe(false);
        editor.execute("delete");
        expect(getModelData(model)).toBe(`<paragraph>a[]</paragraph>${block("wo")}`);
        const { isCollapsed, anchorNode, anchorOffset } = document.getSelection() ?? {};
        expect([ isCollapsed, anchorNode?.nodeName, anchorNode?.textContent, anchorOffset ])
            .toEqual([ true, "#text", "a", 1 ]);
    });

    it("types over the selected part, and pastes over it", () => {
        const { model } = editor;
        const selection = `<paragraph>a[b</paragraph>${block("one two")}]`;

        select(selection, [ [ 0, 0, 5 ] ]);
        editor.execute("insertText", { text: "x" });
        expect(getModelData(model)).toBe(`<paragraph>ax[]</paragraph>${block("wo")}`);

        select(selection, [ [ 0, 0, 5 ] ]);
        model.change((writer) => model.insertContent(writer.createText("y")));
        expect(getModelData(model)).toBe(`<paragraph>ay[]</paragraph>${block("wo")}`);

        select(`[${block("one")}]<paragraph>a</paragraph>`, [ [ 0, 1, 3 ] ]);
        editor.execute("insertText", { text: "x" });
        expect(getModelData(model)).toBe(`${block("o")}<paragraph>x[]a</paragraph>`);
    });

    it("puts the caret in the text, or in a new paragraph where the blocks have none", () => {
        const { model } = editor;
        const deleteParts = (selection: string, parts: [ number, number, number ][]) => {
            select(selection, parts);
            model.deleteContent(model.document.selection);
            return getModelData(model);
        };

        // The caret stays where the selection has only code.
        expect(deleteParts(`<paragraph>a[</paragraph>${block("one")}]`, [ [ 0, 0, 1 ] ]))
            .toBe(`<paragraph>a[]</paragraph>${block("ne")}`);
        expect(deleteParts(`[${block("one")}]<paragraph>a</paragraph>`, [ [ 0, 1, 3 ] ]))
            .toBe(`${block("o")}<paragraph>[]a</paragraph>`);
        expect(deleteParts(`<paragraph>a</paragraph>[${block("one")}]`, [ [ 0, 0, 1 ] ]))
            .toBe(`<paragraph>a[]</paragraph>${block("ne")}`);

        const item = `listIndent="0" listItemId="i" listType="bulleted"`;
        expect(deleteParts(`<paragraph ${item}>a</paragraph>[${block("one", item)}`
            + `${block("two", item)}]`, [ [ 0, 1, 3 ], [ 1, 0, 1 ] ]))
            .toBe(`<paragraph ${item}>a</paragraph>${block("o", item)}`
                + `<paragraph ${item}>[]</paragraph>${block("wo", item)}`);
        expect(deleteParts(`[${block("one")}<paragraph>a</paragraph>${block("two")}]`,
            [ [ 0, 1, 3 ], [ 1, 0, 1 ] ]))
            .toBe(`${block("o")}<paragraph>[]</paragraph>${block("wo")}`);
        expect(deleteParts(`[${block("one")}${HR}${block("two")}]`, [ [ 0, 1, 3 ], [ 1, 0, 1 ] ]))
            .toBe(`${block("o")}<paragraph>[]</paragraph>${block("wo")}`);
    });

    it("leaves other selections and whole blocks alone", () => {
        const { model } = editor;
        select(`<paragraph>a[b</paragraph>${block("one")}]`, [ [ 0, 0, 1 ] ]);
        const { start } = model.document.selection.getFirstRange() ?? {};
        if (!start) throw new Error("Expected a selection.");
        model.deleteContent(
            model.createSelection(model.createRange(start, start.getShiftedBy(1))));
        expect(getModelData(model, { withoutSelection: true }))
            .toBe(`<paragraph>a</paragraph>${block("one")}`);

        // This one covers the same content.
        select(`<paragraph>a[</paragraph>${block("one")}]`, [ [ 0, 0, 1 ] ]);
        model.deleteContent(model.createSelection(getBlocks()[0], "on"));
        expect(getSources()).toEqual([ "ne" ]);

        select(`<paragraph>a[b</paragraph>${block("one")}]<paragraph>c</paragraph>`,
            [ [ 0, 0, 1 ] ]);
        model.deleteContent(model.createSelection(getBlocks()[0], "on"));
        expect(getModelData(model, { withoutSelection: true }))
            .toBe("<paragraph>ab</paragraph><paragraph></paragraph><paragraph>c</paragraph>");

        select(`<paragraph>a[b</paragraph>${block("one")}]`, []);
        expect(getCopy()).toEqual([ "b", "one" ]);
        plugin.select([ { element: document.body, from: 0, to: 1 } ], onEnd);
        expect(getCopy()).toEqual([ "b", "one" ]);
        model.deleteContent(model.document.selection);
        expect(getModelData(model)).toBe("<paragraph>a[]</paragraph>");
    });

    it("ends the parts once the selection or the code changes", () => {
        const { model } = editor;
        const selection = `<paragraph>a[b</paragraph>${block("one")}${block("two")}]`;
        const part = [ [ 1, 0, 1 ] ] as [ number, number, number ][];

        // Code that the host has not written yet is written before.
        flushInline.mockImplementation(() => model.change((writer) => {
            writer.setAttribute("source", "TWO", getBlocks()[1]);
        }));
        select(selection, part);
        expect(getCopy()).toEqual([ "b", "one", "T" ]);
        flushInline.mockReset();

        model.change((writer) => writer.setAttribute("source", "1", getBlocks()[0]));
        expect(onEnd).not.toHaveBeenCalled();
        model.change((writer) => writer.setAttribute("source", "2", getBlocks()[1]));
        expect(onEnd).toHaveBeenCalledOnce();
        expect(getCopy()).toEqual([ "b", "1", "2" ]);

        select(selection, part);
        model.change((writer) => writer.setSelection(getBlocks()[1], "on"));
        expect(onEnd).toHaveBeenCalledOnce();
        expect(getCopy()).toEqual([ "two" ]);

        select(selection, part);
        plugin.clear();
        plugin.clear();
        expect(onEnd).toHaveBeenCalledOnce();
        expect(getCopy()).toEqual([ "b", "one", "two" ]);
    });

    it("outlines a block only while all of it is selected", () => {
        const { document: viewDocument } = editor.editing.view;
        const getOutlined = () => [ ...document.querySelectorAll(".include-note") ]
            .map((embed) => embed.classList.contains("ck-widget_selected"));
        const selection = `<paragraph>a[b</paragraph>${block("one")}${block("two")}]`;

        select(selection, [ [ 1, 0, 1 ] ]);
        expect(getOutlined()).toEqual([ true, false ]);
        plugin.select([], onEnd);
        expect(getOutlined()).toEqual([ true, true ]);

        // `Widget` hides the selection of the page for a single block.
        const single = `<paragraph>a</paragraph>[${block("one")}]`;
        select(single, []);
        expect([ viewDocument.selection.isFake, getOutlined() ]).toEqual([ true, [ true ] ]);
        select(single, [ [ 0, 1, 3 ] ], true);
        expect([ viewDocument.selection.isFake, getOutlined() ]).toEqual([ false, [ false ] ]);
        expect(viewDocument.selection.isBackward).toBe(true);
        expect(getCopy()).toEqual([ "ne" ]);
    });

    /** Selects what `data` does in the page, with `parts`: the index of a block, and its range. */
    function select(data: string, parts: [ number, number, number ][], isBackward = false) {
        const { editing: { mapper, view }, model } = editor;
        setModelData(model, data);
        onEnd.mockReset();
        view.focus();

        const range = model.document.selection.getFirstRange();
        const [ start, end ] = [ range?.start, range?.end ].map((position) => position
            && view.domConverter.viewPositionToDom(mapper.toViewPosition(position)));
        if (!start || !end) throw new Error("Expected a selection.");
        const [ anchor, focus ] = isBackward ? [ end, start ] : [ start, end ];
        document.getSelection()
            ?.setBaseAndExtent(anchor.parent, anchor.offset, focus.parent, focus.offset);
        plugin.select(parts.map(([ index, from, to ]) => ({
            element: getElement(index), from, to
        })), onEnd);
    }

    function getElement(index: number) {
        const wrapper = document.querySelectorAll(".include-note")[index]?.firstElementChild;
        if (!wrapper) throw new Error(`No block ${index}.`);
        return wrapper;
    }

    function getBlocks() {
        const root = editor.model.document.getRoot();
        return Array.from(root?.getChildren() ?? [])
            .filter((child): child is ModelElement => child.is("element", "contentEmbed"));
    }

    function getSources() {
        return getBlocks().map((embed) => embed.getAttribute("source"));
    }

    function getCopy() {
        const { model } = editor;
        return getContent(model.getSelectedContent(model.document.selection));
    }

    function getContent(fragment: ReturnType<typeof editor.model.getSelectedContent>) {
        return Array.from(fragment.getChildren()).map((child) => {
            if (!child.is("element")) return child.is("$text") ? child.data : "";
            const [ text ] = child.getChildren();
            return child.getAttribute("source") ?? (text?.is("$text") ? text.data : "");
        });
    }

    function block(source: string, attributes = "") {
        const list = attributes && `${attributes} `;
        return `<contentEmbed boxSize="full" editable="true" hideTitle="true"`
            + ` ${list}source="${source}" sourceLanguage="text-plain"></contentEmbed>`;
    }
});
