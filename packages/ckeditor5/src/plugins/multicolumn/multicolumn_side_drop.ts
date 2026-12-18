import {
    ClipboardPipeline, DomEmitterMixin, DragDrop, DragDropTarget, type ModelElement, ModelLiveRange,
    type ModelNode, type ModelRange, type ModelWriter, Plugin, type ViewElement
} from "ckeditor5";

import { hasContent } from "../containers/container_content.js";
import { ELEMENTS, getWeights, MAX_COLUMNS, RATIOS_ATTRIBUTE, toRatios } from "./constants.js";

/** The width up to which `multicolumn.css` stacks the columns of a layout, in pixels. */
const STACKED_WIDTH = 500;

/** How far into a block its left side reaches, in pixels. The handle drags beside this side. */
const LEFT_ZONE_WIDTH = 24;

/** How far into a block its right side reaches: a share of its width, within these pixels. */
const RIGHT_ZONE_SHARE = .25;
const MIN_RIGHT_ZONE_WIDTH = 48;
const MAX_RIGHT_ZONE_WIDTH = 160;

/** How far above or below a block the space between the blocks still counts as it, in pixels. */
const BLOCK_MARGIN = 12;

const DROP_LINE_WIDTH = 4;

/** How long the line stays after a `dragleave`, which every move between two elements sends. */
const HIDE_DELAY = 80;

type Side = "left" | "right";

interface SideDrop {
    side: Side;
    /** What the dragged blocks land beside: the column of a layout, or blocks of the note. */
    target: ModelElement | ModelRange;
    /** The box that the line is drawn beside. */
    rect: DOMRect;
}

interface DragData {
    target: ViewElement;
    domEvent: { clientX: number; clientY: number };
    dataTransfer: DataTransfer;
    method?: string;
}

/** The state of `DragDrop`, which it keeps to itself. */
interface DragDropState {
    _draggedRange: ModelLiveRange | null;
    _draggingUid: string;
    _blockMode: boolean;
    _finalizeDragging(moved: boolean): void;
}

/**
 * Puts blocks next to each other: blocks dropped at the left or right side of another block go into
 * a new multicolumn layout with it, and blocks dropped at a side of a column become a new column
 * there. A drag that takes the last block out of a column removes the column, and the layout when
 * only one column is left.
 *
 * Works with every drag of whole blocks that goes through `DragDrop`: from the drag handle, and of
 * a widget such as an image.
 */
export default class MulticolumnSideDrop extends Plugin {

    private readonly domEmitter = new (DomEmitterMixin())();
    /** The pointer itself. A drag handle moves it into the content before it passes an event on. */
    private pointerX = 0;
    private line: HTMLElement | null = null;
    private hideTimeout?: ReturnType<typeof setTimeout>;

    static get pluginName() {
        return "MulticolumnSideDrop" as const;
    }

    static get requires() {
        return [ DragDrop, DragDropTarget, ClipboardPipeline ] as const;
    }

    init() {
        const viewDocument = this.editor.editing.view.document;
        for (const type of [ "dragover", "drop" ] as const) {
            this.domEmitter.listenTo(document, type, (_evt, domEvent: DragEvent) => {
                this.pointerX = domEvent.clientX;
            }, { useCapture: true });
        }
        this.domEmitter.listenTo(document, "dragend", () => this.hideLine(), { useCapture: true });

        this.listenTo(viewDocument, "dragging", (evt, data) => {
            const sideDrop = this.findSideDrop(data as unknown as DragData);
            if (!sideDrop) {
                this.hideLine();
                return;
            }
            this.showLine(sideDrop);
            this.editor.plugins.get(DragDropTarget).removeDropMarker();
            (data as unknown as DragData).dataTransfer.dropEffect = "move";
            evt.stop();
        });
        this.listenTo(viewDocument, "dragleave", () => {
            clearTimeout(this.hideTimeout);
            this.hideTimeout = setTimeout(() => this.hideLine(), HIDE_DELAY);
        });
        this.listenTo(viewDocument, "clipboardInput", (evt, eventData) => {
            const data = eventData as unknown as DragData;
            if (data.method !== "drop") {
                return;
            }
            this.hideLine();
            const sideDrop = this.findSideDrop(data);
            if (sideDrop && this.dragState._draggingUid
                === data.dataTransfer.getData("application/ckeditor5-dragging-uid")) {
                evt.stop();
                this.drop(sideDrop);
            }
        }, { priority: "highest" });

        this.removeColumnsEmptiedByDrops();
    }

