import type { ScrollFadeState, ScrollFadeWatch } from "@triliumnext/commons";
import {
    NO_SCROLL_FADE, SCROLL_FADE_CLASSES, watchScrollFade
} from "@triliumnext/commons/src/lib/scroll_fade.js";
import {
    type EditingView, type ModelElement, TableScrollEditing, type ViewDowncastWriter,
    type ViewElement
} from "ckeditor5";

import { getTableFadeClasses } from "./table_scroll_read_only.js";

/** The CSS property that sets the width a table takes as its full width. */
export const REFERENCE_WIDTH_PROPERTY = "--table-reference-width";

/** The width of the visible part of a scrolling table, which sizes its edge fades. */
export const VIEWPORT_WIDTH_PROPERTY = "--table-viewport-width";

const OVERFLOWING_CLASS = "ck-table-overflowing";
const OVERFLOWING_SELECTOR = `figure.table.${OVERFLOWING_CLASS}`;

/** The passes of `updateContentOverflow()` in one render. */
const MAX_CONTENT_OVERFLOW_PASSES = 5;

/**
 * CKEditor's `TableScrollEditing`, which lets a table wider than the editable scroll sideways,
 * extended in two ways:
 *
 * - A table also scrolls when its content is wider than the editable, whatever its saved width.
 * - Where the editable sets `--table-reference-width`, a percentage width is a share of it instead
 *   of the editable's width, and a table with no width spans all of it. The mobile layout sets it
 *   to the maximum content width.
 *
 * The plugin keeps the upstream name, which `TableColumnResizeEditing` looks up to let a table grow
 * past the editable. Column resizing is off while a reference width applies, because the resizer
 * computes percentages of the editable's width.
 *
 * The edges that a scrolling table continues past fade through `scroll_fade.css`. The fade masks
 * the `table` instead of the figure, so the widget outline and controls of the figure stay whole.
 */
export default class TriliumTableScroll extends TableScrollEditing {

    /** The figures of the tables that scroll because their content is wider than the editable. */
    private readonly contentOverflowing = new WeakSet<ViewElement>();

    /** The edge fades of the scrolling tables, by view `table`. */
    private readonly fades = new Map<ViewElement, TableFade>();

    /** Whether `updateContentOverflow()` runs, so a render that its changes cause queues a pass. */
    private isUpdatingContentOverflow = false;

    /** Whether a render during `updateContentOverflow()` asks for another pass. */
    private needsContentOverflowCheck = false;

    private readonly onContentLoad = () => this.updateContentOverflow();

    /** The editable that `onContentLoad` listens to. */
    private loadTarget: HTMLElement | undefined;

    override init() {
        super.init();

        const { editor } = this;
        this.listenTo(editor.editing.view, "render", () => {
            this.updateContentOverflow();
            this.updateFades();
        });
        editor.once("ready", () => {
            // An image that loads after a render can make its table wider.
            this.loadTarget = editor.editing.view.getDomRoot();
            this.loadTarget?.addEventListener("load", this.onContentLoad, true);

            if (this.readReferenceWidth() !== null && editor.plugins.has("TableColumnResize")) {
                editor.plugins.get("TableColumnResize").forceDisabled("TriliumTableScroll");
            }
        });
    }

    override destroy() {
        this.loadTarget?.removeEventListener("load", this.onContentLoad, true);
        for (const { watch } of this.fades.values()) {
            watch.disconnect();
        }
        this.fades.clear();
        super.destroy();
    }

    override _updateTableScrollOverflowState(
        table: ModelElement,
        tableWidthOverride?: string | null
    ) {
        // The upstream state replaces the content overflow, which the next render checks again.
        const viewFigure = this.editor.editing.mapper.toViewElement(table);
        if (viewFigure && this.contentOverflowing.delete(viewFigure)) {
            this.editor.editing.view.change((writer) => {
                setContentOverflow(writer, viewFigure, false);
            });
        }

        const referenceWidth = this.getReferenceWidth(table);
        if (referenceWidth === null) {
            super._updateTableScrollOverflowState(table, tableWidthOverride);
            return;
        }

        const tableWidth = tableWidthOverride === undefined
            ? getSavedWidth(table)
            : tableWidthOverride;
        super._updateTableScrollOverflowState(table, toReferencePixels(tableWidth, referenceWidth));
    }

    /**
     * The full width of `table` in pixels, or `null` when no reference width applies to it: the
     * editable does not set one, or the table cannot scroll.
     */
    getReferenceWidth(table: ModelElement): number | null {
        return this._isTableScrollable(table) ? this.readReferenceWidth() : null;
    }

