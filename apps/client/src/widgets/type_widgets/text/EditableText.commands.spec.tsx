/** The events, commands and editor callbacks of `EditableText`, on a stand-in for CKEditor. */
import type { CKEditorError, CKTextEditor } from "@triliumnext/ckeditor5";
import type { ComponentProps } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, type Mock, onTestFinished, vi } from "vitest";

import Component from "../../../components/component";
import type NoteContext from "../../../components/note_context";
import type FNote from "../../../entities/fnote";
import { getNoteImageSourceToLoad, invalidateNoteImages } from "../../../services/image_urls";
import LoadResults from "../../../services/load_results";
import note_create from "../../../services/note_create";
import toast from "../../../services/toast";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import type { useEditorSpacedUpdate } from "../../react/hooks/editor";
import { COUNT_INTERVAL, NO_TEXT, type TextCounters } from "../../../services/text_counter";
import { getEditorNoteId, setEditorNoteId } from "../../react/NoteStore";
import { ParentComponent } from "../../react/react_utils";
import type CKEditor from "./CKEditor";
import type { CKEditorApi } from "./CKEditor";

type SpacedUpdateOptions = Parameters<typeof useEditorSpacedUpdate>[0];

const mocks = vi.hoisted(() => ({
    editorProps: undefined as ComponentProps<typeof CKEditor> | undefined,
    spacedUpdateOptions: undefined as SpacedUpdateOptions | undefined,
    spacedUpdate: {
        scheduleUpdate: vi.fn(),
        resetUpdateTimer: vi.fn(),
        updateNowIfNecessary: vi.fn(async () => {})
    },
    getLinkUnderCursor: vi.fn(),
    getSelectionStatistics: vi.fn(),
    getTextStatistics: vi.fn(),
    loadEmbeddedAttachment: vi.fn(),
    loadEmbeddedNote: vi.fn(),
    refreshEmbeddedNote: vi.fn(),
    openUrlExternally: vi.fn()
}));

vi.mock("@triliumnext/ckeditor5", () => ({
    getLinkUnderCursor: mocks.getLinkUnderCursor,
    getSelectionStatistics: mocks.getSelectionStatistics,
    getTextStatistics: mocks.getTextStatistics
}));
vi.mock("./CKEditor", () => ({
    default: (props: ComponentProps<typeof CKEditor>) => {
        mocks.editorProps = props;
        return <div ref={props.containerRef} className="fake-editor" />;
    }
}));
vi.mock("./snippets.js", () => ({ default: async () => [], updateTemplateCache: vi.fn() }));
vi.mock("./utils", async (importOriginal) => ({
    ...await importOriginal<typeof import("./utils")>(),
    loadEmbeddedAttachment: mocks.loadEmbeddedAttachment,
    loadEmbeddedNote: mocks.loadEmbeddedNote,
    refreshEmbeddedNote: mocks.refreshEmbeddedNote
}));
vi.mock("../../../services/open", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../../services/open")>(),
    openUrlExternally: mocks.openUrlExternally
}));
vi.mock("../../react/hooks/editor", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../react/hooks/editor")>(),
    useEditorSpacedUpdate: (options: SpacedUpdateOptions) => {
        mocks.spacedUpdateOptions = options;
        return mocks.spacedUpdate;
    }
}));

const { default: EditableText } = await import("./EditableText");

const originalDevice = window.glob.device;

beforeEach(() => {
    vi.clearAllMocks();
    mocks.editorProps = undefined;
    mocks.spacedUpdateOptions = undefined;
});

afterEach(() => {
    window.glob.device = originalDevice;
    vi.restoreAllMocks();
});