    override destroy() {
        this.domEmitter.stopListening();
        this.hideLine();
        super.destroy();
    }

    private get dragState() {
        return this.editor.plugins.get(DragDrop) as unknown as DragDropState;
    }

    /** Removes the column that any other drop takes the last block out of. */
    private removeColumnsEmptiedByDrops() {
        const { editor } = this;
        const pipeline = editor.plugins.get(ClipboardPipeline);
        let source: ModelElement | null = null;
        this.listenTo(pipeline, "contentInsertion", (_evt, data) => {
            const range = data.method === "drop" ? this.dragState._draggedRange : null;
            source = range && getEmptiedColumn(range);
        }, { priority: "highest" });
        // After `DragDrop`, which deletes the dragged blocks at the same priority. It listens first
        // because this plugin requires it.
        this.listenTo(pipeline, "contentInsertion", () => {
            const column = source;
            source = null;
            if (column && !hasContent(column) && column.root.rootName !== "$graveyard") {
                editor.model.change(writer => removeColumn(writer, column));
            }
        }, { priority: "lowest" });
    }

    private findSideDrop({ target, domEvent }: DragData): SideDrop | null {
        const { _draggedRange: dragged, _blockMode: isBlockDrag } = this.dragState;
        const { editor } = this;
        if (!dragged || !isBlockDrag || !dragged.isFlat || editor.isReadOnly
            || !this.fitsInColumn(dragged)) {
            return null;
        }

        const block = this.findBlock(target, domEvent.clientY);
        if (!block) {
            return null;
        }
        const column = this.findColumn(block);
        return column
            ? this.findColumnSide(column, dragged)
            : this.findBlockSide(block, dragged);
    }

    /** The column that `block` is or is in, or the one closest to the pointer in a layout. */
    private findColumn(block: ModelElement): ModelElement | null {
        if (block.is("element", ELEMENTS.column)) {
            return block;
        }
        if (block.parent?.is("element", ELEMENTS.column)) {
            return block.parent as ModelElement;
        }
        if (!block.is("element", ELEMENTS.layout)) {
            return null;
        }
        const columns = [ ...block.getChildren() ] as ModelElement[];
        return columns.find(column => this.pointerX <= (this.getRect(column)?.right ?? 0))
            ?? columns.at(-1) ?? null;
    }

    /** The side of `column` at the pointer, unless the blocks cannot become a column there. */
    private findColumnSide(column: ModelElement, dragged: ModelRange): SideDrop | null {
        const layout = column.parent as ModelElement;
        const source = getEmptiedColumn(dragged);
        const rect = this.getRect(column);
        const isFull = layout.childCount >= MAX_COLUMNS && source?.parent !== layout;
        if (!rect || isFull || source === column || this.isStacked(layout)) {
            return null;
        }
        const side = this.getSide(rect);
        return side && { side, target: column, rect };
    }

    /** The side of `block` at the pointer, unless the two cannot go into a layout there. */
    private findBlockSide(block: ModelElement, dragged: ModelRange): SideDrop | null {
        const { model } = this.editor;
        const target = this.getTargetRange(block);
        const rect = this.getRect(block);
        const parent = block.parent;
        if (!rect || !parent?.is("element") || dragged.isIntersecting(target)
            || !model.schema.checkChild(parent, ELEMENTS.layout)
            || !this.fitsInColumn(target) || this.isStacked(parent)) {
            return null;
        }
        const side = this.getSide(rect);
        return side && { side, target, rect };
    }

