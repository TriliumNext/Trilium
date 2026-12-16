import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import options from "../../services/options";
import server from "../../services/server";
import CalendarDropdown from "./CalendarDropdown";

// i18next is never initialised under test, so `t` echoes the key it is given.
vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../components/app_context", () => ({
    default: { tabManager: { getActiveContextNote: () => null } }
}));
vi.mock("../../services/search", () => ({
    default: { searchForNotes: () => Promise.resolve([]) }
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
});

describe("CalendarDropdown", () => {
    it("moves to the next month on a turn of the wheel, with the focus on its day", () => {
        vi.spyOn(server, "get").mockResolvedValue({} as never);
        act(() => render(
            <CalendarDropdown shownCount={1} dropdownRef={{ current: null }} />, host));
        const label = () => host.querySelector(".calendar-header-label")?.textContent?.trim();
        const focused = () => document.activeElement?.getAttribute("data-calendar-date");
        expect([ label(), focused() ]).toEqual([ "calendar.october 2026", "2026-10-21" ]);

        const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 });
        act(() => {
            host.querySelector("[data-calendar-date='2026-10-14']")?.dispatchEvent(event);
        });
        expect(event.defaultPrevented).toBe(true);
        expect([ label(), focused() ]).toEqual([ "calendar.november 2026", "2026-11-21" ]);
    });
});
