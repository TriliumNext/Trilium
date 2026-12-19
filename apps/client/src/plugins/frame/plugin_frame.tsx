/**
 * @module
 * The script of the sandboxed frame that displays a note with the entry script of a plugin. It
 * is the other implementation of `@triliumnext/plugin-sdk/ui`, next to `plugins/plugin_ui.tsx`:
 * the plugin calls the same hooks, and here they talk to the page over a message port, as the
 * frame has no origin and reaches nothing of Trilium itself.
 * `widgets/type_widgets/PluginFrame.tsx` is the page's end of the port.
 *
 * The `plugin-frame` Vite plugin builds this file into one script (`virtual:plugin-frame`), which
 * the page writes into the document of the frame, so it must import nothing of the app. Each
 * other script of a plugin runs in a frame with a script of its own, such as
 * `plugin_highlight_frame.ts`, which holds only what that script needs.
 */

import { PLUGIN_RUNTIME_GLOBAL } from "@triliumnext/commons/src/lib/plugin_manifest.js";
import * as ui from "@triliumnext/commons/src/lib/plugin_ui.js";
import { render } from "preact";
import { useEffect, useErrorBoundary, useMemo, useRef, useState } from "preact/hooks";
import * as jsxRuntime from "preact/jsx-runtime";

import { importScript, toMessage, whenInitialized } from "./plugin_frame_start.js";

/** What the frame knows of the note and of the app, which the page keeps up to date. */
export interface FrameState {
    note: ui.PluginNote;
    colorScheme: "light" | "dark";
    language: string;
    readOnly: boolean;
    /** The picture that the note saved, as a file, since the frame cannot load it by its address. */
    preview: { status: ui.NotePreview["status"], picture?: Blob };
    /** The resources of the manifest, by ID. */
    resources: Record<string, Pick<ui.PluginResource, "status" | "url" | "size">>;
    /** The options of the plugin in each scope that it reads, once they have loaded. */
    options: Partial<Record<ui.PluginOptionScope, Record<string, string>>>;
    /** The custom properties of the theme, as CSS declarations. */
    themeVariables: string;
    themeColors: ui.ThemeColors;
    themeFont: ui.ThemeFont;
}

/** The first message, which the page posts to the window of the frame with the port to talk over. */
export interface FrameInit {
    type: "init";
    /** The entry script of the plugin. */
    script: string;
    /** The MIME type of the note type to display. */
    mime: string;
    state: FrameState;
}

export type HostMessage =
    | { type: "state", state: Partial<FrameState> }
    /** The content of the note, once it loads and each time it changes elsewhere. */
    | { type: "content", content: string }
    | { type: "getContent", id: number }
    | { type: "downloaded", id: number, installed: boolean }
    /** Answers {@link FrameMessage} `downloadFile`, with why the file was not saved. */
    | { type: "fileDownloaded", id: number, error?: string }
    /** Answers {@link FrameMessage} `printDocument`, with why the document was not printed. */
    | { type: "documentPrinted", id: number, error?: string }
    /** Answers {@link FrameMessage} `setOption`, with why the option could not be written. */
    | { type: "optionSet", id: number, error?: string }
    /** Asks the split editor of the plugin to draw the content of the note, which {@link FrameMessage} `drawn` answers. */
    | { type: "draw", id: number, content: string }
    /** The user clicked the button over the preview that has the given title. */
    | { type: "previewAction", title: string };

/** What the `SvgSplitEditor` of a plugin passes that the page shows itself. */
export interface SplitEditorOptions extends Pick<ui.SvgSplitEditorProps, "placeholder" | "samples" | "followsColorScheme"> {
    /** The buttons over the preview, which the page draws. A click comes back as `previewAction`. */
    previewActions?: Omit<ui.PreviewAction, "onClick">[];
}

