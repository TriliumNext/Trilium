import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { type Dayjs, dayjs } from "../../services/dayjs";
import options from "../../services/options";
import server from "../../services/server";
import { fakeFrames, stubVibration, swipeOver } from "../../test/dom_events";
import { useTimeZone } from "../../test/time_zone";
import { getTooltipInstance, loadTooltips } from "../react/hooks/tooltip";
import Calendar, {
    type CalendarArgs, type CalendarView, findDay, getTodayDay, MonthCalendar,
    type MonthCalendarProps
} from "./Calendar";

// i18next is never initialised under test, so `t` echoes the key it is given.
vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));

const host = document.createElement("div");
document.body.append(host);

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
});

describe("MonthCalendar", () => {
    it("shows the month, its active day and day notes, and reports clicks as dates", async () => {
        const get = vi.spyOn(server, "get").mockImplementation((url: string) => Promise.resolve(
            url.endsWith("/2026-10") ? { "2026-10-05": "dayNote" } : {}) as never);
        const onDateClicked = vi.fn();
        renderCalendar({ month: "2026-10", activeDate: "2026-10-14", onDateClicked });

        expect(day("2026-09-28")?.classList.contains("calendar-date-prev-month")).toBe(true);
        expect(day("2026-10-14")?.classList.contains("calendar-date-active")).toBe(true);
        expect(day("2026-10-21")?.classList.contains("calendar-date-today")).toBe(true);
        expect(get.mock.calls.map(([ url ]) => url).sort()).toEqual([
            "special-notes/notes-for-month/2026-09",
            "special-notes/notes-for-month/2026-10",
            "special-notes/notes-for-month/2026-11"
        ]);
        await vi.waitFor(() => {
            expect(day("2026-10-05")?.classList.contains("calendar-date-exists")).toBe(true);
        });

        act(() => day("2026-10-20")?.click());
        expect(onDateClicked).toHaveBeenCalledWith("2026-10-20");

        // `goToLink()` skips `.no-link-navigation`, so picking a day note does not open it.
        expect(day("2026-10-05")?.getAttribute("data-href")).toBe("#root/dayNote");
        expect(day("2026-10-05")?.closest(".no-link-navigation")).not.toBeNull();
        act(() => day("2026-10-05")?.click());
        expect(onDateClicked).toHaveBeenLastCalledWith("2026-10-05");
    });

    it("falls back to this month and refetches day notes only for a new month or marking", () => {
        const get = vi.spyOn(server, "get").mockResolvedValue({} as never);
        renderCalendar({ month: "not a month" });
        expect(day("2026-10-21")?.classList.contains("calendar-date-today")).toBe(true);
        expect(host.querySelector(".calendar-date-active")).toBeNull();
        expect(get).toHaveBeenCalledTimes(3);

        renderCalendar({ month: "not a month", activeDate: "2026-10-02" });
        expect(day("2026-10-02")?.classList.contains("calendar-date-active")).toBe(true);
        expect(get).toHaveBeenCalledTimes(3);

        renderCalendar({ month: "2026-12-15", markDayNotes: false });
        expect(day("2026-12-15")?.classList.contains("calendar-date-prev-month")).toBe(false);
        expect(day("2026-12-15")?.classList.contains("calendar-date-next-month")).toBe(false);
        expect(get).toHaveBeenCalledTimes(3);

        renderCalendar({ month: "2026-12-15", markDayNotes: true });
        expect(get.mock.calls.slice(3).map(([ url ]) => url).sort()).toEqual([
            "special-notes/notes-for-month/2026-11",
            "special-notes/notes-for-month/2026-12",
            "special-notes/notes-for-month/2027-01"
        ]);
    });

    it("always shows six weeks, and reads the day notes of the months in them", () => {
        const get = vi.spyOn(server, "get").mockResolvedValue({} as never);

        // February 2027 starts on a Monday and fills four weeks.
        renderCalendar({ month: "2027-02" });
        expect(gridDays()).toHaveLength(42);
        expect([ gridDays()[0], gridDays().at(-1) ]).toEqual([ "2027-02-01", "2027-03-14" ]);
        expect(shownWeekNumbers()).toHaveLength(6);
        expect(get.mock.calls.map(([ url ]) => url).sort()).toEqual([
            "special-notes/notes-for-month/2027-02",
            "special-notes/notes-for-month/2027-03"
        ]);

        // August 2026 starts on a Saturday and fills six.
        renderCalendar({ month: "2026-08" });
        expect(gridDays()).toHaveLength(42);
        expect([ gridDays()[0], gridDays().at(-1) ]).toEqual([ "2026-07-27", "2026-09-06" ]);
        expect(shownWeekNumbers()).toHaveLength(6);
    });

    it("hides the week numbers and their column with `hasWeekNumbers` off", () => {
        vi.spyOn(server, "get").mockResolvedValue({} as never);
        const daysView = () => host.querySelector(".calendar-days-view");
        renderCalendar({ month: "2026-10" });
        expect(weekdayLabels()[0]).toBe("");
        expect(daysView()?.classList.contains("calendar-without-week-numbers")).toBe(false);

        renderCalendar({ month: "2026-10", hasWeekNumbers: false });
        expect(shownWeekNumbers()).toHaveLength(0);
        expect(weekdayLabels()).toEqual([
            "calendar.mon", "calendar.tue", "calendar.wed", "calendar.thu", "calendar.fri",
            "calendar.sat", "calendar.sun"
        ]);
        expect(gridDays()).toHaveLength(42);
        expect(daysView()?.classList.contains("calendar-without-week-numbers")).toBe(true);
    });

    describe("in a range mode", () => {
        it("picks the start, marking the range and disabling the days after its end", async () => {
            vi.spyOn(server, "get").mockImplementation((url: string) => Promise.resolve(
                url.endsWith("/2026-10") ? { "2026-10-05": "before", "2026-10-25": "after" } : {}
            ) as never);
            const onDateClicked = vi.fn();
            renderCalendar({
                month: "2026-10", mode: "rangeStart", startDate: "2026-10-14",
                endDate: "2026-10-20", activeDate: "2026-10-02", onDateClicked
            });

            expect(marks("2026-10-14")).toEqual([ "active", "range-start" ]);
            expect(marks("2026-10-15")).toEqual([ "in-range" ]);
            expect(marks("2026-10-19")).toEqual([ "in-range" ]);
            expect(marks("2026-10-20")).toEqual([ "range-end" ]);
            expect(marks("2026-10-21")).toEqual([ "disabled" ]);
            expect(marks("2026-11-01")).toEqual([ "disabled" ]);
            expect(marks("2026-10-13")).toEqual([]);
            expect(marks("2026-10-02")).toEqual([]);
            expect(day("2026-10-21")?.getAttribute("aria-disabled")).toBe("true");
            expect(day("2026-10-20")?.hasAttribute("aria-disabled")).toBe(false);

            act(() => day("2026-10-21")?.click());
            act(() => day("2026-10-13")?.click());
            expect(onDateClicked.mock.calls).toEqual([ [ "2026-10-13" ] ]);

            // A disabled day keeps its day note mark, but is no link to the note.
            await vi.waitFor(() => {
                expect(day("2026-10-05")?.getAttribute("data-href")).toBe("#root/before");
            });
            expect(day("2026-10-25")?.classList.contains("calendar-date-exists")).toBe(true);
            expect(day("2026-10-25")?.hasAttribute("data-href")).toBe(false);
        });

        it("picks the end, disabling the days before the start", () => {
            vi.spyOn(server, "get").mockResolvedValue({} as never);
            renderCalendar({
                month: "2026-10", mode: "rangeEnd", startDate: "2026-10-14", endDate: "2026-10-20"
            });

            expect(marks("2026-10-20")).toEqual([ "active", "range-end" ]);
            expect(marks("2026-10-14")).toEqual([ "range-start" ]);
            expect(marks("2026-10-17")).toEqual([ "in-range" ]);
            expect(marks("2026-10-13")).toEqual([ "disabled" ]);
            expect(marks("2026-09-28")).toEqual([ "disabled" ]);
            expect(marks("2026-10-21")).toEqual([]);
        });

        it("marks no inside until both ends are set; the single mode limits nothing", () => {
            vi.spyOn(server, "get").mockResolvedValue({} as never);

            renderCalendar({ month: "2026-10", mode: "rangeStart", startDate: "2026-10-14" });
            expect(marks("2026-10-14")).toEqual([ "active", "range-start" ]);
            expect(host.querySelectorAll(".calendar-date-in-range, .calendar-date-disabled"))
                .toHaveLength(0);

            renderCalendar({ month: "2026-10", mode: "rangeEnd", startDate: "2026-10-14" });
            expect(marks("2026-10-14")).toEqual([ "range-start" ]);
            expect(marks("2026-10-13")).toEqual([ "disabled" ]);
            expect(host.querySelectorAll(".calendar-date-active, .calendar-date-in-range"))
                .toHaveLength(0);

            renderCalendar({
                month: "2026-10", startDate: "2026-10-14", endDate: "2026-10-20",
                activeDate: "2026-10-05"
            });
            expect(marks("2026-10-05")).toEqual([ "active" ]);
            expect(marks("2026-10-14")).toEqual([ "range-start" ]);
            expect(marks("2026-10-17")).toEqual([ "in-range" ]);
            expect(marks("2026-10-20")).toEqual([ "range-end" ]);
            expect(host.querySelectorAll(".calendar-date-disabled")).toHaveLength(0);
        });
    });

    describe("from the keyboard", () => {
        it("moves by day and week, and shows the adjacent month only past the grid", () => {
            const onMonthChanged = vi.fn();
            renderCalendar({
                month: "2026-10", activeDate: "2026-10-14", markDayNotes: false, onMonthChanged
            });
            expect(tabStops()).toEqual([ "2026-10-14" ]);
            // A menu or a panel around the grid leaves these keys to it.
            expect(host.querySelector<HTMLElement>(".calendar-body")?.dataset.menuKeys)
                .toBe("ArrowUp ArrowDown");
            day("2026-10-14")?.focus();

            press("ArrowRight");
            expect(position()).toEqual([ "2026-10-15", "2026-10" ]);
            press("ArrowUp");
            press("ArrowUp");
            expect(position()).toEqual([ "2026-10-01", "2026-10" ]);
            // The row continues onto the days of September in the grid.
            press("ArrowLeft");
            press("ArrowLeft");
            press("ArrowLeft");
            expect(position()).toEqual([ "2026-09-28", "2026-10" ]);
            expect(tabStops()).toEqual([ "2026-09-28" ]);
            expect(onMonthChanged).not.toHaveBeenCalled();

            press("ArrowLeft");
            expect(position()).toEqual([ "2026-09-27", "2026-09" ]);
            // The six weeks of September run to 11 October.
            press("ArrowDown");
            expect(position()).toEqual([ "2026-10-04", "2026-09" ]);
            press("ArrowDown");
            expect(position()).toEqual([ "2026-10-11", "2026-09" ]);
            press("ArrowDown");
            expect(position()).toEqual([ "2026-10-18", "2026-10" ]);
            press("ArrowDown");
            press("ArrowDown");
            expect(position()).toEqual([ "2026-11-01", "2026-10" ]);
            // The sixth week of October runs from 2 to 8 November.
            press("ArrowRight");
            expect(position()).toEqual([ "2026-11-02", "2026-10" ]);
            press("ArrowDown");
            expect(position()).toEqual([ "2026-11-09", "2026-11" ]);
            press("ArrowUp");
            press("ArrowUp");
            expect(position()).toEqual([ "2026-10-26", "2026-11" ]);
            press("ArrowUp");
            expect(position()).toEqual([ "2026-10-19", "2026-10" ]);
            expect(onMonthChanged.mock.calls).toEqual([
                [ "2026-09" ], [ "2026-10" ], [ "2026-11" ], [ "2026-10" ]
            ]);
        });

        it("keeps the day on Page Up and Down; Home and End go to the month's ends", () => {
            const onMonthChanged = vi.fn();
            renderCalendar({
                month: "2026-10", activeDate: "2026-10-31", markDayNotes: false, onMonthChanged
            });
            day("2026-10-31")?.focus();

            press("PageDown");
            expect(position()).toEqual([ "2026-11-30", "2026-11" ]);
            press("PageUp");
            expect(position()).toEqual([ "2026-10-30", "2026-10" ]);
            press("Home");
            expect(position()).toEqual([ "2026-10-01", "2026-10" ]);
            press("End");
            expect(position()).toEqual([ "2026-10-31", "2026-10" ]);
            press("PageUp");
            expect(position()).toEqual([ "2026-09-30", "2026-09" ]);
            // 1 October in the grid of September: the month changes, the day stays.
            press("ArrowRight");
            press("PageDown");
            expect(position()).toEqual([ "2026-10-01", "2026-10" ]);
            expect(onMonthChanged.mock.calls).toEqual([
                [ "2026-11" ], [ "2026-10" ], [ "2026-09" ], [ "2026-10" ]
            ]);
        });

        it("keeps the focus where a key would move it to a disabled day", () => {
            const onMonthChanged = vi.fn();
            renderCalendar({
                month: "2026-10", mode: "rangeStart", startDate: "2026-10-14",
                endDate: "2026-10-20", markDayNotes: false, onMonthChanged
            });
            expect(tabStops()).toEqual([ "2026-10-14" ]);
            day("2026-10-14")?.focus();

            // The days after 20 October are disabled.
            expect(press("ArrowDown").defaultPrevented).toBe(true);
            expect(focused()).toBe("2026-10-14");
            press("ArrowRight");
            expect(focused()).toBe("2026-10-15");
            press("End");
            press("PageDown");
            expect(position()).toEqual([ "2026-10-15", "2026-10" ]);

            // The days before 16 October are disabled, the focused 15 October too, so the tab
            // stop goes to the end.
            renderCalendar({
                month: "2026-10", mode: "rangeEnd", startDate: "2026-10-16", endDate: "2026-10-20",
                markDayNotes: false, onMonthChanged
            });
            expect(tabStops()).toEqual([ "2026-10-20" ]);
            day("2026-10-16")?.focus();
            press("ArrowLeft");
            press("ArrowUp");
            press("Home");
            press("PageUp");
            expect(position()).toEqual([ "2026-10-16", "2026-10" ]);
            expect(onMonthChanged).not.toHaveBeenCalled();
        });

        it("mirrors Left and Right right to left", () => {
            const isRtl = window.glob.isRtl;
            window.glob.isRtl = true;
            try {
                renderCalendar({ month: "2026-10", activeDate: "2026-10-14", markDayNotes: false });
                day("2026-10-14")?.focus();
                press("ArrowLeft");
                expect(focused()).toBe("2026-10-15");
                press("ArrowRight");
                press("ArrowRight");
                expect(focused()).toBe("2026-10-13");
            } finally {
                window.glob.isRtl = isRtl;
            }
        });

        it("handles only the keys pressed in its own grid", () => {
            act(() => render(<>
                <MonthCalendar month="2026-10" activeDate="2026-10-14" markDayNotes={false} />
                <MonthCalendar month="2026-10" activeDate="2026-10-14" markDayNotes={false} />
            </>, host));
            const [ first, second ] =
                host.querySelectorAll<HTMLElement>(".calendar-dropdown-widget");
            first?.querySelector<HTMLElement>("[data-calendar-date='2026-10-14']")?.focus();

            press("ArrowRight");
            expect(focused()).toBe("2026-10-15");
            expect(first?.contains(document.activeElement)).toBe(true);
            expect(tabStops(second)).toEqual([ "2026-10-14" ]);
        });

        it("starts on the active day, or else on the first day that is not disabled", () => {
            renderCalendar({ month: "2026-10", activeDate: "2026-10-05", markDayNotes: false });
            expect(tabStops()).toEqual([ "2026-10-05" ]);

            // The active day is in the grid but not in the month, and today does not count.
            renderCalendar({ month: "2026-10", activeDate: "2026-09-29", markDayNotes: false });
            expect(tabStops()).toEqual([ "2026-10-01" ]);

            renderCalendar({ month: "2026-11", markDayNotes: false });
            expect(tabStops()).toEqual([ "2026-11-01" ]);

            // The days before the start, 25 October, are disabled.
            renderCalendar({
                month: "2026-10", mode: "rangeEnd", startDate: "2026-10-25", markDayNotes: false
            });
            expect(tabStops()).toEqual([ "2026-10-25" ]);
        });

        it("clicks the focused day on Enter and Space, and leaves modified keys alone", () => {
            const onDateClicked = vi.fn();
            renderCalendar({
                month: "2026-10", activeDate: "2026-10-14", markDayNotes: false, onDateClicked
            });
            day("2026-10-14")?.focus();

            press("Enter");
            press("ArrowRight");
            press(" ");
            expect(onDateClicked.mock.calls).toEqual([ [ "2026-10-14" ], [ "2026-10-15" ] ]);

            expect(press("ArrowRight", { ctrlKey: true }).defaultPrevented).toBe(false);
            expect(press("ArrowRight", { altKey: true }).defaultPrevented).toBe(false);
            expect(press("PageDown", { metaKey: true }).defaultPrevented).toBe(false);
            expect(position()).toEqual([ "2026-10-15", "2026-10" ]);
        });

        it("moves the tab stop to a day focused by a click", () => {
            renderCalendar({ month: "2026-10", activeDate: "2026-10-14", markDayNotes: false });

            act(() => day("2026-10-20")?.focus());
            expect(tabStops()).toEqual([ "2026-10-20" ]);
        });

        it("shows the month a key moved to until the `month` prop changes", () => {
            renderCalendar({ month: "2026-10", markDayNotes: false });
            day("2026-10-21")?.focus();
            press("PageDown");
            expect(position()).toEqual([ "2026-11-21", "2026-11" ]);

            renderCalendar({ month: "2026-10", activeDate: "2026-11-03", markDayNotes: false });
            expect(shownMonth()).toBe("2026-11");
            expect(marks("2026-11-03")).toEqual([ "active" ]);

            renderCalendar({ month: "2026-12", activeDate: "2026-11-03", markDayNotes: false });
            expect(shownMonth()).toBe("2026-12");
            expect(tabStops()).toEqual([ "2026-12-01" ]);
        });
    });

    describe("between months", () => {
        it("slides the days but not the weekday header, and focuses the new month's day", () => {
            renderCalendar({ month: "2026-11", activeDate: "2026-11-30", markDayNotes: false });
            day("2026-11-30")?.focus();
            press("PageUp");

            // The grid of November, which slides out, has 30 October as well.
            const [ shown, leaving ] = host.querySelectorAll<HTMLElement>(".swipe-page");
            expect(leaving?.inert).toBe(true);
            expect(leaving?.querySelector("[data-calendar-date]:not(.calendar-date-prev-month)")
                ?.getAttribute("data-calendar-date")).toBe("2026-11-01");
            expect(leaving?.querySelector("[data-calendar-date='2026-10-30']")).not.toBeNull();
            expect(shown?.contains(document.activeElement)).toBe(true);
            expect(position()).toEqual([ "2026-10-30", "2026-10" ]);
            expect(tabStops()).toEqual([ "2026-10-30" ]);
            expect(host.querySelector(".calendar-week + .calendar-body > .swipe-pages"))
                .not.toBeNull();
        });

        it("moves to the month before or after on a swipe", () => {
            const onMonthChanged = vi.fn();
            renderCalendar({ month: "2026-10", markDayNotes: false, onMonthChanged });

            swipeOver(day("2026-10-14"), 300, 100);
            expect(onMonthChanged).toHaveBeenCalledExactlyOnceWith("2026-11");
            expect(shownMonth()).toBe("2026-11");
            swipeOver(day("2026-11-11"), 100, 300);
            expect(onMonthChanged).toHaveBeenLastCalledWith("2026-10");
            expect(shownMonth()).toBe("2026-10");
        });

        it("moves a month per notch of the wheel if enabled, and a focused day with it", () => {
            const onMonthChanged = vi.fn();
            const props: MonthCalendarProps = {
                month: "2026-10", activeDate: "2026-10-31", markDayNotes: false, onMonthChanged
            };
            renderCalendar(props);

            // Without `enableScrollWheel`, the wheel scrolls the page.
            expect(wheel(day("2026-10-14"), 100, 1000).defaultPrevented).toBe(false);
            expect(onMonthChanged).not.toHaveBeenCalled();

            renderCalendar({ ...props, enableScrollWheel: true });
            expect(wheel(day("2026-10-14"), 100, 2000).defaultPrevented).toBe(true);
            expect(shownMonth()).toBe("2026-11");
            expect(focused()).toBeNull();
            // Over the weekday header too. The focused day moves as on Page Up.
            day("2026-11-30")?.focus();
            expect(wheel(host.querySelector(".calendar-week span"), -100, 3000).defaultPrevented)
                .toBe(true);
            expect(position()).toEqual([ "2026-10-30", "2026-10" ]);
            expect(onMonthChanged.mock.calls).toEqual([ [ "2026-11" ], [ "2026-10" ] ]);
        });
    });
});

