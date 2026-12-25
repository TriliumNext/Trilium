import { afterEach, describe, expect, it, vi } from "vitest";

import type { PrintAnswer, PrintInit } from "./plugin_print_frame.js";

const { starts, importScript } = vi.hoisted(() => ({
    starts: [] as ((init: PrintInit, port: MessagePort) => Promise<void>)[],
    importScript: vi.fn()
}));
vi.mock("./plugin_frame_start.js", async (importOriginal) => ({
    ...await importOriginal<typeof import("./plugin_frame_start.js")>(),
    whenInitialized: (start: (typeof starts)[number]) => starts.push(start),
    importScript
}));

import "./plugin_print_frame.js";

const ports: MessagePort[] = [];

/** Runs the frame on a script that `importScript` resolves to `module`, and gives its one answer. */
async function print(module: unknown) {
    importScript.mockResolvedValueOnce(module);
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    const answer = new Promise<PrintAnswer>((resolve) => {
        port2.onmessage = ({ data }) => resolve(data);
    });
    await starts[0]({ type: "init", script: "SCRIPT", content: "X:1", width: 640 }, port1);
    return answer;
}

describe("plugin print frame", () => {
    afterEach(() => {
        for (const port of ports.splice(0)) port.close();
    });

    it("gives the script the content and the width of the paper, and answers with its HTML", async () => {
        const printer = vi.fn(async ({ content, width }: { content: string, width: number }) => `<p>${content} at ${width}</p>`);
        expect(await print({ default: printer })).toEqual({ type: "printed", html: "<p>X:1 at 640</p>" });
        expect(printer).toHaveBeenCalledWith({ content: "X:1", width: 640 });
        expect(importScript).toHaveBeenCalledWith("SCRIPT");
        expect(document.body.style.margin).toBe("0px");
    });

    it("answers with why the script could not print", async () => {
        expect(await print({})).toEqual({ type: "failed", message: "The print script has no function as its default export." });
        expect(await print({ default: () => 42 })).toEqual({ type: "failed", message: "The print script did not return HTML." });
        expect(await print({ default: () => { throw new Error("no layout"); } })).toEqual({ type: "failed", message: "no layout" });
    });
});
