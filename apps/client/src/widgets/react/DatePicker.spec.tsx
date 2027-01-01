import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import options from "../../services/options";
import server from "../../services/server";
import { swipeOver } from "../../test/dom_events";
import DatePicker, { type DatePickerProps } from "./DatePicker";
import { getTooltipInstance, loadTooltips } from "./hooks/tooltip";
import Menu from "./Menu";

// i18next is never initialised under test, so `t` echoes the key it is given.
vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));

const host = document.createElement("div");
document.body.append(host);

/** What a time column for an optional time reads out without a value. */
const NOT_SET = "calendar.time_picker.not_set";

beforeEach(() => {
    // A Wednesday.
    vi.useFakeTimers({ toFake: [ "Date" ] });
    vi.setSystemTime(new Date(2026, 9, 21, 12));
    options.load({ firstDayOfWeek: 1 } as Parameters<typeof options.load>[0]);
});

afterEach(() => {
    act(() => render(null, host));
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.classList.remove("motion-disabled");
});

describe("DatePicker", () => {
    it("writes today, tomorrow and the first day of next week", () => {
        const { onChange } = renderPicker({ value: undefined });

        act(() => preset("date_picker.today")?.click());
        act(() => preset("date_picker.tomorrow")?.click());
        act(() => preset("date_picker.next-week")?.click());
        expect(onChange.mock.calls).toEqual([ [ "2026-10-21" ], [ "2026-10-22" ], [ "2026-10-26" ] ]);
        expect(preset("date_picker.no_date")).toBeUndefined();
    });

    it("starts next week on the configured first day", () => {
        options.load({ firstDayOfWeek: 0 } as Parameters<typeof options.load>[0]);
        const { onChange } = renderPicker({ value: undefined });

        act(() => preset("date_picker.next-week")?.click());
        expect(onChange).toHaveBeenCalledWith("2026-10-25");
    });

    it("marks the preset the value matches", () => {
        renderPicker({ value: "2026-10-22" });

        expect(preset("date_picker.tomorrow")?.getAttribute("aria-pressed")).toBe("true");
        expect(preset("date_picker.today")?.getAttribute("aria-pressed")).toBe("false");
    });

    it("offers No date first when told how to clear, pressed while no day is picked", () => {
        const onClear = vi.fn();
        const { onChange } = renderPicker({ value: "2026-10-22", onClear });
        expect(buttonKeys()).toEqual([ "clear", "today", "tomorrow", "next-week" ]);
        expect(pressedKeys()).toEqual([ "tomorrow" ]);

        act(() => preset("date_picker.no_date")?.click());
        expect(onClear).toHaveBeenCalledOnce();
        expect(onChange).not.toHaveBeenCalled();

        for (const value of [ undefined, "not a date" ]) {
            renderPicker({ value, onClear });
            expect(pressedKeys()).toEqual([ "clear" ]);
        }
        renderPicker({ value: "2026-12-24", onClear });
        expect(pressedKeys()).toEqual([]);
    });

    it("opens on the value's month with that day marked, and writes the day clicked", () => {
        const { onChange } = renderPicker({ value: "2026-03-14" });

        expect(day("2026-03-14")?.classList.contains("calendar-date-active")).toBe(true);
        expect(document.querySelector(".calendar-date-today")).toBeNull();

        act(() => day("2026-03-20")?.click());
        expect(onChange).toHaveBeenCalledWith("2026-03-20");
    });

    it("opens on this month without a value, and the arrows change the month", () => {
        renderPicker({ value: undefined });
        expect(day("2026-10-21")?.classList.contains("calendar-date-today")).toBe(true);
        expect(document.querySelector(".calendar-date-active")).toBeNull();
        // No day is picked, so the focus starts on the first day rather than on today.
        expect(tabStops()).toEqual([ "2026-10-01" ]);

        const [ previous, next ] = document.querySelectorAll<HTMLButtonElement>(".calendar-btn");
        act(() => next?.click());
        expect(title()).toContain("2026");
        expect(day("2026-11-20")).toBeTruthy();
        act(() => previous?.click());
        act(() => previous?.click());
        expect(day("2026-09-20")).toBeTruthy();
    });

    it("moves a month on a swipe, the focus starting on the picked day or the first day", () => {
        renderPicker({ value: "2026-10-31" });

        swipeOver(day("2026-10-14"), 300, 100);
        expect(title()).toBe("calendar.november 2026");
        expect(tabStops()).toEqual([ "2026-11-01" ]);
        swipeOver(day("2026-11-11"), 100, 300);
        expect(title()).toBe("calendar.october 2026");
        expect(tabStops()).toEqual([ "2026-10-31" ]);
    });

    it("moves to the month before or after on the wheel if enabled, and a focused day", () => {
        renderPicker({ value: "2026-10-31" });
        // Without `enableScrollWheel`, the wheel scrolls the page.
        expect(wheel(day("2026-10-14"), 100, 500).defaultPrevented).toBe(false);
        expect(title()).toBe("calendar.october 2026");

        renderPicker({ value: "2026-10-31", enableScrollWheel: true });
        wheel(day("2026-10-14"), 100, 1000);
        expect(title()).toBe("calendar.november 2026");
        expect(tabStops()).toEqual([ "2026-11-01" ]);
        // The focused day moves as on Page Up, to the same day, which November has.
        day("2026-11-30")?.focus();
        wheel(day("2026-11-11"), -100, 2000);
        expect(title()).toBe("calendar.october 2026");
        expect(document.activeElement).toBe(day("2026-10-30"));
    });

    it("reads no day notes", () => {
        const get = vi.spyOn(server, "get");
        renderPicker({ value: undefined });

        expect(get).not.toHaveBeenCalled();
    });

    it("puts low-profile buttons below the grid", () => {
        renderPicker({ value: undefined });

        expect(document.querySelector(".calendar-views ~ .date-picker-presets")).toBeTruthy();
        const today = preset("date_picker.today");
        expect(today?.classList.contains("tn-low-profile")).toBe(true);
        // The Next theme draws every `.btn-sm` as a command button, 120px wide.
        expect(today?.classList.contains("btn-sm")).toBe(false);
    });

    it("scrolls the presets with the wheel where the wheel also moves the month", () => {
        for (const enableScrollWheel of [ false, true ]) {
            act(() => render(null, host));
            renderPicker({ value: undefined, enableScrollWheel });
            const line = document.querySelector<HTMLElement>(".scrollable-label");
            if (!line) throw new Error("The presets do not scroll.");
            Object.defineProperty(line, "scrollWidth", { value: 300 });
            Object.defineProperty(line, "clientWidth", { value: 200 });

            expect(wheel(preset("date_picker.today") ?? null, 40, 500).defaultPrevented)
                .toBe(enableScrollWheel);
            expect(line.scrollLeft).toBe(enableScrollWheel ? 40 : 0);
            expect(title()).toBe("calendar.october 2026");
        }
    });

    describe("from the keyboard", () => {
        it("moves across the buttons, and up into the grid on the value's day", () => {
            const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView");
            renderPicker({ value: "2026-10-14" });
            const today = preset("date_picker.today");
            expect(today?.tabIndex).toBe(0);
            today?.focus();
            expect(scrollIntoView).not.toHaveBeenCalled();

            press("ArrowRight");
            expect(document.activeElement).toBe(preset("date_picker.tomorrow"));
            expect(preset("date_picker.today")?.tabIndex).toBe(-1);
            expect(scrollIntoView.mock.contexts).toEqual([ preset("date_picker.tomorrow") ]);
            expect(scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });

            press("ArrowUp");
            expect(document.activeElement).toBe(day("2026-10-14"));
        });

        it("moves by day, week and month, and past the first or last row to that month", () => {
            renderPicker({ value: "2026-10-14" });
            preset("date_picker.today")?.focus();
            press("ArrowRight");
            press("ArrowUp");

            press("ArrowRight");
            expect(document.activeElement).toBe(day("2026-10-15"));
            press("ArrowUp");
            expect(document.activeElement).toBe(day("2026-10-08"));
            press("PageDown");
            expect(document.activeElement).toBe(day("2026-11-08"));
            press("PageUp");
            press("PageUp");
            expect(document.activeElement).toBe(day("2026-09-08"));
            press("ArrowUp");
            press("ArrowUp");
            expect(document.activeElement).toBe(day("2026-08-25"));
            press("End");
            expect(document.activeElement).toBe(day("2026-08-30"));
            press("Home");
            expect(document.activeElement).toBe(day("2026-08-24"));

            // The grid of October 2026 ends on Sunday 8 November.
            press("PageDown");
            press("PageDown");
            press("ArrowDown");
            expect(document.activeElement).toBe(day("2026-10-31"));
            press("ArrowDown");
            expect(document.activeElement).toBe(day("2026-11-07"));
            expect(title()).toBe("calendar.october 2026");
            press("ArrowDown");
            expect(document.activeElement).toBe(day("2026-11-14"));
            expect(title()).toBe("calendar.november 2026");
        });

        it("keeps the month until the focus leaves its grid", () => {
            renderPicker({ value: "2026-10-31" });
            preset("date_picker.today")?.focus();
            press("ArrowUp");

            press("ArrowDown");
            press("ArrowRight");
            expect(document.activeElement).toBe(day("2026-11-08"));
            expect(title()).toBe("calendar.october 2026");
            press("ArrowRight");
            expect(title()).toBe("calendar.november 2026");
            expect(tabStops()).toEqual([ "2026-11-09" ]);

            // The grid of November 2026 starts on Monday 26 October.
            press("ArrowUp");
            press("ArrowUp");
            expect(title()).toBe("calendar.november 2026");
            expect(tabStops()).toEqual([ "2026-10-26" ]);
            // Page Down moves on from the month shown, keeping the day of the month.
            press("PageDown");
            expect(title()).toBe("calendar.december 2026");
            expect(tabStops()).toEqual([ "2026-12-26" ]);
        });

        it("moves the tab stop to a day that the focus moves to, and the keys on from it", () => {
            renderPicker({ value: undefined });
            expect(tabStops()).toEqual([ "2026-10-01" ]);
            act(() => day("2026-10-21")?.focus());
            expect(tabStops()).toEqual([ "2026-10-21" ]);
            press("ArrowRight");
            expect(document.activeElement).toBe(day("2026-10-22"));
        });

        it("follows the reading direction, in the grid and across the buttons below it", () => {
            renderPicker({ value: "2026-10-14" });
            const buttons = () => [ "date_picker.today", "date_picker.tomorrow" ].map(preset);
            window.glob.isRtl = true;
            try {
                act(() => day("2026-10-14")?.focus());
                press("ArrowLeft");
                expect(document.activeElement).toBe(day("2026-10-15"));
                press("ArrowRight");
                press("ArrowRight");
                expect(document.activeElement).toBe(day("2026-10-13"));

                act(() => buttons()[0]?.focus());
                press("ArrowLeft");
                expect(document.activeElement).toBe(buttons()[1]);
                press("ArrowRight");
                expect(document.activeElement).toBe(buttons()[0]);
            } finally {
                window.glob.isRtl = false;
            }
            press("ArrowRight");
            expect(document.activeElement).toBe(buttons()[1]);
        });

        it("moves the focus to the day of a new value only from another day", () => {
            renderPicker({ value: "2026-10-14" });
            act(() => day("2026-10-16")?.focus());
            renderPicker({ value: "2026-11-05" });
            expect(document.activeElement).toBe(day("2026-11-05"));

            act(() => preset("date_picker.today")?.focus());
            renderPicker({ value: "2026-11-09" });
            expect(document.activeElement).toBe(preset("date_picker.today"));
            expect(tabStops()).toEqual([ "2026-11-09" ]);
        });

        it("writes the focused day on Enter", () => {
            const { onChange } = renderPicker({ value: "2026-10-14" });
            preset("date_picker.today")?.focus();
            press("ArrowUp");
            press("ArrowLeft");

            press("Enter");
            expect(onChange).toHaveBeenCalledWith("2026-10-13");
        });

        it("goes up from the buttons into the months, and picks a month there", () => {
            document.body.classList.add("motion-disabled");
            const { onChange } = renderPicker({ value: "2026-10-14" });
            act(() => label()?.click());
            expect(title()).toBe("2026");

            preset("date_picker.today")?.focus();
            press("ArrowUp");
            expect(document.activeElement).toBe(month("2026-10"));
            press("ArrowLeft");
            press("Enter");
            // September has no picked day, so the focus starts on its first day.
            expect(title()).toBe("calendar.september 2026");
            expect(document.activeElement).toBe(day("2026-09-01"));
            expect(onChange).not.toHaveBeenCalled();
        });

        it("goes up from a day to the months and to the years on Backspace", () => {
            document.body.classList.add("motion-disabled");
            renderPicker({ value: "2026-10-14" });
            preset("date_picker.today")?.focus();
            press("ArrowUp");

            press("Backspace");
            expect(title()).toBe("2026");
            expect(document.activeElement).toBe(month("2026-10"));
            press("Backspace");
            expect(title()).toBe("calendar.select_year");
            expect(document.activeElement?.getAttribute("data-calendar-year")).toBe("2026");
        });
    });

    it("shows the month of a new value with its day focused, back in the days view", () => {
        document.body.classList.add("motion-disabled");
        renderPicker({ value: "2026-10-14" });
        act(() => label()?.click());
        expect(title()).toBe("2026");

        renderPicker({ value: "2027-03-05" });
        expect(title()).toBe("calendar.march 2027");
        expect(tabStops()).toEqual([ "2027-03-05" ]);
        expect(day("2027-03-05")?.classList.contains("calendar-date-active")).toBe(true);
    });

    it("names the date of each preset in its tooltip", () => {
        renderPicker({ value: undefined });
        expect([ "date_picker.today", "date_picker.tomorrow", "date_picker.next-week" ]
            .map((name) => preset(name)?.title))
            .toEqual([ "10/21/2026", "10/22/2026", "10/26/2026" ]);
    });

    describe("with a time", () => {
        it("reports a time from the columns, and previews a missing one", () => {
            const onTimeChange = vi.fn();
            renderPicker({ value: "2026-10-14", hasTime: true, time: "14:05", onTimeChange });
            act(() => timeRow("minutes", 30)?.click());
            expect(onTimeChange).toHaveBeenLastCalledWith("14:30");

            act(() => render(null, host));
            renderPicker({
                value: "2026-10-14", hasTime: true, minDate: "2026-10-14T09:30", onTimeChange
            });
            expect(timeValues()).toEqual([ "9", "30", "AM" ]);
        });

        it("shows -- for a missing optional time, and clears a time with the button", () => {
            const onTimeChange = vi.fn();
            const props: Partial<DatePickerProps> = {
                value: "2026-10-14", hasTime: true, isTimeRequired: false,
                minDate: "2026-10-14T09:30", onTimeChange
            };
            renderPicker(props);
            expect(host.querySelector(".date-picker.calendar-has-time")).not.toBeNull();
            expect(timeValues()).toEqual([ NOT_SET, NOT_SET, "AM" ]);
            expect(buttonKeys()).toEqual([ "today", "tomorrow", "next-week" ]);
            act(() => timeRow("minutes", 15)?.click());
            expect(onTimeChange).not.toHaveBeenCalled();
            act(() => timeRow("hours", 10)?.click());
            expect(onTimeChange).toHaveBeenCalledExactlyOnceWith("10:15");

            renderPicker({ ...props, time: "10:15" });
            act(() => clearButton()?.click());
            expect(onTimeChange).toHaveBeenLastCalledWith(undefined);
            expect(timeValues()).toEqual([ NOT_SET, NOT_SET, "AM" ]);
        });

        it("drops a minute picked without an hour at No date", () => {
            const onClear = vi.fn();
            renderPicker({ value: undefined, hasTime: true, isTimeRequired: false, onClear });
            act(() => timeRow("minutes", 15)?.click());
            expect(timeValues()).toEqual([ NOT_SET, "15", "AM" ]);
            act(() => rowButton("clear")?.click());
            expect(onClear).toHaveBeenCalledOnce();
            expect(timeValues()).toEqual([ NOT_SET, NOT_SET, "AM" ]);
        });

        it("moves a time outside the limits of a preset's day into them", () => {
            const onChange = vi.fn();
            const onTimeChange = vi.fn();
            act(() => render(
                <DatePicker
                    value="2026-10-14" onChange={onChange} hasTime time="08:00"
                    minDate="2026-10-21T09:30" onTimeChange={onTimeChange}
                />, host));
            act(() => preset("date_picker.today")?.click());
            expect(onChange).toHaveBeenCalledExactlyOnceWith("2026-10-21");
            expect(onTimeChange).toHaveBeenCalledExactlyOnceWith("09:30");
            act(() => preset("date_picker.tomorrow")?.click());
            expect(onTimeChange).toHaveBeenCalledTimes(1);
        });
    });

    describe("with the time apart", () => {
        beforeEach(() => {
            document.body.classList.add("motion-disabled");
            options.set("formattingLocale", "en");
        });

        it("switches between the calendar and the columns, named by the date and the time", () => {
            renderPicker({
                value: "2026-10-14", hasTime: true, time: "14:05", isTimeSeparate: true
            });
            expect(host.querySelector(".calendar-has-time, .calendar-with-time")).toBeNull();
            expect([ segments(), shownPart() ]).toEqual([ [ "10/14/2026 *", "2:05 PM" ], "date" ]);

            act(() => segment(1)?.click());
            expect([ segments(), shownPart() ]).toEqual([ [ "10/14/2026", "2:05 PM *" ], "time" ]);
            // A focus in the part that leaves moves to the part shown.
            act(() => timeColumn("hours")?.focus());
            act(() => segment(0)?.click());
            expect([ shownPart(), document.activeElement ]).toEqual([ "date", day("2026-10-14") ]);

            act(() => render(null, host));
            renderPicker({ value: undefined, hasTime: true, isTimeSeparate: true });
            expect(segments()).toEqual([ "calendar.dates.date *", "calendar.dates.time" ]);

            // Without a time, nothing switches.
            act(() => render(null, host));
            renderPicker({ value: "2026-10-14", isTimeSeparate: true });
            expect(segments()).toEqual([]);
        });

        it("moves on to the time at a day or a preset, with the focus, when it is required", () => {
            const { onChange } = renderPicker({
                value: "2026-10-14", hasTime: true, isTimeSeparate: true
            });
            act(() => day("2026-10-20")?.focus());
            act(() => day("2026-10-20")?.click());
            expect(onChange).toHaveBeenLastCalledWith("2026-10-20");
            expect(shownPart()).toBe("time");
            expect(document.activeElement).toBe(timeColumn("hours"));
            act(() => segment(0)?.click());
            act(() => preset("date_picker.tomorrow")?.click());
            expect(shownPart()).toBe("time");

            // An optional time waits on the calendar, and the columns show no time.
            act(() => render(null, host));
            renderPicker({
                value: "2026-10-14", hasTime: true, isTimeRequired: false, isTimeSeparate: true
            });
            act(() => day("2026-10-20")?.click());
            expect(shownPart()).toBe("date");
            expect(timeValues()).toEqual([ NOT_SET, NOT_SET, "AM" ]);
        });

        it("moves Up from the buttons into the part shown", () => {
            renderPicker({ value: "2026-10-14", hasTime: true, isTimeSeparate: true });
            preset("date_picker.today")?.focus();
            press("ArrowUp");
            expect(document.activeElement).toBe(day("2026-10-14"));

            act(() => segment(1)?.click());
            preset("date_picker.today")?.focus();
            press("ArrowUp");
            expect(document.activeElement).toBe(timeColumn("hours"));
        });
    });

    it("adds round Cancel and Done buttons, and moves the focus over the whole row", async () => {
        await loadTooltips();
        const onDone = vi.fn();
        const onCancel = vi.fn();
        renderPicker({
            value: "2026-10-14", hasTime: true, isTimeRequired: false, onClear: vi.fn(), onDone,
            onCancel
        });
        const keys = [ "clear", "today", "tomorrow", "next-week", "cancel", "done" ];
        expect(buttonKeys()).toEqual(keys);
        // Only the presets scroll, so the two round buttons stay in view.
        expect(buttonKeys(".scrollable-label")).toEqual(keys.slice(0, 4));
        const round = [ ...document.querySelectorAll(".picker-round-button") ];
        expect(round).toEqual([ rowButton("cancel"), rowButton("done") ]);
        expect(round.map((button) => [ button.textContent, tooltipOf(button) ]))
            .toEqual([ [ "", "common.cancel" ], [ "", "date_picker.done" ] ]);
        const icons = round.map((button) =>
            [ "bx-x", "bx-check" ].filter((icon) => button.classList.contains(icon)));
        expect(icons).toEqual([ [ "bx-x" ], [ "bx-check" ] ]);

        rowButton("clear")?.focus();
        for (const key of [ ...keys.slice(1), keys[0] ]) {
            press("ArrowRight");
            expect(document.activeElement).toBe(rowButton(key));
        }
        press("ArrowLeft");
        expect(document.activeElement).toBe(rowButton("done"));
        expect(keys.filter((key) => rowButton(key)?.tabIndex === 0)).toEqual([ "done" ]);

        act(() => rowButton("cancel")?.click());
        expect([ onCancel.mock.calls.length, onDone.mock.calls.length ]).toEqual([ 1, 0 ]);
        act(() => rowButton("done")?.click());
        expect([ onCancel.mock.calls.length, onDone.mock.calls.length ]).toEqual([ 1, 1 ]);
    });

    describe("with limits", () => {
        it("disables the days and the presets outside them, which the keys skip", () => {
            renderPicker({ value: "2026-10-22", minDate: "2026-10-22", maxDate: "2026-11-05" });
            expect(preset("date_picker.today")?.disabled).toBe(true);
            expect(preset("date_picker.tomorrow")?.disabled).toBe(false);
            expect(preset("date_picker.tomorrow")?.tabIndex).toBe(0);
            expect(day("2026-10-21")?.classList.contains("calendar-date-disabled")).toBe(true);

            preset("date_picker.tomorrow")?.focus();
            press("ArrowUp");
            press("ArrowLeft");
            press("PageUp");
            expect(document.activeElement).toBe(day("2026-10-22"));
            press("PageDown");
            expect([ title(), document.activeElement ])
                .toEqual([ "calendar.november 2026", day("2026-11-05") ]);
            press("PageDown");
            press("ArrowRight");
            expect([ title(), document.activeElement ])
                .toEqual([ "calendar.november 2026", day("2026-11-05") ]);
        });

        it("opens on the day within them nearest to the value or to today", () => {
            renderPicker({ value: "2026-12-25", maxDate: "2026-11-05" });
            expect([ title(), tabStops() ]).toEqual([ "calendar.november 2026", [ "2026-11-05" ] ]);

            act(() => render(null, host));
            renderPicker({ value: undefined, minDate: "2027-02-10" });
            expect([ title(), tabStops() ]).toEqual([ "calendar.february 2027", [ "2027-02-10" ] ]);
        });

        it("moves the view, and not the value, when they change", () => {
            const { onChange } = renderPicker({ value: "2026-10-14" });
            act(() => document.querySelectorAll<HTMLButtonElement>(".calendar-btn")[1]?.click());
            expect(title()).toBe("calendar.november 2026");

            act(() => render(
                <DatePicker value="2026-10-14" onChange={onChange} minDate="2026-10-20" />, host));
            expect([ title(), tabStops() ]).toEqual([ "calendar.october 2026", [ "2026-10-20" ] ]);
            expect(onChange).not.toHaveBeenCalled();
        });

        it("opens a year that they reach in part from the months and from the years", () => {
            document.body.classList.add("motion-disabled");
            const limits = { value: "2026-10-14", minDate: "2026-10-01", maxDate: "2027-02-28" };
            renderPicker(limits);
            act(() => label()?.click());
            act(() => document.querySelectorAll<HTMLButtonElement>(".calendar-btn")[1]?.click());
            expect(title()).toBe("2027");
            act(() => month("2027-02")?.click());
            expect([ title(), tabStops() ]).toEqual([ "calendar.february 2027", [ "2027-02-01" ] ]);

            act(() => render(null, host));
            renderPicker(limits);
            act(() => label()?.click());
            act(() => label()?.click());
            act(() => year("2027")?.click());
            expect(title()).toBe("2027");
        });

        it("says that no date is available when they leave none", () => {
            renderPicker({ value: undefined, minDate: "2026-10-20", maxDate: "2026-10-10" });
            expect(document.querySelector(".scrollable-label > .date-picker-no-date")?.textContent)
                .toBe("date_picker.no_date_available");
            expect(preset("date_picker.today")).toBeUndefined();
            expect(document.querySelectorAll("[data-calendar-date]:not(.calendar-date-disabled)"))
                .toHaveLength(0);
        });

        it("disables a preset past the other end of a range", () => {
            renderPicker({
                value: "2026-10-21", mode: "rangeStart", startDate: "2026-10-21",
                endDate: "2026-10-21"
            });
            expect([ "date_picker.today", "date_picker.tomorrow", "date_picker.next-week" ]
                .map((name) => preset(name)?.disabled)).toEqual([ false, true, true ]);
            expect(day("2026-10-21")?.classList.contains("calendar-date-range-start")).toBe(true);
            expect(day("2026-10-22")?.classList.contains("calendar-date-disabled")).toBe(true);
        });
    });

    describe("in a menu", () => {
        function renderInMenu(props: Partial<DatePickerProps> = {}) {
            const onChange = vi.fn();
            const onClose = vi.fn();
            act(() => render(
                <Menu
                    anchor={{ x: 0, y: 0 }}
                    items={[ {
                        kind: "custom",
                        componentFn: () => (
                            <DatePicker value="2026-10-14" onChange={onChange} {...props} />
                        )
                    } ]}
                    onClose={onClose}
                />, host));
            return { onChange, onClose };
        }

        it("closes the menu on a preset or a day, and keeps it open on the arrows", () => {
            const { onChange, onClose } = renderInMenu();

            act(() => document.querySelectorAll<HTMLButtonElement>(".calendar-btn")[1]?.click());
            expect(onClose).not.toHaveBeenCalled();

            act(() => day("2026-11-03")?.click());
            expect(onChange).toHaveBeenCalledWith("2026-11-03");
            expect(onClose).toHaveBeenCalledTimes(1);

            act(() => preset("date_picker.today")?.click());
            expect(onClose).toHaveBeenCalledTimes(2);
        });

        it("keeps the menu open while the label and a month switch views", () => {
            document.body.classList.add("motion-disabled");
            const { onChange, onClose } = renderInMenu();

            act(() => label()?.click());
            act(() => month("2026-12")?.click());
            expect(title()).toBe("calendar.december 2026");
            expect(onClose).not.toHaveBeenCalled();
            expect(onChange).not.toHaveBeenCalled();
        });

        it("keeps Up and Down inside the grid, and closes the menu on Enter", () => {
            const { onChange, onClose } = renderInMenu();
            preset("date_picker.today")?.focus();

            press("ArrowUp");
            expect(document.activeElement).toBe(day("2026-10-14"));
            press("ArrowDown");
            expect(document.activeElement).toBe(day("2026-10-21"));
            press("ArrowUp");
            expect(document.activeElement).toBe(day("2026-10-14"));

            press("Enter");
            expect(onChange).toHaveBeenCalledWith("2026-10-14");
            expect(onClose).toHaveBeenCalled();
        });

        // With the time, a pick waits for Done, as in the dropdown of a field.
        it("keeps the menu open on picks with the time, and closes it on Done or Cancel", () => {
            const onTimeChange = vi.fn();
            const onClear = vi.fn();
            const onDone = vi.fn();
            const onCancel = vi.fn();
            const { onChange, onClose } = renderInMenu({
                hasTime: true, time: "14:05", isTimeRequired: false, onTimeChange, onClear, onDone,
                onCancel
            });

            act(() => day("2026-11-03")?.click());
            act(() => preset("date_picker.today")?.click());
            act(() => preset("date_picker.no_date")?.click());
            act(() => timeRow("minutes", 30)?.click());
            act(() => clearButton()?.click());
            expect(onChange.mock.calls).toEqual([ [ "2026-11-03" ], [ "2026-10-21" ] ]);
            expect(onClear).toHaveBeenCalledOnce();
            expect(onTimeChange.mock.calls).toEqual([ [ "14:30" ], [ undefined ] ]);
            expect(onClose).not.toHaveBeenCalled();

            act(() => rowButton("cancel")?.click());
            expect([ onCancel.mock.calls.length, onClose.mock.calls.length ]).toEqual([ 1, 1 ]);
            act(() => rowButton("done")?.click());
            expect([ onDone.mock.calls.length, onClose.mock.calls.length ]).toEqual([ 1, 2 ]);

            // The switch between the date and the time of a phone's sheet.
            act(() => render(null, host));
            document.body.classList.add("motion-disabled");
            const apart = renderInMenu({ hasTime: true, isTimeSeparate: true, onDone });
            act(() => segment(1)?.click());
            act(() => segment(0)?.click());
            expect(segments()).toHaveLength(2);
            expect(apart.onClose).not.toHaveBeenCalled();
        });
    });
});