describe("Calendar", () => {
    it("focuses its grid once mounted, and stops at its edge without `onMonthChanged`", () => {
        act(() => render(
            <Calendar
                date={dayjs.utc("2026-10-01")} todaysDate={getTodayDay()} activeDate={null}
                weekNotes={[]} markDayNotes={false} onDateClicked={vi.fn()} autoFocus
            />, host));
        expect(focused()).toBe("2026-10-01");

        press("ArrowLeft");
        press("ArrowLeft");
        press("ArrowLeft");
        press("ArrowLeft");
        expect(position()).toEqual([ "2026-09-28", "2026-10" ]);
        // Nor does a swipe move it.
        expect(host.querySelector(".swipe-pages")).not.toBeNull();
        expect(host.querySelector(".swipe-pages-swipeable")).toBeNull();
    });

    it("leaves the keys to a parent that sets `focusDate`", () => {
        const onDateClicked = vi.fn();
        act(() => render(
            <Calendar
                date={dayjs.utc("2026-10-01")} todaysDate={getTodayDay()} activeDate={null}
                weekNotes={[]} markDayNotes={false} onDateClicked={onDateClicked}
                focusDate={dayjs.utc("2026-10-14")}
            />, host));
        expect(tabStops()).toEqual([ "2026-10-14" ]);
        day("2026-10-14")?.focus();

        expect(press("ArrowRight").defaultPrevented).toBe(false);
        expect(press("Enter").defaultPrevented).toBe(false);
        expect(focused()).toBe("2026-10-14");
        expect(onDateClicked).not.toHaveBeenCalled();
    });
});

