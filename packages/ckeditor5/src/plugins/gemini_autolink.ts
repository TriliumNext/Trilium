import {
    Delete, getLastTextLine, LinkEditing, type ModelRange, Plugin, TextWatcher,
    type TextWatcherMatchedDataEvent
} from "ckeditor5";

/** A `gemini://` URL with a host, at the end of the text and preceded by its start or a space. */
const GEMINI_URL_AT_END = /(?:^|\s)(gemini:\/\/[^\s/?#]+\S*)$/i;

/** Punctuation that ends a sentence rather than the URL, as `AutoLink` treats it. */
const TRAILING_PUNCTUATION = "!.:,;?";

/** Links typed `gemini://` URLs, which the fixed URL pattern of `AutoLink` does not match. */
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

            const match = findGeminiUrlAtEnd(text.slice(0, -1));
            return match ? { ...match, trailingLength: match.trailingLength + 1 } : undefined;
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
        const match = findGeminiUrlAtEnd(text);
        if (match) {
            const linkEnd = range.end.getShiftedBy(-match.trailingLength);
            this.applyLink(match.url,
                model.createRange(linkEnd.getShiftedBy(-match.url.length), linkEnd));
        }
    }

    private applyLink(url: string, range: ModelRange) {
        const model = this.editor.model;
        const isLinkAllowed = model.schema.checkAttributeInSelection(
            model.createSelection(range), "linkHref");
        if (!isLinkAllowed || range.start.parent.is("element", "codeBlock")) return;
        for (const item of range.getItems()) {
            if (item.hasAttribute("linkHref")) return;
        }

        model.enqueueChange((writer) => {
            writer.setAttribute("linkHref", url, range);
            model.enqueueChange(() => {
                this.editor.plugins.get(Delete).requestUndoOnBackspace();
            });
        });
    }

}

/** Finds the URL at the end of `text`, and the length of the punctuation that follows it. */
function findGeminiUrlAtEnd(text: string) {
    const trailingLength = TRAILING_PUNCTUATION.includes(text.slice(-1)) ? 1 : 0;
    const url = GEMINI_URL_AT_END.exec(text.slice(0, text.length - trailingLength))?.[1];
    return url ? { url, trailingLength } : undefined;
}
