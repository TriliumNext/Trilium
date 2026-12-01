import { expect, test } from "@triliumnext/plugin-sdk/test";

// These specs need the editor on the device, which offline.spec.ts downloads and which runs first.

test("the editor takes the full width of the note, not the width set for text", async ({ trilium, page }) => {
    await page.setViewportSize({ width: 2400, height: 900 });
    await trilium.openNote(await trilium.createNote());
    const frame = trilium.pluginFrame.locator("iframe");
    await expect(frame.contentFrame().locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });

    await expect(trilium.noteSplit).toHaveClass(/full-content-width/);
    // Wider than the 1200px that text is limited to by default, which the pane is here.
    const split = await trilium.noteSplit.boundingBox();
    const editor = await frame.boundingBox();
    expect(split?.width).toBeGreaterThan(1250);
    expect(Math.abs((editor?.width ?? 0) - (split?.width ?? 0))).toBeLessThan(1);
});
