/** What the code editors do around CodeMirror, on a stand-in for its component. */
import type VanillaCodeMirror from "@triliumnext/codemirror";
import type { ComponentChild } from "preact";
import { useEffect } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import options from "../../../services/options";
import { buildNote } from "../../../test/easy-froca";
import { renderInto } from "../../../test/render";
import type { useEditorSpacedUpdate } from "../../react/hooks/editor";
import { ParentComponent } from "../../react/react_utils";
import {
    CodeEditor, type CodeEditorProps, EditableCode, type EditableCodeProps, formatViewSource,
    ReadOnlyCode
} from "./Code";
import type { CodeMirrorProps } from "./CodeMirror";

type SpacedUpdateOptions = Parameters<typeof useEditorSpacedUpdate>[0];

const mocks = vi.hoisted(() => ({
    codeMirror: undefined as CodeMirrorProps | undefined,
    editor: undefined as unknown,
    colorScheme: "light",
    spacedUpdateOptions: undefined as SpacedUpdateOptions | undefined,
    spacedUpdate: {
        scheduleUpdate: vi.fn(),
        resetUpdateTimer: vi.fn(),
        updateNowIfNecessary: vi.fn(async () => {})
    }
}));

vi.mock("./CodeMirror", () => ({
    default: (props: CodeMirrorProps) => {
        mocks.codeMirror = props;
        useEffect(() => {
            const { editorRef } = props;
            if (!mocks.editor || !editorRef || typeof editorRef === "function") return;
            editorRef.current = mocks.editor as VanillaCodeMirror;
            props.onInitialized?.();
        }, []);
        return <pre ref={props.containerRef} className="fake-code-mirror" />;
    }
}));
vi.mock("./ApiLog", () => ({ default: () => null }));
vi.mock("./editor_completions", () => ({ useEditorCompletions: () => () => [] }));
vi.mock("../../react/hooks/options", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../react/hooks/options")>(),
    useColorScheme: () => mocks.colorScheme
}));
vi.mock("../../react/hooks/editor", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../react/hooks/editor")>(),
    useEditorSpacedUpdate: (options: SpacedUpdateOptions) => {
        mocks.spacedUpdateOptions = options;
        return mocks.spacedUpdate;
    }
}));

let editor: ReturnType<typeof buildEditor>;