describe("views", () => {
    beforeEach(() => {
        document.body.classList.add("motion-disabled");
    });

    afterEach(() => {
        document.body.classList.remove("motion-disabled");
    });

    it("moves up with the header label, down with a pick, and by period with the arrows", () => {
        const layout = stubYearsLayout();
        try {
            const { onMonthChanged, onViewChanged } = renderWithHeader();
            expect(labelText()).toBe("calendar.october 2026");
            expect(views()).toEqual([ "days" ]);
            act(() => arrows().next?.click());
            expect(labelText()).toBe("calendar.november 2026");

            act(() => label()?.click());
            expect(labelText()).toBe("2026");
            expect(views()).toEqual([ "days hidden inert", "months" ]);
            expect(monthCells()).toEqual(Array.from({ length: 12 },
                (_, index) => `2026-${String(index + 1).padStart(2, "0")}`));
            expect(month("2026-01")?.textContent).toBe("calendar.months_short.january");
            act(() => arrows().previous?.click());
            expect(labelText()).toBe("2025");
            // No month is active, so the focus starts on the first one.
            expect(monthTabStops()).toEqual([ "2025-01" ]);

            act(() => label()?.click());
            expect(labelText()).toBe("calendar.select_year");
            expect(label()?.disabled).toBe(true);
            expect(views()).toEqual([ "days hidden inert", "years" ]);
            const scrollBy = vi.spyOn(yearsView(), "scrollBy");
            act(() => arrows().next?.click());
            act(() => arrows().previous?.click());
            expect(scrollBy.mock.calls).toEqual([
                [ { top: layout.height, behavior: "instant" } ],
                [ { top: -layout.height, behavior: "instant" } ]
            ]);
            document.body.classList.remove("motion-disabled");
            act(() => arrows().next?.click());
            document.body.classList.add("motion-disabled");
            expect(scrollBy).toHaveBeenLastCalledWith({ top: layout.height, behavior: "smooth" });

            act(() => year("2031")?.click());
            expect(labelText()).toBe("2031");
            expect(views()).toEqual([ "days hidden inert", "months" ]);
            act(() => month("2031-03")?.click());
            expect(labelText()).toBe("calendar.march 2031");
            expect(views()).toEqual([ "days" ]);
            expect(shownMonth()).toBe("2031-03");

            expect(onViewChanged.mock.calls).toEqual([
                [ "months" ], [ "years" ], [ "months" ], [ "days" ]
            ]);
            expect(onMonthChanged.mock.calls.map(([ value ]) => value.format("YYYY-MM"))).toEqual([
                "2026-11", "2025-11", "2031-11", "2031-03"
            ]);
        } finally {
            layout.restore();
        }
    });

    it("ticks for each month, year and row of years that the user moves to, not a pick", () => {
        const layout = stubYearsLayout();
        try {
            const vibrate = stubVibration();
            renderWithHeader();
            act(() => arrows().next?.click());
            swipeOver(day("2026-11-11"), 300, 100);
            expect(shownMonth()).toBe("2026-12");
            expect(vibrate.mock.calls).toEqual([ [ 10 ], [ 10 ] ]);

            act(() => label()?.click());
            act(() => arrows().previous?.click());
            swipeOver(month("2025-05"), 300, 100);
            expect(labelText()).toBe("2026");
            expect(vibrate).toHaveBeenCalledTimes(4);

            // The scroll that opens the years on 2026 gives no tick, nor does half a row.
            act(() => label()?.click());
            const top = yearsView().scrollTop;
            scrollYears(top);
            scrollYears(top + 0.4 * layout.rowHeight);
            expect(vibrate).toHaveBeenCalledTimes(4);
            scrollYears(top + 0.6 * layout.rowHeight);
            scrollYears(top + 1.4 * layout.rowHeight);
            scrollYears(top + 1.6 * layout.rowHeight);
            expect(vibrate).toHaveBeenCalledTimes(6);
            // Rows passed in one scroll event give one tick.
            scrollYears(top - 1.6 * layout.rowHeight);
            expect(vibrate).toHaveBeenCalledTimes(7);

            act(() => year("2031")?.click());
            act(() => month("2031-03")?.click());
            expect(labelText()).toBe("calendar.march 2031");
            expect(vibrate).toHaveBeenCalledTimes(7);
        } finally {
            layout.restore();
        }
    });

    it("shows the view `view` names, and the view a pick moved to until `view` changes", () => {
        const onMonthChanged = vi.fn();
        const onViewChanged = vi.fn();
        const props = { month: "2026-10", markDayNotes: false, onMonthChanged, onViewChanged };
        renderCalendar({ ...props, view: "months" });
        expect(views()).toEqual([ "days hidden inert", "months" ]);

        act(() => month("2026-03")?.click());
        expect(onMonthChanged).toHaveBeenCalledExactlyOnceWith("2026-03");
        expect(onViewChanged).toHaveBeenCalledExactlyOnceWith("days");
        expect(views()).toEqual([ "days" ]);
        expect(shownMonth()).toBe("2026-03");

        renderCalendar({ ...props, view: "months" });
        expect(views()).toEqual([ "days" ]);
        renderCalendar({ ...props, view: "years" });
        expect(views()).toEqual([ "days hidden inert", "years" ]);
        renderCalendar({ ...props, view: "months" });
        expect(views()).toEqual([ "days hidden inert", "months" ]);
        expect(onViewChanged).toHaveBeenCalledTimes(1);

        // The header comes with the calendar unless a script draws its own.
        expect(labelText()).toBe("2026");
        renderCalendar({ ...props, view: "months", hasHeader: false });
        expect(label()).toBeNull();
    });

    it("moves the focus into the view a pick switched to, and from the label to the years", () => {
        renderWithHeader();
        label()?.focus();
        act(() => label()?.click());
        // The label can still switch to the years, so it keeps the focus.
        expect(document.activeElement).toBe(label());
        act(() => label()?.click());
        // Nothing is active, so the focus starts on the first cell of each view.
        expect(focusedYear()).toBe("2022");

        press("ArrowRight");
        press("Enter");
        expect(labelText()).toBe("2023");
        expect(focusedMonth()).toBe("2023-01");
        press("ArrowRight");
        press(" ");
        expect(labelText()).toBe("calendar.february 2023");
        expect(focused()).toBe("2023-02-01");
    });

    it("goes up a view on Backspace from its cells or the header, and not past the years", () => {
        const { onViewChanged } = renderWithHeader();
        day("2026-10-01")?.focus();

        press("Backspace");
        expect(views()).toEqual([ "days hidden inert", "months" ]);
        expect(focusedMonth()).toBe("2026-01");
        press("Backspace");
        expect(views()).toEqual([ "days hidden inert", "years" ]);
        expect(focusedYear()).toBe("2022");
        expect(press("Backspace").defaultPrevented).toBe(false);
        expect(onViewChanged.mock.calls).toEqual([ [ "months" ], [ "years" ] ]);

        // From the header, as a click on the label: the label keeps the focus while it can.
        act(() => render(null, host));
        renderWithHeader();
        arrows().next?.focus();
        expect(press("Backspace", { ctrlKey: true }).defaultPrevented).toBe(false);
        expect(press("Backspace").defaultPrevented).toBe(true);
        expect(labelText()).toBe("2026");
        expect(document.activeElement).toBe(arrows().next);
        label()?.focus();
        press("Backspace");
        expect(labelText()).toBe("calendar.select_year");
        expect(focusedYear()).toBe("2022");
    });

    it("goes up only in the calendar that has the focus", () => {
        act(() => render(<>
            <HeaderCalendar initialMonth="2026-10" />
            <HeaderCalendar initialMonth="2026-10" />
        </>, host));
        const [ first, second ] = host.querySelectorAll(".calendar-dropdown-widget");
        first?.querySelector<HTMLElement>("[data-calendar-date='2026-10-01']")?.focus();

        press("Backspace");
        expect(first?.querySelector(".calendar-months-view")).not.toBeNull();
        expect(second?.querySelector(".calendar-months-view")).toBeNull();
        // Outside any calendar, Backspace does nothing.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        expect(press("Backspace").defaultPrevented).toBe(false);
    });

    it("goes up and down a view per notch of the wheel with Ctrl, with a tick for each", () => {
        const vibrate = stubVibration();
        const { onMonthChanged, onViewChanged } = renderWithHeader();
        const zoom = (target: Element | null, deltaY: number, time: number) =>
            wheel(target, deltaY, time, { ctrlKey: true }).defaultPrevented;

        expect(zoom(day("2026-10-14"), 100, 1000)).toBe(true);
        expect(views()).toEqual([ "days hidden inert", "months" ]);
        expect(zoom(month("2026-03"), 100, 1050)).toBe(true);
        expect(views()).toEqual([ "days hidden inert", "years" ]);
        expect(vibrate).toHaveBeenCalledTimes(2);
        // Past the years, the browser does not zoom the page either.
        expect(zoom(year("2024"), 100, 1100)).toBe(true);
        expect(vibrate).toHaveBeenCalledTimes(2);

        // Back to the month it came from, whatever cell the pointer is over.
        zoom(year("2024"), -100, 1500);
        expect(labelText()).toBe("2026");
        zoom(host.querySelector(".calendar-header"), -100, 1550);
        expect(views()).toEqual([ "days" ]);
        expect(shownMonth()).toBe("2026-10");
        expect(zoom(day("2026-10-14"), -100, 1600)).toBe(true);
        expect(vibrate.mock.calls).toEqual(Array.from({ length: 4 }, () => [ 10 ]));
        expect(onViewChanged.mock.calls).toEqual([
            [ "months" ], [ "years" ], [ "months" ], [ "days" ]
        ]);
        expect(onMonthChanged).not.toHaveBeenCalled();
    });

    it("goes from the days to the years and back in one pinch each, by its height", () => {
        stubRects();
        const vibrate = stubVibration();
        renderWithHeader();
        const pinch = (cells: (HTMLElement | null)[], distances: number[]) => pinchOver(
            cells, distances, () => views().filter((name) => !name.includes("inert")).join());

        // The views are 240 px tall: a switch each 36 px, 72 px in all.
        expect(pinch([ day("2026-10-14"), day("2026-10-16") ], [ 200, 165, 164, 129, 128, 20 ]))
            .toEqual([ "days", "months", "months", "years", "years" ]);
        expect(vibrate).toHaveBeenCalledTimes(2);
        // The cells touched go away with the years.
        expect(pinch([ year("2026"), year("2027") ], [ 100, 135, 136, 171, 172 ]))
            .toEqual([ "years", "months", "months", "days" ]);
        expect(vibrate).toHaveBeenCalledTimes(4);
        // A pinch that turns around goes back up.
        expect(pinch([ day("2026-10-14"), day("2026-10-16") ], [ 200, 160, 200 ]))
            .toEqual([ "months", "days" ]);

        // On mobile, the fingers travel 1.5 times as far: 54 px for a switch.
        const { device } = window.glob;
        onTestFinished(() => {
            window.glob.device = device;
        });
        window.glob.device = "mobile";
        expect(pinch([ day("2026-10-14"), day("2026-10-16") ], [ 200, 147, 145, 93, 91 ]))
            .toEqual([ "days", "months", "months", "years" ]);
    });

    it("goes up and down a view on Ctrl+Minus and Ctrl+Plus, and moves the focus along", () => {
        const { onMonthChanged } = renderWithHeader();
        const zoom = (key: string) => press(key, { ctrlKey: true }).defaultPrevented;
        // Outside the calendar, the keys zoom the page.
        expect(zoom("-")).toBe(false);
        day("2026-10-01")?.focus();

        expect(zoom("-")).toBe(true);
        expect(focusedMonth()).toBe("2026-01");
        zoom("-");
        expect(focusedYear()).toBe("2022");
        expect(zoom("-")).toBe(true);
        zoom("+");
        expect(labelText()).toBe("2026");
        expect(focusedMonth()).toBe("2026-01");
        zoom("=");
        expect(focused()).toBe("2026-10-01");
        expect(zoom("+")).toBe(true);
        expect(views()).toEqual([ "days" ]);

        // From the header, the focus stays there.
        arrows().next?.focus();
        expect(zoom("-")).toBe(true);
        expect(labelText()).toBe("2026");
        expect(document.activeElement).toBe(arrows().next);
        expect(onMonthChanged).not.toHaveBeenCalled();
    });

    it("moves by period on Page Up and Page Down in the header, as its arrows do", () => {
        const layout = stubYearsLayout();
        try {
            const { onMonthChanged } = renderWithHeader();
            label()?.focus();
            expect(press("PageDown").defaultPrevented).toBe(true);
            expect(labelText()).toBe("calendar.november 2026");
            arrows().previous?.focus();
            press("PageUp");
            press("PageUp");
            expect(labelText()).toBe("calendar.september 2026");
            // Ctrl+Page Up switches tabs in the desktop app.
            expect(press("PageUp", { ctrlKey: true }).defaultPrevented).toBe(false);

            act(() => label()?.click());
            arrows().next?.focus();
            press("PageDown");
            expect(labelText()).toBe("2027");

            act(() => label()?.click());
            const scrollBy = vi.spyOn(yearsView(), "scrollBy");
            arrows().previous?.focus();
            press("PageUp");
            expect(scrollBy).toHaveBeenCalledExactlyOnceWith(
                { top: -layout.height, behavior: "instant" });
            expect(onMonthChanged.mock.calls.map(([ value ]) => value.format("YYYY-MM")))
                .toEqual([ "2026-11", "2026-10", "2026-09", "2027-09" ]);
        } finally {
            layout.restore();
        }
    });

    it("names Backspace in the label's tooltip, and Page Up and Down in the arrows'", async () => {
        await loadTooltips();
        renderWithHeader();
        expect(tooltipOf(label())).toBe("calendar.select_month (keyboard_shortcut_keys.backspace)");
        expect(tooltipOf(arrows().previous))
            .toBe("calendar.month_previous (keyboard_shortcut_keys.page_up)");
        expect(tooltipOf(arrows().next))
            .toBe("calendar.month_next (keyboard_shortcut_keys.page_down)");

        act(() => label()?.click());
        expect(tooltipOf(label())).toBe("calendar.select_year (keyboard_shortcut_keys.backspace)");
        expect(tooltipOf(arrows().next))
            .toBe("calendar.year_next (keyboard_shortcut_keys.page_down)");

        // The label of the years opens nothing.
        act(() => label()?.click());
        expect(tooltipOf(label())).toBeUndefined();
        expect(tooltipOf(arrows().previous))
            .toBe("calendar.years_previous (keyboard_shortcut_keys.page_up)");
    });

    describe("of the months", () => {
        it("marks the active and this month, and moves the focus by month, row and year", () => {
            const onMonthChanged = vi.fn();
            const onViewChanged = vi.fn();
            renderCalendar({
                month: "2026-10", activeDate: "2026-03-14", view: "months", markDayNotes: false,
                onMonthChanged, onViewChanged
            });
            expect(month("2026-03")?.classList.contains("calendar-date-active")).toBe(true);
            expect(month("2026-10")?.classList.contains("calendar-date-today")).toBe(true);
            // The focus starts on the active month, not on the month of the days shown.
            expect(monthTabStops()).toEqual([ "2026-03" ]);
            // A menu or a panel around the grid leaves these keys to it.
            expect(host.querySelector<HTMLElement>(".calendar-months-view")?.dataset.menuKeys)
                .toBe("ArrowUp ArrowDown");
            month("2026-10")?.focus();

            press("ArrowRight");
            press("ArrowRight");
            expect(focusedMonth()).toBe("2026-12");
            press("ArrowRight");
            expect(focusedMonth()).toBe("2027-01");
            press("ArrowUp");
            expect(focusedMonth()).toBe("2026-10");
            press("PageDown");
            expect(focusedMonth()).toBe("2027-10");
            press("Home");
            expect(focusedMonth()).toBe("2027-01");
            withRightToLeft(() => press("ArrowLeft"));
            expect(focusedMonth()).toBe("2027-02");
            withRightToLeft(() => press("ArrowRight"));
            expect(focusedMonth()).toBe("2027-01");
            press("End");
            expect(focusedMonth()).toBe("2027-12");
            expect(press("ArrowLeft", { ctrlKey: true }).defaultPrevented).toBe(false);
            expect(onMonthChanged.mock.calls)
                .toEqual([ [ "2027-01" ], [ "2026-10" ], [ "2027-10" ] ]);

            press("Enter");
            expect(onMonthChanged).toHaveBeenLastCalledWith("2027-12");
            expect(onViewChanged).toHaveBeenCalledExactlyOnceWith("days");
            expect(focused()).toBe("2027-12-01");
        });

        it("starts the focus on January in a year that the active day is not in", () => {
            renderCalendar({
                month: "2027-10", activeDate: "2026-03-14", view: "months", markDayNotes: false
            });
            expect(monthTabStops()).toEqual([ "2027-01" ]);
        });

        it("moves to the year before or after on a swipe, and on the wheel if enabled", () => {
            const onMonthChanged = vi.fn();
            const props: MonthCalendarProps = {
                month: "2026-10", view: "months", markDayNotes: false, onMonthChanged
            };
            renderCalendar(props);
            const overMonths = () => view("months").querySelector(".calendar-cell");

            // Without `enableScrollWheel`, the wheel scrolls the page.
            expect(wheel(overMonths(), 100, 500).defaultPrevented).toBe(false);
            expect(onMonthChanged).not.toHaveBeenCalled();
            swipeOver(month("2026-05"), 300, 100);
            expect(onMonthChanged).toHaveBeenLastCalledWith("2027-10");
            expect(labelText()).toBe("2027");

            renderCalendar({ ...props, enableScrollWheel: true });
            // The first event of a turn steps at once; the next ones once they add up to a notch.
            expect(wheel(overMonths(), 100, 1000).defaultPrevented).toBe(true);
            expect(onMonthChanged).toHaveBeenLastCalledWith("2028-10");
            wheel(overMonths(), 50, 1050);
            expect(onMonthChanged).toHaveBeenCalledTimes(2);
            wheel(overMonths(), 50, 1100);
            expect(onMonthChanged).toHaveBeenLastCalledWith("2029-10");
            // After a rest, a small turn steps too. Firefox counts three lines to a notch.
            wheel(overMonths(), -2, 1400);
            expect(onMonthChanged).toHaveBeenLastCalledWith("2028-10");
            wheel(overMonths(), -3, 1450, { deltaMode: WheelEvent.DOM_DELTA_LINE });
            expect(onMonthChanged).toHaveBeenLastCalledWith("2027-10");
            wheel(overMonths(), -1, 1800);
            expect(onMonthChanged).toHaveBeenLastCalledWith("2026-10");

            // A sideways turn is left alone, and a turn with Ctrl goes to another view.
            expect(wheel(overMonths(), 5, 2500, { deltaX: 50 }).defaultPrevented).toBe(false);
            wheel(overMonths(), -100, 3000, { ctrlKey: true });
            expect(views()).toEqual([ "days" ]);
            expect(onMonthChanged).toHaveBeenCalledTimes(6);
        });

        it("disables the months outside the range, and keeps the focus off them", () => {
            const onMonthChanged = vi.fn();
            const onViewChanged = vi.fn();
            // Picking the end of a range that starts on 15 March: the focus starts on March, as
            // the months before it are disabled.
            renderCalendar({
                month: "2026-01", mode: "rangeEnd", startDate: "2026-03-15", view: "months",
                markDayNotes: false, onMonthChanged, onViewChanged
            });
            expect(disabledMonths()).toEqual([ "2026-01", "2026-02" ]);
            expect(month("2026-02")?.getAttribute("aria-disabled")).toBe("true");
            expect(month("2026-03")?.hasAttribute("aria-disabled")).toBe(false);
            expect(monthTabStops()).toEqual([ "2026-03" ]);

            act(() => month("2026-02")?.click());
            expect(onViewChanged).not.toHaveBeenCalled();

            month("2026-03")?.focus();
            for (const key of [ "ArrowLeft", "ArrowUp", "Home", "PageUp" ]) {
                expect(press(key).defaultPrevented).toBe(true);
            }
            expect(focusedMonth()).toBe("2026-03");
            expect(onMonthChanged).not.toHaveBeenCalled();
            press("ArrowRight");
            expect(focusedMonth()).toBe("2026-04");
            // Home would land on January, so the focus stays instead of stopping at March.
            press("Home");
            expect(focusedMonth()).toBe("2026-04");

            // Picking the start of a range that ends on 20 July: the months after it are disabled.
            act(() => render(null, host));
            renderCalendar({
                month: "2026-10", mode: "rangeStart", endDate: "2026-07-20", view: "months",
                markDayNotes: false
            });
            expect(disabledMonths())
                .toEqual([ "2026-08", "2026-09", "2026-10", "2026-11", "2026-12" ]);
            expect(monthTabStops()).toEqual([ "2026-01" ]);

            // No month of 2027 can be picked, so the arrow does not go there.
            expect(arrows().next?.disabled).toBe(true);
            act(() => arrows().next?.click());
            expect(labelText()).toBe("2026");

            // Nor in 2026, this month included, for a range that ends in 2025.
            act(() => render(null, host));
            renderCalendar({
                month: "2026-10", mode: "rangeStart", endDate: "2025-07-20", view: "months",
                markDayNotes: false
            });
            expect(disabledMonths()).toHaveLength(12);
            expect(monthTabStops()).toEqual([]);
        });
    });

    describe("of the years", () => {
        it("open on the year in the middle, and render only the rows near the visible ones", () => {
            const layout = stubYearsLayout();
            try {
                renderCalendar({
                    month: "2026-10", activeDate: "2025-01-04", view: "years", markDayNotes: false
                });
                // The rows hold 2025 to 2027, 341 rows after the row of 999 to 1001.
                expect(yearsGrid()).toEqual([ "3", "3" ]);
                expect(yearsView().scrollTop).toBe(341 * layout.rowHeight);
                expect(yearCells().slice(0, 3)).toEqual([ "2004", "2005", "2006" ]);
                expect(yearCells().at(-1)).toBe("2048");
                expect(yearTabStops()).toEqual([ "2025" ]);
                expect(year("2026")?.classList.contains("calendar-date-today")).toBe(true);
                expect(year("2025")?.classList.contains("calendar-date-active")).toBe(true);

                // Scrolled out of view, the focused and the active year leave the tab stop to the
                // first year shown.
                act(() => year("2026")?.focus());
                expect(yearTabStops()).toEqual([ "2026" ]);
                scrollYears(0);
                expect(yearCells().slice(0, 2)).toEqual([ "1000", "1001" ]);
                expect(host.querySelector(".calendar-years-window > span.calendar-cell"))
                    .not.toBeNull();
                expect(yearTabStops()).toEqual([ "1000" ]);

                scrollYears(yearsView().scrollHeight - layout.height);
                expect(yearCells().at(-1)).toBe("9999");
                expect(yearTabStops()).toEqual([ "9993" ]);

                // An active year that is rendered but out of view does not take the focus.
                act(() => render(null, host));
                renderCalendar({
                    month: "2026-10", activeDate: "2019-05-04", view: "years", markDayNotes: false
                });
                expect(year("2019")).not.toBeNull();
                expect(yearTabStops()).toEqual([ "2022" ]);
            } finally {
                layout.restore();
            }
        });

        it("move the focus by year, row and page, scrolling the focused year into view", () => {
            const layout = stubYearsLayout();
            try {
                const onMonthChanged = vi.fn();
                const onViewChanged = vi.fn();
                renderCalendar({
                    month: "2026-10", view: "years", markDayNotes: false,
                    onMonthChanged, onViewChanged
                });
                const view = yearsView();
                const rowTop = (row: number) => row * layout.rowHeight;
                year("2026")?.focus();

                press("ArrowRight");
                press("ArrowDown");
                expect(focusedYear()).toBe("2030");
                expect(view.scrollTop).toBe(rowTop(341));
                press("ArrowDown");
                expect(focusedYear()).toBe("2033");
                expect(view.scrollTop).toBe(rowTop(345) - layout.height);
                press("PageUp");
                expect(focusedYear()).toBe("2024");
                expect(view.scrollTop).toBe(rowTop(341));
                press("Home");
                expect(focusedYear()).toBe("2022");
                press("End");
                expect(focusedYear()).toBe("2024");

                // A key can move to a year beyond the rendered rows.
                scrollYears(rowTop(346));
                expect(year("2015")).toBeNull();
                press("PageUp");
                expect(focusedYear()).toBe("2015");
                expect(view.scrollTop).toBe(rowTop(338));

                press("Enter");
                expect(onMonthChanged).toHaveBeenCalledExactlyOnceWith("2015-10");
                expect(onViewChanged).toHaveBeenCalledExactlyOnceWith("months");
                expect(focusedMonth()).toBe("2015-01");
            } finally {
                layout.restore();
            }
        });

        it("disable the years outside the range, and keep the focus off them", () => {
            const layout = stubYearsLayout();
            try {
                const onMonthChanged = vi.fn();
                const onViewChanged = vi.fn();
                // Picking the end of a range that starts in 2026: the view opens on 2026, as the
                // years before it are disabled. The rows from 2004 to 2048 are rendered.
                renderCalendar({
                    month: "2024-10", mode: "rangeEnd", startDate: "2026-03-15", view: "years",
                    markDayNotes: false, onMonthChanged, onViewChanged
                });
                const before = disabledYears();
                expect([ before[0], before.at(-1), before.length ]).toEqual([ "2004", "2025", 22 ]);
                expect(year("2025")?.getAttribute("aria-disabled")).toBe("true");
                expect(year("2026")?.hasAttribute("aria-disabled")).toBe(false);
                expect(yearTabStops()).toEqual([ "2026" ]);

                act(() => year("2025")?.click());
                expect(onViewChanged).not.toHaveBeenCalled();

                year("2026")?.focus();
                for (const key of [ "ArrowLeft", "ArrowUp", "PageUp" ]) {
                    expect(press(key).defaultPrevented).toBe(true);
                }
                expect(focusedYear()).toBe("2026");
                press("End");
                expect(focusedYear()).toBe("2027");
                // Page Up would land on 2018, so the focus stays instead of stopping at 2026.
                press("PageUp");
                expect(focusedYear()).toBe("2027");
                expect(onMonthChanged).not.toHaveBeenCalled();

                // Picking the start of a range that ends in 2026: the years after it are
                // disabled.
                act(() => render(null, host));
                renderCalendar({
                    month: "2028-10", mode: "rangeStart", endDate: "2026-07-20", view: "years",
                    markDayNotes: false
                });
                const after = disabledYears();
                expect([ after[0], after.at(-1), after.length ]).toEqual([ "2027", "2048", 22 ]);
                // The view opens on 2026, and the focus starts on the first year shown.
                expect(yearTabStops()).toEqual([ "2022" ]);

                // A range that starts beyond the rows around the month shown: the view opens on
                // 2050, with its row of 2049 to 2051 in the middle.
                act(() => render(null, host));
                renderCalendar({
                    month: "2026-10", mode: "rangeEnd", startDate: "2050-03-15", view: "years",
                    markDayNotes: false
                });
                expect(yearsView().scrollTop).toBe(349 * layout.rowHeight);
                expect([ yearCells()[0], yearCells().at(-1) ]).toEqual([ "2028", "2072" ]);
                expect(yearTabStops()).toEqual([ "2050" ]);
            } finally {
                layout.restore();
            }
        });

        it("show the columns and the rows given, each odd and at least 3", () => {
            const layout = stubYearsLayout();
            try {
                // 6 by 4 shows 7 by 5: 2026 is in the middle of the rows from 2009 to 2043, and
                // two pages of rows are rendered on each side.
                const props: MonthCalendarProps = {
                    month: "2026-10", activeDate: "2043-05-04", view: "years", markDayNotes: false,
                    yearsGridSize: { columns: 6, rows: 4 }
                };
                renderCalendar(props);
                expect(yearsGrid()).toEqual([ "7", "5" ]);
                expect(yearsView().scrollTop).toBe(145 * layout.rowHeight);
                expect(yearCells()).toHaveLength(25 * 7);
                expect([ yearCells()[0], yearCells().at(-1) ]).toEqual([ "1939", "2113" ]);
                expect(yearTabStops()).toEqual([ "2043" ]);

                year("2026")?.focus();
                press("ArrowDown");
                expect(focusedYear()).toBe("2033");
                press("End");
                expect(focusedYear()).toBe("2036");
                press("Home");
                expect(focusedYear()).toBe("2030");
                press("ArrowUp");
                expect(focusedYear()).toBe("2023");
                press("PageDown");
                expect(focusedYear()).toBe("2058");
                expect(yearsView().scrollTop).toBe(148 * layout.rowHeight);

                // A new size shows at once. A side under 3, or not a number, counts as 3, and a
                // fraction counts as the next odd number.
                renderCalendar({ ...props, yearsGridSize: { columns: 1, rows: Number.NaN } });
                expect(yearsGrid()).toEqual([ "3", "3" ]);
                renderCalendar({ ...props, yearsGridSize: { columns: 5.2, rows: 3 } });
                expect(yearsGrid()).toEqual([ "7", "3" ]);

                // Near the first and the last year, the rows shown start at the top and end at
                // the bottom, so 1022 is shown in the last row and 9976 in the first.
                const fiveByFive: MonthCalendarProps = {
                    view: "years", markDayNotes: false, yearsGridSize: { columns: 5, rows: 5 }
                };
                act(() => render(null, host));
                renderCalendar({ ...fiveByFive, month: "1001-10", activeDate: "1022-01-01" });
                expect(yearsView().scrollTop).toBe(0);
                expect(yearTabStops()).toEqual([ "1022" ]);
                act(() => render(null, host));
                renderCalendar({ ...fiveByFive, month: "9998-10" });
                expect(yearsView().scrollTop).toBe(1796 * layout.rowHeight);
                expect(yearTabStops()).toEqual([ "9976" ]);
                expect([ yearCells()[0], yearCells().at(-1) ]).toEqual([ "9876", "9999" ]);
            } finally {
                layout.restore();
            }
        });
    });
});

