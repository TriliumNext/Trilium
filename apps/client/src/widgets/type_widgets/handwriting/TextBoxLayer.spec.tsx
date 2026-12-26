import { createRef, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { InkTextBox } from "./ink_document";
import TextBoxLayer, { type BoxDrag } from "./TextBoxLayer";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
// `TextBoxLayer` preloads the editor without awaiting it, and CKEditor can finish loading after teardown.
// The stand-in counts its mounts and shows the box it edits.
const editorMounts = vi.hoisted(() => ({ count: 0 }));
vi.mock("./TextBoxEditor", async () => {
    const { useEffect } = await import("preact/hooks");
    return {
        default: ({ edited, onChange }: { edited?: { key: string }, onChange(html: string): void }) => {
            useEffect(() => {
                editorMounts.count++;
            }, []);
            return <div className="mock-editor" data-key={edited?.key} onClick={() => onChange("<p>typed</p>")} />;
        }
    };
});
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
        noteId: string, boxes: InkTextBox[], isAdding?: boolean, isSelecting?: boolean, drag?: BoxDrag,
        editRef?: { current: ((id: string) => void) | undefined }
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
                isSelecting={props.isSelecting ?? !props.isAdding}
                drag={props.drag}
                editRef={props.editRef}
            />, host));
    }

    function dispatch(target: Element | null | undefined, type: string, init: PointerEventInit = {}) {
        expect(target).toBeTruthy();
        act(() => {
            target?.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, bubbles: true, ...init }));
        });
    }

    function press(
        type: "pointerdown" | "pointermove" | "pointerup", pointerId: number, x: number, y: number, pointerType = "pen"
    ) {
        act(() => {
            surface.dispatchEvent(new PointerEvent(type, { pointerId, pointerType, clientX: x, clientY: y, button: 0, bubbles: true }));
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

        // A pen that moves less than the surface needs to pan taps, as it wobbles on the paper, but
        // not once it went farther, even back to where it was pressed; a finger pans sooner.
        press("pointerdown", 1, 40, 50);
        press("pointermove", 1, 60, 50);
        press("pointerup", 1, 42, 51);
        press("pointerdown", 1, 40, 50, "touch");
        press("pointerup", 1, 52, 50, "touch");
        expect(inkSurface.beginTextBox).not.toHaveBeenCalled();
        press("pointerdown", 1, 40, 50);
        press("pointermove", 1, 50, 58);
        press("pointerup", 1, 52, 51);
        expect(inkSurface.beginTextBox).toHaveBeenCalledOnce();
        expect(inkSurface.beginTextBox.mock.lastCall?.[0]).toMatchObject({ x: 52, y: 51, html: "" });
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
        const isEditing = () => !!host.querySelector(".handwriting-text-editor-box:not([hidden])");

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
        expect(inkSurface.commitBoxEdits).toHaveBeenCalledExactlyOnceWith("rnote1");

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

    it("keeps the edit open while the paper is pressed with the text tool, until a tap adds the next box", () => {
        const box = { id: "one", order: 0, html: "", x: 10, y: 20, width: 100 };
        renderLayer({ noteId: "a", boxes: [ box ], isAdding: true });
        const isEditing = () => !!host.querySelector(".handwriting-text-editor-box:not([hidden])");
        dispatch(host.querySelector(".handwriting-text-box"), "pointerdown");
        expect(isEditing()).toBe(true);

        // The box stays until the press is known to be a tap, so no frame shows the paper without it.
        press("pointerdown", 2, 300, 300);
        expect(isEditing()).toBe(true);
        expect(inkSurface.editTextBox).not.toHaveBeenCalled();
        press("pointerup", 2, 301, 300);
        expect(inkSurface.beginTextBox).toHaveBeenCalledOnce();
        expect(inkSurface.editTextBox).toHaveBeenCalledExactlyOnceWith("one", null);
        expect(inkSurface.commitBoxEdits).toHaveBeenCalledOnce();

        // A drag pans and leaves the edit open.
        dispatch(host.querySelector(".handwriting-text-box"), "pointerdown");
        inkSurface.commitBoxEdits.mockClear();
        press("pointerdown", 3, 300, 300);
        press("pointerup", 3, 400, 300);
        expect(isEditing()).toBe(true);
        expect(inkSurface.commitBoxEdits).not.toHaveBeenCalled();
    });

    it("passes on what is typed, and ends the edit with Escape unless the editor used the key", () => {
        renderLayer({ noteId: "a", isAdding: true, boxes: [
            { id: "one", order: 0, html: "<p>A</p>", x: 10, y: 20, width: 100 }
        ] });
        const editorBox = () => host.querySelector<HTMLElement>(".handwriting-text-editor-box");
        dispatch(host.querySelector(".handwriting-text-box"), "pointerdown");
        expect(editorBox()?.hidden).toBe(false);
        act(() => host.querySelector<HTMLElement>(".mock-editor")?.click());
        expect(inkSurface.editTextBox).toHaveBeenCalledExactlyOnceWith("one", { html: "<p>typed</p>" });

        // A press in the box, or in a balloon of the editor outside it, belongs to the edit.
        const balloon = document.createElement("div");
        balloon.className = "ck-body-wrapper";
        document.body.append(balloon);
        dispatch(host.querySelector(".mock-editor"), "pointerdown");
        dispatch(balloon, "pointerdown");
        balloon.remove();
        expect(editorBox()?.hidden).toBe(false);

        const press = (key: string, isUsed = false) => {
            const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
            if (isUsed) event.preventDefault();
            act(() => void host.querySelector(".mock-editor")?.dispatchEvent(event));
            return event.defaultPrevented;
        };
        // The first Escape closes a balloon of the editor.
        press("Escape", true);
        expect(press("a")).toBe(false);
        expect(editorBox()?.hidden).toBe(false);
        expect(press("Escape")).toBe(true);
        expect(editorBox()?.hidden).toBe(true);
        expect(inkSurface.commitBoxEdits).toHaveBeenCalledExactlyOnceWith("one");
    });

    it("leaves the boxes alone while another tool is picked", () => {
        const box = { id: "one", order: 0, html: "<p>A</p>", x: 10, y: 20, width: 100 };
        renderLayer({ noteId: "a", boxes: [ box ], isSelecting: false });
        const element = host.querySelector<HTMLElement>(".handwriting-text-box");
        expect(element?.classList.contains("interactive")).toBe(false);
        for (let i = 0; i < 2; i++) dispatch(element, "pointerdown", { clientX: 10, clientY: 10 });
        expect(inkSurface.pressBox).not.toHaveBeenCalled();
        expect(host.querySelector(".handwriting-text-editor-box")).toBeNull();
        renderLayer({ noteId: "a", boxes: [ box ] });
        expect(element?.classList.contains("interactive")).toBe(true);
        dispatch(element, "pointerdown", { clientX: 10, clientY: 10 });
        expect(inkSurface.pressBox).toHaveBeenCalledOnce();
    });

    it("moves one editor from box to box instead of creating one for each", () => {
        const first = { id: "one", order: 0, html: "<p>A</p>", x: 10, y: 20, width: 100 };
        const second = { id: "two", order: 1, html: "<p>B</p>", x: 200, y: 40, width: 150, fontSize: 24 };
        editorMounts.count = 0;
        renderLayer({ noteId: "a", boxes: [ first, second ], isAdding: true });
        const boxElement = (id: string) => host.querySelector<HTMLElement>(`.handwriting-text-box[data-box-id="${id}"]:not(.handwriting-text-editor-box)`);
        const editorBox = () => host.querySelector<HTMLElement>(".handwriting-text-editor-box");

        dispatch(boxElement("one"), "pointerdown");
        expect(editorBox()?.hidden).toBe(false);
        expect(editorBox()?.dataset.boxId).toBe("one");
        expect(editorBox()?.style).toMatchObject({ left: "10px", top: "20px", width: "100px" });
        expect(host.querySelector(".mock-editor")?.getAttribute("data-key")).toBe("a:one");

        // A press on another box ends the first edit and moves the editor over the second box.
        dispatch(boxElement("two"), "pointerdown");
        expect(inkSurface.commitBoxEdits).toHaveBeenCalledOnce();
        expect(editorBox()?.dataset.boxId).toBe("two");
        expect(editorBox()?.style).toMatchObject({ left: "200px", top: "40px", width: "150px", fontSize: "24px" });
        expect(editorBox()?.classList.contains("sized")).toBe(true);
        expect(host.querySelector(".mock-editor")?.getAttribute("data-key")).toBe("a:two");

        // Once the edit ends, the editor hides and keeps no box.
        dispatch(document.body, "pointerdown");
        expect(editorBox()?.hidden).toBe(true);
        expect(editorBox()?.dataset.boxId).toBeUndefined();
        expect(editorMounts.count).toBe(1);
    });

    it("opens the editor of a box on request, as the bar of the selection asks", () => {
        const box = { id: "b", order: 0, html: "<p>A</p>", x: 10, y: 20, width: 100 };
        const editRef: { current: ((id: string) => void) | undefined } = { current: undefined };
        renderLayer({ noteId: "a", boxes: [ box ], editRef });
        expect(host.querySelector(".handwriting-text-editor-box")).toBeNull();
        act(() => editRef.current?.("b"));
        expect(host.querySelector<HTMLElement>(".handwriting-text-editor-box")?.dataset.boxId).toBe("b");
        expect(inkSurface.clearSelection).toHaveBeenCalled();
    });

    it("shows a box turned by its rotation, and following a drag of the selection", () => {
        const box = { id: "b", order: 0, html: "<p>A</p>", x: 10, y: 20, width: 100 };
        const transform = { originX: 0, originY: 0, scale: 2, rotation: 0, dx: 5, dy: 0 };
        renderLayer({ noteId: "a", boxes: [ box ], drag: { ids: new Set([ "b" ]), transform } });
        expect(host.querySelector<HTMLElement>(".handwriting-text-box")?.style.transform)
            .toBe("translate(15px, 20px) scale(2)");
        renderLayer({ noteId: "a", boxes: [ box ], drag: {
            ids: new Set([ "b" ]), transform: { ...transform, scale: 1 }
        } });
        expect(host.querySelector<HTMLElement>(".handwriting-text-box")?.style.transform).toBe("translate(5px, 0px)");
        renderLayer({ noteId: "a", boxes: [ box ], drag: { ids: new Set([ "other" ]), transform } });
        expect(host.querySelector<HTMLElement>(".handwriting-text-box")?.style.transform).toBe("");

        const turned = { ...box, rotation: Math.PI / 2 };
        renderLayer({ noteId: "a", boxes: [ turned ] });
        expect(host.querySelector<HTMLElement>(".handwriting-text-box")?.style.transform).toBe("rotate(90deg)");
        renderLayer({ noteId: "a", boxes: [ turned ], drag: { ids: new Set([ "b" ]), transform } });
        expect(host.querySelector<HTMLElement>(".handwriting-text-box")?.style.transform)
            .toBe("translate(15px, 20px) scale(2) rotate(90deg)");
    });
});
