import { act } from "preact/test-utils";
import { vi } from "vitest";

/** Gives `el` a position and a size along both axes, which happy-dom does not lay out. */
export function placeAt(el: Element, start: number, size: number) {
    vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(start, start, size, size));
}

/** Drags `gutter` by `distance` pixels along both axes, and runs `beforeRelease` before the release. */
export function dragGutter(gutter: Element | null | undefined, distance: number, beforeRelease?: () => void) {
    if (!(gutter instanceof HTMLElement)) throw new Error("No gutter");
    gutter.setPointerCapture = vi.fn();
    const fire = (type: string, at: number) => act(() => {
        gutter.dispatchEvent(new PointerEvent(type, {
            pointerId: 1, button: 0, clientX: at, clientY: at, bubbles: true
        }));
    });
    fire("pointerdown", 500);
    if (distance) fire("pointermove", 500 + distance);
    beforeRelease?.();
    fire("pointerup", 500 + distance);
}
