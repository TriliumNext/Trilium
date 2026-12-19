import type { InstalledPlugin } from "@triliumnext/commons";
import { type ComponentChildren, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

const {
    getPluginManifestOfMime, getPluginOfMime, loadPluginScript, requireResources, splitEditorProps,
    spacedUpdates, readOnly, language, displayMode, usePluginHighlighting, printPluginDocument
} = vi.hoisted(() => ({
    usePluginHighlighting: vi.fn(),
    printPluginDocument: vi.fn(),
    displayMode: { value: null as string | null },
    getPluginOfMime: vi.fn(),
    loadPluginScript: vi.fn(),
    getPluginManifestOfMime: vi.fn(),
    requireResources: vi.fn(),
    splitEditorProps: [] as Record<string, unknown>[],
    spacedUpdates: [] as { options: Record<string, any>, scheduleUpdate: ReturnType<typeof vi.fn> }[],
    readOnly: { value: false },
    language: { id: "en" }
}));

vi.mock("../../plugins/plugins", () => ({
    getPluginManifestOfMime, getPluginOfMime, loadPluginScript
}));
vi.mock("../../plugins/plugin_sandbox", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../plugins/plugin_sandbox")>(), usePluginHighlighting
}));
vi.mock("virtual:plugin-frame", () => ({ default: "RUNTIME" }));
vi.mock("../../plugins/plugin_document_print", () => ({ printPluginDocument }));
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
import {
    PluginNoteContext, useLanguage, useNoteContent, useNotePreview, useResource
} from "../../plugins/plugin_host";
import server from "../../services/server";
import utils from "../../services/utils";
import { ParentComponent } from "../react/react_utils";
import Plugin, { Unsupported } from "./Plugin";
import PluginFrame, { readThemeColors } from "./PluginFrame";
import type { TypeWidgetProps } from "./type_widget";

// Custom properties as the app declares them. A plugin frame is given all but the ones of the text editor.
document.head.append(Object.assign(document.createElement("style"), {
    textContent: "body { --tn-spec-color: red; --ck-spec: 1px; } .unused { --tn-spec-unset: 1px; } @media all { body { --tn-spec-media: blue; } } @font-face { font-family: spec; }"
}));

const container = document.createElement("div");
document.body.appendChild(container);

const props = (note: Partial<FNote>) => ({ note, ntxId: "pane", noteContext: undefined }) as unknown as TypeWidgetProps;

/** Renders the component given to `callHooksIn()` for a note, as the type widget renders `PluginFrame`. */
const hookCaller = { current: (() => null) as () => ComponentChildren };
function callHooksIn(component: () => ComponentChildren) {
    hookCaller.current = component;
}
function Hosted(widgetProps: TypeWidgetProps) {
    const HookCaller = hookCaller.current;
    return (
        <PluginNoteContext.Provider value={widgetProps}>
            <HookCaller />
        </PluginNoteContext.Provider>
    );
}

/** Renders the plugin note type for a note, as `NoteDetail` does. */
const widgetHost = new Component();
function showPlugin(note: object) {
    return act(async () => render((
        <ParentComponent.Provider value={widgetHost}>
            <Plugin {...props({ type: "plugin", getAttachments: async () => [], ...note } as unknown as Partial<FNote>)} />
        </ParentComponent.Provider>
    ), container));
}

/** Loads a frame that a plugin note rendered, and gives what the page posted to it and the port that the frame answers over. */
async function connectFrame(frame: HTMLIFrameElement) {
    const pluginWindow = { postMessage: vi.fn() };
    Object.defineProperty(frame, "contentWindow", { value: [ pluginWindow ], configurable: true });
    await act(async () => void frame.dispatchEvent(new Event("load")));
    const [ init, , [ port ] ] = pluginWindow.postMessage.mock.calls[0] as [ Record<string, any>, string, MessagePort[] ];
    const received: Record<string, any>[] = [];
    port.onmessage = ({ data }) => received.push(data);
    const known = (key: string) => received.findLast((message) => message.type === "state" && key in message.state)?.state[key]
        ?? init.state[key];
    const sendFromFrame = (message: object) => act(async () => {
        port.postMessage(message);
        await new Promise((resolve) => setTimeout(resolve, 10));
    });
    return { init, port, received, known, sendFromFrame };
}