    private getSide(rect: DOMRect): Side | null {
        const share = Math.min(rect.width * RIGHT_ZONE_SHARE, MAX_RIGHT_ZONE_WIDTH);
        // A narrow column keeps room for its left side.
        const rightZone = Math.min(Math.max(share, MIN_RIGHT_ZONE_WIDTH), rect.width / 2);
        if (this.pointerX >= rect.right - rightZone) {
            return "right";
        }
        const isLeft = this.pointerX >= rect.left && this.pointerX <= rect.left + LEFT_ZONE_WIDTH;
        return isLeft ? "left" : null;
    }

    /** Whether a layout in `parent`, or `parent` itself if it is one, shows its columns stacked. */
    private isStacked(parent: ModelElement) {
        const dom = this.getDomElement(parent);
        if (!dom) {
            return true;
        }
        const style = getComputedStyle(dom);
        return dom.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
            <= STACKED_WIDTH;
    }

    /** Whether every block in `range` may be in a column, which neither layouts nor footnotes may. */
    private fitsInColumn(range: ModelRange) {
        const { schema } = this.editor.model;
        const context = schema.createContext([ "$root", ELEMENTS.layout, ELEMENTS.column ]);
        return [ ...range.getItems({ shallow: true }) ].every(item => item.is("element")
            && !item.is("element", ELEMENTS.layout) && !item.is("element", "footnoteSection")
            && schema.checkChild(context, item));
    }

    /**
     * The block at `y` that is directly in the note or in a column, around the pointed `target`. At
     * the space between blocks, the closest block: any in a column, and one in reach in the note.
     */
    private findBlock(target: ViewElement, y: number): ModelElement | null {
        const { mapper } = this.editor.editing;
        let view: ViewElement | null = target;
        while (view && !mapper.toModelElement(view)) {
            view = view.parent as ViewElement | null;
        }
        let element = view && mapper.toModelElement(view);
        while (element?.parent?.is("element") && !isBlockHost(element) && !isBlockHost(element.parent)) {
            element = element.parent;
        }
        if (!element || !element.is("rootElement")) {
            return element ?? null;
        }

        for (const child of element.getChildren()) {
            const rect = child.is("element") && this.getRect(child);
            if (rect && y >= rect.top - BLOCK_MARGIN && y <= rect.bottom + BLOCK_MARGIN) {
                return child as ModelElement;
            }
        }
        return null;
    }

    /** `block` with the blocks that belong to it: nested list items, and a collapsed section. */
    private getTargetRange(block: ModelElement) {
        const { editor } = this;
        const { model } = editor;
        let last: ModelNode = block;
        if (block.hasAttribute("listItemId")) {
            const indent = Number(block.getAttribute("listIndent"));
            for (let next = block.nextSibling; next?.hasAttribute("listItemId")
                && (Number(next.getAttribute("listIndent")) > indent
                    || next.getAttribute("listItemId") === block.getAttribute("listItemId"));
                next = next.nextSibling) {
                last = next;
            }
        }
        const range = model.createRange(
            model.createPositionBefore(block), model.createPositionAfter(last));
        return editor.plugins.has("HiddenBlocks")
            ? editor.plugins.get("HiddenBlocks").widenOverHiddenRun(range)
            : range;
    }

    private getDomElement(element: ModelElement) {
        const { mapper, view } = this.editor.editing;
        const viewElement = mapper.toViewElement(element);
        const dom = viewElement && view.domConverter.mapViewToDom(viewElement);
        return dom instanceof HTMLElement ? dom : null;
    }

    private getRect(element: ModelElement) {
        return this.getDomElement(element)?.getBoundingClientRect() ?? null;
    }

