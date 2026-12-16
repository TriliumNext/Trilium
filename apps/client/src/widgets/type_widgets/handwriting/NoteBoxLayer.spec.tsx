import { createRef, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getDroppedNoteIds } from "./handwriting_files";
import type { InkNoteBox } from "./ink_document";
import NoteBoxLayer, { createNoteBoxes } from "./NoteBoxLayer";

vi.mock("../canvas/NoteEmbeddable", () => ({
    default: ({ noteId, isReadOnly }: { noteId: string, isReadOnly?: boolean }) => (
        <div className="embedded" data-note-id={noteId} data-read-only={String(isReadOnly)} />
    )
}));

describe("NoteBoxLayer", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    const inkSurface = {
        beginTextBox: vi.fn(), editTextBox: vi.fn(), editNoteBox: vi.fn(), commitBoxEdits: vi.fn(),
        pressBox: vi.fn(), clearSelection: vi.fn(), takeOrder: () => 0,
        toWorld: (x: number, y: number) => ({ x, y }), getView: () => ({ x: 30, y: 40, zoom: 2 }),
        setInkOverlay: vi.fn(), removeInkOverlay: vi.fn()
    };
    const BOX: InkNoteBox = { id: "n1", order: 0, noteId: "target", x: 10, y: 20, width: 480, height: 320 };

    const layerRef = createRef<HTMLDivElement>();
    function renderLayer(boxes: InkNoteBox[], isInteractive = true) {
        act(() => render(
            <NoteBoxLayer
                layerRef={layerRef} surface={inkSurface} noteId="ink" boxes={boxes} isInteractive={isInteractive}
                drag={undefined}
            />, host));
    }

    function press(target: Element | null, type: string, x = 0, y = 0) {
        expect(target).toBeTruthy();
        act(() => {
            target?.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: x, clientY: y, bubbles: true }));
        });
    }

    it("shows each note where its box is, turned, and selects a box on a press", () => {
        renderLayer([ BOX ]);
        const box = host.querySelector<HTMLElement>(".handwriting-note-box");
        expect(box?.querySelector(".embedded")?.getAttribute("data-note-id")).toBe("target");
        // The note is there to be written on: a collection in it is not changed from the box.
        expect(box?.querySelector(".embedded")?.getAttribute("data-read-only")).toBe("true");
        expect([ box?.style.left, box?.style.top, box?.style.width, box?.style.height ])
            .toEqual([ "10px", "20px", "480px", "320px" ]);
        expect(box?.classList.contains("interactive")).toBe(true);
        // The layer is at the view of the surface from the start, before the view next changes.
        expect(layerRef.current?.style.transform).toBe("translate(30px, 40px) scale(2)");
        // The ink that crosses the box is shown on its canvas, over the note.
        const ink = box?.querySelector("canvas.handwriting-note-box-ink");
        expect(ink?.previousElementSibling?.classList.contains("embedded")).toBe(true);
        expect(inkSurface.setInkOverlay).toHaveBeenLastCalledWith(ink, { x: 10, y: 20, width: 480, height: 320, rotation: undefined });

        // A press selects the box, without moving it, which is left to the bar of the selection.
        press(box, "pointerdown");
        expect(inkSurface.pressBox).toHaveBeenCalledExactlyOnceWith(expect.any(PointerEvent), BOX, false);

        // A tool that writes through the box leaves its presses to the paper.
        renderLayer([ BOX ], false);
        expect(host.querySelector(".handwriting-note-box.interactive")).toBeNull();
        press(box, "pointerdown");
        expect(inkSurface.pressBox).toHaveBeenCalledOnce();

        // A box that moved shows the ink of its new place, and a box that is gone shows none.
        inkSurface.removeInkOverlay.mockClear();
        renderLayer([ { ...BOX, x: 110 } ]);
        expect(inkSurface.removeInkOverlay).toHaveBeenCalledWith(ink);
        expect(inkSurface.setInkOverlay).toHaveBeenLastCalledWith(ink, { x: 110, y: 20, width: 480, height: 320, rotation: undefined });
        // A turned box is shown turned, and so is the ink over it.
        renderLayer([ { ...BOX, rotation: Math.PI / 2 } ]);
        expect(host.querySelector<HTMLElement>(".handwriting-note-box")?.style.transform).toBe("rotate(90deg)");
        expect(inkSurface.setInkOverlay).toHaveBeenLastCalledWith(ink, expect.objectContaining({ rotation: Math.PI / 2 }));

        inkSurface.removeInkOverlay.mockClear();
        renderLayer([]);
        expect(inkSurface.removeInkOverlay).toHaveBeenCalledExactlyOnceWith(ink);
    });

    it("makes a box for each note dropped from the note tree, one after the other", () => {
        let order = 5;
        expect(createNoteBoxes([ "a", "b" ], 100, 200, () => order++)).toMatchObject([
            { noteId: "a", order: 5, x: 100, y: 200, width: 480, height: 320 },
            { noteId: "b", order: 6, x: 124, y: 224, width: 480, height: 320 }
        ]);

        const drag = (types: string[], text: string) => ({ types, getData: () => text }) as unknown as DataTransfer;
        const tree = [ "application/x-fancytree-node", "text" ];
        expect(getDroppedNoteIds(drag(tree, JSON.stringify([ { noteId: "a" }, { title: "none" }, null, { noteId: "b" } ]))))
            .toEqual([ "a", "b" ]);
        expect(getDroppedNoteIds(drag(tree, "not JSON"))).toEqual([]);
        expect(getDroppedNoteIds(drag(tree, JSON.stringify({ noteId: "a" })))).toEqual([]);
        expect(getDroppedNoteIds(drag([ "text" ], JSON.stringify([ { noteId: "a" } ])))).toEqual([]);
        expect(getDroppedNoteIds(null)).toEqual([]);
    });
});
