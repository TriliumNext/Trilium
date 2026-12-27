import {
    _getModelData, _setModelData, _WIDGET_TYPE_AROUND_SELECTION_ATTRIBUTE as TYPE_AROUND_ATTRIBUTE,
    Bold, ButtonView, ClassicEditor, DropdownView, Essentials, HorizontalLine, ListItemView,
    Paragraph, SplitButtonView, Widget
} from "ckeditor5";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import ContentEmbedCaret from "./content_embed/content_embed_caret.js";
import ExtendedCodeBlock from "./content_embed/extended_code_block.js";
import InsertDateTimePlugin, { COMMAND_NAME, DATE_TIME_PRESETS } from "./insert_date_time.js";

describe("InsertDateTimePlugin", () => {
    let editor: ClassicEditor;
    let formatDateTime: ReturnType<typeof vi.fn>;

    beforeEach(async () => {
        formatDateTime = vi.fn((_date: Date, format?: string) => (format ? `<${format}>` : "2026-09-25 10:30"));
        editor = await createTestEditor([Essentials, Paragraph, Bold, HorizontalLine, InsertDateTimePlugin], {
            formatDateTime
        });
    });

    it("loads the plugin and registers the command and toolbar button", () => {
        expect(editor.plugins.get(InsertDateTimePlugin)).toBeInstanceOf(InsertDateTimePlugin);
        expect(editor.commands.get(COMMAND_NAME)).toBeDefined();
        expect(editor.ui.componentFactory.has("dateTime")).toBe(true);
    });

    it("inserts the date formatted by formatDateTime at the caret", () => {
        _setModelData(editor.model, "<paragraph>Due: []</paragraph>");
        editor.execute(COMMAND_NAME);

        expect(formatDateTime).toHaveBeenCalledWith(expect.any(Date), undefined);
        expect(_getModelData(editor.model)).toBe("<paragraph>Due: 2026-09-25 10:30[]</paragraph>");
    });

    it("replaces a selection and keeps its formatting", () => {
        _setModelData(editor.model, "<paragraph>Due: <$text bold=\"true\">[yesterday]</$text></paragraph>");
        editor.execute(COMMAND_NAME);

        expect(_getModelData(editor.model))
            .toBe("<paragraph>Due: <$text bold=\"true\">2026-09-25 10:30[]</$text></paragraph>");
    });

    it("replaces a selected widget with a paragraph holding the date", () => {
        _setModelData(editor.model, "<paragraph>a</paragraph>[<horizontalLine></horizontalLine>]");
        editor.execute(COMMAND_NAME);

        expect(_getModelData(editor.model))
            .toBe("<paragraph>a</paragraph><paragraph>2026-09-25 10:30[]</paragraph>");
    });

    it("undoes the insertion in a single step", () => {
        _setModelData(editor.model, "<paragraph>[yesterday]</paragraph>");
        editor.execute(COMMAND_NAME);
        editor.execute("undo");

        expect(_getModelData(editor.model)).toBe("<paragraph>[yesterday]</paragraph>");
    });

    it("passes a chosen format to formatDateTime", () => {
        _setModelData(editor.model, "<paragraph>[]</paragraph>");
        editor.execute(COMMAND_NAME, { format: "HH:mm" });

        expect(formatDateTime).toHaveBeenCalledWith(expect.any(Date), "HH:mm");
        expect(_getModelData(editor.model)).toBe("<paragraph><HH:mm>[]</paragraph>");
    });

    it("inserts the date in the browser's locale format without formatDateTime", async () => {
        const plainEditor = await createTestEditor([ Essentials, Paragraph, InsertDateTimePlugin ]);
        vi.useFakeTimers({ now: new Date(2026, 8, 25, 10, 30), toFake: [ "Date" ] });

        try {
            _setModelData(plainEditor.model, "<paragraph>[]</paragraph>");
            plainEditor.execute(COMMAND_NAME, { format: "HH:mm" });

            const expected = new Date(2026, 8, 25, 10, 30).toLocaleString();
            expect(_getModelData(plainEditor.model)).toBe(`<paragraph>${expected}[]</paragraph>`);
        } finally {
            vi.useRealTimers();
        }
    });

    describe("on a code block, whose code the host shows in an editor", () => {
        const CODE_BLOCK = "<contentEmbed boxSize=\"full\" editable=\"true\" hideTitle=\"true\""
            + " language=\"text-x-python\" source=\"print(1)\"></contentEmbed>";
        let insertText: ReturnType<typeof vi.fn<(embed: HTMLElement, text: string) => boolean>>;
        let codeEditor: HTMLElement;

        beforeEach(async () => {
            codeEditor = document.createElement("div");
            codeEditor.contentEditable = "true";
            insertText = vi.fn((_embed: HTMLElement, text: string) => {
                codeEditor.append(text);
                codeEditor.focus();
                return true;
            });
            editor = await createTestEditor([
                Essentials, Paragraph, Bold, HorizontalLine, Widget, ExtendedCodeBlock,
                ContentEmbedCaret, InsertDateTimePlugin
            ], {
                toolbar: [ "dateTime" ],
                formatDateTime,
                contentEmbed: {
                    inlineLanguages: [ "mermaid" ],
                    loadInline: (_source, wrapper) => wrapper.append(codeEditor),
                    insertText
                }
            });
            editor.setData("<pre><code class=\"language-text-x-python\">print(1)</code></pre>");
        });

        it("inserts the date in the editor of the block, which keeps the focus", () => {
            codeEditor.focus();
            expect(_getModelData(editor.model)).toBe(`[${CODE_BLOCK}]`);
            const embed = editor.editing.view.getDomRoot()?.querySelector("figure.include-note");

            const button = editor.ui.view.element
                ?.querySelector<HTMLElement>(".ck-splitbutton__action");
            button?.click();

            expect(_getModelData(editor.model)).toBe(`[${CODE_BLOCK}]`);
            expect(insertText).toHaveBeenCalledExactlyOnceWith(embed, "2026-09-25 10:30");
            expect(document.activeElement).toBe(codeEditor);
        });

        it("takes the focus back from the list of formats", () => {
            codeEditor.focus();
            editor.ui.view.element
                ?.querySelector<HTMLElement>(".ck-splitbutton__arrow")?.click();
            const item = editor.ui.view.element
                ?.querySelectorAll<HTMLElement>(".ck-dropdown__panel .ck-list .ck-button")[1];
            item?.focus();
            expect(document.activeElement).toBe(item);
            item?.click();

            expect(_getModelData(editor.model)).toBe(`[${CODE_BLOCK}]`);
            expect(codeEditor.textContent).toBe(`<${DATE_TIME_PRESETS[0].format}>`);
            expect(document.activeElement).toBe(codeEditor);
        });

        it("inserts the date in the code after the caret left the block and came back", () => {
            codeEditor.focus();
            editor.plugins.get(ContentEmbedCaret).leaveEmbed(codeEditor, "end");
            const selection = editor.model.document.selection;
            expect(selection.getAttribute(TYPE_AROUND_ATTRIBUTE)).toBe("after");

            codeEditor.focus();
            editor.ui.view.element
                ?.querySelector<HTMLElement>(".ck-splitbutton__action")?.click();

            expect(_getModelData(editor.model)).toBe(`[${CODE_BLOCK}]`);
            expect(codeEditor.textContent).toBe("2026-09-25 10:30");
        });

        it("inserts a paragraph at the fake caret beside the block", () => {
            editor.model.change((writer) => {
                writer.setSelectionAttribute(TYPE_AROUND_ATTRIBUTE, "before");
            });
            editor.execute(COMMAND_NAME);

            expect(insertText).not.toHaveBeenCalled();
            expect(_getModelData(editor.model))
                .toBe(`<paragraph>2026-09-25 10:30[]</paragraph>${CODE_BLOCK}`);
        });

        it("replaces an embed that shows no editor, as any other widget", () => {
            insertText.mockReturnValue(false);
            editor.execute(COMMAND_NAME);

            expect(insertText).toHaveBeenCalledOnce();
            expect(_getModelData(editor.model)).toBe("<paragraph>2026-09-25 10:30[]</paragraph>");
        });
    });

    describe("split button", () => {
        let dropdown: DropdownView;

        beforeEach(() => {
            dropdown = editor.ui.componentFactory.create("dateTime") as DropdownView;
        });

        function openList() {
            dropdown.isOpen = true;
            const items = dropdown.listView?.items;
            expect(items).toBeDefined();
            return [ ...(items ?? []) ]
                .filter((item): item is ListItemView => item instanceof ListItemView)
                .map((item) => item.children.get(0) as ButtonView);
        }

        it("inserts the date in the default format from the main button", () => {
            expect(dropdown.buttonView).toBeInstanceOf(SplitButtonView);
            // No dictionary is configured here, so `t()` renders the message id, which is the
            // English label.
            expect(dropdown.buttonView.label).toBe("Date/time");

            const spy = vi.spyOn(editor, "execute");
            dropdown.buttonView.fire("execute");
            expect(spy).toHaveBeenCalledWith(COMMAND_NAME);
        });

        it("lists the default format and every preset, labeled with the current date in it", () => {
            const labels = openList().map((button) => button.label);

            expect(labels).toEqual([ "2026-09-25 10:30", ...DATE_TIME_PRESETS.map(({ format }) => `<${format}>`) ]);
        });

        it("leaves out a preset that renders the same as the default format", () => {
            formatDateTime.mockImplementation((_date: Date, format?: string) => (format === "HH:mm" || !format ? "same" : `<${format}>`));

            const labels = openList().map((button) => button.label);
            expect(labels.filter((label) => label === "same")).toHaveLength(1);
            expect(labels).toHaveLength(DATE_TIME_PRESETS.length);
        });

        it("renders the labels again every time it opens", () => {
            openList();
            dropdown.isOpen = false;
            formatDateTime.mockImplementation(() => "later");

            expect(openList().map((button) => button.label)).toContain("later");
        });

        it("inserts the date in the format picked from the list", () => {
            const [ defaultItem, firstPreset ] = openList();
            const spy = vi.spyOn(editor, "execute");

            firstPreset.fire("execute");
            expect(spy).toHaveBeenLastCalledWith(COMMAND_NAME, { format: DATE_TIME_PRESETS[0].format });

            defaultItem.fire("execute");
            expect(spy).toHaveBeenLastCalledWith(COMMAND_NAME, { format: undefined });
        });

        it("follows the command's enabled state", () => {
            expect(dropdown.isEnabled).toBe(true);
            editor.enableReadOnlyMode("test");
            expect(dropdown.isEnabled).toBe(false);
            editor.disableReadOnlyMode("test");
        });
    });

    it("is enabled only when the editor is editable", () => {
        const command = editor.commands.get(COMMAND_NAME);
        expect(command?.isEnabled).toBe(true);

        editor.enableReadOnlyMode("test");
        expect(command?.isEnabled).toBe(false);
        editor.disableReadOnlyMode("test");
    });
});
