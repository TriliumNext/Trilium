import { expect, test } from "@triliumnext/plugin-sdk/test";

import { LOCALES, toLanguageTag } from "../../../packages/commons/src/lib/i18n";

/**
 * Trilium's display languages that the editor has no translation for: draw.io has none in Irish,
 * and its Language menu does not list Hindi, so the editor never loads `dia_hi.txt`.
 */
const UNTRANSLATED = [ "ga", "hi" ];

// These specs need the editor on the device, which offline.spec.ts downloads and which runs first.
// The browser is in French and Trilium in English, so the two can be told apart.
test.use({ locale: "fr-FR" });

test("the editor is in the language of Trilium, not of the browser, while its language is automatic", async ({ trilium }) => {
    await trilium.openNote(await trilium.createNote());
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(editor.locator(".geMenubar > a.geItem").first()).toHaveText("File");
});

test("the Language menu of the editor offers each display language of Trilium", async ({ trilium }) => {
    await trilium.openNote(await trilium.createNote());
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });

    const offered = await editor.evaluate(() => Object.keys((window as unknown as { mxLanguageMap: object }).mxLanguageMap));
    // The codes that `toDrawioLanguage()` in src/index.tsx gives for the tags of `useLanguage()`.
    const expected = LOCALES
        .filter((locale) => !locale.contentOnly && !locale.devOnly && !UNTRANSLATED.includes(locale.id))
        .map((locale) => toLanguageTag(locale.id).toLowerCase())
        .map((tag) => (tag === "zh-tw" || tag === "pt-br" ? tag : tag.split("-")[0]));
    expect(offered.toSorted()).toEqual([ ...new Set(expected) ].toSorted());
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
