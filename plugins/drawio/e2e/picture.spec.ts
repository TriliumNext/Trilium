import { expect, test } from "@triliumnext/plugin-sdk/test";

const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><text x="10" y="50">Saved picture</text></svg>`;

test("without the editor, a note shows the preview it saved and offers the download", async ({ trilium, page, request }) => {
    // The editor is installed in the test instance, so the status says otherwise.
    await page.route(/\/api\/plugins\/drawio\/resources\/editor\?root=/, (route) => route.fulfill({
        json: { installed: false, key: "0".repeat(32) }
    }));

    const empty = await trilium.createNote();
    await trilium.openNote(empty);
    const offer = trilium.pluginFrame.getByRole("button", { name: "Download the editor..." });
    await expect(offer).toBeVisible();
    await expect(trilium.pluginFrame.getByText("which is not on this device yet")).toBeVisible();
    await expect(trilium.pluginFrame.locator("img")).toHaveCount(0);

    const drawn = await trilium.createNote({ title: "Drawn diagram" });
    const response = await request.post("/etapi/attachments", {
        data: { ownerId: drawn.noteId, role: "image", mime: "image/svg+xml", title: "plugin-export.svg", content: PICTURE }
    });
    expect(response.status(), await response.text()).toBe(201);
    await trilium.openNote(drawn);
    await expect(trilium.pluginFrame.getByText("This is a preview of the diagram.")).toBeVisible();
    await expect(offer).toBeVisible();
    const picture = trilium.pluginFrame.getByRole("img", { name: "Drawn diagram" });
    await expect(picture).toBeVisible();
    // The frame cannot load the picture by its address, so Trilium hands it over as a file.
    await expect(picture).toHaveAttribute("src", /^blob:/);
    expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await expect(trilium.pluginFrame.locator("iframe")).toHaveCount(0);
});
