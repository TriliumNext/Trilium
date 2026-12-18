import {
    _getModelData as getModelData, _setModelData as setModelData, type ClassicEditor, Essentials,
    List, Paragraph
} from "ckeditor5";
import editorStylesheetUrl from "ckeditor5/ckeditor5.css?url";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import { drop, startDrag } from "../../../test/drag-kit.js";
import { createTestEditor } from "../../../test/editor-kit.js";
import BlockDragHandle from "../block_drag_handle.js";
import {
    getCustomColumnTracks, getDefaultRatios, isValidRatios, RATIOS_ATTRIBUTE, toRatios
} from "./constants.js";
import Multicolumn from "./multicolumn.js";

const LINE = ".trilium-multicolumn-drop-line";

const paragraph = (text: string) => `<paragraph>${text}</paragraph>`;
const layout = (ratios: string, ...columns: string[]) =>
    `<multicolumnLayout columnRatios="${ratios}">`
    + columns.map(column => `<multicolumnColumn>${column}</multicolumnColumn>`).join("")
    + "</multicolumnLayout>";

let editor: ClassicEditor;
let button: HTMLElement;

beforeAll(() => new Promise<void>((resolve, reject) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = editorStylesheetUrl;
    link.onload = () => resolve();
    link.onerror = () => reject(new Error("the editor stylesheet did not load"));
    document.head.appendChild(link);
}));

beforeEach(async () => {
    await page.viewport(1200, 800);
    editor = await createTestEditor([ Essentials, Paragraph, List, Multicolumn, BlockDragHandle ]);
    editor.ui.view.element?.style.setProperty("margin", "0 60px");
    editor.ui.view.element?.style.setProperty("width", "900px");
});

async function setData(modelData: string) {
    setModelData(editor.model, modelData);
    editor.editing.view.focus();
    await expect.poll(() => editor.ui.focusTracker.isFocused).toBe(true);
    editor.ui.update();
    button = editor.plugins.get(BlockDragHandle).buttonView?.element as HTMLElement;
}

const data = () => getModelData(editor.model, { withoutSelection: true });

/** A point at a side of the block or column that holds `text`, level with the text. */
function at(text: string, side: "left" | "right", container = "p") {
    const editable = editor.ui.getEditableElement() as HTMLElement;
    const block = [ ...editable.querySelectorAll("p") ].find(p => p.textContent === text);
    const textRect = (block as HTMLElement).getBoundingClientRect();
    const rect = (block?.closest(container) as HTMLElement).getBoundingClientRect();
    return {
        clientX: side === "left" ? rect.left + 8 : rect.right - 8,
        clientY: textRect.top + textRect.height / 2
    };
}

const dragTo = (point: { clientX: number; clientY: number }) =>
    drop(button, startDrag(button), point);

