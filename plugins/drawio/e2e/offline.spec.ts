import { expect, test } from "@triliumnext/plugin-sdk/test";

const isOutside = (url: URL) => url.protocol.startsWith("http") && ![ "127.0.0.1", "localhost" ].includes(url.hostname);

// The first run downloads the editor from GitHub. Later runs find it in `.trilium-test-resources`,
// where the offer to download it is no longer shown.
test("the editor is downloaded once, and then runs without any other server", async ({ trilium, page }) => {
    test.setTimeout(360_000);
    await trilium.openNote(await trilium.createNote());
    const frame = trilium.note.locator("iframe");
    const offer = trilium.note.getByRole("button", { name: "Download" });
    await expect(frame).toBeVisible();

    if (await offer.isVisible()) {
        await expect(frame).toHaveAttribute("src", /^https:\/\/embed\.diagrams\.net\//);
        await offer.click();
        await trilium.acceptResourceDownload();
    }
    await expect(frame).toHaveAttribute("src", /\/api\/plugins\/drawio\/resources\/editor\/[0-9a-f]{12}\/index\.html\?/);
    await expect(offer).toHaveCount(0);

    // Opened again with every other server out of reach.
    const outside: string[] = [];
    await page.route(isOutside, (route) => {
        outside.push(route.request().url());
        return route.abort();
    });
    await page.reload();
    const editor = frame.contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    await expect(editor.locator(".geSidebarContainer").first()).toBeVisible();
    expect(outside).toEqual([]);
});
