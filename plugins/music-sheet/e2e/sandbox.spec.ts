import { expect, test } from "@triliumnext/plugin-sdk/test";

test("the sheet is drawn in a frame that is not shown, without the origin of Trilium, which sends nothing out", async ({ trilium }) => {
    await trilium.openNote(await trilium.createNote({ content: "X:1\nT:Scale\nK:C\nCDEF GABc|" }));
    // The source is in the editor of Trilium, which also shows the sheet, as an image. The frame
    // of the plugin only draws it, off screen.
    await expect(trilium.source).toContainText("T:Scale");
    await expect(trilium.preview).toBeVisible();
    await expect.poll(() => trilium.previewPicture()).toContain(">Scale<");
    expect((await trilium.previewPicture()).match(/data-name="note"/g)).toHaveLength(8);
    await expect(trilium.note.locator("iframe.plugin-frame")).not.toBeInViewport();
    // Nothing of the plugin is in the page: neither its markup, nor a frame in the preview.
    await expect(trilium.note.locator(".note-detail-split-preview-col").locator("svg, iframe")).toHaveCount(0);

    expect(await trilium.probeSandbox()).toEqual({ origin: "null", reached: [] });
});

test("the source is colored by a frame of its own, which reaches nothing, while the preview is hidden", async ({ trilium }) => {
    const note = await trilium.createNote({ content: "X:1\nT:Scale\nK:C\nCDEF GABc|" });
    await trilium.addLabel(note, "displayMode", "source");
    await trilium.openNote(note);
    await expect(trilium.source).toContainText("T:Scale");
    await expect(trilium.note.locator(".note-detail-split-preview-col")).toBeHidden();

    const field = trilium.source.locator(".cm-line", { hasText: "T:Scale" }).locator("span").first();
    const tune = trilium.source.locator(".cm-line", { hasText: "CDEF GABc" }).locator("span").first();
    await expect(field).toHaveText("T:");
    await expect(tune).toHaveText("CDEF");
    expect(await field.getAttribute("class")).not.toBe(await tune.getAttribute("class"));

    expect(await trilium.probeSandbox(trilium.highlighterFrame)).toEqual({ origin: "null", reached: [] });
});
