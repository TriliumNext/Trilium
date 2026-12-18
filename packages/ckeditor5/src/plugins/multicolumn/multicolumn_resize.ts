import type { Editor, ViewDowncastWriter } from "ckeditor5";

import { startResizeGesture } from "../resizable_widgets/resize_gesture.js";
import {
    COLUMN_CLASS, getColumnCount, getDefaultRatios, RATIOS_ATTRIBUTE, RESIZE_HANDLE_CLASS, toRatios
} from "./constants.js";

/** Class of the handle while it is dragged. */
const ACTIVE_HANDLE_CLASS = `${RESIZE_HANDLE_CLASS}--active`;

/** The smallest share of the layout's width that the handle gives a column. */
const MIN_SHARE = .1;

/** The distance from equal widths at which two columns get them, in pixels. */
const SNAP_DISTANCE = 6;

/**
 * Creates the handle between the columns `index - 1` and `index` of a layout. A drag moves width
 * from one to the other, and a double click makes all columns equally wide. The editing view
 * ignores the events of the handle, so a press neither selects the layout nor moves the caret.
 */
export function createResizeHandle(editor: Editor, writer: ViewDowncastWriter, index: number) {
    return writer.createUIElement("div", {
        class: RESIZE_HANDLE_CLASS,
        style: `grid-column-start:${index + 1};`,
        title: editor.t("Drag to resize, double-click for equal widths"),
        "data-cke-ignore-events": "true"
    }, function (domDocument) {
        const handle = this.toDomElement(domDocument);
        handle.addEventListener("mousedown", event => event.preventDefault());
        handle.addEventListener("dragstart", event => event.preventDefault());
        handle.addEventListener("pointerdown", event => {
            if (event.button === 0 && !editor.isReadOnly) {
                startColumnResize(editor, handle, index, event);
            }
        });
        handle.addEventListener("dblclick", () => {
            const layout = getLayout(editor, handle);
            if (layout && !editor.isReadOnly) {
                setRatios(editor, handle, getDefaultRatios(layout.childCount));
            }
        });
        return handle;
    });
}

function startColumnResize(editor: Editor, handle: HTMLElement, index: number, event: PointerEvent) {
    const layout = handle.parentElement as HTMLElement;
    const columns = Array.from(layout.children)
        .filter((child): child is HTMLElement => child.classList.contains(COLUMN_CLASS));
    const before = columns[index - 1];
    const widths = columns.map(column => column.getBoundingClientRect().width);
    const pairWidth = widths[index - 1] + widths[index];
    const minWidth = Math.min(
        widths.reduce((sum, width) => sum + width, 0) * MIN_SHARE,
        pairWidth / 2
    );
    // The gesture reports the computed width, which can leave the padding out.
    const startWidth = parseFloat(getComputedStyle(before).width);
    const savedTracks = layout.style.gridTemplateColumns;

    const getResizedWidths = (width: number | null | undefined) => {
        // A width of `null` is as wide as the layout.
        const wanted = widths[index - 1] + (width ?? Infinity) - startWidth;
        const limited = Math.min(Math.max(wanted, minWidth), pairWidth - minWidth);
        const isNearHalf = Math.abs(limited - pairWidth / 2) < SNAP_DISTANCE;
        const resized = [...widths];
        resized[index - 1] = isNearHalf ? pairWidth / 2 : limited;
        resized[index] = pairWidth - resized[index - 1];
        return resized;
    };
    const finish = () => {
        handle.classList.remove(ACTIVE_HANDLE_CLASS);
        layout.style.gridTemplateColumns = savedTracks;
    };

    handle.classList.add(ACTIVE_HANDLE_CLASS);
    startResizeGesture(event, {
        handle,
        axes: { width: true, height: false },
        widthTarget: before,
        heightTarget: before,
        anchor: "start",
        minWidth: 0,
        minHeight: 0,
        onPreview: ({ width }) => {
            layout.style.gridTemplateColumns = getResizedWidths(width)
                .map(columnWidth => `${columnWidth}fr`).join(" ");
        },
        onCommit: ({ width }) => {
            finish();
            setRatios(editor, handle, toRatios(getResizedWidths(width)));
        },
        onCancel: finish,
        onTap: finish
    });
}

/** Sets the weights of the layout that `handle` is in, unless its column count changed meanwhile. */
function setRatios(editor: Editor, handle: HTMLElement, ratios: string) {
    const layout = getLayout(editor, handle);
    if (layout?.childCount === getColumnCount(ratios)) {
        editor.model.change(writer => writer.setAttribute(RATIOS_ATTRIBUTE, ratios, layout));
    }
}

function getLayout(editor: Editor, handle: HTMLElement) {
    const { mapper, view } = editor.editing;
    const layout = handle.parentElement && view.domConverter.mapDomToView(handle.parentElement);
    return layout?.is("element") ? mapper.toModelElement(layout) : undefined;
}
