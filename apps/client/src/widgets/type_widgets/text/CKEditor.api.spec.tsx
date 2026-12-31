/** What `CKEditor` offers its host and hands to the editor it builds, on a fake CKEditor. */
import type { CKTextEditor, SnippetDefinition } from "@triliumnext/ckeditor5";
import { type ComponentProps, createRef, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import type NoteContext from "../../../components/note_context";
import froca from "../../../services/froca";
import { buildNote } from "../../../test/easy-froca";
import { NoteContextContext, ParentComponent } from "../../react/react_utils";
import type { BuildEditorOptions } from "./config";

/** The parts of the editor that `CKEditor` touches, each set by the test that needs it. */
interface FakeEditor {
    kind: string;
    selection: {
        isCollapsed: boolean;
        getFirstRange(): { getItems(): object[] } | null;
        getFirstPosition(): string | null;
        getLastPosition(): string | null;
    };
    plugins: Map<string, object>;
    execute: ReturnType<typeof vi.fn>;
    focus: ReturnType<typeof vi.fn>;
    insertText: ReturnType<typeof vi.fn>;
    insertContent: ReturnType<typeof vi.fn>;
    setSelection: ReturnType<typeof vi.fn>;
    notification: { on: ReturnType<typeof vi.fn>; off: ReturnType<typeof vi.fn> };
}

const mocks = vi.hoisted(() => ({
    editors: [] as unknown[],
    buildConfig: vi.fn(async (_opts: unknown) => ({})),
    getLinkAtSelection: vi.fn(),
    getAnchorNames: vi.fn(),
    replaceLinkAtSelection: vi.fn(async () => {}),
    stopReportingErrors: vi.fn(),
    quickActions: [] as object[],
    menuFooter: "footer",
    openHelpPageFor: vi.fn()
}));

vi.mock("@triliumnext/ckeditor5", () => {
    function buildEditorClass(kind: string) {
        return {
            async create() {
                const notification = { on: vi.fn(), off: vi.fn() };
                const selection = {
                    isCollapsed: true,
                    getFirstRange: () => null,
                    getFirstPosition: () => "first",
                    getLastPosition: () => "last"
                };
                const plugins = new Map<string, object>([ [ "Notification", notification ] ]);
                const insertText = vi.fn();
                const setSelection = vi.fn();
                const insertContent = vi.fn((_content: object, _at?: string) => ({ end: "end" }));
                const focus = vi.fn();
                const editor = {
                    kind, notification, selection, plugins, insertText, setSelection,
                    insertContent, focus,
                    execute: vi.fn(),
                    model: {
                        change: (callback: (writer: object) => void) => callback({
                            insertText,
                            setSelection,
                            createElement: (name: string, attributes: object) =>
                                ({ name, attributes })
                        }),
                        insertContent,
                        document: { selection, on() {}, off() {} }
                    },
                    editing: { view: { focus } },
                    data: {
                        processor: { toView: (html: string) => ({ view: html }) },
                        toModel: (view: object) => ({ model: view })
                    },
                    isDestroyed: false,
                    async destroy() { editor.isDestroyed = true; }
                };
                mocks.editors.push(editor);
                return editor;
            }
        };
    }
    return {
        ClassicEditor: buildEditorClass("classic"),
        PopupEditor: buildEditorClass("popup"),
        getAnchorNames: mocks.getAnchorNames,
        getLinkAtSelection: mocks.getLinkAtSelection,
        replaceLinkAtSelection: mocks.replaceLinkAtSelection,
        onTextEditorError: () => mocks.stopReportingErrors
    };
});
vi.mock("./config", () => ({ buildConfig: mocks.buildConfig }));
vi.mock("./vim_mode", () => ({ buildVimConfig: () => ({}), useVimMode: () => {} }));
vi.mock("./ai_quick_actions", () => ({
    useAiMenuFooter: () => mocks.menuFooter,
    useAiQuickActions: () => mocks.quickActions
}));
vi.mock("../../react/IconPicker", () => ({
    default: ({ onSelect }: { onSelect(icon: string): void }) => (
        <button className="fake-icon-picker" onClick={() => onSelect("bx-star")} />
    )
}));
vi.mock("../../dialogs/insert_media", () => ({
    InsertMediaBalloon: () => <div className="fake-insert-media" />
}));
vi.mock("../../react/HelpButton", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../react/HelpButton")>(),
    openHelpPageFor: mocks.openHelpPageFor
}));

