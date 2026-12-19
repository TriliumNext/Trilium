import { expect, test } from "@triliumnext/plugin-sdk/test";

// Two pages; the first has a shape far to the right, which the print dialog puts on a sheet of its own.
const DIAGRAM = `<mxfile host="embed.diagrams.net"><diagram id="p1" name="One"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>`
    + `<mxCell id="2" value="First &lt;b&gt;bold&lt;/b&gt;" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;" vertex="1" parent="1">`
    + `<mxGeometry x="40" y="40" width="160" height="60" as="geometry"/></mxCell>`
    + `<mxCell id="3" value="Far away" style="ellipse;whiteSpace=wrap;html=1;" vertex="1" parent="1">`
    + `<mxGeometry x="1400" y="40" width="120" height="80" as="geometry"/></mxCell></root></mxGraphModel></diagram>`
    + `<diagram id="p2" name="Two"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>`
    + `<mxCell id="2" value="Second page" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="1">`
    + `<mxGeometry x="40" y="40" width="160" height="60" as="geometry"/></mxCell></root></mxGraphModel></diagram></mxfile>`;

/** US Letter, the page format of a new diagram, in points. */
const LETTER = { width: 612, height: 792 };

// These specs need the editor on the device, which offline.spec.ts downloads.
test("the print dialog of the editor prints its sheets through Trilium, on the paper picked in it", async ({ trilium, page }) => {
    // The browser's print dialog would stop the test; Trilium prints once it has laid out the pages.
    await page.addInitScript(() => {
        window.print = () => document.body.setAttribute("data-printed", "true");
    });
    await trilium.openNote(await trilium.createNote({ content: DIAGRAM }));
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    await expect(editor.locator(".geDiagramContainer")).toBeVisible({ timeout: 45_000 });
    const openPrintDialog = async () => {
        await editor.locator(".geMenubar > a.geItem").filter({ hasText: /^File$/ }).click();
        await editor.locator(".mxPopupMenu tr.mxPopupMenuItem", { hasText: /^Print/ }).click();
        return editor.locator(".geDialog");
    };

    const dialog = await openPrintDialog();
    await dialog.getByText("All Pages").click();
    await dialog.getByRole("button", { name: "Print", exact: true }).click();

    await expect(trilium.printedPages).toHaveCount(3);
    await expect(page.locator("body")).toHaveAttribute("data-printed", "true");
    // The labels are HTML in the SVG, which the sanitizer keeps.
    await expect(trilium.printedPages.nth(0).locator("b")).toHaveText("bold");
    await expect(trilium.printedPages.nth(1)).toContainText("Far away");
    await expect(trilium.printedPages.nth(2)).toContainText("Second page");
    expect(await trilium.printedPageSizes()).toEqual([ LETTER, LETTER, LETTER ]);

    // Once printed, the window is as it was.
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expect(page.locator(".plugin-printed-document")).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveClass(/print-live/);

    // Preview prints too, as Trilium's print dialog has a preview of its own. The dialog keeps All Pages.
    await page.evaluate(() => document.body.removeAttribute("data-printed"));
    await (await openPrintDialog()).getByRole("button", { name: "Preview", exact: true }).click();
    await expect(trilium.printedPages).toHaveCount(3);
    await expect(page.locator("body")).toHaveAttribute("data-printed", "true");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
});

test("the menu of the note prints the picture that the note saved, without the editor", async ({ trilium, page }) => {
    const note = await trilium.createNote({ content: DIAGRAM });
    await trilium.openNote(note);
    const canvas = trilium.pluginFrame.locator("iframe").contentFrame().locator(".geDiagramContainer");
    await expect(canvas).toBeVisible({ timeout: 45_000 });
    // A change saves the picture, which is of the page shown.
    await canvas.click({ position: { x: 600, y: 400 } });
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Delete");
    await page.keyboard.press("ControlOrMeta+Z");
    await expect.poll(() => trilium.savedPicture(note), { timeout: 15_000 }).toContain("Far away");
    const picture = await trilium.savedPicture(note);
    expect(picture).toContain("First");
    expect(picture).not.toContain("Second page");

    await expect(await trilium.openPrintMenuItem()).toBeEnabled();
    await page.keyboard.press("Escape");

    await trilium.openPrintPage(note);
    const image = trilium.printout.locator("img");
    await expect(image).toHaveCount(1);
    expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    expect(await trilium.countPrintedPages()).toBe(1);
});
