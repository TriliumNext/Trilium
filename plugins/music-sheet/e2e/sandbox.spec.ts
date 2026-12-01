import { expect, test } from "@triliumnext/plugin-sdk/test";

test("the sheet is drawn in a frame without the origin of Trilium, which sends nothing out", async ({ trilium }) => {
    await trilium.openNote(await trilium.createNote({ content: "X:1\nT:Scale\nK:C\nCDEF GABc|" }));
    // The source is in the editor of Trilium, and the sheet in the frame of the plugin.
    await expect(trilium.source).toContainText("T:Scale");
    await expect(trilium.note.locator(".svg-preview-root")).toHaveCount(0);
    const notes = trilium.preview.locator("svg [data-name=note]");
    await expect(notes).toHaveCount(8);

    // The elements that abcjs drew are the ones on screen: a click selects the note, in red.
    await notes.nth(2).locator(".abcjs-notehead").click();
    await expect(notes.nth(2)).toHaveAttribute("fill", "#ff0000");

    expect(await trilium.probeSandbox()).toEqual({ origin: "null", reached: [] });
});

test("the source is colored by a frame of its own, which reaches nothing, while the preview is hidden", async ({ trilium }) => {
    const note = await trilium.createNote({ content: "X:1\nT:Scale\nK:C\nCDEF GABc|" });
    await trilium.addLabel(note, "displayMode", "source");
    await trilium.openNote(note);
    await expect(trilium.source).toContainText("T:Scale");
    await expect(trilium.note.locator(".note-detail-split-preview-col")).toBeHidden();

    // The tokenizer is a script of its own, which needs no preview: the sheet is not drawn.
    await expect(trilium.preview.locator("svg")).toHaveCount(0);
    const field = trilium.source.locator(".cm-line", { hasText: "T:Scale" }).locator("span").first();
    const tune = trilium.source.locator(".cm-line", { hasText: "CDEF GABc" }).locator("span").first();
    await expect(field).toHaveText("T:");
    await expect(tune).toHaveText("CDEF");
    expect(await field.getAttribute("class")).not.toBe(await tune.getAttribute("class"));

    expect(await trilium.probeSandbox(trilium.highlighterFrame)).toEqual({ origin: "null", reached: [] });
});
