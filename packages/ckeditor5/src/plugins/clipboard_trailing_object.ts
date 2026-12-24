import {
    type ClipboardOutputTransformationEvent, ClipboardPipeline, type ModelElement, Plugin,
    priorities
} from "ckeditor5";

/**
 * Keeps a divider, an image, an embed or a code block that follows a copied, cut or dragged list.
 *
 * `ListEditing` removes the last copied block when it is empty and follows only list items, to drop
 * a trailing empty paragraph. It checks `isEmpty`, which is also true for an object that keeps its
 * content in attributes. The object gets a child until that check has run.
 */
export default class ClipboardTrailingObject extends Plugin {

    static get requires() {
        return [ ClipboardPipeline ] as const;
    }

    static get pluginName() {
        return "ClipboardTrailingObject" as const;
    }

    init() {
        const model = this.editor.model;
        const pipeline = this.editor.plugins.get(ClipboardPipeline);
        let filledObject: ModelElement | null = null;

        this.listenTo<ClipboardOutputTransformationEvent>(
            pipeline,
            "outputTransformation",
            (_evt, { content }) => {
                const last = content.getChild(content.childCount - 1);
                if (last?.is("element") && last.isEmpty && model.schema.isObject(last)) {
                    model.change((writer) => writer.appendText("-", last));
                    filledObject = last;
                }
            },
            { priority: "high" }
        );

        // `ClipboardPipeline` converts the content at `low`.
        this.listenTo<ClipboardOutputTransformationEvent>(
            pipeline,
            "outputTransformation",
            () => {
                if (filledObject) {
                    const range = model.createRangeIn(filledObject);
                    model.change((writer) => writer.remove(range));
                    filledObject = null;
                }
            },
            { priority: priorities.get("low") + 1 }
        );
    }

}