const { default: CKEditor } = await import("./CKEditor");
type Props = ComponentProps<typeof CKEditor>;
type EditorApi = NonNullable<Props["editorApi"]["current"]>;

let host: HTMLElement;
const originalDevice = window.glob.device;

beforeEach(() => {
    mocks.editors.length = 0;
    mocks.quickActions = [];
    mocks.menuFooter = "footer";
    host = document.body.appendChild(document.createElement("div"));
});

afterEach(async () => {
    await act(async () => render(null, host));
    document.body.replaceChildren();
    window.glob.device = originalDevice;
    vi.clearAllMocks();
    vi.restoreAllMocks();
});

describe("CKEditor API", () => {
    it("reads the selection, its link and the anchors of the document", async () => {
        const { api, editor } = await mount();
        expect(api.hasSelection()).toBe(false);
        expect(api.getSelectedText()).toBe("");

        editor.selection.isCollapsed = false;
        editor.selection.getFirstRange = () => ({
            getItems: () => [ { data: "some " }, { name: "softBreak" }, { data: "text" } ]
        });
        expect(api.hasSelection()).toBe(true);
        expect(api.getSelectedText()).toBe("some text");

        const link = { href: "#root/a" };
        mocks.getLinkAtSelection.mockReturnValue(link);
        mocks.getAnchorNames.mockReturnValue([ "intro" ]);
        expect(api.getCurrentLink()).toBe(link);
        expect(api.getAnchors()).toEqual([ "intro" ]);
        expect(mocks.getLinkAtSelection).toHaveBeenCalledExactlyOnceWith(editor);
    });

    it("adds a link to the selection, as a text of its own, or as a reference", async () => {
        const { api, editor } = await mount();
        api.addLink("root/a", "Title");
        api.addLink("https://example.com", "Site", true);
        expect(editor.insertText.mock.calls).toEqual([
            [ "Title", { linkHref: "#root/a" }, "first" ],
            [ "Site", { linkHref: "https://example.com" }, "first" ]
        ]);
        expect(editor.execute).not.toHaveBeenCalled();

        api.addLink("root/a", null);
        editor.selection.isCollapsed = false;
        api.addLink("root/a", "Title");
        api.addLink("https://example.com", "Site", true);
        expect(editor.execute.mock.calls).toEqual([
            [ "referenceLink", { href: "#root/a" } ],
            [ "link", "#root/a" ],
            [ "link", "https://example.com" ]
        ]);
        expect(editor.insertText).toHaveBeenCalledTimes(2);
        expect(editor.focus).toHaveBeenCalledTimes(5);
    });

    it("rewrites the link at the caret, and puts a preview in its place", async () => {
        const { api, editor } = await mount();
        await api.updateLink("root/a", "Title");
        await api.updateLink("https://example.com", null, true);
        expect(mocks.replaceLinkAtSelection.mock.calls).toEqual([
            [ editor, "#root/a", "Title" ], [ editor, "https://example.com", null ]
        ]);

        await api.addLinkPreview("https://example.com", "cardLink", "Title", null);
        expect(editor.execute).toHaveBeenCalledExactlyOnceWith("insertLinkEmbed", {
            url: "https://example.com", mode: "cardLink", title: "Title", description: undefined
        });
    });

    it("inserts embeds, HTML and images", async () => {
        const { api, editor } = await mount();
        api.addContentEmbed("a", "compact");
        api.addContentEmbed("a", "full", { hideTitle: true });
        expect(editor.insertContent.mock.calls).toEqual([
            [ { name: "contentEmbed", attributes: { noteId: "a", boxSize: "compact" } } ],
            [ { name: "contentEmbed",
                attributes: { noteId: "a", boxSize: "full", hideTitle: true } } ]
        ]);

        api.addHtmlToEditor("<b>Bold</b>");
        expect(editor.insertContent)
            .toHaveBeenLastCalledWith({ model: { view: "<b>Bold</b>" } }, "last");
        expect(editor.setSelection).toHaveBeenCalledExactlyOnceWith("end");

        const image = buildNote({ title: "My picture?.png", type: "image" });
        await api.addImage(image.noteId);
        expect(editor.execute).toHaveBeenCalledExactlyOnceWith("insertImage", {
            source: `api/images/${image.noteId}/My%20picture%3F.png`
        });
        vi.spyOn(froca, "getNote").mockResolvedValue(null);
        await api.addImage("missing");
        expect(editor.execute).toHaveBeenCalledOnce();
    });

    it("does nothing once the editor is gone", async () => {
        const { api, editor } = await mount();
        await act(async () => render(null, host));
        await flushTasks();
        api.addLink("root/a", null);
        api.addContentEmbed("a");
        api.addHtmlToEditor("<b>Bold</b>");
        api.addLinkToEditor("#root/a", "Title");
        await api.updateLink("root/a", null);
        await api.addLinkPreview("https://example.com", "cardLink", null, null);
        await api.addImage("a");
        expect(api.getCurrentLink()).toBeNull();
        expect(api.getAnchors()).toEqual([]);
        for (const spy of [ editor.execute, editor.insertContent, editor.insertText ]) {
            expect(spy).not.toHaveBeenCalled();
        }
        expect(mocks.replaceLinkAtSelection).not.toHaveBeenCalled();
    });
});

