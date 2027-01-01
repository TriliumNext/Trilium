import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import options from "../../../services/options";
import { renderInto } from "../../../test/render";
import { Card } from "../../react/Card";
import RecurrenceCardSection from "./RecurrenceCardSection";

vi.mock("../../../services/i18n", () => ({
    t: (key: string) => key
}));

beforeEach(() => {
    options.set("formattingLocale", "en");
    options.set("firstDayOfWeek", "1");
});

const REPEATS = "calendar.recurrence.repeats";
const REPEAT_EVERY = "calendar.recurrence.repeat_every";
const ON_DAYS = "calendar.recurrence.on_days";
const ENDS = "calendar.recurrence.ends";
const RULE = "calendar.recurrence.custom_rule";
const FREQUENCIES = [ "none", "DAILY", "WEEKLY", "MONTHLY", "YEARLY" ];

describe("RecurrenceCardSection", () => {
    it("offers the frequencies in a list bound to Repeats, with no rows under it for none",
        async () => {
            const { container } = await renderSection(null);
            const frequency = listOf(container, REPEATS);
            expect(optionsOf(frequency)).toEqual(FREQUENCIES);
            expectLabelFor(container, REPEATS, frequency);
            expect(describeRows(container)).toEqual([ REPEATS ]);
        });

    it("nests the fields of a rule under Repeats, with the days for a weekly rule only",
        async () => {
            const { container, onChange } = await renderSection(null);
            await choose(listOf(container, REPEATS), "WEEKLY");
            expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=WEEKLY");
            expect(describeRows(container)).toEqual(
                [ REPEATS, `> ${REPEAT_EVERY}`, `> ${ON_DAYS}`, `> ${ENDS}` ]);
            // The interval and the end stay beside their label on a narrow card, and the days take
            // the line under it.
            expect([ REPEAT_EVERY, ON_DAYS, ENDS ].map((title) =>
                layoutOf(rowTitled(container, title)))).toEqual([ "inline", "stacked", "inline" ]);

            const interval = boxOf(container, REPEAT_EVERY);
            expectLabelFor(container, REPEAT_EVERY, interval);
            expect(interval.closest(".tn-number-unit-pair")?.textContent)
                .toBe("calendar.recurrence.unit_weeks");
            const days = [ ...rowTitled(container, ON_DAYS).querySelectorAll("button") ];
            expect(days.map((day) => day.textContent)).toEqual([
                "calendar.mon", "calendar.tue", "calendar.wed", "calendar.thu", "calendar.fri",
                "calendar.sat", "calendar.sun"
            ]);
            await click(days[4]);
            await click(days[0]);
            expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=WEEKLY;BYDAY=MO,FR");
            await click(days[0]);
            expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=WEEKLY;BYDAY=FR");
            expect(rowTitled(container, ON_DAYS).querySelector("button[aria-pressed='true']")
                ?.textContent).toBe("calendar.fri");
            await choose(boxOf(container, REPEAT_EVERY), "2");
            expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=FR");

            // Another frequency keeps the interval, and leaves the days out with their row.
            await choose(listOf(container, REPEATS), "DAILY");
            expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=DAILY;INTERVAL=2");
            expect(describeRows(container)).toEqual([ REPEATS, `> ${REPEAT_EVERY}`, `> ${ENDS}` ]);
            expect(boxOf(container, REPEAT_EVERY).closest(".tn-number-unit-pair")?.textContent)
                .toBe("calendar.recurrence.unit_days");
            await choose(listOf(container, REPEATS), "WEEKLY");
            expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=WEEKLY;INTERVAL=2");
            expect(rowTitled(container, ON_DAYS).querySelector("button[aria-pressed='true']"))
                .toBeNull();

            await choose(listOf(container, REPEATS), "none");
            expect(onChange).toHaveBeenLastCalledWith(null);
            expect(describeRows(container)).toEqual([ REPEATS ]);
        });

    it("keeps the list of the end and its date or number in one row", async () => {
        const { container, onChange } = await renderSection("RRULE:FREQ=DAILY;COUNT=5");
        const ends = listOf(container, ENDS);
        expectLabelFor(container, ENDS, ends);
        expect(optionsOf(ends)).toEqual([ "never", "until", "count" ]);
        expect(boxOf(container, ENDS).value).toBe("5");

        // A date comes after the choice: until then, the rule has no end, and the field stays.
        await choose(ends, "until");
        expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=DAILY");
        const date = rowTitled(container, ENDS)
            .querySelector<HTMLInputElement>(".date-input input");
        if (!date) throw new Error("No field of the end date.");
        expect(date.closest(".calendar-recurrence-ends")).toBe(ends.parentElement);
        await commitText(date, "07/15/2026");
        expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=DAILY;UNTIL=20260715T235959");

        await choose(ends, "count");
        expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=DAILY;COUNT=10");
        const count = boxOf(container, ENDS);
        expect(count.closest(".calendar-recurrence-ends")).toBe(ends.parentElement);
        await choose(count, "3");
        expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=DAILY;COUNT=3");
        // Another frequency keeps the end.
        await choose(listOf(container, REPEATS), "MONTHLY");
        expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=MONTHLY;COUNT=3");

        await choose(listOf(container, ENDS), "never");
        expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=MONTHLY");
        expect(rowTitled(container, ENDS).querySelectorAll("input")).toHaveLength(0);
    });

    it("writes nothing for the choice already made, and one for a number that is none",
        async () => {
        const { container, onChange } = await renderSection("RRULE:FREQ=DAILY;INTERVAL=3;COUNT=5");
        await choose(listOf(container, REPEATS), "DAILY");
        await choose(listOf(container, ENDS), "count");
        expect(onChange).not.toHaveBeenCalled();

        await choose(boxOf(container, ENDS), "");
        expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=DAILY;INTERVAL=3;COUNT=1");
        await choose(boxOf(container, REPEAT_EVERY), "0");
        expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=DAILY;COUNT=1");
    });

    it("shows a custom rule as its text, which an edit can bring back to the fields", async () => {
        const { container, onChange } = await renderSection("RRULE:FREQ=MONTHLY;BYMONTHDAY=15");
        expect(optionsOf(listOf(container, REPEATS))).toEqual([ ...FREQUENCIES, "custom" ]);
        expect(describeRows(container)).toEqual([ REPEATS, `> ${RULE}` ]);
        expect(layoutOf(rowTitled(container, RULE))).toBe("stacked");
        expect(rowTitled(container, RULE).querySelector(".tn-card-option-description")
            ?.textContent).toBe("calendar.recurrence.custom_hint");
        const text = boxOf(container, RULE);
        expectLabelFor(container, RULE, text);
        expect(text.value).toBe("RRULE:FREQ=MONTHLY;BYMONTHDAY=15");

        await act(async () => {
            text.value = "RRULE:FREQ=MONTHLY";
            text.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
        });
        expect(onChange).toHaveBeenLastCalledWith("RRULE:FREQ=MONTHLY");
        expect(optionsOf(listOf(container, REPEATS))).toEqual(FREQUENCIES);
        expect(describeRows(container)).toEqual([ REPEATS, `> ${REPEAT_EVERY}`, `> ${ENDS}` ]);
    });

    it("follows a rule that changes outside, and shows its error after the list", async () => {
        const { container, setValue } = await renderSection(
            "RRULE:FREQ=WEEKLY", "reminder_dialog.unsupported_rule");
        expect(rowTitled(container, REPEATS).querySelector(".form-field-error")?.textContent)
            .toBe("reminder_dialog.unsupported_rule");

        await act(async () => setValue("RRULE:FREQ=YEARLY;COUNT=2"));
        expect(describeRows(container)).toEqual([ REPEATS, `> ${REPEAT_EVERY}`, `> ${ENDS}` ]);
        expect(boxOf(container, ENDS).value).toBe("2");
        await act(async () => setValue(null));
        expect(describeRows(container)).toEqual([ REPEATS ]);
    });
});

