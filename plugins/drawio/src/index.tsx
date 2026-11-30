import type { PluginModule } from "@triliumnext/plugin-sdk";
import { useColorScheme, useEffect, useRef, useState, useResource } from "@triliumnext/plugin-sdk/ui";

/** Where the editor is loaded from while its resource is not on the device, which needs a connection. */
const ONLINE_EDITOR = "https://embed.diagrams.net/";

type ColorScheme = ReturnType<typeof useColorScheme>;

function Drawio() {
    const resource = useResource("editor");
    if (resource.status === "checking") return null;

    // The resource is the web application of draw.io, whose page is at its root.
    const editorUrl = resource.url ? `${resource.url}index.html` : ONLINE_EDITOR;
    return (
        <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
            {resource.status === "missing" && (
                <div style={{ display: "flex", alignItems: "center", gap: "1em", padding: "0.25em 1em" }}>
                    <span style={{ flexGrow: 1 }}>
                        The editor is loaded from the internet. Download it ({Math.round(resource.size / 1_000_000)} MB) to edit without a connection.
                    </span>
                    <button type="button" className="btn btn-sm btn-secondary" onClick={() => void resource.download()}>Download</button>
                </div>
            )}
            {/* Another URL is another editor, which starts from nothing. */}
            <Editor key={editorUrl} url={editorUrl} />
        </div>
    );
}

/**
 * The draw.io editor in its embed mode, where it is driven by messages instead of showing its own
 * file dialogs.
 */
function Editor({ url }: { url: string }) {
    const frameRef = useRef<HTMLIFrameElement>(null);
    const colorScheme = useColorScheme();
    // The editor loads in the theme of the moment. A later change is sent to it, which keeps the
    // diagram, where a new URL would load the editor again.
    const [ loadedScheme ] = useState(colorScheme);
    const colorSchemeRef = useRef(colorScheme);
    colorSchemeRef.current = colorScheme;
    const isReadyRef = useRef(false);

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const frame = frameRef.current;
            if (!frame || event.source !== frame.contentWindow || typeof event.data !== "string") return;
            if (parseMessage(event.data)?.event !== "init") return;

            // The editor shows nothing until it is given a diagram. An empty one is a blank page.
            send(frame, url, { action: "load", xml: "" });
            isReadyRef.current = true;
            if (colorSchemeRef.current !== loadedScheme) {
                sendColorScheme(frame, url, colorSchemeRef.current);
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

    return (
        <iframe
            ref={frameRef}
            // `stealth` keeps the editor from calling other servers, which matters for the one on the device.
            src={`${url}?embed=1&proto=json&spin=1&stealth=1&dark=${loadedScheme === "dark" ? 1 : 0}`}
            title="draw.io"
            style={{ flexGrow: 1, minHeight: 0, width: "100%", border: 0, display: "block" }}
        />
    );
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

function parseMessage(data: string): { event?: string } | undefined {
    try {
        return JSON.parse(data);
    } catch {
        return undefined;
    }
}

export const noteTypes: PluginModule["noteTypes"] = {
    "application/vnd.jgraph.mxfile": Drawio
};
