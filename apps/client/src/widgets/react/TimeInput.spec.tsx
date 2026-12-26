import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/i18n")>(),
    t: (key: string, values?: Record<string, unknown>) =>
        [ key, ...Object.values(values ?? {}) ].join(" ")
}));

import options from "../../services/options";
import { renderInto } from "../../test/render";
import type { FieldCommit } from "./PickerInput";
import TimeInput, { type TimeInputHandle, type TimeInputProps } from "./TimeInput";

/** What a time column of an optional field reads out without a value. */
const NOT_SET = "calendar.time_picker.not_set";

beforeEach(() => {
    options.set("formattingLocale", "en");
    options.set("locale", "en");
});

describe("TimeInput, text", () => {
    it("shows a value in the format of the locale, and reports nothing at the first render", () => {
        const cases: [ string | null, string ][] = [
            [ "14:30", "2:30 PM" ], [ "14:30:15", "2:30 PM" ], [ "09:05", "9:05 AM" ], [ null, "" ]
        ];
        for (const [ value, text ] of cases) {
            const field = renderField({ value });
            expect(field.text(), String(value)).toBe(text);
            expect(field.message()).toBeUndefined();
        }
        options.set("formattingLocale", "de");
        expect(renderField({ value: "09:05" }).text()).toBe("09:05");
    });

    it("reads a time with AM or PM, and one without them on the 24-hour clock", () => {
        const field = renderField({ value: null });
        const cases: [ string, string, string ][] = [
            [ "01:32 AM", "01:32", "1:32 AM" ], [ "17:50", "17:50", "5:50 PM" ],
            [ "2:30", "02:30", "2:30 AM" ], [ "12:30", "12:30", "12:30 PM" ]
        ];
        for (const [ typed, value, text ] of cases) {
            field.type(typed);
            field.press("Enter");
            expect(field.onChange).toHaveBeenLastCalledWith(value);
            expect(field.text(), typed).toBe(text);
        }
    });

    it("shows a value that is not a time as it is, with the mark", () => {
        const field = renderField({ value: "25:00" });
        expect(field.text()).toBe("25:00");
        expect(field.message()).toBe("time_input.invalid 2:30 PM");
        expect(field.input.getAttribute("aria-invalid")).toBe("true");
        expect(field.commit()).toEqual({ isValid: false });
    });

    it("names what to fix in each message, once the edit commits", () => {
        const cases: [ Partial<TimeInputProps>, string, string ][] = [
            [ {}, "14:3O", "time_input.invalid 2:30 PM" ],
            [ {}, "12/17/2026 2:30 PM", "time_input.invalid 2:30 PM" ],
            [ { isRequired: true }, "", "time_input.time_required" ],
            [ { minTime: "09:00" }, "8:59 AM", "time_input.before_min 9:00 AM" ],
            [ { maxTime: "17:00" }, "17:01", "time_input.after_max 5:00 PM" ]
        ];
        for (const [ props, text, message ] of cases) {
            const field = renderField({ value: "12:00", ...props });
            field.type(text);
            expect(field.message(), text).toBeUndefined();
            expect(field.input.validity.customError, text).toBe(true);
            field.press("Enter");
            expect(field.message(), text).toBe(message);
            expect(field.onChange).not.toHaveBeenCalled();
        }
    });

    it("includes both limits, and checks the value again when a limit changes", () => {
        const limits = { minTime: "09:00", maxTime: "17:00" };
        for (const [ text, result ] of [ [ "9:00 AM", "09:00" ], [ "5:00 PM", "17:00" ] ]) {
            const field = renderField({ value: null, ...limits });
            field.type(text);
            expect(field.handle.check()).toEqual({ isValid: true, value: result });
        }
        const field = renderField({ value: "08:30" });
        expect(field.message()).toBeUndefined();
        field.setProps({ minTime: "09:00" });
        expect(field.message()).toBe("time_input.before_min 9:00 AM");
    });

    it("describes the format of the locale with an example, in the placeholder too", () => {
        const field = renderField({ value: null });
        const format = "date_input.format_hour:date_input.format_minute "
            + "date_input.format_day_period";
        expect(field.input.placeholder.replace(/\s/g, " ")).toBe(format);
        const description = document.getElementById(
            field.input.getAttribute("aria-describedby") ?? "");
        expect(description?.textContent?.replace(/\s/g, " "))
            .toBe(`date_input.format_description ${format} 2:30 PM`);
    });

    it("puts the id on the text field, for a label", () => {
        expect(renderField({ value: null, id: "alarm" }).input.id).toBe("alarm");
    });

    it("commits, checks, cancels and focuses through the handle", () => {
        const field = renderField({ value: "14:30" });
        field.type("16:00");
        act(() => expect(field.handle.check()).toEqual({ isValid: true, value: "16:00" }));
        expect(field.onChange).not.toHaveBeenCalled();
        act(() => field.handle.cancel());
        expect(field.text()).toBe("2:30 PM");
        field.type("16:00");
        expect(field.commit()).toEqual({ isValid: true, value: "16:00" });
        expect(field.onChange.mock.calls).toEqual([ [ "16:00" ] ]);
        act(() => field.handle.focus());
        expect(document.activeElement).toBe(field.input);
    });
});

