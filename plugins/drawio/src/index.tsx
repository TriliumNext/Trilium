import type { PluginModule } from "@triliumnext/plugin-sdk";
import {
    ImageViewer, type PluginResource, useColorScheme, useEffect, useLanguage, useNote, useNoteContent, useNotePreview,
    useRef, useResource, useState
} from "@triliumnext/plugin-sdk/ui";

type ColorScheme = ReturnType<typeof useColorScheme>;

/**
 * Shows the editor once it is on the device. It is never loaded from another server: until the
 * user downloads it, the note shows the preview that it saved, if any, and offers the download.
 */
function Drawio() {
    const resource = useResource("editor");

    // The resource is the web application of draw.io, whose page is at its root.
    if (resource.url) return <Editor url={`${resource.url}index.html`} />;
    if (resource.status === "checking") return null;
    return <Preview resource={resource} />;
}

/** The preview of the diagram, for a device that does not have the editor. */
function Preview({ resource }: { resource: PluginResource }) {
    const preview = useNotePreview();
    const { title } = useNote();
    if (preview.status === "checking") return null;

    const canDownload = resource.status === "missing";
    const downloadButton = (
        <button type="button" className="btn btn-primary" onClick={() => void resource.download()}>Download the editor...</button>
    );

    if (!preview.url) {
        return (
            <div style={{ height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "1em", padding: "2em", textAlign: "center" }}>
                <p style={{ margin: 0, maxWidth: "32em" }}>
                    {canDownload
                        ? "Diagrams are edited with the draw.io editor, which is not on this device yet."
                        : "Diagrams cannot be edited in this app, which cannot download the draw.io editor. Open the note in the desktop app or on a Trilium server."}
                </p>
                {canDownload && downloadButton}
            </div>
        );
    }

    return (
        <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "1em", padding: "0.5em 1em", borderBottom: "1px solid var(--main-border-color)" }}>
                <p style={{ margin: 0, flex: 1 }}>
                    {canDownload
                        ? "This is a preview of the diagram. To edit it, download the draw.io editor."
                        : "This is a preview of the diagram. To edit it, open the note in the desktop app or on a Trilium server."}
                </p>
                {canDownload && downloadButton}
            </div>
            <div style={{ flex: 1, minHeight: 0 }}>
                <ImageViewer src={preview.url} alt={title} />
            </div>
        </div>
    );
}

/**
 * The draw.io editor in its embed mode, where it is driven by messages instead of showing its own
 * file dialogs. It sends the diagram with each change, in an `autosave` message. The picture is
 * asked for as the note saves: the XML of that `export` is compressed, which search and the
 * revisions of the note cannot read, so the content is the one of the last `autosave`.
 */
function Editor({ url }: { url: string }) {
    const frameRef = useRef<HTMLIFrameElement>(null);
    const colorScheme = useColorScheme();
    // The editor loads in the theme of the moment. A later change is sent to it, which keeps the
    // diagram, where a new URL would load the editor again.
    const [ loadedScheme ] = useState(colorScheme);
    const language = useLanguage();
    const [ languageParam ] = useState(() => (hasChosenLanguage() ? "" : `&lang=${toDrawioLanguage(language)}`));
    const colorSchemeRef = useRef(colorScheme);
    colorSchemeRef.current = colorScheme;
    const isReadyRef = useRef(false);
    // The diagram as last loaded or changed, which the editor shows once it is ready.
    const contentRef = useRef<string | undefined>(undefined);
    const exportsRef = useRef(new Map<number, PictureRequest>());

    const { scheduleSave, readOnly } = useNoteContent({
        onContentChange(content) {
            contentRef.current = content;
            if (frameRef.current && isReadyRef.current) {
                loadDiagram(frameRef.current, url, content, readOnlyRef.current);
            }
        },
        async getContent() {
            const frame = frameRef.current;
            if (!frame || !isReadyRef.current) return undefined;
            const content = contentRef.current;
            if (content === undefined) return undefined;
            const preview = await exportPicture(frame, url, exportsRef.current);
            return { content, preview };
        }
    });
    const readOnlyRef = useRef(readOnly);
    readOnlyRef.current = readOnly;
    const scheduleSaveRef = useRef(scheduleSave);
    scheduleSaveRef.current = scheduleSave;

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const frame = frameRef.current;
            if (!frame || event.source !== frame.contentWindow || typeof event.data !== "string") return;
            const message = parseMessage(event.data);
            switch (message?.event) {
                case "configure":
                    send(frame, url, { action: "configure", config: EDITOR_CONFIG });
                    break;
                case "init":
                    loadDiagram(frame, url, contentRef.current ?? "", readOnlyRef.current);
                    isReadyRef.current = true;
                    if (colorSchemeRef.current !== loadedScheme) {
                        sendColorScheme(frame, url, colorSchemeRef.current);
                    }
                    break;
                case "autosave":
                    if (typeof message.xml !== "string") break;
                    // Some controls of the editor still change a read-only diagram (the table
                    // button of the toolbar), so the change is undone and never kept or saved.
                    if (readOnlyRef.current) {
                        loadDiagram(frame, url, contentRef.current ?? "", true);
                        break;
                    }
                    contentRef.current = message.xml;
                    scheduleSaveRef.current();
                    // Trilium saves the change and guards it until then. While `modified` is set,
                    // the editor asks whether to leave on every reload of the page.
                    send(frame, url, { action: "status", modified: false });
                    break;
                case "export": {
                    const id = message.message?.requestId;
                    const resolve = typeof id === "number" ? exportsRef.current.get(id) : undefined;
                    if (resolve && typeof message.data === "string") resolve(message.data);
                    break;
                }
            }
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, [ url, loadedScheme ]);

    useEffect(() => {
        if (frameRef.current && isReadyRef.current) {
            sendColorScheme(frameRef.current, url, colorScheme);
        }
    }, [ url, colorScheme ]);

    // `load` is the only message that switches the editor between viewing and editing.
    useEffect(() => {
        if (frameRef.current && isReadyRef.current) {
            loadDiagram(frameRef.current, url, contentRef.current ?? "", readOnly);
        }
    }, [ url, readOnly ]);

    // `themes=1` offers Extras > Theme, which embed mode hides. The editor keeps the interface
    // picked there in its settings, and starts in Classic until one is picked.
    return (
        <iframe
            ref={frameRef}
            src={`${url}?embed=1&proto=json&configure=1&spin=1&themes=1&noSaveBtn=1&noExitBtn=1&saveAndExit=0&dark=${loadedScheme === "dark" ? 1 : 0}${languageParam}`}
            title="draw.io"
            style={{ width: "100%", height: "100%", border: 0, display: "block" }}
        />
    );
}

