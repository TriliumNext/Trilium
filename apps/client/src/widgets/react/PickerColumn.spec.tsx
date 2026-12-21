import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeFrames, stubVibration } from "../../test/dom_events";
import PickerColumn, { type PickerColumnProps } from "./PickerColumn";

const host = document.createElement("div");
document.body.append(host);

const LETTERS = [ ..."ABCDEFGHIJ" ];
/** The height of a value, in px. */
const VALUE_HEIGHT = 30;

let frames: ReturnType<typeof fakeFrames>;

beforeEach(() => {
    frames = fakeFrames();
});

afterEach(() => {
    act(() => render(null, host));
    vi.restoreAllMocks();
    document.body.classList.remove("motion-disabled");
});

describe("PickerColumn", () => {
    it("shows the value in the center, three values on each side, and a copy in the band", () => {
        renderColumn({ value: 4 });
        expect(position()).toBeCloseTo(4);
        expect(bandTrack().style.transform).toBe(track().style.transform);
        expect([
            column().getAttribute("role"), column().tabIndex, column().getAttribute("aria-label"),
            column().getAttribute("aria-valuenow"), column().getAttribute("aria-valuetext"),
            column().getAttribute("aria-valuemin"), column().getAttribute("aria-valuemax")
        ]).toEqual([ "spinbutton", 0, "Letter", "4", "E", "0", "9" ]);
        // A menu or a panel around the column leaves these keys to it.
        expect(column().dataset.menuKeys).toBe("ArrowUp ArrowDown");
        expect(host.querySelector(".picker-column-viewport")?.getAttribute("aria-hidden"))
            .toBe("true");

        // A looping column repeats its values above and below; only the rows outside the band
        // take a click.
        expect(rowLabels(track())).toEqual([ ...LETTERS, ...LETTERS, ...LETTERS ]);
        expect([ row(-10)?.textContent, row(0)?.textContent, row(19)?.textContent ])
            .toEqual([ "A", "A", "J" ]);
        expect(rowLabels(bandTrack())).toEqual(rowLabels(track()));
        expect(bandTrack().querySelector("[data-picker-offset]")).toBeNull();
        expect(arrows()).toEqual([ "enabled", "enabled" ]);
        expect(column().classList.contains("picker-column-without-arrows")).toBe(false);

        act(() => render(null, host));
        renderColumn({ value: 0, isLooping: false, hasArrows: false });
        expect(rowLabels(track())).toEqual(LETTERS);
        expect(position()).toBeCloseTo(0);
        // A column without arrows has a class that keeps their room.
        expect(arrows()).toEqual([]);
        expect(column().classList.contains("picker-column-without-arrows")).toBe(true);
    });

    it("moves a clicked value to the center on a spring, and reports it at once", () => {
        const onChange = renderColumn({ value: 4 });
        const onOuterClick = vi.fn();
        host.addEventListener("click", onOuterClick);
        try {
            click(row(6));
            expect(onChange).toHaveBeenCalledExactlyOnceWith(6);
            // A menu around the column stays open.
            expect(onOuterClick).not.toHaveBeenCalled();
        } finally {
            host.removeEventListener("click", onOuterClick);
        }
        expect(column().getAttribute("aria-valuetext")).toBe("G");

        const positions = settle();
        expect(positions.length).toBeGreaterThan(5);
        expect(positions).toEqual([ ...positions ].sort((a, b) => a - b));
        expect(positions.at(-1)).toBe(6);
        expect(bandTrack().style.transform).toBe(track().style.transform);
        expect(onChange).toHaveBeenCalledTimes(1);

        // A value of the copy above comes down to the center, and the column turns back to the
        // middle copy.
        click(row(-2));
        expect(onChange).toHaveBeenLastCalledWith(8);
        const upward = settle();
        expect(upward.slice(1).every((value) => value < 6 || value >= 8)).toBe(true);
        expect(position()).toBe(8);
    });

    it("turns past the ends of a looping column, and stops at the ends of others", () => {
        const onChange = renderColumn({ value: 9 });
        column().focus();

        press("ArrowDown");
        expect(onChange).toHaveBeenLastCalledWith(0);
        settle();
        expect(position()).toBe(0);

        // Home and End take the short way round.
        press("End");
        expect(onChange).toHaveBeenLastCalledWith(9);
        expect(settle().every((value) => value === 0 || value >= 9)).toBe(true);
        press("Home");
        expect(onChange).toHaveBeenLastCalledWith(0);
        expect(settle().every((value) => value <= 0.5 || value >= 9)).toBe(true);
        press("PageDown");
        expect(onChange).toHaveBeenLastCalledWith(5);
        press("PageUp");
        press("ArrowUp");
        expect(onChange).toHaveBeenLastCalledWith(9);
        settle();
        expect(position()).toBe(9);

        act(() => render(null, host));
        const onPeriodChange = renderColumn({ values: [ "AM", "PM" ], value: 0, isLooping: false });
        column().focus();
        expect(arrows()).toEqual([ "disabled", "enabled" ]);
        expect(press("ArrowUp").defaultPrevented).toBe(true);
        press("Home");
        expect(onPeriodChange).not.toHaveBeenCalled();
        press("PageDown");
        expect(onPeriodChange).toHaveBeenCalledExactlyOnceWith(1);
        press("ArrowDown");
        press("End");
        expect(onPeriodChange).toHaveBeenCalledTimes(1);
        expect(arrows()).toEqual([ "enabled", "disabled" ]);
        settle();
        expect(position()).toBe(1);
    });

    it("takes keys only on the focused column, and leaves modified and other keys alone", () => {
        const onChange = renderColumn({ value: 4 });
        const outside = document.createElement("button");
        document.body.append(outside);
        try {
            outside.focus();
            expect(press("ArrowDown").defaultPrevented).toBe(false);

            column().focus();
            expect(press("ArrowDown", { ctrlKey: true }).defaultPrevented).toBe(false);
            expect(press("ArrowDown", { altKey: true }).defaultPrevented).toBe(false);
            expect(press("Enter").defaultPrevented).toBe(false);
            expect(press("ArrowLeft").defaultPrevented).toBe(false);
            expect(onChange).not.toHaveBeenCalled();

            // Keys pressed while the values move go on from where they head to.
            press("ArrowDown");
            press("ArrowDown");
            expect(onChange.mock.calls).toEqual([ [ 5 ], [ 6 ] ]);
        } finally {
            outside.remove();
        }
    });

    it("moves by a value for each notch of the wheel if enabled", () => {
        const onChange = vi.fn();
        renderColumn({ value: 4, onChange });
        // Without `enableScrollWheel`, the wheel scrolls the page.
        expect(wheel(100, 500).defaultPrevented).toBe(false);
        expect(onChange).not.toHaveBeenCalled();

        renderColumn({ value: 4, onChange, enableScrollWheel: true });
        expect(wheel(100, 1000).defaultPrevented).toBe(true);
        expect(onChange).toHaveBeenLastCalledWith(5);
        // A trackpad's small events add up to a notch.
        wheel(50, 1050);
        expect(onChange).toHaveBeenCalledTimes(1);
        wheel(50, 1100);
        expect(onChange).toHaveBeenLastCalledWith(6);
        wheel(-100, 1500);
        expect(onChange).toHaveBeenLastCalledWith(5);
        settle();
        expect(position()).toBe(5);
    });

    describe("under a finger", () => {
        it("follows it, and glides on after a flick, slowing down to stop on a value", () => {
            const onChange = renderColumn({ value: 4 });

            send("pointerdown", 200, 0);
            // Less than 6 px moves nothing.
            send("pointermove", 196, 8);
            expect(position()).toBeCloseTo(4);
            send("pointermove", 170, 16);
            expect(position()).toBeCloseTo(5);
            send("pointermove", 140, 32);
            send("pointermove", 110, 48);
            expect(position()).toBeCloseTo(7);
            expect(bandTrack().style.transform).toBe(track().style.transform);
            expect(onChange).not.toHaveBeenCalled();

            // 1.875 px/ms is 0.0625 values per ms, which coasts 20.8 values on: to the 28th
            // value, which is I.
            send("pointerup", 110, 50);
            expect(onChange).toHaveBeenCalledExactlyOnceWith(8);
            const positions = settle();
            const steps = positions.slice(1).map((value, index) =>
                wrap(value - (positions[index] ?? 0)));
            expect(steps.length).toBeGreaterThan(50);
            expect(steps.every((step) => step > 0)).toBe(true);
            // The last step puts the values on the value, less than a hundredth of it away.
            const gliding = steps.slice(0, -1);
            expect(gliding).toEqual([ ...gliding ].sort((a, b) => b - a));
            expect(steps.at(-1)).toBeLessThan(0.011);
            expect(steps.reduce((sum, step) => sum + step, 0)).toBeCloseTo(21, 1);
            expect(position()).toBe(8);

            // The click that ends the swipe picks nothing, but a tap does.
            click(row(9), 1);
            expect(onChange).toHaveBeenCalledTimes(1);
            send("pointerdown", 100, 3000);
            send("pointerup", 100, 3100);
            click(row(9), 1);
            expect(onChange).toHaveBeenLastCalledWith(9);
        });

        it("settles on the nearest value after a slow drag, and stops a glide it touches", () => {
            const onChange = renderColumn({ value: 4 });

            // The finger rests after a fast move before it lifts, so the values do not glide.
            send("pointerdown", 200, 0);
            send("pointermove", 160, 16);
            send("pointermove", 157, 32);
            expect(position()).toBeCloseTo(4 + 43 / VALUE_HEIGHT);
            send("pointerup", 157, 300);
            expect(onChange).toHaveBeenCalledExactlyOnceWith(5);
            settle();
            expect(position()).toBe(5);

            send("pointerdown", 200, 1000);
            send("pointermove", 140, 1016);
            send("pointermove", 80, 1032);
            send("pointerup", 80, 1040);
            for (let count = 0; count < 10; count++) frames.step();
            const caught = position();

            send("pointerdown", 100, 2000);
            expect(frames.isPending).toBe(false);
            expect(position()).toBe(caught);
            send("pointerup", 100, 2050);
            const nearest = wrap(Math.round(caught));
            expect(onChange).toHaveBeenLastCalledWith(nearest);
            // The touch that stopped the values does not pick the value under it.
            click(row(2), 1);
            expect(onChange).toHaveBeenLastCalledWith(nearest);
            settle();
            expect(position()).toBe(nearest);
        });

        it("glides at the speed of the last moves, not of the whole drag", () => {
            const onChange = renderColumn({ value: 4 });
            send("pointerdown", 200, 0);
            send("pointermove", 191, 200);
            send("pointermove", 182, 400);
            send("pointermove", 152, 416);
            send("pointermove", 122, 432);
            // 1.875 px/ms from 6.6 coasts to the 27th value, which is H.
            send("pointerup", 122, 434);
            expect(onChange).toHaveBeenCalledExactlyOnceWith(7);
        });

        it("shows the value in the center in place while a glide is fast", () => {
            renderColumn({ value: 4 });
            flick(0);
            // The glide starts at 0.0625 values per ms and ends on I. Until it slows to about
            // 0.013, the band's track is on the whole value nearest to the other; from the next
            // whole value on, four values before the end, it moves with the other again.
            const glide = runFrames();
            const slowFrom = glide.findIndex((tracks) =>
                isSliding(tracks) && !Number.isInteger(tracks.main));
            expect(slowFrom).toBeGreaterThan(20);
            const fast = glide.slice(0, slowFrom);
            expect(fast.every(isStill)).toBe(true);
            expect(fast.filter((tracks) => !isSliding(tracks)).length).toBeGreaterThan(20);
            expect(glide.slice(slowFrom).every(isSliding)).toBe(true);
            expect(switchesOnWholeValues(glide)).toBe(true);
            const speed = wrap((glide[slowFrom]?.main ?? NaN) - (glide[slowFrom - 1]?.main ?? NaN));
            expect(speed / 16).toBeGreaterThan(0.01);
            expect(speed / 16).toBeLessThan(0.013);
            expect(Math.ceil(wrap(8 - (glide[slowFrom]?.main ?? NaN)))).toBe(4);
            expect(position()).toBe(8);

            // The same goes for a glide down. A finger that stops it puts the band's track back
            // with the other.
            flick(1000, -1);
            runFrames(5);
            expect(isSliding(currentTracks())).toBe(false);
            send("pointerdown", 100, 2000);
            expect(isSliding(currentTracks())).toBe(true);
        });

        it("leaves a mouse alone, and a cancelled drag does not glide", () => {
            const onChange = renderColumn({ value: 4 });
            send("pointerdown", 200, 0, { pointerType: "mouse" });
            send("pointermove", 100, 16, { pointerType: "mouse" });
            send("pointerup", 100, 20, { pointerType: "mouse" });
            expect(position()).toBeCloseTo(4);

            send("pointerdown", 200, 100);
            send("pointermove", 160, 116);
            send("pointermove", 110, 132);
            send("pointercancel", 110, 134);
            expect(onChange).toHaveBeenCalledExactlyOnceWith(7);
        });
    });

    describe("arrows", () => {
        it("step once, and run while held: slowly for the first second, then fast", () => {
            const values = Array.from({ length: 100 }, (_, index) => String(index));
            const onChange = renderColumn({ values, value: 5, isLooping: false });

            pressArrow("down");
            expect(onChange).toHaveBeenCalledExactlyOnceWith(6);
            // The first frame runs no time.
            const positions = [ position() ];
            for (let time = 0; time <= 2000; time += 16) {
                frames.step();
                positions.push(position());
            }
            const at = (time: number) => positions[Math.round(time / 16) + 1] ?? NaN;
            expect(at(288)).toBeCloseTo(6, 1);
            expect((at(944) - at(704)) / 240).toBeCloseTo(0.006, 3);
            expect((at(1904) - at(1504)) / 400).toBeCloseTo(0.02, 3);
            expect(onChange).toHaveBeenCalledTimes(1);

            // Released, the values stop on the next whole value.
            const released = position();
            release();
            const stop = onChange.mock.lastCall?.[0] ?? NaN;
            expect(onChange).toHaveBeenCalledTimes(2);
            expect(Number.isInteger(stop) && stop > released && stop < released + 3).toBe(true);
            settle();
            expect(position()).toBe(stop);
            expect(frames.isPending).toBe(false);

            pressArrow("up");
            release();
            expect(onChange).toHaveBeenLastCalledWith(stop - 1);
            settle();
            expect(position()).toBe(stop - 1);

            // Only the main button presses an arrow.
            pressArrow("up", { button: 2 });
            expect(onChange).toHaveBeenCalledTimes(3);

            // Released once the values started to run, they go on to the next value.
            pressArrow("down");
            for (let time = 0; time <= 336; time += 16) frames.step();
            release();
            expect(onChange.mock.calls.slice(3)).toEqual([ [ stop ], [ stop + 1 ] ]);
        });

        it("show the value in the center in place while they run fast, until released", () => {
            const values = Array.from({ length: 100 }, (_, index) => String(index));
            renderColumn({ values, value: 5, isLooping: false });
            pressArrow("down");
            // A frame each 16 ms, from 0 ms on. For the first second, slow, the band's track moves
            // with the other.
            const held = runFrames(126);
            expect(held.slice(0, 62).every(isSliding)).toBe(true);
            // From 1200 ms on, fast, the band's track is on the whole value nearest to the other.
            const fast = held.slice(75);
            expect(fast.every(isStill)).toBe(true);
            expect(fast.filter((tracks) => !isSliding(tracks)).length).toBeGreaterThan(40);

            // Released, the values go on to the next whole value, and from a whole value on, the
            // band's track moves with the other again.
            release();
            const released = runFrames();
            const slidingFrom = released.findIndex((tracks) =>
                isSliding(tracks) && !Number.isInteger(tracks.main));
            expect(slidingFrom).toBeGreaterThanOrEqual(0);
            expect(released.slice(slidingFrom).every(isSliding)).toBe(true);
            expect(switchesOnWholeValues([ ...held, ...released ])).toBe(true);
            expect(Number.isInteger(position())).toBe(true);
        });

        it("stop when the window loses the focus, and stop at the ends of the column", () => {
            const onChange = renderColumn({ value: 0, values: [ "AM", "PM" ], isLooping: false });
            pressArrow("down");
            for (let count = 0; count < 100; count++) frames.step();
            act(() => {
                window.dispatchEvent(new Event("blur"));
            });
            settle();
            expect(onChange.mock.calls).toEqual([ [ 1 ] ]);
            expect(position()).toBe(1);
            expect(frames.isPending).toBe(false);
        });

        it("take a finger without dragging the values", () => {
            const onChange = renderColumn({ value: 4 });
            pressArrow("down", { pointerType: "touch", pointerId: 1, clientY: 300 });
            send("pointermove", 120, 16);
            send("pointerup", 120, 20);
            settle();
            expect(onChange.mock.calls).toEqual([ [ 5 ] ]);
            expect(position()).toBe(5);
        });

        it("run on while another pointer lifts, and stop when their own pointer lifts", () => {
            const onChange = renderColumn({ value: 4 });
            pressArrow("down", { pointerType: "touch", pointerId: 1 });
            send("pointerup", 120, 20, { pointerId: 3, isPrimary: false });
            send("pointercancel", 120, 20, { pointerId: 4, isPrimary: false });
            for (let time = 0; time <= 336; time += 16) frames.step();
            send("pointerup", 120, 340);
            expect(onChange.mock.calls).toEqual([ [ 5 ], [ 6 ] ]);
        });
    });

    describe("with `min` and `max`", () => {
        it("disables the values outside them, and stops at them instead of turning", () => {
            const onChange = renderColumn({ value: 4, min: 2, max: 7, enableScrollWheel: true });
            expect([
                column().getAttribute("aria-valuemin"), column().getAttribute("aria-valuemax")
            ]).toEqual([ "2", "7" ]);
            // The values of the copies above and below are disabled too.
            expect(rowLabels(track())).toHaveLength(30);
            expect(enabledLabels(track())).toEqual([ "C", "D", "E", "F", "G", "H" ]);
            expect(enabledLabels(bandTrack())).toEqual(enabledLabels(track()));

            click(row(1));
            click(row(8));
            click(row(-3));
            expect(onChange).not.toHaveBeenCalled();

            column().focus();
            press("End");
            expect(onChange).toHaveBeenLastCalledWith(7);
            press("ArrowDown");
            press("PageDown");
            wheel(100, 1000);
            expect(onChange).toHaveBeenCalledTimes(1);
            settle();
            expect(position()).toBe(7);
            expect(arrows()).toEqual([ "enabled", "disabled" ]);

            // Home goes back over the values to C, instead of turning past J.
            press("Home");
            expect(onChange).toHaveBeenLastCalledWith(2);
            expect(settle().every((value) => value >= 2 && value <= 7)).toBe(true);
            press("ArrowUp");
            press("PageUp");
            expect(onChange).toHaveBeenCalledTimes(2);
            expect(position()).toBe(2);
            expect(arrows()).toEqual([ "disabled", "enabled" ]);

            // In a column that does not loop, Home and End go to `min` and `max` too.
            act(() => render(null, host));
            const onFlatChange = renderColumn({ value: 4, isLooping: false, min: 3, max: 6 });
            expect(enabledLabels(track())).toEqual([ "D", "E", "F", "G" ]);
            column().focus();
            press("Home");
            press("End");
            expect(onFlatChange.mock.calls).toEqual([ [ 3 ], [ 6 ] ]);
        });

        it("keep a finger, a glide and a held arrow within them", () => {
            const onChange = renderColumn({ value: 4, min: 2, max: 7 });
            send("pointerdown", 200, 0);
            send("pointermove", 100, 16);
            expect(position()).toBe(7);
            // A flick past the last value does not glide.
            send("pointermove", 20, 32);
            send("pointerup", 20, 34);
            expect(onChange).toHaveBeenCalledExactlyOnceWith(7);
            expect(settle().every((value) => value === 7)).toBe(true);

            // 3.125 px/ms would coast 35 values on, but the glide stops on C.
            send("pointerdown", 100, 1000);
            send("pointermove", 140, 1016);
            send("pointermove", 200, 1032);
            send("pointerup", 200, 1034);
            expect(onChange).toHaveBeenLastCalledWith(2);
            expect(Math.min(...settle())).toBe(2);
            expect(position()).toBe(2);

            pressArrow("down");
            // The glide was fast when it stopped on C, but the band's track moves with the other.
            expect(runFrames(15).every(isSliding)).toBe(true);
            for (let count = 0; count < 200; count++) frames.step();
            expect(position()).toBe(7);
            release();
            expect(onChange.mock.calls.slice(2)).toEqual([ [ 3 ], [ 7 ] ]);
        });

        it("show a value given outside them, which a move takes into them", () => {
            const onChange = vi.fn();
            renderColumn({ value: 0, min: 2, max: 7, onChange });
            expect(column().getAttribute("aria-valuetext")).toBe("A");
            expect(row(0)?.classList.contains("picker-column-value-disabled")).toBe(true);
            expect(arrows()).toEqual([ "disabled", "enabled" ]);
            column().focus();
            press("ArrowDown");
            expect(onChange).toHaveBeenLastCalledWith(2);
            settle();
            expect(position()).toBe(2);

            // A new `value` moves there over the values that can be picked, not around the turn.
            renderColumn({ value: 8, min: 0, max: 8, onChange });
            expect(settle().every((value) => value >= 2 && value <= 8)).toBe(true);
            expect(position()).toBe(8);

            // Without them, the column turns again.
            renderColumn({ value: 8, onChange });
            expect(enabledLabels(track())).toHaveLength(30);
            press("ArrowDown");
            press("ArrowDown");
            expect(onChange.mock.calls).toEqual([ [ 2 ], [ 9 ], [ 0 ] ]);
        });
    });

    describe("with `emptyLabel`", () => {
        it("adds an entry for no value before the first value that can be picked", () => {
            renderColumn({
                value: undefined, emptyLabel: "--", emptyValueText: "None", isLooping: false
            });
            expect(rowLabels(track())).toEqual([ "--", ...LETTERS ]);
            expect(rowLabels(bandTrack())).toEqual(rowLabels(track()));
            expect(position()).toBe(0);
            expect([
                column().getAttribute("aria-valuenow"), column().getAttribute("aria-valuetext"),
                column().getAttribute("aria-valuemin"), column().getAttribute("aria-valuemax")
            ]).toEqual([ null, "None", "0", "9" ]);
            expect(arrows()).toEqual([ "disabled", "enabled" ]);

            // Limits put it right before their first value, and never disable it.
            act(() => render(null, host));
            renderColumn({ value: 5, emptyLabel: "--", isLooping: false, min: 3, max: 6 });
            expect(rowLabels(track())).toEqual([ "A", "B", "C", "--", ...LETTERS.slice(3) ]);
            expect(enabledLabels(track())).toEqual([ "--", "D", "E", "F", "G" ]);
            expect(position()).toBe(6);
            expect(isHoverOn()).toBe(true);
            expect([
                column().getAttribute("aria-valuenow"), column().getAttribute("aria-valuetext"),
                column().getAttribute("aria-valuemin"), column().getAttribute("aria-valuemax")
            ]).toEqual([ "5", "F", "3", "6" ]);

            // Without a text of its own, assistive technology reads its label.
            renderColumn({ value: undefined, emptyLabel: "--", isLooping: false });
            expect(column().getAttribute("aria-valuetext")).toBe("--");
        });

        it("picks the entry with a click or a key, and reports `undefined` for it", () => {
            const onRest = vi.fn<(value: number | undefined) => void>();
            const onChange = renderColumn({
                value: 5, emptyLabel: "--", isLooping: false, min: 3, onRest
            });
            click(row(1));
            expect(onChange).not.toHaveBeenCalled();
            click(empty(0));
            expect(onChange).toHaveBeenLastCalledWith(undefined);
            settle();
            expect(position()).toBe(3);
            expect(onRest).toHaveBeenCalledExactlyOnceWith(undefined);
            expect(arrows()).toEqual([ "disabled", "enabled" ]);

            column().focus();
            press("ArrowDown");
            expect(arrows()).toEqual([ "enabled", "enabled" ]);
            press("ArrowUp");
            press("End");
            press("Home");
            expect(onChange.mock.calls).toEqual([ [ undefined ], [ 3 ], [ undefined ], [ 9 ],
                [ undefined ] ]);

            // A value after the entry is one row lower than its offset.
            click(row(4));
            expect(onChange).toHaveBeenLastCalledWith(4);
            settle();
            expect(position()).toBe(5);
            expect(column().getAttribute("aria-valuetext")).toBe("E");
        });

        it("turns through the entry in a looping column, whose copies repeat it", () => {
            const onChange = renderColumn({ value: 9, emptyLabel: "--" });
            expect(rowLabels(track())).toEqual([ "--", ...LETTERS, "--", ...LETTERS, "--",
                ...LETTERS ]);
            column().focus();
            press("ArrowDown");
            expect(onChange).toHaveBeenLastCalledWith(undefined);
            expect(settle().every((value) => value >= 10 || value === 0)).toBe(true);
            press("ArrowDown");
            expect(onChange).toHaveBeenLastCalledWith(0);
            press("ArrowUp");
            press("ArrowUp");
            expect(onChange).toHaveBeenLastCalledWith(9);
            settle();
            expect(position()).toBe(10);

            // The rows of the copy below J take a click too, and come up from there.
            click(row(10));
            expect(onChange).toHaveBeenLastCalledWith(0);
            expect(settle().every((value) => value >= 10 || value <= 1)).toBe(true);
            expect(position()).toBe(1);
            press("ArrowUp");
            press("ArrowUp");
            settle();
            click(empty(1));
            expect(onChange).toHaveBeenLastCalledWith(undefined);
            expect(settle().every((value) => value >= 10 || value === 0)).toBe(true);
            expect(position()).toBe(0);
        });

        it("moves to the entry for a new `value` of `undefined`, the short way round", () => {
            const onChange = vi.fn();
            renderColumn({ value: 9, emptyLabel: "--", onChange });
            renderColumn({ value: undefined, emptyLabel: "--", onChange });
            expect(column().getAttribute("aria-valuetext")).toBe("--");
            expect(settle().every((value) => value >= 10 || value === 0)).toBe(true);
            expect(position()).toBe(0);

            // A value is a row lower than its index, past the entry.
            renderColumn({ value: 4, emptyLabel: "--", onChange });
            settle();
            expect(position()).toBe(5);
            expect(onChange).not.toHaveBeenCalled();
        });

        it("follows new limits without moving the values or giving a tick", () => {
            const vibrate = stubVibration();
            const onChange = vi.fn();
            const props = { emptyLabel: "--", isLooping: false, onChange };
            renderColumn({ ...props, value: 5, min: 3 });
            click(empty(0));
            settle();
            expect(position()).toBe(3);
            renderColumn({ ...props, value: undefined, min: 0 });
            expect([ position(), frames.isPending ]).toEqual([ 0, false ]);
            // The keys go on from there too.
            column().focus();
            press("ArrowDown");
            expect(onChange.mock.calls).toEqual([ [ undefined ], [ 0 ] ]);

            // A value at or after both limits keeps its row; one before the new limit moves up a
            // row with the entry.
            click(row(5));
            settle();
            expect(position()).toBe(6);
            const ticks = vibrate.mock.calls.length;
            movePointer(2);
            renderColumn({ ...props, value: 5, min: 2 });
            expect([ position(), frames.isPending ]).toEqual([ 6, false ]);
            renderColumn({ ...props, value: 5, min: 7 });
            expect([ position(), frames.isPending ]).toEqual([ 5, false ]);
            expect(column().getAttribute("aria-valuetext")).toBe("F");
            expect(vibrate).toHaveBeenCalledTimes(ticks);
            expect(isHoverOn()).toBe(true);
            expect(onChange.mock.calls).toEqual([ [ undefined ], [ 0 ], [ 5 ] ]);

            // A finger goes on dragging from where the values are.
            act(() => render(null, host));
            renderColumn({ ...props, value: undefined, min: 3 });
            send("pointerdown", 200, 0);
            send("pointermove", 170, 16);
            expect(position()).toBeCloseTo(4);
            renderColumn({ ...props, value: undefined, min: 0 });
            expect(position()).toBeCloseTo(1);
            send("pointermove", 140, 32);
            expect(position()).toBeCloseTo(2);
        });
    });

    describe("with `loopStart`", () => {
        it("reads from it: the entry comes before it, Home goes there and End before it", () => {
            const onChange = renderColumn({ value: 4, emptyLabel: "--", loopStart: 1 });
            const copy = [ "A", "--", ...LETTERS.slice(1) ];
            expect(rowLabels(track())).toEqual([ ...copy, ...copy, ...copy ]);
            column().focus();
            press("Home");
            expect(onChange).toHaveBeenLastCalledWith(undefined);
            settle();
            expect(position()).toBe(1);
            press("End");
            expect(onChange).toHaveBeenLastCalledWith(0);
            expect(settle().every((value) => value >= 0 && value <= 1)).toBe(true);
            press("ArrowDown");
            expect(onChange).toHaveBeenLastCalledWith(undefined);

            // Without an entry, Home goes to the value itself.
            act(() => render(null, host));
            const onPlainChange = renderColumn({ value: 4, loopStart: 1 });
            column().focus();
            press("Home");
            press("End");
            expect(onPlainChange.mock.calls).toEqual([ [ 1 ], [ 0 ] ]);
        });

        it("puts the entry before the first value left when limits cut the start", () => {
            const props = { value: 4, emptyLabel: "--", loopStart: 1, isLooping: false };
            renderColumn({ ...props, max: 1 });
            expect(rowLabels(track())).toEqual([ "A", "--", ...LETTERS.slice(1) ]);
            renderColumn({ ...props, min: 2 });
            expect(rowLabels(track())).toEqual([ "A", "B", "--", ...LETTERS.slice(2) ]);
            renderColumn({ ...props, max: 0 });
            expect(rowLabels(track())).toEqual([ "--", ...LETTERS ]);
            expect(enabledLabels(track())).toEqual([ "--", "A" ]);
        });
    });

    it("moves to a new `value` unreported, and shows its own value until `value` changes", () => {
        const onChange = vi.fn();
        renderColumn({ value: 4, onChange });
        renderColumn({ value: 7, onChange });
        expect(column().getAttribute("aria-valuetext")).toBe("H");
        settle();
        expect(position()).toBe(7);

        click(row(9));
        settle();
        renderColumn({ value: 7, onChange });
        expect(position()).toBe(9);
        renderColumn({ value: 9, onChange });
        expect(frames.isPending).toBe(false);

        // From 9 to 2, the short way is down through J and A.
        renderColumn({ value: 2, onChange });
        expect(settle().every((value) => value >= 9 || value <= 2)).toBe(true);
        expect(position()).toBe(2);
        expect(onChange.mock.calls).toEqual([ [ 9 ] ]);
    });

    it("stops on a new `value` just ahead of fast values, without passing it", () => {
        const values = Array.from({ length: 100 }, (_, index) => String(index));
        const onChange = vi.fn();
        renderColumn({ values, value: 0, isLooping: false, onChange });
        send("pointerdown", 400, 0);
        send("pointermove", 300, 16);
        send("pointermove", 200, 32);
        send("pointerup", 200, 34);
        for (let count = 0; count < 3; count++) frames.step();
        const ahead = Math.ceil(position()) + 1;

        renderColumn({ values, value: ahead, isLooping: false, onChange });
        expect(Math.max(...settle())).toBe(ahead);
        expect(position()).toBe(ahead);
    });

    it("slides the band's track with the other on a move to a value, however fast", () => {
        const values = Array.from({ length: 100 }, (_, index) => String(index));
        renderColumn({ values, value: 50, isLooping: false });
        // A click three values away, Page Down, End and a new `value` far away move faster than
        // a held arrow at times.
        click(row(53));
        const moves = runFrames();
        column().focus();
        press("PageDown");
        moves.push(...runFrames());
        press("End");
        moves.push(...runFrames());
        renderColumn({ values, value: 0, isLooping: false });
        moves.push(...runFrames());
        expect(moves.length).toBeGreaterThan(40);
        expect(moves.every(isSliding)).toBe(true);
        expect(position()).toBe(0);

        // A finger drags both tracks together too.
        send("pointerdown", 400, 0);
        send("pointermove", 300, 16);
        expect(position()).toBeCloseTo(10 / 3);
        expect(isSliding(currentTracks())).toBe(true);
    });

    it("vibrates as the user moves each value to the center, not for a new `value`", () => {
        const vibrate = stubVibration();
        const onChange = vi.fn();
        renderColumn({ value: 4, onChange });
        renderColumn({ value: 6, onChange });
        settle();
        expect(vibrate).not.toHaveBeenCalled();

        // A click moves G over H and I to J, with a pulse of 10 ms for each.
        click(row(9));
        settle();
        expect(vibrate.mock.calls).toEqual([ [ 10 ], [ 10 ], [ 10 ] ]);
        renderColumn({ value: 8, onChange });
        settle();
        expect(vibrate).toHaveBeenCalledTimes(3);

        // A finger drags I over J and the turn to A and B, with a pulse for each.
        send("pointerdown", 200, 0);
        send("pointermove", 182, 16);
        send("pointermove", 152, 32);
        expect(vibrate).toHaveBeenCalledTimes(5);
        send("pointermove", 134, 48);
        expect(vibrate).toHaveBeenCalledTimes(5);
        send("pointermove", 98, 64);
        send("pointerup", 98, 300);
        settle();
        expect(position()).toBe(1);
        expect(vibrate).toHaveBeenCalledTimes(6);

        // A flick from B to C glides on over D to J.
        send("pointerdown", 200, 1000);
        send("pointermove", 190, 1016);
        send("pointermove", 180, 1032);
        send("pointerup", 180, 1034);
        expect(onChange).toHaveBeenLastCalledWith(9);
        settle();
        expect(vibrate).toHaveBeenCalledTimes(14);
    });

    it("turns the rows' hover off as the values move, until the pointer moves", () => {
        renderColumn({ value: 4 });
        expect(isHoverOn()).toBe(true);

        // The browser keeps `:hover` on a row that moves from under a pointer at rest.
        click(row(6));
        frames.step();
        frames.step();
        expect(isHoverOn()).toBe(false);
        // A move of the mouse while the values still move leaves it off.
        movePointer(3);
        expect(isHoverOn()).toBe(false);

        // So do a move that goes nowhere, as Chromium sends when content appears under the
        // pointer, and a finger, which has no hover.
        settle();
        movePointer(0);
        movePointer(2, "touch");
        expect(isHoverOn()).toBe(false);
        movePointer(2);
        expect(isHoverOn()).toBe(true);

        // A new `value` moves the values too.
        renderColumn({ value: 1 });
        settle();
        expect(isHoverOn()).toBe(false);
    });

    it("reports where a move of the user comes to rest, once, and not a new `value`", () => {
        const onRest = vi.fn<(value: number | undefined) => void>();
        renderColumn({ value: 4, onRest });
        click(row(6));
        frames.step();
        expect(onRest).not.toHaveBeenCalled();
        settle();
        expect(onRest).toHaveBeenCalledExactlyOnceWith(6);

        // A held arrow rests once released, and a flick where its glide stops.
        pressArrow("down");
        for (let count = 0; count < 60; count++) frames.step();
        expect(onRest).toHaveBeenCalledTimes(1);
        release();
        settle();
        expect(onRest.mock.calls).toEqual([ [ 6 ], [ wrap(position()) ] ]);
        flick(5000);
        expect(onRest).toHaveBeenCalledTimes(2);
        settle();
        expect(onRest).toHaveBeenCalledTimes(3);
        expect(onRest).toHaveBeenLastCalledWith(wrap(position()));

        // A new `value` that takes over a move reports nothing.
        click(row(wrap(position() + 2)));
        frames.step();
        renderColumn({ value: 1, onRest });
        settle();
        expect(position()).toBe(1);
        expect(onRest).toHaveBeenCalledTimes(3);
    });

    it("moves at once with motion turned off, and reports each rest once", () => {
        document.body.classList.add("motion-disabled");
        const onRest = vi.fn<(value: number | undefined) => void>();
        const onChange = renderColumn({ value: 4, onRest });

        click(row(6));
        expect(position()).toBe(6);
        expect(frames.isPending).toBe(false);
        expect(onRest).toHaveBeenCalledExactlyOnceWith(6);

        // A finger moves nothing until it lifts, and the values do not glide.
        send("pointerdown", 200, 0);
        send("pointermove", 140, 16);
        send("pointermove", 80, 32);
        expect(position()).toBe(6);
        send("pointerup", 80, 34);
        expect(position()).toBe(0);
        expect(onChange).toHaveBeenLastCalledWith(0);
        expect(onRest).toHaveBeenLastCalledWith(0);

        // A held arrow runs from value to value, and rests once released.
        pressArrow("down");
        expect(position()).toBe(1);
        for (let count = 0; count < 60; count++) frames.step();
        expect(Number.isInteger(position())).toBe(true);
        expect(position()).toBeGreaterThan(1);
        expect(onRest).toHaveBeenCalledTimes(2);
        release();
        expect(frames.isPending).toBe(true);
        frames.step();
        expect(frames.isPending).toBe(false);
        expect(onRest.mock.calls).toEqual([ [ 6 ], [ 0 ], [ position() ] ]);

        // A new `value` while an arrow is held reports nothing.
        pressArrow("down");
        renderColumn({ value: 2, onRest });
        expect(position()).toBe(2);
        release();
        frames.step();
        expect(onRest).toHaveBeenCalledTimes(3);
    });

    it("stops moving when it is removed", () => {
        renderColumn({ value: 4 });
        click(row(8));
        frames.step();
        frames.step();
        act(() => render(null, host));
        expect(frames.isPending).toBe(false);
    });
});

