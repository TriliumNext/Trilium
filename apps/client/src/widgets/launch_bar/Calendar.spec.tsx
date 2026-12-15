import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import options from "../../services/options";
import server from "../../services/server";
import { MonthCalendar, type MonthCalendarProps } from "./Calendar";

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
});

function renderCalendar(props: MonthCalendarProps) {
    act(() => render(<MonthCalendar {...props} />, host));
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
