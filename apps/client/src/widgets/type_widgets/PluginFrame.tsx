import "./PluginFrame.css";

import type CodeMirror from "@triliumnext/codemirror";
import type { InstalledPlugin, PluginOptionScope } from "@triliumnext/commons";
import { NOTE_TYPE_IMAGE_ATTACHMENTS } from "@triliumnext/commons/src/lib/notes.js";
import { hasPluginPermission, isBundledResource, PLUGIN_ICON_PATTERN } from "@triliumnext/commons/src/lib/plugin_manifest.js";
import { isPluginOptionScope } from "@triliumnext/commons/src/lib/plugin_options.js";
import type { PluginOptions, PluginResource, ThemeColors, ThemeFont } from "@triliumnext/commons/src/lib/plugin_ui.js";
import type { ComponentChildren } from "preact";
import { lazy, Suspense } from "preact/compat";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";

import type { FrameInit, FrameMessage, FrameState, HostMessage, SplitEditorOptions } from "../../plugins/frame/plugin_frame";
import { readInterfaceFont } from "../../services/custom_fonts";
import { onFontChange } from "../../services/font";
import { t } from "../../services/i18n";
import { buildFrameDocument, FRAME_ALLOW, FRAME_SANDBOX, usePluginHighlighting } from "../../plugins/plugin_sandbox";
import {
    downloadPluginFile, PluginNoteContext, useLanguage, useNoteContent, useNotePreview, usePluginOptions, useResource
} from "../../plugins/plugin_host";
import { loadPluginScript } from "../../plugins/plugins";
import { useNoteProperty } from "../react/hooks/note";
import { useTriliumEvent } from "../react/hooks/events";
import { useEffectiveReadOnly } from "../react/hooks/note_context";
import { useColorScheme } from "../react/hooks/options";
import NoItems from "../react/NoItems";
import { OverlayControlButton } from "../react/OverlayControlGroup";

/** How long a save waits for the frame to give the content, after which nothing is saved. */
const CONTENT_TIMEOUT = 30_000;

/** A failure of the plugin, on the note of the given ID or, without one, on every note. */
interface Failure {
    message: string;
    noteId?: string;
}

/**
 * Displays a note with the note type of a plugin, which runs in a frame without an
 * origin: it has no session, reaches no server, and learns of the note only what this component
 * sends it. `plugins/frame/plugin_frame.tsx` is the script of the frame, and the other end of the port.
 *
 * The frame is the whole note, or it only draws the pictures of a split editor, unseen, for a
 * note type whose manifest entry sets `editor` to `split`. It stays from one note to the next
 * of the same MIME type, as a built-in type widget does.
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
    const { scheduleSave, readOnly } = useNoteContent({
        onContentChange(content) {
            contentRef.current = content;
            frameRef.current?.post({ type: "content", content });
        },
        getContent() {
            const frame = frameRef.current;
            if (!frame?.isConnected) return undefined;
            const id = nextRequestId.current++;
            // A save that fails keeps the change and is tried again, where one that resolves
            // without content ends with nothing written.
            return new Promise((resolve, reject) => {
                const timer = setTimeout(() => settle(undefined), CONTENT_TIMEOUT);
                const settle = (answer: (FrameMessage & { type: "content" }) | undefined) => {
                    clearTimeout(timer);
                    contentRequests.current.delete(id);
                    if (!answer) reject(new Error("The plugin did not give the content of the note in time."));
                    else if (answer.error !== undefined) reject(new Error(answer.error));
                    else resolve(answer.toSave);
                };
                contentRequests.current.set(id, settle);
                frame.post({ type: "getContent", id });
            });
        }
    });
    const scheduleSaveRef = useRef(scheduleSave);
    scheduleSaveRef.current = scheduleSave;
    const [ isLoading, setLoading ] = useState(false);
    const [ isRendered, setRendered ] = useState(false);

    const frame = useFrame(plugin, readOnly, useCallback((message: FrameMessage) => {
        if (message.type === "scheduleSave") scheduleSaveRef.current();
        if (message.type === "loading") setLoading(message.isLoading === true);
        if (message.type === "rendered") setRendered(true);
        if (message.type === "content") contentRequests.current.get(message.id)?.(message);
    }, []));
    frameRef.current = frame;
    useEffect(() => {
        if (frame.isConnected && contentRef.current !== undefined) frame.post({ type: "content", content: contentRef.current });
    }, [ frame.isConnected ]);

    const { restart } = frame;
    const retry = useCallback(() => {
        setLoading(false);
        setRendered(false);
        restart();
    }, [ restart ]);

    const isShownLoading = (isLoading || !isRendered) && !frame.failure;
    usePluginLoadState(isShownLoading, retry);

    return (
        <div className={`plugin-note-frame ${isShownLoading ? "loading" : ""}`}>
            {frame.failure}
            {frame.element}
        </div>
    );
}

/**
 * Shows the note as loading in the note detail, with the overlay of every note type, while the
 * frame has not rendered the note type yet or the plugin asks for it. `retry` is what the
 * overlay's Retry button calls once the loading stalls.
 */