/**
 * Renders a column of ten letters, looping unless `isLooping` is set, `VALUE_HEIGHT` px per value.
 * Returns the spy of its changes.
 */
function renderColumn(props: Partial<PickerColumnProps> = {}) {
    const onChange = vi.fn<(value: number | undefined) => void>();
    act(() => render(
        <PickerColumn
            values={LETTERS} value={0} label="Letter" isLooping onChange={onChange} {...props}
        />, host));
    const viewport = host.querySelector(".picker-column-viewport");
    if (viewport) {
        Object.defineProperty(viewport, "clientHeight", {
            configurable: true, value: 7 * VALUE_HEIGHT
        });
    }
    return onChange;
}

function column() {
    const element = host.querySelector<HTMLElement>(".picker-column");
    if (!element) throw new Error("No column is rendered.");
    return element;
}

function track() {
    const element = host.querySelector<HTMLElement>(
        ".picker-column-viewport > .picker-column-track");
    if (!element) throw new Error("No track is rendered.");
    return element;
}

function bandTrack() {
    const element = host.querySelector<HTMLElement>(".picker-column-band > .picker-column-track");
    if (!element) throw new Error("No band is rendered.");
    return element;
}

function rowLabels(element: HTMLElement) {
    return [ ...element.children ].map((child) => child.textContent);
}

