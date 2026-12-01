import "./PluginFrame.css";

import type { InstalledPlugin } from "@triliumnext/commons";
import { isBundledResource } from "@triliumnext/commons/src/lib/plugin_manifest.js";
import type { PluginResource } from "@triliumnext/commons/src/lib/plugin_ui.js";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";

import type { FrameInit, FrameMessage, FrameState, HostMessage } from "../../plugin_frame";
import { t } from "../../services/i18n";
import { PluginNoteContext, pluginUi } from "../../services/plugin_ui";
import { loadPluginScript } from "../../services/plugins";
import { useNoteProperty } from "../react/hooks/note";
import NoItems from "../react/NoItems";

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
 * The frame stays from one note to the next, as the component of a plugin in the page does.
 */
export default function PluginFrame({ plugin }: { plugin: InstalledPlugin }) {
    const props = useContext(PluginNoteContext);
    if (!props) throw new Error("A plugin frame displays a note.");
    const { note } = props;
    const { manifest } = plugin;

    const portRef = useRef<MessagePort | undefined>(undefined);
    const post = useCallback((message: HostMessage) => portRef.current?.postMessage(message), []);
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

    // The content and its saving stay with the page: the frame is asked for what to save.
    const contentRef = useRef<string | undefined>(undefined);
    const contentRequests = useRef(new Map<number, (toSave: FrameMessage & { type: "content" }) => void>());
    const nextRequestId = useRef(0);
    const { scheduleSave, readOnly } = pluginUi.useNoteContent({
        onContentChange(content) {
            contentRef.current = content;
            post({ type: "content", content });
        },
        getContent() {
            if (!portRef.current) return undefined;
            const id = nextRequestId.current++;
            return new Promise((resolve) => {
                const timer = setTimeout(() => settle(undefined), CONTENT_TIMEOUT);
                const settle = (answer: (FrameMessage & { type: "content" }) | undefined) => {
                    clearTimeout(timer);
                    contentRequests.current.delete(id);
                    resolve(answer?.toSave);
                };
                contentRequests.current.set(id, settle);
                post({ type: "getContent", id });
            });
        }
    });
    useFrameState("readOnly", readOnly);
    const scheduleSaveRef = useRef(scheduleSave);
    scheduleSaveRef.current = scheduleSave;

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

    const receive = useCallback(async (message: FrameMessage) => {
        switch (message.type) {
            case "failed":
                console.error(`The sandboxed plugin '${manifest.id}' failed`, message.message);
                setFailure({ message: message.message, noteId: message.noteId });
                break;
            case "scheduleSave":
                scheduleSaveRef.current();
                break;
            case "content":
                contentRequests.current.get(message.id)?.(message);
                break;
            case "download": {
                const installed = await resourceHandles.current.get(message.resourceId)?.download() ?? false;
                post({ type: "downloaded", id: message.id, installed });
                break;
            }
        }
    }, [ manifest.id, post ]);

    const onLoad = useCallback((event: Event) => {
        // The document of the frame loads once. A second load means that it went elsewhere.
        if (portRef.current) {
            portRef.current.close();
            portRef.current = undefined;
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
        if (contentRef.current !== undefined) post({ type: "content", content: contentRef.current });
    }, [ frameDocument, note.mime, post, receive ]);

    // The component of the plugin is rendered again for the next note, so its failure goes with the note.
    useEffect(() => setFailure((known) => (known?.noteId === undefined ? known : undefined)), [ note.noteId ]);

    const isFailureShown = !!failure && (failure.noteId === undefined || failure.noteId === note.noteId);
    return (
        <>
            {(manifest.resources ?? []).map(({ id }) => <ResourceLink key={id} id={id} report={reportResource} />)}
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
}

/** What a plugin frame can do beyond showing a page: run scripts, and save a file that the user asks for. */
const FRAME_SANDBOX = "allow-scripts allow-downloads";

/** Follows one resource of the manifest, which the frame cannot ask the server about itself. */
function ResourceLink({ id, report }: { id: string, report: (id: string, resource: PluginResource) => void }) {
    const resource = pluginUi.useResource(id);
    useEffect(() => report(id, resource), [ id, resource, report ]);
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
