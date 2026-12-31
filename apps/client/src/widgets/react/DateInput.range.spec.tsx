import type { TargetedFocusEvent, TargetedKeyboardEvent } from "preact";
import { useRef, useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../services/i18n", async (importOriginal) => ({
    ...await importOriginal<typeof import("../../services/i18n")>(),
    t: (key: string, values?: Record<string, unknown>) =>
        [ key, ...Object.values(values ?? {}) ].join(" ")
}));

import options from "../../services/options";
import { renderInto } from "../../test/render";
import {
    type DateInputDraft, getDateValueLimits, narrowLimits, splitDateValue
} from "../../utils/date_text";
import DateInput, { type DateInputCommit, type DateInputHandle } from "./DateInput";
import DatePicker from "./DatePicker";
import { isInsideOrOwned, usePressOutside } from "./open_popups";

beforeEach(() => {
    vi.useFakeTimers({ toFake: [ "Date" ], now: new Date(2026, 11, 17, 10) });
    options.set("formattingLocale", "en");
    options.set("locale", "en");
    options.set("firstDayOfWeek", "1");
});

afterEach(() => {
    vi.useRealTimers();
});

describe("DateInput, two fields and one calendar", () => {
    it("picks the day of the other end with the time moved into the range, in one draft", () => {
        const range = renderRange({ start: "2026-10-14T14:30", end: "2026-10-20T10:00" });
        range.activate(range.endInput);
        range.onDraft.mockClear();
        range.clickDay("2026-10-14");
        expect(range.text(range.endInput)).toBe("10/14/2026, 2:30 PM");
        expect(range.onDraft.mock.calls).toEqual([ [ "end", draft("2026-10-14", "14:30") ] ]);
        expect(range.shownTime()).toBe("2:30 PM");
    });

    it("replaces the date of a typed edit with a clicked day", () => {
        const range = renderRange({ start: null, end: null });
        range.activate(range.startInput);
        range.type(range.startInput, "12/17/2026 9:00 AM");
        range.clickDay("2026-12-18");
        expect(range.text(range.startInput)).toBe("12/18/2026, 9:00 AM");
        expect(range.onChange).not.toHaveBeenCalled();
    });

    it("sends the move of a column to the field whose column moved", () => {
        const range = renderRange({ start: "2026-12-17T09:00", end: "2026-12-18T09:00" });
        range.activate(range.startInput);
        range.clickTime(".calendar-time-hours", 10);
        range.activate(range.endInput);
        expect(range.text(range.startInput)).toBe("12/17/2026, 10:00 AM");
        expect(range.text(range.endInput)).toBe("12/18/2026, 9:00 AM");
    });

    it("commits both fields and reports the range once at Enter in a valid range", () => {
        const range = renderRange({ start: null, end: null });
        range.type(range.startInput, "12/17/2026 9:00 AM");
        range.type(range.endInput, "12/18/2026 3:00 PM");
        range.enter(range.endInput);
        expect(range.onFieldChange.mock.calls).toEqual([
            [ "start", "2026-12-17T09:00" ], [ "end", "2026-12-18T15:00" ]
        ]);
        expect(range.onChange.mock.calls)
            .toEqual([ [ { start: "2026-12-17T09:00", end: "2026-12-18T15:00" } ] ]);
        expect(range.text(range.startInput)).toBe("12/17/2026, 9:00 AM");
    });

    it("rejects a reversed range: no report, both edits stay, and the end names the start", () => {
        const range = renderRange({ start: "2026-12-10T08:00", end: "2026-12-11T08:00" });
        range.type(range.startInput, "12/17/2026 2:30 PM");
        range.type(range.endInput, "12/16/2026 3:00 PM");
        range.enter(range.endInput);
        range.enter(range.startInput);
        expect(range.onFieldChange).not.toHaveBeenCalled();
        expect(range.onChange).not.toHaveBeenCalled();
        expect(range.text(range.startInput)).toBe("12/17/2026 2:30 PM");
        expect(range.message(range.endInput)).toBe("date_input.before_min 12/17/2026, 2:30 PM");
        range.cancel();
        expect(range.text(range.startInput)).toBe("12/10/2026, 8:00 AM");
        expect(range.text(range.endInput)).toBe("12/11/2026, 8:00 AM");
    });

    it("commits once at the first exit after the start and the end were typed", () => {
        const range = renderRange({ start: "2026-12-20T14:30", end: null });
        range.activate(range.startInput);
        range.type(range.startInput, "12/17/2026 2:30 PM");
        range.type(range.endInput, "12/18/2026 3:00 PM");
        act(() => {
            range.endInput.dispatchEvent(new FocusEvent("focusout", {
                bubbles: true, relatedTarget: document.body
            }));
        });
        expect(range.onChange.mock.calls)
            .toEqual([ [ { start: "2026-12-17T14:30", end: "2026-12-18T15:00" } ] ]);

        const applied = renderRange({ start: "2026-12-20T14:30", end: null });
        applied.type(applied.startInput, "12/17/2026 2:30 PM");
        applied.type(applied.endInput, "12/18/2026 3:00 PM");
        applied.apply();
        expect(applied.onChange).toHaveBeenCalledTimes(1);
    });

    it("confirms one allowed minute in each field, one Apply after the other", () => {
        const limits = {
            startLimits: { min: "2026-12-17T09:00", max: "2026-12-17T09:00" },
            endLimits: { min: "2026-12-18T17:00", max: "2026-12-18T17:00" }
        };
        const range = renderRange({ start: null, end: null, ...limits });
        range.type(range.startInput, "12/17/2026");
        range.type(range.endInput, "12/18/2026");
        range.activate(range.endInput);
        range.apply();
        expect(range.text(range.endInput)).toBe("12/18/2026, 5:00 PM");
        expect(range.message(range.startInput))
            .toBe("date_input.time_required 12/17/2026, 2:30 PM");
        expect(document.activeElement).toBe(range.startInput);
        expect(range.onChange).not.toHaveBeenCalled();
        range.apply();
        expect(range.onChange.mock.calls)
            .toEqual([ [ { start: "2026-12-17T09:00", end: "2026-12-18T17:00" } ] ]);

        const canceled = renderRange({ start: null, end: null, ...limits });
        canceled.type(canceled.startInput, "12/17/2026");
        canceled.type(canceled.endInput, "12/18/2026");
        canceled.activate(canceled.endInput);
        canceled.apply();
        canceled.cancel();
        expect(canceled.text(canceled.startInput)).toBe("");
        expect(canceled.text(canceled.endInput)).toBe("");
        expect(canceled.onChange).not.toHaveBeenCalled();
    });

    it("shows the time of the start on its day for an end without one, and confirms it", () => {
        const range = renderRange({ start: null, end: null });
        range.type(range.startInput, "12/17/2026 2:30 PM");
        range.type(range.endInput, "12/17/2026");
        range.activate(range.endInput);
        expect(range.shownTime()).toBe("2:30 PM");
        range.apply();
        expect(range.onChange.mock.calls)
            .toEqual([ [ { start: "2026-12-17T14:30", end: "2026-12-17T14:30" } ] ]);
    });

    it("limits only the day by an end whose required time is missing", () => {
        const range = renderRange({ start: "2026-12-16T09:00", end: null });
        range.type(range.endInput, "12/17/2026");
        range.activate(range.startInput);
        range.clickDay("2026-12-17");
        expect(range.text(range.startInput)).toBe("12/17/2026, 9:00 AM");
        range.activate(range.endInput);
        expect(range.shownTime()).toBe("9:00 AM");
        range.clickTime(".calendar-time-period", 1);
        expect(range.text(range.endInput)).toBe("12/17/2026, 9:00 PM");
        range.apply();
        expect(range.onChange.mock.calls)
            .toEqual([ [ { start: "2026-12-17T09:00", end: "2026-12-17T21:00" } ] ]);
    });

    it("previews the time of the start for an end picked on its day, until Apply", () => {
        const range = renderRange({ start: "2026-12-17T14:30", end: null });
        range.type(range.endInput, "12/18/2026");
        range.activate(range.endInput);
        range.onDraft.mockClear();
        range.clickDay("2026-12-17");
        expect(range.text(range.endInput)).toBe("12/17/2026");
        expect(range.onDraft.mock.calls).toEqual([ [ "end", draft("2026-12-17", undefined) ] ]);
        expect(range.shownTime()).toBe("2:30 PM");
        range.pressOutside();
        expect(range.onChange).not.toHaveBeenCalled();
        expect(range.message(range.endInput)).toBe("date_input.time_required 12/17/2026, 2:30 PM");
        range.apply();
        expect(range.onChange.mock.calls)
            .toEqual([ [ { start: "2026-12-17T14:30", end: "2026-12-17T14:30" } ] ]);

        const midnight = renderRange({ start: "2026-12-17T00:00", end: "2026-12-20T10:00" });
        midnight.type(midnight.endInput, "12/18/2026");
        midnight.activate(midnight.endInput);
        midnight.clickDay("2026-12-17");
        expect(midnight.shownTime()).toBe("12:00 AM");
        midnight.cancel();
        expect(midnight.text(midnight.startInput)).toBe("12/17/2026, 12:00 AM");
        expect(midnight.text(midnight.endInput)).toBe("12/20/2026, 10:00 AM");
    });

    it("drops the mark of the end once the start is corrected, and lets a form submit", () => {
        const form = document.createElement("form");
        const onSubmit = vi.fn((e: Event) => e.preventDefault());
        form.addEventListener("submit", onSubmit);
        const range = renderRange({ start: null, end: null }, form);
        range.type(range.startInput, "12/17/2026 9:00 AM");
        range.type(range.endInput, "12/16/2026 9:00 AM");
        range.enter(range.endInput);
        expect(range.message(range.endInput)).toBe("date_input.before_min 12/17/2026, 9:00 AM");
        range.type(range.startInput, "12/15/2026 9:00 AM");
        expect(range.message(range.endInput)).toBeUndefined();
        act(() => form.requestSubmit());
        expect(onSubmit).toHaveBeenCalledTimes(1);

        range.type(range.endInput, "12/40/2026");
        range.enter(range.endInput);
        act(() => form.requestSubmit());
        expect(onSubmit).toHaveBeenCalledTimes(1);
        expect(range.message(range.endInput)).toBe("date_input.invalid 12/17/2026, 2:30 PM");
    });

    it("commits once for a press on the padding of the calendar, then a click outside", () => {
        const range = renderRange({ start: null, end: null });
        range.activate(range.startInput);
        range.type(range.startInput, "12/17/2026 9:00 AM");
        range.type(range.endInput, "12/18/2026 9:00 AM");
        const picker = range.root.querySelector(".date-picker") as HTMLElement;
        act(() => {
            picker.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
            range.startInput.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
            picker.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
        });
        expect(range.onChange).not.toHaveBeenCalled();
        range.pressOutside();
        expect(range.onChange).toHaveBeenCalledTimes(1);
    });

    it("reports a preset pick once, at the exit after it", () => {
        const range = renderRange({ start: "2026-12-10T08:00", end: "2026-12-30T08:00" });
        range.activate(range.startInput);
        range.type(range.startInput, "12/11/2026 8:00 AM");
        const tomorrow = range.root.querySelector<HTMLElement>("[data-picker-button='tomorrow']");
        act(() => {
            tomorrow?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            tomorrow?.click();
        });
        expect(range.text(range.startInput)).toBe("12/18/2026, 8:00 AM");
        expect(range.onChange).not.toHaveBeenCalled();
        range.pressOutside();
        expect(range.onChange.mock.calls)
            .toEqual([ [ { start: "2026-12-18T08:00", end: "2026-12-30T08:00" } ] ]);
    });
});

