import {
    Delete, getLastTextLine, LinkEditing, type ModelRange, Plugin, TextWatcher,
    type TextWatcherMatchedDataEvent
} from "ckeditor5";

/** A `gemini://` URL with a host, at the end of the text and preceded by its start or a space. */
const GEMINI_URL_AT_END = /(?:^|\s)(gemini:\/\/[^\s/?#]+\S*)$/i;

/** Punctuation that ends a sentence rather than the URL, as `AutoLink` treats it. */
const TRAILING_PUNCTUATION = "!.:,;?";

/**
 * Turns a typed `gemini://` URL into a link, as `AutoLink` does for `http(s)` and `www.` URLs.
 *
 * `AutoLink` matches URLs with a fixed regular expression that offers no way to add a scheme, so
 * this plugin applies the same three triggers to `gemini://` URLs: a space typed after the URL,
 * <kbd>Enter</kbd> and <kbd>Shift</kbd>+<kbd>Enter</kbd>.
 */
export default class GeminiAutoLink extends Plugin {

    static get requires() {
        return [ Delete, LinkEditing ] as const;
    }

    static get pluginName() {
        return "GeminiAutoLink" as const;
    }

    init() {
        const editor = this.editor;
        const watcher = new TextWatcher(editor.model, (text) => {
            if (!text.endsWith(" ") || text.endsWith("  ")) return;

            let candidate = text.slice(0, -1);
            if (TRAILING_PUNCTUATION.includes(candidate.slice(-1))) {
                candidate = candidate.slice(0, -1);
            }

            const url = getGeminiUrlAtEnd(candidate);
            return url ? { url, trailingLength: text.length - candidate.length } : undefined;
        });

        watcher.on<TextWatcherMatchedDataEvent<{ url: string; trailingLength: number }>>(
            "matched:data",
            (_evt, { batch, range, url, trailingLength }) => {
                if (!batch.isTyping) return;

                const linkEnd = range.end.getShiftedBy(-trailingLength);
                const linkStart = linkEnd.getShiftedBy(-url.length);
                this.applyLink(url, editor.model.createRange(linkStart, linkEnd));
            }
        );
    }

    afterInit() {
        const model = this.editor.model;

        this.editor.commands.get("enter")?.on("execute", () => {
            const position = model.document.selection.getFirstPosition();
            if (!position) return;

            const previousBlock = position.parent.is("element")
                ? position.parent.previousSibling
                : null;
            this.applyLinkAtRangeEnd(previousBlock?.is("element")
                ? model.createRangeIn(previousBlock)
                : model.createRange(model.createPositionAt(position.parent, 0), position));
        });

        this.editor.commands.get("shiftEnter")?.on("execute", () => {
            const position = model.document.selection.getFirstPosition();
            if (!position) return;

            this.applyLinkAtRangeEnd(model.createRange(
                model.createPositionAt(position.parent, 0), position.getShiftedBy(-1)));
        });
    }

    private applyLinkAtRangeEnd(rangeToCheck: ModelRange) {
        const model = this.editor.model;
        const { text, range } = getLastTextLine(rangeToCheck, model);
        const url = getGeminiUrlAtEnd(text);
        if (url) {
            this.applyLink(url, model.createRange(range.end.getShiftedBy(-url.length), range.end));
        }
    }

    private applyLink(url: string, range: ModelRange) {
        const model = this.editor.model;
        const isLinkAllowed = model.schema.checkAttributeInSelection(
            model.createSelection(range), "linkHref");
        if (!isLinkAllowed || range.start.parent.is("element", "codeBlock")
            || range.start.nodeAfter?.hasAttribute("linkHref")) return;

        model.enqueueChange((writer) => {
            writer.setAttribute("linkHref", url, range);
            model.enqueueChange(() => {
                this.editor.plugins.get(Delete).requestUndoOnBackspace();
            });
        });
    }

}

function getGeminiUrlAtEnd(text: string) {
    return GEMINI_URL_AT_END.exec(text)?.[1] ?? null;
}
