import { PLUGIN_RUNTIME_GLOBAL } from "@triliumnext/commons/src/lib/plugin_manifest.js";
import type * as PluginUi from "@triliumnext/commons/src/lib/plugin_ui.js";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FrameInit, FrameMessage, FrameState, HostMessage } from "./plugin_frame.js";

const { starts, importScript } = vi.hoisted(() => ({
    starts: [] as ((init: FrameInit, port: MessagePort) => void)[],
    importScript: vi.fn()
}));
vi.mock("./plugin_frame_start.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("./plugin_frame_start.js")>(),
    whenInitialized: (start: (typeof starts)[number]) => starts.push(start),
    importScript
}));

import "./plugin_frame.js";

const MIME = "text/x-sheet";
const STATE: FrameState = {
    note: { noteId: "sheet1", title: "Sheet", type: "plugin", mime: MIME },
    colorScheme: "light",
    language: "en",
    readOnly: false,
    preview: { status: "checking" },
    resources: { soundfont: { status: "missing", url: "http://trilium.test/soundfont/", size: 2048 } },
    options: {},
    themeVariables: "--main-text-color: red;",
    themeColors: { background: "rgb(255, 255, 255)", text: "rgb(0, 0, 0)" } as FrameState["themeColors"],
    themeFont: { family: "Inter, sans-serif", size: "14px", faces: [] }
};

const ports: MessagePort[] = [];

/** The UI runtime that the frame gives the plugin, as `@triliumnext/plugin-sdk/ui` resolves to it. */
function ui() {
    return (globalThis as unknown as Record<string, { ui: typeof PluginUi }>)[PLUGIN_RUNTIME_GLOBAL].ui;
}

/**
 * Starts the frame on an entry script that exports `NoteType` for {@link MIME}, and gives the
 * page's end of the port with what the frame sent over it. `module` replaces the whole module.
 */
function startFrame(NoteType?: PluginUi.PluginNoteType, { module, state }: { module?: Promise<unknown>, state?: Partial<FrameState> } = {}) {
    importScript.mockReturnValueOnce(module ?? Promise.resolve({ noteTypes: { [MIME]: NoteType } }));
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    const received: FrameMessage[] = [];
    port2.onmessage = ({ data }) => received.push(data);
    starts[0]({ type: "init", script: "SCRIPT", mime: MIME, state: { ...STATE, ...state } }, port1);
    const send = (message: HostMessage) => port2.postMessage(message);
    return { send, received, ofType: <T extends FrameMessage["type"]>(type: T) => received.filter((m): m is FrameMessage & { type: T } => m.type === type) };
}

