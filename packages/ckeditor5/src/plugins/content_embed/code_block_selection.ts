import {
    type DowncastAttributeEvent, type DowncastSelectionEvent, type Editor, FocusObserver,
    type ModelDeleteContentEvent, type ModelDocumentFragment, type ModelDocumentSelection,
    type ModelDocumentSelectionChangeRangeEvent, type ModelElement,
    type ModelGetSelectedContentEvent, type ModelPosition, type ModelRange, type ModelSelection,
    type ModelWriter, Plugin, type ViewElement, WIDGET_SELECTED_CLASS_NAME
} from "ckeditor5";

import { getContentEmbedAt, isContentEmbed } from "./content_embed.js";

/** The selected part of the code of a code block, as offsets in its source. */
export interface CodeBlockPart {
    /** An element in the embed of the code block. */
    element: Element;
    from: number;
    to: number;
}

/**
 * Lets the selection include only a part of the code of the code blocks at its ends. In the model,
 * a code block is one object, which the selection takes whole. The host shows the selected part
 * and passes it to `select()`. Copying, cutting, deleting and typing over the selection then apply
 * to that part.
 */
export default class CodeBlockSelection extends Plugin {
    private readonly parts = new Map<ModelElement, Omit<CodeBlockPart, "element">>();
    private onEnd: (() => void) | null = null;
    private isSelecting = false;

    static get pluginName() {
        return "CodeBlockSelection" as const;
    }

    init() {
        const { editing, model } = this.editor;
        const dispatcher = editing.downcastDispatcher;

        this.listenTo<ModelDocumentSelectionChangeRangeEvent>(
            model.document.selection, "change:range", () => {
                if (!this.isSelecting) this.clear();
            });
        this.listenTo<DowncastAttributeEvent<ModelElement>>(
            dispatcher, "attribute:source:contentEmbed", (_evt, { item }) => {
                if (this.parts.has(item)) this.clear();
            });

        // Runs before `Widget`, which selects a single block without a selection in the page.
        this.listenTo<DowncastSelectionEvent>(
            dispatcher, "selection", (_evt, { selection }, { consumable, mapper, writer }) => {
                const block = selection.getSelectedElement();
                if (block && this.parts.has(block)) {
                    consumable.consume(selection, "selection");
                    writer.setSelection(
                        writer.createRangeOn(mapper.toViewElement(block) as ViewElement),
                        { backward: selection.isBackward }
                    );
                }
            }, { priority: "high" });
        // Runs after `Widget`, which outlines the blocks in the selection.
        this.listenTo<DowncastSelectionEvent>(
            dispatcher, "selection", (_evt, _data, { mapper, writer }) => {
                for (const block of this.parts.keys()) {
                    writer.removeClass(
                        WIDGET_SELECTED_CLASS_NAME, mapper.toViewElement(block) as ViewElement);
                }
            }, { priority: "lowest" });

        this.listenTo<ModelGetSelectedContentEvent>(
            model, "getSelectedContent", (evt, [ selection ]) => {
                if (this.parts.size && selection.is("documentSelection")) {
                    this.cutCopies(selection, evt.return as ModelDocumentFragment);
                }
            }, { priority: "low" });
        this.listenTo<ModelDeleteContentEvent>(model, "deleteContent", (_evt, [ selection ]) => {
            if (this.parts.size && this.isSelected(selection)) {
                model.change((writer) => this.deleteParts(writer, selection));
            }
        }, { priority: "high" });
    }

    /**
     * Selects what the selection of the page covers, with only `parts` of the code blocks at its
     * ends. Calls `onEnd` once the selection, or the code of one of these blocks, changes.
     */
    select(parts: CodeBlockPart[], onEnd: () => void) {
        const { config, editing, model } = this.editor;
        const pageSelection = document.getSelection();
        /* v8 ignore next -- a page in a window has a selection */
        if (!pageSelection) return;

        this.onEnd = null;
        this.parts.clear();
        // Edited code that the host writes after a delay ends the parts, so it is written first.
        config.get("contentEmbed")?.flushInline?.();
        for (const { element, from, to } of parts) {
            const block = getContentEmbedAt(this.editor, element);
            if (block) this.parts.set(block, { from, to });
        }
        this.onEnd = onEnd;

        const viewSelection = editing.view.domConverter.domSelectionToView(pageSelection);
        const ranges = Array.from(viewSelection.getRanges())
            .map((range) => editing.mapper.toModelRange(range));
        const { isBackward } = viewSelection;
        this.isSelecting = true;
        model.change((writer) => {
            // The model ignores a selection that differs only in its direction.
            if (isBackward !== model.document.selection.isBackward) writer.setSelection(null);
            writer.setSelection(ranges, { backward: isBackward });
        });
        this.isSelecting = false;
        // Updates the outlines when only the parts have changed.
        editing.view.change((writer) => {
            editing.downcastDispatcher.convertSelection(
                model.document.selection, model.markers, writer);
        });
    }