/** The labels of the rows of a track whose values can be picked. */
function enabledLabels(element: HTMLElement) {
    return [ ...element.children ]
        .filter((child) => !child.classList.contains("picker-column-value-disabled"))
        .map((child) => child.textContent);
}

/** The row of the main track whose value is `offset` from the first one of the middle copy. */
function row(offset: number) {
    return track().querySelector<HTMLElement>(`[data-picker-offset="${offset}"]`);
}

/**
 * The row in the center of `element`, the main track or the band's, read from its transform, as an
 * offset from the first row of the middle copy. Without an empty entry, a row is its value.
 */
function position(element = track()) {
    const shift = parseFloat(element.style.transform.slice("translateY(".length));
    const rows = element.children.length;
    // The first row of the middle copy: its empty entry or its first value, whichever is higher.
    const middle = [ ...track().children ].findIndex((row) =>
        row.getAttribute("data-picker-empty") === "0"
        || row.getAttribute("data-picker-offset") === "0");
    // The track is moved up by its rows above the center row, three below the top one.
    return Math.round((-shift / 100 * rows - middle + 3) * 1e6) / 1e6 || 0;
}

/** The empty entry of the copy `copy` of the main track, 0 for the middle copy. */
function empty(copy: number) {
    return track().querySelector<HTMLElement>(`[data-picker-empty="${copy}"]`);
}

