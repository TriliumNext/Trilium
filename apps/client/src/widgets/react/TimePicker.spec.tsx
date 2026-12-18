import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import options from "../../services/options";
import TimePicker, { type TimePickerProps } from "./TimePicker";

// i18next is never initialised under test, so `t` echoes the key it is given.
vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));

const host = document.createElement("div");
document.body.append(host);

beforeEach(() => {
    document.body.classList.add("motion-disabled");
    options.set("formattingLocale", "en");
    options.set("locale", "en");
});

afterEach(() => {
    act(() => render(null, host));
    document.body.classList.remove("motion-disabled");
});

describe("TimePicker", () => {
    it("goes on from a pick that the host does not give back, until another time", () => {
        const onTimeChange = vi.fn();
        renderPicker({ time: "14:30", onTimeChange });
        act(() => timeRow("minutes", 45)?.click());
        renderPicker({ time: "14:30", onTimeChange });
        expect(timeValues()).toEqual([ "2", "45", "PM" ]);
        act(() => timeRow("hours", 3)?.click());
        expect(onTimeChange.mock.calls).toEqual([ [ "14:45" ], [ "15:45" ] ]);

        renderPicker({ time: "09:00", onTimeChange });
        expect(timeValues()).toEqual([ "9", "00", "AM" ]);
    });

    it("keeps a menu around it open on a click of the button that clears the time", () => {
        const onTimeChange = vi.fn();
        const onOuterClick = vi.fn();
        host.addEventListener("click", onOuterClick);
        onTestFinished(() => host.removeEventListener("click", onOuterClick));
        renderPicker({ time: "14:30", onTimeChange, isTimeRequired: false });
        act(() => host.querySelector<HTMLElement>(".calendar-time-clear")?.click());
        expect(onTimeChange).toHaveBeenCalledExactlyOnceWith(undefined);
        expect(onOuterClick).not.toHaveBeenCalled();
    });
});

function renderPicker(props: TimePickerProps) {
    act(() => render(<TimePicker {...props} />, host));
}

/** The values that the time columns show. */
function timeValues() {
    return [ ...host.querySelectorAll(".calendar-time .picker-column") ]
        .map((column) => column.getAttribute("aria-valuetext"));
}

/** The row of `value` in a time column, where a click moves it to the center. */
function timeRow(column: "hours" | "minutes" | "period", value: number) {
    return host.querySelector<HTMLElement>(
        `.calendar-time-${column} [data-picker-offset="${value}"]`);
}
