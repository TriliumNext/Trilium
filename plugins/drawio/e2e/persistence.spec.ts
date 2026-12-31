import { expect, type Locator, test } from "@triliumnext/plugin-sdk/test";

// These specs need the editor on the device, which offline.spec.ts downloads and which runs first.

const diagram = (label: string) => `<mxfile><diagram id="page" name="Page-1"><mxGraphModel><root>`
    + `<mxCell id="0"/><mxCell id="1" parent="0"/>`
    + `<mxCell id="box" value="${label}" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="1">`
    + `<mxGeometry x="40" y="40" width="160" height="60" as="geometry"/></mxCell>`
    + `</root></mxGraphModel></diagram></mxfile>`;

test("a diagram loads from the note, saves each change with its picture, and loads again", async ({ trilium, page }) => {
    const note = await trilium.createNote({ content: diagram("First box") });
    await trilium.openNote(note);
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    const canvas = editor.locator(".geDiagramContainer");
    await expect(canvas).toBeVisible({ timeout: 45_000 });
    await expect(canvas.getByText("First box")).toBeVisible();
    // Loading the note is no change to save.
    await page.waitForTimeout(2_000);
    expect(await trilium.savedContent(note)).toBe(diagram("First box"));

    await canvas.click({ position: { x: 600, y: 400 } });
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Delete");
    await expect(canvas.getByText("First box")).toHaveCount(0);
    await expect.poll(() => trilium.savedContent(note), { timeout: 15_000 }).not.toContain("First box");
    // Saved as plain XML, which search and revisions can read.
    expect(await trilium.savedContent(note)).toMatch(/^<mxfile[^>]*>\s*<diagram [^>]*>\s*<mxGraphModel/);

    await page.keyboard.press("ControlOrMeta+Z");
    await expect(canvas.getByText("First box")).toBeVisible();
    await expect.poll(() => trilium.savedContent(note), { timeout: 15_000 }).toContain("First box");
    await expect.poll(async () => await trilium.savedPicture(note), { timeout: 15_000 }).toContain("First box");

    // Trilium has saved, so the editor does not ask whether to leave.
    const dialogs: string[] = [];
    page.on("dialog", (dialog) => {
        dialogs.push(dialog.type());
        void dialog.accept();
    });
    await page.reload();
    expect(dialogs).toEqual([]);
    await expect(canvas).toBeVisible({ timeout: 45_000 });
    await expect(canvas.getByText("First box")).toBeVisible();
});

test("a diagram saved elsewhere replaces the one shown", async ({ trilium, request }) => {
    const note = await trilium.createNote({ content: diagram("Before") });
    await trilium.openNote(note);
    const canvas = trilium.pluginFrame.locator("iframe").contentFrame().locator(".geDiagramContainer");
    await expect(canvas.getByText("Before")).toBeVisible({ timeout: 45_000 });

    const response = await request.put(`/etapi/notes/${note.noteId}/content`, {
        data: diagram("After"), headers: { "Content-Type": "text/plain" }
    });
    expect(response.status()).toBe(204);
    await expect(canvas.getByText("After")).toBeVisible();
    await expect(canvas.getByText("Before")).toHaveCount(0);
});

test("switching to another diagram keeps the editor and saves each diagram to its own note", async ({ trilium, page }) => {
    const first = await trilium.createNote({ content: diagram("First note") });
    const second = await trilium.createNote({ content: diagram("Second note") });
    await trilium.openNote(first);
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    const canvas = editor.locator(".geDiagramContainer");
    await expect(canvas.getByText("First note")).toBeVisible({ timeout: 45_000 });
    // A mark on the document of the editor, which a reload would lose.
    await editor.evaluate((body) => body.setAttribute("data-loaded-once", ""));

    // Through the tree, as the user switches notes in a tab.
    await trilium.treeNote(second).click();
    await expect(canvas.getByText("Second note")).toBeVisible();
    await expect(canvas.getByText("First note")).toHaveCount(0);
    await expect(editor).toHaveAttribute("data-loaded-once", "");

    await canvas.click({ position: { x: 600, y: 400 } });
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Delete");
    await expect.poll(() => trilium.savedContent(second), { timeout: 15_000 }).not.toContain("Second note");

    await trilium.treeNote(first).click();
    await expect(canvas.getByText("First note")).toBeVisible();
    await expect(editor).toHaveAttribute("data-loaded-once", "");
    expect(await trilium.savedContent(first)).toBe(diagram("First note"));
});

