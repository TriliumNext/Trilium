import {
    _getModelData, _setModelData, _WIDGET_TYPE_AROUND_SELECTION_ATTRIBUTE, Bold, ButtonView,
    ClassicEditor, DropdownView, Essentials, HorizontalLine, ListItemView, Paragraph,
    SplitButtonView
} from "ckeditor5";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import ContentEmbed from "./content_embed/content_embed.js";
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

    describe("with a selected content embed", () => {
        async function createEmbedEditor(insertText: ReturnType<typeof vi.fn>) {
            return createTestEditor(
                [ Essentials, Paragraph, ContentEmbed, InsertDateTimePlugin ],
                {
                    formatDateTime,
                    contentEmbed: {
                        insertText
                    }
                }
            );
        }

        it("inserts the formatted date into the embed editor without replacing it", async () => {
            const insertText = vi.fn(() => true);
            const embedEditor = await createEmbedEditor(insertText);
            _setModelData(
                embedEditor.model,
                '[<contentEmbed boxSize="full" language="text-plain" source="abc"></contentEmbed>]'
            );

            const focusSpy = vi.spyOn(embedEditor.editing.view, "focus");
            const dropdown = embedEditor.ui.componentFactory.create("dateTime") as DropdownView;
            dropdown.buttonView.fire("execute");

            expect(insertText).toHaveBeenCalledExactlyOnceWith(
                expect.any(HTMLElement), "2026-09-25 10:30"
            );
            expect(focusSpy).not.toHaveBeenCalled();
            expect(_getModelData(embedEditor.model)).toContain("<contentEmbed");
            await embedEditor.destroy();
        });

        it("falls back to replacing the embed when its editor does not accept text", async () => {
            const insertText = vi.fn(() => false);
            const embedEditor = await createEmbedEditor(insertText);
            _setModelData(
                embedEditor.model,
                '[<contentEmbed boxSize="full" language="text-plain" source="abc"></contentEmbed>]'
            );

            embedEditor.execute(COMMAND_NAME);

            expect(insertText).toHaveBeenCalledOnce();
            expect(_getModelData(embedEditor.model)).toBe("<paragraph>2026-09-25 10:30[]</paragraph>");
            await embedEditor.destroy();
        });

        it("does not insert into the embed when the type-around caret is selected", async () => {
            const insertText = vi.fn(() => true);
            const embedEditor = await createEmbedEditor(insertText);
            _setModelData(
                embedEditor.model,
                '[<contentEmbed boxSize="full" language="text-plain" source="abc"></contentEmbed>]'
            );
            embedEditor.model.change((writer) => {
                writer.setSelectionAttribute(_WIDGET_TYPE_AROUND_SELECTION_ATTRIBUTE, "after");
            });

            embedEditor.execute(COMMAND_NAME);

            expect(insertText).not.toHaveBeenCalled();
            expect(_getModelData(embedEditor.model)).toBe("<paragraph>2026-09-25 10:30[]</paragraph>");
            await embedEditor.destroy();
        });
    });
});
