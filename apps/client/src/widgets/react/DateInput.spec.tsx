import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/i18n")>(),
    t: (key: string, values?: Record<string, unknown>) =>
        [ key, ...Object.values(values ?? {}) ].join(" ")
}));

import options from "../../services/options";
import { NARROW_LAYOUT } from "../../services/utils";
import { renderInto } from "../../test/render";
import { withTimeZone } from "../../test/time_zone";
import type { DateInputDraft } from "../../utils/date_text";
import DateInput, {
    type DateInputCommit, type DateInputHandle, type DateInputProps
} from "./DateInput";

beforeEach(() => {
    vi.useFakeTimers({ toFake: [ "Date" ], now: new Date(2026, 11, 17, 10) });
    options.set("formattingLocale", "en");
    options.set("locale", "en");
    options.set("firstDayOfWeek", "1");
});

afterEach(() => {
    vi.useRealTimers();
});

describe("DateInput, text", () => {
    it("shows a value in the format of the locale, and reports nothing at the first render", () => {
        const cases: [ Partial<DateInputProps>, string ][] = [
            [ { value: "2026-12-17" }, "12/17/2026" ],
            [ { value: "2026-12-17T14:30", hasTime: true }, "12/17/2026, 2:30 PM" ],
            [ { value: "2026-12-17T14:30:15", hasTime: true }, "12/17/2026, 2:30 PM" ],
            [ { value: "2026-12-17T14:30" }, "12/17/2026" ],
            [ { value: null }, "" ]
        ];
        for (const [ props, text ] of cases) {
            const field = renderField(props);
            expect(field.text(), String(props.value)).toBe(text);
            expect(field.message()).toBeUndefined();
            expect(field.onChange).not.toHaveBeenCalled();
            expect(field.onDraftChange).not.toHaveBeenCalled();
            expect(field.onCheck).toHaveBeenCalledTimes(1);
        }
    });

    it("shows a value with an offset in the local zone, and keeps it as it is until it is edited", () => {
        withTimeZone("Europe/Bucharest", () => {
            const value = "2026-12-17T14:30:15-05:00";
            const field = renderField({ value, hasTime: true });
            expect(field.text()).toBe("12/17/2026, 9:30 PM");
            expect(field.message()).toBeUndefined();
            expect(field.commit()).toEqual({ isValid: true, value });
            expect(field.onChange).not.toHaveBeenCalled();
        });
    });

    it("shows a placeholder value in the format of the locale, in place of the format", () => {
        const format = renderField({ value: null, hasTime: true }).input.placeholder;
        const field = renderField({
            value: null, hasTime: true, placeholderValue: "2026-12-20T14:30"
        });
        expect(field.input.placeholder.replace(/\s/g, " ")).toBe("12/20/2026, 2:30 PM");
        expect(format).not.toBe(field.input.placeholder);
        expect(field.text()).toBe("");
    });

    it("has no popup attributes without a dropdown", () => {
        const field = renderField({ value: "2026-12-17" });
        for (const name of [ "role", "aria-haspopup", "aria-expanded", "aria-autocomplete" ]) {
            expect(field.input.hasAttribute(name), name).toBe(false);
        }
        expect(field.root().querySelector(".picker-input-button")).toBeNull();
    });

    it("shows a value that is not a date as it is, with the mark", () => {
        for (const value of [ "17.12.2026", "2026-12-17T14:30+2" ]) {
            const field = renderField({ value, hasTime: true });
            expect(field.text()).toBe(value);
            expect(field.message()).toBe("date_input.invalid 12/17/2026, 2:30 PM");
            expect(field.input.getAttribute("aria-invalid")).toBe("true");
            expect(field.onChange).not.toHaveBeenCalled();
            expect(field.commit()).toEqual({ isValid: false });
        }
    });

    it("commits once on Enter, rewrites the text, and leaves the focus out to the host", () => {
        const field = renderField({ value: "2026-12-17" });
        field.type("2026-12-17");
        field.press("Enter");
        expect(field.text()).toBe("12/17/2026");
        field.type("2026-12-18");
        expect(field.onChange).not.toHaveBeenCalled();
        act(() => { field.input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
        expect(field.onChange).not.toHaveBeenCalled();
        field.press("Enter");
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-18" ] ]);
        expect(field.text()).toBe("12/18/2026");
        field.press("Enter");
        expect(field.commit()).toEqual({ isValid: true, value: "2026-12-18" });
        expect(field.onChange).toHaveBeenCalledTimes(1);
    });

    it("drops the time for text without one, and needs a time when it is required", () => {
        const optional = renderField({
            value: "2026-12-17T14:30", hasTime: true, isTimeRequired: false
        });
        optional.type("12/18/2026");
        optional.press("Enter");
        expect(optional.onChange.mock.calls).toEqual([ [ "2026-12-18" ] ]);

        const required = renderField({ value: "2026-12-17T14:30", hasTime: true });
        required.type("12/18/2026");
        expect(required.commit()).toEqual({ isValid: false, date: "2026-12-18" });
        expect(required.message()).toBe("date_input.time_required 12/17/2026, 2:30 PM");

        const dateOnly = renderField({ value: "2026-12-17" });
        dateOnly.type("12/18/2026 2:30 PM");
        expect(dateOnly.commit()).toEqual({ isValid: false });
    });

    it("reads a date without a year as no date", () => {
        const field = renderField({ value: "2026-12-17" });
        field.type("12/18");
        expect(field.onDraftChange).not.toHaveBeenCalled();
        expect(field.commit()).toEqual({ isValid: false });
        expect(field.message()).toBe("date_input.invalid 12/17/2026");
    });
});

describe("DateInput, validity", () => {
    it("follows each input with the custom validity, before any blur", () => {
        const field = renderField({ value: "2026-12-17" });
        expect(field.input.validity.valid).toBe(true);
        field.type("12/40/2026");
        expect(field.input.validity.customError).toBe(true);
        expect(field.message()).toBeUndefined();
        field.type("12/20/2026");
        expect(field.input.validity.valid).toBe(true);
    });

    it("stops the submit of a form around the focused field, and marks it", () => {
        const form = document.createElement("form");
        const field = renderField({ value: "2026-12-17" }, form);
        const onSubmit = vi.fn((e: Event) => e.preventDefault());
        form.addEventListener("submit", onSubmit);
        field.input.focus();
        field.type("12/40/2026");
        act(() => form.requestSubmit());
        expect(onSubmit).not.toHaveBeenCalled();
        expect(field.message()).toBe("date_input.invalid 12/17/2026");

        field.type("12/20/2026");
        act(() => form.requestSubmit());
        expect(onSubmit).toHaveBeenCalledTimes(1);
    });

    it("keeps Enter on text that is not a date from the ancestors", () => {
        const parent = document.createElement("div");
        const onKeyDown = vi.fn();
        parent.addEventListener("keydown", onKeyDown);
        const field = renderField({ value: "2026-12-17" }, parent);
        field.type("12/40/2026");
        expect(field.press("Enter").defaultPrevented).toBe(true);
        expect(onKeyDown).not.toHaveBeenCalled();
        field.type("12/20/2026");
        expect(field.press("Enter").defaultPrevented).toBe(false);
        expect(onKeyDown).toHaveBeenCalledTimes(1);
    });

    it("names what to fix in each message", () => {
        const cases: [ Partial<DateInputProps>, string, string ][] = [
            [ {}, "12/40/2026", "date_input.invalid 12/17/2026" ],
            [ {}, "12/17/26", "date_input.four_digit_year 12/17/2026" ],
            [ { isRequired: true }, "", "date_input.date_required" ],
            [ { hasTime: true }, "12/18/2026", "date_input.time_required 12/17/2026, 2:30 PM" ],
            [ { minDate: "2026-12-01" }, "11/30/2026", "date_input.before_min 12/01/2026" ],
            [ { hasTime: true, maxDate: "2026-12-31T18:00" }, "12/31/2026 6:01 PM",
                "date_input.after_max 12/31/2026, 6:00 PM" ],
            [ { maxDate: "2026-12-31T18:00" }, "01/01/2027", "date_input.after_max 12/31/2026" ]
        ];
        for (const [ props, text, message ] of cases) {
            const field = renderField({ value: "2026-12-17", ...props });
            field.type(text);
            expect(field.message(), text).toBeUndefined();
            field.press("Enter");
            expect(field.message(), text).toBe(message);
            expect(field.root().classList.contains("is-invalid")).toBe(true);
            expect(field.input.getAttribute("aria-describedby")).toContain(field.messageId());
        }
    });

    it("checks a given value as typed text, a required time included", () => {
        const field = renderField({ value: "2026-12-17", hasTime: true });
        expect(field.message()).toBe("date_input.time_required 12/17/2026, 2:30 PM");
        expect(field.input.validity.customError).toBe(true);
        expect(field.onCheck.mock.calls).toEqual([ [ { isValid: false, date: "2026-12-17" } ] ]);
        expect(field.commit()).toEqual({ isValid: false, date: "2026-12-17" });
        field.setProps({ isTimeRequired: false });
        expect(field.message()).toBeUndefined();
        expect(field.handle.check()).toEqual({ isValid: true, value: "2026-12-17" });

        const early = renderField({
            value: "2026-12-17T09:00", hasTime: true, minDate: "2026-12-17T14:30"
        });
        expect(early.message()).toBe("date_input.before_min 12/17/2026, 2:30 PM");
        expect(early.commit()).toEqual({ isValid: false, date: "2026-12-17" });
    });

    it("fails commit() for an empty value in a required field, and marks the field", () => {
        const field = renderField({ value: null, isRequired: true });
        expect(field.message()).toBeUndefined();
        expect(field.input.validity.customError).toBe(true);
        expect(field.commit()).toEqual({ isValid: false });
        expect(field.message()).toBe("date_input.date_required");
    });

    it("keeps the mark until the edit would commit, with the message of the reason", () => {
        const field = renderField({ value: "2026-12-17" });
        field.type("12/40/2026");
        field.press("Enter");
        field.type("12/17/26");
        expect(field.message()).toBe("date_input.four_digit_year 12/17/2026");
        field.type("12/17/2026");
        expect(field.message()).toBeUndefined();
        field.type("12/40/2026");
        expect(field.message()).toBeUndefined();
    });

    it("drops the mark for a new limit that the edit passes, or keeps it with a new reason", () => {
        const field = renderField({ value: "2026-12-17", minDate: "2026-12-20" });
        field.type("12/18/2026");
        field.press("Enter");
        expect(field.message()).toBe("date_input.before_min 12/20/2026");
        field.setProps({ minDate: "2026-12-01" });
        expect(field.message()).toBeUndefined();
        expect(field.input.validity.valid).toBe(true);

        const timed = renderField({
            value: "2026-12-17T14:30", hasTime: true, minDate: "2026-12-20"
        });
        timed.type("12/18/2026");
        timed.press("Enter");
        timed.setProps({ minDate: "2026-12-01" });
        expect(timed.message()).toBe("date_input.time_required 12/17/2026, 2:30 PM");
    });
});

describe("DateInput, limits", () => {
    it("includes both limits, whether the date is typed, picked or given", () => {
        const limits = { minDate: "2026-12-01", maxDate: "2026-12-31" };
        const cases: [ string, string | null ][] = [
            [ "12/01/2026", "2026-12-01" ], [ "12/31/2026", "2026-12-31" ],
            [ "11/30/2026", null ], [ "01/01/2027", null ]
        ];
        for (const [ text, result ] of cases) {
            const field = renderField({ value: "2026-12-17", ...limits });
            field.type(text);
            expect(field.handle.check(), String(text))
                .toEqual(result ? { isValid: true, value: result } : { isValid: false });
        }

        const picked = renderField({ value: "2026-12-17", ...limits });
        act(() => picked.handle.pickDate("2026-11-30"));
        expect(picked.commit()).toEqual({ isValid: false });
        expect(picked.message()).toBe("date_input.before_min 12/01/2026");

        const given = renderField({ value: "2027-01-01", ...limits });
        expect(given.message()).toBe("date_input.after_max 12/31/2026");
        expect(given.commit()).toEqual({ isValid: false });
    });

    it("applies a limit with a time only to a value with a time", () => {
        const field = renderField({
            value: null, hasTime: true, isTimeRequired: false, minDate: "2026-12-17T14:30"
        });
        field.type("12/17/2026");
        expect(field.handle.check()).toEqual({ isValid: true, value: "2026-12-17" });
        field.type("12/17/2026 2:29 PM");
        expect(field.commit()).toEqual({ isValid: false, date: "2026-12-17" });
        expect(field.message()).toBe("date_input.before_min 12/17/2026, 2:30 PM");

        const whole = renderField({ value: null, hasTime: true, minDate: "2026-12-17" });
        whole.type("12/17/2026 12:00 AM");
        expect(whole.handle.check()).toEqual({ isValid: true, value: "2026-12-17T00:00" });

        const dateOnly = renderField({ value: "2026-12-17T09:00", minDate: "2026-12-17T14:30" });
        expect(dateOnly.message()).toBeUndefined();
        expect(dateOnly.handle.check()).toEqual({ isValid: true, value: "2026-12-17T09:00" });
    });

    it("checks the value again when a limit changes, and never reads text by the limits", () => {
        const field = renderField({ value: "2026-12-17" });
        field.setProps({ minDate: "2026-12-20" });
        expect(field.message()).toBe("date_input.before_min 12/20/2026");

        const swapped = renderField({ value: null, minDate: "2026-04-01" });
        swapped.type("03/04/2026");
        expect(swapped.commit()).toEqual({ isValid: false });
        expect(swapped.message()).toBe("date_input.before_min 04/01/2026");
    });

    it("moves the time of a day pick into the limits, but leaves a typed time", () => {
        const field = renderField({ value: null, hasTime: true, minDate: "2026-12-17T14:30" });
        field.type("12/18/2026 9:00 AM");
        act(() => field.handle.pickDate("2026-12-17"));
        expect(field.text()).toBe("12/17/2026, 2:30 PM");
        field.type("12/17/2026 9:00 AM");
        expect(field.commit()).toEqual({ isValid: false, date: "2026-12-17" });
        expect(field.text()).toBe("12/17/2026 9:00 AM");

        const day = renderField({
            value: null, hasTime: true, minDate: "2026-12-17T09:00", maxDate: "2026-12-17T17:00"
        });
        day.type("12/16/2026 8:00 AM");
        act(() => day.handle.pickDate("2026-12-17"));
        expect(day.text()).toBe("12/17/2026, 9:00 AM");
        day.type("12/16/2026 6:00 PM");
        act(() => day.handle.pickDate("2026-12-17"));
        expect(day.text()).toBe("12/17/2026, 5:00 PM");
    });

    it("confirms the one allowed minute, which a cancel takes back", () => {
        const limits = { minDate: "2026-12-17T00:00", maxDate: "2026-12-17T00:00" };
        const field = renderField({ value: null, hasTime: true, ...limits });
        act(() => field.handle.pickDate("2026-12-17"));
        expect(field.text()).toBe("12/17/2026");
        expect(field.commit()).toEqual({ isValid: false, date: "2026-12-17" });
        act(() => {
            field.handle.confirmTime();
            expect(field.handle.commit()).toEqual({ isValid: true, value: "2026-12-17T00:00" });
        });
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-17T00:00" ] ]);

        const canceled = renderField({ value: null, hasTime: true, ...limits });
        act(() => canceled.handle.pickDate("2026-12-17"));
        act(() => {
            canceled.handle.confirmTime();
            canceled.handle.cancel();
        });
        expect(canceled.onChange).not.toHaveBeenCalled();
        expect(canceled.text()).toBe("");
    });

    it("leaves text without a date and a typed time outside the limits at confirmTime()", () => {
        const field = renderField({ value: null, hasTime: true, minDate: "2026-12-17T14:30" });
        field.type("12/40/2026");
        act(() => field.handle.confirmTime());
        expect(field.text()).toBe("12/40/2026");
        field.type("12/17/2026 9:00 AM");
        act(() => field.handle.confirmTime());
        expect(field.text()).toBe("12/17/2026 9:00 AM");
        field.type("12/17/2026");
        act(() => field.handle.confirmTime());
        expect(field.text()).toBe("12/17/2026, 2:30 PM");

        const optional = renderField({ value: null, hasTime: true, isTimeRequired: false });
        optional.type("12/17/2026");
        act(() => optional.handle.confirmTime());
        expect(optional.text()).toBe("12/17/2026");
    });
});

describe("DateInput, time picks", () => {
    it("takes the date of the text for a time pick", () => {
        const field = renderField({ value: "2026-03-04", hasTime: true, isTimeRequired: false });
        field.type("12/17/2026");
        act(() => field.handle.pickTime("00:00"));
        expect(field.text()).toBe("12/17/2026, 12:00 AM");
        field.press("Enter");
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-17T00:00" ] ]);
    });

    it("keeps text without a date at a time pick, marks it, and drafts the time", () => {
        const field = renderField({ value: "2026-03-04", hasTime: true, isTimeRequired: false });
        for (const text of [ "12/17", "garbage" ]) {
            field.type(text);
            act(() => field.handle.pickTime("10:00"));
            expect(field.text()).toBe(text);
            expect(field.message()).toBe("date_input.invalid 12/17/2026");
            expect(field.lastDraft()).toEqual(draft("2026-03-04", "10:00"));
        }
    });

    it("reads a time without AM or PM on the 24-hour clock", () => {
        const field = renderField({ value: null, hasTime: true });
        field.type("12/17/2026 2:30");
        expect(field.lastDraft()).toEqual(draft("2026-12-17", "02:30"));
        field.press("Enter");
        expect(field.text()).toBe("12/17/2026, 2:30 AM");
        field.type("12/17/2026 12:30");
        field.press("Enter");
        expect(field.text()).toBe("12/17/2026, 12:30 PM");
        expect(field.onChange.mock.calls)
            .toEqual([ [ "2026-12-17T02:30" ], [ "2026-12-17T12:30" ] ]);
    });

    it("changes only the time that a column moves", () => {
        const field = renderField({ value: null, hasTime: true });
        field.type("12/17/2026 2:30 PM");
        act(() => field.handle.pickTime("14:45"));
        expect(field.text()).toBe("12/17/2026, 2:45 PM");
    });

    it("gives a time picked in an empty field today, within the limits", () => {
        const field = renderField({ value: null, hasTime: true });
        act(() => field.handle.pickTime(undefined));
        expect(field.text()).toBe("");
        act(() => field.handle.pickTime("09:15"));
        expect(field.text()).toBe("12/17/2026, 9:15 AM");
        expect(field.lastDraft()).toEqual(draft("2026-12-17", "09:15"));
        act(() => field.handle.pickDate("2026-12-20"));
        expect(field.text()).toBe("12/20/2026, 9:15 AM");

        const later = renderField({ value: null, hasTime: true, minDate: "2026-12-17T14:30" });
        act(() => later.handle.pickTime("09:15"));
        expect(later.text()).toBe("12/17/2026, 2:30 PM");
    });

    it("keeps a time picked in an empty field for a day pick when today is not allowed", () => {
        const field = renderField({ value: null, hasTime: true, minDate: "2026-12-18" });
        act(() => field.handle.pickTime("09:15"));
        expect(field.text()).toBe("");
        expect(field.message()).toBeUndefined();
        expect(field.lastDraft()).toEqual(draft(undefined, "09:15"));
        act(() => field.handle.pickDate("2026-12-20"));
        expect(field.text()).toBe("12/20/2026, 9:15 AM");
    });

    it("gives a time picked in an empty range field the day of the other end", () => {
        // A time before the start moves to the start, as at a day pick.
        const end = renderField({
            value: null, hasTime: true, isTimeRequired: false, mode: "rangeEnd",
            startDate: "2026-12-17", minDate: "2026-12-17T14:30"
        });
        act(() => end.handle.pickTime("09:00"));
        expect(end.text()).toBe("12/17/2026, 2:30 PM");
        end.press("Enter");
        expect(end.onChange.mock.calls).toEqual([ [ "2026-12-17T14:30" ] ]);
        // A pick of no time leaves an empty field empty.
        end.type("");
        act(() => end.handle.pickTime(undefined));
        expect(end.text()).toBe("");

        const begin = renderField({
            value: null, hasTime: true, mode: "rangeStart", endDate: "2026-12-20"
        });
        act(() => begin.handle.pickTime("08:00"));
        expect(begin.text()).toBe("12/20/2026, 8:00 AM");

        const alone = renderField({ value: null, hasTime: true, mode: "rangeEnd" });
        act(() => alone.handle.pickTime("08:00"));
        expect(alone.text()).toBe("12/17/2026, 8:00 AM");
    });

    it("removes the time with a pick of no time", () => {
        const field = renderField({
            value: "2026-12-17T14:30", hasTime: true, isTimeRequired: false
        });
        act(() => field.handle.pickTime(undefined));
        expect(field.text()).toBe("12/17/2026");
        field.press("Enter");
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-17" ] ]);
    });
});

describe("DateInput, host", () => {
    it("shows the old value that a host gives back after a failed save", () => {
        const field = renderField({ value: "2026-12-17" });
        field.type("12/18/2026");
        field.press("Enter");
        expect(field.text()).toBe("12/18/2026");
        field.setValue("2026-12-17");
        expect(field.text()).toBe("12/17/2026");
        expect(field.commit()).toEqual({ isValid: true, value: "2026-12-17" });
    });

    it("returns the value of an Enter from commit() before the host draws it", () => {
        const field = renderField({ value: "2026-12-17" });
        field.type("12/18/2026");
        act(() => {
            field.input.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            expect(field.handle.commit()).toEqual({ isValid: true, value: "2026-12-18" });
        });
        expect(field.onChange).toHaveBeenCalledTimes(1);
    });

    it("ends the edit at a new value, also an edit that shows the message", () => {
        const field = renderField({ value: "2026-12-17" });
        field.type("12/18/2026");
        field.setValue("2026-12-20");
        expect(field.text()).toBe("12/20/2026");
        expect(field.lastDraft()).toEqual(draft("2026-12-20", undefined));

        const values: [ string | null, string ][] = [
            [ null, "" ], [ "2026-12-21", "12/21/2026" ], [ "2026-02-30", "2026-02-30" ]
        ];
        for (const [ value, text ] of values) {
            field.type("garbage");
            field.press("Enter");
            expect(field.message(), text).toBe("date_input.invalid 12/17/2026");
            field.setValue(value);
            expect(field.text(), text).toBe(text);
        }
        field.setValue("2026-12-22");
        expect(field.message()).toBeUndefined();
        expect(field.onChange).not.toHaveBeenCalled();
    });

    it("cancels the edit on Escape, and lets Escape go on without one", () => {
        const parent = document.createElement("div");
        const onKeyDown = vi.fn();
        parent.addEventListener("keydown", onKeyDown);
        const field = renderField({ value: "2026-12-17" }, parent);
        field.type("12/40/2026");
        field.press("Enter");
        field.press("Escape");
        expect(field.text()).toBe("12/17/2026");
        expect(field.message()).toBeUndefined();
        expect(onKeyDown).not.toHaveBeenCalled();
        field.press("Escape");
        expect(onKeyDown).toHaveBeenCalledTimes(1);
        expect(field.onChange).not.toHaveBeenCalled();
    });
});

describe("DateInput, contract", () => {
    it("calls onActivate when the field takes the focus", () => {
        const onActivate = vi.fn();
        const field = renderField({ value: null, onActivate });
        act(() => field.input.focus());
        expect(onActivate).toHaveBeenCalledTimes(1);
    });

    it("sends the draft for each change, once for the picks of one event", () => {
        const field = renderField({ value: "2026-12-17", hasTime: true, isTimeRequired: false });
        field.type("12/18/2026");
        field.type("12/18/202");
        expect(field.onDraftChange.mock.calls).toEqual([ [ draft("2026-12-18", undefined) ] ]);
        field.type("");
        expect(field.lastDraft()).toEqual(draft(undefined, undefined));
        act(() => {
            field.handle.pickDate("2026-12-19");
            field.handle.pickTime("08:00");
        });
        expect(field.onDraftChange).toHaveBeenCalledTimes(3);
        expect(field.lastDraft()).toEqual(draft("2026-12-19", "08:00"));
        act(() => field.handle.cancel());
        expect(field.lastDraft()).toEqual(draft("2026-12-17", undefined));
        field.setValue("2026-12-24");
        expect(field.lastDraft()).toEqual(draft("2026-12-24", undefined));
        expect(field.onDraftChange).toHaveBeenCalledTimes(5);

        const dateOnly = renderField({ value: "2026-12-17T14:30" });
        dateOnly.type("12/18/2026");
        act(() => dateOnly.handle.cancel());
        expect(dateOnly.lastDraft()).toEqual(draft("2026-12-17", undefined));
    });

    it("waits for the end of an IME composition, and leaves its Enter to it", () => {
        const field = renderField({ value: "2026-12-17" });
        act(() => { field.input.dispatchEvent(new CompositionEvent("compositionstart")); });
        field.type("12/18/2026");
        expect(field.onDraftChange).not.toHaveBeenCalled();
        const enter = new KeyboardEvent("keydown", {
            key: "Enter", isComposing: true, bubbles: true
        });
        act(() => { field.input.dispatchEvent(enter); });
        expect(field.onChange).not.toHaveBeenCalled();
        act(() => { field.input.dispatchEvent(new CompositionEvent("compositionend")); });
        expect(field.lastDraft()).toEqual(draft("2026-12-18", undefined));

        // The draft waits for the composition, so a day pick takes the time of the text.
        const timed = renderField({ value: "2026-12-17T14:30", hasTime: true });
        act(() => { timed.input.dispatchEvent(new CompositionEvent("compositionstart")); });
        timed.type("12/18/2026 9:00 AM");
        act(() => timed.handle.pickDate("2026-12-19"));
        expect(timed.text()).toBe("12/19/2026, 9:00 AM");
    });

    it("sends the check at the first render and when it changes, also with the same draft", () => {
        const field = renderField({ value: "2026-12-17" });
        expect(field.onCheck.mock.calls).toEqual([ [ { isValid: true, value: "2026-12-17" } ] ]);
        field.type("12/17/2026");
        expect(field.onCheck).toHaveBeenCalledTimes(1);
        field.type("12/17/2026 x");
        expect(field.onDraftChange).not.toHaveBeenCalled();
        expect(field.onCheck.mock.calls.at(-1)).toEqual([ { isValid: false } ]);
    });

    it("checks without a change: no report, no new text, no mark", () => {
        const field = renderField({ value: "2026-12-17" });
        field.type("12/40/2026");
        act(() => expect(field.handle.check()).toEqual({ isValid: false }));
        expect(field.text()).toBe("12/40/2026");
        expect(field.message()).toBeUndefined();
        expect(field.onChange).not.toHaveBeenCalled();
    });

    it("builds a pick on a commit of the same event, as a day pick that moves the time", () => {
        // A calendar reports the day, then the time that it moved into the limits of that day.
        const field = renderField({
            value: "2026-12-19T09:00", hasTime: true, minDate: "2026-12-17T10:00"
        });
        let result: DateInputCommit | undefined;
        act(() => {
            field.handle.pickDate("2026-12-17");
            field.handle.commit();
            field.handle.pickTime("10:00");
            result = field.handle.commit();
        });
        expect(result).toEqual({ isValid: true, value: "2026-12-17T10:00" });
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-17T10:00" ] ]);
        expect(field.text()).toBe("12/17/2026, 10:00 AM");
    });

    it("clears the field, which commits as no date", () => {
        const field = renderField({ value: "2026-12-17" });
        act(() => field.handle.clear());
        expect(field.text()).toBe("");
        expect(field.commit()).toEqual({ isValid: true, value: null });
        expect(field.onChange.mock.calls).toEqual([ [ null ] ]);

        const empty = renderField({ value: "" });
        empty.type("");
        empty.press("Enter");
        expect(empty.onChange).not.toHaveBeenCalled();
    });

    it("ignores a pick that is not a date or a time, and the picks of a read-only field", () => {
        const field = renderField({ value: "2026-12-17", hasTime: true });
        act(() => {
            field.handle.pickDate("2026-02-30");
            field.handle.pickTime("25:00");
        });
        expect(field.text()).toBe("12/17/2026");
        expect(field.onDraftChange).not.toHaveBeenCalled();

        const dateOnly = renderField({ value: "2026-12-17" });
        act(() => dateOnly.handle.pickTime("08:00"));
        expect(dateOnly.text()).toBe("12/17/2026");

        for (const props of [ { readOnly: true }, { inputProps: { readOnly: true } } ]) {
            const locked = renderField({ value: "2026-12-17T14:30", hasTime: true, ...props });
            act(() => {
                locked.handle.pickDate("2026-12-18");
                locked.handle.pickTime("08:00");
                locked.handle.clear();
                locked.handle.confirmTime();
            });
            expect(locked.text()).toBe("12/17/2026, 2:30 PM");
            expect(locked.input.readOnly).toBe(true);
        }
    });

    it("focuses the text field", () => {
        const field = renderField({ value: null });
        act(() => field.handle.focus());
        expect(document.activeElement).toBe(field.input);
    });
});

describe("DateInput, clear button", () => {
    it("empties and commits the field from an X after its text, not in a required field", () => {
        const field = renderField({ value: "2026-12-17", hasClearButton: true });
        const clearButton = () => field.root()
            .querySelector<HTMLButtonElement>(".picker-input-frame > .picker-input-clear > button");
        // The icon button of the X in the time columns, whose hover the theme draws.
        expect(clearButton()?.matches(".icon-action.bx.bx-x")).toBe(true);
        // A press leaves the focus where it is.
        const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
        act(() => {
            clearButton()?.dispatchEvent(press);
        });
        expect(press.defaultPrevented).toBe(true);
        act(() => clearButton()?.click());
        expect(field.text()).toBe("");
        expect(field.onChange.mock.calls).toEqual([ [ null ] ]);
        expect(document.activeElement).toBe(field.input);
        // The button shows while the field has text, also text that is not a date.
        expect(clearButton()).toBeNull();
        field.type("soon");
        expect(clearButton()).not.toBeNull();

        // The focus that it gives the field opens nothing.
        const closed = renderField({
            value: "2026-12-17", hasClearButton: true, hasDropdown: true
        });
        act(() => closed.root().querySelector<HTMLElement>(".picker-input-clear > button")
            ?.click());
        expect(closed.onChange.mock.calls).toEqual([ [ null ] ]);
        expect(document.activeElement).toBe(closed.input);
        expect(closed.input.getAttribute("aria-expanded")).toBe("false");

        for (const props of [ { isRequired: true }, { readOnly: true }, { disabled: true } ]) {
            const locked = renderField({ value: "2026-12-17", hasClearButton: true, ...props });
            expect(locked.root().querySelector(".picker-input-clear")).toBeNull();
        }
        const plain = renderField({ value: "2026-12-17" });
        expect(plain.root().querySelector(".picker-input-clear")).toBeNull();
    });
});

describe("DateInput, dropdown", () => {
    it("opens when the field takes the focus, which stays in it, and closes when it leaves",
        async () => {
            const next = createInput();
            const field = renderField({ value: "2026-12-17", hasDropdown: true });
            act(() => field.input.focus());
            await vi.waitFor(() => expect(dialog()).not.toBeNull());
            expect(document.activeElement).toBe(field.input);
            field.leave(next);
            expect(dialog()).toBeNull();

            // Back in the field after it left, also through the handle of a host.
            act(() => field.handle.focus());
            await vi.waitFor(() => expect(dialog()).not.toBeNull());
            expect(field.onChange).not.toHaveBeenCalled();
        });

    it("stays closed when the focus comes back to the field, until a click on it", async () => {
        const next = createInput();
        const field = renderField({ value: "2026-12-17", hasDropdown: true });
        const isExpanded = () => field.input.getAttribute("aria-expanded") === "true";

        // From the popup, after a pick.
        await field.open();
        act(() => dayAt("2026-12-20")?.focus());
        field.clickDay("2026-12-20");
        expect([ document.activeElement === field.input, isExpanded() ]).toEqual([ true, false ]);

        // From another window.
        const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
        act(() => {
            field.input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        });
        hasFocus.mockRestore();
        act(() => {
            field.input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        });
        expect(isExpanded()).toBe(false);

        act(() => field.input.click());
        expect(isExpanded()).toBe(true);
        // A click in the open field leaves the popup open.
        act(() => field.input.click());
        expect(isExpanded()).toBe(true);

        // A press on a part of the popup without a focus target moves the focus to the page. No
        // `focusout` follows the press outside after it.
        const popup = dialog() as HTMLElement;
        act(() => {
            popup.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            field.input.blur();
            popup.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        });
        expect(isExpanded()).toBe(true);
        pressOn(next);
        expect(isExpanded()).toBe(false);
        act(() => field.input.focus());
        expect(isExpanded()).toBe(true);
    });

    it("opens nothing from a locked field", () => {
        for (const props of [ { readOnly: true }, { inputProps: { readOnly: true } } ]) {
            const field = renderField({ value: "2026-12-17", hasDropdown: true, ...props });
            act(() => field.input.focus());
            act(() => field.input.click());
            expect(field.input.getAttribute("aria-expanded")).toBe("false");
        }
    });

    it("calls the focus and click handlers of the host", () => {
        const onFocus = vi.fn();
        const onClick = vi.fn();
        const field = renderField({
            value: null, hasDropdown: true, inputProps: { onFocus, onClick }
        });
        act(() => field.input.focus());
        act(() => field.input.click());
        expect([ onFocus.mock.calls.length, onClick.mock.calls.length ]).toEqual([ 1, 1 ]);
    });

    it("closes and opens with F4, the focus staying in the field, not with Alt+F4", async () => {
        const field = renderField({ value: "2026-12-17", hasDropdown: true });
        expect(field.input.getAttribute("role")).toBe("combobox");
        expect(field.input.getAttribute("aria-haspopup")).toBe("dialog");
        expect(field.input.getAttribute("aria-autocomplete")).toBe("none");
        const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
        act(() => {
            field.root().querySelector(".picker-input-button")?.dispatchEvent(press);
        });
        expect(press.defaultPrevented).toBe(true);
        await field.open();
        expect(document.activeElement).toBe(field.input);
        expect(field.input.getAttribute("aria-expanded")).toBe("true");
        expect(field.input.getAttribute("aria-controls")).toBe(dialog()?.id);
        field.press("F4");
        expect(dialog()).toBeNull();
        expect(field.input.getAttribute("aria-expanded")).toBe("false");
        expect(field.press("F4", { altKey: true }).defaultPrevented).toBe(false);
        expect(field.input.getAttribute("aria-expanded")).toBe("false");
        field.press("F4");
        expect(dialog()).not.toBeNull();
    });

    it("moves with Down to the day of the draft, or else today; Alt+Up closes", async () => {
        const field = renderField({ value: "2026-12-20", hasDropdown: true });
        act(() => field.input.focus());
        field.press("ArrowDown");
        await vi.waitFor(() => expect(focusedDay()).toBe("2026-12-20"));

        const empty = renderField({ value: null, hasDropdown: true });
        act(() => empty.input.focus());
        empty.press("ArrowDown", { altKey: true });
        await vi.waitFor(() => expect(focusedDay()).toBe("2026-12-17"));
        act(() => empty.input.focus());
        empty.press("ArrowUp", { altKey: true });
        expect(dialog()).toBeNull();

        // Down also moves into a calendar that is open already.
        const limited = renderField({ value: null, hasDropdown: true, minDate: "2026-12-20" });
        await limited.open();
        await vi.waitFor(() => expect(dialog()?.closest<HTMLElement>(".tn-popup")
            ?.style.visibility).toBe("visible"));
        limited.press("ArrowDown");
        expect(focusedDay()).toBe("2026-12-20");
    });

    it("marks a range, its draft standing in for the end that a range mode holds", async () => {
        // The end of a range: the field and its calendar take no day before the start.
        const end = renderField({
            value: "2026-12-20", hasDropdown: true, mode: "rangeEnd", startDate: "2026-12-17"
        });
        await end.open();
        expect(rangeMarks()).toEqual({
            start: [ "2026-12-17" ], inRange: [ "2026-12-18", "2026-12-19" ], end: [ "2026-12-20" ]
        });
        expect(markedDay()).toBe("2026-12-20");
        expect(dayAt("2026-12-16")?.getAttribute("aria-disabled")).toBe("true");
        end.type("12/22/2026");
        expect(rangeMarks().end).toEqual([ "2026-12-22" ]);
        end.type("12/16/2026");
        expect(end.commit()).toEqual({ isValid: false });
        expect(end.message()).toBe("date_input.before_min 12/17/2026");
        expect(end.onChange).not.toHaveBeenCalled();
        end.press("F4");

        // The start of a range: the field and its calendar take no day after the end.
        const begin = renderField({
            value: "2026-12-17", hasDropdown: true, mode: "rangeStart", endDate: "2026-12-20"
        });
        await begin.open();
        expect(rangeMarks()).toEqual({
            start: [ "2026-12-17" ], inRange: [ "2026-12-18", "2026-12-19" ], end: [ "2026-12-20" ]
        });
        expect(markedDay()).toBe("2026-12-17");
        expect(dayAt("2026-12-21")?.getAttribute("aria-disabled")).toBe("true");
        begin.type("12/15/2026");
        expect(rangeMarks().start).toEqual([ "2026-12-15" ]);
        begin.type("12/21/2026");
        expect(begin.commit()).toEqual({ isValid: false });
        expect(begin.message()).toBe("date_input.after_max 12/20/2026");
        expect(begin.onChange).not.toHaveBeenCalled();
        begin.press("F4");

        // Without a draft, the calendar opens on the other end, also one before today.
        const empty = renderField({
            value: null, hasDropdown: true, mode: "rangeEnd", startDate: "2026-03-05"
        });
        await empty.open();
        expect(rangeMarks().start).toEqual([ "2026-03-05" ]);
        expect(markedDay()).toBeUndefined();
        empty.press("F4");

        // The single mode marks the range and limits nothing.
        const start = renderField({
            value: "2026-12-17", hasDropdown: true, startDate: "2026-12-17", endDate: "2026-12-19"
        });
        await start.open();
        expect(rangeMarks()).toEqual({
            start: [ "2026-12-17" ], inRange: [ "2026-12-18" ], end: [ "2026-12-19" ]
        });
        expect(markedDay()).toBe("2026-12-17");
        expect(dayAt("2026-12-20")?.hasAttribute("aria-disabled")).toBe(false);
    });

    it("marks the day of the text, and moves the calendar without changing the text", async () => {
        const field = renderField({ value: "2026-12-17", hasDropdown: true });
        await field.open();
        field.type("12/20/2026");
        expect(markedDay()).toBe("2026-12-20");
        const arrows = dialog()?.querySelectorAll<HTMLElement>(".calendar-header .calendar-btn");
        act(() => arrows?.[1]?.click());
        expect(field.text()).toBe("12/20/2026");
        expect(field.onChange).not.toHaveBeenCalled();
    });

    it("commits and closes at a day pick without a time, the focus back in the field", async () => {
        const field = renderField({ value: "2026-12-17", hasDropdown: true });
        await field.open();
        expect(dialog()?.querySelector("[data-picker-button='done']")).toBeNull();
        expect(dialog()?.querySelector("[data-picker-button='clear']")).not.toBeNull();
        act(() => dayAt("2026-12-20")?.focus());
        field.clickDay("2026-12-20");
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-20" ] ]);
        expect(dialog()).toBeNull();
        expect(document.activeElement).toBe(field.input);

        const required = renderField({ value: "2026-12-17", hasDropdown: true, isRequired: true });
        await required.open();
        expect(dialog()?.querySelector("[data-picker-button='clear']")).toBeNull();
    });

    it("commits and closes at Enter, which goes on to the host unless the text fails", async () => {
        const parent = document.createElement("div");
        const onKeyDown = vi.fn();
        parent.addEventListener("keydown", onKeyDown);
        const field = renderField({ value: "2026-12-17", hasDropdown: true }, parent);
        await field.open();
        field.type("soon");
        expect(field.press("Enter").defaultPrevented).toBe(true);
        expect(onKeyDown).not.toHaveBeenCalled();
        expect(dialog()).not.toBeNull();
        field.type("12/20/2026");
        expect(field.press("Enter").defaultPrevented).toBe(false);
        expect(onKeyDown).toHaveBeenCalledTimes(1);
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-20" ] ]);
        expect(dialog()).toBeNull();
    });

    it("closes at Escape in the field, then ends the edit, unless the host takes the key",
        async () => {
            const parent = document.createElement("div");
            const onKeyDown = vi.fn();
            parent.addEventListener("keydown", onKeyDown);
            const field = renderField({ value: "2026-12-17", hasDropdown: true }, parent);
            await field.open();
            field.type("12/20/2026");
            field.press("Escape");
            expect(dialog()).toBeNull();
            expect(field.text()).toBe("12/20/2026");
            field.press("Escape");
            expect(field.text()).toBe("12/17/2026");
            expect(onKeyDown).not.toHaveBeenCalled();
            field.press("Escape");
            expect(onKeyDown).toHaveBeenCalledTimes(1);

            // A host that prevents the key gets it while the popup is open.
            onKeyDown.mockClear();
            const taken = renderField({
                value: "2026-12-17", hasDropdown: true,
                inputProps: { onKeyDown: (e) => e.key === "Escape" && e.preventDefault() }
            }, parent);
            await taken.open();
            taken.press("Escape");
            expect(onKeyDown).toHaveBeenCalledTimes(1);
        });

    it("moves the focus to the field when the button opens the dropdown", async () => {
        const other = createInput();
        const field = renderField({ value: "2026-12-17", hasDropdown: true });
        act(() => other.focus());
        act(() => field.root().querySelector<HTMLElement>(".picker-input-button")?.click());
        await vi.waitFor(() => expect(dialog()).not.toBeNull());
        expect(document.activeElement).toBe(field.input);
    });

    it("keeps the edit when the window loses the focus", async () => {
        const field = renderField({ value: "2026-12-17", hasDropdown: true });
        await field.open();
        field.type("12/20/2026");
        const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
        act(() => {
            field.input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        });
        hasFocus.mockRestore();
        expect(field.onChange).not.toHaveBeenCalled();
        expect(dialog()).not.toBeNull();
    });

    it("waits with the picks of a time for Done, a day first or a time first", async () => {
        const field = renderField({ value: null, hasDropdown: true, hasTime: true });
        await field.open();
        field.clickDay("2026-12-20");
        expect(field.text()).toBe("12/20/2026");
        expect(field.onChange).not.toHaveBeenCalled();
        field.clickButton("done");
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-20T00:00" ] ]);
        expect(dialog()).toBeNull();

        const timeFirst = renderField({ value: null, hasDropdown: true, hasTime: true });
        await timeFirst.open();
        timeFirst.clickTime(".calendar-time-hours", 9);
        expect(timeFirst.text()).toBe("12/17/2026, 9:00 AM");
        expect(dayAt("2026-12-17")?.classList.contains("calendar-date-active")).toBe(true);
        timeFirst.clickDay("2026-12-20");
        expect(timeFirst.text()).toBe("12/20/2026, 9:00 AM");
        timeFirst.clickButton("done");
        expect(timeFirst.onChange.mock.calls).toEqual([ [ "2026-12-20T09:00" ] ]);

        // An optional time is picked once the hour and the minute have a value.
        const optional = renderField({
            value: "2026-12-17", hasDropdown: true, hasTime: true, isTimeRequired: false
        });
        await optional.open();
        optional.clickTime(".calendar-time-hours", 9);
        expect(optional.text()).toBe("12/17/2026");
        optional.clickTime(".calendar-time-minutes", 15);
        expect(optional.text()).toBe("12/17/2026, 9:15 AM");
        optional.clickButton("done");
        expect(optional.onChange.mock.calls).toEqual([ [ "2026-12-17T09:15" ] ]);
    });

    it("gives an hour picked alone today and the full hour, which Cancel takes back", async () => {
        const field = renderField({
            value: null, hasDropdown: true, hasTime: true, isTimeRequired: false
        });
        await field.open();
        field.clickTime(".calendar-time-hours", 9);
        // The minutes move to 00 once the hours stop.
        await vi.waitFor(() => expect(field.text()).toBe("12/17/2026, 9:00 AM"));
        field.clickButton("cancel");
        expect(field.text()).toBe("");
        expect(field.onChange).not.toHaveBeenCalled();

        await field.open();
        field.clickTime(".calendar-time-hours", 9);
        await vi.waitFor(() => expect(field.text()).toBe("12/17/2026, 9:00 AM"));
        field.clickButton("done");
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-17T09:00" ] ]);
    });

    it("takes the picks back at Cancel and at Escape, with no report", async () => {
        const field = renderField({ value: "2026-12-17T14:30", hasDropdown: true, hasTime: true });
        await field.open();
        field.clickDay("2026-12-20");
        field.clickButton("cancel");
        expect(field.text()).toBe("12/17/2026, 2:30 PM");
        expect(dialog()).toBeNull();
        await field.open();
        field.clickDay("2026-12-21");
        act(() => dayAt("2026-12-21")?.focus());
        act(() => {
            document.body.dispatchEvent(
                new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        });
        expect(field.text()).toBe("12/17/2026, 2:30 PM");
        expect(dialog()).toBeNull();
        expect(document.activeElement).toBe(field.input);
        expect(field.onChange).not.toHaveBeenCalled();
    });

    it("empties the field at No date, at once without a time and at Done with one", async () => {
        const isNoDatePressed = () => dialog()
            ?.querySelector("[data-picker-button='clear']")?.getAttribute("aria-pressed");
        const field = renderField({ value: "2026-12-17", hasDropdown: true });
        await field.open();
        expect(isNoDatePressed()).toBe("false");
        field.clickButton("clear");
        expect(field.onChange.mock.calls).toEqual([ [ null ] ]);
        expect(dialog()).toBeNull();
        await field.open();
        expect(isNoDatePressed()).toBe("true");
        field.press("F4");

        const timed = renderField({ value: "2026-12-17T14:30", hasDropdown: true, hasTime: true });
        await timed.open();
        timed.clickButton("clear");
        expect([ timed.text(), isNoDatePressed() ]).toEqual([ "", "true" ]);
        expect(timed.onChange).not.toHaveBeenCalled();
        timed.clickDay("2026-12-20");
        expect(isNoDatePressed()).toBe("false");
        timed.clickButton("cancel");
        expect(timed.text()).toBe("12/17/2026, 2:30 PM");
    });

    it("takes back only the picks since the dropdown opened or the user typed", async () => {
        const field = renderField({ value: "2026-12-17T14:30", hasDropdown: true, hasTime: true });
        await field.open();
        field.clickDay("2026-12-20");
        field.clickTime(".calendar-time-hours", 3);
        field.clickButton("cancel");
        expect(field.text()).toBe("12/17/2026, 2:30 PM");

        await field.open();
        field.clickTime(".calendar-time-hours", 4);
        field.clickButton("cancel");
        expect(field.text()).toBe("12/17/2026, 2:30 PM");

        await field.open();
        field.clickDay("2026-12-20");
        field.press("F4");
        await field.open();
        field.clickDay("2026-12-21");
        field.clickButton("cancel");
        expect(field.text()).toBe("12/20/2026, 2:30 PM");

        await field.open();
        field.clickDay("2026-12-22");
        field.type("12/23/2026 2:30 PM");
        field.clickDay("2026-12-24");
        field.clickButton("cancel");
        expect(field.text()).toBe("12/23/2026 2:30 PM");
        expect(field.onChange).not.toHaveBeenCalled();
    });

    it("reports once for a time, a day and the exit after them", async () => {
        const next = createInput();
        const field = renderField({ value: "2026-12-17T09:00", hasDropdown: true, hasTime: true });
        await field.open();
        field.clickTime(".calendar-time-hours", 10);
        field.clickDay("2026-12-18");
        const onFocus = vi.fn();
        field.input.addEventListener("focus", onFocus);
        field.leave(next);
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-18T10:00" ] ]);
        expect(dialog()).toBeNull();
        expect(onFocus).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(next);
    });

    it("closes at Escape while the picker loads, and keeps the key from a dialog", () => {
        const parent = document.createElement("div");
        const onKeyDown = vi.fn();
        parent.addEventListener("keydown", onKeyDown);
        const field = renderField({ value: "2026-12-17", hasDropdown: true }, parent);
        act(() => {
            for (const key of [ "F4", "Escape" ]) {
                field.input.dispatchEvent(new KeyboardEvent("keydown", {
                    key, bubbles: true, cancelable: true
                }));
            }
        });
        expect(onKeyDown).not.toHaveBeenCalled();
        expect(field.input.getAttribute("aria-expanded")).toBe("false");
    });

    it("keeps the edit at a press in the popup without a focus target", async () => {
        const next = createInput();
        const field = renderField({ value: "2026-12-17", hasDropdown: true });
        await field.open();
        field.type("12/20/2026");
        const popup = dialog() as HTMLElement;
        act(() => {
            popup.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            field.input.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
            popup.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        });
        expect(field.onChange).not.toHaveBeenCalled();
        expect(dialog()).not.toBeNull();
        pressOn(next);
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-20" ] ]);
        expect(dialog()).toBeNull();
    });

    it("commits once at a press outside after a preset with a pending time", async () => {
        const next = createInput();
        const field = renderField({ value: null, hasDropdown: true, hasTime: true });
        await field.open();
        field.type("12/17/2026 9:00 AM");
        field.clickButton("tomorrow");
        expect(field.text()).toBe("12/18/2026, 9:00 AM");
        pressOn(next);
        field.leave(next);
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-18T09:00" ] ]);
    });

    it("commits when the focus leaves from inside the popup", async () => {
        const next = createInput();
        const field = renderField({ value: "2026-12-17", hasDropdown: true });
        await field.open();
        field.type("12/20/2026");
        const day = dayAt("2026-12-20");
        act(() => day?.focus());
        expect(field.onChange).not.toHaveBeenCalled();
        act(() => {
            day?.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: next }));
        });
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-20" ] ]);
        expect(dialog()).toBeNull();
    });

    it("takes Tab and Shift+Tab from the ends of the popup back to the field", async () => {
        const field = renderField({ value: "2026-12-17", hasDropdown: true });
        await field.open();
        const first = dialog()?.querySelector<HTMLElement>(".calendar-header .calendar-btn");
        const last = dialog()?.querySelector<HTMLElement>("[data-picker-button][tabindex='0']");
        for (const [ stop, isShifted ] of [ [ last, false ], [ first, true ] ] as const) {
            act(() => stop?.focus());
            const tab = new KeyboardEvent("keydown", {
                key: "Tab", shiftKey: isShifted, bubbles: true, cancelable: true
            });
            act(() => { stop?.dispatchEvent(tab); });
            expect(tab.defaultPrevented).toBe(true);
            expect(document.activeElement).toBe(field.input);
        }
    });

    it("gives the picker the limits, and stays open with the mark when Done fails", async () => {
        const field = renderField({
            value: null, hasDropdown: true, hasTime: true, minDate: "2026-12-17T14:30"
        });
        await field.open();
        expect(dayAt("2026-12-16")?.getAttribute("aria-disabled")).toBe("true");
        expect(dayAt("2026-12-17")?.getAttribute("aria-disabled")).toBeNull();
        field.type("12/17/2026 9:00 AM");
        field.clickButton("done");
        expect(dialog()).not.toBeNull();
        expect(field.message()).toBe("date_input.before_min 12/17/2026, 2:30 PM");
        expect(field.onChange).not.toHaveBeenCalled();
    });

    it("offers the first allowed time of a day from the grid and Today", async () => {
        const limit = { minDate: "2026-12-17T14:30", hasDropdown: true, hasTime: true };
        const grid = renderField({ value: null, ...limit });
        await grid.open();
        grid.clickDay("2026-12-17");
        expect(shownTime()).toBe("2:30 PM");
        grid.clickButton("done");
        expect(grid.onChange.mock.calls).toEqual([ [ "2026-12-17T14:30" ] ]);

        const today = renderField({ value: "2026-12-20T09:00", ...limit });
        await today.open();
        today.clickButton("today");
        expect(today.text()).toBe("12/17/2026, 2:30 PM");

        // An optional time picked minute first moves into the limits with the hour.
        const optional = renderField({ value: "2026-12-17", ...limit, isTimeRequired: false });
        await optional.open();
        expect(shownTime()).toBe("calendar.time_picker.not_set:calendar.time_picker.not_set PM");
        optional.clickTime(".calendar-time-minutes", 15);
        optional.clickTime(".calendar-time-hours", 2);
        expect(optional.text()).toBe("12/17/2026, 2:30 PM");
    });
});

