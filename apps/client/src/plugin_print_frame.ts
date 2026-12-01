/**
 * @module
 * The script of the sandboxed frame that runs the `print` script of a plugin. The frame is as
 * wide as the paper and is not shown. It is given the content of one note, answers with what the
 * script made of it, and is then removed. `services/plugin_print.ts` is the page's end of the port.
 *
 * The `plugin-frame` Vite plugin builds this file into one script (`virtual:plugin-print-frame`),
 * which the page writes into the document of the frame, so it must import nothing of the app.
 */

import type { PluginPrintModule } from "@triliumnext/commons/src/lib/plugin_ui.js";

import { importScript, toMessage, whenInitialized } from "./plugin_frame_start.js";

/** The first message, which the page posts to the window of the frame with the port to talk over. */
export interface PrintInit {
    type: "init";
    /** The script that the `print` of a note type names, whose default export draws a note for paper. */
    script: string;
    /** The content of the note to draw. */
    content: string;
    /** The width of the paper between its margins, in CSS pixels, which is also the width of the frame. */
    width: number;
}

/** What the script made of the note, as HTML that the page does not trust, or why it could not. */
export type PrintAnswer =
    | { type: "printed", html: string }
    | { type: "failed", message: string };

whenInitialized<PrintInit>(async ({ script, content, width }, port) => {
    const answer = (message: PrintAnswer) => port.postMessage(message);
    document.body.style.margin = "0";
    try {
        const print = (await importScript<PluginPrintModule>(script)).default;
        if (typeof print !== "function") {
            throw new Error("The print script has no function as its default export.");
        }
        const html = await print({ content, width });
        if (typeof html !== "string") throw new Error("The print script did not return HTML.");
        answer({ type: "printed", html });
    } catch (e) {
        answer({ type: "failed", message: toMessage(e) });
    }
});
