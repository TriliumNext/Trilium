import { afterEach, describe, expect, it, vi } from "vitest";

import { loadPlugins } from "./plugins.js";
import server from "./server.js";
import toastService from "./toast.js";

describe("loadPlugins", () => {
    afterEach(() => vi.restoreAllMocks());

    it("imports every plugin's entry script and reports the one that fails", async () => {
        const manifest = (id: string) => ({ id, name: id, version: "1.0.0", apiVersion: 1 });
        vi.spyOn(server, "get").mockImplementation(async (url: string) => {
            if (url === "plugins") {
                return [
                    { manifest: manifest("broken"), entryAttachmentId: "a1" },
                    { manifest: manifest("working"), entryAttachmentId: "a2" }
                ];
            }
            return { content: `// ${url}` };
        });
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const showError = vi.spyOn(toastService, "showError").mockImplementation(() => {});

        const blobs = new Map<string, Blob>();
        vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
            const url = `blob:${blobs.size}`;
            blobs.set(url, blob as Blob);
            return url;
        });
        const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

        const imported: string[] = [];
        await loadPlugins(async (url) => {
            const script = await blobs.get(url)?.text() ?? "";
            imported.push(script);
            if (script.includes("a1")) {
                throw new Error("boom");
            }
        });

        expect(imported).toEqual([ "// attachments/a1/blob", "// attachments/a2/blob" ]);
        expect(revokeObjectURL.mock.calls).toEqual([ [ "blob:0" ], [ "blob:1" ] ]);
        expect(showError).toHaveBeenCalledTimes(1);
        expect(logged.mock.calls).toEqual([ [ "Plugin 'broken' failed to load", expect.any(Error) ] ]);
    });
});
