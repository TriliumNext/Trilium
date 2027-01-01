import { indentUnit, language as languageFacet } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import { AttributeEditor, EmbedHistory, type InlineEmbedSource } from "@triliumnext/ckeditor5";
import VanillaCodeMirror from "@triliumnext/codemirror";
import { Tooltip } from "bootstrap";
import moveVerticalIcon from "boxicons/svg/regular/bx-move-vertical.svg?raw";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import Component from "../../../components/component";
import type { SaveState } from "../../../components/note_context";
import FAttachment from "../../../entities/fattachment";
import FBlob from "../../../entities/fblob";
import type FNote from "../../../entities/fnote";
import contextMenu from "../../../menus/context_menu";
import attributes from "../../../services/attributes";
import { copyTextWithToast } from "../../../services/clipboard_ext";
import { setupClipboardImageEmbed } from "../../../services/clipboard_image_embed";
import type { ContentEditor } from "../../../services/content_renderer";
import froca from "../../../services/froca";
import keyboard_actions from "../../../services/keyboard_actions";
import LoadResults from "../../../services/load_results";
import options from "../../../services/options";
import search from "../../../services/search";
import {
    buildCodeViewTextEditor, buildVimPlugin, getEmbedMenuItems, runEmbedMenuItem, summarizeMenuItem
} from "../../../test/content_embed";
import { buildNote } from "../../../test/easy-froca";
import { ParentComponent } from "../../react/react_utils";
import { CodeMirrorFindTarget } from "../../find_in_code";
import { SCROLL_RAIL_MEASURE_EVENT } from "../../scroll_rail_markers";
import { NoteSaves } from "../text/attachment_saves";
import {
    getContentEmbedTools, getEmbedCodeEditor, getEmbedFindTarget, MountedEmbedContext
} from "../text/content_embed_tools";
import EmbedHistories from "../text/embed_history";
import CodeEmbed, { InlineCodeEmbed } from "./CodeEmbed";
import { renderCodeEmbedPlaceholder } from "./CodeEmbedEditor";

vi.mock("../../../services/i18n", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    t: (key: string, values?: Record<string, unknown>) =>
        values ? `${key} ${Object.values(values).join(" ")}` : key
}));

vi.mock("../../../services/clipboard_ext", () => ({ copyTextWithToast: vi.fn() }));

const buildTypeCompletion = vi.hoisted(() => vi.fn(
    async (_mime: string) => ({ extensions: [], complete: null })
));
vi.mock("@triliumnext/codemirror/src/type_completion/index.js", async (importOriginal) => ({
    ...await importOriginal<object>(),
    buildTypeCompletion
}));

// `CodeEditor` reads the theme as a string, and the line numbers set to Auto from the option.
for (const name of [ "codeNoteTheme", "codeBlockTheme" ] as const) {
    options.set(name, "");
}
for (const name of [ "codeLineNumbersEnabled", "codeBlockLineNumbers" ] as const) {
    options.set(name, "true");
}

const parent = new Component();
const figures: HTMLElement[] = [];

afterEach(() => {
    for (const figure of figures) {
        const box = figure.querySelector(".include-note-content");
        if (box) act(() => render(null, box));
        figure.remove();
    }
    figures.length = 0;
    vi.restoreAllMocks();
});

