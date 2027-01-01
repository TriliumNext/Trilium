import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeFrames } from "../../test/dom_events";
import SwipePages, { type SwipePagesProps } from "./SwipePages";

const host = document.createElement("div");
document.body.append(host);

/** The width of a page, in px. */
const WIDTH = 400;

let frames: ReturnType<typeof fakeFrames>;

beforeEach(() => {
    frames = fakeFrames();
});

afterEach(() => {
    act(() => render(null, host));
    vi.restoreAllMocks();
    glob.isRtl = false;
    document.body.classList.remove("motion-disabled");
});

describe("SwipePages", () => {
    it("slides a later page in from the inline end, and an earlier one from the start", () => {
        show(0);
        expect(pages()).toEqual([ "0" ]);

        // The page left stays in place, before the new one, and takes no input.
        show(1);
        expect(pages()).toEqual([ "1", "0 before inert" ]);
        expect(offset()).toBe(100);
        const offsets = settle();
        expect(offsets.length).toBeGreaterThan(5);
        expect(offsets).toEqual([ ...offsets ].sort((a, b) => b - a));
        expect(pages()).toEqual([ "1" ]);
        expect(track()?.style.transform).toBe("");
        expect(host.querySelector(".swipe-pages-sliding")).toBeNull();

        show(0);
        expect(pages()).toEqual([ "0", "1 after inert" ]);
        expect(offset()).toBe(-100);
        expect(host.querySelector(".swipe-pages-sliding")).not.toBeNull();
        settle();

        // Right to left, the inline end is on the left.
        glob.isRtl = true;
        show(1);
        expect(offset()).toBe(-100);
    });

    it("keeps the page it left in place when the page changes again during a slide", () => {
        show(0);
        show(1);
        for (let count = 0; count < 5; count++) frames.step();
        const before = offset();
        expect(before).toBeGreaterThan(0);
        expect(before).toBeLessThan(100);

        show(2);
        expect(pages()).toEqual([ "2", "1 before inert" ]);
        expect(offset()).toBeCloseTo(before + 100);

        act(() => render(null, host));
        expect(frames.isPending).toBe(false);
    });

    it("follows a finger, and moves to the page it went far enough or flicked toward", () => {
        const onSwipe = showSwipeable();
        expect(host.querySelector(".swipe-pages-swipeable")).not.toBeNull();

        // 10 px make a swipe, and the page after comes into view.
        send("pointerdown", 300, 0);
        send("pointermove", 290, 50);
        expect(pages()).toEqual([ "0", "1 after inert" ]);
        expect(offset()).toBeCloseTo(-2.5);
        // The finger alone moves the pages.
        expect(frames.isPending).toBe(false);
        send("pointermove", 240, 100);
        expect(offset()).toBeCloseTo(-15);
        // Past where it touched, the finger brings the page before into view instead.
        send("pointermove", 340, 150);
        expect(pages()).toEqual([ "0", "-1 before inert" ]);
        expect(offset()).toBeCloseTo(10);
        // 40 px of 400 is too short: the pages spring back.
        send("pointerup", 340, 350);
        settle();
        expect(pages()).toEqual([ "0" ]);

        // 140 px is far enough, and the slide goes on from where the finger left the pages.
        swipe(300, [ [ 290, 50 ], [ 160, 100 ] ]);
        expect(onSwipe).toHaveBeenCalledExactlyOnceWith(1);
        expect(pages()).toEqual([ "1", "0 before inert" ]);
        expect(offset()).toBeCloseTo(65);
        settle();

        // A flick moves at any distance. Toward the inline end, it moves to the page before.
        swipe(100, [ [ 112, 16 ], [ 130, 32 ] ], 8);
        expect(onSwipe).toHaveBeenLastCalledWith(0);
        settle();

        // A flick back toward the shown page keeps it, however far the finger went, and a touch
        // the browser takes away is no flick.
        swipe(300, [ [ 290, 50 ], [ 100, 100 ], [ 130, 116 ] ], 8);
        send("pointerdown", 300, 0);
        send("pointermove", 290, 16);
        send("pointermove", 260, 32);
        send("pointercancel", 260, 40);
        expect(onSwipe).toHaveBeenCalledTimes(2);
        settle();
        expect(pages()).toEqual([ "0" ]);

        // Right to left, a finger moving right brings the page after.
        glob.isRtl = true;
        swipe(100, [ [ 110, 50 ], [ 300, 100 ] ]);
        expect(onSwipe).toHaveBeenLastCalledWith(1);
    });

    it("measures a finger's move against the page as shown, which a zoom widens", () => {
        const onSwipe = showSwipeable();
        // A zoom of 2 shows the page twice as wide as it is laid out.
        const element = track();
        if (!element) throw new Error("The pages have no track.");
        Object.defineProperty(element, "clientWidth", { configurable: true, value: WIDTH });
        element.getBoundingClientRect = () => DOMRect.fromRect({ width: 2 * WIDTH });

        send("pointerdown", 300, 0);
        send("pointermove", 290, 50);
        send("pointermove", 100, 100);
        expect(offset()).toBeCloseTo(-25);
        // 200 px of the 800 px shown is too short to move to the next page.
        send("pointerup", 100, 300);
        settle();
        expect(onSwipe).not.toHaveBeenCalled();
    });

    it("starts the slide at the speed of the finger, and stops it at the page", () => {
        // Half a page, the last 190 px in 24 ms.
        const slide = (liftAfter: number) => {
            const onSwipe = showSwipeable();
            swipe(300, [ [ 290, 50 ], [ 100, 74 ] ], liftAfter);
            expect(onSwipe).toHaveBeenCalledWith(1);
            const offsets = settle();
            act(() => render(null, host));
            return offsets;
        };

        const slow = slide(200);
        const flicked = slide(8);
        expect([ slow[0], flicked[0] ]).toEqual([ 50, 50 ]);
        expect(slow[0] - slow[1]).toBeGreaterThan(0);
        expect(flicked[0] - flicked[1]).toBeGreaterThan(2 * (slow[0] - slow[1]));
        // However fast, the shown page does not pass its place.
        expect(Math.min(...flicked)).toBe(0);
    });

    it("lets a finger take a running slide where it is", () => {
        const onSwipe = showSwipeable();
        swipe(300, [ [ 290, 50 ], [ 160, 100 ] ]);
        frames.step();
        frames.step();
        const caught = offset();

        // Taken and let go without moving further, the slide goes on to the new page.
        send("pointerdown", 200, 0);
        send("pointermove", 210, 50);
        expect(frames.isPending).toBe(false);
        expect(offset()).toBeCloseTo(caught + 2.5);
        send("pointerup", 210, 300);
        settle();
        expect(pages()).toEqual([ "1" ]);

        // Dragged back far enough, the pages return to the page they were leaving.
        swipe(300, [ [ 290, 50 ], [ 160, 100 ] ]);
        frames.step();
        frames.step();
        send("pointerdown", 200, 0);
        send("pointermove", 210, 50);
        send("pointermove", 400, 100);
        expect(offset()).toBe(100);
        send("pointerup", 400, 300);
        expect(onSwipe.mock.calls).toEqual([ [ 1 ], [ 2 ], [ 1 ] ]);
        expect(pages()).toEqual([ "1", "2 after inert" ]);

        // A swipe still running as the pages unmount ends where it is.
        settle();
        send("pointerdown", 300, 0);
        send("pointermove", 290, 50);
        send("pointermove", 100, 100);
        act(() => render(null, host));
        expect(onSwipe).toHaveBeenLastCalledWith(2);

        // After a slide over several pages, that is the page in view.
        const onJump = vi.fn();
        show(0, onJump);
        show(12, onJump);
        frames.step();
        frames.step();
        swipe(200, [ [ 210, 50 ], [ 400, 100 ] ]);
        expect(onJump).toHaveBeenCalledExactlyOnceWith(0);
    });

    it("leaves a mouse and a drag up or down alone, and drops the click ending a swipe", () => {
        const onClick = vi.fn();
        const onSwipe = showSwipeable({ onClick });

        send("pointerdown", 300, 0, { pointerType: "mouse" });
        send("pointermove", 200, 50, { pointerType: "mouse" });
        send("pointerup", 200, 100, { pointerType: "mouse" });
        expect(offset()).toBe(0);

        // A touch that moves up or down first is left to scrolling.
        send("pointerdown", 300, 0);
        send("pointermove", 285, 50, { clientY: 130 });
        send("pointermove", 200, 100, { clientY: 130 });
        expect(offset()).toBe(0);
        send("pointerup", 200, 300, { clientY: 130 });

        click(1);
        expect(onClick).toHaveBeenCalledTimes(1);

        swipe(300, [ [ 290, 50 ], [ 280, 100 ] ]);
        // A click from the keyboard is no tap.
        click(0);
        expect(onClick).toHaveBeenCalledTimes(2);
        click(1);
        expect(onClick).toHaveBeenCalledTimes(2);
        click(1);
        expect(onClick).toHaveBeenCalledTimes(3);
        expect(onSwipe).not.toHaveBeenCalled();
    });

    it("cancels a swipe when a second finger touches, wherever it does", () => {
        const onSwipe = showSwipeable();
        send("pointerdown", 300, 0);
        send("pointermove", 290, 16);
        // Far enough to move to the page after, if the finger lifted here.
        send("pointermove", 160, 32);
        expect(offset()).toBeCloseTo(-35);
        const second = { bubbles: true, pointerId: 2, pointerType: "touch", isPrimary: false };
        act(() => {
            document.body.dispatchEvent(new PointerEvent("pointerdown", second));
        });
        // The pages go back to rest, and the first finger no longer moves them.
        expect(onSwipe).not.toHaveBeenCalled();
        expect(frames.isPending).toBe(true);
        settle();
        expect(pages()).toEqual([ "0" ]);
        send("pointermove", 100, 200);
        expect(offset()).toBe(0);
        send("pointerup", 100, 208);
        expect(pages()).toEqual([ "0" ]);
        expect(onSwipe).not.toHaveBeenCalled();
    });

    it("follows a finger from its first small moves, and keeps the page it brings back", () => {
        const onSwipe = showSwipeable();
        // Too short to be a swipe or a scroll yet.
        send("pointerdown", 300, 0);
        send("pointermove", 296, 10);
        expect(pages()).toEqual([ "0" ]);
        send("pointermove", 200, 60);
        expect(offset()).toBeCloseTo(-25);

        // Two moves of one timestamp give no speed, so the one before counts for the flick.
        send("pointermove", 180, 70);
        send("pointermove", 185, 70);
        send("pointerup", 185, 75);
        expect(onSwipe).toHaveBeenCalledExactlyOnceWith(1);
        settle();

        // Back exactly where it touched, even fast, the finger leaves the page as it was.
        swipe(300, [ [ 200, 10 ], [ 300, 30 ] ], 5);
        settle();
        expect(pages()).toEqual([ "1" ]);
        expect(offset()).toBe(0);
        expect(onSwipe).toHaveBeenCalledOnce();
    });

    it("moves to no page before the first or after the last", () => {
        const onSwipe = showSwipeable({ min: 0, max: 1 });

        swipe(100, [ [ 110, 50 ], [ 300, 100 ] ]);
        expect(offset()).toBe(0);
        expect(pages()).toEqual([ "0" ]);
        expect(onSwipe).not.toHaveBeenCalled();

        swipe(300, [ [ 290, 50 ], [ 100, 100 ] ]);
        settle();
        swipe(300, [ [ 290, 50 ], [ 100, 100 ] ]);
        expect(onSwipe.mock.calls).toEqual([ [ 1 ] ]);
        expect(pages()).toEqual([ "1" ]);
    });

    it("with motion off, shows a new page at once and moves none until the finger lifts", () => {
        document.body.classList.add("motion-disabled");
        show(0);
        show(1);
        expect(pages()).toEqual([ "1" ]);
        expect(offset()).toBe(0);
        expect(frames.isPending).toBe(false);

        const onSwipe = showSwipeable({ max: 0 });
        send("pointerdown", 300, 0);
        send("pointermove", 290, 50);
        send("pointermove", 100, 100);
        expect(offset()).toBe(0);
        expect(pages()).toEqual([ "0" ]);
        send("pointerup", 100, 300);
        expect(onSwipe).not.toHaveBeenCalled();

        swipe(100, [ [ 110, 50 ], [ 300, 100 ] ]);
        expect(onSwipe).toHaveBeenCalledExactlyOnceWith(-1);
        expect(pages()).toEqual([ "-1" ]);
        expect(frames.isPending).toBe(false);
    });

    it("shows a new page at once while instant, also during a slide", () => {
        const showPage = (page: number, isInstant: boolean) => act(() => render(
            <SwipePages page={page} isInstant={isInstant}>
                {(shown) => <span>{shown}</span>}
            </SwipePages>, host));
        showPage(0, false);
        showPage(1, false);
        frames.step();
        expect(pages()).toEqual([ "1", "0 before inert" ]);

        showPage(5, true);
        expect(pages()).toEqual([ "5" ]);
        expect(offset()).toBe(0);
        settle();
        expect([ pages(), offset() ]).toEqual([ [ "5" ], 0 ]);
    });

    it("keeps every page drawn when stacked, the pages out of view hidden", () => {
        const showStacked = (page: number) => {
            act(() => render(
                <SwipePages page={page} min={0} max={2} isStacked>
                    {(shown) => <span>{shown}</span>}
                </SwipePages>, host));
            setWidth();
        };
        showStacked(0);
        const first = host.querySelector(".swipe-page span");
        expect(host.querySelector(".swipe-pages-stacked")).not.toBeNull();
        expect(pages()).toEqual([ "0", "1 hidden inert", "2 hidden inert" ]);

        showStacked(1);
        expect(pages()).toEqual([ "0 before inert", "1", "2 hidden inert" ]);
        expect(offset()).toBe(100);
        settle();
        expect(pages()).toEqual([ "0 hidden inert", "1", "2 hidden inert" ]);
        // The page left is the same element, so whatever it holds keeps its state.
        expect(host.querySelector(".swipe-page span")).toBe(first);
    });
});