describe("CKEditor instance", () => {
    it("builds the classic or the balloon editor, keeping the scroll position", async () => {
        const scroller = document.createElement("div");
        scroller.className = "scrolling-container";
        host.replaceWith(scroller);
        scroller.append(host);
        const scrollTo = vi.fn();
        scroller.scrollTo = scrollTo;

        const { editor, show } = await mount();
        expect(editor.kind).toBe("popup");
        await nextFrame();
        expect(scrollTo).not.toHaveBeenCalled();

        scroller.scrollTop = 250;
        mocks.stopReportingErrors.mockClear();
        await show({ isClassicEditor: true });
        await vi.waitFor(() => expect(mocks.editors).toHaveLength(2));
        // The errors of the editor replaced are no longer reported.
        expect(mocks.stopReportingErrors).toHaveBeenCalledOnce();
        expect((mocks.editors[1] as FakeEditor).kind).toBe("classic");
        await vi.waitFor(() => expect(scrollTo)
            .toHaveBeenCalledExactlyOnceWith({ top: 250, behavior: "instant" }));
    });

    it("reports a build that fails, and builds the editor the next time", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        mocks.buildConfig.mockRejectedValueOnce(new Error("no config"));
        const { props, show } = await renderEditor();
        await vi.waitFor(() =>
            expect(warn).toHaveBeenCalledWith("CKEditor build failed", expect.any(Error)));
        expect(props.editorRef.current).toBeNull();

        await show({ rebuildKey: 1 });
        await vi.waitFor(() => expect(props.editorRef.current).toBe(mocks.editors[0]));
        expect(mocks.editors).toHaveLength(1);
    });

    it("keeps the editor of the last rebuild alone when rebuilds overlap", async () => {
        let finishConfig = () => {};
        const isBuilding = () => mocks.buildConfig.mockImplementationOnce(() =>
            new Promise((resolve) => { finishConfig = () => resolve({}); }));
        isBuilding();
        const onEditorInitialized = vi.fn();
        const { props, show } = await renderEditor({ onEditorInitialized });
        await vi.waitFor(() => expect(mocks.buildConfig).toHaveBeenCalledOnce());

        // The first editor is still being built, and the second one never starts.
        await show({ rebuildKey: 1 });
        await show({ rebuildKey: 2, isClassicEditor: true });
        expect(mocks.editors).toHaveLength(0);
        finishConfig();
        await vi.waitFor(() => expect(props.editorRef.current).not.toBeNull());
        await flushTasks();

        const [ superseded, last ] = mocks.editors as (FakeEditor & { isDestroyed: boolean })[];
        expect(mocks.editors).toHaveLength(2);
        expect(superseded.isDestroyed).toBe(true);
        expect(last).toMatchObject({ kind: "classic", isDestroyed: false });
        expect(props.editorRef.current).toBe(last);
        expect(onEditorInitialized).toHaveBeenCalledExactlyOnceWith(last);
    });

    it("leaves the scroll position alone once it unmounts before it is restored", async () => {
        const scroller = document.createElement("div");
        scroller.className = "scrolling-container";
        host.replaceWith(scroller);
        scroller.append(host);
        const scrollTo = vi.fn();
        scroller.scrollTo = scrollTo;
        const onEditorInitialized = vi.fn();
        const { show } = await mount({ onEditorInitialized });

        scroller.scrollTop = 250;
        const frames: FrameRequestCallback[] = [];
        const raf = vi.spyOn(window, "requestAnimationFrame")
            .mockImplementation((callback) => frames.push(callback));
        await show({ rebuildKey: 1, onEditorInitialized });
        await vi.waitFor(() => expect(onEditorInitialized).toHaveBeenCalledTimes(2));
        await flushTasks();
        raf.mockRestore();
        expect(frames.length).toBeGreaterThan(0);
        await act(async () => render(null, host));
        for (const frame of frames) frame(0);
        expect(scrollTo).not.toHaveBeenCalled();
    });

    it("pushes snippets and AI menu entries into the editor that is open", async () => {
        const updateDefinitions = vi.fn();
        const updateQuickActions = vi.fn();
        const updateMenuFooter = vi.fn();
        const { editor, show } = await mount();
        editor.plugins.set("TriliumSnippets", { updateDefinitions });
        editor.plugins.set("AiAssistantUI", { updateQuickActions, updateMenuFooter });

        const templates = [ { title: "Greeting" } ] as SnippetDefinition[];
        mocks.quickActions = [ { id: "translate" } ];
        mocks.menuFooter = "another model";
        await show({ templates });
        expect(updateDefinitions).toHaveBeenCalledExactlyOnceWith(templates);
        expect(updateQuickActions).toHaveBeenCalledExactlyOnceWith(mocks.quickActions);
        expect(updateMenuFooter).toHaveBeenCalledExactlyOnceWith("another model");
        expect(mocks.editors).toHaveLength(1);
    });

    it("passes on the notifications of the editor, to the handler given last", async () => {
        const onNotificationWarning = vi.fn();
        const onNotificationInfo = vi.fn();
        const { editor, show } = await mount({ onNotificationWarning, onNotificationInfo });
        const { on, off } = editor.notification;
        expect(on.mock.calls).toEqual([
            [ "show:warning", onNotificationWarning ], [ "show:info", onNotificationInfo ]
        ]);
        expect(off).not.toHaveBeenCalled();

        const newWarning = vi.fn();
        const newInfo = vi.fn();
        await show({ onNotificationWarning: newWarning, onNotificationInfo: newInfo });
        expect(off.mock.calls).toEqual([
            [ "show:warning", onNotificationWarning ], [ "show:info", onNotificationInfo ]
        ]);
        expect(on.mock.calls.slice(2))
            .toEqual([ [ "show:warning", newWarning ], [ "show:info", newInfo ] ]);
    });
});

