import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SortableCard, type SortableItem } from "./SortableCard";

// i18next is never initialised under test, so every built-in label would read as undefined.
vi.mock("../../services/i18n", () => ({
    t: (key: string) => key
}));

/** The height every segment is given here, and the gap between two of them. */
const SEGMENT_HEIGHT = 40;
const SEGMENT_GAP = 4;

/** What a touch must do before a drag starts: how long to wait, and how still to stay. */
const TOUCH_HOLD = 400;
const TOUCH_SLACK = 8;

describe("SortableCard", () => {
    let container: HTMLElement;
    let items: SortableItem[];
    let changed: SortableItem[][];

    beforeEach(() => {
        // The hold is advanced with fake timers rather than waited out.
        vi.useFakeTimers();
        items = [
            { key: "a", caption: "Alpha" },
            { key: "b", caption: "Beta" },
            { key: "c", caption: "Gamma" }
        ];
        changed = [];
    });

    afterEach(() => {
        vi.useRealTimers();
        render(null, container);
        container.remove();
    });

    it("reads its entries in order, with the card's own heading and sentence", () => {
        draw();

        expect(container.querySelector(".tn-card-heading")?.textContent).toContain("Order");
        expect(container.querySelector(".tn-card-description")?.textContent)
            .toBe("Put them as you like.");
        expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
        // Every segment is focusable, so any of them can be reached and moved by keyboard.
        expect(segments().every((segment) => segment.tabIndex === 0)).toBe(true);
    });

    /** The render slot, for a card showing more than an entry's name. */
    it("draws each entry with what the caller gives it", () => {
        draw({ renderItem: (item, index) => <b>{`${index}:${item.key}`}</b> });

        expect(segments().map((segment) => segment.querySelector("b")?.textContent))
            .toEqual([ "0:a", "1:b", "2:c" ]);
    });

    it("draws the icon of an entry that has one before its caption", () => {
        items = [ { key: "a", caption: "Alpha", icon: "bx bx-star" }, { key: "b", caption: "B" } ];
        draw();

        expect(segmentOf("a")?.querySelector(".bx-star + .tn-sortable-caption")).not.toBeNull();
        expect(segmentOf("b")?.querySelector(".tn-icon")).toBeNull();
    });

    describe("moving with the keyboard", () => {
        it("moves an entry one place, and reports the whole list in its new order", () => {
            draw();

            press(segments()[0], "ArrowDown", { ctrlKey: true });

            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "b", "a", "c" ]);
            expect(captions()).toEqual([ "Beta", "Alpha", "Gamma" ]);
            // The focus follows the entry that moved, not the position it left.
            expect(document.activeElement).toBe(segmentOf("a"));
        });

        it("sends an entry to either end", () => {
            draw();

            press(segments()[2], "Home", { ctrlKey: true });
            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "c", "a", "b" ]);

            press(segmentOf("c"), "End", { ctrlKey: true });
            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "a", "b", "c" ]);
        });

        /** There is nothing past either end, and an unused key is left to the page. */
        it("leaves an entry at the end where it is", () => {
            draw();
            const atTop = segments()[0];

            press(atTop, "ArrowUp", { ctrlKey: true });
            press(atTop, "Home", { ctrlKey: true });
            press(segments()[2], "End", { ctrlKey: true });
            press(segments()[2], "ArrowDown", { ctrlKey: true });

            expect(changed).toEqual([]);
            expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
        });

        it("goes up an entry with the arrow, and moves one up with Control", () => {
            draw();

            press(segments()[2], "ArrowUp");
            expect(document.activeElement).toBe(segmentOf("b"));
            expect(changed).toEqual([]);

            press(segmentOf("b"), "ArrowUp", { ctrlKey: true });
            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "b", "a", "c" ]);
        });

        it("steps between entries without Control, moving nothing", () => {
            draw();

            // A card with no creation row has nothing below its last entry.
            focus(segments()[2]);
            press(segments()[2], "ArrowDown");
            expect(document.activeElement).toBe(segmentOf("c"));

            press(segments()[0], "ArrowDown");
            expect(document.activeElement).toBe(segmentOf("b"));

            press(segmentOf("b"), "End");
            expect(document.activeElement).toBe(segmentOf("c"));

            press(segmentOf("c"), "Home");
            expect(document.activeElement).toBe(segmentOf("a"));

            expect(changed).toEqual([]);
        });
    });

    /**
     * A key pressed on a control inside a segment belongs to that control: Enter and Space
     * activate a button, and the entry's own commands must not fire alongside it.
     */
    it("leaves the keys of a control inside an entry to that control", async () => {
        const onItemKeyDown = vi.fn();
        draw({
            onItemKeyDown,
            renderItem: (item) => <button type="button" className="own">{item.caption}</button>,
            itemCreationButtons: [ makes("d", "Delta") ]
        });

        const button = segments()[0].querySelector<HTMLElement>(".own");
        press(button, " ");
        press(button, "Delete");
        press(button, "Enter");
        press(button, "ArrowDown", { ctrlKey: true });
        await act(async () => {});

        expect(onItemKeyDown).not.toHaveBeenCalled();
        expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
        expect(changed).toEqual([]);
    });

    describe("selection", () => {
        it("selects the entry the reader reaches, and says which it is", () => {
            const onSelect = vi.fn();
            draw({ onSelect });

            focus(segmentOf("b"));

            expect(onSelect).toHaveBeenLastCalledWith("b");
            expect(segmentOf("b")?.className).toContain("tn-sortable-selected");
            expect(segmentOf("b")?.getAttribute("aria-current")).toBe("true");
            expect(segmentOf("a")?.className).not.toContain("tn-sortable-selected");
        });

        it("follows the selection the caller keeps", () => {
            draw({ selectedKey: "c" });

            expect(segmentOf("c")?.className).toContain("tn-sortable-selected");

            // The change is reported, and the caller decides what is drawn.
            focus(segmentOf("a"));
            expect(segmentOf("c")?.className).toContain("tn-sortable-selected");
            expect(segmentOf("a")?.className).not.toContain("tn-sortable-selected");
        });
    });

    describe("carrying a segment", () => {
        it("is carried by its grip alone, which says so while it is held", () => {
            draw();

            grab(segmentOf("a"));

            expect(segmentOf("a")?.className).toContain("tn-sortable-dragging");
            expect(captured).toEqual([ 1 ]);

            expect(released).toEqual([]);
            // Moving a segment drops its focus.
            act(() => segmentOf("a")?.blur());
            drop();
            expect(segmentOf("a")?.className).not.toContain("tn-sortable-dragging");
            expect(released).toEqual([ 1 ]);
            expect(document.activeElement).toBe(segmentOf("a"));
        });

        it("waits for no finger once the card is gone", () => {
            draw();
            const timers = vi.getTimerCount();
            touch(segmentOf("a"));
            expect(vi.getTimerCount()).toBe(timers + 1);
            act(() => render(null, container));
            expect(vi.getTimerCount()).toBeLessThanOrEqual(timers);
        });

        it("puts the entry where it was carried, and reports it once", () => {
            draw();

            grab(segmentOf("a"));
            // Past the middle of the second segment, which it swaps with.
            moveTo(SEGMENT_HEIGHT + SEGMENT_GAP + 1);

            expect(captions()).toEqual([ "Beta", "Alpha", "Gamma" ]);
            // Nothing is reported until the drop: one change per drag, not per segment passed.
            expect(changed).toEqual([]);

            drop();
            expect(changed.map((order) => order.map((item) => item.key)))
                .toEqual([ [ "b", "a", "c" ] ]);
        });

        /**
         * A segment gives way as the dragged one's bottom edge passes its middle, which is what
         * makes the last position reachable: the clamp stops the drag exactly at that middle.
         */
        it("takes the last place as its foot passes the middle of the last segment", () => {
            draw();
            const last = SEGMENT_HEIGHT * 2 + SEGMENT_GAP * 2;

            grab(segmentOf("a"));
            // Half a segment short of the last position, just past the middle of the one in it.
            moveTo(last - SEGMENT_HEIGHT / 2 + 1);

            expect(captions()).toEqual([ "Beta", "Gamma", "Alpha" ]);
        });

        /** The same upwards: the top edge passing a middle moves the segment above it. */
        it("takes the first place as its head passes the middle of the first segment", () => {
            draw();

            grab(segmentOf("c"));
            moveTo(SEGMENT_HEIGHT / 2 - 1);

            expect(captions()).toEqual([ "Gamma", "Alpha", "Beta" ]);
        });

        it("carries an entry the whole way down, and back", () => {
            draw();

            grab(segmentOf("a"));
            moveTo(500);
            expect(captions()).toEqual([ "Beta", "Gamma", "Alpha" ]);

            moveTo(-500);
            expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);

            drop();
            // Back at its starting position, so there is nothing to report.
            expect(changed).toEqual([]);
        });

        /** The segment is clamped to the card, however far the pointer goes past it. */
        it("carries it no further than the ends of the card", () => {
            draw();
            const carried = segmentOf("c");

            grab(carried);
            moveTo(-500);
            expect(shift(carried)).toBe(0);

            const [ first ] = segments();
            grab(first, 0);
            moveTo(500);
            // The last position: the list's height less the segment's own.
            expect(shift(first)).toBe(listHeight() - SEGMENT_HEIGHT);
            drop();
        });

        /**
         * Scrolling moves the list under a pointer that has not moved, so the segment follows the
         * position in the card rather than the position on screen it started from.
         */
        it("keeps the segment under the pointer while the card is scrolled", () => {
            draw();
            const carried = segmentOf("a");

            grab(carried);
            moveTo(SEGMENT_HEIGHT / 2);
            expect(shift(carried)).toBe(SEGMENT_HEIGHT / 2);

            // The card scrolls up by one segment while the pointer stays put.
            standAt(-SEGMENT_HEIGHT);
            moveTo(SEGMENT_HEIGHT / 2);

            expect(shift(carried)).toBe(SEGMENT_HEIGHT + SEGMENT_HEIGHT / 2);
        });

        it("puts the order back when the carry is abandoned", () => {
            draw();

            grab(segmentOf("a"));
            moveTo(500);
            expect(captions()).toEqual([ "Beta", "Gamma", "Alpha" ]);

            press(segmentOf("a"), "Escape");

            expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
            expect(changed).toEqual([]);
            expect(segmentOf("a")?.className).not.toContain("tn-sortable-dragging");
        });

        it("puts it back when the pointer is taken away from it", () => {
            draw();

            grab(segmentOf("a"));
            moveTo(500);
            act(() => { list()?.dispatchEvent(pointerEvent("pointercancel", 0)); });

            expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
            expect(changed).toEqual([]);
        });

        /** A touch drags as a mouse does, once it has held still for TOUCH_HOLD_MS. */
        it("is carried by a finger, once it has rested on the grip", () => {
            draw();

            touch(segmentOf("a"));
            // The press alone starts no drag, however long the finger stays down.
            expect(segmentOf("a")?.className).not.toContain("tn-sortable-dragging");

            rest();
            // Dragging now, which the segment reports before it has moved.
            expect(segmentOf("a")?.className).toContain("tn-sortable-dragging");

            moveTo(SEGMENT_HEIGHT + SEGMENT_GAP + 1, { pointerType: "touch" });
            expect(captions()).toEqual([ "Beta", "Alpha", "Gamma" ]);

            drop();
            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "b", "a", "c" ]);
        });

        /**
         * The page scrolls until the drag starts, wherever on the card the touch landed. From
         * then on touchmove is prevented, which holds the page still.
         */
        it("leaves the page to scroll until a segment is being carried", () => {
            draw();

            touch(segmentOf("a"));
            expect(scrolls()).toBe(true);

            rest();
            expect(scrolls()).toBe(false);

            drop();
            expect(scrolls()).toBe(true);
        });

        /**
         * A touch drags from anywhere on the segment, which a thumb reaches far more easily than
         * one particular end of it.
         */
        it("is carried by a finger resting anywhere on the segment", () => {
            draw();

            touch(segmentOf("a"), { onGrip: false });
            rest();
            expect(segmentOf("a")?.className).toContain("tn-sortable-dragging");

            moveTo(SEGMENT_HEIGHT + SEGMENT_GAP + 1, { pointerType: "touch" });
            drop();
            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "b", "a", "c" ]);
        });

        /** A mouse can aim at the grip, so a press elsewhere selects text instead. */
        it("is not carried by a mouse pressed anywhere but the grip", () => {
            draw();

            act(() => {
                segmentOf("a")?.dispatchEvent(pointerEvent("pointerdown", 0));
            });
            moveTo(SEGMENT_HEIGHT + SEGMENT_GAP + 1);

            expect(segmentOf("a")?.className).not.toContain("tn-sortable-dragging");
            expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
        });

        /** A press on a control belongs to that control, and starts no drag. */
        it("leaves a press that began on a control to the control", () => {
            draw({ renderItem: (item) => <button type="button">{item.caption}</button> });

            const control = segmentOf("a")?.querySelector("button");
            act(() => { control?.dispatchEvent(pointerEvent("pointerdown", 0, {
                pointerType: "touch", button: -1
            })); });
            rest();

            expect(segmentOf("a")?.className).not.toContain("tn-sortable-dragging");
            expect(changed).toEqual([]);
        });

        it("takes nothing up for a finger that strays before it has rested", () => {
            draw();

            touch(segmentOf("a"));
            moveTo(SEGMENT_HEIGHT, { pointerType: "touch" });
            rest();

            expect(segmentOf("a")?.className).not.toContain("tn-sortable-dragging");
            expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
            expect(changed).toEqual([]);
        });

        /** A drift within TOUCH_SLACK_PX still counts as still, and does not offset the drag. */
        it("takes it up for a finger that barely moves, from where the finger now is", () => {
            draw();

            touch(segmentOf("a"));
            moveTo(TOUCH_SLACK, { pointerType: "touch" });
            rest();

            expect(segmentOf("a")?.className).toContain("tn-sortable-dragging");
            expect(shift(segmentOf("a"))).toBe(0);
        });

        it("takes nothing up for a finger lifted before it has rested", () => {
            draw();

            touch(segmentOf("a"));
            drop();
            rest();

            expect(segmentOf("a")?.className).not.toContain("tn-sortable-dragging");
            expect(changed).toEqual([]);
        });

        /** Before the drag, the list has not captured the pointer, so the page gets the lift. */
        it("goes by the finger that rests, not by another one lifted outside the card", () => {
            for (const [ pointerId, isCarried ] of [ [ 1, false ], [ 2, true ] ] as const) {
                draw();
                touch(segmentOf("a"));
                act(() => {
                    document.dispatchEvent(pointerEvent("pointerup", 0, { pointerId }));
                });
                rest();
                expect(segmentOf("a")?.classList.contains("tn-sortable-dragging"), `${pointerId}`)
                    .toBe(isCarried);
            }

            // Nor does a second finger that lifts from the card end the drag.
            moveTo(500);
            act(() => {
                list()?.dispatchEvent(pointerEvent("pointerup", 0, { pointerId: 2 }));
            });
            expect(changed).toEqual([]);
            expect(segmentOf("a")?.className).toContain("tn-sortable-dragging");
            drop();
            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "b", "c", "a" ]);
        });

        it("keeps its order when the caller draws the same entries again meanwhile", () => {
            draw();
            grab(segmentOf("a"));
            moveTo(500);

            redraw([ ...items ]);
            expect(captions()).toEqual([ "Beta", "Gamma", "Alpha" ]);
            drop();
            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "b", "c", "a" ]);
        });

        describe("at an edge of the screen", () => {
            const page = document.scrollingElement as HTMLElement;
            const bar = document.createElement("div");
            let isCoarse = false;

            beforeEach(() => {
                isCoarse = false;
                let scrollTop = 0;
                // happy-dom's own `scrollTo()` moves nothing on the page.
                for (const [ name, descriptor ] of Object.entries<PropertyDescriptor>({
                    scrollHeight: { value: 5000 },
                    clientHeight: { value: window.innerHeight },
                    scrollTop: { get: () => scrollTop },
                    scrollTo: { value: ({ top = 0 }: ScrollToOptions) => {
                        scrollTop = top;
                        standAt(-top);
                    } }
                })) {
                    Object.defineProperty(page, name, { configurable: true, ...descriptor });
                }
                vi.stubGlobal("matchMedia", () => ({ matches: isCoarse }));
                document.body.append(bar);
                bar.style.position = "fixed";
                bar.getBoundingClientRect = () =>
                    new DOMRect(0, window.innerHeight - 56, window.innerWidth, 56);
            });

            afterEach(() => {
                for (const name of [ "scrollHeight", "clientHeight", "scrollTop", "scrollTo" ]) {
                    Reflect.deleteProperty(page, name);
                }
                Reflect.deleteProperty(document, "elementsFromPoint");
                vi.unstubAllGlobals();
                bar.remove();
            });

            /** How far the page scrolls in 200 ms with the pointer `distance` px off its foot. */
            function scrollAt(distance: number, covering: () => Element[] = () => []) {
                document.elementsFromPoint = (_x, y) => (y > 1 ? covering() : []);
                draw();
                standAt(0);
                page.scrollTo({ top: 0 });
                grab(segmentOf("a"));
                moveTo(window.innerHeight - distance);
                act(() => {
                    vi.advanceTimersByTime(200);
                });
                const scrolled = page.scrollTop;
                const carried = shift(segmentOf("a"));
                drop();
                act(() => {
                    vi.advanceTimersByTime(200);
                });
                expect(page.scrollTop).toBe(scrolled);
                return { scrolled, carried };
            }

            it("scrolls the page, from further away for a finger, and stops at the drop", () => {
                expect(scrollAt(80).scrolled).toBe(0);
                const { scrolled, carried } = scrollAt(20);
                expect(scrolled).toBeGreaterThan(0);
                expect(carried).toBe(listHeight() - SEGMENT_HEIGHT);
                isCoarse = true;
                expect(scrollAt(80).scrolled).toBeGreaterThan(0);
            });

            it("measures the edge from a bar fixed over it", () => {
                expect(scrollAt(80, () => [ document.body ]).scrolled).toBe(0);
                expect(scrollAt(80, () => [ bar, document.body ]).scrolled).toBeGreaterThan(0);
                // A fixed element that holds the card itself, such as a dialog, covers nothing.
                expect(scrollAt(80, () => {
                    container.style.position = "fixed";
                    return [ container ];
                }).scrolled).toBe(0);
            });

            it("measures the top edge from a bar fixed over it too", () => {
                bar.getBoundingClientRect = () => new DOMRect(0, 0, window.innerWidth, 56);
                const cases = [ [ [], false ], [ [ bar ], true ] ] as const;
                for (const [ covering, isScrolled ] of cases) {
                    document.elementsFromPoint = (_x, y) => (y === 1 ? [ ...covering ] : []);
                    draw();
                    page.scrollTo({ top: 1000 });
                    grab(segmentOf("a"));
                    moveTo(80);
                    act(() => {
                        vi.advanceTimersByTime(200);
                    });
                    drop();
                    expect(page.scrollTop < 1000).toBe(isScrolled);
                }
            });

            it("scrolls the pane that holds the card along with the page", () => {
                for (const overflowY of [ "visible", "auto" ]) {
                    draw();
                    container.style.overflowY = overflowY;
                    Object.defineProperties(container, {
                        scrollHeight: { value: 2000 }, clientHeight: { value: 500 }
                    });
                    container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 5000);
                    grab(segmentOf("a"));
                    moveTo(window.innerHeight - 20);
                    act(() => {
                        vi.advanceTimersByTime(200);
                    });
                    drop();
                    expect(container.scrollTop > 0, overflowY).toBe(overflowY === "auto");
                }
            });
        });

        it("carries a card of one entry nowhere, and says nothing about it", () => {
            items = [ { key: "a", caption: "Alpha" } ];
            draw();

            grab(segmentOf("a"));
            moveTo(500);
            drop();

            expect(captions()).toEqual([ "Alpha" ]);
            expect(changed).toEqual([]);
        });

        /** A press with any other button opens a menu, and starts no drag. */
        it("is not carried by a right click", () => {
            draw();

            grab(segmentOf("a"), 0, { button: 2 });

            expect(segmentOf("a")?.className).not.toContain("tn-sortable-dragging");
        });
    });

    describe("adding an entry", () => {
        it("draws no segment for adding unless it is given one", () => {
            draw();
            expect(container.querySelector(".tn-card-adders")).toBeNull();

            draw({ itemCreationButtons: [ makes("d", "Delta") ] });
            expect(adder()?.textContent).toContain("Add");
        });

        it("appends what the caller made, and shows it arriving", async () => {
            draw({ itemCreationButtons: [ makes("d", "Delta", "Add a preference") ] });

            expect(adder()?.textContent).toContain("Add a preference");

            await click(adder());

            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "a", "b", "c", "d" ]);
            expect(captions()).toEqual([ "Alpha", "Beta", "Gamma", "Delta" ]);
            expect(segmentOf("d")?.className).toContain("tn-sortable-appearing");
            // The focus stays on the creation button, so another entry can follow.
            expect(document.activeElement).not.toBe(segmentOf("d"));

            // Played once: a redraw must not repeat the entry animation.
            act(() => {
                segmentOf("d")?.dispatchEvent(
                    new AnimationEvent("animationend", { bubbles: true }));
            });
            expect(segmentOf("d")?.className).not.toContain("tn-sortable-appearing");
        });

        it("adds nothing where the caller answers with nothing, a picker being backed out of",
            async () => {
                draw({ itemCreationButtons: [ { label: "Add", onCreateItem: () => undefined } ] });

                await click(adder());

                expect(changed).toEqual([]);
                expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
            });

        it("waits for a caller that asks the reader first", async () => {
            let answer: (item: SortableItem | undefined) => void = () => {};
            draw({ itemCreationButtons: [ { label: "Add", onCreateItem: () => new Promise(
                (resolve) => { answer = resolve; }) } ] });

            await click(adder());
            expect(changed).toEqual([]);

            await act(async () => { answer({ key: "d", caption: "Delta" }); });
            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "a", "b", "c", "d" ]);
        });

        it("reports to the caller's latest onChange, after the list changed while it asked",
            async () => {
                let answer: (item: SortableItem | undefined) => void = () => {};
                const stale = vi.fn();
                const props = { itemCreationButtons: [ { label: "Add", onCreateItem: () =>
                    new Promise<SortableItem | undefined>((resolve) => { answer = resolve; }) } ] };
                draw({ ...props, onChange: stale });

                await click(adder());
                redraw(items.slice(1), props);
                await act(async () => { answer({ key: "d", caption: "Delta" }); });

                expect(stale).not.toHaveBeenCalled();
                expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "b", "c", "d" ]);
            });

        it("offers a button for each way of making one, each the width of the others", async () => {
            draw({ itemCreationButtons: [
                makes("d", "Delta", "Add a note"),
                makes("e", "Epsilon", "Add a link"),
                makes("f", "Zeta", "Add a folder")
            ] });

            expect(adders().map((button) => button.textContent?.trim()))
                .toEqual([ "Add a note", "Add a link", "Add a folder" ]);
            // All of one width, the row sharing its space between them.
            expect(adders().every((button) => button.style.flex === "")).toBe(true);

            await click(adders()[1]);
            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "a", "b", "c", "e" ]);

            await click(adders()[2]);
            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "a", "b", "c", "e", "f" ]);
        });

        /** Two buttons can carry the same label, so the position tells them apart. */
        it("keeps two buttons that read alike apart", async () => {
            draw({ itemCreationButtons: [ makes("d", "Delta"), makes("e", "Epsilon") ] });

            expect(adders()).toHaveLength(2);

            await click(adders()[1]);
            expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "a", "b", "c", "e" ]);
        });

        /** Three is the most the card renders; a fourth is a caller error. */
        it("refuses more than three ways of making an entry", () => {
            const buttons = [ makes("d", "D"), makes("e", "E"), makes("f", "F"), makes("g", "G") ];

            expect(() => draw({ itemCreationButtons: buttons }))
                .toThrow("Up to three item creation buttons are supported");
            expect(() => draw({ itemCreationButtons: buttons.slice(0, 3) })).not.toThrow();
        });

        /** Beside the focused entry, the way a spreadsheet adds a row. */
        it("makes an entry below the focused one for Enter, and above it for Shift and Enter",
            async () => {
                let made = 0;
                draw({ itemCreationButtons: [ {
                    label: "Add",
                    onCreateItem: () => ({ key: `d${++made}`, caption: `Delta ${made}` })
                } ] });

                press(segmentOf("a"), "Enter");
                await act(async () => {});
                expect(captions()).toEqual([ "Alpha", "Delta 1", "Beta", "Gamma" ]);
                expect(changed.at(-1)?.map((item) => item.key))
                    .toEqual([ "a", "d1", "b", "c" ]);

                press(segmentOf("c"), "Enter", { shiftKey: true });
                await act(async () => {});
                expect(captions()).toEqual([ "Alpha", "Delta 1", "Beta", "Delta 2", "Gamma" ]);
            });

        it("leaves the reader standing on what it made, which is shown arriving", async () => {
            draw({ itemCreationButtons: [ makes("d", "Delta") ] });

            press(segmentOf("b"), "Enter");
            await act(async () => {});

            expect(document.activeElement).toBe(segmentOf("d"));
            expect(segmentOf("d")?.className).toContain("tn-sortable-appearing");
        });

        it("makes nothing beside an entry where the card cannot be added to", async () => {
            draw();

            press(segmentOf("a"), "Enter");
            await act(async () => {});

            expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
            expect(changed).toEqual([]);
        });

        it("makes nothing beside an entry where the caller answers with nothing", async () => {
            draw({ itemCreationButtons: [ { label: "Add", onCreateItem: () => undefined } ] });

            press(segmentOf("a"), "Enter");
            await act(async () => {});

            expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
            expect(changed).toEqual([]);
        });

        /**
         * The creation row is a focus stop although it holds no entry: Down from the last entry
         * reaches it, and the movement keys lead back into the entries.
         */
        it("is stepped onto and off again, like the entries above it", () => {
            draw({ itemCreationButtons: [ makes("d", "Delta") ] });

            expect(adder()?.tabIndex).toBe(0);

            press(segmentOf("c"), "ArrowDown");
            expect(document.activeElement).toBe(adder());

            press(adder(), "ArrowUp");
            expect(document.activeElement).toBe(segmentOf("c"));

            press(adder(), "Home");
            expect(document.activeElement).toBe(segmentOf("a"));

            press(adder(), "End");
            expect(document.activeElement).toBe(segmentOf("c"));
        });

        /** Nothing is below it, and an empty card has no entry to lead back to. */
        it("goes nowhere from the segment that adds", () => {
            draw({ itemCreationButtons: [ makes("d", "Delta") ] });

            focus(adder());
            press(adder(), "ArrowDown");
            expect(document.activeElement).toBe(adder());

            items = [];
            draw({ itemCreationButtons: [ makes("d", "Delta") ] });
            focus(adder());
            press(adder(), "ArrowUp");
            expect(document.activeElement).toBe(adder());
        });

        /** The creation row is a focus stop, not an entry, so it cannot be reordered. */
        it("leaves the segment for adding where it is", () => {
            draw({ itemCreationButtons: [ makes("d", "Delta") ] });
            expect(adder()?.querySelector(".tn-sortable-grip")).toBeNull();
            expect(adder()?.getAttribute("role")).not.toBe("listitem");

            press(adder(), "ArrowUp", { ctrlKey: true });
            expect(changed).toEqual([]);
            // Control plus a movement key does not move the focus off it either.
            expect(document.activeElement).not.toBe(segmentOf("c"));
        });
    });

    /** The caller removes it, from Delete, a button inside it, or a change made elsewhere. */
    describe("removing the focused entry", () => {
        it("moves the focus to the entry in its place, else the one before, else the creation row",
            () => {
                const props = { itemCreationButtons: [ makes("d", "Delta") ] };
                draw(props);

                focus(segmentOf("b"));
                redraw([ items[0], items[2] ], props);
                expect(document.activeElement).toBe(segmentOf("c"));

                redraw([ items[0] ], props);
                expect(document.activeElement).toBe(segmentOf("a"));

                redraw([], props);
                expect(document.activeElement).toBe(adder());
            });

        it("moves the focus from a control inside the entry too", () => {
            const props = { renderItem: (item: SortableItem) =>
                <button type="button" className="own">{item.caption}</button> };
            draw(props);

            focus(segmentOf("a")?.querySelector<HTMLElement>(".own") ?? null);
            redraw(items.slice(1), props);

            expect(document.activeElement).toBe(segmentOf("b"));
        });

        it("leaves the focus where it went once it left the card", () => {
            draw();
            const outside = document.createElement("button");
            document.body.append(outside);

            focus(segmentOf("b"));
            focus(outside);
            redraw([ items[0], items[2] ]);

            expect(document.activeElement).toBe(outside);
            outside.remove();
        });
    });

    /** For a caller that sorts the entries itself, such as by name. */
    describe("with the order fixed", () => {
        it("draws no grip", () => {
            draw({ isReorderable: false });

            expect(container.querySelector(".tn-sortable-grip")).toBeNull();
            expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
        });

        it("takes nothing up for a finger resting on a segment", () => {
            draw({ isReorderable: false });

            touch(segmentOf("a"), { onGrip: false });
            rest();

            expect(segmentOf("a")?.className).not.toContain("tn-sortable-dragging");
            expect(captured).toEqual([]);
        });

        it("moves nothing with Control, but still steps between the entries", () => {
            draw({ isReorderable: false });

            press(segmentOf("a"), "ArrowDown", { ctrlKey: true });
            expect(changed).toEqual([]);
            expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);

            press(segmentOf("a"), "ArrowDown");
            expect(document.activeElement).toBe(segmentOf("b"));
        });
    });

    it("carries the grip on the trailing edge of each segment, after what it reads", () => {
        draw();
        const [ first ] = segments();

        expect(first.lastElementChild?.className).toContain("tn-sortable-grip");
        expect(first.querySelector(".tn-sortable-grip svg line")).not.toBeNull();
        // The keyboard covers what the grip does, so it is hidden from screen readers.
        expect(first.querySelector(".tn-sortable-grip")?.getAttribute("aria-hidden")).toBe("true");
    });

    /** The leading edge, for a card whose entries carry their own buttons on the trailing one. */
    it("carries it on the leading edge where the caller asks for it there", () => {
        draw({ gripPlacement: "start" });
        const [ first ] = segments();

        expect(first.firstElementChild?.className).toContain("tn-sortable-grip");
        expect(first.lastElementChild?.className).toContain("tn-sortable-content");

        // And carries a segment from there just the same.
        grab(first);
        moveTo(SEGMENT_HEIGHT + SEGMENT_GAP + 1);
        drop();
        expect(changed.at(-1)?.map((item) => item.key)).toEqual([ "b", "a", "c" ]);
    });

    /**
     * The order is the caller's: what it hands back is what the card draws, so a caller that keeps
     * the order elsewhere, or refuses a move, is drawn as it decides rather than as the card left
     * things.
     */
    let released: number[];
    it("draws the order the caller answers with", () => {
        draw();

        press(segments()[0], "ArrowDown", { ctrlKey: true });
        expect(captions()).toEqual([ "Beta", "Alpha", "Gamma" ]);

        // The caller keeps the order it had, which is what the card is drawn from again.
        redraw([ ...items ]);
        expect(captions()).toEqual([ "Alpha", "Beta", "Gamma" ]);
    });

    // #region The card, and what the test does to it

    let captured: number[];

    function draw(props: Partial<Parameters<typeof SortableCard>[0]> = {}) {
        if (container) {
            render(null, container);
            container.remove();
        }

        container = document.createElement("div");
        document.body.appendChild(container);
        captured = [];
        released = [];

        redraw(items, props);
    }

    function redraw(
        order: SortableItem[], props: Partial<Parameters<typeof SortableCard>[0]> = {}
    ) {
        act(() => {
            render(
                <SortableCard
                    heading="Order"
                    description="Put them as you like."
                    items={order}
                    onChange={(next) => changed.push(next)}
                    {...props}
                />,
                container);
        });

        lay();
    }

    /**
     * Tells the segments where they stand, which happy-dom lays nothing out to work out for itself.
     *
     * Answered from where a segment stands among its siblings at the moment it is asked, rather
     * than from a number written once: the card reads these back the instant it has put a segment
     * elsewhere, and a browser would have laid the list out again by then.
     */
    function lay() {
        const element = list();
        if (!element) {
            return;
        }

        element.setPointerCapture = (pointerId: number) => { captured.push(pointerId); };
        element.getBoundingClientRect ??= () => new DOMRect(0, 0, 300, 0);
        element.releasePointerCapture = (pointerId: number) => { released.push(pointerId); };
        Object.defineProperty(element, "clientHeight", {
            get: () => segments().length * (SEGMENT_HEIGHT + SEGMENT_GAP) - SEGMENT_GAP,
            configurable: true
        });

        for (const segment of [ ...segments(), row() ]) {
            if (!segment) {
                continue;
            }

            Object.defineProperty(segment, "offsetTop", {
                get() {
                    const place = [ ...(this.parentElement?.children ?? []) ].indexOf(this);
                    return place * (SEGMENT_HEIGHT + SEGMENT_GAP);
                },
                configurable: true
            });
            Object.defineProperty(segment, "offsetHeight", {
                get: () => SEGMENT_HEIGHT, configurable: true
            });
        }
    }

    function list() {
        return container.querySelector<HTMLElement>(".tn-sortable-list");
    }

    /** Where the list stands on screen, which the scrolling of whatever holds it moves. */
    function standAt(top: number) {
        const element = list();
        if (element) {
            element.getBoundingClientRect = () => new DOMRect(0, top, 300, listHeight());
        }
    }

    function row() {
        return container.querySelector<HTMLElement>(".tn-card-adders");
    }

    /** The first of the buttons at the foot of the card, there being at least one in these. */
    function adder() {
        return container.querySelector<HTMLElement>(".tn-card-adder");
    }

    function adders() {
        return [ ...container.querySelectorAll<HTMLElement>(".tn-card-adder") ];
    }

    /** A way of making one entry, named so a test can tell which button made what. */
    function makes(key: string, caption: string, label = "Add") {
        return { label, onCreateItem: () => ({ key, caption }) };
    }

    function segments() {
        return [ ...container.querySelectorAll<HTMLElement>(".tn-sortable-segment") ];
    }

    function segmentOf(key: string) {
        return container.querySelector<HTMLElement>(`.tn-sortable-segment[data-key="${key}"]`);
    }

    function captions() {
        return segments().map((segment) => segment.textContent?.trim());
    }

    function listHeight() {
        return list()?.clientHeight ?? 0;
    }

    /** How far a carried segment stands from where the list would otherwise have put it. */
    function shift(segment: HTMLElement | null) {
        const by = Number(/translateY\((-?[\d.]+)px\)/.exec(segment?.style.transform ?? "")?.[1]);
        return (segment?.offsetTop ?? 0) + (Number.isNaN(by) ? 0 : by);
    }

    /** A finger going down on a segment, which takes nothing up until it has rested there. */
    function touch(segment: HTMLElement | null, { onGrip = true } = {}) {
        grab(segment, 0, { pointerType: "touch", button: -1 }, onGrip);
    }

    /** Whether a finger moving now would still scroll the page rather than carry a segment. */
    function scrolls() {
        const move = new Event("touchmove", { bubbles: true, cancelable: true });
        act(() => { list()?.dispatchEvent(move); });
        return !move.defaultPrevented;
    }

    /** Waits out the rest a finger has to keep before the segment follows it. */
    function rest() {
        act(() => { vi.advanceTimersByTime(TOUCH_HOLD + 10); });
        lay();
    }

    function grab(
        segment: HTMLElement | null, at = 0, options: Record<string, unknown> = {}, onGrip = true
    ) {
        grabbedAt = at;
        grabbedFrom = segment?.offsetTop ?? 0;
        const pressed = onGrip ? segment?.querySelector(".tn-sortable-grip") : segment;
        act(() => { pressed?.dispatchEvent(pointerEvent("pointerdown", at, options)); });
        lay();
    }

    /** Carries the held segment until its head stands at `top`, wherever it was taken from. */
    function moveTo(top: number, options: Record<string, unknown> = {}) {
        act(() => {
            list()?.dispatchEvent(
                pointerEvent("pointermove", grabbedAt + (top - grabbedFrom), options));
        });
        lay();
    }

    function drop() {
        act(() => { list()?.dispatchEvent(pointerEvent("pointerup", 0)); });
        lay();
    }

    let grabbedAt = 0;
    let grabbedFrom = 0;

    function pointerEvent(type: string, clientY: number, options: Record<string, unknown> = {}) {
        const event = new Event(type, { bubbles: true, cancelable: true });
        for (const [ name, value ] of Object.entries({
            clientY, clientX: 0, pointerId: 1, button: 0, pointerType: "mouse", ...options
        })) {
            Object.defineProperty(event, name, { value, configurable: true });
        }
        return event;
    }

    function press(target: Element | null, key: string, options: KeyboardEventInit = {}) {
        act(() => {
            target?.dispatchEvent(
                new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options }));
        });
        lay();
    }

    function focus(target: HTMLElement | null) {
        act(() => {
            target?.focus();
            target?.dispatchEvent(new FocusEvent("focus", { bubbles: false }));
        });
    }

    async function click(target: HTMLElement | null) {
        await act(async () => {
            target?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        });
        lay();
    }

    // #endregion
});