describe("CodeEmbed", () => {
    it("shows the content read-only, and offers the Editable toggle only where it can edit", async () => {
        const note = buildCodeNote("print(1)");
        const { figure } = await mount(note, buildEditor());
        const view = await findView(figure, true);
        expect([ view.state.doc.toString(), view.state.readOnly ]).toEqual([ "print(1)", true ]);
        const tools = getContentEmbedTools(figure);
        expect([
            tools?.hasEditableFlag, tools?.boxSizeIcon, tools?.hasPositions,
            tools?.hiddenToolbarItems
        ]).toEqual([ true, moveVerticalIcon, false, undefined ]);
        expect(moveVerticalIcon).toContain("<svg");

        const { figure: locked } = await mount(note, buildEditor({ canEdit: () => false }), {
            isEditable: true
        });
        expect((await findView(locked, true)).state.readOnly).toBe(true);
        expectBoxSizeIconAlone(locked);

        const readOnly = buildNote({
            title: "Fixed", type: "code", mime: "text/x-python", content: "", "#readOnly": ""
        });
        const { figure: fixed } = await mount(readOnly, buildEditor());
        expectBoxSizeIconAlone(fixed);

        // Without an editor, as in a read-only text note.
        const { figure: shown } = await mount(note, undefined, { isEditable: true });
        const shownView = await findView(shown, true);
        expect([ shownView.state.doc.toString(), shownView.state.readOnly ])
            .toEqual([ "print(1)", true ]);
        expectBoxSizeIconAlone(shown);
    });

    it("edits with CodeMirror while the toggle is on, and saves only the changes", async () => {
        const editor = buildEditor();
        const { figure } = await mount(buildCodeNote("print(1)"), editor, { isEditable: true });

        const view = await findView(figure);
        expect([ view.state.doc.toString(), view.state.readOnly ]).toEqual([ "print(1)", false ]);
        expect(figure.querySelector(".code-embed-editor.read-only")).toBeNull();
        expect(editor.scheduleSave).not.toHaveBeenCalled();

        act(() => view.dispatch({ changes: { from: 0, insert: "# " } }));
        expect(editor.scheduleSave).toHaveBeenCalledOnce();
        const getContent = vi.mocked(editor.scheduleSave).mock.calls[0][0];
        expect(getContent()).toBe("# print(1)");
    });

    it("takes the text and the focus from the text editor while the toggle is on", async () => {
        const getAction = vi.spyOn(keyboard_actions, "getAction")
            .mockResolvedValue({ effectiveShortcuts: [ "Alt+T" ] } as never);
        const { textEditor, editable } = buildCodeViewTextEditor();
        const editor = buildEditor();
        const { figure } = await mount(buildCodeNote("print(1)"), editor, {
            isEditable: true, container: editable
        });
        const view = await findView(figure);
        expect(getContentEmbedTools(figure)?.acceptsText).toBe(true);
        const send = (name: string, detail?: string) => act(() => {
            figure.querySelector(".include-note-content")
                ?.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
        });

        act(() => view.dispatch({ selection: { anchor: 6, head: 7 } }));
        send("insertText", "→");
        expect([ view.state.doc.toString(), view.state.selection.main.head ])
            .toEqual([ "print(→)", 7 ]);
        expect(editor.scheduleSave).toHaveBeenCalledOnce();
        expect(view.hasFocus).toBe(false);
        send("restoreFocus");
        expect(view.hasFocus).toBe(true);

        // The text editor hears no key pressed in the embed.
        expect(getAction).toHaveBeenCalledWith("insertDateTimeToText", true);
        const event = new KeyboardEvent("keydown", {
            key: "t", code: "KeyT", altKey: true, bubbles: true, cancelable: true
        });
        view.contentDOM.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        expect(textEditor.execute).toHaveBeenCalledExactlyOnceWith("insertDateTimeToText");

        await act(async () => {
            figure.removeAttribute("data-editable");
            await Promise.resolve();
        });
        expect(view.state.readOnly).toBe(true);
        send("insertText", "→");
        expect(view.state.doc.toString()).toBe("print(→)");
    });

    it("lists the snippets of its language after a slash while the toggle is on", async () => {
        const snippet = buildNote({
            title: "Greeting", type: "code", mime: "text/x-python", content: "print('hi')"
        });
        const searchForNotes = vi.spyOn(search, "searchForNotes").mockResolvedValue([ snippet ]);
        const { figure } = await mount(buildCodeNote(""), buildEditor(), { isEditable: true });
        const view = await findView(figure);
        expect(searchForNotes).toHaveBeenCalledWith("#snippet");

        view.focus();
        const rows = () => [
            ...document.querySelectorAll(".note-autocomplete-menu [role=option]")
        ];
        // Typed again until the snippets have loaded, as a list opens only where it has entries.
        await vi.waitFor(() => {
            act(() => view.dispatch({
                changes: { from: 0, to: view.state.doc.length, insert: "/" },
                selection: { anchor: 1 }
            }));
            expect(rows().map((row) => row.textContent))
                .toEqual([ expect.stringContaining("Greeting") ]);
        });
        view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", {
            key: "Enter", bubbles: true, cancelable: true
        }));
        await vi.waitFor(() => expect(view.state.doc.toString()).toBe("print('hi')"));
    });

    it("lets the find search the editor, and replace only while it edits", async () => {
        const { figure } = await mount(buildCodeNote("print(1)\nprint(2)"), buildEditor(), {
            isEditable: true
        });
        const view = await findView(figure);
        const target = getEmbedFindTarget(figure);
        if (!(target instanceof CodeMirrorFindTarget)) throw new Error("Expected a code target.");
        const onContentChange = vi.fn();
        const stopWatching = target.watchContent(onContentChange);

        expect(await target.find("print", { matchCase: false, wholeWord: false })).toBe(2);
        expect(figure.querySelectorAll(".cm-activeMatch")).toHaveLength(0);
        act(() => target.highlight(1));
        expect(figure.querySelectorAll(".cm-activeMatch")).toHaveLength(1);
        act(() => target.highlight(null));
        expect(figure.querySelectorAll(".cm-activeMatch")).toHaveLength(0);
        expect(target.getFirstMatchBelow(-Infinity)).toBe(0);
        expect(target.getFirstMatchBelow(Infinity)).toBeNull();
        expect(onContentChange).not.toHaveBeenCalled();

        expect(await target.replace(1, "log")).toBe(1);
        expect(view.state.doc.toString()).toBe("print(1)\nlog(2)");
        expect(onContentChange).toHaveBeenCalledOnce();
        const select = target.close(0);
        expect(figure.querySelectorAll(".cm-searchMatch")).toHaveLength(0);
        expect([ view.state.selection.main.from, view.state.selection.main.to ])
            .not.toEqual([ 0, 5 ]);
        select?.();
        expect([ view.state.selection.main.from, view.state.selection.main.to ]).toEqual([ 0, 5 ]);
        stopWatching();
        act(() => view.dispatch({ changes: { from: 0, insert: "#" } }));
        expect(onContentChange).toHaveBeenCalledOnce();

        await act(async () => {
            delete figure.dataset.editable;
            await Promise.resolve();
        });
        expect(await findView(figure, true)).toBe(view);
        expect(getEmbedFindTarget(figure)).toBe(target);
        expect(await target.find("print", { matchCase: false, wholeWord: false })).toBe(1);
        expect(target.canReplace()).toBe(false);
        expect(await target.replace(0, "log")).toBe(1);
        expect(await target.replaceAll("log")).toBe(1);
        expect(view.state.doc.toString()).toBe("#print(1)\nlog(2)");
    });

    it("names drawn matches by text, others by line; reports heights while searching", async () => {
        const { figure } = await mount(buildCodeNote("print(1)\nprint(2)"), buildEditor(), {
            isEditable: true
        });
        const view = await findView(figure);
        const target = getEmbedFindTarget(figure);
        if (!(target instanceof CodeMirrorFindTarget)) throw new Error("Expected a code target.");
        const performFind = vi.spyOn(view as unknown as VanillaCodeMirror, "performFind");
        const check = () => true;
        const options = { matchCase: false, wholeWord: false };

        await target.find("print", options, check);
        expect(performFind).toHaveBeenLastCalledWith("print", false, false, false, check);
        const rects = vi.spyOn(Element.prototype, "getBoundingClientRect");
        const lines = [ ...figure.querySelectorAll(".cm-line") ];
        const lineOf = (range: unknown) => range instanceof Range
            ? lines.findIndex((line) => line.contains(range.startContainer))
            : null;
        const drawn = target.getMatchTargets();
        expect(drawn.map((range) => range instanceof Range && range.toString()))
            .toEqual([ "print", "print" ]);
        expect(drawn.map(lineOf)).toEqual([ 0, 1 ]);

        // A match outside the drawn ranges has no text in the page.
        const visibleRanges = vi.spyOn(view, "visibleRanges", "get")
            .mockReturnValue([ { from: 0, to: 8 } ]);
        const lineTop = (position: number) =>
            view.lineBlockAt(position).top + view.documentPadding.top;
        const partly = target.getMatchTargets();
        expect(lineOf(partly[0])).toBe(0);
        expect(partly[1]).toEqual({ within: view.scrollDOM, offset: lineTop(9) });
        expect(rects).not.toHaveBeenCalled();
        rects.mockRestore();
        visibleRanges.mockRestore();
        expect(target.countMatches()).toBe(2);

        // While it searches, each change of the editor's heights reaches the scroll rail.
        const onMeasure = vi.fn();
        figure.addEventListener(SCROLL_RAIL_MEASURE_EVENT, onMeasure);
        act(() => view.dispatch({ changes: { from: 0, insert: "\n" } }));
        expect(onMeasure).toHaveBeenCalledOnce();
        target.close(null);
        act(() => view.dispatch({ changes: { from: 0, insert: "\n" } }));
        expect(onMeasure).toHaveBeenCalledOnce();
        act(() => view.dispatch({ changes: { from: 0, to: 2 } }));
        await target.find("print", options, check);

        // A write whose check fails in the frame of its search after the edit keeps the edit.
        const isWanted = () => false;
        await act(async () => {
            await target.replaceAll("log", isWanted);
        });
        expect(view.state.doc.toString()).toBe("log(1)\nlog(2)");
        expect(performFind).toHaveBeenLastCalledWith("print", false, false, false, isWanted);
        expect(figure.querySelectorAll(".cm-searchMatch")).toHaveLength(0);
        expect(target.countMatches()).toBe(0);
    });

    it("keeps its edits on the text note's undo stack, read-only and remounted too", async () => {
        const element = document.createElement("div");
        document.body.append(element);
        const textEditor = await AttributeEditor.create(element, {
            licenseKey: "GPL", extraPlugins: [ EmbedHistory ]
        });
        const histories = new EmbedHistories(() => textEditor);
        const note = buildCodeNote("x");
        const editor = buildSavingEditor(note, histories);
        const { figure } = await mount(note, editor, { isEditable: true });
        let view = await findView(figure);
        const outside = vi.fn();
        figure.addEventListener("keydown", outside);

        // Content saved elsewhere loads outside the undo stack.
        note.getBlob = async () => buildBlob("a");
        const noteSaved = new LoadResults([]);
        noteSaved.addNoteContent(note.noteId, "any-component");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults: noteSaved });
        });
        await vi.waitFor(() => expect(view.state.doc.toString()).toBe("a"));
        expect(textEditor.commands.get("undo")?.isEnabled).toBe(false);

        act(() => view.dispatch({ changes: { from: 1, insert: "b" }, userEvent: "input.type" }));
        act(() => textEditor.execute("undo"));
        expect([ view.state.doc.toString(), editor.getUnsavedContent() ]).toEqual([ "a", "a" ]);
        act(() => textEditor.execute("redo"));
        expect([ view.state.doc.toString(), editor.getUnsavedContent() ]).toEqual([ "ab", "ab" ]);

        // The undo keys of the embed undo the note, while read-only as well.
        await act(async () => {
            delete figure.dataset.editable;
            await Promise.resolve();
        });
        view = await findView(figure, true);
        act(() => pressKey(view.contentDOM, "z"));
        expect(view.state.doc.toString()).toBe("a");
        expect(outside).not.toHaveBeenCalled();

        // The next step applies to a remounted editor.
        const box = figure.querySelector(".include-note-content");
        if (box) act(() => render(null, box));
        figure.remove();
        const { figure: remounted } = await mount(note, editor, {
            isEditable: true, content: editor.getUnsavedContent()
        });
        view = await findView(remounted);
        act(() => pressKey(view.contentDOM, "y"));
        expect([ view.state.doc.toString(), editor.getUnsavedContent() ]).toEqual([ "ab", "ab" ]);

        await textEditor.destroy();
        element.remove();
    });

    it("switches the same CodeMirror to editing and back, and releases the edits", async () => {
        const note = buildCodeNote("a");
        const editor = buildSavingEditor(note);
        const { figure } = await mount(note, editor);
        const view = await findView(figure, true);

        await act(async () => {
            figure.dataset.editable = "true";
            await Promise.resolve();
        });
        expect(await findView(figure)).toBe(view);
        expect(view.state.readOnly).toBe(false);
        act(() => view.dispatch({ changes: { from: 1, insert: "b" } }));
        expect(editor.getUnsavedContent()).toBe("ab");

        await act(async () => {
            delete figure.dataset.editable;
            await Promise.resolve();
        });
        expect(editor.getUnsavedContent()).toBe("ab");
        expect(await findView(figure, true)).toBe(view);
        expect([ view.state.doc.toString(), view.state.readOnly ]).toEqual([ "ab", true ]);
        expect(figure.querySelectorAll(".cm-editor")).toHaveLength(1);
    });

    it("offers the language and tab width menus of a note on the toolbar of its embed", async () => {
        options.set("codeNoteTabWidth", "4");
        options.set("codeNoteIndentWithTabs", "false");
        options.set("codeNotesMimeTypes", JSON.stringify([ "text/x-python" ]));
        vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        let unsavedContent: string | undefined;
        const editor = buildEditor({
            getUnsavedContent: () => unsavedContent,
            scheduleSave: vi.fn((getContent: () => string) => {
                unsavedContent = getContent();
            })
        });
        const { figure } = await mount(buildCodeNote("if a:\n    b"), editor);
        const tools = getContentEmbedTools(figure);
        expect(tools?.hasEditableFlag).toBe(true);
        expect(tools?.getTools().map(({ id, label, text, opensMenu }) => ({
            id, label, text, opensMenu
        }))).toEqual([
            {
                id: "codeLanguage", label: "status_bar.code_note_switcher", text: "Python",
                opensMenu: true
            },
            {
                id: "tabWidth", label: "status_bar.tab_width_title",
                text: "status_bar.tab_width_spaces_short 4", opensMenu: true
            }
        ]);

        const reindentTo = (title: string) => selectMenuItem(figure, "tabWidth", title, true);
        const getLastSave = () => vi.mocked(editor.scheduleSave).mock.lastCall?.[0]();

        // The content, which is saved, and which the read-only editor shows.
        const readOnlyView = await findView(figure, true);
        await reindentTo("status_bar.tab_width_style_tabs");
        expect(getLastSave()).toBe("if a:\n\tb");
        await vi.waitFor(() => expect(readOnlyView.state.doc.toString()).toBe("if a:\n\tb"));

        // The editor while it is open, then the content again once it closes.
        await act(async () => {
            figure.dataset.editable = "true";
            await Promise.resolve();
        });
        const view = await findView(figure);
        act(() => view.dispatch({ changes: { from: 0, insert: "# " } }));
        await reindentTo("status_bar.tab_width_spaces 8");
        expect(view.state.doc.toString()).toBe("# if a:\n        b");
        await act(async () => {
            delete figure.dataset.editable;
            await Promise.resolve();
        });
        await reindentTo("status_bar.tab_width_spaces 2");
        expect(getLastSave()).toBe("# if a:\n    b");
        const closedView = await findView(figure, true);
        await vi.waitFor(() => expect(closedView.state.doc.toString()).toBe("# if a:\n    b"));
    });

    it("re-indents another embed's unsaved changes as a step of the note's undo", async () => {
        options.set("codeNoteTabWidth", "4");
        options.set("codeNoteIndentWithTabs", "false");
        options.set("codeNotesMimeTypes", JSON.stringify([ "text/x-python" ]));
        vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const element = document.createElement("div");
        document.body.append(element);
        const textEditor = await AttributeEditor.create(element, {
            licenseKey: "GPL", extraPlugins: [ EmbedHistory ]
        });
        const note = buildCodeNote("if a:\n    b");
        const editor = buildSavingEditor(note, new EmbedHistories(() => textEditor));
        const { figure: editing } = await mount(note, editor, { isEditable: true });
        const { figure: previewing } = await mount(note, editor);
        const view = await findView(editing);
        act(() => view.dispatch({ changes: { from: 0, insert: "# " } }));

        await selectMenuItem(previewing, "tabWidth", "status_bar.tab_width_style_tabs", true);
        expect(editor.getUnsavedContent()).toBe("# if a:\n\tb");
        act(() => textEditor.execute("undo"));
        expect(editor.getUnsavedContent()).toBe("# if a:\n    b");

        await textEditor.destroy();
        element.remove();
    });

    it("keeps the language and indentation of a file in its embed, set from its toolbar", async () => {
        options.set("codeNoteTabWidth", "4");
        options.set("codeNoteIndentWithTabs", "false");
        options.set("codeNotesMimeTypes", JSON.stringify([ "text/x-python", "text/x-sh" ]));
        vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const setMimeType = vi.spyOn(VanillaCodeMirror.prototype, "setMimeType");
        const editor = buildEditor();
        const { textEditor, editable } = buildCodeViewTextEditor();
        const { figure } = await mount(buildAttachment("script.py"), editor, {
            content: "if a:\n  b",
            mime: "text/x-python",
            codeLanguage: "text/x-sh",
            embedAttributes: { "data-code-language": "text/x-sh", "data-code-tab-width": "2" },
            container: editable
        });
        const tools = getContentEmbedTools(figure);
        expect(tools?.hasEditableFlag).toBe(true);
        expect(tools?.getTools().map((tool) => tool.text))
            .toEqual([ "Shell (bash)", "status_bar.tab_width_spaces_short 2" ]);
        await findView(figure, true);
        expect(setMimeType).toHaveBeenLastCalledWith("text/x-sh");

        const select = (id: string, title: string, isReindent = false) =>
            selectMenuItem(figure, id, title, isReindent);

        // The language of the file's name is its default, which the embed then leaves out.
        await select("codeLanguage", "Python");
        expect(textEditor.execute)
            .toHaveBeenLastCalledWith("setContentEmbedCodeView", { language: null });
        await vi.waitFor(() => expect(setMimeType).toHaveBeenLastCalledWith("text/x-python"));
        await select("codeLanguage", "Plain text");
        expect(figure.getAttribute("data-code-language")).toBe("text/plain");
        await vi.waitFor(() => expect(setMimeType).toHaveBeenLastCalledWith("text/plain"));

        // The indentation, which a re-indent sets with the content, as one change.
        await select("tabWidth", "status_bar.tab_width_style_tabs");
        await select("tabWidth", "status_bar.tab_width_spaces 4", true);
        expect(vi.mocked(editor.scheduleSave).mock.lastCall?.[0]()).toBe("if a:\n    b");
        expect(textEditor.execute.mock.calls.slice(-2).map(([ , codeView ]) => codeView))
            .toEqual([
                { tabWidth: undefined, indentWithTabs: true },
                { tabWidth: 4, indentWithTabs: false }
            ]);
        expect([ "data-code-tab-width", "data-code-indent-with-tabs" ]
            .map((name) => figure.getAttribute(name))).toEqual([ "4", "false" ]);

        // CodeMirror follows the indentation of the embed.
        figure.setAttribute("data-code-tab-width", "2");
        figure.setAttribute("data-code-indent-with-tabs", "true");
        await act(async () => {
            figure.dataset.editable = "true";
            await Promise.resolve();
        });
        const view = await findView(figure);
        const { indentUnit } = await import("@codemirror/language");
        expect([ view.state.tabSize, view.state.facet(indentUnit) ]).toEqual([ 2, "\t" ]);

        // Nothing changes without the text editor of the embed.
        textEditor.execute.mockClear();
        textEditor.selectEmbedAt.mockReturnValue(false);
        await select("tabWidth", "status_bar.tab_width_spaces 8");
        expect(textEditor.execute).not.toHaveBeenCalled();
    });

    it("offers the line wrapping and line numbers of a note in the menu of its embed", async () => {
        const setLabel = vi.spyOn(attributes, "setLabel").mockResolvedValue(undefined);
        const removeLabel = vi.spyOn(attributes, "removeOwnedLabelByName")
            .mockResolvedValue(undefined as never);
        const { textEditor, editable } = buildCodeViewTextEditor();
        const note = buildNote({
            title: "Script", type: "code", mime: "text/x-python", content: "a",
            "#wrapLines": "false"
        });
        const { figure } = await mount(note, buildEditor(), {
            hasCodeLineNumbers: false,
            embedAttributes: { "data-code-line-numbers": "false" },
            container: editable
        });
        expect(getEmbedMenuItems(figure).map(summarizeMenuItem)).toEqual([
            {
                title: "note_actions.word_wrap",
                items: [
                    { title: "note_actions.word_wrap_auto", checked: false },
                    { title: "note_actions.word_wrap_on", checked: false },
                    { title: "note_actions.word_wrap_off", checked: true }
                ]
            },
            {
                title: "link_context_menu.line_numbers",
                items: [
                    { title: "link_context_menu.line_numbers_auto", checked: false },
                    { title: "link_context_menu.line_numbers_on", checked: false },
                    { title: "link_context_menu.line_numbers_off", checked: true }
                ]
            }
        ]);
        const view = await findView(figure, true);
        expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(false);
        expect(figure.querySelector(".cm-lineNumbers")).toBeNull();

        // The line wrapping is the `#wrapLines` label of the note.
        await runEmbedMenuItem(figure, 0, 0);
        expect(removeLabel).toHaveBeenCalledWith(note, "wrapLines");
        await runEmbedMenuItem(figure, 0, 1);
        expect(setLabel).toHaveBeenCalledWith(note.noteId, "wrapLines", "true");
        expect(textEditor.execute).not.toHaveBeenCalled();

        // The line numbers are kept in the embed, as the note has no label for them.
        await runEmbedMenuItem(figure, 1, 0);
        expect(textEditor.execute)
            .toHaveBeenLastCalledWith("setContentEmbedCodeView", { lineNumbers: null });
        await vi.waitFor(() => {
            expect(summarizeMenuItem(getEmbedMenuItems(figure)[1])).toMatchObject({
                items: [ { checked: true }, { checked: false }, { checked: false } ]
            });
        });
        await vi.waitFor(() => expect(figure.querySelector(".cm-lineNumbers")).not.toBeNull());
        await runEmbedMenuItem(figure, 1, 1);
        expect(figure.getAttribute("data-code-line-numbers")).toBe("true");
    });

    it("keeps the line wrapping and the line numbers of a file in its embed", async () => {
        const { textEditor, editable } = buildCodeViewTextEditor();
        const { figure } = await mount(buildAttachment("script.py"), buildEditor(), {
            content: "a",
            mime: "text/x-python",
            isCodeWrapped: true,
            embedAttributes: { "data-code-wrap-lines": "true" },
            container: editable
        });
        expect(getEmbedMenuItems(figure).map(summarizeMenuItem)).toMatchObject([
            {
                items: [
                    { checked: false },
                    { checked: true },
                    { checked: false }
                ]
            },
            { items: [ { checked: true }, { checked: false }, { checked: false } ] }
        ]);
        const view = await findView(figure, true);
        expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(true);
        expect(figure.querySelector(".cm-lineNumbers")).not.toBeNull();

        await runEmbedMenuItem(figure, 0, 2);
        expect(textEditor.execute)
            .toHaveBeenLastCalledWith("setContentEmbedCodeView", { wrapLines: false });
        await runEmbedMenuItem(figure, 1, 2);
        expect(textEditor.execute)
            .toHaveBeenLastCalledWith("setContentEmbedCodeView", { lineNumbers: false });
        expect([ "data-code-wrap-lines", "data-code-line-numbers" ]
            .map((name) => figure.getAttribute(name))).toEqual([ "false", "false" ]);
        await vi.waitFor(() => {
            expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(false);
            expect(figure.querySelector(".cm-lineNumbers")).toBeNull();
        });

        // The editor follows the embed as well.
        await runEmbedMenuItem(figure, 0, 1);
        await act(async () => {
            figure.dataset.editable = "true";
            await Promise.resolve();
        });
        const editingView = await findView(figure);
        expect(editingView.contentDOM.classList.contains("cm-lineWrapping")).toBe(true);
        expect(figure.querySelector(".cm-lineNumbers")).toBeNull();
        await runEmbedMenuItem(figure, 1, 1);
        await vi.waitFor(() => expect(figure.querySelector(".cm-lineNumbers")).not.toBeNull());
    });

    it("numbers the lines of an embed set to Auto as the global option does", async () => {
        options.set("codeLineNumbersEnabled", "false");
        try {
            const { figure } = await mount(buildCodeNote("a"), buildEditor());
            await findView(figure, true);
            expect(figure.querySelector(".cm-lineNumbers")).toBeNull();

            const { figure: numbered } = await mount(buildCodeNote("a"), buildEditor(), {
                hasCodeLineNumbers: true,
                embedAttributes: { "data-code-line-numbers": "true" }
            });
            await findView(numbered, true);
            expect(numbered.querySelector(".cm-lineNumbers")).not.toBeNull();
        } finally {
            options.set("codeLineNumbersEnabled", "true");
        }
    });

    it("highlights an attachment with the MIME type it is given", async () => {
        const attachment = new FAttachment(froca, {
            attachmentId: "script1",
            ownerId: "owner",
            role: "file",
            mime: "text/plain",
            title: "script.py",
            dateModified: "",
            utcDateModified: "",
            utcDateScheduledForErasureSince: "",
            contentLength: 0
        } as never);
        const setMimeType = vi.spyOn(VanillaCodeMirror.prototype, "setMimeType");
        const { figure } = await mount(attachment, buildEditor(), {
            content: "a",
            mime: "text/x-python",
            isEditable: true
        });
        const view = await findView(figure);
        act(() => view.dispatch({ changes: { from: 1, insert: "b" } }));

        await act(async () => {
            delete figure.dataset.editable;
            await Promise.resolve();
        });
        const readOnlyView = await findView(figure, true);
        expect(readOnlyView.state.doc.toString()).toBe("ab");
        expect(new Set(setMimeType.mock.calls.map(([ mime ]) => mime)))
            .toEqual(new Set([ "text/x-python" ]));
    });

    it("wraps the lines while read-only as the `#wrapLines` label of its note changes", async () => {
        const note = buildNote({
            title: "Script", type: "code", mime: "text/x-python", content: "a", "#wrapLines": "true"
        });
        const { figure } = await mount(note, buildEditor());
        const view = await findView(figure, true);
        expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(true);

        const [ label ] = note.getOwnedLabels("wrapLines");
        label.value = "false";
        const labelChanged = new LoadResults([ {
            entityName: "attributes", entityId: label.attributeId, hash: "", isSynced: true,
            isErased: false, entity: {
                attributeId: label.attributeId, noteId: note.noteId, type: "label",
                name: "wrapLines", value: "false", isDeleted: false
            }
        } as never ]);
        labelChanged.addAttribute(label.attributeId, "other");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults: labelChanged });
        });

        await vi.waitFor(() => {
            expect(view.contentDOM.classList.contains("cm-lineWrapping")).toBe(false);
        });
    });

    it("follows each save of its note or attachment, its own included, while it has no changes", async () => {
        const note = buildCodeNote("one");
        const editor = buildEditor();
        const { figure } = await mount(note, editor, { content: "one", isEditable: true });
        const view = await findView(figure);

        // A save of this embed, or of another embed of the same note.
        note.getBlob = async () => buildBlob("two");
        const noteSaved = new LoadResults([]);
        noteSaved.addNoteContent(note.noteId, "any-component");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults: noteSaved });
        });
        await vi.waitFor(() => expect(view.state.doc.toString()).toBe("two"));

        // An embed without an editor, which shows the note read-only.
        const { figure: shown } = await mount(note, undefined);
        const shownView = await findView(shown, true);
        note.getBlob = async () => buildBlob("three");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults: noteSaved });
        });
        await vi.waitFor(() => expect(shownView.state.doc.toString()).toBe("three"));

        const attachment = buildAttachment("script.py");
        const { figure: attachmentFigure } = await mount(attachment, buildEditor(), {
            content: "a",
            isEditable: true
        });
        const attachmentView = await findView(attachmentFigure);
        attachment.getBlob = async () => buildBlob("b");
        const otherSaved = new LoadResults([]);
        otherSaved.addAttachmentRow({ attachmentId: "another" } as never, "any");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults: otherSaved });
            await new Promise((resolve) => setTimeout(resolve));
        });
        expect(attachmentView.state.doc.toString()).toBe("a");
        const attachmentSaved = new LoadResults([]);
        attachmentSaved.addAttachmentRow({ attachmentId: attachment.attachmentId } as never, "any");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults: attachmentSaved });
        });
        await vi.waitFor(() => expect(attachmentView.state.doc.toString()).toBe("b"));
    });

    it("keeps the latest attachment content when an older fetch resolves last", async () => {
        const attachment = buildAttachment("script.py");
        const { figure } = await mount(attachment, buildEditor(), {
            content: "a",
            isEditable: true
        });
        const view = await findView(figure);
        const resolvers: ((blob: FBlob) => void)[] = [];
        attachment.getBlob = () => new Promise((resolve) => resolvers.push(resolve));
        const saved = new LoadResults([]);
        saved.addAttachmentRow({ attachmentId: attachment.attachmentId } as never, "any");
        await act(async () => {
            await parent.handleEvent("entitiesReloaded", { loadResults: saved });
            await parent.handleEvent("entitiesReloaded", { loadResults: saved });
        });
        expect(resolvers).toHaveLength(2);

        await act(async () => {
            resolvers[1](buildBlob("new"));
        });
        await vi.waitFor(() => expect(view.state.doc.toString()).toBe("new"));
        await act(async () => {
            resolvers[0](buildBlob("old"));
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(view.state.doc.toString()).toBe("new");
    });

    it("shows the latest content once shown, when hidden fetches land out of order", async () => {
        const container = document.body.appendChild(document.createElement("div"));
        const attachment = buildAttachment("script.py");
        const { figure } = await mount(attachment, buildEditor(), {
            content: "a",
            isEditable: true,
            container
        });
        const view = await findView(figure);
        const resizeCallbacks: ((entries: unknown[]) => void)[] = [];
        const { ResizeObserver } = globalThis;
        globalThis.ResizeObserver = class {
            constructor(callback: (entries: unknown[]) => void) {
                resizeCallbacks.push(callback);
            }
            observe() {}
            disconnect() {}
        } as unknown as typeof ResizeObserver;

        try {
            container.style.display = "none";
            const resolvers: ((blob: FBlob) => void)[] = [];
            attachment.getBlob = () => new Promise((resolve) => resolvers.push(resolve));
            const saved = new LoadResults([]);
            saved.addAttachmentRow({ attachmentId: attachment.attachmentId } as never, "any");
            await act(async () => {
                await parent.handleEvent("entitiesReloaded", { loadResults: saved });
                await parent.handleEvent("entitiesReloaded", { loadResults: saved });
            });
            await act(async () => {
                resolvers[1](buildBlob("new"));
            });
            await act(async () => {
                resolvers[0](buildBlob("old"));
            });
            expect(view.state.doc.toString()).toBe("a");

            container.style.display = "";
            await act(async () => {
                for (const callback of resizeCallbacks) callback([]);
            });
            await vi.waitFor(() => expect(view.state.doc.toString()).toBe("new"));
        } finally {
            globalThis.ResizeObserver = ResizeObserver;
            container.remove();
        }
    });

    it("shows how the saving goes in the title row of its embed while it edits", async () => {
        const listeners = new Set<() => void>();
        let state: SaveState = "unsaved";
        const editor = buildEditor({
            getSaveState: () => state,
            subscribeSaveState: (listener) => {
                listeners.add(listener);
                return () => listeners.delete(listener);
            }
        });
        const { figure } = await mount(buildCodeNote("x"), editor, {
            content: "x",
            isEditable: true
        });
        const findBadge = (name: string) =>
            figure.querySelector(`.include-note-badges > .save-status-badge.${name}`);
        await vi.waitFor(() => expect(findBadge("unsaved")).not.toBeNull());

        act(() => {
            state = "error";
            for (const listener of listeners) listener();
        });
        await vi.waitFor(() => expect(findBadge("error")).not.toBeNull());

        await act(async () => {
            delete figure.dataset.editable;
            await Promise.resolve();
        });
        expect(figure.querySelector(".save-status-badge")).toBeNull();
    });

    it("loads the note as saved elsewhere, unless it has unsaved changes", async () => {
        const { figure } = await mount(buildCodeNote("saved"), buildEditor(), {
            content: "stale",
            isEditable: true
        });
        const view = await findView(figure);
        await vi.waitFor(() => expect(view.state.doc.toString()).toBe("saved"));

        const { figure: changed } = await mount(
            buildCodeNote("saved"),
            buildEditor({ getUnsavedContent: () => "unsaved" }),
            { content: "unsaved", isEditable: true }
        );
        const changedView = await findView(changed);
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 50));
        });
        expect(changedView.state.doc.toString()).toBe("unsaved");
    });
});

