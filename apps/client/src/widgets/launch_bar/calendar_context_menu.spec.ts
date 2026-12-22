import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MenuCommandItem, MenuItem } from "../../menus/context_menu";
import type { CalendarPeriod } from "./Calendar";
import { type CalendarMenuHost, openCalendarContextMenu } from "./calendar_context_menu";

const mocks = vi.hoisted(() => ({
    show: vi.fn(),
    openContextMenu: vi.fn(),
    triggerCommand: vi.fn(),
    countReminders: vi.fn()
}));

// i18next is never initialised under test, so `t` echoes the key it is given.
vi.mock("../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../components/app_context", () => ({
    default: { triggerCommand: mocks.triggerCommand }
}));
vi.mock("../../menus/context_menu", () => ({ default: { show: mocks.show } }));
vi.mock("../../menus/link_context_menu", () => ({
    default: { openContextMenu: mocks.openContextMenu }
}));
vi.mock("../../services/reminder_list", () => ({ countReminders: mocks.countReminders }));

const event = { pageX: 12, pageY: 34 } as MouseEvent;

beforeEach(() => vi.clearAllMocks());

describe("openCalendarContextMenu", () => {
    it("searches the notes edited in the period, and opens the reminders at it", async () => {
        const calendar = getCalendar();
        const periods: [ CalendarPeriod, string ][] = [
            [ { unit: "day", value: "2026-10-14" }, "note_title.edited_notes" ],
            [ { unit: "month", value: "2026-10" }, "calendar.edited_notes_month" ],
            [ { unit: "year", value: "2026" }, "calendar.edited_notes_year" ]
        ];
        for (const [ period, editedNotesTitle ] of periods) {
            mocks.triggerCommand.mockClear();
            vi.mocked(calendar.close).mockClear();
            await openCalendarContextMenu(period, event, calendar);
            const { x, y } = mocks.show.mock.lastCall?.[0] ?? {};
            expect([ x, y ]).toEqual([ 12, 34 ]);
            expect(pickAll()).toEqual([
                editedNotesTitle, `calendar.reminders_${period.unit}`
            ]);
            expect(calendar.close).toHaveBeenCalledTimes(2);
            expect(mocks.triggerCommand.mock.calls).toEqual([
                [ "searchNotes", { searchString: `note.isEditedOn(${period.value})` } ],
                [ "showReminderList", { period: period.value } ]
            ]);
        }
        expect(mocks.openContextMenu).not.toHaveBeenCalled();
    });

    it("counts the reminders of the period on their item, also none", async () => {
        await openCalendarContextMenu(
            { unit: "month", value: "2026-10" }, event, getCalendar());
        const [ edited, reminders ] = commands(mocks.show.mock.lastCall?.[0].items);
        expect(edited?.loadBadges).toBeUndefined();
        const { signal } = new AbortController();
        for (const count of [ 7, 0 ]) {
            mocks.countReminders.mockResolvedValueOnce(count);
            expect(await reminders?.loadBadges?.(signal)).toEqual([ { title: String(count) } ]);
        }
        expect(mocks.countReminders).toHaveBeenLastCalledWith("2026-10", signal);
    });

    it("adds its items to the menu of the day note of a day that has one", async () => {
        const calendar = getCalendar();
        await openCalendarContextMenu(
            { unit: "day", value: "2026-10-05", notePath: "root/dayNote" }, event, calendar);
        expect(mocks.show).not.toHaveBeenCalled();
        const [ notePath, e, viewScope, hoistedNoteId, items, onSelect ] =
            mocks.openContextMenu.mock.lastCall ?? [];
        expect([ notePath, e, viewScope, hoistedNoteId, onSelect ])
            .toEqual([ "root/dayNote", event, {}, null, calendar.close ]);
        expect(items[0]).toEqual({ kind: "separator" });
        expect(run(items)).toEqual([ "note_title.edited_notes", "calendar.reminders_day" ]);
    });

    it("selects today or shows the selected day from the header label", async () => {
        const calendar = getCalendar({ selectedDate: "2026-10-14" });
        await openCalendarContextMenu(
            { unit: "month", value: "2026-11", isHeaderLabel: true }, event, calendar);
        const items = mocks.show.mock.lastCall?.[0].items;
        expect(items[2]).toEqual({ kind: "separator" });
        expect(commands(items).map(({ title }) => title)).toEqual([
            "calendar.select_today", "calendar.jump_to_selected_date",
            "calendar.edited_notes_month", "calendar.reminders_month"
        ]);

        pick("calendar.select_today");
        expect(vi.mocked(calendar.selectDate).mock.calls).toEqual([ [ "2026-10-21" ] ]);
        expect(calendar.showSelectedDate).not.toHaveBeenCalled();
        pick("calendar.jump_to_selected_date");
        expect(calendar.showSelectedDate).toHaveBeenCalledTimes(1);
        // The calendar stays open on the day jumped to.
        expect(calendar.close).not.toHaveBeenCalled();
        pick("calendar.reminders_month");
        expect(calendar.close).toHaveBeenCalledTimes(1);
    });

    it("enables an item of the selection only where it changes something", async () => {
        /** Whether each item is enabled on the label of `value`, with `selectedDate` selected. */
        const getEnabled = async (value: string, selectedDate?: string) => {
            const unit = value.length === 4 ? "year" : "month";
            await openCalendarContextMenu(
                { unit, value, isHeaderLabel: true }, event, getCalendar({ selectedDate }));
            const items = commands(mocks.show.mock.lastCall?.[0].items);
            return [ "calendar.select_today", "calendar.jump_to_selected_date" ]
                .map((title) => items.find((item) => item.title === title)?.enabled);
        };

        expect(await getEnabled("2026-10", "2026-10-21")).toEqual([ false, false ]);
        expect(await getEnabled("2026-10", "2026-10-14")).toEqual([ true, false ]);
        expect(await getEnabled("2026-11", "2026-10-21")).toEqual([ false, true ]);
        expect(await getEnabled("2025-10", "2026-10-14")).toEqual([ true, true ]);
        // The label of the months view names a year.
        expect(await getEnabled("2026", "2026-10-14")).toEqual([ true, false ]);
        expect(await getEnabled("2025", "2026-10-14")).toEqual([ true, true ]);
        // The active note is not a day note, so no day is selected.
        expect(await getEnabled("2026-10")).toEqual([ true, false ]);
    });
});

/** A calendar on October 21, 2026, with no day selected. */
function getCalendar(props: Partial<CalendarMenuHost> = {}): CalendarMenuHost {
    return {
        todaysDate: "2026-10-21", selectDate: vi.fn(), showSelectedDate: vi.fn(), close: vi.fn(),
        ...props
    };
}

/** Picks the item of the menu shown with `title`, as the menu does. */
function pick(title: string) {
    const { items, selectMenuItemHandler } = mocks.show.mock.lastCall?.[0] ?? {};
    const item = commands(items).find((candidate) => candidate.title === title);
    if (!item) throw new Error(`The menu has no "${title}".`);
    item.handler?.(item, event);
    selectMenuItemHandler(item, event);
}

/** Picks each item of the menu shown, and returns their titles. */
function pickAll() {
    const titles = commands(mocks.show.mock.lastCall?.[0].items).map(({ title }) => title);
    for (const title of titles) pick(title);
    return titles;
}

function commands(items: MenuItem<string>[]) {
    return items.filter((item): item is MenuCommandItem<string> => !("kind" in item));
}

/** Runs each command of a menu, and returns their titles. */
function run(items: MenuItem<string>[]) {
    return commands(items).map((item) => {
        item.handler?.(item, event);
        return item.title;
    });
}
