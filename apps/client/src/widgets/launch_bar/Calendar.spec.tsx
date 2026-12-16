import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { dayjs } from "../../services/dayjs";
import options from "../../services/options";
import server from "../../services/server";
import { swipeOver } from "../../test/dom_events";
import Calendar, { findDay, MonthCalendar, type MonthCalendarProps } from "./Calendar";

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

        it("marks no range until both ends are set, and none in the single mode", () => {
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
            expect(host.querySelectorAll(
                ".calendar-date-range-start, .calendar-date-range-end, .calendar-date-in-range, "
                + ".calendar-date-disabled")).toHaveLength(0);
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
            press("ArrowDown");
            expect(position()).toEqual([ "2026-10-04", "2026-09" ]);
            press("ArrowDown");
            expect(position()).toEqual([ "2026-10-11", "2026-10" ]);
            press("ArrowDown");
            press("ArrowDown");
            press("ArrowDown");
            expect(position()).toEqual([ "2026-11-01", "2026-10" ]);
            press("ArrowRight");
            expect(position()).toEqual([ "2026-11-02", "2026-11" ]);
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

        it("starts on the active day, then today, then the first day that is not disabled", () => {
            renderCalendar({ month: "2026-10", activeDate: "2026-10-05", markDayNotes: false });
            expect(tabStops()).toEqual([ "2026-10-05" ]);

            // The active day is in the grid but not in the month, so today has the focus.
            renderCalendar({ month: "2026-10", activeDate: "2026-09-29", markDayNotes: false });
            expect(tabStops()).toEqual([ "2026-10-21" ]);

            renderCalendar({ month: "2026-11", markDayNotes: false });
            expect(tabStops()).toEqual([ "2026-11-01" ]);

            // Today, 21 October, comes before the start.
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
    });
});

describe("Calendar", () => {
    it("focuses its grid once mounted, and stops at its edge without `onMonthChanged`", () => {
        act(() => render(
            <Calendar
                date={dayjs("2026-10-01")} todaysDate={dayjs()} activeDate={null} weekNotes={[]}
                markDayNotes={false} onDateClicked={vi.fn()} autoFocus
            />, host));
        expect(focused()).toBe("2026-10-21");

        press("Home");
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
                date={dayjs("2026-10-01")} todaysDate={dayjs()} activeDate={null} weekNotes={[]}
                markDayNotes={false} onDateClicked={onDateClicked} focusDate={dayjs("2026-10-14")}
            />, host));
        expect(tabStops()).toEqual([ "2026-10-14" ]);
        day("2026-10-14")?.focus();

        expect(press("ArrowRight").defaultPrevented).toBe(false);
        expect(press("Enter").defaultPrevented).toBe(false);
        expect(focused()).toBe("2026-10-14");
        expect(onDateClicked).not.toHaveBeenCalled();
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
