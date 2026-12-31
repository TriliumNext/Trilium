import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import date_notes from "../../services/date_notes";
import options from "../../services/options";
import server from "../../services/server";
import toast from "../../services/toast";
import { useTimeZone } from "../../test/time_zone";
import type { CalendarMenuHost } from "./calendar_context_menu";
import CalendarDropdown from "./CalendarDropdown";

const mocks = vi.hoisted(() => ({
    /** The `#dateNote` of the active note. */
    dateNote: null as string | null,
    calendarRoots: [] as unknown[],
    contextMenu: { dismissedByLastPress: false },
    openCalendarContextMenu: vi.fn()
}));

// i18next is never initialised under test, so `t` echoes the key it is given.
vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../components/app_context", () => ({
    default: {
        tabManager: {
            getActiveContextNote: () => ({ getOwnedLabelValue: () => mocks.dateNote }),
            getActiveContext: () => null
        }
    }
}));
vi.mock("../../menus/context_menu", () => ({ default: mocks.contextMenu }));
vi.mock("./calendar_context_menu", () => ({
    openCalendarContextMenu: mocks.openCalendarContextMenu
}));
vi.mock("../../services/search", () => ({
    default: { searchForNotes: () => Promise.resolve(mocks.calendarRoots) }
}));
vi.mock("../../services/date_notes", () => ({
    default: {
        getDayNote: vi.fn(() => Promise.resolve({ noteId: "day" })),
        getWeekNote: vi.fn(() => Promise.resolve({ noteId: "week" }))
    }
}));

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
    mocks.dateNote = null;
    document.body.classList.remove("motion-disabled");
});

