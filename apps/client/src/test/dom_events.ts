import { act } from "preact/test-utils";
import { onTestFinished, vi } from "vitest";

/**
 * Teaches happy-dom the mouse `on*` properties every real browser exposes.
 *
 * Preact picks the event name to listen for by probing the element for the matching IDL property.
 * happy-dom's SVG (and some HTML) prototypes lack the mouse ones, so without this a `onMouseEnter`
 * prop registers a listener under a case-mangled name and dispatched events never reach it — the
 * component works in the browser but appears inert under test.
 *
 * Call from a spec's `beforeAll` when it dispatches mouse events at components.
 */
export function enableMouseEventProperties() {
    for (const prototype of [ SVGElement.prototype, HTMLElement.prototype ]) {
        for (const name of [ "onmouseenter", "onmouseleave", "onmousemove", "onclick" ]) {
            if (!(name in prototype)) {
                Object.defineProperty(prototype, name, { value: null, writable: true });
            }
        }
    }
}

/**
 * Swipes a finger sideways over `target`, an element in `SwipePages`, from `fromX` to `toX`. The
 * pages are taken to be 400 px wide, so a swipe of 120 px or more moves to the next page.
 */
export function swipeOver(target: Element | null, fromX: number, toX: number) {
    if (!target) throw new Error("Nothing to swipe over.");
    const track = target.closest(".swipe-pages-track");
    if (track) Object.defineProperty(track, "clientWidth", { configurable: true, value: 400 });

    const moves = [
        [ "pointerdown", fromX ],
        [ "pointermove", fromX + Math.sign(toX - fromX) * 10 ],
        [ "pointermove", toX ],
        [ "pointerup", toX ]
    ] as const;
    for (const [ type, clientX ] of moves) {
        act(() => {
            target.dispatchEvent(new PointerEvent(type, {
                bubbles: true, isPrimary: true, pointerId: 1, pointerType: "touch", clientX
            }));
        });
    }
}

/** Gives `navigator` a `vibrate()` spy, which happy-dom lacks, until the test ends. */
export function stubVibration() {
    const vibrate = vi.fn<Navigator["vibrate"]>(() => true);
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
    onTestFinished(() => {
        Reflect.deleteProperty(navigator, "vibrate");
    });
    return vibrate;
}

/**
 * Replaces `requestAnimationFrame` with a queue of frames that `step()` runs, 16 ms apart.
 * happy-dom runs frames in real time, after a synchronous spec has ended.
 */
export function fakeFrames() {
    const callbacks = new Map<number, FrameRequestCallback>();
    let lastId = 0;
    let time = 0;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
        callbacks.set(++lastId, callback);
        return lastId;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
        callbacks.delete(id);
    });

    return {
        step() {
            time += 16;
            const due = [ ...callbacks.values() ];
            callbacks.clear();
            act(() => {
                for (const callback of due) callback(time);
            });
        },
        get isPending() {
            return callbacks.size > 0;
        }
    };
}