    private showLine({ side, rect }: SideDrop) {
        clearTimeout(this.hideTimeout);
        if (!this.line) {
            this.line = document.createElement("div");
            this.line.className = "trilium-multicolumn-drop-line";
            document.body.append(this.line);
        }
        const left = side === "left" ? rect.left - DROP_LINE_WIDTH * 2 : rect.right + DROP_LINE_WIDTH;
        Object.assign(this.line.style, {
            left: `${left}px`, top: `${rect.top}px`, height: `${rect.height}px`
        });
    }

    private hideLine() {
        clearTimeout(this.hideTimeout);
        this.line?.remove();
        this.line = null;
    }

    private drop({ side, target }: SideDrop) {
        const { editor } = this;
        const state = this.dragState;
        const dragged = ModelLiveRange.fromRange(state._draggedRange as ModelLiveRange);
        // Ends the drag without deleting the blocks, which move instead.
        state._finalizeDragging(false);

        const isLtr = editor.locale.contentLanguageDirection === "ltr";
        const where = (side === "left") === isLtr ? "before" : "after";
        editor.model.change(writer => {
            const source = getEmptiedColumn(dragged);
            const column = target.is("element")
                ? insertColumn(writer, target, where, source)
                : wrapInLayout(writer, target, where);
            writer.move(dragged.toRange(), column, 0);
            if (source?.isEmpty) {
                removeColumn(writer, source);
            }
            writer.setSelection(column, "end");
        });
        dragged.detach();
        editor.editing.view.focus();
    }
}

/** Whether blocks of their own are in `element`, next to which a dragged block can land. */
function isBlockHost(element: ModelElement) {
    return element.is("rootElement") || element.is("element", ELEMENTS.column);
}

/** The column whose whole content `range` is, or `null`. */
function getEmptiedColumn(range: ModelRange): ModelElement | null {
    const { start, end } = range;
    const isWhole = start.parent === end.parent && start.parent.is("element", ELEMENTS.column)
        && start.isAtStart && end.isAtEnd;
    return isWhole ? start.parent as ModelElement : null;
}

/** Puts the blocks in `range` into a new layout and returns the empty column on the given side. */
function wrapInLayout(writer: ModelWriter, range: ModelRange, where: "before" | "after") {
    const wrapped = writer.createElement(ELEMENTS.column);
    writer.wrap(range, wrapped);
    const layout = writer.createElement(ELEMENTS.layout, { [RATIOS_ATTRIBUTE]: toRatios([ 1, 1 ]) });
    writer.wrap(writer.createRangeOn(wrapped), layout);
    const column = writer.createElement(ELEMENTS.column);
    writer.insert(column, wrapped, where);
    return column;
}

/**
 * Inserts an empty column next to `sibling` and returns it. It gets the width of `source`, the
 * column that moves there, or else an equal share of the width, which the others give up evenly.
 */
function insertColumn(
    writer: ModelWriter, sibling: ModelElement, where: "before" | "after",
    source: ModelElement | null
) {
    const layout = sibling.parent as ModelElement;
    const weights = getWeights(layout.getAttribute(RATIOS_ATTRIBUTE) as string);
    const weight = source?.parent === layout
        ? weights[source.index as number]
        : weights.reduce((sum, value) => sum + value, 0) / weights.length;
    const column = writer.createElement(ELEMENTS.column);
    writer.insert(column, sibling, where);
    weights.splice(column.index as number, 0, weight);
    writer.setAttribute(RATIOS_ATTRIBUTE, toRatios(weights), layout);
    return column;
}

/** Removes `column`, and its layout too when that would be left with a single column. */
function removeColumn(writer: ModelWriter, column: ModelElement) {
    const layout = column.parent as ModelElement;
    const weights = getWeights(layout.getAttribute(RATIOS_ATTRIBUTE) as string);
    weights.splice(column.index as number, 1);
    writer.remove(column);
    if (layout.childCount > 1) {
        writer.setAttribute(RATIOS_ATTRIBUTE, toRatios(weights), layout);
    } else {
        writer.unwrap(layout.getChild(0) as ModelElement);
        writer.unwrap(layout);
    }
}