function usePluginLoadState(isLoading: boolean, retry: () => void) {
    const { note: { noteId }, noteContext, isVisible } = usePluginNote();
    const isPublished = isLoading && isVisible !== false;
    useEffect(() => {
        if (!noteContext || !isPublished) return;
        noteContext.setContextData("typeWidgetLoading", { noteId, isLoading: true, retry });
        return () => noteContext.setContextData("typeWidgetLoading", { noteId, isLoading: false });
    }, [ noteContext, noteId, isPublished, retry ]);
}

// Loaded on demand, as the split editor brings in the code editor.
const LazySvgSplitEditor = lazy(() => import("./helpers/SvgSplitEditor"));

/**
 * A frame that draws the pictures of a split editor. The source editor, the samples, the preview
 * with its zoom and the saving of the content and of the picture are the page's own: the frame is
 * sent the content to draw and answers with the picture, which the page shows as an image. The
 * frame itself is kept off screen, with a size, as a note type can need a layout to measure what
 * it draws.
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

    const [ editor, setEditor ] = useState<CodeMirror | null>(null);
    usePluginHighlighting(editor, note.mime);

    // The picture of the moment, colored as the one that is drawn. The latest one wins.
    const [ liveSvg, setLiveSvg ] = useState<string>();
    const latestLive = useRef(0);
    const showLive = useCallback(async (svg: string | undefined) => {
        const id = ++latestLive.current;
        let shown = svg;
        if (svg !== undefined && optionsRef.current.followsColorScheme) {
            shown = (await import("./helpers/SvgSplitEditor")).themeCurrentColor(svg);
        }
        if (id === latestLive.current) setLiveSvg(shown);
    }, []);
    // It belongs to the note that it was drawn for.
    useEffect(() => void showLive(undefined), [ note.noteId, showLive ]);

    const frame = useFrame(plugin, readOnly, useCallback((message: FrameMessage) => {
        if (message.type === "splitEditor") setOptions(message.options);
        if (message.type === "liveSvg") void showLive(typeof message.svg === "string" ? message.svg : undefined);
        if (message.type === "drawn") {
            const draw = draws.current.get(message.id);
            draws.current.delete(message.id);
            if (message.error !== undefined) draw?.reject(new Error(message.error));
            else draw?.resolve(message.picture ?? "");
        }
    }, []));

    const canDraw = frame.isConnected;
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

    // The buttons of the plugin are drawn here, with the other controls of the preview. Only the known members of what the frame sent reach a button.
    const previewControls = useMemo(() => {
        const actions = (options.previewActions ?? []).filter(({ icon, title }) => (
            typeof title === "string" && typeof icon === "string" && PLUGIN_ICON_PATTERN.test(icon)));
        if (!actions.length) return undefined;
        return actions.map(({ icon, title, active, disabled }) => (
            <OverlayControlButton
                key={title} icon={icon} title={title} active={active === true} disabled={disabled === true}
                onClick={() => post({ type: "previewAction", title })}
            />
        ));
    }, [ options.previewActions, post ]);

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
        <>
            <div className="plugin-frame-stage" aria-hidden="true">{frame.element}</div>
            {frame.failure ?? (
                <Suspense fallback={null}>
                    <LazySvgSplitEditor
                        {...props}
                        attachmentTitle={NOTE_TYPE_IMAGE_ATTACHMENTS.plugin}
                        noteType="plugin"
                        renderSvg={renderSvg}
                        liveSvg={liveSvg}
                        pictureAsImage
                        previewControls={previewControls}
                        editorRef={setEditor}
                        placeholder={options.placeholder}
                        samples={options.samples}
                    />
                </Suspense>
            )}
        </>
    );
}

/** The frame of a plugin, as the component that places it uses it. */
interface Frame {
    /** The frame, which is hidden while {@link failure} is shown. */
    element: ComponentChildren;
    /** Why the plugin failed on the note on display, to show in place of the frame. */
    failure: ComponentChildren;
    /** Whether the frame has loaded and has been given the port, so that {@link post} reaches it. */
    isConnected: boolean;
    post(message: HostMessage): void;
    /** Replaces the frame with a new one, which loads the plugin from the start. */
    restart(): void;
}