/**
 * The configuration of the editor, which it asks for before it starts. It removes what the Help
 * menu holds of the website of draw.io: the video, the desktop app, the support page and the
 * search of the online help, which is not a menu item with a name and is hidden with a style,
 * together with the separator under it.
 */
const EDITOR_CONFIG = {
    hideMenuItems: [ "quickStart", "downloadDesktop", "support" ],
    css: ".mxPopupMenu tr.mxPopupMenuItem:has(input[type=text]), .mxPopupMenu tr.mxPopupMenuItem:has(input[type=text]) + tr { display: none; }"
};

/** How long a save waits for the picture of the diagram, after which it saves without one. */
const EXPORT_TIMEOUT = 10_000;

/** Receives the picture that an `export` message answers with, as SVG markup. */
type PictureRequest = (svg: string | undefined) => void;

interface EditorMessage {
    event?: string;
    xml?: unknown;
    data?: unknown;
    /** The request that an `export` answers. */
    message?: { requestId?: unknown };
}

let nextRequestId = 0;

/** Shows `xml` in the editor, an empty page when it is empty, and reports each change of it. */
function loadDiagram(frame: HTMLIFrameElement, url: string, xml: string, readOnly: boolean) {
    send(frame, url, { action: "load", xml, autosave: 1, readOnly: readOnly ? 1 : 0 });
}

/**
 * Asks the editor for the picture of the diagram.
 *
 * @returns the picture as SVG markup, or `undefined` when the editor does not answer in time.
 */
function exportPicture(frame: HTMLIFrameElement, url: string, pending: Map<number, PictureRequest>) {
    const requestId = nextRequestId++;
    return new Promise<string | undefined>((resolve) => {
        const timer = setTimeout(() => settle(undefined), EXPORT_TIMEOUT);
        function settle(svg: string | undefined) {
            clearTimeout(timer);
            pending.delete(requestId);
            resolve(svg);
        }
        pending.set(requestId, settle);
        send(frame, url, { action: "export", format: "svg", asText: true, requestId });
    });
}

/**
 * Whether the user picked a language in the Language menu of the editor, which keeps it in its
 * settings. Its "Automatic" entry clears it, and then the editor takes the language of Trilium,
 * which the `lang` parameter passes. That parameter also wins over a picked language, so it is
 * passed only when none is. The editor is on the origin of Trilium, so its settings are readable.
 */
function hasChosenLanguage() {
    try {
        const settings = JSON.parse(localStorage.getItem(".drawio-config") ?? "null") as { language?: unknown } | null;
        return typeof settings?.language === "string" && settings.language !== "";
    } catch {
        return false;
    }
}

/**
 * The code of the editor for a language tag. Its translations are named by language alone, apart
 * from `zh-tw` and `pt-br`; it shows English for one that it does not have.
 */
function toDrawioLanguage(tag: string) {
    const lower = tag.toLowerCase();
    return lower === "zh-tw" || lower === "pt-br" ? lower : lower.split("-")[0];
}

function send(frame: HTMLIFrameElement, url: string, message: object) {
    // The desktop app serves its pages from a scheme that has no origin to name.
    const { origin } = new URL(url);
    frame.contentWindow?.postMessage(JSON.stringify(message), origin === "null" ? "*" : origin);
}

/** Runs the action behind the Light or Dark item of the Appearance menu of the editor. */
function sendColorScheme(frame: HTMLIFrameElement, url: string, colorScheme: ColorScheme) {
    send(frame, url, { action: "invokeAction", actionName: colorScheme === "dark" ? "darkMode" : "lightMode" });
}

function parseMessage(data: string): EditorMessage | undefined {
    try {
        return JSON.parse(data);
    } catch {
        return undefined;
    }
}

export const noteTypes: PluginModule["noteTypes"] = {
    "application/vnd.jgraph.mxfile": Drawio
};