    /** The `--table-reference-width` of the editable in pixels, or `null` when it is not set. */
    private readReferenceWidth() {
        const domRoot = this.editor.editing.view.getDomRoot();
        if (!domRoot) {
            return null;
        }

        const value = getComputedStyle(domRoot).getPropertyValue(REFERENCE_WIDTH_PROPERTY);
        const width = parseFloat(value);
        return width > 0 ? width : null;
    }

    /**
     * Lets each scrollable table whose saved width fits the editable scroll while its content is
     * wider, and stop once the content fits again. The renders that its changes cause check again
     * in further passes, up to `MAX_CONTENT_OVERFLOW_PASSES`, so a measurement that keeps
     * disagreeing with the upstream state cannot recurse until the stack overflows.
     */
    private updateContentOverflow() {
        if (this.isUpdatingContentOverflow) {
            this.needsContentOverflowCheck = true;
            return;
        }

        this.isUpdatingContentOverflow = true;
        try {
            for (let pass = 0; pass < MAX_CONTENT_OVERFLOW_PASSES; pass++) {
                this.needsContentOverflowCheck = false;
                this.checkContentOverflow();
                if (!this.needsContentOverflowCheck) {
                    break;
                }
            }
        } finally {
            this.isUpdatingContentOverflow = false;
        }
    }

    private checkContentOverflow() {
        const { editing } = this.editor;
        const changes: ContentOverflowChange[] = [];
        const tables = [...editing.model.document.getRoots()]
            .flatMap((root) => [...root.getChildren()]);
        for (const table of tables) {
            if (!table.is("element", "table") || !this._isTableScrollable(table)) {
                continue;
            }

            const viewFigure = editing.mapper.toViewElement(table);
            /* v8 ignore next 3 -- defensive: a root table is converted before the view renders */
            if (!viewFigure) {
                continue;
            }

            const wasOverflowing = this.contentOverflowing.has(viewFigure);
            if (viewFigure.hasClass(OVERFLOWING_CLASS) && !wasOverflowing) {
                continue;
            }

            const isOverflowing = this.isWiderThanContainer(viewFigure);
            if (isOverflowing !== wasOverflowing) {
                changes.push({ table, viewFigure, isOverflowing });
            }
        }
        if (!changes.length) {
            return;
        }

        editing.view.change((writer) => {
            for (const { table, viewFigure, isOverflowing } of changes) {
                setContentOverflow(writer, viewFigure, isOverflowing, getIntrinsicWidth(table));
                if (isOverflowing) {
                    this.contentOverflowing.add(viewFigure);
                } else {
                    this.contentOverflowing.delete(viewFigure);
                }
            }
        });

        // The upstream state of a table that fits again brings back its width.
        for (const { table, isOverflowing } of changes) {
            if (!isOverflowing) {
                this._updateTableScrollOverflowState(table);
            }
        }
    }

    /** Whether the table of `viewFigure` extends past the content box of the figure's parent. */
    private isWiderThanContainer(viewFigure: ViewElement) {
        const domFigure = this.editor.editing.view.domConverter.mapViewToDom(viewFigure);
        const domTable = domFigure?.querySelector(":scope > table");
        const domParent = domFigure?.parentElement;
        if (!domTable || !domParent) {
            return false;
        }

        const container = getContentBox(domParent);
        const table = domTable.getBoundingClientRect();
        return table.left < container.left - 0.5 || table.right > container.right + 0.5;
    }

    /**
     * Starts the edge fade of each table that begins to scroll, and stops the others. The renderer
     * can bind a DOM figure to a new view figure, so a fade belongs to a view `table` and its DOM
     * figure together.
     */
    private updateFades() {
        const view = this.editor.editing.view;
        const figures = new Map<ViewElement, HTMLElement>();
        for (const domRoot of view.domRoots.values()) {
            for (const figure of domRoot.querySelectorAll<HTMLElement>(OVERFLOWING_SELECTOR)) {
                const viewTable = getViewTable(view, figure);
                if (viewTable) {
                    figures.set(viewTable, figure);
                }
            }
        }

        const removed = [ ...this.fades ]
            .filter(([ viewTable, { figure } ]) => figures.get(viewTable) !== figure);
        const added = [ ...figures ]
            .filter(([ viewTable, figure ]) => this.fades.get(viewTable)?.figure !== figure);
        if (!removed.length && !added.length) {
            return;
        }

        // One change block: the `setFade()` calls inside it render together, after the loops.
        view.change(() => {
            for (const [ viewTable, { watch } ] of removed) {
                watch.disconnect();
                this.fades.delete(viewTable);
                this.setFade(viewTable, NO_SCROLL_FADE);
            }
            for (const [ viewTable, figure ] of added) {
                const watch = watchScrollFade(figure, (state) => this.setFade(viewTable, state), {
                    direction: "horizontal"
                });
                this.fades.set(viewTable, { figure, watch });
            }
        });
    }