describe("zooming between views", () => {
    let frames: ReturnType<typeof fakeFrames>;

    beforeEach(() => {
        frames = fakeFrames();
        stubRects();
    });

    it("shrinks the days into their month as the months fade in, and grows them back", () => {
        renderWithHeader();
        act(() => label()?.click());
        expect(views()).toEqual([ "days inert", "months" ]);
        const days = view("days");
        const months = view("months");
        expect(zoomOf(days)).toEqual({ x: 0, y: 0, scale: 1, opacity: 1 });
        expect(months.style.opacity).toBe("0");

        const steps = settle(frames,
            () => ({ ...zoomOf(days), upper: Number(months.style.opacity) }));
        const scales = steps.map((step) => step.scale);
        expect(scales.length).toBeGreaterThan(5);
        expect(scales).toEqual([ ...scales ].sort((a, b) => b - a));
        // October is the first cell of the fourth row, 100 by 60 px in an area of 300 by 240 px:
        // the days shrink to a quarter, in the middle of it.
        const last = steps.at(-1);
        const level = (1 - (last?.scale ?? 1)) / 0.75;
        expect(level).toBeGreaterThan(0.99);
        expect((last?.x ?? 0) / level).toBeCloseTo(100 / 24);
        expect((last?.y ?? 0) / level).toBeCloseTo(75);
        expect(last?.opacity).toBeCloseTo(1 - level);
        expect(last?.upper).toBeCloseTo(level);
        expect(views()).toEqual([ "days hidden inert", "months" ]);
        expect([ days.style.transform, days.style.opacity, months.style.opacity ])
            .toEqual([ "", "", "" ]);

        // Picking March grows its days out of its cell, without sliding them in from October.
        act(() => month("2026-03")?.click());
        expect(views()).toEqual([ "days", "months inert" ]);
        const start = zoomOf(days);
        expect(start.x).toBeCloseTo(200 / 3 + 100 / 24);
        expect([ start.y, start.scale, start.opacity ]).toEqual([ 0, 0.25, 0 ]);
        expect(days.querySelector(".swipe-pages-sliding")).toBeNull();
        expect(shownMonth()).toBe("2026-03");
        settle(frames, () => zoomOf(days));
        expect(views()).toEqual([ "days" ]);
        expect(days.style.transform).toBe("");
        expect(frames.isPending).toBe(false);
    });

    it("shrinks the months into their year as the years fade in", () => {
        renderWithHeader();
        act(() => label()?.click());
        settle(frames, () => undefined);
        act(() => label()?.click());
        expect(views()).toEqual([ "days hidden inert", "months inert", "years" ]);

        // The months shrink to a third, into the cell of 2026.
        const steps = settle(frames, () => zoomOf(view("months")));
        const last = steps.at(-1);
        const level = (1 - (last?.scale ?? 1)) * 1.5;
        expect(level).toBeGreaterThan(0.99);
        expect((last?.x ?? 0) / level).toBeCloseTo(100 / 3);
        expect((last?.y ?? 0) / level).toBeCloseTo(100 / 2.4);
        expect(views()).toEqual([ "days hidden inert", "years" ]);
    });

    it("turns around where it is when the view goes back, and stops when unmounted", () => {
        renderWithHeader();
        act(() => label()?.click());
        for (let count = 0; count < 5; count++) frames.step();
        const before = zoomOf(view("days"));
        expect(before.scale).toBeLessThan(0.9);

        act(() => month("2026-10")?.click());
        expect(views()).toEqual([ "days", "months inert" ]);
        expect(zoomOf(view("days")).scale).toBeCloseTo(before.scale);
        frames.step();
        // Still moving toward the months a frame later, as it keeps its speed.
        expect(zoomOf(view("days")).scale).toBeLessThan(before.scale);
        settle(frames, () => zoomOf(view("days")));
        expect(views()).toEqual([ "days" ]);

        act(() => label()?.click());
        frames.step();
        act(() => render(null, host));
        expect(frames.isPending).toBe(false);
    });

    it("goes on through the next views without a jump when the view changes again", () => {
        renderWithHeader();
        const names: CalendarView[] = [ "days", "months", "years" ];
        /** How opaque each view is, 0 when it is not drawn. */
        const opacities = () => names.map((name) => {
            const element = host.querySelector<HTMLElement>(`.calendar-${name}-view`);
            if (!element || element.classList.contains("calendar-view-hidden")) return 0;
            return Number(element.style.opacity || 1);
        });
        /** Zooms by `deltaY` twice, 5 frames apart, and returns the opacities in each frame. */
        const zoomTwice = (deltaY: number) => {
            const turn = (time: number) => {
                const area = host.querySelector(".calendar-views");
                wheel(area, deltaY, time, { ctrlKey: true });
                return opacities();
            };
            const start = [ opacities(), turn(1000) ];
            for (let count = 0; count < 5; count++) {
                frames.step();
                start.push(opacities());
            }
            const second = turn(1080);
            expect(second).toEqual(start.at(-1));
            return [ ...start, second, ...settle(frames, opacities), opacities() ];
        };
        const getLargestStep = (steps: number[][]) => Math.max(...steps.slice(1)
            .flatMap((step, index) => step.map((value, at) => Math.abs(value - steps[index][at]))));

        const up = zoomTwice(100);
        expect(up[0]).toEqual([ 1, 0, 0 ]);
        expect(up.at(-1)).toEqual([ 0, 0, 1 ]);
        expect(getLargestStep(up)).toBeLessThan(0.3);
        expect(views()).toEqual([ "days hidden inert", "years" ]);
        // The months come fully into view on the way.
        expect(Math.max(...up.map(([ , months ]) => months))).toBeGreaterThan(0.8);

        const down = zoomTwice(-100);
        expect(down.at(-1)).toEqual([ 1, 0, 0 ]);
        expect(getLargestStep(down)).toBeLessThan(0.3);
        expect(views()).toEqual([ "days" ]);
        expect(view("days").style.transform).toBe("");
        expect(frames.isPending).toBe(false);
    });

    it("zooms from the days to the years through the months", () => {
        const props = { month: "2026-10", markDayNotes: false };
        renderCalendar(props);
        renderCalendar({ ...props, view: "years" });
        expect(views()).toEqual([ "days inert", "months inert", "years" ]);
        expect([ view("days"), view("months"), view("years") ].map(({ style }) => style.opacity))
            .toEqual([ "1", "0", "0" ]);

        const steps = settle(frames,
            () => ({ views: views().join(), months: view("months").style.transform }));
        expect(steps[0]).toEqual({ views: "days inert,months inert,years", months: "" });
        expect(steps.at(-1)?.views).toBe("days hidden inert,months inert,years");
        // The months shrink into the cell of 2026, to a third in the middle of the years.
        const [ x, y, scale ] = (steps.at(-1)?.months.match(/[\d.]+/g) ?? []).map(Number);
        const level = (1 - scale) * 1.5;
        expect(level).toBeGreaterThan(0.99);
        expect(x / level).toBeCloseTo(100 / 3);
        expect(y / level).toBeCloseTo(100 / 2.4);
        expect(views()).toEqual([ "days hidden inert", "years" ]);
        expect(view("years").style.opacity).toBe("");
    });
});