describe("plugin frame", () => {
    afterEach(() => {
        act(() => render(null, document.body));
        for (const port of ports.splice(0)) port.close();
        vi.restoreAllMocks();
    });

    it("reports a plugin that does not load, or that has no note type for the MIME type", async () => {
        const broken = startFrame(undefined, { module: Promise.reject(new Error("syntax error")) });
        await vi.waitFor(() => expect(broken.received).toEqual([ { type: "failed", message: "syntax error" } ]));

        for (const module of [ {}, { noteTypes: { "text/other": () => null } } ]) {
            const { received } = startFrame(undefined, { module: Promise.resolve(module) });
            await vi.waitFor(() => expect(received).toEqual([
                { type: "failed", message: `The entry script exports no note type for '${MIME}'.` }
            ]));
        }
        expect(importScript).toHaveBeenCalledWith("SCRIPT");
    });

    it("renders the note type with what the page sends, and again on each change", async () => {
        const urls = [ "blob:first", "blob:second" ];
        const createObjectURL = vi.spyOn(URL, "createObjectURL").mockImplementation(() => urls.shift() ?? "blob:none");
        const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
        const onClick = vi.fn();
        function Sheet() {
            const { useNote, useColorScheme, useLanguage, useNotePreview, useThemeColors, Button, ImageViewer } = ui();
            const note = useNote();
            const preview = useNotePreview();
            return (
                <div class="sheet">
                    {note.title}|{useColorScheme()}|{useLanguage()}|{useThemeColors().background}|{preview.status}
                    {preview.url && <ImageViewer src={preview.url} alt="Preview" />}
                    <Button text="Play" primary onClick={onClick} />
                    <Button text="Stop" disabled onClick={onClick} />
                </div>
            );
        }
        const { send } = startFrame(Sheet);
        await vi.waitFor(() => expect(document.querySelector(".sheet")?.textContent).toContain("Sheet|light|en|rgb(255, 255, 255)|checking"));
        expect(document.documentElement.style.colorScheme).toBe("light");
        const themeStyle = [ ...document.head.querySelectorAll("style") ].at(-1);
        expect(themeStyle?.textContent).toBe(":root { --main-text-color: red; }");

        const [ play, stop ] = document.querySelectorAll("button");
        expect(play.className).toBe("tn-button tn-button-primary");
        expect(stop.className).toBe("tn-button");
        expect(stop.disabled).toBe(true);
        play.click();
        expect(onClick).toHaveBeenCalledOnce();

        const picture = new Blob([ "<svg/>" ], { type: "image/svg+xml" });
        send({ type: "state", state: {
            note: { ...STATE.note, title: "Renamed" }, colorScheme: "dark", language: "de",
            themeColors: { ...STATE.themeColors, background: "rgb(36, 36, 36)" }, preview: { status: "saved", picture }
        } });
        await vi.waitFor(() => expect(document.querySelector(".sheet")?.textContent).toContain("Renamed|dark|de|rgb(36, 36, 36)|saved"));
        // The picture arrives as a structured clone of the Blob.
        expect(createObjectURL).toHaveBeenCalledOnce();
        expect(document.querySelector<HTMLImageElement>("img.tn-image-viewer")?.getAttribute("src")).toBe("blob:first");
        expect(document.documentElement.style.colorScheme).toBe("dark");

        // A preview that changes gives up the address of the one before it.
        send({ type: "state", state: { preview: { status: "missing" }, themeVariables: "" } });
        await vi.waitFor(() => expect(document.querySelector(".sheet")?.textContent).toContain("|missing"));
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:first");
        expect(document.querySelector("img")).toBeNull();
        expect(themeStyle?.textContent).toBe(":root {  }");
    });

    it("registers the files of the font of the app in its document, and gives the font to the note type", async () => {
        const registered = new Set<{ family: string, descriptors: object }>();
        vi.stubGlobal("FontFace", class {
            constructor(public family: string, public source: ArrayBuffer, public descriptors: object) {}
            load() {
                return this.family === "Broken" ? Promise.reject(new Error("Failed to decode")) : Promise.resolve(this);
            }
        });
        Object.defineProperty(document, "fonts", {
            configurable: true,
            value: { add: (face: never) => registered.add(face), delete: (face: never) => registered.delete(face) }
        });
        vi.spyOn(console, "warn").mockImplementation(() => {});
        const file = new Blob([ new Uint8Array([ 1 ]) ]);
        function Sheet() {
            return <div class="sheet">{ui().useThemeFont().family}</div>;
        }
        startFrame(Sheet, { state: { themeFont: {
            family: "Inter, sans-serif", size: "14px",
            faces: [ { family: "Inter", data: file, weight: "100 900" }, { family: "Broken", data: file } ]
        } } });
        await vi.waitFor(() => expect(document.querySelector(".sheet")?.textContent).toBe("Inter, sans-serif"));
        // A file that does not load is left out.
        await vi.waitFor(() => expect([ ...registered ]).toMatchObject([ { family: "Inter", descriptors: { weight: "100 900" } } ]));
        const [ inter ] = registered;

        // A new font replaces the faces of the one before. It comes with a new start of the frame, as
        // happy-dom clones a Blob over a port as a plain object, where a browser keeps it a Blob.
        startFrame(Sheet, { state: { themeFont: { family: "\"trilium-font-n1\"", size: "14px", faces: [ { family: "trilium-font-n1", data: file } ] } } });
        await vi.waitFor(() => expect(document.querySelector(".sheet")?.textContent).toBe("\"trilium-font-n1\""));
        await vi.waitFor(() => expect([ ...registered ].map(({ family }) => family)).toEqual([ "trilium-font-n1" ]));
        expect(registered.has(inter)).toBe(false);
        vi.unstubAllGlobals();
    });

    it("drops the files of a font that load after the next font was chosen", async () => {
        const registered = new Set<{ family: string }>();
        const settle = new Map<string, () => void>();
        vi.stubGlobal("FontFace", class {
            constructor(public family: string) {}
            load() {
                return new Promise((resolve) => settle.set(this.family, () => resolve(this)));
            }
        });
        Object.defineProperty(document, "fonts", {
            configurable: true,
            value: {
                add: (face: never) => registered.add(face),
                delete: (face: never) => registered.delete(face)
            }
        });
        const Sheet = () => <div class="sheet" />;
        for (const family of [ "slow", "fast" ]) {
            startFrame(Sheet, { state: { themeFont: {
                family, size: "14px", faces: [ { family, data: new Blob([ "font" ]) } ]
            } } });
            await vi.waitFor(() => expect(settle.has(family)).toBe(true));
        }

        settle.get("fast")?.();
        await vi.waitFor(() => expect([ ...registered ].map(({ family }) => family))
            .toEqual([ "fast" ]));
        settle.get("slow")?.();
        await new Promise((resolve) => setTimeout(resolve));
        expect([ ...registered ].map(({ family }) => family)).toEqual([ "fast" ]);
        vi.unstubAllGlobals();
    });

    it("shows the note type the failure of one note only, and renders it again for the next", async () => {
        function Sheet() {
            const { useNote, useResource } = ui();
            const { noteId } = useNote();
            useResource(noteId === "broken" ? "unknown" : "soundfont");
            return <div class="sheet">{noteId}</div>;
        }
        const { send, ofType } = startFrame(Sheet, { state: { note: { ...STATE.note, noteId: "broken" } } });
        await vi.waitFor(() => expect(ofType("failed")).toEqual([
            { type: "failed", message: "The manifest of the plugin declares no resource 'unknown'.", noteId: "broken" }
        ]));
        expect(document.querySelector(".sheet")).toBeNull();

        send({ type: "state", state: { note: STATE.note } });
        await vi.waitFor(() => expect(document.querySelector(".sheet")?.textContent).toBe("sheet1"));
    });

    // Runs before any content is sent, which the frame keeps for the rest of the file.
    it("asks the editor that mounted last, and keeps it when an earlier one unmounts", async () => {
        const editors = { first: vi.fn(), second: vi.fn() };
        const renderSvg = { first: vi.fn(async () => "<svg>first</svg>"), second: vi.fn(async () => "<svg>second</svg>") };
        function Editor({ name }: { name: "first" | "second" }) {
            const { useNoteContent, SvgSplitEditor } = ui();
            useNoteContent({ onContentChange: editors[name], getContent: () => ({ content: name }) });
            return <SvgSplitEditor renderSvg={renderSvg[name]} />;
        }
        function Sheet() {
            const { title } = ui().useNote();
            return <>{title !== "single" && <Editor name="first" />}<Editor name="second" /></>;
        }
        const { send, ofType } = startFrame(Sheet);
        await vi.waitFor(() => expect(ofType("splitEditor")).toHaveLength(2));
        expect(editors.first).not.toHaveBeenCalled();

        send({ type: "state", state: { note: { ...STATE.note, title: "single" } } });
        await new Promise((resolve) => setTimeout(resolve, 20));
        send({ type: "getContent", id: 1 });
        send({ type: "draw", id: 2, content: "X" });
        await vi.waitFor(() => expect(ofType("drawn")).toEqual([ { type: "drawn", id: 2, picture: "<svg>second</svg>" } ]));
        expect(ofType("content")).toEqual([ { type: "content", id: 1, toSave: { content: "second" } } ]);
        expect(renderSvg.first).not.toHaveBeenCalled();
    });

    it("asks the page for the loading spinner while any component of the plugin is loading", async () => {
        function Loading({ isLoading }: { isLoading: boolean }) {
            ui().useLoadingSpinner(isLoading);
            return null;
        }
        // The title holds which of the two components load.
        function Sheet() {
            const { title } = ui().useNote();
            return <><Loading isLoading={title.includes("a")} /><Loading isLoading={title.includes("b")} /></>;
        }
        const { send, ofType, received } = startFrame(Sheet, { state: { note: { ...STATE.note, title: "ab" } } });
        const setLoading = async (title: string) => {
            send({ type: "state", state: { note: { ...STATE.note, title } } });
            await new Promise((resolve) => setTimeout(resolve, 20));
        };
        // The page hears of the loading before it hears that the note type rendered.
        await vi.waitFor(() => expect(received.filter(({ type }) => type === "loading" || type === "rendered")).toEqual([
            { type: "loading", isLoading: true }, { type: "rendered" }
        ]));

        await setLoading("b");
        expect(ofType("loading")).toHaveLength(1);
        await setLoading("");
        expect(ofType("loading")).toEqual([ { type: "loading", isLoading: true }, { type: "loading", isLoading: false } ]);
        await setLoading("a");
        expect(ofType("loading").at(-1)).toEqual({ type: "loading", isLoading: true });
    });

    it("gives the editor of a note type its content, and the page what to save", async () => {
        const onContentChange = vi.fn();
        const getContent = vi.fn<PluginUi.NoteContentEditor["getContent"]>();
        let handle: PluginUi.NoteContentHandle | undefined;
        function Editor() {
            handle = ui().useNoteContent({ onContentChange, getContent });
            return <div class="editor">{handle.readOnly ? "locked" : "editable"}</div>;
        }
        let loaded: (module: unknown) => void = () => {};
        const { send, ofType } = startFrame(undefined, { module: new Promise((resolve) => { loaded = resolve; }) });

        // The content can arrive before the editor mounts.
        send({ type: "content", content: "first" });
        await vi.waitFor(() => expect(ofType("content")).toEqual([]));
        loaded({ noteTypes: { [MIME]: Editor } });
        await vi.waitFor(() => expect(onContentChange).toHaveBeenCalledWith("first"));
        expect(document.querySelector(".editor")?.textContent).toBe("editable");

        send({ type: "content", content: "second" });
        await vi.waitFor(() => expect(onContentChange).toHaveBeenLastCalledWith("second"));

        handle?.scheduleSave();
        await vi.waitFor(() => expect(ofType("scheduleSave")).toHaveLength(1));

        getContent.mockResolvedValueOnce({ content: "third", preview: "<svg/>" });
        send({ type: "getContent", id: 1 });
        getContent.mockReturnValueOnce(undefined);
        send({ type: "getContent", id: 2 });
        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        getContent.mockRejectedValueOnce(new Error("not ready"));
        send({ type: "getContent", id: 3 });
        await vi.waitFor(() => expect(ofType("content")).toEqual([
            { type: "content", id: 1, toSave: { content: "third", preview: "<svg/>" } },
            { type: "content", id: 2, toSave: undefined },
            { type: "content", id: 3, error: "not ready" }
        ]));
        expect(error).toHaveBeenCalledWith("The note type failed to give its content", expect.any(Error));

        send({ type: "state", state: { readOnly: true } });
        await vi.waitFor(() => expect(document.querySelector(".editor")?.textContent).toBe("locked"));
        send({ type: "state", state: { readOnly: false } });

        // A note type without an editor has nothing to save, and the frame keeps the content that it saved last.
        getContent.mockReturnValue({ content: "stale" });
        act(() => render(null, document.body));
        send({ type: "getContent", id: 4 });
        await vi.waitFor(() => expect(ofType("content")).toHaveLength(4));
        expect(ofType("content")[3]).toEqual({ type: "content", id: 4, toSave: undefined });
        startFrame(Editor);
        await vi.waitFor(() => expect(onContentChange).toHaveBeenLastCalledWith("third"));
    });

    it("asks the page to download a resource, and to read and write the options of the plugin", async () => {
        let resource: PluginUi.PluginResource | undefined;
        let options: PluginUi.PluginOptions | undefined;
        function Sheet() {
            resource = ui().useResource("soundfont");
            options = ui().usePluginOptions("synced");
            return <div class="sheet">{resource.status}|{options.status}|{options.values.speed ?? "-"}</div>;
        }
        const { send, ofType } = startFrame(Sheet);
        await vi.waitFor(() => expect(document.querySelector(".sheet")?.textContent).toBe("missing|loading|-"));
        await vi.waitFor(() => expect(ofType("watchOptions")).toEqual([ { type: "watchOptions", scope: "synced" } ]));
        expect(resource).toMatchObject({ url: "http://trilium.test/soundfont/", size: 2048 });

        const downloaded = resource?.download();
        const [ download ] = await vi.waitFor(() => ofType("download").length ? ofType("download") : expect.unreachable());
        expect(download.resourceId).toBe("soundfont");
        send({ type: "downloaded", id: download.id, installed: true });
        await expect(downloaded).resolves.toBe(true);

        send({ type: "state", state: { options: { synced: { speed: "2" } } } });
        await vi.waitFor(() => expect(document.querySelector(".sheet")?.textContent).toBe("missing|ready|2"));

        const written = options?.set("speed", "3");
        const refused = options?.set("speed", "x");
        const writes = await vi.waitFor(() => ofType("setOption").length === 2 ? ofType("setOption") : expect.unreachable());
        expect(writes.map(({ scope, key, value }) => [ scope, key, value ])).toEqual([ [ "synced", "speed", "3" ], [ "synced", "speed", "x" ] ]);
        send({ type: "optionSet", id: writes[0].id });
        send({ type: "optionSet", id: writes[1].id, error: "Not a number" });
        await expect(written).resolves.toBeUndefined();
        await expect(refused).rejects.toThrow("Not a number");

        // A file goes to the page, which saves it or says why it did not.
        const picture = new Blob([ "png" ], { type: "image/png" });
        const saved = ui().downloadFile({ name: "Sheet.png", mime: "image/png", data: picture });
        const refusedFile = ui().downloadFile({ name: "Sheet.txt", mime: "text/plain", data: "text" });
        const files = await vi.waitFor(() => ofType("downloadFile").length === 2 ? ofType("downloadFile") : expect.unreachable());
        expect(files.map(({ file }) => file)).toEqual([
            // happy-dom clones a Blob over a port as a plain object, where a browser keeps it a Blob.
            { name: "Sheet.png", mime: "image/png", data: expect.objectContaining({ type: "image/png" }) },
            { name: "Sheet.txt", mime: "text/plain", data: "text" }
        ]);
        send({ type: "fileDownloaded", id: files[0].id });
        send({ type: "fileDownloaded", id: files[1].id, error: "No permission" });
        await expect(saved).resolves.toBeUndefined();
        await expect(refusedFile).rejects.toThrow("No permission");
    });

    it("draws the latest content for the split editor of the page, one draw at a time", async () => {
        const drawn: string[] = [];
        let finishDraw: () => void = () => {};
        const renderSvg = vi.fn(async (source: string) => {
            if (source === "slow") await new Promise<void>((resolve) => { finishDraw = resolve; });
            if (source === "bad") throw new Error("Not a tune");
            drawn.push(source);
            return `<svg>${source}</svg>`;
        });
        const play = vi.fn();
        const disabledAction = vi.fn();
        function Sheet() {
            const { useNote, SvgSplitEditor } = ui();
            const { title } = useNote();
            return (
                <SvgSplitEditor
                    renderSvg={renderSvg}
                    placeholder="Type a tune"
                    samples={[ { name: "Scale", content: "CDEF" } ]}
                    previewActions={[
                        { icon: "bx-play", title: "Play", onClick: play, active: title === "playing" },
                        { icon: "bx-stop", title: "Stop", onClick: disabledAction, disabled: true }
                    ]}
                    liveSvg={title === "playing" ? "<svg>live</svg>" : undefined}
                />
            );
        }
        let loaded: (module: unknown) => void = () => {};
        const { send, ofType } = startFrame(undefined, { module: new Promise((resolve) => { loaded = resolve; }) });

        // A draw waits for the split editor, and only the latest one is drawn.
        send({ type: "draw", id: 1, content: "old" });
        send({ type: "draw", id: 2, content: "slow" });
        await vi.waitFor(() => expect(ofType("drawn")).toEqual([ { type: "drawn", id: 1 } ]));
        loaded({ noteTypes: { [MIME]: Sheet } });
        await vi.waitFor(() => expect(renderSvg).toHaveBeenCalledWith("slow"));
        expect(ofType("splitEditor")).toEqual([ { type: "splitEditor", options: {
            placeholder: "Type a tune",
            followsColorScheme: undefined,
            samples: [ { name: "Scale", content: "CDEF" } ],
            previewActions: [
                { icon: "bx-play", title: "Play", active: false },
                { icon: "bx-stop", title: "Stop", disabled: true }
            ]
        } } ]);

        // While one draw runs, a newer one replaces the one that waits.
        send({ type: "draw", id: 3, content: "skipped" });
        send({ type: "draw", id: 4, content: "bad" });
        send({ type: "draw", id: 5, content: "new" });
        await vi.waitFor(() => expect(ofType("drawn")).toHaveLength(3));
        finishDraw();
        await vi.waitFor(() => expect(ofType("drawn")).toEqual([
            { type: "drawn", id: 1 },
            { type: "drawn", id: 3 },
            { type: "drawn", id: 4 },
            { type: "drawn", id: 2, picture: "<svg>slow</svg>" },
            { type: "drawn", id: 5, picture: "<svg>new</svg>" }
        ]));
        expect(drawn).toEqual([ "slow", "new" ]);

        send({ type: "draw", id: 6, content: "bad" });
        await vi.waitFor(() => expect(ofType("drawn").at(-1)).toEqual({ type: "drawn", id: 6, error: "Not a tune" }));

        // Only an action that is not disabled answers a click.
        send({ type: "previewAction", title: "Stop" });
        send({ type: "previewAction", title: "Play" });
        await vi.waitFor(() => expect(play).toHaveBeenCalledOnce());
        expect(disabledAction).not.toHaveBeenCalled();

        // A live picture replaces the drawn one while the plugin gives it.
        send({ type: "state", state: { note: { ...STATE.note, title: "playing" } } });
        await vi.waitFor(() => expect(ofType("liveSvg")).toEqual([ { type: "liveSvg", svg: "<svg>live</svg>" } ]));
        expect(ofType("splitEditor").at(-1)?.options.previewActions?.[0].active).toBe(true);
        send({ type: "state", state: { note: STATE.note } });
        await vi.waitFor(() => expect(ofType("liveSvg")).toEqual([ { type: "liveSvg", svg: "<svg>live</svg>" }, { type: "liveSvg" } ]));

        // Without a split editor, a draw waits and a click on the preview does nothing.
        act(() => render(null, document.body));
        send({ type: "previewAction", title: "Play" });
        send({ type: "draw", id: 7, content: "later" });
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(play).toHaveBeenCalledOnce();
        expect(ofType("drawn")).toHaveLength(6);
    });
});
