import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import DurationPicker, { type DurationPickerProps, type PickedDuration } from "./DurationPicker";

// Adds the count, so that a name tells the amount it follows.
vi.mock("../../services/i18n", () => ({
    t: (key: string, options?: { count?: number }) =>
        options?.count === undefined ? key : `${key}:${options.count}`
}));

const host = document.createElement("div");
document.body.append(host);

beforeEach(() => {
    document.body.classList.add("motion-disabled");
});

afterEach(() => {
    act(() => render(null, host));
    document.body.classList.remove("motion-disabled");
});

describe("DurationPicker", () => {
    it("offers the amounts of the unit from 1, and reports the amount picked", () => {
        const onChange = vi.fn();
        const cases: [ PickedDuration["unit"], number ][] = [
            [ "minutes", 60 ], [ "hours", 23 ], [ "days", 31 ], [ "months", 12 ]
        ];
        for (const [ unit, max ] of cases) {
            renderPicker({ value: { amount: 1, unit }, onChange });
            const labels = rowLabels("amount");
            expect(labels.length, unit).toBe(max);
            expect([ labels[0], labels.at(-1) ], unit).toEqual([ "1", String(max) ]);
        }

        renderPicker({ value: { amount: 10, unit: "minutes" }, onChange });
        expect(column("amount")?.getAttribute("aria-valuetext")).toBe("10");
        act(() => row("amount", 44)?.click());
        expect(onChange).toHaveBeenCalledExactlyOnceWith({ amount: 45, unit: "minutes" });
    });

    it("keeps the amount for a new unit that allows it, and sets the largest amount of the unit "
        + "otherwise", () => {
        const onChange = vi.fn();
        renderPicker({ value: { amount: 45, unit: "minutes" }, onChange });
        expect(column("unit")?.getAttribute("aria-valuetext")).toBe("duration_picker.minutes:45");
        act(() => row("unit", 1)?.click());
        renderPicker({ value: { amount: 5, unit: "hours" }, onChange });
        act(() => row("unit", 3)?.click());
        expect(onChange.mock.calls).toEqual([
            [ { amount: 23, unit: "hours" } ], [ { amount: 5, unit: "months" } ]
        ]);
    });

    it("names the units after the amount, and sizes their column for every name", () => {
        renderPicker({ value: { amount: 1, unit: "days" }, onChange: vi.fn() });
        expect(rowLabels("unit")).toEqual([
            "duration_picker.minutes:1", "duration_picker.hours:1", "duration_picker.days:1",
            "duration_picker.months:1"
        ]);
        const sizer = [ ...host.querySelectorAll(".duration-picker-sizer > span") ]
            .map((name) => name.textContent);
        // 60 names of minutes, 23 of hours, 31 of days and 12 of months.
        expect(sizer.length).toBe(126);
        expect(sizer).toEqual(expect.arrayContaining([
            "duration_picker.minutes:1", "duration_picker.minutes:60", "duration_picker.months:12"
        ]));
    });

    it("shows the amount of a new unit at once, without a slide from the old one", () => {
        document.body.classList.remove("motion-disabled");
        const onChange = vi.fn();
        renderPicker({ value: { amount: 45, unit: "minutes" }, onChange });
        renderPicker({ value: { amount: 23, unit: "hours" }, onChange });
        const moved = amountTrack()?.style.transform;

        act(() => render(null, host));
        renderPicker({ value: { amount: 23, unit: "hours" }, onChange });
        expect(moved).toBe(amountTrack()?.style.transform);
        expect(moved).toBeTruthy();
    });

    it("shows an amount outside the range of its unit within it", () => {
        renderPicker({ value: { amount: 99, unit: "hours" }, onChange: vi.fn() });
        expect(column("amount")?.getAttribute("aria-valuetext")).toBe("23");
        renderPicker({ value: { amount: 0, unit: "hours" }, onChange: vi.fn() });
        expect(column("amount")?.getAttribute("aria-valuetext")).toBe("1");
    });
});

function renderPicker(props: DurationPickerProps) {
    act(() => render(<DurationPicker {...props} />, host));
}

function column(name: "amount" | "unit") {
    return host.querySelector<HTMLElement>(`.duration-picker-${name}`);
}

/** The labels of the rows of a column, from the top down. */
function rowLabels(name: "amount" | "unit") {
    return [ ...column(name)?.querySelectorAll("[data-picker-offset]") ?? [] ]
        .map((element) => element.textContent);
}

/** The row of the value at `index` in a column, where a click moves it to the center. */
function row(name: "amount" | "unit", index: number) {
    return column(name)?.querySelector<HTMLElement>(`[data-picker-offset="${index}"]`);
}

/** The track of the values of the amounts, which moves to put the amount in the center. */
function amountTrack() {
    return column("amount")?.querySelector<HTMLElement>(".picker-column-track");
}
