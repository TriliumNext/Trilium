import { expect, test } from "@triliumnext/plugin-sdk/test";

// These specs need the editor on the device, which offline.spec.ts downloads and which runs first.

test("the editor follows the theme of Trilium, without loading again when it changes", async ({ trilium, page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await trilium.openNote(await trilium.createNote());
    const frame = trilium.pluginFrame.locator("iframe");
    const editor = frame.contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(editor).not.toHaveClass(/geDarkMode/);

    // A mark on the document of the editor, which a reload would lose.
    await editor.evaluate((body) => body.setAttribute("data-loaded-once", ""));
    const src = await frame.getAttribute("src");

    await page.emulateMedia({ colorScheme: "dark" });
    await expect(editor).toHaveClass(/geDarkMode/);
    await page.emulateMedia({ colorScheme: "light" });
    await expect(editor).not.toHaveClass(/geDarkMode/);
    await expect(editor).toHaveAttribute("data-loaded-once", "");
    expect(await frame.getAttribute("src")).toBe(src);
});

test("the editor opens in the theme of Trilium, whatever theme it was last switched to", async ({ trilium, page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await trilium.openNote(await trilium.createNote());
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(editor).toHaveClass(/geDarkMode/);

    // The switch to light is saved by the editor in its own settings.
    await page.emulateMedia({ colorScheme: "light" });
    await expect(editor).not.toHaveClass(/geDarkMode/);

    await page.emulateMedia({ colorScheme: "dark" });
    await page.reload();
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(editor).toHaveClass(/geDarkMode/);
});

test("the editor takes the colors of Trilium's theme, and follows them when the theme changes", async ({ trilium, page }) => {
    // The editor reads every message as its configuration until it has one.
    const configureErrors: string[] = [];
    page.on("console", (message) => {
        if (message.text().startsWith("Error in configure message")) configureErrors.push(message.text());
    });
    await page.emulateMedia({ colorScheme: "light" });
    await trilium.openNote(await trilium.createNote());
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    expect(configureErrors).toEqual([]);
    const panelColor = () => editor.evaluate((body) => getComputedStyle(body).backgroundColor);
    const focusColor = () => editor.evaluate((body) => getComputedStyle(body).getPropertyValue("--focus-color").trim());

    for (const scheme of [ "light", "dark" ] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await expect(editor).toHaveClass(scheme === "dark" ? /geDarkMode/ : /^(?!.*geDarkMode)/);
        const expected = await trilium.themeColor("--left-pane-background-color");
        await expect.poll(panelColor).toBe(expected);
        expect(await focusColor()).toBe(await trilium.themeColor("--input-focus-outline-color"));
    }
});

test("the interface of the editor is in the font of Trilium, whose files Trilium gives it", async ({ trilium }) => {
    await trilium.openNote(await trilium.createNote());
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });

    const family = await trilium.interfaceFontFamily();
    await expect.poll(() => editor.evaluate((body) => getComputedStyle(body).fontFamily)).toBe(family);
    // The theme's own font is a file of Trilium, which the editor cannot load: it is registered from its bytes.
    expect(family).toContain("Inter");
    await expect.poll(() => editor.evaluate(() => [ ...document.fonts ].some((face) => face.family === "Inter" && face.status === "loaded"))).toBe(true);
});
