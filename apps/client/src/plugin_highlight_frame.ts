/**
 * @module
 * The script of the sandboxed frame that runs the `highlight` script of a plugin. It answers each
 * source that the page sends with its tokens, and gives the script nothing else: no UI runtime,
 * no note and no theme. `services/plugin_sandbox.ts` is the page's end of the port.
 *
 * The `plugin-frame` Vite plugin builds this file into one script
 * (`virtual:plugin-highlight-frame`), which the page writes into the document of the frame, so it
 * must import nothing of the app, and nothing that the frame does not use: `plugin_frame.tsx` is
 * the script of a frame that displays a note.
 */

import type { PluginHighlightModule, SyntaxTokenizer } from "@triliumnext/commons/src/lib/plugin_ui.js";

import { importScript, toMessage, whenInitialized } from "./plugin_frame_start.js";
import { type TokenRange, tokenize } from "./plugin_frame_tokens.js";

/** The first message, which the page posts to the window of the frame with the port to talk over. */
export interface HighlightInit {
    type: "init";
    /** The script that the `highlight` of a note type names, whose default export is a `SyntaxTokenizer`. */
    script: string;
}

/** What the page asks of the frame: the tokens of a source. */
export interface HighlightRequest {
    type: "tokenize";
    id: number;
    text: string;
}

/** The tokens of a {@link HighlightRequest}, or that the script could not be loaded. */
export type HighlightAnswer =
    | { type: "tokens", id: number, ranges: TokenRange[] }
    | { type: "failed", message: string };

// The port holds the requests that arrive while the script loads.
whenInitialized<HighlightInit>(async (init, port) => {
    const answer = (message: HighlightAnswer) => port.postMessage(message);
    let tokenizer: SyntaxTokenizer;
    try {
        tokenizer = (await importScript<PluginHighlightModule>(init.script)).default;
        if (typeof tokenizer?.token !== "function") {
            throw new Error("The highlight script has no tokenizer as its default export.");
        }
    } catch (e) {
        answer({ type: "failed", message: toMessage(e) });
        return;
    }

    port.onmessage = ({ data }: MessageEvent<HighlightRequest>) => {
        let ranges: TokenRange[] = [];
        try {
            ranges = tokenize(data.text, tokenizer);
        } catch (e) {
            console.error("The plugin failed to highlight a source", e);
        }
        answer({ type: "tokens", id: data.id, ranges });
    };
});