    /** Puts the fade classes for `state` and the visible width on `viewTable`. */
    private setFade(viewTable: ViewElement, state: ScrollFadeState) {
        const view = this.editor.editing.view;
        const classes = getTableFadeClasses(state);
        view.change((writer) => {
            writer.removeClass([ ...SCROLL_FADE_CLASSES ], viewTable);
            writer.addClass(classes, viewTable);
            if (classes.length) {
                writer.setStyle(VIEWPORT_WIDTH_PROPERTY, `${state.clientSize}px`, viewTable);
            } else {
                writer.removeStyle(VIEWPORT_WIDTH_PROPERTY, viewTable);
            }
        });
    }

}

interface ContentOverflowChange {
    table: ModelElement;
    viewFigure: ViewElement;
    isOverflowing: boolean;
}

interface TableFade {
    /** The DOM figure that scrolls. */
    figure: HTMLElement;
    watch: ScrollFadeWatch;
}

/** The view `table` of the DOM `figure` of a table widget. */
function getViewTable(view: EditingView, figure: HTMLElement) {
    const viewFigure = view.domConverter.mapDomToView(figure);
    /* v8 ignore next 3 -- defensive: a figure in an editable is always bound to a view element */
    if (!viewFigure?.is("element")) {
        return undefined;
    }

    return findViewTable(viewFigure);
}

/** The view `table` inside the view figure of a table widget. */
function findViewTable(viewFigure: ViewElement) {
    for (const child of viewFigure.getChildren()) {
        if (child.is("element", "table")) {
            return child;
        }
    }
    return undefined;
}

/**
 * Puts `viewFigure` into the scrolling state, or takes it out of it. In the scrolling state the
 * table keeps the width its content needs, or `intrinsicWidth`, and the figure has no width.
 */
function setContentOverflow(
    writer: ViewDowncastWriter,
    viewFigure: ViewElement,
    isOverflowing: boolean,
    intrinsicWidth: string | null = null
) {
    const viewTable = findViewTable(viewFigure);
    /* v8 ignore next 3 -- defensive: the figure of a table widget always holds its table */
    if (!viewTable) {
        return;
    }

    if (isOverflowing) {
        writer.addClass(OVERFLOWING_CLASS, viewFigure);
        writer.removeStyle("width", viewFigure);
        if (intrinsicWidth) {
            writer.setStyle("width", intrinsicWidth, viewTable);
        }
    } else {
        writer.removeClass(OVERFLOWING_CLASS, viewFigure);
        writer.removeStyle("--ck-table-scroll-offset", viewFigure);
        writer.removeStyle("width", viewTable);
    }
}

function getSavedWidth(table: ModelElement) {
    const width = table.getAttribute("tableWidth");
    return typeof width === "string" ? width : null;
}

/**
 * The saved width of `table` when it depends on the table's content, such as the `max-content`
 * of a table pasted from a GitHub-rendered page. `TableScrollEditing` measures a saved width on an
 * empty element, where these widths are 0px, so it never lets such a table scroll.
 */
function getIntrinsicWidth(table: ModelElement) {
    const width = getSavedWidth(table);
    return isIntrinsicWidth(width) ? width : null;
}

/** Whether the CSS `width` is `min-content`, `max-content` or `fit-content`. */
export function isIntrinsicWidth(width: string | null | undefined): width is string {
    return !!width && /^(?:min-content|max-content|fit-content)\b/.test(width.trim());
}

/** The left and right edges of the content box of `element`, in viewport coordinates. */
function getContentBox(element: HTMLElement) {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
        left: rect.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft),
        right: rect.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)
    };
}

/**
 * Converts the saved table `width` to pixels of `referenceWidth`: a percentage is a share of it,
 * no width is all of it, and other units stay as they are.
 */
function toReferencePixels(width: string | null, referenceWidth: number) {
    if (!width) {
        return `${referenceWidth}px`;
    }
    if (width.endsWith("%")) {
        return `${parseFloat(width) / 100 * referenceWidth}px`;
    }
    return width;
}
