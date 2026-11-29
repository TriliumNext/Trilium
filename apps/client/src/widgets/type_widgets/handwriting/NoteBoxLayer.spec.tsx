import { createRef, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getDroppedNoteIds } from "./handwriting_files";
import type { InkNoteBox } from "./ink_document";
import NoteBoxLayer, { createNoteBoxes } from "./NoteBoxLayer";

vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
const openInNewTab = vi.hoisted(() => vi.fn());
vi.mock("../../../components/app_context", () => ({ default: { tabManager: { openInNewTab } } }));
vi.mock("../canvas/NoteEmbeddable", () => ({
    default: ({ noteId, isReadOnly }: { noteId: string, isReadOnly?: boolean }) => (
        <div className="embedded" data-note-id={noteId} data-read-only={String(isReadOnly)} />
    )
}));

describe("NoteBoxLayer", () => {
    const host = document.createElement("div");
    document.body.append(host);
    afterEach(() => act(() => render(null, host)));

    const inkOverlays = { setInkOverlay: vi.fn(), removeInkOverlay: vi.fn() };
    const BOX: InkNoteBox = { id: "n1", order: 0, noteId: "target", x: 10, y: 20, width: 480, height: 320 };

    const layerRef = createRef<HTMLDivElement>();
    function renderLayer(boxes: InkNoteBox[], onChange: (boxes: InkNoteBox[]) => void, isInteractive = true) {
        act(() => render(
            <NoteBoxLayer
                layerRef={layerRef} noteId="ink" boxes={boxes} isInteractive={isInteractive}
                inkOverlays={inkOverlays}
                getView={() => ({ x: 30, y: 40, zoom: 2 })} onChange={onChange} onSelect={() => {}}
            />, host));
    }

    function press(target: Element | null, type: string, x = 0, y = 0) {
        expect(target).toBeTruthy();
        act(() => {
            target?.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: x, clientY: y, bubbles: true }));
        });
    }

    it("shows each note where its box is, and lets a selected box be moved, resized, opened and removed", () => {
        const onChange = vi.fn();
        renderLayer([ BOX ], onChange);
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
        expect(inkOverlays.setInkOverlay).toHaveBeenLastCalledWith(ink, { minX: 10, minY: 20, maxX: 490, maxY: 340 });
        expect(host.querySelector(".handwriting-box-bar")).toBeNull();

        press(box, "pointerdown");
        const bar = host.querySelector<HTMLElement>(".handwriting-box-bar");
        const resize = host.querySelector<HTMLElement>(".handwriting-note-box-resize");
        for (const handle of [ bar, resize ]) {
            if (handle) handle.setPointerCapture = () => {};
        }

        // A drag is measured on the paper, so half as far as on the screen at a zoom of 2.
        press(bar, "pointerdown", 100, 100);
        press(bar, "pointermove", 140, 80);
        press(bar, "pointerup", 140, 80);
        expect(onChange.mock.lastCall?.[0]).toEqual([ { ...BOX, x: 30, y: 10 } ]);

        press(resize, "pointerdown", 0, 0);
        press(resize, "pointermove", -2000, 40);
        press(resize, "pointerup", -2000, 40);
        expect(onChange.mock.lastCall?.[0]).toMatchObject([ { width: 120, height: 340 } ]);

        act(() => host.querySelector<HTMLElement>(".bx-link-external")?.click());
        expect(openInNewTab).toHaveBeenCalledWith("target", null, true);

        act(() => host.querySelector<HTMLElement>(".bx-trash")?.click());
        expect(onChange.mock.lastCall?.[0]).toEqual([]);

        // A press elsewhere lets go of the box, and so does a tool that writes through it.
        press(document.body, "pointerdown");
        expect(host.querySelector(".handwriting-box-bar")).toBeNull();
        press(box, "pointerdown");
        expect(host.querySelector(".handwriting-box-bar")).toBeTruthy();
        renderLayer([ BOX ], onChange, false);
        expect(host.querySelector(".handwriting-box-bar")).toBeNull();
        expect(host.querySelector(".handwriting-note-box.interactive")).toBeNull();

        // A box that moved shows the ink of its new place, and a box that is gone shows none.
        inkOverlays.removeInkOverlay.mockClear();
        renderLayer([ { ...BOX, x: 110 } ], onChange);
        expect(inkOverlays.removeInkOverlay).toHaveBeenCalledWith(ink);
        expect(inkOverlays.setInkOverlay).toHaveBeenLastCalledWith(ink, { minX: 110, minY: 20, maxX: 590, maxY: 340 });
        inkOverlays.removeInkOverlay.mockClear();
        renderLayer([], onChange);
        expect(inkOverlays.removeInkOverlay).toHaveBeenCalledExactlyOnceWith(ink);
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