interface SwipeablePagesProps extends Pick<SwipePagesProps, "min" | "max" | "onSwipe"> {
    onClick?(): void;
}

/** Numbered pages, starting at 0, that switch to the page a swipe moves to. */
function SwipeablePages({ onSwipe, onClick, ...props }: SwipeablePagesProps) {
    const [ page, setPage ] = useState(0);

    return (
        <SwipePages
            {...props} page={page}
            onSwipe={(next) => {
                onSwipe?.(next);
                setPage(next);
            }}
        >
            {(shown) => <span onClick={onClick}>{shown}</span>}
        </SwipePages>
    );
}

/** Renders pages showing `page`, which take a swipe only with `onSwipe`. */
function show(page: number, onSwipe?: (page: number) => void) {
    act(() => render(
        <SwipePages page={page} onSwipe={onSwipe}>{(shown) => <span>{shown}</span>}</SwipePages>,
        host));
    setWidth();
}

/** Renders swipeable pages, and returns the spy that receives their swipes. */
function showSwipeable(props: Omit<SwipeablePagesProps, "onSwipe"> = {}) {
    const onSwipe = vi.fn();
    act(() => render(<SwipeablePages onSwipe={onSwipe} {...props} />, host));
    setWidth();
    return onSwipe;
}

/** Shows the pages `WIDTH` px wide, as happy-dom lays nothing out. */
function setWidth() {
    const element = track();
    if (!element) return;
    element.getBoundingClientRect = () => DOMRect.fromRect({ width: WIDTH });
}