describe("time", () => {
    beforeEach(() => {
        document.body.classList.add("motion-disabled");
    });

    afterEach(() => {
        document.body.classList.remove("motion-disabled");
        options.set("formattingLocale", "");
    });

    it("picks the hour, the minute and AM or PM in columns beside the days", () => {
        const onTimeChanged = vi.fn();
        const props = {
            month: "2026-10", markDayNotes: false, hasTime: true, time: "14:05", onTimeChanged
        };
        renderCalendar(props);
        expect(host.querySelector(".calendar-dropdown-widget")?.classList
            .contains("calendar-has-time")).toBe(true);
        expect(host.querySelector(".calendar-with-time > .calendar-date-part .calendar-header"))
            .not.toBeNull();
        expect(host.querySelector(".calendar-with-time > .calendar-time")
            ?.getAttribute("aria-label")).toBe("calendar.dates.time");
        expect(timeColumns()).toEqual([
            [ "calendar.time_picker.hour", "2" ],
            [ "calendar.time_picker.minute", "05" ],
            [ "calendar.time_picker.period", "PM" ]
        ]);
        expect(timeLabels("hours")).toEqual([
            "12", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"
        ]);
        expect(timeLabels("minutes").slice(0, 3)).toEqual([ "00", "01", "02" ]);
        // A colon separates the hours from the minutes, and the column of AM and PM has no arrows.
        const separator = host.querySelector(".calendar-time-hours + .calendar-time-separator");
        expect([ separator?.textContent, separator?.getAttribute("aria-hidden") ])
            .toEqual([ ":", "true" ]);
        expect(separator?.nextElementSibling?.classList.contains("calendar-time-minutes"))
            .toBe(true);
        expect([ "hours", "minutes", "period" ].map((column) => host.querySelectorAll(
            `.calendar-time-${column} .picker-column-arrow`).length)).toEqual([ 2, 2, 0 ]);

        act(() => timeRow("hours", 4)?.click());
        expect(onTimeChanged).toHaveBeenLastCalledWith("16:05");
        act(() => timeRow("period", 0)?.click());
        expect(onTimeChanged).toHaveBeenLastCalledWith("04:05");
        // 12 AM is midnight, and 12 PM is noon.
        act(() => timeRow("hours", 0)?.click());
        expect(onTimeChanged).toHaveBeenLastCalledWith("00:05");
        act(() => timeRow("minutes", 59)?.click());
        expect(onTimeChanged).toHaveBeenLastCalledWith("00:59");
        act(() => timeRow("period", 1)?.click());
        expect(onTimeChanged).toHaveBeenLastCalledWith("12:59");

        // The columns show the time picked until `time` changes.
        expect(timeColumns().map(([ , value ]) => value)).toEqual([ "12", "59", "PM" ]);
        renderCalendar({ ...props, time: "09:30" });
        expect(timeColumns().map(([ , value ]) => value)).toEqual([ "9", "30", "AM" ]);
        expect(onTimeChanged).toHaveBeenCalledTimes(5);

        // Home and End go to 1 and to 12, as the column reads the hours from 1 to 12.
        act(() => host.querySelector<HTMLElement>(".calendar-time-hours")?.focus());
        press("Home");
        press("End");
        expect(onTimeChanged.mock.calls.slice(5)).toEqual([ [ "01:30" ], [ "00:30" ] ]);
    });

    it("runs the hours from 00 to 23 on a 24-hour clock, by default the locale's clock", () => {
        const onTimeChanged = vi.fn();
        const props = { month: "2026-10", markDayNotes: false, hasTime: true, onTimeChanged };
        renderCalendar({ ...props, time: "14:05", is24HourClock: true });
        expect(timeColumns()).toEqual([
            [ "calendar.time_picker.hour", "14" ],
            [ "calendar.time_picker.minute", "05" ]
        ]);
        expect(timeLabels("hours")).toHaveLength(24);
        act(() => timeRow("hours", 23)?.click());
        expect(onTimeChanged).toHaveBeenLastCalledWith("23:05");

        // A time that does not read is midnight.
        options.set("formattingLocale", "de");
        renderCalendar({ ...props, time: "25:00" });
        expect(timeColumns().map(([ , value ]) => value)).toEqual([ "00", "00" ]);
        renderCalendar({ ...props, time: "14:05", is24HourClock: false });
        expect(timeColumns().map(([ , value ]) => value)).toEqual([ "2", "05", "PM" ]);

        renderCalendar({ month: "2026-10", markDayNotes: false });
        expect(host.querySelector(".calendar-time, .calendar-with-time, .calendar-has-time"))
            .toBeNull();
    });

    it("moves a column a value for each notch of the wheel if enabled", () => {
        const onTimeChanged = vi.fn();
        const props: MonthCalendarProps = {
            month: "2026-10", markDayNotes: false, hasTime: true, time: "14:05", onTimeChanged
        };
        renderCalendar(props);
        const minutes = () => host.querySelector(".calendar-time-minutes");

        // Without `enableScrollWheel`, the wheel scrolls the page.
        expect(wheel(minutes(), 100, 1000).defaultPrevented).toBe(false);
        expect(onTimeChanged).not.toHaveBeenCalled();

        renderCalendar({ ...props, enableScrollWheel: true });
        expect(wheel(minutes(), 100, 2000).defaultPrevented).toBe(true);
        expect(onTimeChanged).toHaveBeenCalledExactlyOnceWith("14:06");
    });

    it("fits the columns to the height of the days and their header beside them", () => {
        // happy-dom lays nothing out: the calendar's height is given, and the columns are nine
        // rows of `2em`.
        let datePartHeight = 229;
        vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
            this: Element
        ) {
            if (this.classList.contains("calendar-date-part")) {
                return DOMRect.fromRect({ height: datePartHeight });
            }
            const isTime = this.classList.contains("calendar-time");
            const height = isTime ? 18 * parseFloat(getComputedStyle(this).fontSize) : 0;
            return DOMRect.fromRect({ height });
        });
        let notify: ResizeObserverCallback = () => {};
        const observed: Element[] = [];
        const disconnect = vi.fn();
        vi.stubGlobal("ResizeObserver", class {
            constructor(callback: ResizeObserverCallback) { notify = callback; }
            observe(element: Element) { observed.push(element); }
            disconnect = disconnect;
        });
        onTestFinished(() => {
            vi.unstubAllGlobals();
        });

        renderCalendar({ month: "2026-10", markDayNotes: false, hasTime: true, time: "14:05" });
        const time = host.querySelector<HTMLElement>(".calendar-with-time > .calendar-time");
        const fontSize = () => parseFloat(time?.style.fontSize ?? "");
        expect(fontSize()).toBeCloseTo(229 / 18, 5);
        expect(observed).toEqual([ host.querySelector(".calendar-date-part") ]);

        // A font that loads or another theme changes the calendar's height, and the columns
        // follow.
        datePartHeight = 252;
        act(() => notify([], {} as ResizeObserver));
        expect(fontSize()).toBeCloseTo(252 / 18, 5);
        // A hidden calendar measures nothing, and the columns keep their size.
        datePartHeight = 0;
        act(() => notify([], {} as ResizeObserver));
        expect(fontSize()).toBeCloseTo(252 / 18, 5);

        act(() => render(null, host));
        expect(disconnect).toHaveBeenCalledOnce();

        // A new mode keeps the columns of an optional time, and their fit.
        const range = {
            hasTime: true, isTimeRequired: false, startDate: dayjs.utc("2026-10-14"),
            endDate: dayjs.utc("2026-10-20")
        };
        datePartHeight = 252;
        renderWithHeader({ ...range, mode: "rangeStart" });
        const columns = host.querySelector<HTMLElement>(".calendar-with-time > .calendar-time");
        const columnsFontSize = () => parseFloat(columns?.style.fontSize ?? "");
        renderWithHeader({ ...range, mode: "rangeEnd" });
        expect(host.querySelector(".calendar-with-time > .calendar-time")).toBe(columns);
        expect(columnsFontSize()).toBeCloseTo(252 / 18, 5);
        expect(disconnect).toHaveBeenCalledOnce();
        datePartHeight = 275;
        act(() => notify([], {} as ResizeObserver));
        expect(columnsFontSize()).toBeCloseTo(275 / 18, 5);
    });

    describe("in a range", () => {
        /** A range that starts and ends on 14 October 2026, picked on a 24-hour clock. */
        const ONE_DAY: MonthCalendarProps = {
            month: "2026-10", markDayNotes: false, hasTime: true, is24HourClock: true,
            startDate: "2026-10-14", endDate: "2026-10-14", time: "06:00", startTime: "09:15",
            endTime: "17:30"
        };

        it("picks the start or the end, and not past the other end on its day", () => {
            const onTimeChanged = vi.fn();
            const props = { ...ONE_DAY, mode: "rangeStart", onTimeChanged } as const;
            renderCalendar(props);
            expect(timeValues()).toEqual([ "09", "15" ]);
            expect(timeLimits()).toEqual([ [ "0", "17" ], [ "0", "59" ] ]);
            expect([ 17, 18, 23 ].map((hour) => isTimeDisabled("hours", hour)))
                .toEqual([ false, true, true ]);

            act(() => timeRow("hours", 18)?.click());
            expect(onTimeChanged).not.toHaveBeenCalled();
            act(() => timeRow("hours", 17)?.click());
            expect(onTimeChanged).toHaveBeenLastCalledWith("17:15");
            expect(timeLimits()).toEqual([ [ "0", "17" ], [ "0", "30" ] ]);
            act(() => timeRow("minutes", 45)?.click());
            act(() => timeRow("minutes", 30)?.click());
            expect(onTimeChanged.mock.calls).toEqual([ [ "17:15" ], [ "17:30" ] ]);

            renderCalendar({ ...props, mode: "rangeEnd" });
            expect(timeValues()).toEqual([ "17", "30" ]);
            expect(timeLimits()).toEqual([ [ "9", "23" ], [ "0", "59" ] ]);
            act(() => timeRow("hours", 9)?.click());
            expect(onTimeChanged).toHaveBeenLastCalledWith("09:30");
            expect(timeLimits()).toEqual([ [ "9", "23" ], [ "15", "59" ] ]);

            // On other days, before the day is picked and in the single mode, every time can be
            // picked.
            renderCalendar({ ...props, mode: "rangeEnd", endDate: "2026-10-15" });
            expect(timeLimits()).toEqual([ [ "0", "23" ], [ "0", "59" ] ]);
            renderCalendar({ ...props, mode: "rangeStart", startDate: "2026-10-13" });
            expect(timeLimits()).toEqual([ [ "0", "23" ], [ "0", "59" ] ]);
            renderCalendar({ ...props, mode: "rangeStart", startDate: undefined });
            expect(timeLimits()).toEqual([ [ "0", "23" ], [ "0", "59" ] ]);
            renderCalendar({ ...props, mode: "single", activeDate: "2026-10-14" });
            expect(timeValues()).toEqual([ "06", "00" ]);
            expect(timeLimits()).toEqual([ [ "0", "23" ], [ "0", "59" ] ]);

            // Another mode shows its own time, also when both ends have the same time.
            const sameTimes = { ...props, startTime: "12:00", endTime: "12:00" };
            renderCalendar(sameTimes);
            act(() => timeRow("hours", 11)?.click());
            renderCalendar({ ...sameTimes, mode: "rangeEnd" });
            expect(timeValues()).toEqual([ "12", "00" ]);
        });

        it("disables AM or PM and the hours outside the range on a 12-hour clock", () => {
            const onTimeChanged = vi.fn();
            renderCalendar({
                ...ONE_DAY, mode: "rangeEnd", is24HourClock: false, startTime: "14:30",
                endTime: "16:00", onTimeChanged
            });
            expect(timeValues()).toEqual([ "4", "00", "PM" ]);
            expect(timeLimits()).toEqual([ [ "2", "11" ], [ "0", "59" ], [ "1", "1" ] ]);
            expect([ isTimeDisabled("period", 0), isTimeDisabled("hours", 1) ])
                .toEqual([ true, true ]);

            // At 2 PM, the minutes move to those of the start.
            act(() => timeRow("hours", 2)?.click());
            expect(onTimeChanged).toHaveBeenCalledExactlyOnceWith("14:30");
            expect(timeValues()).toEqual([ "2", "30", "PM" ]);
            expect(timeLimits()[1]).toEqual([ "30", "59" ]);

            renderCalendar({
                ...ONE_DAY, mode: "rangeStart", is24HourClock: false, startTime: "09:00",
                endTime: "10:45"
            });
            expect(timeLimits()).toEqual([ [ "0", "10" ], [ "0", "59" ], [ "0", "0" ] ]);
        });

        it("moves the time into the range when a click picks the day of the other end", () => {
            const onDateClicked = vi.fn();
            const onTimeChanged = vi.fn();
            const props = {
                ...ONE_DAY, mode: "rangeEnd", endDate: "2026-10-20", startTime: "14:30",
                endTime: "10:00", onDateClicked, onTimeChanged
            } as const;
            renderCalendar(props);
            act(() => day("2026-10-15")?.click());
            expect(onTimeChanged).not.toHaveBeenCalled();
            act(() => day("2026-10-14")?.click());
            expect(onDateClicked.mock.calls).toEqual([ [ "2026-10-15" ], [ "2026-10-14" ] ]);
            expect(onTimeChanged).toHaveBeenCalledExactlyOnceWith("14:30");
            expect(timeValues()).toEqual([ "14", "30" ]);

            // A time within the range stays.
            renderCalendar({ ...props, endTime: "15:00" });
            act(() => day("2026-10-14")?.click());
            expect(onTimeChanged).toHaveBeenCalledTimes(1);

            renderCalendar({
                ...props, mode: "rangeStart", startDate: "2026-10-10", startTime: "18:00",
                endDate: "2026-10-14", endTime: "09:00"
            });
            act(() => day("2026-10-14")?.click());
            expect(onTimeChanged).toHaveBeenLastCalledWith("09:00");

            // Without the time columns, a click moves no time.
            renderCalendar({ ...props, hasTime: false });
            act(() => day("2026-10-14")?.click());
            expect(onTimeChanged).toHaveBeenCalledTimes(2);
        });

        it("shows a time given outside the range, which a move of a column takes into it", () => {
            const onTimeChanged = vi.fn();
            renderCalendar({ ...ONE_DAY, mode: "rangeStart", startTime: "20:30", onTimeChanged });
            expect(timeValues()).toEqual([ "20", "30" ]);
            expect(isTimeDisabled("hours", 20)).toBe(true);
            expect(onTimeChanged).not.toHaveBeenCalled();

            // The columns pick from 17:30, the nearest time within the range.
            expect(timeLimits()).toEqual([ [ "0", "17" ], [ "0", "30" ] ]);
            act(() => timeRow("minutes", 5)?.click());
            expect(onTimeChanged).toHaveBeenCalledExactlyOnceWith("17:05");
            expect(timeValues()).toEqual([ "17", "05" ]);

            act(() => render(null, host));
            renderCalendar({
                ...ONE_DAY, mode: "rangeEnd", is24HourClock: false, startTime: "20:30",
                endTime: "08:30", onTimeChanged
            });
            expect(timeValues()).toEqual([ "8", "30", "AM" ]);
            expect(timeLimits()).toEqual([ [ "8", "11" ], [ "30", "59" ], [ "1", "1" ] ]);
            act(() => timeRow("hours", 9)?.click());
            expect(onTimeChanged).toHaveBeenLastCalledWith("21:30");
            expect(timeValues()).toEqual([ "9", "30", "PM" ]);
        });
    });
});

describe("days in UTC mode", () => {
    describe("in Pacific/Apia", () => {
        useTimeZone("Pacific/Apia");

        it("shows each day of a month whose zone skipped a day, and marks the day once", () => {
            renderCalendar({ month: "2011-12", activeDate: "2011-12-30", markDayNotes: false });
            const days = gridDays();
            expect([ days.length, new Set(days).size ]).toEqual([ 42, 42 ]);
            // The grid starts on Monday, November 28.
            expect(days.slice(31, 34)).toEqual([ "2011-12-29", "2011-12-30", "2011-12-31" ]);
            expect(host.querySelectorAll(".calendar-date-active")).toHaveLength(1);
            expect(marks("2011-12-30")).toEqual([ "active" ]);
        });

        it("reads the days and the months back from their cells for the keys", () => {
            document.body.classList.add("motion-disabled");
            try {
                renderWithHeader();
                day("2026-10-14")?.focus();
                press("ArrowRight");
                press("ArrowDown");
                expect([ focused(), tabStops() ]).toEqual([ "2026-10-22", [ "2026-10-22" ] ]);

                act(() => label()?.click());
                month("2026-10")?.focus();
                press("ArrowLeft");
                expect([ focusedMonth(), monthTabStops() ]).toEqual([ "2026-09", [ "2026-09" ] ]);
            } finally {
                document.body.classList.remove("motion-disabled");
            }
        });
    });

    describe("in America/Los_Angeles", () => {
        useTimeZone("America/Los_Angeles");

        it("numbers the weeks as for local dates, and reports the week string of a click", () => {
            options.load({
                firstDayOfWeek: 1, firstWeekOfYear: 0, minDaysInFirstWeek: 4
            } as Parameters<typeof options.load>[0]);
            const onWeekClicked = vi.fn();
            renderWithHeader({ initialMonth: "2026-01", onWeekClicked });
            expect(shownWeekNumbers().slice(0, 2).map((week) => week.textContent))
                .toEqual([ "1", "2" ]);
            expect(shownWeekNumbers()[0]?.getAttribute("data-date")).toBe("2025-12-29");

            act(() => (shownWeekNumbers()[0] as HTMLElement).click());
            expect(onWeekClicked.mock.calls[0]?.[0]).toBe("2026-W01");
        });
    });
});

