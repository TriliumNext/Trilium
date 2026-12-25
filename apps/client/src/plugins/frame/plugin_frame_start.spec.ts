import { afterEach, describe, expect, it, vi } from "vitest";

import { importScript, toMessage, whenInitialized } from "./plugin_frame_start.js";

describe("plugin frame start", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("starts once, on the first init that the page posts with a port", () => {
        const start = vi.fn();
        whenInitialized(start);
        const { port1 } = new MessageChannel();
        const post = (init: Partial<MessageEventInit>) => dispatchEvent(new MessageEvent("message", init));

        // happy-dom has no parent frame, so the page two frames up is the window itself.
        post({ source: null, data: { type: "init" }, ports: [ port1 ] });
        post({ source: window, data: { type: "state" }, ports: [ port1 ] });
        post({ source: window, data: null, ports: [ port1 ] });
        post({ source: window, data: { type: "init" } });
        expect(start).not.toHaveBeenCalled();

        post({ source: window, data: { type: "init", script: "first" }, ports: [ port1 ] });
        post({ source: window, data: { type: "init", script: "second" }, ports: [ port1 ] });
        expect(start).toHaveBeenCalledOnce();
        expect(start).toHaveBeenCalledWith({ type: "init", script: "first" }, port1);
        port1.close();
    });

    it("imports a script from its text and gives up its address afterwards", async () => {
        const created: string[] = [];
        vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
            created.push((blob as Blob).type);
            return "data:text/javascript,export default 42;";
        });
        const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

        expect((await importScript<{ default: number }>("export default 42;")).default).toBe(42);
        expect(created).toEqual([ "text/javascript" ]);
        expect(revoke).toHaveBeenCalledWith("data:text/javascript,export default 42;");

        vi.mocked(URL.createObjectURL).mockReturnValue("data:text/javascript,throw new Error('broken');");
        await expect(importScript("")).rejects.toThrow("broken");
        expect(revoke).toHaveBeenCalledTimes(2);
    });

    it("gives the message of an error, or the thrown value as text", () => {
        expect(toMessage(new Error("failed"))).toBe("failed");
        expect(toMessage("plain")).toBe("plain");
        expect(toMessage(undefined)).toBe("undefined");
    });
});
