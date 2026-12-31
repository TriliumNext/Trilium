/**
 * @module
 *
 * The status line of the card of a due date: how far its deadline is and its date, in place of the
 * date that the stored text starts with. The notification panel registers it as a render hook that
 * is live only, so only a card shows it, and draws it again every minute.
 */
import type { NotificationRenderHook, ShownNotification } from "@triliumnext/commons";
import { DUE_REMINDER_HANDLER } from "@triliumnext/commons/src/lib/notifications.js";
import {
    addMonths, formatLocalDateTime, getDateParts, MINUTES_PER_DAY, parseLocalDateTime
} from "@triliumnext/commons/src/lib/reminders/local_time.js";
import { parseReminderTag } from "@triliumnext/commons/src/lib/reminders/tags.js";
import { getReminderZone, type ReminderZone } from "@triliumnext/commons/src/lib/reminders/zone.js";

import { formatShortDate } from "../utils/formatters.js";
import { t } from "./i18n.js";
import notificationStore from "./notifications.js";
import options from "./options.js";

/** The due date that a card is about, on the wall clock of the reminder zone. */
export interface Deadline {
    /** In minutes since 1970, at midnight for a date without a time. */
    localTime: number;
    hasTime: boolean;
    zone: ReminderZone;
}

export type DeadlineUnit = "minutes" | "hours" | "days" | "weeks" | "months";

/** How far a deadline is. The count is whole, rounded down, and at least 1. */
export type DeadlineStatus =
    | { phase: "now" }
    | {
        phase: "ahead" | "overdue";
        unit: DeadlineUnit;
        count: number;
        /** Whether the deadline is a day ahead, on the next day of the calendar. */
        isTomorrow?: boolean;
    };

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const DAYS_PER_WEEK = 7;
/** The classes that color the status line in `NotificationCard.css`. */
const PHASE_CLASSES: Record<DeadlineStatus["phase"], string | undefined> = {
    ahead: undefined, now: "reminder-due-now", overdue: "reminder-overdue"
};

export const DUE_CARD_HOOK: NotificationRenderHook = {
    name: "trilium:reminders:due-time",
    filter: { handler: DUE_REMINDER_HANDLER },
    isLiveOnly: true,
    render({ notification, rendition, nowMs }) {
        const deadline = readCardDeadline(notification);
        if (!deadline) {
            return null;
        }
        const status = describeDeadline(deadline, nowMs);
        const lines = [
            formatStatusLine(status, deadline),
            readTextBelowDate(notification, rendition.description)
        ];
        return {
            description: lines.filter(Boolean).join("\n"),
            descriptionClass: PHASE_CLASSES[status.phase]
        };
    }
};

/** Registers the render hooks of the cards of reminders, in place of those registered before. */
export function registerReminderCardHooks() {
    notificationStore.registerRenderHook(DUE_CARD_HOOK);
}

/**
 * How far a deadline is at an instant. A deadline with a time counts real time from the instant at
 * which its card comes, and is due for a minute. One without a time counts the days of the
 * calendar, and is due for its day. A month is the same day and time of another month, or the last
 * day of a shorter one.
 */
export function describeDeadline(
    { localTime, hasTime, zone }: Deadline, nowMs: number
): DeadlineStatus {
    const dueDay = Math.floor(localTime / MINUTES_PER_DAY);
    const dueTime = localTime - dueDay * MINUTES_PER_DAY;
    const today = Math.floor(zone.toLocalMinutes(nowMs) / MINUTES_PER_DAY);
    const nowMinute = Math.floor(nowMs / MS_PER_MINUTE);
    /** From now to the deadline if it were on `day`: in minutes, or in days without a time. */
    const getDistance = (day: number) => (hasTime
        ? zone.toInstant(day * MINUTES_PER_DAY + dueTime) / MS_PER_MINUTE - nowMinute
        : day - today);

    const distance = getDistance(dueDay);
    if (distance === 0) {
        return { phase: "now" };
    }
    const phase = distance > 0 ? "ahead" : "overdue";
    const span = Math.abs(distance);
    if (hasTime && span < MINUTES_PER_HOUR) {
        return { phase, unit: "minutes", count: span };
    }
    if (hasTime && span < MINUTES_PER_DAY) {
        return { phase, unit: "hours", count: Math.floor(span / MINUTES_PER_HOUR) };
    }

    const months = countMonths(dueDay, today, getDistance);
    if (months > 0) {
        return { phase, unit: "months", count: months };
    }
    const days = hasTime ? Math.floor(span / MINUTES_PER_DAY) : span;
    if (days >= DAYS_PER_WEEK) {
        return { phase, unit: "weeks", count: Math.floor(days / DAYS_PER_WEEK) };
    }
    const isTomorrow = phase === "ahead" && days === 1 && dueDay - today === 1;
    return { phase, unit: "days", count: days, isTomorrow };
}

/** The text of a status, such as "Due in 3 days", "Due now" or "2 hours overdue". */
export function formatDeadline(status: DeadlineStatus) {
    if (status.phase === "now") {
        return t("reminders.due_now");
    }
    const { phase, unit, count, isTomorrow } = status;
    if (isTomorrow) {
        return t("reminders.due_tomorrow");
    }
    return phase === "ahead"
        ? t(`reminders.due_in_${unit}`, { count })
        : t(`reminders.overdue_${unit}`, { count });
}

/** A status with its date, such as "2 hours overdue (since Dec 25, 2026, 02:30 PM)". */
function formatStatusLine(status: DeadlineStatus, { localTime, hasTime }: Deadline) {
    const key = status.phase === "overdue"
        ? "reminders.overdue_since_date"
        : "reminders.due_with_date";
    return t(key, {
        status: formatDeadline(status),
        date: formatShortDate(formatLocalDateTime(localTime, hasTime), true)
    });
}

/**
 * What a card shows below its date. The first line of a stored text is the date, and the hint of a
 * hidden private text has none.
 */
function readTextBelowDate(
    { description, protectedDescription }: ShownNotification, shown = ""
) {
    const isStored = shown === description || shown === protectedDescription;
    return isStored ? shown.split("\n").slice(1).join("\n") : shown;
}

/** The deadline of the card of a due date, or `null` without a tag or a zone that can be read. */
function readCardDeadline(notification: ShownNotification): Deadline | null {
    const tag = notification.type === "transient" ? undefined : notification.tag;
    const occurrence = parseReminderTag(tag ?? "")?.occurrence ?? "";
    const localTime = parseLocalDateTime(occurrence);
    const zone = getReminderZone(options.get("reminderTimeZone"));
    return localTime === null || !zone
        ? null
        : { localTime, hasTime: occurrence.includes("T"), zone };
}

/** The whole months of the calendar between today and a deadline, on either side of it. */
function countMonths(dueDay: number, today: number, getDistance: (day: number) => number) {
    const due = getDateParts(dueDay);
    const now = getDateParts(today);
    const months = (due.year - now.year) * 12 + due.month - now.month;
    // The day of the deadline in this month tells whether the last of the months is a whole one.
    const distance = getDistance(addMonths(dueDay, -months));
    const isWhole = getDistance(dueDay) > 0 ? distance >= 0 : distance <= 0;
    return Math.abs(months) - (isWhole ? 0 : 1);
}