describe("MulticolumnSideDrop", () => {
    it("puts a block beside the one it is dropped at the side of, in one undo step", async () => {
        const blocks = paragraph("one") + paragraph("two") + paragraph("three");
        await setData(paragraph("one") + paragraph("two") + paragraph("th[]ree"));
        dragTo(at("one", "right"));
        expect(data()).toBe(layout("1-1", paragraph("one"), paragraph("three")) + paragraph("two"));

        editor.execute("undo");
        expect(data()).toBe(blocks);

        await setData(paragraph("one") + paragraph("two") + paragraph("th[]ree"));
        dragTo(at("two", "left"));
        expect(data()).toBe(paragraph("one") + layout("1-1", paragraph("three"), paragraph("two")));

        // A neighbor, from above.
        await setData(paragraph("o[]ne") + paragraph("two"));
        dragTo(at("two", "right"));
        expect(data()).toBe(layout("1-1", paragraph("two"), paragraph("one")));
    });

    it("shows a line at the side while dragging, and none elsewhere", async () => {
        await setData(paragraph("one") + paragraph("two") + paragraph("th[]ree"));
        const dataTransfer = startDrag(button);
        const dragOver = (point: { clientX: number; clientY: number }) =>
            document.elementFromPoint(point.clientX, point.clientY)?.dispatchEvent(
                new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer, ...point }));

        const right = at("one", "right");
        dragOver(right);
        expect(document.querySelector(LINE)?.getBoundingClientRect().left)
            .toBeGreaterThan(right.clientX);
        dragOver({ ...right, clientX: right.clientX - 500 });
        expect(document.querySelector(LINE)).toBeNull();
        // Its own side.
        dragOver(at("three", "right"));
        expect(document.querySelector(LINE)).toBeNull();

        dragOver(right);
        button.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer }));
        expect(document.querySelector(LINE)).toBeNull();
        expect(data()).toBe(paragraph("one") + paragraph("two") + paragraph("three"));
    });

    it("still moves a block up or down when dropped away from the sides", async () => {
        await setData(paragraph("one") + paragraph("two") + paragraph("th[]ree"));
        const { clientX, clientY } = at("one", "left");
        dragTo({ clientX: clientX + 200, clientY: clientY - 4 });
        expect(data()).toBe(paragraph("three") + paragraph("one") + paragraph("two"));
    });

    it("adds a column to a layout, up to four", async () => {
        await setData(layout("1-1", paragraph("A"), paragraph("B")) + paragraph("n[]ew"));
        dragTo(at("A", "right", ".trilium-multicolumn-column"));
        expect(data()).toBe(
            layout("1-1-1", paragraph("A"), paragraph("new"), paragraph("B")));

        await setData(layout("370-630", paragraph("A"), paragraph("B")) + paragraph("n[]ew")
            + paragraph("end"));
        dragTo(at("B", "right", ".trilium-multicolumn-column"));
        expect(data()).toBe(
            layout("247-420-333", paragraph("A"), paragraph("B"), paragraph("new"))
            + paragraph("end"));

        const full = layout("1-1-1-1", ...[ "A", "B", "C", "D" ].map(paragraph));
        await setData(full + paragraph("n[]ew"));
        startDrag(button);
        const point = at("D", "right", ".trilium-multicolumn-column");
        document.elementFromPoint(point.clientX, point.clientY)?.dispatchEvent(
            new DragEvent("dragover", {
                bubbles: true, cancelable: true, dataTransfer: new DataTransfer(), ...point
            }));
        expect(document.querySelector(LINE)).toBeNull();
    });

    it("moves a whole column with its width, and takes one block out of a column", async () => {
        await setData(layout("370-630", paragraph("A"), paragraph("[]B")));
        dragTo(at("A", "left", ".trilium-multicolumn-column"));
        expect(data()).toBe(layout("630-370", paragraph("B"), paragraph("A")));

        await setData(layout("1-1", paragraph("A") + paragraph("[]B"), paragraph("C")));
        dragTo(at("C", "right", ".trilium-multicolumn-column"));
        expect(data()).toBe(layout("1-1-1", paragraph("A"), paragraph("C"), paragraph("B")));
    });

    it("removes the column, or the layout, that a drag empties", async () => {
        await setData(layout("1-2-1", paragraph("A"), paragraph("B"), paragraph("[]C"))
            + paragraph("end"));
        const { clientX, clientY } = at("end", "left");
        dragTo({ clientX: clientX + 200, clientY: clientY + 6 });
        expect(data()).toBe(
            layout("333-667", paragraph("A"), paragraph("B")) + paragraph("end") + paragraph("C"));

        await setData(layout("1-1", paragraph("A"), paragraph("[]B")) + paragraph("end"));
        const end = at("end", "left");
        dragTo({ clientX: end.clientX + 200, clientY: end.clientY + 6 });
        expect(data()).toBe(paragraph("A") + paragraph("end") + paragraph("B"));
    });

    it("takes the nested items of a list item along", async () => {
        const item = (text: string, id: string, indent: number) => `<paragraph listIndent="${indent}"`
            + ` listItemId="${id}" listType="bulleted">${text}</paragraph>`;
        await setData(item("one", "a", 0) + item("nested", "b", 1) + item("two", "c", 0)
            + paragraph("n[]ew"));
        const textOf = (text: string) => [ ...document.querySelectorAll("li span") ]
            .find(span => span.textContent === text) as HTMLElement;
        const rect = textOf("one").getBoundingClientRect();
        const right = (textOf("one").closest("li") as HTMLElement).getBoundingClientRect().right;
        dragTo({ clientX: right - 8, clientY: rect.top + rect.height / 2 });
        expect(data()).toBe(
            layout("1-1", item("one", "a", 0) + item("nested", "b", 1), paragraph("new"))
            + item("two", "c", 0));
    });
});

