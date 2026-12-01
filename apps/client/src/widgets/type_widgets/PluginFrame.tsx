import "./PluginFrame.css";

import type CodeMirror from "@triliumnext/codemirror";
import type { InstalledPlugin, PluginOptionScope } from "@triliumnext/commons";
import { NOTE_TYPE_IMAGE_ATTACHMENTS } from "@triliumnext/commons/src/lib/notes.js";
import { isBundledResource } from "@triliumnext/commons/src/lib/plugin_manifest.js";
import { isPluginOptionScope } from "@triliumnext/commons/src/lib/plugin_options.js";
import type { PluginOptions, PluginResource } from "@triliumnext/commons/src/lib/plugin_ui.js";
import type { ComponentChildren } from "preact";
import { lazy, Suspense } from "preact/compat";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";

import type { FrameInit, FrameMessage, FrameState, HostMessage, SplitEditorOptions } from "../../plugin_frame";
import { t } from "../../services/i18n";
import { PluginNoteContext, pluginUi } from "../../services/plugin_ui";
import { loadPluginScript } from "../../services/plugins";
import { useNoteLabel, useNoteProperty } from "../react/hooks/note";
import { useEffectiveReadOnly } from "../react/hooks/note_context";
import NoItems from "../react/NoItems";
import { resolveDisplayMode } from "./helpers/split_editor_mode";

/** The longest source, in characters, that is sent to the frame for its tokens on each change. */
const MAX_HIGHLIGHTED_LENGTH = 200_000;

/** How long a save waits for the frame to give the content, after which nothing is saved. */
const CONTENT_TIMEOUT = 30_000;

/** A failure of the plugin, on the note of the given ID or, without one, on every note. */
interface Failure {
    message: string;
    noteId?: string;
}

/**
 * Displays a note with the note type of a sandboxed plugin, which runs in a frame without an
 * origin: it has no session, reaches no server, and learns of the note only what this component
 * sends it. `plugin_frame.tsx` is the script of the frame, and the other end of the port.
 *
 * The frame is the whole note, or the preview of a split editor for a note type whose manifest
 * entry sets `editor` to `split`. It stays from one note to the next, as the component of a
 * plugin in the page does.
 */
export default function PluginFrame({ plugin }: { plugin: InstalledPlugin }) {
    const { note } = usePluginNote();
    const editor = plugin.manifest.noteTypes?.find((noteType) => noteType.mime === note.mime)?.editor;
    return editor === "split" ? <SplitEditorFrame plugin={plugin} /> : <NoteFrame plugin={plugin} />;
}

function usePluginNote() {
    const props = useContext(PluginNoteContext);
    if (!props) throw new Error("A plugin frame displays a note.");
    return props;
}

/** A frame that draws the whole note, and keeps the content that the page loads and saves. */
function NoteFrame({ plugin }: { plugin: InstalledPlugin }) {
    const frameRef = useRef<Frame | undefined>(undefined);

    // The content and its saving stay with the page: the frame is asked for what to save.
    const contentRef = useRef<string | undefined>(undefined);
    const contentRequests = useRef(new Map<number, (toSave: FrameMessage & { type: "content" }) => void>());
    const nextRequestId = useRef(0);
    const { scheduleSave, readOnly } = pluginUi.useNoteContent({
        onContentChange(content) {
            contentRef.current = content;
            frameRef.current?.post({ type: "content", content });
        },
        getContent() {
            const frame = frameRef.current;
            if (!frame?.isConnected) return undefined;
            const id = nextRequestId.current++;
            return new Promise((resolve) => {
                const timer = setTimeout(() => settle(undefined), CONTENT_TIMEOUT);
                const settle = (answer: (FrameMessage & { type: "content" }) | undefined) => {
                    clearTimeout(timer);
                    contentRequests.current.delete(id);
                    resolve(answer?.toSave);
                };
                contentRequests.current.set(id, settle);
                frame.post({ type: "getContent", id });
            });
        }
    });
    const scheduleSaveRef = useRef(scheduleSave);
    scheduleSaveRef.current = scheduleSave;

    const frame = useFrame(plugin, readOnly, useCallback((message: FrameMessage) => {
        if (message.type === "scheduleSave") scheduleSaveRef.current();
        if (message.type === "content") contentRequests.current.get(message.id)?.(message);
    }, []));
    frameRef.current = frame;
    useEffect(() => {
        if (frame.isConnected && contentRef.current !== undefined) frame.post({ type: "content", content: contentRef.current });
    }, [ frame.isConnected ]);

    return frame.element;
}

