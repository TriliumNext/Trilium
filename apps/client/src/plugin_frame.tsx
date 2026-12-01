/**
 * @module
 * The script of the sandboxed frame that a script of a plugin runs in. The page says which script
 * in its first message ({@link FrameInit}), and each frame runs one.
 *
 * For the entry script, which displays a note, it is the other implementation of
 * `@triliumnext/plugin-sdk/ui`, next to `services/plugin_ui.tsx`: the plugin calls the same hooks,
 * and here they talk to the page over a message port, as the frame has no origin and reaches
 * nothing of Trilium itself. `PluginFrame.tsx` is the page's end of the port.
 *
 * For a `highlight` script it answers each source that the page sends with its tokens, and gives
 * the script nothing else: no UI runtime, no note and no theme. `services/plugin_sandbox.ts` is
 * the page's end.
 *
 * The `plugin-frame` Vite plugin builds this file into one script, which the page writes into the
 * document of the frame, so it must import nothing of the app.
 */

import { PLUGIN_RUNTIME_GLOBAL } from "@triliumnext/commons/src/lib/plugin_manifest.js";
import * as ui from "@triliumnext/commons/src/lib/plugin_ui.js";
import { render } from "preact";
import { useEffect, useErrorBoundary, useMemo, useRef, useState } from "preact/hooks";
import * as jsxRuntime from "preact/jsx-runtime";

import { type TokenRange, tokenize } from "./plugin_frame_tokens.js";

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
}

/**
 * The first message, which the page posts to the window of the frame with the port to talk over.
 * `entry` names what the script is for, and so what the frame does with it.
 */
export type FrameInit = ViewInit | HighlightInit;

interface ViewInit {
    type: "init";
    entry: "view";
    /** The entry script of the plugin. */
    script: string;
    /** The MIME type of the note type to display. */
    mime: string;
    state: FrameState;
}

interface HighlightInit {
    type: "init";
    entry: "highlight";
    /** The script that the `highlight` of a note type names, whose default export is a `SyntaxTokenizer`. */
    script: string;
}

/** What the page asks of a frame that runs a `highlight` script: the tokens of a source. */
export interface HighlightRequest {
    type: "tokenize";
    id: number;
    text: string;
}

/** The tokens of a {@link HighlightRequest}, or that the script could not be loaded. */
export type HighlightAnswer =
    | { type: "tokens", id: number, ranges: TokenRange[] }
    | { type: "failed", message: string };

export type HostMessage =
    | { type: "state", state: Partial<FrameState> }
    /** The content of the note, once it loads and each time it changes elsewhere. */
    | { type: "content", content: string }
    | { type: "getContent", id: number }
    | { type: "downloaded", id: number, installed: boolean }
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
    | { type: "content", id: number, toSave?: ui.NoteContentToSave }
    | { type: "download", id: number, resourceId: string }
    /** Asks the page to read the options of the plugin in a scope, and to keep them up to date. */
    | { type: "watchOptions", scope: ui.PluginOptionScope }
    | { type: "setOption", id: number, scope: ui.PluginOptionScope, key: string, value: string }
    | { type: "splitEditor", options: SplitEditorOptions }
    /**
     * The picture that the split editor drew, as SVG markup, or why it could not. Neither is
     * given for a draw that a newer one replaced before it started.
     */
    | { type: "drawn", id: number, picture?: string, error?: string };

/** Whether the page has said what this frame runs, which it says once. */
let isStarted = false;
let port: MessagePort | undefined;
let state: FrameState;
/** The picture of {@link FrameState.preview} under an address of the frame's own. */
let preview: ui.NotePreview = { status: "checking" };
const listeners = new Set<() => void>();

/** The content of the note as the page last sent it or the editor last saved it. */
let content: string | undefined;
let contentEditor: ui.NoteContentEditor | undefined;

/** The split editor that the plugin renders, with the element that it draws into. */
let splitEditor: { props: { current: ui.SvgSplitEditorProps }, element: HTMLElement } | undefined;
/** The draw that waits for the split editor to render, or for the draw before it. */
let waitingDraw: (HostMessage & { type: "draw" }) | undefined;
let isDrawing = false;

let nextRequestId = 0;
const downloads = new Map<number, (installed: boolean) => void>();
const optionWrites = new Map<number, { resolve(): void, reject(error: Error): void }>();