/** `value` in the range of the ten letters. */
function wrap(value: number) {
    return ((value % LETTERS.length) + LETTERS.length) % LETTERS.length;
}

/** The state of the up and the down arrow. */
function arrows() {
    return [ ...host.querySelectorAll(".picker-column-arrow") ].map((arrow) =>
        arrow.classList.contains("picker-column-arrow-disabled") ? "disabled" : "enabled");
}

/** Whether the rows can show a hover background: the column has no `picker-column-scrolled`. */
function isHoverOn() {
    return !column().classList.contains("picker-column-scrolled");
}

/** Moves a pointer over a row by `distance` px, a mouse unless `pointerType` says otherwise. */
function movePointer(distance: number, pointerType = "mouse") {
    act(() => {
        row(3)?.dispatchEvent(new PointerEvent("pointermove", {
            bubbles: true, pointerType, movementY: distance
        }));
    });
}

/** Clicks `element`; `detail` is 0 for a click from the keyboard. */
function click(element: Element | null, detail = 1) {
    if (!element) throw new Error("Nothing to click.");
    act(() => {
        element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail }));
    });
}

/** Dispatches a key at the focused element, as a keypress would. */
function press(key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    act(() => {
        (document.activeElement ?? document.body).dispatchEvent(event);
    });
    return event;
}