describe("the resize handle between columns", () => {
    const columnsOf = () => [
        ...document.querySelectorAll<HTMLElement>(".ck-editor .trilium-multicolumn-column") ];
    const handles = () => [
        ...document.querySelectorAll<HTMLElement>(".trilium-multicolumn-resize-handle") ];
    const ratios = () => editor.model.document.getRoot()?.getChild(0);
    const pointer = (target: EventTarget, type: string, clientX: number) => target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX }));

    beforeEach(() => {
        vi.spyOn(Element.prototype, "setPointerCapture").mockImplementation(() => {});
    });

    it("sits in the gap between each pair of columns", async () => {
        await setData(layout("1-1-1", paragraph("[]A"), paragraph("B"), paragraph("C")));
        const visible = handles().filter(handle => handle.getClientRects().length);
        expect(visible).toHaveLength(2);
        for (const [ index, handle ] of visible.entries()) {
            const rect = handle.getBoundingClientRect();
            expect(rect.left).toBeCloseTo(columnsOf()[index].getBoundingClientRect().right, 0);
            expect(rect.right).toBeCloseTo(columnsOf()[index + 1].getBoundingClientRect().left, 0);
            expect(rect.height).toBeGreaterThan(20);
        }
    });

    it("moves width between its two columns, saves it, and restores it from saved HTML", async () => {
        await setData(layout("1-1", paragraph("[]A"), paragraph("B")));
        const [ before ] = columnsOf();
        const start = before.getBoundingClientRect().width;
        const handle = handles()[0];

        pointer(handle, "pointerdown", 500);
        pointer(window, "pointermove", 400);
        expect(before.getBoundingClientRect().width).toBeCloseTo(start - 100, 0);
        pointer(window, "pointerup", 400);
        expect(before.getBoundingClientRect().width).toBeCloseTo(start - 100, 0);

        const value = ratios()?.getAttribute?.(RATIOS_ATTRIBUTE) as string;
        expect(value).toMatch(/^3\d\d-6\d\d$/);
        const html = editor.getData();
        expect(html).toContain(`data-trilium-column-ratios="${value}"`);
        expect(html).toContain(`grid-template-columns:${getCustomColumnTracks(value)}`);
        editor.setData(html);
        expect(editor.getData()).toBe(html);

        handles()[0].dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        expect(data()).toBe(layout("1-1", paragraph("A"), paragraph("B")));
        expect(editor.getData()).not.toContain("grid-template-columns");
    });

    it("keeps a tenth for each column, snaps to equal widths, and cancels on Escape", async () => {
        await setData(layout("1-1", paragraph("[]A"), paragraph("B")));
        const drag = (distance: number) => {
            pointer(handles()[0], "pointerdown", 500);
            pointer(window, "pointermove", 500 + distance);
            pointer(window, "pointerup", 500 + distance);
        };
        drag(-2000);
        expect(data()).toContain("columnRatios=\"100-900\"");
        drag(3000);
        expect(data()).toContain("columnRatios=\"900-100\"");

        editor.execute("columnLayout", { value: "1-1" });
        drag(4);
        expect(data()).toContain("columnRatios=\"1-1\"");

        pointer(handles()[0], "pointerdown", 500);
        pointer(window, "pointermove", 300);
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        expect(data()).toContain("columnRatios=\"1-1\"");
        expect(columnsOf()[0].getBoundingClientRect().width)
            .toBeCloseTo(columnsOf()[1].getBoundingClientRect().width, 0);

        editor.enableReadOnlyMode("spec");
        drag(-100);
        handles()[0].dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
        expect(data()).toContain("columnRatios=\"1-1\"");
    });
});

describe("column ratios", () => {
    it("accepts presets and thousandths, and names equal widths by their preset", () => {
        expect([ "1-1", "370-630", "100-200-700" ].every(value => isValidRatios(value))).toBe(true);
        expect([ "2-5-1", "370-600", "20-980", "370-630-", undefined ]
            .some(value => isValidRatios(value))).toBe(false);
        expect(isValidRatios("370-630", 3)).toBe(false);
        expect([ [ 5, 5 ], [ 10, 30 ], [ 1, 1, 1 ], [ 37, 63 ], [ 1, 99 ] ].map(toRatios))
            .toEqual([ "1-1", "1-3", getDefaultRatios(3), "370-630", "50-950" ]);
    });
});