function renderPicker(props: Partial<DatePickerProps>) {
    const onChange = vi.fn();
    act(() => render(<DatePicker value={undefined} onChange={onChange} {...props} />, host));
    return { onChange };
}

/** Dispatches a key at the focused element, as a keypress would. */
function press(key: string) {
    const target = document.activeElement ?? document.body;
    act(() => {
        target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
}

/** Turns the wheel over `target` by `deltaY`, `time` ms into the spec. */
function wheel(target: Element | null, deltaY: number, time: number) {
    if (!target) throw new Error("Nothing to turn the wheel over.");
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY });
    Object.defineProperty(event, "timeStamp", { value: time });
    act(() => {
        target.dispatchEvent(event);
    });
    return event;
}

function preset(title: string) {
    return [ ...document.querySelectorAll<HTMLButtonElement>(".date-picker-presets button") ]
        .find((button) => button.textContent?.trim() === title);
}

/** The keys of the buttons of the row below the grid, or of those in `container`, in order. */
function buttonKeys(container = ".date-picker-presets") {
    return [ ...document.querySelectorAll<HTMLElement>(`${container} button`) ]
        .map((button) => button.dataset.pickerButton);
}

function pressedKeys() {
    return buttonKeys().filter((key) => rowButton(key)?.getAttribute("aria-pressed") === "true");
}