interface DateRangeInputProps {
    start: string | null;
    end: string | null;
    onChange(range: { start: string | null, end: string | null }): void;
    /** The limits of the start, and of the end, which the start also narrows. */
    startLimits?: { min?: string, max?: string };
    endLimits?: { min?: string, max?: string };
    onFieldChange?(name: "start" | "end", value: string | null): void;
    onDraft?(name: "start" | "end", draft: DateInputDraft): void;
}

/**
 * The sketch of section 3.13 of the plan: two fields and one calendar, with the Apply and Cancel
 * buttons that its cases use.
 */
function DateRangeInput(props: DateRangeInputProps) {
    const {
        start, end, onChange, startLimits = {}, endLimits = {}, onFieldChange, onDraft
    } = props;
    const [ range, setRange ] = useState({ start, end });
    const [ active, setActive ] = useState<"start" | "end">("start");
    const rootRef = useRef<HTMLDivElement>(null);
    const startField = useRef<DateInputHandle>(null);
    const endField = useRef<DateInputHandle>(null);
    const [ startDraft, setStartDraft ] = useState(() => splitDateValue(start));
    const [ endDraft, setEndDraft ] = useState(() => splitDateValue(end));
    const [ startCheck, setStartCheck ] = useState<DateInputCommit>({ isValid: false });
    const [ endCheck, setEndCheck ] = useState<DateInputCommit>({ isValid: false });
    const field = active === "start" ? startField : endField;
    const draft = active === "start" ? startDraft : endDraft;
    // The calendar shows the draft of the active field, and the other field as it would commit.
    const shownStart = active === "start" ? startDraft : toRangeBound(startCheck);
    const shownEnd = active === "end" ? endDraft : toRangeBound(endCheck);
    const startValue = startCheck.isValid ? startCheck.value : null;
    const endMinDate = narrowLimits(getDateValueLimits(endLimits.min, endLimits.max),
        { min: startValue }).min;
    const limits = active === "start" ? startLimits : { min: endMinDate, max: endLimits.max };
    usePressOutside(rootRef, commitRange);

    /** Commits both fields and reports the range, or marks the fields that fail. */
    function commitRange() {
        const startResult = startField.current?.check();
        const endResult = endField.current?.check();
        if (!startResult?.isValid || !endResult?.isValid) {
            if (!startResult?.isValid) startField.current?.commit();
            if (!endResult?.isValid) endField.current?.commit();
            return startResult?.isValid ? "end" : "start";
        }
        // A start that changed in this handler reaches the `minDate` of the end after a render.
        if (startResult.value && endResult.value && startResult.value > endResult.value) {
            return "end";
        }
        startField.current?.commit();
        endField.current?.commit();
        if (startResult.value !== range.start || endResult.value !== range.end) {
            onChange({ start: startResult.value, end: endResult.value });
        }
        return undefined;
    }

    /** Confirms the time of the active field, commits, and activates a field that fails. */
    function apply() {
        field.current?.confirmTime();
        const failed = commitRange();
        if (!failed) return;
        setActive(failed);
        (failed === "start" ? startField : endField).current?.focus();
    }

    function onFocusOut(e: TargetedFocusEvent<HTMLDivElement>) {
        if (!isInsideOrOwned(e.currentTarget, e.relatedTarget)) commitRange();
    }

    /** Commits at an Enter in the text of a date field, before the field commits alone. */
    function onKeyDownCapture(e: TargetedKeyboardEvent<HTMLDivElement>) {
        if (e.key !== "Enter" || e.isComposing) return;
        if (!(e.target instanceof HTMLInputElement) || !e.target.closest(".date-input")) return;
        e.preventDefault();
        e.stopPropagation();
        commitRange();
    }

    return (
        <div
            ref={rootRef} className="date-range-input"
            onFocusOut={onFocusOut} onKeyDownCapture={onKeyDownCapture}
        >
            <DateInput
                value={range.start} hasTime hasDropdown={false} dateInputRef={startField}
                minDate={startLimits.min} maxDate={startLimits.max}
                onChange={(value) => {
                    onFieldChange?.("start", value);
                    setRange((current) => ({ ...current, start: value }));
                }}
                isActive={active === "start"} onActivate={() => setActive("start")}
                onDraftChange={(next) => {
                    onDraft?.("start", next);
                    setStartDraft(next);
                }}
                onCheck={setStartCheck}
            />
            <DateInput
                value={range.end} hasTime hasDropdown={false} dateInputRef={endField}
                minDate={endMinDate} maxDate={endLimits.max}
                onChange={(value) => {
                    onFieldChange?.("end", value);
                    setRange((current) => ({ ...current, end: value }));
                }}
                isActive={active === "end"} onActivate={() => setActive("end")}
                onDraftChange={(next) => {
                    onDraft?.("end", next);
                    setEndDraft(next);
                }}
                onCheck={setEndCheck}
            />
            <DatePicker
                mode={active === "start" ? "rangeStart" : "rangeEnd"} hasTime
                value={draft.date} time={draft.time}
                startDate={shownStart.date} endDate={shownEnd.date}
                startTime={shownStart.time} endTime={shownEnd.time}
                minDate={limits.min} maxDate={limits.max}
                onChange={(date) => field.current?.pickDate(date)}
                onTimeChange={(time) => field.current?.pickTime(time)}
            />
            <button type="button" className="range-apply" onClick={apply}>Apply</button>
            <button type="button" className="range-cancel" onClick={() => {
                startField.current?.cancel();
                endField.current?.cancel();
            }}>Cancel</button>
        </div>
    );
}

