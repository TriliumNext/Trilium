import { expect, test } from "@triliumnext/plugin-sdk/test";

const isOutside = (url: URL) => url.protocol.startsWith("http") && ![ "127.0.0.1", "localhost" ].includes(url.hostname);

// The first run downloads the editor from GitHub, which the Trilium instance does and not the
// page. Later runs find it in `.trilium-test-resources`, where the note shows the editor at once.
test("a note offers to download the editor, then runs it, and the editor calls no other server", async ({ trilium, page }) => {
    test.setTimeout(360_000);
    // Every other server is out of reach. Trilium itself asks one for its latest version, from the
    // main frame, which is not counted.
    const fromEditor: string[] = [];
    await page.route(isOutside, (route) => {
        if (route.request().frame() !== page.mainFrame()) {
            fromEditor.push(route.request().url());
        }
        return route.abort();
    });

    await trilium.openNote(await trilium.createNote());
    const frame = trilium.pluginFrame.locator("iframe");
    const offer = trilium.pluginFrame.getByRole("button", { name: "Download the editor..." });
    await expect(frame.or(offer)).toBeVisible();

    if (await offer.isVisible()) {
        await expect(frame).toHaveCount(0);
        await offer.click();
        await trilium.acceptResourceDownload();
    }
    await expect(offer).toHaveCount(0);
    await expect(frame).toHaveAttribute("src", /\/api\/plugins\/drawio\/resources\/editor\/[0-9a-f]{32}\/[\w-]+\/index\.html\?/);

    const editor = frame.contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(editor.locator(".geSidebarContainer").first()).toBeVisible();
    expect(fromEditor).toEqual([]);
});
