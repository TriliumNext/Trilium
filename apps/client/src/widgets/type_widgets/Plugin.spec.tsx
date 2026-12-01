import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

const {
    getPluginNoteType, getPluginManifestOfMime, getSandboxedPluginOfMime, loadPluginScript, requireResources, splitEditorProps,
    spacedUpdates, readOnly, language, displayMode
} = vi.hoisted(() => ({
    displayMode: { value: null as string | null },
    getPluginNoteType: vi.fn(),
    getSandboxedPluginOfMime: vi.fn(),
    loadPluginScript: vi.fn(),
    getPluginManifestOfMime: vi.fn(),
    requireResources: vi.fn(),
    splitEditorProps: [] as Record<string, unknown>[],
    spacedUpdates: [] as { options: Record<string, any>, scheduleUpdate: ReturnType<typeof vi.fn> }[],
    readOnly: { value: false },
    language: { id: "en" }
}));

vi.mock("../../services/plugins", () => ({
    getPluginNoteType, getPluginManifestOfMime, getSandboxedPluginOfMime, loadPluginScript
}));
vi.mock("virtual:plugin-frame", () => ({ default: "RUNTIME" }));
vi.mock("../../services/dialog", () => ({ requireResources }));
vi.mock("../../services/i18n", () => ({
    t: (key: string, params: object) => `${key} ${JSON.stringify(params)}`,
    getCurrentLanguage: () => language.id
}));
vi.mock("../react/hooks/editor", () => ({
    useEditorSpacedUpdate: (options: Record<string, any>) => {
        const spacedUpdate = { options, scheduleUpdate: vi.fn() };
        spacedUpdates.push(spacedUpdate);
        return spacedUpdate;
    }
}));
vi.mock("../react/hooks/note_context", () => ({ useEffectiveReadOnly: () => readOnly.value }));
vi.mock("../react/hooks/note", async (importOriginal) => ({
    ...await importOriginal<typeof import("../react/hooks/note")>(),
    useNoteLabel: () => [ displayMode.value, vi.fn() ]
}));
vi.mock("../react/ImageViewer", () => ({
    default: ({ src, alt, shortcutHints }: { src: string, alt: string, shortcutHints: unknown[] }) =>
        <img src={src} alt={alt} data-hints={shortcutHints.length} />
}));
vi.mock("./helpers/SvgSplitEditor", () => ({
    default: (props: Record<string, unknown>) => {
        splitEditorProps.push(props);
        return (
            <div className="fake-split-editor">
                {props.previewControls as ComponentChildren}
                {props.preview as ComponentChildren}
            </div>
        );
    },
    themeCurrentColor: (svg: string) => svg && `themed:${svg}`
}));

import Component from "../../components/component";
import type FNote from "../../entities/fnote";
import LoadResults from "../../services/load_results";
import { pluginUi } from "../../services/plugin_ui";
import server from "../../services/server";
import { ParentComponent } from "../react/react_utils";
import { ZOOM_PAN_HINTS } from "../react/zoom_pan_keyboard";
import Plugin, { Unsupported } from "./Plugin";
import { buildFrameDocument } from "./PluginFrame";
import type { TypeWidgetProps } from "./type_widget";

// Custom properties as the app declares them. A plugin frame is given all but the ones of the text editor.
document.head.append(Object.assign(document.createElement("style"), {
    textContent: "body { --tn-spec-color: red; --ck-spec: 1px; }"
}));

const container = document.createElement("div");
document.body.appendChild(container);

const props = (note: Partial<FNote>) => ({ note, ntxId: "pane", noteContext: undefined }) as unknown as TypeWidgetProps;

