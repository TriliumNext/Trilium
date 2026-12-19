import { type DowncastInsertEvent, ImageCaptionEditing, ImageUtils, type ModelElement, type ModelWriter, Plugin } from "ckeditor5";

export interface ImageDefaultCaptionConfig {
    /** Whether images and tables show an empty caption to type into. Read when one is added or loaded. */
    isEnabled?(): boolean;
}

/**
 * Gives an image inserted into the note an empty caption, so that its caption field and number show
 * without a trip to the image toolbar. Inline images and images that already have a caption are
 * left alone, and so are pasted ones, which come with their own markup. A table inserted with the
 * `insertTable` command gets an empty caption too.
 *
 * The block images and tables of loaded content get an empty caption as well, outside the undo
 * history. Empty captions of images and tables are left out of the data, so loading a note does not
 * change what it saves.
 */
export default class ImageDefaultCaption extends Plugin {

    static get requires() {
        return [ ImageUtils, ImageCaptionEditing ] as const;
    }

    static get pluginName() {
        return "ImageDefaultCaption" as const;
    }

    init() {
        const { model, plugins } = this.editor;

        // Every command that adds an image goes through this method. The change around it makes the
        // caption part of the same undo step.
        const imageUtils = plugins.get(ImageUtils);
        this._captionNewTables();
        this._captionLoadedBlocks();
        this._leaveEmptyCaptionsOutOfData();

        const insertImage = imageUtils.insertImage.bind(imageUtils);
        imageUtils.insertImage = (...args) => model.change((writer) => {
            const image = insertImage(...args);
            if (image) this._addCaption(writer, image);
            return image;
        });
    }

    private _captionNewTables() {
        const editor = this.editor;
        const insertTable = editor.commands.get("insertTable");
        if (!insertTable || !editor.model.schema.checkChild([ "table" ], "caption")) return;

        // The change around the command makes the caption part of its undo step.
        const execute = insertTable.execute.bind(insertTable);
        insertTable.execute = (...args) => editor.model.change((writer) => {
            const result = execute(...args);
            if (!editor.config.get("imageDefaultCaption")?.isEnabled?.()) return result;
            const table = editor.model.document.selection.getFirstPosition()?.findAncestor("table");
            if (table && ![ ...table.getChildren() ].some((child) => child.is("element", "caption"))) {
                writer.appendElement("caption", table);
            }
            return result;
        });
    }

    private _captionLoadedBlocks() {
        const editor = this.editor;
        const model = editor.model;
        editor.data.on("set", () => {
            if (!editor.config.get("imageDefaultCaption")?.isEnabled?.()) return;
            const root = model.document.getRoot();
            if (!root) return;
            const uncaptioned: ModelElement[] = [];
            for (const { item } of model.createRangeIn(root)) {
                if (item.is("element") && isCaptionedBlock(item) && !hasCaption(item)
                    && model.schema.checkChild(item, "caption")) {
                    uncaptioned.push(item);
                }
            }
            if (!uncaptioned.length) return;
            model.enqueueChange({ isUndoable: false }, (writer) => {
                for (const block of uncaptioned) writer.appendElement("caption", block);
            });
        }, { priority: "low" });
    }

    private _leaveEmptyCaptionsOutOfData() {
        this.editor.data.downcastDispatcher.on<DowncastInsertEvent>("insert:caption", (evt, data, conversionApi) => {
            const caption = data.item;
            if (caption.is("element") && caption.isEmpty && caption.parent?.is("element")
                && isCaptionedBlock(caption.parent)) {
                conversionApi.consumable.consume(caption, evt.name);
            }
        }, { priority: "high" });
    }

    private _addCaption(writer: ModelWriter, image: ModelElement) {
        if (!image.is("element", "imageBlock") || !this.editor.config.get("imageDefaultCaption")?.isEnabled?.()) return;
        const hasCaption = [ ...image.getChildren() ].some((child) => child.is("element", "caption"));
        if (!hasCaption) writer.appendElement("caption", image);
    }
}

declare module "ckeditor5" {
    interface EditorConfig {
        imageDefaultCaption?: ImageDefaultCaptionConfig;
    }
}

function isCaptionedBlock(element: ModelElement) {
    return element.name === "imageBlock" || element.name === "table";
}

function hasCaption(element: ModelElement) {
    return [ ...element.getChildren() ].some((child) => child.is("element", "caption"));
}