function rowButton(key: string | undefined) {
    return document.querySelector<HTMLElement>(`[data-picker-button="${key}"]`);
}

/** The text of the tooltip of `element`, shown while it is read, or `undefined` for none. */
function tooltipOf(element: Element) {
    const tooltip = getTooltipInstance(element);
    if (!tooltip) return undefined;
    act(() => tooltip.show());
    const text = document.querySelector(".tooltip-inner")?.textContent;
    act(() => tooltip.hide());
    return text;
}

/** The segments that switch between the calendar and the time, the pressed one with a `*`. */
function segments() {
    return [ ...document.querySelectorAll<HTMLButtonElement>(".date-picker-parts > .btn") ]
        .map((button) => {
            const text = button.textContent?.trim().replace(/\s/g, " ");
            return button.getAttribute("aria-pressed") === "true" ? `${text} *` : text;
        });
}

function segment(index: number) {
    return document.querySelectorAll<HTMLButtonElement>(".date-picker-parts > .btn")[index];
}

/** The part of a picker with the time apart that is not `inert`. */
function shownPart() {
    const page = document.querySelector(
        ".swipe-pages-stacked > .swipe-pages-track > .swipe-page:not([inert])");
    if (page?.querySelector(".calendar-time-page")) return "time";
    return page?.querySelector(".calendar-date-page") ? "date" : undefined;
}