const themeStyle = document.createElement("style");

addEventListener("message", (event: MessageEvent<FrameInit>) => {
    // The page is two frames up: the frame in between only holds the policy of this one.
    if (isStarted || event.source !== parent.parent || event.data?.type !== "init" || !event.ports[0]) return;
    isStarted = true;
    if (event.data.entry === "highlight") void startHighlighter(event.data, event.ports[0]);
    else void start(event.data, event.ports[0]);
});

/**
 * Runs a `highlight` script, which only turns the sources that the page sends into tokens. The
 * port holds the requests that arrive while the script loads.
 */
async function startHighlighter(init: HighlightInit, hostPort: MessagePort) {
    const answer = (message: HighlightAnswer) => hostPort.postMessage(message);
    let tokenizer: ui.SyntaxTokenizer;
    try {
        tokenizer = (await importScript<ui.PluginHighlightModule>(init.script)).default;
        if (typeof tokenizer?.token !== "function") {
            throw new Error("The highlight script has no tokenizer as its default export.");
        }
    } catch (e) {
        answer({ type: "failed", message: toMessage(e) });
        return;
    }

    hostPort.onmessage = ({ data }: MessageEvent<HighlightRequest>) => {
        let ranges: TokenRange[] = [];
        try {
            ranges = tokenize(data.text, tokenizer);
        } catch (e) {
            console.error("The plugin failed to highlight a source", e);
        }
        answer({ type: "tokens", id: data.id, ranges });
    };
}

/** Imports a script of the plugin from its text, as the frame can load nothing by an address of Trilium. */
async function importScript<T>(script: string) {
    const url = URL.createObjectURL(new Blob([ script ], { type: "text/javascript" }));
    try {
        return await import(/* @vite-ignore */ url) as T;
    } finally {
        URL.revokeObjectURL(url);
    }
}

async function start(init: ViewInit, hostPort: MessagePort) {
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
            let toSave: ui.NoteContentToSave | undefined;
            try {
                toSave = await contentEditor?.getContent();
            } catch (e) {
                console.error("The note type failed to give its content", e);
            }
            if (toSave) content = toSave.content;
            send({ type: "content", id: message.id, toSave });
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

/** Draws the content that waits, one draw at a time, as they share the element that they draw into. */
async function drawWaiting() {
    if (isDrawing || !splitEditor) return;
    isDrawing = true;
    while (waitingDraw && splitEditor) {
        const { id, content: source } = waitingDraw;
        waitingDraw = undefined;
        const { props, element } = splitEditor;
        try {
            let picture: string;
            if (props.current.renderPreview) {
                await props.current.renderPreview(element, source);
                const drawn = element.querySelector("svg");
                picture = drawn ? new XMLSerializer().serializeToString(drawn) : "";
            } else {
                picture = await props.current.renderSvg?.(source) ?? "";
                element.innerHTML = picture;
            }
            send({ type: "drawn", id, picture });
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
    if (changes.colorScheme || changes.themeVariables !== undefined) {
        document.documentElement.style.colorScheme = state.colorScheme;
        themeStyle.textContent = `:root { ${state.themeVariables} }`;
    }
    for (const listener of listeners) listener();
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

    return error ? null : <NoteType />;
}

function toMessage(e: unknown) {
    return e instanceof Error ? e.message : String(e);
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
 * The preview of the split editor, which fills the frame. The source editor, the samples and the
 * saving of the picture are in the page, which sends the content to draw.
 */
function SvgSplitEditor(props: ui.SvgSplitEditorProps) {
    const propsRef = useRef(props);
    propsRef.current = props;
    const elementRef = useRef<HTMLDivElement>(null);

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

    useEffect(() => {
        if (!elementRef.current) return;
        const registered = { props: propsRef, element: elementRef.current };
        splitEditor = registered;
        void drawWaiting();
        return () => {
            if (splitEditor === registered) splitEditor = undefined;
        };
    }, []);

    return <div className="tn-split-preview" ref={elementRef} />;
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
    ...ui, useNote, useNoteContent, useNotePreview, ImageViewer, useColorScheme, useLanguage, useResource,
    usePluginOptions, SvgSplitEditor, Button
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
.tn-split-preview { width: 100%; height: 100%; }
.tn-split-preview > svg { display: block; width: 100%; height: 100%; }
`;