/** The other end of the range in the calendar: its value, or else the date that its text has. */
function toRangeBound(result: DateInputCommit): DateInputDraft {
    return result.isValid ? splitDateValue(result.value) : { date: result.date, time: undefined };
}

/** Renders the range in a host, in `parent` when one is given. */
function renderRange(
    props: Omit<DateRangeInputProps, "onChange" | "onFieldChange" | "onDraft">,
    parent?: HTMLElement
) {
    const onChange = vi.fn();
    const onFieldChange = vi.fn();
    const onDraft = vi.fn();
    let container: HTMLElement | undefined;
    act(() => {
        container = renderInto(
            <DateRangeInput
                {...props} onChange={onChange} onFieldChange={onFieldChange} onDraft={onDraft}
            />
        );
    });
    if (parent) {
        document.body.appendChild(parent);
        parent.appendChild(container as HTMLElement);
    }
    const root = container?.querySelector(".date-range-input") as HTMLElement;
    const [ startInput, endInput ] = root.querySelectorAll("input");
    const click = (selector: string) => act(() => {
        root.querySelector<HTMLElement>(selector)?.click();
    });

    return {
        root,
        startInput,
        endInput,
        onChange,
        onFieldChange,
        onDraft,
        // US English puts a narrow no-break space before AM and PM.
        text: (input: HTMLInputElement) => input.value.replace(/\s/g, " "),
        message: (input: HTMLInputElement) => input.closest(".date-input")
            ?.querySelector(".picker-input-message")?.textContent?.replace(/\s/g, " "),
        /** The time that the columns show, as `2:30 PM`. */
        shownTime() {
            const texts = [ ...root.querySelectorAll(".calendar-time [role='spinbutton']") ]
                .map((column) => column.getAttribute("aria-valuetext"));
            return `${texts[0]}:${texts[1]} ${texts[2]}`;
        },
        type(input: HTMLInputElement, text: string) {
            act(() => {
                input.value = text;
                input.dispatchEvent(new Event("input", { bubbles: true }));
            });
        },
        activate: (input: HTMLInputElement) => act(() => input.focus()),
        enter(input: HTMLInputElement) {
            act(() => {
                input.dispatchEvent(new KeyboardEvent("keydown", {
                    key: "Enter", bubbles: true, cancelable: true
                }));
            });
        },
        clickDay: (date: string) => click(`[data-calendar-date="${date}"]`),
        /** Clicks the value at `index` of a time column. */
        clickTime: (column: string, index: number) =>
            click(`${column} [data-picker-offset="${index}"]`),
        apply: () => click(".range-apply"),
        cancel: () => click(".range-cancel"),
        pressOutside() {
            act(() => {
                document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
                document.body.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
                document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
            });
        }
    };
}

function draft(date: string | undefined, time: string | undefined) {
    return { date, time };
}