test("a read-only diagram cannot be changed until the badge makes it editable", async ({ trilium, page }) => {
    const note = await trilium.createNote({ content: diagram("Locked box") });
    await trilium.addLabel(note, "readOnly");
    await trilium.openNote(note);
    const canvas = trilium.pluginFrame.locator("iframe").contentFrame().locator(".geDiagramContainer");
    await expect(canvas.getByText("Locked box")).toBeVisible({ timeout: 45_000 });
    await expect(trilium.readOnlyBadge).toHaveClass(/read-only-badge/);

    await canvas.click({ position: { x: 600, y: 400 } });
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Delete");
    await page.waitForTimeout(1_000);
    await expect(canvas.getByText("Locked box")).toBeVisible();

    await trilium.readOnlyBadge.click();
    await expect(trilium.readOnlyBadge).toHaveClass(/temporarily-editable-badge/);
    await canvas.getByText("Locked box").waitFor();
    await canvas.click({ position: { x: 600, y: 400 } });
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.press("Delete");
    await expect(canvas.getByText("Locked box")).toHaveCount(0);
    await expect.poll(() => trilium.savedContent(note), { timeout: 15_000 }).not.toContain("Locked box");
});

test("what gets past the lock of a read-only diagram is undone, and editing once unlocked is kept", async ({ trilium, page }) => {
    // The toolbar hides the table button in a narrower editor.
    await page.setViewportSize({ width: 1600, height: 900 });
    const note = await trilium.createNote({ content: diagram("Locked box") });
    await trilium.addLabel(note, "readOnly");
    await trilium.openNote(note);
    const editor = trilium.pluginFrame.locator("iframe").contentFrame().locator("body");
    const canvas = editor.locator(".geDiagramContainer");
    await expect(canvas.getByText("Locked box")).toBeVisible({ timeout: 45_000 });

    // The table button of the toolbar stays enabled in a read-only editor, which draw.io does not lock.
    await editor.locator(".geToolbar a.geButton[title='Table']").click();
    await editor.locator(".mxPopupMenu td").first().click();
    await expect.poll(() => liveDiagram(trilium.pluginFrame.locator("iframe")), { timeout: 10_000 }).not.toContain("shape=table");

    await trilium.readOnlyBadge.click();
    await expect(trilium.readOnlyBadge).toHaveClass(/temporarily-editable-badge/);
    expect(await liveDiagram(trilium.pluginFrame.locator("iframe"))).not.toContain("shape=table");
    await editor.locator(".geToolbar a.geButton[title='Table']").click();
    await editor.locator(".mxPopupMenu td").first().click();
    await expect.poll(() => trilium.savedContent(note), { timeout: 15_000 }).toContain("shape=table");
    expect(await trilium.savedContent(note)).toContain("Locked box");

    // Locked again, the editor keeps what was saved while it was editable.
    await trilium.readOnlyBadge.click();
    await expect(trilium.readOnlyBadge).toHaveClass(/read-only-badge/);
    await page.waitForTimeout(1_000);
    expect(await liveDiagram(trilium.pluginFrame.locator("iframe"))).toContain("shape=table");
    expect(await trilium.savedContent(note)).toContain("shape=table");
});

/** The diagram that the editor shows, as draw.io exports it. */
async function liveDiagram(frame: Locator) {
    return frame.evaluate((element) => new Promise<string>((resolve) => {
        const target = (element as HTMLIFrameElement).contentWindow;
        const onMessage = (event: MessageEvent) => {
            if (event.source !== target || typeof event.data !== "string") return;
            const message = JSON.parse(event.data);
            if (message.event !== "export" || !message.message?.probe) return;
            window.removeEventListener("message", onMessage);
            resolve(message.xml);
        };
        window.addEventListener("message", onMessage);
        target?.postMessage(JSON.stringify({ action: "export", format: "xml", probe: true }), "*");
    }));
}
