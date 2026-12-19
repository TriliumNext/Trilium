import { type DowncastInsertEvent, type ModelElement, Paragraph, Plugin } from "ckeditor5";

/**
 * Keeps an empty paragraph at the end of the document, so there is always a line to click into
 * below the last block. Typing into it adds another one in the same undo step. The empty paragraph
 * at the end is left out of the data, so loading a note does not change what it saves.
 */
export default class TrailingParagraph extends Plugin {

    static get requires() {
        return [ Paragraph ] as const;
    }

    static get pluginName() {
        return "TrailingParagraph" as const;
    }

    init() {
        const editor = this.editor;
        const model = editor.model;

        model.document.registerPostFixer((writer) => {
            let changed = false;
            for (const root of model.document.getRoots()) {
                if (root.rootName === "$graveyard" || !model.schema.checkChild(root, "paragraph")) continue;
                const last = root.getChild(root.childCount - 1);
                if (last && isEmptyParagraph(last as ModelElement)) continue;
                writer.insertElement("paragraph", root, "end");
                changed = true;
            }
            return changed;
        });

        editor.data.downcastDispatcher.on<DowncastInsertEvent>("insert:paragraph", (evt, data, conversionApi) => {
            const paragraph = data.item as ModelElement;
            const parent = paragraph.parent;
            if (parent?.is("rootElement") && paragraph.index === parent.childCount - 1 && isEmptyParagraph(paragraph)) {
                conversionApi.consumable.consume(paragraph, evt.name);
            }
        }, { priority: "high" });
    }
}

function isEmptyParagraph(element: ModelElement) {
    return element.is("element", "paragraph") && element.isEmpty;
}
