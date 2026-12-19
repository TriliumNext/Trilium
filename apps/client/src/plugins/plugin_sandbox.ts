import type CodeMirror from "@triliumnext/codemirror";
import type { TokenRange } from "@triliumnext/codemirror";
import type { InstalledPlugin } from "@triliumnext/commons";
import { getPluginScriptFile } from "@triliumnext/commons/src/lib/plugin_manifest.js";
import { useEffect } from "preact/hooks";

import type { HighlightAnswer, HighlightInit, HighlightRequest } from "./frame/plugin_highlight_frame";
import { getPluginOfMime, loadPluginScript } from "./plugins.js";

/**
 * What a plugin frame can do beyond showing a page: run scripts. It cannot save a file itself; a
 * plugin with the `downloads` permission hands it to the page with `downloadFile()`.
 */
export const FRAME_SANDBOX = "allow-scripts";

/**
 * What the page delegates to a plugin frame: to start a sound without a click in the frame, once
 * the user has clicked in the page. The buttons of a plugin are drawn in the page, and the frame
 * of a split editor is not seen, so no click ever lands in it.
 */
export const FRAME_ALLOW = "autoplay";

/** The longest source, in characters, that is sent to a highlighter on each change. */
const MAX_HIGHLIGHTED_LENGTH = 200_000;

/**
 * The document of a plugin frame: a frame that only holds a policy, around the frame that runs
 * `runtime`. The policy allows no request but for the files under `resourceRoots`, which the
 * plugin can frame, read and play, and the inner frame inherits it. As the policy of its parent, it also stops the inner frame from loading
 * another page in its own place, which no policy of the inner frame itself could.
 *
 * With `network`, the plugin can also request, show, play and frame anything over HTTPS, for a
 * plugin with the `network` permission. Its scripts still come only from `runtime` and blobs.
 */