describe("EditableText content", () => {
    it("fills a new editor with the content that loaded before it was built", async () => {
        const { component, note, onContentShown } = await mount();
        const triggerEvent = vi.spyOn(component, "triggerEvent");
        act(() => mocks.spacedUpdateOptions?.onContentChange("<p>Loaded</p>"));
        expect(onContentShown).not.toHaveBeenCalled();
        expect(mocks.spacedUpdateOptions?.getData()).toBeUndefined();

        const { editor, setData, editRange } = initEditor();
        expect(setData).toHaveBeenCalledExactlyOnceWith("<p>Loaded</p>");
        expect(getEditorNoteId(editor)).toBe(note.noteId);
        expect(onContentShown).toHaveBeenCalledOnce();
        expect(editRange).not.toHaveBeenCalled();
        expect(triggerEvent).toHaveBeenCalledWith("textEditorRefreshed", { ntxId: "ntx", editor });

        // A rebuilt editor starts from what was saved last.
        act(() => mocks.spacedUpdateOptions?.dataSaved?.({ content: "<p>Saved</p>" }));
        expect(initEditor().setData).toHaveBeenCalledExactlyOnceWith("<p>Saved</p>");
    });

    it("counts an empty editor as showing nothing until the note's content loads", async () => {
        const { note, onContentShown } = await mount();
        const { editor, setData } = initEditor();
        expect(setData).toHaveBeenCalledExactlyOnceWith("");
        expect(getEditorNoteId(editor)).toBeUndefined();
        expect(onContentShown).not.toHaveBeenCalled();

        act(() => mocks.spacedUpdateOptions?.onContentChange("<p>Loaded</p>"));
        expect(setData).toHaveBeenLastCalledWith("<p>Loaded</p>");
        expect(getEditorNoteId(editor)).toBe(note.noteId);
        expect(onContentShown).toHaveBeenCalledOnce();
    });

    it("counts the text of the note once the editor has it, and after each change", async () => {
        const setContextData = vi.fn();
        const { container } = await mount({ noteContext: { setContextData }, isVisible: true });
        const { text: counter } = getTextCounters(setContextData);
        const listener = vi.fn();
        const stop = counter.watch(listener);
        const expectCount = async (words: number) => {
            await vi.waitFor(() => expect(listener).toHaveBeenLastCalledWith({ words }));
        };
        await new Promise((resolve) => setTimeout(resolve));
        expect(mocks.getTextStatistics).not.toHaveBeenCalled();

        // The editor is there before the content, which another note can still have.
        const { editor } = initEditor();
        setEditorNoteId(editor, "other");
        mocks.editorProps?.onChange();
        await new Promise((resolve) => setTimeout(resolve, COUNT_INTERVAL + 50));
        expect(mocks.getTextStatistics).not.toHaveBeenCalled();

        mocks.getTextStatistics.mockReturnValue({ words: 2 });
        act(() => mocks.spacedUpdateOptions?.onContentChange("<p>two words</p>"));
        await expectCount(2);
        mocks.getTextStatistics.mockReturnValue({ words: 3 });
        mocks.editorProps?.onChange();
        await expectCount(3);
        // A rebuilt editor, as after a change of the editor's options.
        mocks.getTextStatistics.mockReturnValue({ words: 4 });
        const { editor: rebuilt } = initEditor();
        await expectCount(4);
        expect(mocks.getTextStatistics)
            .toHaveBeenLastCalledWith(rebuilt, expect.any(Function));

        // A link to a block of the note has the text that the block has in the editor.
        const content = document.createElement("div");
        content.innerHTML = "<p data-trilium-block-id=\"b\">in the editor</p>";
        rebuilt.editing.view.getDomRoot = () => content as never;
        mocks.getTextStatistics.mockImplementation((_editor, getLinkText) => (
            { words: getLinkText(`#root/${getEditorNoteId(rebuilt)}?block=b`, "Old") }
        ));
        mocks.editorProps?.onChange();
        await vi.waitFor(() => (
            expect(listener).toHaveBeenLastCalledWith({ words: "in the editor" })
        ));
        stop();
        expect(container.isConnected).toBe(true);
    });

    it("counts what is selected in the editor, while the page has its selection there", async () => {
        const setContextData = vi.fn();
        await mount({ noteContext: { setContextData }, isVisible: true });
        const { selection: counter } = getTextCounters(setContextData);
        const listener = vi.fn();
        onTestFinished(counter.watch(listener));
        mocks.getSelectionStatistics.mockImplementation((_editor, getLinkText) => (
            { words: getLinkText("#root/unknown", "Saved title") }
        ));

        const { editor } = initEditor();
        const content = document.body.appendChild(document.createElement("div"));
        onTestFinished(() => content.remove());
        content.textContent = "text";
        editor.editing.view.getDomRoot = () => content as never;
        act(() => mocks.spacedUpdateOptions?.onContentChange("<p>text</p>"));
        await vi.waitFor(() => expect(listener).toHaveBeenLastCalledWith(NO_TEXT));
        expect(mocks.getSelectionStatistics).not.toHaveBeenCalled();

        // The editor reports its selection, as the page does not while cells are selected.
        document.getSelection()?.selectAllChildren(content);
        const [ , report ] = vi.mocked(editor.model.document.selection.on).mock.calls
            .find(([ name ]) => name === "change:range") ?? [];
        (report as () => void)();
        await vi.waitFor(() => (
            expect(listener).toHaveBeenLastCalledWith({ words: "Saved title" })
        ));
    });

    it("limits the editor to the blocks it is given, and reports them as they change", async () => {
        const onBlockChange = vi.fn();
        await mount({ block: "a", onBlockChange });
        const { editRange } = initEditor({ blockRange: { startId: "a", endId: "b" } });
        expect(editRange).toHaveBeenCalledOnce();
        expect(mocks.editorProps?.isExcerpt).toBe(true);

        mocks.editorProps?.onChange();
        expect(onBlockChange).toHaveBeenCalledExactlyOnceWith("a:b");
    });

    it("saves once typing pauses, by starting the wait again on each change", async () => {
        await mount();
        mocks.editorProps?.onChange();
        const { resetUpdateTimer, scheduleUpdate } = mocks.spacedUpdate;
        expect(resetUpdateTimer).toHaveBeenCalledOnce();
        expect(scheduleUpdate).toHaveBeenCalledOnce();
        expect(resetUpdateTimer.mock.invocationCallOrder[0])
            .toBeLessThan(scheduleUpdate.mock.invocationCallOrder[0]);
    });

    it("saves the note before it rebuilds an editor that failed", async () => {
        await mount();
        const showPersistent = vi.spyOn(toast, "showPersistent").mockImplementation(() => {});
        let finishSave = () => {};
        mocks.spacedUpdate.updateNowIfNecessary.mockReturnValueOnce(
            new Promise<void>((resolve) => { finishSave = resolve; }));
        expect(mocks.editorProps?.rebuildKey).toBe(0);

        mocks.editorProps?.onEditorError?.(new Error("crash") as CKEditorError);
        const [ reload ] = showPersistent.mock.calls[0][0].buttons ?? [];
        await act(async () => { reload.onClick({ dismissToast: () => {} }); });
        expect(mocks.spacedUpdate.updateNowIfNecessary).toHaveBeenCalledOnce();
        expect(mocks.editorProps?.rebuildKey).toBe(0);

        await act(async () => finishSave());
        expect(mocks.editorProps?.rebuildKey).toBe(1);
    });
});