describe("CalendarDropdown", () => {
    it("moves to the next month on a turn of the wheel, with the focus on its day", () => {
        vi.spyOn(server, "get").mockResolvedValue({} as never);
        act(() => render(
            <CalendarDropdown shownCount={1} dropdownRef={{ current: null }} />, host));
        const label = () => host.querySelector(".calendar-header-label")?.textContent?.trim();
        const focused = () => document.activeElement?.getAttribute("data-calendar-date");
        // No day note is open, so the focus starts on the first day of the month.
        expect([ label(), focused() ]).toEqual([ "calendar.october 2026", "2026-10-01" ]);

        const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 });
        act(() => {
            host.querySelector("[data-calendar-date='2026-10-14']")?.dispatchEvent(event);
        });
        expect(event.defaultPrevented).toBe(true);
        expect([ label(), focused() ]).toEqual([ "calendar.november 2026", "2026-11-01" ]);
    });

    it("moves the focus to the view shown when a press beside the cells focuses its root", () => {
        vi.spyOn(server, "get").mockResolvedValue({} as never);
        act(() => render(
            <CalendarDropdown shownCount={1} dropdownRef={{ current: null }} />, host));
        const root = host.querySelector<HTMLElement>(".calendar-dropdown-widget");
        // A press focuses the root, which is out of the tab order.
        expect(root?.getAttribute("tabindex")).toBe("-1");

        // A button keeps the focus it takes.
        const label = host.querySelector<HTMLElement>(".calendar-header-label");
        act(() => label?.focus());
        expect(document.activeElement).toBe(label);
        const focus = vi.spyOn(HTMLElement.prototype, "focus");
        act(() => root?.focus());
        expect(document.activeElement?.getAttribute("data-calendar-date")).toBe("2026-10-01");
        expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    });

    it("shows the years five by five in the desktop layout, and three by three on mobile", () => {
        vi.spyOn(server, "get").mockResolvedValue({} as never);
        const device = window.glob.device;
        document.body.classList.add("motion-disabled");
        /** The columns and the visible rows of the years, after the label goes up two views. */
        const showYears = () => {
            act(() => render(
                <CalendarDropdown shownCount={1} dropdownRef={{ current: null }} />, host));
            const label = host.querySelector<HTMLElement>(".calendar-header-label");
            act(() => label?.click());
            act(() => label?.click());
            const style = host.querySelector<HTMLElement>(".calendar-years")?.style;
            const grid = [ "--calendar-year-columns", "--calendar-visible-year-rows" ]
                .map((name) => style?.getPropertyValue(name));
            act(() => render(null, host));
            return grid;
        };
        try {
            window.glob.device = "desktop";
            expect(showYears()).toEqual([ "5", "5" ]);
            window.glob.device = "mobile";
            expect(showYears()).toEqual([ "3", "3" ]);
        } finally {
            window.glob.device = device;
            document.body.classList.remove("motion-disabled");
        }
    });

    it("opens the menu of the day right-clicked, which closes the calendar", () => {
        vi.spyOn(server, "get").mockResolvedValue({} as never);
        const hide = vi.fn();
        const dropdownRef = { current: { show: vi.fn(), hide, toggle: vi.fn() } };
        act(() => render(<CalendarDropdown shownCount={1} dropdownRef={dropdownRef} />, host));
        const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        act(() => {
            host.querySelector("[data-calendar-date='2026-10-14']")?.dispatchEvent(event);
        });

        expect(mocks.openCalendarContextMenu).toHaveBeenCalledExactlyOnceWith(
            { unit: "day", value: "2026-10-14" }, event, expect.objectContaining({
                selectedDate: undefined, todaysDate: "2026-10-21"
            }));
        expect(hide).not.toHaveBeenCalled();
        mocks.openCalendarContextMenu.mock.lastCall?.[2].close();
        expect(hide).toHaveBeenCalledTimes(1);
    });

    it("opens the day note of a day that the menu selects, as a click on it does", async () => {
        vi.spyOn(server, "get").mockResolvedValue({} as never);
        vi.mocked(date_notes.getDayNote).mockClear();
        const hide = vi.fn();
        const dropdownRef = { current: { show: vi.fn(), hide, toggle: vi.fn() } };
        act(() => render(<CalendarDropdown shownCount={1} dropdownRef={dropdownRef} />, host));
        const calendar = openLabelMenu();
        await act(() => calendar.selectDate(calendar.todaysDate));
        expect(vi.mocked(date_notes.getDayNote).mock.calls).toEqual([ [ "2026-10-21" ] ]);
        expect(hide).toHaveBeenCalledTimes(1);
    });

    it("stays open and says so when the day or the week has no note to open", async () => {
        const showError = vi.spyOn(toast, "showError").mockReturnValue(undefined);
        const hide = vi.fn();
        const { day, week } = await renderWithWeekNotes({ hide });
        vi.mocked(date_notes.getDayNote).mockResolvedValueOnce(null);
        await act(async () => day("2026-10-14")?.click());
        expect(showError).toHaveBeenLastCalledWith("calendar.cannot_find_day_note");
        vi.mocked(date_notes.getWeekNote).mockResolvedValueOnce(null);
        await act(async () => week(0)?.click());
        expect(showError).toHaveBeenLastCalledWith("calendar.cannot_find_week_note");
        expect(hide).not.toHaveBeenCalled();

        await act(async () => week(0)?.click());
        expect(hide).toHaveBeenCalledOnce();
        expect(showError).toHaveBeenCalledTimes(2);
    });

    it("marks the weeks that have a note", async () => {
        const { week } = await renderWithWeekNotes({ weekNotes: [ "2026-W42" ] });
        await vi.waitFor(() => expect(week(2)?.className).toContain("calendar-date-exists"));
        expect(week(2)?.textContent).toBe("42");
        expect(week(1)?.className).not.toContain("calendar-date-exists");
    });

    it("leaves the week numbers alone where the calendar has no week notes", async () => {
        const hasLabel = vi.fn(() => false);
        mocks.calendarRoots = [ { hasLabel } ];
        try {
            vi.spyOn(server, "get").mockResolvedValue([] as never);
            act(() => render(
                <CalendarDropdown shownCount={1} dropdownRef={{ current: null }} />, host));
            await vi.waitFor(() => expect(hasLabel).toHaveBeenCalledWith("enableWeekNote"));
            await act(async () => {});
            expect(host.querySelector("span.calendar-week-number")).not.toBeNull();
            expect(host.querySelector("a.calendar-week-number")).toBeNull();
        } finally {
            mocks.calendarRoots = [];
        }
    });

    it("jumps from another month or view to the days around the selected day", () => {
        vi.spyOn(server, "get").mockResolvedValue({} as never);
        mocks.dateNote = "2026-10-14";
        act(() => render(
            <CalendarDropdown shownCount={1} dropdownRef={{ current: null }} />, host));
        const label = () => host.querySelector<HTMLElement>(".calendar-header-label");
        const next = () => host.querySelector<HTMLElement>(".calendar-header .bx-chevron-right");
        const shown = () => [
            host.querySelector(".calendar-pane:not([inert])")?.classList[1],
            label()?.textContent?.trim()
        ];
        const start = [ "calendar-days-view", "calendar.october 2026" ];
        expect(shown()).toEqual(start);

        act(() => next()?.click());
        expect(shown()).toEqual([ "calendar-days-view", "calendar.november 2026" ]);
        const calendar = openLabelMenu();
        expect(calendar.selectedDate).toBe("2026-10-14");
        act(() => calendar.showSelectedDate());
        expect(shown()).toEqual(start);

        // Without motion, the months view is at rest before the jump.
        document.body.classList.add("motion-disabled");
        act(() => label()?.click());
        act(() => next()?.click());
        expect(shown()).toEqual([ "calendar-months-view", "2027" ]);
        document.body.classList.remove("motion-disabled");
        act(() => openLabelMenu().showSelectedDate());
        expect(shown()).toEqual(start);
        expect(host.querySelector(".calendar-date-active")?.getAttribute("data-calendar-date"))
            .toBe("2026-10-14");
        // The days zoom out of the cell of their month, so its year does not slide in meanwhile.
        const pages = host.querySelectorAll(".calendar-months-view .swipe-page");
        expect(pages).toHaveLength(1);
        expect(pages[0]?.querySelector("[data-calendar-month='2026-10']")).not.toBeNull();
    });

    it("picks nothing with a click that closed the menu", () => {
        vi.spyOn(server, "get").mockResolvedValue({} as never);
        vi.mocked(date_notes.getDayNote).mockClear();
        act(() => render(
            <CalendarDropdown shownCount={1} dropdownRef={{ current: null }} />, host));
        const click = () => act(() =>
            host.querySelector<HTMLElement>("[data-calendar-date='2026-10-14']")?.click());
        mocks.contextMenu.dismissedByLastPress = true;
        click();
        expect(date_notes.getDayNote).not.toHaveBeenCalled();
        mocks.contextMenu.dismissedByLastPress = false;
        click();
        expect(date_notes.getDayNote).toHaveBeenCalledTimes(1);
    });

    describe("in America/Los_Angeles", () => {
        useTimeZone("America/Los_Angeles");

        it("opens the day note and the week note of the day and the week clicked", async () => {
            vi.setSystemTime(new Date(2026, 0, 14, 12));
            const { day, week } = await renderWithWeekNotes();

            await act(async () => day("2026-01-14")?.click());
            await act(async () => week(0)?.click());
            expect(vi.mocked(date_notes.getDayNote).mock.calls).toEqual([ [ "2026-01-14" ] ]);
            expect(vi.mocked(date_notes.getWeekNote).mock.calls).toEqual([ [ "2026-W01" ] ]);
        });
    });

    describe("in Pacific/Apia", () => {
        useTimeZone("Pacific/Apia");

        it("opens the day note and the week note of the day that the zone skipped", async () => {
            vi.setSystemTime(new Date(2011, 11, 15, 12));
            const { day, week } = await renderWithWeekNotes();

            await act(async () => day("2011-12-30")?.click());
            // The weeks of the grid start on November 28, December 5, 12, 19 and 26.
            await act(async () => week(4)?.click());
            expect(vi.mocked(date_notes.getDayNote).mock.calls).toEqual([ [ "2011-12-30" ] ]);
            expect(vi.mocked(date_notes.getWeekNote).mock.calls).toEqual([ [ "2012-W01" ] ]);
        });
    });
});