// Loaded on demand, as the split editor brings in the code editor.
const LazySvgSplitEditor = lazy(() => import("./helpers/SvgSplitEditor"));

/**
 * A frame that is the preview of a split editor. The source editor, the samples and the saving of
 * the content and of the picture are the page's own: the frame is sent the content to draw, and
 * answers with the picture.
 */
function SplitEditorFrame({ plugin }: { plugin: InstalledPlugin }) {
    const props = usePluginNote();
    const { note, noteContext } = props;
    const readOnly = useEffectiveReadOnly(note, noteContext);
    const [ options, setOptions ] = useState<SplitEditorOptions>({});
    const optionsRef = useRef(options);
    optionsRef.current = options;

    type Draw = { content: string, resolve: (picture: string) => void, reject: (error: Error) => void };
    const draws = useRef(new Map<number, Draw>());
    const nextDrawId = useRef(0);
    // The latest content asked for while the frame could not draw it.
    const waitingDraw = useRef<Draw | undefined>(undefined);

    // The tokens asked for last, which are the only ones for the document as it is.
    const [ editor, setEditor ] = useState<CodeMirror | null>(null);
    const editorRef = useRef(editor);
    editorRef.current = editor;
    const tokensRequest = useRef(0);

    const frame = useFrame(plugin, readOnly, useCallback((message: FrameMessage) => {
        if (message.type === "splitEditor") setOptions(message.options);
        if (message.type === "tokens" && message.id === tokensRequest.current) editorRef.current?.setTokenRanges(message.ranges);
        if (message.type === "drawn") {
            const draw = draws.current.get(message.id);
            draws.current.delete(message.id);
            if (message.error !== undefined) draw?.reject(new Error(message.error));
            else draw?.resolve(message.picture ?? "");
        }
    }, []));

    // A frame that is not shown has no layout, and a note type can need one to measure what it draws.
    const [ displayMode ] = useNoteLabel(note, "displayMode");
    const canDraw = frame.isConnected && resolveDisplayMode(displayMode, readOnly) !== "source";
    const canDrawRef = useRef(canDraw);
    canDrawRef.current = canDraw;
    const { post } = frame;
    const sendDraw = useCallback((draw: Draw) => {
        const id = nextDrawId.current++;
        draws.current.set(id, draw);
        post({ type: "draw", id, content: draw.content });
    }, [ post ]);
    useEffect(() => {
        if (canDraw && waitingDraw.current) {
            sendDraw(waitingDraw.current);
            waitingDraw.current = undefined;
        }
    }, [ canDraw, sendDraw ]);

    // The tokenizer of the plugin runs in the frame, which is asked for the tokens of each
    // version of the source. A long source is left without colors, as each version is sent whole.
    const { highlights } = options;
    useEffect(() => {
        if (!editor || !frame.isConnected || !highlights) return;
        const request = () => {
            const text = editor.getText();
            const id = ++tokensRequest.current;
            if (text.length > MAX_HIGHLIGHTED_LENGTH) editor.setTokenRanges(null);
            else post({ type: "tokenize", id, text });
        };
        request();
        const stop = editor.addUpdateListener((update) => {
            if (update.docChanged) request();
        });
        return () => {
            stop();
            tokensRequest.current++;
            editor.setTokenRanges(null);
        };
    }, [ editor, frame.isConnected, highlights, post ]);

    const renderSvg = useCallback(async (content: string) => {
        const picture = await new Promise<string>((resolve, reject) => {
            const draw = { content, resolve, reject };
            if (canDrawRef.current) {
                sendDraw(draw);
            } else {
                // Replaced by this one, which the editor now waits for in its place.
                waitingDraw.current?.resolve("");
                waitingDraw.current = draw;
            }
        });
        // Done here, not by the editor: the code editor keeps the callback that it was first
        // given, which is from before the frame said how its picture is colored.
        if (!optionsRef.current.followsColorScheme) return picture;
        const { themeCurrentColor } = await import("./helpers/SvgSplitEditor");
        return themeCurrentColor(picture);
    }, [ sendDraw ]);

    return (
        <Suspense fallback={null}>
            <LazySvgSplitEditor
                {...props}
                attachmentTitle={NOTE_TYPE_IMAGE_ATTACHMENTS.plugin}
                noteType="plugin"
                renderSvg={renderSvg}
                preview={frame.element}
                previewAlwaysMounted
                editorRef={setEditor}
                placeholder={options.placeholder}
                samples={options.samples}
            />
        </Suspense>
    );
}

