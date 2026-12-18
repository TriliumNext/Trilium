import {
    ClipboardPipeline, type ClipboardContentInsertionEvent, ImageUtils, type ModelElement, Plugin,
    type ModelWriter
} from "ckeditor5";

/** Configuration injected by the host application (see the editor's `imageDefaultAlignment` config). */
export interface ImageDefaultAlignmentConfig {
    /** Whether a new image goes to the left rather than to the center. Asked for each image. */
    isLeft?(): boolean;
}

/** The style of `image.styles` that puts a block image on the left, with no text beside it. */
const LEFT_STYLE = "alignBlockLeft";

/**
 * Puts new images on the left while the host asks for it: those inserted, uploaded or drawn, and
 * those pasted from outside the editor. The style is the one that the image toolbar sets, so each
 * image can be moved from there, and one copied from a note keeps the place it had.
 */
export default class ImageDefaultAlignment extends Plugin {

    static get requires() {
        return [ ImageUtils, ClipboardPipeline ] as const;
    }

    static get pluginName() {
        return "ImageDefaultAlignment" as const;
    }

    init() {
        const { model, plugins } = this.editor;

        // Every command that adds an image goes through this method. The change around it makes the
        // style part of the same undo step.
        const imageUtils = plugins.get(ImageUtils);
        const insertImage = imageUtils.insertImage.bind(imageUtils);
        imageUtils.insertImage = (...args) => model.change((writer) => {
            const image = insertImage(...args);
            if (image) this._align(writer, image);
            return image;
        });

        this.listenTo<ClipboardContentInsertionEvent>(
            plugins.get(ClipboardPipeline), "contentInsertion", (_evt, { method, sourceEditorId, content }) => {
                if (method !== "paste" || sourceEditorId) return;
                model.change((writer) => {
                    for (const item of writer.createRangeIn(content).getItems()) {
                        if (item.is("element")) this._align(writer, item);
                    }
                });
            });
    }

    private _align(writer: ModelWriter, image: ModelElement) {
        if (!image.is("element", "imageBlock") || image.hasAttribute("imageStyle")) return;
        if (!this.editor.config.get("imageDefaultAlignment")?.isLeft?.()) return;
        writer.setAttribute("imageStyle", LEFT_STYLE, image);
    }

}

declare module "ckeditor5" {
    interface EditorConfig {
        imageDefaultAlignment?: ImageDefaultAlignmentConfig;
    }
}