/** Renders the section in a card, in a host that keeps the rule that the section writes. */
async function renderSection(initial: string | null, error?: string) {
    const onChange = vi.fn();
    let setValue: (value: string | null) => void = () => {};
    function Host() {
        const [ value, setHostValue ] = useState(initial);
        setValue = setHostValue;
        return (
            <Card>
                <RecurrenceCardSection
                    value={value}
                    error={error}
                    onChange={(next) => {
                        onChange(next);
                        setHostValue(next);
                    }}
                />
            </Card>
        );
    }
    let container: HTMLElement | undefined;
    await act(async () => {
        container = renderInto(<Host />);
    });
    if (!container) throw new Error("The section was not rendered.");
    return { container, onChange, setValue: (value: string | null) => setValue(value) };
}

/** The titles of the rows in their order, each nested row after "> ". */
function describeRows(container: HTMLElement) {
    return [ ...container.querySelectorAll(".tn-card-option") ].map((row) => {
        const title = row.querySelector(".tn-card-option-title")?.textContent ?? "";
        return row.classList.contains("tn-card-section-nested") ? `> ${title}` : title;
    });
}

function rowTitled(container: HTMLElement, title: string) {
    const row = [ ...container.querySelectorAll(".tn-card-option") ].find((candidate) =>
        candidate.querySelector(".tn-card-option-title")?.textContent === title);
    if (!row) throw new Error(`No row is titled ${title}.`);
    return row;
}

/** Checks that the label of the row `title` names `control`. */
function expectLabelFor(container: HTMLElement, title: string, control: HTMLElement) {
    const label = rowTitled(container, title).querySelector("label");
    expect(label?.htmlFor, title).not.toBe("");
    expect(label?.htmlFor, title).toBe(control.id);
}

function listOf(container: HTMLElement, title: string) {
    const list = rowTitled(container, title).querySelector("select");
    if (!list) throw new Error(`The row ${title} has no list.`);
    return list;
}

function boxOf(container: HTMLElement, title: string) {
    const box = rowTitled(container, title).querySelector<HTMLInputElement>("input");
    if (!box) throw new Error(`The row ${title} has no text box.`);
    return box;
}

function optionsOf(list: HTMLSelectElement) {
    return [ ...list.options ].map((option) => option.value);
}

/**
 * Where a row puts its control: `stacked` under its label everywhere, `wide` under it on a narrow
 * card, and `inline` beside it.
 */
function layoutOf(row: Element) {
    if (row.classList.contains("tn-card-option-stacked")) {
        return "stacked";
    }
    return row.classList.contains("tn-card-option-wide") ? "wide" : "inline";
}

async function click(element: Element | undefined) {
    if (!element) throw new Error("Nothing to click.");
    await act(async () => {
        element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
}

/** Sets the value of a list or of a number box, as a pick or a step of its spinner does. */
async function choose(field: HTMLSelectElement | HTMLInputElement, value: string) {
    await act(async () => {
        field.value = value;
        field.dispatchEvent(new Event("change", { bubbles: true }));
    });
}

/** Types `text` into a date field and commits it with Enter. */
async function commitText(field: HTMLInputElement, text: string) {
    await act(async () => {
        field.value = text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new KeyboardEvent("keydown", {
            key: "Enter", bubbles: true, cancelable: true
        }));
    });
}