describe("limits", () => {
    beforeEach(() => {
        document.body.classList.add("motion-disabled");
    });

    afterEach(() => {
        document.body.classList.remove("motion-disabled");
    });

    it("disable the days, the months and the years outside them, in the single mode", () => {
        renderWithHeader({ minDate: "2026-10-14", maxDate: "2026-11-05" });
        expect([ marks("2026-10-13"), marks("2026-10-14"), marks("2026-11-05"),
            marks("2026-11-06") ]).toEqual([ [ "disabled" ], [], [], [ "disabled" ] ]);
        expect(day("2026-10-13")?.getAttribute("aria-disabled")).toBe("true");

        act(() => label()?.click());
        expect(disabledMonths()).toEqual([ "2026-01", "2026-02", "2026-03", "2026-04", "2026-05",
            "2026-06", "2026-07", "2026-08", "2026-09", "2026-12" ]);
        act(() => label()?.click());
        expect(disabledYears()).not.toContain("2026");
        expect(disabledYears()).toEqual(expect.arrayContaining([ "2025", "2027" ]));
    });

    it("stop the arrows, the keys, the wheel and a swipe at the months of the limits", () => {
        const { onMonthChanged } = renderWithHeader({
            minDate: "2026-10-13", maxDate: "2026-11-05", enableScrollWheel: true
        });
        const anyDay = () => host.querySelector(".calendar-body [data-calendar-date]");
        expect([ arrows().previous?.disabled, arrows().next?.disabled ]).toEqual([ true, false ]);
        act(() => arrows().previous?.click());
        wheel(anyDay(), -100, 1000);
        swipeOver(anyDay(), 100, 300);
        expect(onMonthChanged).not.toHaveBeenCalled();

        day("2026-10-13")?.focus();
        press("ArrowLeft");
        press("PageUp");
        expect(position()).toEqual([ "2026-10-13", "2026-10" ]);

        act(() => arrows().next?.click());
        expect(labelText()).toBe("calendar.november 2026");
        expect(arrows().next?.disabled).toBe(true);
        wheel(anyDay(), 100, 2000);
        swipeOver(anyDay(), 300, 100);
        expect(labelText()).toBe("calendar.november 2026");

        // In the months view, the same stops at the years of the limits.
        act(() => label()?.click());
        expect([ arrows().previous?.disabled, arrows().next?.disabled ]).toEqual([ true, true ]);
        const anyMonth = () => host.querySelector("[data-calendar-month]");
        wheel(anyMonth(), 100, 3000);
        swipeOver(anyMonth(), 300, 100);
        expect(labelText()).toBe("2026");
    });

    it("move a step or a pick to a year they reach in part onto a month within them", () => {
        const { onMonthChanged } = renderWithHeader({
            minDate: "2026-10-13", maxDate: "2027-02-05", enableScrollWheel: true
        });
        const anyMonth = () => host.querySelector("[data-calendar-month]");
        act(() => label()?.click());
        act(() => arrows().next?.click());
        expect(labelText()).toBe("2027");
        act(() => arrows().previous?.click());
        wheel(anyMonth(), 100, 1000);
        swipeOver(anyMonth(), 100, 300);
        act(() => label()?.click());
        act(() => year("2027")?.click());
        expect(labelText()).toBe("2027");
        expect(onMonthChanged.mock.calls.map(([ value ]) => value.format("YYYY-MM")))
            .toEqual([ "2027-02", "2026-10", "2027-02", "2026-10", "2027-02" ]);
    });

    it("default to 1000-01-01 and 9999-12-31", () => {
        renderWithHeader({ initialMonth: "1000-01" });
        expect(gridDays()[0]).toBe("0999-12-30");
        expect([ marks("0999-12-31"), marks("1000-01-01") ]).toEqual([ [ "disabled" ], [] ]);
        expect(arrows().previous?.disabled).toBe(true);

        act(() => render(null, host));
        renderWithHeader({ initialMonth: "9999-12" });
        expect(gridDays().at(-1)).toBe("10000-01-09");
        expect([ marks("9999-12-31"), marks("10000-01-01") ]).toEqual([ [], [ "disabled" ] ]);
        expect(arrows().next?.disabled).toBe(true);
    });

    it("disable every day, month and year when they leave no value", () => {
        for (const [ minDate, maxDate ] of [ [ "2026-10-20", "2026-10-10" ],
            [ "2026-10-14T18:00", "2026-10-14T09:00" ] ]) {
            renderWithHeader({ minDate, maxDate });
            expect(host.querySelectorAll("[data-calendar-date]:not(.calendar-date-disabled)"))
                .toHaveLength(0);
            act(() => label()?.click());
            expect(disabledMonths()).toHaveLength(12);
            act(() => label()?.click());
            expect(host.querySelectorAll("[data-calendar-year]:not(.calendar-date-disabled)"))
                .toHaveLength(0);
            act(() => render(null, host));
        }
    });

    it("stop the time columns at the time of a limit on its day", () => {
        renderWithHeader({
            hasTime: true, is24HourClock: true, minDate: "2026-10-14T09:30",
            activeDate: dayjs.utc("2026-10-14"), time: "09:45"
        });
        expect(timeLimits()).toEqual([ [ "9", "23" ], [ "30", "59" ] ]);

        renderWithHeader({
            hasTime: true, is24HourClock: true, maxDate: "2026-10-14T17:15",
            activeDate: dayjs.utc("2026-10-14"), time: "17:00"
        });
        expect(timeLimits()).toEqual([ [ "0", "17" ], [ "0", "15" ] ]);
    });

    it("move a time into them when a click picks the day of a limit, and report it", () => {
        const { onDateClicked, onTimeChanged } = renderWithHeader({
            hasTime: true, is24HourClock: true, minDate: "2026-10-14T09:30",
            activeDate: dayjs.utc("2026-10-20"), time: "08:00"
        });
        act(() => day("2026-10-14")?.click());
        expect(onDateClicked.mock.calls.map(([ date ]) => date)).toEqual([ "2026-10-14" ]);
        expect(onTimeChanged.mock.calls).toEqual([ [ "09:30" ] ]);
    });
});

describe("a missing time", () => {
    beforeEach(() => {
        document.body.classList.add("motion-disabled");
    });

    afterEach(() => {
        document.body.classList.remove("motion-disabled");
    });

    it("shows the first time of the active day, which a click moves without a report", () => {
        const startOfRange = dayjs.utc("2026-10-12");
        const endOfRange = dayjs.utc("2026-10-20");
        const modes: Partial<CalendarArgs>[] = [
            { mode: "single" },
            { mode: "rangeStart", endDate: endOfRange },
            { mode: "rangeEnd", startDate: startOfRange }
        ];
        for (const modeProps of modes) {
            const { onDateClicked, onTimeChanged } = renderWithHeader({
                hasTime: true, is24HourClock: true, minDate: "2026-10-14T09:30", ...modeProps
            });
            expect(timeValues(), modeProps.mode).toEqual([ "00", "00" ]);

            act(() => day("2026-10-14")?.click());
            expect(timeValues(), modeProps.mode).toEqual([ "09", "30" ]);
            act(() => day("2026-10-15")?.click());
            expect(timeValues(), modeProps.mode).toEqual([ "00", "00" ]);
            expect(onDateClicked.mock.calls.map(([ date ]) => date))
                .toEqual([ "2026-10-14", "2026-10-15" ]);
            expect(onTimeChanged, modeProps.mode).not.toHaveBeenCalled();

            act(() => timeRow("hours", 11)?.click());
            expect(onTimeChanged, modeProps.mode).toHaveBeenCalledExactlyOnceWith("11:00");
            act(() => render(null, host));
        }
    });

    it("leaves the other end of a range its whole day", () => {
        renderWithHeader({
            hasTime: true, is24HourClock: true, mode: "rangeStart",
            startDate: dayjs.utc("2026-10-14"), endDate: dayjs.utc("2026-10-14"),
            startTime: "10:00"
        });
        expect(timeLimits()).toEqual([ [ "0", "23" ], [ "0", "59" ] ]);

        renderWithHeader({
            hasTime: true, is24HourClock: true, mode: "rangeEnd",
            startDate: dayjs.utc("2026-10-14"), endDate: dayjs.utc("2026-10-14"), endTime: "10:00"
        });
        expect(timeLimits()).toEqual([ [ "0", "23" ], [ "0", "59" ] ]);
    });
});

describe("an optional time", () => {
    const NOT_SET = "calendar.time_picker.not_set";
    const OPTIONAL: Partial<HeaderCalendarProps> = {
        hasTime: true, is24HourClock: true, isTimeRequired: false,
        activeDate: dayjs.utc("2026-10-14")
    };

    beforeEach(() => {
        document.body.classList.add("motion-disabled");
    });

    afterEach(() => {
        document.body.classList.remove("motion-disabled");
    });

    it("shows -- without a time, and reports a time once both columns have a value", () => {
        const { onTimeChanged } = renderWithHeader(OPTIONAL);
        expect(timeValues()).toEqual([ NOT_SET, NOT_SET ]);
        expect([ emptyTimeRow("hours")?.textContent, emptyTimeRow("minutes")?.textContent ])
            .toEqual([ "--", "--" ]);
        expect(clearButton()?.disabled).toBe(true);

        act(() => timeRow("minutes", 30)?.click());
        expect(timeValues()).toEqual([ NOT_SET, "30" ]);
        expect(clearButton()?.disabled).toBe(false);
        expect(onTimeChanged).not.toHaveBeenCalled();
        act(() => timeRow("hours", 9)?.click());
        expect(onTimeChanged).toHaveBeenLastCalledWith("09:30");

        // Either column back on "--" leaves no time.
        act(() => emptyTimeRow("hours")?.click());
        expect(timeValues()).toEqual([ NOT_SET, "30" ]);
        act(() => timeRow("hours", 10)?.click());
        act(() => emptyTimeRow("minutes")?.click());
        expect(timeValues()).toEqual([ "10", NOT_SET ]);
        act(() => emptyTimeRow("hours")?.click());
        expect(timeValues()).toEqual([ NOT_SET, NOT_SET ]);
        expect(onTimeChanged.mock.calls).toEqual([
            [ "09:30" ], [ undefined ], [ "10:30" ], [ undefined ]
        ]);

        // A required time has neither.
        renderWithHeader({ ...OPTIONAL, isTimeRequired: true });
        expect(host.querySelectorAll(".calendar-time [data-picker-empty]")).toHaveLength(0);
        expect(clearButton()).toBeNull();
    });

    it("clears the time with the button after the last column, and keeps the focus", () => {
        const { onTimeChanged } = renderWithHeader({ ...OPTIONAL, time: "14:05" });
        expect(timeValues()).toEqual([ "14", "05" ]);
        const clear = clearButton();
        expect(clear?.previousElementSibling?.classList.contains("calendar-time-minutes"))
            .toBe(true);
        expect([ clear?.classList.contains("bx-x"), clear?.type ]).toEqual([ true, "button" ]);

        act(() => clear?.focus());
        act(() => clear?.click());
        expect(onTimeChanged).toHaveBeenCalledExactlyOnceWith(undefined);
        expect(timeValues()).toEqual([ NOT_SET, NOT_SET ]);
        expect(clear?.disabled).toBe(true);
        expect(document.activeElement).toBe(host.querySelector(".calendar-time-hours"));

        // A click that leaves the focus elsewhere leaves it there.
        act(() => timeRow("hours", 8)?.click());
        act(() => timeRow("minutes", 0)?.click());
        const outside = document.createElement("button");
        document.body.append(outside);
        onTestFinished(() => outside.remove());
        outside.focus();
        act(() => clear?.click());
        expect(document.activeElement).toBe(outside);
    });

    it("keeps AM or PM on a 12-hour clock, for the hour picked", () => {
        const { onTimeChanged } = renderWithHeader({ ...OPTIONAL, is24HourClock: false });
        expect(timeValues()).toEqual([ NOT_SET, NOT_SET, "AM" ]);
        // The hours read from 1 to 12, with "--" between 12 and 1.
        expect(timeRow("hours", 0)?.nextElementSibling).toBe(emptyTimeRow("hours"));
        expect(timeRow("hours", 1)?.previousElementSibling).toBe(emptyTimeRow("hours"));
        act(() => timeRow("period", 1)?.click());
        act(() => timeRow("hours", 2)?.click());
        expect(onTimeChanged).toHaveBeenCalledExactlyOnceWith("14:00");
        act(() => timeRow("minutes", 15)?.click());
        expect(onTimeChanged).toHaveBeenLastCalledWith("14:15");
        expect(timeValues()).toEqual([ "2", "15", "PM" ]);
        // The last column is AM or PM, and the button clears back to AM.
        expect(clearButton()?.previousElementSibling?.classList.contains("calendar-time-period"))
            .toBe(true);
        act(() => clearButton()?.click());
        expect(timeValues()).toEqual([ NOT_SET, NOT_SET, "AM" ]);
    });

    it("puts -- right before the first time of a limit, and moves a time into it", () => {
        const { onTimeChanged } = renderWithHeader({ ...OPTIONAL, minDate: "2026-10-14T14:30" });
        expect(timeLimits()).toEqual([ [ "14", "23" ], [ "0", "59" ] ]);
        expect(timeRow("hours", 14)?.previousElementSibling).toBe(emptyTimeRow("hours"));
        expect(isTimeDisabled("hours", 13)).toBe(true);

        // Without an hour, a minute of any hour within the limits can be picked.
        act(() => timeRow("minutes", 15)?.click());
        expect(onTimeChanged).not.toHaveBeenCalled();
        act(() => timeRow("hours", 14)?.click());
        expect(onTimeChanged).toHaveBeenCalledExactlyOnceWith("14:30");
        expect(timeValues()).toEqual([ "14", "30" ]);
        expect(timeLimits()[1]).toEqual([ "30", "59" ]);
        expect(timeRow("minutes", 30)?.previousElementSibling).toBe(emptyTimeRow("minutes"));
        // The hours fill the minutes with the first minute of the limit.
        act(() => clearButton()?.click());
        act(() => timeRow("hours", 14)?.click());
        expect(onTimeChanged.mock.calls).toEqual([ [ "14:30" ], [ undefined ], [ "14:30" ] ]);

        // Within one hour, the minutes without an hour are those of that hour.
        act(() => render(null, host));
        renderWithHeader({
            ...OPTIONAL, minDate: "2026-10-14T14:30", maxDate: "2026-10-14T14:50"
        });
        expect(timeLimits()).toEqual([ [ "14", "14" ], [ "30", "50" ] ]);

        // On a limit's day, AM or PM starts as that of the limit's first time.
        act(() => render(null, host));
        renderWithHeader({ ...OPTIONAL, is24HourClock: false, minDate: "2026-10-14T14:30" });
        expect(timeValues()).toEqual([ NOT_SET, NOT_SET, "PM" ]);
    });

    it("moves a half-picked hour, or AM or PM, into the limits of the day clicked", () => {
        const props = {
            ...OPTIONAL, activeDate: dayjs.utc("2026-10-15"), minDate: "2026-10-14T14:30"
        };
        const { onTimeChanged } = renderWithHeader(props);
        act(() => timeRow("hours", 9)?.click());
        act(() => emptyTimeRow("minutes")?.click());
        act(() => day("2026-10-14")?.click());
        // The hours that a new limit moves leave the minutes on "--".
        expect(timeValues()).toEqual([ "14", NOT_SET ]);
        expect(timeLimits()[1]).toEqual([ "30", "59" ]);
        // The hour stays on a day that allows the one picked first.
        act(() => day("2026-10-15")?.click());
        expect(timeValues()).toEqual([ "14", NOT_SET ]);
        act(() => day("2026-10-14")?.click());
        act(() => timeRow("minutes", 45)?.click());
        expect(onTimeChanged.mock.calls).toEqual([ [ "09:00" ], [ undefined ], [ "14:45" ] ]);

        act(() => render(null, host));
        renderWithHeader({ ...props, is24HourClock: false });
        expect(timeValues()).toEqual([ NOT_SET, NOT_SET, "AM" ]);
        act(() => day("2026-10-14")?.click());
        expect(timeValues()).toEqual([ NOT_SET, NOT_SET, "PM" ]);
        expect(timeLimits()[0]).toEqual([ "2", "11" ]);
    });

    it("drops the half-picked time of one end of a range at the other end", () => {
        const range = {
            ...OPTIONAL, startDate: dayjs.utc("2026-10-14"), endDate: dayjs.utc("2026-10-20")
        };
        renderWithHeader({ ...range, mode: "rangeStart" });
        act(() => timeRow("minutes", 30)?.click());
        expect(timeValues()).toEqual([ NOT_SET, "30" ]);
        renderWithHeader({ ...range, mode: "rangeEnd" });
        expect(timeValues()).toEqual([ NOT_SET, NOT_SET ]);
    });

    it("slides the minutes from -- to 00 once the hours stop on a value", () => {
        document.body.classList.remove("motion-disabled");
        const frames = fakeFrames();
        const minutes = () =>
            host.querySelector<HTMLElement>(".calendar-time-minutes .picker-column-track")
                ?.style.transform;
        const { onTimeChanged } = renderWithHeader(OPTIONAL);
        const atEmpty = minutes();

        // The minutes wait on "--" while the hours move.
        act(() => timeRow("hours", 9)?.click());
        frames.step();
        expect(timeValues()).toEqual([ "09", NOT_SET ]);
        const hourSteps = settle(frames, () => [ timeValues()[1], minutes() ]);
        const waiting = hourSteps.findIndex(([ value ]) => value !== NOT_SET);
        expect(waiting).toBeGreaterThan(3);
        expect(hourSteps.slice(0, waiting).every(([ , shift ]) => shift === atEmpty)).toBe(true);
        expect(new Set(hourSteps.slice(waiting).map(([ , shift ]) => shift)).size)
            .toBeGreaterThan(3);
        expect(timeValues()).toEqual([ "09", "00" ]);
        expect(onTimeChanged).toHaveBeenCalledExactlyOnceWith("09:00");

        // Minutes that have a value stay.
        act(() => timeRow("minutes", 45)?.click());
        act(() => timeRow("hours", 10)?.click());
        settle(frames, minutes);
        expect(onTimeChanged.mock.calls).toEqual([ [ "09:00" ], [ "09:45" ], [ "10:45" ] ]);
    });

    it.each([ "on", "off" ])("keeps the minutes on -- after a pinch, motion %s", (motion) => {
        document.body.classList.toggle("motion-disabled", motion === "off");
        const frames = fakeFrames();
        const pressDown = (init: PointerEventInit) => {
            const arrow = host.querySelector(
                ".calendar-time-hours .picker-column-arrow:last-child");
            if (!arrow) throw new Error("The hours have no arrow.");
            act(() => {
                arrow.dispatchEvent(new PointerEvent("pointerdown", {
                    bubbles: true, cancelable: true, pointerType: "touch", button: 0, ...init
                }));
            });
        };
        const pinchOnArrow = () => {
            pressDown({ pointerId: 1, isPrimary: true });
            pressDown({ pointerId: 2, isPrimary: false });
            settle(frames, timeValues);
        };

        const { onTimeChanged } = renderWithHeader(OPTIONAL);
        pinchOnArrow();
        expect(timeValues()).toEqual([ NOT_SET, NOT_SET ]);
        expect(onTimeChanged).not.toHaveBeenCalled();

        // The same goes for an hour whose minutes are back on "--".
        act(() => timeRow("hours", 9)?.click());
        settle(frames, timeValues);
        act(() => emptyTimeRow("minutes")?.click());
        settle(frames, timeValues);
        expect(timeValues()).toEqual([ "09", NOT_SET ]);
        pinchOnArrow();
        expect(timeValues()).toEqual([ "09", NOT_SET ]);
        expect(onTimeChanged.mock.calls).toEqual([ [ "09:00" ], [ undefined ] ]);
    });

    it("slides the columns from the time of one end of a range to that of the other", () => {
        document.body.classList.remove("motion-disabled");
        const frames = fakeFrames();
        const range = {
            ...OPTIONAL, startDate: dayjs.utc("2026-10-14"), endDate: dayjs.utc("2026-10-20"),
            startTime: "09:15", endTime: "17:30"
        };
        const hours = () =>
            host.querySelector<HTMLElement>(".calendar-time-hours .picker-column-track")
                ?.style.transform;
        renderWithHeader({ ...range, mode: "rangeStart" });
        const atStart = hours();

        // The hours leave the time of the start on the next frame, and pass the hours between.
        renderWithHeader({ ...range, mode: "rangeEnd" });
        expect(timeValues()).toEqual([ "17", "30" ]);
        expect(hours()).toBe(atStart);
        expect(new Set(settle(frames, hours)).size).toBeGreaterThan(3);
        const atEnd = hours();
        renderWithHeader({ ...range, mode: "rangeStart" });
        expect(timeValues()).toEqual([ "09", "15" ]);
        expect(hours()).toBe(atEnd);
        expect(new Set(settle(frames, hours)).size).toBeGreaterThan(3);
        expect(hours()).toBe(atStart);

        // The hours rest where they show the end at once.
        act(() => render(null, host));
        renderWithHeader({ ...range, mode: "rangeEnd" });
        expect(hours()).toBe(atEnd);
    });
});