/** The frame of a plugin, as the component that places it uses it. */
interface Frame {
    /** The frame, or the failure of the plugin in its place. */
    element: ComponentChildren;
    /** Whether the frame has loaded and has been given the port, so that {@link post} reaches it. */
    isConnected: boolean;
    post(message: HostMessage): void;
}

/**
 * Creates the frame of a plugin, tells it what every note type knows (the note, the theme, the
 * language, its resources and the saved picture) and handles its downloads and failures.
 *
 * @param readOnly whether the note is read-only, which the caller knows by its own means.
 * @param onMessage receives each message of the frame. It must not change between renders.
 */
function useFrame(plugin: InstalledPlugin, readOnly: boolean, onMessage: (message: FrameMessage) => void): Frame {
    const { note } = usePluginNote();
    const { manifest } = plugin;

    const portRef = useRef<MessagePort | undefined>(undefined);
    const post = useCallback((message: HostMessage) => portRef.current?.postMessage(message), []);
    const [ isConnected, setConnected ] = useState(false);
    const [ failure, setFailure ] = useState<Failure>();
    const [ frameDocument, setFrameDocument ] = useState<{ html: string, script: string }>();

    useEffect(() => {
        let stale = false;
        setFrameDocument(undefined);
        setFailure(undefined);
        Promise.all([ import("virtual:plugin-frame"), loadPluginScript(plugin) ]).then(([ runtime, script ]) => {
            if (!stale) setFrameDocument({ html: buildFrameDocument(runtime.default, getResourceRoots(plugin)), script });
        }).catch((e) => {
            if (!stale) setFailure({ message: e instanceof Error ? e.message : String(e) });
        });
        return () => {
            stale = true;
            portRef.current?.close();
            portRef.current = undefined;
            setConnected(false);
        };
    }, [ plugin ]);

    // What the frame is told at its start, and again whenever a part of it changes.
    const stateRef = useRef<Partial<FrameState>>({});
    function useFrameState<K extends keyof FrameState>(key: K, value: FrameState[K]) {
        stateRef.current[key] = value;
        useEffect(() => {
            post({ type: "state", state: { [key]: value } });
        }, [ key, value ]);
    }

    const title = useNoteProperty(note, "title");
    useFrameState("note", useMemo(() => ({ noteId: note.noteId, title: note.title, type: note.type, mime: note.mime }), [ note, title ]));
    const colorScheme = pluginUi.useColorScheme();
    useFrameState("colorScheme", colorScheme);
    useFrameState("themeVariables", useMemo(() => readThemeVariables(), [ colorScheme ]));
    useFrameState("language", pluginUi.useLanguage());
    useFrameState("readOnly", readOnly);
    useFrameState("preview", usePreviewPicture());

    const resourceHandles = useRef(new Map<string, PluginResource>());
    const [ resources, setResources ] = useState<FrameState["resources"]>(() => Object.fromEntries(
        (manifest.resources ?? []).map((resource) => [
            resource.id, { status: "checking", size: isBundledResource(resource) ? 0 : resource.size }
        ])));
    const reportResource = useCallback((id: string, resource: PluginResource) => {
        resourceHandles.current.set(id, resource);
        setResources((known) => ({ ...known, [id]: { status: resource.status, url: resource.url, size: resource.size } }));
    }, []);
    useFrameState("resources", resources);

    // The scopes of options that the plugin reads, which are fetched only once it asks.
    const [ optionScopes, setOptionScopes ] = useState<PluginOptionScope[]>([]);
    const optionHandles = useRef(new Map<PluginOptionScope, PluginOptions>());
    const [ options, setOptions ] = useState<FrameState["options"]>({});
    const reportOptions = useCallback((scope: PluginOptionScope, handle: PluginOptions) => {
        optionHandles.current.set(scope, handle);
        const values = handle.status === "ready" ? handle.values : undefined;
        setOptions((known) => ({ ...known, [scope]: values }));
    }, []);
    useFrameState("options", options);

    const receive = useCallback(async (message: FrameMessage) => {
        switch (message.type) {
            case "watchOptions":
                if (!isPluginOptionScope(message.scope)) break;
                setOptionScopes((known) => (
                    known.includes(message.scope) ? known : [ ...known, message.scope ]));
                break;
            case "setOption": {
                const { id, scope, key, value } = message;
                const handle = isPluginOptionScope(scope) ? optionHandles.current.get(scope) : null;
                try {
                    if (!handle) throw new Error(`No options are read in the scope '${scope}'.`);
                    await handle.set(key, value);
                    post({ type: "optionSet", id });
                } catch (e) {
                    const error = e instanceof Error ? e.message : String(e);
                    post({ type: "optionSet", id, error });
                }
                break;
            }
            case "failed":
                console.error(`The sandboxed plugin '${manifest.id}' failed`, message.message);
                setFailure({ message: message.message, noteId: message.noteId });
                break;
            case "download": {
                const installed = await resourceHandles.current.get(message.resourceId)?.download() ?? false;
                post({ type: "downloaded", id: message.id, installed });
                break;
            }
            default:
                onMessage(message);
        }
    }, [ manifest.id, post, onMessage ]);

    const onLoad = useCallback((event: Event) => {
        // The document of the frame loads once. A second load means that it went elsewhere.
        if (portRef.current) {
            portRef.current.close();
            portRef.current = undefined;
            setConnected(false);
            setFrameDocument(undefined);
            setFailure({ message: t("plugins.frame-left") });
            return;
        }

        const pluginWindow = (event.currentTarget as HTMLIFrameElement).contentWindow?.[0];
        if (!frameDocument || !pluginWindow) return;
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = ({ data }: MessageEvent<FrameMessage>) => void receive(data);
        portRef.current = port1;
        const init: FrameInit = { type: "init", script: frameDocument.script, mime: note.mime, state: stateRef.current as FrameState };
        // The frame has no origin to name. The window is the one this component created.
        pluginWindow.postMessage(init, "*", [ port2 ]);
        setConnected(true);
    }, [ frameDocument, note.mime, receive ]);

    // The component of the plugin is rendered again for the next note, so its failure goes with the note.
    useEffect(() => setFailure((known) => (known?.noteId === undefined ? known : undefined)), [ note.noteId ]);

    const isFailureShown = !!failure && (failure.noteId === undefined || failure.noteId === note.noteId);
    const element = (
        <>
            {(manifest.resources ?? []).map(({ id }) => <ResourceLink key={id} id={id} report={reportResource} />)}
            {optionScopes.map((scope) => (
                <OptionsLink key={scope} scope={scope} report={reportOptions} />
            ))}
            {isFailureShown && <NoItems icon="bx bx-error" text={t("plugins.note-type-error", { mime: note.mime, message: failure.message })} />}
            {frameDocument && (
                <iframe
                    className="plugin-frame"
                    title={manifest.name}
                    sandbox={FRAME_SANDBOX}
                    srcdoc={frameDocument.html}
                    hidden={isFailureShown}
                    onLoad={onLoad}
                />
            )}
        </>
    );
    return useMemo(() => ({ element, isConnected, post }), [ element, isConnected, post ]);
}

