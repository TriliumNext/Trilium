import { expect, type Locator, test } from "@triliumnext/plugin-sdk/test";

test("the menus keep what works on the device and leave out the website of draw.io", async ({ trilium, page }) => {
    test.setTimeout(360_000);
    await trilium.openNote(await trilium.createNote());
    const offer = trilium.note.getByRole("button", { name: "Download the editor..." });
    const frame = trilium.pluginFrame.locator("iframe");
    await expect(frame.or(offer)).toBeVisible();
    if (await offer.isVisible()) {
        await offer.click();
        await trilium.acceptResourceDownload();
    }
    const editor = frame.contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });

    const menu = (name: string) => editor.locator(".geMenubar > a.geItem", { hasText: new RegExp(`^${name}$`) });
    const items = () => editor.locator(".mxPopupMenu").last().locator("tr.mxPopupMenuItem");
    const visibleLabels = async (rows: Locator) => {
        const labels: string[] = [];
        for (const row of await rows.all()) {
            const label = (await row.innerText()).trim();
            if (label && await row.isVisible()) labels.push(label);
        }
        return labels;
    };

    await menu("Help").click();
    await expect(items().first()).toBeAttached();
    const help = await visibleLabels(items());
    expect(help).toHaveLength(2);
    expect(help[0]).toContain("Keyboard Shortcuts");
    expect(help[1]).toMatch(/^v\d+\./);
    // No separator is left above the first entry.
    const rows = editor.locator(".mxPopupMenu").last().locator("tr");
    const firstVisible = await rows.evaluateAll((all) => all.find((row) => (row as HTMLElement).offsetHeight > 0)?.textContent?.trim());
    expect(firstVisible).toContain("Keyboard Shortcuts");
    await page.keyboard.press("Escape");
    await editor.locator(".geDiagramContainer").click({ position: { x: 400, y: 350 } });

    // The link to the repository of draw.io in the bar of the pages, which the sandbox would not open anyway.
    const pageBar = editor.locator(".geTabContainer");
    await expect(pageBar).toBeVisible();
    await expect(pageBar.locator("a[href=\"https://github.com/jgraph/drawio\"]")).toBeAttached();
    await expect(pageBar.locator("a[href=\"https://github.com/jgraph/drawio\"]")).toBeHidden();

    // The templates are part of the editor on the device.
    await menu("Arrange").click();
    await items().filter({ hasText: /^Insert$/ }).first().hover();
    await expect(items().filter({ hasText: /^Template/ })).toBeVisible();
});

test("the interface can be picked under Extras, and the editor keeps it", async ({ trilium, page }) => {
    await trilium.openNote(await trilium.createNote());
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(editor).toHaveClass(/geClassic/);

    await editor.locator(".geMenubar > a.geItem", { hasText: /^Extras$/ }).click();
    await editor.locator(".mxPopupMenu tr.mxPopupMenuItem", { hasText: /^Theme/ }).hover();
    await editor.locator(".mxPopupMenu").last().locator("tr.mxPopupMenuItem", { hasText: /^Simple$/ }).click();
    await expect(editor).toHaveClass(/geSimple/);

    await page.reload();
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(editor).toHaveClass(/geSimple/);
    expect(JSON.parse((await trilium.pluginOptions()).synced[".drawio-config"] ?? "{}")).toMatchObject({ ui: "simple" });

    // The specs after this one share the settings of the plugin, and expect the Classic interface.
    await trilium.setPluginOption("synced", ".drawio-config", "");
});

test("an export from the File menu is saved by Trilium, as a binary or a text file", async ({ trilium, page }) => {
    await trilium.openNote(await trilium.createNote());
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });

    for (const [ format, extension, content ] of [ [ "PNG", "png", /^\u0089PNG/ ], [ "SVG", "svg", /^<\?xml[^]*<svg[\s>]/ ] ] as const) {
        await editor.locator(".geMenubar > a.geItem", { hasText: /^File$/ }).click();
        await editor.locator(".mxPopupMenu tr.mxPopupMenuItem", { hasText: /^Export as/ }).hover();
        await editor.locator(".mxPopupMenu").last().locator("tr.mxPopupMenuItem", { hasText: new RegExp(`^${format}`) }).click();
        const downloading = page.waitForEvent("download");
        await editor.locator(".geDialog button", { hasText: /^Export$/ }).click();
        const download = await downloading;
        expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${extension}$`));
        const path = await download.path();
        const { readFile } = await import("node:fs/promises");
        expect(await readFile(path, "latin1")).toMatch(content);
    }
});