describe("CKEditor config", () => {
    it("tells where the edited note is, and passes commands on to its host", async () => {
        const { note, component } = await mount();
        const triggerCommand = vi.spyOn(component, "triggerCommand");
        const options = configOptions();
        expect(options.getNoteLocation?.()).toEqual({ title: note.title, notePath: "root/host" });
        expect(options.getChildNoteParent?.())
            .toEqual({ notePath: "root/host", isProtected: false, ntxId: "ntx" });
        note.isProtected = true;
        expect(options.getChildNoteParent?.()?.isProtected).toBe(true);
        expect(options.getComponentId?.()).toBe(component.componentId);

        const { referenceSource } = options;
        expect(referenceSource?.getEditor()).toBe(mocks.editors[0]);
        expect(referenceSource?.getNote()).toBe(note);
        expect(referenceSource?.getNotePath()).toBe("root/host");
        void referenceSource?.save();
        expect(triggerCommand).toHaveBeenLastCalledWith("saveNoteDetailNow");
        referenceSource?.openHelpPage?.("page");
        expect(mocks.openHelpPageFor).toHaveBeenCalledExactlyOnceWith("page", "ntx");
    });

    it("uses the latest dialogs of its host, or none", async () => {
        const { show } = await mount();
        const options = configOptions();
        const request = { container: document.createElement("div"), close() {} };
        expect(options.showLinkDialog?.(request)).toBeNull();
        expect(options.showContentEmbedDialog?.(request)).toBeNull();

        const close = () => {};
        const showLinkDialog = vi.fn(() => close);
        const showContentEmbedDialog = vi.fn(() => close);
        await show({ showLinkDialog, showContentEmbedDialog });
        expect(options.showLinkDialog?.(request)).toBe(close);
        expect(options.showContentEmbedDialog?.(request)).toBe(close);
        expect(showLinkDialog).toHaveBeenCalledExactlyOnceWith(request);
        expect(mocks.editors).toHaveLength(1);
    });

    it("draws the icon picker and the media prompt in the balloon until it closes", async () => {
        await mount();
        const container = document.createElement("div");
        const onSelect = vi.fn();
        let close: (() => void) | null | undefined;
        act(() => { close = configOptions().showIconPicker?.({ container, onSelect } as never); });
        container.querySelector<HTMLElement>(".fake-icon-picker")?.click();
        expect(onSelect).toHaveBeenCalledExactlyOnceWith("bx-star");
        act(() => close?.());
        expect(container.childElementCount).toBe(0);

        const request = { container, onInsert: vi.fn() };
        act(() => { close = configOptions().showInsertMediaPrompt?.(request as never); });
        expect(container.querySelector(".fake-insert-media")).not.toBeNull();
        act(() => close?.());
        expect(container.childElementCount).toBe(0);
    });

    it("opens the icon picker and the media prompt as dialogs on mobile", async () => {
        window.glob.device = "mobile";
        const { component } = await mount();
        const triggerCommand = vi.spyOn(component, "triggerCommand").mockResolvedValue(undefined);
        const container = document.createElement("div");
        const onSelect = vi.fn();
        const onInsert = vi.fn();
        const options = configOptions();
        expect(options.showIconPicker?.({ container, onSelect } as never)).toBeNull();
        expect(options.showInsertMediaPrompt?.({ container, onInsert } as never)).toBeNull();
        expect(triggerCommand.mock.calls).toEqual([
            [ "showIconPickerDialog", { onSelect } ], [ "showInsertMediaDialog", { onInsert } ]
        ]);
        expect(container.childElementCount).toBe(0);
    });
});

