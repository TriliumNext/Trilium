import {
    type ClipboardOutputTransformationEvent, ClipboardPipeline, type ModelElement, Plugin,
    priorities
} from "ckeditor5";

/**
 * Gives a trailing empty object a temporary child so `ListEditing` keeps it on copy, cut or drag.
 * Removes the child before `ClipboardPipeline` converts the content.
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
