import "./CalendarWidget.css";

import type { RefObject } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";

import appContext from "../../components/app_context";
import FNote from "../../entities/fnote";
import contextMenu from "../../menus/context_menu";
import date_notes from "../../services/date_notes";
import { type Dayjs, dayjs } from "../../services/dayjs";
import { t } from "../../services/i18n";
import search from "../../services/search";
import server from "../../services/server";
import toast from "../../services/toast";
import { isDesktop } from "../../services/utils";
import { isDateValue } from "../../utils/date_text";
import type { DropdownHandle } from "../react/Dropdown";
import Calendar, {
    CalendarArgs, type CalendarView, focusShownView, getTodayDay
} from "./Calendar";
import { openCalendarContextMenu } from "./calendar_context_menu";

/**
 * The content of the calendar launcher's dropdown, which `CalendarWidget` imports once the dropdown is
 * first shown. Each time `shownCount` grows, it goes back to the month of the active note's date.
 */
export default function CalendarDropdown({ shownCount, dropdownRef }: {
    shownCount: number;
    dropdownRef: RefObject<DropdownHandle | null>;
}) {
    const [ calendarArgs, setCalendarArgs ] = useState<Pick<CalendarArgs, "activeDate" | "todaysDate">>();
    const [ date, setDate ] = useState<Dayjs>();
    const [ view, setView ] = useState<CalendarView>("days");
    const [ enableWeekNotes, setEnableWeekNotes ] = useState(false);
    const [ weekNotes, setWeekNotes ] = useState<string[]>([]);
    const calendarRootRef = useRef<FNote | undefined>(undefined);

    async function checkEnableWeekNotes() {
        if (!calendarRootRef.current) {
            const notes = await search.searchForNotes("#calendarRoot");
            if (!notes.length) return;
            calendarRootRef.current = notes[0];
        }

        if (!calendarRootRef.current) return;

        const enableWeekNotes = calendarRootRef.current.hasLabel("enableWeekNote");
        setEnableWeekNotes(enableWeekNotes);

        if (enableWeekNotes) {
            server.get<string[]>(`attribute-values/weekNote`).then(setWeekNotes);
        }
    }

    // Before the paint, so the dropdown never shows without its dates.
    useLayoutEffect(() => {
        const dateNote = appContext.tabManager.getActiveContextNote()?.getOwnedLabelValue("dateNote");
        const activeDate = dateNote && isDateValue(dateNote) ? dayjs.utc(dateNote) : null;
        const todaysDate = getTodayDay();
        setCalendarArgs({
            activeDate,
            todaysDate
        });
        setDate((activeDate ?? todaysDate).startOf("month"));
        // Non-critical.
        checkEnableWeekNotes().catch(() => {});
    }, [ shownCount ]);

    if (!calendarArgs || !date) {
        return null;
    }
    const { activeDate, todaysDate } = calendarArgs;

    /** Opens the day note of `date` in the active tab and closes the calendar. */
    async function openDayNote(date: string) {
        const note = await date_notes.getDayNote(date);
        if (note) {
            appContext.tabManager.getActiveContext()?.setNote(note.noteId);
            dropdownRef.current?.hide();
        } else {
            toast.showError(t("calendar.cannot_find_day_note"));
        }
    }

    function showSelectedDate() {
        if (!activeDate) return;
        setDate(activeDate.startOf("month"));
        setView("days");
    }

    return (
        <div
            className="calendar-dropdown-widget" tabIndex={-1}
            // A press beside the cells and buttons focuses this element, the nearest focusable
            // one. The focus then moves to the view shown, so the keys keep working.
            onFocus={(e) => {
                if (e.target !== e.currentTarget) return;
                focusShownView(e.currentTarget, { preventScroll: true });
            }}
            // A press beside the open context menu only closes it.
            onClickCapture={(e) => {
                if (contextMenu.dismissedByLastPress) e.stopPropagation();
            }}
        >
            <Calendar
                hasHeader
                enableScrollWheel
                yearsGridSize={isDesktop() ? { columns: 5, rows: 5 } : undefined}
                date={date}
                onMonthChanged={setDate}
                view={view}
                onViewChanged={setView}
                autoFocus
                onDateClicked={async (date, e) => {
                    await openDayNote(date);
                    e.stopPropagation();
                }}
                onWeekClicked={enableWeekNotes ? async (week, e) => {
                    const note = await date_notes.getWeekNote(week);
                    if (note) {
                        appContext.tabManager.getActiveContext()?.setNote(note.noteId);
                        dropdownRef.current?.hide();
                    } else {
                        toast.showError(t("calendar.cannot_find_week_note"));
                    }
                    e.stopPropagation();
                } : undefined}
                onPeriodContextMenu={(period, e) => void openCalendarContextMenu(period, e, {
                    selectedDate: activeDate?.format("YYYY-MM-DD"),
                    todaysDate: todaysDate.format("YYYY-MM-DD"),
                    selectDate: (selected) => void openDayNote(selected),
                    showSelectedDate,
                    close: () => dropdownRef.current?.hide()
                })}
                weekNotes={weekNotes}
                {...calendarArgs}
            />
        </div>
    );
}
