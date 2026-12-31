import {
    _getModelData as getModelData,
    _setModelData as setModelData,
    _WIDGET_TYPE_AROUND_SELECTION_ATTRIBUTE as TYPE_AROUND_ATTRIBUTE,
    BlockQuote,
    ButtonView,
    type ClassicEditor,
    Dialog,
    DropdownView,
    EmojiPicker,
    EmojiRepository,
    Essentials,
    HorizontalLine,
    IconEmoji,
    IconSpecialCharacters,
    Image,
    ImageUpload,
    MentionEditing,
    PageBreak,
    Paragraph,
    Table
} from "ckeditor5";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { createTestEditor } from "../../../test/editor-kit.js";
import UploadFilePlugin from "../file_upload/uploadfileplugin.js";
import InsertMediaPlugin from "../insert_media.js";
import TriliumSlashCommands from "../mention/slash_commands.js";
import MobileToolbarItems from "../mobile_toolbar_items.js";
import ReferenceLink from "../referencelink.js";
import SnippetsEditing from "../snippets/snippetsediting.js";
import ContentEmbed from "./content_embed.js";
import ContentEmbedInsert from "./content_embed_insert.js";

const EMBED = "<contentEmbed boxSize=\"resizable\" editable=\"true\" noteId=\"n1\"></contentEmbed>";
const HR = "<horizontalLine></horizontalLine>";
const A = "<paragraph>a</paragraph>";
const BLOCK_COMMANDS = [
    "horizontalLine", "pageBreak", "insertTable", "insertImage", "uploadImage", "insertTemplate",
    "insertContentEmbed", "insertInlineEmbed", "insertMedia"
];
const PLUGINS = [
    Essentials, Paragraph, BlockQuote, HorizontalLine, PageBreak, Table, Image, ImageUpload,
    MentionEditing, ReferenceLink, SnippetsEditing, InsertMediaPlugin, UploadFilePlugin,
    MobileToolbarItems, TriliumSlashCommands, ContentEmbed, ContentEmbedInsert
];