/** What a plugin frame can do beyond showing a page: run scripts, and save a file that the user asks for. */
const FRAME_SANDBOX = "allow-scripts allow-downloads";

/** Follows one resource of the manifest, which the frame cannot ask the server about itself. */
function ResourceLink({ id, report }: { id: string, report: (id: string, resource: PluginResource) => void }) {
    const resource = pluginUi.useResource(id);
    useEffect(() => report(id, resource), [ id, resource, report ]);
    return null;
}

/**
 * Follows the options of the plugin in one scope, which the frame cannot read or write itself.
 * They are the options of the plugin of the note, so a frame reaches no other plugin's.
 */
function OptionsLink({ scope, report }: {
    scope: PluginOptionScope,
    report: (scope: PluginOptionScope, handle: PluginOptions) => void
}) {
    const handle = pluginUi.usePluginOptions(scope);
    useEffect(() => report(scope, handle), [ scope, handle, report ]);
    return null;
}

/** The picture that the note saved, read here since its address needs the session, which the frame lacks. */
function usePreviewPicture() {
    const { status, url } = pluginUi.useNotePreview();
    const [ preview, setPreview ] = useState<FrameState["preview"]>({ status: "checking" });
    useEffect(() => {
        if (status !== "saved" || !url) {
            setPreview({ status: status === "saved" ? "missing" : status });
            return;
        }

        let stale = false;
        fetch(url).then((response) => (response.ok ? response.blob() : Promise.reject(new Error(response.statusText))))
            .then((picture) => !stale && setPreview({ status: "saved", picture }))
            .catch(() => !stale && setPreview({ status: "missing" }));
        return () => {
            stale = true;
        };
    }, [ status, url ]);
    return preview;
}

