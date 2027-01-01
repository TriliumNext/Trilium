import { expect, test } from "@triliumnext/plugin-sdk/test";

import { COOLEYS } from "./tunes";

test.describe("a music sheet note", () => {
    test("shows the tune as a sheet next to its highlighted source, under the icon of the note type", async ({ trilium }) => {
        const note = await trilium.createNote({ content: COOLEYS });
        await trilium.openNote(note);

        // The sheet is a picture, which Trilium shows as an image in its own viewer.
        await expect(trilium.preview).toBeVisible();
        await expect.poll(() => trilium.previewPicture()).toContain(">Cooley's<");
        const sheet = await trilium.previewPicture();
        // Four lines of music, each starting with a clef.
        expect(sheet.match(/data-name="staff-extra clef"/g)).toHaveLength(4);
        // The preview fits the picture to its pane, which needs a viewBox and no fixed size.
        const [ root ] = sheet.match(/<svg\b[^>]*>/) ?? [];
        expect(root).toMatch(/ viewBox="0 0 [\d.]+ [\d.]+"/);
        expect(root).not.toMatch(/ (width|height)=/);
        // The viewer is the one of every picture, so it zooms.
        await expect(trilium.previewControls).toContainText("100%");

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
        await expect.poll(() => trilium.previewPicture()).toContain(">Cooley's<");

        await trilium.typeSource("X:1\nT:Scale\nK:C\nCDEF GABc|");
        await expect.poll(() => trilium.previewPicture()).toContain(">Scale<");
        expect((await trilium.previewPicture()).match(/data-name="note"/g)).toHaveLength(8);

        await expect(async () => {
            const picture = await trilium.savedPicture(note);
            expect(picture).toContain(">Scale<");
            expect(picture).not.toContain("Cooley");
            // The picture is drawn in `currentColor`, which this makes light in a dark theme.
            expect(picture).toContain("prefers-color-scheme: dark");
            // What the note saved is what the preview shows.
            expect(picture).toBe(await trilium.previewPicture());
        }).toPass();
    });

    test("offers sample tunes under an empty note", async ({ trilium }) => {
        const note = await trilium.createNote();
        await trilium.openNote(note);
        await expect(trilium.preview).toHaveCount(0);

        await trilium.sample("Cooley's").click();
        await expect(trilium.source).toContainText("T: Cooley's");
        await expect.poll(() => trilium.previewPicture()).toContain(">Cooley's<");
    });

    test("plays the tune with the sounds that the plugin ships, from the button next to the zoom buttons", async ({ trilium, page }) => {
        const sounds: string[] = [];
        const refused: string[] = [];
        page.on("requestfinished", (request) => void (request.url().endsWith(".mp3") && sounds.push(request.url())));
        page.on("requestfailed", (request) => void refused.push(`${request.failure()?.errorText}: ${request.url()}`));
        const note = await trilium.createNote({ content: "X:1\nT:Scale\nK:C\nCDEF GABc|" });
        await trilium.openNote(note);
        await expect(trilium.previewAction("Play")).toBeEnabled();
        await expect(trilium.previewAction("Stop")).toHaveCount(0);
        await expect(trilium.previewControls.getByRole("button", { name: "Play", exact: true })).toBeVisible();

        // The button is in the page and the synthesizer in the frame of the plugin, which is
        // allowed to start the sound of a click made in the page. `active` marks a tune that plays,
        // not one that still loads.
        await trilium.previewAction("Play").click();
        await expect(trilium.previewAction("Stop")).toHaveClass(/\bactive\b/);
        // The eight notes of the scale, each from the server of Trilium and from no other.
        expect(sounds).toHaveLength(8);
        const { origin } = new URL(page.url());
        for (const sound of sounds) {
            expect(sound).toMatch(/\/acoustic_grand_piano-mp3\/[A-G]b?\d\.mp3$/);
            expect(new URL(sound).origin).toBe(origin);
        }
        expect(refused).toEqual([]);

        // While the tune plays, the sheet on display is the picture with the notes that sound in
        // another color. It replaces the picture only on screen: the saved one has no such note.
        const saved = await trilium.savedPicture(note);
        const marked = /<g\b[^>]*style="color: [^"]+;?"/;
        expect(saved).not.toMatch(marked);
        await expect.poll(() => trilium.previewPicture()).toMatch(marked);
        // The viewer keeps its place: it is the same image, with another picture.
        await expect(trilium.previewControls).toContainText("100%");

        await trilium.previewAction("Stop").click();
        await expect(trilium.previewAction("Play")).toBeEnabled();
        await expect.poll(() => trilium.previewPicture()).toBe(saved);
        expect(await trilium.savedPicture(note)).toBe(saved);
    });
});
