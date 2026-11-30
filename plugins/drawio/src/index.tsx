import type { PluginModule } from "@triliumnext/plugin-sdk";
import { useEffect, useRef } from "@triliumnext/plugin-sdk/ui";

/**
 * The draw.io editor in its embed mode, where it is driven by messages instead of showing its own
 * file dialogs. It is loaded from the server of draw.io, so it needs a connection.
 */
const EDITOR_URL = "https://embed.diagrams.net/?embed=1&proto=json&spin=1";

function Drawio() {
    const frameRef = useRef<HTMLIFrameElement>(null);

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const editor = frameRef.current?.contentWindow;
            if (!editor || event.source !== editor || typeof event.data !== "string") return;

            // The editor shows nothing until it is given a diagram. An empty one is a blank page.
            if (parseMessage(event.data)?.event === "init") {
                editor.postMessage(JSON.stringify({ action: "load", xml: "" }), new URL(EDITOR_URL).origin);
            }
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, []);

    return <iframe ref={frameRef} src={EDITOR_URL} title="draw.io" style={{ width: "100%", height: "100%", border: 0, display: "block" }} />;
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
