import type { PluginNotePrinter } from "@triliumnext/plugin-sdk";
import { renderAbc } from "abcjs";

/**
 * Draws the first tune of the note for paper: one picture for the title and one per line of
 * music, each as wide as the page, so that a page break falls between two lines.
 */
const printSheet: PluginNotePrinter = ({ content }) => {
    if (!content.trim()) return "";

    // abcjs measures as it draws, so it draws in the document, which is as wide as the paper.
    const sheet = document.createElement("div");
    document.body.appendChild(sheet);
    try {
        renderAbc(sheet, content, { oneSvgPerLine: true, responsive: "resize" });
        for (const line of sheet.children) {
            if (line instanceof HTMLElement) line.style.breakInside = "avoid";
        }
        // Without the element that abcjs drew into: it is an inline block that hides its
        // overflow, which a page cannot break inside.
        return sheet.innerHTML;
    } finally {
        sheet.remove();
    }
};

export default printSheet;