/** Turns the wheel over the column by `deltaY`, `time` ms into the spec. */
function wheel(deltaY: number, time: number) {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY });
    Object.defineProperty(event, "timeStamp", { value: time });
    act(() => {
        column().dispatchEvent(event);
    });
    return event;
}

/** Sends a finger's pointer event at `y`, `time` ms into the spec, to the column. */
function send(type: string, y: number, time: number, init: PointerEventInit = {}) {
    const event = new PointerEvent(type, {
        bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, pointerType: "touch",
        clientX: 20, clientY: y, ...init
    });
    Object.defineProperty(event, "timeStamp", { value: time });
    act(() => {
        (row(4) ?? column()).dispatchEvent(event);
    });
}

/** Presses the mouse on the up or the down arrow. */
function pressArrow(which: "up" | "down", init: PointerEventInit = {}) {
    const [ up, down ] = host.querySelectorAll(".picker-column-arrow");
    const arrow = which === "up" ? up : down;
    if (!arrow) throw new Error("No arrow is rendered.");
    act(() => {
        arrow.dispatchEvent(new PointerEvent("pointerdown", {
            bubbles: true, cancelable: true, isPrimary: true, pointerId: 2, pointerType: "mouse",
            button: 0, ...init
        }));
    });
}

/** Releases the mouse button anywhere. */
function release() {
    act(() => {
        window.dispatchEvent(new PointerEvent("pointerup", {
            isPrimary: true, pointerId: 2, pointerType: "mouse"
        }));
    });
}

