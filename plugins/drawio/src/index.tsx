import type { PluginModule } from "@triliumnext/plugin-sdk";
import {
    Button, downloadFile, ImageViewer, printDocument, type PluginOptions, type PluginResource, type ThemeColors, useColorScheme, useEffect,
    useLanguage, useLoadingSpinner, useNote, useNoteContent, useNotePreview, usePluginOptions, useRef, useResource, useState,
    type ThemeFont, useThemeColors, useThemeFont
} from "@triliumnext/plugin-sdk/ui";

type ColorScheme = ReturnType<typeof useColorScheme>;

/**
 * Shows the editor once it is on the device. It is never loaded from another server: until the
 * user downloads it, the note shows the preview that it saved, if any, and offers the download.
 */
function Drawio() {
    const resource = useResource("editor");
    // The settings of the editor follow the user to each device, as they are preferences.
    const settings = usePluginOptions("synced");
    useLoadingSpinner(resource.status === "checking" || (!!resource.url && settings.status !== "ready"));

    // The resource is the web application of draw.io, whose page is at its root. The editor
    // reads its settings as it starts, so it waits for them.
    if (resource.url) {
        return settings.status === "ready" ? <Editor url={`${resource.url}index.html`} settings={settings} /> : null;
    }
    if (resource.status === "checking") return null;
    return <Preview resource={resource} />;
}