/**
 * Creates the frame of a plugin, tells it what every note type knows (the note, the theme, the
 * language, its resources and the saved picture) and handles its downloads and failures.
 *
 * @param readOnly whether the note is read-only, which the caller knows by its own means.
 * @param onMessage receives each message of the frame. It must not change between renders.
 */
function useFrame(plugin: InstalledPlugin, readOnly: boolean, onMessage: (message: FrameMessage) => void): Frame {
    const { note, noteContext } = usePluginNote();
    const { manifest } = plugin;

    const portRef = useRef<MessagePort | undefined>(undefined);
    const post = useCallback((message: HostMessage) => portRef.current?.postMessage(message), []);
    const [ isConnected, setConnected ] = useState(false);
    const [ failure, setFailure ] = useState<Failure>();
    const [ frameDocument, setFrameDocument ] = useState<{ html: string, script: string }>();
    const [ generation, setGeneration ] = useState(0);
    const restart = useCallback(() => setGeneration((known) => known + 1), []);

    useEffect(() => {
        let stale = false;
        setFrameDocument(undefined);
        setFailure(undefined);
        Promise.all([ import("virtual:plugin-frame"), loadPluginScript(plugin) ]).then(([ runtime, script ]) => {
            if (!stale) setFrameDocument({ html: buildFrameDocument(runtime.default, getResourceRoots(plugin), {
                network: hasPluginPermission(manifest, "network")
            }), script });
        }).catch((e) => {
            if (!stale) setFailure({ message: e instanceof Error ? e.message : String(e) });
        });
        return () => {
            stale = true;
            portRef.current?.close();
            portRef.current = undefined;
            setConnected(false);
        };
    }, [ plugin, generation ]);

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
    const colorScheme = useColorScheme();
    const themeRevision = useThemeRevision();
    // The colors go first, so a plugin that reads them when the color scheme changes gets the new ones.
    useFrameState("themeColors", useMemo(() => readThemeColors(), [ themeRevision ]));
    useFrameState("themeVariables", useMemo(() => readThemeVariables(), [ themeRevision ]));
    useFrameState("colorScheme", colorScheme);
    useFrameState("themeFont", useInterfaceFont(themeRevision));
    useFrameState("language", useLanguage());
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
            case "downloadFile":
                try {
                    await downloadPluginFile(manifest, message.file);
                    post({ type: "fileDownloaded", id: message.id });
                } catch (e) {
                    console.error(`The sandboxed plugin '${manifest.id}' could not save a file`, e);
                    post({ type: "fileDownloaded", id: message.id, error: e instanceof Error ? e.message : String(e) });
                }
                break;
            case "printDocument":
                try {
                    const { printPluginDocument } = await import("../../plugins/plugin_document_print");
                    await printPluginDocument(note, noteContext, message.document);
                    post({ type: "documentPrinted", id: message.id });
                } catch (e) {
                    console.error(`The sandboxed plugin '${manifest.id}' could not print a document`, e);
                    post({ type: "documentPrinted", id: message.id, error: e instanceof Error ? e.message : String(e) });
                }
                break;
            case "download": {
                const installed = await resourceHandles.current.get(message.resourceId)?.download() ?? false;
                post({ type: "downloaded", id: message.id, installed });
                break;
            }
            default:
                onMessage(message);
        }
    }, [ manifest, note, noteContext, post, onMessage ]);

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
            {frameDocument && (
                <iframe
                    key={generation}
                    className="plugin-frame"
                    title={manifest.name}
                    sandbox={FRAME_SANDBOX}
                    allow={FRAME_ALLOW}
                    srcdoc={frameDocument.html}
                    hidden={isFailureShown}
                    onLoad={onLoad}
                />
            )}
        </>
    );
    const failureElement = isFailureShown
        ? <NoItems icon="bx bx-error" text={t("plugins.note-type-error", { mime: note.mime, message: failure.message })} />
        : undefined;
    return useMemo(() => (
        { element, failure: failureElement, isConnected, post, restart }
    ), [ element, failureElement, isConnected, post, restart ]);
}

