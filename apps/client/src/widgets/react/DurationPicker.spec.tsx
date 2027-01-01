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
            [ "minutes", 60 ], [ "hours", 24 ], [ "days", 31 ], [ "months", 12 ]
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
            [ { amount: 24, unit: "hours" } ], [ { amount: 5, unit: "months" } ]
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
        // 60 names of minutes, 24 of hours, 31 of days and 12 of months.
        expect(sizer.length).toBe(127);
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
        expect(column("amount")?.getAttribute("aria-valuetext")).toBe("24");
        renderPicker({ value: { amount: 0, unit: "hours" }, onChange: vi.fn() });
        expect(column("amount")?.getAttribute("aria-valuetext")).toBe("1");
    });

    it("offers the units given, and disables the amounts and the units above the largest amounts",
        () => {
            const onChange = vi.fn();
            const props = {
                onChange,
                units: [ "minutes", "hours", "days" ] as const,
                maxAmounts: { minutes: 90, hours: 2, days: 0 }
            };
            renderPicker({ ...props, value: { amount: 1, unit: "hours" } });
            expect(rowLabels("unit")).toEqual([
                "duration_picker.minutes:1", "duration_picker.hours:1", "duration_picker.days:1"
            ]);
            expect(disabledRows("unit")).toEqual([ 2 ]);
            // The hours keep the rows of their range, and only the first two can be picked.
            expect(rowLabels("amount").length).toBe(24);
            expect(disabledRows("amount"))
                .toEqual(Array.from({ length: 22 }, (_, index) => index + 2));
            // A unit whose range is shorter than the limit has no amount disabled.
            renderPicker({ ...props, value: { amount: 45, unit: "minutes" } });
            expect(disabledRows("amount")).toEqual([]);

            // A new unit keeps the amount within the amounts that can be picked.
            act(() => row("unit", 1)?.click());
            expect(onChange).toHaveBeenCalledExactlyOnceWith({ amount: 2, unit: "hours" });
            // 60 names of minutes, 24 of hours and 31 of days.
            expect(host.querySelectorAll(".duration-picker-sizer > span").length).toBe(115);
            // An amount above the limit shows the largest that can be picked.
            renderPicker({ ...props, value: { amount: 5, unit: "hours" } });
            expect(column("amount")?.getAttribute("aria-valuetext")).toBe("2");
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

/** The indexes of the disabled rows of a column. */
function disabledRows(name: "amount" | "unit") {
    const selector = "[data-picker-offset].picker-column-value-disabled";
    return [ ...column(name)?.querySelectorAll(selector) ?? [] ]
        .map((element) => Number(element.getAttribute("data-picker-offset")));
}

/** The row of the value at `index` in a column, where a click moves it to the center. */
function row(name: "amount" | "unit", index: number) {
    return column(name)?.querySelector<HTMLElement>(`[data-picker-offset="${index}"]`);
}

/** The track of the values of the amounts, which moves to put the amount in the center. */
function amountTrack() {
    return column("amount")?.querySelector<HTMLElement>(".picker-column-track");
}
