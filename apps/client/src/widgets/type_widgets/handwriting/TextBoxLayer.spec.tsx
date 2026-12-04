import { createRef, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { InkTextBox } from "./ink_document";
import TextBoxLayer, { type BoxDrag } from "./TextBoxLayer";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
// `TextBoxLayer` preloads the editor without awaiting it, and CKEditor can finish loading after teardown.
vi.mock("./TextBoxEditor", () => ({ default: () => null }));
// KaTeX checks for standards mode when it loads, and happy-dom has no `document.compatMode`.
vi.hoisted(() => {
    Object.defineProperty(document, "compatMode", { value: "CSS1Compat", configurable: true });
});

describe("TextBoxLayer", () => {
    const host = document.createElement("div");
    const surface = document.createElement("div");
    document.body.append(host, surface);
    afterEach(() => act(() => render(null, host)));

    const inkSurface = {
        beginTextBox: vi.fn(), editTextBox: vi.fn(), editNoteBox: vi.fn(), commitBoxEdits: vi.fn(),
        pressBox: vi.fn(), clearSelection: vi.fn(), takeOrder: () => 0,
        toWorld: (x: number, y: number) => ({ x, y }), getView: () => ({ x: 0, y: 0, zoom: 2 })
    };
    afterEach(() => {
        for (const mock of Object.values(inkSurface)) {
            if (vi.isMockFunction(mock)) mock.mockClear();
        }
    });

    function renderLayer(props: {
        noteId: string, boxes: InkTextBox[], isAdding?: boolean, selectedBoxId?: string, drag?: BoxDrag
    }) {
        const surfaceRef = { current: surface };
        act(() => render(
            <TextBoxLayer
                layerRef={createRef()}
                surfaceRef={surfaceRef}
                surface={inkSurface}
                noteId={props.noteId}
                boxes={props.boxes}
                isAdding={props.isAdding ?? false}
                isSelecting={!props.isAdding}
                selectedBoxId={props.selectedBoxId}
                drag={props.drag}
            />, host));
    }

    function dispatch(target: Element | null | undefined, type: string, init: PointerEventInit = {}) {
        expect(target).toBeTruthy();
        act(() => {
            target?.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, bubbles: true, ...init }));
        });
    }

    function press(type: "pointerdown" | "pointerup", pointerId: number, x: number, y: number) {
        act(() => {
            surface.dispatchEvent(new PointerEvent(type, { pointerId, clientX: x, clientY: y, button: 0, bubbles: true }));
        });
    }

    it("adds a box on a tap of the paper, and leaves a drag or a pinch to the surface", () => {
        renderLayer({ noteId: "a", boxes: [], isAdding: true });

        press("pointerdown", 1, 10, 10);
        press("pointerup", 1, 60, 10);
        press("pointerdown", 1, 10, 10);
        press("pointerdown", 2, 80, 80);
        press("pointerup", 1, 10, 10);
        press("pointerup", 2, 80, 80);
        expect(inkSurface.beginTextBox).not.toHaveBeenCalled();

        press("pointerdown", 1, 40, 50);
        press("pointerup", 1, 42, 51);
        expect(inkSurface.beginTextBox).toHaveBeenCalledOnce();
        expect(inkSurface.beginTextBox.mock.lastCall?.[0]).toMatchObject({ x: 42, y: 51, html: "" });
        expect(inkSurface.clearSelection).toHaveBeenCalled();
    });

    it("shows the formulas of a box with KaTeX", async () => {
        renderLayer({ noteId: "a", boxes: [ {
            id: "math", order: 0, x: 0, y: 0, width: 100, html: "<p>Area: <span class=\"math-tex\">\\(\\pi r^2\\)</span></p>"
        } ] });
        await vi.waitFor(() => expect(host.querySelector(".handwriting-text-preview .katex")).not.toBeNull());
        expect(host.querySelector(".handwriting-text-preview")?.textContent).toContain("Area:");

        // With KaTeX loaded, a preview shows its formulas before it is painted, without the TeX.
        renderLayer({ noteId: "b", boxes: [ {
            id: "other", order: 0, x: 0, y: 0, width: 100, html: "<p><span class=\"math-tex\">\\(x^2\\)</span></p>"
        } ] });
        const preview = host.querySelector(".handwriting-text-preview");
        expect(preview?.querySelector(".katex")).not.toBeNull();
        expect(preview?.textContent).not.toContain("\\(");
    });

    it("selects a box on a press, and edits it on a second one, or on the first with the text tool", () => {
        const box = { id: "rnote1", order: 0, html: "<p>A</p>", x: 0, y: 0, width: 100 };
        renderLayer({ noteId: "a", boxes: [ box ] });
        const element = () => host.querySelector<HTMLElement>(".handwriting-text-box");
        const isEditing = () => !!element()?.querySelector(".handwriting-text-editor-host");

        dispatch(element(), "pointerdown", { clientX: 10, clientY: 10 });
        expect(inkSurface.pressBox).toHaveBeenCalledExactlyOnceWith(expect.any(PointerEvent), box, true);
        expect(isEditing()).toBe(false);
        dispatch(element(), "pointerdown", { clientX: 12, clientY: 11 });
        expect(inkSurface.pressBox).toHaveBeenCalledOnce();
        expect(isEditing()).toBe(true);
        expect(inkSurface.clearSelection).toHaveBeenCalled();

        // A press outside finishes the edit, which keeps a box with text and records it.
        dispatch(document.body, "pointerdown");
        expect(isEditing()).toBe(false);
        expect(inkSurface.editTextBox).not.toHaveBeenCalled();
        expect(inkSurface.commitBoxEdits).toHaveBeenCalledOnce();

        // With the text tool, a press edits, and a box left empty is removed.
        renderLayer({ noteId: "a", boxes: [ { ...box, html: "" } ], isAdding: true });
        dispatch(element(), "pointerdown");
        expect(isEditing()).toBe(true);
        dispatch(document.body, "pointerdown");
        expect(inkSurface.editTextBox).toHaveBeenCalledExactlyOnceWith("rnote1", null);
        expect(inkSurface.pressBox).toHaveBeenCalledOnce();

        // The editor of a box does not carry over to a box of the same ID in another note.
        dispatch(element(), "pointerdown");
        inkSurface.commitBoxEdits.mockClear();
        renderLayer({ noteId: "b", boxes: [ { ...box, html: "<p>B</p>" } ] });
        expect(element()?.textContent).toContain("B");
        expect(isEditing()).toBe(false);
        expect(inkSurface.commitBoxEdits).not.toHaveBeenCalled();
    });

    it("sets the width of a box that is the whole selection, and shows a box following a drag", () => {
        const box = { id: "b", order: 0, html: "<p>A</p>", x: 10, y: 20, width: 100 };
        renderLayer({ noteId: "a", boxes: [ box ] });
        expect(host.querySelector(".handwriting-text-box-resize")).toBeNull();

        renderLayer({ noteId: "a", boxes: [ box ], selectedBoxId: "b" });
        const handle = host.querySelector<HTMLElement>(".handwriting-text-box-resize");
        if (handle) handle.setPointerCapture = () => {};
        // A drag is measured on the paper, so half as far as on the screen at a zoom of 2.
        dispatch(handle, "pointerdown", { clientX: 0 });
        dispatch(handle, "pointermove", { clientX: 60 });
        expect(inkSurface.editTextBox).toHaveBeenLastCalledWith("b", { width: 130 });
        dispatch(handle, "pointermove", { clientX: -200 });
        expect(inkSurface.editTextBox).toHaveBeenLastCalledWith("b", { width: 80 });
        expect(inkSurface.commitBoxEdits).not.toHaveBeenCalled();
        dispatch(handle, "pointerup", { clientX: -200 });
        expect(inkSurface.commitBoxEdits).toHaveBeenCalledOnce();

        const transform = { originX: 0, originY: 0, scale: 2, rotation: 0, dx: 5, dy: 0 };
        renderLayer({ noteId: "a", boxes: [ box ], drag: { ids: new Set([ "b" ]), transform } });
        expect(host.querySelector<HTMLElement>(".handwriting-text-box")?.style.transform)
            .toBe("translate(15px, 20px) rotate(0deg) scale(2)");

        // A turned box is shown turned, also while dragged, and its width follows a drag along it.
        const turned = { ...box, rotation: Math.PI / 2 };
        renderLayer({ noteId: "a", boxes: [ turned ], selectedBoxId: "b" });
        expect(host.querySelector<HTMLElement>(".handwriting-text-box")?.style.transform).toBe("rotate(90deg)");
        const turnedHandle = host.querySelector<HTMLElement>(".handwriting-text-box-resize");
        if (turnedHandle) turnedHandle.setPointerCapture = () => {};
        dispatch(turnedHandle, "pointerdown", { clientX: 0, clientY: 0 });
        dispatch(turnedHandle, "pointermove", { clientX: 200, clientY: 60 });
        expect(inkSurface.editTextBox).toHaveBeenLastCalledWith("b", { width: 130 });
        dispatch(turnedHandle, "pointerup");
        renderLayer({ noteId: "a", boxes: [ turned ], drag: { ids: new Set([ "b" ]), transform } });
        expect(host.querySelector<HTMLElement>(".handwriting-text-box")?.style.transform)
            .toBe("translate(15px, 20px) rotate(0deg) scale(2) rotate(90deg)");
    });
});
