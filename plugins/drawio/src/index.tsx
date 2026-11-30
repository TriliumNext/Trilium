import type { PluginModule } from "@triliumnext/plugin-sdk";
import { useColorScheme, useEffect, useRef, useState } from "@triliumnext/plugin-sdk/ui";

/**
 * The draw.io editor in its embed mode, where it is driven by messages instead of showing its own
 * file dialogs. It is loaded from the server of draw.io, so it needs a connection.
 */
const EDITOR_ORIGIN = "https://embed.diagrams.net";

type ColorScheme = ReturnType<typeof useColorScheme>;

function Drawio() {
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
            send(frame, { action: "load", xml: "" });
            isReadyRef.current = true;
            if (colorSchemeRef.current !== loadedScheme) {
                sendColorScheme(frame, colorSchemeRef.current);
            }
        };
        window.addEventListener("message", onMessage);
        return () => window.removeEventListener("message", onMessage);
    }, [ loadedScheme ]);

    useEffect(() => {
        if (frameRef.current && isReadyRef.current) {
            sendColorScheme(frameRef.current, colorScheme);
        }
    }, [ colorScheme ]);

    return (
        <iframe
            ref={frameRef}
            src={`${EDITOR_ORIGIN}/?embed=1&proto=json&spin=1&dark=${loadedScheme === "dark" ? 1 : 0}`}
            title="draw.io"
            style={{ width: "100%", height: "100%", border: 0, display: "block" }}
        />
    );
}

function send(frame: HTMLIFrameElement, message: object) {
    frame.contentWindow?.postMessage(JSON.stringify(message), EDITOR_ORIGIN);
}

/** Runs the action behind the Light or Dark item of the Appearance menu of the editor. */
function sendColorScheme(frame: HTMLIFrameElement, colorScheme: ColorScheme) {
    send(frame, { action: "invokeAction", actionName: colorScheme === "dark" ? "darkMode" : "lightMode" });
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
