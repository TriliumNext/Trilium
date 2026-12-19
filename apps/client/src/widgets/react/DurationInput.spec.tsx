import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Adds the count, so that a name tells the amount it follows.
vi.mock("../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/i18n")>(),
    t: (key: string, options?: { count?: number }) =>
        options?.count === undefined ? key : `${key}:${options.count}`
}));

import { renderInto } from "../../test/render";
import DurationInput from "./DurationInput";
import type { PickedDuration } from "./DurationPicker";

beforeEach(() => {
    document.body.classList.add("motion-disabled");
});

afterEach(() => {
    document.body.classList.remove("motion-disabled");
});

describe("DurationInput", () => {
    it("reports a typed amount, set within the range of the unit", () => {
        const field = renderField({ amount: 10, unit: "minutes" });
        expect(field.box.value).toBe("10");
        expect(field.box.getAttribute("aria-label")).toBe("duration_picker.amount");
        field.type("25");
        field.type("75");
        field.type("0");
        expect(field.onChange.mock.calls).toEqual([
            [ { amount: 25, unit: "minutes" } ], [ { amount: 60, unit: "minutes" } ],
            [ { amount: 1, unit: "minutes" } ]
        ]);
        expect(field.box.value).toBe("1");
    });

    it("keeps an emptied box empty while it has the focus, and shows the amount after", () => {
        const field = renderField({ amount: 10, unit: "minutes" });
        field.type("");
        expect(field.box.value).toBe("");
        field.commitBox();
        expect(field.box.value).toBe("10");
        expect(field.onChange).not.toHaveBeenCalled();
    });

    it("reports a new unit, with the amount kept or set to the largest of the unit", () => {
        const field = renderField({ amount: 45, unit: "minutes" });
        expect([ ...field.unit.options ].map((option) => [ option.value, option.textContent ]))
            .toEqual([
                [ "minutes", "duration_picker.minutes:45" ],
                [ "hours", "duration_picker.hours:45" ],
                [ "days", "duration_picker.days:45" ],
                [ "months", "duration_picker.months:45" ]
            ]);
        field.pickUnit("hours");
        field.pickUnit("days");
        expect(field.onChange.mock.calls).toEqual([
            [ { amount: 23, unit: "hours" } ], [ { amount: 23, unit: "days" } ]
        ]);
        expect(field.box.value).toBe("23");
        expect(field.box.max).toBe("31");
    });

    it("opens the duration picker from its button, and shows the amount picked there", async () => {
        const field = renderField({ amount: 10, unit: "minutes" });
        const button = field.root().querySelector<HTMLButtonElement>(".duration-input-button");
        expect(button?.getAttribute("aria-label")).toBe("duration_picker.open_picker");
        expect(button?.tabIndex).toBe(-1);
        field.type("12");
        act(() => button?.click());
        await field.waitForPicker();
        expect(popupColumn("amount")?.getAttribute("aria-valuetext")).toBe("12");

        act(() => popupColumn("amount")?.querySelector<HTMLElement>("[data-picker-offset='29']")
            ?.click());
        expect(field.onChange).toHaveBeenLastCalledWith({ amount: 30, unit: "minutes" });
        expect(field.box.value).toBe("30");
        act(() => popupColumn("unit")?.querySelector<HTMLElement>("[data-picker-offset='1']")
            ?.click());
        expect(field.onChange).toHaveBeenLastCalledWith({ amount: 23, unit: "hours" });
        expect(field.box.value).toBe("23");
        expect(popupColumn("amount")?.getAttribute("aria-valuetext")).toBe("23");
    });

    it("opens and closes the picker with F4, Alt+Down and Alt+Up from the box", async () => {
        const field = renderField({ amount: 10, unit: "minutes" });
        act(() => field.box.focus());
        expect(field.press("F4").defaultPrevented).toBe(true);
        await field.waitForPicker();
        expect(document.activeElement).toBe(field.box);
        field.press("F4");
        expect(picker()).toBeNull();

        field.press("ArrowDown", { altKey: true });
        await vi.waitFor(() => expect(document.activeElement).toBe(popupColumn("amount")));
        act(() => field.box.focus());
        field.press("ArrowUp", { altKey: true });
        expect(picker()).toBeNull();
        expect(field.press("ArrowDown").defaultPrevented).toBe(false);
        expect(picker()).toBeNull();
    });

    it("gives the focus back to the box after Escape and after Tab at the end of the picker",
        async () => {
            const field = renderField({ amount: 10, unit: "minutes" });
            act(() => field.box.focus());
            field.press("ArrowDown", { altKey: true });
            await vi.waitFor(() => expect(document.activeElement).toBe(popupColumn("amount")));
            const shiftTab = pressOn(popupColumn("amount"), "Tab", { shiftKey: true });
            expect(shiftTab.defaultPrevented).toBe(true);
            expect(document.activeElement).toBe(field.box);

            field.press("ArrowDown", { altKey: true });
            await vi.waitFor(() => expect(document.activeElement).toBe(popupColumn("amount")));
            expect(pressOn(popupColumn("amount"), "Tab").defaultPrevented).toBe(false);
            expect(pressOn(popupColumn("unit"), "Tab").defaultPrevented).toBe(true);
            expect(document.activeElement).toBe(field.box);

            field.press("ArrowDown", { altKey: true });
            await vi.waitFor(() => expect(document.activeElement).toBe(popupColumn("amount")));
            pressOn(popupColumn("amount"), "Escape");
            expect(picker()).toBeNull();
            expect(document.activeElement).toBe(field.box);
        });

    it("closes the picker when the focus leaves the field and the picker", async () => {
        const field = renderField({ amount: 10, unit: "minutes" });
        const outside = document.createElement("button");
        document.body.append(outside);
        act(() => field.box.focus());
        field.press("F4");
        await field.waitForPicker();
        act(() => field.unit.focus());
        expect(picker()).not.toBeNull();
        act(() => outside.focus());
        expect(picker()).toBeNull();
        outside.remove();
    });
});