describe("TimeInput, dropdown", () => {
    it("opens on focus with the time columns alone, and has a clock button", async () => {
        const field = renderField({ value: "14:30" });
        const button = field.root().querySelector<HTMLElement>(".picker-input-button");
        expect(button?.querySelector(".bx-time")).not.toBeNull();
        expect(button?.getAttribute("aria-label")).toBe("time_input.open_picker");
        await field.open();
        expect(dialog()?.getAttribute("aria-label")).toBe("time_input.choose_time");
        expect(shownTime()).toBe("2:30 PM");
        expect(dialog()?.querySelector(".calendar-views")).toBeNull();
        expect(document.activeElement).toBe(field.input);
        field.press("F4");
        expect(dialog()).toBeNull();
    });

    it("moves with Down to the hours, which Up from a button focuses again", async () => {
        const field = renderField({ value: "14:30" });
        act(() => field.input.focus());
        field.press("ArrowDown");
        await vi.waitFor(() => expect(focusedColumn()).toBe("hours"));
        const done = button("done");
        act(() => done?.focus());
        act(() => {
            done?.dispatchEvent(new KeyboardEvent("keydown", {
                key: "ArrowUp", bubbles: true, cancelable: true
            }));
        });
        expect(focusedColumn()).toBe("hours");
        // Only Tab leads out of the popup.
        const digit = new KeyboardEvent("keydown", {
            key: "X", shiftKey: true, bubbles: true, cancelable: true
        });
        act(() => { document.activeElement?.dispatchEvent(digit); });
        expect(digit.defaultPrevented).toBe(false);
        expect(focusedColumn()).toBe("hours");
        act(() => field.input.focus());
        field.press("ArrowUp", { altKey: true });
        expect(dialog()).toBeNull();
    });

    it("shows the time of the text in the columns while the user types", async () => {
        const field = renderField({ value: "14:30" });
        await field.open();
        field.type("9:15 AM");
        expect(shownTime()).toBe("9:15 AM");
        field.type("9:15 A");
        expect(shownTime()).toBe("9:15 AM");
        expect(field.onChange).not.toHaveBeenCalled();
    });

    it("moves a column with the wheel, as a picker in a popup", async () => {
        const field = renderField({ value: "14:30" });
        await field.open();
        const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 });
        act(() => {
            column("minutes")?.dispatchEvent(event);
        });
        expect(event.defaultPrevented).toBe(true);
        expect(field.text()).toBe("2:31 PM");
    });

    it("waits with a picked time for Done, which reports it once", async () => {
        const field = renderField({ value: "14:30" });
        await field.open();
        field.clickTime("hours", 9);
        field.clickTime("minutes", 5);
        expect(field.text()).toBe("9:05 PM");
        expect(field.onChange).not.toHaveBeenCalled();
        field.clickButton("done");
        expect(field.onChange.mock.calls).toEqual([ [ "21:05" ] ]);
        expect(dialog()).toBeNull();
        expect(document.activeElement).toBe(field.input);
    });

    it("takes the picks back at Cancel and at Escape, with no report", async () => {
        const field = renderField({ value: "14:30" });
        await field.open();
        field.clickTime("hours", 9);
        field.clickButton("cancel");
        expect(field.text()).toBe("2:30 PM");
        expect(dialog()).toBeNull();
        await field.open();
        field.clickTime("minutes", 45);
        act(() => {
            document.body.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(field.text()).toBe("2:30 PM");
        expect(dialog()).toBeNull();
        expect(field.onChange).not.toHaveBeenCalled();
    });

    it("confirms the time that the columns show for an empty required field at Done", async () => {
        const field = renderField({ value: null, minTime: "09:30", isRequired: true });
        await field.open();
        expect(shownTime()).toBe("9:30 AM");
        expect(clearButton()).toBeNull();
        expect(dialog()?.querySelectorAll("[data-picker-empty]")).toHaveLength(0);
        field.clickButton("done");
        expect(field.onChange.mock.calls).toEqual([ [ "09:30" ] ]);

        const midnight = renderField({ value: null, isRequired: true });
        await midnight.open();
        midnight.clickButton("done");
        expect(midnight.onChange.mock.calls).toEqual([ [ "00:00" ] ]);
    });

    it("fills an optional field once the hour and the minute have a value", async () => {
        const field = renderField({ value: null });
        await field.open();
        expect(shownTime()).toBe(`${NOT_SET}:${NOT_SET} AM`);
        field.clickTime("minutes", 5);
        expect(field.text()).toBe("");
        field.clickTime("hours", 9);
        expect(field.text()).toBe("9:05 AM");

        // Either column back on "--" empties the field, and Done then confirms no time.
        field.clickEmpty("minutes");
        expect(field.text()).toBe("");
        field.clickButton("done");
        expect(field.onChange).not.toHaveBeenCalled();
        expect(dialog()).toBeNull();
    });

    it("empties an optional field with the button after the columns, until Done", async () => {
        const field = renderField({ value: "14:30" });
        await field.open();
        act(() => clearButton()?.click());
        expect(field.text()).toBe("");
        expect(shownTime()).toBe(`${NOT_SET}:${NOT_SET} AM`);
        expect(field.onChange).not.toHaveBeenCalled();
        field.clickButton("done");
        expect(field.onChange.mock.calls).toEqual([ [ null ] ]);
    });

    it("empties the field at No time and Done, which a required field does not offer", async () => {
        const field = renderField({ value: "14:30" });
        await field.open();
        expect(button("clear")?.getAttribute("aria-pressed")).toBe("false");
        field.clickButton("clear");
        expect(button("clear")?.getAttribute("aria-pressed")).toBe("true");
        expect([ field.text(), shownTime() ]).toEqual([ "", `${NOT_SET}:${NOT_SET} AM` ]);
        field.clickButton("cancel");
        expect(field.text()).toBe("2:30 PM");
        expect(field.onChange).not.toHaveBeenCalled();

        await field.open();
        field.clickButton("clear");
        field.clickButton("done");
        expect(field.onChange.mock.calls).toEqual([ [ null ] ]);
        expect(dialog()).toBeNull();

        const required = renderField({ value: "14:30", isRequired: true });
        await required.open();
        expect(button("clear")).toBeNull();
        expect(button("done")).not.toBeNull();
    });

    it("drops a minute picked without an hour at No time", async () => {
        document.body.classList.add("motion-disabled");
        onTestFinished(() => document.body.classList.remove("motion-disabled"));
        const field = renderField({ value: null });
        await field.open();
        field.clickTime("minutes", 5);
        expect(shownTime()).toBe(`${NOT_SET}:05 AM`);
        field.clickButton("clear");
        expect(shownTime()).toBe(`${NOT_SET}:${NOT_SET} AM`);
        field.clickTime("hours", 9);
        expect(field.text()).toBe("9:00 AM");
    });

    it("disables the times outside the limits, and stays open when Done fails", async () => {
        const field = renderField({ value: null, minTime: "09:00", maxTime: "11:30" });
        await field.open();
        const period = column("period");
        expect([ period?.getAttribute("aria-valuemin"), period?.getAttribute("aria-valuemax") ])
            .toEqual([ "0", "0" ]);
        field.type("8:00 AM");
        field.clickButton("done");
        expect(dialog()).not.toBeNull();
        expect(field.message()).toBe("time_input.before_min 9:00 AM");
        expect(field.onChange).not.toHaveBeenCalled();
    });

    it("reports once for picks and the focus leaving after them", async () => {
        const next = document.createElement("input");
        document.body.appendChild(next);
        const field = renderField({ value: "14:30" });
        await field.open();
        field.clickTime("minutes", 50);
        act(() => next.focus());
        expect(field.onChange.mock.calls).toEqual([ [ "14:50" ] ]);
        expect(dialog()).toBeNull();
        next.remove();
    });

    it("keeps the button and the keys of a locked field from opening the dropdown", () => {
        for (const props of [ { disabled: true }, { readOnly: true } ]) {
            const field = renderField({ value: "14:30", ...props });
            expect(field.root().querySelector<HTMLButtonElement>(".picker-input-button")
                ?.disabled).toBe(true);
            expect(field.input.disabled || field.input.readOnly).toBe(true);
            act(() => field.input.focus());
            field.press("F4");
            expect(field.input.getAttribute("aria-expanded")).toBe("false");
        }
    });
});