export function buildFrameDocument(runtime: string, resourceRoots: string[], { network = false } = {}) {
    const remote = network ? [ "https:" ] : [];
    const sources = (...base: string[]) => {
        const all = [ ...base, ...resourceRoots, ...remote ];
        return all.length ? all.join(" ") : "'none'";
    };
    const policy = [
        "default-src 'none'",
        "script-src 'unsafe-inline' blob:",
        "style-src 'unsafe-inline'",
        `img-src ${[ "blob:", "data:", ...remote ].join(" ")}`,
        `frame-src ${sources()}`,
        `connect-src ${sources()}`,
        `media-src ${sources()}`,
        ...(network ? [ "font-src https:" ] : []),
        "form-action 'none'",
        "base-uri 'none'"
    ].join("; ");
    // Neither sequence ends or hides a script element once it is written this way, and both mean the same to JavaScript.
    const script = runtime.replaceAll("</script", "<\\/script").replaceAll("<!--", "<\\!--");
    const inner = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body><script>${script}</script></body></html>`;
    return "<!DOCTYPE html><html><head><meta charset=\"utf-8\">"
        + `<meta http-equiv="Content-Security-Policy" content="${escapeAttribute(policy)}">`
        + "<style>html, body, iframe { display: block; width: 100%; height: 100%; margin: 0; border: 0; }</style></head>"
        + `<body><iframe sandbox="${FRAME_SANDBOX}" allow="${FRAME_ALLOW}" srcdoc="${escapeAttribute(inner)}"></iframe></body></html>`;
}

function escapeAttribute(value: string) {
    return value.replaceAll("&", "&amp;").replaceAll("\"", "&quot;");
}

/** The `highlight` script of a plugin, as it runs in a frame of its own. */
export interface PluginHighlighter {
    /**
     * The tokens of a source, by their offsets.
     *
     * @throws when the script cannot be loaded, or exports no tokenizer.
     */
    tokenize(text: string): Promise<TokenRange[]>;
}

/** The highlighters started so far, by plugin and script. A frame serves every editor of the page. */
const highlighters = new Map<string, PluginHighlighter>();

/**
 * The highlighter of the source of notes of type `plugin` and the given MIME type, if the
 * manifest of their plugin names a `highlight` script. Its frame is created on the first call
 * and kept: it is not shown, and holds no note.
 */
export function getPluginHighlighter(mime: string) {
    const plugin = getPluginOfMime(mime);
    const source = plugin?.manifest.noteTypes?.find((noteType) => noteType.mime === mime)?.highlight;
    if (!plugin || !source) return undefined;

    const file = getPluginScriptFile(source);
    const key = `${plugin.manifest.id}/${file}`;
    let highlighter = highlighters.get(key);
    if (!highlighter) {
        highlighter = startHighlighter(plugin, file);
        highlighters.set(key, highlighter);
    }
    return highlighter;
}

/**
 * Colors the source in `editor` with the `highlight` script of the plugin that provides the
 * given MIME type, if it has one. The script runs in a frame, for a plugin of either tier, so
 * each version of the source is sent whole and colored once its tokens come back; the tokens of
 * an older version are dropped. A source over {@link MAX_HIGHLIGHTED_LENGTH} is left plain.
 */
export function usePluginHighlighting(editor: CodeMirror | null, mime: string) {
    useEffect(() => {
        const highlighter = editor && getPluginHighlighter(mime);
        if (!editor || !highlighter) return;

        let latest = 0;
        const request = () => {
            const id = ++latest;
            const text = editor.getText();
            if (text.length > MAX_HIGHLIGHTED_LENGTH) {
                editor.setTokenRanges(null);
                return;
            }
            highlighter.tokenize(text).then((ranges) => {
                if (id === latest) editor.setTokenRanges(ranges);
            }).catch(() => {
                // A script that fails is reported once by the highlighter. The source stays plain.
            });
        };
        request();
        const stop = editor.addUpdateListener((update) => {
            if (update.docChanged) request();
        });
        return () => {
            stop();
            latest++;
            editor.setTokenRanges(null);
        };
    }, [ editor, mime ]);
}

/**
 * The ranges among what a highlighter frame answered, for a source of `length` characters. The
 * frame runs code of a plugin, so its answer is not trusted to be what its type says.
 */
function readTokenRanges(answer: unknown, length: number): TokenRange[] {
    const ranges: TokenRange[] = [];
    for (const item of Array.isArray(answer) ? answer : []) {
        const { from, to, style } = (typeof item === "object" && item !== null ? item : {}) as Partial<Record<keyof TokenRange, unknown>>;
        if (typeof from === "number" && typeof to === "number" && Number.isInteger(from) && Number.isInteger(to)
            && from >= 0 && from < to && to <= length && typeof style === "string") {
            ranges.push({ from, to, style });
        }
    }
    return ranges;
}

function startHighlighter(plugin: InstalledPlugin, file: string): PluginHighlighter {
    const requests = new Map<number, { length: number, resolve(ranges: TokenRange[]): void, reject(error: Error): void }>();
    let nextId = 0;
    let failure: Error | undefined;
    const fail = (e: unknown) => {
        if (failure) return;
        failure = e instanceof Error ? e : new Error(String(e));
        console.error(`The highlight script '${file}' of the plugin '${plugin.manifest.id}' failed`, failure);
        for (const request of requests.values()) request.reject(failure);
        requests.clear();
    };

    const port = (async () => {
        const [ runtime, script ] = await Promise.all([ import("virtual:plugin-highlight-frame"), loadPluginScript(plugin, file) ]);
        const frame = document.createElement("iframe");
        frame.hidden = true;
        frame.className = "plugin-highlighter-frame";
        frame.title = plugin.manifest.name;
        // It draws nothing and saves no file, so it gets less than a frame that displays a note.
        frame.setAttribute("sandbox", "allow-scripts");
        frame.srcdoc = buildFrameDocument(runtime.default, []);
        await new Promise((resolve) => {
            frame.addEventListener("load", resolve, { once: true });
            document.body.append(frame);
        });

        const pluginWindow = frame.contentWindow?.[0];
        if (!pluginWindow) throw new Error("The frame of the highlighter did not load.");
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = ({ data }: MessageEvent<HighlightAnswer>) => {
            if (data.type === "failed") {
                fail(data.message);
                return;
            }
            const request = requests.get(data.id);
            requests.delete(data.id);
            request?.resolve(readTokenRanges(data.ranges, request.length));
        };
        const init: HighlightInit = { type: "init", script };
        // The frame has no origin to name. The window is the one created here.
        pluginWindow.postMessage(init, "*", [ port2 ]);
        return port1;
    })();
    port.catch(fail);

    return {
        async tokenize(text) {
            const hostPort = await port.catch(() => undefined);
            if (failure || !hostPort) throw failure ?? new Error("The highlighter did not start.");
            const request: HighlightRequest = { type: "tokenize", id: nextId++, text };
            return new Promise<TokenRange[]>((resolve, reject) => {
                requests.set(request.id, { length: text.length, resolve, reject });
                hostPort.postMessage(request);
            });
        }
    };
}
