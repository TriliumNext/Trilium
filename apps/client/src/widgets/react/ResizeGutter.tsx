import "./ResizeGutter.css";

import clsx from "clsx";
import type { TargetedPointerEvent } from "preact";

export interface ResizeGutterProps {
    /** `horizontal` between panes that are side by side, `vertical` between stacked ones. */
    orientation: "horizontal" | "vertical";
    className?: string;
    /** The pane beside the gutter whose size a drag changes. */
    getPane: (gutter: HTMLElement) => HTMLElement | null | undefined;
    /** Gets the size, in pixels, that the pane needs for the gutter to follow the pointer. */
    onResize: (size: number, gutter: HTMLElement) => void;
    /** Gets the size that the pane has on release, which the stylesheet can limit. */
    onResizeEnd?: (size: number) => void;
}

/**
 * A gutter between two panes, which a drag moves. It only reports sizes: the host applies them, and
 * its stylesheet limits them. The pane can be on either side of the gutter, in any text direction.
 */
export default function ResizeGutter({ orientation, className, getPane, onResize, onResizeEnd }: ResizeGutterProps) {
    const isHorizontal = orientation === "horizontal";

    function startDrag(e: TargetedPointerEvent<HTMLDivElement>) {
        const gutter = e.currentTarget;
        const pane = getPane(gutter);
        if (e.button !== 0 || !pane) return;

        gutter.setPointerCapture(e.pointerId);
        gutter.classList.add("dragging");
        const readBox = (el: HTMLElement) => {
            const { left, top, width, height } = el.getBoundingClientRect();
            return isHorizontal ? { start: left, size: width } : { start: top, size: height };
        };
        const readPointer = (ev: PointerEvent) => (isHorizontal ? ev.clientX : ev.clientY);
        const { start, size } = readBox(pane);
        const direction = start < readBox(gutter).start ? 1 : -1;
        const origin = readPointer(e);
        let hasMoved = false;

        const move = (ev: PointerEvent) => {
            hasMoved = true;
            onResize(Math.max(0, Math.round(size + direction * (readPointer(ev) - origin))), gutter);
        };
        const end = () => {
            gutter.removeEventListener("pointermove", move);
            gutter.removeEventListener("pointerup", end);
            gutter.removeEventListener("pointercancel", end);
            gutter.classList.remove("dragging");
            if (hasMoved) onResizeEnd?.(Math.round(readBox(pane).size));
        };
        gutter.addEventListener("pointermove", move);
        gutter.addEventListener("pointerup", end);
        gutter.addEventListener("pointercancel", end);
    }

    return (
        <div
            className={clsx("gutter", `gutter-${orientation}`, className)}
            onPointerDown={startDrag}
            // Keeps the focus and the selection where they are.
            onMouseDown={(e) => e.preventDefault()}
        />
    );
}