export type FrameMessage =
    /** The plugin could not be loaded, or its component failed on the note of the given ID. */
    | { type: "failed", message: string, noteId?: string }
    | { type: "scheduleSave" }
    /** Whether a component of the plugin asks for the note to show as loading. */
    | { type: "loading", isLoading: boolean }
    /** The note type rendered for the first time. Sent after the effects of its components, so a `loading` that they ask for comes first. */
    | { type: "rendered" }
    /** Answers `getContent`: what to save, nothing when there is nothing to save, or why the note type could not say. */
    | { type: "content", id: number, toSave?: ui.NoteContentToSave, error?: string }
    | { type: "download", id: number, resourceId: string }
    /** Asks the page to save a file to the device, which the frame cannot do itself. */
    | { type: "downloadFile", id: number, file: ui.DownloadedFile }
    /** Asks the page to print a document laid out on pages, which the frame cannot print itself. */
    | { type: "printDocument", id: number, document: ui.PrintedDocument }
    /** Asks the page to read the options of the plugin in a scope, and to keep them up to date. */
    | { type: "watchOptions", scope: ui.PluginOptionScope }
    | { type: "setOption", id: number, scope: ui.PluginOptionScope, key: string, value: string }
    | { type: "splitEditor", options: SplitEditorOptions }
    /**
     * The picture that the split editor drew, as SVG markup, or why it could not. Neither is
     * given for a draw that a newer one replaced before it started.
     */
    | { type: "drawn", id: number, picture?: string, error?: string }
    /** The picture that the split editor shows in place of the one drawn, or that it shows none. */
    | { type: "liveSvg", svg?: string };

let port: MessagePort | undefined;
let state: FrameState;
/** The picture of {@link FrameState.preview} under an address of the frame's own. */
let preview: ui.NotePreview = { status: "checking" };
const listeners = new Set<() => void>();

/** The content of the note as the page last sent it or the editor last saved it. */
let content: string | undefined;
let contentEditor: ui.NoteContentEditor | undefined;

/** The split editor that the plugin renders, which draws the pictures that the page asks for. */
let splitEditor: { props: { current: ui.SvgSplitEditorProps } } | undefined;
/** The draw that waits for the split editor to render, or for the draw before it. */
let waitingDraw: (HostMessage & { type: "draw" }) | undefined;
let isDrawing = false;

/** How many mounted components ask for the loading spinner. */
let loadingCount = 0;

let nextRequestId = 0;
const downloads = new Map<number, (installed: boolean) => void>();
const fileDownloads = new Map<number, { resolve(): void, reject(error: Error): void }>();
const optionWrites = new Map<number, { resolve(): void, reject(error: Error): void }>();
const documentPrints = new Map<number, { resolve(): void, reject(error: Error): void }>();

const themeStyle = document.createElement("style");
/** The faces of {@link FrameState.themeFont} registered in the document of the frame. */
let fontFaces: FontFace[] = [];
let fontGeneration = 0;

whenInitialized<FrameInit>((init, hostPort) => void start(init, hostPort));

async function start(init: FrameInit, hostPort: MessagePort) {
    port = hostPort;
    port.onmessage = (event: MessageEvent<HostMessage>) => void receive(event.data);
    document.head.append(Object.assign(document.createElement("style"), { textContent: BASE_STYLES }), themeStyle);
    setState(init.state);

    Object.assign(globalThis, { [PLUGIN_RUNTIME_GLOBAL]: { ui: frameUi, jsxRuntime } });
    try {
        const module = await importScript<ui.PluginModule>(init.script);
        const noteType = module.noteTypes?.[init.mime];
        if (typeof noteType !== "function") {
            throw new Error(`The entry script exports no note type for '${init.mime}'.`);
        }
        render(<NoteTypeBoundary NoteType={noteType} />, document.body);
    } catch (e) {
        send({ type: "failed", message: toMessage(e) });
    }
}

