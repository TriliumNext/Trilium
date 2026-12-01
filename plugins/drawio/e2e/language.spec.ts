import { expect, test } from "@triliumnext/plugin-sdk/test";

// These specs need the editor on the device, which offline.spec.ts downloads and which runs first.
// The browser is in French and Trilium in English, so the two can be told apart.
test.use({ locale: "fr-FR" });

test("the editor is in the language of Trilium, not of the browser, while its language is automatic", async ({ trilium }) => {
    await trilium.openNote(await trilium.createNote());
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(editor.locator(".geMenubar > a.geItem").first()).toHaveText("File");
});

test("a language picked in the editor wins over the language of Trilium", async ({ trilium, page }) => {
    const note = await trilium.createNote();
    await trilium.openNote(note);
    // What the editor saves when the user picks Deutsch in its Language menu.
    await page.evaluate(() => localStorage.setItem(".drawio-config", JSON.stringify({ language: "de" })));
    await page.reload();
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(editor.locator(".geMenubar > a.geItem").first()).toHaveText("Datei");
});