/** The values that the time columns show, as assistive technology reads them. */
function timeValues() {
    return [ ...document.querySelectorAll(".calendar-time .picker-column") ]
        .map((column) => column.getAttribute("aria-valuetext"));
}

function timeColumn(column: "hours" | "minutes" | "period") {
    return document.querySelector<HTMLElement>(`.calendar-time-${column}`);
}

/** The row of `value` in a time column, where a click moves it to the center. */
function timeRow(column: "hours" | "minutes" | "period", value: number) {
    return document.querySelector<HTMLElement>(
        `.calendar-time-${column} [data-picker-offset="${value}"]`);
}

/** The button after the time columns that clears an optional time. */
function clearButton() {
    return document.querySelector<HTMLButtonElement>(".calendar-time-clear");
}

function day(date: string) {
    return document.querySelector<HTMLElement>(`[data-calendar-date="${date}"]`);
}

function title() {
    return document.querySelector(".calendar-header-label")?.textContent?.trim() ?? "";
}

function label() {
    return document.querySelector<HTMLButtonElement>(".calendar-header-label");
}

function month(value: string) {
    return document.querySelector<HTMLElement>(`[data-calendar-month="${value}"]`);
}

function year(value: string) {
    return document.querySelector<HTMLElement>(`[data-calendar-year="${value}"]`);
}

/** The days in the tab order, which has none of a month sliding out. */
function tabStops() {
    return [ ...document.querySelectorAll<HTMLElement>("[data-calendar-date]") ]
        .filter((element) => element.tabIndex === 0 && !element.closest("[inert]"))
        .map((element) => element.dataset.calendarDate);
}