async function receive(message: HostMessage) {
    switch (message.type) {
        case "state":
            setState(message.state);
            break;
        case "content":
            content = message.content;
            contentEditor?.onContentChange(content);
            break;
        case "getContent": {
            try {
                const toSave = await contentEditor?.getContent();
                if (toSave) content = toSave.content;
                send({ type: "content", id: message.id, toSave });
            } catch (e) {
                // The page fails the save, which keeps the change and tries again.
                console.error("The note type failed to give its content", e);
                send({ type: "content", id: message.id, error: toMessage(e) });
            }
            break;
        }
        case "fileDownloaded": {
            const fileDownload = fileDownloads.get(message.id);
            fileDownloads.delete(message.id);
            if (message.error === undefined) fileDownload?.resolve();
            else fileDownload?.reject(new Error(message.error));
            break;
        }
        case "documentPrinted": {
            const documentPrint = documentPrints.get(message.id);
            documentPrints.delete(message.id);
            if (message.error === undefined) documentPrint?.resolve();
            else documentPrint?.reject(new Error(message.error));
            break;
        }
        case "downloaded":
            downloads.get(message.id)?.(message.installed);
            downloads.delete(message.id);
            break;
        case "optionSet": {
            const write = optionWrites.get(message.id);
            optionWrites.delete(message.id);
            if (message.error === undefined) write?.resolve();
            else write?.reject(new Error(message.error));
            break;
        }
        case "previewAction": {
            const actions = splitEditor?.props.current.previewActions ?? [];
            actions.find(({ title, disabled }) => title === message.title && !disabled)?.onClick();
            break;
        }
        case "draw":
            // Only the latest content is worth drawing.
            if (waitingDraw) send({ type: "drawn", id: waitingDraw.id });
            waitingDraw = message;
            void drawWaiting();
            break;
    }
}

/** Draws the content that waits, one draw at a time, as a note type can draw in the one document. */
async function drawWaiting() {
    if (isDrawing || !splitEditor) return;
    isDrawing = true;
    while (waitingDraw && splitEditor) {
        const { id, content: source } = waitingDraw;
        waitingDraw = undefined;
        const { props } = splitEditor;
        try {
            send({ type: "drawn", id, picture: await props.current.renderSvg(source) });
        } catch (e) {
            send({ type: "drawn", id, error: toMessage(e) });
        }
    }
    isDrawing = false;
}

function send(message: FrameMessage) {
    port?.postMessage(message);
}

function setState(changes: Partial<FrameState>) {
    state = { ...state, ...changes };
    if (changes.preview) {
        if (preview.url) URL.revokeObjectURL(preview.url);
        const { status, picture } = changes.preview;
        preview = { status, ...(picture && { url: URL.createObjectURL(picture) }) };
    }
    if (changes.themeFont) void registerFontFaces(changes.themeFont.faces);
    if (changes.colorScheme || changes.themeVariables !== undefined) {
        document.documentElement.style.colorScheme = state.colorScheme;
        themeStyle.textContent = `:root { ${state.themeVariables} }`;
    }
    for (const listener of listeners) listener();
}

/**
 * Registers the files of the font of the app in the document of the frame, which cannot load them,
 * and removes the ones registered before once the new ones are in, so no text falls back meanwhile.
 */
async function registerFontFaces(faces: ui.ThemeFontFace[]) {
    const generation = ++fontGeneration;
    const loaded = await Promise.all(faces.map(async ({ family, data, style, weight, stretch, unicodeRange }) => {
        try {
            const descriptors = Object.fromEntries(Object.entries({ style, weight, stretch, unicodeRange })
                .filter(([ , value ]) => value !== undefined));
            return await new FontFace(family, await data.arrayBuffer(), descriptors).load();
        } catch (e) {
            console.warn(`The font '${family}' could not be loaded in the plugin frame`, e);
            return null;
        }
    }));
    const added = loaded.filter((face) => face !== null);
    if (generation !== fontGeneration) return;
    for (const face of added) document.fonts.add(face);
    for (const face of fontFaces) document.fonts.delete(face);
    fontFaces = added;
}