describe("EditableText saved data", () => {
    it("names the blocks at the edges of an excerpt, and none for the whole note", async () => {
        await mount();
        const whole = initEditor().editor;
        Object.assign(whole, { getData: () => "<p>All</p>" });
        expect(mocks.spacedUpdateOptions?.getData()).toEqual({ content: "<p>All</p>" });

        await mount({ block: "a" });
        const excerpt = initEditor({ blockRange: { startId: "a", endId: "b" } }).editor;
        Object.assign(excerpt, { getData: () => "<p>Part</p>" });
        expect(mocks.spacedUpdateOptions?.getData())
            .toEqual({ content: "<p>Part</p>", block: "a:b" });
    });
});

describe("EditableText events", () => {
    it("moves the caret to the end of its own note", async () => {
        const { component } = await mount();
        const { root, writer, focus } = initEditor();

        component.handleEvent("scrollToEnd", { ntxId: "other" });
        expect(focus).not.toHaveBeenCalled();

        component.handleEvent("scrollToEnd", { ntxId: "ntx" });
        expect(writer.setSelection)
            .toHaveBeenCalledExactlyOnceWith({ item: root, offset: "end" });
        expect(focus).toHaveBeenCalledOnce();
    });

    it("focuses the text, in a new first paragraph when asked for one", async () => {
        const { component } = await mount();
        const { root, writer, focus, scrollToTheSelection } = initEditor();
        const focusOnDetail = (ntxId: string, insertNewlineAtTop?: boolean) =>
            component.handleEvent("focusOnDetail", { ntxId, insertNewlineAtTop });

        await focusOnDetail("other", true);
        expect(focus).not.toHaveBeenCalled();
        await focusOnDetail("ntx");
        expect(focus).toHaveBeenCalledOnce();
        expect(writer.setSelection).not.toHaveBeenCalled();

        await focusOnDetail("ntx", true);
        const paragraph = { name: "paragraph" };
        expect(writer.insert).toHaveBeenCalledExactlyOnceWith(paragraph, root, 0);
        expect(writer.setSelection).toHaveBeenLastCalledWith(paragraph, "in");
        await vi.waitFor(() => expect(scrollToTheSelection).toHaveBeenCalledOnce());

        // An empty first paragraph is used as it is.
        const emptyParagraph = { is: () => true, isEmpty: true };
        root.getChild.mockReturnValue(emptyParagraph);
        await focusOnDetail("ntx", true);
        expect(writer.insert).toHaveBeenCalledOnce();
        expect(writer.setSelection).toHaveBeenLastCalledWith(emptyParagraph, "in");
    });

    it("hands its editor to the code that asks for it, once it is built", async () => {
        const { component } = await mount();
        const callback = vi.fn();
        const resolve = vi.fn();
        const ask = (ntxId: string) =>
            component.handleEvent("executeWithTextEditor", { callback, resolve, ntxId });
        const asked = Promise.all([ ask("other"), ask("ntx") ]);
        await Promise.resolve();
        expect(resolve).not.toHaveBeenCalled();

        const { editor } = initEditor();
        await asked;
        expect(callback).toHaveBeenCalledExactlyOnceWith(editor);
        expect(resolve).toHaveBeenCalledExactlyOnceWith(editor);

        // `NoteContext.getTextEditor()` waits for the editor without a callback.
        resolve.mockClear();
        await component.handleEvent("executeWithTextEditor", { resolve, ntxId: "ntx" });
        expect(resolve).toHaveBeenCalledExactlyOnceWith(editor);
    });

    it("adds text at the caret of the active editor alone", async () => {
        const isActive = vi.fn(() => false);
        const { component } = await mount({ noteContext: { isActive } });
        const { writer } = initEditor();

        component.handleEvent("addTextToActiveEditor", { text: "ignored" });
        isActive.mockReturnValue(true);
        component.handleEvent("addTextToActiveEditor", { text: "added" });
        await vi.waitFor(() => expect(writer.insertText).toHaveBeenCalled());
        expect(writer.insertText).toHaveBeenCalledExactlyOnceWith("added", "caret");
    });

    it("refreshes a mind map preview inside an included note when its image changes", async () => {
        const { component, container } = await mount();
        initEditor();
        const editor = container.querySelector(".fake-editor");
        if (!editor) throw new Error("no editor");
        const src = "api/images/map1/Plan?123";
        editor.innerHTML = `<figure class="include-note" data-note-id="map1"><img src="${src}"></figure>`
            + `<img src="${src}">`;
        const [ preview, editorImage ] = editor.querySelectorAll("img");

        invalidateNoteImages([ "map1" ]);
        const loadResults = new LoadResults([]);
        loadResults.addNote("map1");
        await act(async () => {
            await component.handleEvent("entitiesReloaded", { loadResults });
        });

        expect(preview.getAttribute("src")).toBe(getNoteImageSourceToLoad(src));
        expect(editorImage.getAttribute("src")).toBe(src);
    });

    it("draws again the links of changed notes, and the images", async () => {
        const { component } = await mount();
        const { refreshNoteLinks, refreshImages, plugins } = initEditor();
        const logError = vi.spyOn(console, "error").mockImplementation(() => {});
        const loadResults = new LoadResults([]);
        loadResults.addNote("changed");

        act(() => { component.handleEvent("entitiesReloaded", { loadResults }); });
        expect(refreshNoteLinks).toHaveBeenLastCalledWith([ "changed" ]);
        expect(refreshImages).toHaveBeenCalledOnce();

        plugins.delete("ImageEditingSource");
        act(() => { component.handleEvent("entitiesReloaded", { loadResults }); });
        expect(refreshNoteLinks).toHaveBeenCalledTimes(2);
        expect(refreshImages).toHaveBeenCalledOnce();
        // `handleEvent()` logs an error of a listener, such as a call on the missing plugin.
        expect(logError).not.toHaveBeenCalled();
    });
});