/** Right-clicks the header label, and returns the calendar that its menu gets. */
function openLabelMenu(): CalendarMenuHost {
    mocks.openCalendarContextMenu.mockClear();
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    act(() => {
        host.querySelector(".calendar-header-label")?.dispatchEvent(event);
    });
    const [ period, , calendar ] = mocks.openCalendarContextMenu.mock.lastCall ?? [];
    expect(period?.isHeaderLabel).toBe(true);
    return calendar;
}

/**
 * Renders the dropdown with week notes enabled, once its week numbers can be clicked, with the
 * weeks starting on Monday and the first week holding January 1.
 */
async function renderWithWeekNotes({ hide = vi.fn(), weekNotes = [] as string[] } = {}) {
    options.load({
        firstDayOfWeek: 1, firstWeekOfYear: 0, minDaysInFirstWeek: 4
    } as Parameters<typeof options.load>[0]);
    mocks.calendarRoots = [ { hasLabel: (name: string) => name === "enableWeekNote" } ];
    vi.mocked(date_notes.getDayNote).mockClear();
    vi.mocked(date_notes.getWeekNote).mockClear();
    vi.spyOn(server, "get").mockImplementation(async (url) =>
        (url === "attribute-values/weekNote" ? weekNotes : []) as never);
    const dropdownRef = { current: { show: vi.fn(), hide, toggle: vi.fn() } };
    try {
        act(() => render(<CalendarDropdown shownCount={1} dropdownRef={dropdownRef} />, host));
        await vi.waitFor(() => {
            expect(host.querySelector("a.calendar-week-number")).not.toBeNull();
        });
    } finally {
        mocks.calendarRoots = [];
    }
    return {
        day: (date: string) =>
            host.querySelector<HTMLElement>(`[data-calendar-date="${date}"]`),
        week: (index: number) =>
            host.querySelectorAll<HTMLElement>("a.calendar-week-number")[index]
    };
}