/** Reads a part of what the page sent, and renders the component again when that part changes. */
function useFrameValue<T>(read: () => T) {
    const [ value, setValue ] = useState(read);
    useEffect(() => {
        const listener = () => setValue(read);
        listeners.add(listener);
        listener();
        return () => void listeners.delete(listener);
    }, []);
    return value;
}

/**
 * Renders the note type of the plugin. A component that throws is reported to the page, which
 * shows the error in place of the frame for that note, and is rendered again for the next note.
 */
function NoteTypeBoundary({ NoteType }: { NoteType: ui.PluginNoteType }) {
    const { noteId } = useNote();
    const noteIdRef = useRef(noteId);
    noteIdRef.current = noteId;
    const failedNoteIdRef = useRef<string | undefined>(undefined);
    const [ error, resetError ] = useErrorBoundary((e) => {
        failedNoteIdRef.current = noteIdRef.current;
        send({ type: "failed", message: toMessage(e), noteId: noteIdRef.current });
    });
    const isFailedNote = !!error && failedNoteIdRef.current === noteId;
    useEffect(() => {
        if (error && !isFailedNote) resetError();
    }, [ error, isFailedNote, resetError ]);
    useEffect(() => send({ type: "rendered" }), []);

    return error ? null : <NoteType />;
}

function useNote() {
    return useFrameValue(() => state.note);
}

function useColorScheme() {
    return useFrameValue(() => state.colorScheme);
}

function useLanguage() {
    return useFrameValue(() => state.language);
}

function useThemeColors() {
    return useFrameValue(() => state.themeColors);
}

function useThemeFont() {
    return useFrameValue(() => state.themeFont);
}

function useNotePreview() {
    return useFrameValue(() => preview);
}

function useResource(id: string): ui.PluginResource {
    const resource = useFrameValue(() => state.resources[id]);
    if (!resource) {
        throw new Error(`The manifest of the plugin declares no resource '${id}'.`);
    }

    return useMemo(() => ({
        ...resource,
        download() {
            const requestId = nextRequestId++;
            return new Promise<boolean>((resolve) => {
                downloads.set(requestId, resolve);
                send({ type: "download", id: requestId, resourceId: id });
            });
        }
    }), [ id, resource ]);
}

function useNoteContent(editor: ui.NoteContentEditor): ui.NoteContentHandle {
    const editorRef = useRef(editor);
    editorRef.current = editor;
    useEffect(() => {
        const registered: ui.NoteContentEditor = {
            onContentChange: (loaded) => editorRef.current.onContentChange(loaded),
            getContent: () => editorRef.current.getContent()
        };
        contentEditor = registered;
        // The content can arrive before the editor mounts, as while it waits for a resource.
        if (content !== undefined) registered.onContentChange(content);
        return () => {
            if (contentEditor === registered) contentEditor = undefined;
        };
    }, []);

    const readOnly = useFrameValue(() => state.readOnly);
    return useMemo(() => ({ scheduleSave: () => send({ type: "scheduleSave" }), readOnly }), [ readOnly ]);
}

function useLoadingSpinner(isLoading: boolean) {
    useEffect(() => {
        if (!isLoading) return;
        if (loadingCount++ === 0) send({ type: "loading", isLoading: true });
        return () => {
            if (--loadingCount === 0) send({ type: "loading", isLoading: false });
        };
    }, [ isLoading ]);
}

function downloadFile({ name, mime, data }: ui.DownloadedFile) {
    const id = nextRequestId++;
    return new Promise<void>((resolve, reject) => {
        fileDownloads.set(id, { resolve, reject });
        send({ type: "downloadFile", id, file: { name, mime, data } });
    });
}