describe("EditableText commands", () => {
    it("runs the editor command of each keyboard shortcut", async () => {
        const { component } = await mount();
        const { execute } = initEditor();
        await component.triggerCommand("addLinkToText");
        await component.triggerCommand("insertDateTimeToText");
        await component.triggerCommand("addIncludeNoteToText");
        expect(execute.mock.calls).toEqual([
            [ "insertInternalLink" ], [ "insertDateTimeToText" ], [ "insertContentEmbed" ]
        ]);
    });

    it("opens the link under the caret", async () => {
        const { component } = await mount();
        const { editor } = initEditor();
        mocks.getLinkUnderCursor
            .mockReturnValue({ href: "https://example.com", isReference: false });
        await component.triggerCommand("followLinkUnderCursor");
        expect(mocks.getLinkUnderCursor).toHaveBeenCalledExactlyOnceWith(editor);
        expect(mocks.openUrlExternally).toHaveBeenCalledExactlyOnceWith("https://example.com");
    });

    it("saves at once on request", async () => {
        const { component } = await mount();
        await component.triggerCommand("saveNoteDetailNow");
        expect(mocks.spacedUpdate.updateNowIfNecessary).toHaveBeenCalledOnce();
    });

    it("cuts the selection into a note under the edited one, or asks for one", async () => {
        const { component, note } = await mount({ noteContext: { notePath: "root/a" } });
        const createNote = vi.spyOn(note_create, "createNote")
            .mockResolvedValue({ note: null, branch: undefined });
        const showMessage = vi.spyOn(toast, "showMessage").mockImplementation(() => {});
        const { editor, getSelectedHtml } = initEditor();

        await component.triggerCommand("cutIntoNote");
        expect(showMessage).toHaveBeenCalledOnce();
        expect(createNote).not.toHaveBeenCalled();

        getSelectedHtml.mockReturnValue("<p>Selected</p>");
        await component.triggerCommand("cutIntoNote");
        expect(showMessage).toHaveBeenCalledOnce();
        expect(createNote).toHaveBeenCalledExactlyOnceWith("root/a", {
            isProtected: note.isProtected, saveSelection: true, textEditor: editor
        });
    });

    it("opens the Markdown, link and embed dialogs on the editor's API on mobile", async () => {
        window.glob.device = "mobile";
        const { component } = await mount({ noteContext: { notePath: "root/a" } });
        const triggerCommand = vi.spyOn(component, "triggerCommand");
        const request = { container: document.createElement("div"), close: vi.fn() };
        const openAll = () => {
            component.triggerCommand("pasteMarkdownIntoText");
            triggerCommand.mockClear();
            const links = mocks.editorProps?.showLinkDialog?.({ ...request, target: "note" });
            const embeds = mocks.editorProps?.showContentEmbedDialog?.(request);
            return [ links, embeds ];
        };

        // Nothing opens before the editor has an API.
        expect(openAll()).toEqual([ null, null ]);
        expect(triggerCommand).not.toHaveBeenCalled();

        const api = setEditorApi();
        const openMarkdown = vi.fn();
        Object.assign(component, { showPasteMarkdownDialogCommand: openMarkdown });
        expect(openAll()).toEqual([ null, null ]);
        expect(openMarkdown).toHaveBeenCalledExactlyOnceWith({ editorApi: api });
        expect(triggerCommand.mock.calls).toEqual([
            [ "showEditLinkDialog", expect.objectContaining({ text: "chosen", target: "note" }) ],
            [ "showContentEmbedDialog", { editorApi: api, sizeEditable: true } ]
        ]);
    });
});

