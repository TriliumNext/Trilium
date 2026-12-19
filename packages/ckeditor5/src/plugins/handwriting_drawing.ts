import { getHandwritingDrawingId } from "@triliumnext/commons/src/lib/notes.js";
import {
    ButtonView,
    Command,
    type DowncastAttributeEvent,
    type Editor,
    ImageUtils,
    type ModelElement,
    ModelLivePosition,
    Plugin,
    type ViewDowncastWriter,
    type ViewElement
} from "ckeditor5";
import bxsEdit from "boxicons/svg/solid/bxs-edit.svg?raw";
import bxsPen from "boxicons/svg/solid/bxs-pen.svg?raw";

import "../theme/handwriting_drawing.css";

export const INSERT_HANDWRITING_COMMAND = "insertHandwriting";
export const EDIT_HANDWRITING_COMMAND = "editHandwriting";
const EDIT_BUTTON_CLASS = "tn-edit-handwriting";

/**
 * What the host answers once the user closes a drawing: the URL of the image that shows it, `null`
 * for a drawing left empty, or `undefined` for one that did not change or could not be opened.
 */
export type EditedHandwriting = string | null | undefined;

/**
 * Draws by hand in a text note. `insertHandwriting` has the host open an empty drawing, and puts the
 * image of it where the caret was once the user closes it. `editHandwriting` opens the drawing of
 * an image again, from the image toolbar or from the button on the image itself.
 */
export default class HandwritingDrawing extends Plugin {

    static get requires() {
        return [ ImageUtils ] as const;
    }

    static get pluginName() {
        return "HandwritingDrawing" as const;
    }

    init() {
        const editor = this.editor;
        const t = editor.t;
        editor.commands.add(INSERT_HANDWRITING_COMMAND, new InsertHandwritingCommand(editor));
        editor.commands.add(EDIT_HANDWRITING_COMMAND, new EditHandwritingCommand(editor));

        // The name that the toolbars, and the saved layouts of them, know the button by.
        this._addButton("drawingCanvas", t("Handwriting"), bxsPen, INSERT_HANDWRITING_COMMAND);
        this._addButton(EDIT_HANDWRITING_COMMAND, t("Edit handwriting"), bxsEdit, EDIT_HANDWRITING_COMMAND);
        this._addImageButtons(t("Edit handwriting"));
    }

    /** `label` arrives translated, as the message registry reads only literal arguments of `t()`. */
    private _addButton(name: string, label: string, icon: string, commandName: string) {
        const editor = this.editor;
        const command = editor.commands.get(commandName);
        editor.ui.componentFactory.add(name, (locale) => {
            const button = new ButtonView(locale);
            button.set({ label, icon, tooltip: true });
            /* v8 ignore next -- `init()` adds both commands before their buttons. */
            if (command) button.bind("isEnabled").to(command);
            this.listenTo(button, "execute", () => void editor.execute(commandName));
            return button;
        });
    }

    /** Puts a button on each image of a drawing in the editing view, which no saved content holds. */
    private _addImageButtons(label: string) {
        const editor = this.editor;
        editor.conversion.for("editingDowncast").add((dispatcher) => {
            for (const imageType of [ "imageBlock", "imageInline" ]) {
                dispatcher.on<DowncastAttributeEvent<ModelElement>>(
                    `attribute:src:${imageType}`,
                    (_evt, { item, attributeNewValue }, { mapper, writer }) => {
                        const widget = mapper.toViewElement(item);
                        /* v8 ignore next -- the image is mapped before its attributes convert. */
                        if (!widget) return;
                        const button = findEditButton(widget);
                        const isDrawing = !!getHandwritingDrawingId(attributeNewValue);
                        if (isDrawing && !button) {
                            addEditButton(writer, widget, label, () => {
                                // The command is enabled by the selection, as of the image toolbar.
                                editor.model.change((modelWriter) => modelWriter.setSelection(item, "on"));
                                void editor.execute(EDIT_HANDWRITING_COMMAND);
                            });
                        } else if (!isDrawing && button) {
                            writer.remove(button);
                        }
                    },
                    { priority: "low" }
                );
            }
        });
    }

}

/** Has the host open an empty drawing, whose image goes where the caret was. */
export class InsertHandwritingCommand extends Command {

    override refresh() {
        const editor = this.editor;
        this.isEnabled = !!editor.config.get("handwritingDrawing")?.edit
            && editor.plugins.get(ImageUtils).isImageAllowed();
    }