/** The addresses under which the files of the plugin's resources are served, which the plugin can frame. */
function getResourceRoots({ manifest }: InstalledPlugin) {
    return (manifest.resources ?? []).map(({ id }) => new URL(`api/plugins/${manifest.id}/resources/${id}/`, document.baseURI).href);
}

/**
 * The document of a plugin frame: a frame that only holds a policy, around the frame that runs
 * `runtime`. The policy allows no request but for the pages under `resourceRoots`, and the inner
 * frame inherits it. As the policy of its parent, it also stops the inner frame from loading
 * another page in its own place, which no policy of the inner frame itself could.
 */
export function buildFrameDocument(runtime: string, resourceRoots: string[]) {
    const policy = [
        "default-src 'none'",
        "script-src 'unsafe-inline' blob:",
        "style-src 'unsafe-inline'",
        "img-src blob: data:",
        `frame-src ${resourceRoots.length ? resourceRoots.join(" ") : "'none'"}`,
        "form-action 'none'",
        "base-uri 'none'"
    ].join("; ");
    // Neither sequence ends or hides a script element once it is written this way, and both mean the same to JavaScript.
    const script = runtime.replaceAll("</script", "<\\/script").replaceAll("<!--", "<\\!--");
    const inner = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script>${script}</script></body></html>`;
    return "<!DOCTYPE html><html><head><meta charset=\"utf-8\">"
        + `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(policy)}">`
        + "<style>html, body, iframe { display: block; width: 100%; height: 100%; margin: 0; border: 0; }</style></head>"
        + `<body><iframe sandbox="${FRAME_SANDBOX}" srcdoc="${escapeAttribute(inner)}"></iframe></body></html>`;
}

function escapeAttribute(value: string) {
    return value.replaceAll("&", "&amp;").replaceAll("\"", "&quot;");
}

/** The names of the custom properties that the stylesheets of the app declare, which do not change with the theme. */
let themeVariableNames: string[] | undefined;

/**
 * The custom properties of the theme with their values of the moment, and the font of the app, as
 * CSS declarations for the root of the frame, which loads no stylesheet of the app.
 */
export function readThemeVariables() {
    themeVariableNames ??= findCustomProperties();
    const style = getComputedStyle(document.body);
    const declarations = [ `font-family: ${style.fontFamily}`, `font-size: ${style.fontSize}` ];
    for (const name of themeVariableNames) {
        const value = style.getPropertyValue(name).trim();
        if (value) declarations.push(`${name}: ${value}`);
    }
    return declarations.join("; ");
}

function findCustomProperties() {
    const names = new Set<string>();
    const visit = (rules: CSSRuleList) => {
        for (const rule of rules) {
            const { style, cssRules } = rule as Partial<CSSStyleRule>;
            for (let i = 0; i < (style?.length ?? 0); i++) {
                const name = style?.item(i) ?? "";
                // The text editor declares hundreds of its own, which mean nothing outside it.
                if (name.startsWith("--") && !name.startsWith("--ck-")) names.add(name);
            }
            if (cssRules) visit(cssRules);
        }
    };
    for (const sheet of document.styleSheets) {
        try {
            visit(sheet.cssRules);
        } catch {
            // The rules of a stylesheet from another origin cannot be read.
        }
    }
    return [ ...names ];
}
