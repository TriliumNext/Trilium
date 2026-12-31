import { Plugin } from "ckeditor5";
import type { ViewDocumentClipboardInputEvent } from "ckeditor5";

/** The `mso-spacerun` declaration in a `style` attribute, with its value quoted or not. */
const SPACERUN_DECLARATION = /mso-spacerun\s*:[^;]*;?/gi;

/**
 * Takes `mso-spacerun` off the text spans of a WPS Office paste before `PasteFromOffice` fills
 * them with spaces (ckeditor/ckeditor5#11738).
 */
export default class PasteFromWps extends Plugin {

    static get pluginName() {
        return "PasteFromWps" as const;
    }

    init() {
        // `high`, to rewrite the HTML before `PasteFromOffice` parses it at `low + 10` priority.
        this.listenTo<ViewDocumentClipboardInputEvent>(
            this.editor.editing.view.document,
            "clipboardInput",
            (_evt, data) => {
                if (typeof data.content !== "string") {
                    return;
                }

                const html = withoutSpacerunOnText(data.content);
                if (html !== null) {
                    data.content = html;
                }
            },
            { priority: "high" }
        );
    }

}

/**
 * The HTML with `mso-spacerun` taken off the spans that hold visible text, or `null` if no span
 * does, as in a paste from Word.
 */
export function withoutSpacerunOnText(html: string): string | null {
    if (!html.includes("spacerun")) {
        return null;
    }

    const parsed = new DOMParser().parseFromString(html, "text/html");
    // The same spans that `PasteFromOffice` fills with spaces.
    const textSpans = [ ...parsed.querySelectorAll("span[style*=spacerun]") ]
        .filter((span) => /\S/.test(span.textContent));
    if (!textSpans.length) {
        return null;
    }

    for (const span of textSpans) {
        // The selector only matches spans with a `style` attribute.
        const style = String(span.getAttribute("style")).replace(SPACERUN_DECLARATION, "");
        span.setAttribute("style", style.trim());
    }

    return parsed.documentElement.outerHTML;
}