describe("the step of the minutes", () => {
    const TIME: Partial<HeaderCalendarProps> = {
        hasTime: true, is24HourClock: true, isTimeRequired: false, time: "14:07",
        activeDate: dayjs.utc("2026-10-14")
    };
    const FIVES = [ "00", "05", "10", "15", "20", "25", "30", "35", "40", "45", "50", "55" ];
    /** The difference between the first two minutes shown. */
    const minuteStep = () => Number(timeLabels("minutes")[1]);
    const zoomWheel = (column: TimeColumn, deltaY: number, time: number) => wheel(
        host.querySelector(`.calendar-time-${column}`), deltaY, time, { ctrlKey: true }
    ).defaultPrevented;

    beforeEach(() => {
        document.body.classList.add("motion-disabled");
        options.set("timePickerMinuteStep", "5");
        options.set("mobileTimePickerMinuteStep", "1");
    });

    afterEach(() => {
        document.body.classList.remove("motion-disabled");
    });

    it("changes on the wheel with Ctrl over any time column, with a tick, and is saved", () => {
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        const vibrate = stubVibration();
        const { onTimeChanged } = renderWithHeader(TIME);
        expect(timeLabels("minutes")).toEqual(FIVES);
        expect(timeValues()).toEqual([ "14", "07" ]);

        expect(zoomWheel("minutes", 100, 1000)).toBe(true);
        expect(timeLabels("minutes")).toEqual([ "00", "10", "20", "30", "40", "50" ]);
        // Past the largest step, the browser does not zoom the page either.
        expect(zoomWheel("hours", 100, 1500)).toBe(true);
        expect(minuteStep()).toBe(10);
        zoomWheel("hours", -100, 2000);
        expect(timeLabels("minutes")).toEqual(FIVES);
        zoomWheel("minutes", -100, 2500);
        expect(timeLabels("minutes")).toHaveLength(60);
        expect(zoomWheel("minutes", -100, 3000)).toBe(true);

        expect(put.mock.calls).toEqual([ 10, 5, 1 ].map((step) =>
            [ "options", { timePickerMinuteStep: step } ]));
        expect(vibrate).toHaveBeenCalledTimes(3);
        // The hours and the time picked stay as they are.
        expect(timeLabels("hours")).toHaveLength(24);
        expect(timeValues()).toEqual([ "14", "07" ]);
        expect(onTimeChanged).not.toHaveBeenCalled();

        act(() => render(null, host));
        renderWithHeader(TIME);
        expect(timeLabels("minutes")).toHaveLength(60);
    });

    it("changes on a pinch by the height of the columns, with a step of its own on mobile", () => {
        stubRects();
        const put = vi.spyOn(server, "put").mockResolvedValue(undefined);
        renderWithHeader(TIME);
        const fingers = () => [ timeRow("hours", 14), timeRow("minutes", 5) ];

        // The columns are 240 px tall: a step each 36 px. The row touched goes away with its step.
        expect(pinchOver(fingers(), [ 200, 165, 164, 199, 200, 236 ], minuteStep))
            .toEqual([ 5, 10, 10, 5, 1 ]);
        expect(zoomWheel("minutes", 100, 1000)).toBe(true);

        const { device } = window.glob;
        onTestFinished(() => {
            window.glob.device = device;
        });
        window.glob.device = "mobile";
        act(() => render(null, host));
        renderWithHeader(TIME);
        // 54 px for a step.
        expect(pinchOver(fingers(), [ 200, 147, 146, 92 ], minuteStep)).toEqual([ 1, 5, 10 ]);
        expect(put.mock.calls.map(([ , saved ]) => saved)).toEqual([
            { timePickerMinuteStep: 10 }, { timePickerMinuteStep: 5 },
            { timePickerMinuteStep: 1 }, { timePickerMinuteStep: 5 },
            { mobileTimePickerMinuteStep: 5 }, { mobileTimePickerMinuteStep: 10 }
        ]);
    });

    it("changes on Ctrl+Minus and Ctrl+Plus with the focus in a time column", () => {
        vi.spyOn(server, "put").mockResolvedValue(undefined);
        const { onViewChanged } = renderWithHeader(TIME);
        const zoom = (key: string) => press(key, { ctrlKey: true }).defaultPrevented;
        host.querySelector<HTMLElement>(".calendar-time-hours")?.focus();
        expect(zoom("-")).toBe(true);
        expect(minuteStep()).toBe(10);
        expect(zoom("-")).toBe(true);
        zoom("+");
        expect(minuteStep()).toBe(5);
        zoom("=");
        expect(minuteStep()).toBe(1);
        expect(press("-").defaultPrevented).toBe(false);
        expect(onViewChanged).not.toHaveBeenCalled();

        // In the days, they switch the view instead.
        day("2026-10-14")?.focus();
        expect(zoom("-")).toBe(true);
        expect(onViewChanged).toHaveBeenCalledExactlyOnceWith("months");
        expect(minuteStep()).toBe(1);
    });

    it("is the saved one, or one for a step that is not offered, and zooms to the next", () => {
        vi.spyOn(server, "put").mockResolvedValue(undefined);
        // The server saves the number 10 as the text "10.0".
        const counts = { "10.0": 6, "": 60, "15": 60, "abc": 60 };
        for (const [ saved, count ] of Object.entries(counts)) {
            options.set("timePickerMinuteStep", saved);
            act(() => render(null, host));
            renderWithHeader(TIME);
            expect(timeLabels("minutes")).toHaveLength(count);
        }

        document.body.classList.remove("motion-disabled");
        const frames = fakeFrames();
        const layers = () => [ ...host.querySelectorAll(
            ".calendar-time-minutes .picker-column-layer") ].map((layer) => layer.children[0]
            .children.length);
        zoomWheel("minutes", 100, 1000);
        expect(layers()).toHaveLength(2);
        expect(settle(frames, () => layers().length).length).toBeGreaterThan(10);
        expect(layers()).toHaveLength(1);
        expect(minuteStep()).toBe(5);
    });
});

describe("names", () => {
    it("name each day by its full date, and mark the picked day, today and the month", () => {
        renderCalendar({ month: "2026-10", activeDate: "2026-10-14", markDayNotes: false });
        const picked = day("2026-10-14");
        expect([ picked?.getAttribute("role"), picked?.getAttribute("aria-label"),
            picked?.getAttribute("aria-pressed"), picked?.hasAttribute("aria-current") ])
            .toEqual([ "button", "Wednesday, October 14, 2026", "true", false ]);
        expect(day("2026-10-15")?.getAttribute("aria-pressed")).toBe("false");
        expect(day("2026-10-21")?.getAttribute("aria-current")).toBe("date");

        const live = label()?.querySelector("[aria-live='polite']");
        expect(live?.textContent).toBe("calendar.october 2026");
    });
});

describe("findDay", () => {
    it("finds the day that can take the focus, not one in a month sliding out", () => {
        const root = document.createElement("div");
        root.innerHTML = "<div inert><a data-calendar-date='2026-10-30'></a></div>"
            + "<div><a id='shown' data-calendar-date='2026-10-30'></a></div>";

        expect(findDay(root, dayjs("2026-10-30"))?.id).toBe("shown");
        expect(findDay(root, dayjs("2026-10-31"))).toBeNull();
        expect(findDay(root, undefined)).toBeNull();
    });
});

describe("Calendar with onPeriodContextMenu", () => {
    beforeEach(() => {
        document.body.classList.add("motion-disabled");
        vi.spyOn(server, "get").mockImplementation((url: string) => Promise.resolve(
            url.endsWith("/2026-10") ? { "2026-10-05": "dayNote" } : {}) as never);
    });

    afterEach(() => document.body.classList.remove("motion-disabled"));

    it("reports a right-click on a cell, and on the label for the period shown", async () => {
        const onPeriodContextMenu = vi.fn();
        const onDocument = listenOnDocument();
        renderWithHeader({ markDayNotes: true, maxDate: "2030-11-30", onPeriodContextMenu });
        await vi.waitFor(() => expect(day("2026-10-05")?.dataset.href).toBe("#root/dayNote"));
        /** The period reported for a right-click on `target`, which goes no further then. */
        const report = (target: Element | null | undefined, init: MouseEventInit = {}) => {
            onPeriodContextMenu.mockClear();
            onDocument.mockClear();
            const event = rightClick(target, init);
            const isReported = onPeriodContextMenu.mock.calls.length > 0;
            expect([ event.defaultPrevented, onDocument.mock.calls.length ])
                .toEqual([ isReported, isReported ? 0 : 1 ]);
            if (isReported) expect(onPeriodContextMenu.mock.calls[0]?.[1]).toBe(event);
            return onPeriodContextMenu.mock.calls[0]?.[0] ?? null;
        };

        expect(report(day("2026-10-14")?.firstElementChild))
            .toEqual({ unit: "day", value: "2026-10-14" });
        expect(report(day("2026-10-05")))
            .toEqual({ unit: "day", value: "2026-10-05", notePath: "root/dayNote" });
        // Ctrl with a right-click opens the day note in quick edit, as on any link.
        expect(report(day("2026-10-05"), { ctrlKey: true, metaKey: true })).toBeNull();
        expect(report(label()))
            .toEqual({ unit: "month", value: "2026-10", isHeaderLabel: true });
        expect(report(arrows().next)).toBeNull();
        expect(report(shownWeekNumbers()[0])).toBeNull();

        act(() => label()?.click());
        expect(report(month("2026-12"))).toEqual({ unit: "month", value: "2026-12" });
        expect(report(label()))
            .toEqual({ unit: "year", value: "2026", isHeaderLabel: true });

        act(() => label()?.click());
        expect(report(year("2028"))).toEqual({ unit: "year", value: "2028" });
        expect(report(year("2031"))).toBeNull();
        expect(report(label())).toBeNull();
    });

    it("reports a press held on a cell, whose click then picks nothing", () => {
        vi.useFakeTimers({ toFake: [ "Date", "setTimeout", "clearTimeout" ] });
        const onPeriodContextMenu = vi.fn();
        const { onDateClicked, onMonthChanged } = renderWithHeader({ onPeriodContextMenu });
        const hold = (target: HTMLElement | null | undefined, moveBy = 0) => {
            const send = (type: string, clientX = 0) => act(() => {
                target?.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX }));
            });
            send("pointerdown");
            if (moveBy) send("pointermove", moveBy);
            act(() => { vi.advanceTimersByTime(600); });
            send("pointerup");
            act(() => target?.click());
            act(() => { vi.runOnlyPendingTimers(); });
        };

        hold(day("2026-10-14"));
        expect(onPeriodContextMenu.mock.calls.map(([ period ]) => period))
            .toEqual([ { unit: "day", value: "2026-10-14" } ]);
        expect(onDateClicked).not.toHaveBeenCalled();
        hold(label());
        expect(onPeriodContextMenu).toHaveBeenCalledTimes(2);
        expect(monthCells()).toEqual([]);

        // A press that moves is a swipe, and a press held on an arrow is a click.
        hold(day("2026-10-15"), 40);
        hold(arrows().next);
        expect(onPeriodContextMenu).toHaveBeenCalledTimes(2);
        expect(onMonthChanged).toHaveBeenCalledTimes(1);
    });

    it("leaves a right-click alone without it", () => {
        const onDocument = listenOnDocument();
        renderWithHeader();
        expect(rightClick(day("2026-10-14")).defaultPrevented).toBe(false);
        expect(onDocument).toHaveBeenCalledTimes(1);
    });

    function listenOnDocument() {
        const listener = vi.fn();
        document.addEventListener("contextmenu", listener);
        onTestFinished(() => document.removeEventListener("contextmenu", listener));
        return listener;
    }

    function rightClick(target: Element | null | undefined, init: MouseEventInit = {}) {
        if (!target) throw new Error("Nothing to right-click.");
        const event = new MouseEvent("contextmenu",
            { bubbles: true, cancelable: true, button: 2, ...init });
        act(() => {
            target.dispatchEvent(event);
        });
        return event;
    }
});