/** Runs frames until the values rest, and returns the position after each. */
function settle() {
    const positions: number[] = [];
    for (let count = 0; frames.isPending && count < 400; count++) {
        frames.step();
        positions.push(position());
    }
    return positions;
}

/** The value in the center of the main track and of the band's track. */
interface Tracks {
    main: number;
    band: number;
}

/** Runs frames until the values rest, at most `limit`, and returns both tracks after each. */
function runFrames(limit = 400) {
    const steps: Tracks[] = [];
    for (let count = 0; frames.isPending && count < limit; count++) {
        frames.step();
        steps.push(currentTracks());
    }
    return steps;
}

function currentTracks(): Tracks {
    return { main: position(), band: position(bandTrack()) };
}

/** Whether the band's track is where the main track is. */
function isSliding({ main, band }: Tracks) {
    return band === main;
}

/** Whether the band's track is on the whole value nearest to the main track. */
function isStill({ main, band }: Tracks) {
    return Number.isInteger(band) && Math.abs(band - main) <= 0.5;
}

/**
 * Whether the band's track starts or stops moving with the main track only on a frame where the
 * values reach or pass a whole value. On a whole value, both placements of the track are the same.
 */
function switchesOnWholeValues(steps: Tracks[]) {
    let wasSliding: boolean | undefined;
    for (const [ index, step ] of steps.entries()) {
        if (Number.isInteger(step.main)) continue;
        const previous = steps[index - 1];
        const isSwitch = wasSliding !== undefined && isSliding(step) !== wasSliding;
        if (isSwitch && previous && !Number.isInteger(previous.main)
            && Math.floor(previous.main) === Math.floor(step.main)) {
            return false;
        }
        wasSliding = isSliding(step);
    }
    return true;
}

/**
 * Drags the values up (`direction` 1) or down by three values, and lets go at 0.0625 values per
 * ms, `time` ms into the spec.
 */
function flick(time: number, direction: 1 | -1 = 1) {
    send("pointerdown", 200, time);
    for (const step of [ 1, 2, 3 ]) {
        send("pointermove", 200 - 30 * step * direction, time + 16 * step);
    }
    send("pointerup", 200 - 90 * direction, time + 50);
}
