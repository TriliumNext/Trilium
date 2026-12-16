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
});
