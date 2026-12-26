import { A4, expect, test } from "@triliumnext/plugin-sdk/test";

import { BIG_COOLEYS, BIG_COOLEYS_LINES, COOLEYS } from "./tunes";

test.describe("printing a music sheet note", () => {
    test("is offered in the menu of the note", async ({ trilium }) => {
        await trilium.openNote(await trilium.createNote({ content: COOLEYS }));
        await expect(await trilium.openPrintMenuItem()).not.toHaveClass(/\bdisabled\b/);
    });

    test("draws the title and each line of music as a picture of its own, as wide as the page", async ({ trilium }) => {
        await trilium.openPrintPage(await trilium.createNote({ content: BIG_COOLEYS }));

        const pictures = trilium.printout.locator("svg");
        await expect(pictures).toHaveCount(1 + BIG_COOLEYS_LINES);
        await expect(pictures.first().locator("[data-name=title]")).toHaveText("Cooley's");
        await expect(trilium.printout.locator("[data-name='staff-extra clef']")).toHaveCount(BIG_COOLEYS_LINES);

        const pageWidth = A4.width - 2 * A4.margin;
        const pageHeight = A4.height - 2 * A4.margin;
        for (const box of await pictures.evaluateAll((svgs) => svgs.map((svg) => svg.getBoundingClientRect().toJSON()))) {
            expect(box.width).toBeGreaterThan(pageWidth - 2);
            expect(box.width).toBeLessThanOrEqual(pageWidth + 1);
            expect(box.height).toBeLessThan(pageHeight);
        }
        // Paper is white whatever the theme of the app, and the sheet is drawn in the text color.
        expect(await pictures.first().evaluate((svg) => getComputedStyle(svg).color)).toBe("rgb(0, 0, 0)");
    });

    test("breaks a long tune only between two lines of music, starting on the first page", async ({ trilium }) => {
        await trilium.openPrintPage(await trilium.createNote({ content: BIG_COOLEYS }));
        const lines = trilium.printout.locator("svg");
        await expect(lines).toHaveCount(1 + BIG_COOLEYS_LINES);

        // A box that a page cannot break inside is moved whole to the next page, and cut there if
        // it is longer than a page. No such box must hold the tune.
        const unbreakable = await lines.first().evaluate((svg) => {
            const found: string[] = [];
            for (let el = svg.parentElement?.parentElement; el && el !== document.body; el = el.parentElement) {
                const { display, overflowY } = getComputedStyle(el);
                if (display !== "block" || overflowY !== "visible") found.push(`${el.tagName} ${display} ${overflowY}`);
            }
            return found;
        });
        expect(unbreakable).toEqual([]);
        for (const breakInside of await lines.evaluateAll((svgs) => svgs.map((svg) => svg.parentElement && getComputedStyle(svg.parentElement).breakInside))) {
            expect(breakInside).toBe("avoid");
        }

        // The tune is longer than a page, and takes exactly the pages that uncut lines need.
        const pages = await trilium.countPrintedPages();
        expect(pages).toBeGreaterThan(1);
        expect(pages).toBe(await trilium.countPagesWithoutCuts(lines));
    });

    test("prints a short tune on one page, and an empty note as its title alone", async ({ trilium }) => {
        await trilium.openPrintPage(await trilium.createNote({ content: COOLEYS }));
        await expect(trilium.printout.locator("svg")).toHaveCount(5);
        expect(await trilium.countPrintedPages()).toBe(1);

        const empty = await trilium.createNote();
        await trilium.openPrintPage(empty);
        await expect(trilium.printout.locator("svg")).toHaveCount(0);
        await expect(trilium.page.locator("h1")).toHaveText(empty.title);
    });
});