describe("Plugin type widget", () => {
    afterEach(async () => {
        await act(async () => render(null, container));
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    it("shows nothing of a plugin that is not installed, and lets the hooks of the page be used only for a note", async () => {
        getPluginOfMime.mockReturnValue(undefined);
        await act(async () => render(<Hosted {...props({ noteId: "n1", mime: "application/x-gone" })} />, container));
        expect(container.innerHTML).toBe("");

        function Outside() {
            useLanguage();
            useResource("big_editor");
            return null;
        }
        expect(() => render(<Outside />, document.createElement("div"))).toThrow("only inside the type widget");
    });

    it("tells a note type whether a resource of its manifest is on the device, and downloads it", async () => {
        getPluginManifestOfMime.mockReturnValue({
            id: "my_plugin", resources: [ { id: "big_editor", size: 2048, sha256: `0123456789ab${"c".repeat(52)}` } ]
        });
        const getResources = vi.spyOn(server, "getWithSilentErrors");
        let resource: ReturnType<typeof useResource> | undefined;
        const show = async (id: string) => {
            callHooksIn(function NoteType() {
                resource = useResource(id);
                return <p>{resource.status}</p>;
            });
            await act(async () => render(null, container));
            await act(async () => render(<Hosted {...props({ noteId: "n1", mime: "application/x-shape" })} />, container));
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

        await expect(show("undeclared")).rejects.toThrow("declares no resource 'undeclared'");
    });

    it("loads the content into an editor that the note type draws, and saves it with its picture", async () => {
        const shown: string[] = [];
        let handle: ReturnType<typeof useNoteContent> | undefined;
        let toSave: { content: string, preview?: string } | undefined;
        callHooksIn(function NoteType() {
            handle = useNoteContent({
                onContentChange: (content) => shown.push(content),
                getContent: async () => toSave
            });
            return null;
        });
        const note = { noteId: "n1", mime: "application/vnd.jgraph.mxfile" };
        await act(async () => render(<Hosted {...props(note)} />, container));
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
            await act(async () => render(<Hosted {...props(note)} />, container));
            await vi.waitFor(() => expect(handle?.readOnly).toBe(true));
            handle?.scheduleSave();
            expect(spacedUpdates.at(-1)?.scheduleUpdate).not.toHaveBeenCalled();
        } finally {
            readOnly.value = false;
        }
    });

    it("gives a note type the picture that its note saved", async () => {
        let attachments: { title: string, blobId: string }[] = [];
        const note = {
            noteId: "n1", title: "Flow", mime: "application/vnd.jgraph.mxfile",
            getAttachments: vi.fn(async () => attachments)
        } as unknown as Partial<FNote>;
        callHooksIn(function NoteType() {
            const preview = useNotePreview();
            return preview.url ? <img src={preview.url} alt="the diagram" /> : <p>{preview.status}</p>;
        });
        const host = new Component();
        await act(async () => render((
            <ParentComponent.Provider value={host}>
                <Hosted {...props(note)} />
            </ParentComponent.Provider>
        ), container));
        await vi.waitFor(() => expect(container.textContent).toBe("missing"));

        // Saved on another device, which the sync reports. A picture of another note is not read.
        attachments = [ { title: "other.png", blobId: "b0" }, { title: "plugin-export.svg", blobId: "b1" } ];
        const otherNote = new LoadResults([]);
        otherNote.addAttachmentRow({ attachmentId: "a2", ownerId: "n2", title: "plugin-export.svg" } as never);
        await act(async () => {
            await host.handleEvent("entitiesReloaded", { loadResults: otherNote });
        });
        expect(container.textContent).toBe("missing");
        const loadResults = new LoadResults([]);
        loadResults.addAttachmentRow({ attachmentId: "a1", ownerId: "n1", title: "plugin-export.svg" } as never);
        await act(async () => {
            await host.handleEvent("entitiesReloaded", { loadResults });
        });
        const image = await vi.waitFor(() => container.querySelector("img") ?? expect.unreachable());
        expect(image.getAttribute("src")).toBe("api/images/n1/Flow?blobId=b1");
    });

    it("keeps the picture of the note on display when the one of an earlier note arrives late", async () => {
        let resolveSlow: (attachments: { title: string, blobId: string }[]) => void = () => {};
        const slow = new Promise<{ title: string, blobId: string }[]>((resolve) => {
            resolveSlow = resolve;
        });
        const first = { noteId: "n1", title: "First", mime: "application/x-one", getAttachments: () => slow };
        const second = { noteId: "n2", title: "Second", mime: "application/x-one", getAttachments: async () => [] };
        callHooksIn(function NoteType() {
            const preview = useNotePreview();
            return <p>{preview.url ?? preview.status}</p>;
        });
        const show = (note: object) => act(async () => render(<Hosted {...props(note as Partial<FNote>)} />, container));

        await show(first);
        await vi.waitFor(() => expect(container.textContent).toBe("checking"));
        await show(second);
        await vi.waitFor(() => expect(container.textContent).toBe("missing"));

        await act(async () => resolveSlow([ { title: "plugin-export.svg", blobId: "b1" } ]));
        expect(container.textContent).toBe("missing");
    });

    it("tells a note type the language of Trilium as a standard language tag", async () => {
        callHooksIn(() => <p>{useLanguage()}</p>);
        const shown: string[] = [];
        for (const id of [ "de", "cn", "tw", "pt_br", "en-GB", "en_rtl" ]) {
            language.id = id;
            await act(async () => render(null, container));
            await act(async () => render(<Hosted {...props({ noteId: "n1", mime: "application/x-one" })} />, container));
            await vi.waitFor(() => expect(container.textContent).not.toBe(""));
            shown.push(container.textContent ?? "");
        }
        language.id = "en";
        expect(shown).toEqual([ "de", "zh-CN", "zh-TW", "pt-BR", "en-GB", "en" ]);
    });

    it("runs a plugin in a frame that it feeds by messages, never in the page", async () => {
        const mime = "application/x-boxed";
        const plugin = {
            manifest: { id: "boxed", name: "Boxed", resources: [ { id: "big_editor", size: 9, sha256: "a".repeat(64) } ] },
            entryAttachmentId: "e1"
        };
        getPluginOfMime.mockReturnValue(plugin);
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
        expect(loadPluginScript).toHaveBeenCalledWith(plugin);
        expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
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
        expect(init.state.themeVariables).toContain("--tn-spec-media: blue");
        expect(init.state.themeVariables).not.toContain("--ck-spec");
        expect(init.state.themeVariables).not.toContain("--tn-spec-unset");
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

        // A note type that cannot give its content fails the save, which then keeps the change
        // and tries again, where an answer without content would end the save with nothing written.
        const failing = expect(spacedUpdates.at(-1)?.options.getData()).rejects.toThrow("No diagram");
        const failed = await vi.waitFor(() => received.filter((message) => message.type === "getContent")[1] ?? expect.unreachable());
        await sendFromFrame({ type: "content", id: failed.id, error: "No diagram" });
        await failing;
        // So does a frame that never answers.
        vi.useFakeTimers({ toFake: [ "setTimeout", "clearTimeout" ] });
        const late = expect(spacedUpdates.at(-1)?.options.getData()).rejects.toThrow("did not give the content");
        await vi.advanceTimersByTimeAsync(30_000);
        await late;
        vi.useRealTimers();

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

    it("reads and writes the options of a plugin for its frame, once it asks", async () => {
        const mime = "application/x-boxed";
        const plugin = { manifest: { id: "boxed", name: "Boxed" }, entryAttachmentId: "e1" };
        getPluginOfMime.mockReturnValue(plugin);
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

    it("keeps the frame of a split editor off screen, and asks it for each picture, which the page shows", async () => {
        const mime = "application/x-sheet";
        const plugin = {
            manifest: { id: "sheets", name: "Sheets", noteTypes: [ { mime, title: "Sheet", editor: "split" } ] },
            entryAttachmentId: "e1"
        };
        getPluginOfMime.mockReturnValue(plugin);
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
        // The frame is next to the editor of the page, not in it: it only draws. The editor is
        // given the note and where to save the picture, which it shows as an image.
        const frame = await vi.waitFor(() => container.querySelector<HTMLIFrameElement>(".plugin-frame-stage iframe") ?? expect.unreachable());
        expect(container.querySelector(".fake-split-editor iframe")).toBeNull();
        expect(editorProps()).toMatchObject({
            attachmentTitle: "plugin-export.svg", noteType: "plugin", note: { noteId: "n1" }, pictureAsImage: true
        });
        expect(editorProps().preview).toBeUndefined();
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

        // The buttons of the plugin are drawn by the page, over the picture, from what the frame
        // says of them. A click is sent back by the title of the button, and nothing else of
        // what the frame sent reaches the button.
        const previewActions = [
            { icon: "bx-play", title: "Play", className: "injected", onClick: "x" },
            { icon: "bx-stop", title: "Stop", active: true, disabled: true },
            { icon: "bx-play injected", title: "Bad icon" },
            { icon: "bx-play" }
        ];
        await sendFromFrame({ type: "splitEditor", options: { ...options, previewActions } });
        const buttons = [ ...container.querySelectorAll<HTMLButtonElement>(".fake-split-editor > button") ];
        expect(buttons.map((button) => button.disabled)).toEqual([ false, true ]);
        expect(buttons[0].classList.contains("bx-play")).toBe(true);
        expect(buttons[0].classList.contains("injected")).toBe(false);
        expect(buttons[1].classList.contains("active")).toBe(true);
        buttons[0].click();
        await vi.waitFor(() => expect(received).toContainEqual({ type: "previewAction", title: "Play" }));
        await sendFromFrame({ type: "splitEditor", options });
        expect(container.querySelectorAll(".fake-split-editor > button")).toHaveLength(0);

        // The source is colored by the `highlight` script, in a frame of its own: this frame is
        // not asked.
        const codeEditor = {};
        await act(async () => editorProps().editorRef(codeEditor));
        expect(usePluginHighlighting).toHaveBeenLastCalledWith(codeEditor, mime);
        expect(received.map((message) => message.type)).not.toContain("tokenize");

        // The picture comes back as markup, colored for where it is shown as an image.
        await sendFromFrame({ type: "drawn", id: draws()[0].id, picture: "<svg/>" });
        expect(await early).toBe("themed:<svg/>");
        // A picture of the moment that the plugin shows in its place is colored the same way,
        // and goes away when the plugin gives none.
        expect(editorProps().liveSvg).toBeUndefined();
        await sendFromFrame({ type: "liveSvg", svg: "<svg data-playing/>" });
        await vi.waitFor(() => expect(editorProps().liveSvg).toBe("themed:<svg data-playing/>"));
        await sendFromFrame({ type: "liveSvg" });
        await vi.waitFor(() => expect(editorProps().liveSvg).toBeUndefined());
        const failing = expect(editorProps().renderSvg("X:bad")).rejects.toThrow("No such key");
        await vi.waitFor(() => expect(draws()).toHaveLength(2));
        await sendFromFrame({ type: "drawn", id: draws()[1].id, error: "No such key" });
        await failing;

        // The frame has a layout in every display mode, so it also draws while only the source
        // shows, which keeps the saved picture up to date.
        displayMode.value = "source";
        await show();
        void editorProps().renderSvg("X:2");
        await vi.waitFor(() => expect(draws().map(({ content }) => content)).toEqual([ "X:0", "X:bad", "X:2" ]));

        // A plugin that fails is reported in place of the editor, as its frame is not seen.
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        await sendFromFrame({ type: "failed", message: "No abcjs" });
        expect(container.querySelector(".fake-split-editor")).toBeNull();
        expect(container.textContent).toContain("No abcjs");
        logged.mockRestore();
        displayMode.value = null;
        port.close();
    });

    it("reports a plugin whose script does not load, and keeps only the script of the plugin on display", async () => {
        const mime = "application/x-boxed";
        getPluginOfMime.mockReturnValue(undefined);
        await showPlugin({ noteId: "n1", mime });
        expect(container.innerHTML).toBe("");
        const plugin = () => ({ manifest: { id: "boxed", name: "Boxed" }, entryAttachmentId: "e1" }) as unknown as InstalledPlugin;
        expect(() => render(<PluginFrame plugin={plugin()} />, document.createElement("div"))).toThrow("A plugin frame displays a note.");

        for (const [ error, message ] of [ [ new Error("No entry script"), "No entry script" ], [ "plain failure", "plain failure" ] ]) {
            getPluginOfMime.mockReturnValue(plugin());
            loadPluginScript.mockRejectedValueOnce(error);
            await showPlugin({ noteId: "n1", mime });
            await vi.waitFor(() => expect(container.textContent).toContain(message));
            expect(container.querySelector("iframe")).toBeNull();
        }

        // A plugin that is replaced while its script loads leaves no trace, whether it then loads or fails.
        const late: { resolve(script: string): void, reject(error: Error): void }[] = [];
        for (const outcome of [ "resolve", "reject" ] as const) {
            loadPluginScript.mockReturnValueOnce(new Promise((resolve, reject) => late.push({ resolve, reject })));
            getPluginOfMime.mockReturnValue(plugin());
            await showPlugin({ noteId: "n1", mime });
            loadPluginScript.mockResolvedValueOnce("CURRENT");
            getPluginOfMime.mockReturnValue(plugin());
            await showPlugin({ noteId: "n1", mime });
            const frame = await vi.waitFor(() => container.querySelector("iframe") ?? expect.unreachable());
            await act(async () => {
                if (outcome === "resolve") late[0].resolve("LATE");
                else late[1].reject(new Error("Late failure"));
            });
            expect(container.querySelector("iframe")).toBe(frame);
            expect(frame.getAttribute("srcdoc")).not.toContain("LATE");
            expect(container.textContent).not.toContain("Late failure");
        }
    });

    it("shows the note as loading until the plugin has rendered, and while it asks for it, with the frame hidden", async () => {
        const plugin = { manifest: { id: "boxed", name: "Boxed" }, entryAttachmentId: "e1" };
        getPluginOfMime.mockReturnValue(plugin);
        getPluginManifestOfMime.mockReturnValue(plugin.manifest);
        loadPluginScript.mockResolvedValue("SCRIPT");
        vi.spyOn(console, "error").mockImplementation(() => {});
        const published: string[] = [];
        const noteContext = {
            setContextData: (key: string, value: { noteId: string, isLoading: boolean }) => {
                if (key === "typeWidgetLoading") published.push(`${value.noteId}:${value.isLoading}`);
            }
        };
        const show = (isVisible: boolean, noteId = "n1") => act(async () => render((
            <ParentComponent.Provider value={widgetHost}>
                <Plugin {...{ ...props({ noteId, type: "plugin", mime: "application/x-boxed", getAttachments: async () => [] } as unknown as Partial<FNote>), noteContext, isVisible } as unknown as TypeWidgetProps} />
            </ParentComponent.Provider>
        ), container));
        const isFrameHidden = () => container.querySelector(".plugin-note-frame")?.classList.contains("loading");

        // Loading from the start, as the frame and the script of the plugin load.
        await show(true);
        expect(published).toEqual([ "n1:true" ]);
        expect(isFrameHidden()).toBe(true);
        const frame = await vi.waitFor(() => container.querySelector("iframe") ?? expect.unreachable());
        const { port, sendFromFrame } = await connectFrame(frame);
        expect(published).toEqual([ "n1:true" ]);

        // The plugin asks before its first render ends, so the note stays loading.
        await sendFromFrame({ type: "loading", isLoading: true });
        await sendFromFrame({ type: "rendered" });
        expect(published).toEqual([ "n1:true" ]);
        await sendFromFrame({ type: "loading", isLoading: false });
        expect(published).toEqual([ "n1:true", "n1:false" ]);
        expect(isFrameHidden()).toBe(false);

        // A hidden widget leaves the note detail to the one shown, and so does a failed plugin.
        await sendFromFrame({ type: "loading", isLoading: true });
        await show(false);
        await show(true);
        await sendFromFrame({ type: "failed", message: "boom", noteId: "n1" });
        expect(container.textContent).toContain("boom");
        expect(published.slice(2)).toEqual([ "n1:true", "n1:false", "n1:true", "n1:false" ]);

        // Another note is published under its own ID, and an unmount ends the loading.
        published.length = 0;
        await show(true, "n2");
        port.close();
        await act(async () => render(null, container));
        expect(published).toEqual([ "n2:true", "n2:false" ]);
    });

    it("starts the frame again when the loading overlay retries a plugin that does not finish loading", async () => {
        const plugin = { manifest: { id: "boxed", name: "Boxed" }, entryAttachmentId: "e1" };
        getPluginOfMime.mockReturnValue(plugin);
        getPluginManifestOfMime.mockReturnValue(plugin.manifest);
        loadPluginScript.mockResolvedValue("SCRIPT");
        const published: { noteId: string, isLoading: boolean, retry?: () => void }[] = [];
        const noteContext = {
            setContextData: (key: string, value: { noteId: string, isLoading: boolean, retry?: () => void }) => {
                if (key === "typeWidgetLoading") published.push(value);
            }
        };
        await act(async () => render((
            <ParentComponent.Provider value={widgetHost}>
                <Plugin {...{ ...props({ noteId: "n1", type: "plugin", mime: "application/x-boxed", getAttachments: async () => [] } as unknown as Partial<FNote>), noteContext, isVisible: true } as unknown as TypeWidgetProps} />
            </ParentComponent.Provider>
        ), container));
        const frame = await vi.waitFor(() => container.querySelector("iframe") ?? expect.unreachable());
        const first = await connectFrame(frame);
        await act(async () => spacedUpdates.at(-1)?.options.onContentChange("<loaded/>"));
        await first.sendFromFrame({ type: "rendered" });
        await first.sendFromFrame({ type: "loading", isLoading: true });

        // The plugin never ends its loading, so the overlay's retry replaces the frame.
        const loading = published.findLast(({ isLoading }) => isLoading);
        expect(loading?.retry).toBeTypeOf("function");
        await act(async () => loading?.retry?.());
        const restarted = await vi.waitFor(() => {
            const next = container.querySelector("iframe");
            return next && next !== frame ? next : expect.unreachable();
        });
        expect(loadPluginScript).toHaveBeenCalledTimes(2);
        expect(published.at(-1)?.isLoading).toBe(true);

        // The new frame is given the content again, and its render ends the loading.
        const second = await connectFrame(restarted);
        await vi.waitFor(() => expect(second.received).toContainEqual({ type: "content", content: "<loaded/>" }));
        await second.sendFromFrame({ type: "rendered" });
        expect(published.at(-1)?.isLoading).toBe(false);
        first.port.close();
        second.port.close();
    });

    it("sends the frame the colors, variables and font of a new theme of the same color scheme", async () => {
        const plugin = { manifest: { id: "boxed", name: "Boxed" }, entryAttachmentId: "e1" };
        getPluginOfMime.mockReturnValue(plugin);
        getPluginManifestOfMime.mockReturnValue(plugin.manifest);
        loadPluginScript.mockResolvedValue("SCRIPT");
        const theme = Object.assign(document.createElement("style"), {
            textContent: "body { --main-background-color: rgb(1, 2, 3); font-family: OldFont; }"
        });
        document.head.append(theme);
        try {
            await showPlugin({ noteId: "n1", mime: "application/x-boxed" });
            const frame = await vi.waitFor(() => container.querySelector("iframe") ?? expect.unreachable());
            const { port, known } = await connectFrame(frame);
            expect(known("themeColors")).toMatchObject({ background: "rgb(1, 2, 3)" });

            // Another theme of the same scheme: its stylesheet is in place when `themeChanged` fires.
            theme.textContent = "body { --main-background-color: rgb(4, 5, 6); font-family: NewFont; }";
            await act(async () => void widgetHost.handleEvent("themeChanged", { themeStyle: "light" }));
            await vi.waitFor(() => {
                expect(known("themeColors")).toMatchObject({ background: "rgb(4, 5, 6)" });
                expect(known("themeVariables")).toContain("font-family: NewFont");
                expect(known("themeFont")).toMatchObject({ family: "NewFont" });
            });
            port.close();
        } finally {
            theme.remove();
        }
    });

    it("saves a file that the frame hands over only for a plugin with the permission", async () => {
        const triggerDownload = vi.spyOn(utils, "triggerDownload").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});
        loadPluginScript.mockResolvedValue("SCRIPT");
        const file = { name: "Flow.svg", mime: "image/svg+xml", data: "<svg/>" };

        for (const permissions of [ undefined, [ "downloads" ] ]) {
            const plugin = { manifest: { id: "boxed", name: "Boxed", permissions }, entryAttachmentId: "e1" };
            getPluginOfMime.mockReturnValue(plugin);
            getPluginManifestOfMime.mockReturnValue(plugin.manifest);
            await showPlugin({ noteId: "n1", mime: "application/x-boxed" });
            const frame = await vi.waitFor(() => container.querySelector("iframe") ?? expect.unreachable());
            const { port, received, sendFromFrame } = await connectFrame(frame);
            await sendFromFrame({ type: "downloadFile", id: 4, file });
            const answer = await vi.waitFor(() => received.find((message) => message.type === "fileDownloaded") ?? expect.unreachable());
            if (permissions) {
                expect(answer).toEqual({ type: "fileDownloaded", id: 4 });
                expect(triggerDownload).toHaveBeenCalledWith("Flow.svg", expect.stringMatching(/^data:image\/svg\+xml;base64,/));
            } else {
                expect(answer).toMatchObject({ id: 4, error: expect.stringContaining("'downloads'") });
                expect(triggerDownload).not.toHaveBeenCalled();
            }
            port.close();
            await act(async () => render(null, container));
        }
    });

    it("lets only a plugin with the network permission reach the internet from its frame", async () => {
        loadPluginScript.mockResolvedValue("SCRIPT");

        for (const permissions of [ undefined, [ "network" ] ]) {
            const plugin = { manifest: { id: "boxed", name: "Boxed", permissions }, entryAttachmentId: "e1" };
            getPluginOfMime.mockReturnValue(plugin);
            getPluginManifestOfMime.mockReturnValue(plugin.manifest);
            await showPlugin({ noteId: "n1", mime: "application/x-boxed" });
            const frame = await vi.waitFor(() => container.querySelector("iframe") ?? expect.unreachable());
            const policy = frame.getAttribute("srcdoc") ?? "";
            if (permissions) {
                expect(policy).toContain("connect-src https:;");
            } else {
                expect(policy).toContain("connect-src 'none';");
                expect(policy).not.toContain("https:");
            }
            await act(async () => render(null, container));
        }
    });

    it("prints a document that the frame hands over for the note it displays, or says why it did not", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        loadPluginScript.mockResolvedValue("SCRIPT");
        const plugin = { manifest: { id: "boxed", name: "Boxed" }, entryAttachmentId: "e1" };
        getPluginOfMime.mockReturnValue(plugin);
        getPluginManifestOfMime.mockReturnValue(plugin.manifest);
        printPluginDocument.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("No page"));
        const document = { pages: [ "<p>1</p>" ], pageSize: { width: 816, height: 1056 } };

        await showPlugin({ noteId: "n1", mime: "application/x-boxed" });
        const frame = await vi.waitFor(() => container.querySelector("iframe") ?? expect.unreachable());
        const { port, received, sendFromFrame } = await connectFrame(frame);
        await sendFromFrame({ type: "printDocument", id: 5, document });
        await sendFromFrame({ type: "printDocument", id: 6, document: { ...document, pages: [] } });
        const answers = await vi.waitFor(() => {
            const found = received.filter((message) => message.type === "documentPrinted");
            return found.length === 2 ? found : expect.unreachable();
        });
        expect(answers).toEqual([ { type: "documentPrinted", id: 5 }, { type: "documentPrinted", id: 6, error: "No page" } ]);
        expect(printPluginDocument).toHaveBeenCalledWith(expect.objectContaining({ noteId: "n1" }), undefined, document);
        port.close();
    });

    it("sends the frame the saved picture, and the content that loaded before it connected", async () => {
        const mime = "application/x-boxed";
        const plugin = {
            manifest: { id: "boxed", name: "Boxed", resources: [ { id: "editor", file: "vendor/editor.zip" } ] },
            entryAttachmentId: "e1"
        };
        getPluginOfMime.mockReturnValue(plugin);
        getPluginManifestOfMime.mockReturnValue(plugin.manifest);
        loadPluginScript.mockResolvedValue("SCRIPT");
        vi.spyOn(server, "getWithSilentErrors").mockResolvedValue({ installed: true, key: "k1" });
        const get = vi.spyOn(server, "get").mockResolvedValue({ synced: {}, local: {} });
        vi.spyOn(server, "put").mockRejectedValue("offline");
        const fetchPicture = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<svg/>"));
        const withPicture = (blobId: string) => async () => [ { title: "plugin-export.svg", blobId } ];

        await showPlugin({ noteId: "n1", title: "Flow", mime, getAttachments: withPicture("b1") });
        const frame = await vi.waitFor(() => container.querySelector("iframe") ?? expect.unreachable());

        // Nothing is saved before the frame can be asked, and the content that loaded meanwhile is sent once it connects.
        const { options } = spacedUpdates.at(-1) ?? expect.unreachable();
        expect(await options.getData()).toBeUndefined();
        await act(async () => options.onContentChange("<early/>"));
        const { init, port, received, known, sendFromFrame } = await connectFrame(frame);
        await vi.waitFor(() => expect(received).toContainEqual({ type: "content", content: "<early/>" }));

        // A resource of the package is never downloaded, so it has no size to report.
        expect(init.state.resources.editor.size).toBe(0);

        // The picture is fetched with the session of the page, which the frame does not have.
        await vi.waitFor(() => expect(known("preview")).toMatchObject({ status: "saved", picture: expect.anything() }));
        expect(fetchPicture).toHaveBeenCalledWith("api/images/n1/Flow?blobId=b1");
        fetchPicture.mockResolvedValueOnce(new Response("", { status: 404, statusText: "Not Found" }));
        await showPlugin({ noteId: "n2", title: "Gone", mime, getAttachments: withPicture("b2") });
        await vi.waitFor(() => expect(known("preview")).toEqual({ status: "missing" }));

        // A picture that arrives after the note changed is dropped.
        let deliver: (response: Response) => void = () => {};
        fetchPicture.mockReturnValueOnce(new Promise((resolve) => { deliver = resolve; }));
        await showPlugin({ noteId: "n3", title: "Slow", mime, getAttachments: withPicture("b3") });
        await vi.waitFor(() => expect(fetchPicture).toHaveBeenCalledWith("api/images/n3/Slow?blobId=b3"));
        await showPlugin({ noteId: "n4", title: "Plain", mime });
        await vi.waitFor(() => expect(known("note")).toMatchObject({ noteId: "n4" }));
        await act(async () => deliver(new Response("<svg/>")));
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(known("preview")).toEqual({ status: "missing" });

        // A resource of the package is there once the plugin is, with no download dialog; one that
        // the manifest does not declare is never installed.
        await sendFromFrame({ type: "download", id: 0, resourceId: "editor" });
        await sendFromFrame({ type: "download", id: 1, resourceId: "undeclared" });
        await vi.waitFor(() => expect(received.filter((message) => message.type === "downloaded")).toEqual([
            { type: "downloaded", id: 0, installed: true },
            { type: "downloaded", id: 1, installed: false }
        ]));
        expect(requireResources).not.toHaveBeenCalled();

        // A scope is read once however often the frame asks, and a write answers with why it failed.
        await sendFromFrame({ type: "watchOptions", scope: "synced" });
        await sendFromFrame({ type: "watchOptions", scope: "synced" });
        await vi.waitFor(() => expect(known("options")).toEqual({ synced: {} }));
        expect(get.mock.calls.filter(([ url ]) => url === "plugins/boxed/options")).toHaveLength(1);
        await sendFromFrame({ type: "setOption", id: 2, scope: "synced", key: "ui", value: "min" });
        await sendFromFrame({ type: "setOption", id: 3, scope: "shared", key: "ui", value: "min" });
        await vi.waitFor(() => expect(received.filter((message) => message.type === "optionSet")).toEqual([
            { type: "optionSet", id: 2, error: "offline" },
            { type: "optionSet", id: 3, error: "No options are read in the scope 'shared'." }
        ]));
        port.close();
    });

    it("draws only the latest picture that the split editor asked for", async () => {
        const mime = "application/x-sheet";
        getPluginOfMime.mockReturnValue({
            manifest: { id: "sheets", name: "Sheets", noteTypes: [ { mime, title: "Sheet", editor: "split" } ] },
            entryAttachmentId: "e1"
        });
        loadPluginScript.mockResolvedValue("SCRIPT");
        displayMode.value = null;
        await showPlugin({ noteId: "n1", title: "Tune", mime });
        const frame = await vi.waitFor(() => container.querySelector<HTMLIFrameElement>(".plugin-frame-stage iframe") ?? expect.unreachable());
        const editorProps = () => splitEditorProps.at(-1) as Record<string, any>;

        // A draw that a newer one replaces before the frame connects ends with no picture.
        const replaced = editorProps().renderSvg("X:0") as Promise<string>;
        const latest = editorProps().renderSvg("X:1") as Promise<string>;
        expect(await replaced).toBe("");
        const { port, received, sendFromFrame } = await connectFrame(frame);
        const draws = () => received.filter((message) => message.type === "draw");
        await vi.waitFor(() => expect(draws()).toMatchObject([ { content: "X:1" } ]));
        // The frame answers a draw that it skipped with no picture.
        await sendFromFrame({ type: "drawn", id: draws()[0].id });
        expect(await latest).toBe("");

        // Without `followsColorScheme`, the picture is shown as the plugin drew it.
        const plain = editorProps().renderSvg("X:2") as Promise<string>;
        await vi.waitFor(() => expect(draws()).toHaveLength(2));
        await sendFromFrame({ type: "drawn", id: draws()[1].id, picture: "<svg/>" });
        expect(await plain).toBe("<svg/>");
        port.close();
    });

    it("reads the colors of the theme as plain colors, each from the first property that the theme declares", () => {
        const theme = Object.assign(document.createElement("style"), { textContent: `body {
            --main-background-color: #242424;
            --main-text-color: rgb(200, 200, 200);
            --left-pane-background-color: var(--main-background-color);
            --active-item-background-color: #777;
        }` });
        document.head.append(theme);
        try {
            const colors = readThemeColors();
            expect(Object.keys(colors).sort()).toEqual([
                "background", "border", "fieldBackground", "fieldText", "focusOutline", "hoverBackground", "hoverText",
                "mutedText", "panelBackground", "popupBackground", "selectedBackground", "selectedText", "text"
            ]);
            // happy-dom keeps a hex color as written, where a browser gives it as rgb().
            expect(colors).toMatchObject({
                background: "#242424",
                // A reference to another property is resolved.
                panelBackground: "#242424",
                // A theme without the first property falls back to the next one it declares.
                popupBackground: "#242424",
                selectedBackground: "#777",
                mutedText: "rgb(200, 200, 200)",
                // A color that no property of the theme gives is empty.
                border: ""
            });
            expect(document.body.querySelector("span[hidden]")).toBeNull();
        } finally {
            theme.remove();
        }
    });

    it("says why a note cannot be displayed", async () => {
        await act(async () => render(<Unsupported {...props({ type: "plugin", mime: "application/x-missing" })} />, container));
        expect(container.textContent).toBe(`unsupported_note.missing-plugin {"mime":"application/x-missing"}`);

        await act(async () => render(<Unsupported {...props({ type: "future" as FNote["type"], mime: "" })} />, container));
        expect(container.textContent).toBe(`unsupported_note.unknown-type {"type":"future"}`);
    });
});
