import { expect, test } from "@triliumnext/plugin-sdk/test";

// This spec needs the editor on the device, which offline.spec.ts downloads and which runs first.

test("the plugin and the editor run without the origin of Trilium, and send nothing out", async ({ trilium }) => {
    await trilium.openNote(await trilium.createNote());
    const editor = trilium.pluginFrame.locator("iframe").contentFrame();
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });

    // Firefox rejects `navigator.serviceWorker.ready` in a sandboxed page, which the editor awaits uncaught.
    expect(await editor.locator("body").evaluate(() => "serviceWorker" in navigator)).toBe(false);

    // The editor is third-party code that Trilium serves. It loads its own files, and reaches
    // nothing else of Trilium or of any other server.
    expect(await trilium.probeSandbox(editor)).toEqual({ origin: "null", reached: [] });
    expect(await trilium.probeSandbox()).toEqual({ origin: "null", reached: [] });
});