/** Follows one resource of the manifest, which the frame cannot ask the server about itself. */
function ResourceLink({ id, report }: { id: string, report: (id: string, resource: PluginResource) => void }) {
    const resource = useResource(id);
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
    const handle = usePluginOptions(scope);
    useEffect(() => report(scope, handle), [ scope, handle, report ]);
    return null;
}

/**
 * A number that changes on each `themeChanged` event, which fires once the stylesheets of a new
 * theme apply, including a switch between two themes of the same color scheme.
 */
function useThemeRevision() {
    const [ revision, setRevision ] = useState(0);
    useTriliumEvent("themeChanged", useCallback(() => setRevision((known) => known + 1), []));
    return revision;
}

/**
 * The font of the interface with its files, read again when the fonts change and when the theme
 * does, which can bring another font. It has no files until they have loaded.
 */
function useInterfaceFont(themeRevision: number) {
    const [ font, setFont ] = useState<ThemeFont>(() => {
        const { fontFamily, fontSize } = getComputedStyle(document.body);
        return { family: fontFamily, size: fontSize, faces: [] };
    });
    useEffect(() => {
        let latest = 0;
        const read = () => {
            const id = ++latest;
            readInterfaceFont().then((read) => {
                if (id === latest) setFont(read);
            }).catch((e) => console.warn("The font of the interface could not be read for a plugin", e));
        };
        read();
        const removeListener = onFontChange(read);
        return () => {
            latest = -1;
            removeListener();
        };
    }, [ themeRevision ]);
    return font;
}

/** The picture that the note saved, read here since its address needs the session, which the frame lacks. */
function usePreviewPicture() {
    const { status, url } = useNotePreview();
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

/** The addresses under which the files of the plugin's resources are served, which are all that the plugin can request. */
function getResourceRoots({ manifest }: InstalledPlugin) {
    return (manifest.resources ?? []).map(({ id }) => new URL(`api/plugins/${manifest.id}/resources/${id}/`, document.baseURI).href);
}

/**
 * The custom properties that each color of `ThemeColors` is read from, the first that the theme
 * declares. The legacy themes declare no toolbar button colors, and the menus of the Next theme
 * are translucent over a blur that a frame does not have, so popups take the modal background.
 */
const THEME_COLOR_PROPERTIES: Record<keyof ThemeColors, string[]> = {
    background: [ "--main-background-color" ],
    panelBackground: [ "--left-pane-background-color", "--main-background-color" ],
    popupBackground: [ "--modal-background-color", "--main-background-color" ],
    text: [ "--main-text-color" ],
    mutedText: [ "--muted-text-color", "--main-text-color" ],
    border: [ "--main-border-color" ],
    hoverBackground: [ "--hover-item-background-color" ],
    hoverText: [ "--hover-item-text-color", "--main-text-color" ],
    selectedBackground: [ "--ck-editor-toolbar-button-on-background", "--active-item-background-color" ],
    selectedText: [ "--ck-editor-toolbar-button-on-color", "--active-item-text-color", "--main-text-color" ],
    fieldBackground: [ "--input-background-color", "--main-background-color" ],
    fieldText: [ "--input-text-color", "--main-text-color" ],
    focusOutline: [ "--input-focus-outline-color" ]
};

/**
 * The colors of the theme of the moment, each resolved to a plain color by an element of the page,
 * so the frame gets no reference to a variable or a `light-dark()` that would mean something else
 * in its own document.
 */
export function readThemeColors(): ThemeColors {
    const probe = document.createElement("span");
    probe.hidden = true;
    document.body.append(probe);
    try {
        const declared = getComputedStyle(document.body);
        const resolved = getComputedStyle(probe);
        const read = (properties: string[]) => {
            const property = properties.find((name) => declared.getPropertyValue(name).trim());
            if (!property) return "";
            probe.style.color = `var(${property})`;
            return resolved.color;
        };
        return Object.fromEntries(Object.entries(THEME_COLOR_PROPERTIES)
            .map(([ key, properties ]) => [ key, read(properties) ])) as unknown as ThemeColors;
    } finally {
        probe.remove();
    }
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
