import type { SyntaxTokenizer } from "@triliumnext/commons/src/lib/plugin_ui.js";
import { afterEach, describe, expect, it, vi } from "vitest";

const { starts, importScript } = vi.hoisted(() => ({
    starts: [] as ((init: { type: "init", script: string }, port: MessagePort) => Promise<void>)[],
    importScript: vi.fn()
}));
vi.mock("./plugin_frame_start.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("./plugin_frame_start.js")>(),
    whenInitialized: (start: (typeof starts)[number]) => starts.push(start),
    importScript
}));

import type { HighlightAnswer } from "./plugin_highlight_frame.js";
import "./plugin_highlight_frame.js";

const ports: MessagePort[] = [];

/** Starts the frame with a script that `importScript` resolves to `module`, and collects its answers. */
async function startFrame(module: Promise<unknown>) {
    importScript.mockReturnValueOnce(module);
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    const answers: HighlightAnswer[] = [];
    port2.onmessage = ({ data }) => answers.push(data);
    await starts[0]({ type: "init", script: "SCRIPT" }, port1);
    return { page: port2, answers };
}

describe("plugin highlight frame", () => {
    afterEach(() => {
        for (const port of ports.splice(0)) port.close();
        vi.restoreAllMocks();
    });

    it("answers each source with its tokens, and with none when the tokenizer throws", async () => {
        const tokenizer: SyntaxTokenizer = {
            token(stream) {
                if (stream.match("boom")) throw new Error("boom");
                stream.skipToEnd();
                return "keyword";
            }
        };
        const { page, answers } = await startFrame(Promise.resolve({ default: tokenizer }));
        expect(importScript).toHaveBeenCalledWith("SCRIPT");

        page.postMessage({ type: "tokenize", id: 1, text: "word" });
        await vi.waitFor(() => expect(answers).toEqual([ { type: "tokens", id: 1, ranges: [ { from: 0, to: 4, style: "keyword" } ] } ]));

        const error = vi.spyOn(console, "error").mockImplementation(() => {});
        page.postMessage({ type: "tokenize", id: 2, text: "boom" });
        await vi.waitFor(() => expect(answers[1]).toEqual({ type: "tokens", id: 2, ranges: [] }));
        expect(error).toHaveBeenCalledWith("The plugin failed to highlight a source", expect.any(Error));
    });

    it("says that the script failed when it does not load or exports no tokenizer", async () => {
        const failed = await startFrame(Promise.reject(new Error("syntax error")));
        await vi.waitFor(() => expect(failed.answers).toEqual([ { type: "failed", message: "syntax error" } ]));

        for (const module of [ {}, { default: { token: "not a function" } } ]) {
            const { answers } = await startFrame(Promise.resolve(module));
            await vi.waitFor(() => expect(answers).toEqual([
                { type: "failed", message: "The highlight script has no tokenizer as its default export." }
            ]));
        }
    });
});