function renderField(initial: PickedDuration) {
    const onChange = vi.fn();

    function Host() {
        const [ value, setValue ] = useState(initial);
        return (
            <DurationInput
                value={value}
                onChange={(next) => {
                    onChange(next);
                    setValue(next);
                }}
            />
        );
    }

    let container: HTMLElement | undefined;
    act(() => {
        container = renderInto(<Host />);
    });
    const root = () => container?.querySelector(".duration-input") as HTMLElement;
    const box = root().querySelector("input") as HTMLInputElement;
    const unit = root().querySelector("select") as HTMLSelectElement;

    return {
        root,
        box,
        unit,
        onChange,
        type(text: string) {
            act(() => {
                box.value = text;
                box.dispatchEvent(new Event("input", { bubbles: true }));
            });
        },
        /** Ends the edit of the box, as the browser does when the focus leaves it. */
        commitBox() {
            act(() => {
                box.dispatchEvent(new Event("change"));
            });
        },
        pickUnit(value: string) {
            act(() => {
                unit.value = value;
                unit.dispatchEvent(new Event("change", { bubbles: true }));
            });
        },
        press(key: string, init: KeyboardEventInit = {}) {
            return pressOn(box, key, init);
        },
        /** Waits for the picker of the dropdown, which loads with the popups. */
        async waitForPicker() {
            await vi.waitFor(() => expect(picker()).not.toBeNull(), { timeout: 4000 });
        }
    };
}

function pressOn(target: Element | null | undefined, key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    act(() => {
        target?.dispatchEvent(event);
    });
    return event;
}

/** The picker of the dropdown, which the dropdown puts in the page's body. */
function picker() {
    return document.querySelector<HTMLElement>(".duration-input-dialog .duration-picker");
}

function popupColumn(name: "amount" | "unit") {
    return picker()?.querySelector<HTMLElement>(`.duration-picker-${name}`);
}
