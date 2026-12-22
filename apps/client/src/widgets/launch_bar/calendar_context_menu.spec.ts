import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MenuCommandItem, MenuItem } from "../../menus/context_menu";
import type { CalendarPeriod } from "./Calendar";
import { openCalendarContextMenu } from "./calendar_context_menu";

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
        const close = vi.fn();
        const periods: [ CalendarPeriod, string ][] = [
            [ { unit: "day", value: "2026-10-14" }, "note_title.edited_notes" ],
            [ { unit: "month", value: "2026-10" }, "calendar.edited_notes_month" ],
            [ { unit: "year", value: "2026" }, "calendar.edited_notes_year" ]
        ];
        for (const [ period, editedNotesTitle ] of periods) {
            mocks.triggerCommand.mockClear();
            await openCalendarContextMenu(period, event, close);
            const { x, y, items, selectMenuItemHandler } = mocks.show.mock.lastCall?.[0] ?? {};
            expect([ x, y, selectMenuItemHandler ]).toEqual([ 12, 34, close ]);
            expect(run(items)).toEqual([
                editedNotesTitle, `calendar.reminders_${period.unit}`
            ]);
            expect(mocks.triggerCommand.mock.calls).toEqual([
                [ "searchNotes", { searchString: `note.isEditedOn(${period.value})` } ],
                [ "showReminderList", { period: period.value } ]
            ]);
        }
        expect(mocks.openContextMenu).not.toHaveBeenCalled();
    });

    it("counts the reminders of the period on their item, also none", async () => {
        await openCalendarContextMenu({ unit: "month", value: "2026-10" }, event, vi.fn());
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
        const close = vi.fn();
        await openCalendarContextMenu(
            { unit: "day", value: "2026-10-05", notePath: "root/dayNote" }, event, close);
        expect(mocks.show).not.toHaveBeenCalled();
        const [ notePath, e, viewScope, hoistedNoteId, items, onSelect ] =
            mocks.openContextMenu.mock.lastCall ?? [];
        expect([ notePath, e, viewScope, hoistedNoteId, onSelect ])
            .toEqual([ "root/dayNote", event, {}, null, close ]);
        expect(items[0]).toEqual({ kind: "separator" });
        expect(run(items)).toEqual([ "note_title.edited_notes", "calendar.reminders_day" ]);
    });
});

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