describe("TimeInput, mobile", () => {
    beforeEach(() => {
        window.glob.device = "mobile";
    });

    afterEach(() => {
        window.glob.device = "desktop";
    });

    it("shows the field of the desktop layout, which takes no typing", () => {
        const { input, root, text } = renderField({ value: "14:30", id: "start" });
        expect([ input.readOnly, input.id, text() ]).toEqual([ true, "start", "2:30 PM" ]);
        expect(root().querySelector(".picker-input-button .bx-time")).not.toBeNull();
    });

    it("reports once at Done, and nothing at Cancel or a tap on the dimmed page", async () => {
        const field = renderField({ value: "14:30" });
        await field.open();
        field.clickTime("hours", 9);
        field.clickButton("cancel");
        await field.open();
        field.clickTime("hours", 10);
        pressOn(document.body);
        expect(field.onChange).not.toHaveBeenCalled();
        expect(field.text()).toBe("2:30 PM");
        await field.open();
        field.clickTime("hours", 11);
        field.clickButton("done");
        expect(field.onChange.mock.calls).toEqual([ [ "23:30" ] ]);
    });
});

/** The open dialog of a dropdown, without the copy that a closing popup leaves. */
function dialog() {
    return document.querySelector<HTMLElement>(".picker-input-dialog[id]");
}

