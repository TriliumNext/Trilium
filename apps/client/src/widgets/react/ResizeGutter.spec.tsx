import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";

import { dragGutter, placeAt } from "../../test/drag_gutter";
import { renderInto } from "../../test/render";
import ResizeGutter, { type ResizeGutterProps } from "./ResizeGutter";

describe("ResizeGutter", () => {
    function setUp(orientation: ResizeGutterProps["orientation"], paneStart: number, gutterStart: number) {
        const pane = document.createElement("div");
        placeAt(pane, paneStart, 200);
        const onResize = vi.fn();
        const onResizeEnd = vi.fn();
        const container = renderInto(
            <ResizeGutter orientation={orientation} className="own" getPane={() => pane} onResize={onResize} onResizeEnd={onResizeEnd} />
        );
        const gutter = container.querySelector<HTMLElement>(".gutter.own");
        if (!gutter) throw new Error("No gutter");
        placeAt(gutter, gutterStart, 5);
        return { pane, gutter, onResize, onResizeEnd };
    }

    it("grows a pane before it and shrinks one after it, along its own axis", () => {
        for (const orientation of [ "horizontal", "vertical" ] as const) {
            const before = setUp(orientation, 0, 200);
            expect(before.gutter.classList.contains(`gutter-${orientation}`)).toBe(true);
            dragGutter(before.gutter, 30);
            expect(before.onResize).toHaveBeenCalledExactlyOnceWith(230, before.gutter);

            const after = setUp(orientation, 205, 200);
            dragGutter(after.gutter, 30);
            expect(after.onResize).toHaveBeenCalledExactlyOnceWith(170, after.gutter);
        }
    });

    it("reports the size the pane took on release, and nothing for a press without a move", () => {
        const { pane, gutter, onResize, onResizeEnd } = setUp("horizontal", 0, 200);
        dragGutter(gutter, 0);
        expect(onResize).not.toHaveBeenCalled();
        expect(onResizeEnd).not.toHaveBeenCalled();

        dragGutter(gutter, 400, () => {
            expect(gutter.classList.contains("dragging")).toBe(true);
            placeAt(pane, 0, 320.4);
        });
        expect(onResizeEnd).toHaveBeenCalledExactlyOnceWith(320);
        expect(gutter.classList.contains("dragging")).toBe(false);

        // A move after the release is not a drag.
        onResize.mockClear();
        gutter.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 700 }));
        expect(onResize).not.toHaveBeenCalled();
    });

    it("leaves the other mouse buttons alone, and keeps the focus where it is", () => {
        const { gutter, onResize } = setUp("horizontal", 0, 200);
        gutter.setPointerCapture = vi.fn();
        act(() => { gutter.dispatchEvent(new PointerEvent("pointerdown", { button: 2, bubbles: true })); });
        gutter.dispatchEvent(new PointerEvent("pointermove", { clientX: 700 }));
        expect(onResize).not.toHaveBeenCalled();

        const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
        gutter.dispatchEvent(press);
        expect(press.defaultPrevented).toBe(true);
    });
});