describe("Plugin type widget", () => {
    afterEach(async () => {
        await act(async () => render(null, container));
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it("renders the component of the note's MIME type, which reads the note it displays", async () => {
        getPluginNoteType.mockImplementation(async (mime: string) => function NoteType() {
            return <p>{`${mime} shows ${pluginUi.useNote().noteId}`}</p>;
        });

        await act(async () => render(<Plugin {...props({ noteId: "n1", mime: "application/x-one" })} />, container));
        await vi.waitFor(() => expect(container.textContent).toBe("application/x-one shows n1"));

        await act(async () => render(<Plugin {...props({ noteId: "n2", mime: "application/x-two" })} />, container));
        await vi.waitFor(() => expect(container.textContent).toBe("application/x-two shows n2"));
    });

    it("keeps the component of a MIME type mounted from one note to the next, and clears its error", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        let mounts = 0;
        getPluginNoteType.mockResolvedValue(function NoteType() {
            const { noteId } = pluginUi.useNote();
            pluginUi.useEffect(() => {
                mounts++;
            }, []);
            if (noteId === "broken") throw new Error("boom");
            return <p>{`shows ${noteId}`}</p>;
        });
        const show = (noteId: string) => act(async () => render(<Plugin {...props({ noteId, mime: "application/x-one" })} />, container));

        await show("n1");
        await vi.waitFor(() => expect(container.textContent).toBe("shows n1"));
        await show("n2");
        expect(container.textContent).toBe("shows n2");
        expect(mounts).toBe(1);

        await show("broken");
        expect(container.textContent).toContain("boom");
        await show("n3");
        expect(container.textContent).toBe("shows n3");
    });

    it("shows the error of a component that fails, and of one that reads the note outside a note type", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        getPluginNoteType.mockResolvedValue(() => {
            throw new Error("boom");
        });

        await act(async () => render(<Plugin {...props({ noteId: "n1", mime: "application/x-broken" })} />, container));
        await vi.waitFor(() => expect(container.textContent)
            .toBe(`plugins.note-type-error {"mime":"application/x-broken","message":"boom"}`));

        function Outside() {
            pluginUi.useNote();
            return null;
        }
        expect(() => render(<Outside />, document.createElement("div"))).toThrow("only inside the note type component");
    });

    it("gives the split editor the note and what the plugin component passes", async () => {
        const renderSvg = (content: string) => `drawn: ${content}`;
        const highlight = { token: () => null };
        const onPlay = vi.fn();
        const samples = [ { name: "Reel", content: "X:1" }, { name: "Jig", content: "X:2" } ];
        getPluginNoteType.mockResolvedValue(() => (
            <pluginUi.SvgSplitEditor
                renderSvg={renderSvg} placeholder="Type ABC" followsColorScheme
                samples={samples} highlight={highlight}
                previewActions={[ { icon: "bx-play", title: "Play", onClick: onPlay }, { icon: "bx-stop", title: "Stop", onClick() {}, disabled: true } ]}
            />
        ));
        const note = { noteId: "n1", mime: "text/vnd.abc" };

        await act(async () => render(<Plugin {...props(note)} />, container));
        await vi.waitFor(() => expect(container.querySelector(".fake-split-editor")).not.toBeNull());

        expect(splitEditorProps.at(-1)).toMatchObject({
            note, ntxId: "pane", noteType: "plugin", attachmentTitle: "plugin-export.svg", placeholder: "Type ABC", samples
        });
        expect(splitEditorProps.at(-1)).toMatchObject({ renderSvg, followsColorScheme: true });

        const setStreamLanguage = vi.fn();
        (splitEditorProps.at(-1)?.editorRef as (editor: unknown) => void)({ setStreamLanguage });
        (splitEditorProps.at(-1)?.editorRef as (editor: unknown) => void)(null);
        expect(setStreamLanguage.mock.calls).toEqual([ [ highlight ] ]);

        const buttons = [ ...container.querySelectorAll<HTMLButtonElement>(".fake-split-editor button") ];
        expect(buttons.map((button) => button.disabled)).toEqual([ false, true ]);
        expect(buttons[0].classList.contains("bx-play")).toBe(true);
        buttons[0].click();
        expect(onPlay).toHaveBeenCalledTimes(1);
    });

    it("tells a note type whether a resource of its manifest is on the device, and downloads it", async () => {
        getPluginManifestOfMime.mockReturnValue({
            id: "my_plugin", resources: [ { id: "big_editor", size: 2048, sha256: `0123456789ab${"c".repeat(52)}` } ]
        });
        const getResources = vi.spyOn(server, "getWithSilentErrors");
        let resource: ReturnType<typeof pluginUi.useResource> | undefined;
        const show = async (id: string) => {
            getPluginNoteType.mockResolvedValue(function NoteType() {
                resource = pluginUi.useResource(id);
                return <p>{resource.status}</p>;
            });
            await act(async () => render(null, container));
            await act(async () => render(<Plugin {...props({ noteId: "n1", mime: "application/x-shape" })} />, container));
        };

        getResources.mockResolvedValue({ installed: false, key: "k1" });
        await show("big_editor");
        await vi.waitFor(() => expect(container.textContent).toBe("missing"));
        expect(getPluginManifestOfMime).toHaveBeenCalledWith("application/x-shape");
        const appRoot = new URL(".", document.baseURI).href;
        const rootSegment = btoa(appRoot).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
        expect(getResources).toHaveBeenCalledWith(`plugins/my_plugin/resources/big_editor?root=${encodeURIComponent(appRoot)}`);
        expect(resource).toMatchObject({ size: 2048, url: undefined });

        // A download that the user cancels leaves the resource missing.
        requireResources.mockResolvedValue(false);
        await act(async () => expect(await resource?.download()).toBe(false));
        expect(requireResources).toHaveBeenCalledWith([ "plugin.my-plugin.big-editor" ]);
        expect(container.textContent).toBe("missing");

        requireResources.mockResolvedValue(true);
        getResources.mockResolvedValue({ installed: true, key: "k1" });
        await act(async () => expect(await resource?.download()).toBe(true));
        expect(container.textContent).toBe("installed");
        expect(resource?.url).toBe(`${appRoot}api/plugins/my_plugin/resources/big_editor/k1/${rootSegment}/`);

        // An app without a resource manager, as the standalone one, answers with an error.
        getResources.mockRejectedValue(new Error("404"));
        await show("big_editor");
        await vi.waitFor(() => expect(container.textContent).toBe("unsupported"));

        vi.spyOn(console, "error").mockImplementation(() => {});
        await show("undeclared");
        await vi.waitFor(() => expect(container.textContent).toContain("declares no resource 'undeclared'"));
    });

    it("loads the content into an editor that the note type draws, and saves it with its picture", async () => {
        const shown: string[] = [];
        let handle: ReturnType<typeof pluginUi.useNoteContent> | undefined;
        let toSave: { content: string, preview?: string } | undefined;
        getPluginNoteType.mockResolvedValue(function NoteType() {
            handle = pluginUi.useNoteContent({
                onContentChange: (content) => shown.push(content),
                getContent: async () => toSave
            });
            return null;
        });
        const note = { noteId: "n1", mime: "application/vnd.jgraph.mxfile" };
        await act(async () => render(<Plugin {...props(note)} />, container));
        await vi.waitFor(() => expect(handle).toBeDefined());

        const { options, scheduleUpdate } = spacedUpdates.at(-1) ?? expect.unreachable();
        expect(options).toMatchObject({ note, noteType: "plugin" });
        options.onContentChange("<mxfile/>");
        expect(shown).toEqual([ "<mxfile/>" ]);

        expect(await options.getData()).toBeUndefined();
        toSave = { content: "<mxfile>1</mxfile>" };
        expect(await options.getData()).toEqual({ content: "<mxfile>1</mxfile>", attachments: undefined });
        toSave = { content: "<mxfile>2</mxfile>", preview: "<svg/>" };
        expect(await options.getData()).toEqual({
            content: "<mxfile>2</mxfile>",
            attachments: [ { role: "image", title: "plugin-export.svg", mime: "image/svg+xml", content: "<svg/>", position: 0 } ]
        });

        expect(handle?.readOnly).toBe(false);
        handle?.scheduleSave();
        expect(scheduleUpdate).toHaveBeenCalledTimes(1);

        // A read-only note is not saved.
        readOnly.value = true;
        try {
            await act(async () => render(null, container));
            await act(async () => render(<Plugin {...props(note)} />, container));
            await vi.waitFor(() => expect(handle?.readOnly).toBe(true));
            handle?.scheduleSave();
            expect(spacedUpdates.at(-1)?.scheduleUpdate).not.toHaveBeenCalled();
        } finally {
            readOnly.value = false;
        }
    });

    it("gives a note type the picture that its note saved, and shows it in the image viewer", async () => {
        let attachments: { title: string, blobId: string }[] = [];
        const note = {
            noteId: "n1", title: "Flow", mime: "application/vnd.jgraph.mxfile",
            getAttachments: vi.fn(async () => attachments)
        } as unknown as Partial<FNote>;
        getPluginNoteType.mockResolvedValue(function NoteType() {
            const preview = pluginUi.useNotePreview();
            return preview.url ? <pluginUi.ImageViewer src={preview.url} alt="the diagram" /> : <p>{preview.status}</p>;
        });
        const host = new Component();
        await act(async () => render((
            <ParentComponent.Provider value={host}>
                <Plugin {...props(note)} />
            </ParentComponent.Provider>
        ), container));
        await vi.waitFor(() => expect(container.textContent).toBe("missing"));

        // Saved on another device, which the sync reports.
        attachments = [ { title: "other.png", blobId: "b0" }, { title: "plugin-export.svg", blobId: "b1" } ];
        const loadResults = new LoadResults([]);
        loadResults.addAttachmentRow({ attachmentId: "a1", ownerId: "n1", title: "plugin-export.svg" } as never);
        await act(async () => {
            await host.handleEvent("entitiesReloaded", { loadResults });
        });
        const image = await vi.waitFor(() => container.querySelector("img") ?? expect.unreachable());
        expect(image.getAttribute("src")).toBe("api/images/n1/Flow?blobId=b1");
        expect(image.getAttribute("alt")).toBe("the diagram");
        // Only the zoom and pan keys: a plugin note has no folder of images to move through.
        expect(image.dataset.hints).toBe(String(ZOOM_PAN_HINTS.length));
    });

    it("keeps the picture of the note on display when the one of an earlier note arrives late", async () => {
        let resolveSlow: (attachments: { title: string, blobId: string }[]) => void = () => {};
        const slow = new Promise<{ title: string, blobId: string }[]>((resolve) => {
            resolveSlow = resolve;
        });
        const first = { noteId: "n1", title: "First", mime: "application/x-one", getAttachments: () => slow };
        const second = { noteId: "n2", title: "Second", mime: "application/x-one", getAttachments: async () => [] };
        getPluginNoteType.mockResolvedValue(function NoteType() {
            const preview = pluginUi.useNotePreview();
            return <p>{preview.url ?? preview.status}</p>;
        });
        const show = (note: object) => act(async () => render(<Plugin {...props(note as Partial<FNote>)} />, container));

        await show(first);
        await vi.waitFor(() => expect(container.textContent).toBe("checking"));
        await show(second);
        await vi.waitFor(() => expect(container.textContent).toBe("missing"));

        await act(async () => resolveSlow([ { title: "plugin-export.svg", blobId: "b1" } ]));
        expect(container.textContent).toBe("missing");
    });

    it("tells a note type the language of Trilium as a standard language tag", async () => {
        getPluginNoteType.mockResolvedValue(() => <p>{pluginUi.useLanguage()}</p>);
        const shown: string[] = [];
        for (const id of [ "de", "cn", "tw", "pt_br", "en-GB", "en_rtl" ]) {
            language.id = id;
            await act(async () => render(null, container));
            await act(async () => render(<Plugin {...props({ noteId: "n1", mime: "application/x-one" })} />, container));
            await vi.waitFor(() => expect(container.textContent).not.toBe(""));
            shown.push(container.textContent ?? "");
        }
        language.id = "en";
        expect(shown).toEqual([ "de", "zh-CN", "zh-TW", "pt-BR", "en-GB", "en" ]);
    });

    it("runs a sandboxed plugin in a frame that it feeds by messages, never in the page", async () => {
        const mime = "application/x-boxed";
        const plugin = {
            manifest: { id: "boxed", name: "Boxed", sandbox: true, resources: [ { id: "big_editor", size: 9, sha256: "a".repeat(64) } ] },
            entryAttachmentId: "e1"
        };
        getSandboxedPluginOfMime.mockReturnValue(plugin);
        getPluginManifestOfMime.mockReturnValue(plugin.manifest);
        loadPluginScript.mockResolvedValue("export const noteTypes = {};");
        requireResources.mockResolvedValue(true);
        vi.spyOn(server, "getWithSilentErrors").mockResolvedValue({ installed: true, key: "k1" });
        vi.spyOn(console, "error").mockImplementation(() => {});
        const host = new Component();
        const show = (noteId: string, title: string) => act(async () => render((
            <ParentComponent.Provider value={host}>
                <Plugin {...props({ noteId, title, type: "plugin", mime, getAttachments: async () => [] } as unknown as Partial<FNote>)} />
            </ParentComponent.Provider>
        ), container));

        await show("n1", "Flow");
        const frame = await vi.waitFor(() => container.querySelector("iframe") ?? expect.unreachable());
        expect(getPluginNoteType).not.toHaveBeenCalled();
        expect(loadPluginScript).toHaveBeenCalledWith(plugin);
        expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-downloads");
        const resourceRoot = new URL("api/plugins/boxed/resources/big_editor/", document.baseURI).href;
        expect(frame.getAttribute("srcdoc")).toContain(`frame-src ${resourceRoot};`);
        expect(frame.getAttribute("srcdoc")).toContain("RUNTIME");

        // The frame loads, and gets the script of the plugin, what to show and a port to talk over.
        const pluginWindow = { postMessage: vi.fn() };
        Object.defineProperty(frame, "contentWindow", { value: [ pluginWindow ], configurable: true });
        await act(async () => void frame.dispatchEvent(new Event("load")));
        const [ init, target, [ port ] ] = pluginWindow.postMessage.mock.calls[0] as [ Record<string, any>, string, MessagePort[] ];
        const received: Record<string, any>[] = [];
        port.onmessage = ({ data }) => received.push(data);
        const known = (key: string) => received.findLast((message) => message.type === "state" && key in message.state)?.state[key]
            ?? init.state[key];
        const sendFromFrame = (message: object) => act(async () => {
            port.postMessage(message);
            await new Promise((resolve) => setTimeout(resolve, 10));
        });

        expect(target).toBe("*");
        expect(init).toMatchObject({ type: "init", script: "export const noteTypes = {};", mime });
        expect(init.state).toMatchObject({ note: { noteId: "n1", title: "Flow", type: "plugin", mime }, language: "en", readOnly: false });
        expect(init.state.themeVariables).toContain("--tn-spec-color: red");
        expect(init.state.themeVariables).not.toContain("--ck-spec");
        await vi.waitFor(() => expect(known("resources")).toEqual({ big_editor: { status: "installed", url: expect.stringMatching(new RegExp(`^${resourceRoot}k1/[\\w-]+/$`)), size: 9 } }));
        await vi.waitFor(() => expect(known("preview")).toEqual({ status: "missing" }));

        // The content comes from the page, which also saves it: the frame is asked for what to save.
        await act(async () => spacedUpdates.at(-1)?.options.onContentChange("<loaded/>"));
        await vi.waitFor(() => expect(received).toContainEqual({ type: "content", content: "<loaded/>" }));
        await sendFromFrame({ type: "scheduleSave" });
        expect(spacedUpdates.some(({ scheduleUpdate }) => scheduleUpdate.mock.calls.length === 1)).toBe(true);
        const saving = spacedUpdates.at(-1)?.options.getData();
        const request = await vi.waitFor(() => received.find((message) => message.type === "getContent") ?? expect.unreachable());
        await sendFromFrame({ type: "content", id: request.id, toSave: { content: "<saved/>", preview: "<svg/>" } });
        expect(await saving).toMatchObject({ content: "<saved/>", attachments: [ { title: "plugin-export.svg", content: "<svg/>" } ] });

        await sendFromFrame({ type: "download", id: 7, resourceId: "big_editor" });
        await vi.waitFor(() => expect(received).toContainEqual({ type: "downloaded", id: 7, installed: true }));
        expect(requireResources).toHaveBeenCalledWith([ "plugin.boxed.big-editor" ]);

        // A failure on one note shows in place of the frame, which stays for the next note.
        await sendFromFrame({ type: "failed", message: "boom", noteId: "n1" });
        expect(container.textContent).toContain("boom");
        expect(frame.hidden).toBe(true);
        await show("n2", "Other");
        expect(container.textContent).not.toContain("boom");
        expect(container.querySelector("iframe")).toBe(frame);
        expect(frame.hidden).toBe(false);
        await vi.waitFor(() => expect(known("note")).toMatchObject({ noteId: "n2", title: "Other" }));

        // A frame that loads again went to another page, and is removed with what it was told.
        await act(async () => void frame.dispatchEvent(new Event("load")));
        expect(container.querySelector("iframe")).toBeNull();
        expect(container.textContent).toContain("plugins.frame-left");
        expect(pluginWindow.postMessage).toHaveBeenCalledTimes(1);
        port.close();
    });

    it("reads and writes the options of a sandboxed plugin for its frame, once it asks", async () => {
        const mime = "application/x-boxed";
        const plugin = { manifest: { id: "boxed", name: "Boxed", sandbox: true }, entryAttachmentId: "e1" };
        getSandboxedPluginOfMime.mockReturnValue(plugin);
        getPluginManifestOfMime.mockReturnValue(plugin.manifest);
        loadPluginScript.mockResolvedValue("export const noteTypes = {};");
        const stored = { synced: { ".drawio-config": "{}" }, local: { zoom: "2" } };
        const get = vi.spyOn(server, "get").mockImplementation(async () => structuredClone(stored));
        const put = vi.spyOn(server, "put").mockImplementation(async (url: string) => {
            if (url.endsWith("/refused")) throw new Error("The key is too long.");
        });
        const host = new Component();
        await act(async () => render((
            <ParentComponent.Provider value={host}>
                <Plugin {...props({ noteId: "n1", title: "Box", type: "plugin", mime, getAttachments: async () => [] } as unknown as Partial<FNote>)} />
            </ParentComponent.Provider>
        ), container));
        const frame = await vi.waitFor(() => container.querySelector("iframe") ?? expect.unreachable());
        const pluginWindow = { postMessage: vi.fn() };
        Object.defineProperty(frame, "contentWindow", { value: [ pluginWindow ], configurable: true });
        await act(async () => void frame.dispatchEvent(new Event("load")));
        const [ init, , [ port ] ] = pluginWindow.postMessage.mock.calls[0] as [ Record<string, any>, string, MessagePort[] ];
        const received: Record<string, any>[] = [];
        port.onmessage = ({ data }) => received.push(data);
        const known = () => received.findLast((message) => message.type === "state" && "options" in message.state)?.state.options
            ?? init.state.options;
        const sendFromFrame = (message: object) => act(async () => {
            port.postMessage(message);
            await new Promise((resolve) => setTimeout(resolve, 10));
        });

        // Nothing is fetched for a plugin that never reads its options.
        expect(init.state.options).toEqual({});
        expect(get).not.toHaveBeenCalledWith("plugins/boxed/options");

        await sendFromFrame({ type: "watchOptions", scope: "synced" });
        await vi.waitFor(() => expect(known()).toEqual({ synced: { ".drawio-config": "{}" } }));
        // A scope that does not exist is ignored: nothing more is fetched or told.
        const fetches = () => get.mock.calls.filter(([ url ]) => url === "plugins/boxed/options").length;
        expect(fetches()).toBe(1);
        await sendFromFrame({ type: "watchOptions", scope: "shared" });
        await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
        expect(fetches()).toBe(1);
        expect(Object.keys(known())).toEqual([ "synced" ]);

        await sendFromFrame({ type: "setOption", id: 3, scope: "synced", key: "ui", value: "min" });
        expect(put).toHaveBeenCalledWith("plugins/boxed/options/synced/ui", { value: "min" });
        await vi.waitFor(() => expect(received).toContainEqual({ type: "optionSet", id: 3 }));
        await vi.waitFor(() => expect(known()).toEqual({ synced: { ".drawio-config": "{}", ui: "min" } }));

        // A write that fails, and one to a scope that the frame does not read, answer with why.
        await sendFromFrame({ type: "setOption", id: 4, scope: "synced", key: "refused", value: "x" });
        await vi.waitFor(() => expect(received).toContainEqual({ type: "optionSet", id: 4, error: "The key is too long." }));
        await sendFromFrame({ type: "setOption", id: 5, scope: "local", key: "zoom", value: "3" });
        await vi.waitFor(() => expect(received).toContainEqual(expect.objectContaining({ type: "optionSet", id: 5, error: expect.stringContaining("local") })));
        expect(put).toHaveBeenCalledTimes(2);
        port.close();
    });

    it("makes the frame of a sandboxed plugin the preview of the split editor, and asks it for each picture", async () => {
        const mime = "application/x-sheet";
        const plugin = {
            manifest: { id: "sheets", name: "Sheets", sandbox: true, noteTypes: [ { mime, title: "Sheet", editor: "split" } ] },
            entryAttachmentId: "e1"
        };
        getSandboxedPluginOfMime.mockReturnValue(plugin);
        loadPluginScript.mockResolvedValue("export const noteTypes = {};");
        displayMode.value = null;
        const editorsBefore = spacedUpdates.length;
        const host = new Component();
        const show = () => act(async () => render((
            <ParentComponent.Provider value={host}>
                <Plugin {...props({ noteId: "n1", title: "Tune", type: "plugin", mime, getAttachments: async () => [] } as unknown as Partial<FNote>)} />
            </ParentComponent.Provider>
        ), container));
        const editorProps = () => splitEditorProps.at(-1) as Record<string, any>;

        await show();
        // The frame is inside the editor of the page, which is given the note and where to save the picture.
        const frame = await vi.waitFor(() => container.querySelector<HTMLIFrameElement>(".fake-split-editor iframe") ?? expect.unreachable());
        expect(editorProps()).toMatchObject({ attachmentTitle: "plugin-export.svg", noteType: "plugin", note: { noteId: "n1" } });
        // The page's own editor loads and saves the content: the frame is not asked for it.
        expect(spacedUpdates).toHaveLength(editorsBefore);

        // A picture asked for before the frame has loaded waits for it.
        const early = editorProps().renderSvg("X:0") as Promise<string>;
        const pluginWindow = { postMessage: vi.fn() };
        Object.defineProperty(frame, "contentWindow", { value: [ pluginWindow ], configurable: true });
        await act(async () => void frame.dispatchEvent(new Event("load")));
        const [ , , [ port ] ] = pluginWindow.postMessage.mock.calls[0] as [ unknown, string, MessagePort[] ];
        const received: Record<string, any>[] = [];
        port.onmessage = ({ data }) => received.push(data);
        const draws = () => received.filter((message) => message.type === "draw");
        const sendFromFrame = (message: object) => act(async () => {
            port.postMessage(message);
            await new Promise((resolve) => setTimeout(resolve, 10));
        });
        await vi.waitFor(() => expect(draws()).toMatchObject([ { content: "X:0" } ]));

        // What the plugin passes to its split editor reaches the editor of the page as data.
        const options = { placeholder: "X:1", samples: [ { name: "Scale", content: "CDEF" } ], followsColorScheme: true };
        await sendFromFrame({ type: "splitEditor", options });
        expect(editorProps()).toMatchObject({ placeholder: "X:1", samples: options.samples });

        // The preview is mounted in every display mode, as the frame also colors the source.
        expect(editorProps().previewAlwaysMounted).toBe(true);

        // The tokenizer of the plugin runs in the frame: the page sends each version of the source
        // and colors it with the tokens that come back, but for the ones of an older version.
        let source = "T: tune";
        const onUpdate: ((update: { docChanged: boolean }) => void)[] = [];
        const codeEditor = {
            getText: () => source,
            setTokenRanges: vi.fn(),
            addUpdateListener: vi.fn((listener: (update: { docChanged: boolean }) => void) => {
                onUpdate.push(listener);
                return () => void onUpdate.splice(onUpdate.indexOf(listener), 1);
            })
        };
        const tokenizes = () => received.filter((message) => message.type === "tokenize");
        await act(async () => editorProps().editorRef(codeEditor));
        await new Promise((resolve) => setTimeout(resolve, 10));
        // Not asked of a plugin that passes no tokenizer.
        expect(tokenizes()).toEqual([]);
        await sendFromFrame({ type: "splitEditor", options: { ...options, highlights: true } });
        await vi.waitFor(() => expect(tokenizes()).toMatchObject([ { text: "T: tune" } ]));

        source = "T: tune!";
        onUpdate[0]({ docChanged: false });
        onUpdate[0]({ docChanged: true });
        await vi.waitFor(() => expect(tokenizes()).toMatchObject([ { text: "T: tune" }, { text: "T: tune!" } ]));
        await sendFromFrame({ type: "tokens", id: tokenizes()[0].id, ranges: [ { from: 0, to: 7, style: "error" } ] });
        expect(codeEditor.setTokenRanges).not.toHaveBeenCalled();
        const ranges = [ { from: 0, to: 2, style: "keyword" } ];
        await sendFromFrame({ type: "tokens", id: tokenizes()[1].id, ranges });
        expect(codeEditor.setTokenRanges).toHaveBeenCalledExactlyOnceWith(ranges);

        // A source too long to send whole on each change loses its colors.
        source = "x".repeat(200_001);
        onUpdate[0]({ docChanged: true });
        expect(codeEditor.setTokenRanges).toHaveBeenLastCalledWith(null);
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(tokenizes()).toHaveLength(2);

        // The picture comes back as markup, colored for where it is shown as an image.
        await sendFromFrame({ type: "drawn", id: draws()[0].id, picture: "<svg/>" });
        expect(await early).toBe("themed:<svg/>");
        const failing = expect(editorProps().renderSvg("X:bad")).rejects.toThrow("No such key");
        await vi.waitFor(() => expect(draws()).toHaveLength(2));
        await sendFromFrame({ type: "drawn", id: draws()[1].id, error: "No such key" });
        await failing;

        // A frame that is not shown cannot measure, so it is sent the latest content once it shows.
        displayMode.value = "source";
        await show();
        const replaced = editorProps().renderSvg("X:2") as Promise<string>;
        void editorProps().renderSvg("X:3");
        expect(await replaced).toBe("");
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(draws()).toHaveLength(2);
        displayMode.value = "split";
        await show();
        await vi.waitFor(() => expect(draws().map(({ content }) => content)).toEqual([ "X:0", "X:bad", "X:3" ]));
        port.close();
    });

    it("writes a frame document that the script of the frame cannot break out of", () => {
        const html = buildFrameDocument("a</script>\"&<!--", []);
        expect(html).toContain("default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src blob: data:; frame-src 'none'; form-action 'none'; base-uri 'none'");
        const outer = new DOMParser().parseFromString(html, "text/html");
        // The outer document runs nothing: it holds the policy and the frame of the plugin.
        expect(outer.querySelectorAll("script")).toHaveLength(0);
        const inner = outer.querySelector("iframe");
        expect(inner?.getAttribute("sandbox")).toBe("allow-scripts allow-downloads");
        expect(inner?.getAttribute("srcdoc")).toContain("<script>a<\\/script>\"&<\\!--</script>");
    });

    it("says why a note cannot be displayed", async () => {
        await act(async () => render(<Unsupported {...props({ type: "plugin", mime: "application/x-missing" })} />, container));
        expect(container.textContent).toBe(`unsupported_note.missing-plugin {"mime":"application/x-missing"}`);

        await act(async () => render(<Unsupported {...props({ type: "future" as FNote["type"], mime: "" })} />, container));
        expect(container.textContent).toBe(`unsupported_note.unknown-type {"type":"future"}`);
    });
});