function column(name: "hours" | "minutes" | "period") {
    return dialog()?.querySelector<HTMLElement>(`.calendar-time-${name}`);
}

function button(key: string) {
    return dialog()?.querySelector<HTMLElement>(`[data-picker-button="${key}"]`) ?? null;
}

/** The button after the time columns of the dialog that clears an optional time. */
function clearButton() {
    return dialog()?.querySelector<HTMLButtonElement>(".calendar-time-clear") ?? null;
}

/** The time that the columns of the dialog show, as `2:30 PM`. */
function shownTime() {
    const texts = [ ...dialog()?.querySelectorAll(".calendar-time [role='spinbutton']") ?? [] ]
        .map((element) => element.getAttribute("aria-valuetext"));
    return `${texts[0]}:${texts[1]} ${texts[2]}`;
}

/** The name of the time column that has the focus. */
function focusedColumn() {
    const focused = document.activeElement;
    return [ "hours", "minutes", "period" ]
        .find((name) => focused?.classList.contains(`calendar-time-${name}`));
}

/** A pointer press on `target`, from its start to its click. */
function pressOn(target: HTMLElement) {
    act(() => {
        target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
}

/** Renders a field in a host that keeps its value. */
function renderField(props: Partial<TimeInputProps>) {
    const onChange = vi.fn();
    const handle: { current: TimeInputHandle | null } = { current: null };
    let setHostProps: (props: Partial<TimeInputProps>) => void = () => {};

    function Host() {
        const [ value, setValue ] = useState(props.value);
        const [ extra, setExtra ] = useState<Partial<TimeInputProps>>({});
        setHostProps = setExtra;
        return (
            <TimeInput
                {...props} {...extra} value={value} timeInputRef={handle}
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
    const root = () => container?.querySelector(".time-input") as HTMLElement;
    const input = root().querySelector("input") as HTMLInputElement;

    return {
        input,
        onChange,
        get handle() {
            if (!handle.current) throw new Error("The field has no handle.");
            return handle.current;
        },
        root,
        // US English can put a narrow no-break space before AM and PM.
        text: () => input.value.replace(/\s/g, " "),
        message: () => root().querySelector(".picker-input-message")?.textContent
            ?.replace(/\s/g, " "),
        type(text: string) {
            act(() => {
                input.value = text;
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });
        },
        /** Commits through the handle and draws the result. */
        commit() {
            let result: FieldCommit | undefined;
            act(() => {
                result = handle.current?.commit();
            });
            return result;
        },
        press(key: string, modifiers: KeyboardEventInit = {}) {
            const event = new KeyboardEvent("keydown", {
                key, bubbles: true, cancelable: true, ...modifiers
            });
            act(() => { input.dispatchEvent(event); });
            return event;
        },
        /** Opens the dropdown with a click on the field, once the picker has loaded. */
        async open() {
            act(() => {
                input.focus();
                input.click();
            });
            await vi.waitFor(() => expect(dialog()).not.toBeNull());
        },
        clickButton: (key: string) => act(() => button(key)?.click()),
        /** Clicks the value at `index` of a time column of the dialog. */
        clickTime: (name: "hours" | "minutes" | "period", index: number) => act(() => {
            column(name)?.querySelector<HTMLElement>(`[data-picker-offset="${index}"]`)?.click();
        }),
        /** Clicks the "--" of the hours or the minutes of the dialog. */
        clickEmpty: (name: "hours" | "minutes") => act(() => {
            column(name)?.querySelector<HTMLElement>("[data-picker-empty='0']")?.click();
        }),
        setProps(next: Partial<TimeInputProps>) {
            act(() => setHostProps(next));
        }
    };
}