describe("ContentEmbedInsert", () => {
    let editor: ClassicEditor;
    let tools: ContentEmbedToolProvider;

    beforeEach(async () => {
        tools = {
            acceptsText: true,
            hasEditableFlag: true,
            getTools: () => [],
            execute: () => {},
            subscribe: () => () => {}
        };
        editor = await createTestEditor(PLUGINS, {
            contentEmbed: {
                // As the host does, replaces content on show only once the new one has loaded.
                loadNote: (_noteId, wrapper) => {
                    if (wrapper.hasChildNodes()) {
                        setTimeout(() => showContent(wrapper));
                    } else {
                        showContent(wrapper);
                    }
                },
                loadInline: (_source, wrapper) => showContent(wrapper),
                getTools: () => tools,
                sanitizeHtml: (html) => html
            },
            emoji: { definitionsUrl: createEmojiUrl() },
            formatDateTime: (_date, format = "default") => `(${format})`,
            insertMedia: { showPrompt: () => null }
        });
        await editor.plugins.get(EmojiRepository).isReady();
    });

    it("turns off the commands that would replace the selected embed", () => {
        const getEnabled = () =>
            BLOCK_COMMANDS.filter((name) => editor.commands.get(name)?.isEnabled);
        setModelData(editor.model, `<paragraph>a[]</paragraph>${EMBED}`);
        expect(getEnabled()).toEqual(BLOCK_COMMANDS);
        setModelData(editor.model, `[${EMBED}]`);
        expect(getEnabled()).toEqual([]);
        getContent().field.focus();
        expect(getTarget()).toBe("content");
        expect(getEnabled()).toEqual([]);
        setModelData(editor.model, `${EMBED}[${HR}]`);
        expect(getEnabled()).toEqual(BLOCK_COMMANDS);

        // An embed of a kind that a later version adds.
        editor.setData("<section data-trilium-embed=\"later\"><p>Fallback</p></section>");
        selectBlock(0);
        expect(editor.model.document.selection.getSelectedElement()?.name)
            .toBe("unknownContentEmbed");
        expect(getEnabled()).toEqual([]);

        // The fake caret beside the embed.
        setModelData(editor.model, `[${EMBED}]`);
        editor.model.change((writer) => {
            writer.setSelectionAttribute(TYPE_AROUND_ATTRIBUTE, "after");
        });
        expect(getEnabled()).toEqual(BLOCK_COMMANDS);
        editor.execute("horizontalLine");
        expect(getModelData(editor.model, { withoutSelection: true }))
            .toBe(`${EMBED}${HR}<paragraph></paragraph>`);
    });

    it("turns off the attachment menu and the table buttons with them", () => {
        const names = [ "attachMenu", "addImage", "insertTable", "insertTableMenu" ];
        const views = names.map(createButton);
        const getEnabled = () => views.map((view) => view.isEnabled);
        setModelData(editor.model, `<paragraph>a[]</paragraph>${EMBED}`);
        expect(getEnabled()).toEqual([ true, true, true, true ]);
        setModelData(editor.model, `[${EMBED}]`);
        expect(getEnabled()).toEqual([ false, false, false, false ]);
    });

    it("turns them on again during the change that moves the selection off the embed", () => {
        // As a drop of an image file in the text does.
        setModelData(editor.model, `${A}[${EMBED}]`);
        const command = editor.commands.get("uploadImage");
        editor.model.change((writer) => {
            expect(command?.isEnabled).toBe(false);
            writer.setSelection(editor.model.document.getRoot()?.getChild(0) ?? null, "end");
            expect(command?.isEnabled).toBe(true);
        });

        // As "Insert below" in the menu of the block does.
        setModelData(editor.model, `${A}[${EMBED}]`);
        const palette = editor.plugins.get(TriliumSlashCommands);
        const entry = palette.listAll().find(({ id }) => id === "horizontalLine");
        const embed = editor.model.document.selection.getSelectedElement();
        if (!entry || !embed) throw new Error("There is nothing to insert.");
        palette.runBeside(entry, embed, "after");
        expect(getModelData(editor.model, { withoutSelection: true }))
            .toBe(`${A}${EMBED}${HR}<paragraph></paragraph>`);
    });

    it("passes inserted text to the content that has the caret", () => {
        const insert = () => {
            editor.execute("insertText", { text: "→" });
            editor.execute("insertDateTimeToText", { format: "HH:mm" });
            editor.execute("insertDateTimeToText");
        };
        setModelData(editor.model, `<paragraph>a[]</paragraph>${EMBED}`);
        const { field } = getContent();
        insert();
        expect(getModelData(editor.model))
            .toBe(`<paragraph>a→(HH:mm)(default)[]</paragraph>${EMBED}`);
        expect(field.textContent).toBe("");

        field.focus();
        insert();
        expect(getModelData(editor.model))
            .toBe(`<paragraph>a→(HH:mm)(default)</paragraph>[${EMBED}]`);
        expect(field.textContent).toBe("→(HH:mm)(default)");
    });

    it("inserts no text over an embed whose content does not take it", () => {
        const select = () => {
            setModelData(editor.model, `${A}[${EMBED}]`);
            getContent().field.focus();
            expect(getTarget()).toBe("content");
        };
        const cases: Record<string, () => void> = {
            "no caret": () => setModelData(editor.model, `${A}[${EMBED}]`),
            "a caret in another embed": () => {
                setModelData(editor.model, `[${EMBED}]${EMBED}`);
                getContent().field.focus();
                selectBlock(1);
            },
            "the focus outside its editor": () => getContent().preview.focus(),
            "content without the flag": () => {
                tools.acceptsText = false;
                editor.ui.update();
            },
            "content that cannot be edited": () => {
                tools.hasEditableFlag = false;
                editor.ui.update();
            },
            "Editable off": () => editor.execute("toggleContentEmbedEditable"),
            "Editable off, with the source shown": () => {
                editor.execute("contentEmbedDisplayMode", { value: "split" });
                editor.execute("toggleContentEmbedEditable");
            },
            "the preview mode": () => {
                editor.execute("contentEmbedDisplayMode", { value: "preview" });
            }
        };
        for (const [ name, set ] of Object.entries(cases)) {
            Object.assign(tools, {
                acceptsText: true, hasEditableFlag: true, hasDisplayModes: true
            });
            select();
            set();
            expect(getTarget(), name).toBe("none");

            const { field } = getContent();
            const before = getModelData(editor.model);
            editor.execute("insertText", { text: "→" });
            editor.execute("insertText");
            editor.execute("insertDateTimeToText");
            expect(getModelData(editor.model), name).toBe(before);
            expect(field.textContent, name).toBe("");
        }

        setModelData(editor.model, "<paragraph>a[]</paragraph>");
        for (const name of [ "horizontalLine", "insertDateTimeToText" ]) {
            expect(editor.commands.get(name)?.isEnabled).toBe(true);
        }
    });

    it("leaves typing over the selected embed to the text editor", () => {
        const { model } = editor;
        const { selection } = model.document;
        for (const getOptions of [
            () => ({ text: "x", selection: model.createSelection(selection) }),
            () => ({ text: "x", range: selection.getFirstRange() ?? undefined })
        ]) {
            setModelData(model, `${A}[${EMBED}]`);
            getContent().field.focus();
            editor.execute("insertText", getOptions());
            expect(getModelData(model)).toBe(`${A}<paragraph>x[]</paragraph>`);
        }
    });

    it("turns the buttons that insert text on only where something takes the text", () => {
        const views = [ "dateTime", "emoji", "specialCharacters" ].map(createButton);
        const getEnabled = () => views.map((view) => view.isEnabled);
        setModelData(editor.model, `<paragraph>a[]</paragraph>${EMBED}`);
        expect(getEnabled()).toEqual([ true, true, true ]);
        getContent().field.focus();
        expect(getEnabled()).toEqual([ true, true, true ]);
        setModelData(editor.model, `[${EMBED}]`);
        expect(getEnabled()).toEqual([ false, false, false ]);

        getContent().field.focus();
        const repository = editor.plugins.get(EmojiRepository);
        repository.isRepositoryReady = false;
        expect(getEnabled()).toEqual([ true, false, true ]);
        repository.isRepositoryReady = true;
        editor.enableReadOnlyMode("spec");
        expect(getEnabled()).toEqual([ false, false, false ]);
    });

    it("opens the emoji picker, without a scroll away from the caret in the content", () => {
        const { view } = editor.editing;
        const scroll = vi.spyOn(view, "scrollToTheSelection");
        const button = createButton("emoji");
        if (!(button instanceof ButtonView)) throw new Error("It is a dropdown.");
        expect([ button.label, button.icon, button.tooltip ]).toEqual([ "Emoji", IconEmoji, true ]);
        const picker = editor.plugins.get(EmojiPicker);
        const showUI = vi.spyOn(picker, "showUI").mockReturnValue(undefined);

        setModelData(editor.model, `<paragraph>a[]</paragraph>${EMBED}`);
        button.fire("execute");
        expect([ scroll.mock.calls.length, showUI.mock.calls.length ]).toEqual([ 1, 1 ]);
        getContent().field.focus();
        button.fire("execute");
        expect([ scroll.mock.calls.length, showUI.mock.calls.length ]).toEqual([ 1, 2 ]);
    });

    it("opens the dialog of CKEditor from the special characters button", () => {
        const button = createButton("specialCharacters");
        if (!(button instanceof ButtonView)) throw new Error("It is a dropdown.");
        expect([ button.label, button.icon, button.tooltip, button.isToggleable ])
            .toEqual([ "Special characters", IconSpecialCharacters, true, true ]);

        const dialog = editor.plugins.get(Dialog);
        button.fire("execute");
        expect([ dialog.id, button.isOn ]).toEqual([ "specialCharacters", true ]);
        button.fire("execute");
        expect([ dialog.id, button.isOn ]).toEqual([ null, false ]);
    });

    it("gives the content its focus back when the toolbar gives it to the text", async () => {
        const toolbarButton = addToolbarButton();
        const { view } = editor.editing;
        tools.hasDisplayModes = true;
        setModelData(editor.model, `[${EMBED}]`);
        const { field } = getContent();

        // The menu gives the focus back before its command runs, and the button after it.
        field.focus();
        toolbarButton.focus();
        view.focus();
        editor.execute("insertText", { text: "→" });
        view.focus();
        expect(document.activeElement).toBe(toolbarButton);
        expect(field.textContent).toBe("→");
        await Promise.resolve();
        expect(document.activeElement).toBe(field);

        // The command opens a dialog, which gives the focus back once it closes.
        const dialog = addToolbarButton();
        toolbarButton.focus();
        view.focus();
        dialog.focus();
        await Promise.resolve();
        expect(document.activeElement).toBe(dialog);
        view.focus();
        await Promise.resolve();
        expect(document.activeElement).toBe(field);

        // The menu that had the focus closes after its command.
        const menu = addToolbarButton();
        menu.focus();
        view.focus();
        menu.remove();
        await Promise.resolve();
        expect(document.activeElement).toBe(field);

        // The command changes the embed, and leaves the content with the caret in place.
        const embed = editor.model.document.selection.getSelectedElement();
        for (const value of [ "split", "source" ]) {
            toolbarButton.focus();
            editor.execute("contentEmbedDisplayMode", { value });
            expect(embed?.getAttribute("displayMode")).toBe(value);
            view.focus();
            await Promise.resolve();
            expect(document.activeElement, value).toBe(field);
        }

        // The command removes the embed.
        toolbarButton.focus();
        view.focus();
        editor.execute("deleteContentEmbed");
        await Promise.resolve();
        expect(document.activeElement).toBe(view.getDomRoot());
    });

    it("leaves the selection on the embed as the toolbar gives the focus back", async () => {
        // The text editor reads the selection of the page when it takes the focus.
        const toolbarButton = addToolbarButton();
        const { view } = editor.editing;
        const root = view.getDomRoot();
        setModelData(editor.model, `${A}[${EMBED}]`);
        root?.focus();
        await waitForFocus();
        toolbarButton.focus();
        getSelection()?.collapse(root?.firstChild ?? null, 0);
        await waitForFocus();

        getContent().field.focus();
        toolbarButton.focus();
        view.focus();
        expect(getModelData(editor.model)).toBe(`${A}[${EMBED}]`);
        expect(getTarget()).toBe("content");
    });

    it("gives a code block its focus back after a command that moves it", async () => {
        const toolbarButton = addToolbarButton();
        const block = "<contentEmbed boxSize=\"full\" editable=\"true\" source=\"x\""
            + " sourceLanguage=\"text-plain\"></contentEmbed>";
        setModelData(editor.model, `[${block}]`);
        const { field } = getContent();
        field.focus();
        toolbarButton.focus();
        editor.execute("blockQuote");
        editor.editing.view.focus();
        await Promise.resolve();
        expect(getModelData(editor.model)).toBe(`<blockQuote>[${block}]</blockQuote>`);
        expect(document.activeElement).toBe(field);
        expect(getTarget()).toBe("content");
    });

    it("keeps the embed selected as the text editor takes the focus from it", async () => {
        const toolbarButton = addToolbarButton();
        const { view } = editor.editing;
        const fromContent = (name: string, options?: object) => () => {
            getContent().field.focus();
            toolbarButton.focus();
            editor.execute(name, options);
        };
        const cases: Record<string, () => unknown> = {
            "the preview mode": fromContent("contentEmbedDisplayMode", { value: "preview" }),
            "Editable off": fromContent("toggleContentEmbedEditable"),
            // Loads the content again.
            "another box size": fromContent("contentEmbedBoxSize", { value: "full" }),
            "a menu outside the editor": async () => {
                fromContent("toggleContentEmbedEditable")();
                await waitForFocus();
            },
            "a dialog": () => getSelection()?.collapse(document.body, 0)
        };
        tools.hasDisplayModes = true;
        for (const [ name, run ] of Object.entries(cases)) {
            setModelData(editor.model, `${A}[${EMBED}]`);
            toolbarButton.focus();
            getSelection()?.removeAllRanges();
            await waitForFocus();
            // A press on the embed focuses the text editor, then the content, before the page
            // reports the selection that the text editor sets.
            view.focus();
            getContent().preview.focus();
            await waitForFocus();

            await run();
            view.focus();
            await waitForFocus();
            expect(document.activeElement, name).toBe(view.getDomRoot());
            const { selection } = editor.model.document;
            expect(selection.getSelectedElement()?.name, name).toBe("contentEmbed");
            expect(getTarget(), name).toBe("none");
        }
    });

    it("takes a selection of the text that the page reports without the focus", async () => {
        const toolbarButton = addToolbarButton();
        const { view } = editor.editing;
        // The editor of an included note is in the content of an embed.
        const host = document.body.appendChild(document.createElement("div"));
        onTestFinished(() => host.remove());
        host.dataset.ckeIgnoreEvents = "true";

        for (const isNested of [ false, true ]) {
            if (isNested) host.append(editor.ui.element ?? "");
            setModelData(editor.model, `<paragraph>[]abc</paragraph>${EMBED}`);
            view.focus();
            await waitForFocus();
            getSelection()?.collapse(view.getDomRoot()?.querySelector("p")?.firstChild ?? null, 2);
            toolbarButton.focus();
            await waitForFocus();
            expect(getModelData(editor.model)).toBe(`<paragraph>[]abc</paragraph>${EMBED}`);
            view.focus();
            expect(getModelData(editor.model)).toBe(`<paragraph>ab[]c</paragraph>${EMBED}`);
        }
    });

    it("leaves the focus in the text once the caret has left the content", async () => {
        const toolbarButton = addToolbarButton();
        const { view } = editor.editing;
        const root = view.getDomRoot();
        const cases: Record<string, () => void> = {
            "from the content": () => view.focus(),
            "a press on the title row": () => {
                toolbarButton.focus();
                getContent().title.dispatchEvent(
                    new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
            },
            "Editable off": () => {
                toolbarButton.focus();
                editor.execute("toggleContentEmbedEditable");
                view.focus();
            },
            "the selection in the text": () => {
                toolbarButton.focus();
                editor.model.change((writer) => {
                    writer.setSelection(editor.model.document.getRoot()?.getChild(0) ?? null, 0);
                });
                view.focus();
            }
        };
        for (const [ name, leave ] of Object.entries(cases)) {
            setModelData(editor.model, `${A}[${EMBED}]`);
            getContent().field.focus();
            leave();
            await Promise.resolve();
            expect(document.activeElement, name).toBe(root);
            expect(getTarget(), name).not.toBe("content");

            // The caret does not come back with the next focus from the toolbar either.
            toolbarButton.focus();
            view.focus();
            await Promise.resolve();
            expect(document.activeElement, name).toBe(root);
        }
    });

    it("keeps the caret for a press in the content, and ignores the rest of the page", () => {
        const toolbarButton = addToolbarButton();
        setModelData(editor.model, `[${EMBED}]`);
        const { field, preview } = getContent();
        field.focus();
        for (const element of [ preview, toolbarButton ]) {
            element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
            expect(getTarget()).toBe("content");
        }
        toolbarButton.focus();
        expect(getTarget()).toBe("content");
    });

    it("tells its own embeds from the one around it", () => {
        // The editor of an included note is in the content of an embed.
        const host = document.body.appendChild(document.createElement("div"));
        onTestFinished(() => host.remove());
        host.className = "include-note-content";
        host.append(editor.ui.element ?? "");
        setModelData(editor.model, `[${EMBED}]`);
        const { field, title } = getContent();
        field.focus();
        addToolbarButton().focus();
        expect(getTarget()).toBe("content");
        title.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        expect(getTarget()).toBe("none");
    });

    function createButton(name: string) {
        const view = editor.ui.componentFactory.create(name);
        if (view instanceof ButtonView || view instanceof DropdownView) return view;
        throw new Error(`"${name}" is not a button.`);
    }

    function selectBlock(index: number) {
        editor.model.change((writer) => {
            writer.setSelection(editor.model.document.getRoot()?.getChild(index) ?? null, "on");
        });
    }

    function getTarget() {
        return editor.plugins.get(ContentEmbedInsert).insertTarget;
    }

    /** The parts of the first embed that `showContent()` renders. */
    function getContent() {
        const root = editor.editing.view.getDomRoot();
        const get = (selector: string) => {
            const element = root?.querySelector<HTMLElement>(selector);
            if (!element) throw new Error(`The editor shows no "${selector}".`);
            return element;
        };
        const [ field, preview ] = [ get(".field"), get(".preview") ];
        return { title: get(".include-note-title-row"), field, preview };
    }
});

/** Renders an embed with a field that takes text, and a preview that takes only the focus. */
function showContent(wrapper: HTMLElement) {
    wrapper.innerHTML = "<div class=\"include-note-title-row\">Title</div>"
        + "<div class=\"include-note-content\"><p class=\"field\" contenteditable=\"true\"></p>"
        + "<p class=\"preview\" tabindex=\"0\"></p></div>";
    const box = wrapper.querySelector(".include-note-content");
    const field = wrapper.querySelector<HTMLElement>(".field");
    box?.addEventListener("insertText", (event) => {
        field?.append(event instanceof CustomEvent ? event.detail : "");
    });
    box?.addEventListener("restoreFocus", () => field?.focus());
}

/** Adds a button that stands for the toolbar, outside the editing root. */
function addToolbarButton() {
    const button = document.body.appendChild(document.createElement("button"));
    onTestFinished(() => button.remove());
    return button;
}

/** Waits for the time after which the view of CKEditor takes a change of the focus into account. */
function waitForFocus() {
    return new Promise((resolve) => setTimeout(resolve, 60));
}

function createEmojiUrl() {
    const definitions = [
        { annotation: "grinning face", emoji: "😀", group: 0, order: 1, version: 1, shortcodes: [] }
    ];
    const blob = new Blob([ JSON.stringify(definitions) ], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    onTestFinished(() => URL.revokeObjectURL(url));
    return url;
}