describe("EditableText embeds", () => {
    it("gives the focus to the embed of an attachment just added, once", async () => {
        const { note } = await mount();
        const handlers = mocks.editorProps?.contentEmbedHandlers;
        const wrapper = document.createElement("div");
        handlers?.focusAttachment("added");
        for (const attachmentId of [ "other", "added", "added" ]) {
            handlers?.loadAttachment(attachmentId, wrapper, "full");
        }
        const calls = mocks.loadEmbeddedAttachment.mock.calls;
        expect(calls.map(([ id, , , options ]) => [ id, options.isFocused ]))
            .toEqual([ [ "other", false ], [ "added", true ], [ "added", false ] ]);
        expect(calls[0][1][0]).toBe(wrapper);
        expect(calls[0][3].seenNoteIds).toEqual(new Set([ note.noteId ]));
    });

    it("loads the blocks of an embedded note, and refreshes its embeds in the text", async () => {
        const { component, container, note } = await mount();
        const wrapper = document.createElement("div");
        const onBlockChange = vi.fn();
        mocks.editorProps?.contentEmbedHandlers
            ?.loadNote("embedded", wrapper, "medium", "a", onBlockChange);
        const [ noteId, $wrapper, boxSize, options ] = mocks.loadEmbeddedNote.mock.calls[0];
        expect([ noteId, $wrapper[0], boxSize ]).toEqual([ "embedded", wrapper, "medium" ]);
        const seenNoteIds = new Set([ note.noteId ]);
        expect(options).toMatchObject({ block: "a", onBlockChange, seenNoteIds });

        component.handleEvent("refreshEmbeddedNote", { noteId: "embedded" });
        expect(mocks.refreshEmbeddedNote).toHaveBeenCalledExactlyOnceWith(
            container.querySelector(".fake-editor"), "embedded",
            expect.objectContaining({ seenNoteIds }));
    });
});

