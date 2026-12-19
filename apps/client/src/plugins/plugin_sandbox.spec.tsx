import type CodeMirror from "@triliumnext/codemirror";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getPluginOfMime, loadPluginScript } = vi.hoisted(() => ({ getPluginOfMime: vi.fn(), loadPluginScript: vi.fn() }));
vi.mock("./plugins.js", () => ({ getPluginOfMime, loadPluginScript }));
vi.mock("virtual:plugin-highlight-frame", () => ({ default: "HIGHLIGHT RUNTIME" }));

import { buildFrameDocument, getPluginHighlighter, usePluginHighlighting } from "./plugin_sandbox";

const container = document.createElement("div");
document.body.appendChild(container);

/** A plugin whose note type of the given MIME type names a `highlight` script. */
function pluginOf(id: string, mime: string, highlight?: string) {
    return {
        manifest: { id, name: id, version: "1.0.0", apiVersion: 1, noteTypes: [ { mime, title: id, highlight } ] },
        entryAttachmentId: "entry",
        scriptAttachmentIds: {}
    };
}

/** What stands in for the window of each highlighter frame, by the name of its plugin. */
const pluginWindows = new Map<string, { postMessage: ReturnType<typeof vi.fn> }>();
// happy-dom loads the frame but runs no document in it, so the frame inside it is given here.
Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get(this: HTMLIFrameElement) {
        if (this.title === "windowless") return [];
        let pluginWindow = pluginWindows.get(this.title);
        if (!pluginWindow) {
            pluginWindow = { postMessage: vi.fn() };
            pluginWindows.set(this.title, pluginWindow);
        }
        return [ pluginWindow ];
    }
});

/** What the page posted to the highlighter frame of the given plugin, and the port that the frame answers over. */
async function connectFrame(name: string) {
    const frame = await vi.waitFor(() => document.querySelector<HTMLIFrameElement>(`body > iframe[title=${name}]`) ?? expect.unreachable());
    const [ init, target, [ port ] ] = await vi.waitFor(() => pluginWindows.get(name)?.postMessage.mock.calls[0] ?? expect.unreachable()) as
        [ Record<string, unknown>, string, MessagePort[] ];
    const received: { type: string, id: number, text: string }[] = [];
    port.onmessage = ({ data }) => received.push(data);
    return { frame, init, target, port, received };
}