/**
 * Touches at `x`, moves through `moves`, each `[ x, ms ]`, and lifts `liftAfter` ms after the
 * last move.
 */
function swipe(x: number, moves: [ number, number ][], liftAfter = 200) {
    send("pointerdown", x, 0);
    for (const [ moveX, time ] of moves) send("pointermove", moveX, time);
    const [ lastX, lastTime ] = moves.at(-1) ?? [ x, 0 ];
    send("pointerup", lastX, lastTime + liftAfter);
}

/** Sends a finger's pointer event at `x`, `time` ms after it touched, to the shown page. */
function send(type: string, x: number, time: number, init: PointerEventInit = {}) {
    const event = new PointerEvent(type, {
        bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, pointerType: "touch",
        clientX: x, clientY: 100, ...init
    });
    Object.defineProperty(event, "timeStamp", { value: time });
    act(() => {
        shownPage().dispatchEvent(event);
    });
}

/** Clicks the shown page; `detail` is 0 for a click from the keyboard. */
function click(detail: number) {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, detail });
    act(() => {
        shownPage().dispatchEvent(event);
    });
}

function shownPage() {
    const page = host.querySelector(".swipe-page:not([inert]) span");
    if (!page) throw new Error("No page is shown.");
    return page;
}

function track() {
    return host.querySelector<HTMLElement>(".swipe-pages-track");
}

/** The pages drawn, each as its number, its side or hidden, and whether it is inert. */
function pages() {
    return [ ...host.querySelectorAll<HTMLElement>(".swipe-page") ].map((page) => [
        page.textContent,
        page.classList.contains("swipe-page-before") && "before",
        page.classList.contains("swipe-page-after") && "after",
        page.classList.contains("swipe-page-hidden") && "hidden",
        page.inert && "inert"
    ].filter(Boolean).join(" "));
}

/** How far the pages are moved toward the right, in % of a page. */
function offset() {
    const transform = track()?.style.transform;
    return transform ? parseFloat(transform.slice("translateX(".length)) : 0;
}

/** Runs frames until the slide ends, and returns the offset after each. */
function settle() {
    const offsets: number[] = [];
    for (let count = 0; frames.isPending && count < 200; count++) {
        frames.step();
        offsets.push(offset());
    }
    return offsets;
}