describe("InlineCodeEmbed", () => {
    function getBadge(figure: HTMLElement) {
        return figure.querySelector<HTMLElement>("pre.code-embed-editor > .code-language-badge");
    }

    function getLabel(figure: HTMLElement) {
        return getBadge(figure)?.textContent?.trim() ?? null;
    }

    it("shows the code in the language of its embed", async () => {
        const setMimeType = vi.spyOn(VanillaCodeMirror.prototype, "setMimeType");
        const { editable } = buildCodeViewTextEditor();
        const { figure } = await mountInline("pass", buildEditor(), {
            language: "text-x-python", container: editable
        });

        const view = await findView(figure, true);
        expect([ view.state.doc.toString(), view.state.readOnly ]).toEqual([ "pass", true ]);
        expect(setMimeType).toHaveBeenLastCalledWith("text/x-python");
        const tools = getContentEmbedTools(figure);
        // The menu of the embed offers the box size, the position and the Editable toggle.
        expect([
            tools?.hasEditableFlag, tools?.boxSizeIcon, tools?.hasPositions,
            tools?.hiddenToolbarItems, tools?.toolbarTitle
        ]).toEqual([
            true, moveVerticalIcon, true, [
                "contentEmbedBoxSizeDropdown", "contentEmbedPositionDropdown",
                "toggleContentEmbedEditable"
            ],
            "block_handle_menu.types.code_block"
        ]);

        // Without an editor, as in a read-only text note.
        const { figure: shown } = await mountInline("x", undefined, { language: "text-x-sh" });
        await findView(shown, true);
        await vi.waitFor(() => expect(setMimeType).toHaveBeenLastCalledWith("text/x-sh"));
        expect(getLabel(shown)).toBeNull();
        expectBoxSizeIconAlone(shown);

        // The language of a later version of Trilium.
        const { figure: later } = await mountInline("x", buildEditor(), {
            language: "text-x-later", isEditable: true, container: editable
        });
        await findView(later);
        await vi.waitFor(() => expect(setMimeType).toHaveBeenLastCalledWith("text/plain"));
        expect(getLabel(later)).toBe("Plain text");
        expect(getContentEmbedTools(later)?.getTools().map(({ text }) => text))
            .toEqual([ "Plain text" ]);
    });

    it("has a copy of the note contain its current code and language, or a part", async () => {
        setupClipboardImageEmbed();
        const note = document.createElement("div");
        note.className = "ck-content";
        document.body.append(note);
        onTestFinished(() => note.remove());
        const { figure, rerender } = await mountInline("old", undefined, {
            language: "text-x-sh", container: note
        });
        const view = await findView(figure, true);
        const code = Array.from({ length: 300 }, (_, index) => `line ${index}`).join("\n");
        await rerender(code);
        await vi.waitFor(() => expect(view.state.doc.lines).toBe(300));

        const expectCopy = (text: string) => {
            const setData = vi.fn();
            const event = new Event("copy", { bubbles: true, cancelable: true });
            Object.defineProperty(event, "clipboardData", { value: { setData } });
            document.getSelection()?.selectAllChildren(note);
            document.dispatchEvent(event);
            expect(setData).toHaveBeenCalledWith("text/plain", expect.stringContaining(text));
            expect(setData).toHaveBeenCalledWith("text/html", expect.stringContaining(
                `<pre><code class="language-text-x-sh">${text}</code></pre>`));
        };
        expectCopy(code);

        const editor = getEmbedCodeEditor(figure);
        expect(editor).toBe(view);
        editor?.selectInHost(0, 9);
        expectCopy("line 0\nli");
    });

    it("follows the options of code blocks, unlike an included note", async () => {
        setDifferentCodeOptions();
        const describeView = (view: Awaited<ReturnType<typeof findView>>) => [
            view.dom.dataset.themeName, view.lineWrapping,
            !!view.dom.querySelector(".cm-lineNumbers"), view.state.tabSize
        ];

        const { figure } = await mountInline("pass", buildEditor(), { language: "text-x-python" });
        const view = await findView(figure, true);
        const { figure: included } = await mount(buildCodeNote("pass"), buildEditor());
        const includedView = await findView(included, true);
        await vi.waitFor(() => {
            expect(describeView(view)).toEqual([ "github-light", true, false, 2 ]);
            expect(describeView(includedView)).toEqual([ "nord", false, true, 8 ]);
        });
    });

    it("indents with the character that its code uses, unless its embed sets one", async () => {
        const getIndent = async (code: string, embedAttributes?: Record<string, string>) => {
            const { figure } = await mountInline(code, buildEditor(), {
                language: "text-x-python", isEditable: true, embedAttributes
            });
            return (await findView(figure)).state.facet(indentUnit);
        };

        expect(await getIndent("if a:\n\tpass")).toBe("\t");
        expect(await getIndent("if a:\n  pass")).toBe("    ");
        expect(await getIndent("if a:\n\tpass", { "data-code-indent-with-tabs": "false" }))
            .toBe("    ");
    });

    it("has buttons for the indentation while it is edited on a phone", async () => {
        const getToolIds = (figure: HTMLElement) =>
            getContentEmbedTools(figure)?.getTools().map(({ id }) => id);
        const device = glob.device;
        onTestFinished(() => {
            glob.device = device;
        });
        glob.device = "mobile";
        const { figure } = await mountInline("a", buildEditor(), {
            language: "text-x-python", isEditable: true
        });
        const view = await findView(figure);
        expect(getToolIds(figure)).toEqual([ "outdent", "indent", "codeLanguage" ]);

        const tools = getContentEmbedTools(figure);
        act(() => tools?.execute("indent"));
        expect(view.state.doc.toString()).toBe("    a");
        act(() => tools?.execute("outdent"));
        expect(view.state.doc.toString()).toBe("a");

        await act(async () => {
            delete figure.dataset.editable;
            await Promise.resolve();
        });
        await findView(figure, true);
        expect(getToolIds(figure)).toEqual([ "codeLanguage" ]);
    });

    it("runs no TypeScript language service, unlike an included script note", async () => {
        const setMimeType = vi.spyOn(VanillaCodeMirror.prototype, "setMimeType");
        buildTypeCompletion.mockClear();
        for (const [ language, mime ] of [
            [ "application-javascript-env-backend", "application/javascript;env=backend" ],
            [ "text-jsx", "text/jsx" ]
        ]) {
            for (const isEditable of [ true, false ]) {
                const { figure } = await mountInline("api.", buildEditor(), {
                    language, isEditable
                });
                await findView(figure, !isEditable);
                expect(setMimeType).toHaveBeenLastCalledWith(mime);
            }
        }

        const script = buildNote({
            title: "Script", type: "code", mime: "application/javascript;env=frontend",
            content: "api."
        });
        const { figure: included } = await mount(script, buildEditor(), { isEditable: true });
        await findView(included);
        await Promise.all(setMimeType.mock.results.map(({ value }) => value));
        expect(new Set(buildTypeCompletion.mock.calls.map(([ mime ]) => mime)))
            .toEqual(new Set([ "application/javascript;env=frontend" ]));
    });

    it("starts a paragraph on Enter past blank lines, unlike an included note", async () => {
        const insertParagraphBeside = vi.fn(() => true);
        const { editable } = buildCodeViewTextEditor({
            ContentEmbedCaret: { insertParagraphBeside }
        });
        const pressEnterAt = (view: Awaited<ReturnType<typeof findView>>, head: number) => {
            act(() => view.dispatch({ selection: { anchor: head } }));
            const event = new KeyboardEvent("keydown", {
                key: "Enter", bubbles: true, cancelable: true
            });
            act(() => {
                view.contentDOM.dispatchEvent(event);
            });
            return event.defaultPrevented;
        };

        const { figure } = await mountInline("foo\n\n", buildEditor(), {
            language: "text-plain", isEditable: true, container: editable
        });
        const view = await findView(figure);
        const content = figure.querySelector(".code-embed-content");
        expect(pressEnterAt(view, view.state.doc.length)).toBe(true);
        expect(view.state.doc.toString()).toBe("foo");
        expect(insertParagraphBeside).toHaveBeenLastCalledWith(content, "end", false);

        act(() => view.dispatch({ changes: { from: 0, insert: "\n" } }));
        expect(pressEnterAt(view, 0)).toBe(true);
        expect(view.state.doc.toString()).toBe("foo");
        expect(insertParagraphBeside).toHaveBeenLastCalledWith(content, "start", false);

        const { figure: included } = await mount(buildCodeNote("foo\n\n"), buildEditor(), {
            isEditable: true, container: editable
        });
        const includedView = await findView(included);
        pressEnterAt(includedView, includedView.state.doc.length);
        expect(includedView.state.doc.toString()).toBe("foo\n\n\n");
        expect(insertParagraphBeside).toHaveBeenCalledTimes(2);
    });

    it("edits the code, follows the code the note writes, and sets its language", async () => {
        options.set("codeNotesMimeTypes", JSON.stringify([ "text/x-python", "text/x-sh" ]));
        vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const setMimeType = vi.spyOn(VanillaCodeMirror.prototype, "setMimeType");
        let unsavedContent: string | undefined;
        const editor = buildEditor({
            getUnsavedContent: () => unsavedContent,
            scheduleSave: vi.fn((getContent: () => string) => {
                unsavedContent = getContent();
            })
        });
        const { textEditor, editable } = buildCodeViewTextEditor();
        const { figure, rerender } = await mountInline("a", editor, {
            language: "text-x-python", isEditable: true, container: editable
        });

        const view = await findView(figure);
        act(() => view.dispatch({ changes: { from: 1, insert: "b" } }));
        expect(unsavedContent).toBe("ab");

        // Once written, the code that the note holds replaces the shown code.
        unsavedContent = undefined;
        await rerender("c");
        expect(view.state.doc.toString()).toBe("c");
        unsavedContent = "c, edited";
        await rerender("d");
        expect(view.state.doc.toString()).toBe("c");

        await selectMenuItem(figure, "codeLanguage", "Shell (bash)");
        expect(textEditor.execute)
            .toHaveBeenLastCalledWith("setContentEmbedCodeView", { language: "text/x-sh" });
        await act(async () => {
            figure.dataset.language = "text-x-sh";
            await Promise.resolve();
        });
        await vi.waitFor(() => expect(setMimeType).toHaveBeenLastCalledWith("text/x-sh"));
        expect(getLabel(figure)).toBe("Shell (bash)");
    });

    it("offers the tab width in the menu of its embed after the line numbers", async () => {
        const { textEditor, editable } = buildCodeViewTextEditor();
        const { figure } = await mountInline("pass", buildEditor(), {
            language: "text-x-python", container: editable
        });
        await findView(figure, true);
        expect(getContentEmbedTools(figure)?.getTools().map(({ id }) => id))
            .toEqual([ "codeLanguage" ]);
        const getStyleItems = () => {
            const item = getEmbedMenuItems(figure)[2];
            if (!item || "kind" in item) throw new Error("Expected the tab width submenu.");
            return [ item.title, item.uiIcon, item.items?.slice(0, 3).map(summarizeMenuItem) ];
        };
        expect(getEmbedMenuItems(figure).map((item) => "title" in item && item.title)).toEqual([
            "note_actions.word_wrap", "link_context_menu.line_numbers",
            "link_context_menu.tab_width"
        ]);
        expect(getStyleItems()).toEqual([
            "link_context_menu.tab_width", "bx bx-right-indent", [
                { kind: "header", title: "status_bar.tab_width_style_header" },
                { title: "status_bar.tab_width_style_spaces", checked: true },
                { title: "status_bar.tab_width_style_tabs", checked: false }
            ]
        ]);

        await runEmbedMenuItem(figure, 2, 2);
        expect(textEditor.execute).toHaveBeenLastCalledWith(
            "setContentEmbedCodeView", { tabWidth: undefined, indentWithTabs: true }
        );
        await vi.waitFor(() => expect(getStyleItems()[2]).toMatchObject([
            {}, { checked: false }, { checked: true }
        ]));
    });

    it("names the language while edited, and offers a copy button otherwise", async () => {
        const copyButton = (figure: HTMLElement) =>
            figure.querySelector<HTMLElement>(".code-embed-content > button.copy-button");
        const { editable } = buildCodeViewTextEditor();
        const { figure } = await mountInline("pass", buildEditor(), {
            language: "text-x-python", isEditable: true, container: editable
        });
        await findView(figure);
        await vi.waitFor(() => expect(getLabel(figure)).toBe("Python"));
        expect(copyButton(figure)).toBeNull();

        // With the Editable toggle off, the block reads as a code block of a read-only note.
        await act(async () => {
            delete figure.dataset.editable;
            await Promise.resolve();
        });
        await findView(figure, true);
        expect(getLabel(figure)).toBeNull();
        const button = copyButton(figure);
        if (!button) throw new Error("Expected a copy button.");
        expect([ button.classList.contains("bx-copy"), button.getAttribute("type") ])
            .toEqual([ true, "button" ]);
        act(() => button.click());
        expect(copyTextWithToast).toHaveBeenCalledExactlyOnceWith("pass");

        // Without an editor, as in a read-only text note.
        const { figure: shown } = await mountInline("x", undefined, {
            language: "text-x-python"
        });
        await findView(shown, true);
        expect(copyButton(shown)).not.toBeNull();
    });

    it("opens the language menu of its toolbar from the badge, with an arrow", async () => {
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const focusTracker = { add: vi.fn(), remove: vi.fn() };
        const { textEditor, editable } = buildCodeViewTextEditor();
        Object.assign(textEditor, { ui: { focusTracker } });
        const { figure } = await mountInline("pass", buildEditor(), {
            language: "text-x-python", isEditable: true, container: editable
        });
        await findView(figure);
        const badge = getBadge(figure);
        if (!badge) throw new Error("Expected a language badge.");
        expect(badge.querySelector(".bx-chevron-down")).not.toBeNull();
        getContentEmbedTools(figure)?.openMenu?.("codeLanguage", document.createElement("button"));
        act(() => badge.click());

        const [ [ toolbarMenu ], [ menu ] ] = show.mock.calls;
        expect(menu).toMatchObject({
            anchor: badge, centered: true, hasArrow: true, filterable: true, focusFilter: true
        });
        expect(menu.items).toBe(toolbarMenu.items);

        // The text editor stays focused while the menu is up, so the block keeps its outline.
        const container = document.createElement("div");
        expect(badge.getAttribute("aria-expanded")).toBe("false");
        await vi.waitFor(() => expect(Tooltip.getInstance(badge)).not.toBeNull());
        act(() => menu.onShow?.(container));
        expect(badge.getAttribute("aria-expanded")).toBe("true");
        expect(Tooltip.getInstance(badge)).toBeNull();
        expect(focusTracker.add).toHaveBeenCalledExactlyOnceWith(container);
        act(() => menu.onHide?.());
        expect(badge.getAttribute("aria-expanded")).toBe("false");
        expect(focusTracker.remove).toHaveBeenCalledExactlyOnceWith(container);

        // The press that closes the menu opens no other one.
        vi.spyOn(contextMenu, "dismissedByLastPress", "get").mockReturnValue(true);
        act(() => badge.click());
        expect(show).toHaveBeenCalledTimes(2);
    });

    it("focuses the code and the filter of its menu from the badge, except on a phone", async () => {
        const show = vi.spyOn(contextMenu, "show").mockResolvedValue(undefined);
        const { figure } = await mountInline("pass", buildEditor(), {
            language: "text-x-python", isEditable: true
        });
        const view = await findView(figure);
        const badge = getBadge(figure);
        if (!badge) throw new Error("Expected a language badge.");
        const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
        badge.dispatchEvent(press);
        expect([ press.defaultPrevented, badge.tabIndex ]).toEqual([ true, -1 ]);

        const device = glob.device;
        onTestFinished(() => {
            glob.device = device;
        });
        glob.device = "mobile";
        act(() => badge.click());
        expect(show).toHaveBeenCalledOnce();
        expect(show.mock.lastCall?.[0].focusFilter).toBe(false);
        expect(document.activeElement).not.toBe(view.contentDOM);

        glob.device = device;
        act(() => badge.click());
        expect(show).toHaveBeenCalledTimes(2);
        expect(document.activeElement).toBe(view.contentDOM);
    });

    it("scrolls with the arrow keys while read-only, unlike a code note", async () => {
        const pressDown = (view: EditorView) => {
            const scrollBy = vi.spyOn(view.scrollDOM, "scrollBy");
            view.scrollDOM.style.overflowY = "auto";
            view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", {
                key: "ArrowDown", bubbles: true, cancelable: true
            }));
            return {
                isScrolled: scrollBy.mock.calls.length > 0,
                isCursorMoved: view.state.selection.main.head > 0
            };
        };
        const { figure } = await mountInline("a\nb", buildEditor(), { language: "text-x-python" });
        expect(pressDown(await findView(figure, true)))
            .toEqual({ isScrolled: true, isCursorMoved: false });

        const { figure: edited } = await mountInline("a\nb", buildEditor(), {
            language: "text-x-python", isEditable: true
        });
        expect(pressDown(await findView(edited)))
            .toEqual({ isScrolled: false, isCursorMoved: true });

        const { figure: codeNote } = await mount(buildCodeNote("a\nb"), buildEditor());
        expect(pressDown(await findView(codeNote, true)))
            .toEqual({ isScrolled: false, isCursorMoved: true });
    });

    it("translates the folding texts of its editor", async () => {
        const { figure } = await mountInline("a", buildEditor(), { language: "text-x-python" });
        const { state } = await findView(figure, true);
        const texts = [ "Fold line", "Unfold line", "unfold", "folded code" ];
        expect(texts.map((text) => state.phrase(text))).toEqual([
            "code_editor.fold_line", "code_editor.unfold_line", "code_editor.unfold_line",
            "code_editor.folded_code"
        ]);
    });

    it("shows the code as its embed sets it before the first paint", async () => {
        const language = "text-x-python";
        // The first block loads the editor and the language.
        const { figure: first } = await mountInline("1", buildEditor(), { language });
        await findView(first, true);

        const { figure, box } = buildFigure({
            isEditable: true,
            embedAttributes: {
                "data-language": language, "data-code-wrap-lines": "true",
                "data-code-line-numbers": "false"
            }
        });
        const editor = buildEditor();
        render(
            <ParentComponent.Provider value={parent}>
                <MountedEmbedContext.Provider value={figure}>
                    <InlineCodeEmbed content="pass" editor={editor} language={language} />
                </MountedEmbedContext.Provider>
            </ParentComponent.Provider>,
            box
        );
        for (let i = 0; i < 10; i++) await Promise.resolve();
        const view = EditorView.findFromDOM(figure);
        const describeView = () => [
            view?.state.doc.toString(), view?.state.readOnly, view?.lineWrapping,
            !!figure.querySelector(".cm-lineNumbers"), view?.state.facet(languageFacet)?.name
        ];
        const expected = [ "pass", false, true, false, "python" ];
        expect(describeView()).toEqual(expected);

        await act(async () => {});
        expect(EditorView.findFromDOM(figure)).toBe(view);
        expect(describeView()).toEqual(expected);
        expect(editor.scheduleSave).not.toHaveBeenCalled();
    });

    it("has a placeholder of the same layout until it mounts", async () => {
        setDifferentCodeOptions();
        const embeds: InlineMountOptions[] = [
            { language: "text-x-python" },
            {
                language: "text-x-python",
                isEditable: true,
                embedAttributes: {
                    "data-code-wrap-lines": "false", "data-code-line-numbers": "true",
                    "data-code-tab-width": "6"
                }
            },
            // Adds a gutter for its errors.
            { language: "application-json" }
        ];
        for (const { language, isEditable = false, embedAttributes } of embeds) {
            const { figure } = await mountInline("a\nb", buildEditor(), {
                language, isEditable, embedAttributes
            });
            const view = await findView(figure, !isEditable);
            await vi.waitFor(() => {
                expect(view.dom.dataset.themeName).toBe("github-light");
                expect(view.state.facet(languageFacet)).not.toBeNull();
            });
            const source: InlineEmbedSource = {
                language, getSource: () => "a\nb", setSource: () => {},
                subscribe: () => () => {}, isReadOnly: () => false
            };
            const box = document.createElement("div");
            box.append(await renderCodeEmbedPlaceholder(source, figure));
            expect(describeLayout(box)).toEqual(describeLayout(figure));
            expect(box.querySelector(".cm-content")?.textContent).toBe("a\nb\n");

            // A read-only text note keeps the toggle, which then has no effect.
            const shown = await renderCodeEmbedPlaceholder(
                { ...source, isReadOnly: () => true }, figure);
            expect(shown.classList.contains("has-copy-button")).toBe(true);
        }
    });

    it("takes the Vim keys of the text note around it, of code notes elsewhere", async () => {
        options.set("vimKeymapEnabled", "true");
        const hasVimKeys = (view: { scrollDOM: HTMLElement }) =>
            view.scrollDOM.classList.contains("cm-vimMode");
        const vim = buildVimPlugin();
        const { editable } = buildCodeViewTextEditor({ TriliumVim: vim });
        const { figure } = await mountInline("pass", buildEditor(), {
            language: "text-x-python", isEditable: true, container: editable
        });
        const view = await findView(figure);
        const { figure: included } = await mount(buildCodeNote("print(1)"), buildEditor(), {
            container: editable
        });
        const includedView = await findView(included, true);
        expect([ hasVimKeys(view), hasVimKeys(includedView) ]).toEqual([ false, false ]);

        act(() => vim.setMode("normal"));
        await vi.waitFor(() =>
            expect([ hasVimKeys(view), hasVimKeys(includedView) ]).toEqual([ true, true ]));
        const { figure: added } = await mountInline("x", buildEditor(), {
            language: "text-x-python", container: editable
        });
        const addedView = await findView(added, true);
        await vi.waitFor(() => expect(hasVimKeys(addedView)).toBe(true));
        act(() => vim.setMode(null));
        expect(hasVimKeys(view)).toBe(false);

        // A read-only text note has no Vim mode. Outside a text note, the option applies.
        const readOnlyText = document.createElement("div");
        readOnlyText.className = "note-detail-readonly-text-content";
        document.body.append(readOnlyText);
        const { figure: shown } = await mountInline("x", undefined, {
            language: "text-x-python", container: readOnlyText
        });
        const shownView = await findView(shown, true);
        const { figure: apart } = await mount(buildCodeNote("print(2)"), undefined);
        const apartView = await findView(apart, true);
        await vi.waitFor(() => expect(hasVimKeys(apartView)).toBe(true));
        expect(hasVimKeys(shownView)).toBe(false);
        readOnlyText.remove();
        options.set("vimKeymapEnabled", "false");
    });
});