describe("EditableText caret on mobile", () => {
    beforeEach(() => {
        window.glob.device = "mobile";
    });

    afterEach(() => {
        document.querySelector(".scroller")?.remove();
        window.getSelection()?.removeAllRanges();
    });

    it("scrolls a caret behind the keyboard or above the view into it", async () => {
        await mount();
        // 48px of margin stay clear on both sides of the caret.
        expect(await scrollFor({ top: 380, bottom: 400 })).toBe(500 + 400 - (300 - 48));
        expect(await scrollFor({ top: 10, bottom: 30 })).toBe(500 - (48 - 10));
        expect(await scrollFor({ top: 100, bottom: 120 })).toBe(500);
        // The formatting toolbar reserves its height at the foot of the scroller.
        expect(await scrollFor({ top: 220, bottom: 240 })).toBe(500);
        expect(await scrollFor({ top: 220, bottom: 240 }, { toolbarHeight: 40 }))
            .toBe(500 + 240 - (300 - 40 - 48));
    });

    it("measures the element of a caret that has no size of its own", async () => {
        await mount();
        expect(await scrollFor({ top: 0, bottom: 0 }, { block: { top: 280, bottom: 300 } }))
            .toBe(500 + 300 - (300 - 48));
    });

    it("leaves the view alone once the focus is outside the text", async () => {
        await mount();
        const caret = { top: 380, bottom: 400 };
        expect(await scrollFor(caret, { isFocused: false })).toBe(500);
        expect(await scrollFor(caret)).not.toBe(500);
    });

    /**
     * Puts the caret at `caret` in a text that a scroller 300px high shows from 500px down, and
     * returns where the scroller is once the focus has settled.
     */
    async function scrollFor(
        caret: { top: number; bottom: number },
        { toolbarHeight = 0, block = caret, isFocused = true } = {}
    ) {
        document.querySelector(".scroller")?.remove();
        const scroller = document.createElement("div");
        scroller.className = "scroller";
        scroller.style.overflowY = "auto";
        scroller.style.scrollPaddingBottom = `${toolbarHeight}px`;
        scroller.innerHTML = `<div contenteditable="true" tabindex="0"><p>Text</p></div><button />`;
        document.body.append(scroller);
        Object.defineProperty(scroller, "scrollHeight", { value: 2000 });
        Object.defineProperty(scroller, "clientHeight", { value: 300 });
        scroller.getBoundingClientRect = () => rect({ top: 0, bottom: 300 });
        scroller.scrollTop = 500;

        const paragraph = scroller.querySelector("p");
        const text = paragraph?.firstChild;
        if (!paragraph || !text) throw new Error("no text");
        paragraph.getBoundingClientRect = () => rect(block);
        vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(rect(caret));
        window.getSelection()?.collapse(text, 2);

        scroller.querySelector<HTMLElement>(isFocused ? "[contenteditable]" : "button")?.focus();
        document.dispatchEvent(new Event("focusin"));
        // The measure waits for two frames.
        for (let i = 0; i < 3; i++) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
        }
        return scroller.scrollTop;
    }

    function rect({ top, bottom }: { top: number; bottom: number }) {
        return DOMRect.fromRect({ x: 0, y: top, width: 0, height: bottom - top });
    }
});

/** The counters that the widget has published in its note context. */
function getTextCounters(setContextData: Mock) {
    const [ , counters ] = setContextData.mock.calls
        .find(([ key ]) => key === "textCounters") ?? [];
    return counters as TextCounters;
}