beforeEach(() => {
    vi.clearAllMocks();
    editor = buildEditor();
    mocks.editor = editor;
    mocks.colorScheme = "light";
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("formatViewSource", () => {
    it("indents the HTML of text notes and the JSON of other types, but not code", () => {
        const text = buildNote({ title: "T", type: "text" });
        expect(formatViewSource(text, "<div><p>a</p></div>").split("\n").length).toBeGreaterThan(1);

        const json = `{"a":[1]}`;
        const map = buildNote({ title: "M", type: "mindMap", mime: "application/json" });
        const code = buildNote({ title: "C", type: "code", mime: "application/json" });
        expect(formatViewSource(map, json)).toBe(JSON.stringify({ a: [ 1 ] }, null, 4));
        expect(formatViewSource(code, json)).toBe(json);
        expect(formatViewSource(map, "{ broken")).toBe("{ broken");
        const large = JSON.stringify([ "x".repeat(512_000) ]);
        expect(formatViewSource(map, large)).toBe(large);
    });

    it("leaves handwriting content alone that is no document of objects", () => {
        const note = buildNote({
            title: "H", type: "code", mime: "application/vnd.triliumnotes.handwriting+json"
        });
        for (const content of [ "null", "[1]", `{"objects":1}` ]) {
            expect(formatViewSource(note, content)).toBe(content);
        }
        // A document without ink has no line for its objects.
        expect(formatViewSource(note, `{"version":1,"objects":[]}`))
            .toBe(`{\n    "version": 1,\n    "objects": [\n    ]\n}`);
    });
});

describe("ReadOnlyCode", () => {
    it("shows the content, formatted in the source view, with the note's own layout", async () => {
        const note = buildNote({
            title: "Map", type: "mindMap", mime: "application/json", content: `{"a":1}`,
            "#tabWidth": "2", "#indentWithTabs": "true", "#wrapLines": "false"
        });
        const show = async (viewMode: "source" | "default") => {
            await mount((component) => (
                <ReadOnlyCode
                    note={note} viewScope={{ viewMode }} ntxId="ntx" noteContext={undefined}
                    parentComponent={component}
                />
            ));
            await vi.waitFor(() => expect(mocks.codeMirror?.content).not.toBe(""));
            return mocks.codeMirror;
        };
        expect(await show("default")).toMatchObject({
            content: `{"a":1}`, mime: "application/json", readOnly: true,
            indentSize: 2, useTabs: true, lineWrapping: false
        });
        expect((await show("source"))?.content).toBe(`{\n    "a": 1\n}`);
    });
});

describe("EditableCode", () => {
    async function mountEditable(props: Partial<EditableCodeProps> = {}) {
        const note = buildNote({ title: "Code", type: "code", mime: "text/css" });
        return mount((component) => (
            <EditableCode
                note={note} viewScope={undefined} ntxId="ntx" noteContext={undefined}
                parentComponent={component} {...props}
            />
        ));
    }

    it("schedules a save on each change, starting the wait again when debounced", async () => {
        const { resetUpdateTimer, scheduleUpdate } = mocks.spacedUpdate;
        await mountEditable();
        mocks.codeMirror?.onContentChanged?.();
        expect(scheduleUpdate).toHaveBeenCalledOnce();
        expect(resetUpdateTimer).not.toHaveBeenCalled();

        const onContentChanged = vi.fn();
        editor.getText.mockReturnValue("typed");
        await mountEditable({ debounceUpdate: true, onContentChanged });
        mocks.codeMirror?.onContentChanged?.();
        expect(resetUpdateTimer).toHaveBeenCalledOnce();
        // The text of the note has not loaded yet.
        expect(onContentChanged).not.toHaveBeenCalled();

        act(() => mocks.spacedUpdateOptions?.onContentChange("loaded"));
        mocks.codeMirror?.onContentChanged?.();
        expect(onContentChanged).toHaveBeenLastCalledWith("typed");
    });

    it("lets the labels of the note win over the options of code notes", async () => {
        await mountEditable();
        expect(mocks.codeMirror).toMatchObject({ indentSize: 4, useTabs: false });
        expect(mocks.codeMirror?.lineWrapping).toBe(options.is("codeLineWrapEnabled"));

        const wraps = !options.is("codeLineWrapEnabled");
        await mountEditable({ note: buildNote({
            title: "Code", type: "code", mime: "text/css",
            "#tabWidth": "2", "#indentWithTabs": "true", "#wrapLines": String(wraps)
        }) });
        expect(mocks.codeMirror)
            .toMatchObject({ indentSize: 2, useTabs: true, lineWrapping: wraps });
    });

    it("loads content into the editor as the start of its history", async () => {
        await mountEditable();
        act(() => mocks.spacedUpdateOptions?.onContentChange("a {}"));
        expect(editor.setText).toHaveBeenCalledExactlyOnceWith("a {}");
        expect(editor.setMimeType).toHaveBeenCalledExactlyOnceWith("text/css");
        expect(editor.clearHistory.mock.invocationCallOrder[0])
            .toBeGreaterThan(editor.setText.mock.invocationCallOrder[0]);
    });

    it("saves a script before it runs, only for a run of its own tab", async () => {
        const { component } = await mountEditable();
        const parent = new Component();
        parent.child(component);
        const { updateNowIfNecessary } = mocks.spacedUpdate;
        const run = vi.spyOn(parent, "triggerCommand").mockResolvedValue("result");

        expect(await component.triggerCommand("runActiveNote", { ntxId: "other" })).toBe("result");
        expect(updateNowIfNecessary).not.toHaveBeenCalled();

        run.mockClear();
        let finishSave = () => {};
        const save = new Promise<void>((resolve) => { finishSave = resolve; });
        updateNowIfNecessary.mockReturnValueOnce(save);
        const result = component.triggerCommand("runActiveNote", { ntxId: "ntx" });
        await Promise.resolve();
        expect(updateNowIfNecessary).toHaveBeenCalledOnce();
        expect(run).not.toHaveBeenCalled();
        finishSave();
        expect(await result).toBe("result");
        expect(run).toHaveBeenCalledExactlyOnceWith("runActiveNote", { ntxId: "ntx" });
    });
});

describe("CodeEditor", () => {
    const mountCodeEditor = (props: Partial<CodeEditorProps> = {}) =>
        mount(() => <CodeEditor ntxId="ntx" mime="text/css" {...props} />);

    it("hands over its editor and its element, to its own tab alone", async () => {
        const { component, container } = await mountCodeEditor();
        const resolve = vi.fn();
        await component.handleEvent("executeWithCodeEditor", { resolve, ntxId: "other" });
        await component.handleEvent("executeWithContentElement", { resolve, ntxId: "other" });
        expect(resolve).not.toHaveBeenCalled();

        await component.handleEvent("executeWithCodeEditor", { resolve, ntxId: "ntx" });
        expect(resolve).toHaveBeenLastCalledWith(editor);
        await component.handleEvent("executeWithContentElement", { resolve, ntxId: "ntx" });
        const element = container.querySelector(".fake-code-mirror");
        expect(element).not.toBeNull();
        expect(resolve.mock.lastCall?.[0][0]).toBe(element);
    });

    it("hands over its editor only once it is built", async () => {
        mocks.editor = undefined;
        const { component } = await mountCodeEditor();
        const resolve = vi.fn();
        const asked = component.handleEvent("executeWithCodeEditor", { resolve, ntxId: "ntx" });
        await new Promise((done) => setTimeout(done));
        expect(resolve).not.toHaveBeenCalled();

        const { editorRef, onInitialized } = mocks.codeMirror ?? {};
        if (!editorRef || typeof editorRef === "function") throw new Error("no editor ref");
        editorRef.current = editor as unknown as VanillaCodeMirror;
        act(() => onInitialized?.());
        await asked;
        expect(resolve).toHaveBeenCalledExactlyOnceWith(editor);
    });

    it("focuses the editor at its end or at a new first line", async () => {
        const { component } = await mountCodeEditor();
        const scroller = document.createElement("div");
        scroller.className = "scrolling-container";
        scroller.append(editor.dom);
        const scrollTo = vi.fn();
        scroller.scrollTo = scrollTo;
        const focus = (ntxId: string, insertNewlineAtTop?: boolean) =>
            component.handleEvent("focusOnDetail", { ntxId, insertNewlineAtTop });

        component.handleEvent("scrollToEnd", { ntxId: "other" });
        focus("other", true);
        expect(editor.focus).not.toHaveBeenCalled();

        component.handleEvent("scrollToEnd", { ntxId: "ntx" });
        expect(editor.scrollToEnd).toHaveBeenCalledOnce();
        expect(editor.focus).toHaveBeenCalledTimes(1);
        focus("ntx");
        expect(editor.focus).toHaveBeenCalledTimes(2);
        expect(editor.insertBlankLineAtTop).not.toHaveBeenCalled();

        focus("ntx", true);
        expect(editor.insertBlankLineAtTop).toHaveBeenCalledOnce();
        await vi.waitFor(() => expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0 }));
    });

    it("uses the theme of the color scheme when it matches the app", async () => {
        options.set("codeNoteThemeMatchesApp", "true");
        options.set("codeNoteThemeLight", "default:github-light");
        options.set("codeNoteThemeDark", "default:github-dark");
        try {
            await mountCodeEditor();
            expect(editor.setTheme)
                .toHaveBeenLastCalledWith(expect.objectContaining({ id: "github-light" }));
            mocks.colorScheme = "dark";
            await mountCodeEditor();
            expect(editor.setTheme)
                .toHaveBeenLastCalledWith(expect.objectContaining({ id: "github-dark" }));
        } finally {
            options.set("codeNoteThemeMatchesApp", "false");
        }
    });

    it("lets the props win over the options", async () => {
        options.set("codeNoteTabWidth", "8");
        options.set("codeNoteIndentWithTabs", "true");
        try {
            await mountCodeEditor();
            expect(mocks.codeMirror).toMatchObject({ indentSize: 8, useTabs: true });
            await mountCodeEditor({ indentSize: 2, useTabs: false, lineNumbers: false });
            expect(mocks.codeMirror)
                .toMatchObject({ indentSize: 2, useTabs: false, lineNumbers: false });
        } finally {
            options.set("codeNoteIndentWithTabs", "false");
            options.set("codeNoteTabWidth", "4");
        }
    });
});

async function mount(build: (component: Component) => ComponentChild) {
    const component = new Component();
    let container = document.createElement("div");
    await act(async () => {
        container = renderInto(
            <ParentComponent.Provider value={component}>
                {build(component)}
            </ParentComponent.Provider>
        );
    });
    return { component, container };
}

function buildEditor() {
    const dom = Object.assign(document.createElement("div"), { checkVisibility: () => true });
    return {
        dom,
        getText: vi.fn(() => ""),
        setText: vi.fn(),
        setMimeType: vi.fn(),
        clearHistory: vi.fn(),
        setTheme: vi.fn(async () => {}),
        scrollToEnd: vi.fn(),
        insertBlankLineAtTop: vi.fn(),
        focus: vi.fn()
    };
}
