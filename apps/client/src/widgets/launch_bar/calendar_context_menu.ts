import appContext, { type CommandNames } from "../../components/app_context";
import contextMenu, { type MenuItem } from "../../menus/context_menu";
import { t } from "../../services/i18n";
import { countReminders } from "../../services/reminder_list";
import type { CalendarPeriod } from "./Calendar";

/**
 * Opens the context menu of a period of the launch bar's calendar: the notes edited in it and its
 * reminders, with their count, after the items of the day note for a day that has one. `close`
 * closes the calendar once an item is picked.
 */
export async function openCalendarContextMenu(
    period: CalendarPeriod, e: MouseEvent, close: () => void
) {
    const items = getPeriodItems(period);
    if (!period.notePath) {
        await contextMenu.show({
            x: e.pageX, y: e.pageY, items, selectMenuItemHandler: close
        });
        return;
    }
    // Loaded with the first menu of a day note: the menu of links imports the other context menus.
    const { default: linkContextMenu } = await import("../../menus/link_context_menu");
    await linkContextMenu.openContextMenu(
        period.notePath, e, {}, null, [ { kind: "separator" }, ...items ], close);
}

function getPeriodItems({ unit, value }: CalendarPeriod): MenuItem<CommandNames>[] {
    const titles = getTitles(unit);
    return [
        {
            title: titles.editedNotes,
            uiIcon: "bx bx-file-find",
            handler: () => void appContext.triggerCommand("searchNotes",
                { searchString: `note.isEditedOn(${value})` })
        },
        {
            title: titles.reminders,
            uiIcon: "bx bx-alarm-exclamation",
            handler: () => void appContext.triggerCommand("showReminderList", { period: value }),
            loadBadges: async (signal) => [ { title: String(await countReminders(value, signal)) } ]
        }
    ];
}

function getTitles(unit: CalendarPeriod["unit"]) {
    switch (unit) {
        case "day": return {
            editedNotes: t("note_title.edited_notes"), reminders: t("calendar.reminders_day")
        };
        case "month": return {
            editedNotes: t("calendar.edited_notes_month"), reminders: t("calendar.reminders_month")
        };
        case "year": return {
            editedNotes: t("calendar.edited_notes_year"), reminders: t("calendar.reminders_year")
        };
    }
}