function printDocument({ pages, pageSize }: ui.PrintedDocument) {
    const id = nextRequestId++;
    return new Promise<void>((resolve, reject) => {
        documentPrints.set(id, { resolve, reject });
        send({ type: "printDocument", id, document: { pages, pageSize } });
    });
}

function Button({ text, onClick, primary, disabled }: ui.ButtonProps) {
    return (
        <button type="button" className={primary ? "tn-button tn-button-primary" : "tn-button"} disabled={disabled} onClick={() => onClick()}>
            {text}
        </button>
    );
}

function ImageViewer({ src, alt }: ui.ImageViewerProps) {
    return <img className="tn-image-viewer" src={src} alt={alt} />;
}

/**
 * The split editor, of which the frame holds only what draws. The source editor, the samples,
 * the preview and the saving of the picture are in the page, which sends the content to draw and
 * shows the picture that comes back. The frame itself is not shown.
 */
function SvgSplitEditor(props: ui.SvgSplitEditorProps) {
    const propsRef = useRef(props);
    propsRef.current = props;

    const { placeholder, followsColorScheme } = props;
    // Compared by value, as a plugin can build the lists anew on each render.
    const samples = JSON.stringify(props.samples);
    const previewActions = JSON.stringify(props.previewActions?.map(({ icon, title, active, disabled }) => (
        { icon, title, active, disabled })));
    useEffect(() => {
        send({ type: "splitEditor", options: {
            placeholder, followsColorScheme,
            samples: samples && JSON.parse(samples),
            previewActions: previewActions && JSON.parse(previewActions)
        } });
    }, [ placeholder, followsColorScheme, samples, previewActions ]);

    const { liveSvg } = props;
    useEffect(() => {
        if (liveSvg === undefined) return;
        send({ type: "liveSvg", svg: liveSvg });
        return () => send({ type: "liveSvg" });
    }, [ liveSvg ]);

    useEffect(() => {
        const registered = { props: propsRef };
        splitEditor = registered;
        void drawWaiting();
        return () => {
            if (splitEditor === registered) splitEditor = undefined;
        };
    }, []);

    return null;
}

function usePluginOptions(scope: ui.PluginOptionScope): ui.PluginOptions {
    useEffect(() => send({ type: "watchOptions", scope }), [ scope ]);
    const values = useFrameValue(() => state.options?.[scope]);

    return useMemo(() => ({
        status: values ? "ready" : "loading",
        values: values ?? {},
        set(key: string, value: string) {
            const id = nextRequestId++;
            return new Promise<void>((resolve, reject) => {
                optionWrites.set(id, { resolve, reject });
                send({ type: "setOption", id, scope, key, value });
            });
        }
    }), [ scope, values ]);
}

/** The module that a sandboxed plugin imports as `@triliumnext/plugin-sdk/ui`. Its type keeps it complete. */
const frameUi: typeof ui = {
    ...ui, useNote, useNoteContent, useNotePreview, ImageViewer, useColorScheme, useLanguage, useThemeColors, useThemeFont, useResource,
    usePluginOptions, useLoadingSpinner, downloadFile, printDocument, SvgSplitEditor, Button
};

const BASE_STYLES = `
html, body { height: 100%; margin: 0; }
body { background: transparent; color: var(--main-text-color); }
.tn-button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 120px;
    box-shadow: 1px 1px 1px var(--cmd-button-shadow-color);
    border: unset;
    border-radius: 6px;
    padding: 4px 16px;
    background: var(--cmd-button-background-color);
    color: var(--cmd-button-text-color);
    font: inherit;
    cursor: pointer;
}
.tn-button:hover { background: var(--cmd-button-hover-background-color); color: var(--cmd-button-hover-text-color); }
.tn-button:disabled { opacity: var(--cmd-button-disabled-opacity); cursor: default; }
.tn-button:focus-visible { outline: 2px solid var(--input-focus-outline-color); }
.tn-image-viewer { display: block; width: 100%; height: 100%; object-fit: contain; }
`;