/** Renders the widget for a new note, up to the point where CKEditor is asked for. */
async function mount({ noteContext, ...props }: {
    noteContext?: object;
    block?: string;
    onBlockChange?: (block: string) => void;
    isVisible?: boolean;
} = {}) {
    const note: FNote = buildNote({ title: "Text", type: "text" });
    const component = new Component();
    const onContentShown = vi.fn();
    let container = document.createElement("div");
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={component}>
                <EditableText
                    note={note} ntxId="ntx" viewScope={undefined} parentComponent={component}
                    noteContext={noteContext && buildNoteContext(note, noteContext)}
                    onContentShown={onContentShown} {...props}
                />
            </ParentComponent.Provider>
        );
    });
    await vi.waitFor(() => expect(mocks.editorProps).toBeDefined());
    return { note, component, container, onContentShown };
}

function buildNoteContext(note: FNote, overrides: object) {
    return {
        note,
        noteId: note.noteId,
        ntxId: "ntx",
        isActive: () => true,
        setContextData() {},
        getContextData() {},
        clearContextData() {},
        ...overrides
    } as unknown as NoteContext;
}

/** Reports a stand-in for the editor as built, as `CKEditor` does. */
function initEditor({ blockRange }: { blockRange?: object } = {}) {
    const root = { getChild: vi.fn((_index: number): object | null => null) };
    const writer = {
        setSelection: vi.fn(),
        createPositionAt: (item: object, offset: string) => ({ item, offset }),
        createElement: (name: string) => ({ name }),
        insert: vi.fn(),
        insertText: vi.fn()
    };
    const spies = {
        setData: vi.fn(),
        focus: vi.fn(),
        scrollToTheSelection: vi.fn(),
        execute: vi.fn(),
        getSelectedHtml: vi.fn(() => ""),
        editRange: vi.fn(),
        refreshNoteLinks: vi.fn(),
        refreshImages: vi.fn()
    };
    const plugins = new Map<string, object>([
        [ "FileUploadEditing", { on() {} } ],
        [ "BlockReferenceEditing", { editRange: spies.editRange, getRange: () => blockRange } ],
        [ "ReferenceLinkEditing", { refreshNoteLinks: spies.refreshNoteLinks } ],
        [ "ImageEditingSource", { refresh: spies.refreshImages } ]
    ]);
    const editor = {
        model: {
            change: (callback: (w: typeof writer) => void) => callback(writer),
            document: {
                getRoot: () => root,
                selection: { getLastPosition: () => "caret", on: vi.fn() },
                on() {},
                off() {}
            }
        },
        editing: {
            view: {
                focus: spies.focus,
                scrollToTheSelection: spies.scrollToTheSelection,
                getDomRoot: () => undefined,
                document: { on() {}, off() {} }
            }
        },
        plugins: {
            has: (name: string) => plugins.has(name),
            get: (name: string) => plugins.get(name)
        },
        execute: spies.execute,
        getSelectedHtml: spies.getSelectedHtml,
        setData: spies.setData,
        getData: () => "",
        on() {},
        off() {}
    } as unknown as CKTextEditor;

    const props = mocks.editorProps;
    if (!props) throw new Error("no editor was rendered");
    props.editorRef.current = editor;
    act(() => props.onEditorInitialized?.(editor));
    return { editor, root, writer, plugins, ...spies };
}

/** Puts the API in place that `CKEditor` provides, with "chosen" selected. */
function setEditorApi() {
    const api = {
        getAnchors: () => [],
        getHeadings: () => [],
        getCurrentLink: () => null,
        getSelectedText: () => "chosen",
        hasSelection: () => true
    } as unknown as CKEditorApi;
    if (mocks.editorProps) mocks.editorProps.editorApi.current = api;
    return api;
}

describe("EditableText on a phone", () => {
    /** Taps the checkbox of a to-do item, and returns whether the tap toggled it. */
    async function togglesOnTap(device: "desktop" | "mobile") {
        window.glob.device = device;
        const { container } = await mount();
        const box = container.querySelector(".fake-editor");
        if (!box) throw new Error("no editor");
        initEditor();
        box.innerHTML = `<ul class="todo-list"><li><span class="todo-list__label">`
            + `<input type="checkbox"></span></li></ul>`;
        const checkbox = box.querySelector("input");
        for (const type of [ "touchstart", "touchend" ]) {
            const event = new Event(type, { bubbles: true, cancelable: true });
            Object.assign(event, { touches: [ { clientX: 0, clientY: 0 } ] });
            checkbox?.dispatchEvent(event);
        }
        return checkbox?.checked;
    }

    it("toggles a to-do checkbox without focusing the text", async () => {
        expect(await togglesOnTap("desktop")).toBe(false);
        expect(await togglesOnTap("mobile")).toBe(true);
    });
});