/** Renders the component for a note and waits for its editor. */
async function mount(overrides: Partial<Props> = {}) {
    const mounted = await renderEditor(overrides);
    await vi.waitFor(() => expect(mounted.props.editorRef.current).not.toBeNull());
    await flushTasks();
    const api = mounted.props.editorApi.current;
    if (!api) throw new Error("no editor API");
    return { ...mounted, api: api as EditorApi, editor: mocks.editors[0] as FakeEditor };
}

async function renderEditor(overrides: Partial<Props> = {}) {
    const note = buildNote({ title: "Host", type: "text" });
    const component = new Component();
    const noteContext = {
        ntxId: "ntx", note, noteId: note.noteId, notePath: "root/host", viewScope: {}
    } as unknown as NoteContext;
    const props: Props = {
        contentLanguage: null,
        editorRef: createRef<CKTextEditor>(),
        editorApi: createRef(),
        onChange: vi.fn(),
        templates: [],
        ...overrides
    };
    const show = (changed: Partial<Props> = {}) => act(async () => {
        render(
            <ParentComponent.Provider value={component}>
                <NoteContextContext.Provider value={noteContext}>
                    <CKEditor {...props} {...changed} />
                </NoteContextContext.Provider>
            </ParentComponent.Provider>,
            host
        );
    });
    await show();
    return { note, component, props, show };
}

/** What the last editor was configured with. */
function configOptions() {
    const options = mocks.buildConfig.mock.lastCall?.[0];
    if (!options) throw new Error("no editor was configured");
    return options as Partial<BuildEditorOptions>;
}

async function flushTasks() {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve)); });
}

function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(resolve));
}