    /** The selected part of the code of `block`, or `undefined` for a block that is not in parts. */
    getPart(block: ModelElement) {
        return this.parts.get(block);
    }

    /** Lets the selection take the code blocks at its ends whole again. */
    clear() {
        const { onEnd } = this;
        this.onEnd = null;
        this.parts.clear();
        onEnd?.();
    }

    /** Whether `selection` covers what the selection of the document does. */
    private isSelected(selection: ModelSelection | ModelDocumentSelection) {
        const { start, end } = getRange(selection);
        const selected = getRange(this.editor.model.document.selection);
        return start.isTouching(selected.start) && end.isTouching(selected.end);
    }

    /** Leaves only the parts in the copies of the code blocks in `fragment`. */
    private cutCopies(selection: ModelDocumentSelection, fragment: ModelDocumentFragment) {
        const { model } = this.editor;
        const copies = getEmbeds(model.createRangeIn(fragment));
        model.change((writer) => {
            for (const [ index, block ] of getEmbeds(getRange(selection)).entries()) {
                const part = this.parts.get(block);
                if (part) {
                    const code = getSource(block).slice(part.from, part.to);
                    writer.setAttribute("source", code, copies[index]);
                }
            }
        });
    }

    /**
     * Deletes the parts from the code, and reduces `selection` to the content between the code
     * blocks, for the model to delete.
     */
    private deleteParts(writer: ModelWriter, selection: ModelSelection | ModelDocumentSelection) {
        const { editing, model: { schema } } = this.editor;
        // The focus reaches the view after a delay, and only a focused view updates the selection
        // of the page.
        editing.view.getObserver(FocusObserver)?.flush();

        let { start, end } = getRange(selection);
        for (const [ block, { from, to } ] of [ ...this.parts ]) {
            const source = getSource(block);
            writer.setAttribute("source", source.slice(0, from) + source.slice(to), block);
            // The first block of the selection is selected up to its end.
            if (to === source.length) {
                start = getTextBeside(this.editor, block, "forward");
                if (end.isBefore(start)) end = start;
            } else {
                end = getTextBeside(this.editor, block, "backward");
                if (start.isAfter(end)) start = end;
            }
        }

        // Two code blocks without text in between have no place for the caret.
        if (start.isEqual(end) && !schema.checkChild(start, "$text")) {
            const attributes = schema.getAttributesWithProperty(
                start.nodeBefore as ModelElement, "copyOnReplace", true);
            const paragraph = writer.createElement("paragraph", attributes);
            writer.insert(paragraph, start);
            start = end = writer.createPositionAt(paragraph, 0);
        }

        const between = writer.createRange(start, end);
        if (selection.is("documentSelection")) {
            writer.setSelection(between);
        } else {
            selection.setTo(between);
        }
    }
}

function getRange(selection: ModelSelection | ModelDocumentSelection) {
    return selection.getFirstRange() as ModelRange;
}

function getEmbeds(range: ModelRange) {
    return Array.from(range.getItems()).filter((item): item is ModelElement =>
        item.is("element") && isContentEmbed(item));
}

function getSource(block: ModelElement) {
    return block.getAttribute("source") as string;
}

/** The position in the text next to `block`, or at the edge of `block` where an object is. */
function getTextBeside(
    editor: Editor, block: ModelElement, direction: "forward" | "backward"
): ModelPosition {
    const { model } = editor;
    const edge = direction === "forward"
        ? model.createPositionAfter(block)
        : model.createPositionBefore(block);
    const range = model.schema.getNearestSelectionRange(edge, direction);
    return range?.isCollapsed ? range.start : edge;
}

declare module "ckeditor5" {
    interface PluginsMap {
        [CodeBlockSelection.pluginName]: CodeBlockSelection;
    }
}