/** Sets each option of code blocks and its twin of code notes apart until the test ends. */
function setDifferentCodeOptions() {
    const values = {
        codeBlockTheme: "default:github-light", codeNoteTheme: "default:nord",
        codeBlockWordWrap: "true", codeLineWrapEnabled: "false",
        codeBlockLineNumbers: "false", codeLineNumbersEnabled: "true",
        codeBlockTabWidth: "2", codeNoteTabWidth: "8"
    } as const;
    const names = Object.keys(values) as (keyof typeof values)[];
    const initial = names.map((name) => options.get(name));
    for (const name of names) {
        options.set(name, values[name]);
    }
    onTestFinished(() => {
        for (const [ index, name ] of names.entries()) {
            options.set(name, initial[index]);
        }
    });
}

/** The classes and the inline styles that lay out the code in `root`. */
function describeLayout(root: HTMLElement) {
    const elements = [ ...root.querySelectorAll<HTMLElement>(
        ".code-embed-content, pre, .cm-editor, .cm-scroller, .cm-gutters, .cm-gutter, .cm-content"
    ) ];
    return elements.map((element) => ({
        // An editor has further classes for its style rules, of which the placeholder has more.
        className: element.matches(".cm-editor") ? "cm-editor" : element.className,
        themeName: element.dataset.themeName,
        tabSize: element.style.tabSize
    }));
}