describe("DateInput, mobile", () => {
    beforeEach(() => {
        window.glob.device = "mobile";
    });

    afterEach(() => {
        window.glob.device = "desktop";
        vi.restoreAllMocks();
    });

    it("shows the field of the desktop layout, which takes no typing", () => {
        for (const hasDropdown of [ true, false ]) {
            const props = { hasDropdown, hasClearButton: true, id: "due", value: "2026-12-17" };
            const field = renderField(props);
            expect([ field.input.readOnly, field.input.id, field.text() ])
                .toEqual([ true, "due", "12/17/2026" ]);
            const parts = () => [ ".picker-input-clear", ".picker-input-button" ]
                .map((part) => !!field.root().querySelector(part));
            expect(parts()).toEqual([ true, hasDropdown ]);
            const { placeholder } = renderField({ ...props, value: null }).input;

            window.glob.device = "desktop";
            const onDesktop = renderField({ ...props, value: null }).input;
            expect([ onDesktop.readOnly, onDesktop.placeholder ]).toEqual([ false, placeholder ]);
            window.glob.device = "mobile";
        }
    });

    it("opens at a tap, also at one on the field that kept the focus", async () => {
        const field = renderField({ value: "2026-12-17", hasDropdown: true });
        await field.open();
        // Back in the field, which opens nothing.
        act(() => {
            dialog()?.dispatchEvent(new KeyboardEvent("keydown", {
                key: "Escape", bubbles: true, cancelable: true
            }));
        });
        expect(dialog()).toBeNull();
        expect(document.activeElement).toBe(field.input);
        act(() => field.input.click());
        expect(dialog()).not.toBeNull();
    });

    it("commits and closes at a pick without a time", async () => {
        const field = renderField({ value: null, hasDropdown: true });
        await field.open();
        field.clickDay("2026-12-20");
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-20" ] ]);
        expect(dialog()).toBeNull();
    });

    it("reports once at Done, and nothing at Cancel or a tap on the dimmed page", async () => {
        const field = renderField({ value: "2026-12-17T14:30", hasDropdown: true, hasTime: true });
        await field.open();
        field.clickDay("2026-12-20");
        field.clickButton("cancel");
        await field.open();
        field.clickDay("2026-12-21");
        pressOn(document.body);
        act(() => { field.root().dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
        expect(field.onChange).not.toHaveBeenCalled();
        await field.open();
        field.clickDay("2026-12-22");
        field.clickButton("done");
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-22T14:30" ] ]);
    });

    it("confirms the one allowed minute at Done, and nothing at Cancel", async () => {
        const limits = { minDate: "2026-12-17T00:00", maxDate: "2026-12-17T00:00" };
        const field = renderField({ value: null, hasDropdown: true, hasTime: true, ...limits });
        await field.open();
        field.clickDay("2026-12-17");
        field.clickButton("done");
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-17T00:00" ] ]);

        const canceled = renderField({ value: null, hasDropdown: true, hasTime: true, ...limits });
        await canceled.open();
        canceled.clickDay("2026-12-17");
        canceled.clickButton("cancel");
        expect(canceled.onChange).not.toHaveBeenCalled();
    });

    it("shows the calendar and the time apart while the screen is narrow", async () => {
        const setNarrow = narrowScreen();
        const field = renderField({ value: "2026-12-17T14:30", hasDropdown: true, hasTime: true });
        await field.open();
        expect(segments()).toEqual([ "12/17/2026 *", "2:30 PM" ]);
        field.clickDay("2026-12-20");
        expect(segments()).toEqual([ "12/20/2026", "2:30 PM *" ]);
        field.clickTime(".calendar-time-minutes", 45);
        field.clickButton("done");
        expect(field.onChange.mock.calls).toEqual([ [ "2026-12-20T14:45" ] ]);

        await field.open();
        setNarrow(false);
        expect(segments()).toEqual([]);
        expect(dialog()?.querySelector(".calendar-has-time")).not.toBeNull();
    });

    it("keeps the time beside the days on a desktop as narrow", async () => {
        window.glob.device = "desktop";
        narrowScreen();
        const field = renderField({ value: "2026-12-17T14:30", hasDropdown: true, hasTime: true });
        await field.open();
        expect(segments()).toEqual([]);
        expect(dialog()?.querySelector(".calendar-has-time")).not.toBeNull();
    });

    it("marks the field at a failed commit, and focuses it", () => {
        const field = renderField({ value: null, hasDropdown: true, isRequired: true });
        expect(field.commit()).toEqual({ isValid: false });
        expect(field.root().classList.contains("is-invalid")).toBe(true);
        expect(field.message()).toBe("date_input.date_required");
        act(() => field.handle.focus());
        expect(document.activeElement).toBe(field.input);
    });

    it("activates an external field at a tap, and opens nothing", () => {
        const onActivate = vi.fn();
        const field = renderField({ value: "2026-12-17", onActivate });
        act(() => {
            field.input.focus();
            field.input.click();
        });
        expect(onActivate).toHaveBeenCalledTimes(1);
        expect(dialog()).toBeNull();
    });
});

/** The open dialog of a dropdown, without the copy that a closing popup leaves. */
function dialog() {
    return document.querySelector<HTMLElement>(".picker-input-dialog[id]");
}

function dayAt(date: string) {
    return dialog()?.querySelector<HTMLElement>(`[data-calendar-date="${date}"]`);
}

function focusedDay() {
    return document.activeElement?.getAttribute("data-calendar-date");
}

function markedDay() {
    return dialog()?.querySelector("[data-calendar-date][aria-pressed='true']")
        ?.getAttribute("data-calendar-date");
}

/** The days of the open dialog that mark the start, the inside and the end of a range. */
function rangeMarks() {
    const days = (className: string) => [ ...dialog()?.querySelectorAll(`.${className}`) ?? [] ]
        .filter((day) => !day.closest("[inert]"))
        .map((day) => day.getAttribute("data-calendar-date"));
    return {
        start: days("calendar-date-range-start"),
        inRange: days("calendar-date-in-range"),
        end: days("calendar-date-range-end")
    };
}

/** The segments that switch between the calendar and the time, the pressed one with a `*`. */
function segments() {
    return [ ...dialog()?.querySelectorAll(".date-picker-parts > .btn") ?? [] ].map((segment) => {
        const text = segment.textContent?.trim().replace(/\s/g, " ");
        return segment.getAttribute("aria-pressed") === "true" ? `${text} *` : text;
    });
}

/**
 * Makes the screen as narrow as `NARROW_LAYOUT`, and returns a function that makes it narrow or
 * wide.
 */
function narrowScreen() {
    const listeners = new Set<() => void>();
    let isNarrow = true;
    const matchMedia = window.matchMedia.bind(window);
    vi.spyOn(window, "matchMedia").mockImplementation((media) => {
        if (media !== NARROW_LAYOUT) return matchMedia(media);
        return {
            get matches() {
                return isNarrow;
            },
            media,
            addEventListener: (_: string, listener: () => void) => listeners.add(listener),
            removeEventListener: (_: string, listener: () => void) => {
                listeners.delete(listener);
            }
        } as unknown as MediaQueryList;
    });
    return (narrow: boolean) => act(() => {
        isNarrow = narrow;
        for (const listener of listeners) listener();
    });
}

/** The time that the columns of the dialog show, as `2:30 PM`. */
function shownTime() {
    const texts = [ ...dialog()?.querySelectorAll(".calendar-time [role='spinbutton']") ?? [] ]
        .map((column) => column.getAttribute("aria-valuetext"));
    return `${texts[0]}:${texts[1]} ${texts[2]}`;
}

function createInput() {
    const input = document.createElement("input");
    document.body.appendChild(input);
    return input;
}

/** A pointer press on `target`, from its start to its click. */
function pressOn(target: HTMLElement) {
    act(() => {
        target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
        target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
}

/**
 * Renders a field with `hasDropdown={false}` in a host that keeps its value, in `parent` when
 * one is given.
 */
function renderField(props: Partial<DateInputProps>, parent?: HTMLElement) {
    const onChange = vi.fn();
    const onDraftChange = vi.fn();
    const onCheck = vi.fn();
    const handle: { current: DateInputHandle | null } = { current: null };
    let setHostValue: (value: string | null | undefined) => void = () => {};
    let setHostProps: (props: Partial<DateInputProps>) => void = () => {};

    function Host() {
        const [ value, setValue ] = useState(props.value);
        const [ extra, setExtra ] = useState<Partial<DateInputProps>>({});
        setHostValue = setValue;
        setHostProps = setExtra;
        return (
            <DateInput
                hasDropdown={false} {...props} {...extra} value={value} dateInputRef={handle}
                onChange={(next) => {
                    onChange(next);
                    setValue(next);
                }}
                onDraftChange={onDraftChange} onCheck={onCheck}
            />
        );
    }

    let container: HTMLElement | undefined;
    act(() => {
        container = renderInto(<Host />);
    });
    if (parent) {
        document.body.appendChild(parent);
        parent.appendChild(container as HTMLElement);
    }
    const root = () => container?.querySelector(".date-input") as HTMLElement;
    const input = root().querySelector("input") as HTMLInputElement;

    return {
        input,
        onChange,
        onDraftChange,
        onCheck,
        get handle() {
            if (!handle.current) throw new Error("The field has no handle.");
            return handle.current;
        },
        root,
        // US English puts a narrow no-break space before AM and PM.
        text: () => input.value.replace(/\s/g, " "),
        message: () => root().querySelector(".picker-input-message")?.textContent
            ?.replace(/\s/g, " "),
        messageId: () => root().querySelector(".picker-input-message")?.id ?? "",
        lastDraft: () => onDraftChange.mock.calls.at(-1)?.[0] as DateInputDraft | undefined,
        type(text: string) {
            act(() => {
                input.value = text;
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });
        },
        /** Commits through the handle and draws the result. */
        commit() {
            let result: DateInputCommit | undefined;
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
        clickDay: (date: string) => act(() => dayAt(date)?.click()),
        clickButton: (key: string) => act(() => {
            dialog()?.querySelector<HTMLElement>(`[data-picker-button="${key}"]`)?.click();
        }),
        /** Clicks the value at `index` of a time column of the dialog. */
        clickTime: (column: string, index: number) => act(() => {
            dialog()?.querySelector<HTMLElement>(`${column} [data-picker-offset="${index}"]`)
                ?.click();
        }),
        /** Moves the focus from the text field to `next`, outside the field. */
        leave(next: HTMLElement) {
            act(() => next.focus());
        },
        setValue(value: string | null) {
            act(() => setHostValue(value));
        },
        setProps(next: Partial<DateInputProps>) {
            act(() => setHostProps(next));
        }
    };
}

function draft(date: string | undefined, time: string | undefined) {
    return { date, time };
}
