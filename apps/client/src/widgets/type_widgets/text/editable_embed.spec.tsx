import type { EmbedEdge } from "@triliumnext/ckeditor5";
import type { DeferredPromise } from "@triliumnext/commons";
import { deferred } from "@triliumnext/commons/src/lib/utils.js";
import { createRef, render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { addContentDisposer, type ContentEditor } from "../../../services/content_renderer";
import options from "../../../services/options";
import { buildCodeViewTextEditor, buildVimPlugin } from "../../../test/content_embed";
import { buildNote } from "../../../test/easy-froca";
import {
    type ContentEmbedToolProvider, enterContentEmbed, getContentEmbedTools,
    insertTextIntoContentEmbed
} from "./content_embed_tools";
import {
    EditableEmbedContent, type EditableEmbedOptions, type EmbeddedCaretEditor, EmbedPreview,
    NestedEmbedContext, useEditableEmbed, useEmbedCaretNavigation, useEmbedEditors,
    useEmbedPreview, useTextNoteVimMode
} from "./editable_embed";
import { useNestedEditor } from "./nested_editor";

const figures: HTMLElement[] = [];

afterEach(() => {
    for (const figure of figures) {
        const box = figure.querySelector(".include-note-content");
        if (box) act(() => render(null, box));
        figure.remove();
    }
    figures.length = 0;
    options.set("databaseReadonly", "false");
});

describe("useEditableEmbed", () => {
    it("can edit with an editor that saves, unless the note or database is read-only", async () => {
        const editable = await mountProbe({ editor: buildEditor(), note: null });
        expect(editable.state).toEqual({ canEdit: true, isEditing: false });
        expect(getContentEmbedTools(editable.figure)?.hasEditableFlag).toBe(true);

        const readOnly: Array<Partial<EditableEmbedOptions>> = [
            { editor: undefined },
            { editor: buildEditor(false) },
            { note: buildNote({ title: "Fixed", "#readOnly": "" }) }
        ];
        for (const overrides of readOnly) {
            const { state, figure } =
                await mountProbe({ editor: buildEditor(), note: null, ...overrides });
            expect(state.canEdit).toBe(false);
            expect(getContentEmbedTools(figure)).toBeNull();
        }

        options.set("databaseReadonly", "true");
        expect((await mountProbe({ editor: buildEditor(), note: null })).state.canEdit).toBe(false);
    });

    it("edits while the Editable toggle of the embed is on", async () => {
        const probe = await mountProbe({ editor: buildEditor(), note: null }, { isEditable: true });
        expect(probe.state).toEqual({ canEdit: true, isEditing: true });

        await act(async () => {
            delete probe.figure.dataset.editable;
            await Promise.resolve();
        });
        expect(probe.state).toEqual({ canEdit: true, isEditing: false });

        const locked =
            await mountProbe({ editor: buildEditor(false), note: null }, { isEditable: true });
        expect(locked.state).toEqual({ canEdit: false, isEditing: false });
    });

    it("adds the buttons it is given, or none for content that adds its own", async () => {
        const tools = { hasEditableFlag: true } as ContentEmbedToolProvider;
        const custom = await mountProbe({ editor: buildEditor(), note: null, tools });
        expect(getContentEmbedTools(custom.figure)).toBe(tools);

        const own = await mountProbe({ editor: buildEditor(), note: null, tools: null });
        expect(getContentEmbedTools(own.figure)).toBeNull();
    });

    it("passes the focus of the embed box to its target, also once it renders", async () => {
        const { figure, root } = await mountProbe({
            editor: buildEditor(),
            note: null,
            focusTarget: ".target"
        });
        const box = figure.querySelector<HTMLElement>(".include-note-content");
        box?.focus();
        expect(document.activeElement).toBe(box);

        const target = document.createElement("div");
        target.className = "target";
        target.tabIndex = -1;
        root?.append(target);
        await vi.waitFor(() => expect(document.activeElement).toBe(target));

        box?.focus();
        expect(document.activeElement).toBe(target);
    });

    it("names its target and passes it the focus once content rendered apart joins the box", async () => {
        const { figure, root, container } = await mountProbe({
            editor: buildEditor(),
            note: null,
            focusTarget: ".target"
        }, { isDetached: true });
        expect(root?.dataset.embedFocusTarget).toBe(".target");

        const box = figure.querySelector<HTMLElement>(".include-note-content");
        const target = document.createElement("div");
        target.className = "target";
        target.tabIndex = -1;
        root?.append(target);
        box?.append(container);
        box?.focus();
        await vi.waitFor(() => expect(document.activeElement).toBe(target));
        act(() => render(null, container));
    });
});

describe("useEmbedEditors", () => {
    it("passes the editors on, except from a host nested in an embed", () => {
        const editors = { noteEditor: "notes", attachmentEditor: "attachments" };
        const results: object[] = [];
        function Probe() {
            results.push(useEmbedEditors(editors));
            return null;
        }

        const container = document.createElement("div");
        act(() => render(<Probe />, container));
        act(() => render(
            <NestedEmbedContext.Provider value={true}><Probe /></NestedEmbedContext.Provider>,
            container
        ));

        expect(results).toEqual([ editors, {} ]);
        act(() => render(null, container));
    });
});

describe("useEmbedPreview", () => {
    it("renders no preview while paused, and the latest one once resumed", async () => {
        const initial = document.createElement("pre");
        const rendered = document.createElement("pre");
        const renderPreview = vi.fn(async () => rendered);
        let preview: HTMLElement | undefined;
        function Probe({ previewKey, isPaused }: { previewKey: string; isPaused: boolean }) {
            preview = useEmbedPreview(initial, previewKey, renderPreview, isPaused);
            return null;
        }

        const container = document.createElement("div");
        await act(async () => render(<Probe previewKey="a" isPaused />, container));
        await act(async () => render(<Probe previewKey="b" isPaused />, container));
        await act(async () => render(<Probe previewKey="c" isPaused />, container));
        expect(renderPreview).not.toHaveBeenCalled();
        expect(preview).toBe(initial);

        await act(async () => render(<Probe previewKey="c" isPaused={false} />, container));
        await vi.waitFor(() => expect(preview).toBe(rendered));
        expect(renderPreview).toHaveBeenCalledOnce();
        act(() => render(null, container));
    });

    it("renders a preview per key after the first, and disposes of a late one", async () => {
        const initial = document.createElement("pre");
        const previews = new Map<string, DeferredPromise<HTMLElement>>();
        const renderPreview = vi.fn((key: string) => {
            const rendered = deferred<HTMLElement>();
            previews.set(key, rendered);
            return rendered;
        });
        let preview: HTMLElement | undefined;
        function Probe({ previewKey }: { previewKey: string }) {
            preview = useEmbedPreview(initial, previewKey, () => renderPreview(previewKey));
            return null;
        }
        const container = document.createElement("div");
        const show = (key: string) =>
            act(async () => render(<Probe previewKey={key} />, container));

        await show("a");
        expect(preview).toBe(initial);
        expect(renderPreview).not.toHaveBeenCalled();

        // The first key renders again: `EmbedPreview` disposed of its first preview.
        for (const key of [ "b", "a" ]) {
            await show(key);
            const rendered = document.createElement("pre");
            await act(async () => previews.get(key)?.resolve(rendered));
            expect(preview).toBe(rendered);
        }

        await show("c");
        await show("d");
        const late = document.createElement("pre");
        const disposeLate = vi.fn();
        addContentDisposer(late, disposeLate);
        await act(async () => previews.get("c")?.resolve(late));
        expect(preview).not.toBe(late);
        expect(disposeLate).toHaveBeenCalledOnce();
        act(() => render(null, container));
    });
});

describe("EmbedPreview", () => {
    it("disposes of the element it shows once it shows another one or unmounts", () => {
        const [ first, second ] = [ document.createElement("div"), document.createElement("div") ];
        const [ disposeFirst, disposeSecond ] = [ vi.fn(), vi.fn() ];
        addContentDisposer(first, disposeFirst);
        addContentDisposer(second, disposeSecond);
        const container = document.createElement("div");
        const shown = () => container.querySelector<HTMLElement>(".editable-embed-preview");

        act(() => render(<EmbedPreview element={first} />, container));
        expect(shown()?.firstChild).toBe(first);
        act(() => render(<EmbedPreview element={first} isHidden />, container));
        expect(shown()?.hidden).toBe(true);
        expect(disposeFirst).not.toHaveBeenCalled();

        act(() => render(<EmbedPreview element={second} />, container));
        expect(shown()?.firstChild).toBe(second);
        expect(disposeFirst).toHaveBeenCalledOnce();
        expect(disposeSecond).not.toHaveBeenCalled();

        act(() => render(null, container));
        expect(disposeSecond).toHaveBeenCalledOnce();
    });
});

describe("useNestedEditor", () => {
    it("follows the focus between the editor of a note and an editor nested in it", () => {
        const split = buildEditable({ ntxId: "ntx1" });
        const host = buildEditable({ parent: split, editor: buildFakeEditor() });
        const nestedEditor = buildFakeEditor();
        const nested = buildEditable({ parent: host, editor: nestedEditor });
        const caption = buildEditable({ parent: nested, isNestedEditable: true });
        const otherSplit = buildEditable({ ntxId: "ntx2" });
        const otherNested = buildEditable({
            parent: buildEditable({ parent: otherSplit, editor: buildFakeEditor() }),
            editor: buildFakeEditor()
        });
        const button = document.body.appendChild(document.createElement("button"));
        document.body.append(split, otherSplit);

        let editor: unknown;
        function Probe() {
            editor = useNestedEditor("ntx1");
            return null;
        }
        const container = document.createElement("div");
        act(() => render(<Probe />, container));
        expect(editor).toBeNull();

        act(() => nested.focus());
        expect(editor).toBe(nestedEditor);
        // The focus moves to a toolbar, or into a caption of the nested editor.
        act(() => button.focus());
        act(() => caption.focus());
        expect(editor).toBe(nestedEditor);
        // Another split has its own toolbar.
        act(() => otherNested.focus());
        expect(editor).toBe(nestedEditor);

        act(() => host.focus());
        expect(editor).toBeNull();

        act(() => nested.focus());
        expect(editor).toBe(nestedEditor);
        act(() => nestedEditor.fire("destroy"));
        expect(editor).toBeNull();

        act(() => render(null, container));
        split.remove();
        otherSplit.remove();
        button.remove();
    });
});

describe("useTextNoteVimMode", () => {
    it("follows the Vim mode of the text note around it until it unmounts", () => {
        const vim = buildVimPlugin();
        const { editable } = buildCodeViewTextEditor({ TriliumVim: vim });
        const container = editable.appendChild(document.createElement("div"));
        function Probe() {
            const ref = useRef<HTMLDivElement>(null);
            return <div ref={ref}>{String(useTextNoteVimMode(ref))}</div>;
        }

        act(() => render(<Probe />, container));
        expect(container.textContent).toBe("false");
        act(() => vim.setMode("normal"));
        expect(container.textContent).toBe("true");
        act(() => vim.setMode(null));
        expect(container.textContent).toBe("false");

        act(() => render(null, container));
        expect(vim.listeners.size).toBe(0);
    });
});

describe("useEmbedCaretNavigation", () => {
    it("lets the caret enter an editor with caret navigation, unless its content is hidden", () => {
        const editor = buildCaretEditor(null);
        const { figure, unmount } = mountCaretProbe(editor);

        expect(enterContentEmbed(figure, "end")).toBe(true);
        expect(editor.focusAt).toHaveBeenCalledExactlyOnceWith("end");

        figure.hidden = true;
        expect(enterContentEmbed(figure, "start")).toBe(false);
        figure.hidden = false;

        unmount();
        expect(enterContentEmbed(figure, "start")).toBe(false);
        expect(editor.focusAt).toHaveBeenCalledOnce();

        const notReady = mountCaretProbe(null);
        expect(enterContentEmbed(notReady.figure, "start")).toBe(false);
        notReady.unmount();
    });

    it("inserts text in an editor that takes it, unless its content is hidden", () => {
        const editor = { ...buildCaretEditor(null), insertText: vi.fn() };
        const { figure, unmount } = mountCaretProbe(editor);
        expect(insertTextIntoContentEmbed(figure, "10:30")).toBe(true);
        expect(editor.insertText).toHaveBeenCalledExactlyOnceWith("10:30");

        figure.hidden = true;
        expect(insertTextIntoContentEmbed(figure, "10:30")).toBe(false);
        expect(editor.insertText).toHaveBeenCalledOnce();
        unmount();

        for (const other of [ buildCaretEditor(null), null ]) {
            const probe = mountCaretProbe(other);
            expect(insertTextIntoContentEmbed(probe.figure, "10:30")).toBe(false);
            probe.unmount();
        }
    });

    it("leaves through the text editor around the embed, at the edge the editor reports", () => {
        const editor = buildCaretEditor("end");
        const { figure, leaveEmbed, pressKey, unmount } = mountCaretProbe(editor);
        const onKeyDown = vi.fn();
        figure.addEventListener("keydown", onKeyDown);

        expect(pressKey()).toBe(true);
        expect(leaveEmbed).toHaveBeenCalledExactlyOnceWith(
            figure.querySelector(".caret-content"), "end"
        );
        expect(editor.prepareToLeave).toHaveBeenCalledOnce();
        expect(editor.prepareToLeave.mock.invocationCallOrder[0])
            .toBeLessThan(leaveEmbed.mock.invocationCallOrder[0]);
        expect(onKeyDown).not.toHaveBeenCalled();

        leaveEmbed.mockReturnValue(false);
        expect(pressKey()).toBe(false);
        editor.getEdgeLeftBy.mockReturnValue(null);
        expect(pressKey()).toBe(false);
        expect(leaveEmbed).toHaveBeenCalledTimes(2);
        expect(editor.prepareToLeave).toHaveBeenCalledTimes(2);
        expect(onKeyDown).toHaveBeenCalledTimes(2);
        unmount();

        const outside = mountCaretProbe(
            { focusAt: vi.fn(), getEdgeLeftBy: () => "end" }, { hasHost: false }
        );
        expect(outside.pressKey()).toBe(false);
        outside.unmount();
    });

    it("starts a paragraph beside the embed on Enter past blank lines, when it leaves on Enter",
        () => {
            const editor = {
                ...buildCaretEditor(null),
                getEdgeLeftByEnter: vi.fn((_event: KeyboardEvent): EmbedEdge | null => "end"),
                removeBlankLinesAt: vi.fn(),
                hasSharedHistory: true
            };
            const { figure, insertParagraphBeside, pressKey, unmount } =
                mountCaretProbe(editor, { hasCodeBlockKeys: true });

            expect(pressKey("Enter")).toBe(true);
            expect(editor.removeBlankLinesAt).toHaveBeenCalledExactlyOnceWith("end");
            expect(insertParagraphBeside).toHaveBeenCalledExactlyOnceWith(
                figure.querySelector(".caret-content"), "end", true
            );
            expect(editor.removeBlankLinesAt.mock.invocationCallOrder[0])
                .toBeLessThan(insertParagraphBeside.mock.invocationCallOrder[0]);

            editor.getEdgeLeftByEnter.mockReturnValue(null);
            expect(pressKey("Enter")).toBe(false);
            expect(insertParagraphBeside).toHaveBeenCalledOnce();
            unmount();

            const withoutOption = mountCaretProbe(editor);
            editor.getEdgeLeftByEnter.mockReturnValue("end");
            expect(withoutOption.pressKey("Enter")).toBe(false);
            expect(withoutOption.insertParagraphBeside).not.toHaveBeenCalled();
            withoutOption.unmount();

            const outside = mountCaretProbe(editor, { hasCodeBlockKeys: true, hasHost: false });
            expect(outside.pressKey("Enter")).toBe(false);
            expect(editor.removeBlankLinesAt).toHaveBeenCalledOnce();
            outside.unmount();
        });

    it("turns the embed into a paragraph on Backspace in empty content, as a code block", () => {
        const editor = {
            ...buildCaretEditor(null),
            isBackspaceOnEmpty: vi.fn((_event: KeyboardEvent) => true)
        };
        const { figure, replaceWithParagraph, pressKey, unmount } =
            mountCaretProbe(editor, { hasCodeBlockKeys: true });

        expect(pressKey("Backspace")).toBe(true);
        expect(replaceWithParagraph)
            .toHaveBeenCalledExactlyOnceWith(figure.querySelector(".caret-content"));
        expect(editor.prepareToLeave.mock.invocationCallOrder[0])
            .toBeLessThan(replaceWithParagraph.mock.invocationCallOrder[0]);

        editor.isBackspaceOnEmpty.mockReturnValue(false);
        expect(pressKey("Backspace")).toBe(false);
        expect(replaceWithParagraph).toHaveBeenCalledOnce();
        unmount();

        editor.isBackspaceOnEmpty.mockReturnValue(true);
        const withoutOption = mountCaretProbe(editor);
        expect(withoutOption.pressKey("Backspace")).toBe(false);
        expect(withoutOption.replaceWithParagraph).not.toHaveBeenCalled();
        withoutOption.unmount();

        const outside = mountCaretProbe(editor, { hasCodeBlockKeys: true, hasHost: false });
        expect(outside.pressKey("Backspace")).toBe(false);
        outside.unmount();
    });

    it("does nothing in an embed without caret navigation", () => {
        const editor = buildCaretEditor("end");
        const { figure, pressKey, unmount } =
            mountCaretProbe(editor, { hasCaretNavigation: false });

        expect(enterContentEmbed(figure, "start")).toBe(false);
        expect(pressKey()).toBe(false);
        expect(editor.getEdgeLeftBy).not.toHaveBeenCalled();
        unmount();
    });
});

interface ProbeState {
    canEdit: boolean;
    isEditing: boolean;
}

interface CaretProbeOptions {
    hasCaretNavigation?: boolean;
    /** Whether a text editor with the `ContentEmbedCaret` plugin is around the embed. */
    hasHost?: boolean;
    hasCodeBlockKeys?: boolean;
}

/**
 * Renders an editor that uses `useEmbedCaretNavigation()` in an embed, as the content of an
 * `EditableEmbedContent` in the editable of a text editor.
 */
function mountCaretProbe(
    editor: EmbeddedCaretEditor | null,
    { hasCaretNavigation = true, hasHost = true, hasCodeBlockKeys = false }: CaretProbeOptions = {}
) {
    const leaveEmbed = vi.fn((_element: HTMLElement, _edge: string) => true);
    const insertParagraphBeside =
        vi.fn((_element: HTMLElement, _edge: string, _joinsLatestStep: boolean) => true);
    const replaceWithParagraph = vi.fn((_element: HTMLElement) => true);
    const plugin = { leaveEmbed, insertParagraphBeside, replaceWithParagraph };
    const host = buildEditable({
        editor: {
            plugins: { has: () => hasHost, get: () => plugin }
        }
    });
    const figure = document.createElement("figure");
    figure.className = "include-note";
    host.append(figure);
    document.body.append(host);

    function Probe() {
        useEmbedCaretNavigation(() => editor, hasCodeBlockKeys);
        return <div className="caret-editor" tabIndex={-1} />;
    }
    act(() => render(
        <EditableEmbedContent
            rootRef={createRef()}
            className="caret-content"
            isEditing
            hasCaretNavigation={hasCaretNavigation}
            preview={document.createElement("div")}
        >
            <Probe />
        </EditableEmbedContent>,
        figure
    ));

    return {
        figure,
        leaveEmbed,
        insertParagraphBeside,
        replaceWithParagraph,
        /** Presses `key` in the editor, and returns whether a listener prevented it. */
        pressKey(key = "ArrowDown") {
            const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
            figure.querySelector(".caret-editor")?.dispatchEvent(event);
            return event.defaultPrevented;
        },
        unmount() {
            act(() => render(null, figure));
            host.remove();
        }
    };
}

function buildCaretEditor(edge: EmbedEdge | null) {
    return {
        focusAt: vi.fn(),
        getEdgeLeftBy: vi.fn((_event: KeyboardEvent): EmbedEdge | null => edge),
        prepareToLeave: vi.fn()
    };
}

/** Renders a component that uses `useEditableEmbed()`, in the markup of an embed. */
async function mountProbe(
    embedOptions: EditableEmbedOptions,
    { isEditable = false, isDetached = false }: { isEditable?: boolean; isDetached?: boolean } = {}
) {
    const figure = document.createElement("figure");
    figure.className = "include-note";
    if (isEditable) {
        figure.dataset.editable = "true";
    }
    const box = document.createElement("div");
    box.className = "include-note-content";
    box.tabIndex = -1;
    figure.append(box);
    document.body.append(figure);
    figures.push(figure);

    const probe = {
        state: { canEdit: false, isEditing: false } as ProbeState,
        figure,
        root: null as HTMLElement | null,
        container: box
    };
    function Probe() {
        const rootRef = useRef<HTMLDivElement>(null);
        probe.state = useEditableEmbed(rootRef, embedOptions);
        return <div ref={rootRef} className="probe" />;
    }

    // Inline source renders into a container that its embed box takes in afterwards.
    probe.container = isDetached ? document.createElement("div") : box;
    const container = probe.container;
    await act(async () => render(<Probe />, container));
    probe.root = container.querySelector(".probe");
    return probe;
}

function buildEditor(canEdit = true): ContentEditor {
    return {
        canEdit: () => canEdit,
        getUnsavedContent: () => undefined,
        scheduleSave: vi.fn(),
        release: vi.fn()
    };
}

interface EditableOptions {
    parent?: HTMLElement;
    ntxId?: string;
    editor?: object;
    isNestedEditable?: boolean;
}

/** An element with the classes of a text editor's editable, focusable, or a split with `ntxId`. */
function buildEditable({ parent, ntxId, editor, isNestedEditable }: EditableOptions) {
    const element = document.createElement("div");
    element.tabIndex = -1;
    if (ntxId) {
        element.dataset.ntxId = ntxId;
    } else {
        element.className = isNestedEditable
            ? "ck-editor__editable ck-editor__nested-editable"
            : "ck-editor__editable";
    }
    Object.assign(element, { ckeditorInstance: editor });
    parent?.append(element);
    return element;
}

/** An editor that fires its events to the listeners added with `on()`. */
function buildFakeEditor() {
    const listeners = new Map<string, Set<() => void>>();
    return {
        on: (name: string, listener: () => void) => {
            listeners.set(name, (listeners.get(name) ?? new Set()).add(listener));
        },
        off: (name: string, listener: () => void) => listeners.get(name)?.delete(listener),
        fire: (name: string) => {
            for (const listener of listeners.get(name) ?? []) listener();
        }
    };
}