interface InlineMountOptions
    extends Pick<MountOptions, "isEditable" | "container" | "embedAttributes"> {
    language: string;
}

/** Renders `InlineCodeEmbed` in the markup of an embed, as the host does. */
async function mountInline(
    content: string,
    editor: ContentEditor | undefined,
    { language, isEditable, container, embedAttributes }: InlineMountOptions
) {
    const { figure, box } = buildFigure({
        isEditable, container, embedAttributes: { "data-language": language, ...embedAttributes }
    });
    const renderContent = (shown: string) => render(
        <ParentComponent.Provider value={parent}>
            <InlineCodeEmbed content={shown} editor={editor} language={language} />
        </ParentComponent.Provider>,
        box
    );

    await act(async () => renderContent(content));
    return {
        figure,
        rerender: (shown: string) => act(async () => renderContent(shown))
    };
}

interface MountOptions {
    content?: string;
    mime?: string;
    codeLanguage?: string;
    isCodeWrapped?: boolean;
    hasCodeLineNumbers?: boolean;
    isEditable?: boolean;
    /** Attributes of the embed, such as `data-code-language`. */
    embedAttributes?: Record<string, string>;
    /** The element the embed goes in, such as the editable root of a text editor. */
    container?: HTMLElement;
}

/** Renders `CodeEmbed` in the markup of an embed, as the host does. */
async function mount(
    entity: FNote | FAttachment,
    editor: ContentEditor | undefined,
    options: MountOptions = {}
) {
    const content = options.content ?? "";
    const { figure, box } = buildFigure(options);

    await act(async () => {
        render(
            <ParentComponent.Provider value={parent}>
                <CodeEmbed
                    entity={entity}
                    editor={editor}
                    content={options.content ?? (await entity.getBlob())?.content ?? content}
                    mime={options.mime ?? entity.mime}
                    codeLanguage={options.codeLanguage}
                    isCodeWrapped={options.isCodeWrapped}
                    hasCodeLineNumbers={options.hasCodeLineNumbers}
                />
            </ParentComponent.Provider>,
            box
        );
    });
    return { figure };
}