/** The preview of the diagram, for a device that does not have the editor. */
function Preview({ resource }: { resource: PluginResource }) {
    const preview = useNotePreview();
    const { title } = useNote();
    if (preview.status === "checking") return null;

    const canDownload = resource.status === "missing";
    const downloadButton = <Button primary text="Download the editor..." onClick={() => void resource.download()} />;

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
function Editor({ url, settings }: { url: string, settings: PluginOptions }) {
    const frameRef = useRef<HTMLIFrameElement>(null);
    const colorScheme = useColorScheme();
    // The editor loads in the theme of the moment. A later change is sent to it, which keeps the
    // diagram, where a new URL would load the editor again.
    const [ loadedScheme ] = useState(colorScheme);
    const language = useLanguage();
    // The editor reads its settings, and the language of Trilium while the user has picked none,
    // from the name of its frame, which the stand-in for its `localStorage` that
    // `vendor/build.ts` adds to `PreConfig.js` takes over. A later change does not reload it.
    const [ frameName ] = useState(() => JSON.stringify({
        items: settings.values,
        language: hasChosenLanguage(settings.values) ? undefined : toDrawioLanguage(language)
    }));
    const settingsRef = useRef(settings);
    settingsRef.current = settings;
    const colorSchemeRef = useRef(colorScheme);
    colorSchemeRef.current = colorScheme;
    const themeColors = useThemeColors();
    const themeFont = useThemeFont();
    const themeRef = useRef({ colors: themeColors, font: themeFont });
    themeRef.current = { colors: themeColors, font: themeFont };
    // Set once the editor asks for its configuration, which its `PreConfig.js` comes before.
    const isConfiguredRef = useRef(false);
    const isReadyRef = useRef(false);
    // The editor stays under Trilium's spinner until it shows the first diagram.
    const [ isLoaded, setLoaded ] = useState(false);
    useLoadingSpinner(!isLoaded);
    // The diagram as last loaded or changed, which the editor shows once it is ready.
    const contentRef = useRef<string | undefined>(undefined);
    const exportsRef = useRef(new Map<number, PictureRequest>());

    const { scheduleSave, readOnly } = useNoteContent({
        onContentChange(content) {
            contentRef.current = content;
            if (frameRef.current && isReadyRef.current) {
                loadDiagram(frameRef.current, content, readOnlyRef.current);
            }
        },
        async getContent() {
            const frame = frameRef.current;
            if (!frame || !isReadyRef.current) return undefined;
            const content = contentRef.current;
            if (content === undefined) return undefined;
            const preview = await exportPicture(frame, exportsRef.current);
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
                    isConfiguredRef.current = true;
                    // The editor parses every message as its configuration until it gets one.
                    send(frame, { action: "configure", config: EDITOR_CONFIG });
                    sendTheme(frame, themeRef.current.colors, themeRef.current.font);
                    break;
                case "init":
                    loadDiagram(frame, contentRef.current ?? "", readOnlyRef.current);
                    isReadyRef.current = true;
                    if (colorSchemeRef.current !== loadedScheme) {
                        sendColorScheme(frame, colorSchemeRef.current);
                    }
                    break;
                case "load":
                    setLoaded(true);
                    break;
                case "autosave":
                    if (typeof message.xml !== "string") break;
                    // Some controls of the editor still change a read-only diagram (the table
                    // button of the toolbar), so the change is undone and never kept or saved.
                    if (readOnlyRef.current) {
                        loadDiagram(frame, contentRef.current ?? "", true);
                        break;
                    }
                    contentRef.current = message.xml;
                    scheduleSaveRef.current();
                    // Trilium saves the change and guards it until then. While `modified` is set,
                    // the editor asks whether to leave on every reload of the page.
                    send(frame, { action: "status", modified: false });
                    break;
                case "trilium-storage": {
                    const { key, value } = message;
                    if (typeof key !== "string" || (typeof value !== "string" && value !== null)) break;
                    // An empty value removes the option.
                    settingsRef.current.set(key, value ?? "").catch((e: unknown) => {
                        console.warn(`The draw.io setting '${key}' cannot be kept`, e);
                    });
                    break;
                }
                case "trilium-print": {
                    // The pages that the print dialog of the editor laid out, which `PreConfig.js` hands over.
                    const { pages } = message;
                    const width = message.pageSize?.width;
                    const height = message.pageSize?.height;
                    if (!Array.isArray(pages) || typeof width !== "number" || typeof height !== "number") break;
                    const html = pages.filter((page): page is string => typeof page === "string");
                    printDocument({ pages: html, pageSize: { width, height } }).catch((e: unknown) => {
                        console.error("The diagram could not be printed", e);
                    });
                    break;
                }
                case "export": {
                    const id = message.message?.requestId;
                    if (typeof id === "number") {
                        const resolve = exportsRef.current.get(id);
                        if (resolve && typeof message.data === "string") resolve(message.data);
                    } else if (typeof message.filename === "string" && typeof message.data === "string") {
                        // An export that the user asked for in the editor, which Trilium saves.
                        saveExport(message.filename, message.data).catch((e: unknown) => {
                            console.error(`The export '${message.filename}' could not be saved`, e);
                        });
                    }
                    break;
                }
            }
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, [ url, loadedScheme ]);

    useEffect(() => {
        if (frameRef.current && isConfiguredRef.current) {
            sendTheme(frameRef.current, themeColors, themeFont);
        }
    }, [ url, themeColors, themeFont ]);

    useEffect(() => {
        if (frameRef.current && isReadyRef.current) {
            sendColorScheme(frameRef.current, colorScheme);
        }
    }, [ url, colorScheme ]);

    // `load` is the only message that switches the editor between viewing and editing.
    useEffect(() => {
        if (frameRef.current && isReadyRef.current) {
            loadDiagram(frameRef.current, contentRef.current ?? "", readOnly);
        }
    }, [ url, readOnly ]);

    // `themes=1` offers Extras > Theme, which embed mode hides. The editor keeps the interface
    // picked there in its settings, and starts in Classic until one is picked.
    return (
        <iframe
            ref={frameRef}
            src={`${url}?embed=1&proto=json&configure=1&themes=1&noSaveBtn=1&noExitBtn=1&saveAndExit=0&dark=${loadedScheme === "dark" ? 1 : 0}`}
            title="draw.io"
            name={frameName}
            style={{ width: "100%", height: "100%", border: 0, display: "block" }}
        />
    );
}

/**
 * The configuration of the editor, which it asks for before it starts. It removes what the Help
 * menu holds of the website of draw.io: the video, the desktop app, the support page and the
 * search of the online help, which is not a menu item with a name and is hidden with a style,
 * together with the separator under it. A style also hides the link to the repository of draw.io
 * that the editor adds to the bar of the pages each time it draws the bar, with `!important` as
 * the link sets `display` in its `style` attribute.
 */
const EDITOR_CONFIG = {
    hideMenuItems: [ "quickStart", "downloadDesktop", "support" ],
    css: ".mxPopupMenu tr.mxPopupMenuItem:has(input[type=text]), .mxPopupMenu tr.mxPopupMenuItem:has(input[type=text]) + tr { display: none; } "
        + ".geTabContainer a[href=\"https://github.com/jgraph/drawio\"] { display: none !important; }"
};

/** How long a save waits for the picture of the diagram, after which it saves without one. */
const EXPORT_TIMEOUT = 10_000;

/** Receives the picture that an `export` message answers with, as SVG markup. */
type PictureRequest = (svg: string | undefined) => void;

interface EditorMessage {
    event?: string;
    xml?: unknown;
    data?: unknown;
    /** A setting that the editor changed, which `trilium-storage` reports, `null` once removed. */
    key?: unknown;
    value?: unknown;
    /** The request that an `export` answers. */
    message?: { requestId?: unknown };
    /** The name of the file of an export that the user asked for, which carries no request. */
    filename?: unknown;
    /** The pages that the print dialog laid out, as HTML, which `trilium-print` carries with their size. */
    pages?: unknown;
    pageSize?: { width?: unknown, height?: unknown } | null;
}

let nextRequestId = 0;

/**
 * Shows `xml` in the editor, an empty page when it is empty, and reports each change of it.
 * `exportProtocol` makes the editor send the exports of its File menu as `export` messages
 * instead of saving them itself, which its sandboxed frame cannot do.
 */
function loadDiagram(frame: HTMLIFrameElement, xml: string, readOnly: boolean) {
    send(frame, { action: "load", xml, autosave: 1, readOnly: readOnly ? 1 : 0, exportProtocol: 1 });
}

/**
 * Hands an export of the editor to Trilium, which saves it. The editor gives a binary format
 * (PNG, JPEG, PDF) as a `data:` URL in base64, and a text format (SVG, XML, HTML) as text.
 */
function saveExport(filename: string, data: string) {
    const encoded = /^data:([^;,]+);base64,(.*)$/s.exec(data);
    if (encoded) {
        const bytes = Uint8Array.from(atob(encoded[2]), (char) => char.charCodeAt(0));
        return downloadFile({ name: filename, mime: encoded[1], data: new Blob([ bytes ], { type: encoded[1] }) });
    }
    return downloadFile({ name: filename, mime: getTextMime(filename), data });
}

/** The MIME type of a text export, by the extension of its file. */
function getTextMime(filename: string) {
    const extension = filename.slice(filename.lastIndexOf(".") + 1).toLowerCase();
    switch (extension) {
        case "svg": return "image/svg+xml";
        case "html": return "text/html";
        case "drawio":
        case "xml": return "application/xml";
        default: return "text/plain";
    }
}

/**
 * Asks the editor for the picture of the diagram.
 *
 * @returns the picture as SVG markup, or `undefined` when the editor does not answer in time.
 */
function exportPicture(frame: HTMLIFrameElement, pending: Map<number, PictureRequest>) {
    const requestId = nextRequestId++;
    return new Promise<string | undefined>((resolve) => {
        const timer = setTimeout(() => settle(undefined), EXPORT_TIMEOUT);
        function settle(svg: string | undefined) {
            clearTimeout(timer);
            pending.delete(requestId);
            resolve(svg);
        }
        pending.set(requestId, settle);
        send(frame, { action: "export", format: "svg", asText: true, requestId });
    });
}

/**
 * Whether the user picked a language in the Language menu of the editor, which keeps it in its
 * settings. Its "Automatic" entry clears it, and then the editor takes the language of Trilium,
 * which the plugin passes only while none is picked, as it would win over the one picked.
 */
function hasChosenLanguage(values: Record<string, string>) {
    try {
        const settings = JSON.parse(values[".drawio-config"] ?? "null") as { language?: unknown } | null;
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

function send(frame: HTMLIFrameElement, message: object) {
    // Trilium serves the editor as a sandboxed page, which has no origin to name.
    frame.contentWindow?.postMessage(JSON.stringify(message), "*");
}

/**
 * The custom properties of the stylesheet of the editor (`styles/grapheditor.css`) that each color
 * of Trilium's theme replaces. The editor reads a property for its light mode and a `--dark-` one
 * for its dark mode, and both take the color of the theme of the moment.
 */
const THEME_PROPERTIES: Record<keyof ThemeColors, string[]> = {
    background: [ "--workspace-color", "--dark-color" ],
    panelBackground: [ "--ge-panel-color", "--ge-dark-panel-color", "--toolbar-color", "--dark-toolbar-color", "--dark-header-color" ],
    popupBackground: [ "--dialog-color", "--dark-dialog-color", "--card-color", "--dark-card-color" ],
    text: [ "--text-color", "--dark-text-color", "--strong-text-color", "--dark-strong-text-color" ],
    mutedText: [ "--secondary-text-color", "--dark-secondary-text-color", "--faint-text-color", "--dark-faint-text-color" ],
    border: [
        "--border-color", "--dark-border-color", "--field-border-color", "--dark-field-border-color", "--strong-border-color",
        "--dark-strong-border-color", "--dark-button-border-color", "--scrollbar-color", "--dark-scrollbar-color"
    ],
    hoverBackground: [
        "--highlight-color", "--dark-highlight-color", "--inactive-color", "--active-color", "--soft-color", "--dark-soft-color",
        "--soft-hover-color", "--dark-soft-hover-color"
    ],
    hoverText: [],
    selectedBackground: [
        "--accent-color", "--dark-accent-color", "--accent-hover-color", "--dark-active-accent-color", "--primary-color",
        "--primary-hover-color", "--selected-color", "--selected-hover-color"
    ],
    selectedText: [ "--accent-text-color", "--dark-accent-text-color" ],
    fieldBackground: [ "--field-color", "--dark-field-color" ],
    fieldText: [],
    focusOutline: [ "--focus-color", "--dark-focus-color" ]
};

/**
 * Gives the editor the colors and the font of Trilium's theme, which its `PreConfig.js` applies as
 * a style (`vendor/build.ts`), with the font files that it registers. `:root:root` wins over the
 * editor's own `:root` whatever the order of the stylesheets. A color that the theme does not give
 * keeps the editor's own. The font is that of the interface of the editor (`.geEditor`, and
 * `--sm-font` of its inline toolbar), never that of the diagram, whose shapes name their own.
 */
function sendTheme(frame: HTMLIFrameElement, colors: ThemeColors, font: ThemeFont) {
    const declarations: string[] = [];
    for (const [ key, properties ] of Object.entries(THEME_PROPERTIES) as [ keyof ThemeColors, string[] ][]) {
        const color = colors[key];
        if (!color) continue;
        for (const property of properties) declarations.push(`${property}: ${color};`);
    }
    let css = `:root:root { ${declarations.join(" ")} }`;
    // A computed font-family list holds no braces or semicolons; one that does is not passed on.
    if (font.family && !/[{};<]/.test(font.family)) {
        css += ` :root:root { --sm-font: ${font.family}; } html body.geEditor { font-family: ${font.family}; }`;
    }
    // An object, not the JSON text of the editor's own messages, so the editor ignores it.
    frame.contentWindow?.postMessage({ trilium: "theme", css, faces: font.faces }, "*");
}

/** Runs the action behind the Light or Dark item of the Appearance menu of the editor. */
function sendColorScheme(frame: HTMLIFrameElement, colorScheme: ColorScheme) {
    send(frame, { action: "invokeAction", actionName: colorScheme === "dark" ? "darkMode" : "lightMode" });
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
