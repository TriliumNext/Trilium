import appContext, { type CommandNames } from "../../components/app_context";
import contextMenu, { type MenuItem } from "../../menus/context_menu";
import { t } from "../../services/i18n";
import { countReminders } from "../../services/reminder_list";
import type { CalendarPeriod } from "./Calendar";

/** The calendar that a context menu opens from. Its dates are `YYYY-MM-DD`. */
export interface CalendarMenuHost {
    /** The day selected, if any. */
    selectedDate?: string;
    todaysDate: string;
    /** Selects a day, as a click on it does. */
    selectDate(date: string): void;
    /** Shows the days of the month of the day selected. */
    showSelectedDate(): void;
    close(): void;
}

/**
 * Opens the context menu of a period of the launch bar's calendar: the notes edited in it and its
 * reminders, with their count. For a day that has a day note, they follow the items of the note,
 * and for the header label, the items that select today and show the day selected. Any other item
 * than these two closes the calendar once picked.
 */
export async function openCalendarContextMenu(
    period: CalendarPeriod, e: MouseEvent, calendar: CalendarMenuHost
) {
    const items = getPeriodItems(period);
    if (!period.notePath) {
        const selectionItems = period.isHeaderLabel ? getSelectionItems(period, calendar) : [];
        await contextMenu.show({
            x: e.pageX, y: e.pageY,
            items: [ ...selectionItems, ...items ],
            selectMenuItemHandler: (item) => {
                if (!selectionItems.includes(item)) calendar.close();
            }
        });
        return;
    }
    // Loaded with the first menu of a day note: the menu of links imports the other context menus.
    const { default: linkContextMenu } = await import("../../menus/link_context_menu");
    await linkContextMenu.openContextMenu(
        period.notePath, e, {}, null, [ { kind: "separator" }, ...items ], calendar.close);
}

/** The items for the day selected, on the header label that names `period`. */
function getSelectionItems(
    period: CalendarPeriod, calendar: CalendarMenuHost
): MenuItem<CommandNames>[] {
    const { selectedDate, todaysDate } = calendar;
    return [
        {
            title: t("calendar.select_today"),
            uiIcon: "bx bx-calendar-star",
            enabled: selectedDate !== todaysDate,
            handler: () => calendar.selectDate(todaysDate)
        },
        {
            title: t("calendar.jump_to_selected_date"),
            uiIcon: "bx bx-calendar-event",
            enabled: !!selectedDate && !selectedDate.startsWith(period.value),
            handler: () => calendar.showSelectedDate()
        },
        { kind: "separator" }
    ];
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