/** The markup of an embed in the page, with the box that its content renders in. */
function buildFigure(options: MountOptions) {
    const figure = document.createElement("figure");
    figure.className = "include-note";
    if (options.isEditable) {
        figure.dataset.editable = "true";
    }
    for (const [ name, value ] of Object.entries(options.embedAttributes ?? {})) {
        figure.setAttribute(name, value);
    }
    const wrapper = document.createElement("div");
    wrapper.className = "include-note-wrapper";
    const titleRow = document.createElement("div");
    titleRow.className = "include-note-title-row";
    const badges = document.createElement("div");
    badges.className = "include-note-badges";
    titleRow.append(badges);
    const box = document.createElement("div");
    box.className = "include-note-content";
    wrapper.append(titleRow, box);
    figure.append(wrapper);
    (options.container ?? document.body).append(figure);
    figures.push(figure);
    return { figure, box };
}

function buildCodeNote(content: string) {
    return buildNote({ title: "Script", type: "code", mime: "text/x-python", content });
}

function buildEditor(overrides: Partial<ContentEditor> = {}): ContentEditor {
    return {
        canEdit: () => true,
        getUnsavedContent: () => undefined,
        scheduleSave: vi.fn(),
        release: vi.fn(),
        ...overrides
    };
}

/** An editor of `note` over real `NoteSaves`, which the embeds given it share as a host's do. */
function buildSavingEditor(note: FNote, histories?: EmbedHistories): ContentEditor {
    const saves = new NoteSaves(() => {}, undefined);
    return {
        canEdit: () => true,
        getUnsavedContent: () => saves.getUnsavedContent(note.noteId),
        scheduleSave: (getContent, onSaved) => saves.scheduleSave(note, getContent, onSaved),
        release: () => saves.release(note.noteId),
        history: histories?.get(note.noteId, (text) => saves.scheduleSave(note, () => text))
    };
}

