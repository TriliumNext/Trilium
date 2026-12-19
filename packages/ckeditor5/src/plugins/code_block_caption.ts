import {
    CodeBlock, type DowncastAttributeEvent, type DowncastConversionApi, type DowncastInsertEvent, type ModelElement,
    Plugin, type UpcastElementEvent, type ViewDowncastWriter, type ViewElement
} from "ckeditor5";

/** The attribute of a `codeBlock` that holds its caption. */
export const CODE_BLOCK_CAPTION_ATTRIBUTE = "codeBlockCaption";

/** The attribute of the `<pre>` that holds the caption of the code block in the data. */
const DATA_ATTRIBUTE = "data-caption";

const CAPTION_CLASS = "tn-code-caption";

/**
 * Gives code blocks a caption, saved as `data-caption` on their `<pre>`. In the editing view the
 * caption is a text field that a UI element puts into the `<code>`, which the model `codeBlock`
 * is bound to; CSS places it at the top of the `<pre>`, after the number of the listing.
 */
export default class CodeBlockCaption extends Plugin {

    static get requires() {
        return [ CodeBlock ] as const;
    }

    static get pluginName() {
        return "CodeBlockCaption" as const;
    }

    init() {
        const editor = this.editor;
        editor.model.schema.extend("codeBlock", { allowAttributes: CODE_BLOCK_CAPTION_ATTRIBUTE });

        this._defineUpcast();
        this._defineDataDowncast();
        this._defineEditingDowncast();
    }

    private _defineUpcast() {
        const captions = new WeakMap<ViewElement, string>();

        // The caption is taken off the `<pre>` before General HTML Support keeps it as an attribute.
        this.editor.data.upcastDispatcher.on<UpcastElementEvent>("element:pre", (evt, data, conversionApi) => {
            const caption = data.viewItem.getAttribute(DATA_ATTRIBUTE);
            if (caption && conversionApi.consumable.consume(data.viewItem, { attributes: [ DATA_ATTRIBUTE ] })) {
                captions.set(data.viewItem, caption);
            }
        }, { priority: "high" });

        this.editor.data.upcastDispatcher.on<UpcastElementEvent>("element:code", (evt, data, conversionApi) => {
            const pre = data.viewItem.parent;
            const caption = pre?.is("element", "pre") ? captions.get(pre) : undefined;
            if (!caption || !data.modelRange) return;
            for (const item of data.modelRange.getItems({ shallow: true })) {
                if (item.is("element", "codeBlock")) {
                    conversionApi.writer.setAttribute(CODE_BLOCK_CAPTION_ATTRIBUTE, caption, item);
                }
            }
        }, { priority: "low" });
    }

    private _defineDataDowncast() {
        this.editor.data.downcastDispatcher.on<DowncastInsertEvent>("insert:codeBlock", (evt, data, conversionApi) => {
            const item = data.item as ModelElement;
            const caption = item.getAttribute(CODE_BLOCK_CAPTION_ATTRIBUTE);
            const pre = conversionApi.mapper.toViewElement(item)?.parent;
            if (typeof caption === "string" && caption && pre?.is("element", "pre")) {
                conversionApi.writer.setAttribute(DATA_ATTRIBUTE, caption, pre);
            }
        }, { priority: "low" });
    }

    private _defineEditingDowncast() {
        const editor = this.editor;
        const dispatcher = editor.editing.downcastDispatcher;
        const placeholder = editor.t("Describe this code");

        const render = (codeBlock: ModelElement, conversionApi: DowncastConversionApi) => {
            const code = conversionApi.mapper.toViewElement(codeBlock);
            if (!code) return;
            const writer = conversionApi.writer;
            for (const child of [ ...code.getChildren() ]) {
                if (child.is("uiElement") && child.hasClass(CAPTION_CLASS)) {
                    writer.remove(child);
                }
            }
            const caption = codeBlock.getAttribute(CODE_BLOCK_CAPTION_ATTRIBUTE);
            insertCaptionField(writer, code, typeof caption === "string" ? caption : "", placeholder,
                (value) => this._setCaption(codeBlock, value));
        };

        dispatcher.on<DowncastInsertEvent>("insert:codeBlock", (evt, data, conversionApi) => {
            render(data.item as ModelElement, conversionApi);
        }, { priority: "low" });

        dispatcher.on<DowncastAttributeEvent>(`attribute:${CODE_BLOCK_CAPTION_ATTRIBUTE}:codeBlock`,
            (evt, data, conversionApi) => {
                if (!conversionApi.consumable.consume(data.item, evt.name)) return;
                render(data.item as ModelElement, conversionApi);
            });
    }

    private _setCaption(codeBlock: ModelElement, value: string) {
        const editor = this.editor;
        if (editor.isReadOnly || codeBlock.root.rootName === "$graveyard") return;
        const caption = value.trim();
        if ((codeBlock.getAttribute(CODE_BLOCK_CAPTION_ATTRIBUTE) ?? "") === caption) return;
        editor.model.change((writer) => {
            if (caption) {
                writer.setAttribute(CODE_BLOCK_CAPTION_ATTRIBUTE, caption, codeBlock);
            } else {
                writer.removeAttribute(CODE_BLOCK_CAPTION_ATTRIBUTE, codeBlock);
            }
        });
    }
}

function insertCaptionField(writer: ViewDowncastWriter, code: ViewElement, caption: string, placeholder: string,
    onCommit: (value: string) => void) {
    const attributes = {
        class: `ck ${CAPTION_CLASS}`,
        contenteditable: "false",
        "data-cke-ignore-events": "true"
    };
    const field = writer.createUIElement("span", attributes, function (domDocument) {
        const domElement = this.toDomElement(domDocument);
        const input = domDocument.createElement("input");
        input.type = "text";
        input.value = caption;
        input.placeholder = placeholder;
        input.spellcheck = false;
        input.addEventListener("change", () => onCommit(input.value));
        input.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === "Escape") {
                event.preventDefault();
                if (event.key === "Escape") input.value = caption;
                input.blur();
            }
            event.stopPropagation();
        });
        domElement.appendChild(input);
        return domElement;
    });
    writer.insert(writer.createPositionAt(code, "end"), field);
}
