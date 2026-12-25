import type { EventTimes } from "@triliumnext/commons/src/lib/reminders/event_dates.js";
import { MINUTES_PER_DAY } from "@triliumnext/commons/src/lib/reminders/local_time.js";

import { t } from "../../../services/i18n";
import { formatDateTime } from "../../../utils/formatters";

const MS_PER_MINUTE = 60_000;

/** The start of a reminder, and its end where it has one, as the reminders dialog writes them. */
export function describeDates({ start, end, isAllDay }: EventTimes) {
    const startText = formatLocalTime(start, !isAllDay);
    if (end === null) {
        return startText;
    }
    if (isAllDay) {
        // A whole day ends at the start of the day after it.
        const lastDay = end - MINUTES_PER_DAY;
        if (lastDay <= start) {
            return startText;
        }
        return t("reminder_dialog.date_range", {
            start: startText, end: formatLocalTime(lastDay, false)
        });
    }
    const isSameDay = Math.floor(end / MINUTES_PER_DAY) === Math.floor(start / MINUTES_PER_DAY);
    const endText = isSameDay
        ? formatDateTime(end * MS_PER_MINUTE, "none", "short", { timeZone: "UTC" })
        : formatLocalTime(end, true);
    return t("reminder_dialog.date_range", { start: startText, end: endText });
}

/**
 * A local time in minutes, written in the formatting locale as the wall clock shows it: the UTC
 * instant of the same wall clock, formatted in UTC, so a time that the browser's clock skips keeps
 * its hour.
 */
export function formatLocalTime(localTime: number, hasTime: boolean) {
    return formatDateTime(localTime * MS_PER_MINUTE, "medium", hasTime ? "short" : "none",
        { timeZone: "UTC" });
}