/** Presses Ctrl and `key` in `target`. */
function pressKey(target: HTMLElement, key: string) {
    target.dispatchEvent(new KeyboardEvent("keydown", {
        key, ctrlKey: true, bubbles: true, cancelable: true
    }));
}

/**
 * Runs the item `title` of the toolbar menu `id` of `figure`, from the "Re-indent" part of the
 * menu when `isReindent`. `contextMenu.show` must be mocked.
 */
async function selectMenuItem(figure: HTMLElement, id: string, title: string, isReindent = false) {
    getContentEmbedTools(figure)?.openMenu?.(id, document.createElement("button"));
    const items = vi.mocked(contextMenu.show).mock.lastCall?.[0].items ?? [];
    const item = (isReindent ? items.slice(-7) : items)
        .find((candidate) => "title" in candidate && candidate.title === title);
    if (!item || "kind" in item) throw new Error(`No item titled ${title}.`);
    await act(async () => item.handler?.(item, new MouseEvent("click")));
}

/** Asserts that the toolbar of the embed `figure` shows the box size as an icon, and no tools. */
function expectBoxSizeIconAlone(figure: HTMLElement) {
    const tools = getContentEmbedTools(figure);
    expect([ tools?.hasEditableFlag, tools?.boxSizeIcon ]).toEqual([ false, moveVerticalIcon ]);
    expect([ tools?.getTools(), tools?.getMenuItems?.() ]).toEqual([ [], [] ]);
}

/** The editing or the read-only CodeMirror view in `figure`, once the editor module has loaded. */
async function findView(figure: HTMLElement, isReadOnly = false) {
    const { EditorView } = await import("@codemirror/view");
    const selector = isReadOnly ? ".read-only" : ":not(.read-only)";
    let view: InstanceType<typeof EditorView> | null = null;
    await vi.waitFor(() => {
        const dom = figure.querySelector(`pre.code-embed-editor${selector} > .cm-editor`);
        view = dom instanceof HTMLElement ? EditorView.findFromDOM(dom) : null;
        expect(view).not.toBeNull();
    }, { timeout: 5000 });
    if (!view) throw new Error("CodeMirror did not mount.");
    return view as InstanceType<typeof EditorView>;
}

function buildBlob(content: string) {
    return new FBlob({
        blobId: `blob-${content}`,
        content,
        contentLength: content.length,
        dateModified: "",
        utcDateModified: ""
    });
}

function buildAttachment(title: string) {
    return new FAttachment(froca, {
        attachmentId: `att-${title}`,
        ownerId: "owner",
        role: "file",
        mime: "text/plain",
        title,
        dateModified: "",
        utcDateModified: "",
        utcDateScheduledForErasureSince: "",
        contentLength: 0
    } as never);
}