    override async execute() {
        const editor = this.editor;
        const model = editor.model;
        const caret = model.document.selection.getLastPosition();
        /* v8 ignore next -- the selection of a document always has a position. */
        if (!caret) return;

        // Follows the caret's place while the drawing is open, through changes synced meanwhile.
        const position = ModelLivePosition.fromPosition(caret, "toPrevious");
        try {
            const src = await editor.config.get("handwritingDrawing")?.edit?.(null);
            if (!isAlive(editor)) return;
            if (src) {
                model.change((writer) => {
                    if (position.root.rootName !== "$graveyard") {
                        writer.setSelection(position.toPosition());
                    }
                    editor.plugins.get(ImageUtils).insertImage({ src }, null, "imageBlock");
                });
            }
            editor.editing.view.focus();
        } finally {
            position.detach();
        }
    }

}

/** Has the host open the drawing of the selected image, and shows the result in its place. */
export class EditHandwritingCommand extends Command {

    override refresh() {
        this.isEnabled = !!this.editor.config.get("handwritingDrawing")?.edit
            && !!getHandwritingDrawingId(this._getSelectedImage()?.getAttribute("src"));
    }

    override async execute() {
        const editor = this.editor;
        const image = this._getSelectedImage();
        const src = image?.getAttribute("src");
        if (!image || typeof src !== "string" || !getHandwritingDrawingId(src)) return;

        const edited = await editor.config.get("handwritingDrawing")?.edit?.(src);
        if (!isAlive(editor)) return;
        if (edited !== undefined) this._showEdited(image, src, edited);
        editor.editing.view.focus();
    }

    private _showEdited(opened: ModelElement, src: string, edited: string | null) {
        const editor = this.editor;
        const imageUtils = editor.plugins.get(ImageUtils);
        // A version of the note loaded meanwhile holds the image as another element.
        const image = isInDocument(opened) ? opened : this._findImage(src);
        if (!image) {
            if (edited) imageUtils.insertImage({ src: edited });
            return;
        }

        editor.model.change((writer) => {
            if (edited === null) {
                writer.remove(image);
                return;
            }
            // The natural size of the old image, unlike the width that the user gave it.
            writer.removeAttribute("width", image);
            writer.removeAttribute("height", image);
            writer.setAttribute("src", edited, image);
            writer.setSelection(image, "on");
        });
        if (edited) imageUtils.setImageNaturalSizeAttributes(image);
    }

    private _findImage(src: string) {
        const { model, plugins } = this.editor;
        for (const root of model.document.getRoots()) {
            for (const { item } of model.createRangeIn(root)) {
                if (item.is("element") && plugins.get(ImageUtils).isImage(item)
                    && item.getAttribute("src") === src) {
                    return item;
                }
            }
        }
        return null;
    }

    private _getSelectedImage() {
        const { model, plugins } = this.editor;
        return plugins.get(ImageUtils).getClosestSelectedImageElement(model.document.selection);
    }

}

function findEditButton(widget: ViewElement) {
    for (const child of widget.getChildren()) {
        if (child.is("uiElement") && child.hasClass(EDIT_BUTTON_CLASS)) return child;
    }
    return undefined;
}

function addEditButton(writer: ViewDowncastWriter, widget: ViewElement, label: string, onClick: () => void) {
    const attributes = { class: `ck ck-reset_all ${EDIT_BUTTON_CLASS}`, title: label };
    const button = writer.createUIElement("span", attributes, function (domDocument) {
        const element = this.toDomElement(domDocument);
        element.setAttribute("role", "button");
        element.setAttribute("aria-label", label);
        element.innerHTML = bxsEdit;
        // Neither drags the image nor opens its toolbar under the drawing.
        element.addEventListener("mousedown", (e) => {
            e.preventDefault();
            e.stopPropagation();
        });
        element.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            onClick();
        });
        return element;
    });
    writer.insert(writer.createPositionAt(widget, "end"), button);
}

function isInDocument(element: ModelElement) {
    const root = element.root;
    return root.is("rootElement") && root.rootName !== "$graveyard";
}

/** Whether `editor` still runs, as it can be closed while its drawing is open. */
function isAlive(editor: Editor) {
    return editor.state !== "destroyed";
}

declare module "ckeditor5" {
    interface EditorConfig {
        handwritingDrawing?: {
            /**
             * Opens the drawing that the image at `src` shows, or an empty one for `null`, and
             * answers once the user closes it.
             */
            edit?(src: string | null): Promise<EditedHandwriting>;
        };
    }
}