describe("plugin sandbox", () => {
    afterEach(() => {
        render(null, container);
        vi.clearAllMocks();
    });

    it("writes a frame document that the script of the frame cannot break out of", () => {
        const html = buildFrameDocument("a</script>\"&<!--", []);
        expect(html).toContain("default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src blob: data:; frame-src 'none'; connect-src 'none'; media-src 'none'; form-action 'none'; base-uri 'none'");
        const outer = new DOMParser().parseFromString(html, "text/html");
        // The outer document runs nothing: it holds the policy and the frame of the plugin.
        expect(outer.querySelectorAll("script")).toHaveLength(0);
        const inner = outer.querySelector("iframe");
        expect(inner?.getAttribute("sandbox")).toBe("allow-scripts");
        expect(inner?.getAttribute("srcdoc")).toContain("<script>a<\\/script>\"&<\\!--</script>");

        // The files of its resources are all that a plugin can frame, read or play.
        const roots = [ "http://trilium.test/api/plugins/sheet/resources/sounds/", "http://trilium.test/api/plugins/sheet/resources/editor/" ];
        const withResources = buildFrameDocument("", roots);
        for (const directive of [ "frame-src", "connect-src", "media-src" ]) {
            expect(withResources).toContain(`${directive} ${roots.join(" ")};`);
            expect(html).toContain(`${directive} 'none';`);
        }
        expect(withResources).not.toContain("https:");

        // The network permission opens HTTPS to everything but scripts, which stay the package's.
        const online = buildFrameDocument("", roots, { network: true });
        for (const directive of [ "frame-src", "connect-src", "media-src" ]) {
            expect(online).toContain(`${directive} ${roots.join(" ")} https:;`);
        }
        expect(online).toContain("img-src blob: data: https:;");
        expect(online).toContain("font-src https:;");
        expect(online).toContain("script-src 'unsafe-inline' blob:;");
        expect(buildFrameDocument("", [], { network: true })).toContain("connect-src https:;");
        // A click in the page lets the frame start a sound, as the buttons of a plugin are in the page.
        expect(new DOMParser().parseFromString(withResources, "text/html").querySelector("iframe")?.getAttribute("allow")).toBe("autoplay");
    });

    it("runs the highlight script of a note type in one hidden frame, which is given only the source", async () => {
        const plugin = pluginOf("sheet", "text/x-sheet", "src/highlight.ts");
        getPluginOfMime.mockImplementation((mime: string) => (mime === "text/x-sheet" ? plugin : pluginOf("plain", mime)));
        loadPluginScript.mockResolvedValue("export default {};");

        // A note type without a script, or without a plugin, has no highlighter and no frame.
        expect(getPluginHighlighter("text/x-plain")).toBeUndefined();
        getPluginOfMime.mockReturnValueOnce(undefined);
        expect(getPluginHighlighter("text/x-missing")).toBeUndefined();
        expect(document.querySelector("body > iframe")).toBeNull();

        const highlighter = getPluginHighlighter("text/x-sheet") ?? expect.unreachable();
        expect(getPluginHighlighter("text/x-sheet")).toBe(highlighter);
        const first = highlighter.tokenize("T: tune");
        const { frame, init, target, port, received } = await connectFrame("sheet");
        expect(document.querySelectorAll("body > iframe[title=sheet]")).toHaveLength(1);
        expect(loadPluginScript).toHaveBeenCalledExactlyOnceWith(plugin, "src/highlight.js");
        expect(frame.hidden).toBe(true);
        expect(frame.className).toBe("plugin-highlighter-frame");
        expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
        expect(frame.srcdoc).toBe(buildFrameDocument("HIGHLIGHT RUNTIME", []));
        // No note, no theme and no resource: the script and what it is for.
        expect(init).toEqual({ type: "init", script: "export default {};" });
        expect(target).toBe("*");

        // Each answer goes to the request of its ID, in whatever order they come.
        const second = highlighter.tokenize("K: C");
        await vi.waitFor(() => expect(received.map(({ text }) => text)).toEqual([ "T: tune", "K: C" ]));
        port.postMessage({ type: "tokens", id: received[1].id, ranges: [ { from: 0, to: 2, style: "atom" } ] });
        port.postMessage({ type: "tokens", id: received[0].id, ranges: [ { from: 0, to: 2, style: "keyword" } ] });
        expect(await first).toEqual([ { from: 0, to: 2, style: "keyword" } ]);
        expect(await second).toEqual([ { from: 0, to: 2, style: "atom" } ]);
        port.close();
    });

    it("colors the editor with the tokens of its latest source, and leaves a long source plain", async () => {
        const mime = "text/x-colored";
        getPluginOfMime.mockReturnValue(pluginOf("colored", mime, "src/highlight.ts"));
        loadPluginScript.mockResolvedValue("export default {};");

        let source = "T: tune";
        const onUpdate: ((update: { docChanged: boolean }) => void)[] = [];
        const editor = {
            getText: () => source,
            setTokenRanges: vi.fn(),
            addUpdateListener: vi.fn((listener: (update: { docChanged: boolean }) => void) => {
                onUpdate.push(listener);
                return () => void onUpdate.splice(onUpdate.indexOf(listener), 1);
            })
        };
        function Editor({ shown }: { shown: boolean }) {
            usePluginHighlighting(shown ? editor as unknown as CodeMirror : null, mime);
            return null;
        }

        // Nothing is started before there is an editor to color.
        await act(async () => render(<Editor shown={false} />, container));
        expect(document.querySelector("body > iframe[title=colored]")).toBeNull();
        await act(async () => render(<Editor shown />, container));
        const { port, received } = await connectFrame("colored");
        await vi.waitFor(() => expect(received).toMatchObject([ { type: "tokenize", text: "T: tune" } ]));

        source = "T: tune!";
        onUpdate[0]({ docChanged: false });
        onUpdate[0]({ docChanged: true });
        await vi.waitFor(() => expect(received).toHaveLength(2));
        const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
        // The tokens of the version before are for a document that has changed since.
        port.postMessage({ type: "tokens", id: received[0].id, ranges: [ { from: 0, to: 7, style: "error" } ] });
        await settle();
        expect(editor.setTokenRanges).not.toHaveBeenCalled();
        // The answer of a frame is not trusted: what is not a range of the source with a style
        // name is left out before the editor is given it.
        const ranges = [ { from: 0, to: 2, style: "keyword" } ];
        port.postMessage({ type: "tokens", id: received[1].id, ranges: [
            ...ranges, { from: 3, to: 5, style: 7 }, { from: 3, to: 5, style: { split: "x" } }, { from: "3", to: 5, style: "atom" },
            { from: 5, to: 3, style: "atom" }, { from: -1, to: 2, style: "atom" }, { from: 1.5, to: 2, style: "atom" },
            { from: 3, to: 900, style: "atom" }, null, "T:"
        ] });
        await vi.waitFor(() => expect(editor.setTokenRanges).toHaveBeenCalledExactlyOnceWith(ranges));

        // An answer that is no list of ranges colors nothing, and breaks nothing.
        source = "T: tunes";
        onUpdate[0]({ docChanged: true });
        await vi.waitFor(() => expect(received).toHaveLength(3));
        port.postMessage({ type: "tokens", id: received[2].id, ranges: "all of it" });
        await vi.waitFor(() => expect(editor.setTokenRanges).toHaveBeenLastCalledWith([]));
        received.pop();

        source = "x".repeat(200_001);
        onUpdate[0]({ docChanged: true });
        expect(editor.setTokenRanges).toHaveBeenLastCalledWith(null);
        await settle();
        expect(received).toHaveLength(2);

        // An editor that goes away loses its colors and stops listening.
        editor.setTokenRanges.mockClear();
        await act(async () => render(<Editor shown={false} />, container));
        expect(editor.setTokenRanges).toHaveBeenCalledExactlyOnceWith(null);
        expect(onUpdate).toEqual([]);
        port.close();
    });

    it("leaves the source plain when the highlight script fails, and reports it once", async () => {
        getPluginOfMime.mockReturnValue(pluginOf("broken", "text/x-broken", "src/highlight.ts"));
        loadPluginScript.mockResolvedValue("throw 1;");
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});

        const highlighter = getPluginHighlighter("text/x-broken") ?? expect.unreachable();
        const pending = highlighter.tokenize("a");
        const { port, received } = await connectFrame("broken");
        await vi.waitFor(() => expect(received).toHaveLength(1));
        const rejected = expect(pending).rejects.toThrow("no tokenizer");
        port.postMessage({ type: "failed", message: "The highlight script has no tokenizer as its default export." });
        await rejected;
        port.postMessage({ type: "failed", message: "Reported again." });
        await expect(highlighter.tokenize("b")).rejects.toThrow("no tokenizer");
        expect(received).toHaveLength(1);
        expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("'src/highlight.js' of the plugin 'broken'"), expect.any(Error));

        // A script that cannot be read fails the same way, without a frame.
        getPluginOfMime.mockReturnValue(pluginOf("unread", "text/x-unread", "src/highlight.ts"));
        loadPluginScript.mockRejectedValue(new Error("The plugin 'unread' has no script 'src/highlight.js'."));
        await expect(getPluginHighlighter("text/x-unread")?.tokenize("a")).rejects.toThrow("no script");
        expect(document.querySelector("body > iframe[title=unread]")).toBeNull();

        // So does a frame whose document did not load the frame of the script.
        getPluginOfMime.mockReturnValue(pluginOf("windowless", "text/x-windowless", "src/highlight.ts"));
        loadPluginScript.mockResolvedValue("export default {};");
        await expect(getPluginHighlighter("text/x-windowless")?.tokenize("a")).rejects.toThrow("did not load");

        // An editor of such a note stays plain, with nothing more reported.
        const editor = { getText: () => "a", setTokenRanges: vi.fn(), addUpdateListener: vi.fn(() => () => {}) };
        function Editor() {
            usePluginHighlighting(editor as unknown as CodeMirror, "text/x-windowless");
            return null;
        }
        await act(async () => render(<Editor />, container));
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(editor.setTokenRanges).not.toHaveBeenCalled();
        expect(logged).toHaveBeenCalledTimes(3);
        logged.mockRestore();
        port.close();
    });
});
