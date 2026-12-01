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

test("a language picked in the editor is kept, and Automatic follows Trilium again", async ({ trilium, page }) => {
    await trilium.openNote(await trilium.createNote());
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    const menus = editor.locator(".geMenubar > a.geItem");
    const items = editor.locator(".mxPopupMenu").last().locator("tr.mxPopupMenuItem");
    const pick = async (menu: RegExp, submenu: RegExp, item: RegExp) => {
        await menus.filter({ hasText: menu }).click();
        await editor.locator(".mxPopupMenu tr.mxPopupMenuItem", { hasText: submenu }).hover();
        await items.filter({ hasText: item }).click();
    };
    const language = async () => JSON.parse((await trilium.pluginOptions()).synced[".drawio-config"] ?? "{}").language ?? "";
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(menus.first()).toHaveText("File");

    await pick(/^Extras$/, /^Language/, /^Deutsch$/);
    await expect(menus.first()).toHaveText("Datei");
    await expect.poll(language).toBe("de");
    await page.reload();
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(menus.first()).toHaveText("Datei");

    await pick(/^Extras$/, /^Sprache/, /^Automatisch$/);
    await expect.poll(language).toBe("");
    await page.reload();
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(menus.first()).toHaveText("File");
});