function renderCalendar(props: MonthCalendarProps) {
    act(() => render(<MonthCalendar {...props} />, host));
}

/** Dispatches a key at the focused element, as a keypress would. */
function press(key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    act(() => {
        (document.activeElement ?? document.body).dispatchEvent(event);
    });
    return event;
}

function focused() {
    return document.activeElement?.getAttribute("data-calendar-date");
}

/** The focused day, and the month the grid shows, as `YYYY-MM`. */
function position() {
    return [ focused(), shownMonth() ];
}

function shownMonth() {
    return host.querySelector("[data-calendar-date]:not(.calendar-date-prev-month)")
        ?.getAttribute("data-calendar-date")?.slice(0, 7);
}

/** The days in the tab order, which has none of a month sliding out. */
function tabStops(root: HTMLElement | undefined = host) {
    return [ ...root?.querySelectorAll<HTMLElement>("[data-calendar-date]") ?? [] ]
        .filter((element) => element.tabIndex === 0 && !element.closest("[inert]"))
        .map((element) => element.dataset.calendarDate);
}

function day(date: string) {
    return host.querySelector<HTMLAnchorElement>(`[data-calendar-date="${date}"]`);
}

/** The classes `date` gets from the picked day and the range, without `calendar-date-`. */
function marks(date: string) {
    const element = day(date);
    if (!element) throw new Error(`The grid has no day ${date}.`);
    return [ ...element.classList ]
        .filter((name) => /^calendar-date-(active|range-\w+|in-range|disabled)$/.test(name))
        .map((name) => name.slice("calendar-date-".length))
        .sort();
}

/** The days of the grid shown, without a month sliding out. */
function gridDays() {
    return [ ...host.querySelectorAll<HTMLElement>("[data-calendar-date]") ]
        .filter((element) => !element.closest("[inert]"))
        .map((element) => element.dataset.calendarDate);
}

function shownWeekNumbers() {
    return [ ...host.querySelectorAll(".calendar-week-number") ]
        .filter((element) => !element.closest("[inert]"));
}

/** The labels above the columns of the days, the first one over the week numbers. */
function weekdayLabels() {
    return [ ...host.querySelectorAll(".calendar-week span") ].map((label) => label.textContent);
}

interface HeaderCalendarProps extends Partial<CalendarArgs> {
    initialMonth: string;
}

/** A calendar with its header, on a month it keeps, as the launch bar shows it. */
function HeaderCalendar({ initialMonth, onMonthChanged, ...props }: HeaderCalendarProps) {
    const [ shown, setShown ] = useState(() => dayjs.utc(initialMonth));
    return (
        <div className="calendar-dropdown-widget">
            <Calendar
                hasHeader date={shown} todaysDate={getTodayDay()} activeDate={null}
                weekNotes={[]} markDayNotes={false} onDateClicked={vi.fn()} {...props}
                onMonthChanged={(newMonth) => {
                    setShown(newMonth);
                    onMonthChanged?.(newMonth);
                }}
            />
        </div>
    );
}

/** Renders a calendar with its header on October 2026, and returns the spies of its changes. */
function renderWithHeader(props: Partial<HeaderCalendarProps> = {}) {
    const onMonthChanged = vi.fn<(month: Dayjs) => void>();
    const onViewChanged = vi.fn<(view: CalendarView) => void>();
    const onDateClicked = vi.fn();
    const onTimeChanged = vi.fn();
    act(() => render(
        <HeaderCalendar
            initialMonth="2026-10" onMonthChanged={onMonthChanged} onViewChanged={onViewChanged}
            onDateClicked={onDateClicked} onTimeChanged={onTimeChanged} {...props}
        />, host));
    return { onMonthChanged, onViewChanged, onDateClicked, onTimeChanged };
}

function label() {
    return host.querySelector<HTMLButtonElement>(".calendar-header-label");
}

function labelText() {
    return label()?.textContent?.trim();
}

/** The text of the tooltip of `element`, shown while it is read, or `undefined` for none. */
function tooltipOf(element: Element | null | undefined) {
    const tooltip = element ? getTooltipInstance(element) : null;
    if (!tooltip) return undefined;
    act(() => tooltip.show());
    const text = document.querySelector(".tooltip-inner")?.textContent;
    act(() => tooltip.hide());
    return text;
}

/** The arrows of the header. */
function arrows() {
    const [ previous, next ] =
        host.querySelectorAll<HTMLButtonElement>(".calendar-header .calendar-btn");
    return { previous, next };
}

/** The views drawn, each as its name, whether it is hidden and whether it is inert. */
function views() {
    const names: CalendarView[] = [ "days", "months", "years" ];
    return [ ...host.querySelectorAll<HTMLElement>(".calendar-pane") ].map((element) => [
        names.find((name) => element.classList.contains(`calendar-${name}-view`)),
        element.classList.contains("calendar-view-hidden") && "hidden",
        element.inert && "inert"
    ].filter(Boolean).join(" "));
}

function view(name: CalendarView) {
    const element = host.querySelector<HTMLElement>(`.calendar-${name}-view`);
    if (!element) throw new Error(`The ${name} view is not drawn.`);
    return element;
}

function yearsView() {
    return view("years");
}

function month(value: string) {
    return host.querySelector<HTMLElement>(`[data-calendar-month="${value}"]`);
}

function year(value: string) {
    return host.querySelector<HTMLElement>(`[data-calendar-year="${value}"]`);
}

/** The values of the cells with `attribute` that match `filter`, without a year sliding out. */
function cellValues(attribute: string, filter = "") {
    return [ ...host.querySelectorAll<HTMLElement>(`[${attribute}]${filter}`) ]
        .filter((element) => !element.closest(".swipe-page[inert]"))
        .map((element) => element.getAttribute(attribute));
}

function monthCells() {
    return cellValues("data-calendar-month");
}

function yearCells() {
    return cellValues("data-calendar-year");
}

function disabledMonths() {
    return cellValues("data-calendar-month", ".calendar-date-disabled");
}

function disabledYears() {
    return cellValues("data-calendar-year", ".calendar-date-disabled");
}

/** The values of the cells with `attribute` in the tab order. */
function cellTabStops(attribute: string) {
    return [ ...host.querySelectorAll<HTMLElement>(`[${attribute}]`) ]
        .filter((element) => element.tabIndex === 0 && !element.closest("[inert]"))
        .map((element) => element.getAttribute(attribute));
}

function monthTabStops() {
    return cellTabStops("data-calendar-month");
}

function yearTabStops() {
    return cellTabStops("data-calendar-year");
}

function focusedMonth() {
    return document.activeElement?.getAttribute("data-calendar-month");
}

function focusedYear() {
    return document.activeElement?.getAttribute("data-calendar-year");
}

/** The columns and the visible rows of the years, as the CSS of the view reads them. */
function yearsGrid() {
    const style = host.querySelector<HTMLElement>(".calendar-years")?.style;
    return [ "--calendar-year-columns", "--calendar-visible-year-rows" ]
        .map((name) => style?.getPropertyValue(name));
}

function withRightToLeft(callback: () => void) {
    const isRtl = window.glob.isRtl;
    window.glob.isRtl = true;
    try {
        callback();
    } finally {
        window.glob.isRtl = isRtl;
    }
}

/** Turns the wheel over `target` by `deltaY`, `time` ms into the spec. */
function wheel(target: Element | null, deltaY: number, time: number, init: WheelEventInit = {}) {
    if (!target) throw new Error("Nothing to turn the wheel over.");
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY, ...init });
    Object.defineProperty(event, "timeStamp", { value: time });
    // happy-dom's `WheelEvent` is no `MouseEvent`, so it drops the modifier keys.
    Object.defineProperty(event, "ctrlKey", { value: !!init.ctrlKey });
    act(() => {
        target.dispatchEvent(event);
    });
    return event;
}

/**
 * Pinches with two fingers on `targets`, through each of the distances between them. Returns what
 * `read` gives after each move.
 */
function pinchOver<T>(targets: (HTMLElement | null)[], distances: number[], read: () => T) {
    const send = (type: string, distance: number) => act(() => {
        const touches = targets.map((target, identifier) => {
            if (!target) throw new Error("Nothing to pinch.");
            return new Touch({ identifier, target, clientX: identifier * distance, clientY: 0 });
        });
        targets[1]?.dispatchEvent(new TouchEvent(type, { touches, bubbles: true }));
    });
    send("touchstart", distances[0]);
    return distances.slice(1).map((distance) => {
        send("touchmove", distance);
        return read();
    });
}

/** Scrolls the years to `top` px, as the wheel or a finger does. */
function scrollYears(top: number) {
    const element = yearsView();
    element.scrollTop = top;
    act(() => {
        element.dispatchEvent(new Event("scroll"));
    });
}

/**
 * Lays out the years view, which happy-dom does not: rows of 80 px, as many visible as its CSS
 * reads. Returns the row height, the height of three rows, and `restore()`, which takes the
 * layout away.
 */
function stubYearsLayout() {
    const rowHeight = 80;
    /** The rows that the custom property `name` of the years in `element` counts. */
    const countRows = (element: HTMLElement, name: string) => {
        if (!element.classList.contains("calendar-years-view")) return 0;
        const years = element.querySelector<HTMLElement>(".calendar-years");
        return Number(years?.style.getPropertyValue(name));
    };
    const restoreHeight = stubGetter("clientHeight",
        (element) => countRows(element, "--calendar-visible-year-rows") * rowHeight);
    const restoreScrollHeight = stubGetter("scrollHeight",
        (element) => countRows(element, "--calendar-year-rows") * rowHeight);

    return {
        rowHeight,
        height: 3 * rowHeight,
        restore() {
            restoreHeight();
            restoreScrollHeight();
        }
    };
}

/** Stubs `name` on every element with `get`, until the returned function restores it. */
function stubGetter(name: "clientHeight" | "scrollHeight", get: (element: HTMLElement) => number) {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
    Object.defineProperty(HTMLElement.prototype, name, {
        configurable: true,
        get(this: HTMLElement) {
            return get(this);
        }
    });
    return () => {
        if (original) Object.defineProperty(HTMLElement.prototype, name, original);
        else Reflect.deleteProperty(HTMLElement.prototype, name);
    };
}

/**
 * Lays out the calendar in 300 by 240 px: the months in rows of three cells of 100 by 60 px, and
 * 2026 in the middle column of the years, 100 px from the top. The time columns are as tall.
 */
function stubRects() {
    const getRect = vi.spyOn(Element.prototype, "getBoundingClientRect");
    getRect.mockImplementation(function (this: Element) {
        if (this.matches(".calendar-views, .calendar-pane, .calendar-time")) {
            return new DOMRect(0, 0, 300, 240);
        }
        if (this.getAttribute("data-calendar-year") === "2026") {
            return new DOMRect(100, 100, 100, 80);
        }
        const value = this.getAttribute("data-calendar-month");
        if (!value) return new DOMRect();
        const index = dayjs(value).month();
        return new DOMRect(index % 3 * 100, Math.floor(index / 3) * 60, 100, 60);
    });
}

/** Where a zoom put `element`: its move in % of its size, its scale, and its opacity. */
function zoomOf(element: HTMLElement) {
    const match = /^translate\((\S+)%, (\S+)%\) scale\((\S+)\)$/.exec(element.style.transform);
    if (!match) throw new Error(`The element is not zoomed: "${element.style.transform}".`);
    return {
        x: Number(match[1]),
        y: Number(match[2]),
        scale: Number(match[3]),
        opacity: Number(element.style.opacity)
    };
}

/** Runs frames until the zoom ends, and returns what `read` gives after each frame before it. */
function settle<T>(frames: ReturnType<typeof fakeFrames>, read: () => T) {
    const steps: T[] = [];
    for (let count = 0; count < 200; count++) {
        frames.step();
        if (!frames.isPending) break;
        steps.push(read());
    }
    return steps;
}

type TimeColumn = "hours" | "minutes" | "period";

/** The columns of the time, each as its name and the value it shows. */
function timeColumns() {
    return [ ...host.querySelectorAll(".calendar-time .picker-column") ].map((column) => [
        column.getAttribute("aria-label"), column.getAttribute("aria-valuetext")
    ]);
}

/** The values that the time columns show. */
function timeValues() {
    return timeColumns().map(([ , value ]) => value);
}

/** The first and the last index that each time column can pick. */
function timeLimits() {
    return [ ...host.querySelectorAll(".calendar-time .picker-column") ].map((column) => [
        column.getAttribute("aria-valuemin"), column.getAttribute("aria-valuemax")
    ]);
}

/** Whether a time column shows `value` as disabled. */
function isTimeDisabled(column: TimeColumn, value: number) {
    const row = timeRow(column, value);
    if (!row) throw new Error(`No row of ${value} in the column of the ${column}.`);
    return row.classList.contains("picker-column-value-disabled");
}

/** The labels of the values of a time column, once each. */
function timeLabels(column: TimeColumn) {
    return [ ...host.querySelectorAll(`.calendar-time-${column} [data-picker-offset]`) ]
        .filter((row) => Number(row.getAttribute("data-picker-offset")) >= 0)
        .map((row) => row.textContent)
        .filter((label, index, labels) => labels.indexOf(label) === index);
}

/** The row of `value` in a time column, where a click moves it to the center. */
function timeRow(column: TimeColumn, value: number) {
    return host.querySelector<HTMLElement>(
        `.calendar-time-${column} [data-picker-offset="${value}"]`);
}

/** The "--" of a time column for an optional time, where a click moves it to the center. */
function emptyTimeRow(column: TimeColumn) {
    return host.querySelector<HTMLElement>(`.calendar-time-${column} [data-picker-empty="0"]`);
}

/** The button after the time columns that clears an optional time. */
function clearButton() {
    return host.querySelector<HTMLButtonElement>(".calendar-time > .calendar-time-clear");
}
