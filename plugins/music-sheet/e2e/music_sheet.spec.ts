import { expect, test } from "@triliumnext/plugin-sdk/test";

import { COOLEYS } from "./tunes";

test.describe("a music sheet note", () => {
    test("shows the tune as a sheet next to its highlighted source, under the icon of the note type", async ({ trilium }) => {
        const note = await trilium.createNote({ content: COOLEYS });
        await trilium.openNote(note);

        const sheet = trilium.preview.locator("svg");
        await expect(sheet).toHaveCount(1);
        await expect(sheet.locator("[data-name=title]")).toHaveText("Cooley's");
        // Four lines of music, each starting with a clef.
        await expect(sheet.locator("[data-name='staff-extra clef']")).toHaveCount(4);
        // The preview fits the picture to its pane, which needs a viewBox and no fixed size.
        await expect(sheet).toHaveAttribute("viewBox", /^0 0 [\d.]+ [\d.]+$/);
        expect(await sheet.getAttribute("width")).toBeNull();

        await expect(trilium.source).toContainText("T: Cooley's");
        // A header field and a note are colored differently, and a note is colored at all.
        const header = trilium.source.locator(".cm-line", { hasText: "T: Cooley's" }).locator("span").first();
        const tune = trilium.source.locator(".cm-line", { hasText: "EBBA B2 EB" }).locator("span").first();
        await expect(header).toHaveText("T:");
        await expect(tune).toHaveText("EBBA");
        expect(await header.getAttribute("class")).not.toBe(await tune.getAttribute("class"));

        await expect(trilium.noteIcon).toHaveClass(/\bbx-music\b/);
        await expect(trilium.treeNote(note).locator(".fancytree-custom-icon")).toHaveClass(/\bbx-music\b/);
    });

    test("redraws the sheet as the source changes and saves it as the picture of the note", async ({ trilium }) => {
        const note = await trilium.createNote({ content: COOLEYS });
        await trilium.openNote(note);
        const title = trilium.preview.locator("svg [data-name=title]");
        await expect(title).toHaveText("Cooley's");

        await trilium.typeSource("X:1\nT:Scale\nK:C\nCDEF GABc|");
        await expect(title).toHaveText("Scale");
        await expect(trilium.preview.locator("svg [data-name=note]")).toHaveCount(8);

        await expect(async () => {
            const picture = await trilium.savedPicture(note);
            expect(picture).toContain(">Scale<");
            expect(picture).not.toContain("Cooley");
            // The picture is drawn in `currentColor`, which this makes light in a dark theme.
            expect(picture).toContain("prefers-color-scheme: dark");
        }).toPass();
    });

    test("offers sample tunes under an empty note", async ({ trilium }) => {
        const note = await trilium.createNote();
        await trilium.openNote(note);
        await expect(trilium.preview.locator("svg")).toHaveCount(0);

        await trilium.sample("Cooley's").click();
        await expect(trilium.source).toContainText("T: Cooley's");
        await expect(trilium.preview.locator("svg [data-name=title]")).toHaveText("Cooley's");
    });

    test("puts a play button over the sheet and selects the note that is clicked", async ({ trilium }) => {
        const note = await trilium.createNote({ content: "X:1\nT:Scale\nK:C\nCDEF GABc|" });
        await trilium.openNote(note);
        await expect(trilium.previewAction("Play")).toBeEnabled();
        await expect(trilium.previewAction("Stop")).toHaveCount(0);

        // abcjs draws the selected note in red. The sound of the note is not checked.
        const third = trilium.preview.locator("svg [data-name=note]").nth(2);
        await expect(trilium.preview.locator("[fill='#ff0000']")).toHaveCount(0);
        await third.locator(".abcjs-notehead").click();
        await expect(third).toHaveAttribute("fill", "#ff0000");
    });
});
