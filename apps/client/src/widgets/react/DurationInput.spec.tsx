import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Adds the count, so that a name tells the amount it follows.
vi.mock("../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/i18n")>(),
    t: (key: string, options?: { count?: number }) =>
        options?.count === undefined ? key : `${key}:${options.count}`
}));

import { NARROW_LAYOUT } from "../../services/utils";
import { renderInto } from "../../test/render";
import DurationInput, { type DurationInputProps } from "./DurationInput";
import type { PickedDuration } from "./DurationPicker";

const initialDevice = window.glob.device;
const LEAD_TIME_UNITS = [ "minutes", "hours", "days" ] as const;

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
            [ { amount: 24, unit: "hours" } ], [ { amount: 24, unit: "days" } ]
        ]);
        expect(field.box.value).toBe("24");
        // The amounts follow the range of the new unit.
        field.type("40");
        expect(field.onChange).toHaveBeenLastCalledWith({ amount: 31, unit: "days" });
    });

    it("offers the units given, and keeps typed amounts and new units within the largest amounts",
        async () => {
            const field = renderField({ amount: 45, unit: "minutes" }, {
                units: LEAD_TIME_UNITS, maxAmounts: { minutes: 90, hours: 2, days: 0 }
            });
            expect([ ...field.unit.options ].map((option) => [ option.value, option.disabled ]))
                .toEqual([ [ "minutes", false ], [ "hours", false ], [ "days", true ] ]);
            field.type("75");
            field.pickUnit("hours");
            field.type("5");
            expect(field.onChange.mock.calls).toEqual([
                [ { amount: 60, unit: "minutes" } ], [ { amount: 2, unit: "hours" } ]
            ]);
            expect(field.box.value).toBe("2");

            // The picker offers the same units and amounts.
            act(() => field.box.focus());
            field.press("F4");
            await field.waitForPicker();
            const valuesOf = (name: "amount" | "unit", selector = "") =>
                [ ...popupColumn(name)?.querySelectorAll(`[data-picker-offset]${selector}`) ?? [] ]
                    .map((value) => value.textContent);
            expect(valuesOf("unit")).toEqual([
                "duration_picker.minutes:2", "duration_picker.hours:2", "duration_picker.days:2"
            ]);
            expect(valuesOf("unit", ".picker-column-value-disabled"))
                .toEqual([ "duration_picker.days:2" ]);
            expect(valuesOf("amount", ":not(.picker-column-value-disabled)")).toEqual([ "1", "2" ]);
        });

    it("shows an amount outside the range of its unit as it is, until it changes", () => {
        const field = renderField({ amount: 90, unit: "minutes" });
        expect(field.box.value).toBe("90");
        act(() => field.box.focus());
        act(() => field.box.blur());
        expect(field.box.value).toBe("90");
        expect(field.onChange).not.toHaveBeenCalled();

        field.type("91");
        expect(field.onChange).toHaveBeenCalledExactlyOnceWith({ amount: 60, unit: "minutes" });
        expect(field.box.value).toBe("60");
    });

    it("turns off the box, the list and the button while disabled", () => {
        const field = renderField({ amount: 10, unit: "minutes" }, { disabled: true });
        expect([ field.box.disabled, field.unit.disabled, field.button()?.disabled ])
            .toEqual([ true, true, true ]);
    });

    it("opens the duration picker from its button, and shows the amount picked there", async () => {
        const field = renderField({ amount: 10, unit: "minutes" });
        const button = field.button();
        expect(button?.getAttribute("aria-label")).toBe("duration_picker.open_picker");
        expect(button?.tabIndex).toBe(-1);
        // Only the button opens it on a desktop.
        act(() => field.root().click());
        expect(button?.getAttribute("aria-expanded")).toBe("false");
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
        expect(field.onChange).toHaveBeenLastCalledWith({ amount: 24, unit: "hours" });
        expect(field.box.value).toBe("24");
        expect(popupColumn("amount")?.getAttribute("aria-valuetext")).toBe("24");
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

    it("picks the next and the previous unit with Page Down and Page Up in the box, going round",
        () => {
            const field = renderField({ amount: 45, unit: "minutes" });
            expect(field.press("PageDown").defaultPrevented).toBe(true);
            field.press("PageDown");
            field.press("PageDown");
            field.press("PageDown");
            expect(field.press("PageUp").defaultPrevented).toBe(true);
            expect(field.onChange.mock.calls).toEqual([
                [ { amount: 24, unit: "hours" } ], [ { amount: 24, unit: "days" } ],
                [ { amount: 12, unit: "months" } ], [ { amount: 12, unit: "minutes" } ],
                [ { amount: 12, unit: "months" } ]
            ]);
            expect([ field.box.value, field.unit.value ]).toEqual([ "12", "months" ]);

            // Page Up and Page Down with a modifier keep their default action.
            for (const modifier of [ "shiftKey", "ctrlKey", "altKey", "metaKey" ] as const) {
                expect(field.press("PageUp", { [modifier]: true }).defaultPrevented, modifier)
                    .toBe(false);
            }
            expect(field.onChange).toHaveBeenCalledTimes(5);
        });

    it("skips the units without an amount to pick with Page Down and Page Up", () => {
        const field = renderField({ amount: 45, unit: "minutes" }, {
            units: LEAD_TIME_UNITS, maxAmounts: { minutes: 90, hours: 2, days: 0 }
        });
        field.press("PageDown");
        field.press("PageDown");
        field.press("PageUp");
        expect(field.onChange.mock.calls).toEqual([
            [ { amount: 2, unit: "hours" } ], [ { amount: 2, unit: "minutes" } ],
            [ { amount: 2, unit: "hours" } ]
        ]);

        // Without another unit to pick, the unit stays.
        const single = renderField({ amount: 10, unit: "minutes" }, {
            units: LEAD_TIME_UNITS, maxAmounts: { hours: 0, days: 0 }
        });
        expect(single.press("PageDown").defaultPrevented).toBe(true);
        expect(single.onChange).not.toHaveBeenCalled();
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

    describe("on mobile", () => {
        beforeEach(() => {
            window.glob.device = "mobile";
            // A phone, whose viewport is narrow.
            vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
                matches: query === NARROW_LAYOUT,
                media: query,
                addEventListener: vi.fn(),
                removeEventListener: vi.fn()
            }) as unknown as MediaQueryList);
        });

        afterEach(() => {
            window.glob.device = initialDevice;
            vi.mocked(window.matchMedia).mockRestore();
        });

        it("keeps the field, which only shows the value, and opens the picker as a bottom sheet "
            + "from a tap on it", async () => {
            const field = renderField({ amount: 10, unit: "minutes" }, {
                label: "Remind before", id: "lead-time"
            });
            expect([ field.box.hasAttribute("inert"), field.unit.hasAttribute("inert") ])
                .toEqual([ true, true ]);
            // The button is the control, which a label names.
            const button = field.button();
            expect([ button?.id, button?.tabIndex, button?.getAttribute("aria-label") ])
                .toEqual([ "lead-time", 0, "Remind before" ]);
            expect(field.box.id).toBe("");

            // The box and the list are inert, so a tap on them lands on the frame.
            act(() => field.root().click());
            await field.waitForPicker();
            expect(document.querySelector(".duration-input-popup")?.classList)
                .toContain("mobile-bottom-menu");
            act(() => popupColumn("amount")?.querySelector<HTMLElement>("[data-picker-offset='14']")
                ?.click());
            expect(field.onChange).toHaveBeenCalledExactlyOnceWith({ amount: 15, unit: "minutes" });
            expect(field.box.value).toBe("15");
            // A tap on the button closes it again.
            act(() => button?.click());
            expect(button?.getAttribute("aria-expanded")).toBe("false");
        });

        it("gives the focus back to the button after Escape and after Tab at the end of the picker",
            async () => {
                const field = renderField({ amount: 10, unit: "minutes" });
                act(() => field.root().click());
                await field.waitForPicker();
                act(() => popupColumn("unit")?.focus());
                expect(pressOn(popupColumn("unit"), "Tab").defaultPrevented).toBe(true);
                expect(document.activeElement).toBe(field.button());

                act(() => popupColumn("amount")?.focus());
                pressOn(popupColumn("amount"), "Escape");
                expect(picker()).toBeNull();
                expect(document.activeElement).toBe(field.button());
            });

        it("opens nothing from a tap on a disabled field", () => {
            const field = renderField({ amount: 10, unit: "minutes" }, { disabled: true });
            act(() => field.root().click());
            expect(field.button()?.getAttribute("aria-expanded")).toBe("false");
        });
    });
});

function renderField(
    initial: PickedDuration, props: Omit<Partial<DurationInputProps>, "value" | "onChange"> = {}
) {
    const onChange = vi.fn();

    function Host() {
        const [ value, setValue ] = useState(initial);
        return (
            <DurationInput
                {...props}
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
        button() {
            return root().querySelector<HTMLButtonElement>(".duration-input-button");
        },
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
